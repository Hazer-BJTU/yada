import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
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
  assert.deepEqual(
    sizes.sort((a, b) => a - b),
    [16, 24, 32, 48, 64, 256],
  )
})

for (const whale of [true, false]) {
  test(`Windows client contents (whale: ${whale})`, () => {
    const args = ['scripts/package-windows.mjs', '--plan']
    if (!whale) args.push('--no-whale')
    const plan = JSON.parse(execFileSync(process.execPath, args, { encoding: 'utf8', windowsHide: true }))
    const config = whale ? 'tauri.conf.json' : 'no-whale.json'
    const { mainBinaryName = 'yada' } = JSON.parse(readFileSync('src-tauri/' + config, 'utf8'))
    const suffix = whale ? '' : '-no-third-party-characters'
    assert.equal(mainBinaryName, 'yada' + suffix)
    assert.deepEqual(plan.files, [
      mainBinaryName + '.exe',
      'asr/yada-asr.exe',
      'LICENSE.txt',
      'ICON-LICENSE.txt',
      'DIFF-LICENSE.txt',
      ...(whale ? ['WHALE-CREDITS.txt'] : []),
    ])
    const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
    assert.equal(plan.base, 'YADA-' + version + '-windows-x64' + suffix)
  })
}
test('version sync updates only the app, ASR and their root lockfile entries', () => {
  const dir = mkdtempSync(join(tmpdir(), 'yada-version-'))
  const files = [
    'package.json',
    'package-lock.json',
    'src-tauri/tauri.conf.json',
    'src-tauri/Cargo.toml',
    'src-tauri/Cargo.lock',
    'asr/Cargo.toml',
    'asr/Cargo.lock',
  ]
  const run = (...args: string[]) =>
    execFileSync(process.execPath, ['scripts/version.mjs', ...args], {
      cwd: dir,
      encoding: 'utf8',
      windowsHide: true,
      stdio: 'pipe',
    }).trim()
  try {
    for (const file of [...files, 'scripts/version.mjs', 'scripts/windows-tools.mjs']) {
      mkdirSync(dirname(join(dir, file)), { recursive: true })
      copyFileSync(file, join(dir, file))
    }
    const original = run('--check').slice(1)
    const next = original === '1.2.3' ? '1.2.4' : '1.2.3'
    assert.throws(() => run('--write', '01.2.3'))
    run('--write', next)
    assert.equal(run('--check'), 'v' + next)
    for (const file of files) {
      const before = readFileSync(file, 'utf8')
      const after = readFileSync(join(dir, file), 'utf8')
      const expected = file === 'package-lock.json' ? 2 : 1
      assert.equal(before.split(original).length - after.split(original).length, expected, file)
    }
    copyFileSync('asr/Cargo.lock', join(dir, 'asr/Cargo.lock'))
    assert.throws(() => run('--check'), /asr\/Cargo.lock/)
    run('--write', original)
    for (const file of files) assert.deepEqual(readFileSync(join(dir, file)), readFileSync(file), file)
  } finally {
    if (dirname(dir) === tmpdir() && basename(dir).startsWith('yada-version-'))
      rmSync(dir, { recursive: true, force: true })
  }
})
