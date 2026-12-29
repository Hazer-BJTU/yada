import type { Action, Batch } from './actions.ts'

// A single short hold survives calls and results delivered in the same paint.
// At its deadline only the newest still-active batch can take over.
export type Hold = { action: Action; until: number }

export function actionFor(batch?: Batch, hold?: Hold): Action | undefined {
  if (hold) return hold.action
  if (!batch || batch.proposed) return
  // Snapping is a one-shot gesture, even if the Hub takes time to fork.
  return batch.action === 'agent.fork' ? 'agent' : batch.action
}

export function schedule(hold: Hold | undefined, batch: Batch | undefined, now: number): Hold | undefined {
  const action = batch?.proposed ? undefined : batch?.action
  if (hold && hold.until > now && (action !== 'agent.fork' || hold.action === action)) return hold
  if (!action || action === 'tool' || action === 'question' || hold?.action === action) return
  return { action, until: now + (action === 'agent.fork' ? 1100 : 900) }
}
