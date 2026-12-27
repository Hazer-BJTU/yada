export type Rect = { x: number; y: number; width: number; height: number }
export type Screen = {
  scaleFactor: number
  workArea: { position: { x: number; y: number }; size: { width: number; height: number } }
}
type Role = 'portrait' | 'conversation' | 'decision'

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
  return { bounds, work, dpi, faceRight: bounds.x + bounds.width / 2 < work.x + work.width / 2 }
}

export type PortraitPosition = ReturnType<typeof portraitLayout>

// The visible character starts below a reserved 38 px hover toolbar. Use the
// head as the anchor, but leave the entire toolbar and both panels usable.
export function bubbleLayout(pet: PortraitPosition, width: number, height: number, obstacles: Rect[]) {
  const { bounds: b, work, dpi, faceRight } = pet
  const gap = Math.round(6 * dpi)
  const center = Math.round(b.x + b.width / 2)
  const bar = Math.round(38 * dpi)
  const body = { ...b, y: b.y + bar, height: b.height - bar }
  const top = body.y - gap - height
  const inset = Math.round(0.15 * b.width)
  const candidates = [
    { x: center - inset - width, y: top, side: 'left' },
    { x: center + inset, y: top, side: 'right' },
    { x: center - Math.round(width / 2), y: top, side: 'above' },
    { x: b.x - gap - width, y: b.y + Math.round(40 * dpi), side: 'left' },
    { x: b.x + b.width + gap, y: b.y + Math.round(40 * dpi), side: 'right' },
  ] as const
  const choices = candidates
    .map(({ x, y, side }, i) => {
      const rect = fit({ x, y, width, height }, work)
      const covered = obstacles.reduce((n, r) => n + overlap(rect, r), 0)
      const shift = Math.abs(x - rect.x) + Math.abs(y - rect.y)
      const preference = i < 2 ? (faceRight === (side === 'right') ? 0 : 1) : i
      return { bounds: rect, score: covered * 100 + shift / dpi + preference }
    })
    .filter((c) => !overlap(body, c.bounds) && c.bounds.width === width && c.bounds.height === height)
  const bounds = choices.sort((a, b) => a.score - b.score)[0]?.bounds
  if (!bounds || obstacles.some((r) => overlap(bounds, r))) return
  const tip = clamp(center - bounds.x, Math.round(22 * dpi), width - Math.round(22 * dpi))
  return { bounds, tip, direction: Math.sign(center - bounds.x - tip) }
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

export function clearDecisionPosition() {
  try {
    localStorage.removeItem(key('decision'))
  } catch {
    /* In-memory placement remains available. */
  }
}

export type Side = 'left' | 'right' | 'above' | 'below'
export type Placement = { bounds: Rect; side: Side | 'free' }
export function decisionLayout(
  screens: Screen[],
  chat: Rect | undefined,
  portrait: Rect | undefined,
  free: Rect | undefined,
  height: number,
  preferred?: Side,
  drop?: Rect,
): Placement | undefined {
  const anchor = chat ?? portrait
  const screen = display(screens, free ?? anchor)
  const work = area(screen),
    dpi = screen.scaleFactor
  const px = (n: number) => Math.round(n * dpi)
  const gap = px(10)
  const width = Math.min(px(366), work.width)
  const h = Math.min(px(clamp(height, 190, 480)), work.height)
  if (free) return { side: 'free', bounds: fit({ ...free, width, height: h }, work) }
  if (drop && !anchor) return undefined
  if (!anchor)
    return {
      side: 'free',
      bounds: fit(
        { x: work.x + work.width - width - gap, y: work.y + work.height - h - gap, width, height: h },
        work,
      ),
    }

  // Shrink to the available side before considering a different axis.
  // Work areas and anchors stay in physical pixels even on secondary monitors.
  const candidates: { side: Side; bounds: Rect; score: number }[] = []
  for (const side of ['right', 'left', 'below', 'above'] as const) {
    const horizontal = side === 'right' || side === 'left'
    const room =
      side === 'right'
        ? work.x + work.width - anchor.x - anchor.width - gap
        : side === 'left'
          ? anchor.x - work.x - gap
          : side === 'above'
            ? anchor.y - work.y - gap
            : work.y + work.height - anchor.y - anchor.height - gap
    const w = horizontal ? Math.min(room, width) : width
    const size = horizontal ? h : Math.min(room, h)
    if (w < px(300) || size < px(184)) continue
    const x =
      side === 'right' ? anchor.x + anchor.width + gap : side === 'left' ? anchor.x - w - gap : anchor.x
    const y =
      side === 'below'
        ? anchor.y + anchor.height + gap
        : side === 'above'
          ? anchor.y - size - gap
          : chat
            ? anchor.y
            : anchor.y + anchor.height - size
    const bounds = fit({ x, y, width: w, height: size }, work)
    if (overlap(bounds, anchor)) continue
    const covered = portrait ? overlap(bounds, portrait) : 0
    const score =
      (covered ? 1000 + covered / (w * size) : 0) +
      (side === preferred ? -100 : 0) +
      (horizontal ? 0 : 20) +
      (1 - (w * size) / (width * h)) * 10
    if (drop) {
      const dx = Math.abs(drop.x - bounds.x),
        dy = Math.abs(drop.y - bounds.y)
      const edge =
        side === 'left'
          ? Math.abs(drop.x + drop.width - bounds.x - w)
          : side === 'above'
            ? Math.abs(drop.y + drop.height - bounds.y - size)
            : horizontal
              ? dx
              : dy
      if (edge > px(20) || (horizontal ? dy : dx) > px(64)) continue
    }
    candidates.push({ side, bounds, score })
  }
  const best = candidates.sort((a, b) => a.score - b.score)[0]
  if (best && (!chat || !portrait || !overlap(best.bounds, portrait)))
    return { side: best.side, bounds: best.bounds }
  // No clear space next to chat: use its existing surface, never stack windows.
  if (chat || drop) return undefined
  return { side: 'free', bounds: fit({ x: work.x + gap, y: work.y + gap, width, height: h }, work) }
}
