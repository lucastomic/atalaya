import { create } from 'zustand'
import { Gateway, bridgeUrl, uuid, type GatewayEvent, type ServerRequest, type ConnState } from './gateway'
import { setProfileOrder, displayName } from './agents'
import { emitAll, focusWindow, isMainWindow, notify, onEvent as onAppEvent, openWindow, windowLabel } from './desktop'
import { modelLabel } from './models'
import { parseUserMessage } from './files'
import { tAll, t, getLang, setLang, type Lang } from './i18n'

export type Status = 'loading' | 'idle' | 'working' | 'approval' | 'done' | 'error'

export interface Profile { name: string; description?: string; display_name?: string; model?: string; is_default?: boolean }
export interface SessionRow { id: string; title?: string; preview?: string; last_reply?: string; message_count?: number; started_at?: number; last_active_at?: number; running?: boolean; source?: string }
/** A conversation from any agent, with its state according to Hermes. */
export interface Conversation {
  id: string; profile: string; title: string; preview: string; source: string
  startedAt: number; lastActive: number; messageCount: number
  unread: boolean; isActive: boolean; running: boolean; revision?: number
}
export interface CronJob { job_id: string; name: string; schedule: string; next_run_at?: string; last_status?: string; enabled?: boolean; state?: string; profile: string }
export interface ToolCall { id: string; name: string; preview?: string; summary?: string; duration?: number; done: boolean }
export type Item =
  | { kind: 'user'; id: string; text: string; attachments?: SentAttachment[] }
  | { kind: 'assistant'; id: string; text: string; streaming: boolean; segment?: number }
  | { kind: 'tools'; id: string; tools: ToolCall[] }
  | { kind: 'notice'; id: string; text: string; tone: 'info' | 'error' }
export interface ModelProvider { slug: string; name: string; models: string[]; is_current?: boolean }
export interface SentAttachment { name: string; kind: 'image' | 'file'; size?: number; preview?: string; path?: string }
export interface FileRef { key: string; path: string; profile?: string }
export interface QueuedMsg { id: string; text: string; attachments?: SentAttachment[]; admissionId?: string; sending?: boolean }
/** Canonical gateways publish approvals/clarifies as events, answered by prompt id (not a request frame). */
export interface CanonicalPrompt { sessionId: string; profile: string; promptId: string; generation: number }
export interface Ask { rpcId: string | number; method: string; params: any; profile?: string; canonical?: CanonicalPrompt }
export interface Pane {
  key: string
  profile: string
  sessionId?: string
  subscriptionId?: string
  title: string
  status: Status
  items: Item[]
  asks: Ask[]
  unread: boolean
  thinking: string | null
  turnHasAssistant: boolean
  /** Messages sent while the agent works: Hermes runs them as the next turns, in order. */
  queued: QueuedMsg[]
  /** Admission id of the turn running now (frames of other admissions, e.g. a cancelled one, are not this turn). */
  turnAdmission?: string
  model?: string
  provider?: string
  revision?: number
  generation?: number
  modelConfirm?: { model: string; provider: string; message: string; token?: string }
  error?: string
  /** Work the agent started that outlives its turn: delegated children and background shell processes. */
  subagents: Subagent[]
  processes: BgProcess[]
}

export type WorkStatus = 'running' | 'done' | 'failed' | 'stopped'
export interface Subagent { id: string; goal: string; status: WorkStatus; tool?: string; toolPreview?: string; tools: number; startedAt: number; endedAt?: number; summary?: string; model?: string }
export interface BgProcess { id: string; command: string; status: WorkStatus; exitCode?: number | null; startedAt: number; endedAt?: number; tail: string }

type Theme = 'dark' | 'light'
interface Persisted { panes: { profile: string; sessionId: string; title: string }[]; theme: Theme; inboxOpen?: boolean; sidebarOpen?: boolean; viewerWidth?: number }

interface State {
  conn: ConnState
  connError: string | null
  profiles: Profile[]
  conversations: Record<string, Conversation>
  convLoaded: boolean
  cron: CronJob[] | null
  panes: Pane[]
  focused: string | null
  launcher: { open: boolean; replace: boolean }
  switcher: boolean
  theme: Theme
  inboxOpen: boolean
  sidebarOpen: boolean
  viewer: { tabs: FileRef[]; active: string | null; width: number }
  orphanAsks: Ask[]
  modelOptions: Record<string, ModelProvider[]>
  /** Files dropped outside a pane, waiting for the pane that picks them up. */
  droppedFiles: { key: string | null; files: File[] } | null
  /** Name for the greeting, from ~/.config/atalaya/config.json. */
  userName: string | null
  /** UI language (system default, overridable via config.json `language`). */
  lang: Lang
  /** Conversations open in another Atalaya window (session id → window label). */
  elsewhere: Record<string, string>
  /** Pending approvals/questions in the other windows (for the Dock badge). */
  remoteNeeds: Record<string, number>
  /** Team mode (a shared bridge on the server): the logged-in user, or `needsLogin` before logging in. */
  team: { name: string; displayName: string } | null
  needsLogin: boolean
}

// Each window keeps its own panels; the main one keeps the original key.
const MAIN_KEY = 'atalaya.v1'
const STORAGE_KEY = isMainWindow() ? MAIN_KEY : `${MAIN_KEY}.${windowLabel()}`
export const MAX_ATTACHMENT = 25 * 1024 * 1024
const readDataUrl = (f: File) => new Promise<string>((resolve, reject) => {
  const r = new FileReader()
  r.onload = () => resolve(String(r.result))
  r.onerror = () => reject(r.error ?? new Error(t('store.readFileError')))
  r.readAsDataURL(f)
})
const read = (key: string): Partial<Persisted> => { try { return JSON.parse(localStorage.getItem(key) ?? '{}') } catch { return {} } }
// A new window starts with the main window's look (theme, rails) and no panels.
const load = (): Partial<Persisted> => {
  const own = read(STORAGE_KEY)
  if (STORAGE_KEY === MAIN_KEY || Object.keys(own).length) return own
  const { panes: _ignored, ...prefs } = read(MAIN_KEY)
  return prefs
}
const saved = load()

export const useStore = create<State>(() => ({
  conn: 'idle', connError: null, profiles: [], conversations: {}, convLoaded: false, cron: null, panes: [], focused: null,
  launcher: { open: false, replace: false }, switcher: false, theme: saved.theme ?? 'dark', inboxOpen: saved.inboxOpen ?? false, sidebarOpen: saved.sidebarOpen ?? true,
  viewer: { tabs: [], active: null, width: saved.viewerWidth ?? Math.round(Math.min(760, Math.max(420, (typeof window !== 'undefined' ? window.innerWidth : 1440) * 0.42))) }, orphanAsks: [], modelOptions: {}, droppedFiles: null, userName: null, lang: getLang(), elsewhere: {}, remoteNeeds: {},
  team: null, needsLogin: false
}))

const set = useStore.setState
const get = useStore.getState
let gw: Gateway
let started = false

