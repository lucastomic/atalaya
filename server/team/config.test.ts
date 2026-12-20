import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileRootsFor, loadTeamConfig, parseTeamConfig, saveTeamConfig, userMayUse } from './config'
import { AuditLog } from './audit'

const HASH = 'scrypt$1024$8$1$c2FsdHNhbHQ=$aGFzaGhhc2hoYXNoaGFzaGhhc2hoYXNoaGFzaA=='

describe('team file', () => {
  test('a valid file parses', () => {
    const cfg = parseTeamConfig({
      publicOrigins: ['https://host.example.ts.net:10002'],
      users: [{ name: 'ana', displayName: 'Ana', passwordHash: HASH, profiles: ['equipo'] }, { name: 'leo', passwordHash: HASH, profiles: ['*'], admin: true }],
      fileRoots: { equipo: ['~/.hermes/profiles/equipo/'] }
    })
    assert.equal(cfg.users.length, 2)
    assert.equal(cfg.users[1].admin, true)
  })

  test('invalid files are refused (fail closed)', () => {
    const bad: unknown[] = [
      null, [], { users: 'x' },
      { users: [{ name: 'Ana', passwordHash: HASH, profiles: [] }] },
      { users: [{ name: 'ana', passwordHash: 'plain', profiles: [] }] },
      { users: [{ name: 'ana', passwordHash: HASH, profiles: ['../x'] }] },
      { users: [{ name: 'ana', passwordHash: HASH, profiles: [] }, { name: 'ana', passwordHash: HASH, profiles: [] }] },
      { publicOrigins: ['https://host/path'] },
      { publicOrigins: ['*'] },
      { fileRoots: { equipo: ['relative/'] } },
      { fileRoots: { equipo: ['/home/x/../y'] } }
    ]
    for (const b of bad) assert.throws(() => parseTeamConfig(b), /team file/, JSON.stringify(b))
  })

  test('userMayUse: exact names or *', () => {
    assert.equal(userMayUse({ profiles: ['equipo'] }, 'equipo'), true)
    assert.equal(userMayUse({ profiles: ['equipo'] }, 'ventas'), false)
    assert.equal(userMayUse({ profiles: ['equipo'] }, undefined), false)
    assert.equal(userMayUse({ profiles: ['*'] }, 'ventas'), true)
    assert.equal(userMayUse({ profiles: ['*'] }, '../x'), false)
  })

  test('default file root is the profile home', () => {
    assert.deepEqual(fileRootsFor(parseTeamConfig({}), 'equipo'), ['~/.hermes/profiles/equipo/'])
  })

  test('save writes 0600 and round-trips; a missing file means no team mode', () => {
    const dir = mkdtempSync(join(tmpdir(), 'atalaya-team-'))
    try {
      const path = join(dir, 'sub', 'team.json')
      assert.equal(loadTeamConfig(path), null)
      saveTeamConfig(path, { publicOrigins: [], users: [{ name: 'ana', passwordHash: HASH, profiles: ['equipo'] }], fileRoots: {} })
      assert.equal(statSync(path).mode & 0o777, 0o600)
      assert.equal(loadTeamConfig(path)?.users[0].name, 'ana')
      writeFileSync(path, '{ not json')
      assert.throws(() => loadTeamConfig(path))
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
})

describe('audit log', () => {
  test('JSONL per day, 0600, filtered by user', () => {
    const dir = mkdtempSync(join(tmpdir(), 'atalaya-audit-'))
    try {
      const log = new AuditLog(join(dir, 'audit'))
      log.write({ ts: '2026-12-20T10:00:00.000Z', user: 'ana', addr: '100.64.0.1', kind: 'login' })
      log.write({ ts: '2026-12-20T10:01:00.000Z', user: 'leo', addr: '100.64.0.2', kind: 'rpc', method: 'prompt.submit', profile: 'equipo', text: 'hola' })
      log.write({ ts: '2026-12-21T09:00:00.000Z', user: 'ana', addr: '100.64.0.1', kind: 'logout' })
      const file = join(dir, 'audit', '2026-12-20.jsonl')
      assert.equal(statSync(file).mode & 0o777, 0o600)
      assert.equal(statSync(join(dir, 'audit')).mode & 0o777, 0o700)
      assert.equal(readFileSync(file, 'utf8').trim().split('\n').length, 2)
      assert.deepEqual(log.read('2026-12-20', 'ana').map(e => e.kind), ['login'])
      assert.equal(log.read('2026-12-20').length, 2)
      assert.deepEqual(log.read('2030-01-01'), [])
      assert.throws(() => log.read('../../etc/passwd'))
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
})
