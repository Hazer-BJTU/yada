import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readdir, readFile } from 'node:fs/promises'
import { strToU8, zipSync } from 'fflate'
import { unpack } from '../src/characterImport.ts'
import { localCharacters } from '../src/personal.ts'

const credits = { author: '画师', source: 'https://example.org', license: 'CC0', notice: '演示' }
const manifest = {
  version: 1,
  id: 'example',
  name: '示例',
  credits,
  styles: { base: { name: '标准', poses: { idle: 'idle.png' } } },
}
const png = await readFile('artwork/default/chibi.png')
function fixture(data: unknown, extra: Record<string, Uint8Array> = {}) {
  return zipSync(
    { 'character.json': strToU8(JSON.stringify(data)), 'idle.png': png, ...extra },
    { level: 0 },
  )
}

test('bundled character directories are directly importable ZIP packs including attribution', async () => {
  for (const id of ['default', 'deepseek-whale']) {
    const dir = 'artwork/' + id
    const files: Record<string, Uint8Array> = {}
    for (const name of await readdir(dir)) files[id + '/' + name] = await readFile(dir + '/' + name)
    const pack = unpack(zipSync(files, { level: 0 }))
    assert.equal(pack.id, id)
    assert.deepEqual(
      pack.styles.map((s) => s.id),
      ['chibi', 'anime'],
    )
    for (const style of pack.styles) {
      assert.equal(Object.keys(style.poses).length, 7)
      assert.ok(style.poses.idle.src instanceof Blob)
      assert.notEqual(style.poses.idle.src, style.poses.working.src)
      assert.equal(style.poses.thinking.src, style.poses.working.src)
      assert.ok(style.poses.working.crop)
    }
    if (id === 'default') assert.deepEqual(pack.credits, { notice: 'AI 生成' })
    else {
      assert.equal(pack.credits.license, 'CC BY-NC-SA 4.0')
      assert.equal(pack.details, (await readFile(dir + '/CREDITS.txt', 'utf8')).trim())
    }
  }
})

test('single-pose packs keep the four text fields and use the standing pose throughout', () => {
  const pack = unpack(fixture(manifest, { 'CREDITS.txt': strToU8('随附声明') }))
  assert.deepEqual(pack.credits, credits)
  assert.equal(pack.details, '随附声明')
  const { poses } = pack.styles[0]
  for (const pose of Object.values(poses)) assert.equal(pose.src, poses.idle.src)
  assert.equal(poses.idle.crop, undefined)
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
  const { poses } = pack.styles[0]
  assert.equal(poses.working.src, pictures.thinking)
  assert.equal(poses.hair.src, pictures.idle)
  assert.equal(poses.smile.src, pictures.smile)
  assert.deepEqual(localCharacters({ packs: [pack] }), [pack])
})
