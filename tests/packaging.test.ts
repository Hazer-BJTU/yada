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
      ...(whale ? ['WHALE-CREDITS.txt'] : []),
    ])
    assert.equal(plan.base.endsWith('-no-whale'), !whale)
  })
}
