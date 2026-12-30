import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { root, run, sha } from './windows-tools.mjs'
import { stageAsr, speechFiles } from './windows-asr.mjs'

const option = (flag) => process.argv.includes(flag)
const whale = !option('--no-whale')
const suffix = whale ? '' : '-no-third-party-characters'
const bin = 'yada' + suffix
const cfg = JSON.parse(readFileSync(join(root, 'src-tauri/tauri.conf.json'), 'utf8'))
const cli = join(root, 'node_modules/@tauri-apps/cli/tauri.js')
const dist = join(root, 'src-tauri/target/release')
const out = join(root, 'build/windows')
const base = 'YADA-' + cfg.version + '-windows-x64' + suffix
const notices = {
  'LICENSE.txt': 'LICENSE',
  'ICON-LICENSE.txt': 'src-tauri/icons/LICENSE.txt',
  'DIFF-LICENSE.txt': 'node_modules/diff/LICENSE',
  ...(whale ? { 'WHALE-CREDITS.txt': 'artwork/deepseek-whale/CREDITS.txt' } : {}),
}
const entries = [...speechFiles.map((name) => 'asr/' + name), ...Object.keys(notices)]
if (option('--plan')) {
  console.log(JSON.stringify({ base, files: [bin + '.exe', ...entries] }))
  process.exit(0)
}
if (process.platform !== 'win32' || process.arch !== 'x64') throw Error('Windows x64 only')
mkdirSync(out, { recursive: true })
const stage = mkdtempSync(join(root, 'build/stage-'))
const installer = JSON.parse(readFileSync(join(root, 'packaging/installer.json'), 'utf8'))
if (!whale) installer.mainBinaryName = bin

// The Windows resource compiler and NSIS embed each ICO frame separately.
function verifyIcon(path) {
  const ico = readFileSync(join(root, 'src-tauri/icons/icon.ico'))
  const binary = readFileSync(path)
  const count = ico.readUInt16LE(4)
  if (!count || ico.readUInt16LE(2) !== 1) throw Error('Invalid application icon')
  for (let i = 0; i < count; i++) {
    const entry = 6 + i * 16
    const length = ico.readUInt32LE(entry + 8)
    const start = ico.readUInt32LE(entry + 12)
    if (!length || start + length > ico.length || !binary.includes(ico.subarray(start, start + length)))
      throw Error('Missing ' + (ico[entry] || 256) + 'px application icon in ' + path)
  }
  return binary
}

run(process.execPath, [
  cli,
  'build',
  '--no-bundle',
  '--ci',
  ...(whale ? [] : ['--config', 'src-tauri/no-whale.json']),
])
const exe = join(dist, bin + '.exe')
const web = join(root, whale ? 'dist' : 'dist-no-whale', 'assets')
const assets = readdirSync(web)
// Compare content since Vite can rename or deduplicate images across styles.
// The generated text placeholder adds no files to either build.
const expectedImages = new Set()
if (whale) {
  const dir = join(root, 'artwork', 'deepseek-whale')
  const pack = JSON.parse(readFileSync(join(dir, 'character.json'), 'utf8'))
  for (const style of Object.values(pack.styles)) {
    for (const file of Object.values(style.assets)) expectedImages.add(sha(join(dir, file)))
  }
}
const images = assets.filter((name) => /\.(png|webp)$/i.test(name))
assert.deepEqual(new Set(images.map((name) => sha(join(web, name)))), expectedImages)
function verifyDesktop(path) {
  const embedded = verifyIcon(path).toString('latin1')
  if (
    !embedded.includes('speech-worklet.js') ||
    !assets.every((name) => embedded.includes('assets/' + name))
  )
    throw Error('Desktop and UI builds do not match: ' + path)
}
verifyDesktop(exe)
const resources = join(stage, 'resources')
mkdirSync(resources)
stageAsr(resources)
for (const [name, source] of Object.entries(notices))
  copyFileSync(join(root, source), join(resources, name))
const sources = relative(join(root, 'src-tauri'), resources).replaceAll('\\', '/')
installer.bundle.resources = Object.fromEntries(entries.map((name) => [sources + '/' + name, name]))
const config = join(stage, 'bundle.json')
writeFileSync(config, JSON.stringify(installer))
const portable = join(out, base + '.zip')
copyFileSync(exe, join(stage, bin + '.exe'))
run('tar.exe', ['-a', '-cf', portable, '-C', stage, bin + '.exe', '-C', resources, ...entries])
const outputs = [portable]
if (!option('--portable-only')) {
  run(process.execPath, [cli, 'bundle', '--ci', '--bundles', 'nsis', '--config', config])
  const file = join(dist, 'bundle/nsis', cfg.productName + '_' + cfg.version + '_x64-setup.exe')
  verifyIcon(file)
  const setup = join(out, base + '-setup.exe')
  copyFileSync(file, setup)
  outputs.push(setup)
}
if (option('--verify')) {
  for (const file of outputs) {
    const zip = file === portable
    const dest = join(stage, zip ? 'portable' : 'installer')
    // Omit only the NSIS runtime itself. All application files must match the plan.
    const exclude = zip ? [] : ['-x!$PLUGINSDIR', '-x!uninstall.exe']
    run('7z.exe', ['x', file, '-o' + dest, '-y', ...exclude])
    const files = readdirSync(dest, { recursive: true, withFileTypes: true })
      .filter((item) => item.isFile())
      .map((item) => relative(dest, join(item.parentPath, item.name)).replaceAll('\\', '/'))
    assert.deepEqual(files.sort(), [bin + '.exe', ...entries].sort())
    for (const name of entries) assert.equal(sha(join(dest, name)), sha(join(resources, name)), name)
    // Tauri patches the NSIS bundle marker in the installed executable.
    if (zip) assert.equal(sha(join(dest, bin + '.exe')), sha(join(stage, bin + '.exe')))
    else verifyDesktop(join(dest, bin + '.exe'))
  }
}
const report = {
  app: cfg.version,
  architecture: 'windows-x64',
  whale,
  files: outputs.map((file) => ({ file: relative(out, file), sha256: sha(file) })),
}
writeFileSync(join(out, base + '.json'), JSON.stringify(report, null, 2) + '\n')
console.log(JSON.stringify(report, null, 2))
