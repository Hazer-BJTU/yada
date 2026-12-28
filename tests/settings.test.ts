import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defaults, parsePreferences } from '../src/settings.ts'

test('auto-hide is opt-in and legacy device choices are dropped without disabling dictation', () => {
  assert.equal(parsePreferences(null).hideChatOnRun, false)
  assert.equal(parsePreferences('{"hideChatOnRun":"yes"}').hideChatOnRun, false)
  for (const device of ['cpu', 'cuda', 'auto']) {
    const value = parsePreferences(
      JSON.stringify({ hideChatOnRun: true, speech: { device, enabled: true } }),
    )
    assert.equal(value.hideChatOnRun, true)
    assert.equal(value.speech.enabled, true)
    assert.equal('device' in value.speech, false)
    assert.deepEqual(parsePreferences(JSON.stringify(value)), value)
  }
})

test('existing Sherpa users keep their model selection, paths, language and delivery settings', () => {
  const saved = {
    speech: {
      mode: 'sherpa',
      device: 'cpu',
      language: 'zh',
      autoSend: false,
      asr: {
        stream: 'zip',
        sense: 'sense',
        vad: 'vad',
        modelDir: 'D:/models',
        cpuDir: 'D:/cpu',
        cudaDir: 'D:/cuda',
        cudaEnv: 'D:/env',
      },
    },
    shortcuts: { hold: 'Alt+Q' },
    chatTheme: 'light',
    scale: 140,
  }
  const p = parsePreferences(JSON.stringify(saved))
  assert.deepEqual(p.speech, {
    ...defaults.speech,
    enabled: true,
    asr: {
      stream: 'zip',
      sense: 'sense',
      vad: 'vad',
      modelDir: 'D:/models',
      cpuDir: 'D:/cpu',
    },
    language: 'zh',
    autoSend: false,
  })
  assert.equal(p.shortcuts.hold, 'Alt+Q')
  assert.equal(p.chatTheme, 'light')
  assert.equal(p.scale, 140)
  assert.deepEqual(parsePreferences(JSON.stringify(p)), p)
})

test('unsupported speech providers stay off and their fields are not persisted again', () => {
  for (const mode of ['off', 'local', 'api', 'unknown']) {
    const p = parsePreferences(
      JSON.stringify({
        speech: {
          mode,
          endpoint: 'old',
          executable: 'old',
          modelPath: 'old',
          model: 'old',
          key: 'old',
          asr: { other: 'old' },
        },
      }),
    )
    assert.deepEqual(p.speech, defaults.speech)
    assert.doesNotMatch(JSON.stringify(p), /"old"/)
  }
  const disabled = parsePreferences(JSON.stringify({ speech: { enabled: false, mode: 'sherpa' } }))
  assert.equal(disabled.speech.enabled, false)
})

test('preference loading validates known fields without mutating the shared defaults', () => {
  const p = parsePreferences(
    JSON.stringify({
      shortcut: 'Alt+M',
      scale: 980,
      chatHeight: 'tall',
      sendKey: 'invalid',
      bubbleTheme: 'invalid',
      messageLimit: 777,
      speech: { enabled: 'yes', device: 'invalid', asr: { stream: 42 }, language: 'invalid' },
    }),
  )
  assert.equal(p.scale, 300)
  assert.equal(p.chatHeight, defaults.chatHeight)
  assert.equal(p.sendKey, defaults.sendKey)
  assert.equal(p.bubbleTheme, defaults.bubbleTheme)
  assert.equal(p.messageLimit, defaults.messageLimit)
  assert.equal(p.shortcuts.chat, 'Alt+M')
  assert.deepEqual(p.speech, defaults.speech)
  p.speech.asr.vad = 'selected'
  assert.deepEqual(parsePreferences(null), defaults)
  assert.equal(defaults.speech.asr.vad, '')
})
