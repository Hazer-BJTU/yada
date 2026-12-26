export type Rect = { x: number; y: number; width: number; height: number }
export type Screen = {
  scaleFactor: number
  workArea: { position: { x: number; y: number }; size: { width: number; height: number } }
}
type Role = 'portrait' | 'conversation'

const key = (role: Role) => 'desktop.position.' + role
export function readPosition(role: Role, reset: number): Rect | undefined {
  try {
    const r = JSON.parse(localStorage.getItem(key(role)) || 'null')
    if (
      r?.reset === reset &&
      [r.x, r.y, r.width, r.height].every(Number.isSafeInteger) &&
      r.width > 0 &&
      r.height > 0
    )
      return { x: r.x, y: r.y, width: r.width, height: r.height }
  } catch {
    /* An old or damaged preference is equivalent to first launch. */
  }
}

export function rememberPosition(role: Role, r: Rect, reset: number) {
  try {
    localStorage.setItem(key(role), JSON.stringify({ ...r, reset }))
  } catch {
    /* WebView storage may be disabled. */
  }
}

function clamp(value: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, Math.round(value)))
}
const area = (screen: Screen) => ({ ...screen.workArea.position, ...screen.workArea.size })
function overlap(a: Rect, b: Rect) {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  return Math.max(0, width) * Math.max(0, height)
}
function display(screens: Screen[], hint?: Rect) {
  if (!screens.length) throw Error('未找到可用显示器')
  if (!hint) return screens[0]
  return screens.reduce((best, s) => (overlap(area(s), hint) > overlap(area(best), hint) ? s : best))
}
function fit(r: Rect, work: Rect) {
  const width = Math.min(work.width, r.width),
    height = Math.min(work.height, r.height)
  return {
    x: clamp(r.x, work.x, work.x + work.width - width),
    y: clamp(r.y, work.y, work.y + work.height - height),
    width,
    height,
  }
}

// All saved coordinates use physical pixels, including negative monitor origins.
// Rescaling the portrait preserves its feet. A conversation keeps its own top left.
export function portraitLayout(screens: Screen[], old: Rect | undefined, percent: number) {
  const screen = display(screens, old)
  const work = area(screen),
    dpi = screen.scaleFactor
  const scale = Math.min(
    Math.max(0.5, Math.min(percent / 100, 3)),
    work.width / dpi / 156,
    Math.max(0, (work.height / dpi - 42) / 200),
  )
  const width = Math.round(Math.max(120, 156 * scale) * dpi)
  const height = Math.round((42 + 200 * scale) * dpi)
  const margin = Math.round(24 * dpi)
  const x = old
    ? old.x + Math.floor(old.width / 2) - Math.floor(width / 2)
    : work.x + work.width - margin - width
  const y = old ? old.y + old.height - height : work.y + work.height - margin - height
  const bounds = fit({ x, y, width, height }, work)
  return { bounds, dpi, faceRight: bounds.x + bounds.width / 2 < work.x + work.width / 2 }
}
export function chatLayout(
  screens: Screen[],
  old: Rect | undefined,
  portrait: Rect | undefined,
  w: number,
  h: number,
) {
  const screen = display(screens, old ?? portrait)
  const work = area(screen),
    dpi = screen.scaleFactor
  const width = Math.round(clamp(w, 340, 800) * dpi),
    height = Math.round(clamp(h, 360, 960) * dpi)
  if (old) return fit({ ...old, width, height }, work)
  const gap = Math.round(10 * dpi)
  if (!portrait)
    return fit(
      {
        x: work.x + work.width - width - 2 * gap,
        y: work.y + work.height - height - 2 * gap,
        width,
        height,
      },
      work,
    )
  const roomLeft = portrait.x - work.x
  const roomRight = work.x + work.width - portrait.x - portrait.width
  const x = roomLeft >= roomRight ? portrait.x - gap - width : portrait.x + portrait.width + gap
  return fit({ x, y: portrait.y + portrait.height - height, width, height }, work)
}
