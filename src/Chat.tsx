import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowUp,
  CircleStop,
  Square,
  Mic,
  Plus,
  PanelRight,
  X,
  Undo2,
  Settings2,
  MessageSquare,
  ChevronDown,
  Box,
  Brain,
  ShieldCheck,
  RefreshCw,
} from 'lucide-react'
import type { OperatorQuestion, ConfirmationPrompt } from '@hazer-bjtu/simplex-hub/ui'
import { deliveryLabels } from './conversation'
import type { ChatCommand, ChatSnapshot } from './companionChat'
import type { ChoiceKey } from './turnOptions'

type Dispatch = (command: ChatCommand) => Promise<void>
type Props = { view: ChatSnapshot; dispatch: Dispatch }

const effortLabels = new Map(
  Object.entries({
    none: '关闭',
    minimal: '最低',
    low: '低',
    medium: '中',
    high: '高',
    xhigh: '极高',
    max: '最高',
    auto: '自动',
  }),
)
const approvalLabels = new Map(Object.entries({ ask: '每次询问', approve: '自动批准', deny: '自动拒绝' }))

function TurnControls({ view, dispatch, fail }: Props & { fail: (e: string) => void }) {
  const { menu, connected } = view
  const next = view.run ? '下轮任务生效' : '下次发送生效'
  const loading = connected && menu.state === 'loading'
  function picker(
    key: ChoiceKey,
    label: string,
    values: string[],
    value: string,
    empty: string,
    detail: string,
  ) {
    const Icon = key === 'model' ? Box : key === 'approval' ? ShieldCheck : Brain
    const display = (v: string) =>
      key === 'model' ? v : ((key === 'approval' ? approvalLabels : effortLabels).get(v) ?? v)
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
        title={
          label +
          ' · ' +
          (value ? display(value) : empty) +
          ' · ' +
          (disabled
            ? !connected
              ? '会话已停止'
              : loading
                ? '正在读取选项'
                : '当前 Worker 未提供其他选项'
            : detail + '，' + next)
        }
      >
        <Icon aria-hidden />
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
    <div className="turn-options" role="group" aria-label="下轮任务设置">
      {view.run && (
        <span className="next-turn" title={next}>
          下轮
        </span>
      )}
      {picker(
        'model',
        '模型',
        menu.model.values,
        menu.model.value,
        view.model || '默认模型',
        '使用当前服务提供的模型',
      )}
      {picker(
        'reasoning_effort',
        '思考强度',
        menu.effort.values,
        menu.effort.value,
        loading ? '强度' : menu.effort.values.length ? '默认强度' : '无强度选项',
        '调整模型的推理深度',
      )}
      {picker(
        'approval',
        '审批规则',
        menu.modes,
        menu.approval,
        '每次询问',
        '仅适用于需要确认的工具调用',
      )}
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
    </div>
  )
}

