import { create } from 'zustand'
import { Gateway, bridgeUrl, uuid, type GatewayEvent, type ServerRequest, type ConnState } from './gateway'
import { setProfileOrder, displayName } from './agents'
import { notify } from './desktop'
import { modelLabel } from './models'
import { parseUserMessage } from './files'

export type Status = 'loading' | 'idle' | 'working' | 'approval' | 'done' | 'error'

export interface Profile { name: string; description?: string; display_name?: string; model?: string; is_default?: boolean }
export interface SessionRow { id: string; title?: string; preview?: string; last_reply?: string; message_count?: number; started_at?: number; last_active_at?: number; running?: boolean; source?: string }
/** Una conversación de cualquier agente, con su estado según Hermes. */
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
export interface Ask { rpcId: string | number; method: string; params: any; profile?: string }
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
  model?: string
  provider?: string
  revision?: number
  generation?: number
  modelConfirm?: { model: string; provider: string; message: string; token?: string }
  error?: string
}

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
  /** Archivos soltados fuera de un panel, esperando al panel que los recoja. */
  droppedFiles: { key: string | null; files: File[] } | null
  /** Nombre para el saludo, de ~/.config/atalaya/config.json. */
  userName: string | null
}

const STORAGE_KEY = 'atalaya.v1'
export const MAX_ATTACHMENT = 25 * 1024 * 1024
const readDataUrl = (f: File) => new Promise<string>((resolve, reject) => {
  const r = new FileReader()
  r.onload = () => resolve(String(r.result))
  r.onerror = () => reject(r.error ?? new Error('No se pudo leer el archivo'))
  r.readAsDataURL(f)
})
const load = (): Partial<Persisted> => { try { return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') } catch { return {} } }
const saved = load()

export const useStore = create<State>(() => ({
  conn: 'idle', connError: null, profiles: [], conversations: {}, convLoaded: false, cron: null, panes: [], focused: null,
  launcher: { open: false, replace: false }, switcher: false, theme: saved.theme ?? 'dark', inboxOpen: saved.inboxOpen ?? false, sidebarOpen: saved.sidebarOpen ?? true,
  viewer: { tabs: [], active: null, width: saved.viewerWidth ?? Math.round(Math.min(760, Math.max(420, (typeof window !== 'undefined' ? window.innerWidth : 1440) * 0.42))) }, orphanAsks: [], modelOptions: {}, droppedFiles: null, userName: null
}))

const set = useStore.setState
const get = useStore.getState
let gw: Gateway

function persist() {
  const s = get()
  const data: Persisted = { theme: s.theme, inboxOpen: s.inboxOpen, sidebarOpen: s.sidebarOpen, viewerWidth: s.viewer.width, panes: s.panes.filter(p => p.sessionId).map(p => ({ profile: p.profile, sessionId: p.sessionId!, title: p.title })) }
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(data)) } catch { /* sin almacenamiento */ }
}

const patchPane = (key: string, fn: (p: Pane) => Partial<Pane>) =>
  set(s => ({ panes: s.panes.map(p => (p.key === key ? { ...p, ...fn(p) } : p)) }))
const paneBySession = (sid?: string) => (sid ? get().panes.find(p => p.sessionId === sid) : undefined)

