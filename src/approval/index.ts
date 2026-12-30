import { compose } from './composer.ts'
import { collect, plugins } from './registry.ts'
import { freezeTree } from './shared/fields.ts'
import type { ReviewContext, ReviewModel } from './types.ts'

export function enhance(context: ReviewContext, registry = plugins): ReviewModel | undefined {
  if (context.truncated) return
  try {
    const snapshot = freezeTree(structuredClone(context))
    return compose(snapshot, collect(snapshot, registry))
  } catch {
    // A malformed snapshot must not disable the original, unmodified approval UI.
    return
  }
}
