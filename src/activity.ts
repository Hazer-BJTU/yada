import type { Frame } from './api.ts'
import { enqueueAction, enqueueResponse, settled, type Cue, type BubbleOptions } from './bubble.ts'

export const idlePoses = ['idle', 'smile', 'hair'] as const
export type IdlePose = (typeof idlePoses)[number]
export const poseLabels = {
  idle: '自然站立',
  smile: '闭眼微笑',
  hair: '整理头发',
  thinking: '思考中',
  working: '执行中',
  waiting: '等待确认',
  done: '已完成',
}
export type Pose = keyof typeof poseLabels

export function nextIdle(current: IdlePose, random = Math.random): IdlePose {
  const other = idlePoses.filter((p) => p !== current)
  return other[Math.floor(random() * other.length)]
}

export function idleDelay(pose: IdlePose, random = Math.random) {
  return pose === 'idle' ? 15000 + random() * 15000 : 5000 + random() * 5000
}

export const activityLabels = {
  idle: '',
  thinking: '思考中…',
  working: '执行中…',
  waiting: '等待确认',
  question: '等待回答',
  done: '已完成',
  failed: '未完成',
  cancelled: '已取消',
}
export type Status = keyof typeof activityLabels
export type Activity = {
  phase: Exclude<Status, 'waiting' | 'question'>
  run: string
  approvals: string[]
  question: boolean
  cues?: Cue[]
  paused?: { kind: Cue['kind']; text: string; remaining: number }[]
}
export const resting: Activity = { phase: 'idle', run: '', approvals: [], question: false }

export function statusOf(activity: Activity): Status {
  if (activity.approvals.length) return 'waiting'
  if (activity.question) return 'question'
  return activity.phase
}

export function poseFor(status: Status, idle: IdlePose): Pose {
  switch (status) {
    case 'idle':
      return idle
    case 'cancelled':
      return 'idle'
    case 'failed':
    case 'question':
      return 'waiting'
    default:
      return status
  }
}

function worker(
  current: Activity,
  event: NonNullable<Frame['envelope']>,
  replay: boolean,
  options?: BubbleOptions,
  now = 0,
): Activity {
  const run = event.run_id || ''
  switch (event.event) {
    case 'run_started':
    case 'input_admitted':
      return { ...resting, phase: 'thinking', run }
    case 'input_rejected':
      return replay || current.run ? current : { ...resting, phase: 'failed' }
  }
  if (run && current.run && run !== current.run) return current
  switch (event.event) {
    case 'model_response': {
      if (replay || !current.run || !options) return current
      const cues = enqueueResponse(current.cues, event.data, now, options)
      return cues === current.cues ? current : { ...current, cues }
    }
    case 'tool_calls':
      return {
        ...current,
        run: run || current.run,
        phase: 'working',
        cues: replay ? undefined : enqueueAction(current.cues, event.data, now, options),
      }
    case 'tool_results':
      return {
        ...current,
        run: run || current.run,
        phase: 'thinking',
        cues: replay ? undefined : settled(current.cues, now),
      }
    case 'run_finished': {
      if (replay) return resting
      const status = event.data?.status
      return {
        ...resting,
        cues:
          status === 'completed'
            ? settled(
                current.cues?.filter((c) => c.until > now),
                now,
              )
            : undefined,
        phase: status === 'completed' ? 'done' : status === 'cancelled' ? 'cancelled' : 'failed',
      }
    }
    default:
      return current
  }
}

// A confirmation often arrives before the first bubble can paint. Pause
// unread text while waiting, but never replay a proposed tool as an action.
function updateWait(current: Activity, approvals: string[], question: boolean, now: number): Activity {
  const next: Activity = { ...current, approvals, question, phase: 'working', cues: undefined }
  if (approvals.length || question) {
    if (!next.paused && current.cues) {
      let start = now
      next.paused = []
      for (const cue of current.cues) {
        const remaining = cue.until - start
        start = Math.max(start, cue.until)
        // Avoid flashing a nearly finished fragment on resume.
        if ((cue.kind === 'thought' || cue.kind === 'reply') && remaining >= 750)
          next.paused.push({ kind: cue.kind, text: cue.text, remaining })
      }
    }
  } else if (next.paused) {
    let until = now
    next.cues = next.paused.map(({ kind, text, remaining }) => {
      until += remaining
      return { kind, text, until }
    })
    next.paused = undefined
  }
  return next
}

// Observe only the selected session. A replay can restore work in progress but never celebrates old work.
export function advance(
  current: Activity,
  id: string,
  frame: Frame,
  options?: BubbleOptions,
  now = Date.now(),
): Activity {
  if (!id) return resting
  if (
    frame.type === 'subscribed' &&
    typeof frame.session === 'object' &&
    frame.session?.session_id === id
  ) {
    let state = frame.replay_reset ? resting : { ...current, cues: undefined, paused: undefined }
    for (const env of frame.transcript ?? []) {
      if (env.session_id === id) state = worker(state, env, true)
    }
    const approvals = (frame.session.confirmations ?? []).map((c) => c.confirmation_id)
    return { ...state, approvals, question: !!frame.questions?.length }
  }
  if (frame.session !== id) return current
  switch (frame.type) {
    case 'event':
      return frame.envelope?.session_id === id
        ? worker(current, frame.envelope, false, options, now)
        : current
    case 'connection':
      return frame.connected === false ? resting : current
    case 'confirmation': {
      const key = frame.confirmation?.confirmation_id ?? ''
      const approvals = current.approvals.filter((k) => k !== key)
      if (frame.open) approvals.push(key)
      else if (approvals.length === current.approvals.length) return current
      const next = updateWait(current, approvals, current.question, now)
      if (
        !frame.open &&
        frame.confirmation?.decision === 'approved' &&
        !approvals.length &&
        !next.question
      ) {
        next.cues = enqueueAction(next.cues, [frame.confirmation.call], now, options, true)
      }
      return next
    }
    case 'questions':
      if (!frame.questions?.length && !current.question) return current
      return updateWait(current, current.approvals, !!frame.questions?.length, now)
    default:
      return current
  }
}
