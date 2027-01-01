import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

// Keep hints outside the measured request, but inside the window and above its action bar.
export function Hint({
  children,
  tip,
  className,
}: {
  children: ReactNode
  tip: ReactNode
  className?: string
}) {
  const id = useId()
  const [anchor, open] = useState<HTMLSpanElement>()
  const box = useRef<HTMLDivElement>(null)
  const press = useRef({ x: 0, y: 0 })
  const panel = anchor?.closest<HTMLElement>('.review-panel')
  useLayoutEffect(() => {
    const popup = box.current
    if (!anchor || !panel || !popup) return
    const scroll = anchor.closest('.request-scroll')
    const close = () => open(undefined)
    // Scrolling a trigger into view can dispatch its scroll event after the click.
    const initialTop = scroll?.scrollTop
    const onScroll = () => {
      if (scroll?.scrollTop !== initialTop) close()
    }
    const outside = (e: Event) => {
      const path = e.composedPath()
      if (!path.includes(anchor) && !path.includes(popup)) close()
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.keyCode === 229) return
      e.preventDefault()
      e.stopPropagation()
      if (popup.contains(document.activeElement)) anchor.focus({ preventScroll: true })
      close()
    }
    const place = () => {
      const frame = panel.getBoundingClientRect()
      const rect = anchor.getBoundingClientRect()
      const actions = panel.querySelector<HTMLElement>('.review-actions')
      const bottom = panel.clientHeight - (actions?.offsetHeight ?? 0) - 6
      const above = rect.top - frame.top - 5
      const below = rect.bottom - frame.top + 5
      const up = above - 6 >= bottom - below
      const space = Math.max(56, above - 6, bottom - below)
      popup.style.maxHeight = Math.min(180, bottom - 6, space) + 'px'
      const top = up ? above - popup.offsetHeight : below
      const right = panel.clientWidth - popup.offsetWidth - 10
      popup.style.top = Math.max(6, Math.min(top, bottom - popup.offsetHeight)) + 'px'
      popup.style.left = Math.max(10, Math.min(rect.left - frame.left, right)) + 'px'
    }
    place()
    if (anchor.matches(':focus-visible')) popup.focus({ preventScroll: true })
    const observer = new ResizeObserver(place)
    observer.observe(panel)
    scroll?.addEventListener('scroll', onScroll)
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside)
    window.addEventListener('blur', close)
    window.addEventListener('keydown', escape, true)
    return () => {
      observer.disconnect()
      scroll?.removeEventListener('scroll', onScroll)
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside)
      window.removeEventListener('blur', close)
      window.removeEventListener('keydown', escape, true)
    }
  }, [anchor, panel])

  return (
    <>
      <span
        role="button"
        tabIndex={0}
        className={'hint-anchor' + (className ? ' ' + className : '')}
        aria-expanded={!!anchor}
        aria-controls={anchor ? id : undefined}
        onMouseDown={(e) => {
          if (e.button !== 0) return
          press.current = { x: e.clientX, y: e.clientY }
          // Chromium otherwise snaps a drag from the first character of a focusable
          // inline token to the preceding space. Restore keyboard access next frame.
          const token = e.currentTarget
          token.removeAttribute('tabindex')
          requestAnimationFrame(() => {
            token.tabIndex = 0
          })
        }}
        onClick={(e) => {
          const { x, y } = press.current
          if (e.detail && (e.detail > 1 || Math.hypot(e.clientX - x, e.clientY - y) > 3)) {
            open(undefined)
            return
          }
          open(anchor ? undefined : e.currentTarget)
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' && e.key !== ' ') return
          e.preventDefault()
          if (!e.repeat) open(anchor ? undefined : e.currentTarget)
        }}
      >
        {children}
      </span>
      {panel &&
        createPortal(
          <div className="review-hint" role="note" id={id} ref={box} tabIndex={-1}>
            {tip}
          </div>,
          panel,
        )}
    </>
  )
}
