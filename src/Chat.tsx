import { useEffect, useRef, useState } from 'react'
import { confirm } from '@tauri-apps/plugin-dialog'
import {
  ArrowUp,
  CircleStop,
  MessageSquare,
  Play,
  Shield,
  Square,
  Mic,
  Plus,
  PanelRight,
  X,
  RefreshCw,
  Trash2,
  Undo2,
  Settings2,
} from 'lucide-react'
import { call, describe } from './api'
import type { Session } from './api'
import type { OperatorQuestion, ConfirmationPrompt } from '@hazer-bjtu/simplex-hub/ui'
import { Companion } from './Companion'
import { deliveryLabels } from './conversation'
import type { Conversation } from './conversation'
import type { Dictation } from './voice'

function Question({ q, view }: { q: OperatorQuestion; view: Conversation }) {
  const [text, set] = useState('')
  const disabled = view.busy(q.question_id)
  return (
    <section className="prompt">
      <strong>需要你回答</strong>
      <p>{q.question}</p>
      <div className="actions">
        {q.options?.map((o, i) => (
          <button key={i} disabled={disabled} onClick={() => view.answer(q, i)}>
            {o}
          </button>
        ))}
      </div>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault()
          if (text.trim()) view.answer(q, text)
        }}
      >
        <input
          aria-label="填写回答"
          value={text}
          onChange={(e) => set(e.target.value)}
          placeholder="也可以直接回答"
        />
        <button type="submit" disabled={!text.trim() || disabled}>
          回答
        </button>
      </form>
    </section>
  )
}

function ChildApproval({
  view,
  child,
  prompt,
}: {
  view: Conversation
  child: Session
  prompt: ConfirmationPrompt
}) {
  const [busy, set] = useState(false)
  const respond = async (allow: boolean) => {
    if (busy) return
    set(true)
    try {
      await call('confirm', {
        parent: view.id,
        session: child.session_id,
        worker: prompt.worker_id,
        run: prompt.run_id,
        prompt: prompt.confirmation_id,
        request: crypto.randomUUID(),
        allow,
      })
    } catch (e) {
      view.report(e)
      set(false)
    }
  }
  const disabled =
    busy ||
    !prompt.verified ||
    prompt.state !== 'awaiting-decision' ||
    child.identity?.worker_id !== prompt.worker_id
  return (
    <section className="prompt">
      <strong>子代理请求 · {prompt.call?.name}</strong>
      <small>{child.session_id}</small>
      <pre>{JSON.stringify(prompt.call?.arguments, null, 2)}</pre>
      {prompt.arguments_truncated && <p>参数未完整显示</p>}
      <div className="row">
        <div className="grow" />
        <button disabled={disabled} onClick={() => respond(false)}>
          拒绝
        </button>
        <button
          className="primary"
          disabled={disabled || prompt.arguments_truncated}
          onClick={() => respond(true)}
        >
          仅允许这次
        </button>
      </div>
    </section>
  )
}

function Requests({ view }: { view: Conversation }) {
  return (
    <>
      {view.prompts.map((p) => {
        const verified = p.verified && p.state === 'awaiting-decision' && view.worker === p.worker_id
        return (
          <section key={p.confirmation_id} className="prompt approval">
            <strong>工具请求 · {p.call?.name || '未知工具'}</strong>
            <small>
              {p.session_id} · {p.call?.security} · {verified ? '已核对 Worker' : '等待身份核对'}
            </small>
            <pre>{JSON.stringify(p.call?.arguments, null, 2)}</pre>
            {p.arguments_truncated && <p>参数只显示了一部分，不能在这里批准。</p>}
            <div className="row">
              <div className="grow" />
              <button
                disabled={!verified || view.busy(p.confirmation_id)}
                onClick={() => view.decide(p, false)}
              >
                拒绝
              </button>
              <button
                className="primary"
                disabled={!verified || !!p.arguments_truncated || view.busy(p.confirmation_id)}
                onClick={() => view.decide(p, true)}
              >
                仅允许这次
              </button>
            </div>
          </section>
        )
      })}
      {view.questions.map((q) => (
        <Question key={q.question_id} q={q} view={view} />
      ))}
    </>
  )
}

