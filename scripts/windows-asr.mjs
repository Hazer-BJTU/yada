import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { root, run, sha } from './windows-tools.mjs'

export const speechFiles = ['yada-asr.exe']
const target = join(root, 'asr/target')

export function stageAsr(folder) {
  const dest = join(folder, 'asr')
  mkdirSync(dest, { recursive: true })
  for (const name of speechFiles) {
    const from = join(target, 'release', name)
    const to = join(dest, name)
    if (!existsSync(to) || sha(from) !== sha(to)) copyFileSync(from, to)
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw Error('Windows x64 only')
  run('cargo', [
    'build',
    '--release',
    '--locked',
    '--manifest-path',
    'asr/Cargo.toml',
    '--target-dir',
    target,
  ])
  const debug = process.argv.includes('--debug') || process.env.TAURI_ENV_DEBUG === 'true'
  stageAsr(join(root, 'src-tauri/target', debug ? 'debug' : 'release'))
}