/** Team mode: when the connection drops, check the login still holds; if not, show the login screen. */
let loginCheck: ReturnType<typeof setTimeout> | null = null
function checkLogin() {
  if (loginCheck || !get().team) return
  loginCheck = setTimeout(() => {
    loginCheck = null
    fetch('/api/atalaya/me').then(r => r.json()).then(me => { if (me?.team && !me.user) location.reload() }).catch(() => {})
  }, 1500)
}

// ---------------------------------------------------------------- windows

interface Presence { label: string; sessions: string[]; needs: number }
let lastPresence = ''
function announce(force = false) {
  const s = get()
  const p: Presence = { label: windowLabel(), sessions: s.panes.flatMap(x => (x.sessionId ? [x.sessionId] : [])), needs: s.panes.reduce((n, x) => n + x.asks.length, 0) }
  const key = JSON.stringify(p)
  if (!force && key === lastPresence) return
  lastPresence = key
  void emitAll('atalaya:presence', p)
}

function forgetWindow(label: string) {
  set(s => ({
    elsewhere: Object.fromEntries(Object.entries(s.elsewhere).filter(([, l]) => l !== label)),
    remoteNeeds: Object.fromEntries(Object.entries(s.remoteNeeds).filter(([l]) => l !== label))
  }))
}

function setupWindows() {
  const me = windowLabel()
  onAppEvent<Presence>('atalaya:presence', p => {
    if (!p || p.label === me) return
    set(s => ({
      elsewhere: { ...Object.fromEntries(Object.entries(s.elsewhere).filter(([, l]) => l !== p.label)), ...Object.fromEntries(p.sessions.map(id => [id, p.label])) },
      remoteNeeds: { ...s.remoteNeeds, [p.label]: p.needs }
    }))
  })
  onAppEvent('atalaya:presence-request', () => announce(true))
  onAppEvent<{ label: string; sessionId: string }>('atalaya:focus-session', r => {
    if (r?.label !== me) return
    const pane = get().panes.find(p => p.sessionId === r.sessionId)
    if (pane) actions.focus(pane.key)
  })
  onAppEvent<string>('atalaya:window-closed', label => {
    forgetWindow(label)
    // The main window clears what the closed window had saved.
    if (isMainWindow() && /^w-[a-z0-9]+$/i.test(label)) { try { localStorage.removeItem(`${MAIN_KEY}.${label}`) } catch { /* no storage */ } }
  })
  useStore.subscribe(() => announce())
  void emitAll('atalaya:presence-request', {})
  announce(true)
}

function persist() {
  const s = get()
  const data: Persisted = { theme: s.theme, inboxOpen: s.inboxOpen, sidebarOpen: s.sidebarOpen, viewerWidth: s.viewer.width, panes: s.panes.filter(p => p.sessionId).map(p => ({ profile: p.profile, sessionId: p.sessionId!, title: p.title })) }
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(data)) } catch { /* no storage */ }
}

const patchPane = (key: string, fn: (p: Pane) => Partial<Pane>) =>
  set(s => ({ panes: s.panes.map(p => (p.key === key ? { ...p, ...fn(p) } : p)) }))
const paneBySession = (sid?: string) => (sid ? get().panes.find(p => p.sessionId === sid) : undefined)

function newPane(profile: string, title = t('store.newSession')): Pane {
  return { key: uuid(), profile, title, status: 'loading', items: [], asks: [], unread: false, thinking: null, turnHasAssistant: false, queued: [], subagents: [], processes: [] }
}

function addPane(pane: Pane, replace: boolean) {
  set(s => {
    let panes = s.panes
    if (replace && s.focused) {
      const old = panes.find(p => p.key === s.focused)
      if (old) void detach(old)
      panes = panes.map(p => (p.key === s.focused ? pane : p))
    } else {
      panes = [...panes, pane]
      if (panes.length > 6) { void detach(panes[0]); panes = panes.slice(1) }
    }
    return { panes, focused: pane.key }
  })
}

// ---------------------------------------------------------------- transcript

function rowText(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) return content.map(c => (typeof c === 'string' ? c : c?.text ?? '')).join('')
  return ''
}

function itemsFromRows(rows: any[]): Item[] {
  const items: Item[] = []
  for (const row of rows ?? []) {
    const text = row.text ?? rowText(row.content)
    if (row.role === 'user') {
      if (!text) continue
      const parsed = parseUserMessage(text)
      const attachments: SentAttachment[] = parsed.files.map(f => ({ name: f.name, kind: f.kind, path: f.path }))
      items.push({ kind: 'user', id: uuid(), text: parsed.text, attachments: attachments.length ? attachments : undefined })
    }
    else if (row.role === 'assistant') {
      if (text) items.push({ kind: 'assistant', id: uuid(), text, streaming: false })
      for (const tc of row.tool_calls ?? []) pushTool(items, { id: tc.id ?? uuid(), name: tc.function?.name ?? tc.name ?? t('store.tool'), done: true })
    } else if (row.role === 'tool') {
      const name = row.name ?? row.tool_name ?? t('store.tool')
      const group = items[items.length - 1]
      const existing = group?.kind === 'tools' ? group.tools.find(t => t.name === name && !t.summary) : undefined
      if (existing) existing.summary = text.slice(0, 200)
      else pushTool(items, { id: uuid(), name, summary: text.slice(0, 200), done: true })
    }
  }
  return items
}

function pushTool(items: Item[], tool: ToolCall) {
  const last = items[items.length - 1]
  if (last?.kind === 'tools') last.tools = [...last.tools, tool]
  else items.push({ kind: 'tools', id: uuid(), tools: [tool] })
}

function endStreaming(items: Item[]): Item[] {
  return items.map(i => (i.kind === 'assistant' && i.streaming ? { ...i, streaming: false } : i))
}

// ---------------------------------------------------------------- events

