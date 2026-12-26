import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync,
  readFileSync,
  cpSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
} from 'node:fs'
import { join, resolve, basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PANEL_PROTOCOL, CAPABILITIES } from '@hazer-bjtu/simplex-hub/ui'

export const root = fileURLToPath(new URL('../', import.meta.url))
const json = (p) => JSON.parse(readFileSync(p, 'utf8'))
const spec = json(join(root, 'packaging/runtime/package.json'))
export const version = spec.version
const nodeVersion = spec.dependencies['node-win-x64']
const expected = {
  worker: '43fac140a4deb6b0a4adedf3874f94e3b9bfffc4e7bda100376947d26e9d9374',
  node: '5c976096e04e5c2c1f091938926234cc9fbebfe9787ddd149351b3b0ecc707b5',
  nodeLicense: '5888dbb9a1d2b18f2c3e6c5f6af1b39de658372b402a0577b002777f14c62ace',
}
export const run = (file, args, options = {}) =>
  execFileSync(file, args, {
    cwd: root,
    windowsHide: true,
    encoding: 'utf8',
    stdio: 'inherit',
    ...options,
  })
export const sha = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')
function verify(file, digest) {
  if (sha(file) !== digest) throw Error('Checksum mismatch: ' + basename(file))
}
export function download(url, file, digest) {
  if (!existsSync(file)) {
    const tmp = file + '.part'
    run('curl.exe', [
      '--fail',
      '--proto',
      '=https',
      '--proto-redir',
      '=https',
      '--location',
      '--retry',
      '2',
      '--max-time',
      '180',
      '--output',
      tmp,
      url,
    ])
    verify(tmp, digest)
    renameSync(tmp, file)
  }
  verify(file, digest)
}
export function prepare() {
  if (process.platform !== 'win32' || process.arch !== 'x64')
    throw Error('Windows x64 build host required')
  const cache = join(root, '.runtime')
  const pkg = join(root, 'packaging/runtime')
  const downloads = join(cache, 'downloads-' + version)
  mkdirSync(downloads, { recursive: true })
  if (
    spec.dependencies['@hazer-bjtu/simplex-hub'] !== version ||
    json(join(root, 'node_modules/@hazer-bjtu/simplex-hub/package.json')).version !== version ||
    PANEL_PROTOCOL.version !== 1 ||
    !CAPABILITIES.includes('steer')
  )
    throw Error('Update SDK, packaged Hub and Worker together')
  const npm = process.env.npm_execpath || join(process.execPath, '../node_modules/npm/bin/npm-cli.js')
  run(process.execPath, [npm, 'ci', '--prefix', pkg, '--ignore-scripts', '--no-fund', '--no-audit'])
  const modules = join(pkg, 'node_modules')
  const node = join(modules, 'node-win-x64/bin/node.exe')
  verify(node, expected.node)
  const license = join(cache, 'node-' + nodeVersion + '-LICENSE')
  download(
    'https://raw.githubusercontent.com/nodejs/node/v' + nodeVersion + '/LICENSE',
    license,
    expected.nodeLicense,
  )
  const filename = 'simplex-worker-v' + version + '-windows-x86_64-msvc.tar.gz'
  const archive = join(downloads, filename)
  download(
    'https://github.com/Hazer-BJTU/simplex-cpp/releases/download/v' + version + '/' + filename,
    archive,
    expected.worker,
  )
  const tmp = mkdtempSync(join(cache, 'stage-'))
  const dest = join(tmp, 'runtime')
  const worker = join(dest, 'worker')
  mkdirSync(worker, { recursive: true })
  run('tar.exe', ['-xzf', archive, '--strip-components', '1', '-C', worker])
  cpSync(modules, join(dest, 'node_modules'), {
    recursive: true,
    filter: (path) => {
      if (['.bin', '.package-lock.json'].includes(basename(path))) return false
      return !path.includes('robotjs\\prebuilds\\') || path.includes('robotjs\\prebuilds\\win32-x64')
    },
  })
  for (const file of ['package.json', 'package-lock.json', 'bootstrap.mjs'])
    copyFileSync(join(pkg, file), join(dest, file))
  copyFileSync(license, join(dest, 'NODE-LICENSE.txt'))
  verifyRuntime(dest)
  return dest
}
export function verifyRuntime(dest) {
  const node = join(dest, 'node_modules/node-win-x64/bin/node.exe')
  const hub = join(dest, 'node_modules/@hazer-bjtu/simplex-hub/dist')
  const router = join(dest, 'worker/bin/simplex.exe')
  const read = (file, ...args) => run(file, args, { stdio: 'pipe', timeout: 15000 }).trim()
  const hubVersion = read(node, join(hub, 'bin/simplex-hub.js'), '--version')
  const workerVersion = read(router, '--version')
  if (
    hubVersion !== version ||
    workerVersion !== version ||
    read(router, 'protocol', '--hash') !== json(join(hub, 'protocol/worker-protocol.json')).fingerprint
  )
    throw Error('Incompatible Simplex runtime')
  run(node, ['-e', "for(const pkg of ['robotjs','koffi','pngjs'])require(pkg)"], { cwd: dest })
  console.log('Verified Windows runtime, desktop modules and matching worker protocol', version)
}
if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) console.log(prepare())