export const voiceLabels = {
  idle: '语音输入',
  requesting: '等待麦克风',
  recording: '停止并转写',
  transcribing: '正在转写…',
}
function Details({
  view,
  childrenSessions,
  close,
  rebind,
  remove,
}: {
  view: Conversation
  childrenSessions: Session[]
  close: () => void
  rebind: () => void
  remove: () => void
}) {
  const s = view.session
  const [logs, setLogs] = useState('')
  const [check, setCheck] = useState('')
  async function load() {
    try {
      const result = await call<{ lines?: string[] }>('logs', { session: view.id })
      setLogs(result.lines?.join('\n') || '暂无输出')
    } catch (e) {
      setLogs(describe(e))
    }
  }
  async function inspect() {
    try {
      const r = await call<{
        deliveryMode?: string
        observationBlocked?: string
        inputBlocked?: string
        warning?: string
      }>('desktopCheck', { session: view.id })
      setCheck(
        [
          r.deliveryMode === 'direct'
            ? '直接返回截图'
            : r.deliveryMode === 'reference'
              ? '路径引用'
              : '未启用桌面工具',
          r.observationBlocked,
          r.inputBlocked,
          r.warning,
        ]
          .filter(Boolean)
          .join(' · '),
      )
    } catch (e) {
      setCheck(describe(e))
    }
  }
  return (
    <div className="inspector scroller">
      <div className="row">
        <h2>会话详情</h2>
        <div className="grow" />
        <button className="icon" title="关闭详情" onClick={close}>
          <X />
        </button>
      </div>
      <p>{s.session_id}</p>
      <small>模型 · {s.spec.model || s.spec.workerConfig}</small>
      <small>
        启动 · {s.spec.launchConfig} / {s.spec.workerConfig}
      </small>
      <small>Worker · {s.identity?.worker_id || '未连接'}</small>
      <small>
        运行中追加 ·{' '}
        {view.meta.capabilities.includes('steer') && s.worker_capabilities?.includes('steer')
          ? '支持'
          : '暂不可用'}
      </small>
      <div className="actions">
        <button disabled={s.connected} onClick={rebind}>
          <Settings2 />
          更新快照
        </button>
        <button disabled={s.connected} onClick={remove}>
          <Trash2 />
          删除会话
        </button>
      </div>
      <h3>桌面访问</h3>
      <small>
        {s.computer_use?.access.observe ? '可查看主屏幕' : '未授权截图'} ·{' '}
        {s.computer_use?.access.mouse ? '鼠标已启用' : '鼠标关闭'} ·{' '}
        {s.computer_use?.access.keyboard ? '键盘已启用' : '键盘关闭'}
      </small>
      <button onClick={inspect}>检查配置</button>
      {check && <p>{check}</p>}
      {view.plan && (
        <>
          <h3>任务计划</h3>
          <pre>{view.plan}</pre>
        </>
      )}
      <h3>子代理 · {childrenSessions.length}</h3>
      {childrenSessions.map((c) => (
        <p key={c.session_id}>
          {c.session_id} · {c.subagent?.lifecycle} · {c.subagent?.health}
        </p>
      ))}
      <h3>最近工具 · {view.mem.tools.length}</h3>
      {[...view.mem.tools].reverse().map((t) => (
        <details key={t.id}>
          <summary>
            {t.name} · {t.result === undefined ? '已调用' : '已返回'}
          </summary>
          <pre>{JSON.stringify(t.args, null, 2)}</pre>
          {t.result && <pre>{t.result}</pre>}
        </details>
      ))}
      <h3>进程日志</h3>
      <button onClick={load}>
        <RefreshCw />
        获取最近日志
      </button>
      {logs && <pre>{logs}</pre>}
    </div>
  )
}

