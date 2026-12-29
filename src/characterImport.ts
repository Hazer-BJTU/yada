import { unzipSync } from 'fflate'
import { character, type Character } from '../artwork/pack.ts'
import type { Source } from './character/types.ts'

const imageLimit = 4 * 1024 * 1024
const packLimit = 32 * 1024 * 1024
const text = new TextDecoder('utf-8', { fatal: true })
const archivePath = (name: string) => name.replaceAll('\\', '/').replace(/^(?:\.\/)+/, '')

function picture(name: string, bytes: Uint8Array) {
  if (bytes.length > imageLimit) throw Error('单张图片不能超过 4 MiB')
  const png = /\.png$/i.test(name) && [137, 80, 78, 71, 13, 10, 26, 10].every((n, i) => bytes[i] === n)
  const webp =
    /\.webp$/i.test(name) &&
    String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' &&
    String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP'
  if (!png && !webp) throw Error('仅支持有效的 PNG 或 WebP 图片')
  return new Blob([bytes.slice()], { type: png ? 'image/png' : 'image/webp' })
}

// Read from memory only. Nothing from an archive is extracted to a disk path.
export function unpack(bytes: Uint8Array): Character {
  if (bytes.length > packLimit) throw Error('角色包不能超过 32 MiB')
  const names = new Set<string>()
  let total = 0
  const files = unzipSync(bytes, {
    filter({ name, originalSize, size, compression }) {
      const path = archivePath(name)
      if (!path || path.endsWith('/')) return false
      if (
        path.split('/').some((p) => !p || p === '.' || p === '..' || p.includes(':') || p.includes('\0'))
      )
        throw Error('角色包包含无效路径')
      const image = /\.(png|webp)$/i.test(path)
      if (!image && !/(^|\/)(character\.json|CREDITS\.txt)$/.test(path)) return false
      if (names.has(path.toLowerCase())) throw Error('角色包中存在重复的文件名')
      names.add(path.toLowerCase())
      total += originalSize
      if (
        names.size > 128 ||
        total > packLimit ||
        originalSize > (image ? imageLimit : 128 * 1024) ||
        (compression === 0 && size !== originalSize)
      )
        throw Error('角色包文件过多或解压后过大')
      return true
    },
  })
  const entries = Object.entries(files).map(([name, data]) => [archivePath(name), data] as const)
  const manifests = entries.filter(([name]) => /(^|\/)character\.json$/.test(name))
  if (manifests.length !== 1) throw Error('角色包中应有一份 character.json')
  const [name, json] = manifests[0]
  const folder = name.slice(0, -'character.json'.length)
  const images = new Map<string, Blob>()
  let details = ''
  for (const [path, data] of entries) {
    if (!path.startsWith(folder)) continue
    const file = path.slice(folder.length)
    if (file === 'CREDITS.txt') details = text.decode(data)
    else if (file !== 'character.json') images.set(file, picture(file, data))
  }
  return character(JSON.parse(text.decode(json)), images, details)
}

export async function importCharacter(file: File) {
  const zip = /\.zip$/i.test(file.name)
  if (file.size > (zip ? packLimit : imageLimit)) throw Error('角色包最大 32 MiB，单张图片最大 4 MiB')
  const bytes = new Uint8Array(await file.arrayBuffer())
  const pack = zip
    ? unpack(bytes)
    : character(
        {
          version: 2,
          id: crypto.randomUUID(),
          name: file.name.replace(/\.[^.]*$/, '').slice(0, 80),
          styles: {
            original: {
              name: '原图',
              assets: { base: file.name },
              frames: { stand: { asset: 'base' } },
              bindings: { 'idle.default': 'stand' },
            },
          },
        },
        new Map([[file.name, picture(file.name, bytes)]]),
      )
  // Decode each referenced image once before allowing any local changes.
  const sizes = new Map<Source, { width: number; height: number }>()
  let pixels = 0
  for (const style of pack.styles) {
    for (const src of Object.values(style.assets)) {
      if (!(src instanceof Blob)) throw Error('角色图片无效')
      if (sizes.has(src)) continue
      const image = await createImageBitmap(src).catch(() => {
        throw Error('无法解码角色图片，请检查 PNG 或 WebP 文件是否完整')
      })
      const size = { width: image.width, height: image.height }
      image.close()
      pixels += size.width * size.height
      if (Math.max(size.width, size.height) > 4096 || pixels > 32 * 1024 * 1024)
        throw Error('图片边长不能超过 4096 像素，角色包总像素不能超过 32 MP')
      sizes.set(src, size)
    }
    for (const { asset, crop } of Object.values(style.frames)) {
      const size = sizes.get(style.assets[asset])!
      if (
        crop &&
        (crop.left + crop.width / 2 >= size.width || crop.top + 0.99 * crop.height > size.height + 0.01)
      )
        throw Error('姿态裁剪坐标超出图片范围')
    }
  }
  return { ...pack, id: 'local:' + pack.id }
}