function newPane(profile: string, title = 'Nueva sesión'): Pane {
  return { key: uuid(), profile, title, status: 'loading', items: [], asks: [], unread: false, thinking: null, turnHasAssistant: false }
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
      for (const tc of row.tool_calls ?? []) pushTool(items, { id: tc.id ?? uuid(), name: tc.function?.name ?? tc.name ?? 'herramienta', done: true })
    } else if (row.role === 'tool') {
      const name = row.name ?? row.tool_name ?? 'herramienta'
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

// ---------------------------------------------------------------- eventos

function onEvent(ev: GatewayEvent) {
  if (ev.type === 'sessions.changed') { scheduleRecents(); return }
  if (ev.type === 'request.cancel') { dropAsk(ev.payload?.id ?? (ev as any).id); return }
  const pane = paneBySession(ev.session_id)
  if (!pane) return
  const p = ev.payload ?? {}
  const focused = get().focused === pane.key
  const gen = (ev as any).execution_generation
  if (typeof gen === 'number' && gen !== pane.generation) patchPane(pane.key, () => ({ generation: gen }))

  switch (ev.type) {
    case 'message.start':
      patchPane(pane.key, () => ({ status: 'working', thinking: null, turnHasAssistant: false, error: undefined }))
      break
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
        pushTool(items, { id: p.tool_id ?? uuid(), name: p.name ?? 'herramienta', preview: p.preview ?? p.context ?? undefined, done: false })
        return { items, status: x.status === 'approval' ? 'approval' : 'working', thinking: null }
      })
      break
    case 'tool.complete':
      patchPane(pane.key, x => {
        let items: Item[] = x.items.map(i => i.kind !== 'tools' ? i : { ...i, tools: i.tools.map(t => t.id === p.tool_id ? { ...t, done: true, duration: p.duration_s ?? undefined, summary: p.summary ?? undefined } : t) })
        if (typeof p.image_path === 'string' && p.image_path) items = [...items, { kind: 'assistant', id: uuid(), text: `MEDIA:${p.image_path}`, streaming: false }]
        return { items }
      })
      break
    case 'message.complete': {
      const finalText = typeof p.text === 'string' ? p.text : ''
      const failed = p.status === 'error' || !!p.error || !!p.failure_reason
      const interrupted = p.status === 'interrupted' || p.outcome === 'interrupted'
      patchPane(pane.key, x => {
        let items = endStreaming(x.items).map(i => i.kind === 'tools' ? { ...i, tools: i.tools.map(t => ({ ...t, done: true })) } : i)
        if (!x.turnHasAssistant && finalText) items = [...items, { kind: 'assistant', id: uuid(), text: finalText, streaming: false }]
        if (failed) items = [...items, { kind: 'notice', id: uuid(), text: p.error ?? p.failure_reason ?? 'El turno terminó con error', tone: 'error' }]
        if (interrupted) items = [...items, { kind: 'notice', id: uuid(), text: 'Interrumpido', tone: 'info' }]
        return { items, status: failed ? 'error' : x.asks.length ? 'approval' : 'done', thinking: null, unread: !focused, model: p.usage?.model ?? x.model }
      })
      if (focused) markRead(pane)
      {
        const agent = displayName(pane.profile, get().profiles.find(x => x.name === pane.profile)?.display_name)
        const body = (finalText || '').replace(/^\s*MEDIA:.*$/gm, '').replace(/[#*`_>]/g, '').trim().slice(0, 140)
        void notify(failed ? `${agent}: el turno terminó con error` : `${agent} ha respondido`, body || pane.title)
      }
      break
    }
    case 'error':
      patchPane(pane.key, x => ({ status: 'error', thinking: null, items: [...endStreaming(x.items), { kind: 'notice', id: uuid(), text: p.message ?? 'Error', tone: 'error' }] }))
      break
    case 'session.info':
    case 'session.title':
      if (typeof p.title === 'string' && p.title) patchPane(pane.key, () => ({ title: p.title }))
      if (typeof p.model === 'string') patchPane(pane.key, () => ({ model: p.model }))
      if (typeof p.provider === 'string') patchPane(pane.key, () => ({ provider: p.provider }))
      break
  }
}

function onServerRequest(r: ServerRequest) {
  const ask: Ask = { rpcId: r.id, method: r.method, params: r.params ?? {} }
  const pane = paneBySession(r.params?.session_id)
  const supported = ['approval', 'clarify', 'sudo', 'secret']
  if (!supported.includes(r.method)) {
    // Peticiones de escritorio (theme.pick, window.read…) que esta interfaz no implementa: rechazar con valor vacío.
    gw.respond(r.id, r.method === 'clarify' ? {} : { value: '' })
    return
  }
  if (!pane) { set(s => ({ orphanAsks: [...s.orphanAsks.filter(a => a.rpcId !== r.id), ask] })); return }
  {
    const agent = displayName(pane.profile, get().profiles.find(p => p.name === pane.profile)?.display_name)
    const p = r.params ?? {}
    if (r.method === 'approval') void notify(`${agent} te necesita`, p.description || p.command || `${agent} quiere ejecutar un comando en la VPS.`)
    else if (r.method === 'clarify') void notify(`${agent} tiene una pregunta`, p.questions?.[0]?.question)
    else void notify(`${agent} te necesita`, r.method === 'secret' ? `Necesita ${p.env_var ?? 'un secreto'}.` : 'Pide la contraseña de sudo.')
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

// ---------------------------------------------------------------- datos

async function loadProfiles() {
  const r = await gw.call<{ profiles: Profile[] }>('profiles.list')
  const profiles = [...r.profiles].sort((a, b) => (a.is_default ? -1 : b.is_default ? 1 : a.name.localeCompare(b.name)))
  setProfileOrder(profiles.map(p => p.name))
  set({ profiles })
  return profiles
}

// Conversaciones: el endpoint HTTP de la barra lateral de Hermes (≈0,4 s por perfil) a través del puente.
async function fetchConversations(profile: string, limit = 30): Promise<Conversation[]> {
  const res = await fetch(`/api/hermes/conversations?profile=${encodeURIComponent(profile)}&limit=${limit}`)
  if (!res.ok) throw new Error(`conversaciones ${profile}: ${res.status}`)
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
  // 4 a la vez: el gateway responde rápido y así la lista entera tarda ~1-2 s.
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let p = queue.shift(); p; p = queue.shift()) {
      try { results.set(p.name, await fetchConversations(p.name)) } catch { /* se queda lo que hubiera */ }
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
        return c?.title && (p.title === 'Nueva sesión' || p.title === 'Sesión') ? { ...p, title: c.title } : p
      })
    }
  })
  persist()
}

