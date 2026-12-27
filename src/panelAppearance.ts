import { useEffectEvent, useLayoutEffect, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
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
  }
}
export type PanelAppearance = ReturnType<typeof panelAppearance>

export function usePanelAppearance(skin?: PanelAppearance) {
  const { theme, opacity = 86, font = 14 } = skin ?? {}
  useLayoutEffect(() => {
    const root = document.documentElement
    root.style.setProperty('--panel-alpha', String(opacity / 100))
    root.style.setProperty('--message-size', font + 'px')
    applyTheme(theme ?? 'dark')
  }, [theme, opacity, font])
}

// Revoke native input immediately from the main window. The panel may be
// suspended, or still awaiting its monitor geometry when it is dismissed.
export function usePanelVisibility(
  panel: 'conversation' | 'decision',
  open: boolean,
  fail: (error: string) => void,
) {
  const [generation, setGeneration] = useState(0)
  const report = useEffectEvent((error: unknown) => fail('悬浮窗口状态更新失败。' + String(error)))
  useLayoutEffect(() => {
    let current = true
    if (!open) setGeneration(0)
    void invoke<number>('panel_visibility', { panel, open })
      .then((id) => {
        if (current && open) setGeneration(id)
      })
      .catch((e) => {
        if (current) report(e)
      })
    return () => {
      current = false
    }
  }, [open, panel])
  return open ? generation : 0
}
