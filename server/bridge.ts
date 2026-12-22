/**
 * Atalaya local bridge.
 *
 * - Keeps ONE fixed SSH tunnel to the Hermes gateway (127.0.0.1:9120 on the server).
 * - Keeps ONE `hermes gateway tickets --serve --json` channel open to request tickets without
 *   opening new SSH sessions (each ticket is single-use and expires in ~30 s).
 * - For each browser tab, opens a WebSocket to the gateway with an `interactive` ticket
 *   (valid for all profiles) and forwards JSON-RPC frames verbatim in both directions.
 *
 * Listens only on 127.0.0.1 and only accepts connections from known local origins.
 * Never writes tickets to logs.
 *
 * Team mode (only when a team file exists, see docs/team-mode.md): several named users log in from
 * their browsers; every route and socket needs a session, each socket's frames go through the
 * team filter (server/team/filter.ts) and everything is written to the audit log.
 */
import { spawn, type ChildProcessWithoutNullStreams, type ChildProcess } from 'node:child_process'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { connect as tcpConnect } from 'node:net'
import { readFile, stat } from 'node:fs/promises'
import { appendFileSync, mkdirSync, readFileSync, renameSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import readline from 'node:readline'
import { WebSocket, WebSocketServer } from 'ws'
import { TeamRuntime, type Auth } from './team/runtime'
import { teamConfigPath, userMayUse, fileRootsFor } from './team/config'
import { TeamFilter, LIMITS, type AuditRecord } from './team/filter'
import { checkFilePath, checkFilePathReal } from './team/paths'

/**
 * Local config: ~/.config/atalaya/config.json (or the path in ATALAYA_CONFIG).
 *   { "sshHost": "my-server" | "local", "hermesBin": "$HOME/.local/bin/hermes", "name": "Ana", "language": "en" | "es" }
 * Environment variables (ATALAYA_SSH_HOST, ATALAYA_NAME, ATALAYA_LANG, ...) override the file.
 */
type LocalConfig = { sshHost?: string; hermesBin?: string; name?: string; language?: string }
const CONFIG_PATH = process.env.ATALAYA_CONFIG ?? join(homedir(), '.config', 'atalaya', 'config.json')
const CONFIG: LocalConfig = (() => { try { return JSON.parse(readFileSync(CONFIG_PATH, 'utf8')) } catch { return {} } })()

const SSH_HOST = process.env.ATALAYA_SSH_HOST ?? CONFIG.sshHost ?? 'hermes'
// "local": the bridge runs on the Hermes server itself (no SSH tunnel; see docs/team-mode.md).
const LOCAL = SSH_HOST === 'local'
const REMOTE_PORT = Number(process.env.ATALAYA_REMOTE_PORT ?? 9120)
const TUNNEL_PORT = Number(process.env.ATALAYA_TUNNEL_PORT ?? 19130)
/** Where the gateway answers from this machine: the tunnel's end, or the gateway itself in local mode. */
const GATEWAY_PORT = LOCAL ? REMOTE_PORT : TUNNEL_PORT
const BRIDGE_PORT = Number(process.env.ATALAYA_BRIDGE_PORT ?? 4317)
const HERMES_BIN = process.env.ATALAYA_HERMES_BIN ?? CONFIG.hermesBin ?? '$HOME/.local/bin/hermes'
// In the desktop app, Tauri passes ATALAYA_DIST with the path to the built UI.
const DIST = process.env.ATALAYA_DIST ?? fileURLToPath(new URL('../dist', import.meta.url))
const PROD = process.env.NODE_ENV === 'production' || !!process.env.ATALAYA_DIST

const ALLOWED_ORIGINS = new Set([
  'http://localhost:5173', 'http://127.0.0.1:5173',
  `http://localhost:${BRIDGE_PORT}`, `http://127.0.0.1:${BRIDGE_PORT}`,
  'tauri://localhost', 'http://tauri.localhost'
])

const SSH_OPTS = ['-o', 'BatchMode=yes', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=3', '-o', 'ConnectTimeout=10']

// In the app the bridge also keeps ~/Library/Logs/Atalaya/bridge.log (rotated at 2 MB): without it,
// a connection drop leaves no trace when Atalaya is opened from the Finder.
const LOG_FILE = process.env.ATALAYA_DIST ? join(homedir(), 'Library', 'Logs', 'Atalaya', 'bridge.log') : null
if (LOG_FILE) try { mkdirSync(join(homedir(), 'Library', 'Logs', 'Atalaya'), { recursive: true }) } catch { /* no log dir */ }
const log = (...args: unknown[]) => {
  const line = `[bridge ${new Date().toISOString().slice(0, 19).replace('T', ' ')}Z] ${args.map(a => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')}`
  console.log(line)
  if (!LOG_FILE) return
  try {
    if ((statSync(LOG_FILE, { throwIfNoEntry: false })?.size ?? 0) > 2_000_000) renameSync(LOG_FILE, LOG_FILE + '.1')
    appendFileSync(LOG_FILE, line + '\n')
  } catch { /* logging never breaks the bridge */ }
}
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

// Team mode: on when the team file exists. An invalid file stops the bridge (fail closed).
const TEAM = (() => {
  try { return TeamRuntime.load(teamConfigPath(), log) } catch (e) { log((e as Error).message); process.exit(1) }
})()
const originAllowed = (origin: string) => ALLOWED_ORIGINS.has(origin) || !!TEAM?.cfg.publicOrigins.includes(origin)

// Traffic by kind over the tunnel, summarised once a minute (only minutes above 1 MB).
const traffic = new Map<string, { n: number; b: number }>()
const count = (kind: string, bytes: number) => { const e = traffic.get(kind) ?? { n: 0, b: 0 }; e.n++; e.b += bytes; traffic.set(kind, e) }
setInterval(() => {
  const total = [...traffic.values()].reduce((a, e) => a + e.b, 0)
  if (total > 1_048_576) log(`traffic last minute: ${(total / 1048576).toFixed(1)} MB —`, [...traffic].sort((a, b) => b[1].b - a[1].b).slice(0, 6).map(([k, e]) => `${k} ${e.n}× ${(e.b / 1048576).toFixed(1)} MB`).join(' | '))
  traffic.clear()
}, 60_000).unref()

// ---------------------------------------------------------------- SSH tunnel

class Tunnel {
  private proc: ChildProcess | null = null
  private starting: Promise<void> | null = null

  ensure(): Promise<void> {
    if (LOCAL) return Promise.resolve()
    if (this.proc && this.proc.exitCode === null) return this.waitPort(4000)
    if (!this.starting) this.starting = this.start().finally(() => { this.starting = null })
    return this.starting
  }

  private async start() {
    log(`opening tunnel ${TUNNEL_PORT} → ${SSH_HOST}:${REMOTE_PORT}`)
    const proc = spawn('ssh', ['-N', ...SSH_OPTS, '-o', 'ExitOnForwardFailure=yes',
      '-L', `127.0.0.1:${TUNNEL_PORT}:127.0.0.1:${REMOTE_PORT}`, SSH_HOST], { stdio: ['ignore', 'ignore', 'pipe'] })
    this.proc = proc
    let stderr = ''
    proc.stderr?.on('data', d => { stderr += d.toString() })
    proc.on('exit', code => {
      if (this.proc === proc) this.proc = null
      log(`tunnel closed (code ${code})${stderr.trim() ? ': ' + stderr.trim().split('\n').pop() : ''}`)
    })
    await this.waitPort(15000)
  }

  private async waitPort(timeoutMs: number) {
    const until = Date.now() + timeoutMs
    while (Date.now() < until) {
      if (!this.proc || this.proc.exitCode !== null) throw new Error('The SSH tunnel did not start. Can you reach the server over SSH?')
      const ok = await new Promise<boolean>(res => {
        const s = tcpConnect(TUNNEL_PORT, '127.0.0.1')
        s.once('connect', () => { s.destroy(); res(true) })
        s.once('error', () => res(false))
      })
      if (ok) return
      await sleep(150)
    }
    throw new Error('The SSH tunnel did not respond in time')
  }

  stop() { this.proc?.kill() }
}

// ---------------------------------------------------------------- ticket channel

type TicketReply = { id: number; ok: boolean; ticket?: string; error?: { code: string; message: string } }

class TicketChannel {
  private proc: ChildProcessWithoutNullStreams | null = null
  private ready: Promise<void> | null = null
  private nextId = 1
  private pending = new Map<number, { resolve: (r: TicketReply) => void; reject: (e: Error) => void }>()

  private open(): Promise<void> {
    if (this.ready) return this.ready
    this.ready = new Promise<void>((resolve, reject) => {
      log('opening ticket channel')
      const proc = LOCAL
        ? spawn(HERMES_BIN.replace(/^(\$HOME|~)(?=\/)/, homedir()), ['gateway', 'tickets', '--serve', '--json'])
        : spawn('ssh', [...SSH_OPTS, SSH_HOST, `${HERMES_BIN} gateway tickets --serve --json`])
      this.proc = proc
      const timer = setTimeout(() => { reject(new Error('The gateway did not respond to the ticket request')); proc.kill() }, 25000)
      let stderr = ''
      proc.stderr.on('data', d => { stderr += d.toString() })
      readline.createInterface({ input: proc.stdout }).on('line', line => {
        let msg: any
        try { msg = JSON.parse(line) } catch { return }
        if (msg.type === 'hello') { clearTimeout(timer); log('gateway ready, instance', String(msg.endpoint?.instance_id ?? '').slice(0, 8)); resolve(); return }
        if (msg.type === 'error') { clearTimeout(timer); reject(new Error(`Gateway unavailable: ${msg.error?.message ?? msg.error?.code}`)); return }
        const p = this.pending.get(msg.id)
        if (p) { this.pending.delete(msg.id); p.resolve(msg) }
      })
      proc.on('error', e => {  // the hermes binary (local mode) or ssh could not start
        clearTimeout(timer)
        if (this.proc === proc) { this.proc = null; this.ready = null }
        reject(new Error(`Could not start the ticket channel: ${e.message}`))
      })
      proc.on('exit', code => {
        clearTimeout(timer)
        if (this.proc === proc) { this.proc = null; this.ready = null }
        for (const p of this.pending.values()) p.reject(new Error('Ticket channel closed'))
        this.pending.clear()
        reject(new Error(`Ticket channel closed (code ${code})${stderr.trim() ? ': ' + stderr.trim().split('\n').pop() : ''}`))
      })
    })
    this.ready.catch(() => { this.ready = null })
    return this.ready
  }

  async ticket(purpose: 'interactive' | 'native-http', profile?: string, retry = true): Promise<string> {
    await this.open()
    const id = this.nextId++
    const reply = await new Promise<TicketReply>((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.proc!.stdin.write(JSON.stringify(profile ? { id, purpose, profile } : { id, purpose }) + '\n')
      setTimeout(() => { if (this.pending.delete(id)) reject(new Error('Ticket: no response')) }, 10000)
    })
    if (reply.ok && reply.ticket) return reply.ticket
    if (retry && reply.error?.code === 'ticket_unavailable') { this.restart(); return this.ticket(purpose, profile, false) }
    throw new Error(`Ticket rejected: ${reply.error?.code ?? 'unknown'}`)
  }

  restart() { this.proc?.kill(); this.proc = null; this.ready = null }
  stop() { this.proc?.stdin.end(); this.proc?.kill() }
}

const tunnel = new Tunnel()
const tickets = new TicketChannel()

async function openUpstream(): Promise<WebSocket> {
  await tunnel.ensure()
  const ticket = await tickets.ticket('interactive')
  const ws = new WebSocket(`ws://127.0.0.1:${GATEWAY_PORT}/api/ws`, ['hermes-gateway-v1', `hermes-gateway-ticket.${ticket}`])
  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => { ws.terminate(); reject(new Error('The gateway did not open the socket in time')) }, 15000)
    ws.once('open', () => { clearTimeout(t); resolve() })
    ws.once('unexpected-response', (_req, res) => { clearTimeout(t); reject(new Error(`The gateway rejected the socket (HTTP ${res.statusCode})`)) })
    ws.once('error', e => { clearTimeout(t); reject(e) })
  })
  return ws
}

