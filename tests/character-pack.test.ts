import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readdir, readFile } from 'node:fs/promises'
import { strToU8, zipSync } from 'fflate'
import { PNG } from 'pngjs'
import { unpack } from '../src/characterImport.ts'
import { localCharacters } from '../src/personal.ts'
import { bundled } from '../artwork/pack.ts'
import { selectFrame } from '../src/character/selector.ts'

const credits = { author: '画师', source: 'https://example.org', license: 'CC0', notice: '演示' }
const manifest = {
  version: 1,
  id: 'example',
  name: '示例',
  credits,
  styles: { base: { name: '标准', poses: { idle: 'idle.png' } } },
}
const png = PNG.sync.write(new PNG({ width: 256, height: 256, fill: true }))
function fixture(data: unknown, extra: Record<string, Uint8Array> = {}) {
  return zipSync(
    { 'character.json': strToU8(JSON.stringify(data)), 'idle.png': png, ...extra },
    { level: 0 },
  )
}

test('the whale directory imports directly as a ZIP with both styles and attribution', async () => {
  const id = 'deepseek-whale'
  const dir = 'artwork/' + id
  const files: Record<string, Uint8Array> = {}
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const path = entry.parentPath.replaceAll('\\', '/') + '/' + entry.name
    files[id + '/' + path.slice(dir.length + 1)] = await readFile(path)
  }
  const pack = unpack(zipSync(files, { level: 0 }))
  assert.equal(pack.version, 2)
  assert.equal(pack.id, id)
  assert.deepEqual(
    pack.styles.map((s) => s.id),
    ['chibi', 'anime'],
  )
  for (const style of pack.styles) {
    assert.equal(new Set(Object.values(style.assets)).size, 13)
    assert.equal(Object.keys(style.frames).length, 13)
    assert.equal(selectFrame(style, 'task.working.agent.fork').asset, 'snap')
    assert.equal(selectFrame(style, 'task.working.agent.send').asset, 'communicate')
    assert.equal(selectFrame(style, 'task.working.agent.export').asset, 'writing')
    assert.equal(selectFrame(style, 'task.working.command.watch').asset, 'observe')
    assert.equal(selectFrame(style, 'task.working.monitor.poll.check').asset, 'terminal')
    for (const src of Object.values(style.assets)) {
      assert.ok(src instanceof Blob)
      assert.equal(src.type, 'image/webp')
    }
    const idle = selectFrame(style, 'idle.default')
    const work = selectFrame(style, 'task.working')
    const wait = selectFrame(style, 'attention.approval')
    assert.notEqual(idle.asset, work.asset)
    assert.notEqual(selectFrame(style, 'task.thinking').asset, work.asset)
    assert.equal(selectFrame(style, 'attention.question'), wait)
    assert.equal(selectFrame(style, 'result.failed'), wait)
    assert.equal(selectFrame(style, 'result.cancelled'), idle)
  }
  assert.equal(pack.credits.license, 'CC BY-NC-SA 4.0')
  assert.equal(pack.details, (await readFile(dir + '/CREDITS.txt', 'utf8')).trim())
})

test('single-pose packs keep the four text fields and use the standing pose throughout', () => {
  const pack = unpack(fixture(manifest, { 'CREDITS.txt': strToU8('随附声明') }))
  assert.deepEqual(pack.credits, credits)
  assert.equal(pack.details, '随附声明')
  const style = pack.styles[0]
  for (const key of ['task.working', 'attention.question', 'result.failed', 'idle.hair'])
    assert.equal(selectFrame(style, key), selectFrame(style, 'idle.default'))
  assert.equal(selectFrame(style, 'idle.default').crop, undefined)
})

test('reject malformed metadata, duplicate names, unsafe paths and oversized data', () => {
  const bad = (poses: unknown) => ({ ...manifest, styles: { base: { name: '原图', poses } } })
  for (const data of [
    { ...manifest, version: 2 },
    { ...manifest, credits: { license: 12 } },
    bad({}),
    bad({ idle: 'missing.png' }),
    bad({ idle: 'https://example.org/idle.png' }),
    bad({ idle: { file: 'idle.png', bounds: [1, 8, 2] } }),
  ])
    assert.throws(() => unpack(fixture(data)))
  for (const [file, data] of Object.entries({
    '../idle.png': png,
    'dir\\..\\idle.png': png,
    'IDLE.png': png,
    'other/character.json': strToU8('{}'),
    'wrong.webp': png,
    'CREDITS.txt': new Uint8Array(128 * 1024 + 1),
    'large.png': new Uint8Array(4 * 1024 * 1024 + 1),
  }))
    assert.throws(() => unpack(fixture(manifest, { [file]: data })), file)
})

test('legacy local pictures retain their working-pose fallback after migration', () => {
  const pictures = { idle: 'standing', thinking: 'waiting', smile: 'smile' }
  const [pack] = localCharacters({ pictures })
  assert.equal(pack.id, 'personal')
  const style = pack.styles[0]
  const source = (key: string) => style.assets[selectFrame(style, key).asset]
  assert.equal(source('task.working'), pictures.thinking)
  assert.equal(source('idle.hair'), pictures.idle)
  assert.equal(source('idle.smile'), pictures.smile)
  assert.deepEqual(localCharacters({ packs: [pack] }), [pack])
})

