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

export type PortraitPosition = ReturnType<typeof portraitLayout> & { head?: Rect }

// Measure the visible crown once per rendered pose. Custom PNGs can have
// arbitrary transparent margins, and the artwork need not be centered.
export function portraitHead(pet: PortraitPosition, pixels: Uint8Array, bar: number): Rect | undefined {
  const { bounds: b, dpi } = pet
  const depth = Math.round(Math.min(34 * dpi, (b.height - bar) * 0.18))
  let top = -1,
    left = b.width,
    right = -1
  for (let y = bar; y < b.height && (top === -1 || y < top + depth); y++) {
    for (let x = 0, offset = 4 * y * b.width + 3; x < b.width; x++, offset += 4) {
      if (pixels[offset] < 48) continue
      if (top === -1) top = y
      left = Math.min(left, x)
      right = Math.max(right, x)
    }
  }
  if (top < 0) return
  return { x: b.x + left, y: b.y + top, width: right - left + 1, height: Math.min(b.height - top, depth) }
}

export function bubbleLayout(pet: PortraitPosition, width: number, height: number, obstacles: Rect[]) {
  const { bounds: b, work, dpi, faceRight } = pet
  const px = (v: number) => Math.round(v * dpi)
  const gap = px(2)
  const head = pet.head ?? { x: b.x, y: b.y + px(38), width: b.width, height: px(34) }
  const center = Math.round(head.x + head.width / 2)
  // Let the tail come alongside the hair. Keep room for the 6 px entrance motion.
  const sideY = head.y + Math.max(0, head.height - px(6)) - height
  const above = head.y - gap - height
  // A chat docked against a screen edge can leave enough width above the
  // portrait if the body slides sideways while the tail stays over the crown.
  let start = work.x,
    end = work.x + work.width
  for (const panel of obstacles) {
    if (panel.y + panel.height <= above || panel.y >= head.y) continue
    if (panel.x + panel.width <= center) start = Math.max(start, panel.x + panel.width + gap)
    if (panel.x >= center) end = Math.min(end, panel.x - gap)
  }
  const aboveX = clamp(center - width / 2, start, end - width)
  const candidates = [
    { x: head.x - gap - width, y: sideY, side: 'left' },
    { x: head.x + head.width + gap, y: sideY, side: 'right' },
    { x: aboveX, y: above, side: 'above' },
    { x: b.x - gap - width, y: head.y, side: 'left' },
    { x: b.x + b.width + gap, y: head.y, side: 'right' },
  ] as const
  const clear = (r: Rect) => !obstacles.some((o) => overlap(o, r))
  const choices = candidates
    .map(({ x, y, side }, i) => {
      const r = fit({ x, y, width, height }, work)
      if (r.width !== width || r.height !== height || !clear(r)) return
      // A constrained top position must not slide down onto the face.
      if (side === 'above' && r.y > above) return
      if (side !== 'above' && (r.x !== x || (r.y > sideY && r.x < b.x + b.width && r.x + r.width > b.x)))
        return
      const preference = i < 2 ? (faceRight === (side === 'right') ? 0 : 1) : i
      return { bounds: r, score: preference + (Math.abs(x - r.x) + Math.abs(y - r.y)) / dpi }
    })
    .filter((c) => !!c)
  const bounds = choices.sort((a, b) => a.score - b.score)[0]?.bounds
  if (!bounds) return
  const tip = clamp(center - bounds.x, px(15), width - px(15))
  const direction = Math.sign(center - bounds.x - tip)
  const travel = bounds.y + height <= head.y ? gap : px(6)
  // Slide just clear of the actual button row on hover. Do not lift a side
  // bubble by an entire toolbar height if a small lateral shift suffices.
  const half = Math.min(Math.floor(b.width / 4), px(28)) * 2
  const toolbar = {
    x: b.x + Math.floor(b.width / 2) - half,
    y: b.y + px(5),
    width: 2 * half,
    height: px(28),
  }
  let hover: Rect | undefined
  if (overlap(bounds, toolbar)) {
    const left = bounds.x + width <= center
    const right = bounds.x >= center
    const beside = left ? toolbar.x - gap - width : toolbar.x + toolbar.width + gap
    const lateral = { ...bounds, x: beside }
    const up = { ...bounds, y: toolbar.y - gap - height }
    if ((left || right) && beside >= work.x && beside + width <= work.x + work.width && clear(lateral))
      hover = lateral
    else if (up.y >= work.y && clear(up)) hover = up
  }
  return { bounds, tip, direction, travel, hover }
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
