import type { Status } from '../activity.ts'
import type { BubbleKind } from '../bubble.ts'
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

export type Behavior = (typeof behaviors)[keyof typeof behaviors] | `idle.${IdleVariant}`

// The first pending request may belong to a child session. Both the bubble
// and the portrait should reflect that request while it needs attention.
export function displayStatus(activity: Status, attention?: 'tool' | 'question'): Status {
  if (attention === 'tool') return 'waiting'
  if (attention === 'question') return 'question'
  return activity
}

// A buffered cue can outlive the event that produced it. Never let it
// override a pending decision, or change the underlying session state.
export function portraitStatus(status: Status, cue?: BubbleKind, preview?: Status): Status {
  if (preview) return preview
  if (!cue || status === 'waiting' || status === 'question') return status
  return cue === 'thought' ? 'thinking' : 'working'
}

export function behaviorFor(status: Status, idle: IdleVariant): Behavior {
  return status === 'idle' ? `idle.${idle}` : behaviors[status]
}
