import type { Session } from './api.ts'
import type { Conversation } from './conversation.ts'
import type { Dictation } from './voice.ts'
import type { Choice } from './turnOptions.ts'

export type ChatCommand =
  | ({ kind: 'option' } & Choice)
  | { kind: 'refreshOptions' }
  | { kind: 'draft' | 'send'; serial: number; text: string }
  | { kind: 'mic' | 'cancelVoice' | 'cancel' | 'older' | 'clearError' }
  | { kind: 'dismiss'; request: string }
  | { kind: 'answer'; id: string; value: string | number }
  | { kind: 'decide'; session: string; worker: string; run: string; id: string; allow: boolean }
  | { kind: 'select'; id: string }

export type ChatEvent = { owner: string; target: string; command: ChatCommand }
export type Editor = { owner: string; serial: number }

export function childSessions(sessions: Session[], parent: string) {
  return sessions.filter((s) => s.kind === 'headless' && s.subagent?.parent === parent)
}

// Only presentation data crosses into the conversation window. The main window
// owns the Hub subscription, credentials, recording and per-session memory.
export function chatSnapshot(
  view: Conversation,
  editor: Editor,
  sessions: Session[],
  choices: string[],
  voice: Dictation['stage'],
) {
  const {
    id,
    worker,
    session,
    run,
    target,
    action,
    pending,
    status,
    cancelling,
    older,
    warning,
    error,
    plan,
    prompts,
    questions,
    unsettled,
    mem,
  } = view
  const children = childSessions(sessions, id).map((c) => ({
    id: c.session_id,
    worker: c.identity?.worker_id,
    lifecycle: c.subagent?.lifecycle,
    health: c.subagent?.health,
    prompts: c.confirmations ?? [],
  }))
  const busy = [
    ...prompts.map((p) => p.confirmation_id),
    ...children.flatMap((c) => c.prompts.map((p) => p.confirmation_id)),
    ...questions.map((q) => q.question_id),
  ].filter((key) => view.busy(key))
  const menu = mem.options.menu
  return {
    ...editor,
    choices,
    id,
    worker,
    run,
    target,
    action,
    pending,
    status,
    cancelling,
    older,
    warning,
    error,
    plan,
    prompts,
    questions,
    unsettled,
    voice,
    children,
    busy,
    connected: session.connected,
    model: menu.model.value || session.spec.model || session.spec.workerConfig,
    menu,
    draft: mem.draft,
    lines: mem.lines,
    tools: mem.tools,
  }
}
export type ChatSnapshot = ReturnType<typeof chatSnapshot>

export function handleChat(
  view: Conversation,
  editor: Editor,
  sessions: Session[],
  event: ChatEvent,
  voice: Dictation,
  select: (id: string) => void,
) {
  if (event.owner !== editor.owner) return
  const cmd = event.command
  if (cmd.kind === 'draft' || cmd.kind === 'send') {
    if (!Number.isSafeInteger(cmd.serial) || cmd.serial <= editor.serial || typeof cmd.text !== 'string')
      return
    editor.serial = cmd.serial
    // Keystrokes update the cache silently. Only a submission needs a reply.
    view.mem.draft = cmd.text
    if (cmd.kind === 'send') {
      if (voice.stage !== 'idle' || !cmd.text.trim()) view.notify()
      else view.submit(cmd.text, event.target)
    }
    return
  }
  if (cmd.kind === 'select') return select(cmd.id)
  if (cmd.kind === 'cancelVoice') return voice.cancel()
  if (cmd.kind === 'mic') return voice.toggle(view)
  if (cmd.kind === 'older') return view.loadHistory(true)
  if (cmd.kind === 'clearError') return view.clearError()
  if (cmd.kind === 'dismiss') {
    const job = view.unsettled.find((j) => j.request === cmd.request)
    if (job) view.dismiss(job)
    return
  }
  if (event.target !== view.target) return
  if (cmd.kind === 'option') {
    if (!view.choose(cmd)) view.notify()
    return
  }
  if (cmd.kind === 'refreshOptions') return view.requestOptions()
  if (cmd.kind === 'cancel') return view.cancel()
  if (cmd.kind === 'answer') {
    const q = view.questions.find((q) => q.question_id === cmd.id)
    if (q) view.answer(q, cmd.value)
  }
  if (cmd.kind === 'decide' && typeof cmd.allow === 'boolean') {
    const child = childSessions(sessions, view.id).find((s) => s.session_id === cmd.session)
    const prompts = cmd.session === view.id ? view.prompts : child?.confirmations
    const item = prompts?.find(
      (p) =>
        p.confirmation_id === cmd.id &&
        p.session_id === cmd.session &&
        p.worker_id === cmd.worker &&
        p.run_id === cmd.run,
    )
    if (item) view.decide(item, cmd.allow, child)
  }
}
