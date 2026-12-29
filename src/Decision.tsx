import { useState, useEffect, useLayoutEffect, useRef } from 'react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { invoke } from '@tauri-apps/api/core'
import {
  ChevronLeft,
  ChevronRight,
  Minus,
  PanelsLeftRight,
  ShieldQuestion,
  MessageCircleQuestion,
  ArrowLeft,
} from 'lucide-react'
import {
  describeRequest,
  type DecisionItem,
  type DecisionView,
  type PopupView,
  type DecisionSize,
} from './decisions'
import { usePanelAppearance, usePanelFrame } from './panelAppearance'
import type { ChatCommand } from './companionChat'

const win = getCurrentWindow()
const tell = (action: unknown) => win.emitTo('main', 'companion-action', action)
const hide = () => void tell('close_decision')
const title = (item: DecisionItem) =>
  item.kind === 'tool' ? describeRequest(item.prompt).title : '需要回答'

function Preview({ item }: { item: DecisionItem }) {
  if (item.kind === 'question') return <p className="question-text">{item.question.question}</p>
  const p = item.prompt
  const { command, path, cwd, diff, content, args, name } = describeRequest(p)
  const raw = !command && !path && !diff && !content
  return (
    <>
      {command && <pre className="command">{command}</pre>}
      {path && <div className="request-path">{path}</div>}
      {cwd && <small>工作目录　{cwd}</small>}
      {diff ? (
        <div className="difference">
          <pre>
            {diff.previous
              .split('\n')
              .map((s) => '- ' + s)
              .join('\n')}
          </pre>
          <pre>
            {diff.next
              .split('\n')
              .map((s) => '+ ' + s)
              .join('\n')}
          </pre>
        </div>
      ) : (
        content && <pre>{content}</pre>
      )}
      {raw ? (
        <pre>{args}</pre>
      ) : (
        <details>
          <summary>
            {p.arguments_truncated ? '部分参数' : '完整参数'} · {name}
          </summary>
          <pre>{args}</pre>
        </details>
      )}
      {!item.verified && <small>等待 Worker 身份核对</small>}
      {p.arguments_truncated && <p className="error">参数被截断，仅可拒绝。请核对完整调用。</p>}
    </>
  )
}

