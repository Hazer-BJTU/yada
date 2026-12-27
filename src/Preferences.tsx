import { useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { open } from '@tauri-apps/plugin-dialog'
import { FolderOpen, X } from 'lucide-react'
import { speechDefaults } from './voice'
import { SpeechSettings } from './SpeechSettings'
import { engineInfo } from './sherpa'
import type { Meta } from './api'
import { bubbleModes } from './bubble'

const key = 'desktop.preferences.v2'
const shortcutDefaults = {
  chat: 'Ctrl+Alt+Space',
  voice: 'Ctrl+Alt+V',
  hold: 'Ctrl+Alt+R',
  cancel: '',
  manage: '',
}
const shortcutNames = {
  chat: '展开或收起对话',
  voice: '开始或结束录音',
  hold: '按住说话',
  cancel: '取消听写',
  manage: '打开主面板',
}
type ShortcutId = keyof typeof shortcutDefaults
const actions = Object.keys(shortcutNames) as ShortcutId[]
export function registerShortcuts(p: Preferences) {
  const keys = { ...p.shortcuts }
  if (p.speech.mode === 'off') keys.voice = keys.hold = keys.cancel = ''
  return invoke('set_shortcuts', { keys })
}
export const defaults = {
  theme: 'system',
  scale: 100,
  resetPositions: 0,
  chatWidth: 440,
  chatHeight: 560,
  chatTheme: 'dark',
  chatOpacity: 86,
  chatFont: 14,
  messageLimit: 30,
  messageMotion: true,
  decisionReminder: 'auto',
  bubbleMode: 'both',
  bubbleTheme: 'chat',
  bubbleWidth: 236,
  bubbleLines: 2,
  bubbleMotion: true,
  bubblePrivacy: true,
  shortcuts: shortcutDefaults,
  sendKey: 'enter',
  avoid: true,
  speech: speechDefaults,
}
export type Preferences = typeof defaults
const sizes = {
  scale: { label: '助手大小', min: 50, max: 300, step: 5, unit: '%' },
  chatWidth: { label: '对话宽度', min: 340, max: 800, step: 10, unit: ' px' },
  chatHeight: { label: '对话高度', min: 360, max: 960, step: 10, unit: ' px' },
  chatOpacity: { label: '背景不透明度', min: 40, max: 100, step: 1, unit: '%' },
  chatFont: { label: '消息字号', min: 12, max: 22, step: 1, unit: ' px' },
}
const messageLimits = [10, 20, 30, 50, 100]
const sizeKeys = Object.keys(sizes) as (keyof typeof sizes)[]
export function loadPreferences(): Preferences {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || '{}')
    const { shortcut, ...rest } = saved
    const p = {
      ...defaults,
      ...rest,
      shortcuts: { ...shortcutDefaults, ...rest.shortcuts },
      speech: {
        ...speechDefaults,
        ...saved.speech,
        asr: { ...speechDefaults.asr, ...saved.speech?.asr },
        key: '',
      },
    }
    if (!rest.shortcuts && typeof shortcut === 'string') p.shortcuts.chat = shortcut
    if (!messageLimits.includes(p.messageLimit)) p.messageLimit = defaults.messageLimit
    if (!['main', 'dark', 'light', 'system'].includes(p.chatTheme)) p.chatTheme = defaults.chatTheme
    if (!['auto', 'pet', 'count'].includes(p.decisionReminder))
      p.decisionReminder = defaults.decisionReminder
    if (typeof p.messageMotion !== 'boolean') p.messageMotion = true
    if (!Object.hasOwn(bubbleModes, p.bubbleMode)) p.bubbleMode = defaults.bubbleMode
    if (!['chat', 'dark', 'light'].includes(p.bubbleTheme)) p.bubbleTheme = defaults.bubbleTheme
    if (![1, 2, 3].includes(p.bubbleLines)) p.bubbleLines = defaults.bubbleLines
    p.bubbleWidth = Number.isFinite(p.bubbleWidth)
      ? Math.min(320, Math.max(160, Math.round(p.bubbleWidth)))
      : defaults.bubbleWidth
    if (typeof p.bubblePrivacy !== 'boolean') p.bubblePrivacy = true
    if (typeof p.bubbleMotion !== 'boolean') p.bubbleMotion = true
    for (const id of actions)
      if (typeof p.shortcuts[id] !== 'string') p.shortcuts[id] = shortcutDefaults[id]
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
  bubblePreview,
  value,
  save,
  close,
  meta,
}: {
  value: Preferences
  bubblePreview: { allowed: boolean; playing: boolean; toggle: (prefs: Preferences) => void }
  save: (p: Preferences) => void
  close: () => void
  meta?: Meta
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const [p, set] = useState(value)
  const [error, fail] = useState('')
  const voice = p.speech
  const hotkey = (id: ShortcutId, text: string) => {
    set({ ...p, shortcuts: { ...p.shortcuts, [id]: text } })
    fail('')
  }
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
      if (voice.mode === 'sherpa') {
        const info = await engineInfo(voice.asr)
        if (!info.helper) throw Error('缺少 asr/yada-asr.exe')
        if (!info.cpu && !info.cuda) throw Error('请先指定 Sherpa-ONNX 运行库目录')
        if (voice.device === 'cpu' && voice.asr.cpuDir && !info.cpu) throw Error(info.cpuError)
        if (voice.device === 'auto' && voice.asr.cudaDir && !info.cuda) throw Error(info.cudaError)
        if (voice.device === 'auto' && voice.asr.cudaEnv && info.envError) throw Error(info.envError)
        if (!info.ready) throw Error('请先下载或导入选中的三个模型')
      }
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
      const keys = Object.values(p.shortcuts).filter(Boolean)
      if (new Set(keys).size !== keys.length) throw Error('不同操作不能分配同一快捷键')
      await registerShortcuts(p)
      const { key: _, ...publicSettings } = voice
      localStorage.setItem(key, JSON.stringify({ ...p, speech: publicSettings }))
      save(p)
      close()
    } catch (e) {
      void registerShortcuts(value).catch(() => {})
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
          主面板主题
          <select value={p.theme} onChange={(e) => set({ ...p, theme: e.target.value })}>
            <option value="system">跟随系统</option>
            <option value="light">浅色</option>
            <option value="dark">深色</option>
          </select>
        </label>
        <label>
          发送快捷键
          <select value={p.sendKey} onChange={(e) => set({ ...p, sendKey: e.target.value })}>
            <option value="enter">Enter</option>
            <option value="ctrl">Ctrl+Enter</option>
          </select>
        </label>
      </div>
      <details className="hotkeys">
        <summary>全局快捷键</summary>
        <small>
          点击输入框，按 Ctrl 或 Alt 搭配字母、数字、空格或
          F1–F12。退格清除。语音快捷键只在启用识别后生效。
        </small>
        {actions.map((id) => (
          <div key={id} className="hotkey">
            <label htmlFor={'key-' + id}>{shortcutNames[id]}</label>
            <input
              readOnly
              id={'key-' + id}
              value={p.shortcuts[id]}
              placeholder="未设置"
              onKeyDown={(e) => {
                if (e.key === 'Tab') return
                e.preventDefault()
                if (e.key === 'Escape') {
                  e.currentTarget.blur()
                  return
                }
                if (e.key === 'Delete' || e.key === 'Backspace') {
                  hotkey(id, '')
                  return
                }
                if (
                  e.repeat ||
                  e.nativeEvent.isComposing ||
                  e.keyCode === 229 ||
                  /^(Control|Alt|Shift|Meta)$/.test(e.key)
                )
                  return
                if (
                  (!e.ctrlKey && !e.altKey) ||
                  e.metaKey ||
                  !/^(Key[A-Z]|Digit[0-9]|Space|F([1-9]|1[0-2]))$/.test(e.code)
                ) {
                  fail('请使用 Ctrl 或 Alt 加字母、数字、空格或功能键')
                  return
                }
                hotkey(
                  id,
                  [
                    e.ctrlKey && 'Ctrl',
                    e.altKey && 'Alt',
                    e.shiftKey && 'Shift',
                    e.code.replace(/^(Key|Digit)/, ''),
                  ]
                    .filter(Boolean)
                    .join('+'),
                )
              }}
            />
            <button
              className="icon"
              aria-label={'清除' + shortcutNames[id]}
              disabled={!p.shortcuts[id]}
              onClick={() => hotkey(id, '')}
            >
              <X />
            </button>
          </div>
        ))}
        <button
          className="link"
          onClick={() => {
            set({ ...p, shortcuts: shortcutDefaults })
            fail('')
          }}
        >
          恢复默认快捷键
        </button>
      </details>
      <div className="row">
        <h3>悬浮窗</h3>
        <div className="grow" />
        <button className="link" onClick={() => set({ ...p, resetPositions: Date.now() })}>
          {p.resetPositions === value.resetPositions ? '重置位置' : '保存后重置'}
        </button>
        <button
          className="link"
          onClick={() =>
            set({
              ...p,
              scale: defaults.scale,
              chatWidth: defaults.chatWidth,
              chatHeight: defaults.chatHeight,
              chatFont: defaults.chatFont,
              bubbleWidth: defaults.bubbleWidth,
            })
          }
        >
          恢复默认尺寸
        </button>
      </div>
      <div className="settings-pair">
        <label>
          对话与审批主题
          <select value={p.chatTheme} onChange={(e) => set({ ...p, chatTheme: e.target.value })}>
            <option value="main">跟随主面板</option>
            <option value="system">跟随系统</option>
            <option value="light">浅色</option>
            <option value="dark">暗色</option>
          </select>
        </label>
        <label>
          显示消息上限
          <select
            value={p.messageLimit}
            onChange={(e) => set({ ...p, messageLimit: Number(e.target.value) })}
          >
            {messageLimits.map((n) => (
              <option key={n} value={n}>
                {n} 条
              </option>
            ))}
          </select>
        </label>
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
        消息滑入动效
        <input
          type="checkbox"
          role="switch"
          checked={p.messageMotion}
          onChange={(e) => set({ ...p, messageMotion: e.target.checked })}
        />
      </label>
      <label>
        审批与提问提醒
        <select
          value={p.decisionReminder}
          onChange={(e) => set({ ...p, decisionReminder: e.target.value })}
        >
          <option value="auto">自动展开独立窗口</option>
          <option value="pet">桌宠提醒，点击查看</option>
          <option value="count">仅显示待处理数量</option>
        </select>
      </label>
      <small>拖动审批窗口可单独摆放，拖回对话边缘可重新贴靠。收起不会拒绝请求。</small>
      <label className="toggle">
        截图或操作桌面时隐藏人物
        <input
          type="checkbox"
          role="switch"
          checked={p.avoid}
          onChange={(e) => set({ ...p, avoid: e.target.checked })}
        />
      </label>
      <small>拖动人物或对话顶部可分别移动。对话会保持可见，可能出现在桌面截图中。</small>
      <div className="row">
        <h3>桌宠气泡</h3>
        <div className="grow" />
        <button
          className="link"
          disabled={!bubblePreview.allowed || (!bubblePreview.playing && p.bubbleMode === 'off')}
          type="button"
          title="在空闲的桌宠上演示当前设置，不会运行实际任务"
          onClick={() => bubblePreview.toggle(p)}
        >
          {bubblePreview.playing ? '停止预览' : '预览气泡'}
        </button>
      </div>
      {bubblePreview.playing && <small>正在桌宠上播放示例，没有发送请求。</small>}
      <div className="settings-pair">
        <label>
          显示内容
          <select value={p.bubbleMode} onChange={(e) => set({ ...p, bubbleMode: e.target.value })}>
            {Object.entries(bubbleModes).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          气泡主题
          <select
            disabled={p.bubbleMode === 'off'}
            value={p.bubbleTheme}
            onChange={(e) => set({ ...p, bubbleTheme: e.target.value })}
          >
            <option value="chat">跟随对话窗口</option>
            <option value="light">浅色</option>
            <option value="dark">暗色</option>
          </select>
        </label>
      </div>
      {p.bubbleMode !== 'off' && (
        <>
          <label className="size-control">
            最大宽度
            <input
              type="range"
              min={160}
              max={320}
              step={4}
              aria-label="气泡最大宽度"
              value={p.bubbleWidth}
              onChange={(e) => set({ ...p, bubbleWidth: Number(e.target.value) })}
            />
            <output>{p.bubbleWidth} px</output>
          </label>
          <label className="size-control">
            最多行数
            <input
              type="range"
              min={1}
              max={3}
              aria-label="气泡最多行数"
              value={p.bubbleLines}
              onChange={(e) => set({ ...p, bubbleLines: Number(e.target.value) })}
            />
            <output>{p.bubbleLines} 行</output>
          </label>
          <label className="toggle">
            气泡动效
            <input
              type="checkbox"
              role="switch"
              checked={p.bubbleMotion}
              onChange={(e) => set({ ...p, bubbleMotion: e.target.checked })}
            />
          </label>
          {p.bubbleMode !== 'status' && (
            <>
              <label className="toggle">
                过滤敏感片段
                <input
                  type="checkbox"
                  role="switch"
                  checked={p.bubblePrivacy}
                  onChange={(e) => set({ ...p, bubblePrivacy: e.target.checked })}
                />
              </label>
              <small>
                思考片段取自模型返回的预览首句。等待预览或内容被过滤时显示“思考中…”。动作来自工具调用，省略命令和输出。过滤可能有遗漏，分享屏幕时建议仅显示状态。
              </small>
            </>
          )}
        </>
      )}
      <h3>语音输入</h3>
      <div className="settings-pair">
        <label>
          识别方式
          <select value={voice.mode} onChange={(e) => change({ mode: e.target.value })}>
            <option value="off">关闭</option>
            <option value="sherpa">本地 Sherpa-ONNX · 流式</option>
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
      {voice.mode === 'sherpa' && <SpeechSettings voice={voice} change={change} />}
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
      {voice.mode !== 'off' && (
        <>
          <label className="toggle">
            转写完成后直接发送
            <input
              type="checkbox"
              role="switch"
              checked={voice.autoSend}
              onChange={(e) => change({ autoSend: e.target.checked })}
            />
          </label>
          <small>
            {voice.autoSend
              ? '只发送本次语音，保留已有草稿。任务进行中将追加，目标变化时转为草稿。'
              : '转写结果写入草稿，确认后再发送。'}
            {voice.mode === 'sherpa' ? '支持连续听写，停止录音后统一提交。' : '单次最长 90 秒。'}Esc
            取消。
          </small>
        </>
      )}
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