// ---------------------------------------------------------------- gateway HTTP

/** An HTTP request to the gateway with a single-use ticket for that profile. */
async function gatewayHttp(method: 'GET' | 'PATCH' | 'POST', path: string, profile: string, body?: unknown) {
  await tunnel.ensure()
  const ticket = await tickets.ticket('native-http', profile)
  const res = await fetch(`http://127.0.0.1:${GATEWAY_PORT}${path}`, {
    method,
    headers: { 'X-Hermes-Gateway-Ticket': ticket, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined
  })
  const text = await res.text()
  count(`http ${path.split('?')[0]}`, text.length)
  if (!res.ok) throw Object.assign(new Error(`Gateway ${res.status}: ${text.slice(0, 200)}`), { status: res.status })
  return text ? JSON.parse(text) : {}
}

const HIDDEN_SOURCES = 'acp,cron,kanban,oneshot,subagent,tool'
const PROFILE_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/i
const ROW_FIELDS = ['id', 'runtime_revision', 'title', 'preview', 'profile', 'source', 'started_at', 'last_active', 'ended_at', 'message_count', 'unread', 'is_active', 'pinned', 'archived', 'parent_session_id'] as const

/** GET /api/hermes/conversations?profile=x&limit=n — a profile's recent conversations (≈0.4 s). */
// Every window asks for the same lists: share them for a few seconds (and share in-flight requests).
const convCache = new Map<string, { at: number; rows: Promise<any[]> }>()
function conversations(profile: string, limit: number) {
  const key = `${profile}|${limit}`
  const hit = convCache.get(key)
  if (hit && Date.now() - hit.at < 8000) return hit.rows
  const rows = fetchConversationRows(profile, limit)
  convCache.set(key, { at: Date.now(), rows })
  rows.catch(() => convCache.delete(key))
  return rows
}

async function fetchConversationRows(profile: string, limit: number) {
  // Same automatic sources Hermes Desktop keeps out of its recents: cron runs (shown under
  // "Scheduled"), kanban dispatcher workers, subagents, one-shot runs, tool and editor (ACP) sessions.
  // Messaging threads (Telegram, Slack…) stay: Atalaya keeps every conversation in one list.
  const q = new URLSearchParams({ recents_profile: profile, recents_limit: String(limit), recents_exclude: HIDDEN_SOURCES, cron_limit: '1', messaging_limit: '1' })
  const data = await gatewayHttp('GET', `/api/profiles/sessions/sidebar?${q}`, profile)
  const rows: any[] = data?.recents?.sessions ?? []
  return rows.map(r => Object.fromEntries(ROW_FIELDS.map(k => [k, r[k] ?? null])))
}

// Types that can run code if opened directly: served in a sandboxed origin.
const ACTIVE_TYPES = /^(text\/html|application\/xhtml\+xml|image\/svg\+xml|application\/xml|text\/xml)/i

/**
 * GET /api/hermes/file?path=/abs/path&profile=p&download=1
 * Streams the gateway's `/api/files/download` (honors its path and size policy).
 */
async function serveFile(url: URL, res: ServerResponse, checkedPath?: string) {
  const path = checkedPath ?? url.searchParams.get('path') ?? ''
  const profile = url.searchParams.get('profile') ?? undefined
  if (!path || path.includes('\0') || !(path.startsWith('/') || path.startsWith('~/'))) { json(res, 400, { error: 'invalid path' }); return }
  if (profile && !PROFILE_RE.test(profile)) { json(res, 400, { error: 'invalid profile' }); return }
  await tunnel.ensure()
  const ticket = await tickets.ticket('native-http', profile)
  const q = new URLSearchParams({ path })
  if (profile) q.set('profile', profile)
  const upstream = await fetch(`http://127.0.0.1:${GATEWAY_PORT}/api/files/download?${q}`, { headers: { 'X-Hermes-Gateway-Ticket': ticket } })
  if (!upstream.ok || !upstream.body) {
    const text = await upstream.text().catch(() => '')
    let detail = text
    try { detail = JSON.parse(text).detail ?? text } catch { /* plain text */ }
    json(res, upstream.status === 401 ? 502 : upstream.status, { error: String(detail).slice(0, 200) })
    return
  }
  const type = upstream.headers.get('content-type') ?? 'application/octet-stream'
  const name = path.split('/').pop() ?? 'file'
  const headers: Record<string, string> = {
    'content-type': type,
    'x-content-type-options': 'nosniff',
    'cache-control': 'private, max-age=60',
    'content-disposition': `${url.searchParams.get('download') ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(name)}`
  }
  const len = upstream.headers.get('content-length')
  if (len) headers['content-length'] = len
  count(`file ${type.split(';')[0]}`, Number(len) || 0)
  if (ACTIVE_TYPES.test(type)) headers['content-security-policy'] = 'sandbox allow-scripts allow-popups; default-src * data: blob: \'unsafe-inline\' \'unsafe-eval\''
  res.writeHead(200, headers)
  const { Readable } = await import('node:stream')
  Readable.fromWeb(upstream.body as any).on('error', () => res.destroy()).pipe(res)
}

const json = (res: ServerResponse, status: number, body: unknown) =>
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(body))

