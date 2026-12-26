import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { currentMonitor, getCurrentWindow } from '@tauri-apps/api/window'
import { MessageSquare, Shuffle, X, PenLine, Mic, Square } from 'lucide-react'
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
import { imageFor, usePictures } from './personal'
import { PoseArtwork, useAppearance } from './Companion'
import type { Style } from '../artwork/frame'

import type { Conversation } from './conversation'
import { applyTheme, type Preferences } from './Preferences'
import type { Dictation } from './voice'

const win = getCurrentWindow()
type Edit = {
  kind: 'draft' | 'send' | 'close' | 'mic' | 'cancelVoice'
  owner: string
  serial: number
  text: string
  target: string
}
type Action = 'ready' | 'hide' | 'open' | 'quick' | Edit
type Quick = {
  owner: string
  serial: number
  text: string
  session: string
  target: string
  action: string
  pending: number
  error: string
  voice: Dictation['stage']
}
type View = {
  id: string
  style: Style
  status: Status
  shuffle: boolean
  scale: number
  theme: string
  pending: number
  version?: string
  quick?: Quick
}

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

// Only send the current draft while the user has explicitly opened the small editor.
export function useDesktopAssistant(
  chat: Conversation | undefined,
  prefs: Preferences,
  voice: Dictation,
  onError: (msg: string) => void,
  openMain: () => void,
) {
  const { portrait, style, floating, shuffle, hide, personal, version: pictureVersion } = useAppearance()
  const status = useStatus(chat?.session.connected ? chat.id : '')
  const [listening, setListening] = useState(false)
  const [editor, setEditor] = useState<{ chat: Conversation; owner: string } | null>(null)
  const serial = useRef(0)
  const visible = floating && !(prefs.avoid && chat?.session.computer_use?.access.observe && !!chat.run)
  const quick = !!(editor && editor.chat === chat && visible)
  const releaseQuick = () => setEditor(null)
  useEffect(() => {
    if (!quick && editor) setEditor(null)
  }, [quick, editor])
  const publish = useEffectEvent(() => {
    const view: View | null = visible
      ? {
          id: portrait.id,
          style,
          shuffle,
          status,
          version: personal ? pictureVersion : '',
          scale: prefs.scale / 100,
          theme: prefs.theme,
          pending: chat?.pending ?? 0,
          quick:
            quick && editor && chat
              ? {
                  owner: editor.owner,
                  serial: serial.current,
                  text: chat.mem.draft,
                  session: chat.id,
                  target: chat.target,
                  action: chat.action,
                  pending: chat.pending,
                  error: chat.error,
                  voice: voice.stage,
                }
              : undefined,
        }
      : null
    return win.emitTo('companion', 'companion-view', view)
  })
  const report = useEffectEvent((e: unknown) => onError('悬浮助手操作失败。' + describe(e)))
  const handle = useEffectEvent(async (action: Action) => {
    if (action === 'ready') {
      await publish()
      return
    }
    if (action === 'hide') {
      releaseQuick()
      hide()
      return
    }
    if (action === 'quick' && visible && chat) {
      if (quick) releaseQuick()
      else {
        serial.current = 0
        setEditor({ chat, owner: crypto.randomUUID() })
      }
      return
    }
    if (action === 'open' || action === 'quick') {
      releaseQuick()
      await win.show()
      await win.unminimize()
      await win.setFocus()
      openMain()
      return
    }
    if (
      typeof action !== 'object' ||
      !action ||
      !quick ||
      !editor ||
      editor.owner !== action.owner ||
      !chat ||
      action.serial <= serial.current ||
      typeof action.text !== 'string'
    )
      return
    serial.current = action.serial
    chat.setDraft(action.text)
    if (action.kind === 'close') releaseQuick()
    if (action.kind === 'send' && voice.stage === 'idle') chat.submit(action.text, action.target)
    if (action.kind === 'mic') {
      if (prefs.speech.mode === 'off') {
        await win.show()
        await win.unminimize()
        await win.setFocus()
        releaseQuick()
      }
      voice.toggle(chat)
    }
    if (action.kind === 'cancelVoice') voice.cancel()
    await publish()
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
    invoke('set_companion_window', { visible })
      .then(() => {
        if (!stale) return publish()
      })
      .catch(report)
    return () => {
      stale = true
    }
  }, [listening, visible])
  const version = chat?.snapshot()
  useEffect(() => {
    if (visible && listening) void publish().catch(report)
  }, [
    portrait,
    style,
    shuffle,
    status,
    visible,
    listening,
    editor,
    version,
    chat,
    prefs,
    voice.stage,
    personal,
    pictureVersion,
  ])
  return { quick, releaseQuick }
}

const request = (action: Action) => win.emitTo('main', 'companion-action', action)

