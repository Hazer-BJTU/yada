// This module is preloaded into the packaged CLI, before it parses arguments.
import { mkdirSync, readFileSync, writeFileSync, cpSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const home = fileURLToPath(new URL('.', import.meta.url))
const data = resolve(process.env.YADA_DATA_DIR)
const token = process.env.YADA_PRIVATE_TOKEN
delete process.env.YADA_PRIVATE_TOKEN
delete process.env.YADA_DATA_DIR
if (!token || !process.stdin.readable) throw new Error('Missing desktop owner')

process.stdin.once('end', () => {
  if (process.listenerCount('SIGINT')) process.emit('SIGINT')
  else process.exit(1)
})
process.stdin.resume()

const hub = join(data, 'hub')
process.env.PATH = [
  join(home, 'worker', 'bin'),
  join(home, 'node_modules', 'node-win-x64', 'bin'),
  process.env.PATH,
].join(';')
const modules = join(hub, 'computer-use', 'node_modules')
mkdirSync(modules, { recursive: true })
// The public Desktop host resolves these modules relative to the Hub data directory.
for (const name of [
  'robotjs',
  'node-gyp-build',
  'node-addon-api',
  'koffi',
  '@koromix/koffi-win32-x64',
  'pngjs',
]) {
  const from = join(home, 'node_modules', name),
    to = join(modules, name)
  const version = (dir) => JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version
  if (!existsSync(join(to, 'package.json')) || version(from) !== version(to))
    cpSync(from, to, { recursive: true, force: true })
}
const file = join(data, 'desktop-hub.json')
writeFileSync(
  file,
  JSON.stringify({
    dataDir: hub,
    listen: { host: '127.0.0.1', port: 0 },
    toolRequests: { host: '127.0.0.1', port: 0 },
    worker: { bin: join(home, 'worker', 'bin', 'simplex_worker.exe') },
    computerUse: {
      enabled: true,
      authorization: 'session',
      permissions: { mouse: true, keyboard: true },
    },
  }),
  { encoding: 'utf8' },
)
process.argv.push('--config', file, '--panel-token', token, '--no-mock')
