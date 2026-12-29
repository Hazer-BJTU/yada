import assert from 'node:assert/strict'
import { test } from 'node:test'
import { advance, resting, statusOf, type Activity } from '../src/activity.ts'
import { batchOf, classify, type Action } from '../src/character/actions.ts'
import { behaviorFor } from '../src/character/behavior.ts'
import { actionFor, schedule } from '../src/character/scheduler.ts'
import { variantDelay, variation } from '../src/character/variants.ts'

const session = 'selected'
const envelope = (event: string, data: unknown, run = 'run') => ({
  session_id: session, worker_id: 'worker', request_id: 'input', run_id: run, event, data,
})
const emit = (old: Activity, name: string, data: unknown, now = 100, run?: string) =>
  advance(old, session, { type: 'event', session, envelope: envelope(name, data, run) }, undefined, now)
const start = emit(resting, 'run_started', {})
const pose = (a: Activity) => behaviorFor(statusOf(a), 'default', actionFor(a.batch, a.hold))
const fork = { id: 'fork', name: 'subagent_fork', security: 'default_deny' }
const read = { id: 'r', name: 'read_text' }
const edit = { id: 'e', name: 'str_replace_edit', security: 'default_deny' }

test('classifies built-ins and official Hub names using bounded descriptions', () => {
  const cases: [string, Record<string, unknown>, Action][] = [
    ['read_text', {}, 'read'],
    ['str_replace_edit', {}, 'edit'],
    ['memory_search', {}, 'memory.search'],
    ['memory_fetch', {}, 'memory.fetch'],
    ['modality_assist', {}, 'inspect'],
    ['run_command', { command: 'cargo build --release' }, 'command.build'],
    ['run_command', { command: 'npm test' }, 'command.test'],
    ['spawn_process', {}, 'command.spawn'],
    ['send_process', { input: 'hidden' }, 'command.input'],
    ['send_process', { signal: 'kill' }, 'command.stop'],
    ['read_process', {}, 'monitor.read'],
    ['poll_process', {}, 'monitor.poll'],
    ['ptc_execute', { source: 'subagent_fork()' }, 'command.script'],
    ['ask_user', {}, 'question'],
    ['plan', { operation: 'read' }, 'plan.read'],
    ['plan', { operation: 'replace' }, 'plan.write'],
    ['auto_compact', {}, 'compact'],
    ['subagent_fork', {}, 'agent.fork'],
    ['subagent_send', { operation: 'message' }, 'agent.send'],
    ['subagent_send', { operation: 'continue' }, 'agent.resume'],
    ['subagent_send', { operation: 'compact' }, 'agent.compact'],
    ['subagent_send', { operation: 'stop' }, 'agent.stop'],
    ['subagent_receive', {}, 'agent.receive'],
    ['subagent_receive', { output_path: 'hidden' }, 'agent.export'],
    ['inspect_session', {}, 'monitor.session'],
    ['computer_observe', {}, 'computer.observe'],
    ['computer_act', { action: 'click' }, 'computer.act.mouse'],
    ['computer_act', { action: 'scroll' }, 'computer.act.scroll'],
    ['computer_act', { action: 'type' }, 'computer.act.keyboard'],
    ['other_fork', { name: 'subagent_fork' }, 'tool'],
    ['read_file', { path: 'hidden' }, 'tool'],
  ]
  for (const [name, args, expected] of cases) {
    const call = { name, arguments: args }
    assert.equal(classify(call), expected, name)
    assert.doesNotMatch(JSON.stringify(batchOf([call])), /hidden|subagent_fork\(\)/)
  }
  assert.equal(batchOf([read, { name: 'memory_fetch' }]).action, 'read')
  assert.equal(batchOf([read, edit]).action, 'tool')
  assert.equal(batchOf([fork, { display_omitted: true }]).action, 'tool')
})

