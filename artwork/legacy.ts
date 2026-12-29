import type { Behavior } from '../src/character/behavior.ts'
import type { Frame, Source, Style } from '../src/character/types.ts'
import type { Character } from './pack.ts'

const behaviors = {
  idle: 'idle.default',
  smile: 'idle.smile',
  hair: 'idle.hair',
  thinking: 'task.thinking',
  working: 'task.working',
  waiting: 'attention.approval',
  done: 'result.completed',
} as const satisfies Record<string, Behavior>

type LegacyFrame = Omit<Frame, 'asset'> & { src: Source }
type LegacyStyle = Pick<Style, 'id' | 'name'> & { poses: Record<string, LegacyFrame> }
type LegacyCharacter = Omit<Character, 'version' | 'styles'> & { styles: LegacyStyle[] }

// v1 archives contain bounds, while older IndexedDB entries already have
// calibrated crops. Share the bindings without applying calibration twice.
export function legacyStyle<T>(
  id: string,
  name: string,
  poses: Record<string, T>,
  decode: (entry: T) => LegacyFrame,
): Style {
  if (!Object.hasOwn(poses, 'idle') || poses.idle == null) throw Error('每种画风都需要一张 idle 站姿图')
  const style: Style = { id, name, assets: {}, frames: {}, bindings: {} }
  const sources = new Map<Source, string>()
  for (const [key, behavior] of Object.entries(behaviors)) {
    if (poses[key] == null) continue
    const { src, ...frame } = decode(poses[key])
    const asset = sources.get(src) ?? key
    sources.set(src, asset)
    style.assets[asset] = src
    style.frames[key] = { asset, ...frame }
    style.bindings[behavior] = key
  }
  return style
}

export type SavedCharacter = LegacyCharacter | Character

export function restoreCharacter(pack: SavedCharacter): Character {
  if ('version' in pack) {
    if (pack.version !== 2) throw Error('不支持的本机角色版本')
    return pack
  }
  const styles = pack.styles.map(({ id, name, poses }) => legacyStyle(id, name, poses, (p) => p))
  return { ...pack, version: 2, styles }
}
