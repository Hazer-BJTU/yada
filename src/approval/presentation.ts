import { source } from './shared/fields.ts'
import type {
  Annotation,
  DiffLine,
  Fragment,
  Level,
  Presentation,
  ReviewLayers,
  ReviewRow,
  TextRange,
  TextStyle,
} from './types.ts'

// Each layer uses offsets into the original field, never the pretty-printed JSON.
// The Hub bounds the display copy. Index once so rendering a long script does
// not rescan all highlights for every row.
type Field = {
  text: string
  styles: (TextStyle | undefined)[]
  levels: (Level | undefined)[]
  notes: Map<number, Annotation[]>
}

export function present(model: ReviewLayers): Presentation {
  const fields = new Map<string, Field>()
  const placed = new Set<Annotation>()
  function field(path: string): Field {
    let item = fields.get(path)
    if (!item) {
      const text = source(model.original, path)!
      item = { text, styles: new Array(text.length), levels: new Array(text.length), notes: new Map() }
      fields.set(path, item)
    }
    return item
  }
  for (const { range, style } of model.highlights)
    field(range.field).styles.fill(style, range.start, range.end)
  for (const note of [...model.annotations].reverse()) {
    const r = note.range
    if (!r) continue
    const data = field(r.field)
    if (note.level !== 'info') data.levels.fill(note.level, r.start, r.end)
    const notes = data.notes.get(r.start) ?? []
    notes.unshift(note)
    data.notes.set(r.start, notes)
  }

  function rowFor(range: TextRange, line?: DiffLine, other?: TextRange): ReviewRow {
    const { start, end } = range
    const data = field(range.field)
    const peer = other && field(other.field)
    const notes: Annotation[] = []
    const fragments: Fragment[] = []
    const changed: boolean[] = line?.parts ? new Array(end - start) : []
    let offset = 0
    for (const part of line?.parts ?? []) {
      const next = offset + part.text.length
      if (part.changed) changed.fill(true, offset, next)
      offset = next
    }
    const text = data.text.slice(start, end)
    for (let i = 0; i < text.length; i++) {
      const style = data.styles[start + i] ?? (other && peer?.styles[other.start + i])
      const own = data.levels[start + i],
        second = other && peer?.levels[other.start + i]
      const level = second === 'warning' ? second : (own ?? second)
      const last = fragments.at(-1)
      if (last && last.style === style && last.level === level && !!last.changed === !!changed[i])
        last.text += text[i]
      else fragments.push({ text: text[i], style, level, changed: changed[i] })
      if (data.notes.has(start + i)) notes.push(...data.notes.get(start + i)!)
      if (peer && other && peer.notes.has(other.start + i))
        notes.push(...peer.notes.get(other.start + i)!)
    }
    for (const note of notes) placed.add(note)
    return { fragments, notes, indent: 0 }
  }

  const rows: ReviewRow[] = []
  let argumentsRow: ReviewRow | undefined
  for (const section of model.sections) {
    const row = rowFor(section.range)
    if (section.format === 'argument') {
      const { field: path, start, end } = section.range
      const arg = field(path).text.slice(start, end)
      if (!arg || /[\s"']/.test(arg)) {
        row.fragments = [
          { text: '"' },
          ...row.fragments.map((f) => ({ ...f, text: JSON.stringify(f.text).slice(1, -1) })),
          { text: '"' },
        ]
      }
      if (argumentsRow) {
        argumentsRow.fragments.push({ text: ' ' }, ...row.fragments)
        argumentsRow.notes.push(...row.notes)
      } else {
        argumentsRow = row
        rows.push(row)
      }
    } else {
      argumentsRow = undefined
      rows.push({ ...row, indent: section.indent ?? 0, label: section.label })
    }
  }
  const edits = model.diffs.map((diff) => {
    let old = 0,
      next = 0
    const blocks = diff.blocks.map(({ kind, lines }) => ({
      kind,
      lines: lines.map((line) => {
        const size = line.text.length
        const a = { field: diff.before, start: old, end: old + size }
        const b = { field: diff.after, start: next, end: next + size }
        const row = rowFor(kind === 'add' ? b : a, line, kind === 'same' ? b : undefined)
        const width = size + (line.ending === 'CRLF' ? 2 : line.ending === 'LF' ? 1 : 0)
        if (kind !== 'add') old += width
        if (kind !== 'remove') next += width
        return { ...row, ending: line.showEnding ? line.ending || '无换行' : undefined }
      }),
    }))
    return { ...diff, blocks }
  })
  const global = model.annotations.filter((n) => !placed.has(n))
  const ordered = [
    ...global,
    ...rows.flatMap((r) => r.notes),
    ...edits.flatMap((d) => d.blocks.flatMap((b) => b.lines.flatMap((l) => l.notes))),
  ]
  const warnings = ordered.filter((n) => n.level === 'warning')
  const targets = warnings.length ? warnings : ordered.filter((n) => n.level === 'notice')
  return { rows, edits, global, targets }
}
