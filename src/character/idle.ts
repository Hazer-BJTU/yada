import { useEffect, useState } from 'react'

export const idleVariants = ['default', 'smile', 'hair'] as const
export type IdleVariant = (typeof idleVariants)[number]

export function nextIdle(current: IdleVariant, random = Math.random): IdleVariant {
  const other = idleVariants.filter((variant) => variant !== current)
  return other[Math.floor(random() * other.length)]
}

export function idleDelay(variant: IdleVariant, random = Math.random) {
  return variant === 'default' ? 15000 + random() * 15000 : 5000 + random() * 5000
}

export function useIdleVariant(idle: boolean, visible: boolean, shuffle: boolean) {
  const [variant, setVariant] = useState<IdleVariant>('default')
  useEffect(() => {
    if (!idle || !shuffle) setVariant('default')
  }, [idle, shuffle])
  useEffect(() => {
    if (!idle || !visible || !shuffle) return
    const timer = window.setTimeout(() => setVariant(nextIdle(variant)), idleDelay(variant))
    return () => clearTimeout(timer)
  }, [idle, visible, shuffle, variant])

  function shufflePose() {
    if (idle) setVariant((current) => nextIdle(current))
  }
  return { variant, shufflePose }
}
