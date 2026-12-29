import type { Frame, Source, Style } from '../src/character/types.ts'
import { legacyStyle } from './legacy.ts'

export const creditLabels = {
  author: '作者',
  source: '来源',
  license: '许可协议',
  notice: '声明',
}
type Credits = Partial<Record<keyof typeof creditLabels, string>>
export type Character = {
  version: 2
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
    throw Error('角色包 ID 仅支持英文字母、数字、短横线和下划线')
  return value
}

function source(file: unknown, images: Map<string, Source>) {
  if (typeof file !== 'string' || !images.has(file)) throw Error('找不到角色图片，请检查文件名')
  return images.get(file)!
}

// Optional sprite sheet coordinates use the midpoint of the feet and the
// first/last visible rows. Keep a 1% transparent margin at each end.
function geometry(item: Record<string, unknown>, aspect: unknown) {
  const result: Omit<Frame, 'asset'> = { mirror: item.mirror === true }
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

function readStyle(
  id: string,
  style: Record<string, unknown>,
  version: number,
  images: Map<string, Source>,
): Style {
  const name = label(style.name)
  if (version === 1) {
    return legacyStyle(id, name, object(style.poses), (value) => {
      const item = typeof value === 'string' ? { file: value } : object(value)
      return { src: source(item.file, images), ...geometry(item, style.aspect) }
    })
  }
  const assets: Style['assets'] = {}
  const frames: Style['frames'] = {}
  const bindings: Style['bindings'] = {}
  for (const [key, file] of Object.entries(object(style.assets))) {
    if (
      typeof file !== 'string' ||
      !/\.(png|webp)$/i.test(file) ||
      file.split('/').some((part) => !part || part === '.' || part === '..' || /[\\:\0]/.test(part))
    )
      throw Error('请使用角色包内图片的相对路径')
    assets[identifier(key)] = source(file, images)
  }
  for (const [key, value] of Object.entries(object(style.frames))) {
    const item = object(value)
    const asset = identifier(item.asset)
    if (!Object.hasOwn(assets, asset)) throw Error('姿态引用了不存在的图片')
    if (item.mirror !== undefined && typeof item.mirror !== 'boolean') throw Error('镜像设置应为布尔值')
    frames[identifier(key)] = { asset, ...geometry(item, style.aspect) }
  }
  for (const [behavior, value] of Object.entries(object(style.bindings))) {
    if (!/^[a-z][a-z0-9_-]*(\.[a-z][a-z0-9_-]*)+$/.test(behavior))
      throw Error('请检查行为标识')
    const frame = identifier(value)
    if (!Object.hasOwn(frames, frame)) throw Error('行为绑定了不存在的姿态')
    bindings[behavior] = frame
  }
  if (!Object.hasOwn(bindings, 'idle.default')) throw Error('每种画风都需要绑定 idle.default')
  return { id, name, assets, frames, bindings }
}

// Bundled folders and imported archives share one schema and pose fallback.
export function character(data: unknown, images: Map<string, Source>, details = ''): Character {
  const manifest = object(data)
  const version = manifest.version
  if (version !== 1 && version !== 2) throw Error('不支持的角色包版本')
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
  const styles = variants.map(([key, value]) => readStyle(identifier(key), object(value), version, images))
  return { version: 2, id, name, styles, credits, details: details.trim() }
}

export function bundled(data: unknown, files: Record<string, string>, details = '') {
  const images = new Map(Object.entries(files).map(([path, src]) => [path.replace(/^\.\//, ''), src]))
  return character(data, images, details)
}
