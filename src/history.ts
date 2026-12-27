import type { HistoryInputCursor, HistoryPage } from '@hazer-bjtu/simplex-hub/ui'

export type Boundary = { turn: number; step: number }
export type Line = {
  role: 'user' | 'assistant' | 'note'
  text: string
  at?: Boundary
  live?: number
  source?: string
  batch?: number
}

export function parts(value: unknown): string {
  if (!Array.isArray(value)) return ''
  return value
    .filter(
      (p) =>
        !['reasoning', 'thinking', 'tool_call', 'tool_result'].includes(p?.type) &&
        !['reasoning', 'thinking'].includes(p?.modality),
    )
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
  lines: Line[] = []
  next: PageCursor = beginning()
  private firstTurn = 0
  private endTurn?: number
  private tail: Line[] = []
  private trimmed = false
  get hasOlder() {
    return this.trimmed || this.firstTurn > 0
  }
  private incoming?: Line
  private steps = new Set<number>()
  private turn = -1

  constructor(
    readonly limit = 30,
    readonly before?: Boundary,
  ) {}

  private push(line: Line) {
    this.lines.push(line)
    if (this.lines.length > this.limit) {
      this.lines.shift()
      this.trimmed = true
    }
  }

  // Hub pages count turns. An internal or tool-only turn can have no visible
  // messages, so scan the preceding block when the requested page is short.
  private finish(): 'more' | 'done' {
    for (const line of this.tail) this.push(line)
    this.tail = []
    if (!this.firstTurn || this.lines.length >= this.limit) return 'done'
    this.endTurn = this.firstTurn
    this.firstTurn = Math.max(0, this.endTurn - this.limit)
    this.next = { start: this.firstTurn, step: 0 }
    this.turn = -1
    this.tail = this.lines
    this.lines = []
    return 'more'
  }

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
    const end =
      this.endTurn ??
      (this.before
        ? Math.min(page.total, this.before.turn + (this.before.step >= 0 ? 1 : 0))
        : page.total)
    if (start === 0 && !cursor && !step && end > this.limit) {
      this.firstTurn = end - this.limit
      this.next = { start: this.firstTurn, step: 0 }
      return 'more'
    }
    for (const turn of page.turns) {
      if (turn.index >= end) return this.finish()
      const continued = this.turn === turn.index
      if (!continued) {
        this.turn = turn.index
        this.steps.clear()
        this.incoming = undefined
        if (!turn.internal_input) {
          this.incoming = {
            role: 'user',
            text: parts(turn.user),
            source: turn.source?.request_id,
            at: { turn: turn.index, step: -1 },
          }
          if (this.incoming.text) this.push(this.incoming)
        }
      } else if (
        this.incoming &&
        page.user_cursor &&
        (page.user_cursor.part || page.user_cursor.offset)
      ) {
        // The worker already sliced UTF-8 at a valid boundary. Preserve part separators exactly.
        const fragment = parts(turn.user)
        if (!this.incoming.text && fragment) this.push(this.incoming)
        this.incoming.text += fragment
      }
      for (const step of turn.steps ?? []) {
        if (this.before && turn.index === this.before.turn && step.index >= this.before.step)
          return this.finish()
        if (this.steps.has(step.index)) continue
        this.steps.add(step.index)
        const text = parts(step.content)
        if (text.trim())
          this.push({ role: 'assistant', text, at: { turn: turn.index, step: step.index } })
      }
    }
    if (page.next >= end) return this.finish()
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
