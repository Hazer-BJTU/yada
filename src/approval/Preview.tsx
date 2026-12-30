import { useMemo, useLayoutEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import type { describeRequest } from '../decisions'
import { enhance } from './index'
import type { Annotation, ReviewModel } from './types'
import { Content, Notes } from './components/Content'

type Request = ReturnType<typeof describeRequest>

function Original({ request }: { request: Request }) {
  const { command, diff, content } = request
  return (
    <>
      {command && <pre className="command">{command}</pre>}
      {diff ? (
        <div className="difference">
          <small>替换前</small>
          <pre>{diff.previous}</pre>
          <small>替换后</small>
          <pre>{diff.next || '（空文本）'}</pre>
        </div>
      ) : (
        content && <pre>{content}</pre>
      )}
    </>
  )
}

function Summary({
  model,
  original,
  toggle,
  selected,
  jump,
}: {
  model: ReviewModel
  original: boolean
  toggle: () => void
  selected?: Annotation
  jump: (note: Annotation) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const { view } = model
  const important = view.targets
  const focus = selected ? important.indexOf(selected) : -1
  const single = model.diffs.length === 1 ? model.diffs[0] : undefined
  const primary = model.summary?.text ?? '审批预览'
  return (
    <div className="review-summary">
      <div className="summary-line">
        {model.summaries.length > 1 ? (
          <button
            type="button"
            className="link summary-more"
            aria-expanded={expanded}
            title={expanded ? '收起摘要' : '展开其他摘要'}
            onClick={() => setExpanded(!expanded)}
          >
            <span className="ellipsis">{primary}</span>
            {expanded ? <ChevronUp /> : <ChevronDown />}
          </button>
        ) : (
          <span title={primary} className="ellipsis">
            {primary}
          </span>
        )}
        {single && (
          <>
            <span className="add">+{single.added}</span>
            <span className="remove">−{single.removed}</span>
          </>
        )}
        {!!important.length &&
          !original &&
          (view.rows.length > 1 || !!view.edits.length || important.length > 1) && (
            <button
              type="button"
              className="link ellipsis"
              data-tone={important[0].level}
              aria-label="定位下一处重点"
              title={important.map((n) => n.label).join('、')}
              onClick={() => jump(important[(focus + 1) % important.length])}
            >
              ↓{' '}
              {important.length === 1
                ? important[0].label.split(' · ')[0]
                : focus >= 0
                  ? focus + 1 + ' / ' + important.length
                  : important.length + ' 处重点'}
            </button>
          )}
        {!!(view.rows.length || view.edits.length) && (
          <button type="button" className="link switch-review" onClick={toggle}>
            {original ? (view.edits.length ? '查看差异' : '查看分段') : '查看原文'}
          </button>
        )}
      </div>
      {expanded && (
        <div className="more-summaries">
          {model.summaries.slice(1).map((summary) => (
            <div className="other-summary" key={summary.text}>
              {summary.text}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export function ToolPreview({ request }: { request: Request }) {
  const { name, path, cwd, args, diff, command, content, context } = request
  const { truncated, tool } = context
  // Repeated panel updates can recreate a prompt with identical display text.
  const result = useMemo(() => enhance(context), [name, args, tool.type, tool.security, truncated])
  const [original, showOriginal] = useState(false)
  const [focus, setFocus] = useState<{ note: Annotation }>()
  const selected = focus?.note
  const body = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (focus)
      body.current?.querySelector('.command-note[data-active]')?.scrollIntoView({ block: 'center' })
  }, [focus])
  const plain = original || !result || !(result.view.rows.length || result.view.edits.length)
  const showArgs = plain && !command && !diff && !content && !path
  return (
    <div ref={body}>
      {truncated && <p className="error">参数被截断，仅可拒绝。请核对完整调用。</p>}
      {path && <div className="request-path">{path}</div>}
      {cwd && <small className="request-cwd">工作目录　{cwd}</small>}
      {result && (
        <>
          <Summary
            model={result}
            original={original}
            selected={selected}
            jump={(note) => setFocus({ note })}
            toggle={() => {
              setFocus(undefined)
              showOriginal(!original)
              body.current?.closest('.request-scroll')?.scrollTo(0, 0)
            }}
          />
          {!original && <Notes notes={result.view.global} selected={selected} />}
        </>
      )}
      {plain ? <Original request={request} /> : <Content view={result.view} selected={selected} />}
      {showArgs ? (
        <pre>{args}</pre>
      ) : (
        <details>
          <summary>
            {truncated ? '部分参数' : '完整参数'} · {name}
          </summary>
          <pre>{args}</pre>
        </details>
      )}
    </div>
  )
}
