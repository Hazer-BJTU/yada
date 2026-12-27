import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { PNG } from 'pngjs'

test('the Windows app and installer use the same transparent multi-size icon', () => {
  const app = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8'))
  const { nsis } = JSON.parse(readFileSync('packaging/installer.json', 'utf8')).bundle.windows
  const icon = app.bundle.icon.find((path: string) => path.endsWith('.ico'))
  assert.equal(nsis.installerIcon, icon)
  assert.equal(nsis.uninstallerIcon, icon)
  const ico = readFileSync('src-tauri/' + icon)
  assert.equal(ico.readUInt16LE(2), 1)
  const sizes = []
  for (let i = 0; i < ico.readUInt16LE(4); i++) {
    const slot = 6 + 16 * i
    const size = ico[slot] || 256
    const start = ico.readUInt32LE(slot + 12)
    const image = PNG.sync.read(ico.subarray(start, start + ico.readUInt32LE(slot + 8)))
    assert.equal(image.width, size)
    assert.equal(image.height, size)
    assert.equal(image.data[3], 0)
    assert.equal(image.data[4 * ((size / 2) * size + size / 2) + 3], 255)
    sizes.push(size)
  }
  assert.deepEqual(sizes.sort((a, b) => a - b), [16, 24, 32, 48, 64, 256])
})

for (const whale of [true, false]) {
  test(`Windows client contents (whale: ${whale})`, () => {
    const args = ['scripts/package-windows.mjs', '--plan']
    if (!whale) args.push('--no-whale')
    const plan = JSON.parse(execFileSync(process.execPath, args, { encoding: 'utf8', windowsHide: true }))
    assert.deepEqual(plan.files, [
      whale ? 'yada.exe' : 'yada-no-whale.exe',
      'asr/yada-asr.exe',
      'ICON-LICENSE.txt',
      ...(whale ? ['WHALE-CREDITS.txt'] : []),
    ])
    assert.equal(plan.base.endsWith('-no-whale'), !whale)
  })
}