/** Qué conversaciones están trabajando ahora mismo (lista "viva" del gateway, con `running`). */
async function loadLive(profiles = get().profiles) {
  const running = new Set<string>()
  for (const p of profiles) {
    try {
      const r = await gw.call<{ sessions: { id: string; running?: boolean }[] }>('session.list', { profile: p.name, limit: 50 }, 10000)
      for (const row of r.sessions ?? []) if (row.running) running.add(row.id)
    } catch { /* sin conexión: lo intentamos en la siguiente vuelta */ }
  }
  set(s => {
    const conversations = { ...s.conversations }
    for (const [id, c] of Object.entries(conversations)) if (c.running !== running.has(id)) conversations[id] = { ...c, running: running.has(id) }
    return { conversations }
  })
}

let refreshing = false
async function refreshAll() {
  if (refreshing || get().conn !== 'open') return
  refreshing = true
  try { await loadConversations(); await loadLive() } finally { refreshing = false }
}

let recentsTimer: ReturnType<typeof setTimeout> | null = null
function scheduleRecents() {
  if (recentsTimer) clearTimeout(recentsTimer)
  recentsTimer = setTimeout(() => { void refreshAll() }, 3000)
}

/** Marca la conversación como leída en Hermes (lo mismo que hace el Desktop al abrirla). */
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
    } catch { /* perfil sin cron o método no disponible */ }
  }))
  // Un cron global puede aparecer en varios perfiles: deduplicar por id.
  const seen = new Set<string>()
  set({ cron: all.filter(j => (seen.has(j.job_id) ? false : (seen.add(j.job_id), true))) })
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
      revision: r.revision, generation: r.execution_generation
    }))
    for (const frame of r.open_requests ?? []) if (frame?.method) onServerRequest({ id: frame.id, method: frame.method, params: frame.params })
    if (get().focused === pane.key) markRead(get().panes.find(x => x.key === pane.key))
  } catch (e) {
    patchPane(pane.key, () => ({ status: 'error', error: e instanceof Error ? e.message : String(e) }))
  }
  persist()
}

async function detach(pane: Pane) {
  if (!pane.sessionId || !pane.subscriptionId || get().conn !== 'open') return
  try { await gw.call('session.detach', { session_id: pane.sessionId, profile: pane.profile, subscription_id: pane.subscriptionId }, 5000) } catch { /* da igual */ }
}

// ---------------------------------------------------------------- acciones públicas

