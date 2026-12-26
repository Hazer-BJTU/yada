import assert from 'node:assert/strict'
import { test } from 'node:test'
import { advance, idleDelay, idlePoses, nextIdle, poseFor, resting, statusOf } from '../src/activity.ts'
import type { Activity } from '../src/activity.ts'
import type { Frame } from '../src/api.ts'

const session = 'first'
function envelope(event: string, run = 'abc', status = 'completed') {
  return { event, run_id: run, request_id: 'req', session_id: session, worker_id: 'w', data: { status } }
}
function step(current: Activity, event: string, run?: string, status?: string) {
  return advance(current, session, { type: 'event', session, envelope: envelope(event, run, status) })
}

test('idle rotation can reach both alternatives and never repeats the current pose', () => {
  for (const pose of idlePoses) {
    const alternatives = [0, 0.9999].map((x) => nextIdle(pose, () => x))
    assert.deepEqual(
      alternatives,
      idlePoses.filter((p) => p !== pose),
    )
    assert.equal(
      idleDelay(pose, () => 0),
      pose === 'idle' ? 15000 : 5000,
    )
    assert.ok(idleDelay(pose, () => 0.9999) < (pose === 'idle' ? 30000 : 10000))
    assert.equal(poseFor('idle', pose), pose)
    assert.equal(poseFor('working', pose), 'working')
  }
})

test('run updates interrupt idle, ignore stale events and show the actual outcome', () => {
  const start = step(resting, 'input_admitted')
  assert.equal(statusOf(start), 'thinking')
  const working = step(start, 'tool_calls')
  assert.equal(statusOf(working), 'working')
  assert.equal(step(working, 'run_finished', 'old'), working)
  assert.equal(
    advance(working, session, { type: 'questions', session: 'second', questions: [{}] }),
    working,
  )
  assert.equal(
    advance(working, session, {
      type: 'event',
      session,
      envelope: { ...envelope('run_finished'), session_id: 'other' },
    }),
    working,
  )
  assert.equal(statusOf(step(working, 'tool_results')), 'thinking')
  assert.equal(statusOf(step(working, 'run_finished')), 'done')
  assert.equal(statusOf(step(working, 'run_finished', 'abc', 'cancelled')), 'cancelled')
  assert.equal(statusOf(step(working, 'run_finished', 'abc', 'exchange_limit')), 'failed')
  assert.equal(step(working, 'input_rejected'), working)
  assert.equal(statusOf(step(resting, 'input_rejected')), 'failed')
  assert.equal(advance(working, session, { type: 'connection', session, connected: false }), resting)
})

test('wait for all approvals and questions regardless of their arrival order', () => {
  const approval = (key: string, open: boolean): Frame => ({
    type: 'confirmation',
    session,
    confirmation: { confirmation_id: key },
    open,
  })
  let state = step(resting, 'run_started')
  for (const frame of [
    approval('A', true),
    approval('B', true),
    approval('A', true),
    { type: 'questions', session, questions: [{}] },
    approval('A', false),
  ]) {
    state = advance(state, session, frame)
    assert.equal(statusOf(state), 'waiting')
  }
  state = advance(state, session, approval('B', false))
  assert.equal(statusOf(state), 'question')
  assert.equal(poseFor(statusOf(state), 'idle'), 'waiting')
  state = advance(state, session, { type: 'questions', session, questions: [] })
  assert.equal(statusOf(state), 'working')
  const done = step(state, 'run_finished')
  assert.equal(advance(done, session, approval('B', false)), done)
  assert.equal(advance(done, session, { type: 'questions', session, questions: [] }), done)
})

test('restore subscribed work without showing a success from transcript replay', () => {
  const snapshot: Frame = {
    type: 'subscribed',
    session: { session_id: session, connected: true, spec: {} },
    replay_reset: true,
    transcript: [envelope('run_started'), envelope('run_finished')],
  }
  assert.equal(statusOf(advance(resting, session, snapshot)), 'idle')
  const first = advance(resting, session, {
    ...snapshot,
    replay_more: true,
    transcript: [envelope('run_started')],
  })
  const next = advance(first, session, {
    ...snapshot,
    replay_reset: false,
    transcript: [envelope('tool_calls')],
  })
  assert.equal(statusOf(next), 'working')
  const paused = advance(next, session, {
    ...snapshot,
    session: {
      session_id: session,
      connected: true,
      spec: {},
      confirmations: [{ confirmation_id: 'AA' }],
    },
  })
  assert.equal(statusOf(paused), 'waiting')
  assert.equal(advance(next, 'second', snapshot), next)
  assert.equal(advance(next, '', snapshot), resting)
})
