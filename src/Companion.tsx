import { createContext, useContext, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Check, Image, X } from 'lucide-react'
import { portraits } from '@artwork'
import { poseLabels } from './activity'
import type { Pose } from './activity'

type Portrait = (typeof portraits)[number]
export type Style = 'chibi' | 'anime'
type Preference = { portrait: Portrait; style: Style; floating: boolean; shuffle: boolean }
const styleLabels = { chibi: 'Q 版', anime: '动漫立绘' } as const
const key = 'companion.appearance.v1'
const initial: Preference = { portrait: portraits[0], style: 'chibi', floating: true, shuffle: true }

function readPreference(): Preference {
  try {
    const value = JSON.parse(localStorage.getItem(key) || 'null')
    return {
      portrait: portraits.find((p) => p.id === value?.id) ?? initial.portrait,
      style: value?.style === 'anime' ? 'anime' : 'chibi',
      floating: value?.floating !== false,
      shuffle: value?.shuffle !== false,
    }
  } catch {
    return initial
  }
}

const Appearance = createContext({ ...initial, open: () => {}, hide: () => {} })
export const useAppearance = () => useContext(Appearance)

// Cell 3 on the original sheets is retired. Both working poses share a separate image.
const cells = { smile: 0, hair: 1, thinking: 2, waiting: 4, done: 5 }

function poseFrame(portrait: Portrait, style: Style, pose: Pose) {
  if (pose === 'idle') return null
  if (pose === 'working') {
    const { src, sourceHeight } = portrait.working
    return { src, sourceHeight, ...portrait.working[style] }
  }
  const sheet = portrait.poses[style]
  const cell = cells[pose]
  return { ...sheet, left: sheet.left[cell % 3], top: sheet.top[Math.floor(cell / 3)] }
}

export function PoseArtwork({ portrait, style, pose }: { portrait: Portrait; style: Style; pose: Pose }) {
  const frame = poseFrame(portrait, style, pose)
  const src = frame?.src ?? portrait[style]
  const crop = frame
    ? {
        left: (-100 * frame.left) / frame.width + '%',
        top: (-100 * frame.top) / frame.height + '%',
        height: (100 * frame.sourceHeight) / frame.height + '%',
      }
    : undefined
  const aspectRatio = frame ? frame.width / frame.height : style === 'chibi' ? 1 : 2 / 3
  return (
    <span className="pose" data-pose={pose}>
      <span className="pose-cutout" style={{ aspectRatio }}>
        <img key={src} draggable={false} alt="" src={src} style={crop} />
      </span>
    </span>
  )
}

export function Companion() {
  const { portrait, style } = useContext(Appearance)
  return <img className="portrait" src={portrait[style]} alt={portrait.name} draggable={false} />
}

export function AppearanceButton({ label = false }: { label?: boolean }) {
  const { open } = useContext(Appearance)
  return (
    <button
      type="button"
      title="助手形象"
      aria-label="助手形象"
      className={label ? 'change-art' : 'icon'}
      onClick={open}
    >
      <Image aria-hidden="true" />
      {label && '切换形象'}
    </button>
  )
}

export function AppearanceProvider({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState(readPreference)
  const [draft, setDraft] = useState<Preference | null>(null)
  const [preview, setPreview] = useState<Pose>('idle')
  const dialog = useRef<HTMLDialogElement>(null)
  const visible = draft !== null
  useLayoutEffect(() => {
    if (visible) dialog.current?.showModal()
  }, [visible])

  function save(selection: Preference) {
    setCurrent(selection)
    try {
      const { portrait, ...options } = selection
      localStorage.setItem(key, JSON.stringify({ id: portrait.id, ...options }))
    } catch {
      // Keep the selection for this window when persistent WebView storage is disabled.
    }
  }

  return (
    <Appearance.Provider
      value={{
        ...current,
        open: () => {
          setPreview('idle')
          setDraft(current)
        },
        hide: () => {
          save({ ...current, floating: false })
          setDraft((old) => old && { ...old, floating: false })
        },
      }}
    >
      {children}
      <dialog
        ref={dialog}
        aria-labelledby="appearance-title"
        className="appearance"
        onClose={() => setDraft(null)}
      >
        {draft && (
          <>
            <div className="row">
              <h2 id="appearance-title">助手形象</h2>
              <div className="grow" />
              <button className="icon" aria-label="关闭" onClick={() => dialog.current?.close()}>
                <X />
              </button>
            </div>
            <div className="art-styles" role="group" aria-label="画风">
              {(['chibi', 'anime'] as const).map((style) => (
                <button
                  key={style}
                  aria-pressed={draft.style === style}
                  onClick={() => setDraft({ ...draft, style })}
                >
                  {styleLabels[style]}
                </button>
              ))}
            </div>
            <div className="art-options" role="group" aria-label="角色">
              {portraits.map((portrait) => (
                <button
                  key={portrait.id}
                  aria-pressed={draft.portrait.id === portrait.id}
                  onClick={() => setDraft({ ...draft, portrait })}
                >
                  <PoseArtwork portrait={portrait} style={draft.style} pose={preview} />
                  {portrait.name}
                  {draft.portrait.id === portrait.id && <Check aria-hidden="true" />}
                </button>
              ))}
            </div>
            <label className="pose-preview">
              预览姿态
              <select value={preview} onChange={(event) => setPreview(event.target.value as Pose)}>
                {Object.entries(poseLabels).map(([pose, label]) => (
                  <option value={pose} key={pose}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <div className="pet-settings">
              <label className="toggle">
                显示悬浮助手
                <input
                  type="checkbox"
                  role="switch"
                  checked={draft.floating}
                  onChange={(e) => setDraft({ ...draft, floating: e.target.checked })}
                />
              </label>
              <label className="toggle">
                随机待机
                <input
                  type="checkbox"
                  role="switch"
                  checked={draft.shuffle}
                  disabled={!draft.floating}
                  onChange={(e) => setDraft({ ...draft, shuffle: e.target.checked })}
                />
              </label>
            </div>
            <small className="byline">{draft.portrait.caption}</small>
            {draft.portrait.credits && (
              <details key={draft.portrait.id}>
                <summary>素材来源与使用说明</summary>
                <div className="art-notes" tabIndex={0}>
                  {draft.portrait.credits}
                </div>
              </details>
            )}
            <div className="row">
              <div className="grow" />
              <button onClick={() => dialog.current?.close()}>取消</button>
              <button
                className="primary"
                onClick={() => {
                  save(draft)
                  dialog.current?.close()
                }}
              >
                应用形象
              </button>
            </div>
          </>
        )}
      </dialog>
    </Appearance.Provider>
  )
}
