import {
  createContext,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { Image, Trash2, Upload, X } from 'lucide-react'
import { portraits } from '@artwork'
import { creditLabels, type Character } from '../artwork/pack'
import { selectFrame } from './character/selector'
import { library } from './personal'

type Selection = { id: string; style: string; floating: boolean; shuffle: boolean }
const key = 'companion.appearance.v1'
const initial: Selection = {
  id: portraits[0].id,
  style: portraits[0].styles[0].id,
  floating: true,
  shuffle: true,
}

function readPreference(): Selection {
  try {
    const value = JSON.parse(localStorage.getItem(key) || 'null')
    return {
      id: value?.personal ? 'personal' : (value?.id ?? initial.id),
      style: value?.style ?? initial.style,
      floating: value?.floating !== false,
      shuffle: value?.shuffle !== false,
    }
  } catch {
    return initial
  }
}

function selected(packs: Character[], choice: Selection) {
  const portrait = packs.find((p) => p.id === choice.id) ?? portraits[0]
  const style = portrait.styles.find((s) => s.id === choice.style) ?? portrait.styles[0]
  return { portrait, style }
}

const Appearance = createContext({
  ...selected(portraits, initial),
  floating: true,
  shuffle: true,
  open: () => {},
  setFloating: (_visible: boolean) => {},
})
export const useAppearance = () => useContext(Appearance)

export function Companion() {
  const { portrait, style } = useAppearance()
  const idle = selectFrame(style, 'idle.default')
  const src = style.assets[idle.asset]
  const clip = useId()
  const [url, setUrl] = useState('')
  useLayoutEffect(() => {
    const url = typeof src === 'string' ? src : URL.createObjectURL(src)
    setUrl(url)
    return () => {
      if (typeof src !== 'string') URL.revokeObjectURL(url)
    }
  }, [src])
  // Keep the original framing of standalone portraits in the welcome view.
  // A shared sheet must expose only its default pose.
  if (idle.crop && Object.values(style.frames).some((f) => f !== idle && style.assets[f.asset] === src)) {
    const { left, top, width, height } = idle.crop
    return (
      <svg
        className="portrait"
        role="img"
        aria-label={portrait.name}
        viewBox={`${left} ${top} ${width} ${height}`}
        preserveAspectRatio="xMidYMax meet"
      >
        <clipPath id={clip}>
          <rect x={left} y={top} width={width} height={height} />
        </clipPath>
        <image href={url || undefined} clipPath={`url(#${clip})`} />
      </svg>
    )
  }
  return (
    <img
      src={url || undefined}
      className="portrait"
      style={{ maxHeight: style.bodyHeight }}
      alt={portrait.name}
      draggable={false}
    />
  )
}

export function AppearanceButton({ label = false }: { label?: boolean }) {
  const { open } = useAppearance()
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

function Credits({ pack }: { pack: Character }) {
  const fields = (Object.keys(creditLabels) as (keyof typeof creditLabels)[]).filter(
    (k) => pack.credits[k],
  )
  return (
    <details className="character-credits">
      <summary>查看版权与声明</summary>
      <div className="art-notes" tabIndex={0}>
        {fields.map((k) => (
          <div key={k}>
            <strong>{creditLabels[k]}</strong>
            {pack.credits[k]}
          </div>
        ))}
        {pack.details && <div>{pack.details}</div>}
        {!fields.length && !pack.details && '此角色包未提供版权信息。'}
      </div>
    </details>
  )
}

type Library = { choice: Selection; packs: Character[] }
function Picker({
  current,
  issue,
  apply,
  close,
}: {
  current: Library
  issue: string
  apply: (next: Library) => void
  close: () => void
}) {
  const [choice, setChoice] = useState(current.choice)
  const [packs, setPacks] = useState(current.packs)
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState('')
  const [notice, inform] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const { portrait, style } = selected([...portraits, ...packs], choice)
  const local = packs.includes(portrait)
  useLayoutEffect(() => {
    dialog.current?.showModal()
  }, [])
  useEffect(() => {
    setChoice((old) => ({ ...old, floating: current.choice.floating }))
  }, [current.choice.floating])

  async function add(file: File) {
    setBusy(true)
    fail('')
    inform('')
    try {
      const { importCharacter } = await import('./characterImport')
      const pack = await importCharacter(file)
      const replace = packs.find((p) => p.id === pack.id)
      setPacks(replace ? packs.map((p) => (p === replace ? pack : p)) : [...packs, pack])
      setChoice({ ...choice, id: pack.id })
      if (replace) inform('应用后将更新「' + replace.name + '」。')
    } catch (e) {
      fail(
        e instanceof Error && e.name === 'Error' && !('code' in e)
          ? e.message
          : '无法读取角色包，请检查压缩文件和清单。',
      )
    } finally {
      setBusy(false)
    }
  }

  async function commit() {
    setBusy(true)
    try {
      if (current.packs !== packs) await library(packs)
      apply({ choice: { ...choice, id: portrait.id, style: style.id }, packs })
      close()
    } catch (e) {
      fail(String(e))
      setBusy(false)
    }
  }

  return (
    <dialog
      ref={dialog}
      className="appearance character-picker"
      aria-labelledby="appearance-title"
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) close()
      }}
    >
      <div className="row">
        <h2 id="appearance-title">助手形象</h2>
        <div className="grow" />
        <button className="icon" aria-label="关闭" disabled={busy} onClick={close}>
          <X />
        </button>
      </div>
      <div className="character-fields">
        <label>
          角色
          <select
            value={portrait.id}
            disabled={busy}
            onChange={(e) => setChoice({ ...choice, id: e.target.value })}
          >
            <optgroup label="内置">
              {portraits.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </optgroup>
            {!!packs.length && (
              <optgroup label="本机">
                {packs.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </label>
        <label>
          画风
          <select
            value={style.id}
            disabled={busy || portrait.styles.length === 1}
            onChange={(e) => setChoice({ ...choice, style: e.target.value })}
          >
            {portrait.styles.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="pet-settings">
        <label className="toggle">
          显示悬浮人物
          <input
            type="checkbox"
            role="switch"
            checked={choice.floating}
            disabled={busy}
            onChange={(e) => setChoice({ ...choice, floating: e.target.checked })}
          />
        </label>
        <label className="toggle">
          随机待机
          <input
            type="checkbox"
            role="switch"
            checked={choice.shuffle}
            disabled={busy || !choice.floating}
            onChange={(e) => setChoice({ ...choice, shuffle: e.target.checked })}
          />
        </label>
      </div>
      {portrait.id !== 'default' && <Credits key={portrait.id} pack={portrait} />}
      {notice && <small role="status">{notice}</small>}
      {(issue || error) && (
        <small className="error" role="alert">
          {issue || error}
        </small>
      )}
      <input
        ref={input}
        type="file"
        hidden
        accept=".zip,.png,.webp"
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) void add(file)
        }}
      />
      <div className="row">
        <button
          className="link"
          disabled={busy || !!issue}
          title="导入角色 ZIP 包或单张 PNG、WebP 图片"
          onClick={() => input.current?.click()}
        >
          <Upload />
          导入角色
        </button>
        {local && (
          <button
            className="icon"
            aria-label="移除本机角色"
            title="移除本机角色"
            disabled={busy}
            onClick={() => {
              setPacks(packs.filter((p) => p !== portrait))
              inform('应用后将移除「' + portrait.name + '」。')
              setChoice({ ...choice, id: portraits[0].id })
              fail('')
            }}
          >
            <Trash2 />
          </button>
        )}
        <div className="grow" />
        <button onClick={close} disabled={busy}>
          取消
        </button>
        <button className="primary" disabled={busy} onClick={commit}>
          {busy ? '处理中…' : '应用形象'}
        </button>
      </div>
    </dialog>
  )
}

export function AppearanceProvider({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState<Library>(() => ({ choice: readPreference(), packs: [] }))
  const [open, show] = useState(false)
  const [issue, fail] = useState('')
  const [ready, setReady] = useState(false)
  useEffect(() => {
    let active = true
    void library()
      .then((packs) => {
        if (active) setCurrent((old) => ({ ...old, packs }))
      })
      .catch((e) => {
        if (active) fail(String(e))
      })
      .finally(() => {
        if (active) setReady(true)
      })
    return () => {
      active = false
    }
  }, [])

  function save(next: Library) {
    setCurrent(next)
    try {
      localStorage.setItem(key, JSON.stringify(next.choice))
    } catch {
      /* The choice remains available in this window. */
    }
  }
  const { choice, packs } = current
  return (
    <Appearance.Provider
      value={{
        ...selected([...portraits, ...packs], choice),
        floating: choice.floating,
        shuffle: choice.shuffle,
        open: () => show(true),
        setFloating: (floating) => save({ ...current, choice: { ...choice, floating } }),
      }}
    >
      {children}
      {open && ready && <Picker current={current} issue={issue} apply={save} close={() => show(false)} />}
    </Appearance.Provider>
  )
}
