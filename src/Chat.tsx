import { useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowUp,
  Square,
  Mic,
  PanelRight,
  Bell,
  ArrowDown,
  X,
  Undo2,
  Settings2,
  MessageSquare,
  ChevronDown,
  Box,
  Brain,
  ShieldCheck,
  RefreshCw,
  Minimize2,
  LoaderCircle,
} from 'lucide-react'
import { Answer } from './Markdown'
import type { Line } from './history'
import { deliveryLabels } from './conversation'
import type { ChatCommand, ChatSnapshot } from './companionChat'
import type { ChoiceKey } from './turnOptions'

type Dispatch = (command: ChatCommand) => Promise<void>
type Props = { view: ChatSnapshot; dispatch: Dispatch }

const approvalLabels = new Map(Object.entries({ ask: '每次询问', approve: '自动批准', deny: '自动拒绝' }))

function TurnControls({ view, dispatch, fail }: Props & { fail: (e: string) => void }) {
  const { menu, connected } = view
  const loading = connected && menu.state === 'loading'
  function picker(key: ChoiceKey, label: string, values: string[], value: string, empty: string) {
    const Icon = key === 'model' ? Box : key === 'approval' ? ShieldCheck : Brain
    const display = (v: string) => (key === 'approval' ? (approvalLabels.get(v) ?? v) : v)
    const current = value ? display(value) : empty
    const disabled =
      !connected ||
      menu.state !== 'ready' ||
      !values.length ||
      (key === 'approval' && values.length === 1)
    return (
      <div
        className={
          'turn-choice turn-' + key + (key === 'approval' && value === 'approve' ? ' automatic' : '')
        }
        title={label + ' · ' + current}
      >
        <Icon aria-hidden />
        <span aria-hidden>{current}</span>
        <select
          aria-label={label}
          value={value}
          disabled={disabled}
          onChange={(e) =>
            void dispatch({ kind: 'option', field: key, value: e.target.value }).catch(() =>
              fail('选项更新失败，请重试。'),
            )
          }
        >
          {!values.includes(value) && (
            <option value={value} disabled>
              {value ? display(value) : empty}
            </option>
          )}
          {values.map((v) => (
            <option key={v} value={v}>
              {display(v)}
            </option>
          ))}
        </select>
        {!disabled && <ChevronDown aria-hidden />}
      </div>
    )
  }
  return (
    <div className="turn-options" role="group" aria-label="任务设置">
      {picker('model', '模型', menu.model.values, menu.model.value, view.model || '默认模型')}
      {picker(
        'reasoning_effort',
        '思考强度',
        menu.effort.values,
        menu.effort.value,
        loading ? '强度' : menu.effort.values.length ? '默认强度' : '无强度选项',
      )}
      {picker('approval', '审批规则', menu.modes, menu.approval, '每次询问')}
      {connected && menu.state === 'failed' && (
        <button
          className="icon retry-options"
          title="重新获取选项"
          aria-label="重新获取选项"
          onClick={() => void dispatch({ kind: 'refreshOptions' }).catch(() => fail('无法获取运行选项'))}
        >
          <RefreshCw />
        </button>
      )}
      {view.compactSupported && (
        <button
          className="icon compact-context"
          title={view.compacting ? '正在压缩上下文…' : '压缩上下文 · 将当前会话总结为记忆，保留草稿'}
          aria-label="压缩上下文"
          aria-busy={view.compacting}
          disabled={view.action !== 'input' || view.voice !== 'idle' || view.compacting}
          onClick={() => void dispatch({ kind: 'compact' }).catch(() => fail('无法提交上下文压缩请求'))}
        >
          {view.compacting ? <LoaderCircle /> : <Minimize2 />}
        </button>
      )}
    </div>
  )
}

function Message({ line, enter }: { line: Line; enter: boolean }) {
  const [animate, setAnimate] = useState(
    () => enter && !matchMedia('(prefers-reduced-motion: reduce)').matches,
  )
  return (
    <div
      className={'message ' + line.role + (animate ? ' enter' : '')}
      onAnimationEnd={() => setAnimate(false)}
    >
      {line.batch && line.batch > 1 ? (
        <small className="receipt">已合入本轮 · {line.batch} 条</small>
      ) : null}
      {line.role === 'assistant' ? <Answer text={line.text} /> : line.text}
    </div>
  )
}
const voiceLabels = {
  idle: '语音输入',
  requesting: '等待麦克风',
  recording: '停止并转写',
  transcribing: '正在转写…',
}