function onEvent(ev: GatewayEvent) {
  if (ev.type === 'sessions.changed') { const pr = (ev as any).profile ?? ev.payload?.profile; scheduleRecents(typeof pr === 'string' ? pr : undefined); return }
  if (ev.type === 'request.cancel') { dropAsk(ev.payload?.id ?? (ev as any).id); return }
  const pane = paneBySession(ev.session_id)
  if (!pane) return
  const p = ev.payload ?? {}
  const focused = get().focused === pane.key
  const gen = (ev as any).execution_generation
  if (typeof gen === 'number' && gen !== pane.generation) patchPane(pane.key, () => ({ generation: gen }))
  const admission = (ev as any).admission_id
  if (admission && pane.queued.some(q => q.admissionId === admission)) promoteQueued(pane.key, admission)

  if (ev.type.startsWith('subagent.')) { onSubagent(pane.key, ev.type, p); return }
  if (ev.type === 'agent.terminal.output') { onTerminalOutput(pane.key, p); return }

  switch (ev.type) {
    case 'approval.request':
    case 'clarify.request':
      canonicalAsk(pane.sessionId!, pane.profile, { kind: ev.type.split('.')[0], ...p }, typeof gen === 'number' ? gen : pane.generation)
      break
    case 'approval.settled':
    case 'clarify.settled':
    case 'approval.cancelled':
      dropAsk(p.prompt_id ?? p.request_id)
      break
    case 'message.start': {
      // Hermes wakes the agent itself when background work ends; say why this turn started.
      const why = wakeReason(p)
      patchPane(pane.key, x => ({
        status: 'working', thinking: null, turnHasAssistant: false, error: undefined, turnAdmission: admission || undefined,
        items: why ? [...endStreaming(x.items), { kind: 'notice', id: uuid(), text: why, tone: 'info' }] : x.items
      }))
      if (p.display_kind === 'process_complete') void loadWork(pane.key)
      break
    }
    case 'thinking.delta':
      patchPane(pane.key, x => ({ thinking: p.text || x.thinking || '…' }))
      break
    case 'message.delta': {
      const text: string = p.text ?? ''
      if (!text) break
      patchPane(pane.key, x => {
        const items = [...x.items]
        const last = items[items.length - 1]
        if (last?.kind === 'assistant' && last.streaming && (last.segment ?? 0) === (p.segment ?? 0)) items[items.length - 1] = { ...last, text: last.text + text }
        else items.push({ kind: 'assistant', id: uuid(), text, streaming: true, segment: p.segment ?? 0 })
        return { items, status: x.status === 'approval' ? 'approval' : 'working', thinking: null, turnHasAssistant: true }
      })
      break
    }
    case 'tool.start':
      patchPane(pane.key, x => {
        const items = endStreaming(x.items)
        pushTool(items, { id: p.tool_id ?? uuid(), name: p.name ?? t('store.tool'), preview: p.preview ?? p.context ?? undefined, done: false })
        return { items, status: x.status === 'approval' ? 'approval' : 'working', thinking: null }
      })
      break
    case 'tool.complete':
      if (p.args?.background) void loadWork(pane.key) // a background process just started: learn its id
      patchPane(pane.key, x => {
        let items: Item[] = x.items.map(i => i.kind !== 'tools' ? i : { ...i, tools: i.tools.map(t => t.id === p.tool_id ? { ...t, done: true, duration: p.duration_s ?? undefined, summary: p.summary ?? undefined } : t) })
        if (typeof p.image_path === 'string' && p.image_path) items = [...items, { kind: 'assistant', id: uuid(), text: `MEDIA:${p.image_path}`, streaming: false }]
        return { items }
      })
      break
    case 'message.complete': {
      // A cancelled queued message also gets a (empty) completion: it is not the running turn.
      if (admission && pane.turnAdmission && admission !== pane.turnAdmission) break
      const finalText = typeof p.text === 'string' ? p.text : ''
      const failed = p.status === 'error' || !!p.error || !!p.failure_reason
      const interrupted = p.status === 'interrupted' || p.outcome === 'interrupted'
      patchPane(pane.key, x => {
        let items = endStreaming(x.items).map(i => i.kind === 'tools' ? { ...i, tools: i.tools.map(t => ({ ...t, done: true })) } : i)
        if (!x.turnHasAssistant && finalText) items = [...items, { kind: 'assistant', id: uuid(), text: finalText, streaming: false }]
        if (failed) items = [...items, { kind: 'notice', id: uuid(), text: p.error ?? p.failure_reason ?? t('store.turnError'), tone: 'error' }]
        if (interrupted) items = [...items, { kind: 'notice', id: uuid(), text: t('store.interrupted'), tone: 'info' }]
        return { items, status: failed ? 'error' : x.asks.length ? 'approval' : 'done', thinking: null, unread: !focused, model: p.usage?.model ?? x.model }
      })
      if (focused) markRead(pane)
      {
        const agent = displayName(pane.profile, get().profiles.find(x => x.name === pane.profile)?.display_name)
        const body = (finalText || '').replace(/^\s*MEDIA:.*$/gm, '').replace(/[#*`_>]/g, '').trim().slice(0, 140)
        void notify(failed ? t('store.notify.turnError', { agent }) : t('store.notify.replied', { agent }), body || pane.title)
      }
      break
    }
    case 'error':
      patchPane(pane.key, x => ({ status: 'error', thinking: null, items: [...endStreaming(x.items), { kind: 'notice', id: uuid(), text: p.message ?? t('store.error'), tone: 'error' }] }))
      break
    case 'session.info':
    case 'session.title':
      if (typeof p.title === 'string' && p.title) patchPane(pane.key, () => ({ title: p.title }))
      if (typeof p.model === 'string') patchPane(pane.key, () => ({ model: p.model }))
      if (typeof p.provider === 'string') patchPane(pane.key, () => ({ provider: p.provider }))
      break
  }
}

// ---------------------------------------------------------------- background work

const WAKE_KEYS: Record<string, string> = { async_delegation_complete: 'store.wake.subagent', process_complete: 'store.wake.process' }

/** Why Hermes started a turn on its own (a subagent or a background process ended), in the UI language. */
function wakeReason(p: any): string {
  if (!p.display_kind || typeof p.display_text !== 'string') return ''
  const key = WAKE_KEYS[p.display_kind]
  if (!key) return p.display_text
  const what = p.display_text.includes(':') ? p.display_text.slice(p.display_text.indexOf(':') + 1).trim() : ''
  return t(key, { what })
}

const SUBAGENT_END: Record<string, WorkStatus> = { completed: 'done', complete: 'done', success: 'done', ok: 'done', failed: 'failed', error: 'failed', timeout: 'failed', interrupted: 'stopped', cancelled: 'stopped', canceled: 'stopped' }
const TAIL_MAX = 4000

function onSubagent(key: string, type: string, p: any) {
  const id = typeof p.subagent_id === 'string' ? p.subagent_id : `${p.delegation_id ?? 'sa'}-${p.task_index ?? 0}`
  patchPane(key, x => {
    const prev = x.subagents.find(a => a.id === id)
    const cur: Subagent = prev ?? { id, goal: String(p.goal ?? ''), status: 'running', tools: 0, startedAt: Date.now(), model: p.model ?? undefined }
    let next: Subagent = { ...cur, goal: cur.goal || String(p.goal ?? '') }
    if (type === 'subagent.tool') next = { ...next, tool: p.tool_name ?? next.tool, toolPreview: p.tool_preview ?? p.text ?? undefined, tools: next.tools + 1 }
    if (type === 'subagent.progress' && typeof p.tool_count === 'number') next = { ...next, tools: Math.max(next.tools, p.tool_count) }
    if (type === 'subagent.complete') {
      next = { ...next, status: SUBAGENT_END[String(p.status ?? '').toLowerCase()] ?? 'done', endedAt: Date.now(), summary: p.summary ?? p.text ?? undefined, tool: undefined, toolPreview: undefined }
      if (typeof p.tool_count === 'number') next.tools = p.tool_count
    }
    return { subagents: prev ? x.subagents.map(a => a.id === id ? next : a) : [...x.subagents, next] }
  })
}

function onTerminalOutput(key: string, p: any) {
  const id = String(p.process_id ?? '')
  const chunk = typeof p.chunk === 'string' ? p.chunk : ''
  if (!id || !chunk) return
  const pane = get().panes.find(x => x.key === key)
  if (pane && !pane.processes.some(r => r.id === id)) void loadWork(key)
  patchPane(key, x => ({ processes: x.processes.map(r => r.id === id ? { ...r, tail: (r.tail + chunk).slice(-TAIL_MAX) } : r) }))
}

// A negative exit code is a signal (-15 = SIGTERM from Stop): stopped, not failed.
const PROCESS_END = (status: string, code: unknown, reason: string): WorkStatus =>
  status === 'running' ? 'running'
    : /kill|stop|cancel|interrupt/.test(`${status} ${reason}`) || (typeof code === 'number' && code < 0) ? 'stopped'
      : typeof code === 'number' && code !== 0 ? 'failed' : 'done'

/** Asks Hermes for the conversation's live children and its background processes (both survive a reload). */
async function loadWork(key: string) {
  const pane = get().panes.find(x => x.key === key)
  if (!pane?.sessionId) return
  const params = { session_id: pane.sessionId, profile: pane.profile }
  const [subs, procs] = await Promise.all([
    gw.call<any>('subagent.list', params, 20000).catch(() => null),
    gw.call<any>('process.list', params, 20000).catch(() => null)
  ])
  patchPane(key, x => {
    const out: Partial<Pane> = {}
    if (subs && Array.isArray(subs.subagents)) {
      const live = new Map<string, any>(subs.subagents.map((r: any) => [String(r.subagent_id), r]))
      const merged = x.subagents.map(a => {
        const r = live.get(a.id)
        if (r) return { ...a, tool: r.last_tool ?? a.tool, tools: Math.max(a.tools, r.tool_count ?? 0) }
        // Not live any more and we never saw it end: it finished while we were away.
        return a.status === 'running' ? { ...a, status: 'done' as WorkStatus, endedAt: Date.now() } : a
      })
      for (const [id, r] of live) if (!merged.some(a => a.id === id)) merged.push({
        id, goal: String(r.goal ?? ''), status: 'running', tool: r.last_tool ?? undefined, tools: r.tool_count ?? 0,
        startedAt: typeof r.started_at === 'number' ? r.started_at * 1000 : Date.now(), model: r.model ?? undefined
      })
      out.subagents = merged
    }
    if (procs && Array.isArray(procs.processes)) {
      out.processes = procs.processes.map((r: any): BgProcess => {
        const prev = x.processes.find(q => q.id === r.session_id)
        const status = PROCESS_END(String(r.status ?? ''), r.exit_code, String(r.completion_reason ?? ''))
        return {
          id: String(r.session_id), command: String(r.command ?? ''), status, exitCode: r.exit_code,
          startedAt: typeof r.started_epoch === 'number' ? r.started_epoch * 1000 : prev?.startedAt ?? Date.now(),
          endedAt: typeof r.exited_at === 'number' ? r.exited_at * 1000 : undefined,
          tail: (typeof r.output_tail === 'string' && r.output_tail.length >= (prev?.tail.length ?? 0) ? r.output_tail : prev?.tail ?? '').slice(-TAIL_MAX)
        }
      })
    }
    return out
  })
}

/** A queued message's turn started: it leaves the queue and joins the transcript. */
function promoteQueued(key: string, admissionId: string, id?: string) {
  patchPane(key, x => {
    const q = x.queued.find(m => m.admissionId === admissionId || (id !== undefined && m.id === id))
    if (!q) return {}
    return {
      queued: x.queued.filter(m => m !== q),
      items: [...endStreaming(x.items), { kind: 'user', id: q.id, text: q.text, attachments: q.attachments }],
      turnHasAssistant: false
    }
  })
}

/** `approval.request` / `clarify.request` payload (or a resume `prompts` row) → the ask the UI already renders. */
function canonicalAsk(sessionId: string, profile: string, prompt: any, fallbackGen?: number) {
  const generation = typeof prompt.execution_generation === 'number' ? prompt.execution_generation : fallbackGen
  if (typeof prompt.prompt_id !== 'string' || typeof generation !== 'number') return
  const kind = prompt.kind === 'clarify' ? 'clarify' : 'approval'
  const choices = Array.isArray(prompt.choices) ? prompt.choices : []
  const params = kind === 'clarify'
    ? { session_id: sessionId, questions: Array.isArray(prompt.questions) ? prompt.questions : [{ qid: prompt.prompt_id, question: prompt.question, choices, multi_select: prompt.multi_select }] }
    : { session_id: sessionId, request_id: prompt.prompt_id, command: prompt.command, description: prompt.description, choices, allow_permanent: choices.includes('always') }
  onServerRequest({ id: prompt.prompt_id, method: kind, params }, { sessionId, profile, promptId: prompt.prompt_id, generation })
}

function onServerRequest(r: ServerRequest, canonical?: CanonicalPrompt) {
  const ask: Ask = { rpcId: r.id, method: r.method, params: r.params ?? {}, canonical }
  const pane = paneBySession(r.params?.session_id)
  const supported = ['approval', 'clarify', 'sudo', 'secret']
  if (!supported.includes(r.method)) {
    // Desktop requests (theme.pick, window.read…) this UI does not implement: reject with an empty value.
    gw.respond(r.id, r.method === 'clarify' ? {} : { value: '' })
    return
  }
  if (!pane) { set(s => ({ orphanAsks: [...s.orphanAsks.filter(a => a.rpcId !== r.id), ask] })); return }
  {
    const agent = displayName(pane.profile, get().profiles.find(p => p.name === pane.profile)?.display_name)
    const p = r.params ?? {}
    if (r.method === 'approval') void notify(t('store.notify.needsYou', { agent }), p.description || p.command || t('store.notify.approvalBody', { agent }))
    else if (r.method === 'clarify') void notify(t('store.notify.question', { agent }), p.questions?.[0]?.question)
    else void notify(t('store.notify.needsYou', { agent }), r.method === 'secret' ? t('store.notify.secret', { name: p.env_var ?? t('store.notify.aSecret') }) : t('store.notify.sudo'))
  }
  patchPane(pane.key, x => ({ asks: [...x.asks.filter(a => a.rpcId !== r.id), { ...ask, profile: x.profile }], status: 'approval', unread: get().focused !== x.key }))
}

function dropAsk(id: unknown) {
  if (id === undefined || id === null) return
  set(s => ({
    orphanAsks: s.orphanAsks.filter(a => String(a.rpcId) !== String(id)),
    panes: s.panes.map(p => {
      if (!p.asks.some(a => String(a.rpcId) === String(id))) return p
      const asks = p.asks.filter(a => String(a.rpcId) !== String(id))
      return { ...p, asks, status: asks.length ? 'approval' : p.status === 'approval' ? 'working' : p.status }
    })
  }))
}

// ---------------------------------------------------------------- data

async function loadProfiles() {
  const r = await gw.call<{ profiles: Profile[] }>('profiles.list')
  const profiles = [...r.profiles].sort((a, b) => (a.is_default ? -1 : b.is_default ? 1 : a.name.localeCompare(b.name)))
  setProfileOrder(profiles.map(p => p.name))
  set({ profiles })
  return profiles
}

// Conversations: the Hermes sidebar HTTP endpoint (~0.4 s per profile) through the bridge.
async function fetchConversations(profile: string, limit = 30): Promise<Conversation[]> {
  const res = await fetch(`/api/hermes/conversations?profile=${encodeURIComponent(profile)}&limit=${limit}`)
  if (!res.ok) throw new Error(t('store.conversationsError', { profile, status: res.status }))
  const data = await res.json()
  return (data.sessions ?? []).filter((r: any) => !r.parent_session_id && !r.archived).map((r: any): Conversation => ({
    id: r.id, profile, title: r.title ?? '', preview: r.preview ?? '', source: r.source ?? '',
    startedAt: r.started_at ?? 0, lastActive: r.last_active ?? r.started_at ?? 0, messageCount: r.message_count ?? 0,
    unread: !!r.unread, isActive: !!r.is_active, running: get().conversations[r.id]?.running ?? false, revision: r.runtime_revision ?? undefined
  }))
}

async function loadConversations(profiles = get().profiles) {
  const queue = [...profiles]
  const results = new Map<string, Conversation[]>()
  // 4 at a time: the gateway is fast, so the whole list takes ~1-2 s.
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let p = queue.shift(); p; p = queue.shift()) {
      try { results.set(p.name, await fetchConversations(p.name)) } catch { /* keep whatever was there */ }
    }
  }))
  set(s => {
    const conversations = { ...s.conversations }
    for (const [profile, rows] of results) {
      for (const id of Object.keys(conversations)) if (conversations[id].profile === profile && !rows.some(r => r.id === id)) delete conversations[id]
      for (const r of rows) conversations[r.id] = r
    }
    return {
      conversations, convLoaded: true,
      panes: s.panes.map(p => {
        const c = p.sessionId ? conversations[p.sessionId] : undefined
        return c?.title && (tAll('store.newSession').includes(p.title) || tAll('store.session').includes(p.title)) ? { ...p, title: c.title } : p
      })
    }
  })
  persist()
}

