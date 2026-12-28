import { poseNames, type Pose } from '../src/activity.ts'

export type Source = string | Blob
export type Frame = {
  src: Source
  crop?: { left: number; top: number; width: number; height: number }
  mirror?: boolean
}
export type Style = {
  id: string
  name: string
  poses: Record<Pose, Frame>
}
export const creditLabels = {
  author: '作者',
  source: '来源',
  license: '许可协议',
  notice: '声明',
}
type Credits = Partial<Record<keyof typeof creditLabels, string>>
export type Character = {
  id: string
  name: string
  styles: Style[]
  credits: Credits
  details: string
}

function object(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('角色清单格式不正确')
  return value as Record<string, unknown>
}

function label(value: unknown) {
  if (typeof value !== 'string' || !value.trim() || value.length > 80) throw Error('请检查角色和画风名称')
  return value.trim()
}

function identifier(value: unknown) {
  if (typeof value !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(value))
    throw Error('角色和画风 ID 仅支持英文字母、数字、短横线和下划线')
  return value
}

// Optional sprite sheet coordinates use the midpoint of the feet and the
// first/last visible rows. Keep a 1% transparent margin at each end.
function frame(value: unknown, aspect: unknown, images: Map<string, Source>): Frame {
  const item = typeof value === 'string' ? { file: value } : object(value)
  const file = item.file
  if (typeof file !== 'string' || !images.has(file)) throw Error('找不到角色图片，请检查文件名')
  const result: Frame = { src: images.get(file)!, mirror: item.mirror === true }
  if (item.bounds === undefined) return result
  const b = item.bounds
  if (
    !Array.isArray(b) ||
    b.length !== 3 ||
    !b.every((n) => Number.isSafeInteger(n) && n >= 0 && n < 4096) ||
    b[1] >= b[2] ||
    typeof aspect !== 'number' ||
    !(aspect > 0 && aspect <= 4)
  )
    throw Error('请检查姿态裁剪坐标和宽高比')
  const [feetX, top, bottom] = b
  const height = (bottom + 1 - top) / 0.98
  const width = height * aspect
  result.crop = { left: feetX - width / 2, top: top - height * 0.01, width, height }
  return result
}

// Bundled folders and imported archives share one schema and pose fallback.
export function character(data: unknown, images: Map<string, Source>, details = ''): Character {
  const manifest = object(data)
  if (manifest.version !== 1) throw Error('不支持的角色包版本')
  const id = identifier(manifest.id)
  const name = label(manifest.name)
  const metadata = object(manifest.credits ?? {})
  const credits: Credits = {}
  for (const key of Object.keys(creditLabels) as (keyof Credits)[]) {
    const value = metadata[key]
    if (value === undefined) continue
    if (typeof value !== 'string') throw Error('版权信息应为纯文本')
    if (value.trim()) credits[key] = value.trim()
  }
  const variants = Object.entries(object(manifest.styles))
  if (!variants.length || variants.length > 16) throw Error('角色包应包含 1 到 16 种画风')
  const styles = variants.map(([key, value]) => {
    const style = object(value)
    const entries = object(style.poses)
    if (!Object.hasOwn(entries, 'idle')) throw Error('每种画风都需要一张 idle 站姿图')
    const poses = {} as Record<Pose, Frame>
    for (const pose of poseNames) {
      const entry = entries[pose] ?? (pose === 'working' ? entries.thinking : undefined) ?? entries.idle
      poses[pose] = frame(entry, style.aspect, images)
    }
    return { id: identifier(key), name: label(style.name), poses }
  })
  return { id, name, styles, credits, details: details.trim() }
}

export function bundled(data: unknown, files: Record<string, string>, details = '') {
  const images = new Map(Object.entries(files).map(([path, src]) => [path.split('/').at(-1)!, src]))
  return character(data, images, details)
}
