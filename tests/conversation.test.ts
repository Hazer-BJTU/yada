import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate as tick } from 'node:timers/promises'
import { Conversation, memory } from '../src/conversation.ts'
import { ChatAutoHide } from '../src/autoHide.ts'
import { chatSnapshot, handleChat, type ChatCommand } from '../src/companionChat.ts'
import { deliverSpeech } from '../src/dictation.ts'
import { History } from '../src/history.ts'
import { requests, describeRequest } from '../src/decisions.ts'
import type { Frame, Session } from '../src/api.ts'

function desk(hub = ['steer'], worker = ['steer']) {
  const sent: Array<{ op: string; [key: string]: unknown }> = []
  const session: Session = {
    session_id: 'desk',
    identity: { state: 'live', worker_id: 'w1' },
    spec: {},
    connected: true,
    worker_capabilities: worker,
  }
  const view = new Conversation(
    session,
    { capabilities: hub, version: '1.6.0', transcript_epoch: 'epoch' },
    memory(),
    async (op, f) => {
      sent.push({ op, ...f })
    },
  )
  view.attach()
  const subscribed: Frame = { type: 'subscribed', session, transcript_epoch: 'epoch', latest: 0 }
  view.receive(subscribed)
  let sequence = 0
  const push = (event: string, data: unknown = {}, run = 'task', worker = 'w1', request = 'primary') => {
    const frame: Frame = {
      type: 'event',
      session: 'desk',
      envelope: {
        worker_id: worker,
        run_id: run,
        session_id: 'desk',
        request_id: request,
        event,
        data,
        hub_sequence: event === 'history' ? undefined : ++sequence,
      },
    }
    view.receive(frame)
    return frame
  }
  return { view, sent, push, subscribed }
}

test('both ends must advertise steer, no fallback to a new turn', async () => {
  for (const [hub, worker] of [
    [[], ['steer']],
    [['steer'], []],
  ]) {
    const { view, push, sent } = desk(hub, worker)
    push('run_started')
    view.setDraft('保留')
    assert.equal(view.submit(view.mem.draft, view.target), false)
    await tick()
    assert.equal(view.mem.draft, '保留')
    assert.deepEqual(
      sent.map((c) => c.op),
      ['watch', 'options'],
    )
  }
})

test('one admission in flight, independent Worker acknowledgments and batched order', async () => {
  const { view, push, sent } = desk(['steer', 'unrelated-new-capability'])
  const start = view.target
  assert.ok(view.submit('第一条', start))
  assert.equal(view.submit('duplicate', start), false)
  await tick()
  const root = String(sent.at(-1)?.request)
  push('input_admitted', {}, 'task', 'w1', root)
  push('run_started', {}, 'task', 'w1', root)
  assert.equal(view.action, 'steer')
  assert.ok(view.submit('甲', view.target))
  assert.ok(view.submit('乙', view.target))
  await tick()
  assert.deepEqual(
    sent.slice(-2).map((x) => x.text),
    ['甲', '乙'],
  )
  const ids = sent.slice(-2).map((x) => String(x.request))
  view.setDraft('下一条')
  view.receive({
    type: 'accepted',
    session: 'desk',
    action: 'signal',
    operation: 'steer',
    request_id: ids[0],
  })
  assert.equal(view.pending, 0)
  push('steer', { status: 'committed', request_ids: ids }, 'task', 'old')
  assert.equal(view.unsettled.length, 2)
  for (const id of ids) push('steer', { status: 'pending', request_ids: [id] })
  assert.equal(view.pending, 2)
  push('compact_finished')
  const commit = push('steer', { status: 'committed', request_ids: ids })
  view.receive(commit)
  push('steer', { status: 'committed', request_ids: ids })
  assert.equal(view.pending, 0)
  assert.deepEqual(
    view.mem.lines.map((m) => m.text),
    ['第一条', '甲\n\n乙'],
  )
  assert.equal(view.mem.draft, '下一条')
  const stale = view.target
  push('run_finished', { status: 'completed' })
  assert.equal(view.submit('下一条', stale), false)
  assert.equal(view.mem.draft, '下一条')
})

test('cancelling, rejection and disconnect keep unsent content without replay', async () => {
  const { view, push, sent } = desk()
  push('run_started')
  view.submit('未完成', view.target)
  await tick()
  const request = String(sent.at(-1)?.request)
  push('steer', { request_ids: [request], status: 'pending' })
  view.cancel()
  assert.equal(view.action, 'blocked')
  push('steer', { request_ids: [request], status: 'cancelled' })
  push('run_finished', { status: 'cancelled' })
  assert.equal(view.unsettled[0].status, 'cancelled')
  push('run_started', {}, 'another')
  view.submit('未获确认', view.target)
  await tick()
  view.receive({ type: 'disconnected' })
  assert.equal(view.unsettled[1].status, 'unknown')
  assert.equal(view.action, 'blocked')
  assert.equal(sent.filter((x) => x.op === 'input').length, 2)
})

