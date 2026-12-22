import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { METHODS, SessionDirectory, TeamFilter, type FilterUser } from './filter'

const ana: FilterUser = { name: 'ana', profiles: ['equipo'], admin: false }
const boss: FilterUser = { name: 'boss', profiles: ['*'], admin: true }

function setup(user: FilterUser | null = ana, uploads = new Set<string>()) {
  let u = user
  const dir = new SessionDirectory()
  const f = new TeamFilter(() => u, dir, () => uploads)
  return { f, dir, setUser: (x: FilterUser | null) => { u = x } }
}

const req = (id: string | number, method: string, params?: unknown) => JSON.stringify({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) })
const reason = (v: { toClient?: string }) => JSON.parse(v.toClient!).error.data.reason as string

/** Attaches the socket to a session through a forwarded session.resume and its reply. */
function attach(f: TeamFilter, sid: string, profile = 'equipo', id = `r-${sid}`) {
  const v = f.fromClient(req(id, 'session.resume', { session_id: sid, profile, source: 'gui', display_projection: true }))
  assert.ok(v.toGateway, `resume of ${sid} should be forwarded`)
  f.fromGateway(JSON.stringify({ jsonrpc: '2.0', id, result: { session_id: sid } }))
}

describe('client → gateway: allowed calls', () => {
  test('profile-less methods pass', () => {
    const { f } = setup()
    for (const [m, p] of [['client.capabilities', { server_requests: true }], ['gateway.ping', {}], ['profiles.list', undefined]] as const) {
      const v = f.fromClient(req(`a-${m}`, m, p))
      assert.ok(v.toGateway, m)
      assert.equal(v.toClient, undefined)
    }
  })

  test('a call in an allowed profile is re-serialised and audited', () => {
    const { f } = setup()
    const v = f.fromClient(req('a1', 'session.create', { profile: 'equipo', source: 'gui', request_id: 'x', client: { name: 'atalaya', version: '0.1.0' } }))
    assert.deepEqual(JSON.parse(v.toGateway!), { jsonrpc: '2.0', id: 'a1', method: 'session.create', params: { profile: 'equipo', source: 'gui', request_id: 'x', client: { name: 'atalaya', version: '0.1.0' } } })
    assert.equal(v.audit?.kind, 'rpc')
    assert.equal(v.audit?.profile, 'equipo')
  })

  test('prompt.submit on an attached session logs the truncated text and attachment names', () => {
    const { f } = setup(ana, new Set(['/home/h/.hermes/profiles/equipo/cache/images/a.png']))
    attach(f, 's1')
    const v = f.fromClient(req('a2', 'prompt.submit', { session_id: 's1', profile: 'equipo', text: 'x'.repeat(5000), input_id: 'i', attachments: [{ path: '/home/h/.hermes/profiles/equipo/cache/images/a.png', mime: 'image/png' }] }))
    assert.ok(v.toGateway)
    assert.equal(v.audit?.text?.length, 4000)
    assert.deepEqual(v.audit?.attachments, ['a.png'])
  })

  test('every method the UI calls is in the allowlist', () => {
    const used = ['subagent.list', 'process.list', 'profiles.list', 'session.list', 'cron.manage', 'session.resume', 'session.detach', 'session.create',
      'prompt.cancel', 'session.interrupt', 'subagent.interrupt', 'process.kill', 'clarify.respond', 'approval.respond', 'model.options', 'session.mutate',
      'file.attach', 'prompt.submit', 'client.capabilities', 'gateway.ping']
    assert.deepEqual(Object.keys(METHODS).sort(), used.sort())
  })
})

