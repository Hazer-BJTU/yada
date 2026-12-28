import type { Status } from './activity.ts'

export const bubbleModes = {
  both: '思考、中间回复与动作',
  thought: '仅思考片段',
  reply: '仅中间回复',
  action: '仅动作片段',
  status: '仅显示状态',
  off: '关闭气泡',
}
export type BubbleKind =
  | 'thought'
  | 'reply'
  | 'read'
  | 'edit'
  | 'command'
  | 'agent'
  | 'computer'
  | 'tool'
  | 'wait'
  | 'done'
  | 'failed'
export type BubbleLine = { kind: BubbleKind; text: string; dots?: boolean; until?: number }
export type BubbleOptions = { bubbleMode: string; bubblePrivacy: boolean }
export type Cue = BubbleLine & { until: number; action?: ActionHint }
type ActionHint = {
  kind: BubbleKind
  detail: string
  count: number
  at: number
}
export const canThink = (mode: string) => mode === 'both' || mode === 'thought'
export const canShowReply = (mode: string) => mode === 'both' || mode === 'reply'
export const canDescribe = (mode: string) => mode === 'both' || mode === 'action'

// Both previews use the same privacy rules. Only inspect display text from
// the Hub, never provider extras, tool arguments or results.
const sensitive =
  /[<>{}\x00-\x08\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]|(?:api[ _-]?key|access[ _-]?key|bearer|token|secret|password|passphrase|credentials?|cookie|密钥|令牌|口令|密码|私钥|验证码|身份证)|\b(?:sk|ghp|github_pat|xoxb)[_-]|[A-Za-z0-9_+=-]{26,}/i
