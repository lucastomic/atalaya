/**
 * Manage team-mode users without hand-editing hashes.
 *
 *   npm run team -- add ana --profiles equipo[,otro] [--display-name "Ana"] [--admin] [--password-stdin]
 *   npm run team -- set ana [--profiles equipo] [--display-name "Ana"] [--admin | --no-admin]
 *   npm run team -- passwd ana [--password-stdin]
 *   npm run team -- remove ana
 *   npm run team -- list
 *
 * Works on ~/.config/atalaya/team.json (or ATALAYA_TEAM_CONFIG) and writes it with mode 0600.
 * A running bridge picks the change up within a few seconds: removing a user or changing a
 * password ends that user's sessions.
 */
import { emptyTeamConfig, loadTeamConfig, PROFILE_RE, saveTeamConfig, teamConfigPath, USER_RE, type TeamConfig, type TeamUser } from './config'
import { hashPassword } from './auth'

const USAGE = `Usage:
  npm run team -- add <name> --profiles <p1,p2|*> [--display-name <text>] [--admin] [--password-stdin]
  npm run team -- set <name> [--profiles <p1,p2|*>] [--display-name <text>] [--admin | --no-admin]
  npm run team -- passwd <name> [--password-stdin]
  npm run team -- remove <name>
  npm run team -- list`

function die(msg: string): never { process.stderr.write(msg + '\n'); process.exit(1) }

function parseArgs(argv: string[]) {
  const pos: string[] = []
  const flags = new Map<string, string | true>()
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (!a.startsWith('--')) { pos.push(a); continue }
    const [k, inline] = a.slice(2).split('=', 2)
    if (['profiles', 'display-name'].includes(k)) {
      const v = inline ?? argv[++i]
      if (v === undefined) die(`--${k} needs a value`)
      flags.set(k, v)
    } else if (['admin', 'no-admin', 'password-stdin'].includes(k)) flags.set(k, true)
    else die(`Unknown option --${k}\n${USAGE}`)
  }
  return { pos, flags }
}

function parseProfiles(v: string): string[] {
  const list = [...new Set(v.split(',').map(s => s.trim()).filter(Boolean))]
  if (!list.length || list.some(p => p !== '*' && !PROFILE_RE.test(p))) die(`Invalid --profiles "${v}": comma-separated profile names, or *`)
  return list
}

async function readAll(stream: NodeJS.ReadStream): Promise<string> {
  let s = ''
  for await (const chunk of stream) s += chunk
  return s
}

/** Reads one line from the terminal without echoing it. */
function askHidden(prompt: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const stdin = process.stdin
    if (!stdin.isTTY) { reject(new Error('No terminal to ask for the password: use --password-stdin')); return }
    process.stderr.write(prompt)
    let value = ''
    stdin.setRawMode(true)
    stdin.resume()
    stdin.setEncoding('utf8')
    const done = (err?: Error) => {
      stdin.setRawMode(false); stdin.pause(); stdin.off('data', onData)
      process.stderr.write('\n')
      if (err) reject(err); else resolve(value)
    }
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') return done()
        if (ch === '\u0003') return done(new Error('Cancelled'))
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1)
        else if (ch >= ' ') value += ch
      }
    }
    stdin.on('data', onData)
  })
}

async function getPassword(fromStdin: boolean): Promise<string> {
  if (fromStdin) {
    const pw = (await readAll(process.stdin)).replace(/\r?\n$/, '')
    if (pw.includes('\n')) die('--password-stdin expects a single line')
    return pw
  }
  const a = await askHidden('Password (min. 8 characters): ')
  const b = await askHidden('Repeat it: ')
  if (a !== b) die('The passwords do not match')
  return a
}

async function main() {
  const { pos, flags } = parseArgs(process.argv.slice(2))
  const [cmd, name] = pos
  const path = teamConfigPath()
  let cfg: TeamConfig
  try { cfg = loadTeamConfig(path) ?? emptyTeamConfig() } catch (e) { die((e as Error).message) }
  const find = () => cfg.users.find(u => u.name === name)
  const needName = () => { if (!name || !USER_RE.test(name)) die(`Give a user name (lowercase letters, digits, - and _)\n${USAGE}`) }

  switch (cmd) {
    case 'list': {
      if (!cfg.users.length) { console.log(`No users in ${path}`); return }
      for (const u of cfg.users) console.log(`${u.name.padEnd(16)} ${(u.displayName ?? '').padEnd(20)} ${u.admin ? 'admin ' : '      '} ${u.profiles.join(',')}`)
      return
    }
    case 'add': {
      needName()
      if (find()) die(`User "${name}" already exists (use passwd or set)`)
      const profiles = flags.get('profiles')
      if (typeof profiles !== 'string') die('add needs --profiles')
      const user: TeamUser = { name, passwordHash: await hashPassword(await getPassword(flags.has('password-stdin'))), profiles: parseProfiles(profiles) }
      const dn = flags.get('display-name')
      if (typeof dn === 'string' && dn.trim()) user.displayName = dn.trim()
      if (flags.has('admin')) user.admin = true
      cfg.users.push(user)
      saveTeamConfig(path, cfg)
      console.log(`Added ${name} (${user.profiles.join(',')}) to ${path}`)
      return
    }
    case 'set': {
      needName()
      const u = find() ?? die(`No user "${name}"`)
      const profiles = flags.get('profiles')
      if (typeof profiles === 'string') u.profiles = parseProfiles(profiles)
      const dn = flags.get('display-name')
      if (typeof dn === 'string') { if (dn.trim()) u.displayName = dn.trim(); else delete u.displayName }
      if (flags.has('admin')) u.admin = true
      if (flags.has('no-admin')) delete u.admin
      saveTeamConfig(path, cfg)
      console.log(`Updated ${name}`)
      return
    }
    case 'passwd': {
      needName()
      const u = find() ?? die(`No user "${name}"`)
      u.passwordHash = await hashPassword(await getPassword(flags.has('password-stdin')))
      saveTeamConfig(path, cfg)
      console.log(`Password changed for ${name}; their open sessions end`)
      return
    }
    case 'remove': {
      needName()
      if (!find()) die(`No user "${name}"`)
      cfg.users = cfg.users.filter(u => u.name !== name)
      saveTeamConfig(path, cfg)
      console.log(`Removed ${name}`)
      return
    }
    default:
      die(USAGE)
  }
}

main().catch(e => die(e instanceof Error ? e.message : String(e)))
