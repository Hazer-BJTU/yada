import { diffLines, diffWordsWithSpace } from 'diff'

import type { DiffBlock as Block, DiffLine as Line, ReviewPlugin } from '../types.ts'
import { editFields } from '../shared/fields.ts'

function lines(value: string): Line[] {
  return (value.match(/.*?\n|.+$/gs) ?? []).map((s) => {
    const ending = s.endsWith('\r\n') ? 'CRLF' : s.endsWith('\n') ? 'LF' : ''
    return { text: s.replace(/\r?\n$/, ''), ending }
  })
}

function compare(a: Line, b: Line) {
  if (a.ending !== b.ending) a.showEnding = b.showEnding = true
  if (a.text.length + b.text.length > 1600) return
  const changes = diffWordsWithSpace(a.text, b.text, { maxEditLength: 48, timeout: 4 })
  if (!changes?.some((part) => !part.added && !part.removed)) return
  a.parts = changes
    .filter((part) => !part.added)
    .map((part) => ({ text: part.value, changed: !!part.removed }))
  b.parts = changes
    .filter((part) => !part.removed)
    .map((part) => ({ text: part.value, changed: !!part.added }))
}

export function editReview(previous: string, next: string) {
  // Bound both the line search and the number of secondary comparisons on the UI thread.
  const changes = diffLines(previous, next, { maxEditLength: 384, timeout: 30 })
  if (!changes) return
  const blocks: Block[] = []
  let added = 0,
    removed = 0,
    budget = 64
  for (const part of changes) {
    const rows = lines(part.value)
    const last = blocks.at(-1)
    if (part.added) {
      added += rows.length
      if (last?.kind === 'remove' && rows.length === last.lines.length) {
        for (let i = 0; i < rows.length && budget > 0; i++, budget--) compare(last.lines[i], rows[i])
      }
    }
    if (part.removed) removed += rows.length
    blocks.push({ kind: part.added ? 'add' : part.removed ? 'remove' : 'same', lines: rows })
  }
  return { added, removed, blocks }
}

export const textEdit: ReviewPlugin = {
  id: 'text-edit',
  name: '文本编辑',
  match(context) {
    return !!editFields(context)
  },
  analyze(context) {
    const { before, after } = editFields(context)!
    const diff = editReview(before.text, after.text)
    if (!diff) return []
    const text = !diff.added && !diff.removed ? '文本相同' : !after.text ? '删除片段' : '文本差异'
    return [
      { kind: 'summary', text, priority: 20 },
      { kind: 'diff', before: before.field, after: after.field, ...diff },
    ]
  },
}
