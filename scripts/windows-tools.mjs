import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, renameSync } from 'node:fs'
import { basename } from 'node:path'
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
