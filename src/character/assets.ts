import { useMemo } from 'react'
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

// Keep the three most recent poses (the full idle rotation). The native
// window keeps showing its previous frame until the next one has decoded.
export function usePortraitAssets(style: Style, visible: boolean) {
  return useMemo(() => {
    const cache = new Map<Source, HTMLImageElement>()
    return async (src: Source) => {
      const image = cache.get(src) ?? (await decode(src))
      cache.delete(src)
      cache.set(src, image)
      if (cache.size > 3) cache.delete(cache.keys().next().value!)
      return image
    }
  }, [style, visible])
}
