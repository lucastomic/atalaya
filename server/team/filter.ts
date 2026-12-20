/**
 * The team-mode filter: what one logged-in user's browser may send to the Hermes gateway, and what
 * the gateway may send back to it. Default-deny, pure (no sockets, no clock, no I/O): the bridge feeds
 * it raw frames and acts on the verdict. See docs/team-mode.md for the gateway behaviour it relies on.
 *
 * Client → gateway
 * - Only the JSON-RPC methods the UI uses (METHODS below), each with a closed set of params.
 * - Every method but client.capabilities, gateway.ping and profiles.list names an allowed `profile`.
 * - Every session verb but session.resume needs a session this socket attached to under that profile
 *   (session.create / session.resume replies). session.resume itself is refused for a session the
 *   bridge has seen in another profile only; the gateway refuses the rest (it scopes ids per profile).
 * - Replies to server requests only for ids the bridge forwarded to THIS socket.
 * - No batches, no non-JSON, no oversized frames. Accepted frames are re-serialised, never passed raw.
 *
 * Gateway → client
 * - Replies only to requests this socket sent (profiles.list filtered to the user's profiles).
 * - Session events and server requests only for sessions this socket attached to under an allowed
 *   profile; session-less events only from a short list. `sudo` and `secret` requests reach admins
 *   only (others get an automatic empty answer); `always` (a permanent approval) is admin-only too.
 */
import type { TeamUser } from './config'
import { userMayUse } from './config'

export type FilterUser = Pick<TeamUser, 'name' | 'profiles'> & { admin: boolean }

export type AuditRecord = {
  kind: 'rpc' | 'denied' | 'server_request' | 'response'
  method?: string
  profile?: string
  session_id?: string
  text?: string
  attachments?: string[]
  choice?: string
  answer?: unknown
  reason?: string
}

export type ClientVerdict = { toGateway?: string; toClient?: string; audit?: AuditRecord }
export type GatewayVerdict = { toClient?: string; toGateway?: string[]; audit?: AuditRecord[] }

export const LIMITS = {
  /** Absolute cap for a browser frame (a 25 MB attachment is ~34 MB as a data URL). */
  maxFrame: 48 * 1024 * 1024,
  /** Cap for every frame that is not file.attach. */
  maxSmallFrame: 1024 * 1024,
  /** Requests awaiting a reply, per socket. */
  maxPending: 2000,
  /** Characters of a prompt kept in the audit log. */
  auditText: 4000
}

// ---------------------------------------------------------------- param checks

type Check = (v: unknown) => boolean
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (max = 200): Check => v => typeof v === 'string' && v.length > 0 && v.length <= max
const text = (max: number): Check => v => typeof v === 'string' && v.length <= max
const int: Check = v => Number.isSafeInteger(v)
const bool: Check = v => typeof v === 'boolean'
const oneOf = (...xs: unknown[]): Check => v => xs.includes(v)
const shape = (fields: Record<string, [Check, boolean]>): Check => v =>
  isObj(v) && Object.keys(v).every(k => Object.hasOwn(fields, k)) && Object.entries(fields).every(([k, [check, required]]) => (Object.hasOwn(v, k) ? check(v[k]) : !required))

type Spec = {
  /** Needs an allowed `profile` param. */
  profile: boolean
  /** Needs a `session_id`: 'attached' = this socket attached to it; 'resume' = the attach itself. */
  session?: 'attached' | 'resume'
  /** Every accepted param: [check, required]. `profile` and `session_id` are implied by the flags above. */
  params: Record<string, [Check, boolean]>
}

const ID = str(128)
const SESSION_ID = str(200)

