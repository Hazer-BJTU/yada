import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { build } from 'vite'
import { portraits } from '../artwork/standard.ts'
import { selectFrame } from '../src/character/selector.ts'

test('the default selection is a generated text placeholder in every state', () => {
  assert.equal(portraits.length, 1)
  const [pack] = portraits
  assert.equal(pack.id, 'default')
  assert.equal(pack.styles.length, 1)
  const [style] = pack.styles
  assert.equal(selectFrame(style, 'task.working.agent.fork').asset, 'task_working_agent_fork')
  assert.notEqual(selectFrame(style, 'task.thinking.reflect'), selectFrame(style, 'task.thinking'))
  for (const key of Object.keys(style.bindings)) {
    const url = style.assets[selectFrame(style, key).asset]
    assert.ok(typeof url === 'string' && url.startsWith('data:image/svg+xml,'))
    const svg = decodeURIComponent(url.split(',')[1])
    assert.match(svg, /<text /)
    assert.doesNotMatch(svg, /<image|<script|href=/)
  }
})

for (const mode of ['production', 'no-whale']) {
  test(`bundles the correct portraits and credits in ${mode} mode`, async () => {
    const result = await build({ mode, logLevel: 'silent', build: { write: false } })
    const outputs = (Array.isArray(result) ? result : [result]).flatMap((bundle) => bundle.output)
    const images = outputs
      .filter((item) => item.type === 'asset' && /\.(png|webp)$/i.test(item.fileName))
      .map((item) => Buffer.from(item.source))
    const scripts = outputs
      .filter((item) => item.type === 'chunk')
      .map((item) => item.code)
      .join('\n')

    assert.equal(images.length, mode === 'production' ? 26 : 0)
    if (mode === 'production') {
      for (const style of ['chibi', 'anime']) {
        for (const pose of [
          'base', 'smile', 'hair', 'ponder', 'observe', 'wait', 'done',
          'reflect', 'reading', 'writing', 'terminal', 'communicate', 'snap',
        ]) {
          const path = `artwork/deepseek-whale/${style}/${pose}.webp`
          const source = await readFile(path)
          assert.ok(images.some((img) => img.equals(source)), `Missing ${path}`)
        }
      }
    }

    assert.match(scripts, /文字占位/)
    assert.doesNotMatch(scripts, /默认形象/)
    for (const marker of [
      'deepseek-whale',
      '鲸鱼娘',
      '上善无形',
      'ZipZipPipe',
      'creativecommons.org/licenses/by-nc-sa/4.0/',
    ]) {
      assert.equal(scripts.includes(marker), mode === 'production', marker)
    }
  })
}
