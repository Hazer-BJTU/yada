import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { decode } from '@cwasm/webp'
import { character } from '../artwork/pack.ts'
import { selectFrame } from '../src/character/selector.ts'

const poses = [
  'idle.default',
  'idle.smile',
  'idle.hair',
  'task.thinking',
  'task.thinking.reflect',
  'task.working.read',
  'task.working.edit',
  'task.working.command',
  'task.working.agent',
  'task.working.agent.fork',
  'task.working',
  'attention.approval',
  'result.completed',
] as const

// Measure the decoded alpha independently of the manifest or the renderer.
function silhouette(image: ReturnType<typeof decode>) {
  const { width, height } = image
  let top = height,
    bottom = -1,
    left = image.width,
    right = -1
  let footLeft = image.width,
    footRight = -1
  for (let y = height - 1; y >= 0; y--) {
    for (let x = 0; x < width; x++) {
      if (image.data[(y * image.width + x) * 4 + 3] <= 60) continue
      if (bottom < 0) bottom = y
      top = y
      left = Math.min(left, x)
      right = Math.max(right, x)
      if (bottom - y < height * 0.045) {
        footLeft = Math.min(footLeft, x)
        footRight = Math.max(footRight, x)
      }
    }
  }
  assert.ok(bottom - top > height * 0.8, 'Expected a full-length portrait')
  return { left, right, top, bottom, feetX: (footLeft + footRight) / 2 }
}

const dir = 'artwork/deepseek-whale'
const manifest = JSON.parse(await readFile(dir + '/character.json', 'utf8'))
const files = Object.values<{ assets: Record<string, string> }>(manifest.styles)
  .flatMap((style) => Object.values(style.assets))
const pack = character(manifest, new Map(files.map((file) => [file, file])))

test('both full styles fit in the unchanged 32 MP import budget', async () => {
  let pixels = 0
  for (const path of files) {
    const { width, height } = decode(await readFile(dir + '/' + path))
    pixels += width * height
  }
  assert.ok(pixels <= 32 * 1024 * 1024)
})

// Compare centered silhouettes at the same display height. Hands, faces and
// props may change. The lower skirt and feet must not jump between poses.
function lowerOverlap(a: ReturnType<typeof decode>, b: ReturnType<typeof decode>) {
  let union = 0, intersection = 0
  const width = Math.max(a.width, b.width)
  const visible = (image: typeof a, x: number, y: number) => {
    const column = x + (image.width - width) / 2
    return column >= 0 && column < image.width && image.data[(y * image.width + column) * 4 + 3] > 60
  }
  for (let y = Math.ceil(a.height * 0.68); y < a.height; y++) {
    for (let x = 0; x < width; x++) {
      const left = visible(a, x, y), right = visible(b, x, y)
      if (left || right) union++
      if (left && right) intersection++
    }
  }
  return intersection / union
}

for (const style of pack.styles) {
  test(`${style.id} keeps all thirteen WebP poses aligned in both facing directions`, async () => {
    const paths = new Set<string>()
    const images = new Map<string, ReturnType<typeof decode>>()
    let canvasHeight: number | undefined
    for (const pose of poses) {
      const frame = selectFrame(style, pose)
      const path = style.assets[frame.asset]
      assert.ok(typeof path === 'string' && path.startsWith(style.id + '/') && path.endsWith('.webp'))
      assert.equal(frame.crop, undefined)
      assert.equal(frame.mirror, true)
      paths.add(path)
      const file = await readFile(dir + '/' + path)
      assert.equal(file.toString('ascii', 12, 16), 'VP8L', path)
      const image = decode(file)
      const { width, height } = image
      images.set(frame.asset, image)
      canvasHeight ??= height
      assert.equal(height, canvasHeight, path)
      assert.ok(height >= 1200 && width / height <= 156 / 200, path)
      const figure = silhouette(image)
      assert.ok(figure.left > 0 && figure.right < width - 1, path)
      assert.ok(Math.abs(figure.top / height - 0.01) < 0.003, path)
      assert.ok(Math.abs((figure.bottom + 1) / height - 0.99) < 0.003, path)
      assert.ok(Math.abs(figure.feetX - width / 2) <= 2, path)
    }
    assert.equal(paths.size, poses.length)
    for (const [from, to] of [
      ['ponder', 'reflect'], ['observe', 'terminal'], ['reading', 'writing'], ['communicate', 'snap'],
    ]) {
      assert.ok(lowerOverlap(images.get(from)!, images.get(to)!) > 0.98, from + ' → ' + to)
    }
  })
}
