import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export const root = fileURLToPath(new URL('../', import.meta.url))
export const run = (file, args, options = {}) =>
  execFileSync(file, args, {
    cwd: root,
    windowsHide: true,
    encoding: 'utf8',
    stdio: 'inherit',
    ...options,
  })
export const sha = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')
