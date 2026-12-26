import { test } from 'node:test'
import assert from 'node:assert/strict'
import { changeDesktop, contextDraft, nextName, noAccess } from '../src/sessionSettings.ts'
import type { Session } from '../src/api.ts'

const fixture = () => {
  const access = { ...noAccess, observe: true, revision: 'v1' }
  const session: Session = {
    session_id: 's',
    created_at: 'before',
    connected: true,
    can_start: true,
    identity: { worker_id: 'w', state: 'live' },
    spec: {},
    computer_use: { revision: 'v1', access: noAccess },
  }
  const calls: string[] = []
  const snapshots: Session[] = [
    session,
    { ...session, connected: false, child_job_cleanup_pending: true },
    { ...session, connected: false },
  ]
  const config: { observationBlocked?: string; inputBlocked?: string } = {}
  async function request<T>(op: string, fields: Record<string, unknown>): Promise<T> {
    calls.push(op)
    assert.equal(fields.session, 's')
    if (op === 'desktop') assert.equal(fields.revision, 'v1')
    return (op === 'inspect' ? snapshots.shift() : op === 'desktopCheck' ? config : undefined) as T
  }
  const apply = () =>
    changeDesktop(
      session,
      access,
      request,
      () => true,
      async () => {},
    )
  return { session, snapshots, config, calls, access, apply }
}

test('connected grant changes wait for all child jobs before restart', async () => {
  const { apply, calls } = fixture()
  await apply()
  assert.deepEqual(calls, ['desktopCheck', 'inspect', 'stop', 'inspect', 'inspect', 'desktop', 'start'])
})

test('unsupported desktop grants and changed revisions cannot stop the current worker', async () => {
  const { apply, calls, config, snapshots, session } = fixture()
  config.observationBlocked = 'unavailable'
  await assert.rejects(apply, /不能截图/)
  assert.deepEqual(calls, ['desktopCheck'])
  delete config.observationBlocked
  snapshots[0] = { ...session, computer_use: { revision: 'v2', access: noAccess } }
  await assert.rejects(apply, /已变化/)
  assert.equal(calls.includes('stop'), false)
})

test('a replaced session cannot receive the original session grant', async () => {
  const { apply, calls, session, snapshots } = fixture()
  snapshots[1] = { ...session, connected: false, created_at: 'replacement' }
  await assert.rejects(apply, /已变化/)
  assert.deepEqual(calls, ['desktopCheck', 'inspect', 'stop', 'inspect'])
})

test('revoking access needs no desktop tools and never starts a stopped session', async () => {
  const { session, access, apply, calls } = fixture()
  session.connected = false
  access.observe = false
  await apply()
  assert.deepEqual(calls, ['inspect', 'desktop'])
})

test('new configuration names fit the Hub limit and optional context contains only recent visible text', () => {
  const old = 'x'.repeat(128)
  assert.equal(nextName(old, [old.slice(0, 126) + '-2']), old.slice(0, 126) + '-3')
  const draft = contextDraft([
    ...Array.from({ length: 7 }, (_, i) => ({ role: 'user' as const, text: 'message-' + i })),
    { role: 'note', text: 'internal' },
    { role: 'assistant', tools: 1, text: '' },
  ])
  assert.doesNotMatch(draft, /message-0|internal/)
  assert.equal(draft.split('\n\n').length, 6)
  assert.match(draft, /message-6/)
})
