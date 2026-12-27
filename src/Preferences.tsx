import { useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { X } from 'lucide-react'
import { SpeechSettings } from './SpeechSettings'
import { validateSpeech } from './sherpa'
import type { Meta } from './api'
import { bubbleModes } from './bubble'
import { preferencesKey, defaults, sizes, sizeKeys, messageLimits, type Preferences } from './settings'

const shortcutNames = {
  chat: '展开或收起对话',
  voice: '开始或结束录音',
  hold: '按住说话',
  cancel: '取消听写',
  manage: '打开主面板',
}
type ShortcutId = keyof Preferences['shortcuts']
const actions = Object.keys(shortcutNames) as ShortcutId[]
export function registerShortcuts(p: Preferences) {
  const keys = { ...p.shortcuts }
  if (!p.speech.enabled) keys.voice = keys.hold = keys.cancel = ''
  return invoke('set_shortcuts', { keys })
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
  const hotkey = (id: ShortcutId, text: string) => {
    set({ ...p, shortcuts: { ...p.shortcuts, [id]: text } })
    fail('')
  }
  useEffect(() => {
    ref.current?.showModal()
  }, [])
  async function commit() {
    try {
      await validateSpeech(p.speech)
      const keys = Object.values(p.shortcuts).filter(Boolean)
      if (new Set(keys).size !== keys.length) throw Error('不同操作不能分配同一快捷键')
      await registerShortcuts(p)
      localStorage.setItem(preferencesKey, JSON.stringify(p))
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
            set({ ...p, shortcuts: defaults.shortcuts })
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
      <SpeechSettings
        voice={p.speech}
        change={(patch) => set({ ...p, speech: { ...p.speech, ...patch } })}
      />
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
