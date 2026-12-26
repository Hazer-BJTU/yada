import type { Pose } from '../src/activity.ts'

export type Style = 'anime' | 'chibi'

export interface Layout {
  aspect: number
  idleHeight: number
  sheetHeight: number
  // Coordinates in the source PNG. The midpoint of both shoes anchors horizontal placement.
  bounds: Record<Pose, [feetX: number, top: number, bottom: number]>
}

// Keep a 1% transparent margin above and below the silhouette. Scale both axes equally.
export function frameFor(layout: Layout, pose: Pose) {
  const [feetX, top, bottom] = layout.bounds[pose]
  const height = (bottom + 1 - top) / 0.98
  const width = height * layout.aspect
  return {
    left: feetX - width / 2,
    top: top - height * 0.01,
    width,
    height,
    sourceHeight: pose === 'idle' ? layout.idleHeight : layout.sheetHeight,
  }
}