test('stale transcript pages, stale epochs and gaps do not change the active run', () => {
  const { view, push, sent, subscribed } = desk()
  push('run_started')
  view.receive({
    type: 'event',
    session: 'desk',
    envelope: {
      event: 'run_finished',
      data: {},
      worker_id: 'w1',
      request_id: 'primary',
      run_id: 'task',
      session_id: 'desk',
      hub_sequence: 4,
    },
  })
  assert.equal(view.ready, false)
  assert.equal(sent.at(-1)?.since, 1)
  view.receive({ ...subscribed, request_id: 'old', latest: 999 })
  assert.equal(view.ready, false)
  view.receive({ ...subscribed, transcript_epoch: 'other' })
  assert.equal(view.ready, false)
  assert.match(view.error, /重启/)
})

test('history joins UTF-8 byte cursor fragments and step continuations exactly once', () => {
  const history = new History()
  const part = (raw: string) => ({ raw, type: 'text', modality: 'text' })
  const turn = (text: string, step?: number) => ({
    index: 0,
    user: [part(text)],
    steps: step === undefined ? [] : [{ index: step, content: [part('答' + step)], tool_calls: 0 }],
    omitted_steps: 0,
  })
  const page = {
    request_id: 'p',
    revision: 42,
    total: 1,
    start: 0,
    step: 0,
    next: 0,
    next_step: 0,
    user_cursor: { part: 0, offset: 0 },
  }
  const cut = { part: 0, offset: 3 }
  assert.equal(history.consume({ ...page, next_user_cursor: cut, turns: [turn('长')] }), 'more')
  assert.deepEqual(history.next.cursor, cut)
  assert.equal(history.consume({ ...page, user_cursor: cut, revision: 43, turns: [] }), 'restart')
  assert.equal(
    history.consume({
      ...page,
      user_cursor: cut,
      next_step: 1,
      next_user_cursor: { part: 1, offset: 0 },
      turns: [turn('中文', 0)],
    }),
    'more',
  )
  assert.equal(
    history.consume({
      ...page,
      user_cursor: { part: 1, offset: 0 },
      step: 1,
      next: 1,
      turns: [turn('', 1)],
    }),
    'done',
  )
  assert.deepEqual(
    history.lines.map((l) => l.text),
    ['长中文', '答0', '答1'],
  )
})

test('history pages split at a visible step without empty tools, reasoning or duplicates', () => {
  const text = (raw: string) => ({ type: 'text', modality: 'text', raw })
  const page = {
    request_id: 'p',
    revision: 1,
    total: 2,
    start: 0,
    step: 0,
    next: 2,
    next_step: 0,
    turns: [0, 1].map((index) => ({
      index,
      user: [text('问' + index)],
      omitted_steps: 0,
      steps: [
        { index: 0, tool_calls: 1, content: [] },
        { index: 1, tool_calls: 0, content: [{ ...text('隐藏'), type: 'reasoning' }] },
        { index: 2, tool_calls: 0, content: [text('答' + index)] },
        { index: 3, tool_calls: 0, content: [text('补充' + index)] },
      ],
    })),
  }
  const tail = new History(4)
  assert.equal(tail.consume(page), 'done')
  assert.deepEqual(
    tail.lines.map((l) => l.text),
    ['补充0', '问1', '答1', '补充1'],
  )
  assert.deepEqual(tail.lines[0].at, { turn: 0, step: 3 })
  const previous = new History(4, tail.lines[0].at)
  assert.equal(previous.consume(page), 'done')
  assert.deepEqual(
    previous.lines.map((l) => l.text),
    ['问0', '答0'],
  )
  assert.equal(previous.hasOlder, false)
})

test('tool-only blocks cannot hide all earlier messages', () => {
  const history = new History(2)
  const page = (start: number) => ({
    request_id: 'p',
    revision: 1,
    total: 6,
    start,
    step: 0,
    next: 6,
    next_step: 0,
    turns: [0, 1, 2, 3, 4, 5].slice(start).map((index) => ({
      index,
      internal_input: index !== 0 && index !== 3,
      user: [{ type: 'text', modality: 'text', raw: String(index) }],
      steps: [],
      omitted_steps: 0,
    })),
  })
  for (const start of [0, 4, 2]) {
    assert.equal(history.next.start, start)
    assert.equal(history.consume(page(start)), 'more')
  }
  assert.equal(history.consume(page(0)), 'done')
  assert.deepEqual(
    history.lines.map((l) => l.text),
    ['0', '3'],
  )
  assert.equal(history.hasOlder, false)
})

