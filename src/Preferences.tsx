import { useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { open } from '@tauri-apps/plugin-dialog'
import { FolderOpen, X } from 'lucide-react'
import { speechDefaults } from './voice'
import type { Meta } from './api'

const key = 'desktop.preferences.v2'
export const defaults = {
  theme: 'system',
  scale: 100,
  chatWidth: 440,
  chatHeight: 560,
  shortcut: 'Ctrl+Alt+Space',
  avoid: true,
  speech: speechDefaults,
}
export type Preferences = typeof defaults
const sizes = {
  scale: { label: '助手大小', min: 50, max: 300, step: 5, unit: '%' },
  chatWidth: { label: '对话宽度', min: 340, max: 800, step: 10, unit: ' px' },
  chatHeight: { label: '对话高度', min: 360, max: 960, step: 10, unit: ' px' },
}
const sizeKeys = Object.keys(sizes) as (keyof typeof sizes)[]
export function loadPreferences(): Preferences {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || '{}')
    const p = { ...defaults, ...saved, speech: { ...speechDefaults, ...saved.speech, key: '' } }
    for (const k of sizeKeys) {
      const { min, max } = sizes[k]
      p[k] = Number.isFinite(p[k]) ? Math.min(max, Math.max(min, p[k])) : defaults[k]
    }
    return p
  } catch {
    return defaults
  }
}
export function applyTheme(value: string) {
  document.documentElement.dataset.theme = value
  document.documentElement.dataset.mode =
    value === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : value
}
export function PreferencesDialog({
  value,
  save,
  close,
  meta,
}: {
  value: Preferences
  save: (p: Preferences) => void
  close: () => void
  meta?: Meta
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const [p, set] = useState(value)
  const [error, fail] = useState('')
  const voice = p.speech
  const change = (patch: Partial<typeof voice>) => set({ ...p, speech: { ...voice, ...patch } })
  useEffect(() => {
    ref.current?.showModal()
  }, [])
  async function browse(executable: boolean) {
    const path = await open({
      multiple: false,
      filters: [
        { name: executable ? 'whisper-cli' : 'Whisper 模型', extensions: executable ? ['exe'] : ['bin'] },
      ],
    })
    if (path) change(executable ? { executable: path } : { modelPath: path })
  }
  async function commit() {
    try {
      if (voice.mode === 'local' && (!voice.executable.trim() || !voice.modelPath.trim()))
        throw Error('请选择程序与模型')
      if (voice.mode === 'api') {
        const url = new URL(voice.endpoint)
        if (
          url.username ||
          url.password ||
          url.search ||
          url.hash ||
          !(
            url.protocol === 'https:' ||
            (url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
          )
        )
          throw Error('请填写 HTTPS 或本机 HTTP 接口，不能在地址中放置密钥')
        if (!voice.model.trim()) throw Error('请填写转写模型')
      }
      if (p.shortcut !== value.shortcut) await invoke('set_shortcut', { keys: p.shortcut })
      const { key: _, ...publicSettings } = voice
      localStorage.setItem(key, JSON.stringify({ ...p, speech: publicSettings }))
      save(p)
      close()
    } catch (e) {
      if (p.shortcut !== value.shortcut)
        void invoke('set_shortcut', { keys: value.shortcut }).catch(() => {})
      fail(String(e))
    }
  }
  return (
    <dialog className="appearance preferences" aria-labelledby="prefs-title" ref={ref} onCancel={close}>
      <div className="row">
        <h2 id="prefs-title">桌面偏好</h2>
        <div className="grow" />
        <button className="icon" aria-label="关闭" onClick={close}>
          <X />
        </button>
      </div>
      <div className="settings-pair">
        <label>
          主题
          <select value={p.theme} onChange={(e) => set({ ...p, theme: e.target.value })}>
            <option value="system">跟随系统</option>
            <option value="light">浅色</option>
            <option value="dark">深色</option>
          </select>
        </label>
        <label>
          悬浮对话热键
          <select value={p.shortcut} onChange={(e) => set({ ...p, shortcut: e.target.value })}>
            <option value="">关闭</option>
            {['Ctrl+Alt+Space', 'Ctrl+Shift+Space', 'Ctrl+Alt+Y'].map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </label>
      </div>
      <div className="row">
        <h3>悬浮窗</h3>
        <div className="grow" />
        <button
          className="link"
          onClick={() =>
            set({
              ...p,
              scale: defaults.scale,
              chatWidth: defaults.chatWidth,
              chatHeight: defaults.chatHeight,
            })
          }
        >
          恢复默认尺寸
        </button>
      </div>
      {sizeKeys.map((k) => {
        const { label, min, max, step, unit } = sizes[k]
        return (
          <label key={k} className="size-control">
            {label}
            <input
              type="range"
              aria-label={label}
              min={min}
              max={max}
              step={step}
              value={p[k]}
              onChange={(e) => set({ ...p, [k]: Number(e.target.value) })}
            />
            <output>
              {p[k]}
              {unit}
            </output>
          </label>
        )
      })}
      <label className="toggle">
        桌面授权会话工作时自动避让
        <input
          type="checkbox"
          role="switch"
          checked={p.avoid}
          onChange={(e) => set({ ...p, avoid: e.target.checked })}
        />
      </label>
      <small>避让时可用热键唤回。等待确认或回答时会恢复显示。</small>
      <h3>语音输入</h3>
      <div className="settings-pair">
        <label>
          识别方式
          <select value={voice.mode} onChange={(e) => change({ mode: e.target.value })}>
            <option value="off">关闭</option>
            <option value="local">本地 whisper.cpp</option>
            <option value="api">转写接口</option>
          </select>
        </label>
        <label>
          语言
          <select
            value={voice.language}
            disabled={voice.mode === 'off'}
            onChange={(e) => change({ language: e.target.value })}
          >
            {Object.entries({ auto: '自动识别', zh: '中文', en: '英语', ja: '日语', ko: '韩语' }).map(
              ([v, t]) => (
                <option key={v} value={v}>
                  {t}
                </option>
              ),
            )}
          </select>
        </label>
      </div>
      {voice.mode === 'local' && (
        <>
          <label>
            whisper-cli.exe
            <span className="path">
              <input readOnly value={voice.executable} placeholder="选择受信任的可执行文件" />
              <button aria-label="选择识别程序" onClick={() => void browse(true)}>
                <FolderOpen />
              </button>
            </span>
          </label>
          <label>
            本地模型
            <span className="path">
              <input readOnly value={voice.modelPath} placeholder="例如 ggml-small.bin" />
              <button aria-label="选择语音模型" onClick={() => void browse(false)}>
                <FolderOpen />
              </button>
            </span>
          </label>
          <small>请自行安装 whisper.cpp 和兼容模型。录音在本机转写，临时文件在结束后删除。</small>
        </>
      )}
      {voice.mode === 'api' && (
        <>
          <label>
            转写接口地址
            <input
              placeholder="https://…/v1/audio/transcriptions"
              value={voice.endpoint}
              onChange={(e) => change({ endpoint: e.target.value, key: '' })}
            />
          </label>
          <label>
            语音模型
            <input value={voice.model} onChange={(e) => change({ model: e.target.value })} />
          </label>
          <label>
            接口密钥
            <input
              type="password"
              autoComplete="off"
              value={voice.key}
              placeholder="仅本次运行有效"
              onChange={(e) => change({ key: e.target.value })}
            />
          </label>
          <small>每次录音结束后会把 WAV 上传到此地址。留空密钥可接入无需鉴权的本机服务。</small>
        </>
      )}
      <small>单次录音最长 90 秒。转写结果仅写入草稿。</small>
      {meta && (
        <small>
          Simplex Hub {meta.version} · Panel v1 ·{' '}
          {meta.capabilities.includes('steer') ? '支持运行中追加' : '未声明追加能力'}
        </small>
      )}
      {error && (
        <small className="error" role="alert">
          {error}
        </small>
      )}
      <div className="row">
        <div className="grow" />
        <button onClick={close}>取消</button>
        <button className="primary" onClick={commit}>
          保存偏好
        </button>
      </div>
    </dialog>
  )
}
