import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { root, run, prepare, version, sha, verifyRuntime } from './windows-runtime.mjs'

if (process.platform !== 'win32' || process.arch !== 'x64') throw Error('Windows x64 only')
const option = (flag) => process.argv.includes(flag)
const light = option('--client')
const whale = !option('--no-whale')
const bin = whale ? 'yada' : 'yada-no-whale'
const cfg = JSON.parse(readFileSync(join(root, 'src-tauri/tauri.conf.json'), 'utf8'))
const cli = join(root, 'node_modules/@tauri-apps/cli/tauri.js')
const dist = join(root, 'src-tauri/target/release')
const out = join(root, 'build/windows')
mkdirSync(out, { recursive: true })
const stage = mkdtempSync(join(root, 'build/stage-'))
const base =
  'YADA-' + cfg.version + '-windows-x64-' + (light ? 'client' : 'full') + (whale ? '' : '-no-whale')
const installer = JSON.parse(readFileSync(join(root, 'packaging/installer.json'), 'utf8'))
if (!whale) installer.mainBinaryName = bin

if (!option('--reuse-build')) {
  run(process.execPath, [
    cli,
    'build',
    '--no-bundle',
    '--ci',
    ...(whale ? [] : ['--config', 'src-tauri/no-whale.json']),
  ])
}
const exe = join(dist, bin + '.exe')
const embedded = readFileSync(exe).toString('latin1')
const web = join(root, whale ? 'dist' : 'dist-no-whale', 'assets')
const assets = readdirSync(web)
if (
  !assets.every((name) => embedded.includes('assets/' + name)) ||
  assets.filter((name) => name.endsWith('.png')).length !== (whale ? 8 : 4)
)
  throw Error('Desktop and UI builds do not match')
const resources = join(stage, 'resources')
mkdirSync(resources)
copyFileSync(join(root, 'packaging/WINDOWS.txt'), join(resources, 'WINDOWS.txt'))
if (whale)
  copyFileSync(join(root, 'artwork/deepseek-whale/CREDITS.txt'), join(resources, 'WHALE-CREDITS.txt'))
if (!light) {
  const runtime = process.env.YADA_STAGED_RUNTIME ? resolve(process.env.YADA_STAGED_RUNTIME) : prepare()
  verifyRuntime(runtime)
  cpSync(runtime, join(resources, 'runtime'), { recursive: true })
}
const sources = relative(join(root, 'src-tauri'), resources).replaceAll('\\', '/')
installer.bundle.resources = Object.fromEntries(
  readdirSync(resources).map((name) => [sources + '/' + name, name]),
)
const config = join(stage, 'bundle.json')
writeFileSync(config, JSON.stringify(installer))
const portable = join(out, base + '.zip')
const entries = readdirSync(resources)
copyFileSync(exe, join(stage, bin + '.exe'))
run('tar.exe', ['-a', '-cf', portable, '-C', stage, bin + '.exe', '-C', resources, ...entries])
const outputs = [portable]
if (!option('--portable-only')) {
  run(process.execPath, [cli, 'bundle', '--ci', '--bundles', 'nsis', '--config', config])
  const folder = join(dist, 'bundle/nsis')
  const file = readdirSync(folder).find(
    (path) => path.endsWith('_x64-setup.exe') && path.includes(cfg.version),
  )
  if (!file) throw Error('NSIS installer missing')
  const setup = join(out, base + '-setup.exe')
  copyFileSync(join(folder, file), setup)
  outputs.push(setup)
}
const report = {
  app: cfg.version,
  architecture: 'windows-x64',
  simplex: light ? null : version,
  whale,
  files: outputs.map((file) => ({ file: relative(out, file), sha256: sha(file) })),
}
writeFileSync(join(out, base + '.json'), JSON.stringify(report, null, 2) + '\n')
console.log(JSON.stringify(report, null, 2))