test('browsing history replaces a bounded page while retaining live replies and the draft', () => {
  const { view, sent, push } = desk(['session-history'], ['session-history'])
  const content = (raw: string) => [{ type: 'text', modality: 'text', raw }]
  const respond = () => {
    const request = sent.filter((m) => m.op === 'history').at(-1)!
    const start = Number(request.start)
    push('history', {
      request_id: request.request,
      revision: 11,
      total: 5,
      start,
      step: 0,
      next: 5,
      next_step: 0,
      turns: [0, 1, 2, 3, 4].slice(start).map((index) => ({
        index,
        user: content('问' + index),
        steps: [{ index: 0, tool_calls: 0, content: content('答' + index) }],
      })),
    })
  }
  view.historyLimit = 3
  view.setDraft('草稿')
  view.latest()
  respond()
  respond()
  const texts = () => view.displayed.map((l) => l.text)
  assert.deepEqual(texts(), ['答3', '问4', '答4'])
  view.readOlder()
  assert.equal(view.loadingPage, true)
  respond()
  respond()
  assert.deepEqual(texts(), ['问2', '答2', '问3'])
  view.readOlder()
  respond()
  assert.deepEqual(texts(), ['答0', '问1', '答1'])
  view.readNewer()
  respond()
  respond()
  assert.equal(view.pageIndex, 1)
  push('model_response', { content: content('新回复') })
  assert.deepEqual(texts(), ['问2', '答2', '问3'])
  view.latest()
  assert.deepEqual(texts(), ['问4', '答4', '新回复'])
  assert.equal(view.mem.draft, '草稿')
})

test('a live turn waits only the remainder of 1500 ms after local submission', (t) => {
  const { view, push } = desk()
  let now = 100
  t.mock.method(performance, 'now', () => now)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const delay = new ChatAutoHide()
  assert.ok(view.submit('查询', view.target))
  const request = view.mem.deliveries.at(-1)!.request
  now += 300
  push('input_admitted', {}, 'run', 'w1', request)
  now += 500
  push('run_started', {}, 'run')
  assert.equal(view.runSentAt, 100)
  const hide = t.mock.fn()
  delay.start(view.runSentAt!, hide)
  t.mock.timers.tick(699)
  assert.equal(hide.mock.callCount(), 0)
  t.mock.timers.tick(1)
  assert.equal(hide.mock.callCount(), 1)
  now += 2200
  view.submit('补充要求', view.target)
  assert.equal(view.runSentAt, 100)
  push('run_finished', { status: 'completed' }, 'run')
  assert.equal(view.runSentAt, undefined)
})

test('manual interaction before or after run_started cancels this turn only', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let now = 200
  t.mock.method(performance, 'now', () => now)
  const delay = new ChatAutoHide()
  const hide = t.mock.fn()
  delay.interrupt()
  delay.start(100, hide)
  t.mock.timers.tick(2000)
  assert.equal(hide.mock.callCount(), 0)
  now = 3000
  delay.start(now, hide)
  delay.interrupt()
  t.mock.timers.tick(2000)
  assert.equal(hide.mock.callCount(), 0)
  now = 6000
  delay.start(now, hide)
  delay.clear()
  t.mock.timers.tick(2000)
  assert.equal(hide.mock.callCount(), 0)
  now = 9000
  delay.start(7000, hide)
  t.mock.timers.tick(1)
  assert.equal(hide.mock.callCount(), 1)
})

test('auto-hide follows the live start and finish, never admission, history or a manual compact', () => {
  const { view, push, subscribed } = desk()
  const entry = { session_id: 'desk', worker_id: 'w1', run_id: 'previous', request_id: 'r' }
  view.receive({ ...subscribed, transcript: [{ ...entry, event: 'run_started', data: {} }] })
  assert.equal(view.liveRun, '')
  view.receive({
    ...subscribed,
    transcript: [{ ...entry, event: 'run_finished', data: { status: 'completed' } }],
  })
  push('input_admitted', { operation: 'compact' }, 'compact')
  push('run_started', {}, 'compact')
  assert.equal(view.liveRun, '')
  push('run_finished', { status: 'completed' }, 'compact')
  push('input_admitted')
  assert.equal(view.liveRun, '')
  push('run_started')
  assert.equal(view.liveRun, 'task')
  push('steer', { status: 'pending', request_ids: ['extra'] })
  push('tool_calls', [])
  push('run_finished', { status: 'completed' }, 'stale')
  assert.equal(view.liveRun, 'task')
  push('run_finished', { status: 'failed' })
  assert.equal(view.liveRun, '')
  assert.equal(view.completedRun, '')
  push('run_started', {}, 'another')
  assert.equal(view.liveRun, 'another')
  push('run_finished', { status: 'completed' }, 'another')
  assert.equal(view.liveRun, '')
  assert.equal(view.completedRun, 'another')
})