async function readBody(req: IncomingMessage, max = 64_000): Promise<any> {
  let raw = ''
  for await (const chunk of req) { raw += chunk; if (raw.length > max) throw Object.assign(new Error('File too large'), { status: 413 }) }
  return raw ? JSON.parse(raw) : {}
}

async function handleApi(req: IncomingMessage, res: ServerResponse) {
  // CSRF protection: only known origins (a same-origin GET may omit Origin).
  const origin = req.headers.origin
  if (origin && !originAllowed(origin)) { json(res, 403, { error: 'origin not allowed' }); return }
  if (req.method !== 'GET' && !origin) { json(res, 403, { error: 'missing origin' }); return }
  const url = new URL(req.url ?? '/', 'http://x')
  try {
    if (url.pathname.startsWith('/api/atalaya/')) {
      if (!TEAM) {
        if (req.method === 'GET' && url.pathname === '/api/atalaya/me') json(res, 200, { team: false })
        else json(res, 404, { error: 'not found' })
      } else if (!(await TEAM.handle(req, res, url, json, readBody))) json(res, 404, { error: 'not found' })
      return
    }
    // Team mode: every /api/hermes route needs a session, and profiles are checked per route.
    let auth: Auth | null = null
    if (TEAM) {
      auth = TEAM.auth(req)
      if (!auth) { json(res, 401, { error: 'not logged in' }); return }
    }
    const user = auth?.user.name ?? null
    const audit = (entry: Omit<AuditRecord, 'kind'> & { kind: AuditRecord['kind'] | 'http'; path?: string }) => { if (TEAM) TEAM.write(req, user, { path: url.pathname, ...entry }) }
    /** In team mode, false (and a 403) when the user may not use this profile. */
    const mayUse = (profile: unknown, extra: Partial<AuditRecord> = {}) => {
      if (!auth || userMayUse(auth.user, profile)) return true
      audit({ kind: 'denied', reason: 'profile_not_allowed', profile: typeof profile === 'string' ? profile.slice(0, 64) : undefined, ...extra })
      json(res, 403, { error: 'profile not allowed' })
      return false
    }

    if (req.method === 'POST' && url.pathname === '/api/hermes/client-log') {
      // The UI reports why its connection dropped (it cannot write files itself).
      const { window: win, message } = await readBody(req, 4000)
      log(`[ui ${String(win ?? '?').slice(0, 20)}${user ? ` ${user}` : ''}]`, String(message ?? '').replace(/[\r\n]+/g, ' ').slice(0, 500))
      json(res, 200, { ok: true })
      return
    }
    if (req.method === 'GET' && url.pathname === '/api/hermes/conversations') {
      const profile = url.searchParams.get('profile') ?? ''
      const limit = Math.min(Math.max(Number(url.searchParams.get('limit') ?? 30) || 30, 1), 200)
      if (!PROFILE_RE.test(profile)) { json(res, 400, { error: 'invalid profile' }); return }
      if (!mayUse(profile)) return
      const sessions = await conversations(profile, limit)
      if (TEAM) for (const r of sessions) TEAM.directory.learn(profile, r.id)
      json(res, 200, { profile, sessions })
      return
    }
    if (req.method === 'POST' && url.pathname === '/api/hermes/read') {
      const { profile, session_id, unread, revision } = await readBody(req)
      if (!PROFILE_RE.test(profile ?? '') || typeof session_id !== 'string' || !session_id) { json(res, 400, { error: 'invalid parameters' }); return }
      if (!mayUse(profile, { session_id })) return
      if (TEAM?.directory.foreign(profile, session_id)) { audit({ kind: 'denied', reason: 'session_not_allowed', profile, session_id }); json(res, 403, { error: 'session not allowed' }); return }
      audit({ kind: 'http', profile, session_id })
      // Write with concurrency control: request_id + expected revision. If the revision sent by
      // the UI is stale, the row is re-read and the write retried once.
      const patch = (expected_revision: number) => gatewayHttp('PATCH', `/api/sessions/${encodeURIComponent(session_id)}`, profile,
        { unread: !!unread, profile, request_id: crypto.randomUUID(), expected_revision })
      // The sidebar endpoint caches by params: a random limit forces fresh data.
      const current = async () => (await conversations(profile, 150 + Math.floor(Math.random() * 50))).find(r => r.id === session_id)?.runtime_revision as number | undefined
      let rev: number | undefined = Number.isInteger(revision) ? revision : await current()
      if (rev === undefined) { json(res, 404, { error: 'session not found' }); return }
      try { await patch(rev) } catch (e: any) {
        if (e?.status !== 409) throw e
        rev = await current()
        if (rev === undefined) throw e
        await patch(rev)
      }
      json(res, 200, { ok: true })
      return
    }
    if (req.method === 'GET' && url.pathname === '/api/hermes/config') {
      if (auth) json(res, 200, { name: auth.user.displayName ?? auth.user.name, sshHost: null, language: process.env.ATALAYA_LANG ?? CONFIG.language ?? null, team: true })
      else json(res, 200, { name: process.env.ATALAYA_NAME ?? CONFIG.name ?? null, sshHost: SSH_HOST, language: process.env.ATALAYA_LANG ?? CONFIG.language ?? null })
      return
    }
    if (req.method === 'POST' && url.pathname === '/api/hermes/image-upload') {
      // Image to attach to a message: Hermes stores it in the profile and returns its path,
      // which is then sent in prompt.submit as attachments: [{path, mime}].
      const { profile, data_url, filename } = await readBody(req, 40_000_000)
      if (!PROFILE_RE.test(profile ?? '') || typeof data_url !== 'string' || !data_url.startsWith('data:image/')) { json(res, 400, { error: 'invalid image' }); return }
      if (!mayUse(profile)) return
      const r = await gatewayHttp('POST', `/api/chat/image-upload?profile=${encodeURIComponent(profile)}`, profile, { data_url, filename: String(filename ?? 'image').slice(0, 120) })
      if (TEAM && user) { TEAM.addUpload(user, r.path); audit({ kind: 'http', profile, attachments: [String(r.name ?? filename ?? 'image').slice(0, 120)] }) }
      json(res, 200, { path: r.path, mime: r.mime_type, name: r.name, bytes: r.bytes })
      return
    }
    if (req.method === 'GET' && url.pathname === '/api/hermes/file') {
      if (!TEAM || !auth) { await serveFile(url, res); return }
      const profile = url.searchParams.get('profile')
      if (!profile) { audit({ kind: 'denied', reason: 'profile_required' }); json(res, 400, { error: 'profile required' }); return }
      if (!PROFILE_RE.test(profile)) { json(res, 400, { error: 'invalid profile' }); return }
      if (!mayUse(profile)) return
      // The file must sit under one of the profile's roots; in local mode symlinks are resolved too.
      const roots = fileRootsFor(TEAM.cfg, profile)
      const raw = url.searchParams.get('path')
      const verdict = LOCAL ? await checkFilePathReal(raw, roots, homedir()) : checkFilePath(raw, roots, homedir())
      if (!verdict.ok) {
        audit({ kind: 'denied', reason: `file: ${verdict.reason}`, profile, attachments: [String(raw ?? '').slice(0, 300)] })
        json(res, 403, { error: verdict.reason })
        return
      }
      audit({ kind: 'http', profile, attachments: [verdict.path] })
      await serveFile(url, res, verdict.path)
      return
    }
    json(res, 404, { error: 'not found' })
  } catch (e: any) {
    log('API', url.pathname, 'failed:', e?.message)
    json(res, e?.status && e.status < 500 ? e.status : 502, { error: e?.message ?? String(e) })
  }
}

