/**
 * Team-mode audit log: JSONL, one file per UTC day (`YYYY-MM-DD.jsonl`), files 0600 in a 0700 directory.
 * Never receives tickets, passwords, cookies or hashes: callers pass only the fields below.
 */
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { AuditRecord } from './filter'

export type AuditKind = 'login' | 'login_failed' | 'logout' | 'http' | AuditRecord['kind']

export type AuditEntry = Omit<AuditRecord, 'kind'> & {
  ts: string
  user: string | null
  addr: string
  kind: AuditKind
  path?: string
  status?: number
}

export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

export class AuditLog {
  private dirReady = false
  constructor(readonly dir: string, private onError: (e: Error) => void = () => {}) {}

  private file(date: string) { return join(this.dir, `${date}.jsonl`) }

  write(entry: Omit<AuditEntry, 'ts'> & { ts?: string }) {
    const ts = entry.ts ?? new Date().toISOString()
    const line = JSON.stringify({ ...entry, ts }) + '\n'
    try {
      if (!this.dirReady) { mkdirSync(this.dir, { recursive: true, mode: 0o700 }); this.dirReady = true }
      const f = this.file(ts.slice(0, 10))
      const fresh = !existsSync(f)
      appendFileSync(f, line, { mode: 0o600 })
      if (fresh || (statSync(f).mode & 0o077) !== 0) chmodSync(f, 0o600)
    } catch (e) {
      this.dirReady = false
      this.onError(e as Error)
    }
  }

  /** One day's entries, optionally for one user. Unknown days are empty. */
  read(date: string, user?: string | null): AuditEntry[] {
    if (!DATE_RE.test(date)) throw Object.assign(new Error('date must be YYYY-MM-DD'), { status: 400 })
    let text: string
    try { text = readFileSync(this.file(date), 'utf8') } catch { return [] }
    const out: AuditEntry[] = []
    for (const line of text.split('\n')) {
      if (!line) continue
      try {
        const e = JSON.parse(line) as AuditEntry
        if (!user || e.user === user) out.push(e)
      } catch { /* a torn line from a crash: skip it */ }
    }
    return out
  }
}
