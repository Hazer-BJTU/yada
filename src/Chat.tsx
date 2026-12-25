import { useEffect, useRef, useState } from 'react'
import { ArrowUp, CircleStop, MessageSquare, Play, Shield, Square } from 'lucide-react'
import { call, describe } from './api'
import type { Session, Frame } from './api'

export const feed = new EventTarget()
const parts = (list: unknown) =>
  Array.isArray(list)
    ? list
        .filter((p) => p?.type === 'text' && typeof p.raw === 'string')
        .map((p) => p.raw + (p.truncated ? ' …' : ''))
        .join('')
    : ''

type Line = { role: 'user' | 'assistant' | 'note'; text: string }
export function Chat({
  session,
  refresh,
  permissions,
  historyEnabled,
}: {
  session: Session
  refresh: () => Promise<void>
  permissions: () => void
  historyEnabled: boolean
}) {
  const id = session.session_id
  const [draft, setDraft] = useState('')
  const [lines, setLines] = useState<Line[]>([])
  const [phase, setPhase] = useState('')
  const [run, setRun] = useState('')
  const [ready, setReady] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const viewport = useRef<HTMLDivElement>(null)
  const request = useRef('')
  const history = useRef('')
  const historyAvailable = historyEnabled && !!session.worker_capabilities?.includes('session-history')
  const cleanup = session.process?.process_group_cleanup_pending || session.child_job_cleanup_pending
  const working = ['starting', 'stopping'].includes(session.process?.state ?? '') || cleanup
  useEffect(() => {
    if (!working) return
    const timer = window.setTimeout(() => void refresh(), 800)
    return () => clearTimeout(timer)
  }, [session, working, refresh])
  const append = (role: Line['role'], text: string) => {
    if (text) setLines((old) => [...old.slice(-149), { role, text }])
  }
  function fail(e: unknown) {
    setError(describe(e))
    setPhase('')
    setRun('')
    request.current = ''
  }
  useEffect(() => {
    if (viewport.current) viewport.current.scrollTop = viewport.current.scrollHeight
  }, [lines, phase])
  useEffect(() => {
    let active = true
    let revision: number | undefined
    setReady(false)
    setPhase('')
    setRun('')
    setError('')
    request.current = ''
    if (!session.connected) return
    setLines([])
    const askHistory = (start = 0, step = 0) => {
      history.current = crypto.randomUUID()
      call('history', { request: history.current, session: id, start, step }).catch((e) => {
        if (active) fail(e)
      })
    }
    const receive = (event: Event) => {
      const m = (event as CustomEvent<Frame>).detail
      if (m.type === 'error') {
        fail(m.message || 'Hub 拒绝请求')
        return
      }
      if (
        m.type === 'subscribed' &&
        typeof m.session === 'object' &&
        m.session.session_id === id &&
        !m.replay_more
      ) {
        setReady(true)
        if (historyAvailable) askHistory()
        if (m.questions?.length) setPhase('请在 Hub 面板回答提问')
        return
      }
      if (m.session !== id) return
      if (m.type === 'confirmation') {
        setPhase(m.open ? '等待在 Hub 面板审批' : '执行中…')
        return
      }
      if (m.type === 'questions') {
        setPhase(m.questions?.length ? '请在 Hub 面板回答提问' : '执行中…')
        return
      }
      const env = m.envelope
      if (m.type !== 'event' || !env || env.session_id !== id) return
      const data = env.data
      if (env.event === 'history' && data.request_id === history.current && history.current) {
        if (revision !== undefined && data.revision !== revision) {
          revision = undefined
          askHistory()
          return
        }
        if (data.total > 30 && data.start === 0) {
          askHistory(data.total - 30)
          return
        }
        if (revision === undefined) setLines([])
        revision = data.revision
        for (const turn of data.turns ?? []) {
          if (!(turn.index === data.start && data.step) && !turn.internal_input)
            append('user', parts(turn.user))
          for (const step of turn.steps ?? []) append('assistant', parts(step.content))
        }
        if (data.next < data.total && (data.next > data.start || data.next_step > data.step))
          askHistory(data.next, data.next_step)
        else history.current = ''
        return
      }
      if (request.current && request.current !== env.request_id) return
      switch (env.event) {
        case 'input_admitted':
        case 'run_started':
          history.current = ''
          setRun(env.run_id)
          setPhase('思考中…')
          break
        case 'input_rejected':
          fail(data.message || 'Worker 拒绝输入')
          break
        case 'tool_calls':
          setPhase('正在使用工具…')
          break
        case 'tool_results':
          setPhase('思考中…')
          break
        case 'model_response':
          append('assistant', parts(data.content))
          break
        case 'run_finished':
          request.current = ''
          setRun('')
          setPhase('')
          if (data.status !== 'completed')
            append(
              'note',
              data.status === 'cancelled' ? '已取消本轮任务' : '本轮未完成，请在 Hub 检查运行日志。',
            )
          break
      }
    }
    feed.addEventListener('frame', receive)
    call('watch', { session: id }).catch((e) => {
      if (active) fail(e)
    })
    return () => {
      active = false
      feed.removeEventListener('frame', receive)
    }
  }, [id, session.connected, historyAvailable])
  async function power() {
    setPending(true)
    setError('')
    try {
      await call(session.connected ? 'stop' : 'start', { session: id })
    } catch (e) {
      fail(e)
    } finally {
      await refresh()
      setPending(false)
    }
  }
  async function send() {
    const text = draft.trim()
    if (!text || !ready || phase || request.current) return
    history.current = ''
    request.current = crypto.randomUUID()
    setPhase('正在发送…')
    setError('')
    try {
      await call('input', { session: id, request: request.current, text })
      append('user', text)
      setDraft('')
    } catch (e) {
      fail(e)
    }
  }
  const active = !!phase
  return (
    <section className="chat pane">
      <div className="toolbar">
        <span className={session.connected ? 'badge' : 'badge muted'}>
          {session.connected ? '已连接' : working ? '处理中' : '已停止'}
        </span>
        <small className="ellipsis">{session.spec.workerConfig}</small>
        <div className="grow" />
        <button onClick={permissions} disabled={!!(working || pending)}>
          <Shield />
          桌面权限
        </button>
        {session.can_start && (
          <button onClick={power} disabled={!!(pending || active || working)}>
            {session.connected ? (
              <>
                <Square />
                停止
              </>
            ) : (
              <>
                <Play />
                启动
              </>
            )}
          </button>
        )}
      </div>
      <div className="scroller transcript" ref={viewport}>
        {!lines.length && (
          <div className="welcome">
            <img src="/companion.svg" alt="" />
            <h2>{session.connected ? '有什么可以帮你？' : '会话已停止'}</h2>
            <p>
              {session.connected
                ? '输入消息开始对话。工具审批与提问在 Hub 面板处理。'
                : session.can_start
                  ? '启动本地 Worker 后可以继续对话。'
                  : '无法从配置库确认旧快照的目标，请从 Hub 启动此会话。'}
            </p>
          </div>
        )}
        {lines.map((m, i) => (
          <div key={i} className={'message ' + m.role}>
            {m.text}
          </div>
        ))}
        {phase && (
          <div className="thinking">
            <span className="dot" />
            {phase}
          </div>
        )}
      </div>
      {error && (
        <div role="alert" className="notice error">
          {error}
        </div>
      )}
      <div className="composer">
        <textarea
          rows={2}
          aria-label="消息"
          placeholder={ready ? '发送消息  ·  Shift + Enter 换行' : '等待 Worker 就绪…'}
          disabled={!ready}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              void send()
            }
          }}
        />
        {active ? (
          <button
            className="primary icon"
            title="取消任务"
            disabled={!run}
            onClick={() => call('cancel', { session: id, run }).catch(fail)}
          >
            <CircleStop />
          </button>
        ) : (
          <button
            className="primary icon"
            aria-label="发送"
            disabled={!draft.trim() || !ready}
            onClick={send}
          >
            <ArrowUp />
          </button>
        )}
      </div>
    </section>
  )
}

export function StartPage({ create, models }: { create: () => void; models: () => void }) {
  return (
    <section className="welcome pane">
      <img src="/companion.svg" alt="" />
      <h2>开始一段本地对话</h2>
      <p>选择已有会话，或先设置模型与工作目录。</p>
      <div className="row">
        <button onClick={models}>配置模型</button>
        <button className="primary" onClick={create}>
          <MessageSquare />
          新建会话
        </button>
      </div>
    </section>
  )
}
