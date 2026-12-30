import { useState } from 'react'
import type { Annotation, Fragment, Presentation, ReviewRow } from '../types'

function Text({ fragments }: { fragments: Fragment[] }) {
  return fragments.map(({ text, style, level, changed }, i) => {
    const content = changed ? <mark key={i}>{text}</mark> : text
    return style || level ? (
      <span key={i} data-token={style} data-emphasis={level}>
        {content}
      </span>
    ) : (
      content
    )
  })
}

export function Notes({ notes, selected }: { notes: Annotation[]; selected?: Annotation }) {
  return notes.map((note, i) => (
    <span
      className="command-note"
      key={i}
      data-tone={note.level}
      data-active={selected === note || undefined}
    >
      {note.label}
      {note.detail && <span className="note-detail"> · {note.detail}</span>}
    </span>
  ))
}

function tone(notes: Annotation[]) {
  return notes.some((n) => n.level === 'warning')
    ? 'warning'
    : notes.some((n) => n.level === 'notice')
      ? 'notice'
      : undefined
}

function Sections({ rows, selected }: { rows: ReviewRow[]; selected?: Annotation }) {
  let number = 0
  return (
    <div className="command-list">
      {rows.map(({ label, indent, fragments, notes }, i) => (
        <div
          key={i}
          className={'command-row' + (indent ? ' pipe' : '')}
          style={indent ? { paddingLeft: 10 * Math.min(4, indent) } : undefined}
          data-tone={tone(notes)}
          data-current={(!!selected && notes.includes(selected)) || undefined}
        >
          <span className="command-no" aria-hidden>
            {indent ? '' : ++number}
          </span>
          <div className="command-body">
            {label && <small>{label}</small>}
            <pre>
              <Text fragments={fragments} />
            </pre>
            <Notes notes={notes} selected={selected} />
          </div>
        </div>
      ))}
    </div>
  )
}

type Block = Presentation['edits'][number]['blocks'][number]
function Rows({ kind, lines, selected }: Block & { selected?: Annotation }) {
  return lines.map(({ fragments, notes, ending }, i) => (
    <div
      key={i}
      className={'edit-row ' + kind}
      data-current={(!!selected && notes.includes(selected)) || undefined}
    >
      <span aria-hidden>{kind === 'add' ? '+' : kind === 'remove' ? '−' : ' '}</span>
      <code>
        <Text fragments={fragments} />
        {ending && <small>{ending}</small>}
      </code>
      <Notes notes={notes} selected={selected} />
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

export function Content({ view, selected }: { view: Presentation; selected?: Annotation }) {
  return (
    <>
      {!!view.rows.length && <Sections rows={view.rows} selected={selected} />}
      {view.edits.map((edit) => (
        <div className="edit-lines" key={edit.before}>
          {view.edits.length > 1 && (
            <small>
              {edit.before} → {edit.after}　+{edit.added} −{edit.removed}
            </small>
          )}
          {edit.blocks.map(({ kind, lines }, i) => {
            if (kind !== 'same' || lines.length <= 6 || lines.some((l) => l.notes.length))
              return <Rows key={i} kind={kind} lines={lines} selected={selected} />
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
