import { test } from 'node:test'
import assert from 'node:assert/strict'
import { advance, resting, statusOf, type Activity } from '../src/activity.ts'
import {
  thoughtPreview,
  bubbleLine,
  enqueue,
  enqueueAction,
  enqueueResponse,
  settled,
} from '../src/bubble.ts'
import {
  bubbleLayout,
  portraitHead,
  portraitLayout,
  chatLayout,
  type Rect,
  type Screen,
} from '../src/windowLayout.ts'

const options = { bubbleMode: 'both', bubblePrivacy: true }
const text = (raw: string) => ({ type: 'text', modality: 'text', raw })
function event(name: string, data: unknown = {}, run = 'r') {
  return { event: name, data, session_id: 'chat', worker_id: 'w', run_id: run, request_id: 'p' }
}
function step(a: Activity, name: string, data: unknown = {}, now = 0, run = 'r') {
  return advance(
    a,
    'chat',
    { type: 'event', session: 'chat', envelope: event(name, data, run) },
    options,
    now,
  )
}
const start = step(resting, 'run_started')
const thought = { reasoning: text('核对项目配置。还有其他内容。'), content: [text('正文')] }
const read = { name: 'read_text', arguments: { path: 'D:/work/package.json' } }
const intermediate = { ...thought, tool_calls: 1, content: [text('先检查'), text('依赖。下句省略。')] }

test('thoughts come only from a displayable reasoning preview', () => {
  assert.equal(thoughtPreview(thought.reasoning, true), '核对项目配置。')
  for (const v of [
    null,
    {},
    { raw: 'invalid' },
    { ...text('hidden'), omitted: true },
    { ...text('binary'), type: 'binary' },
    text('API_KEY=abc'),
    text('检查密钥。'),
    text('https://www.example.org'),
    text('C:\\private\\code.rs'),
    text('检查 a@example.com'),
    text('git push origin main'),
  ]) {
    assert.equal(thoughtPreview(v, true), '')
  }
  assert.equal(step(start, 'model_response', { content: thought.content }).cues, undefined)
  assert.equal(bubbleLine('thinking', 'both', 0)?.text, '思考中')
})

test('only tool-bearing steps contribute a separate first sentence from the answer', () => {
  const preview = (data: Parameters<typeof enqueueResponse>[1], bubbleMode = 'both') =>
    enqueueResponse(undefined, data, 0, { ...options, bubbleMode })?.map((c) => c.text)
  assert.deepEqual(preview(intermediate), ['核对项目配置。', '先检查依赖。'])
  assert.deepEqual(preview(intermediate, 'thought'), ['核对项目配置。'])
  assert.deepEqual(preview(intermediate, 'reply'), ['先检查依赖。'])
  for (const mode of ['action', 'status', 'off']) assert.equal(preview(intermediate, mode), undefined)
  assert.deepEqual(preview({ ...intermediate, content: [thought.reasoning] }), ['核对项目配置。'])
  assert.deepEqual(preview({ ...intermediate, reasoning: text('检查密钥。') }), ['先检查依赖。'])
  assert.deepEqual(preview({ invokes: [read], content: [text('读取配置。')] }), ['读取配置。'])
  assert.deepEqual(preview({ ...intermediate, tool_calls: 0 }), ['核对项目配置。'])
  assert.equal(preview({ content: [text('最终答复')] }), undefined)
  for (const content of [
    [text('访问 https://example.org')],
    [text('查看 API_'), text('KEY。')],
    [{ ...text('已省略'), omitted: true }],
    [{ ...text('附件'), modality: 'image' }],
    [{ type: 'tool_result', raw: '工具输出' }],
  ])
    assert.equal(preview({ content, tool_calls: 1 }), undefined)
})

