import type { Preferences } from './settings'
import { Channel, invoke } from '@tauri-apps/api/core'
import type {
  ConfirmationPrompt,
  OperatorQuestion,
  SessionPlan,
  RequestRecord,
  SubagentDescription,
} from '@hazer-bjtu/simplex-hub/ui'

export const feed = new EventTarget()

export interface Catalog {
  launch: string[]
  worker: string[]
  computerUse?: { authorization: 'session' | 'allowlist'; mouse: boolean; keyboard: boolean }
}
export interface Session {
  session_id: string
  created_at?: string
  identity?: { state: string; worker_id: string | null }
  last_run_id?: string
  last_event?: string
  pending_questions?: number
  subagent?: SubagentDescription
  requests?: RequestRecord[]
  kind?: string
  connected: boolean
  can_start?: boolean
  confirmations?: ConfirmationPrompt[]
  spec: { launchConfig?: string; workerConfig?: string; model?: string }
  process?: { state: string; process_group_cleanup_pending?: boolean }
  child_job_cleanup_pending?: boolean
  worker_capabilities?: string[]
  computer_use?: { access: { observe: boolean; mouse: boolean; keyboard: boolean }; revision?: string }
}
export type Meta = {
  managed?: boolean
  version: string
  capabilities: string[]
  transcript_epoch?: string
  worker_protocol?: string
  listen_port?: number
}
export interface Frame {
  type: string
  session?: string | Session
  request_id?: string
  open?: boolean
  connected?: boolean
  confirmation?: ConfirmationPrompt
  question_id?: string
  confirmation_id?: string
  plan?: SessionPlan
  transcript_epoch?: string
  latest?: number
  hub_seq?: number
  action?: string
  operation?: string
  request?: {
    session?: string
    request_id?: string
    type?: string
    operation?: string
    confirmation_id?: string
    question_id?: string
  }
  error?: string
  transcript?: NonNullable<Frame['envelope']>[]
  replay_reset?: boolean
  process?: { state: string; stop_requested?: boolean }
  message?: string
  questions?: OperatorQuestion[]
  envelope?: {
    hub_sequence?: number
    sequence?: number | string | null
    event: string
    session_id: string
    request_id: string
    run_id: string
    worker_id: string
    data: any
  }
  replay_more?: boolean
}
export function call<T = void>(op: string, fields: Record<string, unknown> = {}) {
  return invoke<T>('hub_call', { action: { op, ...fields } })
}
export function connect(port: number, token: string, start: boolean, receive: (frame: Frame) => void) {
  const events = new Channel<Frame>()
  events.onmessage = receive
  return invoke<Meta>('connect', { port, token, start, events })
}
export const disconnect = () => invoke('disconnect')
export function describe(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

export function registerShortcuts(p: Preferences) {
  const keys = { ...p.shortcuts }
  if (!p.speech.enabled) keys.voice = keys.hold = keys.cancel = ''
  return invoke('set_shortcuts', { keys })
}
