import { useEffect, useState } from 'react'
import { selectFrame } from './selector.ts'
import type { Behavior } from './behavior.ts'
import type { Frame, Style } from './types.ts'

export function variation(behavior: Behavior) {
  if (behavior === 'task.thinking') return 'task.thinking.reflect'
  if (behavior === 'task.working.monitor.poll') return 'task.working.monitor.poll.check'
  if (behavior === 'task.working.command' || behavior.startsWith('task.working.command.'))
    return 'task.working.command.watch'
}

export function variantDelay(behavior: Behavior, alternate: boolean, first: boolean, random = Math.random) {
  const thinking = behavior === 'task.thinking'
  const poll = behavior === 'task.working.monitor.poll'
  if (thinking && alternate) return 3000 + random() * 2000
  if (thinking && first) return 6000 + random() * 4000
  if (!thinking && alternate === poll) return 5000 + random() * 3000
  return 8000 + random() * 7000
}

export function useTaskFrame(style: Style, behavior: Behavior, visible: boolean, run: string) {
  const primary = selectFrame(style, behavior)
  const key = visible && variation(behavior)
  const alternate = key && Object.hasOwn(style.bindings, key) ? selectFrame(style, key) : undefined
  const [pose, setPose] = useState<{ primary: Frame; alternate: Frame; run: string }>()
  useEffect(() => {
    if (!alternate || alternate === primary) return
    let other = false
    const toggle = () => {
      other = !other
      setPose(other ? { primary, alternate, run } : undefined)
      timer = window.setTimeout(toggle, variantDelay(behavior, other, false))
    }
    let timer = window.setTimeout(toggle, variantDelay(behavior, false, true))
    return () => {
      clearTimeout(timer)
      setPose(undefined)
    }
  }, [primary, alternate, behavior, run])
  return pose?.primary === primary && pose.run === run && pose.alternate === alternate
    ? pose.alternate
    : primary
}
