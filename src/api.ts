import { Channel, invoke } from '@tauri-apps/api/core'

export const feed = new EventTarget()

export interface Catalog {
  launch: string[]
  worker: string[]
  computerUse?: { authorization: 'session' | 'allowlist'; mouse: boolean; keyboard: boolean }
}
export interface Session {
  session_id: string
  kind?: string
  connected: boolean
  can_start?: boolean
  confirmations?: { confirmation_id: string }[]
  spec: { launchConfig?: string; workerConfig?: string; model?: string }
  process?: { state: string; process_group_cleanup_pending?: boolean }
  child_job_cleanup_pending?: boolean
  worker_capabilities?: string[]
  computer_use?: { access: { observe: boolean; mouse: boolean; keyboard: boolean }; revision?: string }
}
export type Meta = { version: string; capabilities: string[] }
export interface Frame {
  type: string
  session?: string | Session
  request_id?: string
  open?: boolean
  connected?: boolean
  confirmation?: { confirmation_id: string }
  transcript?: NonNullable<Frame['envelope']>[]
  replay_reset?: boolean
  process?: { state: string; stop_requested?: boolean }
  message?: string
  questions?: unknown[]
  envelope?: {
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
export function connect(port: number, token: string, receive: (frame: Frame) => void) {
  const events = new Channel<Frame>()
  events.onmessage = receive
  return invoke<Meta>('connect', { port, token, events })
}
export const disconnect = () => invoke('disconnect')
export function describe(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}
