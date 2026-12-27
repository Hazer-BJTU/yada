import { useLayoutEffect } from 'react'
import type { Preferences } from './settings'

export function applyTheme(value: string) {
  document.documentElement.dataset.theme = value
  document.documentElement.dataset.mode =
    value === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : value
}

export function panelAppearance(p: Preferences) {
  return {
    theme: p.chatTheme === 'main' ? p.theme : p.chatTheme,
    opacity: p.chatOpacity,
    font: p.chatFont,
    motion: p.messageMotion,
  }
}
export type PanelAppearance = ReturnType<typeof panelAppearance>

export function usePanelAppearance(skin?: PanelAppearance) {
  const { theme, opacity = 86, font = 14, motion = true } = skin ?? {}
  useLayoutEffect(() => {
    const root = document.documentElement
    root.style.setProperty('--panel-alpha', String(opacity / 100))
    root.style.setProperty('--message-size', font + 'px')
    root.dataset.motion = motion ? 'on' : 'off'
    applyTheme(theme ?? 'dark')
  }, [theme, opacity, font, motion])
}
