import { useMemo, useState } from 'react'
import type { describeRequest } from '../decisions'
import { enhance } from './index'
import { Content, Notes } from './components/Content'
import { Hint } from './components/Hint'

type Request = ReturnType<typeof describeRequest>

const labels = new Map([
  ['working_directory', '工作目录'],
  ['cwd', '工作目录'],
  ['workdir', '工作目录'],
  ['expected_runtime_milliseconds', '初始等待'],
  ['description', '说明'],
  ['environment', '环境变量'],
  ['inherit_environment', '继承环境'],
  ['auto_release', '自动释放'],
])

function Parameters({ fields }: { fields: Request['remaining'] }) {
  if (!fields.length) return null
  return (
    <div className="request-parameters">
      {fields.map(([name, value]) => {
        const plain = typeof value === 'string' && !!value.trim()
        const display = plain ? value : JSON.stringify(value)
        const ms = name === 'expected_runtime_milliseconds' && typeof value === 'number'
        return (
          <Hint
            key={name}
            className="request-parameter"
            tip={
              <>
                <strong>{name}</strong>
                <pre>{plain ? value : JSON.stringify(value, null, 2)}</pre>
              </>
            }
          >
            <span className="parameter-key ellipsis">{labels.get(name) ?? name}</span>
            <span className="ellipsis">
              {display}
              {ms && ' ms'}
            </span>
          </Hint>
        )
      })}
    </div>
  )
}

export function ToolPreview({ request }: { request: Request }) {
  const { name, path, args, diff, command, content, context } = request
  const { truncated, tool } = context
  // Repeated panel updates can recreate a prompt with identical display text.
  const result = useMemo(() => enhance(context), [name, args, tool.type, tool.security, truncated])
  const [original, showOriginal] = useState(false)
  const view = result?.view
  const edit = view?.edits[0]
  const primary = path || command || content || diff || view?.rows.length || edit
  return (
    <div className="tool-preview">
      {truncated && <p className="error">参数被截断，仅可拒绝。请核对完整调用。</p>}
      {path && <div className="request-path">{path}</div>}
      {result?.summary && (
        <div className="review-summary">
          <span className="ellipsis">{result.summary.text}</span>
          {edit && (
            <>
              <span className="add">+{edit.added}</span>
              <span className="remove">−{edit.removed}</span>
              <button
                type="button"
                className="link"
                onClick={(e) => {
                  showOriginal(!original)
                  e.currentTarget.closest('.request-scroll')?.scrollTo(0, 0)
                }}
              >
                {original ? '查看差异' : '查看原文'}
              </button>
            </>
          )}
        </div>
      )}
      {view && <Notes notes={view.global} />}
      {view && !original && <Content view={view} />}
      {command && !view?.rows.length && <pre className="command">{command}</pre>}
      {diff && (!edit || original) && (
        <div className="difference">
          <small>替换前</small>
          <pre>{diff.previous || '（空文本）'}</pre>
          <small>替换后</small>
          <pre>{diff.next || '（空文本）'}</pre>
        </div>
      )}
      {content && <pre>{content}</pre>}
      {primary ? <Parameters fields={request.remaining} /> : <pre>{args}</pre>}
    </div>
  )
}
