import type { ReviewContext, TextRange } from '../types.ts'

// Freeze only the display snapshot and derived scan, never the live Hub objects.
export function freezeTree<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const child of Object.values(value)) freezeTree(child)
  }
  return value
}

// Tool metadata is not part of the pointer namespace. Never follow prototypes.
export function source(context: ReviewContext, field: string): string | undefined {
  if (!field.startsWith('/') || /~(?![01])/.test(field)) return
  let value: unknown = context.tool.arguments
  for (const part of field.slice(1).split('/')) {
    const key = part.replaceAll('~1', '/').replaceAll('~0', '~')
    if (!value || typeof value !== 'object' || !Object.hasOwn(value, key)) return
    value = (value as Record<string, unknown>)[key]
  }
  if (typeof value === 'string') return value
}

export function fieldOf(context: ReviewContext, ...fields: string[]) {
  for (const field of fields) {
    const text = source(context, field)
    if (text !== undefined) return { field, text }
  }
}

// The plain preview and diff must refer to the same two fields, including empty replacements.
export function editFields(context: ReviewContext) {
  if (context.tool.name === 'run_command' || context.tool.name === 'spawn_process') return
  const before = fieldOf(context, '/old_str', '/old_string', '/old_text')
  const after = fieldOf(context, '/new_str', '/new_string', '/new_text')
  if (before && after) return { before, after }
}

export function validRange(context: ReviewContext, range: TextRange) {
  const { field, start, end } = range
  const text = source(context, field)
  if (
    text === undefined ||
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    end > text.length ||
    start > end
  )
    return false
  const splitsPair = (i: number) =>
    /[\uD800-\uDBFF]/.test(text.charAt(i - 1)) && /[\uDC00-\uDFFF]/.test(text.charAt(i))
  return !splitsPair(start) && !splitsPair(end)
}
