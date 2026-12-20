/**
 * Team mode at run time: the loaded team file (re-read when it changes), login sessions, the login
 * throttle, the audit log and the `/api/atalaya/*` routes. The bridge owns sockets and the gateway;
 * this owns who the request is and what it may do.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { findUser, loadTeamConfig, type TeamConfig, type TeamUser } from './config'
import { parseCookies, SessionStore, Throttle, verifyPassword, type Session } from './auth'
import { AuditLog, type AuditEntry } from './audit'
import { SessionDirectory, type FilterUser } from './filter'
import { expandHome } from './paths'

export const COOKIE = 'atalaya_session'

export type Auth = { token: string; session: Session; user: TeamUser }
type Json = (res: ServerResponse, status: number, body: unknown) => void
type ReadBody = (req: IncomingMessage, max?: number) => Promise<any>
type Closable = { close(code?: number, reason?: string): void }

const today = () => new Date().toISOString().slice(0, 10)

/** The client address: the proxy's X-Forwarded-For (tailscale serve) when the peer is loopback. */
export function remoteAddr(req: IncomingMessage): string {
  const peer = req.socket.remoteAddress ?? 'unknown'
  const loopback = peer === '127.0.0.1' || peer === '::1' || peer === '::ffff:127.0.0.1'
  const xff = req.headers['x-forwarded-for']
  const first = (Array.isArray(xff) ? xff[0] : xff)?.split(',')[0]?.trim()
  return (loopback && first ? first : peer).slice(0, 64)
}

/** Whether the browser reached us over https (directly or through the proxy). */
export const isSecure = (req: IncomingMessage) =>
  (req.socket as { encrypted?: boolean }).encrypted === true
  || String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim() === 'https'
  || String(req.headers.origin ?? '').startsWith('https://')

export class TeamRuntime {
  readonly sessions = new SessionStore()
  /** Failed logins per user name: 5 free, then 30 s doubling up to 1 h. */
  readonly byName = new Throttle()
  /** Failed logins per address: more room (several people may share one), same backoff. */
  readonly byAddr = new Throttle({ free: 20, baseMs: 30_000, maxMs: 3_600_000, forgetMs: 24 * 3_600_000, maxKeys: 10_000 })
  readonly directory = new SessionDirectory()
  readonly audit: AuditLog
  private uploads = new Map<string, Set<string>>()
  private sockets = new Map<string, Set<Closable>>()
  private mtime = 0
  private checkedAt = 0
  private verifying = 0

  private constructor(readonly path: string, public cfg: TeamConfig, private log: (...a: unknown[]) => void) {
    const dir = expandHome(process.env.ATALAYA_AUDIT_DIR ?? cfg.auditDir ?? join(homedir(), '.local', 'state', 'atalaya', 'audit'), homedir())
    this.audit = new AuditLog(dir, e => log('audit log write failed:', e.message))
    this.mtime = statSync(path).mtimeMs
  }

  /** The runtime when the team file exists; null for single-user mode. Throws when the file is invalid. */
  static load(path: string, log: (...a: unknown[]) => void): TeamRuntime | null {
    const cfg = loadTeamConfig(path)
    return cfg ? new TeamRuntime(path, cfg, log) : null
  }

  /** Re-reads the team file when it changed (checked at most every 2 s). Removed users and new passwords end sessions. */
  refresh() {
    const now = Date.now()
    if (now - this.checkedAt < 2000) return
    this.checkedAt = now
    let mtime: number
    try { mtime = statSync(this.path).mtimeMs } catch {
      // The file is gone: nobody may log in until it is back (team mode never silently turns off).
      if (this.cfg.users.length) { this.log('team file disappeared: every team session ends'); this.apply({ ...this.cfg, users: [] }) }
      return
    }
    if (mtime === this.mtime) return
    this.mtime = mtime
    try {
      const next = loadTeamConfig(this.path)
      if (next) { this.apply(next); this.log(`team file reloaded (${next.users.length} users)`) }
    } catch (e) {
      this.log(`team file NOT reloaded, keeping the previous one: ${(e as Error).message}`)
    }
  }

  private apply(next: TeamConfig) {
    for (const old of this.cfg.users) {
      const now = findUser(next, old.name)
      if (!now || now.passwordHash !== old.passwordHash) this.endUser(old.name)
    }
    this.cfg = next
  }

  private endUser(name: string) {
    for (const token of this.sessions.revokeUser(name)) this.closeSockets(token)
    this.uploads.delete(name)
  }

  user(name: string): TeamUser | null { return findUser(this.cfg, name) }

  filterUser(name: string): FilterUser | null {
    const u = this.user(name)
    return u ? { name: u.name, profiles: u.profiles, admin: !!u.admin } : null
  }

  /** The logged-in user behind a request (cookie), or null. */
  auth(req: IncomingMessage): Auth | null {
    this.refresh()
    const token = parseCookies(req.headers.cookie).get(COOKIE)
    const session = token ? this.sessions.get(token) : null
    const user = session ? this.user(session.user) : null
    return token && session && user ? { token, session, user } : null
  }

