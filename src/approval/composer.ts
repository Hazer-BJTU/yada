import { source, validRange } from './shared/fields.ts'
import { present } from './presentation.ts'
import type {
  Annotation,
  Contribution,
  Diff,
  FromPlugin,
  Highlight,
  Level,
  ReviewContext,
  ReviewModel,
  Section,
  Summary,
  TextRange,
} from './types.ts'

const severity: Record<Level, number> = { warning: 3, notice: 2, info: 1 }
function rank(a: Contribution, b: Contribution) {
  return (b.priority ?? 0) - (a.priority ?? 0) || a.plugin.localeCompare(b.plugin)
}
const byRange = (a: TextRange, b: TextRange) =>
  a.field.localeCompare(b.field) || a.start - b.start || a.end - b.end
const length = (r: TextRange) => r.end - r.start

function groupBy<T>(items: T[], key: (v: T) => string) {
  const groups = new Map<string, T[]>()
  for (const item of items) {
    const id = key(item)
    const list = groups.get(id)
    if (list) list.push(item)
    else groups.set(id, [item])
  }
  return groups
}

// A more specific style wins only on the intersection. Preserve the two outer pieces.
// Annotations are kept separately so a syntax color can never suppress a warning.
function styles(items: FromPlugin<Highlight>[]) {
  const result: FromPlugin<Highlight>[] = []
  const fields = groupBy(items, (item) => item.range.field)
  for (const [field, group] of fields) {
    const edges = group
      .flatMap((item) => [
        { at: item.range.start, enter: true, item },
        { at: item.range.end, enter: false, item },
      ])
      .sort((a, b) => a.at - b.at)
    const active = new Set<FromPlugin<Highlight>>()
    let start = 0
    for (const { at, enter, item } of edges) {
      if (at > start && active.size) {
        let best: FromPlugin<Highlight> | undefined
        for (const h of active) {
          if (
            !best ||
            length(h.range) < length(best.range) ||
            (length(h.range) === length(best.range) && rank(h, best) < 0)
          )
            best = h
        }
        if (best) result.push({ ...best, range: { field, start, end: at } })
      }
      if (enter) active.add(item)
      else active.delete(item)
      start = at
    }
  }
  return result.sort((a, b) => byRange(a.range, b.range))
}

// Pick a complete layout per field, not a mix of individual sections. Reject
// overlapping spans or a layout that would silently drop non-whitespace text.
function layout(context: ReviewContext, field: string, items: FromPlugin<Section>[]) {
  const text = source(context, field)!
  for (const group of groupBy(items, (s) => s.plugin).values()) {
    group.sort((a, b) => a.range.start - b.range.start)
    let end = 0
    const covers = group.every(({ range }) => {
      if (range.start < end || text.slice(end, range.start).trim()) return false
      end = range.end
      return true
    })
    if (covers && !text.slice(end).trim()) return group
  }
  return [{ kind: 'section' as const, plugin: '', range: { field, start: 0, end: text.length } }]
}

// A replacement view must be able to reproduce both original strings exactly.
function validDiff(context: ReviewContext, diff: Diff) {
  let before = '',
    after = '',
    removed = 0,
    added = 0
  for (const block of diff.blocks) {
    if (!['same', 'add', 'remove'].includes(block.kind)) return false
    for (const line of block.lines) {
      if (typeof line.text !== 'string' || !['LF', 'CRLF', ''].includes(line.ending)) return false
      if (line.parts && line.parts.map((p) => p.text).join('') !== line.text) return false
      const text = line.text + (line.ending === 'CRLF' ? '\r\n' : line.ending === 'LF' ? '\n' : '')
      if (block.kind !== 'add') before += text
      if (block.kind !== 'remove') after += text
      if (block.kind === 'remove') removed++
      if (block.kind === 'add') added++
    }
  }
  return (
    diff.before !== diff.after &&
    removed === diff.removed &&
    added === diff.added &&
    before === source(context, diff.before) &&
    after === source(context, diff.after)
  )
}

export function compose(
  original: ReviewContext,
  contributions: readonly Contribution[],
): ReviewModel | undefined {
  if (original.truncated) return
  const summaries = new Map<string, FromPlugin<Summary>>()
  const layouts = new Map<string, FromPlugin<Section>[]>()
  const highlights: FromPlugin<Highlight>[] = []
  const notes = new Map<string, FromPlugin<Annotation>>()
  const diffs: FromPlugin<Diff>[] = []
  const replaced = new Set<string>()

  for (const item of [...contributions].sort(rank)) {
    try {
      if ('range' in item && item.range && !validRange(original, item.range)) continue
      switch (item.kind) {
        case 'summary':
          if (typeof item.text === 'string' && item.text.trim() && !summaries.has(item.text))
            summaries.set(item.text, item)
          break
        case 'section': {
          const field = item.range.field
          const group = layouts.get(field) ?? []
          group.push(item)
          layouts.set(field, group)
          break
        }
        case 'highlight':
          if (typeof item.style === 'string' && length(item.range) > 0) highlights.push(item)
          break
        case 'annotation': {
          if (
            !Object.hasOwn(severity, item.level) ||
            typeof item.label !== 'string' ||
            (item.related && !item.related.every((link) => validRange(original, link))) ||
            (item.detail !== undefined && typeof item.detail !== 'string') ||
            !item.label.trim()
          )
            break
          const r = item.range
          const key = JSON.stringify([r?.field, r?.start, r?.end, item.related, item.label, item.detail])
          const previous = notes.get(key)
          if (!previous || severity[item.level] > severity[previous.level]) notes.set(key, item)
          break
        }
        case 'diff':
          if (replaced.has(item.before) || replaced.has(item.after) || !validDiff(original, item)) break
          diffs.push(item)
          replaced.add(item.before)
          replaced.add(item.after)
      }
    } catch {
      // Skip a bad contribution without discarding the other plugins' output.
    }
  }
  const annotations = [...notes.values()].sort(
    (a, b) => severity[b.level] - severity[a.level] || rank(a, b),
  )
  for (const { range } of [...highlights, ...annotations]) {
    if (range && !layouts.has(range.field)) layouts.set(range.field, [])
  }
  const sections = [...layouts].flatMap(([field, items]) =>
    replaced.has(field) ? [] : layout(original, field, items),
  )
  if (!sections.length && !diffs.length && !summaries.size && !annotations.length) return
  const all = [...summaries.values()]
  const layers = {
    original,
    summary: all[0],
    summaries: all,
    sections,
    highlights: styles(highlights),
    annotations,
    diffs,
  }
  return { ...layers, view: present(layers) }
}