test('only a live successful task requests the latest page, invalidating any older page in flight', () => {
  const { view, push, sent } = desk(['session-history'], ['session-history'])
  view.setDraft('保留此草稿')
  push('run_started')
  view.readOlder({ turn: 6, step: 0 })
  const old = sent.filter((m) => m.op === 'history').at(-1)!
  assert.equal(view.loadingPage, true)
  push('run_finished', { status: 'completed' }, 'unrelated')
  assert.equal(view.completedRun, '')
  push('model_response', { content: [{ type: 'text', modality: 'text', raw: '最终结果' }] })
  push('run_finished', { status: 'completed' })
  assert.equal(view.completedRun, 'task')
  assert.equal(view.loadingPage, false)
  assert.notEqual(sent.filter((m) => m.op === 'history').at(-1)?.request, old.request)
  push('history', { request_id: old.request, turns: [] })
  assert.equal(view.pageIndex, 0)
  assert.equal(view.displayed.at(-1)?.text, '最终结果')
  assert.equal(view.mem.draft, '保留此草稿')
})

test('replay, cancellation, failures and manual compaction cannot pop up a result', () => {
  const { view, push, subscribed } = desk()
  const entry = { session_id: 'desk', worker_id: 'w1', run_id: 'previous', request_id: 'r' }
  view.receive({
    ...subscribed,
    transcript: [
      { ...entry, event: 'run_started', data: {} },
      { ...entry, event: 'run_finished', data: { status: 'completed' } },
    ],
  })
  for (const status of ['cancelled', 'failed']) {
    push('run_started', {}, status)
    push('run_finished', { status }, status)
  }
  push('input_admitted', { operation: 'compact' })
  push('run_finished', { status: 'completed' })
  assert.equal(view.completedRun, '')
})

test('retains the draft on manual compaction and ignores unrelated sessions', () => {
  const { view, push } = desk()
  push('input_admitted', { operation: 'compact' })
  push('run_started')
  assert.equal(view.action, 'blocked')
  view.receive({
    type: 'questions',
    session: 'other',
    questions: [{ question_id: 'x', question: 'x', options: [], asked_at: 0, deadline_at: 0 }],
  })
  assert.equal(view.questions.length, 0)
  view.setDraft('待发')
  assert.equal(view.submit('待发', view.target), false)
  assert.equal(view.mem.draft, '待发')
})

function companion(capabilities = ['steer']) {
  const context = desk(capabilities, capabilities)
  const { view } = context
  const editor = { owner: 'first', serial: 0 }
  const voice = { stage: 'idle' as const, toggle() {}, cancel() {}, release() {} }
  const sessions: Session[] = [view.session]
  const dispatch = (command: ChatCommand, target = view.target, owner = editor.owner) =>
    handleChat(view, editor, sessions, { owner, target, command }, voice, () => {})
  const snapshot = () => chatSnapshot(view, editor, sessions, ['desk'], voice.stage)
  return { ...context, dispatch, snapshot, sessions }
}

test('the compact button requires both capabilities and an idle current session', () => {
  for (const [hub, worker] of [[[], ['context-compact']], [['context-compact'], []]]) {
    const { view } = desk(hub, worker)
    assert.equal(view.compactSupported, false)
    assert.equal(view.compact(view.target), false)
  }
  const { view, push, dispatch, snapshot, sent } = companion(['steer', 'context-compact'])
  assert.equal(snapshot().compactSupported, true)
  dispatch({ kind: 'compact' }, 'stale')
  dispatch({ kind: 'compact' }, view.target, 'another-window')
  push('run_started')
  assert.equal(view.action, 'steer')
  dispatch({ kind: 'compact' })
  assert.equal(sent.some((m) => m.op === 'compact'), false)
})

