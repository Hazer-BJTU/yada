import { useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import type { Preferences } from './Preferences'
import type { BubbleLine } from './bubble'
import { type Rect, type PortraitPosition } from './windowLayout'
import { panelAppearance } from './panelAppearance'

export function useBubble(
  position: (PortraitPosition & { ready: boolean }) | undefined,
  line: BubbleLine | undefined,
  chat: Rect | undefined,
  decision: Rect | undefined,
  prefs: Preferences,
  systemDark: boolean,
  onError: (msg: string) => void,
) {
  const { bubbleWidth, bubbleLines, bubbleTheme, bubbleMotion } = prefs
  const theme = bubbleTheme === 'chat' ? panelAppearance(prefs).theme : bubbleTheme
  const dark = theme === 'system' ? systemDark : theme === 'dark'
  const [reduced, reduce] = useState(() => matchMedia('(prefers-reduced-motion:reduce)').matches)
  useEffect(() => {
    const media = matchMedia('(prefers-reduced-motion:reduce)')
    const sync = () => reduce(media.matches)
    media.addEventListener('change', sync)
    return () => media.removeEventListener('change', sync)
  }, [])
  const motion = bubbleMotion && !reduced
  const queue = useRef(Promise.resolve())
  const previous = useRef('')
  const geometry = JSON.stringify([position, chat, decision])
  const content = line ? line.kind + ' ' + line.text : ''
  useEffect(() => {
    // Leave the existing bubble in place until the incoming pose supplies
    // its own silhouette. Hiding the pet or ending a cue still takes effect immediately.
    if (position && !position.ready && line) return
    let stale = false
    const render = async () => {
      if (stale) return
      const obstacles = [chat, decision].filter((r): r is Rect => !!r)
      const renderer = position && line ? await import('./bubbleCanvas') : undefined
      if (stale) return
      const frame =
        renderer &&
        position &&
        line &&
        renderer.drawBubble(position, line, obstacles, dark, bubbleWidth, bubbleLines)
      if (!frame) {
        if (previous.current) await invoke('hide_bubble', { fade: !!position && motion && !line })
        previous.current = ''
        return
      }
      const meta = { ...frame.metrics, change: previous.current !== content, motion }
      await invoke('paint_bubble', frame.pixels, { headers: { 'x-bubble': JSON.stringify(meta) } })
      previous.current = content
    }
    const schedule = () => {
      queue.current = queue.current.then(render).catch((e) => {
        if (!stale) onError('气泡绘制失败。' + String(e))
      })
    }
    // A tool proposal and its confirmation often arrive in the same frame.
    const timer =
      line && position && line.kind !== 'wait' && content !== previous.current
        ? window.setTimeout(schedule, 90)
        : undefined
    if (!timer) schedule()
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [geometry, content, bubbleWidth, bubbleLines, dark, motion, onError])
}
