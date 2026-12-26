import { useEffect, useEffectEvent, useLayoutEffect, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { currentMonitor, getCurrentWindow } from '@tauri-apps/api/window'
import { MessageSquare, Shuffle, X } from 'lucide-react'
import { portraits } from '@artwork'
import { describe, feed } from './api'
import type { Frame } from './api'
import {
  activityLabels,
  advance,
  idleDelay,
  nextIdle,
  poseFor,
  poseLabels,
  resting,
  statusOf,
} from './activity'
import type { IdlePose, Status } from './activity'
import { PoseArtwork, useAppearance } from './Companion'
import type { Style } from './Companion'

const win = getCurrentWindow()
type Action = 'ready' | 'hide' | 'open'
type View = { id: string; style: Style; status: Status; shuffle: boolean }

function useStatus(session: string) {
  const [activity, setActivity] = useState(resting)
  useLayoutEffect(() => {
    setActivity(resting)
    if (!session) return
    const receive = (event: Event) => {
      const frame = (event as CustomEvent<Frame>).detail
      setActivity((old) => advance(old, session, frame))
    }
    feed.addEventListener('frame', receive)
    return () => feed.removeEventListener('frame', receive)
  }, [session])
  const status = statusOf(activity)
  useEffect(() => {
    if (!['done', 'failed', 'cancelled'].includes(status)) return
    const timeout = window.setTimeout(
      () => setActivity((old) => (old === activity ? resting : old)),
      3200,
    )
    return () => clearTimeout(timeout)
  }, [activity, status])
  return status
}

// The floating WebView only receives display options and a status code.
export function useDesktopAssistant(session: string, onError: (message: string) => void) {
  const { portrait, style, floating, shuffle, hide } = useAppearance()
  const status = useStatus(session)
  const [listening, setListening] = useState(false)
  const publish = useEffectEvent(() => {
    const view: View | null = floating ? { id: portrait.id, style, shuffle, status } : null
    return win.emitTo('companion', 'companion-view', view)
  })
  const report = useEffectEvent((error: unknown) => onError('悬浮助手操作失败。' + describe(error)))
  const handle = useEffectEvent(async (action: Action) => {
    if (action === 'ready') await publish()
    if (action === 'hide') hide()
    if (action === 'open') {
      await win.unminimize()
      await win.setFocus()
    }
  })
  useEffect(() => {
    const binding = win.listen<Action>('companion-action', (e) => {
      void handle(e.payload).catch(report)
    })
    binding.then(() => setListening(true)).catch(report)
    return () => {
      void binding.then((off) => off()).catch(() => {})
    }
  }, [])
  useEffect(() => {
    if (!listening) return
    let stale = false
    invoke('set_companion_window', { visible: floating })
      .then(() => {
        if (!stale) return publish()
      })
      .catch(report)
    return () => {
      stale = true
    }
  }, [listening, floating])
  useEffect(() => {
    if (floating && listening) void publish().catch(report)
  }, [portrait, style, shuffle, status, floating, listening])
}

const request = (action: Action) => win.emitTo('main', 'companion-action', action)

export function Floating() {
  const [view, setView] = useState<View | null>(null)
  useEffect(() => {
    const binding = win.listen<View | null>('companion-view', (e) => setView(e.payload))
    void binding.then(() => request('ready'))
    return () => {
      void binding.then((off) => off())
    }
  }, [])
  return view && <FloatingPortrait key={view.id + view.style} {...view} />
}

function FloatingPortrait({ id, style, status, shuffle }: View) {
  const portrait = portraits.find((p) => p.id === id) ?? portraits[0]
  const [idle, setIdle] = useState<IdlePose>('idle')
  const [faceRight, setFaceRight] = useState(false)
  const pose = poseFor(status, idle)
  useEffect(() => {
    // Compare physical coordinates on the current monitor after a drag settles.
    let revision = 0
    let timer: number
    function update() {
      const request = ++revision
      clearTimeout(timer)
      timer = window.setTimeout(async () => {
        try {
          const [monitor, origin, size] = await Promise.all([
            currentMonitor(),
            win.outerPosition(),
            win.outerSize(),
          ])
          if (monitor && request === revision) {
            const { position, size: area } = monitor.workArea
            setFaceRight(origin.x + size.width / 2 < position.x + area.width / 2)
          }
        } catch {
          // Keep the last direction if a monitor disappears during a drag.
        }
      }, 80)
    }
    const binding = win.onMoved(update)
    update()
    return () => {
      revision++
      clearTimeout(timer)
      void binding.then((off) => off())
    }
  }, [])
  useEffect(() => {
    for (const src of [portrait.poses[style].src, portrait.working.src]) {
      const sheet = new Image()
      sheet.src = src
      void sheet.decode().catch(() => {})
    }
  }, [portrait, style])
  useEffect(() => {
    if (status !== 'idle' || !shuffle) return
    const timer = window.setTimeout(() => setIdle(nextIdle(idle)), idleDelay(idle))
    return () => clearTimeout(timer)
  }, [idle, status, shuffle])
  useEffect(() => {
    if (status !== 'idle' || !shuffle) setIdle('idle')
  }, [status, shuffle])
  const label = activityLabels[status]
  return (
    <main className="floating" data-status={status} onContextMenu={(e) => e.preventDefault()}>
      <div className="pet-caption" role="status">
        {label}
      </div>
      <div className="pet-controls">
        <button title="打开主窗口" onClick={() => void request('open')}>
          <MessageSquare />
        </button>
        {status === 'idle' && (
          <button title="换个姿势" onClick={() => setIdle(nextIdle(idle))}>
            <Shuffle />
          </button>
        )}
        <button title="隐藏悬浮助手" onClick={() => void request('hide')}>
          <X />
        </button>
      </div>
      <div
        className="pet-drag"
        data-facing={pose === 'working' && faceRight ? 'right' : undefined}
        role="img"
        aria-label={portrait.name + ' · ' + (label || poseLabels[pose])}
        onMouseDown={(e) => {
          if (e.button === 0) void win.startDragging()
        }}
      >
        <PoseArtwork portrait={portrait} style={style} pose={pose} />
      </div>
    </main>
  )
}
