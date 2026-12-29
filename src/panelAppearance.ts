import { useCallback, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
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
  suspended: boolean,
) {
  const [generation, setGeneration] = useState(0)
  const report = useEffectEvent((error: unknown) => fail('悬浮窗口状态更新失败。' + String(error)))
  useLayoutEffect(() => {
    let current = true
    if (!open) setGeneration(0)
    const animate = !suspended && !matchMedia('(prefers-reduced-motion: reduce)').matches
    void invoke<number>('panel_visibility', { panel, open, animate })
      .then((id) => {
        if (current && open) setGeneration(id)
      })
      .catch((e) => {
        if (current) report(e)
      })
    return () => {
      current = false
    }
  }, [open, panel, suspended])
  return open ? generation : 0
}

type Stamp = { source: number; revision: number }

// Keep the last rendered content while the native window is click-through.
// Geometry and content updates within one opening must not restart the motion.
export function usePanelFrame<T extends { generation: number }>() {
  type Frame = Stamp & { content?: T; open: boolean; shown: boolean }
  const [frame, setFrame] = useState<Frame>()
  const ref = useRef<HTMLDivElement>(null)
  const receive = useCallback(({ source, revision }: Stamp, content?: T | null) => {
    setFrame((old) => {
      if (old && (old.source > source || (old.source === source && old.revision >= revision)))
        return old
      const open = !!content?.generation
      return {
        source,
        revision,
        open,
        content: open ? content : old?.content,
        shown: open && !!old?.shown && old.content?.generation === content.generation,
      }
    })
  }, [])
  const reveal = useCallback((generation: number) => {
    setFrame((old) =>
      old?.open && old.content?.generation === generation && !old.shown
        ? { ...old, shown: true }
        : old,
    )
  }, [])
  const id = frame?.content?.generation
  const generation = frame?.open ? id : undefined
  useLayoutEffect(() => {
    if (!id || generation) return
    let current = true
    // Only the surface transitions count, never a child message animation.
    const animations = ref.current?.getAnimations() ?? []
    void Promise.allSettled(animations.map((animation) => animation.finished)).then(() => {
      if (!current) return
      void invoke('panel_hidden', { generation: id }).catch(() => {
        // The native timeout also hides this generation if the WebView stalls.
      })
      setFrame((old) =>
        old && !old.open && old.content?.generation === id ? { ...old, content: undefined } : old,
      )
    })
    return () => {
      current = false
    }
  }, [id, generation])
  return {
    receive,
    reveal,
    generation,
    content: frame?.content,
    surface: {
      ref,
      className: 'panel-surface',
      'data-shown': !!frame?.shown,
      inert: !generation,
    },
  }
}