/** Which conversations are working right now (the gateway "live" list, with `running`). */
async function loadLive(profiles = get().profiles) {
  const running = new Set<string>()
  for (const p of profiles) {
    try {
      const r = await gw.call<{ sessions: { id: string; running?: boolean }[] }>('session.list', { profile: p.name, limit: 50 }, 10000)
      for (const row of r.sessions ?? []) if (row.running) running.add(row.id)
    } catch { /* offline: retry on the next round */ }
  }
  set(s => {
    const conversations = { ...s.conversations }
    const checked = new Set(profiles.map(p => p.name))
    for (const [id, c] of Object.entries(conversations)) if (checked.has(c.profile) && c.running !== running.has(id)) conversations[id] = { ...c, running: running.has(id) }
    return { conversations }
  })
}

let refreshing = false
async function refreshAll(only?: Set<string>) {
  if (refreshing || get().conn !== 'open') return
  refreshing = true
  const profiles = only ? get().profiles.filter(p => only.has(p.name)) : get().profiles
  try { await loadConversations(profiles); await loadLive(profiles) } finally { refreshing = false }
}

// `sessions.changed` names the profile that changed: refresh only that one (a busy agent
// fires it constantly, and refreshing all 12 profiles each time flooded the SSH tunnel).
let recentsTimer: ReturnType<typeof setTimeout> | null = null
let dirty: Set<string> | 'all' = new Set()
function scheduleRecents(profile?: string) {
  if (!profile || dirty === 'all') dirty = 'all'
  else dirty.add(profile)
  if (recentsTimer) return
  recentsTimer = setTimeout(() => {
    const only = dirty === 'all' ? undefined : dirty
    dirty = new Set(); recentsTimer = null
    void refreshAll(only)
  }, 3000)
}

