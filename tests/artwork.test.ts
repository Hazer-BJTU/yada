import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { build } from 'vite'

for (const mode of ['production', 'no-whale']) {
  test(`bundles the correct portraits and credits in ${mode} mode`, async () => {
    const result = await build({ mode, logLevel: 'silent', build: { write: false } })
    const outputs = (Array.isArray(result) ? result : [result]).flatMap((bundle) => bundle.output)
    const images = outputs
      .filter((item) => item.type === 'asset' && item.fileName.endsWith('.png'))
      .map((item) => Buffer.from(item.source))
    const scripts = outputs
      .filter((item) => item.type === 'chunk')
      .map((item) => item.code)
      .join('\n')

    const roles = mode === 'production' ? ['default', 'deepseek-whale'] : ['default']
    const files = ['anime', 'chibi', 'anime-poses', 'chibi-poses', 'working']
    assert.equal(images.length, roles.length * files.length)
    for (const role of roles) {
      for (const style of files) {
        const path = `artwork/${role}/${style}.png`
        const source = await readFile(path)
        assert.ok(
          images.some((img) => img.equals(source)),
          `Missing ${path}`,
        )
      }
    }

    assert.match(scripts, /默认形象/)
    assert.match(scripts, /AI 生成/)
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