/** Exactly the methods `src/` calls, with exactly the params it sends. */
export const METHODS: Record<string, Spec> = {
  'client.capabilities': { profile: false, params: { server_requests: [bool, false] } },
  'gateway.ping': { profile: false, params: {} },
  'profiles.list': { profile: false, params: {} },
  'session.list': { profile: true, params: { limit: [v => int(v) && (v as number) >= 1 && (v as number) <= 200, false] } },
  'session.create': {
    profile: true,
    params: { source: [oneOf('gui'), true], request_id: [ID, true], client: [shape({ name: [str(40), true], version: [str(40), true] }), false] }
  },
  'session.resume': {
    profile: true, session: 'resume',
    params: { source: [oneOf('gui'), false], display_projection: [bool, false], omit_messages: [bool, false] }
  },
  'session.detach': { profile: true, session: 'attached', params: { subscription_id: [ID, true] } },
  'prompt.submit': {
    profile: true, session: 'attached',
    params: {
      text: [text(200_000), true], input_id: [ID, true], queued: [bool, false],
      attachments: [v => Array.isArray(v) && v.length > 0 && v.length <= 16 && v.every(shape({ path: [str(4096), true], mime: [str(100), true] })), false]
    }
  },
  'prompt.cancel': { profile: true, session: 'attached', params: { admission_id: [ID, true] } },
  'session.interrupt': { profile: true, session: 'attached', params: { execution_generation: [int, false] } },
  'subagent.list': { profile: true, session: 'attached', params: {} },
  'process.list': { profile: true, session: 'attached', params: {} },
  'subagent.interrupt': { profile: true, session: 'attached', params: { subagent_id: [ID, true] } },
  'process.kill': { profile: true, session: 'attached', params: { process_id: [ID, true] } },
  // Only the data_url form: the gateway's `path` form would copy any file it can read.
  'file.attach': {
    profile: true, session: 'attached',
    params: { data_url: [v => typeof v === 'string' && v.startsWith('data:'), true], name: [v => str(255)(v) && !/[\\/\0]/.test(v as string), true] }
  },
  'approval.respond': {
    profile: true, session: 'attached',
    params: { execution_generation: [int, true], prompt_id: [ID, true], choice: [oneOf('once', 'session', 'always', 'deny'), true] }
  },
  'clarify.respond': {
    profile: true, session: 'attached',
    params: { execution_generation: [int, true], prompt_id: [ID, true], answer: [text(20_000), true] }
  },
  'model.options': { profile: true, params: {} },
  // Only the per-session model switch: no other mutation (workspace, title, delete…).
  'session.mutate': {
    profile: true, session: 'attached',
    params: {
      request_id: [ID, true], expected_revision: [int, false], expected_generation: [int, false],
      operation: [oneOf('model'), true],
      payload: [shape({ model: [str(200), true], provider: [str(100), true], confirm: [str(500), false] }), true],
      confirm_expensive_model: [bool, false]
    }
  },
  // Only listing: no create, edit, run or delete of scheduled jobs.
  'cron.manage': { profile: true, params: { action: [oneOf('list'), true] } }
}

/** Session-less gateway events a team user may receive (sessions.changed carries an empty payload). */
const SESSIONLESS_EVENTS = new Set(['gateway.ready', 'sessions.changed'])
/** Server requests the UI answers; sudo and secret additionally need an admin. */
const SERVER_REQUESTS = new Set(['approval', 'clarify'])
const ADMIN_SERVER_REQUESTS = new Set(['sudo', 'secret'])
/** Frames not written to the audit log (heartbeats). */
const QUIET = new Set(['gateway.ping', 'client.capabilities'])

// ---------------------------------------------------------------- shared session directory

/**
 * Which profile each session id was seen under, across every socket and HTTP call of this bridge.
 * Used to refuse a session id the bridge knows belongs to another profile. Ids repeat across
 * profiles, so a session may have several. Bounded: the oldest ids are forgotten first.
 */
export class SessionDirectory {
  private owners = new Map<string, Set<string>>()
  constructor(private max = 50_000) {}

  learn(profile: string, sid: unknown) {
    if (typeof sid !== 'string' || !sid) return
    const set = this.owners.get(sid) ?? new Set<string>()
    set.add(profile)
    this.owners.delete(sid)
    this.owners.set(sid, set)
    while (this.owners.size > this.max) this.owners.delete(this.owners.keys().next().value!)
  }

  /** True when the id is known and none of its known profiles is *profile*. */
  foreign(profile: string, sid: string): boolean {
    const set = this.owners.get(sid)
    return !!set && !set.has(profile)
  }
}

// ---------------------------------------------------------------- per-socket filter

type Pending = { method: string; profile?: string; sessionId?: string; wasAttached?: boolean }

const idKey = (id: unknown): string | null =>
  typeof id === 'string' && id.length > 0 && id.length <= 128 ? `s:${id}` : Number.isSafeInteger(id) ? `n:${id}` : null

const basename = (p: string) => p.split('/').pop() ?? p

