import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { hashPassword, parseCookies, SessionStore, Throttle, verifyPassword } from './auth'

// Cheap parameters keep the suite fast; the format and checks are the same as in production.
const FAST = { N: 1024, r: 8, p: 1, keylen: 32 }

describe('password hashing', () => {
  test('hash then verify', async () => {
    const h = await hashPassword('correct horse', FAST)
    assert.match(h, /^scrypt\$1024\$8\$1\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/)
    assert.equal(await verifyPassword('correct horse', h), true)
    assert.equal(await verifyPassword('correct horsf', h), false)
    assert.equal(await verifyPassword('', h), false)
    assert.equal(await verifyPassword(undefined, h), false)
    assert.equal(await verifyPassword({ toString: () => 'correct horse' }, h), false)
  })

  test('salted: the same password hashes differently', async () => {
    assert.notEqual(await hashPassword('same password', FAST), await hashPassword('same password', FAST))
  })

  test('default parameters are scrypt N=32768', async () => {
    const h = await hashPassword('production cost')
    assert.ok(h.startsWith('scrypt$32768$8$1$'))
    assert.equal(await verifyPassword('production cost', h), true)
  })

  test('unknown user (no hash) and malformed hashes never verify', async () => {
    assert.equal(await verifyPassword('anything', null), false)
    for (const bad of ['', 'plain', 'scrypt$', 'scrypt$3$8$1$c2FsdA==$aGFzaGhhc2hoYXNoaGFzaA==', 'scrypt$1024$8$1$$', 'bcrypt$1024$8$1$a$b']) {
      assert.equal(await verifyPassword('x', bad), false, bad)
    }
  })

  test('short passwords are refused', async () => {
    await assert.rejects(hashPassword('short', FAST))
  })
})

describe('sessions', () => {
  test('a token is 256 bits, valid until it expires', () => {
    let now = 1000
    const s = new SessionStore(10_000, () => now)
    const { token } = s.create('ana', '127.0.0.1')
    assert.equal(Buffer.from(token, 'base64url').length, 32)
    assert.equal(s.get(token)?.user, 'ana')
    now += 9_999
    assert.ok(s.get(token))
    now += 1
    assert.equal(s.get(token), null)
  })

  test('unknown, empty and revoked tokens', () => {
    const s = new SessionStore()
    const { token } = s.create('ana', 'x')
    assert.equal(s.get('nope'), null)
    assert.equal(s.get(''), null)
    assert.equal(s.get(undefined), null)
    s.revoke(token)
    assert.equal(s.get(token), null)
  })

  test('revokeUser ends every session of that user only', () => {
    const s = new SessionStore()
    const a1 = s.create('ana', 'x').token, a2 = s.create('ana', 'y').token, l = s.create('leo', 'z').token
    assert.deepEqual(s.revokeUser('ana').sort(), [a1, a2].sort())
    assert.equal(s.get(a1), null)
    assert.equal(s.get(a2), null)
    assert.ok(s.get(l))
  })
})

describe('login throttle', () => {
  test('free attempts, then exponential waits, capped', () => {
    let now = 0
    const t = new Throttle({ free: 3, baseMs: 1000, maxMs: 4000, forgetMs: 100_000, maxKeys: 100 }, () => now)
    for (let i = 0; i < 3; i++) { assert.equal(t.retryAfter('name:ana'), 0); t.fail('name:ana') }
    assert.equal(t.retryAfter('name:ana'), 1000)
    now += 1000
    assert.equal(t.retryAfter('name:ana'), 0)
    t.fail('name:ana')
    assert.equal(t.retryAfter('name:ana'), 2000)
    now += 2000; t.fail('name:ana')
    assert.equal(t.retryAfter('name:ana'), 4000)
    now += 4000; t.fail('name:ana')
    assert.equal(t.retryAfter('name:ana'), 4000, 'capped at maxMs')
    assert.equal(t.retryAfter('name:leo'), 0, 'keys are independent')
  })

  test('success clears; old failures are forgotten', () => {
    let now = 0
    const t = new Throttle({ free: 1, baseMs: 1000, maxMs: 4000, forgetMs: 10_000, maxKeys: 100 }, () => now)
    t.fail('k'); t.fail('k')
    assert.ok(t.retryAfter('k') > 0)
    t.succeed('k')
    assert.equal(t.retryAfter('k'), 0)
    t.fail('k'); t.fail('k')
    now += 10_001
    assert.equal(t.retryAfter('k'), 0)
  })

  test('memory is bounded', () => {
    const t = new Throttle({ free: 0, baseMs: 1000, maxMs: 1000, forgetMs: 1e9, maxKeys: 3 })
    for (const k of ['a', 'b', 'c', 'd']) t.fail(k)
    assert.equal(t.retryAfter('a'), 0)
    assert.ok(t.retryAfter('d') > 0)
  })
})

test('parseCookies', () => {
  const c = parseCookies('a=1; atalaya_session=abc-_; b = 2; atalaya_session=second')
  assert.equal(c.get('atalaya_session'), 'abc-_')
  assert.equal(c.get('b'), '2')
  assert.equal(parseCookies(undefined).size, 0)
})
