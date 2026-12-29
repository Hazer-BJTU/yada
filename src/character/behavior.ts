import type { Status } from '../activity.ts'
import type { Action } from './actions.ts'
import type { IdleVariant } from './idle.ts'

const behaviors = {
  thinking: 'task.thinking',
  working: 'task.working',
  waiting: 'attention.approval',
  question: 'attention.question',
  done: 'result.completed',
  failed: 'result.failed',
  cancelled: 'result.cancelled',
} as const satisfies Record<Exclude<Status, 'idle'>, string>

export type Behavior =
  | (typeof behaviors)[keyof typeof behaviors]
  | `idle.${IdleVariant}`
  | `task.working.${Action}`

// The first pending request may belong to a child session. Both the bubble
// and the portrait should reflect that request while it needs attention.
export function displayStatus(activity: Status, attention?: 'tool' | 'question'): Status {
  if (attention === 'tool') return 'waiting'
  if (attention === 'question') return 'question'
  return activity
}

// Text cues have their own playback clock. Only an active tool or its brief
// visual hold may override thinking. Attention and terminal states always win.
export function behaviorFor(status: Status, idle: IdleVariant, action?: Action): Behavior {
  if ((status === 'working' || status === 'thinking') && action && action !== 'tool')
    return `task.working.${action}`
  return status === 'idle' ? `idle.${idle}` : behaviors[status]
}