export class TeamFilter {
  /** Requests forwarded to the gateway, awaiting a reply (by id). */
  readonly pending = new Map<string, Pending>()
  /** Server requests forwarded to the browser, awaiting its answer (by id). */
  readonly serverRequests = new Map<string, { method: string; sessionId: string; profile: string }>()
  /** Sessions this socket attached to → the profile it attached under. */
  readonly sessions = new Map<string, string>()

  constructor(
    private user: () => FilterUser | null,
    private directory: SessionDirectory,
    /** Image paths the image-upload route returned to this user: the only ones prompt.submit may attach. */
    private uploads: () => ReadonlySet<string>,
    private limits = LIMITS
  ) {}

  private deny(id: unknown, reason: string, extra: Partial<AuditRecord> = {}, code = 4003, detail?: string): ClientVerdict {
    const replyId = idKey(id) ? id : null
    return {
      toClient: JSON.stringify({ jsonrpc: '2.0', id: replyId, error: { code, message: reason, data: { reason, ...(detail ? { detail } : {}) } } }),
      audit: { kind: 'denied', reason, ...extra }
    }
  }

  private allowedSession(sid: unknown): sid is string {
    const u = this.user()
    if (!u || typeof sid !== 'string') return false
    const profile = this.sessions.get(sid)
    return profile !== undefined && userMayUse(u, profile)
  }

  // -------------------------------------------------------------- client → gateway

  fromClient(raw: string): ClientVerdict {
    if (raw.length > this.limits.maxFrame) return this.deny(null, 'frame_too_large')
    const user = this.user()
    if (!user) return this.deny(null, 'not_logged_in')
    let m: unknown
    try { m = JSON.parse(raw) } catch { return this.deny(null, 'parse_error', {}, -32700) }
    if (Array.isArray(m)) return this.deny(null, 'batch_not_allowed', {}, -32600)
    if (!isObj(m)) return this.deny(null, 'invalid_request', {}, -32600)
    if (!('method' in m)) return this.clientResponse(m, user)

    const { id, method } = m
    if (typeof method !== 'string' || method.length > 64) return this.deny(id, 'invalid_request', {}, -32600)
    const key = idKey(id)
    if (!key) return this.deny(null, 'invalid_request', { method }, -32600, 'requests need a string or integer id')
    const spec = Object.hasOwn(METHODS, method) ? METHODS[method] : undefined
    if (!spec) return this.deny(id, 'method_not_allowed', { method })
    if (raw.length > this.limits.maxSmallFrame && method !== 'file.attach') return this.deny(id, 'frame_too_large', { method })
    const params = m.params ?? {}
    if (!isObj(params)) return this.deny(id, 'invalid_params', { method })

    // Closed param set: profile and session_id only where the method takes them.
    const fields: Record<string, [Check, boolean]> = { ...spec.params }
    if (spec.profile) fields.profile = [() => true, true]
    if (spec.session) fields.session_id = [SESSION_ID, true]
    // Own keys only: `k in fields` would let `constructor`, `toString`… through.
    for (const k of Object.keys(params)) if (!Object.hasOwn(fields, k)) return this.deny(id, 'invalid_params', { method }, 4003, `unexpected param "${k}"`)
    const profile = params.profile
    if (spec.profile) {
      if (profile === undefined) return this.deny(id, 'profile_required', { method })
      if (!userMayUse(user, profile)) return this.deny(id, 'profile_not_allowed', { method, profile: typeof profile === 'string' ? profile.slice(0, 64) : undefined })
    }
    for (const [k, [check, required]] of Object.entries(fields)) {
      if (k === 'profile') continue
      if (Object.hasOwn(params, k) ? !check(params[k]) : required) return this.deny(id, 'invalid_params', { method, profile: profile as string }, 4003, `invalid param "${k}"`)
    }

    const sid = params.session_id as string | undefined
    const ctx = { method, profile: profile as string | undefined, session_id: sid }
    if (spec.session === 'attached' && (this.sessions.get(sid!) !== profile)) return this.deny(id, 'session_not_allowed', ctx, 4003, 'attach to the session first')
    if (spec.session === 'resume' && this.directory.foreign(profile as string, sid!)) return this.deny(id, 'session_not_allowed', ctx)

    if (method === 'prompt.submit' && params.attachments) {
      const ok = this.uploads()
      if (!(params.attachments as { path: string }[]).every(a => ok.has(a.path))) return this.deny(id, 'attachment_not_allowed', ctx, 4003, 'attach images through the upload route')
    }
    if (method === 'approval.respond' && params.choice === 'always' && !user.admin) return this.deny(id, 'choice_not_allowed', ctx, 4003, 'permanent approvals need an admin')
    if (this.pending.has(key)) return this.deny(id, 'duplicate_id', ctx)

    const wasAttached = method === 'session.resume' ? this.sessions.get(sid!) === profile : undefined
    // An attach is ours from the moment it is sent: its first events may beat its reply.
    if (method === 'session.resume') this.sessions.set(sid!, profile as string)
    this.pending.set(key, { method, profile: profile as string | undefined, sessionId: sid, wasAttached })
    while (this.pending.size > this.limits.maxPending) this.pending.delete(this.pending.keys().next().value!)

    let audit: AuditRecord | undefined
    if (method === 'approval.respond') audit = { kind: 'response', ...ctx, choice: params.choice as string }
    else if (method === 'clarify.respond') audit = { kind: 'response', ...ctx, answer: String(params.answer).slice(0, this.limits.auditText) }
    else if (!QUIET.has(method)) {
      audit = { kind: 'rpc', ...ctx }
      if (method === 'prompt.submit') {
        audit.text = String(params.text).slice(0, this.limits.auditText)
        if (params.attachments) audit.attachments = (params.attachments as { path: string }[]).map(a => basename(a.path))
      }
      if (method === 'file.attach') audit.attachments = [params.name as string]
    }
    return { toGateway: JSON.stringify({ jsonrpc: '2.0', id, method, params }), audit }
  }