export const actions = {
  init() {
    if (gw) return
    gw = new Gateway(bridgeUrl())
    gw.onState = (conn, connError) => set({ conn, connError })
    gw.onEvent = onEvent
    gw.onServerRequest = onServerRequest
    gw.onReady = async () => {
      try {
        const profiles = await loadProfiles()
        const s = get()
        if (!s.panes.length && saved.panes?.length) {
          // Primera conexión: reabrir los paneles de la última vez.
          for (const sp of saved.panes) {
            if (!profiles.some(p => p.name === sp.profile)) continue
            const pane = newPane(sp.profile, sp.title)
            set(st => ({ panes: [...st.panes, pane], focused: st.focused ?? pane.key }))
            void attach(pane, sp.sessionId)
          }
        } else {
          // Reconexión: volver a suscribirse a los paneles abiertos.
          for (const pane of s.panes) if (pane.sessionId) void attach(pane, pane.sessionId)
        }
        void refreshAll()
        void loadCron(profiles)
      } catch (e) {
        set({ connError: e instanceof Error ? e.message : String(e) })
      }
    }
    gw.connect()
    fetch('/api/hermes/config').then(r => r.json()).then(c => set({ userName: typeof c?.name === 'string' && c.name.trim() ? c.name.trim() : null })).catch(() => {})
    setInterval(() => { void refreshAll() }, 20000)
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

  openExisting(profile: string, row: { id: string; title?: string }, replace = false) {
    const already = get().panes.find(p => p.sessionId === row.id)
    if (already) { set({ switcher: false }); actions.focus(already.key); return }
    const pane = newPane(profile, row.title || 'Sin título')
    addPane(pane, replace)
    set({ switcher: false })
    void attach(pane, row.id)
  },

  /**
   * Envía un mensaje con adjuntos opcionales.
   * - Imágenes: se suben (`/api/chat/image-upload` vía el puente) y viajan en `prompt.submit` como attachments.
   * - Otros archivos: `file.attach` los copia al espacio de la sesión y su referencia `@file:` va en el texto.
   */
  async send(key: string, text: string, files: File[] = []) {
    const pane = get().panes.find(p => p.key === key)
    if (!pane?.sessionId || (!text.trim() && !files.length)) return
    const sent: SentAttachment[] = files.map(f => ({ name: f.name, kind: f.type.startsWith('image/') ? 'image' : 'file', size: f.size, preview: f.type.startsWith('image/') ? URL.createObjectURL(f) : undefined }))
    const userId = uuid()
    patchPane(key, x => ({ items: [...x.items, { kind: 'user', id: userId, text, attachments: sent.length ? sent : undefined }], status: 'working', unread: false, error: undefined }))
    const setPath = (i: number, path: string) => patchPane(key, x => ({
      items: x.items.map(it => it.kind === 'user' && it.id === userId && it.attachments ? { ...it, attachments: it.attachments.map((a, j) => (j === i ? { ...a, path } : a)) } : it)
    }))
    try {
      const images: { path: string; mime: string }[] = []
      const refs: string[] = []
      for (const [i, f] of files.entries()) {
        if (f.size > MAX_ATTACHMENT) throw new Error(`${f.name} pesa más de ${MAX_ATTACHMENT / 1048576} MB`)
        const dataUrl = (await readDataUrl(f)).replace(/^data:;/, 'data:application/octet-stream;')
        if (f.type.startsWith('image/')) {
          const res = await fetch('/api/hermes/image-upload', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ profile: pane.profile, data_url: dataUrl, filename: f.name }) })
          const body = await res.json().catch(() => ({}))
          if (!res.ok || !body.path) throw new Error(`No se pudo subir ${f.name}: ${body.error ?? res.status}`)
          images.push({ path: body.path, mime: body.mime ?? f.type })
          setPath(i, body.path)
        } else {
          const r = await gw.call<any>('file.attach', { session_id: pane.sessionId, profile: pane.profile, data_url: dataUrl, name: f.name }, 300000)
          if (!r?.attached || !r.ref_text) throw new Error(`No se pudo adjuntar ${f.name}`)
          refs.push(r.ref_text)
          if (r.path) setPath(i, r.path)
        }
      }
      const finalText = [refs.join('\n'), text.trim()].filter(Boolean).join('\n\n') || (images.length ? '¿Qué ves en esta imagen?' : '')
      await gw.call('prompt.submit', { session_id: pane.sessionId, profile: pane.profile, text: finalText, input_id: uuid(), ...(images.length ? { attachments: images } : {}) })
    } catch (e) {
      patchPane(key, x => ({ status: 'error', items: [...x.items, { kind: 'notice', id: uuid(), text: `No se pudo enviar: ${e instanceof Error ? e.message : e}`, tone: 'error' }] }))
    }
  },

  async interrupt(key: string) {
    const pane = get().panes.find(p => p.key === key)
    if (!pane?.sessionId) return
    try { await gw.call('session.interrupt', { session_id: pane.sessionId, profile: pane.profile }) } catch { /* ya terminó */ }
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

  answer(ask: Ask, result: unknown, paneKey?: string) {
    gw.respond(ask.rpcId, result)
    dropAsk(ask.rpcId)
    if (paneKey) patchPane(paneKey, x => ({ status: x.asks.length ? 'approval' : 'working' }))
  },

  focus(key: string) {
    const pane = get().panes.find(p => p.key === key)
    if (get().focused !== key) set({ focused: key })
    if (pane?.unread || (pane?.sessionId && get().conversations[pane.sessionId]?.unread)) markRead(pane)
    patchPane(key, () => ({ unread: false }))
  },

  /** Modelos disponibles para un perfil (`model.options`, ~1,5 s; se cachea). */
  async loadModelOptions(profile: string, refresh = false) {
    if (get().modelOptions[profile] && !refresh) return
    try {
      const r = await gw.call<{ providers: any[] }>('model.options', { profile })
      const providers: ModelProvider[] = (r.providers ?? [])
        .filter(p => p.authenticated !== false && (p.models ?? []).length)
        .map(p => ({ slug: p.slug, name: p.name ?? p.slug, models: (p.models ?? []).map((m: any) => (typeof m === 'string' ? m : m.id ?? m.name)), is_current: p.is_current }))
      set(s => ({ modelOptions: { ...s.modelOptions, [profile]: providers } }))
    } catch { /* se reintenta al abrir el selector */ }
  },

  /**
   * Cambia el modelo SOLO de esta sesión (`session.mutate` operación `model`; nunca toca config.yaml).
   * En conversaciones largas pide confirmación antes: el siguiente mensaje relee todo sin caché.
   */
  async setModel(key: string, model: string, provider: string, confirmed = false) {
    const pane = get().panes.find(p => p.key === key)
    if (!pane?.sessionId || (pane.model === model && pane.provider === provider)) return
    if (!confirmed && pane.items.length > 20) {
      patchPane(key, () => ({ modelConfirm: { model, provider, message: 'Cambiar de modelo en una conversación larga hace que el siguiente mensaje relea toda la conversación sin descuento de caché. Después todo vuelve a la normalidad.' } }))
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
        patchPane(key, () => ({ modelConfirm: { model, provider, message: r.confirm_message ?? 'Este cambio de modelo necesita confirmación.', token: r.confirm ?? r.confirm_token } }))
        return
      }
      patchPane(key, x => ({
        model: r?.model ?? model, provider: r?.provider ?? provider, revision: r?.revision ?? x.revision, generation: r?.execution_generation ?? x.generation,
        items: [...x.items, { kind: 'notice', id: uuid(), text: `Modelo cambiado a ${modelLabel(r?.model ?? model)}. Solo afecta a esta sesión.`, tone: 'info' }]
      }))
    } catch (e) {
      patchPane(key, x => ({ items: [...x.items, { kind: 'notice', id: uuid(), text: `No se pudo cambiar el modelo: ${e instanceof Error ? e.message : e}`, tone: 'error' }] }))
    }
  },
  /** Archivos soltados en la ventana fuera de un panel: van al panel activo, o se abre ⌘N si no hay ninguno. */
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
  toggleInbox(open?: boolean) { set(s => ({ inboxOpen: open ?? !s.inboxOpen })); persist() },
  toggleSidebar(open?: boolean) { set(s => ({ sidebarOpen: open ?? !s.sidebarOpen })); persist() },

  /** Abre un archivo en el visor de la derecha (si ya estaba abierto, lo enfoca). */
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