const mixed = {
  name: '混合',
  aspect: 0.7,
  assets: { base: 'idle.png', sheet: 'art/poses.png' },
  frames: {
    stand: { asset: 'base' },
    ponder: { asset: 'sheet', bounds: [120, 8, 200] },
    help: { asset: 'sheet', bounds: [360, 8, 200], mirror: true },
  },
  bindings: { 'idle.default': 'stand', 'task.thinking': 'ponder', 'attention.approval': 'help' },
}
const v2 = (style: unknown) => ({ ...manifest, version: 2, styles: { base: style } })
const sheet = { 'art/poses.png': png }

test('v2 resolves custom frame IDs, inherited behavior and exact overrides', () => {
  const [style] = unpack(fixture(v2(mixed), sheet)).styles
  assert.equal(selectFrame(style, 'task.working.read'), style.frames.ponder)
  assert.equal(selectFrame(style, 'attention.question'), style.frames.help)
  assert.equal(selectFrame(style, 'result.failed'), style.frames.help)
  assert.equal(selectFrame(style, 'result.cancelled'), style.frames.stand)
  assert.equal(selectFrame(style, 'other.unknown'), style.frames.stand)
  assert.equal(style.frames.help.mirror, true)
  assert.equal(style.frames.help.asset, style.frames.ponder.asset)
  assert.notDeepEqual(style.frames.help.crop, style.frames.ponder.crop)
  const bindings = { ...mixed.bindings, 'task.working.read': 'help', 'attention.question': 'ponder' }
  const [extended] = unpack(fixture(v2({ ...mixed, bindings }), sheet)).styles
  assert.equal(selectFrame(extended, 'task.working.read'), extended.frames.help)
  assert.equal(selectFrame(extended, 'attention.question'), extended.frames.ponder)
})

test('v1 sheet crops, mirrors and missing pose fallbacks match equivalent v2 frames', () => {
  const poses = {
    idle: 'idle.png',
    thinking: { file: 'art/poses.png', bounds: [120, 8, 200] },
    waiting: { file: 'art/poses.png', bounds: [360, 8, 200], mirror: true },
  }
  const v1 = { ...manifest, styles: { base: { name: '混合', aspect: 0.7, poses } } }
  const images = { './idle.png': 'base', './art/poses.png': 'sheet' }
  const [old] = bundled(v1, images).styles
  const [current] = bundled(v2(mixed), images).styles
  const resolved = (style: typeof old, behavior: string) => {
    const { asset, ...geometry } = selectFrame(style, behavior)
    return { source: style.assets[asset], ...geometry }
  }
  for (const behavior of [
    'idle.default', 'idle.hair', 'idle.smile', 'task.thinking', 'task.working',
    'attention.approval', 'attention.question', 'result.completed', 'result.failed', 'result.cancelled',
  ]) {
    assert.deepEqual(resolved(old, behavior), resolved(current, behavior), behavior)
  }
})

test('bundled resources with identical filenames in different directories stay distinct', () => {
  const assets = { base: 'a/picture.png', sheet: 'b/picture.png' }
  const [style] = bundled(v2({ ...mixed, assets }), {
    './a/picture.png': 'first',
    './b/picture.png': 'second',
  }).styles
  assert.deepEqual(style.assets, { base: 'first', sheet: 'second' })
})

test('invalid v2 references and missing required bindings are rejected during import', () => {
  for (const patch of [
    { bindings: {} },
    { bindings: { 'idle.default': 'missing' } },
    { bindings: { 'idle.default': 'constructor' } },
    { bindings: { ...mixed.bindings, 'task..read': 'stand' } },
    { frames: { ...mixed.frames, stand: { asset: 'missing' } } },
    { frames: { ...mixed.frames, stand: { asset: 'constructor' } } },
    { frames: { ...mixed.frames, stand: { asset: 'base', bounds: [0, 10, 1] } } },
    { assets: { ...mixed.assets, sheet: '../escape.png' } },
    { assets: { ...mixed.assets, sheet: 'missing.png' } },
  ])
    assert.throws(() => unpack(fixture(v2({ ...mixed, ...patch }), sheet)))
})

test('old IndexedDB packs keep calibrated crops and identity without rewriting saved objects', () => {
  const src = new Blob([png])
  const crop = { left: -2.25, top: 2, width: 140, height: 200 }
  const poses = { idle: { src }, thinking: { src, crop, mirror: true } }
  const old = {
    id: 'local:test',
    name: '已导入',
    credits,
    details: '旧声明',
    styles: [{ id: 'old', name: '原图', poses }],
  }
  const [pack] = localCharacters({ packs: [old] })
  const style = pack.styles[0]
  const work = selectFrame(style, 'task.working')
  assert.equal(pack.version, 2)
  assert.equal(pack.id, old.id)
  assert.deepEqual(pack.credits, credits)
  assert.equal(pack.details, old.details)
  assert.equal(style.id, 'old')
  assert.equal(Object.keys(style.assets).length, 1)
  assert.equal(style.assets[work.asset], src)
  assert.deepEqual(work.crop, crop)
  assert.equal(work.mirror, true)
  assert.equal(localCharacters({ packs: [pack] })[0], pack)
  assert.equal(old.styles[0].poses, poses)
  assert.ok(!('version' in old))
})