test('approval interrupts painting but preserves unread text until the last request closes', () => {
  const response = step(start, 'model_response', intermediate, 100)
  const proposed = step(response, 'tool_calls', [{ ...read, security: 'require_confirm' }], 101)
  const prompt = {
    type: 'confirmation',
    session: 'chat',
    confirmation: { confirmation_id: 'a', call: read },
  }
  const waiting = advance(proposed, 'chat', { ...prompt, open: true }, options, 122)
  assert.equal(waiting.cues, undefined)
  assert.equal(bubbleLine(statusOf(waiting), 'both', 1)?.kind, 'wait')
  const question = { type: 'questions', session: 'chat', questions: [{}] }
  const both = advance(waiting, 'chat', question, options, 700)
  const pending = advance(both, 'chat', { ...prompt, open: false }, options, 5000)
  assert.equal(statusOf(pending), 'question')
  assert.equal(pending.cues, undefined)
  const resumed = advance(pending, 'chat', { ...question, questions: [] }, options, 12000)
  assert.deepEqual(
    resumed.cues?.map((c) => c.kind),
    ['thought', 'reply'],
  )
  assert.equal(resumed.cues![0].until, 12000 + response.cues![0].until - 122)
  assert.equal(resumed.cues![1].until, 12000 + response.cues![1].until - 122)
  assert.equal(resumed.paused, undefined)
  const allowed = advance(
    waiting,
    'chat',
    { ...prompt, open: false, confirmation: { ...prompt.confirmation, decision: 'approved' } },
    options,
    6000,
  )
  assert.deepEqual(
    allowed.cues?.map((c) => c.kind),
    ['thought', 'reply', 'read'],
  )
  assert.equal(allowed.cues?.[2].text, '正在读取 package.json')
  const cancelled = step(waiting, 'run_finished', { status: 'cancelled' }, 700)
  assert.equal(cancelled.paused, undefined)
  assert.equal(advance(cancelled, 'chat', { ...prompt, open: false }, options, 800).cues, undefined)
})

test('a tool burst cannot evict the current thought or a buffered answer', () => {
  const response = step(start, 'model_response', intermediate, 100)
  const tools = step(response, 'tool_calls', [read], 102)
  const final = step(
    tools,
    'model_response',
    { reasoning: text('核对完毕。'), content: [text('已完成')] },
    300,
  )
  assert.deepEqual(
    final.cues?.map((c) => c.kind),
    ['thought', 'reply', 'thought'],
  )
  assert.equal(final.cues![0], response.cues![0])
  assert.equal(final.cues![2].until - final.cues![1].until, 2250)
  assert.deepEqual(step(final, 'tool_calls', [read], 350).cues, final.cues)
  assert.equal(bubbleLine('working', 'action', 0, final.cues![1])?.text, '执行中')
  assert.equal(bubbleLine('working', 'reply', 0, final.cues![1])?.text, '先检查依赖。')
})

test('late results do not cut off a thought or restart its reading interval', () => {
  const first = step(start, 'model_response', thought, 20)
  const next = step(first, 'tool_calls', [read], 21)
  const returned = step(next, 'tool_results', [{ output: { raw: 'untrusted details' } }], 25)
  const done = step(returned, 'run_finished', { status: 'completed' }, 32)
  assert.equal(statusOf(done), 'done')
  assert.deepEqual(
    done.cues?.map((c) => c.text),
    ['核对项目配置。', '读取 package.json'],
  )
  const [t, a] = done.cues!
  assert.equal(t.until, first.cues![0].until)
  assert.ok(t.until > 2100 && t.until <= 3220)
  assert.equal(a.until - t.until, 2000)
  assert.equal(bubbleLine('done', 'both', 0, t)?.kind, 'thought')
  assert.equal(bubbleLine('done', 'both', 0, a)?.kind, 'read')
  assert.equal(bubbleLine('done', 'both', 0)?.kind, 'done')
  assert.equal(bubbleLine('working', 'status', 0, a)?.text, '执行中')
  assert.equal(bubbleLine('working', 'off', 0, a), undefined)
})

