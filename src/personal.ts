import { useEffect, useState } from 'react'
import type { Pose } from './activity'

export type Pictures = Partial<Record<Pose, string>>
const database = 'companion-pictures'
export const readSet = (version: string) =>
  new Promise<Pictures>((resolve, reject) => {
    const open = indexedDB.open(database, 1)
    open.onupgradeneeded = () => open.result.createObjectStore('art')
    open.onerror = () => reject(Error('无法打开本机图片库'))
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction('art', 'readonly')
      const get = tx.objectStore('art').get('current')
      tx.oncomplete = () => {
        db.close()
        resolve(get.result?.version === version ? get.result.pictures : {})
      }
      tx.onabort = () => {
        db.close()
        reject(Error('图片读取失败'))
      }
    }
  })
export const saveSet = (version: string, pictures: Pictures) =>
  new Promise<void>((resolve, reject) => {
    const open = indexedDB.open(database, 1)
    open.onupgradeneeded = () => open.result.createObjectStore('art')
    open.onerror = () => reject(Error('无法打开本机图片库'))
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction('art', 'readwrite')
      tx.objectStore('art').put({ version, pictures }, 'current')
      tx.oncomplete = () => {
        db.close()
        resolve()
      }
      tx.onabort = () => {
        db.close()
        reject(Error('图片保存失败，请检查磁盘空间'))
      }
    }
  })
export function usePictures(version: string) {
  const [data, set] = useState<Pictures>({})
  useEffect(() => {
    let active = true
    if (version)
      readSet(version)
        .then((v) => {
          if (active) set(v)
        })
        .catch(() => {
          if (active) set({})
        })
    else set({})
    return () => {
      active = false
    }
  }, [version])
  return data
}
export function imageFor(pictures: Pictures, pose: Pose) {
  return pictures[pose] ?? (pose === 'working' ? pictures.thinking : undefined) ?? pictures.idle
}
export async function importPicture(file: File) {
  if (!['image/png', 'image/webp'].includes(file.type) || file.size > 4 * 1024 * 1024)
    throw Error('请选择 4 MiB 以内的 PNG 或 WebP')
  const src = await new Promise<string>((ok, fail) => {
    const reader = new FileReader()
    reader.onload = () => ok(String(reader.result))
    reader.onerror = () => fail(Error('无法读取图片'))
    reader.readAsDataURL(file)
  })
  const image = new Image()
  image.src = src
  await image.decode()
  if (
    !image.naturalWidth ||
    !image.naturalHeight ||
    Math.max(image.naturalWidth, image.naturalHeight) > 4096
  )
    throw Error('图片边长不能超过 4096 像素')
  return src
}
