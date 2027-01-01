import type { ConfirmationPrompt, OperatorQuestion } from '@hazer-bjtu/simplex-hub/ui'
import type { ReviewContext } from './approval/types.ts'
import { editFields } from './approval/shared/fields.ts'
import { needsQuotes, processWords } from './approval/shared/tokenize.ts'
import type { Session } from './api.ts'
import type { Conversation } from './conversation.ts'
import type { PanelAppearance } from './panelAppearance.ts'
import type { Rect } from './windowLayout.ts'

export type DecisionItem = { key: string; source: string; time: number; busy: boolean } & (
  | { kind: 'tool'; prompt: ConfirmationPrompt; verified: boolean; child: boolean }
  | { kind: 'question'; question: OperatorQuestion }
)
export type DecisionView = {
  owner: string
  target: string
  items: DecisionItem[]
  skin: PanelAppearance
  error: string
}
export type PopupView = { generation: number; data: DecisionView; bounds: Rect; free: boolean }
export type DecisionSize = { generation: number; width: number; height: number }

export function childSessions(sessions: Session[], parent: string) {
  return sessions.filter((s) => s.kind === 'headless' && s.subagent?.parent === parent)
}

export function requests(chat: Conversation | undefined, sessions: Session[]): DecisionItem[] {
  if (!chat?.session.connected) return []
  const items: DecisionItem[] = []
  function add(prompt: ConfirmationPrompt, worker: string | undefined | null, child: boolean) {
    if (!chat || !['awaiting-decision', 'awaiting-identity'].includes(prompt.state)) return
    items.push({
      key: JSON.stringify([
        prompt.session_id,
        prompt.worker_id,
        prompt.run_id,
        prompt.confirmation_id,
      ]),
      source: prompt.session_id,
      time: Date.parse(prompt.received_at) || 0,
      busy: chat.busy(prompt.confirmation_id),
      kind: 'tool',
      child,
      prompt,
      verified:
        !!worker &&
        prompt.worker_id === worker &&
        prompt.verified &&
        prompt.state === 'awaiting-decision',
    })
  }
  for (const p of chat.prompts) add(p, chat.worker, false)
  for (const c of childSessions(sessions, chat.id)) {
    for (const p of c.confirmations ?? []) add(p, c.identity?.worker_id, true)
  }
  for (const question of chat.questions)
    items.push({
      kind: 'question',
      question,
      key: 'question:' + question.question_id,
      source: chat.id,
      time: question.asked_at,
      busy: chat.busy(question.question_id),
    })
  return items.sort((a, b) => a.time - b.time)
}

const actions: Record<string, string> = {
  run_command: '执行命令',
  spawn_process: '启动子进程',
  send_process: '向进程发送输入',
  ptc_execute: '执行脚本',
  read_text: '读取文件',
  str_replace_edit: '替换文本',
  write_file: '写入文件',
  create_file: '新建文件',
  edit_file: '修改文件',
  str_replace: '替换文本',
  replace_text: '替换文本',
  delete_file: '删除文件',
  remove_file: '删除文件',
  read_file: '读取文件',
  computer_act: '操作桌面',
  computer_observe: '查看桌面',
}
export function describeRequest(p: ConfirmationPrompt) {
  const name = p.call?.name || '未知工具'
  const fields = (
    p.call?.arguments && typeof p.call.arguments === 'object' ? p.call.arguments : {}
  ) as Record<string, unknown>
  const args = JSON.stringify(p.call?.arguments ?? {}, null, 2)
  const context: ReviewContext = {
    tool: { name, type: p.call?.type, security: p.call?.security, arguments: fields },
    truncated: !!p.arguments_truncated,
  }
  // Track the exact aliases shown. Two keys with the same value are still distinct arguments.
  const shown = new Set<string>()
  function take(...keys: string[]) {
    for (const key of keys) {
      const value = fields[key]
      if (typeof value === 'string' && value) {
        shown.add(key)
        return value
      }
    }
  }
  const terminal = name === 'run_command' || name === 'spawn_process'
  const path = terminal ? undefined : take('path', 'file_path', 'filename', 'file')
  const process = !context.truncated && processWords(context)
  let command: string | undefined
  if (process) {
    shown.add('executable')
    shown.add('arguments')
    command = process.map(({ text }) => (needsQuotes(text) ? JSON.stringify(text) : text)).join(' ')
  } else if (name !== 'spawn_process') command = take('command', 'cmd')
  const edit = editFields(context)
  if (edit) {
    shown.add(edit.before.field.slice(1))
    shown.add(edit.after.field.slice(1))
  }
  const content = terminal || edit ? undefined : take('content', 'text', 'source')
  const action = typeof fields.action === 'string' && fields.action
  const title = Object.hasOwn(actions, name) ? actions[name] : name
  return {
    title,
    name,
    args,
    path,
    command,
    context,
    content,
    diff: edit && { previous: edit.before.text, next: edit.after.text },
    summary: command || path || action || name,
    remaining: Object.entries(fields).filter(([key]) => !shown.has(key)),
  }
}
