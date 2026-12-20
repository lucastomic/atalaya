/**
 * Team-mode authentication: scrypt password hashes, in-memory login sessions and a failed-login
 * throttle. No I/O beyond node:crypto; the clock is injectable so the rules are testable.
 */
import { randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from 'node:crypto'

const scrypt = (password: string, salt: Buffer, len: number, opts: ScryptOptions) =>
  new Promise<Buffer>((resolve, reject) => scryptCb(password, salt, len, opts, (err, key) => (err ? reject(err) : resolve(key))))

// N=2^15, r=8, p=1: ~32 MB and ~100 ms per check; a guess costs the attacker the same.
const DEFAULT = { N: 32768, r: 8, p: 1, keylen: 32 }
const MAXMEM = 128 * 1024 * 1024
export const MAX_PASSWORD = 1024

/** `scrypt$N$r$p$<salt b64>$<hash b64>` */
export async function hashPassword(password: string, params = DEFAULT): Promise<string> {
  if (typeof password !== 'string' || password.length < 8) throw new Error('The password must have at least 8 characters')
  if (password.length > MAX_PASSWORD) throw new Error('The password is too long')
  const salt = randomBytes(16)
  const key = await scrypt(password.normalize('NFC'), salt, params.keylen, { N: params.N, r: params.r, p: params.p, maxmem: MAXMEM })
  return `scrypt$${params.N}$${params.r}$${params.p}$${salt.toString('base64')}$${key.toString('base64')}`
}

/** A well-formed hash nobody's password matches: unknown users cost the same time as known ones. */
let dummyHash: Promise<string> | null = null
const dummy = () => (dummyHash ??= hashPassword(randomBytes(24).toString('base64')))

export async function verifyPassword(password: unknown, stored: string | null | undefined): Promise<boolean> {
  const hash = stored ?? await dummy()
  const parts = hash.split('$')
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false
  const [N, r, p] = parts.slice(1, 4).map(Number)
  const salt = Buffer.from(parts[4], 'base64'), expected = Buffer.from(parts[5], 'base64')
  if (![N, r, p].every(Number.isInteger) || N < 2 || (N & (N - 1)) !== 0 || N > 1 << 20 || r < 1 || r > 32 || p < 1 || p > 16) return false
  if (!salt.length || expected.length < 16 || expected.length > 64) return false
  const pw = typeof password === 'string' && password.length <= MAX_PASSWORD ? password : ''
  let key: Buffer
  try { key = await scrypt(pw.normalize('NFC'), salt, expected.length, { N, r, p, maxmem: MAXMEM }) } catch { return false }
  const ok = timingSafeEqual(key, expected)
  return ok && stored != null && typeof password === 'string' && password.length > 0 && password.length <= MAX_PASSWORD
}

// ---------------------------------------------------------------- sessions

export type Session = { user: string; created: number; expires: number; addr: string }
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000

/** Login sessions, in memory: a bridge restart logs everyone out (on purpose). */
export class SessionStore {
  private byToken = new Map<string, Session>()
  constructor(private ttl = SESSION_TTL_MS, private now = () => Date.now()) {}

  create(user: string, addr: string): { token: string; session: Session } {
    this.prune()
    const token = randomBytes(32).toString('base64url')  // 256 bits
    const t = this.now()
    const session = { user, created: t, expires: t + this.ttl, addr }
    this.byToken.set(token, session)
    return { token, session }
  }

  get(token: string | undefined | null): Session | null {
    if (!token || token.length > 100) return null
    const s = this.byToken.get(token)
    if (!s) return null
    if (s.expires <= this.now()) { this.byToken.delete(token); return null }
    return s
  }

  revoke(token: string | undefined | null) { if (token) this.byToken.delete(token) }

  /** Ends every session of a user (removed from the team file or with a new password). Returns the tokens ended. */
  revokeUser(user: string): string[] {
    const gone: string[] = []
    for (const [token, s] of this.byToken) if (s.user === user) { this.byToken.delete(token); gone.push(token) }
    return gone
  }

  users(): Set<string> { return new Set([...this.byToken.values()].map(s => s.user)) }

  prune() {
    const t = this.now()
    for (const [token, s] of this.byToken) if (s.expires <= t) this.byToken.delete(token)
  }
}

// ---------------------------------------------------------------- throttle

/**
 * Failed logins per key (`name:ana`, `addr:100.64.0.7`). The first `free` failures cost nothing;
 * after that every attempt waits `base × 2^(extra failures)`, capped at `max`. A success clears the key.
 * With the defaults a name gets 5 free tries, then 30 s, 1 min, 2 min… up to 1 h between guesses.
 */
export class Throttle {
  private entries = new Map<string, { fails: number; last: number }>()
  constructor(private opts = { free: 5, baseMs: 30_000, maxMs: 3_600_000, forgetMs: 24 * 3_600_000, maxKeys: 10_000 }, private now = () => Date.now()) {}

  /** Milliseconds until this key may try again (0 = now). */
  retryAfter(key: string): number {
    const e = this.entries.get(key)
    if (!e) return 0
    const t = this.now()
    if (t - e.last > this.opts.forgetMs) { this.entries.delete(key); return 0 }
    if (e.fails < this.opts.free) return 0
    const wait = Math.min(this.opts.maxMs, this.opts.baseMs * 2 ** (e.fails - this.opts.free))
    return Math.max(0, e.last + wait - t)
  }

  fail(key: string) {
    const e = this.entries.get(key) ?? { fails: 0, last: 0 }
    e.fails++
    e.last = this.now()
    this.entries.delete(key)
    this.entries.set(key, e)
    // Bounded memory: drop the oldest keys (Map keeps insertion order; fail() re-inserts).
    while (this.entries.size > this.opts.maxKeys) this.entries.delete(this.entries.keys().next().value!)
  }

  succeed(key: string) { this.entries.delete(key) }

  /** Takes back one failure (an attempt counted up front that turned out right). */
  forgive(key: string) {
    const e = this.entries.get(key)
    if (e && --e.fails <= 0) this.entries.delete(key)
  }
}

/** Parses a Cookie header into a map (first value wins). */
export function parseCookies(header: string | undefined): Map<string, string> {
  const out = new Map<string, string>()
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=')
    if (i < 1) continue
    const k = part.slice(0, i).trim(), v = part.slice(i + 1).trim()
    if (!out.has(k)) out.set(k, v)
  }
  return out
}
