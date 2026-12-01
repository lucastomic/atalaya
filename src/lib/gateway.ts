/**
 * JSON-RPC client for the Hermes gateway, through the local bridge (/ws).
 * Responses: {id, result|error}. Events: {method:'event', params:{type, session_id, payload}}.
 * Server requests (approval, clarify, sudo, secret…): {id, method, params} → we reply {id, result}.
 */
import { t } from './i18n'

export type ConnState = 'idle' | 'connecting' | 'open' | 'error'
export interface GatewayEvent { type: string; session_id?: string; payload?: any; seq?: number }
export interface ServerRequest { id: string | number; method: string; params: any }
export class RpcError extends Error {
  constructor(public code: number, message: string, public data?: any) { super(message) }
}

type Pending = { resolve: (v: any) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }

/** Reports connection trouble to the bridge log (~/Library/Logs/Atalaya/bridge.log in the app). */
function clientLog(message: string) {
  const w = typeof location === 'undefined' ? 'main' : new URLSearchParams(location.search).get('w') ?? 'main'
  try { void fetch('/api/hermes/client-log', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ window: w, message }) }).catch(() => {}) } catch { /* no fetch */ }
}

export class Gateway {
  private ws: WebSocket | null = null
  private nextId = 1
  private pending = new Map<string, Pending>()
  private retry = 0
  private closeReason: string | null = null
  private stopped = false
  private ping: ReturnType<typeof setInterval> | null = null
  state: ConnState = 'idle'
  lastError: string | null = null

  onState: (s: ConnState, error: string | null) => void = () => {}
  onEvent: (e: GatewayEvent) => void = () => {}
  onServerRequest: (r: ServerRequest) => void = () => {}
  onReady: () => void = () => {}

  constructor(private url: string) {}

  connect() {
    this.stopped = false
    this.setState('connecting', null)
    const ws = new WebSocket(this.url)
    this.ws = ws
    ws.onmessage = ev => this.handle(ev.data as string)
    ws.onclose = ev => {
      if (this.ws !== ws) return
      clientLog(`connection closed: ${this.closeReason ?? `code ${ev.code}${ev.reason ? ` ${ev.reason}` : ''}`} (was ${this.state})`)
      this.closeReason = null
      this.ws = null
      if (this.ping) clearInterval(this.ping)
      for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new Error(t('lib.gw.connectionLost'))) }
      this.pending.clear()
      if (this.stopped) return
      if (this.state !== 'error') this.setState('connecting', ev.code === 4001 ? this.lastError : t('lib.gw.reconnecting'))
      const delay = Math.min(15000, 500 * 2 ** this.retry++)
      setTimeout(() => this.connect(), delay)
    }
  }

  close() { this.stopped = true; this.ws?.close() }

  private setState(s: ConnState, error: string | null) {
    this.state = s
    this.lastError = error
    this.onState(s, error)
  }

  private handle(raw: string) {
    let m: any
    try { m = JSON.parse(raw) } catch { return }
    if (m.method === 'atalaya.status') {
      const { state, message } = m.params ?? {}
      if (state === 'error') this.setState('error', message ?? t('lib.gw.connectionError'))
      else if (state === 'connecting') this.setState('connecting', null)
      return
    }
    if (m.method === 'event') {
      const ev = m.params as GatewayEvent
      if (ev?.type === 'gateway.ready') void this.ready()
      else this.onEvent(ev)
      return
    }
    if (m.method && m.id !== undefined && m.id !== null) { this.onServerRequest({ id: m.id, method: m.method, params: m.params }); return }
    if (m.id !== undefined && m.id !== null) {
      const p = this.pending.get(String(m.id))
      if (!p) return
      this.pending.delete(String(m.id))
      clearTimeout(p.timer)
      if (m.error) p.reject(new RpcError(m.error.code, m.error.data?.reason ?? m.error.message, m.error.data))
      else p.resolve(m.result)
    }
  }

  private async ready() {
    this.retry = 0
    try { await this.call('client.capabilities', { server_requests: true }) } catch { /* older gateways */ }
    this.setState('open', null)
    if (this.ping) clearInterval(this.ping)
    // A gateway that pauses for a few seconds is not a lost connection: only give up after two
    // pings in a row go unanswered (~50 s). Reconnecting during a pause would not help anyway.
    let missed = 0
    this.ping = setInterval(() => {
      const t0 = Date.now()
      this.call('gateway.ping', {}, 20000).then(() => {
        const ms = Date.now() - t0
        if (ms > 3000) clientLog(`slow gateway ping: ${ms} ms`)
        missed = 0
      }).catch(() => {
        missed++
        clientLog(`gateway ping unanswered (${missed} in a row)`)
        if (missed >= 2 && this.state === 'open') { this.closeReason = 'two pings unanswered'; this.ws?.close() }
      })
    }, 25000)
    this.onReady()
  }

  call<T = any>(method: string, params: Record<string, unknown> = {}, timeoutMs = 120000): Promise<T> {
    return new Promise((resolve, reject) => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) { reject(new Error(t('lib.gw.noConnection'))); return }
      const id = `a${this.nextId++}`
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(t('lib.gw.noResponse', { method }))) }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer })
      this.ws.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }))
    })
  }

  respond(id: string | number, result: unknown) {
    this.ws?.send(JSON.stringify({ jsonrpc: '2.0', id, result }))
  }
}

export const uuid = () => crypto.randomUUID()

export function bridgeUrl() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws'
  return `${proto}://${location.host}/ws`
}
