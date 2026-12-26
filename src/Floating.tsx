import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { currentMonitor, getCurrentWindow } from '@tauri-apps/api/window'
import { MessageSquare, Shuffle, X, Settings2, ChevronDown } from 'lucide-react'
import { portraits } from '@artwork'
import { describe, feed } from './api'
import { Chat } from './Chat'
import {
  chatSnapshot,
  childSessions,
  handleChat,
  type ChatSnapshot,
  type ChatEvent,
} from './companionChat'
import type { Frame, Session } from './api'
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
type Action =
  | 'ready'
  | 'hide'
  | 'open'
  | 'close'
  | 'toggle_chat'
  | 'voice_toggle'
  | 'voice_down'
  | 'voice_up'
  | 'voice_cancel'
  | ChatEvent
type View = {
  source: number
  focus: number
  revision: number
  chatWidth: number
  chatHeight: number
  id: string
  style: Style
  status: Status
  shuffle: boolean
  scale: number
  theme: string
  sendKey: string
  autoSend: boolean
  pending: number
  version?: string
  chat?: ChatSnapshot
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

// The open/closed state belongs to the window, independent of Worker instances.
export function useDesktopAssistant(
  chat: Conversation | undefined,
  sessions: Session[],
  choices: string[],
  prefs: Preferences,
  voice: Dictation,
  onError: (msg: string) => void,
  openMain: () => void,
  select: (id: string) => void,
  settingsOpen: boolean,
) {
  const {
    portrait,
    style,
    floating,
    shuffle,
    setFloating,
    personal,
    version: pictureVersion,
  } = useAppearance()
  const phase = useStatus(chat?.session.connected ? chat.id : '')
  const childWaiting = chat && childSessions(sessions, chat.id).some((c) => c.confirmations?.length)
  const status = childWaiting ? 'waiting' : phase
  const [listening, setListening] = useState(false)
  const [expanded, expand] = useState(false)
  const [focus, setFocus] = useState(0)
  const editor = useMemo(() => ({ owner: crypto.randomUUID(), serial: 0 }), [chat?.mem])
  const version = chat?.snapshot()
  const revision = useRef(0)
  const avoiding =
    !expanded &&
    chat?.run &&
    prefs.avoid &&
    chat.session.computer_use?.access.observe &&
    !chat.prompts.length &&
    !chat.questions.length &&
    !childWaiting
  const visible = floating && !avoiding
  const opened = !!(expanded && floating && chat)
  function showChat() {
    if (!floating) setFloating(true)
    expand(true)
    setFocus((f) => f + 1)
  }
  useEffect(() => {
    if (!floating) expand(false)
    if (!opened || !visible) voice.cancel()
  }, [floating, opened, visible])
  const publish = useEffectEvent(() => {
    const view: View = {
      source: performance.timeOrigin,
      revision: ++revision.current,
      id: portrait.id,
      style,
      shuffle,
      status,
      focus,
      version: personal ? pictureVersion : '',
      scale: prefs.scale,
      chatWidth: prefs.chatWidth,
      chatHeight: prefs.chatHeight,
      theme: prefs.theme,
      sendKey: prefs.sendKey,
      autoSend: prefs.speech.autoSend && prefs.speech.mode !== 'off',
      pending: chat?.pending ?? 0,
      chat: opened && chat ? chatSnapshot(chat, editor, sessions, choices, voice.stage) : undefined,
    }
    return win.emitTo('companion', 'companion-view', view)
  })
  const report = useEffectEvent((e: unknown) => onError('悬浮助手操作失败。' + describe(e)))
  const handle = useEffectEvent(async (action: Action) => {
    if (action === 'ready') {
      if (visible) await publish()
      return
    }
    if (action === 'hide') {
      setFloating(false)
      return
    }
    if (action === 'close') {
      expand(false)
      return
    }
    if (action === 'voice_cancel') return voice.cancel()
    if (action === 'voice_up') return voice.release()
    if (
      settingsOpen &&
      (action === 'voice_toggle' || action === 'voice_down' || action === 'toggle_chat')
    )
      return
    if (action === 'voice_toggle' || action === 'voice_down') {
      if (!chat || prefs.speech.mode === 'off') return revealMain()
      if (voice.stage === 'idle' && !opened) showChat()
      voice.toggle(chat, action === 'voice_down')
      return
    }
    if (action === 'toggle_chat' && chat) {
      if (opened && visible) expand(false)
      else showChat()
      return
    }
    if (action === 'open' || action === 'toggle_chat') {
      openMain()
      await revealMain()
      return
    }
    if (!action || typeof action !== 'object' || !opened || !chat || action.owner !== editor.owner) return
    if (action.command.kind === 'mic' && prefs.speech.mode === 'off') await revealMain()
    handleChat(chat, editor, sessions, action, voice, (id) => {
      if (choices.includes(id)) select(id)
    })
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
        if (!stale && (visible || !floating)) return publish()
      })
      .catch(report)
    return () => {
      stale = true
    }
  }, [listening, visible])
  const choiceKey = JSON.stringify(choices)
  useEffect(() => {
    if (visible && listening) void publish().catch(report)
  }, [
    portrait,
    style,
    shuffle,
    status,
    visible,
    listening,
    opened,
    version,
    chat,
    sessions,
    choiceKey,
    prefs,
    voice.stage,
    personal,
    pictureVersion,
    focus,
  ])
  return { showChat, closeChat: () => expand(false) }
}

