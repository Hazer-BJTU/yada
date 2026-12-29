import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  useLayoutEffect,
} from 'react'
import { invoke } from '@tauri-apps/api/core'
import { availableMonitors, getCurrentWindow } from '@tauri-apps/api/window'
import { chatLayout, portraitLayout, readPosition, rememberPosition, type Screen } from './windowLayout'
import { usePortrait } from './portrait'
import { displayStatus } from './character/behavior'
import { actionFor, schedule } from './character/scheduler'
import type { Action as ToolAction } from './character/actions'
import { ChatAutoHide } from './autoHide'
import { describe, feed } from './api'
import { chatSnapshot, handleChat, type ChatSnapshot, type ChatEvent } from './companionChat'
import type { Frame, Session } from './api'
import { advance, resting, statusOf, type Status } from './activity'
import { bubbleLine, canThink, canShowReply, canDescribe, type BubbleLine } from './bubble'
import { useBubble } from './useBubble'
import { useAppearance } from './Companion'
import type { Conversation } from './conversation'
import type { Preferences } from './settings'
import {
  panelAppearance,
  usePanelAppearance,
  usePanelFrame,
  usePanelVisibility,
  type PanelAppearance,
} from './panelAppearance'
import { requests, type DecisionView } from './decisions'
import { Decisions } from './Decision'
import { useDecisions } from './useDecisions'
import type { Dictation } from './voice'

const win = getCurrentWindow()
type Action =
  | 'ready'
  | 'show_decision'
  | 'close_decision'
  | 'decision_failed'
  | 'hide'
  | 'toggle_pet'
  | 'shuffle'
  | 'open'
  | 'close'
  | 'toggle_chat'
  | 'chat_interaction'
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
  generation: number
  owner?: string
  skin: PanelAppearance
  inline?: DecisionView
  sendKey: string
  speechEnabled: boolean
  autoSend: boolean
  chat?: ChatSnapshot
}

function useStatus(chat: Conversation | undefined, prefs: Preferences, suppressed: boolean) {
  const session = chat?.session.connected ? chat.id : ''
  const worker = chat?.worker
  const [activity, setActivity] = useState(resting)
  const { bubbleMode, bubblePrivacy } = prefs
  const receive = useEffectEvent((event: Event) => {
    const frame = (event as CustomEvent<Frame>).detail
    if (frame.envelope && worker && frame.envelope.worker_id !== worker) return
    if (frame.confirmation?.worker_id && worker && frame.confirmation.worker_id !== worker) return
    const now = Date.now()
    const options = suppressed ? undefined : { bubbleMode, bubblePrivacy }
    const env = frame.envelope
    const autoApproved = (env?.event === 'input_admitted' || env?.event === 'run_started') &&
      chat?.mem.deliveries.some((d) => d.worker === worker && d.request === env.request_id && d.autoApproved)
    setActivity((old) => {
      const next = advance(old, session, frame, options, now, autoApproved)
      return suppressed && next.hold ? { ...next, hold: undefined } : next
    })
  })
  useLayoutEffect(() => {
    setActivity(resting)
    if (!session) return
    feed.addEventListener('frame', receive)
    return () => feed.removeEventListener('frame', receive)
  }, [session, worker])
  useLayoutEffect(() => {
    setActivity((old) => (old.cues || old.paused ? { ...old, cues: undefined, paused: undefined } : old))
  }, [bubbleMode, bubblePrivacy, suppressed])
  const hold = activity.hold
  useEffect(() => {
    if (!hold) return
    if (suppressed) {
      setActivity((old) => ({ ...old, hold: undefined }))
      return
    }
    const timer = window.setTimeout(() => {
      const now = Math.max(Date.now(), hold.until)
      setActivity((old) => old.hold === hold ? { ...old, hold: schedule(hold, old.batch, now) } : old)
    }, Math.max(0, hold.until - Date.now()))
    return () => clearTimeout(timer)
  }, [hold, suppressed])
  const cue = suppressed ? undefined : activity.cues?.[0]
  useEffect(() => {
    if (!cue) return
    const timer = window.setTimeout(
      () => {
        const now = Date.now()
        setActivity((old) => ({ ...old, cues: old.cues?.filter((c) => c.until > now) }))
      },
      Math.max(0, cue.until - Date.now()) + 5,
    )
    return () => clearTimeout(timer)
  }, [cue?.until])
  const status = statusOf(activity)
  useEffect(() => {
    if (cue || !['done', 'failed', 'cancelled'].includes(status)) return
    const timeout = window.setTimeout(
      () => setActivity((old) => (old === activity ? resting : old)),
      2500,
    )
    return () => clearTimeout(timeout)
  }, [activity, status, cue])
  return { phase: status, cue, action: actionFor(activity.batch, hold), run: activity.run }
}