function QuickComposer({ q }: { q: Quick }) {
  const [text, setText] = useState(q.text)
  const sent = useRef(0)
  const [sending, setSending] = useState(false)
  const field = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (q.serial >= sent.current) {
      setText(q.text)
      setSending(false)
    }
  }, [q.text, q.serial])
  useEffect(() => {
    field.current?.focus()
  }, [])
  const command = (kind: Edit['kind'], value = text) => {
    if (kind === 'send') setSending(true)
    void request({ kind, owner: q.owner, serial: ++sent.current, target: q.target, text: value }).catch(
      () => setSending(false),
    )
  }
  const blocked = !text.trim() || sending || q.action === 'blocked' || q.voice !== 'idle'
  return (
    <section className="quick-card">
      <div className="row">
        <strong className="ellipsis">{q.session}</strong>
        <div className="grow" />
        {q.pending > 0 && <small>待合入 {q.pending}</small>}
        <button className="icon" title="收起" onClick={() => command('close')}>
          <X />
        </button>
      </div>
      <textarea
        ref={field}
        aria-label="快捷消息"
        rows={3}
        value={text}
        readOnly={sending}
        placeholder={q.action === 'steer' ? '补充当前任务…' : '输入消息…'}
        onChange={(e) => {
          setText(e.target.value)
          command('draft', e.target.value)
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return
          if (e.key === 'Escape') {
            e.preventDefault()
            command('close')
          }
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            if (!blocked) command('send')
          }
        }}
      />
      <div className="row">
        <button
          className="icon"
          title="语音输入"
          disabled={['requesting', 'transcribing'].includes(q.voice)}
          onClick={() => command('mic')}
        >
          {q.voice === 'recording' ? <Square /> : <Mic />}
        </button>
        {q.voice !== 'idle' && (
          <button className="link" onClick={() => command('cancelVoice')}>
            取消听写
          </button>
        )}
        <small className="ellipsis" title={q.error}>
          {q.error ||
            (q.voice === 'recording'
              ? '录音中'
              : q.voice === 'transcribing'
                ? '转写中…'
                : q.action === 'blocked'
                  ? '暂不能发送'
                  : q.action === 'steer'
                    ? 'Enter 追加'
                    : 'Enter 发送')}
        </small>
        <div className="grow" />
        <button className="primary" disabled={blocked} onClick={() => command('send')}>
          {q.action === 'steer' ? '追加' : '发送'}
        </button>
      </div>
    </section>
  )
}

export function Floating() {
  const [view, setView] = useState<View | null>(null)
  useEffect(() => {
    const binding = win.listen<View | null>('companion-view', (e) => setView(e.payload))
    void binding.then(() => request('ready'))
    return () => {
      void binding.then((off) => off())
    }
  }, [])
  const expanded = !!view?.quick
  const scale = view?.scale
  useEffect(() => {
    if (!view) return
    applyTheme(view.theme ?? 'system')
    void invoke('quick_window', { expand: expanded, scale: scale ?? 1 })
  }, [expanded, scale, view?.theme])
  return view && <FloatingPortrait key={view.id + view.style} {...view} />
}

function FloatingPortrait({ id, style, status, shuffle, quick, pending, version }: View) {
  const portrait = portraits.find((p) => p.id === id) ?? portraits[0]
  const [idle, setIdle] = useState<IdlePose>('idle')
  const [faceRight, setFaceRight] = useState(false)
  const pose = poseFor(status, idle)
  const pictures = usePictures(version ?? '')
  const custom = version && imageFor(pictures, pose)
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
    const sheet = new Image()
    sheet.src = portrait.poses[style]
    void sheet.decode().catch(() => {})
  }, [portrait, style])
  useEffect(() => {
    if (status !== 'idle' || !shuffle) return
    const timer = window.setTimeout(() => setIdle(nextIdle(idle)), idleDelay(idle))
    return () => clearTimeout(timer)
  }, [idle, status, shuffle])
  useEffect(() => {
    if (status !== 'idle' || !shuffle) setIdle('idle')
  }, [status, shuffle])
  const label = activityLabels[status] + (pending ? ' · 待合入 ' + pending : '')
  return (
    <main
      className={'floating' + (quick ? ' expanded' : '')}
      data-status={status}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="pet-caption" role="status">
        {label}
      </div>
      <div className="pet-controls">
        <button title="快捷输入" onClick={() => void request('quick')}>
          <PenLine />
        </button>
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
        {custom ? (
          <img className="portrait personal-portrait" src={custom} alt="本机形象" draggable={false} />
        ) : (
          <PoseArtwork portrait={portrait} style={style} pose={pose} />
        )}
      </div>
      {quick && <QuickComposer key={quick.owner} q={quick} />}
    </main>
  )
}