  /** The browser answering a server request (`{id, result|error}`, no method). */
  private clientResponse(m: Record<string, unknown>, user: FilterUser): ClientVerdict {
    const key = idKey(m.id)
    const sr = key ? this.serverRequests.get(key) : undefined
    if (!key || !sr) return { audit: { kind: 'denied', reason: 'unknown_reply_id' } }
    const ctx = { method: sr.method, profile: sr.profile, session_id: sr.sessionId }
    if (!this.allowedSession(sr.sessionId)) return { audit: { kind: 'denied', reason: 'session_not_allowed', ...ctx } }
    const hasResult = 'result' in m, hasError = 'error' in m
    if (hasResult === hasError || (hasResult && !isObj(m.result)) || (hasError && !isObj(m.error))) return { audit: { kind: 'denied', reason: 'invalid_reply', ...ctx } }
    const result = m.result as Record<string, unknown> | undefined
    if (sr.method === 'approval' && result?.choice === 'always' && !user.admin) return { audit: { kind: 'denied', reason: 'choice_not_allowed', ...ctx } }
    this.serverRequests.delete(key)
    const audit: AuditRecord = { kind: 'response', ...ctx }
    if (sr.method === 'approval') audit.choice = typeof result?.choice === 'string' ? result.choice : hasError ? 'error' : undefined
    if (sr.method === 'clarify') audit.answer = result ? JSON.stringify(result.answers ?? result).slice(0, this.limits.auditText) : 'error'
    // sudo / secret: the value is never logged.
    return { toGateway: JSON.stringify({ jsonrpc: '2.0', id: m.id, ...(hasError ? { error: m.error } : { result }) }), audit }
  }

  // -------------------------------------------------------------- gateway → client

