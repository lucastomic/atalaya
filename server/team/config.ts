/**
 * The team file: who may log in to a team-mode bridge and which Hermes profiles each user may use.
 *
 *   ~/.config/atalaya/team.json (or the path in ATALAYA_TEAM_CONFIG), mode 0600:
 *   {
 *     "publicOrigins": ["https://host.example.ts.net:10002"],
 *     "users": [{ "name": "ana", "displayName": "Ana", "passwordHash": "scrypt$...", "profiles": ["equipo"], "admin": false }],
 *     "fileRoots": { "equipo": ["~/.hermes/profiles/equipo/"] },
 *     "auditDir": "~/.local/state/atalaya/audit"
 *   }
 *
 * `profiles: ["*"]` grants every profile (meant for the owner). A file that exists but does not parse
 * or validate stops the bridge: team mode fails closed, never open.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

export type TeamUser = {
  name: string
  displayName?: string
  passwordHash: string
  profiles: string[]
  admin?: boolean
}

export type TeamConfig = {
  publicOrigins: string[]
  users: TeamUser[]
  fileRoots: Record<string, string[]>
  auditDir?: string
}

export const USER_RE = /^[a-z][a-z0-9_-]{0,31}$/
export const PROFILE_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/i

export const teamConfigPath = (env = process.env) =>
  env.ATALAYA_TEAM_CONFIG ?? join(homedir(), '.config', 'atalaya', 'team.json')

export const emptyTeamConfig = (): TeamConfig => ({ publicOrigins: [], users: [], fileRoots: {} })

/** Validates a parsed team file. Throws with a message that names the first problem. */
export function parseTeamConfig(raw: unknown): TeamConfig {
  const fail = (msg: string): never => { throw new Error(`team file: ${msg}`) }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('must be a JSON object')
  const o = raw as Record<string, unknown>
  const publicOrigins = o.publicOrigins ?? []
  if (!Array.isArray(publicOrigins)) fail('publicOrigins must be a list')
  for (const origin of publicOrigins as unknown[]) {
    if (typeof origin !== 'string') fail('publicOrigins must hold strings')
    let u: URL | null = null
    try { u = new URL(origin as string) } catch { /* checked below */ }
    if (!u || !/^https?:$/.test(u.protocol) || u.origin !== origin) fail(`publicOrigins: "${origin}" is not an origin like https://host:port`)
  }
  const users = o.users ?? []
  if (!Array.isArray(users)) fail('users must be a list')
  const seen = new Set<string>()
  const out: TeamUser[] = []
  for (const u of users as unknown[]) {
    if (!u || typeof u !== 'object') fail('every user must be an object')
    const x = u as Record<string, unknown>
    if (typeof x.name !== 'string' || !USER_RE.test(x.name)) fail(`invalid user name ${JSON.stringify(x.name)} (lowercase letters, digits, - and _)`)
    const name = x.name as string
    if (seen.has(name)) fail(`user "${name}" appears twice`)
    seen.add(name)
    if (typeof x.passwordHash !== 'string' || !x.passwordHash.startsWith('scrypt$')) fail(`user "${name}" has no scrypt passwordHash`)
    if (!Array.isArray(x.profiles) || x.profiles.some(p => typeof p !== 'string' || (p !== '*' && !PROFILE_RE.test(p)))) fail(`user "${name}": profiles must be a list of profile names`)
    if (x.displayName !== undefined && (typeof x.displayName !== 'string' || x.displayName.length > 80)) fail(`user "${name}": displayName must be a short string`)
    if (x.admin !== undefined && typeof x.admin !== 'boolean') fail(`user "${name}": admin must be true or false`)
    out.push({ name, passwordHash: x.passwordHash as string, profiles: [...new Set(x.profiles as string[])], ...(x.displayName ? { displayName: x.displayName as string } : {}), ...(x.admin ? { admin: true } : {}) })
  }
  const fileRoots = o.fileRoots ?? {}
  if (!fileRoots || typeof fileRoots !== 'object' || Array.isArray(fileRoots)) fail('fileRoots must be an object')
  for (const [profile, roots] of Object.entries(fileRoots as Record<string, unknown>)) {
    if (!PROFILE_RE.test(profile)) fail(`fileRoots: invalid profile "${profile}"`)
    if (!Array.isArray(roots) || roots.some(r => typeof r !== 'string' || !(r.startsWith('/') || r.startsWith('~/')) || r.includes('\0') || r.split('/').includes('..'))) {
      fail(`fileRoots.${profile} must be a list of absolute (or ~/) directories without ".."`)
    }
  }
  if (o.auditDir !== undefined && (typeof o.auditDir !== 'string' || !(o.auditDir.startsWith('/') || o.auditDir.startsWith('~/')))) fail('auditDir must be an absolute (or ~/) path')
  return {
    publicOrigins: publicOrigins as string[],
    users: out,
    fileRoots: fileRoots as Record<string, string[]>,
    ...(o.auditDir ? { auditDir: o.auditDir as string } : {})
  }
}

/** The team file, or null when it does not exist (single-user mode). Throws when it exists but is invalid. */
export function loadTeamConfig(path: string): TeamConfig | null {
  if (!existsSync(path)) return null
  let raw: unknown
  try { raw = JSON.parse(readFileSync(path, 'utf8')) } catch (e) { throw new Error(`team file: ${path} is not valid JSON (${(e as Error).message})`) }
  return parseTeamConfig(raw)
}

/** Writes the team file atomically with mode 0600 (its directory 0700 when it has to be created). */
export function saveTeamConfig(path: string, cfg: TeamConfig) {
  parseTeamConfig(cfg)
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const tmp = `${path}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(cfg, null, 2) + '\n', { mode: 0o600 })
  chmodSync(tmp, 0o600)
  renameSync(tmp, path)
}

export const findUser = (cfg: TeamConfig | null, name: string) => cfg?.users.find(u => u.name === name) ?? null

export const userMayUse = (user: Pick<TeamUser, 'profiles'>, profile: unknown): profile is string =>
  typeof profile === 'string' && PROFILE_RE.test(profile) && (user.profiles.includes('*') || user.profiles.includes(profile))

/** The directories a profile's files may be served from (default: the profile's home). */
export const fileRootsFor = (cfg: TeamConfig, profile: string) =>
  cfg.fileRoots[profile]?.length ? cfg.fileRoots[profile] : [`~/.hermes/profiles/${profile}/`]
