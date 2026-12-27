import { useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { availableMonitors, currentMonitor, getCurrentWindow } from '@tauri-apps/api/window'
import { frameFor, type Style } from '../artwork/frame'
import { portraits } from '@artwork'
import {
  activityLabels,
  idleDelay,
  nextIdle,
  poseFor,
  type IdlePose,
  type Status,
  type Pose,
} from './activity'
import { imageFor, usePictures } from './personal'
import { useAppearance } from './Companion'
import {
  portraitLayout,
  portraitHead,
  readPosition,
  rememberPosition,
  type PortraitPosition,
} from './windowLayout'
import type { Preferences } from './Preferences'

const win = getCurrentWindow()
type Portrait = (typeof portraits)[number]
const icons = [
  'M3 4H21V17H10L5 21V17H3Z',
  'M3 7H9M15 7H21M3 17H13M19 17H21M9 7a3 3 0 1 0 6 0a3 3 0 1 0-6 0M13 17a3 3 0 1 0 6 0a3 3 0 1 0-6 0',
  'M3 5H6C10 5 14 19 18 19H21M17 15L21 19L17 23M3 19H6C8 19 9 16 10 15M14 9C15 7 16 5 18 5H21M17 1L21 5L17 9',
  'M5 5L19 19M5 19L19 5',
].map((path) => new Path2D(path))

function load(src: string) {
  const image = new Image()
  image.src = src
  return image.decode().then(() => image)
}

function draw(
  image: HTMLImageElement,
  portrait: Portrait,
  style: Style,
  custom: boolean,
  pose: Pose,
  placement: ReturnType<typeof portraitLayout>,
  label: string,
  dark: boolean,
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
  if (!custom && pose === 'working' && faceRight) ctx.scale(-1, 1)
  if (custom) {
    const scale = Math.min(body / image.naturalHeight, width / image.naturalWidth)
    const w = image.naturalWidth * scale,
      h = image.naturalHeight * scale
    ctx.drawImage(image, -w / 2, body - h, w, h)
  } else {
    const crop = frameFor(portrait.layout[style], pose)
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
) {
  const { portrait, style, shuffle, floating, personal, version } = useAppearance()
  const pictures = usePictures(personal ? version : '')
  const [idle, setIdle] = useState<IdlePose>('idle')
  const [move, relocate] = useState(0)
  const [position, placed] = useState<PortraitPosition & { pose: Pose }>()
  const [systemDark, changeMode] = useState(() => matchMedia('(prefers-color-scheme:dark)').matches)
  const dark = prefs.theme === 'system' ? systemDark : prefs.theme === 'dark'
  const { scale, resetPositions } = prefs
  const visible = floating && !avoid
  const target = poseFor(status, idle)
  const art = personal && imageFor(pictures, target)
  const original = target === 'idle' ? portrait[style] : portrait.poses[style]
  const cache = useRef(new Map<string, Promise<HTMLImageElement>>())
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
  useEffect(() => {
    cache.current.clear()
    if (!visible || personal) return
    for (const src of [portrait[style], portrait.poses[style]]) {
      const image = load(src)
      cache.current.set(src, image)
      void image.catch(() => cache.current.delete(src))
    }
  }, [portrait, style, version, personal, visible])
  useEffect(() => {
    if (!visible || status !== 'idle' || !shuffle) return
    const timeout = window.setTimeout(() => setIdle(nextIdle(idle)), idleDelay(idle))
    return () => clearTimeout(timeout)
  }, [visible, status, shuffle, idle])
  useEffect(() => {
    if (status !== 'idle' || !shuffle) setIdle('idle')
  }, [status, shuffle])

  // The render dependencies intentionally exclude chat visibility, content,
  // focus, size and position. Only completed frames enter the native queue.
  useEffect(() => {
    let stale = false
    const render = async () => {
      if (stale) return
      if (!visible) {
        placed(undefined)
        return invoke<void>('hide_portrait')
      }
      const src = art || original
      if (!cache.current.has(src)) cache.current.set(src, load(src))
      const [image, screens, monitor] = await Promise.all([
        cache.current.get(src)!,
        availableMonitors(),
        currentMonitor(),
      ])
      if (stale) return
      const old = readPosition('portrait', resetPositions)
      const layout = portraitLayout(!old && monitor ? [monitor] : screens, old, scale)
      const label =
        prefs.bubbleMode !== 'off' && !(attention && prefs.decisionReminder === 'count')
          ? ''
          : attention
            ? prefs.decisionReminder === 'count'
              ? String(attention)
              : '待处理 · ' + attention
            : activityLabels[status] + (pending ? ' · 待合入 ' + pending : '')
      const { pixels, metrics } = draw(image, portrait, style, !!art, target, layout, label, dark)
      const head = portraitHead(layout, pixels, metrics.bar)
      await invoke('paint_portrait', pixels, {
        headers: { 'x-portrait': JSON.stringify({ ...metrics, attention: !!attention }) },
      })
      if (!stale) {
        rememberPosition('portrait', layout.bounds, resetPositions)
        placed({ ...layout, head, pose: target })
      }
    }
    const schedule = () => {
      queue.current = queue.current.then(render).catch((e) => {
        if (!stale) onError('人物图层更新失败。' + String(e))
      })
    }
    const timer =
      visible && (status === 'working' || status === 'thinking')
        ? window.setTimeout(schedule, 85)
        : undefined
    if (!timer) schedule()
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [
    visible,
    move,
    resetPositions,
    scale,
    dark,
    status,
    pending,
    attention,
    prefs.decisionReminder,
    prefs.bubbleMode,
    portrait,
    style,
    target,
    original,
    art,
    onError,
  ])
  function shufflePose() {
    if (status === 'idle') setIdle((old) => nextIdle(old))
  }
  const anchor = visible && position ? { ...position, ready: position.pose === target } : undefined
  return { shufflePose, position: anchor, systemDark }
}