describe('client → gateway: denials', () => {
  test('method not in the allowlist', () => {
    const { f } = setup()
    for (const m of ['config.set', 'session.delete', 'shell.exec', 'cli.exec', 'complete.path', '__proto__', 'toString', 'constructor']) {
      const v = f.fromClient(req('d1', m, { profile: 'equipo' }))
      assert.equal(v.toGateway, undefined, m)
      assert.equal(reason(v), 'method_not_allowed', m)
      assert.equal(JSON.parse(v.toClient!).id, 'd1')
      assert.equal(v.audit?.kind, 'denied')
    }
  })

  test('missing profile', () => {
    const { f } = setup()
    const v = f.fromClient(req('d2', 'model.options', {}))
    assert.equal(v.toGateway, undefined)
    assert.equal(reason(v), 'profile_required')
  })

  test('foreign profile', () => {
    const { f } = setup()
    for (const profile of ['ventas', 'default', '../equipo', 'EQUIPO ', 42, null, ['equipo']]) {
      const v = f.fromClient(req('d3', 'session.list', { profile, limit: 50 }))
      assert.equal(v.toGateway, undefined, String(profile))
      assert.equal(reason(v), 'profile_not_allowed')
    }
  })

  test('params outside the closed set', () => {
    const { f } = setup()
    const cases: [string, Record<string, unknown>][] = [
      ['cron.manage', { profile: 'equipo', action: 'remove', job_id: 'x' }],
      ['cron.manage', { profile: 'equipo', action: 'create' }],
      ['session.resume', { profile: 'equipo', session_id: 's', latest: 'gui' }],
      ['session.resume', { profile: 'equipo', title: 'Secret plans' }],
      ['session.list', { profile: 'equipo', scope: 'stored', query: 'x' }],
      ['session.create', { profile: 'equipo', source: 'gui', request_id: 'r', cwd: '/' }],
      ['profiles.list', { profile: 'ventas' }],
      ['client.capabilities', { server_requests: true, operator: true }]
    ]
    for (const [m, p] of cases) {
      const v = f.fromClient(req('d4', m, p))
      assert.equal(v.toGateway, undefined, `${m} ${JSON.stringify(p)}`)
      assert.equal(reason(v), 'invalid_params')
    }
  })

  test('inherited property names are not accepted as params', () => {
    const { f } = setup()
    attach(f, 's1')
    for (const k of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      const raw = `{"jsonrpc":"2.0","id":"p-${k}","method":"model.options","params":{"profile":"equipo","${k}":{"x":1}}}`
      assert.equal(reason(f.fromClient(raw)), 'invalid_params', k)
      const nested = `{"jsonrpc":"2.0","id":"n-${k}","method":"session.mutate","params":{"session_id":"s1","profile":"equipo","request_id":"r","operation":"model","payload":{"model":"m","provider":"p","${k}":1}}}`
      assert.equal(reason(f.fromClient(nested)), 'invalid_params', `payload.${k}`)
    }
  })

  test('session.mutate other than model and file.attach with a path are refused', () => {
    const { f } = setup()
    attach(f, 's1')
    const mutate = f.fromClient(req('d5', 'session.mutate', { session_id: 's1', profile: 'equipo', request_id: 'r', operation: 'workspace', payload: { path: '/' } }))
    assert.equal(reason(mutate), 'invalid_params')
    const byPath = f.fromClient(req('d6', 'file.attach', { session_id: 's1', profile: 'equipo', path: '/home/h/.hermes/profiles/ventas/.env', name: 'x' }))
    assert.equal(reason(byPath), 'invalid_params')
    const badName = f.fromClient(req('d7', 'file.attach', { session_id: 's1', profile: 'equipo', data_url: 'data:text/plain;base64,eA==', name: '../../x' }))
    assert.equal(reason(badName), 'invalid_params')
  })

  test('foreign session id: a session never attached here', () => {
    const { f } = setup()
    for (const m of ['prompt.submit', 'session.interrupt', 'subagent.list', 'process.kill', 'approval.respond', 'session.detach']) {
      const params: Record<string, unknown> = { session_id: 'theirs', profile: 'equipo' }
      if (m === 'prompt.submit') Object.assign(params, { text: 'hi', input_id: 'i' })
      if (m === 'process.kill') params.process_id = 'p'
      if (m === 'approval.respond') Object.assign(params, { execution_generation: 1, prompt_id: 'p', choice: 'once' })
      if (m === 'session.detach') params.subscription_id = 'x'
      const v = f.fromClient(req(`d8-${m}`, m, params))
      assert.equal(v.toGateway, undefined, m)
      assert.equal(reason(v), 'session_not_allowed', m)
    }
  })

  test('foreign session id: attached under one profile, used under another', () => {
    const { f } = setup({ name: 'ana', profiles: ['equipo', 'soporte'], admin: false })
    attach(f, 's1', 'equipo')
    const v = f.fromClient(req('d9', 'prompt.submit', { session_id: 's1', profile: 'soporte', text: 'hi', input_id: 'i' }))
    assert.equal(reason(v), 'session_not_allowed')
  })

  test('foreign session id: resume of a session the bridge saw in another profile', () => {
    const { f, dir } = setup()
    dir.learn('ventas', 'their-session')
    const v = f.fromClient(req('d10', 'session.resume', { session_id: 'their-session', profile: 'equipo' }))
    assert.equal(v.toGateway, undefined)
    assert.equal(reason(v), 'session_not_allowed')
    assert.equal(f.sessions.has('their-session'), false)
  })

  test('a refused resume does not leave the session attached', () => {
    const { f } = setup()
    f.fromClient(req('r1', 'session.resume', { session_id: 'x', profile: 'equipo' }))
    f.fromGateway(JSON.stringify({ jsonrpc: '2.0', id: 'r1', error: { code: 4001, message: 'not_found' } }))
    assert.equal(f.sessions.has('x'), false)
  })

  test('attachments not uploaded by this user', () => {
    const { f } = setup(ana, new Set(['/mine.png']))
    attach(f, 's1')
    const v = f.fromClient(req('d11', 'prompt.submit', { session_id: 's1', profile: 'equipo', text: '', input_id: 'i', attachments: [{ path: '/home/h/.hermes/profiles/ventas/cache/images/x.png', mime: 'image/png' }] }))
    assert.equal(reason(v), 'attachment_not_allowed')
  })

  test('permanent approval is admin-only', () => {
    const { f } = setup()
    attach(f, 's1')
    const v = f.fromClient(req('d12', 'approval.respond', { session_id: 's1', profile: 'equipo', execution_generation: 3, prompt_id: 'p', choice: 'always' }))
    assert.equal(reason(v), 'choice_not_allowed')
    const ok = f.fromClient(req('d13', 'approval.respond', { session_id: 's1', profile: 'equipo', execution_generation: 3, prompt_id: 'p', choice: 'once' }))
    assert.ok(ok.toGateway)
    assert.deepEqual([ok.audit?.kind, ok.audit?.choice], ['response', 'once'])
  })

  test('batch frame', () => {
    const { f } = setup()
    const v = f.fromClient(JSON.stringify([JSON.parse(req('b1', 'profiles.list'))]))
    assert.equal(v.toGateway, undefined)
    assert.equal(reason(v), 'batch_not_allowed')
  })

  test('non-JSON, non-object, missing id and oversized frames', () => {
    const { f } = setup()
    assert.equal(reason(f.fromClient('not json')), 'parse_error')
    assert.equal(reason(f.fromClient('"str"')), 'invalid_request')
    assert.equal(reason(f.fromClient('null')), 'invalid_request')
    assert.equal(reason(f.fromClient(JSON.stringify({ method: 'profiles.list' }))), 'invalid_request')
    assert.equal(reason(f.fromClient(JSON.stringify({ id: { x: 1 }, method: 'profiles.list' }))), 'invalid_request')
    const big = req('big', 'model.options', { profile: 'equipo', pad: 'x'.repeat(1024 * 1024) })
    assert.equal(reason(f.fromClient(big)), 'frame_too_large')
    const small = new TeamFilter(() => ana, new SessionDirectory(), () => new Set(), { maxFrame: 100, maxSmallFrame: 50, maxPending: 10, auditText: 10 })
    assert.equal(reason(small.fromClient(req('x', 'profiles.list', { a: 'x'.repeat(200) }))), 'frame_too_large')
  })

  test('duplicate pending id', () => {
    const { f } = setup()
    assert.ok(f.fromClient(req('same', 'profiles.list')).toGateway)
    assert.equal(reason(f.fromClient(req('same', 'profiles.list'))), 'duplicate_id')
  })

  test('nobody logged in', () => {
    const { f } = setup(null)
    assert.equal(reason(f.fromClient(req('x', 'gateway.ping'))), 'not_logged_in')
  })

  test('a profile removed from the user mid-connection stops working', () => {
    const { f, setUser } = setup()
    attach(f, 's1')
    setUser({ ...ana, profiles: [] })
    assert.equal(reason(f.fromClient(req('x', 'subagent.list', { session_id: 's1', profile: 'equipo' }))), 'profile_not_allowed')
    assert.equal(f.fromGateway(JSON.stringify({ jsonrpc: '2.0', method: 'event', params: { type: 'message.delta', session_id: 's1', payload: { text: 'x' } } })).toClient, undefined)
  })
})