export function Chat({
  view,
  refresh,
  permissions,
  rebind,
  removed,
  sessions,
  quick,
  releaseQuick,
  voice,
}: {
  view: Conversation
  refresh: () => Promise<void>
  permissions: () => void
  rebind: () => void
  removed: () => void
  sessions: Session[]
  quick: boolean
  releaseQuick: () => void
  voice: Dictation
}) {
  const session = view.session,
    id = view.id
  const viewport = useRef<HTMLDivElement>(null)
  const [pending, setPending] = useState(false)
  const [details, setDetails] = useState(false)
  const [error, fail] = useState('')
  const cleanup = session.process?.process_group_cleanup_pending || session.child_job_cleanup_pending
  const working = ['starting', 'stopping'].includes(session.process?.state ?? '') || cleanup
  const target = view.target
  const lines = view.mem.lines
  const draft = view.mem.draft
  const sending = view.action === 'blocked' || !draft.trim() || quick || voice.stage !== 'idle'
  const steer = view.action === 'steer'
  const blocked = view.run && !steer
  const outbox = view.unsettled
  const children = sessions.filter((s) => s.kind === 'headless' && s.subagent?.parent === id)
  const attention =
    view.prompts.length +
    view.questions.length +
    children.reduce((n, c) => n + (c.confirmations?.length ?? 0), 0)
  const send = () => {
    if (!sending) view.submit(draft, target)
  }
  useEffect(() => {
    if (!working) return
    const timer = window.setTimeout(() => void refresh(), 850)
    return () => clearTimeout(timer)
  }, [working, session, refresh])
  useEffect(() => {
    const el = viewport.current
    if (el) el.scrollTop = el.scrollHeight
  }, [lines.length, attention, view.status, outbox.length])
  async function power() {
    setPending(true)
    fail('')
    try {
      await call(session.connected ? 'stop' : 'start', { session: id })
    } catch (e) {
      fail(describe(e))
    } finally {
      await refresh()
      setPending(false)
    }
  }
  async function remove() {
    if (
      !(await confirm('删除会话 ' + id + ' 会请求 Hub 清理会话数据和托管存储，无法撤销。', {
        title: '确认删除',
        kind: 'warning',
        okLabel: '删除',
        cancelLabel: '取消',
      }))
    )
      return
    try {
      await call('remove', { session: id, created: session.created_at })
      removed()
      await refresh()
    } catch (e) {
      fail(describe(e))
    }
  }
  return (
    <section className="chat pane">
      <div className="toolbar">
        <span className={session.connected ? 'badge' : 'badge muted'}>
          {session.connected ? '已连接' : working ? '处理中' : '已停止'}
        </span>
        <small className="ellipsis">{session.spec.model || session.spec.workerConfig}</small>
        <div className="grow" />
        <button onClick={permissions} disabled={!!(working || pending)}>
          <Shield />
          桌面权限
        </button>
        {session.can_start || session.connected ? (
          <button onClick={power} disabled={!!(pending || view.run || working)}>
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
        ) : (
          <button onClick={rebind} disabled={!!working}>
            绑定配置
          </button>
        )}
        <button className="icon" title="会话详情" onClick={() => setDetails(!details)}>
          <PanelRight />
        </button>
      </div>
      <div className="scroller transcript" ref={viewport}>
        {view.older > 0 && (
          <button className="link" onClick={() => view.loadHistory(true)}>
            加载更早的 {Math.min(50, view.older)} 轮
          </button>
        )}
        {!lines.length && !attention && !outbox.length && (
          <div className="welcome">
            <Companion />
            <h2>{session.connected ? '有什么可以帮你？' : '会话已停止'}</h2>
            <p>
              {session.connected
                ? '输入消息开始对话。'
                : session.can_start
                  ? '启动本地 Worker 后可以继续对话。'
                  : '请确认本机启动与模型配置，更新快照后启动。'}
            </p>
          </div>
        )}
        {lines.map((m, i) => (
          <div key={i} className={'message ' + m.role}>
            {m.batch && <small className="receipt">已合入本轮 · {m.batch} 条</small>}
            {m.text}
            {!!m.tools && (
              <button className="tool-chip" onClick={() => setDetails(true)}>
                {m.tools} 次工具调用 ↗
              </button>
            )}
          </div>
        ))}
        {outbox.map((j) => (
          <div className="delivery" key={j.request}>
            <div className="row">
              <small>
                {deliveryLabels[j.status]}
                {j.reason ? ' · ' + j.reason : ''}
              </small>
              <div className="grow" />
              {!['sending', 'forwarded', 'pending'].includes(j.status) && (
                <>
                  {j.text && !quick && (
                    <button
                      className="icon"
                      title="放回草稿"
                      onClick={() => {
                        view.setDraft(draft + (draft ? '\n' : '') + j.text)
                        view.dismiss(j)
                      }}
                    >
                      <Undo2 />
                    </button>
                  )}
                  <button className="icon" title="移除此提示" onClick={() => view.dismiss(j)}>
                    <X />
                  </button>
                </>
              )}
            </div>
            <div>{j.text || '其他面板的追加消息'}</div>
          </div>
        ))}
        {view.status && session.connected && (
          <div className="thinking">
            <span className="dot" />
            {view.status}
            {view.pending > 0 ? ' · 待合入 ' + view.pending + ' 条' : ''}
          </div>
        )}
        <Requests view={view} />
        {children.map((c) =>
          c.confirmations?.map((p) => (
            <ChildApproval key={p.confirmation_id} child={c} view={view} prompt={p} />
          )),
        )}
      </div>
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
              view.clearError()
            }}
          >
            <X />
          </button>
        </div>
      )}
      {quick ? (
        <button className="resume" onClick={releaseQuick}>
          正在悬浮窗编辑 · 返回此处
        </button>
      ) : (
        <>
          {voice.stage !== 'idle' && (
            <div className="chat-hint row">
              <small>{voiceLabels[voice.stage]}</small>
              <button className="link" onClick={voice.cancel}>
                取消听写
              </button>
            </div>
          )}
          <div className="composer">
            <textarea
              rows={2}
              aria-label="消息"
              value={draft}
              placeholder={
                !session.connected
                  ? '启动后可发送，草稿会保留'
                  : steer
                    ? '补充当前任务的要求…'
                    : blocked
                      ? '当前任务无法追加，草稿会保留'
                      : '发送消息  ·  Shift + Enter 换行'
              }
              onChange={(e) => view.setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                  e.preventDefault()
                  send()
                }
              }}
            />
            <button
              className={'icon voice ' + voice.stage}
              title={voiceLabels[voice.stage]}
              aria-label={voiceLabels[voice.stage]}
              disabled={['requesting', 'transcribing'].includes(voice.stage)}
              onClick={() => voice.toggle(view)}
            >
              {voice.stage === 'recording' ? <Square /> : <Mic />}
            </button>
            {view.run && (
              <button
                className="icon cancel-run"
                title="取消任务"
                aria-label="取消任务"
                disabled={view.cancelling}
                onClick={() => view.cancel()}
              >
                <CircleStop />
              </button>
            )}
            <button
              className="primary icon"
              aria-label={steer ? '追加' : '发送'}
              title={steer ? '追加到当前任务' : '发送'}
              disabled={sending}
              onClick={send}
            >
              {steer ? <Plus /> : <ArrowUp />}
            </button>
          </div>
        </>
      )}
      {details && (
        <Details
          view={view}
          childrenSessions={children}
          close={() => setDetails(false)}
          rebind={rebind}
          remove={remove}
        />
      )}
    </section>
  )
}

export function StartPage({ create, models }: { create: () => void; models: () => void }) {
  return (
    <section className="welcome pane">
      <Companion />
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