const privateDetail =
  /[\\/@$`|=]|[A-Z]:|(?:\d[ -]?){7}|\b(?:cmd|pwsh|powershell|curl|npm|pip|git|cargo|ssh|python|node|sudo|bash)\s|\b(?:\d{1,3}\.){3}\d{1,3}\b/i

function displayText(value: unknown): string {
  if (!value || typeof value !== 'object') return ''
  const part = value as Record<string, unknown>
  if (
    part.omitted ||
    part.type !== 'text' ||
    (part.modality && part.modality !== 'text') ||
    typeof part.raw !== 'string'
  )
    return ''
  return part.raw
}

function firstSentence(value: string, privacy: boolean): string {
  const raw = value.trim().slice(0, 512)
  const sentence = raw.split(/[\r\n]|(?<=[。！？])|(?<=[.!?])\s/)[0].trim()
  if (!sentence || sensitive.test(sentence) || (privacy && privateDetail.test(sentence))) return ''
  const words = sentence
    .replace(/^[#*\s-]+/, '')
    .replaceAll('**', '')
    .replace(/\s+/g, ' ')
  if (!/[\p{L}]/u.test(words)) return ''
  const chars = Array.from(words)
  return chars.length > 72 ? chars.slice(0, 71).join('') + '…' : words
}

export function thoughtPreview(value: unknown, privacy: boolean): string {
  return firstSentence(displayText(value), privacy)
}

type ResponsePreview = { reasoning?: unknown; content?: unknown; tool_calls?: number; invokes?: unknown }

export function enqueueResponse(
  cues: Cue[] | undefined,
  data: ResponsePreview | undefined,
  now: number,
  { bubbleMode, bubblePrivacy }: BubbleOptions,
) {
  if (!data) return cues
  const thought = canThink(bubbleMode) ? thoughtPreview(data.reasoning, bubblePrivacy) : ''
  if (thought) cues = enqueue(cues, { kind: 'thought', text: thought }, now)

  // The same committed response tells us whether it proposed a tool.
  // A later tool event can arrive after a different step or be omitted.
  const count = data.tool_calls ?? (Array.isArray(data.invokes) ? data.invokes.length : 0)
  if (
    !canShowReply(bubbleMode) ||
    !Number.isSafeInteger(count) ||
    count < 1 ||
    !Array.isArray(data.content)
  )
    return cues
  let raw = ''
  for (const part of data.content) {
    raw += displayText(part).slice(0, 512 - raw.length)
    if (raw.length >= 512) break
  }
  const text = firstSentence(raw, bubblePrivacy)
  return text && text !== thought ? enqueue(cues, { kind: 'reply', text }, now) : cues
}

function filename(path: unknown, privacy: boolean) {
  if (typeof path !== 'string') return ''
  const name = path.split(/[\\/]/).at(-1) ?? ''
  if (
    !name ||
    name.length > 48 ||
    /^\.(?:env|ssh)|\.(?:pem|key|pfx|kdbx)$|^id_(?:rsa|ed|ecdsa)/i.test(name) ||
    sensitive.test(name) ||
    privateDetail.test(name)
  )
    return ''
  // In privacy mode, only familiar public project file names may appear.
  if (
    privacy &&
    !/^(?:package\.json|cargo\.toml|tsconfig\.json|readme(?:\.\w+)?\.md|pyproject\.toml|cmakelists\.txt|go\.mod|makefile)$/i.test(
      name,
    )
  )
    return ''
  return name
}
function tool(call: unknown, privacy: boolean): Pick<ActionHint, 'kind' | 'detail'> {
  const { name, arguments: fields } = (call ?? {}) as {
    name?: string
    arguments?: Record<string, unknown>
  }
  switch (name) {
    case 'read_file':
    case 'read_text':
      return { kind: 'read', detail: filename(fields?.path, privacy) }
    case 'str_replace_edit':
    case 'write_file':
    case 'edit_file':
    case 'create_file':
      return { kind: 'edit', detail: filename(fields?.path, privacy) }
    case 'run_command':
    case 'spawn_process':
    case 'ptc_execute':
    case 'send_process': {
      const cmd = typeof fields?.command === 'string' ? fields.command.trim() : ''
      const detail =
        /^(?:(?:npm|yarn|pnpm|cargo|go|dotnet)(?: run)? test|(?:python -m )?pytest)(?:\s|$)/i.test(cmd)
          ? '项目测试'
          : /^(?:npm|yarn|pnpm|cargo|go|dotnet)(?: run)? build(?:\s|$)/i.test(cmd)
            ? '项目构建'
            : name === 'spawn_process'
              ? '子进程'
              : name === 'ptc_execute'
                ? '脚本'
                : '命令'
      return { kind: 'command', detail }
    }
    case 'subagent_fork':
    case 'subagent_send':
    case 'subagent_receive':
      return { kind: 'agent', detail: '' }
    case 'computer_act':
    case 'computer_observe':
      return { kind: 'computer', detail: name === 'computer_observe' ? '查看桌面' : '操作桌面' }
    default:
      return { kind: 'tool', detail: '' }
  }
}
function actionPreview(
  data: unknown,
  last: ActionHint | undefined,
  at: number,
  privacy: boolean,
): ActionHint | undefined {
  if (!Array.isArray(data) || !data.length) return
  const batch = data.filter((c) => typeof c?.name === 'string').map((c) => tool(c, privacy))
  if (!batch.length) return
  const first = batch[0]
  const kind = batch.every((c) => c.kind === first.kind) ? first.kind : 'tool'
  const count = batch.length + (last?.kind === kind && at - last.at < 950 ? last.count : 0)
  return { kind, detail: count === 1 ? first.detail : '', count, at }
}
function describeAction(h: ActionHint) {
  const { kind, count, detail } = h
  const multi = count > 1
  switch (kind) {
    case 'read':
      return multi ? '读取 ' + count + ' 个文件' : '读取' + (detail ? ' ' + detail : '文件')
    case 'edit':
      return multi ? '处理 ' + count + ' 项文件修改' : '修改' + (detail ? ' ' + detail : '文件')
    case 'command':
      return multi
        ? '处理 ' + count + ' 项命令请求'
        : detail === '子进程'
          ? '启动子进程'
          : '运行' + detail
    case 'agent':
      return multi ? '处理 ' + count + ' 项子代理请求' : '与子代理协作'
    case 'computer':
      return detail || '操作桌面'
    default:
      return multi ? '处理 ' + count + ' 项工具请求' : '调用工具'
  }
}

// Keep the current cue and two more. In a burst, preserve model text
// before generic tool labels. Break ties by dropping the oldest waiter.
const priority = (line: BubbleLine) => (line.kind === 'thought' ? 2 : line.kind === 'reply' ? 1 : 0)

export function enqueue(
  cues: Cue[] | undefined,
  line: BubbleLine,
  now: number,
  action?: ActionHint,
): Cue[] {
  const live = cues?.filter((c) => c.until > now) ?? []
  const last = live.at(-1)
  if (last?.kind === line.kind && last.text === line.text) return live
  if (action && last?.action?.kind === action.kind && action.at - last.action.at < 950) {
    live[live.length - 1] = { ...line, action, until: last.until }
    return live
  }
  const duration = priority(line) ? Math.min(3200, 2100 + Array.from(line.text).length * 30) : 2000
  live.push({ ...line, action, until: (last?.until ?? now) + duration })
  if (live.length > 3) {
    let drop = 1
    for (let i = 2; i < live.length; i++) {
      if (priority(live[i]) < priority(live[drop])) drop = i
    }
    const span = live[drop].until - live[drop - 1].until
    live.splice(drop, 1)
    for (let i = drop; i < live.length; i++) live[i] = { ...live[i], until: live[i].until - span }
  }
  return live
}
export function enqueueAction(
  cues: Cue[] | undefined,
  data: unknown,
  now: number,
  options?: BubbleOptions,
  approved = false,
) {
  if (!options || !canDescribe(options.bubbleMode)) return cues
  const prev = cues?.at(-1)
  const action = actionPreview(
    data,
    prev && prev.until > now ? prev.action : undefined,
    now,
    options.bubblePrivacy,
  )
  if (!action) return cues
  const proposed = !approved && Array.isArray(data) && data.some((c) => c?.security === 'require_confirm')
  return enqueue(
    cues,
    { kind: action.kind, text: (proposed ? '准备' : '正在') + describeAction(action) },
    now,
    action,
  )
}

// Neutralize queued actions after completion. Rewriting an already visible
// cue would restart its animation and move the tail while the user reads.
export function settled(cues: Cue[] | undefined, now: number) {
  return cues?.map((c, i) =>
    c.action && (i > 0 || now - c.action.at < 90 || c.text.startsWith('准备'))
      ? { ...c, text: describeAction(c.action) }
      : c,
  )
}
export function bubbleLine(
  status: Status,
  mode: string,
  count: number,
  cue?: Cue,
): BubbleLine | undefined {
  if (mode === 'off' || status === 'idle') return
  if (status === 'waiting' || status === 'question')
    return {
      kind: 'wait',
      text:
        count > 1
          ? '有 ' + count + ' 项待处理'
          : status === 'question'
            ? '有个问题需要你回答'
            : '有 1 项操作等你确认',
    }
  if (status === 'failed') return { kind: 'failed', text: '任务未完成' }
  if (status === 'cancelled') return { kind: 'failed', text: '任务已取消' }
  if (
    cue &&
    (cue.kind === 'thought'
      ? canThink(mode)
      : cue.kind === 'reply'
        ? canShowReply(mode)
        : canDescribe(mode))
  )
    return cue
  if (status === 'done') return { kind: 'done', text: '任务已完成' }
  if (status === 'working') return { kind: 'tool', text: '执行中', dots: true }
  return { kind: 'thought', text: '思考中', dots: true }
}
