import { createContext, useContext, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Check, Image, X } from 'lucide-react'
import { portraits } from '@artwork'
import { frameFor } from '../artwork/frame'
import type { Style } from '../artwork/frame'
import { imageFor, importPicture, usePictures, saveSet } from './personal'
import type { Pictures } from './personal'
import { poseLabels } from './activity'
import type { Pose } from './activity'

type Portrait = (typeof portraits)[number]
type Preference = {
  portrait: Portrait
  style: Style
  floating: boolean
  shuffle: boolean
  personal: boolean
  version: string
}
const styleLabels = { chibi: 'Q 版', anime: '动漫立绘' } as const
const key = 'companion.appearance.v1'
const initial: Preference = {
  portrait: portraits[0],
  style: 'chibi',
  floating: true,
  shuffle: true,
  personal: false,
  version: '',
}

function readPreference(): Preference {
  try {
    const value = JSON.parse(localStorage.getItem(key) || 'null')
    return {
      portrait: portraits.find((p) => p.id === value?.id) ?? initial.portrait,
      style: value?.style === 'anime' ? 'anime' : 'chibi',
      floating: value?.floating !== false,
      shuffle: value?.shuffle !== false,
      personal: value?.personal === true,
      version: typeof value?.version === 'string' ? value.version : '',
    }
  } catch {
    return initial
  }
}

const Appearance = createContext({ ...initial, open: () => {}, setFloating: (_visible: boolean) => {} })
export const useAppearance = () => useContext(Appearance)

export function PoseArtwork({
  portrait,
  style,
  pose,
  persistent = false,
}: {
  portrait: Portrait
  style: Style
  pose: Pose
  persistent?: boolean
}) {
  const [loaded, setLoaded] = useState(false)
  const [lastPose, remember] = useState<Pose>('thinking')
  useLayoutEffect(() => {
    if (persistent && pose !== 'idle') remember(pose)
  }, [persistent, pose])
  const showIdle = pose === 'idle' || (persistent && !loaded)
  function layer(framePose: Pose, idle: boolean) {
    const frame = frameFor(portrait.layout[style], framePose)
    const src = idle ? portrait[style] : portrait.poses[style]
    const crop = {
      left: (-100 * frame.left) / frame.width + '%',
      top: (-100 * frame.top) / frame.height + '%',
      height: (100 * frame.sourceHeight) / frame.height + '%',
    }
    return (
      <span
        className="pose-cutout"
        data-visible={idle === showIdle}
        style={{ aspectRatio: frame.width / frame.height }}
      >
        <img
          draggable={false}
          alt=""
          src={src}
          style={crop}
          onLoad={persistent && !idle ? () => setLoaded(true) : undefined}
        />
      </span>
    )
  }
  return (
    <span className="pose" data-pose={pose}>
      {(persistent || showIdle) && layer('idle', true)}
      {(persistent || !showIdle) && layer(pose === 'idle' ? lastPose : pose, false)}
    </span>
  )
}

export function Companion() {
  const { portrait, style, personal, version } = useContext(Appearance)
  const pictures = usePictures(personal ? version : '')
  return (
    <img
      className="portrait"
      src={pictures.idle || portrait[style]}
      alt={personal ? '本机形象' : portrait.name}
      draggable={false}
    />
  )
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
  const pictures = usePictures(current.version)
  const [pending, setPending] = useState<Pictures>()
  const [issue, error] = useState('')
  const art = pending ?? pictures
  const input = useRef<HTMLInputElement>(null)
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
          setPending(undefined)
          error('')
          setPreview('idle')
          setDraft(current)
        },
        setFloating: (floating) => {
          save({ ...current, floating })
          setDraft((old) => old && { ...old, floating })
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
                  aria-pressed={!draft.personal && draft.style === style}
                  onClick={() => setDraft({ ...draft, style, personal: false })}
                >
                  {styleLabels[style]}
                </button>
              ))}
              <button
                aria-pressed={draft.personal}
                onClick={() => setDraft({ ...draft, personal: true })}
              >
                本机图片
              </button>
            </div>
            {draft.personal ? (
              <div className="personal">
                {art.idle ? (
                  <img className="portrait" src={imageFor(art, preview)} alt="本机形象" />
                ) : (
                  <p>先选择一张自然站立图。其他姿态可以稍后添加。</p>
                )}
                <input
                  hidden
                  type="file"
                  accept="image/png,image/webp"
                  ref={input}
                  onChange={async (e) => {
                    const file = e.target.files?.[0]
                    e.target.value = ''
                    if (!file) return
                    try {
                      const src = await importPicture(file)
                      setPending({ ...art, [preview]: src })
                      error('')
                    } catch (e) {
                      error(String(e))
                    }
                  }}
                />
                <div className="row">
                  <button
                    onClick={() => input.current?.click()}
                    disabled={!art.idle && preview !== 'idle'}
                  >
                    {art[preview] ? '替换' : '导入'}
                    {poseLabels[preview]}图片
                  </button>
                  {art[preview] && (
                    <button
                      onClick={() => {
                        const next = { ...art }
                        delete next[preview]
                        setPending(next)
                        if (preview === 'idle') setPending({})
                      }}
                    >
                      移除
                    </button>
                  )}
                </div>
              </div>
            ) : (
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
            )}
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
            <small className="byline">
              {draft.personal
                ? '仅保存在本机，支持 PNG / WebP，单张最大 4 MiB。缺少的姿态沿用站姿。'
                : draft.portrait.caption}
            </small>
            {issue && <small className="error">{issue}</small>}
            {!draft.personal && draft.portrait.credits && (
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
                disabled={draft.personal && !art.idle}
                onClick={async () => {
                  try {
                    const version = pending ? crypto.randomUUID() : draft.version
                    if (pending) await saveSet(version, pending)
                    save({ ...draft, version })
                    dialog.current?.close()
                  } catch (e) {
                    error(String(e))
                  }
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
