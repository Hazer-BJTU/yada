import type { Frame, Style } from './types.ts'

const fallback = new Map([
  ['task.working', 'task.thinking'],
  ['attention.question', 'attention.approval'],
  ['result.failed', 'attention.approval'],
])

// More specific behaviors inherit their parent's binding. Only the app
// defines fallback chains, and every validated style binds idle.default.
export function selectFrame(style: Style, behavior: string): Frame {
  const { bindings, frames } = style
  let key = behavior
  while (!Object.hasOwn(bindings, key)) {
    const dot = key.lastIndexOf('.')
    if (dot > key.indexOf('.')) key = key.slice(0, dot)
    else {
      const parent = fallback.get(key)
      if (!parent) return frames[bindings['idle.default']]
      key = parent
    }
  }
  return frames[bindings[key]]
}