test('bursts merge, keep the currently visible cue and bound waiting time', () => {
  const one = enqueueAction(undefined, [read], 100, options)!
  const three = enqueueAction(one, [read, read], 180, options)!
  assert.equal(three.length, 1)
  assert.equal(three[0].text, '正在读取 3 个文件')
  assert.equal(three[0].until, one[0].until)
  assert.equal(settled(three, 400)?.[0].text, three[0].text)
  let queue = three
  for (let i = 0; i < 100; i++) queue = enqueue(queue, { kind: 'thought', text: '片段 ' + i }, 200 + i)
  assert.equal(queue.length, 3)
  assert.equal(queue[0], three[0])
  assert.deepEqual(
    queue.slice(1).map((c) => c.text),
    ['片段 98', '片段 99'],
  )
  assert.ok(queue.at(-1)!.until <= 2100 + 2 * 3200)
  assert.equal(enqueue(queue, { kind: 'read', text: 'new' }, 10000).length, 1)
})

test('actions use a safe description independent of arguments, previews and raw output', () => {
  const run = {
    name: 'run_command',
    security: 'require_confirm',
    arguments: { command: 'npm test --token secret' },
  }
  const approved = enqueueAction(undefined, [run], 0, options, true)!
  assert.equal(approved[0].text, '正在运行项目测试')
  assert.doesNotMatch(JSON.stringify(approved), /npm|token|secret/)
  assert.match(enqueueAction(undefined, [run], 0, options)![0].text, /准备/)
  const path = { name: 'read_text', arguments: { path: 'C:\\Users\\name\\customer.xlsx' } }
  assert.equal(enqueueAction(undefined, [path], 0, options)![0].text, '正在读取文件')
  assert.equal(
    enqueueAction(undefined, [path], 0, { ...options, bubblePrivacy: false })![0].text,
    '正在读取 customer.xlsx',
  )
  assert.equal(enqueueAction(undefined, [read], 0, { ...options, bubbleMode: 'thought' }), undefined)
})

test('waiting interrupts playback, cancellation and disconnect clear it, and replay stays quiet', () => {
  const a = step(start, 'model_response', thought)
  assert.ok(a.cues?.length)
  const waiting = advance(
    a,
    'chat',
    { type: 'confirmation', open: true, session: 'chat', confirmation: { confirmation_id: 'one' } },
    options,
    10,
  )
  assert.equal(statusOf(waiting), 'waiting')
  assert.equal(waiting.cues, undefined)
  assert.equal(bubbleLine('waiting', 'both', 1, a.cues![0])?.kind, 'wait')
  assert.equal(
    advance(a, 'chat', { type: 'questions', session: 'chat', questions: [{}] }, options, 15).cues,
    undefined,
  )
  assert.equal(step(a, 'run_finished', { status: 'cancelled' }).cues, undefined)
  assert.equal(advance(a, 'chat', { type: 'connection', connected: false, session: 'chat' }), resting)
  assert.equal(step(a, 'tool_calls', [read], 100, 'other'), a)
  assert.equal(
    advance(
      a,
      'chat',
      {
        type: 'subscribed',
        session: { session_id: 'chat', connected: true, spec: {} },
        transcript: [
          event('run_started'),
          event('model_response', intermediate),
          event('tool_calls', [read]),
        ],
      },
      options,
      50,
    ).cues,
    undefined,
  )
})

test('visible hair anchors the bubble independently of the toolbar and artwork margins', () => {
  for (const dpi of [1, 1.25, 1.5, 2])
    for (const scale of [50, 100, 225]) {
      const screens = [
        {
          scaleFactor: dpi,
          workArea: { position: { x: -2850, y: -300 }, size: { width: 2850, height: 2400 } },
        },
      ]
      const pet = portraitLayout(screens, undefined, scale)
      const b = pet.bounds,
        px = (n: number) => Math.round(n * dpi)
      const bar = px(38)
      const bitmap = new Uint8Array((b.height + bar) * b.width * 4)
      const pixel = (x: number, y: number, alpha = 255) => {
        bitmap[(y * b.width + x) * 4 + 3] = alpha
      }
      pixel(0, 0)
      pixel(0, bar, 1)
      pixel(0, b.height)
      assert.equal(portraitHead(pet, bitmap, bar), undefined)
      const left = Math.floor(b.width / 2) - px(22),
        right = Math.floor(b.width / 2) + px(19),
        top = bar + px(9)
      pixel(left, top)
      pixel(right, top + px(8))
      pixel(0, top + px(50))
      const head = portraitHead(pet, bitmap, bar)!
      assert.equal(head.y, b.y + top)
      assert.equal(head.x, b.x + left)
      assert.equal(head.width, right - left + 1)
      const height = px(78),
        width = px(165)
      const layout = bubbleLayout({ ...pet, head }, width, height, [])!
      const r = layout.bounds
      assert.equal(r.x + r.width, head.x - px(2))
      assert.ok(r.y + height > head.y)
      assert.ok(r.y + height + layout.travel <= head.y + head.height)
      assert.ok(layout.hover)
      assert.equal(layout.hover.y, r.y)
      assert.ok(layout.hover.x + width <= b.x + Math.floor(b.width / 2) - 2 * px(28))
    }
})