function Details({ view, close }: { view: ChatSnapshot; close: () => void }) {
  return (
    <div className="inspector scroller">
      <div className="row">
        <h2>任务详情</h2>
        <div className="grow" />
        <button className="icon" title="关闭详情" onClick={close}>
          <X />
        </button>
      </div>
      <small>
        {view.id} · {view.model}
      </small>
      {view.queued.length > 0 && (
        <>
          <h3>等待合入本轮 · {view.pending}</h3>
          {view.queued.map((job) => (
            <pre key={job.request}>{job.text || '其他面板的追加消息'}</pre>
          ))}
        </>
      )}
      {view.plan && (
        <>
          <h3>任务计划</h3>
          <pre>{view.plan}</pre>
        </>
      )}
      <h3>子代理 · {view.children.length}</h3>
      {view.children.map((c) => (
        <p key={c.id}>
          {c.id} · {c.lifecycle} · {c.health}
        </p>
      ))}
      <h3>最近工具 · {view.tools.length}</h3>
      {[...view.tools].reverse().map((t) => (
        <details key={t.id}>
          <summary>
            {t.name} · {t.result === undefined ? '已调用' : '已返回'}
          </summary>
          <pre>{JSON.stringify(t.args, null, 2)}</pre>
          {t.result && <pre>{t.result}</pre>}
        </details>
      ))}
    </div>
  )
}

