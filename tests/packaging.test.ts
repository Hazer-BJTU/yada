import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'

for (const whale of [true, false]) {
  test(`Windows client contents (whale: ${whale})`, () => {
    const args = ['scripts/package-windows.mjs', '--plan']
    if (!whale) args.push('--no-whale')
    const plan = JSON.parse(execFileSync(process.execPath, args, { encoding: 'utf8', windowsHide: true }))
    assert.deepEqual(plan.files, [
      whale ? 'yada.exe' : 'yada-no-whale.exe',
      'asr/yada-asr.exe',
      'asr/sherpa-onnx-c-api.dll',
      'asr/onnxruntime.dll',
      'asr/onnxruntime_providers_shared.dll',
      'asr/sherpa-onnx.txt',
      'asr/onnxruntime.txt',
      'asr/ort-notices.txt',
      ...(whale ? ['WHALE-CREDITS.txt'] : []),
    ])
    assert.equal(plan.base.endsWith('-no-whale'), !whale)
  })
}
