import { createContext, useContext, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Check, Image, X } from 'lucide-react'
import { portraits } from '@artwork'

type Portrait = (typeof portraits)[number]
type Style = 'chibi' | 'anime'
type Preference = { portrait: Portrait; style: Style }
const styleLabels = { chibi: 'Q 版', anime: '动漫立绘' } as const
const key = 'companion.appearance.v1'
const initial: Preference = { portrait: portraits[0], style: 'chibi' }

function readPreference(): Preference {
  try {
    const value = JSON.parse(localStorage.getItem(key) || 'null')
    return {
      portrait: portraits.find((p) => p.id === value?.id) ?? initial.portrait,
      style: value?.style === 'anime' ? 'anime' : 'chibi',
    }
  } catch {
    return initial
  }
}

const Appearance = createContext({ ...initial, open: () => {} })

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
  const dialog = useRef<HTMLDialogElement>(null)
  const visible = draft !== null
  useLayoutEffect(() => {
    if (visible) dialog.current?.showModal()
  }, [visible])

  function apply(selection: Preference) {
    setCurrent(selection)
    try {
      localStorage.setItem(key, JSON.stringify({ id: selection.portrait.id, style: selection.style }))
    } catch {
      // Keep the selection for this window when persistent WebView storage is disabled.
    }
    dialog.current?.close()
  }

  return (
    <Appearance.Provider value={{ ...current, open: () => setDraft(current) }}>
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
                  <img src={portrait[draft.style]} alt="" draggable={false} />
                  {portrait.name}
                  {draft.portrait.id === portrait.id && <Check aria-hidden="true" />}
                </button>
              ))}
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
              <button className="primary" onClick={() => apply(draft)}>
                应用形象
              </button>
            </div>
          </>
        )}
      </dialog>
    </Appearance.Provider>
  )
}