test('manual compact sends options once, never submits a draft and keeps cancellation available', () => {
  const { view, push, dispatch, snapshot, sent } = companion(['steer', 'context-compact'])
  push('options', optionsEvent, '')
  dispatch({ kind: 'option', field: 'model', value: 'm2' })
  dispatch({ kind: 'option', field: 'approval', value: 'deny' })
  dispatch({ kind: 'draft', serial: 1, text: '不发送' })
  dispatch({ kind: 'compact' })
  const job = sent.at(-1)!
  const id = String(job.request)
  assert.deepEqual(job, {
    op: 'compact',
    session: 'desk',
    worker: 'w1',
    request: id,
    options: { confirmation: { mode: 'deny' }, model: { model: 'm2' } },
  })
  assert.equal(snapshot().compacting, true)
  view.receive({ type: 'accepted', session: 'desk', request_id: id })
  dispatch({ kind: 'compact' })
  assert.equal(sent.filter((m) => m.op === 'compact').length, 1)
  assert.equal(view.action, 'blocked')
  push('input_admitted', { operation: 'compact' }, 'c', 'w1', id)
  push('run_started', {}, 'c')
  push('model_response', { content: [{ type: 'text', raw: '不重复显示摘要' }] }, 'c')
  assert.equal(view.liveRun, '')
  assert.equal(view.canSteer, false)
  assert.equal(view.mem.lines.length, 0)
  assert.equal(view.mem.deliveries.length, 0)
  assert.equal(snapshot().draft, '不发送')
  dispatch({ kind: 'draft', serial: 2, text: '压缩时继续编辑' })
  dispatch({ kind: 'cancel' })
  assert.equal(sent.at(-1)?.op, 'cancel')
  push('run_finished', { status: 'cancelled' }, 'c')
  assert.equal(view.compacting, false)
  assert.equal(view.action, 'input')
  assert.equal(snapshot().draft, '压缩时继续编辑')
  assert.match(view.warning, /取消上下文压缩/)
})

test('rejections unlock only the related compact request and allow retry', () => {
  const { view, push, sent } = desk(['context-compact'], ['context-compact'])
  view.setDraft('保留')
  assert.ok(view.compact(view.target))
  const first = String(sent.at(-1)?.request)
  view.receive({ type: 'error', session: 'desk', request_id: first, message: '拒绝' })
  assert.equal(view.error, '拒绝')
  assert.ok(view.compact(view.target))
  const second = String(sent.at(-1)?.request)
  push('input_rejected', { request_id: first })
  assert.equal(view.compacting, true)
  push('input_rejected', { request_id: second, message: '没有可压缩的对话' })
  assert.equal(view.error, '没有可压缩的对话')
  assert.equal(view.action, 'input')
  assert.equal(view.mem.draft, '保留')
  assert.ok(view.compact(view.target))
  push('input_admitted', { operation: 'compact' }, 'c', 'w1', String(sent.at(-1)?.request))
  assert.equal(view.compacting, true)
  view.receive({ type: 'disconnected' })
  assert.equal(view.compacting, false)
})

test('a local send failure releases the compact request without losing the draft', async () => {
  const { view: example, subscribed } = desk(['context-compact'], ['context-compact'])
  const view = new Conversation(example.session, example.meta, memory(), async (op) => {
    if (op === 'compact') throw Error('Worker 已断开')
  })
  view.attach()
  view.receive(subscribed)
  view.setDraft('继续编辑')
  assert.ok(view.compact(view.target))
  await tick()
  assert.equal(view.error, 'Worker 已断开')
  assert.equal(view.action, 'input')
  assert.equal(view.mem.draft, '继续编辑')
})

test('only durable compaction replaces scrollback, ignoring stale history and preserving active runs', () => {
  const { view, push, sent } = desk(['session-history'], ['session-history'])
  view.mem.lines.push({ role: 'user', text: '压缩前' })
  push('run_started')
  view.readOlder({ turn: 10, step: 0 })
  const previous = sent.at(-1)!.request
  const result = {
    durable: true,
    revision: 4,
    summary: '摘要内容',
    removed_turns: 3,
    archive: { session_id: 'desk', archive_id: 'id', storage_kind: 'sqlite', restorable: true },
  }
  push('compact_finished', { ...result, durable: false })
  push('compact_finished', { ...result, archive: null })
  push('compact_finished', result, 'other-run')
  assert.equal(view.compactResult, undefined)
  assert.equal(view.displayed[0].text, '压缩前')
  assert.ok(view.loadingPage)
  push('compact_finished', { ...result, origin: 'automatic', archive_cleanup_error: 'cleanup' })
  assert.equal(view.liveRun, 'task')
  assert.equal(view.compacting, false)
  assert.equal(view.loadingPage, false)
  assert.deepEqual(view.compactResult, {
    run: 'task',
    turns: 3,
    summary: '摘要内容',
    cleanupFailed: true,
  })
  assert.notEqual(sent.at(-1)!.request, previous)
  push('history', { request_id: previous, turns: [] })
  assert.equal(view.displayed.length, 0)
  assert.equal(view.pageIndex, 0)
})

