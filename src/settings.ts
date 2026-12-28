import { bubbleModes } from './bubble.ts'

export const preferencesKey = 'desktop.preferences.v2'
export const languages = { auto: '自动识别', zh: '中文', en: '英语', ja: '日语', ko: '韩语' }
const shortcutDefaults = {
  chat: 'Ctrl+Alt+Space',
  voice: 'Ctrl+Alt+V',
  hold: 'Ctrl+Alt+R',
  cancel: '',
  manage: '',
}
export const defaults = {
  theme: 'system',
  scale: 100,
  resetPositions: 0,
  chatWidth: 440,
  chatHeight: 560,
  chatTheme: 'dark',
  chatOpacity: 86,
  chatFont: 14,
  messageLimit: 30,
  hideChatOnRun: false,
  decisionReminder: 'auto',
  bubbleMode: 'both',
  bubbleTheme: 'chat',
  bubbleWidth: 236,
  bubbleLines: 2,
  bubblePrivacy: true,
  shortcuts: shortcutDefaults,
  sendKey: 'enter',
  avoid: true,
  speech: {
    enabled: false,
    device: 'auto',
    language: 'auto',
    autoSend: true,
    asr: { stream: '', sense: '', vad: '', modelDir: '', cpuDir: '', cudaDir: '', cudaEnv: '' },
  },
}
export type Preferences = typeof defaults
export const sizes = {
  scale: { label: '助手大小', min: 50, max: 300, step: 5, unit: '%' },
  chatWidth: { label: '对话宽度', min: 340, max: 800, step: 10, unit: ' px' },
  chatHeight: { label: '对话高度', min: 360, max: 960, step: 10, unit: ' px' },
  chatOpacity: { label: '背景不透明度', min: 40, max: 100, step: 1, unit: '%' },
  chatFont: { label: '消息字号', min: 12, max: 22, step: 1, unit: ' px' },
}
export const messageLimits = [10, 20, 30, 50, 100]
export const sizeKeys = Object.keys(sizes) as (keyof typeof sizes)[]

export type Speech = Preferences['speech']

// Accept only current settings with the same primitive type as their defaults.
// Restoring nested groups separately keeps obsolete provider credentials out.
function restore<T extends object>(base: T, value: unknown): T {
  const result = { ...base }
  if (!value || typeof value !== 'object') return result
  for (const key of Object.keys(base) as (keyof T)[]) {
    const saved = (value as T)[key]
    if (
      saved !== undefined &&
      typeof saved !== 'object' &&
      typeof saved === typeof base[key] &&
      (typeof saved !== 'number' || Number.isFinite(saved))
    )
      result[key] = saved
  }
  return result
}

export function parsePreferences(raw: string | null): Preferences {
  const saved = JSON.parse(raw ?? '{}') ?? {}
  const p = restore(defaults, saved)
  p.shortcuts = restore(defaults.shortcuts, saved.shortcuts)
  if (!saved.shortcuts && typeof saved.shortcut === 'string') p.shortcuts.chat = saved.shortcut
  const speech = restore(defaults.speech, saved.speech)
  speech.asr = restore(defaults.speech.asr, saved.speech?.asr)
  // Only a previously enabled Sherpa setup can opt in during migration.
  if (saved.speech?.enabled === undefined) speech.enabled = saved.speech?.mode === 'sherpa'
  if (!Object.hasOwn(languages, speech.language)) speech.language = defaults.speech.language
  if (speech.device !== 'cpu' && speech.device !== 'cuda') speech.device = 'auto'
  p.speech = speech
  if (!['system', 'light', 'dark'].includes(p.theme)) p.theme = defaults.theme
  if (p.sendKey !== 'ctrl') p.sendKey = defaults.sendKey
  if (!['main', 'dark', 'light', 'system'].includes(p.chatTheme)) p.chatTheme = defaults.chatTheme
  if (!messageLimits.includes(p.messageLimit)) p.messageLimit = defaults.messageLimit
  if (!['auto', 'pet', 'count'].includes(p.decisionReminder))
    p.decisionReminder = defaults.decisionReminder
  if (!Object.hasOwn(bubbleModes, p.bubbleMode)) p.bubbleMode = defaults.bubbleMode
  if (!['chat', 'light', 'dark'].includes(p.bubbleTheme)) p.bubbleTheme = defaults.bubbleTheme
  if (![1, 2, 3].includes(p.bubbleLines)) p.bubbleLines = defaults.bubbleLines
  p.bubbleWidth = Math.min(320, Math.max(160, Math.round(p.bubbleWidth)))
  for (const k of sizeKeys) {
    const { min, max } = sizes[k]
    p[k] = Math.min(max, Math.max(min, p[k]))
  }
  return p
}

export function loadPreferences() {
  try {
    return parsePreferences(localStorage.getItem(preferencesKey))
  } catch {
    return defaults
  }
}
