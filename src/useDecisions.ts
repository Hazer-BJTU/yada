import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { availableMonitors, getCurrentWindow } from '@tauri-apps/api/window'
import {
  chatLayout,
  clearDecisionPosition,
  decisionLayout,
  portraitLayout,
  readPosition,
  rememberPosition,
  type Rect,
  type Screen,
  type Side,
} from './windowLayout'
import type { DecisionSize, DecisionView, PopupView } from './decisions'
import { usePanelVisibility } from './panelAppearance'
import { useAppearance } from './Companion'
import type { Preferences } from './settings'

const win = getCurrentWindow()

// The main window owns presentation and placement. The second WebView receives
// only pending decisions and their geometry, never the Hub connection or token.
export function useDecisions(
  data: DecisionView,
  prefs: Preferences,
  opened: boolean,
  pet: boolean,
  suspended: boolean,
  showInline: () => void,
  fail: (text: string) => void,
) {
  const { resetPositions: reset, decisionReminder: reminder } = prefs
  const { style } = useAppearance()
  const [override, setOverride] = useState<{ owner: string; show: boolean; keys: string[] }>()
  const [screens, setScreens] = useState<Screen[]>([])
  const [anchor, setAnchor] = useState<Rect>()
  const [height, setHeight] = useState(250)
  const [layout, refresh] = useState(0)
  const [side, prefer] = useState<Side>()
  const [fallback, forceFallback] = useState(false)
  const keys = data.items.map((i) => i.key)
  const pending = keys.length > 0
  const changed = override?.owner !== data.owner || keys.some((key) => !override.keys.includes(key))
  const visible =
    pending && ((override?.owner === data.owner && override.show) || (reminder === 'auto' && changed))
  const owner = data.owner
  function open() {
    forceFallback(false)
    setOverride({ owner, show: true, keys })
  }
  function close() {
    setOverride({ owner, show: false, keys })
  }
  useEffect(() => {
    if (!pending) {
      setOverride(undefined)
      forceFallback(false)
    }
  }, [pending])
  useEffect(() => {
    setOverride(undefined)
  }, [reminder])
  useEffect(() => {
    setAnchor(undefined)
    prefer(undefined)
  }, [reset, opened, prefs.chatWidth, prefs.chatHeight])
  const portrait =
    pet && screens.length
      ? portraitLayout(screens, readPosition('portrait', reset), prefs.scale, style.bodyHeight).bounds
      : undefined
  const chat =
    opened && screens.length
      ? (anchor ??
        chatLayout(
          screens,
          readPosition('conversation', reset),
          portrait,
          prefs.chatWidth,
          prefs.chatHeight,
        ))
      : undefined
  const free = readPosition('decision', reset)
  const placement =
    visible && screens.length ? decisionLayout(screens, chat, portrait, free, height, side) : undefined
  const inline = visible && opened && (fallback || (screens.length > 0 && !placement))
  const separate = visible && !suspended && !fallback && !!placement
  const generation = usePanelVisibility('decision', separate, fail, suspended)
  const measure = useEffectEvent((size: DecisionSize) => {
    if (!generation || size.generation !== generation || !placement) return
    if (Math.abs(size.width - placement.bounds.width) > 1 || !Number.isFinite(size.height)) return
    const next = Math.max(190, Math.min(480, Math.ceil(size.height)))
    setHeight((old) => (Math.abs(old - next) > 1 ? next : old))
  })
  const started = useRef(false)
  const count = useRef(0)
  const post = useEffectEvent(() => {
    const popup: PopupView | null =
      generation && placement ? { generation, data, bounds: placement.bounds, free: !!free } : null
    return win.emitTo('decision', 'decision-view', {
      source: performance.timeOrigin,
      revision: ++count.current,
      popup,
    })
  })
  function recover() {
    if (!visible) return
    forceFallback(true)
    if (!opened) showInline()
  }
  const error = useEffectEvent((e: unknown) => {
    recover()
    fail('审批窗口无法显示。' + String(e))
  })
  const dock = useEffectEvent((moved?: Rect) => {
    const snap =
      moved && screens.length
        ? decisionLayout(screens, chat, portrait, undefined, height, undefined, moved)
        : undefined
    if (!moved || snap) {
      clearDecisionPosition()
      prefer(snap && snap.side !== 'free' ? snap.side : undefined)
    } else rememberPosition('decision', moved, reset)
    refresh((n) => n + 1)
  })
  const reload = useEffectEvent(() => {
    void availableMonitors().then(setScreens).catch(error)
  })
  useEffect(() => {
    if (visible) reload()
  }, [visible, opened, reset])
  useEffect(() => {
    const handlers = [
      win.listen<Rect>('chat-bounds', (e) => {
        setAnchor(e.payload)
      }),
      win.listen('portrait-moved', () => refresh((n) => n + 1)),
      win.listen('decision-ready', () => void post().catch(error)),
      win.listen<DecisionSize>('decision-height', (e) => measure(e.payload)),
      win.listen('decision-dock', () => dock()),
      win.listen('decision-screen', () => reload()),
      win.listen<[number, number, number, number]>(
        'decision-dragged',
        ({ payload: [x, y, width, height] }) => {
          dock({ x, y, width, height })
          reload()
        },
      ),
    ]
    return () => {
      for (const handler of handlers) void handler.then((off) => off())
    }
  }, [])
  useEffect(() => {
    if (!separate) {
      if (!started.current) return
      void post().catch(error)
      const timer = window.setTimeout(() => {
        started.current = false
        void invoke('decision_window', { create: false }).catch(error)
      }, 120000)
      return () => clearTimeout(timer)
    }
    started.current = true
    void invoke('decision_window', { create: true })
      .then(() => post())
      .catch(error)
  }, [separate])
  const rect = placement?.bounds
  useEffect(() => {
    if (separate && started.current) void post().catch(error)
  }, [data, generation, rect?.x, rect?.y, rect?.width, rect?.height, layout])
  return {
    inline: inline ? data : undefined,
    open,
    close,
    recover,
    chatBounds: chat,
    decisionBounds: separate ? rect : undefined,
  }
}