test('typing only updates the draft cache, and stale events cannot overwrite or submit a draft', async () => {
  const { view, dispatch, snapshot, sent, push } = companion()
  const version = view.snapshot()
  const target = view.target
  dispatch({ kind: 'draft', serial: 2, text: '中文输入' })
  dispatch({ kind: 'draft', serial: 1, text: '中' })
  dispatch({ kind: 'send', serial: 3, text: 'other session' }, target, 'previous')
  assert.equal(view.snapshot(), version)
  assert.equal(snapshot().draft, '中文输入')
  assert.equal(snapshot().serial, 2)
  push('run_started')
  dispatch({ kind: 'send', serial: 3, text: '中文输入' }, target)
  assert.equal(snapshot().draft, '中文输入')
  assert.match(view.error, /草稿已保留/)
  dispatch({ kind: 'send', serial: 4, text: '确认追加' })
  dispatch({ kind: 'send', serial: 4, text: 'duplicate' })
  await tick()
  assert.equal(snapshot().draft, '')
  assert.deepEqual(
    sent.filter((m) => m.op === 'input').map((m) => [m.text, m.run]),
    [['确认追加', 'task']],
  )
})

test('tool arguments and results are sent to the floating view only when inspecting the task', () => {
  const { push, dispatch, snapshot } = companion()
  push('run_started')
  push('tool_calls', [{ id: 'tool', name: 'read_text', arguments: { path: 'secret-file.txt' } }])
  push('tool_results', [
    { invoke_return: { query: { id: 'tool' }, output: { raw: 'tool-only-result' } } },
  ])
  assert.doesNotMatch(JSON.stringify(snapshot()), /secret-file|tool-only-result/)
  dispatch({ kind: 'details', show: true })
  assert.equal(snapshot().tools[0].result, 'tool-only-result')
  dispatch({ kind: 'details', show: false })
  assert.equal(snapshot().tools.length, 0)
  assert.equal(snapshot().lines.length, 0)
})

test('pending tools and questions form a chronological queue outside chat', () => {
  const { view, sessions, snapshot } = companion()
  const prompt = {
    session_id: 'desk',
    worker_id: 'w1',
    run_id: 'r',
    confirmation_id: 'a',
    state: 'awaiting-decision',
    verified: true,
    received_at: '2026-01-01T00:00:00Z',
    identity_state: 'live',
    arguments_truncated: false,
    deadline_at: null,
    settled_at: null,
    decision: null,
    reason: null,
    call: {
      name: 'edit_file',
      arguments: { path: 'demo.txt', old_string: 'before', new_string: 'after' },
    },
  }
  view.prompts = [
    prompt,
    { ...prompt, confirmation_id: 'b', received_at: '2026-01-01T00:00:03Z', worker_id: 'stale' },
  ]
  view.questions = [
    {
      question_id: 'q',
      question: '问题',
      asked_at: Date.parse(prompt.received_at) + 500,
      deadline_at: 0,
    },
  ]
  const items = requests(view, sessions)
  assert.deepEqual(
    items.map((i) => i.kind),
    ['tool', 'question', 'tool'],
  )
  assert.equal(items[0].kind === 'tool' && items[0].verified, true)
  assert.equal(items[2].kind === 'tool' && items[2].verified, false)
  assert.deepEqual(describeRequest(prompt).diff, { previous: 'before', next: 'after' })
  assert.equal(snapshot().attention, 3)
  assert.doesNotMatch(JSON.stringify(snapshot()), /demo\.txt|问题/)
  view.session.connected = false
  assert.deepEqual(requests(view, sessions), [])
})

test('companion receives only chat data and can answer a live question once', () => {
  const { view, dispatch, snapshot, sent, push } = companion()
  const old = view.target
  push('run_started')
  view.session.spec = { workerConfig: 'private-worker', launchConfig: 'private-launch', model: 'echo' }
  view.receive({
    type: 'questions',
    session: 'desk',
    questions: [
      { question_id: 'q', question: '选择', options: ['甲', '乙'], asked_at: 1, deadline_at: 2 },
    ],
  })
  const data = snapshot()
  assert.equal(data.model, 'echo')
  assert.doesNotMatch(JSON.stringify(data), /private-worker|private-launch|worker_capabilities/)
  dispatch({ kind: 'answer', id: 'q', value: '迟到' }, old)
  dispatch({ kind: 'answer', id: 'missing', value: '不存在' })
  dispatch({ kind: 'answer', id: 'q', value: 1 })
  dispatch({ kind: 'answer', id: 'q', value: 0 })
  assert.deepEqual(
    sent.filter((m) => m.op === 'answer'),
    [{ op: 'answer', session: 'desk', question: 'q', index: 1 }],
  )
  assert.equal(requests(view, [view.session])[0].busy, true)
  assert.equal(Object.hasOwn(snapshot(), 'busy'), false)
})