async function revealMain() {
  await win.show()
  await win.unminimize()
  await win.setFocus()
}

const request = (action: Action) => win.emitTo('main', 'companion-action', action)
type Rect = { x: number; y: number; width: number; height: number }
type Layout = { dpi: number; pet: Rect; chat: Rect | null }

function box(rect: Rect, dpi: number) {
  return { left: rect.x / dpi, top: rect.y / dpi, width: rect.width / dpi, height: rect.height / dpi }
}

export function Floating() {
  const [view, setView] = useState<View>()
  const [layout, setLayout] = useState<Layout>()
  const [monitor, redraw] = useState(0)
  const [error, fail] = useState('')
  const lastFocus = useRef(0)
  useEffect(() => {
    const binding = win.listen<View>('companion-view', ({ payload }) => {
      // A reloaded controller begins a new revision sequence.
      setView((prev) =>
        prev &&
        (prev.source > payload.source ||
          (prev.source === payload.source && prev.revision >= payload.revision))
          ? prev
          : payload,
      )
    })
    const dpi = win.listen('companion-dpi', () => redraw((n) => n + 1))
    void binding.then(() => request('ready'))
    return () => {
      void binding.then((off) => off())
      void dpi.then((off) => off())
    }
  }, [])
  const expanded = !!view?.chat
  const { scale, chatWidth, chatHeight, theme, focus } = view ?? {}
  useEffect(() => {
    if (theme) applyTheme(theme)
  }, [theme])
  // No transcript, typing, voice, theme or session state can trigger a resize.
  useLayoutEffect(() => {
    if (scale === undefined || focus === undefined) return
    let stale = false
    const sizing = { expanded, scale, chatWidth, chatHeight }
    void invoke<Layout>('arrange_companion', { sizing, focus: expanded && lastFocus.current !== focus })
      .then((next) => {
        if (!stale) {
          if (expanded) lastFocus.current = focus
          setLayout(next)
          fail('')
        }
      })
      .catch((e) => {
        if (!stale) fail(describe(e))
      })
    return () => {
      stale = true
    }
  }, [expanded, scale, chatWidth, chatHeight, focus, monitor])
  if (error) return <button onClick={() => redraw((n) => n + 1)}>重试 · {error}</button>
  if (!view || !layout) return null
  const chat = view.chat
  return (
    <main className="desktop" data-status={view.status}>
      <div className="pet-slot" style={box(layout.pet, layout.dpi)}>
        <FloatingPortrait key={view.id + view.style} {...view} pet={layout.pet} />
      </div>
      {chat && layout.chat && (
        <div className="chat-slot" style={box(layout.chat, layout.dpi)}>
          <Chat
            key={chat.owner}
            view={chat}
            focus={view.focus}
            ctrlEnter={view.sendKey === 'ctrl'}
            autoSend={view.autoSend}
            dispatch={(command) => request({ owner: chat.owner, target: chat.target, command })}
            close={() => void request('close')}
            manage={() => void request('open')}
            drag={() => void win.startDragging()}
          />
        </div>
      )}
    </main>
  )
}

function FloatingPortrait({
  id,
  style,
  status,
  shuffle,
  chat,
  pending,
  version,
  pet,
}: View & { pet: Rect }) {
  const portrait = portraits.find((p) => p.id === id) ?? portraits[0]
  const [idle, setIdle] = useState<IdlePose>('idle')
  const [faceRight, setFaceRight] = useState(false)
  const targetPose = poseFor(status, idle)
  const [pose, showPose] = useState(targetPose)
  useEffect(() => {
    if (pose === targetPose) return
    // Skip fleeting intermediate frames between tool calls, prompts and receipts.
    const timer = window.setTimeout(() => showPose(targetPose), targetPose === 'waiting' ? 0 : 85)
    return () => clearTimeout(timer)
  }, [pose, targetPose])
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
          const [monitor, origin] = await Promise.all([currentMonitor(), win.outerPosition()])
          if (monitor && request === revision) {
            const { position, size: area } = monitor.workArea
            setFaceRight(origin.x + pet.x + pet.width / 2 < position.x + area.width / 2)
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
  }, [pet.x, pet.width])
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
    <div className="floating" onContextMenu={(e) => e.preventDefault()}>
      <div className="pet-caption" role="status">
        {label}
      </div>
      <div className="pet-controls">
        <button title={chat ? '收起对话' : '打开对话'} onClick={() => void request('toggle_chat')}>
          {chat ? <ChevronDown /> : <MessageSquare />}
        </button>
        <button title="会话管理" onClick={() => void request('open')}>
          <Settings2 />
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
          <PersonalPose source={custom} />
        ) : (
          <PoseArtwork portrait={portrait} style={style} pose={pose} persistent />
        )}
      </div>
    </div>
  )
}

function PersonalPose({ source }: { source: string }) {
  const [shown, setShown] = useState(source)
  useEffect(() => {
    if (source === shown) return
    let active = true
    const next = new Image()
    next.src = source
    void next
      .decode()
      .then(() => {
        if (active) setShown(source)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [source, shown])
  return <img className="portrait personal-portrait" src={shown} alt="本机形象" draggable={false} />
}
