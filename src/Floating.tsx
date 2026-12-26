import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { availableMonitors, getCurrentWindow } from '@tauri-apps/api/window'
import { chatLayout, portraitLayout, readPosition, rememberPosition, type Screen } from './windowLayout'
import { usePortrait } from './portrait'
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
import { advance, resting, statusOf } from './activity'
import { useAppearance } from './Companion'
import type { Conversation } from './conversation'
import { applyTheme, type Preferences } from './Preferences'
import type { Dictation } from './voice'

const win = getCurrentWindow()
type Action =
  | 'ready'
  | 'hide'
  | 'toggle_pet'
  | 'shuffle'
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
  initialPortraitScale?: number
  resetPositions: number
  opened: boolean
  owner?: string
  theme: string
  sendKey: string
  autoSend: boolean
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
  const { floating, setFloating } = useAppearance()
  const phase = useStatus(chat?.session.connected ? chat.id : '')
  const childWaiting = chat && childSessions(sessions, chat.id).some((c) => c.confirmations?.length)
  const status = childWaiting ? 'waiting' : phase
  const [listening, setListening] = useState(false)
  const [expanded, expand] = useState(false)
  const [focus, setFocus] = useState(0)
  const editor = useMemo(() => ({ owner: crypto.randomUUID(), serial: 0 }), [chat?.mem])
  const version = chat?.snapshot()
  const revision = useRef(0)
  const avoiding = !!(
    prefs.avoid &&
    chat?.run &&
    chat.session.computer_use?.access.observe &&
    !chat.prompts.length &&
    !chat.questions.length &&
    !childWaiting &&
    chat.mem.tools.some(
      (t) =>
        t.id.startsWith(chat.run + '/') &&
        t.result === undefined &&
        ['computer_observe', 'computer_act'].includes(t.name),
    )
  )
  const shufflePose = usePortrait(status, chat?.pending ?? 0, avoiding, prefs, onError)
  const opened = !!(expanded && chat)
  function showChat() {
    expand(true)
    setFocus((f) => f + 1)
  }
  useEffect(() => {
    if (!opened) voice.cancel()
  }, [opened])
  const publish = useEffectEvent(() => {
    const view: View = {
      source: performance.timeOrigin,
      revision: ++revision.current,
      opened,
      owner: chat ? editor.owner : undefined,
      resetPositions: prefs.resetPositions,
      focus,
      chatWidth: prefs.chatWidth,
      chatHeight: prefs.chatHeight,
      initialPortraitScale: floating ? prefs.scale : undefined,
      theme: prefs.theme,
      sendKey: prefs.sendKey,
      autoSend: prefs.speech.autoSend && prefs.speech.mode !== 'off',
      chat: opened && chat ? chatSnapshot(chat, editor, sessions, choices, voice.stage) : undefined,
    }
    return win.emitTo('conversation', 'conversation-view', view)
  })
  const report = useEffectEvent((e: unknown) => onError('悬浮助手操作失败。' + describe(e)))
  const handle = useEffectEvent(async (action: Action) => {
    if (action === 'ready') {
      await publish()
      return
    }
    if (action === 'shuffle') return shufflePose()
    if (action === 'toggle_pet') return setFloating(!floating)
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
      if (opened) expand(false)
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
  const choiceKey = JSON.stringify(choices)
  // Preview updates do not need the history, tool calls or window geometry.
  useEffect(() => {
    if (opened)
      void win
        .emitTo('conversation', 'speech-preview', { owner: editor.owner, text: voice.preview })
        .catch(report)
  }, [opened, editor.owner, voice.preview])
  useEffect(() => {
    if (listening) void publish().catch(report)
  }, [listening, opened, version, chat, sessions, choiceKey, prefs, voice.stage, focus])
  return { showChat, closeChat: () => expand(false) }
}

async function revealMain() {
  await win.show()
  await win.unminimize()
  await win.setFocus()
}

const request = (action: Action) => win.emitTo('main', 'companion-action', action)

export function ConversationWindow() {
  const [view, setView] = useState<View>()
  const [preview, setPreview] = useState<{ owner: string; text: string }>()
  useEffect(() => {
    const binding = win.listen<{ owner: string; text: string }>('speech-preview', ({ payload }) =>
      setPreview(payload),
    )
    return () => {
      void binding.then((off) => off())
    }
  }, [])
  const [error, fail] = useState('')
  const lastFocus = useRef(0)
  const [relayout, update] = useState(0)
  const storedReset = useRef(0)
  useEffect(() => {
    const binding = win.listen<View>('conversation-view', ({ payload }) => {
      setView((prev) => {
        if (
          prev &&
          (prev.source > payload.source ||
            (prev.source === payload.source && prev.revision >= payload.revision))
        )
          return prev
        if (!payload.opened && payload.owner && prev?.owner === payload.owner)
          return { ...payload, chat: prev.chat }
        return payload
      })
    })
    void binding.then(() => request('ready'))
    return () => {
      void binding.then((off) => off())
    }
  }, [])
  const { opened, chatWidth, chatHeight, resetPositions, theme, focus } = view ?? {}
  const initialNeighbor = useEffectEvent((screens: Screen[], reset: number) => {
    if (!view?.initialPortraitScale) return
    return (
      readPosition('portrait', reset) ??
      portraitLayout(screens, undefined, view.initialPortraitScale).bounds
    )
  })
  useLayoutEffect(() => {
    if (theme) applyTheme(theme)
  }, [theme])
  useEffect(() => {
    let timer: number | undefined
    let serial = 0
    const moved = win.onMoved(({ payload }) => {
      const reset = storedReset.current
      const move = ++serial
      void win.outerSize().then((size) => {
        if (move === serial && storedReset.current === reset)
          rememberPosition(
            'conversation',
            {
              x: payload.x,
              y: payload.y,
              width: size.width,
              height: size.height,
            },
            reset,
          )
      })
    })
    const dpi = win.onScaleChanged(() => {
      clearTimeout(timer)
      timer = window.setTimeout(() => update((n) => n + 1), 120)
    })
    return () => {
      clearTimeout(timer)
      void moved.then((off) => off())
      void dpi.then((off) => off())
    }
  }, [])
  useLayoutEffect(() => {
    if (
      opened === undefined ||
      resetPositions === undefined ||
      focus === undefined ||
      !chatWidth ||
      !chatHeight
    )
      return
    storedReset.current = resetPositions
    let stale = false
    const arrange = async () => {
      if (!opened) return invoke<void>('set_chat_window', { bounds: null, focus: false })
      const screens = await availableMonitors()
      if (stale) return
      const bounds = chatLayout(
        screens,
        readPosition('conversation', resetPositions),
        initialNeighbor(screens, resetPositions),
        chatWidth,
        chatHeight,
      )
      await invoke('set_chat_window', { bounds, focus: focus !== lastFocus.current })
      if (stale) return
      lastFocus.current = focus
      rememberPosition('conversation', bounds, resetPositions)
    }
    void arrange()
      .then(() => {
        if (!stale) fail('')
      })
      .catch((e) => {
        if (!stale) fail(describe(e))
      })
    return () => {
      stale = true
    }
  }, [opened, chatWidth, chatHeight, resetPositions, focus, relayout])
  if (error) return <button onClick={() => update((n) => n + 1)}>重试 · {error}</button>
  if (!view?.chat) return null
  const chat = view.chat
  return (
    <Chat
      key={chat.owner}
      view={chat}
      focus={view.focus}
      ctrlEnter={view.sendKey === 'ctrl'}
      autoSend={view.autoSend}
      preview={preview?.owner === chat.owner ? preview.text : ''}
      dispatch={(command) => request({ owner: chat.owner, target: chat.target, command })}
      close={() => void request('close')}
      manage={() => void request('open')}
      drag={() => void win.startDragging()}
    />
  )
}
