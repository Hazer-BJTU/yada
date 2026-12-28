import type { BubbleLine, BubbleKind } from './bubble'
import { bubbleLayout, type Rect, type PortraitPosition } from './windowLayout'
const icons: Record<BubbleKind, string> = {
  reply: 'M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-9l-5 3v-3a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM7 9h10M7 13h6',
  thought:
    'M14 3v4m-2-2h4M7 9l2 4 4 2-4 2-2 4-2-4-4-2 4-2L7 9zm11-2 1.2 2.8L22 11l-2.8 1.2L18 15l-1.2-2.8L14 11l2.8-1.2L18 7z',
  read: 'M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9l-7-7v7h7M8 13h8m-8 4h6',
  edit: 'M4 20l4-1L21 6l-3-3L5 16l-1 4zM15 6l3 3M12 20h9',
  command: 'M4 6l6 6-6 6m9 0h7',
  agent: 'M9 3h6v5H9zM3 16h6v5H3zm12 0h6v5h-6zm-3-8v4m-6 4v-4h12v4',
  computer: 'M2 4h20v13H2zM12 17v4m-5 0h10',
  tool: 'M6 5v14M12 5v14M18 5v14M4 9h4m2 6h4m2-5h4',
  wait: 'M12 2 3.5 5.5v6c0 5 4 9 8.5 10.5 4.5-1.5 8.5-5.5 8.5-10.5v-6L12 2zm0 6v5m0 3v.2',
  done: 'M5 12l4 4L19 6',
  failed: 'M6 6l12 12M6 18 18 6',
}

function wrap(ctx: CanvasRenderingContext2D, text: string, width: number, limit: number) {
  const lines: string[] = []
  const measure = (s: string) => ctx.measureText(s).width
  let row = ''
  for (const { segment } of new Intl.Segmenter('zh', { granularity: 'grapheme' }).segment(text)) {
    if (row && measure(row + segment) > width) {
      if (lines.length === limit - 1) {
        const chars = Array.from(row)
        while (chars.length && measure(chars.join('') + '…') > width) chars.pop()
        lines.push(chars.join('') + '…')
        return lines
      }
      lines.push(row)
      row = ''
    }
    if (row || segment.trim()) row += segment
  }
  if (row) lines.push(row)
  return lines
}

// Trace the pointer as part of the lower edge. Two translucent fills would
// double the alpha at their joint and leave a border across the pointer.
function outline(
  ctx: CanvasRenderingContext2D,
  width: number,
  body: number,
  height: number,
  dpi: number,
  tip: number,
  direction: number,
) {
  const inset = dpi / 2
  const right = width - inset,
    bottom = body - inset
  const radius = 15 * dpi
  const half = 7 * dpi
  const margin = inset + radius + half + 3 * dpi
  // Keep both shoulders on the straight edge even when aiming near a corner.
  const center = Math.max(margin, Math.min(width - margin, tip))
  const x = center + (direction || Math.sign(tip - center)) * 6 * dpi
  const y = height - inset
  ctx.moveTo(inset + radius, inset)
  ctx.arcTo(right, inset, right, bottom, radius)
  ctx.arcTo(right, bottom, inset, bottom, radius)
  ctx.arcTo(center + half, bottom, x, y, 2 * dpi)
  ctx.arcTo(x, y, center - half, bottom, dpi)
  ctx.arcTo(center - half, bottom, inset, bottom, 2 * dpi)
  ctx.arcTo(inset, bottom, inset, inset, radius)
  ctx.arcTo(inset, inset, right, inset, radius)
  ctx.closePath()
}

export function drawBubble(
  pet: PortraitPosition,
  line: BubbleLine,
  obstacles: Rect[],
  dark: boolean,
  maxWidth: number,
  limit: number,
) {
  const { dpi } = pet
  const px = (v: number) => Math.round(v * dpi)
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw Error('无法创建气泡图层')
  const font = '500 ' + px(14) + 'px "Segoe UI","Microsoft YaHei UI",sans-serif'
  const thought = line.kind === 'thought'
  const tail = px(thought ? 12 : 6)
  const base = px(42)
  const extra = line.dots ? px(22) : 0
  const margin = px(15)
  const rowHeight = px(22)
  // Shrink and wrap on constrained desktops before hiding the hint.
  for (const available of new Set([maxWidth, Math.min(maxWidth, 184), Math.min(maxWidth, 144), 120])) {
    ctx.font = font
    const lines = wrap(ctx, line.text, px(available) - base - margin - extra, limit)
    const inkWidth = Math.ceil(Math.max(...lines.map((row) => ctx.measureText(row).width)))
    const width = base + margin + inkWidth + extra
    const h = px(22) + lines.length * rowHeight
    const height = h + tail
    const layout = bubbleLayout(pet, width, height, obstacles)
    if (!layout) continue
    const { tip, direction, bounds, travel, hover } = layout
    canvas.width = width
    canvas.height = height
    ctx.fillStyle = dark ? 'rgba(27,30,37,.94)' : 'rgba(255,255,255,.96)'
    ctx.beginPath()
    if (thought) ctx.roundRect(dpi / 2, dpi / 2, width - dpi, h - dpi, px(15))
    else outline(ctx, width, h, height, dpi, tip, direction)
    ctx.fill()
    ctx.strokeStyle = dark ? 'rgba(217,225,238,.20)' : 'rgba(98,116,143,.28)'
    ctx.lineWidth = dpi
    ctx.stroke()
    if (thought) {
      ctx.beginPath()
      ctx.arc(tip, h + px(4.2), px(2.8), 0, Math.PI * 2)
      const x = tip + direction * px(8)
      ctx.moveTo(x + px(1.8), h + px(10))
      ctx.arc(x, h + px(10), px(1.8), 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.save()
    ctx.translate(margin, px(13))
    ctx.scale((dpi * 17) / 24, (dpi * 17) / 24)
    ctx.lineWidth = 1.8
    ctx.lineJoin = 'round'
    ctx.lineCap = 'round'
    ctx.strokeStyle =
      line.kind === 'wait'
        ? dark
          ? '#ffcb79'
          : '#ae6100'
        : line.kind === 'done'
          ? dark
            ? '#84e0bd'
            : '#0f8056'
          : line.kind === 'failed'
            ? dark
              ? '#ffacac'
              : '#af3c3c'
            : dark
              ? '#bdcff3'
              : '#47608d'
    ctx.stroke(new Path2D(icons[line.kind]))
    ctx.restore()
    ctx.font = font
    ctx.textBaseline = 'middle'
    ctx.fillStyle = dark ? '#f4f6fa' : '#202635'
    const y = px(22)
    lines.forEach((row, i) => ctx.fillText(row, base, y + i * rowHeight))
    let dots: Rect | undefined
    if (line.dots) {
      const x = base + inkWidth + px(3)
      dots = { x, y: y - px(4), width: px(18), height: px(8) }
      for (let i = 0; i < 3; i++) {
        ctx.beginPath()
        ctx.arc(x + px(3 + i * 6), y + px(1), 1.55 * dpi, 0, Math.PI * 2)
        ctx.fill()
      }
    }
    const pixels = new Uint8Array(ctx.getImageData(0, 0, width, height).data.buffer)
    return { pixels, metrics: { pet: pet.bounds, bounds, dots, travel, hover } }
  }
}