describe('replies to server requests', () => {
  const approvalReq = (id: string, sid = 's1') => JSON.stringify({ jsonrpc: '2.0', id, method: 'approval', params: { session_id: sid, command: 'rm -rf x', choices: ['once', 'session', 'always', 'deny'], allow_permanent: true } })

  test('forged reply id is dropped', () => {
    const { f } = setup()
    attach(f, 's1')
    const v = f.fromClient(JSON.stringify({ jsonrpc: '2.0', id: 'srq-forged', result: { value: 'hunter2' } }))
    assert.equal(v.toGateway, undefined)
    assert.equal(v.toClient, undefined)
    assert.deepEqual([v.audit?.kind, v.audit?.reason], ['denied', 'unknown_reply_id'])
  })

  test('a reply to a forwarded request passes once, then its id is spent', () => {
    const { f } = setup()
    attach(f, 's1')
    const fwd = f.fromGateway(approvalReq('srq-1'))
    const sent = JSON.parse(fwd.toClient!)
    assert.deepEqual(sent.params.choices, ['once', 'session', 'deny'])
    assert.equal(sent.params.allow_permanent, false)
    const ok = f.fromClient(JSON.stringify({ jsonrpc: '2.0', id: 'srq-1', result: { choice: 'session' } }))
    assert.deepEqual(JSON.parse(ok.toGateway!), { jsonrpc: '2.0', id: 'srq-1', result: { choice: 'session' } })
    assert.deepEqual([ok.audit?.kind, ok.audit?.choice], ['response', 'session'])
    assert.equal(f.fromClient(JSON.stringify({ jsonrpc: '2.0', id: 'srq-1', result: { choice: 'once' } })).toGateway, undefined)
  })

  test('a reply id forwarded to another socket is not accepted here', () => {
    const a = setup(), b = setup()
    attach(a.f, 's1'); attach(b.f, 's2')
    a.f.fromGateway(approvalReq('srq-a'))
    assert.equal(b.f.fromClient(JSON.stringify({ jsonrpc: '2.0', id: 'srq-a', result: { choice: 'once' } })).toGateway, undefined)
  })

  test('always in a reply is refused for non-admins', () => {
    const { f } = setup()
    attach(f, 's1')
    f.fromGateway(approvalReq('srq-2'))
    const v = f.fromClient(JSON.stringify({ jsonrpc: '2.0', id: 'srq-2', result: { choice: 'always' } }))
    assert.equal(v.toGateway, undefined)
    assert.equal(v.audit?.reason, 'choice_not_allowed')
  })
})

