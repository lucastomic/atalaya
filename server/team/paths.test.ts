import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkFilePath, checkFilePathReal } from './paths'

const HOME = '/home/ana'
const ROOTS = ['~/.hermes/profiles/equipo/']

describe('checkFilePath (lexical)', () => {
  test('inside the root', () => {
    assert.deepEqual(checkFilePath('~/.hermes/profiles/equipo/out/report.pdf', ROOTS, HOME), { ok: true, path: '/home/ana/.hermes/profiles/equipo/out/report.pdf' })
    assert.equal(checkFilePath('/home/ana/.hermes/profiles/equipo/a.png', ROOTS, HOME).ok, true)
    assert.equal(checkFilePath('/home/ana/.hermes/profiles/equipo//a//b.txt', ROOTS, HOME).ok, true)
  })

  test('path traversal', () => {
    for (const p of [
      '~/.hermes/profiles/equipo/../ventas/.env',
      '/home/ana/.hermes/profiles/equipo/../../config.yaml',
      '/home/ana/.hermes/profiles/equipo/x/../../ventas/a',
      '/home/ana/.hermes/profiles/equipo/..',
      '/home/ana/.hermes/profiles/equipo/..\\..\\ventas'
    ]) assert.deepEqual(checkFilePath(p, ROOTS, HOME), { ok: false, reason: '".." in path' }, p)
  })

  test('outside every root, including look-alike prefixes', () => {
    for (const p of ['/home/ana/.hermes/profiles/ventas/a', '/home/ana/.hermes/profiles/equipo-old/a', '/home/ana/.hermes/profiles/equipo', '/home/ana/.hermes/profiles/equipo/', '/etc/passwd', '~/.ssh/id_ed25519']) {
      assert.equal(checkFilePath(p, ROOTS, HOME).ok, false, p)
    }
  })

  test('malformed paths', () => {
    for (const p of ['', 'relative/a', './a', '~ana/x', '~', '/home/ana/.hermes/profiles/equipo/a\0.png', 42, null, undefined, 'x'.repeat(5000)]) {
      assert.equal(checkFilePath(p, ROOTS, HOME).ok, false, String(p).slice(0, 40))
    }
  })

  test('a root of / or with .. grants nothing', () => {
    assert.equal(checkFilePath('/etc/passwd', ['/'], HOME).ok, false)
    assert.equal(checkFilePath('/home/ana/x', ['/home/ana/.hermes/../'], HOME).ok, false)
  })
})

describe('checkFilePathReal (symlinks resolved)', () => {
  let base = ''
  before(() => {
    base = mkdtempSync(join(tmpdir(), 'atalaya-paths-'))
    mkdirSync(join(base, 'equipo', 'out'), { recursive: true })
    mkdirSync(join(base, 'ventas'), { recursive: true })
    writeFileSync(join(base, 'equipo', 'out', 'ok.txt'), 'ok')
    writeFileSync(join(base, 'ventas', 'secret.txt'), 'secret')
    symlinkSync(join(base, 'ventas', 'secret.txt'), join(base, 'equipo', 'out', 'link.txt'))
    symlinkSync(join(base, 'ventas'), join(base, 'equipo', 'dir-link'))
  })
  after(() => rmSync(base, { recursive: true, force: true }))

  test('a real file inside passes', async () => {
    assert.equal((await checkFilePathReal(join(base, 'equipo', 'out', 'ok.txt'), [join(base, 'equipo')], HOME)).ok, true)
  })

  test('a symlink that leaves the root is refused', async () => {
    assert.equal((await checkFilePathReal(join(base, 'equipo', 'out', 'link.txt'), [join(base, 'equipo')], HOME)).ok, false)
    assert.equal((await checkFilePathReal(join(base, 'equipo', 'dir-link', 'secret.txt'), [join(base, 'equipo')], HOME)).ok, false)
  })

  test('a missing file is refused', async () => {
    assert.deepEqual(await checkFilePathReal(join(base, 'equipo', 'nope'), [join(base, 'equipo')], HOME), { ok: false, reason: 'file not found' })
  })
})