/** Marks the conversation as read in Hermes (same as the Desktop does when opening it). */
function markRead(pane: Pane | undefined) {
  if (!pane?.sessionId) return
  const sid = pane.sessionId
  const c = get().conversations[sid]
  if (c?.unread) set(s => ({ conversations: { ...s.conversations, [sid]: { ...c, unread: false } } }))
  if (!c?.unread && !pane.unread) return
  void fetch('/api/hermes/read', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ profile: pane.profile, session_id: sid, unread: false, revision: c?.revision }) }).catch(() => {})
}

async function loadCron(profiles = get().profiles) {
  const all: CronJob[] = []
  await Promise.all(profiles.map(async p => {
    try {
      const r = await gw.call<{ jobs?: any[] }>('cron.manage', { profile: p.name, action: 'list' })
      for (const j of r.jobs ?? []) all.push({ ...j, profile: p.name })
    } catch { /* profile without cron or method unavailable */ }
  }))
  // A global cron can show up in several profiles: dedupe by id.
  const seen = new Set<string>()
  set({ cron: all.filter(j => (seen.has(j.job_id) ? false : (seen.add(j.job_id), true))) })
}

const isPermissionDenied = (e: unknown) => String(e instanceof Error ? e.message : e).includes('permission_denied')

/** A call that needs this socket subscribed to the session (submit, attach). After a reconnection the
 *  subscription may be missing (or its resume timed out on a slow link) and the gateway answers
 *  permission_denied: subscribe again and retry once. */
async function subscribedCall<T = any>(key: string, method: string, params: Record<string, unknown>, timeoutMs?: number): Promise<T> {
  try { return await gw.call<T>(method, params, timeoutMs) } catch (e) {
    if (!isPermissionDenied(e)) throw e
    await resubscribe(key)
    return gw.call<T>(method, params, timeoutMs)
  }
}

/** Subscribes this socket to a pane's session again, without touching what the pane shows. */
async function resubscribe(key: string) {
  const pane = get().panes.find(p => p.key === key)
  if (!pane?.sessionId) return
  const r = await gw.call<any>('session.resume', { session_id: pane.sessionId, profile: pane.profile, source: 'gui', display_projection: true }, 60000)
  patchPane(key, () => ({ subscriptionId: r.subscription_id, revision: r.revision, generation: r.execution_generation }))
}

async function attach(pane: Pane, sessionId: string) {
  try {
    const r = await gw.call<any>('session.resume', { session_id: sessionId, profile: pane.profile, source: 'gui', display_projection: true })
    const items = itemsFromRows(r.display_messages ?? r.messages ?? [])
    const inflight = r.inflight
    if (inflight?.assistant) items.push({ kind: 'assistant', id: uuid(), text: inflight.assistant, streaming: true })
    patchPane(pane.key, () => ({
      sessionId: r.session_id ?? sessionId, subscriptionId: r.subscription_id, items,
      status: r.running ? 'working' : 'idle', model: r.info?.model, provider: r.info?.provider, turnHasAssistant: !!inflight?.assistant,
      revision: r.revision, generation: r.execution_generation,
      queued: (r.pending_submissions ?? r.pending ?? r.info?.pending_submissions ?? [])
        .filter((q: any) => q?.status === 'queued' && q.admission_id)
        .map((q: any) => ({ id: uuid(), text: parseUserMessage(String(q.user ?? q.text ?? '')).text, admissionId: q.admission_id }))
    }))
    for (const prompt of r.prompts ?? []) canonicalAsk(r.session_id ?? sessionId, pane.profile, prompt, r.execution_generation)
    void loadWork(pane.key)
    for (const frame of r.open_requests ?? []) if (frame?.method) onServerRequest({ id: frame.id, method: frame.method, params: frame.params })
    if (get().focused === pane.key) markRead(get().panes.find(x => x.key === pane.key))
  } catch (e) {
    patchPane(pane.key, () => ({ status: 'error', error: e instanceof Error ? e.message : String(e) }))
  }
  persist()
}