test('with both sides occupied, the bubble stays immediately above the visible crown', () => {
  const screen = {
    scaleFactor: 1,
    workArea: { position: { x: 0, y: 0 }, size: { width: 1600, height: 900 } },
  }
  const pet = portraitLayout([screen], { x: 722, y: 300, width: 156, height: 242 }, 100)
  const head = { x: 775, y: 342, width: 60, height: 34 }
  const layout = bubbleLayout({ ...pet, head }, 174, 74, [
    { x: 0, y: 0, width: 704, height: 900 },
    { x: 901, y: 0, width: 699, height: 900 },
  ])!
  assert.equal(layout.bounds.y + 74, head.y - 2)
  assert.ok(layout.bounds.y + 74 + layout.travel <= head.y)
  assert.equal(layout.bounds.x + layout.tip, 805)
  assert.ok(layout.hover && layout.hover.y + 74 <= pet.bounds.y + 5)
})

test('an off-center head keeps the full two-line bubble between the chat and display edge', () => {
  const screens = [
    { scaleFactor: 1.5, workArea: { position: { x: 0, y: 0 }, size: { width: 2560, height: 1528 } } },
  ]
  const pet = portraitLayout(screens, undefined, 100)
  const head = { x: 2335, y: 1189, width: 98, height: 51 }
  const chat = chatLayout(screens, undefined, pet.bounds, 440, 520)
  const result = bubbleLayout({ ...pet, head }, 275, 117, [chat])!
  assert.ok(result.bounds.x > chat.x + chat.width)
  assert.ok(result.bounds.x + 275 <= 2560)
  assert.equal(result.bounds.x + result.tip, 2384)
  assert.equal(result.bounds.y + 117, head.y - 3)
})

test('bubble placement respects chat, approval, head and taskbar at both DPIs', () => {
  const screens: Screen[] = [
    { scaleFactor: 1.5, workArea: { position: { x: 0, y: 0 }, size: { width: 2560, height: 1528 } } },
    {
      scaleFactor: 1.25,
      workArea: { position: { x: -1920, y: -150 }, size: { width: 1920, height: 1010 } },
    },
  ]
  const overlaps = (a: Rect, b: Rect) =>
    a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
  for (const x of [-1890, -380, 20, 2200]) {
    const pet = portraitLayout(screens, { x, y: 420, width: 245, height: 360 }, 100)
    const { bounds: p, work, dpi } = pet
    const chat = chatLayout(screens, undefined, p, 440, 520)
    const popup = { ...chat, y: chat.y - 100, height: 100 }
    const { bounds: r, tip } = bubbleLayout(pet, Math.round(138 * dpi), Math.round(58 * dpi), [
      chat,
      popup,
    ])!
    assert.ok(
      r.x >= work.x &&
        r.y >= work.y &&
        r.x + r.width <= work.x + work.width &&
        r.y + r.height <= work.y + work.height,
    )
    assert.ok(tip > 0 && tip < r.width)
    assert.ok(!overlaps(r, chat) && !overlaps(r, popup))
    assert.ok(
      r.y + r.height <= p.y + Math.round(38 * dpi) || r.x + r.width <= p.x || r.x >= p.x + p.width,
    )
    assert.equal(bubbleLayout(pet, 200, 80, [work]), undefined)
  }
})
