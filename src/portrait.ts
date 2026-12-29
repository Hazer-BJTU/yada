import { useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { availableMonitors, currentMonitor, getCurrentWindow } from '@tauri-apps/api/window'
import { activityLabels, type Status } from './activity'
import { usePortraitAssets } from './character/assets'
import { behaviorFor } from './character/behavior'
import { useIdleVariant } from './character/idle'
import type { Action } from './character/actions'
import { useTaskFrame } from './character/variants'
import type { Frame, Style } from './character/types'
import { useAppearance } from './Companion'
import {
  portraitLayout,
  portraitHead,
  readPosition,
  rememberPosition,
  type PortraitPosition,
} from './windowLayout'
import type { Preferences } from './settings'

const win = getCurrentWindow()
const icons = [
  'M3 4H21V17H10L5 21V17H3Z',
  'M3 7H9M15 7H21M3 17H13M19 17H21M9 7a3 3 0 1 0 6 0a3 3 0 1 0-6 0M13 17a3 3 0 1 0 6 0a3 3 0 1 0-6 0',
  'M3 5H6C10 5 14 19 18 19H21M17 15L21 19L17 23M3 19H6C8 19 9 16 10 15M14 9C15 7 16 5 18 5H21M17 1L21 5L17 9',
  'M5 5L19 19M5 19L19 5',
].map((path) => new Path2D(path))

function draw(
  image: HTMLImageElement,
  frame: Frame,
  placement: ReturnType<typeof portraitLayout>,
  label: string,
  dark: boolean,
  previous?: HTMLImageElement,
  progress = 1,
) {
  const { bounds, dpi, faceRight } = placement
  const { width, height } = bounds
  const bar = Math.round(38 * dpi),
    button = Math.min(Math.floor(width / 4), Math.round(28 * dpi))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height + bar
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw Error('无法创建人物图层')
  ctx.imageSmoothingQuality = 'high'
  const body = height - bar - Math.round(4 * dpi)
  ctx.save()
  ctx.translate(width / 2, bar)
  if (frame.mirror && faceRight) ctx.scale(-1, 1)
  if (!frame.crop) {
    const paint = (img: HTMLImageElement) => {
      const scale = Math.min(body / img.naturalHeight, width / img.naturalWidth)
      const w = img.naturalWidth * scale,
        h = img.naturalHeight * scale
      ctx.drawImage(img, -w / 2, body - h, w, h)
    }
    if (previous && progress < 1) {
      // Add the two weighted premultiplied colors so opaque regions stay opaque.
      ctx.globalAlpha = 1 - progress
      paint(previous)
      ctx.globalCompositeOperation = 'lighter'
      ctx.globalAlpha = progress
    }
    paint(image)
  } else {
    const crop = frame.crop
    const w = (body * crop.width) / crop.height
    ctx.drawImage(image, crop.left, crop.top, crop.width, crop.height, -w / 2, 0, w, body)
  }
  ctx.restore()
  const ink = dark ? '#edf1f6' : '#323b49'
  const capsule = (y: number, w: number) => {
    const h = Math.round(28 * dpi)
    ctx.fillStyle = dark ? '#20262f' : '#ffffff'
    ctx.strokeStyle = dark ? '#47566a' : '#cbd3dc'
    ctx.lineWidth = dpi
    ctx.beginPath()
    ctx.roundRect((width - w) / 2, y + (bar - h) / 2, w, h, h / 2)
    ctx.fill()
    ctx.stroke()
  }
  if (label) {
    ctx.font = '500 ' + Math.round(11 * dpi) + 'px "Microsoft YaHei UI", sans-serif'
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'center'
    capsule(0, Math.min(width - 4 * dpi, ctx.measureText(label).width + 18 * dpi))
    ctx.fillStyle = ink
    ctx.fillText(label, width / 2, bar / 2, width - 14 * dpi)
  }
  // Additional rows are a replacement for the status area on hover. They
  // never appear in the idle bitmap, including on a slow or minimized WebView.
  capsule(height, Math.min(width - 2 * dpi, 4 * button + 2 * dpi))
  icons.forEach((path, i) => {
    ctx.save()
    ctx.translate(width / 2 + (i - 1.5) * button, height + bar / 2)
    const scale = (15 * dpi) / 24
    ctx.scale(scale, scale)
    ctx.translate(-12, -12)
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.lineWidth = 1.9
    ctx.strokeStyle = ink
    ctx.stroke(path)
    ctx.restore()
  })
  const { data } = ctx.getImageData(0, 0, width, height + bar)
  return { pixels: new Uint8Array(data.buffer), metrics: { bounds, bar, button } }
}

export function usePortrait(
  status: Status,
  pending: number,
  avoid: boolean,
  prefs: Preferences,
  onError: (message: string) => void,
  attention = 0,
  action?: Action,
  run = '',
) {
  const { style, shuffle, floating } = useAppearance()
  const [move, relocate] = useState(0)
  const [position, placed] = useState<{ layout: PortraitPosition; frame: Frame }>()
  const [systemDark, changeMode] = useState(() => matchMedia('(prefers-color-scheme:dark)').matches)
  const dark = prefs.theme === 'system' ? systemDark : prefs.theme === 'dark'
  const { scale, resetPositions } = prefs
  const visible = floating && !avoid
  const { variant, shufflePose } = useIdleVariant(status === 'idle', visible, shuffle)
  const frame = useTaskFrame(style, behaviorFor(status, variant, action), visible, run)
  const source = style.assets[frame.asset]
  const load = usePortraitAssets(style, visible)
  const working = status === 'working' || status === 'thinking'
  const label =
    prefs.bubbleMode !== 'off' && !(attention && prefs.decisionReminder === 'count')
      ? ''
      : attention
        ? prefs.decisionReminder === 'count'
          ? String(attention)
          : '待处理 · ' + attention
        : activityLabels[status] + (pending ? ' · 待合入 ' + pending : '')
  const last = useRef<{ image: HTMLImageElement; style: Style; run: string; mirrored: boolean } | null>(null)
  const queue = useRef(Promise.resolve())
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme:dark)')
    const update = () => changeMode(media.matches)
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])
  useEffect(() => {
    const moved = win.listen<[number, number, number, number]>(
      'portrait-moved',
      ({ payload: [x, y, width, height] }) => {
        if (width > 1 && height > 1) rememberPosition('portrait', { x, y, width, height }, resetPositions)
        relocate((n) => n + 1)
      },
    )
    return () => {
      void moved.then((off) => off())
    }
  }, [resetPositions])
  // The render dependencies intentionally exclude chat visibility, content,
  // focus, size and position. Only completed frames enter the native queue.
  useEffect(() => {
    let stale = false
    let resume: (() => void) | undefined
    const render = async () => {
      if (stale) return
      if (!visible) {
        last.current = null
        placed(undefined)
        return invoke<void>('hide_portrait')
      }
      const [image, screens, monitor] = await Promise.all([
        load(source),
        availableMonitors(),
        currentMonitor(),
      ])
      if (stale) return
      const old = readPosition('portrait', resetPositions)
      const layout = portraitLayout(!old && monitor ? [monitor] : screens, old, scale, style.bodyHeight)
      const mirrored = !!frame.mirror && layout.faceRight
      const previous = last.current
      const canBlend = working && !frame.crop && !style.bodyHeight
      const paint = ({ pixels, metrics }: ReturnType<typeof draw>) =>
        invoke('paint_portrait', pixels, {
          headers: { 'x-portrait': JSON.stringify({ ...metrics, attention: !!attention }) },
        })
      if (
        canBlend && previous && previous.style === style && previous.run === run &&
        previous.mirrored === mirrored && previous.image !== image &&
        !matchMedia('(prefers-reduced-motion: reduce)').matches
      ) {
        const start = performance.now()
        for (const fraction of [0.25, 0.5, 0.75]) {
          await paint(draw(image, frame, layout, label, dark, previous.image, fraction))
          if (stale) return
          const delay = start + fraction * 144 - performance.now()
          if (delay > 0) await new Promise<void>((resolve) => {
            resume = resolve
            window.setTimeout(resolve, delay)
          })
          if (stale) return
          if (performance.now() - start >= 144) break
        }
      }
      const { pixels, metrics } = draw(image, frame, layout, label, dark)
      const head = portraitHead(layout, pixels, metrics.bar)
      await paint({ pixels, metrics })
      if (!stale) {
        last.current = canBlend ? { image, style, run, mirrored } : null
        rememberPosition('portrait', layout.bounds, resetPositions)
        placed({ layout: { ...layout, head }, frame })
      }
    }
    const schedule = () => {
      queue.current = queue.current.then(render).catch((e) => {
        if (!stale) onError('人物图层更新失败。' + String(e))
      })
    }
    const timer = visible && working ? window.setTimeout(schedule, 85) : undefined
    if (!timer) schedule()
    return () => {
      stale = true
      resume?.()
      clearTimeout(timer)
    }
  }, [
    visible,
    move,
    resetPositions,
    scale,
    style,
    dark,
    working,
    run,
    label,
    attention,
    frame,
    source,
    load,
    onError,
  ])
  const anchor = visible && position ? { ...position.layout, ready: position.frame === frame } : undefined
  return { shufflePose, position: anchor, systemDark }
}