// ---------------------------------------------------------------- local server

const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json' }

async function serveStatic(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? '/', 'http://x')
  let path = normalize(join(DIST, decodeURIComponent(url.pathname)))
  if (!path.startsWith(DIST)) { res.writeHead(403).end(); return }
  try { if ((await stat(path)).isDirectory()) path = join(path, 'index.html') } catch { path = join(DIST, 'index.html') }
  try {
    const body = await readFile(path)
    res.writeHead(200, { 'content-type': MIME[extname(path)] ?? 'application/octet-stream' }).end(body)
  } catch { res.writeHead(404).end('Run `npm run build` first') }
}

const server = createServer((req, res) => {
  if (req.url === '/health') { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(TEAM ? { ok: true } : { ok: true, host: SSH_HOST })); return }
  if (req.url?.startsWith('/api/hermes/') || req.url?.startsWith('/api/atalaya/')) { void handleApi(req, res); return }
  if (PROD) { void serveStatic(req, res); return }
  res.writeHead(404).end('In development the UI is served by Vite at http://127.0.0.1:5173')
})

// Team mode: the login behind each accepted upgrade, for its 'connection' handler.
const socketAuth = new WeakMap<IncomingMessage, Auth>()

const wss = new WebSocketServer({
  server,
  path: '/ws',
  ...(TEAM ? { maxPayload: LIMITS.maxFrame } : {}),
  verifyClient: ({ origin, req }: { origin?: string; req: IncomingMessage }, done: (ok: boolean, code?: number) => void) => {
    if (origin && !originAllowed(origin)) { log('connection rejected from origin', origin); done(false, 403); return }
    if (TEAM) {
      const a = TEAM.auth(req)
      if (!a) { done(false, 401); return }
      socketAuth.set(req, a)
    }
    done(true)
  }
})

