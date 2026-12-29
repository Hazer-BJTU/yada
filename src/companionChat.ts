import type { Session } from './api.ts'
import { outstanding, type Conversation } from './conversation.ts'
import type { Dictation } from './voice.ts'
import type { Choice } from './turnOptions.ts'
import type { Boundary } from './history.ts'
import { childSessions, requests } from './decisions.ts'

export type ChatCommand =
  | { kind: 'details'; show: boolean }
  | ({ kind: 'option' } & Choice)
  | { kind: 'refreshOptions' }
  | { kind: 'draft' | 'send'; serial: number; text: string }
  | { kind: 'mic' | 'cancelVoice' | 'cancel' | 'compact' | 'latest' | 'newer' | 'clearError' }
  | { kind: 'older'; before?: Boundary }
  | { kind: 'dismiss'; request: string }
  | { kind: 'answer'; id: string; value: string | number }
  | { kind: 'decide'; session: string; worker: string; run: string; id: string; allow: boolean }
  | { kind: 'select'; id: string }

export type ChatEvent = { owner: string; target: string; command: ChatCommand }
type Editor = { owner: string; serial: number; details?: boolean }

// Only presentation data crosses into the conversation window. The main window
// owns the Hub subscription, credentials, recording and per-session memory.
export function chatSnapshot(
  view: Conversation,
  editor: Editor,
  sessions: Session[],
  choices: string[],
  voice: Dictation['stage'],
  items = requests(view, sessions),
) {
  const { id, session, run, target, action, pending, cancelling, warning, error, plan, unsettled, mem } =
    view
  const children = editor.details
    ? childSessions(sessions, id).map((c) => ({
        id: c.session_id,
        lifecycle: c.subagent?.lifecycle,
        health: c.subagent?.health,
      }))
    : []
  const menu = mem.options.menu
  return {
    ...editor,
    choices,
    id,
    run,
    target,
    action,
    pending,
    cancelling,
    compactSupported: view.compactSupported,
    compacting: view.compacting,
    compactResult: view.compactResult,
    hasOlder: view.hasOlder,
    pageIndex: view.pageIndex,
    loadingPage: view.loadingPage,
    lastLive: view.lastLive,
    completedRun: view.completedRun,
    limit: view.historyLimit,
    warning,
    error,
    plan: editor.details ? plan : '',
    attention: items.length,
    queued: editor.details
      ? unsettled
          .filter((job) => job.status === 'pending')
          .slice(-view.historyLimit)
          .map(({ request, text }) => ({ request, text }))
      : [],
    unsettled: unsettled
      .filter((job) => !outstanding(job))
      .slice(-view.historyLimit)
      .map(({ request, text, status, reason }) => ({ request, text, status, reason })),
    voice,
    children,
    connected: session.connected,
    model: menu.model.value || session.spec.model || session.spec.workerConfig,
    menu,
    draft: mem.draft,
    lines: view.displayed,
    tools: editor.details ? mem.tools : [],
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
  if (cmd.kind === 'details') {
    editor.details = cmd.show
    view.notify()
    return
  }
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
  if (cmd.kind === 'older') return view.readOlder(cmd.before)
  if (cmd.kind === 'newer') return view.readNewer()
  if (cmd.kind === 'latest') return view.latest()
  if (cmd.kind === 'clearError') return view.clearError()
  if (cmd.kind === 'dismiss') {
    const job = view.unsettled.find((j) => j.request === cmd.request)
    if (job) view.dismiss(job)
    return
  }
  if (event.target !== view.target) return
  if (cmd.kind === 'compact') {
    if (voice.stage === 'idle') view.compact(event.target)
    return
  }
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
