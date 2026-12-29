// Only Simplex's built-in names and the names in its shipped Hub profiles are
// recognized. The public event does not identify a custom declaration's route.
const actions = {
  tool: ['tool', '调用工具'],
  read: ['read', '读取文件'],
  edit: ['edit', '修改文件'],
  'memory.search': ['read', '检索记忆'],
  'memory.fetch': ['read', '回顾记录'],
  'plan.read': ['read', '查看计划'],
  'plan.write': ['edit', '更新计划'],
  compact: ['read', '整理上下文'],
  inspect: ['computer', '查看图像'],
  command: ['command', '运行命令'],
  'command.test': ['command', '运行项目测试'],
  'command.build': ['command', '运行项目构建'],
  'command.spawn': ['command', '启动子进程'],
  'command.input': ['command', '向进程发送输入'],
  'command.stop': ['command', '停止进程'],
  'command.script': ['command', '执行脚本'],
  'monitor.read': ['command', '查看进程输出'],
  'monitor.poll': ['command', '查看进程状态'],
  'monitor.session': ['tool', '查看会话状态'],
  agent: ['agent', '与子代理协作'],
  'agent.fork': ['agent', '创建子代理'],
  'agent.send': ['agent', '发送子任务'],
  'agent.resume': ['agent', '继续子任务'],
  'agent.stop': ['agent', '停止子代理'],
  'agent.compact': ['agent', '整理子代理上下文'],
  'agent.receive': ['agent', '查看子代理回复'],
  'agent.export': ['agent', '导出子代理记录'],
  'computer.observe': ['computer', '查看桌面'],
  'computer.act': ['computer', '操作桌面'],
  'computer.act.mouse': ['computer', '操作鼠标'],
  'computer.act.scroll': ['computer', '滚动浏览'],
  'computer.act.keyboard': ['computer', '使用键盘'],
  question: ['tool', '发起提问'],
} as const

export type Action = keyof typeof actions
export type ToolCall = { id?: string; name?: string; security?: string; arguments?: Record<string, unknown> }
export type Batch = { action: Action; ids: string[]; proposed: boolean }

export function description(action: Action) {
  return actions[action]
}

export function classify({ name, arguments: args }: ToolCall): Action {
  switch (name) {
    case 'read_text':
      return 'read'
    case 'str_replace_edit':
      return 'edit'
    case 'memory_search':
      return 'memory.search'
    case 'memory_fetch':
      return 'memory.fetch'
    case 'modality_assist':
      return 'inspect'
    case 'run_command': {
      const cmd = typeof args?.command === 'string' ? args.command.trim() : ''
      if (/^(?:(?:npm|yarn|pnpm|cargo|go|dotnet)(?: run)? test|(?:python -m )?pytest)(?:\s|$)/i.test(cmd))
        return 'command.test'
      if (/^(?:npm|yarn|pnpm|cargo|go|dotnet)(?: run)? build(?:\s|$)/i.test(cmd))
        return 'command.build'
      return 'command'
    }
    case 'spawn_process':
      return 'command.spawn'
    case 'send_process':
      return args?.signal === 'term' || args?.signal === 'kill' ? 'command.stop' : 'command.input'
    case 'read_process':
      return 'monitor.read'
    case 'poll_process':
      return 'monitor.poll'
    case 'ptc_execute':
      return 'command.script'
    case 'plan':
      return args?.operation === 'replace' ? 'plan.write' : args?.operation === 'read' ? 'plan.read' : 'tool'
    case 'auto_compact':
      return 'compact'
    case 'ask_user':
      return 'question'
    case 'subagent_fork':
      return 'agent.fork'
    case 'subagent_send':
      if (args?.operation === 'continue') return 'agent.resume'
      if (args?.operation === 'compact') return 'agent.compact'
      if (args?.operation === 'stop') return 'agent.stop'
      return 'agent.send'
    case 'subagent_receive':
      return args?.output_path ? 'agent.export' : 'agent.receive'
    case 'inspect_session':
      return 'monitor.session'
    case 'computer_observe':
      return 'computer.observe'
    case 'computer_act':
      switch (args?.action) {
        case 'move':
        case 'click':
        case 'double_click':
          return 'computer.act.mouse'
        case 'scroll':
          return 'computer.act.scroll'
        case 'key':
        case 'type':
          return 'computer.act.keyboard'
        default:
          return 'computer.act'
      }
    default:
      return 'tool'
  }
}

// BeforeToolBatch may still carry default_deny, before the Worker has assigned
// security attributes. Only display a preparation for tools that can require approval.
function proposed(call: ToolCall, action: Action) {
  if (call.security !== 'default_deny') return call.security === 'require_confirm'
  return action === 'edit' || action === 'agent.export' || action === 'monitor.session' ||
    action.startsWith('command') || action.startsWith('computer.') || action === 'tool'
}

// Preserve identity for result correlation, never arguments, code or tool output.
export function batchOf(data: unknown): Batch {
  const calls: ToolCall[] = Array.isArray(data) ? data.filter((c) => c && typeof c.name === 'string') : []
  const types = calls.map(classify)
  const first = types[0] ?? 'tool'
  const kind = actions[first][0]
  let action = first
  if (types.some((t) => t !== first)) {
    const same = types.every((t) => actions[t][0] === kind)
    if (same && (kind === 'read' || kind === 'edit')) action = kind
    else if (types.every((t) => t.startsWith('command'))) action = 'command'
    else action = 'tool'
  }
  const ids = calls.flatMap((c) => (typeof c.id === 'string' && c.id ? [c.id] : []))
  if (Array.isArray(data) && data.some((c) => c?.display_omitted)) action = 'tool'
  return { action, ids, proposed: calls.some((c, i) => proposed(c, types[i])) }
}

// Simplex emits a committed batch. Some display previews omit records or IDs.
// When IDs are available, never let an unrelated result settle the current work.
export function matchingResult(batch: Batch, results: unknown) {
  if (!batch.ids.length || !Array.isArray(results) || !results.length) return true
  return results.some((item) => {
    const id = item?.invoke_return?.query?.id ?? item?.query?.id
    return !id || batch.ids.includes(id)
  })
}

export function skipped(results: unknown) {
  return Array.isArray(results) && results.some((item) => {
    const meta = (item?.invoke_return ?? item)?.extras
    return meta?.loop_skipped || meta?.error?.stage === 'security_check'
  })
}
