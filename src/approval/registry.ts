import { git } from './plugins/git.ts'
import { powershell } from './plugins/powershell.ts'
import { textEdit } from './plugins/text-edit.ts'
import type { Contribution, ReviewContext, ReviewPlugin } from './types.ts'

// The registry is deliberately flat. Registration order does not choose the layout.
export const plugins: readonly ReviewPlugin[] = [powershell, git, textEdit]

export function collect(context: ReviewContext, registry = plugins): Contribution[] {
  const contributions: Contribution[] = []
  if (context.truncated) return contributions
  for (const plugin of registry) {
    try {
      if (!plugin.match(context)) continue
      const items = plugin
        .analyze(context)
        .map((item) => ({
          ...item,
          plugin: plugin.id,
          priority: Number.isFinite(item.priority) ? item.priority : 0,
        }))
      contributions.push(...items)
    } catch {
      // Isolate failures in both match and analyze. Never log the reviewed text.
    }
  }
  return contributions
}
