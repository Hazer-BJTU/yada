import type { HistoryInputCursor, HistoryPage } from '@hazer-bjtu/simplex-hub/ui'

export type Line = {
  role: 'user' | 'assistant' | 'note'
  text: string
  source?: string
  batch?: number
  tools?: number
}

export function parts(value: unknown): string {
  if (!Array.isArray(value)) return ''
  return value
    .map((p) =>
      p?.type === 'text' && typeof p.raw === 'string'
        ? p.raw
        : p?.modality
          ? '〔' + p.modality + '〕'
          : '',
    )
    .join('')
}

export type PageCursor = { start: number; step: number; cursor?: HistoryInputCursor }
export const beginning = (): PageCursor => ({ start: 0, step: 0 })

export class History {
  revision?: number
  total = 0
  first = 0
  lines: Line[] = []
  next: PageCursor = beginning()
  private incoming?: Line
  private steps = new Set<number>()
  private turn = -1

  constructor(readonly limit = 50) {}

  consume(page: HistoryPage): 'restart' | 'more' | 'done' {
    const { start, step, cursor } = this.next
    if (
      page.start !== start ||
      page.step !== step ||
      (this.revision !== undefined && this.revision !== page.revision) ||
      (cursor?.part ?? 0) !== (page.user_cursor?.part ?? 0) ||
      (cursor?.offset ?? 0) !== (page.user_cursor?.offset ?? 0)
    )
      return 'restart'
    if (
      !Number.isSafeInteger(page.total) ||
      !Number.isSafeInteger(page.next) ||
      !Array.isArray(page.turns)
    )
      throw Error('无效的历史页')
    this.revision = page.revision
    this.total = page.total
    if (start === 0 && !cursor && !step && page.total > this.limit) {
      this.first = page.total - this.limit
      this.next = { start: this.first, step: 0 }
      return 'more'
    }
    for (const turn of page.turns) {
      const continued = this.turn === turn.index
      if (!continued) {
        this.turn = turn.index
        this.steps.clear()
        this.incoming = undefined
        if (!turn.internal_input) {
          this.incoming = { role: 'user', text: parts(turn.user), source: turn.source?.request_id }
          this.lines.push(this.incoming)
        }
      } else if (
        this.incoming &&
        page.user_cursor &&
        (page.user_cursor.part || page.user_cursor.offset)
      ) {
        // The worker already sliced UTF-8 at a valid boundary. Preserve part separators exactly.
        this.incoming.text += parts(turn.user)
      }
      for (const step of turn.steps ?? []) {
        if (this.steps.has(step.index)) continue
        this.steps.add(step.index)
        const text = parts(step.content)
        if (text || step.tool_calls) this.lines.push({ role: 'assistant', text, tools: step.tool_calls })
      }
    }
    if (page.next >= page.total) return 'done'
    const input = page.next_user_cursor
    const forward =
      page.next > start ||
      (page.next === start &&
        (page.next_step > step ||
          (page.next_step === step &&
            input &&
            (input.part > (cursor?.part ?? 0) ||
              (input.part === (cursor?.part ?? 0) && input.offset > (cursor?.offset ?? 0))))))
    if (!forward) throw Error('历史游标没有前进，请刷新会话')
    this.next = { start: page.next, step: page.next_step, cursor: input }
    return 'more'
  }
}