async function detach(pane: Pane) {
  if (!pane.sessionId || !pane.subscriptionId || get().conn !== 'open') return
  try { await gw.call('session.detach', { session_id: pane.sessionId, profile: pane.profile, subscription_id: pane.subscriptionId }, 5000) } catch { /* ignore */ }
}

// ---------------------------------------------------------------- public actions

export const actions = {
  init() {
    if (started) return
    started = true
    setupWindows()
    // Team mode needs a login before anything talks to Hermes; a bridge without team mode says team: false.
    fetch('/api/atalaya/me').then(r => (r.ok ? r.json() : null)).catch(() => null).then(me => {
      if (me?.team && !me.user) { set({ needsLogin: true }); return }
      if (me?.team) set({ team: { name: me.user.name, displayName: me.user.displayName ?? me.user.name } })
      actions.connect()
    })
  },

  /** Team mode: logs in; reloads on success, returns the error to show otherwise. */
  async login(name: string, password: string): Promise<string | null> {
    try {
      const res = await fetch('/api/atalaya/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, password }) })
      if (res.ok) { location.reload(); return null }
      const body = await res.json().catch(() => ({}))
      if (res.status === 401) return t('team.invalid')
      if (res.status === 429) return t('team.throttled', { n: body.retryAfter ?? 30 })
      if (res.status === 503) return t('team.busy')
      return t('team.error', { error: body.error ?? res.status })
    } catch (e) {
      return t('team.error', { error: e instanceof Error ? e.message : String(e) })
    }
  },

  async logout() {
    try { await fetch('/api/atalaya/logout', { method: 'POST' }) } finally { location.reload() }
  },

  connect() {
    if (gw) return
    gw = new Gateway(bridgeUrl())
    gw.onState = (conn, connError) => { set({ conn, connError }); if (conn !== 'open') checkLogin() }
    gw.onEvent = onEvent
    gw.onServerRequest = onServerRequest
    gw.onReady = async () => {
      try {
        const profiles = await loadProfiles()
        const s = get()
        if (!s.panes.length && saved.panes?.length) {
          // First connection: reopen the panes from last time.
          for (const sp of saved.panes) {
            if (!profiles.some(p => p.name === sp.profile)) continue
            const pane = newPane(sp.profile, sp.title)
            set(st => ({ panes: [...st.panes, pane], focused: st.focused ?? pane.key }))
            void attach(pane, sp.sessionId)
          }
        } else {
          // Reconnection: resubscribe to the open panes.
          for (const pane of s.panes) if (pane.sessionId) void attach(pane, pane.sessionId)
        }
        // A window opened to hold one conversation ("Move to another window").
        const params = new URLSearchParams(location.search)
        const openId = params.get('open'), openProfile = params.get('profile')
        if (openId && openProfile && profiles.some(p => p.name === openProfile)) {
          if (!get().panes.some(p => p.sessionId === openId)) actions.openExisting(openProfile, { id: openId, title: params.get('title') ?? undefined }, false, true)
          history.replaceState(null, '', `?w=${windowLabel()}`)
        }
        void refreshAll()
        void loadCron(profiles)
      } catch (e) {
        set({ connError: e instanceof Error ? e.message : String(e) })
      }
    }
    gw.connect()
    fetch('/api/hermes/config').then(r => r.json()).then(c => {
      set({ userName: typeof c?.name === 'string' && c.name.trim() ? c.name.trim() : null })
      setLang(c?.language)
      set({ lang: getLang() })
    }).catch(() => {})
    setInterval(() => { void refreshAll() }, 60000)
    setInterval(() => { void loadCron() }, 120000)
  },

  async openNew(profile: string, replace = false) {
    const pane = newPane(profile)
    addPane(pane, replace)
    set(s => ({ launcher: { open: false, replace: false }, droppedFiles: s.droppedFiles && s.droppedFiles.key === null ? { key: pane.key, files: s.droppedFiles.files } : s.droppedFiles }))
    try {
      const r = await gw.call<any>('session.create', { profile, source: 'gui', request_id: uuid(), client: { name: 'atalaya', version: '0.1.0' } })
      patchPane(pane.key, () => ({ sessionId: r.session_id, subscriptionId: r.subscription_id, status: 'idle', model: r.info?.model, provider: r.info?.provider, revision: r.revision, generation: r.execution_generation }))
      persist()
    } catch (e) {
      patchPane(pane.key, () => ({ status: 'error', error: e instanceof Error ? e.message : String(e) }))
    }
  },

  openExisting(profile: string, row: { id: string; title?: string }, replace = false, here = false) {
    const already = get().panes.find(p => p.sessionId === row.id)
    if (already) { set({ switcher: false }); actions.focus(already.key); return }
    // Open in another window: bring that window and panel forward instead of opening it twice.
    const there = here ? undefined : get().elsewhere[row.id]
    if (there) {
      set({ switcher: false })
      void focusWindow(there)
      void emitAll('atalaya:focus-session', { label: there, sessionId: row.id })
      return
    }
    const pane = newPane(profile, row.title || t('store.untitled'))
    addPane(pane, replace)
    set({ switcher: false })
    void attach(pane, row.id)
  },

  /**
   * Sends a message with optional attachments.
   * - Images: uploaded (`/api/chat/image-upload` via the bridge) and sent in `prompt.submit` as attachments.
   * - Other files: `file.attach` copies them into the session workspace and their `@file:` reference goes in the text.
   */
  async send(key: string, text: string, files: File[] = []) {
    const pane = get().panes.find(p => p.key === key)
    if (!pane?.sessionId || (!text.trim() && !files.length)) return
    const sent: SentAttachment[] = files.map(f => ({ name: f.name, kind: f.type.startsWith('image/') ? 'image' : 'file', size: f.size, preview: f.type.startsWith('image/') ? URL.createObjectURL(f) : undefined }))
    const userId = uuid()
    // While the agent works the message waits in the queue (Hermes runs it as the next turn).
    const busy = pane.status === 'working' || pane.status === 'approval'
    const attachments = sent.length ? sent : undefined
    if (busy) patchPane(key, x => ({ queued: [...x.queued, { id: userId, text, attachments, sending: true }], unread: false }))
    else patchPane(key, x => ({ items: [...x.items, { kind: 'user', id: userId, text, attachments }], status: 'working', unread: false, error: undefined }))
    const withPath = (list: SentAttachment[] | undefined, i: number, path: string) => list?.map((a, j) => (j === i ? { ...a, path } : a))
    const setPath = (i: number, path: string) => patchPane(key, x => ({
      items: x.items.map(it => it.kind === 'user' && it.id === userId ? { ...it, attachments: withPath(it.attachments, i, path) } : it),
      queued: x.queued.map(q => (q.id === userId ? { ...q, attachments: withPath(q.attachments, i, path) } : q))
    }))
    try {
      const images: { path: string; mime: string }[] = []
      const refs: string[] = []
      for (const [i, f] of files.entries()) {
        if (f.size > MAX_ATTACHMENT) throw new Error(t('store.fileTooLarge', { name: f.name, n: MAX_ATTACHMENT / 1048576 }))
        const dataUrl = (await readDataUrl(f)).replace(/^data:;/, 'data:application/octet-stream;')
        if (f.type.startsWith('image/')) {
          const res = await fetch('/api/hermes/image-upload', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ profile: pane.profile, data_url: dataUrl, filename: f.name }) })
          const body = await res.json().catch(() => ({}))
          if (!res.ok || !body.path) throw new Error(t('store.uploadError', { name: f.name, error: body.error ?? res.status }))
          images.push({ path: body.path, mime: body.mime ?? f.type })
          setPath(i, body.path)
        } else {
          let r: any
          try { r = await subscribedCall(key, 'file.attach', { session_id: pane.sessionId, profile: pane.profile, data_url: dataUrl, name: f.name }, 300000) } catch (e) {
            if (isPermissionDenied(e)) throw new Error(t('store.attachNotAllowed', { name: f.name }))
            throw e
          }
          if (!r?.attached || !r.ref_text) throw new Error(t('store.attachError', { name: f.name }))
          refs.push(r.ref_text)
          if (r.path) setPath(i, r.path)
        }
      }
      const finalText = [refs.join('\n'), text.trim()].filter(Boolean).join('\n\n') || (images.length ? t('store.imagePrompt') : '')
      const r = await subscribedCall(key, 'prompt.submit', { session_id: pane.sessionId, profile: pane.profile, text: finalText, input_id: uuid(), ...(busy ? { queued: true } : {}), ...(images.length ? { attachments: images } : {}) })
      const admissionId: string | undefined = r?.admission_id ?? undefined
      // Hermes answers `queued` to every admission (even one that starts right away), so the queue
      // is only ours when we sent it while busy. Its turn's first frame (same admission id) promotes it.
      if (busy && r?.status === 'queued' && admissionId) {
        const startedAlready = get().panes.find(p => p.key === key)?.turnAdmission === admissionId
        if (startedAlready) promoteQueued(key, admissionId, userId)
        else patchPane(key, x => ({ queued: x.queued.map(q => (q.id === userId ? { ...q, admissionId, sending: false } : q)) }))
      } else if (busy) {
        // Started right away or steered into the current turn: it belongs in the transcript now.
        patchPane(key, x => {
          const q = x.queued.find(m => m.id === userId)
          return q ? { queued: x.queued.filter(m => m !== q), items: [...x.items, { kind: 'user', id: q.id, text: q.text, attachments: q.attachments }] } : {}
        })
      }
    } catch (e) {
      patchPane(key, x => ({ status: busy ? x.status : 'error', queued: x.queued.filter(q => q.id !== userId), items: [...x.items, { kind: 'notice', id: uuid(), text: t('store.sendError', { error: e instanceof Error ? e.message : String(e) }), tone: 'error' }] }))
    }
  },

  /** Takes a message out of the queue before the agent gets to it. */
  async cancelQueued(key: string, id: string) {
    const pane = get().panes.find(p => p.key === key)
    const q = pane?.queued.find(m => m.id === id)
    if (!pane?.sessionId || !q) return
    patchPane(key, x => ({ queued: x.queued.filter(m => m.id !== id) }))
    if (!q.admissionId) return
    try {
      const r = await gw.call<any>('prompt.cancel', { session_id: pane.sessionId, profile: pane.profile, admission_id: q.admissionId })
      if (r?.status === 'started') patchPane(key, x => ({ items: [...x.items, { kind: 'notice', id: uuid(), text: t('store.queueAlreadyStarted'), tone: 'info' }] }))
    } catch (e) {
      patchPane(key, x => ({ queued: x.queued.some(m => m.id === id) ? x.queued : [...x.queued, q], items: [...x.items, { kind: 'notice', id: uuid(), text: t('store.queueCancelError', { error: e instanceof Error ? e.message : String(e) }), tone: 'error' }] }))
    }
  },

  async interrupt(key: string) {
    const pane = get().panes.find(p => p.key === key)
    if (!pane?.sessionId) return
    const stop = (generation?: number) => gw.call('session.interrupt', { session_id: pane.sessionId, profile: pane.profile, execution_generation: generation })
    try {
      await stop(get().panes.find(p => p.key === key)?.generation)
    } catch (e) {
      const msg = String(e instanceof Error ? e.message : e)
      try {
        // The turn moved on since our last event, or this socket lost its subscription: resume to learn
        // the live generation, then stop that one.
        if (!/stale_generation|permission_denied/.test(msg)) throw e
        await resubscribe(key)
        await stop(get().panes.find(p => p.key === key)?.generation)
      } catch (e2) {
        const st = get().panes.find(p => p.key === key)?.status
        if (st !== 'working' && st !== 'approval') return // it finished on its own meanwhile
        patchPane(key, x => ({ items: [...x.items, { kind: 'notice', id: uuid(), text: t('store.interruptError', { error: e2 instanceof Error ? e2.message : String(e2) }), tone: 'error' }] }))
      }
    }
  },

  async stopSubagent(key: string, id: string) {
    const pane = get().panes.find(p => p.key === key)
    if (!pane?.sessionId) return
    try { await gw.call('subagent.interrupt', { session_id: pane.sessionId, profile: pane.profile, subagent_id: id }) } catch (e) {
      patchPane(key, x => ({ items: [...x.items, { kind: 'notice', id: uuid(), text: t('store.stopWorkError', { error: e instanceof Error ? e.message : String(e) }), tone: 'error' }] }))
    }
  },

  async killProcess(key: string, id: string) {
    const pane = get().panes.find(p => p.key === key)
    if (!pane?.sessionId) return
    try { await gw.call('process.kill', { session_id: pane.sessionId, profile: pane.profile, process_id: id }) } catch (e) {
      patchPane(key, x => ({ items: [...x.items, { kind: 'notice', id: uuid(), text: t('store.stopWorkError', { error: e instanceof Error ? e.message : String(e) }), tone: 'error' }] }))
    }
    void loadWork(key)
  },

  refreshWork(key: string) { void loadWork(key) },

  /** Drops finished subagents and processes from the panel (Hermes keeps the record). */
  clearFinishedWork(key: string) {
    patchPane(key, x => ({ subagents: x.subagents.filter(a => a.status === 'running'), processes: x.processes.filter(r => r.status === 'running') }))
  },

  close(key: string) {
    const pane = get().panes.find(p => p.key === key)
    if (pane) void detach(pane)
    set(s => {
      const panes = s.panes.filter(p => p.key !== key)
      const idx = s.panes.findIndex(p => p.key === key)
      const focused = s.focused === key ? (panes[Math.min(idx, panes.length - 1)]?.key ?? null) : s.focused
      return { panes, focused }
    })
    persist()
  },

  answer(ask: Ask, result: any, paneKey?: string) {
    if (ask.canonical) {
      const c = ask.canonical
      const base = { session_id: c.sessionId, profile: c.profile, execution_generation: c.generation, prompt_id: c.promptId }
      const answer = ask.method === 'clarify'
        ? (result?.outcome === 'cancelled' ? '' : String(Object.values(result?.answers ?? {})[0] ?? ''))
        : undefined
      const call = ask.method === 'clarify' ? gw.call('clarify.respond', { ...base, answer }) : gw.call('approval.respond', { ...base, choice: result?.choice ?? 'deny' })
      call.catch(e => { if (paneKey) patchPane(paneKey, x => ({ items: [...x.items, { kind: 'notice', id: uuid(), text: t('store.answerError', { error: e instanceof Error ? e.message : String(e) }), tone: 'error' }] })) })
    } else gw.respond(ask.rpcId, result)
    dropAsk(ask.rpcId)
    if (paneKey) patchPane(paneKey, x => ({ status: x.asks.length ? 'approval' : 'working' }))
  },

  focus(key: string) {
    const pane = get().panes.find(p => p.key === key)
    if (get().focused !== key) set({ focused: key })
    if (pane?.unread || (pane?.sessionId && get().conversations[pane.sessionId]?.unread)) markRead(pane)
    patchPane(key, () => ({ unread: false }))
  },

  /** Models available for a profile (`model.options`, ~1.5 s; cached). */
  async loadModelOptions(profile: string, refresh = false) {
    if (get().modelOptions[profile] && !refresh) return
    try {
      const r = await gw.call<{ providers: any[] }>('model.options', { profile })
      const providers: ModelProvider[] = (r.providers ?? [])
        .filter(p => p.authenticated !== false && (p.models ?? []).length)
        .map(p => ({ slug: p.slug, name: p.name ?? p.slug, models: (p.models ?? []).map((m: any) => (typeof m === 'string' ? m : m.id ?? m.name)), is_current: p.is_current }))
      set(s => ({ modelOptions: { ...s.modelOptions, [profile]: providers } }))
    } catch { /* retried when the picker opens */ }
  },

  /**
   * Changes the model for THIS session only (`session.mutate` operation `model`; never touches config.yaml).
   * In long conversations it asks for confirmation first: the next message rereads everything without cache.
   */
  async setModel(key: string, model: string, provider: string, confirmed = false) {
    const pane = get().panes.find(p => p.key === key)
    if (!pane?.sessionId || (pane.model === model && pane.provider === provider)) return
    if (!confirmed && pane.items.length > 20) {
      patchPane(key, () => ({ modelConfirm: { model, provider, message: t('store.modelConfirmLong') } }))
      return
    }
    const token = pane.modelConfirm?.token
    patchPane(key, () => ({ modelConfirm: undefined }))
    const send = (p: Pane) => gw.call<any>('session.mutate', {
      session_id: p.sessionId, profile: p.profile, request_id: uuid(), expected_revision: p.revision, expected_generation: p.generation,
      operation: 'model', payload: { model, provider, ...(token ? { confirm: token } : {}) }, ...(token ? { confirm_expensive_model: true } : {})
    })
    const refresh = async () => {
      const r = await gw.call<any>('session.resume', { session_id: pane.sessionId, profile: pane.profile, source: 'gui', omit_messages: true })
      patchPane(key, () => ({ revision: r.revision, generation: r.execution_generation, model: r.info?.model, provider: r.info?.provider }))
      return get().panes.find(p => p.key === key)!
    }
    try {
      let current = get().panes.find(p => p.key === key)!
      if (current.revision === undefined || current.generation === undefined) current = await refresh()
      let r: any
      try { r = await send(current) } catch { r = await send(await refresh()) }
      if (r?.confirm_required) {
        patchPane(key, () => ({ modelConfirm: { model, provider, message: r.confirm_message ?? t('store.modelConfirmNeeded'), token: r.confirm ?? r.confirm_token } }))
        return
      }
      patchPane(key, x => ({
        model: r?.model ?? model, provider: r?.provider ?? provider, revision: r?.revision ?? x.revision, generation: r?.execution_generation ?? x.generation,
        items: [...x.items, { kind: 'notice', id: uuid(), text: t('store.modelChanged', { model: modelLabel(r?.model ?? model) }), tone: 'info' }]
      }))
    } catch (e) {
      patchPane(key, x => ({ items: [...x.items, { kind: 'notice', id: uuid(), text: t('store.modelChangeError', { error: e instanceof Error ? e.message : String(e) }), tone: 'error' }] }))
    }
  },
  /** Files dropped on the window outside a pane: go to the active pane, or open ⌘N if there is none. */
  dropFiles(files: File[]) {
    if (!files.length) return
    const s = get()
    const key = s.focused ?? s.panes[0]?.key ?? null
    set({ droppedFiles: { key, files } })
    if (!key) actions.openLauncher()
  },
  takeDroppedFiles(key: string): File[] {
    const d = get().droppedFiles
    if (!d || d.key !== key) return []
    set({ droppedFiles: null })
    return d.files
  },
  cancelModelChange(key: string) { patchPane(key, () => ({ modelConfirm: undefined })) },

  focusIndex(i: number) { const p = get().panes[i]; if (p) actions.focus(p.key) },
  openLauncher(replace = false) { set({ launcher: { open: true, replace }, switcher: false }) },
  closeLauncher() { set(s => ({ launcher: { open: false, replace: false }, droppedFiles: s.droppedFiles?.key === null ? null : s.droppedFiles })) },
  openSwitcher() { set({ switcher: true, launcher: { open: false, replace: false } }) },
  closeSwitcher() { set({ switcher: false }) },
  setTheme(theme: Theme) { set({ theme }); persist() },
  /** New empty window (to put on another screen). */
  newWindow() { void openWindow() },
  /** Moves a panel to a new window: it opens there and closes here. */
  moveToWindow(key: string) {
    const pane = get().panes.find(p => p.key === key)
    if (!pane?.sessionId) return
    const target = { sessionId: pane.sessionId, profile: pane.profile, title: pane.title }
    actions.close(key)
    void openWindow(target)
  },
  toggleInbox(open?: boolean) { set(s => ({ inboxOpen: open ?? !s.inboxOpen })); persist() },
  toggleSidebar(open?: boolean) { set(s => ({ sidebarOpen: open ?? !s.sidebarOpen })); persist() },

  /** Opens a file in the right-hand viewer (focuses it if already open). */
  openFile(path: string, profile?: string) {
    set(s => {
      const existing = s.viewer.tabs.find(t => t.path === path)
      if (existing) return { viewer: { ...s.viewer, active: existing.key } }
      const tab: FileRef = { key: uuid(), path, profile }
      return { viewer: { ...s.viewer, tabs: [...s.viewer.tabs, tab].slice(-8), active: tab.key } }
    })
  },
  focusFile(key: string) { set(s => ({ viewer: { ...s.viewer, active: key } })) },
  closeFile(key: string) {
    set(s => {
      const idx = s.viewer.tabs.findIndex(t => t.key === key)
      const tabs = s.viewer.tabs.filter(t => t.key !== key)
      const active = s.viewer.active === key ? (tabs[Math.min(idx, tabs.length - 1)]?.key ?? null) : s.viewer.active
      return { viewer: { ...s.viewer, tabs, active } }
    })
  },
  closeViewer() { set(s => ({ viewer: { ...s.viewer, tabs: [], active: null } })) },
  setViewerWidth(px: number) {
    const width = Math.round(Math.min(window.innerWidth - 420, Math.max(340, px)))
    set(s => ({ viewer: { ...s.viewer, width } }))
    persist()
  },
  refresh() { void loadCron(); void refreshAll() }
}