export function Decisions({
  data,
  inline = false,
  free = false,
  generation,
}: {
  data: DecisionView
  inline?: boolean
  free?: boolean
  generation?: number
}) {
  const { items, owner, target } = data
  const [selected, select] = useState(items[0].key)
  const [listing, list] = useState(false)
  const [drafts, write] = useState<Record<string, string>>({})
  const [armed, arm] = useState('')
  const [failure, fail] = useState('')
  const shell = useRef<HTMLElement>(null)
  const index = Math.max(
    0,
    items.findIndex((i) => i.key === selected),
  )
  const item = items[index]
  const firstItem = useRef(item.key)
  const text = drafts[item.key] ?? ''
  const disabled = item.busy || item.key !== armed
  const move = (to: number) => {
    select(items[(to + items.length) % items.length].key)
    list(false)
  }
  function send(command: ChatCommand) {
    if (disabled) return
    void tell({ owner, target, command }).catch((e) => fail(String(e)))
  }
  function decide(allow: boolean) {
    if (item.kind !== 'tool') return
    const p = item.prompt
    if (!item.verified || (allow && p.arguments_truncated)) return
    send({
      kind: 'decide',
      id: p.confirmation_id,
      session: p.session_id,
      worker: p.worker_id,
      run: p.run_id,
      allow,
    })
  }
  function answer(value: string | number) {
    if (item.kind === 'question') send({ kind: 'answer', id: item.question.question_id, value })
  }
  useLayoutEffect(() => {
    select(item.key)
    fail('')
    arm('')
    if (shell.current) shell.current.querySelector('.request-scroll')?.scrollTo(0, 0)
    const timer = window.setTimeout(() => arm(item.key), 320)
    return () => clearTimeout(timer)
  }, [item.key])
  useEffect(() => {
    if (items.length < 2) list(false)
    write((previous) => {
      const ids = Object.keys(previous)
      return ids.some((id) => !items.some((i) => i.key === id))
        ? Object.fromEntries(
            ids.filter((id) => items.some((i) => i.key === id)).map((id) => [id, previous[id]]),
          )
        : previous
    })
  }, [items])
  useLayoutEffect(() => {
    const panel = shell.current
    if (inline || !panel || !generation) return
    const nodes = Array.from(
      panel.querySelectorAll<HTMLElement>('.review-bar,.request-content,.review-actions'),
    )
    let last: DecisionSize | undefined
    const sizes = new Map<Element, ResizeObserverSize>()
    const observer = new ResizeObserver((entries) => {
      // Border boxes are unscaled layout pixels, even during the surface transition.
      for (const entry of entries) sizes.set(entry.target, entry.borderBoxSize[0])
      if (sizes.size !== nodes.length + 1) return
      const height = Math.ceil(nodes.reduce((n, el) => n + sizes.get(el)!.blockSize, 0))
      const width = Math.round(sizes.get(panel)!.inlineSize * window.devicePixelRatio)
      if (last?.width === width && last.height === height) return
      last = { generation, width, height }
      void win.emitTo('main', 'decision-height', last)
    })
    for (const node of [panel, ...nodes]) observer.observe(node, { box: 'border-box' })
    return () => observer.disconnect()
  }, [inline, listing, item.key, generation])
  useEffect(() => {
    if (!inline && !generation) return
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.keyCode === 229) return
      e.preventDefault()
      if (listing) list(false)
      else hide()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [listing, inline, generation])
  const question = item.kind === 'question' ? item.question : undefined
  return (
    <section ref={shell} className={'review-panel' + (inline ? ' inline' : '')} aria-label="待处理请求">
      <div
        className="review-bar"
        onMouseDown={(e) => {
          if (e.button === 0 && !(e.target as HTMLElement).closest('button')) void win.startDragging()
        }}
      >
        {listing ? (
          <button className="icon" aria-label="返回请求" onClick={() => list(false)}>
            <ArrowLeft />
          </button>
        ) : question ? (
          <MessageCircleQuestion />
        ) : (
          <ShieldQuestion />
        )}
        <strong className="ellipsis">{listing ? '待处理请求' : title(item)}</strong>
        <div className="grow" />
        {items.length > 1 && !listing && (
          <>
            <button className="icon" aria-label="上一项" onClick={() => move(index - 1)}>
              <ChevronLeft />
            </button>
            <button
              className="link count"
              title="请求列表"
              aria-label="请求列表"
              onClick={() => list(true)}
            >
              {index + 1} / {items.length}
            </button>
            <button className="icon" aria-label="下一项" onClick={() => move(index + 1)}>
              <ChevronRight />
            </button>
          </>
        )}
        {free && !inline && (
          <button
            className="icon"
            aria-label="重新贴靠"
            title="重新贴靠"
            onClick={() => void win.emitTo('main', 'decision-dock', null)}
          >
            <PanelsLeftRight />
          </button>
        )}
        <button className="icon" title="收起待处理请求" aria-label="收起待处理请求" onClick={hide}>
          <Minus />
        </button>
      </div>
      <div className="request-scroll scroller" key={listing ? 'list' : 'request:' + item.key}>
        <div className={'request-content' + (listing || item.key !== firstItem.current ? ' step' : '')}>
          {listing ? (
            items.map((entry, i) => (
              <button
                className={'queue-entry' + (item.key === entry.key ? ' selected' : '')}
                key={entry.key}
                onClick={() => move(i)}
              >
                <strong>{title(entry)}</strong>
                <span className="ellipsis">
                  {entry.kind === 'tool'
                    ? describeRequest(entry.prompt).summary
                    : entry.question.question}
                </span>
                <small className="ellipsis">
                  {entry.kind === 'tool' && entry.child ? '子代理 · ' : ''}
                  {entry.source}
                </small>
              </button>
            ))
          ) : (
            <>
              <small className="origin">
                {item.kind === 'tool' && item.child ? '子代理' : '会话'} · {item.source}
              </small>
              <Preview item={item} />
              {question?.options?.length ? (
                <div className="answer-options">
                  {question.options.map((choice, i) => (
                    <button key={i} disabled={disabled} onClick={() => answer(i)}>
                      {choice}
                    </button>
                  ))}
                </div>
              ) : null}
              {(failure || data.error) && (
                <div role="alert" className="error">
                  {failure || data.error}
                </div>
              )}
            </>
          )}
        </div>
      </div>
      {!listing &&
        (question ? (
          <form
            key={item.key}
            className="review-actions"
            onSubmit={(e) => {
              e.preventDefault()
              if (text.trim()) answer(text)
            }}
          >
            <input
              aria-label="填写回答"
              value={text}
              onChange={(e) => write({ ...drafts, [item.key]: e.target.value })}
              placeholder="输入回答…"
            />
            <button className="primary" disabled={disabled || !text.trim()}>
              回答
            </button>
          </form>
        ) : (
          item.kind === 'tool' && (
            <div key={item.key} className="review-actions">
              <button disabled={disabled || !item.verified} onClick={() => decide(false)}>
                拒绝
              </button>
              <button
                className="primary"
                disabled={disabled || !item.verified || item.prompt.arguments_truncated}
                onClick={() => decide(true)}
              >
                {item.busy
                  ? '处理中…'
                  : !item.verified
                    ? '待核实身份'
                    : item.prompt.arguments_truncated
                      ? '参数不完整'
                      : '仅允许这次'}
              </button>
            </div>
          )
        ))}
    </section>
  )
}

type Frame = { source: number; revision: number; popup: PopupView | null }
export function DecisionWindow() {
  const { content: popup, generation, receive, reveal, surface } = usePanelFrame<PopupView>()
  usePanelAppearance(popup?.data.skin)
  useEffect(() => {
    const bind = win.listen<Frame>('decision-view', ({ payload }) => receive(payload, payload.popup))
    const dpi = win.onScaleChanged(() => void win.emitTo('main', 'decision-screen', null))
    void bind.then(() => win.emitTo('main', 'decision-ready', null))
    return () => {
      void bind.then((off) => off())
      void dpi.then((off) => off())
    }
  }, [receive])
  const b = popup?.bounds
  useLayoutEffect(() => {
    if (!b || !generation) return
    let stale = false
    void invoke('set_chat_window', { generation, bounds: b, focus: false })
      .then(() => {
        if (!stale) reveal(generation)
      })
      .catch(() => {
        if (!stale) void tell('decision_failed')
      })
    return () => {
      stale = true
    }
  }, [generation, b?.x, b?.y, b?.width, b?.height, reveal])
  if (!popup) return null
  return (
    <div {...surface}>
      <Decisions
        key={popup.data.owner + ':' + popup.generation}
        generation={generation}
        free={popup.free}
        data={popup.data}
      />
    </div>
  )
}
