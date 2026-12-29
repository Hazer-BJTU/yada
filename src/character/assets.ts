import { useCallback, useEffect, useMemo } from 'react'
import type { Source, Style } from './types.ts'

async function decode(src: Source) {
  const image = new Image()
  image.src = typeof src === 'string' ? src : URL.createObjectURL(src)
  try {
    await image.decode()
    return image
  } finally {
    if (typeof src !== 'string') URL.revokeObjectURL(image.src)
  }
}

// Scope the cache to the visible style. A late failure must only evict
// the failed decode, even if the user has already changed character.
export function usePortraitAssets(style: Style, visible: boolean) {
  const cache = useMemo(() => new Map<Source, Promise<HTMLImageElement>>(), [style, visible])
  const load = useCallback(
    (src: Source) => {
      const current = cache.get(src)
      if (current) return current
      const image = decode(src)
      cache.set(src, image)
      void image.catch(() => cache.delete(src))
      return image
    },
    [cache],
  )
  useEffect(() => {
    if (visible) for (const src of Object.values(style.assets)) void load(src)
  }, [load, style, visible])
  return load
}