test('child decisions must match the live parent, child, worker, run and untruncated prompt', () => {
  const { dispatch, snapshot, sent, sessions, view } = companion()
  const prompt = {
    confirmation_id: 'p',
    session_id: 'child',
    worker_id: 'worker',
    run_id: 'run',
    state: 'awaiting-decision',
    verified: true,
    identity_state: 'live',
    call: { name: 'read' },
    arguments_truncated: true,
    received_at: '',
    deadline_at: null,
    settled_at: null,
    decision: null,
    reason: null,
  }
  const child: Session = {
    kind: 'headless',
    session_id: 'child',
    connected: true,
    identity: { worker_id: 'worker', state: 'live' },
    confirmations: [prompt],
    spec: {},
    subagent: {
      parent: 'other',
      lifecycle: 'ready',
      policy: 'ask',
      health: 'healthy',
      reason: '',
      observed_at: null,
      active: true,
    },
  }
  sessions.push(child)
  const decide = {
    kind: 'decide',
    session: 'child',
    id: 'p',
    worker: 'worker',
    run: 'run',
    allow: true,
  } as const
  dispatch({ ...decide, allow: false })
  assert.equal(snapshot().children.length, 0)
  child.subagent!.parent = 'desk'
  assert.equal(snapshot().children.length, 0)
  dispatch({ kind: 'details', show: true })
  assert.equal(snapshot().children.length, 1)
  const queued = requests(view, sessions)
  assert.equal(queued.length, 1)
  assert.equal(queued[0].kind === 'tool' && queued[0].child, true)
  assert.equal(queued[0].source, 'child')
  dispatch(decide)
  prompt.arguments_truncated = false
  dispatch({ ...decide, worker: 'stale' })
  dispatch({ ...decide, run: 'stale' })
  dispatch({ ...decide, session: 'desk' })
  prompt.verified = false
  dispatch(decide)
  const first = requests(view, sessions)[0]
  assert.equal(first.kind === 'tool' && first.verified, false)
  assert.deepEqual(
    sent.map((m) => m.op),
    ['watch', 'options'],
  )
  prompt.verified = true
  dispatch(decide)
  dispatch(decide)
  assert.equal(sent.length, 3)
  assert.equal(sent[2].op, 'confirm')
  assert.equal(sent[2].session, 'child')
  assert.equal(sent[2].parent, 'desk')
  assert.equal(sent[2].allow, true)
})

test('voice sends only recognized speech and preserves the unsent typed draft', async () => {
  const { view, sent } = desk()
  view.setDraft('保留原草稿')
  deliverSpeech(view, view.target, ' 这句语音要发送 ', true)
  await tick()
  assert.equal(sent.at(-1)?.text, '这句语音要发送')
  assert.equal(view.mem.draft, '保留原草稿')
})

test('voice never redirects a transcript from an earlier run and honors draft mode', async () => {
  const { view, push, sent } = desk()
  push('run_started')
  const previous = view.target
  deliverSpeech(view, previous, '追加内容', true)
  await tick()
  assert.equal(sent.at(-1)?.run, 'task')
  push('run_finished', { status: 'completed' })
  deliverSpeech(view, previous, '任务已结束', true)
  deliverSpeech(view, view.target, '只写草稿', false)
  deliverSpeech(view, view.target, '  ', true)
  await tick()
  assert.equal(sent.filter((m) => m.op === 'input').length, 1)
  assert.equal(view.mem.draft, '任务已结束 只写草稿')
  assert.match(view.error, /已保留/)
})

test('voice preserves the transcript when the Worker cannot steer', async () => {
  const { view, push, sent } = desk([], [])
  push('run_started')
  deliverSpeech(view, view.target, '语音未发', true)
  await tick()
  assert.equal(sent.filter((m) => m.op === 'input').length, 0)
  assert.equal(view.mem.draft, '语音未发')
})

const optionsEvent = {
  model: {
    available: [
      { name: 'model', options: ['m1', 'm2'] },
      { name: 'reasoning_effort', options: ['low', 'xhigh'] },
      { name: 'other', options: ['unrelated'] },
    ],
    current: { model: 'm1', reasoning_effort: 'low' },
  },
  confirmation: {
    available: [{ name: 'mode', options: ['ask', 'approve', 'deny'] }],
    current: { mode: 'approve' },
  },
}