describe('gateway → client', () => {
  const ev = (type: string, sid?: string, payload: unknown = {}) => JSON.stringify({ jsonrpc: '2.0', method: 'event', params: { type, ...(sid !== undefined ? { session_id: sid } : {}), payload } })

  test('profiles.list is filtered to the user', () => {
    const { f } = setup()
    f.fromClient(req('p1', 'profiles.list'))
    const v = f.fromGateway(JSON.stringify({ jsonrpc: '2.0', id: 'p1', result: { profiles: [{ name: 'default' }, { name: 'equipo' }, { name: 'ventas' }] } }))
    assert.deepEqual(JSON.parse(v.toClient!).result.profiles, [{ name: 'equipo' }])
  })

  test('an admin with * sees every profile', () => {
    const { f } = setup(boss)
    f.fromClient(req('p1', 'profiles.list'))
    const v = f.fromGateway(JSON.stringify({ jsonrpc: '2.0', id: 'p1', result: { profiles: [{ name: 'default' }, { name: 'ventas' }] } }))
    assert.equal(JSON.parse(v.toClient!).result.profiles.length, 2)
  })

  test('replies to ids this socket never sent are dropped', () => {
    const { f } = setup()
    assert.equal(f.fromGateway(JSON.stringify({ jsonrpc: '2.0', id: 'zz', result: { profiles: [{ name: 'ventas' }] } })).toClient, undefined)
  })

  test('session events only for attached sessions', () => {
    const { f } = setup()
    attach(f, 's1')
    assert.ok(f.fromGateway(ev('message.delta', 's1', { text: 'hi' })).toClient)
    assert.equal(f.fromGateway(ev('message.delta', 'other', { text: 'secret' })).toClient, undefined)
  })

  test('session.create attaches the new session', () => {
    const { f } = setup()
    f.fromClient(req('c1', 'session.create', { profile: 'equipo', source: 'gui', request_id: 'r' }))
    f.fromGateway(JSON.stringify({ jsonrpc: '2.0', id: 'c1', result: { session_id: 'new1' } }))
    assert.ok(f.fromGateway(ev('message.start', 'new1')).toClient)
  })

  test('session-less events: only gateway.ready and sessions.changed', () => {
    const { f } = setup()
    assert.ok(f.fromGateway(ev('gateway.ready', undefined, { skin: {} })).toClient)
    assert.ok(f.fromGateway(ev('sessions.changed', '')).toClient)
    for (const t of ['skin.changed', 'connection.update', 'display.lease', 'approval.cancelled', 'cron.changed', 'onboarding.ended']) {
      assert.equal(f.fromGateway(ev(t, '')).toClient, undefined, t)
    }
  })

  test('approval.request events lose the permanent choice for non-admins', () => {
    const { f } = setup()
    attach(f, 's1')
    const v = f.fromGateway(ev('approval.request', 's1', { prompt_id: 'p', choices: ['once', 'always', 'deny'] }))
    assert.deepEqual(JSON.parse(v.toClient!).params.payload.choices, ['once', 'deny'])
  })

  test('sudo and secret are answered empty for non-admins and never forwarded', () => {
    const { f } = setup()
    attach(f, 's1')
    for (const method of ['sudo', 'secret']) {
      const v = f.fromGateway(JSON.stringify({ jsonrpc: '2.0', id: `srq-${method}`, method, params: { session_id: 's1', env_var: 'API_KEY' } }))
      assert.equal(v.toClient, undefined, method)
      assert.deepEqual(JSON.parse(v.toGateway![0]), { jsonrpc: '2.0', id: `srq-${method}`, result: { value: '' } })
      assert.deepEqual([v.audit![0].kind, v.audit![0].reason], ['denied', 'admin_only'])
    }
  })

  test('sudo reaches an admin', () => {
    const { f } = setup(boss)
    attach(f, 's1', 'ventas')
    const v = f.fromGateway(JSON.stringify({ jsonrpc: '2.0', id: 'srq-s', method: 'sudo', params: { session_id: 's1', command: 'x' } }))
    assert.ok(v.toClient)
    assert.equal(v.toGateway, undefined)
  })

  test('server requests for sessions not attached here are dropped', () => {
    const { f } = setup()
    const v = f.fromGateway(JSON.stringify({ jsonrpc: '2.0', id: 'srq-x', method: 'clarify', params: { session_id: 'elsewhere', questions: [] } }))
    assert.equal(v.toClient, undefined)
    assert.equal(v.toGateway, undefined)
    assert.equal(v.audit![0].reason, 'server_request_unattributed')
  })

  test('unsupported server requests (desktop window verbs) get an empty answer', () => {
    const { f } = setup()
    attach(f, 's1')
    const v = f.fromGateway(JSON.stringify({ jsonrpc: '2.0', id: 'srq-w', method: 'window.read', params: { session_id: 's1' } }))
    assert.equal(v.toClient, undefined)
    assert.ok(v.toGateway)
  })

  test('resume replies: open requests filtered, permanent choice stripped, session learnt', () => {
    const { f, dir } = setup()
    f.fromClient(req('r9', 'session.resume', { session_id: 's9', profile: 'equipo' }))
    const v = f.fromGateway(JSON.stringify({
      jsonrpc: '2.0', id: 'r9', result: {
        session_id: 's9',
        prompts: [{ kind: 'approval', prompt_id: 'p', choices: ['once', 'always'] }],
        open_requests: [
          { jsonrpc: '2.0', id: 'srq-c', method: 'clarify', params: { session_id: 's9', questions: [] } },
          { jsonrpc: '2.0', id: 'srq-s', method: 'secret', params: { session_id: 's9', env_var: 'X' } }
        ]
      }
    }))
    const r = JSON.parse(v.toClient!).result
    assert.deepEqual(r.open_requests.map((x: any) => x.id), ['srq-c'])
    assert.deepEqual(r.prompts[0].choices, ['once'])
    assert.equal(v.toGateway?.length, 1)
    assert.ok(f.serverRequests.has('s:srq-c'))
    assert.equal(dir.foreign('ventas', 's9'), true)
  })

  test('request.cancel retires the server request id', () => {
    const { f } = setup()
    attach(f, 's1')
    f.fromGateway(JSON.stringify({ jsonrpc: '2.0', id: 'srq-q', method: 'clarify', params: { session_id: 's1', questions: [] } }))
    f.fromGateway(ev('request.cancel', 's1', { id: 'srq-q', reason: 'timeout' }))
    assert.equal(f.fromClient(JSON.stringify({ jsonrpc: '2.0', id: 'srq-q', result: { answers: {} } })).toGateway, undefined)
  })
})
