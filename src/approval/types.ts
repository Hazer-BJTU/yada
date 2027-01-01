export interface ReviewContext {
  readonly tool: {
    readonly name: string
    readonly type?: string
    readonly security?: string
    readonly arguments: Readonly<Record<string, unknown>>
  }
  readonly truncated: boolean
}

// JSON Pointer into tool.arguments. Offsets are half-open UTF-16 indices
// in the original string, before whitespace, quotes or line endings are displayed.
export type TextRange = { field: string; start: number; end: number }
export type TextStyle =
  | 'command'
  | 'keyword'
  | 'string'
  | 'variable'
  | 'option'
  | 'comment'
  | 'operator'
  | 'number'
  | 'emphasis'
export type Level = 'info' | 'notice' | 'warning'
type Base = { priority?: number }
export type Summary = Base & { kind: 'summary'; text: string }
export type Section = Base & {
  kind: 'section'
  range: TextRange
  // Adjacent literal arguments share one display row, without being re-tokenized.
  format?: 'argument'
}
export type Highlight = Base & { kind: 'highlight'; range: TextRange; style: TextStyle }
export type Annotation = Base & {
  kind: 'annotation'
  range?: TextRange
  // Other tokens that open this explanation without inheriting the emphasis.
  related?: TextRange[]
  level: Level
  label: string
  detail?: string
}
export type DiffLine = {
  text: string
  ending: string
  parts?: { text: string; changed: boolean }[]
  showEnding?: boolean
}
export type DiffBlock = { kind: 'same' | 'remove' | 'add'; lines: DiffLine[] }
export type Diff = Base & {
  kind: 'diff'
  before: string
  after: string
  blocks: DiffBlock[]
  added: number
  removed: number
}

export type ReviewContribution = Summary | Section | Highlight | Annotation | Diff
export interface ReviewPlugin {
  id: string
  name: string
  match(context: ReviewContext): boolean
  analyze(context: ReviewContext): ReviewContribution[]
}

// The registry assigns provenance. A plugin cannot impersonate another plugin.
export type FromPlugin<T> = T & { plugin: string }
export type Contribution = FromPlugin<ReviewContribution>

export type Fragment = {
  text: string
  style?: TextStyle
  level?: Level
  notes?: Annotation[]
  changed?: boolean
}
export type ReviewRow = {
  fragments: Fragment[]
  notes: Annotation[]
}
export type ReviewLayers = {
  original: ReviewContext
  summary?: FromPlugin<Summary>
  summaries: FromPlugin<Summary>[]
  sections: FromPlugin<Section>[]
  highlights: FromPlugin<Highlight>[]
  annotations: FromPlugin<Annotation>[]
  diffs: FromPlugin<Diff>[]
}
export type Presentation = {
  rows: ReviewRow[]
  edits: {
    before: string
    after: string
    added: number
    removed: number
    blocks: { kind: DiffBlock['kind']; lines: (ReviewRow & { ending?: string })[] }[]
  }[]
  global: Annotation[]
}
export type ReviewModel = ReviewLayers & { view: Presentation }
