import type { ReviewContext, TextRange, TextStyle } from '../types.ts'
import { fieldOf, freezeTree } from './fields.ts'

export type Token = { readonly text: string; readonly range: TextRange; readonly kind?: TextStyle }
export type Statement = {
  readonly range: TextRange
  readonly tokens: readonly Token[]
  readonly words: readonly Token[]
  readonly pipe: boolean
}
type Script = { statements: readonly Statement[]; launcher?: string }
const cache = new WeakMap<ReviewContext, Script | undefined>()

export function literal(text: string) {
  return /^(['"]).*\1$/s.test(text) ? text.slice(1, -1) : text
}

export function processArgs({ tool }: ReviewContext) {
  const { executable, arguments: argv } = tool.arguments
  if (
    tool.name === 'spawn_process' &&
    typeof executable === 'string' &&
    Array.isArray(argv) &&
    argv.length <= 512 &&
    argv.every((v) => typeof v === 'string')
  )
    return { executable, argv: argv as readonly string[] }
}

function scriptSource(
  context: ReviewContext,
): { field: string; text: string; launcher?: string } | undefined {
  if (context.tool.name === 'run_command') return fieldOf(context, '/command', '/cmd')
  const proc = processArgs(context)
  if (!proc || !/(?:^|[\\/])pwsh(?:\.exe)?$/i.test(proc.executable)) return
  const { executable, argv } = proc
  if (
    argv.length >= 2 &&
    /^-(?:command|c)$/i.test(argv.at(-2)!) &&
    argv.slice(0, -2).every((flag) => /^-(?:noprofile|nop|nologo|noninteractive)$/i.test(flag))
  )
    return {
      field: '/arguments/' + (argv.length - 1),
      text: argv.at(-1)!,
      launcher: [executable, ...argv.slice(0, -1)].join(' '),
    }
}

// One immutable scan per request, independent of which plugins are installed.
export function scriptOf(context: ReviewContext): Script | undefined {
  if (!cache.has(context)) {
    const input = scriptSource(context)
    const statements = input && scan(input.field, input.text)
    cache.set(context, statements ? freezeTree({ statements, launcher: input.launcher }) : undefined)
  }
  return cache.get(context)
}

const keywords =
  /^(?:if|elseif|else|foreach|for|while|do|switch|function|param|return|exit|throw|try|catch|finally|break|continue)$/i
const pairs: Record<string, string> = { '(': ')', '[': ']', '{': '}' }

// Display-only scanning. Split at top-level separators and keep their spelling.
// An incomplete quote, script block or stop-parsing token falls back to the original.
function scan(field: string, source: string): Statement[] | undefined {
  const steps: Statement[] = []
  const stack: string[] = []
  let row: { tokens: Token[]; pipe: boolean } = { tokens: [], pipe: false }
  let words: Token[] = []
  let i = 0
  let start = 0
  let count = 0
  function add(text: string, kind?: Token['kind'], word = false) {
    const token: Token = { text, kind, range: { field, start, end: start + text.length } }
    row.tokens.push(token)
    if (word && !stack.length) words.push(token)
  }
  function flush() {
    if (row.tokens.at(-1)?.text.trim() === '') row.tokens.pop()
    if (row.tokens.length) {
      const offset = words[0]?.kind === 'variable' && words[1]?.text === '=' ? 2 : 0
      const invoked = row.tokens.some((t) => t.kind === 'operator' && t.text === '&')
      const args = words[offset]?.kind === 'string' && !invoked ? [] : words.slice(offset)
      const range = { field, start: row.tokens[0].range.start, end: row.tokens.at(-1)!.range.end }
      steps.push({ ...row, words: args, range })
    }
    row = { tokens: [], pipe: false }
    words = []
  }
  while (i < source.length) {
    if (++count > 6000 || steps.length > 500) return
    start = i
    const c = source[i]
    if (/\s/.test(c)) {
      while (i < source.length && /\s/.test(source[i])) i++
      const space = source.slice(start, i)
      if (!stack.length && /[\r\n]/.test(space) && words.length) flush()
      else if (row.tokens.length) add(space)
      continue
    }
    if (c === '#') {
      while (i < source.length && !/[\r\n]/.test(source[i])) i++
      add(source.slice(start, i), 'comment')
      continue
    }
    if (source.startsWith('<#', i)) {
      const end = source.indexOf('#>', i + 2)
      if (end === -1 || source.slice(i + 2, end).includes('<#')) return
      i = end + 2
      add(source.slice(start, i), 'comment')
      continue
    }
    if (source.startsWith('--%', i)) return
    if (c === '@' && /['"]/.test(source[i + 1]) && /[\r\n]/.test(source[i + 2])) {
      const end = source.indexOf('\n' + source[i + 1] + '@', i + 2)
      if (end === -1) return
      i = end + 3
      add(source.slice(start, i), 'string', true)
      continue
    }
    // Stream redirection such as 2>&1 is a single operator, not a background job.
    const redirect = /^(?:[1-6*])?>>?(?:&[1-6])?/.exec(source.slice(i, i + 5))
    if (redirect) {
      add(redirect[0], 'operator')
      i += redirect[0].length
      continue
    }
    if (c === '`' && /[\r\n]/.test(source[i + 1])) {
      i += source[i + 1] === '\r' && source[i + 2] === '\n' ? 3 : 2
      add(source.slice(start, i), 'operator')
      continue
    }
    if (pairs[c] || ')]}'.includes(c)) {
      if (pairs[c]) stack.push(pairs[c])
      else if (stack.pop() !== c) return
      add(c, 'operator')
      i++
      continue
    }
    if (c === ';' || c === '|' || c === '&') {
      const op = c !== ';' && source[i + 1] === c ? c + c : c
      i += op.length
      if (!stack.length && op !== ';' && op !== '&') {
        if (words.length) flush()
        row.pipe = op === '|'
      }
      add(op, 'operator')
      if (!stack.length && (op === ';' || (op === '&' && words.length))) flush()
      continue
    }

    // Keep quotes within an argument (including --option="text") in the same word.
    let quote = ''
    while (i < source.length) {
      const ch = source[i]
      if (ch === '`' && quote !== "'") {
        if (++i >= source.length) return
      } else if (quote) {
        if (quote === ch) {
          if (source[i + 1] === ch) i++
          else quote = ''
        }
      } else if (ch === '"' || ch === "'") quote = ch
      else if (ch === '@' && /['"]/.test(source[i + 1]) && /[\r\n]/.test(source[i + 2])) break
      else if (/[\s;|&>()[\]{}]/.test(ch)) break
      i++
    }
    if (quote || start === i) return
    const value = source.slice(start, i)
    let kind: Token['kind']
    if (/^['"]/.test(value)) kind = 'string'
    else if (value.startsWith('$')) kind = 'variable'
    else if (/^--?\w/.test(value)) kind = 'option'
    else if (/^\d+(\.\d+)?$/.test(value)) kind = 'number'
    else if (keywords.test(value)) kind = 'keyword'
    else if (value === '=') kind = 'operator'
    add(value, kind, true)
  }
  if (stack.length) return
  flush()
  if (steps.length) return steps
}