test('only live advertised choices can be selected and only explicit overrides go on new tasks', async () => {
  const { view, push, sent, snapshot, dispatch } = companion()
  assert.equal(snapshot().menu.state, 'loading')
  push('options', optionsEvent, '', 'other')
  assert.equal(snapshot().menu.state, 'loading')
  push('options', optionsEvent, '')
  assert.equal(snapshot().menu.approval, 'ask')
  assert.equal(snapshot().menu.model.value, 'm1')
  assert.equal(snapshot().menu.effort.value, 'low')
  assert.deepEqual(view.mem.options.payload(), { confirmation: { mode: 'ask' } })
  dispatch({ kind: 'option', field: 'model', value: 'not-offered' })
  dispatch({ kind: 'option', field: 'approval', value: 'approve' }, 'stale')
  dispatch({ kind: 'option', field: 'approval', value: 'approve' }, view.target, 'other-window')
  assert.equal(snapshot().menu.model.value, 'm1')
  assert.equal(snapshot().menu.approval, 'ask')
  dispatch({ kind: 'option', field: 'model', value: 'm2' })
  dispatch({ kind: 'option', field: 'reasoning_effort', value: 'xhigh' })
  dispatch({ kind: 'option', field: 'approval', value: 'deny' })
  assert.deepEqual(
    sent.map((m) => m.op),
    ['watch', 'options'],
  )
  dispatch({ kind: 'send', serial: 1, text: 'first' })
  dispatch({ kind: 'option', field: 'approval', value: 'approve' })
  await tick()
  assert.deepEqual(sent.at(-1)?.options, {
    confirmation: { mode: 'deny' },
    model: { model: 'm2', reasoning_effort: 'xhigh' },
  })
  const request = String(sent.at(-1)?.request)
  push('input_admitted', {}, 'task', 'w1', request)
  dispatch({ kind: 'send', serial: 2, text: 'steer' })
  await tick()
  assert.equal(sent.at(-1)?.run, 'task')
  assert.equal('options' in sent.at(-1)!, false)
  push('run_finished', { status: 'completed' })
  deliverSpeech(view, view.target, 'voice', true)
  await tick()
  assert.deepEqual(sent.at(-1)?.options, {
    confirmation: { mode: 'approve' },
    model: { model: 'm2', reasoning_effort: 'xhigh' },
  })
})

test('unavailable capabilities are disabled and invalid options refresh once without resending', async () => {
  const { view, push, sent, dispatch, snapshot } = companion()
  push('options', optionsEvent, '')
  dispatch({ kind: 'option', field: 'model', value: 'm2' })
  dispatch({ kind: 'option', field: 'approval', value: 'approve' })
  view.submit('recoverable', view.target)
  await tick()
  push(
    'input_rejected',
    { request_id: sent.at(-1)?.request, code: 'invalid_options', message: 'invalid options' },
    '',
  )
  assert.equal(sent.at(-1)?.op, 'options')
  assert.equal(snapshot().menu.state, 'loading')
  assert.equal(snapshot().unsettled[0].text, 'recoverable')
  assert.equal(snapshot().unsettled[0].status, 'rejected')
  view.receive({ type: 'error', session: 'desk', request: { operation: 'options' } })
  assert.equal(snapshot().menu.state, 'failed')
  dispatch({ kind: 'refreshOptions' })
  push(
    'options',
    {
      model: {
        current: { model: 'fixed' },
        available: [undefined, { name: 'model', options: [null, {}, 0, ''] }],
      },
      confirmation: { available: [{ name: 'mode', options: ['deny', 'unknown'] }] },
    },
    '',
  )
  assert.deepEqual(snapshot().menu.model, { value: 'fixed', values: [] })
  assert.deepEqual(snapshot().menu.effort.values, [])
  assert.equal(snapshot().menu.approval, 'ask')
  assert.deepEqual(snapshot().menu.modes, ['ask', 'deny'])
  assert.equal(view.choose({ field: 'approval', value: 'approve' }), false)
  assert.deepEqual(view.mem.options.payload(), { confirmation: { mode: 'ask' } })
  assert.equal(sent.filter((x) => x.op === 'input').length, 1)
})

test('a new subscription waits for a fresh catalog and a replacement worker starts at ask', () => {
  const { view, push, subscribed } = desk()
  push('options', optionsEvent, '')
  view.choose({ field: 'approval', value: 'approve' })
  view.choose({ field: 'model', value: 'm2' })
  view.detach()
  view.attach()
  view.receive({
    ...subscribed,
    transcript: [
      {
        session_id: 'desk',
        worker_id: 'w1',
        run_id: '',
        request_id: '',
        event: 'options',
        data: optionsEvent,
        hub_sequence: 1,
      },
    ],
  })
  assert.equal(view.action, 'blocked')
  assert.equal(view.mem.options.menu.state, 'loading')
  push('options', optionsEvent, '')
  assert.equal(view.mem.options.menu.approval, 'approve')
  assert.equal(view.mem.options.menu.model.value, 'm2')
  const session = { ...view.session, identity: { state: 'live', worker_id: 'w2' } }
  view.detach()
  const second = new Conversation(session, view.meta, view.mem, async () => {})
  second.attach()
  second.receive({ ...subscribed, session })
  second.receive({
    type: 'event',
    session: 'desk',
    envelope: {
      session_id: 'desk',
      worker_id: 'w2',
      run_id: '',
      request_id: '',
      event: 'options',
      data: optionsEvent,
      hub_sequence: 1,
    },
  })
  assert.equal(second.mem.options.menu.model.value, 'm1')
  assert.equal(second.mem.options.menu.approval, 'ask')
})
