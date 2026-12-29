import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { PNG } from 'pngjs'
import { character } from '../artwork/pack.ts'
import { selectFrame } from '../src/character/selector.ts'

const poses = [
  'idle.smile',
  'idle.hair',
  'task.thinking',
  'task.working',
  'attention.approval',
  'result.completed',
] as const

// Measure the source PNG independently of the display coordinates. Ignore faint edge pixels.
function silhouette(image: PNG, column: number, row: number, standalone: boolean) {
  const width = image.width / (standalone ? 1 : 3)
  const height = image.height / (standalone ? 1 : 2)
  let top = image.height,
    bottom = -1,
    left = image.width,
    right = -1
  let footLeft = image.width,
    footRight = -1
  for (let y = (row + 1) * height - 1; y >= row * height; y--) {
    for (let x = column * width; x < (column + 1) * width; x++) {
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

for (const name of ['default', 'deepseek-whale']) {
  const files = ['anime/base.png', 'anime/poses.png', 'chibi/base.png', 'chibi/poses.png']
  const pack = character(
    JSON.parse(await readFile('artwork/' + name + '/character.json', 'utf8')),
    new Map(files.map((file) => [file, file])),
  )
  for (const style of ['anime', 'chibi'] as const) {
    test(`${name} ${style} keeps all seven poses aligned and isolated`, async () => {
      const variant = pack.styles.find((v) => v.id === style)!
      const read = async (file: string) =>
        PNG.sync.read(await readFile(`artwork/${name}/${style}/${file}.png`))
      const [idle, sheet] = await Promise.all([read('base'), read('poses')])
      assert.equal(sheet.width % 3, 0)
      assert.equal(sheet.height % 2, 0)
      const cells = poses.map((_, i) => silhouette(sheet, i % 3, Math.floor(i / 3), false))
      for (const pose of ['idle.default', ...poses] as const) {
        const entry = selectFrame(variant, pose)
        const frame = entry.crop!
        const figure = pose === 'idle.default' ? silhouette(idle, 0, 0, true) : cells[poses.indexOf(pose)]
        assert.equal(variant.assets[entry.asset], style + (pose === 'idle.default' ? '/base.png' : '/poses.png'))
        assert.equal(entry.mirror, pose === 'task.working')
        assert.ok(figure.left >= frame.left && figure.right < frame.left + frame.width, pose)
        assert.ok(Math.abs((figure.top - frame.top) / frame.height - 0.01) < 0.003, pose)
        assert.ok(Math.abs((figure.bottom + 1 - frame.top) / frame.height - 0.99) < 0.003, pose)
        assert.ok(Math.abs(figure.feetX - frame.left - frame.width / 2) < frame.height * 0.01, pose)
        if (pose === 'idle.default') continue
        for (const other of cells) {
          if (figure === other) continue
          assert.ok(
            other.right < frame.left ||
              other.left >= frame.left + frame.width ||
              other.bottom < frame.top ||
              other.top >= frame.top + frame.height,
            `Adjacent portrait visible in ${pose}`,
          )
        }
      }
    })
  }
}