export default function Chat({
  view,
  dispatch,
  focusInput,
  generation,
  ctrlEnter,
  speechEnabled,
  autoSend,
  preview,
  showRequests,
  close,
  manage,
  drag,
}: Props & {
  focusInput: (input: HTMLTextAreaElement | null) => void
  generation: number
  ctrlEnter: boolean
  speechEnabled: boolean
  autoSend: boolean
  preview: string
  showRequests: () => void
  close: () => void
  manage: () => void
  drag: () => void
}) {
  const details = view.details
  const setDetails = (show: boolean) => void dispatch({ kind: 'details', show })
  const [draft, setDraft] = useState(view.draft)
  const [sending, setSending] = useState(false)
  const [error, fail] = useState('')
  const serial = useRef(view.serial)
  const viewport = useRef<HTMLDivElement>(null)
  const [paused, pause] = useState<{ lines: Line[]; live: number; older: boolean }>()
  const userScroll = useRef(false)
  const scrollTarget = useRef(-1)
  const content = useRef<HTMLDivElement>(null)
  const shown = useRef(generation)
  const completed = useRef(view.completedRun)
  const compacted = useRef(view.compactResult?.run)
  const last = useRef(view.lastLive)
  const page = useRef(view.pageIndex)
  const limit = useRef(view.limit)
  const initial = useRef(true)
  const { connected, unsettled: outbox } = view
  const voice = speechEnabled ? view.voice : 'idle'
  const reading = view.pageIndex > 0
  const frozen = reading ? undefined : paused
  const lines = frozen ? frozen.lines.slice(-view.limit) : view.lines
  const tail = lines.at(-1)
  const older = frozen?.older ?? view.hasOlder
  const steer = view.action === 'steer'
  const voiceHint = autoSend ? (steer ? '结束后追加语音' : '结束后发送语音') : '结束后写入草稿'
  const blocked = view.run && !steer
  const disabled = view.action === 'blocked' || !draft.trim() || sending || voice !== 'idle'
  const stop = !!view.run && (!steer || !draft.trim())
  const stopLabel = view.compacting ? '取消压缩' : '取消任务'
  const actionLabel =
    voice !== 'idle' ? '取消听写' : stop ? (view.cancelling ? '正在取消' : stopLabel) : '发送'
  useLayoutEffect(() => {
    if (view.serial >= serial.current) {
      setDraft(view.draft)
      setSending(false)
    }
  }, [view.serial, view.draft])
  function scrollBottom(smooth = false) {
    const el = viewport.current
    if (!el) return
    userScroll.current = false
    scrollTarget.current = el.scrollHeight - el.clientHeight
    el.scrollTo({
      top: el.scrollHeight,
      behavior: smooth && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'instant',
    })
  }
  useLayoutEffect(() => {
    const pageChange =
      page.current !== view.pageIndex ||
      limit.current !== view.limit ||
      compacted.current !== view.compactResult?.run
    const incoming = last.current < view.lastLive
    const reveal =
      !!generation && (shown.current !== generation || completed.current !== view.completedRun)
    shown.current = generation
    completed.current = view.completedRun
    compacted.current = view.compactResult?.run
    last.current = view.lastLive
    page.current = view.pageIndex
    limit.current = view.limit
    if (!generation) return
    if (pageChange || reveal) pause(undefined)
    if (pageChange || reveal || (!reading && !paused)) {
      scrollBottom(!initial.current && !pageChange && (incoming || reveal))
    }
    initial.current = false
  }, [
    generation,
    view.completedRun,
    view.compactResult?.run,
    view.pageIndex,
    view.limit,
    view.lastLive,
    tail?.text,
    lines.length,
    outbox.length,
    reading,
    paused,
  ])
  useLayoutEffect(() => {
    const el = viewport.current,
      body = content.current
    if (!el || !body || !generation || reading || paused) return
    // Markdown, speech previews, and DPI changes can reflow after React commits.
    const observer = new ResizeObserver(() => {
      if (!userScroll.current && scrollTarget.current !== el.scrollHeight - el.clientHeight)
        scrollBottom()
    })
    observer.observe(el)
    observer.observe(body)
    return () => observer.disconnect()
  }, [generation, reading, paused])
  function latest() {
    pause(undefined)
    if (reading) void dispatch({ kind: 'latest' })
    else scrollBottom()
  }
  function edit(text: string, kind: 'draft' | 'send' = 'draft') {
    setDraft(text)
    if (kind === 'send') {
      latest()
      setSending(true)
    }
    void dispatch({ kind, serial: ++serial.current, text }).catch(() => {
      setSending(false)
      fail('未能联系主窗口，草稿已保留。')
    })
  }
  const send = () => {
    if (!disabled) edit(draft, 'send')
  }
  return (
    <section
      className="chat"
      aria-label="悬浮对话"
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.nativeEvent.isComposing || e.keyCode === 229) return
        if (voice !== 'idle') void dispatch({ kind: 'cancelVoice' })
        else if (details) setDetails(false)
        else close()
      }}
    >
      <div className="chat-bar">
        <span className={connected ? 'dot' : 'dot offline'} title={connected ? '已连接' : '已停止'} />
        <select
          aria-label="切换会话"
          title={view.id}
          value={view.id}
          disabled={view.choices.length < 2}
          onChange={(e) => void dispatch({ kind: 'select', id: e.target.value })}
        >
          {(view.choices.length ? view.choices : [view.id]).map((id) => (
            <option key={id}>{id}</option>
          ))}
        </select>
        <div
          className="grip"
          title="拖动悬浮窗"
          onMouseDown={(e) => {
            if (e.button === 0) drag()
          }}
        />
        {view.attention > 0 && (
          <button
            className="review-badge"
            aria-label={'待处理 ' + view.attention}
            title="查看待处理请求"
            onClick={showRequests}
          >
            <Bell />
            {view.attention}
          </button>
        )}
        <button className="icon" title="任务详情" onClick={() => setDetails(true)}>
          <PanelRight />
        </button>
        <button className="icon" title="打开会话管理" onClick={manage}>
          <Settings2 />
        </button>
        <button className="icon" title="收起" onClick={close}>
          <ChevronDown />
        </button>
      </div>
      <div
        className="scroller transcript"
        ref={viewport}
        onWheel={(e) => {
          if (e.deltaY < 0) userScroll.current = true
        }}
        onPointerDown={() => {
          userScroll.current = true
        }}
        onKeyDown={(e) => {
          if (['ArrowUp', 'PageUp', 'Home'].includes(e.key)) userScroll.current = true
        }}
        onScroll={(e) => {
          const el = e.currentTarget
          if (reading) return
          if (el.scrollHeight - el.scrollTop - el.clientHeight < 12) {
            userScroll.current = false
            if (paused && paused.live === view.lastLive) pause(undefined)
          } else if (userScroll.current && !paused) {
            pause({ lines: view.lines, live: view.lastLive, older: view.hasOlder })
          }
        }}
      >
        <div ref={content} className="transcript-body">
          {older && lines[0]?.at && (
            <button
              className="link page-control"
              disabled={view.loadingPage}
              onClick={() => void dispatch({ kind: 'older', before: lines[0].at })}
            >
              {view.loadingPage ? '正在读取…' : '查看更早的消息'}
            </button>
          )}
          {view.compactResult && !older && (
            <details className="compact-summary" key={view.compactResult.run}>
              <summary>已压缩 {view.compactResult.turns} 轮对话 · 查看摘要</summary>
              <div>{view.compactResult.summary}</div>
              {view.compactResult.cleanupFailed && <small>摘要已保存，旧归档清理失败。</small>}
            </details>
          )}
          {!lines.length && !outbox.length && !view.run && !view.compactResult && (
            <div className="welcome">
              <MessageSquare />
              <h2>{connected ? '有什么可以帮你？' : '会话已停止'}</h2>
              {connected ? <p>{view.model}</p> : <button onClick={manage}>前往会话管理</button>}
            </div>
          )}
          {lines.map((m, i) => (
            <Message
              line={m}
              key={m.live ? 'live:' + m.live : m.at ? m.at.turn + ':' + m.at.step : (m.source ?? i)}
              enter={
                !initial.current &&
                !!generation &&
                shown.current === generation &&
                !reading &&
                !paused &&
                !!m.live &&
                m.live > last.current
              }
            />
          ))}
          {!reading &&
            outbox.map((j) => (
              <div className="delivery" key={j.request}>
                <div className="row">
                  <small>
                    {deliveryLabels[j.status]}
                    {j.reason ? ' · ' + j.reason : ''}
                  </small>
                  <div className="grow" />
                  {j.text && !sending && (
                    <button
                      className="icon"
                      title="放回草稿"
                      onClick={() => {
                        edit(draft + (draft ? '\n' : '') + j.text)
                        dispatch({ kind: 'dismiss', request: j.request })
                      }}
                    >
                      <Undo2 />
                    </button>
                  )}
                  <button
                    className="icon"
                    title="移除此提示"
                    onClick={() => dispatch({ kind: 'dismiss', request: j.request })}
                  >
                    <X />
                  </button>
                </div>
                <div>{j.text || '其他面板的追加消息'}</div>
              </div>
            ))}
        </div>
      </div>
      {(reading || (paused && paused.live !== view.lastLive)) && (
        <div className="page-control row">
          {view.pageIndex > 1 && (
            <button
              className="link"
              disabled={view.loadingPage}
              onClick={() => void dispatch({ kind: 'newer' })}
            >
              下一页
            </button>
          )}
          <button className="link" onClick={latest}>
            <ArrowDown />
            {reading ? '回到最新' : '有新消息'}
          </button>
        </div>
      )}
      {view.compacting && (
        <small className="chat-hint" role="status">
          {view.cancelling ? '正在取消压缩…' : '正在压缩上下文…'}
        </small>
      )}
      {view.warning && <small className="chat-hint">{view.warning}</small>}
      {(error || view.error) && (
        <div className="notice error" role="alert">
          {error || view.error}
          <div className="grow" />
          <button
            className="icon"
            title="关闭提示"
            onClick={() => {
              fail('')
              void dispatch({ kind: 'clearError' })
            }}
          >
            <X />
          </button>
        </div>
      )}

      {voice !== 'idle' && preview && (
        <div
          className="speech-preview"
          aria-label="实时听写"
          ref={(el) => {
            if (el) el.scrollTop = el.scrollHeight
          }}
        >
          {preview}
        </div>
      )}
      {voice !== 'idle' && (
        <div className="chat-hint row">
          <small>{voice === 'recording' ? '录音中 · ' + voiceHint : voiceLabels[voice]}</small>
        </div>
      )}
      <div className="composer">
        <div className="composer-line">
          <textarea
            ref={focusInput}
            readOnly={sending}
            rows={2}
            aria-label="消息"
            value={draft}
            placeholder={
              !connected
                ? '启动后可发送，草稿会保留'
                : view.compacting
                  ? '可继续编辑草稿'
                  : steer
                    ? view.pending
                      ? view.pending + ' 条待合入，可继续追加…'
                      : '补充当前任务的要求…'
                    : blocked
                      ? '当前任务无法追加，草稿会保留'
                      : ctrlEnter
                        ? 'Ctrl + Enter 发送'
                        : '发送消息  ·  Shift + Enter 换行'
            }
            onChange={(e) => edit(e.target.value)}
            onKeyDown={(e) => {
              if (
                e.key === 'Enter' &&
                !e.shiftKey &&
                (!ctrlEnter || e.ctrlKey) &&
                !e.nativeEvent.isComposing &&
                e.keyCode !== 229
              ) {
                e.preventDefault()
                send()
              }
            }}
          />
          {speechEnabled && (
            <button
              className={'icon voice ' + voice}
              title={voiceLabels[voice] + ' · ' + voiceHint}
              aria-label={voiceLabels[voice]}
              disabled={['requesting', 'transcribing'].includes(voice)}
              onClick={() => void dispatch({ kind: 'mic' })}
            >
              {voice === 'recording' ? <Square /> : <Mic />}
            </button>
          )}
          <button
            className="primary icon"
            aria-label={actionLabel}
            title={actionLabel}
            disabled={
              voice !== 'idle' ? false : stop ? view.cancelling || !connected || sending : disabled
            }
            onClick={() => {
              if (voice !== 'idle') void dispatch({ kind: 'cancelVoice' })
              else if (stop) void dispatch({ kind: 'cancel' })
              else send()
            }}
          >
            {voice !== 'idle' ? <X /> : stop ? <Square fill="currentColor" /> : <ArrowUp />}
          </button>
        </div>
        <TurnControls view={view} dispatch={dispatch} fail={fail} />
      </div>

      {details && <Details view={view} close={() => setDetails(false)} />}
    </section>
  )
}