function Question({ q, view, dispatch }: Props & { q: OperatorQuestion }) {
  const [text, set] = useState('')
  const disabled = view.busy.includes(q.question_id)
  return (
    <section className="prompt">
      <strong>需要你回答</strong>
      <p>{q.question}</p>
      <div className="actions">
        {q.options?.map((o, i) => (
          <button
            key={i}
            disabled={disabled}
            onClick={() => dispatch({ kind: 'answer', id: q.question_id, value: i })}
          >
            {o}
          </button>
        ))}
      </div>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault()
          if (text.trim()) dispatch({ kind: 'answer', id: q.question_id, value: text })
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

function Approval({
  view,
  dispatch,
  worker,
  prompt: p,
  child,
}: Props & {
  worker?: string | null
  prompt: ConfirmationPrompt
  child?: boolean
}) {
  const verified = p.verified && p.state === 'awaiting-decision' && worker === p.worker_id
  const disabled = !verified || view.busy.includes(p.confirmation_id)
  function decide(allow: boolean) {
    void dispatch({
      kind: 'decide',
      id: p.confirmation_id,
      session: p.session_id,
      run: p.run_id,
      worker: p.worker_id,
      allow,
    })
  }
  return (
    <section className="prompt approval">
      <strong>
        {child ? '子代理请求' : '工具请求'} · {p.call?.name || '未知工具'}
      </strong>
      <small>
        {p.session_id} · {p.call?.security} · {verified ? '已核对 Worker' : '等待身份核对'}
      </small>
      <pre>{JSON.stringify(p.call?.arguments, null, 2)}</pre>
      {p.arguments_truncated && <p>参数只显示了一部分，不能在这里批准。</p>}
      <div className="row">
        <div className="grow" />
        <button disabled={disabled} onClick={() => decide(false)}>
          拒绝
        </button>
        <button
          className="primary"
          disabled={disabled || !!p.arguments_truncated}
          onClick={() => decide(true)}
        >
          仅允许这次
        </button>
      </div>
    </section>
  )
}

export const voiceLabels = {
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

export function Chat({
  view,
  dispatch,
  focus,
  ctrlEnter,
  autoSend,
  preview,
  close,
  manage,
  drag,
}: Props & {
  focus: number
  ctrlEnter: boolean
  autoSend: boolean
  preview: string
  close: () => void
  manage: () => void
  drag: () => void
}) {
  const [details, setDetails] = useState(false)
  const [draft, setDraft] = useState(view.draft)
  const [sending, setSending] = useState(false)
  const [error, fail] = useState('')
  const serial = useRef(view.serial)
  const field = useRef<HTMLTextAreaElement>(null)
  const viewport = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const page = useRef<{ height: number; top: number; older: number } | undefined>(undefined)
  const { status, lines, questions, prompts, children, voice, connected, unsettled: outbox } = view
  const attention = prompts.length + questions.length + children.reduce((n, c) => n + c.prompts.length, 0)
  const steer = view.action === 'steer'
  const voiceHint = autoSend ? (steer ? '结束后追加语音' : '结束后发送语音') : '结束后写入草稿'
  const blocked = view.run && !steer
  const disabled = view.action === 'blocked' || !draft.trim() || sending || voice !== 'idle'
  useEffect(() => {
    field.current?.focus()
  }, [focus])
  useLayoutEffect(() => {
    if (view.serial >= serial.current) {
      setDraft(view.draft)
      setSending(false)
    }
  }, [view.serial, view.draft])
  useLayoutEffect(() => {
    const el = viewport.current
    if (!el) return
    if (page.current && view.older < page.current.older) {
      el.scrollTop = page.current.top + el.scrollHeight - page.current.height
      page.current = undefined
    } else if (follow.current || attention) {
      el.scrollTop = el.scrollHeight
    }
  }, [lines.length, view.older, status, attention, outbox.length])
  function edit(text: string, kind: 'draft' | 'send' = 'draft') {
    setDraft(text)
    if (kind === 'send') {
      follow.current = true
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
        onScroll={(e) => {
          const el = e.currentTarget
          follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 42
        }}
      >
        {view.older > 0 && (
          <button
            className="link"
            onClick={() => {
              const el = viewport.current
              if (el) page.current = { height: el.scrollHeight, top: el.scrollTop, older: view.older }
              void dispatch({ kind: 'older' })
            }}
          >
            加载更早的 {Math.min(50, view.older)} 轮
          </button>
        )}
        {!lines.length && !attention && !outbox.length && (
          <div className="welcome">
            <MessageSquare />
            <h2>{connected ? '有什么可以帮你？' : '会话已停止'}</h2>
            {connected ? <p>{view.model}</p> : <button onClick={manage}>前往会话管理</button>}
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
                </>
              )}
            </div>
            <div>{j.text || '其他面板的追加消息'}</div>
          </div>
        ))}
        {status && connected && (
          <div className="thinking">
            <span className="dot" />
            {view.status}
            {view.pending > 0 ? ' · 待合入 ' + view.pending + ' 条' : ''}
          </div>
        )}

        {prompts.map((p) => (
          <Approval
            key={p.confirmation_id}
            prompt={p}
            view={view}
            worker={view.worker}
            dispatch={dispatch}
          />
        ))}
        {questions.map((q) => (
          <Question key={q.question_id} q={q} view={view} dispatch={dispatch} />
        ))}
        {children.map((c) =>
          c.prompts.map((p) => (
            <Approval
              child
              key={p.confirmation_id}
              prompt={p}
              view={view}
              worker={c.worker}
              dispatch={dispatch}
            />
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
          <button className="link" onClick={() => void dispatch({ kind: 'cancelVoice' })}>
            取消听写
          </button>
        </div>
      )}
      <div className="composer">
        <div className="composer-line">
          <textarea
            ref={field}
            readOnly={sending}
            rows={2}
            aria-label="消息"
            value={draft}
            placeholder={
              !connected
                ? '启动后可发送，草稿会保留'
                : steer
                  ? '补充当前任务的要求…'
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
          <button
            className={'icon voice ' + voice}
            title={voiceLabels[voice] + ' · ' + voiceHint}
            aria-label={voiceLabels[voice]}
            disabled={['requesting', 'transcribing'].includes(voice)}
            onClick={() => void dispatch({ kind: 'mic' })}
          >
            {voice === 'recording' ? <Square /> : <Mic />}
          </button>
          {view.run && (
            <button
              className="icon cancel-run"
              title="取消任务"
              aria-label="取消任务"
              disabled={view.cancelling}
              onClick={() => void dispatch({ kind: 'cancel' })}
            >
              <CircleStop />
            </button>
          )}
          <button
            className="primary icon"
            aria-label={steer ? '追加' : '发送'}
            title={steer ? '追加到当前任务' : '发送'}
            disabled={disabled}
            onClick={send}
          >
            {steer ? <Plus /> : <ArrowUp />}
          </button>
        </div>
        <TurnControls view={view} dispatch={dispatch} fail={fail} />
      </div>

      {details && <Details view={view} close={() => setDetails(false)} />}
    </section>
  )
}