// A local preview never issues a Hub request. Any real activity takes precedence.
function useBubblePreview(allowed: boolean) {
  const [demo, setDemo] = useState<{ prefs: Preferences; step: number }>()
  const sample = allowed ? demo : undefined
  const mode = sample?.prefs.bubbleMode ?? 'off'
  const stages: { status: Status; ms: number; line?: BubbleLine; action?: ToolAction }[] = [
    { status: 'thinking', ms: 1350 },
    ...(canThink(mode)
      ? [
          {
            status: 'thinking' as const,
            ms: 2850,
            line: { kind: 'thought' as const, text: '先看看项目里有没有现成的测试脚本。' },
          },
        ]
      : []),
    ...(canShowReply(mode)
      ? [
          {
            status: 'working' as const,
            ms: 2500,
            line: { kind: 'reply' as const, text: '我先检查一下项目配置。' },
          },
        ]
      : []),
    {
      status: 'working',
      ms: 2200,
      action: 'read',
      line: canDescribe(mode) ? { kind: 'read', text: '正在读取 package.json' } : undefined,
    },
    { status: 'waiting', ms: 1900, line: { kind: 'wait', text: '等待确认（示例）' } },
    {
      status: 'working',
      ms: 2200,
      action: 'command.test',
      line: canDescribe(mode) ? { kind: 'command', text: '正在运行项目测试' } : undefined,
    },
    { status: 'done', ms: 2200 },
  ]
  const stage = sample && stages[sample.step]
  useEffect(() => {
    if (!stage) {
      setDemo(undefined)
      return
    }
    const timer = window.setTimeout(
      () =>
        setDemo((old) =>
          old && old.step + 1 < stages.length ? { ...old, step: old.step + 1 } : undefined,
        ),
      stage.ms,
    )
    return () => clearTimeout(timer)
  }, [sample, stage?.ms])
  return {
    stage,
    prefs: sample?.prefs,
    control: {
      allowed,
      playing: !!stage,
      toggle: (prefs: Preferences) => setDemo((old) => (old ? undefined : { prefs, step: 0 })),
    },
  }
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
  exitPrompt: boolean,
) {
  const { floating, setFloating } = useAppearance()
  const version = chat?.snapshot()
  const items = useMemo(() => requests(chat, sessions), [chat, version, sessions])
  const [listening, setListening] = useState(false)
  const [expanded, expand] = useState(false)
  const hiddenFor = useRef<Conversation | null>(null)
  const autoHide = useMemo(() => new ChatAutoHide(), [chat])
  const [focus, setFocus] = useState(0)
  const editor = useMemo(() => ({ owner: crypto.randomUUID(), serial: 0, details: false }), [chat?.mem])

  const revision = useRef(0)
  const avoiding =
    exitPrompt ||
    !!(
      prefs.avoid &&
      chat?.run &&
      chat.session.computer_use?.access.observe &&
      !items.length &&
      chat.mem.tools.some(
        (t) =>
          t.id.startsWith(chat.run + '/') &&
          t.result === undefined &&
          ['computer_observe', 'computer_act'].includes(t.name),
      )
    )
  const liveRun = chat?.liveRun
  const completedRun = chat?.completedRun
  useLayoutEffect(() => {
    if (!completedRun) return
    editor.details = false
    expand(true)
  }, [completedRun, editor])
  const opened = !!(expanded && chat)
  const generation = usePanelVisibility('conversation', opened && !exitPrompt, onError, exitPrompt)
  const { phase, cue, action, run } = useStatus(
    chat,
    prefs,
    !floating || avoiding || items.some((i) => i.kind === 'tool' && i.child),
  )
  const status = displayStatus(phase, items[0]?.kind)
  const demo = useBubblePreview(settingsOpen && floating && status === 'idle' && !chat?.run)
  const appearance = demo.prefs ?? prefs
  const line = demo.stage
    ? (demo.stage.line ?? bubbleLine(demo.stage.status, appearance.bubbleMode, 0))
    : items.length && prefs.decisionReminder === 'count'
      ? undefined
      : bubbleLine(status, prefs.bubbleMode, items.length, cue)
  const { shufflePose, position, systemDark } = usePortrait(
    demo.stage?.status ?? status,
    chat?.pending ?? 0,
    avoiding,
    prefs,
    onError,
    items.length,
    demo.stage?.action ?? action,
    run,
  )
  const skin = useMemo(() => panelAppearance(prefs), [prefs])
  const review = useMemo(
    () => ({ owner: editor.owner, items, target: chat?.target ?? '', skin, error: chat?.error ?? '' }),
    [editor, items, skin, chat?.target, chat?.error],
  )
  const decisions = useDecisions(
    review,
    prefs,
    opened,
    floating && !avoiding,
    exitPrompt,
    () => expand(true),
    onError,
  )

  const mayHide =
    opened &&
    prefs.hideChatOnRun &&
    !exitPrompt &&
    !decisions.inline &&
    voice.stage === 'idle' &&
    chat.ready &&
    !chat.cancelling &&
    chat.run === liveRun
  const hideRunningChat = useEffectEvent((owner: Conversation, run: string) => {
    if (mayHide && owner === chat && owner.liveRun === run && owner.run === run && !owner.cancelling) {
      hiddenFor.current = owner
      expand(false)
    }
  })
  // Only a new live run arms a timer. Clearing an interruption never rearms it.
  useLayoutEffect(() => {
    const restore = chat && hiddenFor.current === chat && !liveRun
    hiddenFor.current = null
    if (restore) expand(true)
    if (chat && liveRun && chat.runSentAt !== undefined)
      autoHide.start(chat.runSentAt, () => hideRunningChat(chat, liveRun))
    return () => autoHide.clear()
  }, [chat, liveRun, autoHide])
  useLayoutEffect(() => {
    if (!mayHide) autoHide.clear()
  }, [mayHide, liveRun, autoHide])

  useBubble(
    position,
    line,
    decisions.chatBounds,
    decisions.decisionBounds,
    appearance,
    systemDark,
    onError,
  )

  function showChat() {
    autoHide.interrupt()
    hiddenFor.current = null
    if (chat?.pageIndex || chat?.loadingPage) chat.latest()
    expand(true)
    setFocus((f) => f + 1)
  }
  function closeChat() {
    autoHide.interrupt()
    hiddenFor.current = null
    expand(false)
  }
  useEffect(() => {
    if (!opened) voice.cancel()
  }, [opened])
  const publish = useEffectEvent(() => {
    const view: View = {
      source: performance.timeOrigin,
      revision: ++revision.current,
      generation,
      owner: chat ? editor.owner : undefined,
      resetPositions: prefs.resetPositions,
      focus,
      chatWidth: prefs.chatWidth,
      chatHeight: prefs.chatHeight,
      initialPortraitScale: floating ? prefs.scale : undefined,
      skin,
      inline: decisions.inline,
      sendKey: prefs.sendKey,
      speechEnabled: prefs.speech.enabled,
      autoSend: prefs.speech.autoSend,
      chat:
        opened && chat ? chatSnapshot(chat, editor, sessions, choices, voice.stage, items) : undefined,
    }
    return win.emitTo('conversation', 'conversation-view', view)
  })
  const report = useEffectEvent((e: unknown) => onError('悬浮助手操作失败。' + describe(e)))
  const handle = useEffectEvent(async (action: Action) => {
    if (action === 'ready') {
      await publish()
      return
    }
    if (action === 'show_decision') return decisions.open()
    if (action === 'close_decision') return decisions.close()
    if (action === 'decision_failed') return decisions.recover()
    if (action === 'shuffle') return shufflePose()
    if (action === 'toggle_pet') return setFloating(!floating)
    if (action === 'hide') {
      setFloating(false)
      return
    }
    if (action === 'close') return closeChat()
    if (action === 'chat_interaction') return autoHide.interrupt()
    if (action === 'voice_cancel') return voice.cancel()
    if (action === 'voice_up') return voice.release()
    if (
      settingsOpen &&
      (action === 'voice_toggle' || action === 'voice_down' || action === 'toggle_chat')
    )
      return
    if (action === 'voice_toggle' || action === 'voice_down') {
      if (!chat || !prefs.speech.enabled) return revealMain()
      autoHide.interrupt()
      if (voice.stage === 'idle' && !opened) showChat()
      voice.toggle(chat, action === 'voice_down')
      return
    }
    if (action === 'toggle_chat' && chat) {
      if (opened) closeChat()
      else showChat()
      return
    }
    if (action === 'open' || action === 'toggle_chat') {
      openMain()
      await revealMain()
      return
    }
    if (!action || typeof action !== 'object' || !chat || action.owner !== editor.owner) return
    if (!opened && action.command.kind !== 'decide' && action.command.kind !== 'answer') return
    const kind = action.command.kind
    if (kind === 'mic' && !prefs.speech.enabled) return
    if (kind === 'draft' || kind === 'mic' || kind === 'cancel' || (kind === 'send' && chat.run))
      autoHide.interrupt()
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
  }, [
    listening,
    opened,
    generation,
    version,
    chat,
    sessions,
    choiceKey,
    prefs,
    voice.stage,
    focus,
    decisions.inline,
  ])
  return { showChat, closeChat, bubblePreview: demo.control }
}

