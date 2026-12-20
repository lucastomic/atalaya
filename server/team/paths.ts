/**
 * The path rule for `/api/hermes/file` in team mode: a file is served only when its path sits under
 * one of the profile's file roots. Pure lexical check plus an optional realpath pass (local mode only:
 * the bridge then sees the same disk as the gateway and can resolve symlinks itself).
 */
import { realpath } from 'node:fs/promises'
import { posix } from 'node:path'

export type PathVerdict = { ok: true; path: string } | { ok: false; reason: string }

/** `~` and `~/x` → absolute under *home*; anything else is returned as is. */
export const expandHome = (p: string, home: string) => (p === '~' ? home : p.startsWith('~/') ? posix.join(home, p.slice(2)) : p)

const withSlash = (p: string) => (p.endsWith('/') ? p : p + '/')

/** Normalised absolute root with a trailing slash, or null when the root itself is unusable. */
function rootOf(root: string, home: string): string | null {
  if (typeof root !== 'string' || root.includes('\0')) return null
  const abs = expandHome(root, home)
  if (!abs.startsWith('/') || abs.split('/').includes('..')) return null
  const n = withSlash(posix.normalize(abs))
  return n === '/' ? null : n  // "/" as a root would allow everything: never
}

/**
 * Lexical check. Rejects: non-strings, empty, NUL, any `..` segment (before normalising, so
 * `a/../b` never sneaks through), relative paths, `~user`, and anything outside every root.
 */
export function checkFilePath(path: unknown, roots: string[], home: string): PathVerdict {
  if (typeof path !== 'string' || !path) return { ok: false, reason: 'missing path' }
  if (path.includes('\0')) return { ok: false, reason: 'NUL in path' }
  if (path.length > 4096) return { ok: false, reason: 'path too long' }
  if (!(path.startsWith('/') || path.startsWith('~/'))) return { ok: false, reason: 'path must be absolute' }
  if (path.split('/').includes('..') || path.split('\\').includes('..')) return { ok: false, reason: '".." in path' }
  const abs = posix.normalize(expandHome(path, home))
  for (const r of roots) {
    const root = rootOf(r, home)
    if (root && abs.startsWith(root) && abs.length > root.length) return { ok: true, path: abs }
  }
  return { ok: false, reason: 'path outside the profile' }
}

/**
 * The lexical check, then the same check on the real paths (symlinks resolved) when the file is on
 * this machine. A path that does not exist is refused: there is nothing to serve.
 */
export async function checkFilePathReal(path: unknown, roots: string[], home: string): Promise<PathVerdict> {
  const lexical = checkFilePath(path, roots, home)
  if (!lexical.ok) return lexical
  let real: string
  try { real = await realpath(lexical.path) } catch { return { ok: false, reason: 'file not found' } }
  const realRoots: string[] = []
  for (const r of roots) {
    const root = rootOf(r, home)
    if (!root) continue
    try { realRoots.push(withSlash(await realpath(root))) } catch { /* a missing root grants nothing */ }
  }
  if (realRoots.some(root => root !== '/' && real.startsWith(root) && real.length > root.length)) return { ok: true, path: lexical.path }
  return { ok: false, reason: 'path outside the profile (symlink)' }
}
