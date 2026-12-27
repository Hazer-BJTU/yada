import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { root, run, download, sha } from './windows-tools.mjs'

const cache = join(root, '.runtime/asr-2.0.4')
const lib = join(cache, 'lib')
const target = join(root, 'asr/target')
const cpu = 'sherpa-onnx-v2.0.4-win-x64-shared-MD-Release-no-tts-lib.tar.bz2'
const notices = {
  'sherpa-onnx.txt': [
    'k2-fsa/sherpa-onnx/v2.0.4/LICENSE',
    'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30',
  ],
  'onnxruntime.txt': [
    'microsoft/onnxruntime/v1.28.2/LICENSE',
    '2f07c72751aed99790b8a4869cf2311df85a860b22ded05fa22803587a48922c',
  ],
  'ort-notices.txt': [
    'microsoft/onnxruntime/v1.28.2/ThirdPartyNotices.txt',
    '0e07b95f3a8d6230037707c5c4a2b554d12c4cb67369669ac255635528ffcee2',
  ],
}

export const speechFiles = [
  'yada-asr.exe',
  'sherpa-onnx-c-api.dll',
  'onnxruntime.dll',
  'onnxruntime_providers_shared.dll',
  ...Object.keys(notices),
]

export function stageAsr(folder) {
  const dest = join(folder, 'asr')
  mkdirSync(dest, { recursive: true })
  for (const name of speechFiles) {
    const from = join(
      name.endsWith('.exe') ? join(target, 'release') : name.endsWith('.dll') ? lib : cache,
      name,
    )
    const to = join(dest, name)
    if (!existsSync(to) || sha(from) !== sha(to)) copyFileSync(from, to)
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw Error('Windows x64 only')
  mkdirSync(cache, { recursive: true })
  download(
    'https://github.com/k2-fsa/sherpa-onnx/releases/download/v2.0.4/' + cpu,
    join(cache, cpu),
    'ef80beb418fa56d12c5863397848de3b3dd4fac1e61b7f8dc682174f1ea30ae4',
  )
  for (const [name, [path, digest]] of Object.entries(notices)) {
    try {
      download('https://raw.githubusercontent.com/' + path, join(cache, name), digest)
    } catch (error) {
      if (existsSync(join(cache, name))) throw error
      const [owner, repo, tag, file] = path.split('/')
      download(`https://cdn.jsdelivr.net/gh/${owner}/${repo}@${tag}/${file}`, join(cache, name), digest)
    }
  }
  run('tar.exe', ['-xf', join(cache, cpu), '-C', cache, '--strip-components', '1'])
  run(
    'cargo',
    ['build', '--release', '--locked', '--manifest-path', 'asr/Cargo.toml', '--target-dir', target],
    { env: { ...process.env, SHERPA_ONNX_LIB_DIR: lib } },
  )
  for (const profile of ['debug', 'release']) stageAsr(join(root, 'src-tauri/target', profile))
}