const status = (client: WebSocket, state: string, message?: string) => {
  if (client.readyState === WebSocket.OPEN) client.send(JSON.stringify({ jsonrpc: '2.0', method: 'atalaya.status', params: { state, message } }))
}

wss.on('connection', async (client, req) => {
  const queue: string[] = []
  let upstream: WebSocket | null = null
  let closed = false
  const methods = new Map<string, string>()  // request id → method, to name large replies in the log
  // Team mode: this socket's user and filter (every frame, both ways, goes through it).
  const auth = TEAM ? socketAuth.get(req) : undefined
  if (TEAM && !auth) { client.close(4401, 'not logged in'); return }
  const team = TEAM && auth ? TEAM : null
  const filter = team && auth ? new TeamFilter(() => team.filterUser(auth.user.name), team.directory, () => team.uploadsFor(auth.user.name)) : null
  const record = (r: AuditRecord | undefined) => { if (r && team && auth) team.write(req, auth.user.name, r) }
  if (team && auth) team.addSocket(auth.token, client)
  const toUpstream = (text: string) => { if (upstream?.readyState === WebSocket.OPEN) upstream.send(text); else queue.push(text) }
  client.on('message', data => {
    const raw = data.toString()
    const head = raw.slice(0, 200)
    const id = /"id":"([^"]{1,40})"/.exec(head)?.[1], method = /"method":"([^"]{1,60})"/.exec(head)?.[1]
    if (id && method) { methods.set(id, method); if (methods.size > 500) methods.delete(methods.keys().next().value!) }
    if (!filter) { toUpstream(raw); return }
    if (!team!.alive(auth!.token)) { client.close(4401, 'logged out'); return }
    const v = filter.fromClient(raw)
    record(v.audit)
    if (v.toClient && client.readyState === WebSocket.OPEN) client.send(v.toClient)
    if (v.toGateway) toUpstream(v.toGateway)
  })
  const opened = Date.now()
  client.on('close', (code, reason) => {
    closed = true
    if (team && auth) team.removeSocket(auth.token, client)
    log(`window socket closed (${code}${reason.toString() ? ' ' + reason.toString() : ''}) after ${Math.round((Date.now() - opened) / 1000)} s`)
    upstream?.close()
  })

  status(client, 'connecting')
  try {
    const t0 = Date.now()
    upstream = await openUpstream()
    if (closed) { upstream.close(); return }
    log(`socket opened in ${Date.now() - t0} ms`)
    for (const d of queue.splice(0)) upstream.send(d)
    upstream.on('message', d => {
      let text = d.toString()
      if (text.length > 2000) {
        const head = text.slice(0, 300)
        const method = /"method":"([^"]{1,60})"/.exec(head)?.[1]
        const id = /"id":"([^"]{1,40})"/.exec(head)?.[1] ?? /"id":"([^"]{1,40})"[^"]*$/.exec(text.slice(-300))?.[1]
        count(method === 'event' ? `event ${/"type":"([^"]{1,60})"/.exec(head)?.[1] ?? '?'}` : method ?? `reply ${(id && methods.get(id)) ?? '?'}`, text.length)
      } else count('small frames', text.length)
      // Big frames hold up everything else on the single SSH connection: note what they are.
      if (text.length > 256_000) {
        let m = '?'
        try {
          const o = JSON.parse(text)
          const id = o.id !== undefined ? String(o.id) : undefined
          m = o.method === 'event' ? `event ${o.params?.type}` : o.method ?? (id ? `reply to ${methods.get(id) ?? id}` : '?')
          const r = o.result ?? o.params?.payload
          if (r && typeof r === 'object') m += ` [${Object.keys(r).slice(0, 12).join(',')}]`
        } catch { /* not JSON */ }
        log(`large gateway frame: ${(text.length / 1048576).toFixed(1)} MB (${m})`)
      }
      if (filter) {
        const v = filter.fromGateway(text)
        for (const a of v.audit ?? []) record(a)
        for (const answer of v.toGateway ?? []) upstream?.send(answer)  // sudo/secret/unsupported: answered empty
        if (v.toClient === undefined) return
        text = v.toClient
      }
      if (client.readyState === WebSocket.OPEN) client.send(text)
    })
    upstream.on('close', (code, reason) => {
      log(`gateway closed the socket (${code} ${reason.toString()})`)
      if (client.readyState === WebSocket.OPEN) client.close(4000, 'upstream closed')
    })
    upstream.on('error', e => log('gateway socket error:', e.message))
    status(client, 'open')
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    log('could not connect:', message)
    status(client, 'error', message)
    client.close(4001, 'upstream failed')
  }
})

server.listen(BRIDGE_PORT, '127.0.0.1', () => {
  log(`listening on http://127.0.0.1:${BRIDGE_PORT} (${LOCAL ? `local gateway on port ${REMOTE_PORT}` : `SSH host: ${SSH_HOST}`})`)
  // Warm up the tunnel and channel so the first connection is instant.
  tunnel.ensure().then(() => tickets.ticket('native-http')).catch(e => log('warm-up failed:', e.message))
})

let stopping = false
const shutdown = () => {
  if (stopping) return
  stopping = true
  log('shutting down: tunnel and ticket channel')
  tickets.stop(); tunnel.stop(); server.close()
  setTimeout(() => process.exit(0), 150)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)

// In the desktop app the bridge is a Tauri child process: it shuts down when the app writes
// "quit" to it or, if the app dies abruptly, when it is orphaned (ppid 1).

if (process.env.ATALAYA_DIST) {
  readline.createInterface({ input: process.stdin }).on('line', l => { if (l.trim() === 'quit') shutdown() }).on('close', shutdown)
  const parent = process.ppid
  setInterval(() => { if (process.ppid !== parent || process.ppid === 1) shutdown() }, 1000).unref()
}