test('fork survives a fast result once, then yields to live work without replaying queued motions', () => {
  const calling = emit(start, 'tool_calls', [fork])
  assert.equal(pose(calling), 'task.working.agent.fork')
  assert.equal(calling.hold?.until, 1200)
  assert.equal(calling.cues, undefined)
  assert.equal(emit(calling, 'tool_results', [{ query: { id: 'other' } }]), calling)
  const done = emit(calling, 'tool_results', [{ invoke_return: { query: fork } }], 110)
  assert.equal(statusOf(done), 'thinking')
  assert.equal(pose(done), 'task.working.agent.fork')
  assert.equal(schedule(done.hold, done.batch, 1200), undefined)
  const next = emit(done, 'tool_calls', [read], 140)
  assert.equal(next.hold, calling.hold)
  const last = emit(next, 'tool_calls', [{ name: 'subagent_send' }], 200)
  assert.equal(schedule(last.hold, last.batch, 1200)?.action, 'agent.send')
  assert.equal(actionFor(calling.batch, schedule(calling.hold, calling.batch, 1200)), 'agent')
  assert.equal(pose(emit(calling, 'run_finished', { status: 'cancelled' })), 'result.cancelled')
  assert.equal(pose(emit(calling, 'run_finished', { status: 'completed' })), 'result.completed')
  const restored = advance(resting, session, {
    type: 'subscribed', session: { session_id: session, connected: true, spec: {} },
    transcript: [envelope('run_started', {}), envelope('tool_calls', [fork])],
  })
  assert.equal(pose(restored), 'task.working.agent')
  assert.equal(restored.hold, undefined)
})

test('approval, denial, automatic policy and blocked calls never replay a denied gesture', () => {
  const proposed = emit(start, 'tool_calls', [edit])
  assert.equal(pose(proposed), 'task.working')
  const prompt = { type: 'confirmation', session, confirmation: { confirmation_id: 'one', call: edit } }
  const waiting = advance(proposed, session, { ...prompt, open: true })
  assert.equal(pose(waiting), 'attention.approval')
  const close = (decision: string) => advance(waiting, session, {
    ...prompt, open: false, confirmation: { ...prompt.confirmation, decision },
  })
  assert.equal(pose(close('approved')), 'task.working.edit')
  assert.equal(pose(close('denied')), 'task.working')
  const automatic = advance(resting, session, {
    type: 'event', session, envelope: envelope('input_admitted', {}),
  }, undefined, 10, true)
  const allowed = emit(emit(automatic, 'run_started', {}), 'tool_calls', [edit])
  assert.equal(pose(allowed), 'task.working.edit')
  const denied = emit(allowed, 'tool_results', [
    { invoke_return: { query: edit, extras: { error: { stage: 'security_check' } } } },
  ])
  assert.equal(pose(denied), 'task.thinking')
})

test('manual compact survives the empty run_started, and late batches cannot cross runs', () => {
  const admitted = emit(resting, 'input_admitted', { operation: 'compact' })
  const compact = emit(admitted, 'run_started', {})
  assert.equal(pose(compact), 'task.working.compact')
  assert.equal(emit(compact, 'tool_calls', [fork], 200, 'old'), compact)
  assert.equal(pose(emit(compact, 'run_started', {}, 300, 'new')), 'task.thinking')
})

test('only long thinking, command and process polling have timed variants', () => {
  assert.equal(variation('task.thinking'), 'task.thinking.reflect')
  assert.equal(variation('task.working.command.build'), 'task.working.command.watch')
  assert.equal(variation('task.working.monitor.poll'), 'task.working.monitor.poll.check')
  assert.equal(variation('task.working.agent.fork'), undefined)
  assert.equal(variation('attention.approval'), undefined)
  assert.equal(variantDelay('task.thinking', false, true, () => 0), 6000)
  assert.equal(variantDelay('task.thinking', true, false, () => 0), 3000)
  assert.equal(variantDelay('task.thinking', false, false, () => 0), 8000)
  assert.equal(variantDelay('task.working.command', false, true, () => 0), 5000)
  assert.equal(variantDelay('task.working.monitor.poll', false, true, () => 0), 8000)
})