  fromGateway(raw: string): GatewayVerdict {
    let m: unknown
    try { m = JSON.parse(raw) } catch { return {} }
    if (!isObj(m)) return {}
    const user = this.user()
    if (!user) return {}

    if (m.method === 'event') {
      const p = isObj(m.params) ? m.params : null
      if (!p || typeof p.type !== 'string') return {}
      const sid = p.session_id
      if (typeof sid === 'string' && sid) {
        if (!this.allowedSession(sid)) return {}
        if (p.type === 'request.cancel' && isObj(p.payload)) { const k = idKey(p.payload.id); if (k) this.serverRequests.delete(k) }
        if (p.type === 'approval.request' && !user.admin && isObj(p.payload)) {
          return { toClient: JSON.stringify({ ...m, params: { ...p, payload: withoutAlways(p.payload) } }) }
        }
        return { toClient: raw }
      }
      return SESSIONLESS_EVENTS.has(p.type) ? { toClient: raw } : {}
    }

    if (typeof m.method === 'string' && m.id !== undefined && m.id !== null) {
      const d = this.serverRequest(m, user)
      return { toClient: d.frame ? JSON.stringify(d.frame) : undefined, toGateway: d.answer ? [JSON.stringify(d.answer)] : undefined, audit: [d.audit] }
    }

    const key = idKey(m.id)
    const p = key ? this.pending.get(key) : undefined
    if (!key || !p) return {}
    this.pending.delete(key)
    if (!isObj(m.result)) {
      if (p.method === 'session.resume' && !p.wasAttached && p.sessionId) this.sessions.delete(p.sessionId)
      return { toClient: raw }
    }
    const r = m.result
    const profile = p.profile!
    switch (p.method) {
      case 'profiles.list': {
        const list = Array.isArray(r.profiles) ? r.profiles.filter(x => isObj(x) && userMayUse(user, x.name)) : []
        return { toClient: JSON.stringify({ ...m, result: { ...r, profiles: list } }) }
      }
      case 'session.create':
        if (typeof r.session_id === 'string' && r.session_id) { this.sessions.set(r.session_id, profile); this.directory.learn(profile, r.session_id) }
        return { toClient: raw }
      case 'session.list':
        if (Array.isArray(r.sessions)) for (const row of r.sessions) if (isObj(row)) { this.directory.learn(profile, row.session_id); this.directory.learn(profile, row.id) }
        return { toClient: raw }
      case 'session.detach':
        if (p.sessionId) this.sessions.delete(p.sessionId)
        return { toClient: raw }
      case 'session.resume': {
        this.directory.learn(profile, p.sessionId)
        if (typeof r.session_id === 'string' && r.session_id) { this.sessions.set(r.session_id, profile); this.directory.learn(profile, r.session_id) }
        const answers: string[] = [], audit: AuditRecord[] = []
        const out: Record<string, unknown> = { ...r }
        if (Array.isArray(r.open_requests)) {
          out.open_requests = r.open_requests.flatMap(f => {
            if (!isObj(f) || typeof f.method !== 'string') return []
            const d = this.serverRequest(f, user)
            if (d.answer) answers.push(JSON.stringify(d.answer))
            audit.push(d.audit)
            return d.frame ? [d.frame] : []
          })
        }
        if (!user.admin && Array.isArray(r.prompts)) out.prompts = r.prompts.map(x => (isObj(x) && x.kind !== 'clarify' ? withoutAlways(x) : x))
        return { toClient: JSON.stringify({ ...m, result: out }), toGateway: answers.length ? answers : undefined, audit }
      }
      default:
        return { toClient: raw }
    }
  }

  /** One gateway → browser server request: forward it (recording its id), answer it empty, or drop it. */
  private serverRequest(m: Record<string, unknown>, user: FilterUser): { frame?: Record<string, unknown>; answer?: Record<string, unknown>; audit: AuditRecord } {
    const method = m.method as string
    const params = isObj(m.params) ? m.params : {}
    const sid = params.session_id
    const key = idKey(m.id)
    if (!key || !this.allowedSession(sid)) return { audit: { kind: 'denied', reason: 'server_request_unattributed', method, session_id: typeof sid === 'string' ? sid : undefined } }
    const ctx = { method, session_id: sid, profile: this.sessions.get(sid) }
    const empty = { jsonrpc: '2.0', id: m.id, result: method === 'clarify' ? {} : { value: '' } }
    if (ADMIN_SERVER_REQUESTS.has(method) && !user.admin) return { answer: empty, audit: { kind: 'denied', reason: 'admin_only', ...ctx } }
    if (!SERVER_REQUESTS.has(method) && !ADMIN_SERVER_REQUESTS.has(method)) return { answer: empty, audit: { kind: 'denied', reason: 'server_request_not_supported', ...ctx } }
    this.serverRequests.set(key, { method, sessionId: sid, profile: ctx.profile! })
    while (this.serverRequests.size > this.limits.maxPending) this.serverRequests.delete(this.serverRequests.keys().next().value!)
    const frame = method === 'approval' && !user.admin ? { ...m, params: withoutAlways(params) } : m
    return { frame, audit: { kind: 'server_request', ...ctx } }
  }
}

/** An approval without the permanent option. */
function withoutAlways(p: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...p, allow_permanent: false }
  if (Array.isArray(p.choices)) out.choices = p.choices.filter(c => c !== 'always')
  return out
}