  /** Checks a socket's session is still alive (called per frame). */
  alive(token: string) { this.refresh(); const s = this.sessions.get(token); return !!s && !!this.user(s.user) }

  addSocket(token: string, ws: Closable) {
    const set = this.sockets.get(token) ?? new Set()
    set.add(ws)
    this.sockets.set(token, set)
  }
  removeSocket(token: string, ws: Closable) {
    const set = this.sockets.get(token)
    set?.delete(ws)
    if (set && !set.size) this.sockets.delete(token)
  }
  private closeSockets(token: string) {
    for (const ws of this.sockets.get(token) ?? []) { try { ws.close(4401, 'logged out') } catch { /* already closed */ } }
    this.sockets.delete(token)
  }

  /** Image paths the upload route returned to this user (the only ones prompt.submit may attach). */
  uploadsFor(user: string): Set<string> {
    let set = this.uploads.get(user)
    if (!set) { set = new Set(); this.uploads.set(user, set) }
    return set
  }
  addUpload(user: string, path: unknown) {
    if (typeof path !== 'string' || !path) return
    const set = this.uploadsFor(user)
    set.add(path)
    while (set.size > 500) set.delete(set.values().next().value!)
  }

  write(req: IncomingMessage, user: string | null, entry: Omit<AuditEntry, 'ts' | 'user' | 'addr'>) {
    this.audit.write({ user, addr: remoteAddr(req), ...entry })
  }

  private cookie(req: IncomingMessage, value: string, maxAge: number) {
    return `${COOKIE}=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${isSecure(req) ? '; Secure' : ''}`
  }

  /** `/api/atalaya/*`. Returns false when the path is not one of these routes. */
  async handle(req: IncomingMessage, res: ServerResponse, url: URL, json: Json, readBody: ReadBody): Promise<boolean> {
    const route = `${req.method} ${url.pathname}`
    if (route === 'GET /api/atalaya/me') {
      const a = this.auth(req)
      json(res, 200, { team: true, user: a ? { name: a.user.name, displayName: a.user.displayName ?? a.user.name, admin: !!a.user.admin, profiles: a.user.profiles } : null })
      return true
    }
    if (route === 'POST /api/atalaya/login') { await this.login(req, res, json, readBody); return true }
    if (route === 'POST /api/atalaya/logout') {
      const a = this.auth(req)
      if (a) {
        this.sessions.revoke(a.token)
        this.closeSockets(a.token)
        this.write(req, a.user.name, { kind: 'logout' })
      }
      res.setHeader('set-cookie', this.cookie(req, '', 0))
      json(res, 200, { ok: true })
      return true
    }
    if (route === 'GET /api/atalaya/audit') {
      const a = this.auth(req)
      if (!a) { json(res, 401, { error: 'not logged in' }); return true }
      if (!a.user.admin) { json(res, 403, { error: 'admins only' }); return true }
      const date = url.searchParams.get('date') || today()
      json(res, 200, { date, entries: this.audit.read(date, url.searchParams.get('user')) })
      return true
    }
    return false
  }

  private async login(req: IncomingMessage, res: ServerResponse, json: Json, readBody: ReadBody) {
    const body = await readBody(req, 4000).catch(() => null)
    const name = typeof body?.name === 'string' ? body.name.trim().toLowerCase().slice(0, 64) : ''
    const password = body?.password
    const addr = remoteAddr(req)
    if (!name || typeof password !== 'string' || !password || password.length > 1024) { json(res, 400, { error: 'invalid_request' }); return }
    const nameKey = `name:${name}`, addrKey = `addr:${addr}`
    const wait = Math.max(this.byName.retryAfter(nameKey), this.byAddr.retryAfter(addrKey))
    if (wait > 0) {
      this.audit.write({ user: name, addr, kind: 'login_failed', reason: 'throttled' })
      res.setHeader('retry-after', String(Math.ceil(wait / 1000)))
      json(res, 429, { error: 'too_many_attempts', retryAfter: Math.ceil(wait / 1000) })
      return
    }
    // scrypt holds ~32 MB per check: a burst of logins must not exhaust memory.
    if (this.verifying >= 4) { res.setHeader('retry-after', '2'); json(res, 503, { error: 'busy' }); return }
    // Counted before the (slow) check so parallel guesses cannot all slip through the free window.
    this.byName.fail(nameKey); this.byAddr.fail(addrKey)
    const user = this.user(name)
    this.verifying++
    let ok = false
    try { ok = await verifyPassword(password, user?.passwordHash ?? null) } finally { this.verifying-- }
    if (!ok || !user) {
      this.audit.write({ user: name, addr, kind: 'login_failed', reason: user ? 'bad_password' : 'unknown_user' })
      json(res, 401, { error: 'invalid_credentials' })
      return
    }
    this.byName.succeed(nameKey); this.byAddr.forgive(addrKey)
    const { token } = this.sessions.create(user.name, addr)
    this.audit.write({ user: user.name, addr, kind: 'login' })
    res.setHeader('set-cookie', this.cookie(req, token, Math.floor(12 * 3600)))
    json(res, 200, { user: { name: user.name, displayName: user.displayName ?? user.name, admin: !!user.admin, profiles: user.profiles } })
  }
}
