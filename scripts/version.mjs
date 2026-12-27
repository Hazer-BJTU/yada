import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { root } from './windows-tools.mjs'

const [mode, requested, ...extra] = process.argv.slice(2)
if (!['--check', '--write'].includes(mode) || (mode === '--check' && requested) || extra.length)
  throw Error('Usage: npm run version:check or npm run version:sync -- [MAJOR.MINOR.PATCH]')

const read = (file) => readFileSync(join(root, file), 'utf8')
const version = requested ?? JSON.parse(read('package.json')).version
if (
  typeof version !== 'string' ||
  !/^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/.test(version) ||
  version.split('.').some((n) => Number(n) > 65535)
)
  throw Error('Expected a Windows release version MAJOR.MINOR.PATCH with components 0–65535')

// Only touch the root package entries. Other dependencies can share the app version.
const updates = new Map()
function sync(file, pattern) {
  const text = read(file)
  if (!pattern.test(text)) throw Error('Missing version in ' + file)
  const updated = text.replace(pattern, (_, prefix) => prefix + version + '"')
  if (updated !== text) updates.set(file, updated)
}

for (const file of ['package.json', 'src-tauri/tauri.conf.json']) sync(file, /^(  "version": ")[^"]+"/m)
const lock = JSON.parse(read('package-lock.json'))
if (lock.version !== version || lock.packages[''].version !== version) {
  lock.version = lock.packages[''].version = version
  updates.set('package-lock.json', JSON.stringify(lock, null, 2) + '\n')
}
for (const [dir, name] of [
  ['src-tauri', 'yada'],
  ['asr', 'yada-asr'],
]) {
  const field = new RegExp('^(name = "' + name + '"\\r?\\nversion = ")[^"]+"', 'm')
  sync(dir + '/Cargo.toml', field)
  sync(dir + '/Cargo.lock', field)
}

if (mode === '--check' && updates.size)
  throw Error('Run npm run version:sync to update ' + [...updates.keys()].join(', '))
for (const [file, text] of updates) writeFileSync(join(root, file), text)
console.log('v' + version)
