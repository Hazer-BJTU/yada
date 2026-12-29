export type Source = string | Blob

// Frames reference a style-local asset. Several frames may share one sheet.
export type Frame = {
  asset: string
  crop?: { left: number; top: number; width: number; height: number }
  mirror?: boolean
}

export type Style = {
  id: string
  name: string
  bodyHeight?: number
  assets: Record<string, Source>
  frames: Record<string, Frame>
  bindings: Record<string, string>
}