async function revealMain() {
  await win.show()
  await win.unminimize()
  await win.setFocus()
}

const request = (action: Action) => win.emitTo('main', 'companion-action', action)
const Chat = lazy(() => import('./Chat'))

export function ConversationWindow() {
  const { content: view, generation, receive, reveal, surface } = usePanelFrame<View>()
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
    const binding = win.listen<View>('conversation-view', ({ payload }) => receive(payload, payload))
    void binding.then(() => request('ready'))
    return () => {
      void binding.then((off) => off())
    }
  }, [receive])
  const { chatWidth, chatHeight, resetPositions, focus } = view ?? {}
  // Chat unmounts after its exit. Only an explicit new focus request may
  // focus the input when a task result brings the window back.
  const inputFocus = useRef(0)
  const focusInput = useCallback(
    (input: HTMLTextAreaElement | null) => {
      if (!input || !generation || !focus || inputFocus.current === focus) return
      inputFocus.current = focus
      input.focus({ preventScroll: true })
    },
    [generation, focus],
  )
  const initialNeighbor = useEffectEvent((screens: Screen[], reset: number) => {
    if (!view?.initialPortraitScale) return
    return (
      readPosition('portrait', reset) ??
      portraitLayout(screens, undefined, view.initialPortraitScale).bounds
    )
  })
  usePanelAppearance(view?.skin)
  useEffect(() => {
    let timer: number | undefined
    let serial = 0
    const moved = win.onMoved(({ payload }) => {
      const reset = storedReset.current
      const move = ++serial
      void win.outerSize().then((size) => {
        if (move === serial && storedReset.current === reset) {
          const bounds = { x: payload.x, y: payload.y, width: size.width, height: size.height }
          rememberPosition('conversation', bounds, reset)
          void win.emitTo('main', 'chat-bounds', bounds)
        }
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
    if (!generation || resetPositions === undefined || focus === undefined || !chatWidth || !chatHeight)
      return
    storedReset.current = resetPositions
    let stale = false
    const arrange = async () => {
      const screens = await availableMonitors()
      if (stale) return
      const bounds = chatLayout(
        screens,
        readPosition('conversation', resetPositions),
        initialNeighbor(screens, resetPositions),
        chatWidth,
        chatHeight,
      )
      await invoke('set_chat_window', { generation, bounds, focus: focus !== lastFocus.current })
      if (stale) return
      reveal(generation)
      lastFocus.current = focus
      rememberPosition('conversation', bounds, resetPositions)
      void win.emitTo('main', 'chat-bounds', bounds)
      void win.emitTo('main', 'decision-screen', null)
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
  }, [generation, chatWidth, chatHeight, resetPositions, focus, relayout, reveal])
  if (error) return <button onClick={() => update((n) => n + 1)}>重试 · {error}</button>
  if (!view?.chat) return null
  const chat = view.chat
  return (
    <div {...surface}>
      <div
        className="chat-surface"
        onCompositionStart={() => void request('chat_interaction')}
        style={{ visibility: view.inline ? 'hidden' : 'visible' }}
        inert={!!view.inline}
      >
        <Suspense fallback={null}>
          <Chat
            key={chat.owner}
            showRequests={() => void request('show_decision')}
            view={chat}
            focusInput={focusInput}
            generation={generation ?? 0}
            ctrlEnter={view.sendKey === 'ctrl'}
            speechEnabled={view.speechEnabled}
            autoSend={view.autoSend}
            preview={preview?.owner === chat.owner ? preview.text : ''}
            dispatch={(command) => request({ owner: chat.owner, target: chat.target, command })}
            close={() => void request('close')}
            manage={() => void request('open')}
            drag={() => {
              void request('chat_interaction')
              void win.startDragging()
            }}
          />
        </Suspense>
      </div>
      {view.inline && <Decisions key={view.inline.owner} data={view.inline} inline />}
    </div>
  )
}
