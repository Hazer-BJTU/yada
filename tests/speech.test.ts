import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { Transcript } from '../src/transcript.ts'

test('later preview survives the preceding refinement, final is never duplicated', () => {
  const t = new Transcript()
  t.update({ kind: 'partial', index: 0, text: '你好' })
  t.update({ kind: 'partial', index: 0, text: '你好今天' })
  t.update({ kind: 'partial', index: 1, text: '下一句' })
  assert.equal(t.preview(), '你好今天下一句')
  t.update({ kind: 'refined', index: 0, text: '你好，今天。' })
  t.update({ kind: 'partial', index: 0, text: '过期' })
  assert.equal(t.preview(), '你好，今天。下一句')
  t.update({ kind: 'refined', index: 1, text: '下一句。' })
  t.update({ kind: 'partial', index: 2, text: '未确认的噪声' })
  assert.equal(t.result(), '你好，今天。下一句。')
})

test('use the online text if a confirmed voice segment has no second pass result', () => {
  const t = new Transcript()
  t.update({ kind: 'partial', index: 0, text: 'Good' })
  t.update({ kind: 'refined', index: 0, text: '' })
  t.update({ kind: 'refined', index: 1, text: 'morning.' })
  assert.equal(t.result(), 'Good morning.')
})

test('long dictation keeps all settled text but sends only a bounded preview to the chat', () => {
  const t = new Transcript()
  for (let index = 0; index < 2000; index++) {
    t.update({ kind: 'partial', index, text: '测试' })
    t.update({ kind: 'refined', index, text: '测试。' })
  }
  assert.equal(t.result(), '测试。'.repeat(2000))
  assert.equal(t.preview().length, 220)
})

test('microphone worklet emits ordered 100ms mono frames and flushes every last sample once', () => {
  const frames: (Int16Array | null)[] = []
  class AudioWorkletProcessor {
    port = {
      onmessage: () => {},
      postMessage: (frame: Int16Array | null) => frames.push(frame?.slice() ?? null),
    }
    process(_inputs: Float32Array[][]) {
      return true
    }
  }
  let ctor = AudioWorkletProcessor
  runInNewContext(readFileSync(new URL('../public/speech-worklet.js', import.meta.url), 'utf8'), {
    AudioWorkletProcessor,
    registerProcessor: (_name: string, c: typeof AudioWorkletProcessor) => {
      ctor = c
    },
  })
  const processor = new ctor()
  const quantum = new Float32Array(128)
  quantum.set([-2, -1, 0, 1, 2])
  for (let i = 0; i < 26; i++) assert.equal(processor.process([[quantum]]), true)
  processor.port.onmessage()
  assert.deepEqual(
    frames.map((f) => f?.length ?? 0),
    [1600, 1600, 128, 0],
  )
  assert.deepEqual(Array.from(frames[0]!.slice(0, 5)), [-32767, -32767, 0, 32767, 32767])
  assert.equal(processor.process([[quantum]]), false)
  assert.equal(frames.at(-1), null)
})
