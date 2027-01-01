import { useState } from 'react'
import type { Annotation, Fragment, Presentation } from '../types'
import { Hint } from './Hint'

function Text({ fragments }: { fragments: Fragment[] }) {
  return fragments.map(({ text, style, level, notes, changed }, i) => {
    const content = changed ? <mark key={i}>{text}</mark> : text
    return style || notes ? (
      <span key={i} data-token={style} data-emphasis={level}>
        {notes ? <Hint tip={<Notes notes={notes} />}>{content}</Hint> : content}
      </span>
    ) : (
      content
    )
  })
}

export function Notes({ notes }: { notes: Annotation[] }) {
  return notes.map((note, i) => (
    <span className="command-note" key={i} data-tone={note.level}>
      {note.label}
      {note.detail && <small>{note.detail}</small>}
    </span>
  ))
}

type Block = Presentation['edits'][number]['blocks'][number]
function Rows({ kind, lines }: Block) {
  return lines.map(({ fragments, ending }, i) => (
    <div key={i} className={'edit-row ' + kind}>
      <span aria-hidden>{kind === 'add' ? '+' : kind === 'remove' ? '−' : ' '}</span>
      <code>
        <Text fragments={fragments} />
        {ending && <small>{ending}</small>}
      </code>
    </div>
  ))
}

function Unchanged({ lines }: Pick<Block, 'lines'>) {
  const [expanded, setExpanded] = useState(false)
  return (
    <details onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary>中间 {lines.length} 行未更改</summary>
      {expanded && <Rows kind="same" lines={lines} />}
    </details>
  )
}

export function Content({ view }: { view: Presentation }) {
  return (
    <>
      {view.rows.map(({ fragments }, i) => (
        <pre className="command" key={i}>
          <Text fragments={fragments} />
        </pre>
      ))}
      {view.edits.map((edit) => (
        <div className="edit-lines" key={edit.before}>
          {view.edits.length > 1 && (
            <small>
              {edit.before} → {edit.after}　+{edit.added} −{edit.removed}
            </small>
          )}
          {edit.blocks.map(({ kind, lines }, i) => {
            if (kind !== 'same' || lines.length <= 6 || lines.some((l) => l.notes.length))
              return <Rows key={i} kind={kind} lines={lines} />
            return (
              <div key={i}>
                <Rows kind={kind} lines={lines.slice(0, 2)} />
                <Unchanged lines={lines.slice(2, -2)} />
                <Rows kind={kind} lines={lines.slice(-2)} />
              </div>
            )
          })}
        </div>
      ))}
    </>
  )
}
