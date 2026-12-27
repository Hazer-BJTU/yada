import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { open } from '@tauri-apps/plugin-dialog'
import { FolderOpen, KeyRound, Plus, RefreshCw, Trash2, X } from 'lucide-react'
import { describe } from './api'

type Variable = { name: string; secret: boolean; value?: string }
const files = {
  node: 'Node.js · node.exe',
  hub: 'Simplex Hub · simplex-hub.cmd 或 simplex-hub.js',
  worker: 'Simplex Worker · simplex.exe',
  config: 'Hub 配置 · hub.config.jsonc（可选）',
}
const switches = {
  autoConnect: '启动桌面助手时自动连接',
  autoStart: '自动连接时按需启动 Hub',
  stopOnExit: '退出桌面助手时关闭托管 Hub',
  autoRestart: '托管 Hub 异常退出时自动重启',
}
type FileKey = keyof typeof files
type Settings = Record<FileKey, string> & Record<keyof typeof switches, boolean> & { env: Variable[] }
export type RuntimeInfo = {
  settings: Settings
  paths: Record<FileKey, string | null> & { version: string | null }
  probe: { kind: 'idle' } | { kind: 'ready'; version: string } | { kind: 'blocked'; reason: string }
  managedPort: number | null
  restartNeeded: boolean
  log: [number, string][]
}
export const runtimeStatus = (port: number) => invoke<RuntimeInfo>('runtime_status', { port })
export const runtimeControl = (action: 'stop' | 'exit', port: number) =>
  invoke<void>('runtime_control', { action, port })

export function hubLabel(info: RuntimeInfo, port: number) {
  const { probe, managedPort } = info
  if (probe.kind === 'blocked') return probe.reason
  if (probe.kind === 'idle') return managedPort ? '托管 Hub 位于端口 ' + managedPort : '本机 Hub 未运行'
  return (managedPort === port ? '应用托管' : '外部运行') + ' · Simplex Hub ' + probe.version
}

export const RuntimeAccess = createContext<{
  names: string[]
  edit: (name: string, bind: (key: string) => void) => void
}>({
  names: [],
  edit: () => {},
})

export function KeyVariable({ name, change }: { name: string; change: (s: string) => void }) {
  const { names, edit } = useContext(RuntimeAccess)
  const saved = names.some((n) => n.toUpperCase() === name.trim().toUpperCase())
  return (
    <div className="wide variable-picker">
      <span>环境变量名称</span>
      <div className="row">
        <input
          aria-label="环境变量名称"
          value={name}
          onChange={(e) => change(e.target.value)}
          placeholder="MODEL_API_KEY"
        />
        {names.length > 0 && (
          <select aria-label="选择已保存变量" value="" onChange={(e) => change(e.target.value)}>
            <option disabled value="">
              已有变量
            </option>
            {names.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        )}
        <button type="button" onClick={() => edit(name.trim(), change)}>
          <KeyRound />
          {saved ? '管理密钥' : '新增密钥'}
        </button>
      </div>
      <small>托管 Hub 使用运行环境中的变量。外部 Hub 使用自身的启动环境。</small>
    </div>
  )
}

type Props = {
  initial: RuntimeInfo
  port: number
  variable?: string
  bind?: (name: string) => void
  close: () => void
  update: (next: RuntimeInfo) => void
  control: (restart: boolean) => Promise<void>
}

export function RuntimeDialog({ initial, port, variable, bind, close, update, control }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const [info, setInfo] = useState(initial)
  const [action, ask] = useState<'重启' | '停止'>()
  const [tab, select] = useState(variable === undefined ? '服务' : '变量')
  const [draft, set] = useState<Settings>(() => {
    const saved = initial.settings
    if (variable === undefined || saved.env.some((v) => v.name.toUpperCase() === variable.toUpperCase()))
      return saved
    return { ...saved, env: [...saved.env, { name: variable, secret: true, value: '' }] }
  })
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const [notice, notify] = useState('')
  useEffect(() => {
    ref.current?.showModal()
  }, [])
  function edit(change: Partial<Settings>) {
    set({ ...draft, ...change })
    fail('')
    notify('')
  }
  function changeVariable(index: number, patch: Partial<Variable>) {
    edit({ env: draft.env.map((v, i) => (i === index ? { ...v, ...patch } : v)) })
  }
  async function perform(fn: () => Promise<void>) {
    wait(true)
    fail('')
    notify('')
    try {
      await fn()
    } catch (e) {
      fail(describe(e))
    } finally {
      wait(false)
    }
  }
  async function refresh() {
    const result = await runtimeStatus(port)
    setInfo(result)
    update(result)
  }
  async function save() {
    const result = await invoke<RuntimeInfo>('save_runtime', { port, settings: draft })
    if (
      bind &&
      variable !== undefined &&
      !info.settings.env.some((v) => v.name.toLowerCase() === variable.toLowerCase())
    ) {
      const added = result.settings.env.filter(
        (v) => !info.settings.env.some((prev) => prev.name === v.name),
      )
      if (added.length === 1) bind(added[0].name)
    }
    setInfo(result)
    set(result.settings)
    update(result)
    notify(
      result.restartNeeded
        ? '已保存。重启托管 Hub 后生效。'
        : result.probe.kind === 'ready' && !result.managedPort
          ? '已保存。外部 Hub 不会读取这里的变量。'
          : '已保存运行环境。',
    )
    select('服务')
  }
  const managed = info.managedPort === port
  const changed = JSON.stringify(draft) !== JSON.stringify(info.settings)
  async function pick(key: FileKey) {
    const path = await open({
      multiple: false,
      title: files[key],
      filters: [
        {
          name: files[key],
          extensions: key === 'hub' ? ['cmd', 'js'] : key === 'config' ? ['jsonc', 'json'] : ['exe'],
        },
      ],
    })
    if (path) edit({ [key]: path })
  }

  return (
    <dialog
      ref={ref}
      className="appearance runtime"
      aria-labelledby="runtime-title"
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) close()
      }}
    >
      <div className="row">
        <h2 id="runtime-title">运行环境</h2>
        <div className="grow" />
        <button className="icon" aria-label="关闭运行环境" disabled={busy} onClick={close}>
          <X />
        </button>
      </div>
      <nav className="tabs">
        {['服务', '变量', '路径', '日志'].map((t) => (
          <button
            key={t}
            className={tab === t ? 'active' : ''}
            onClick={() => {
              ask(undefined)
              select(t)
            }}
          >
            {t === '变量' ? '环境变量' : t === '路径' ? '程序路径' : t}
          </button>
        ))}
      </nav>
      <fieldset className="runtime-body" disabled={busy}>
        {tab === '服务' && (
          <>
            <div className="row">
              <div className="grow">
                <strong>{hubLabel(info, port)}</strong>
                <small>127.0.0.1:{port}</small>
              </div>
              <button className="icon" title="重新检测" onClick={() => void perform(refresh)}>
                <RefreshCw />
              </button>
            </div>
            {managed &&
              (action ? (
                <div className="runtime-warning" role="alert">
                  <p>{action} Hub 将停止它管理的 Worker，正在执行的任务可能中断。</p>
                  <div className="row">
                    <button onClick={() => ask(undefined)}>取消操作</button>
                    <button
                      className="primary"
                      onClick={() =>
                        void perform(async () => {
                          const restart = action === '重启'
                          ask(undefined)
                          await control(restart)
                        })
                      }
                    >
                      确认{action}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="row runtime-buttons">
                  <button disabled={changed} onClick={() => ask('重启')}>
                    重启 Hub
                  </button>
                  <button disabled={changed} onClick={() => ask('停止')}>
                    停止 Hub
                  </button>
                  {changed && <small>请先保存更改</small>}
                </div>
              ))}
            {info.managedPort && !managed && (
              <small>切回端口 {info.managedPort} 可管理本应用启动的 Hub。</small>
            )}
            {managed && info.restartNeeded && !notice && <small>运行环境已变化，需重启托管 Hub。</small>}
            {!managed && info.probe.kind === 'ready' && (
              <small>此 Hub 由其他进程启动。要使用这里的环境变量，请自行停止它，再从连接页启动。</small>
            )}
            <div className="runtime-list">
              {(Object.keys(switches) as (keyof typeof switches)[]).map((k) => (
                <label key={k} className="toggle">
                  {switches[k]}
                  <input
                    type="checkbox"
                    role="switch"
                    checked={draft[k]}
                    disabled={k === 'autoStart' && !draft.autoConnect}
                    onChange={(e) => edit({ [k]: e.target.checked })}
                  />
                </label>
              ))}
            </div>
            <small>关闭主窗口会收起到托盘。完全退出时只管理由本应用启动的 Hub。</small>
          </>
        )}
        {tab === '变量' && (
          <>
            <div className="row">
              <strong className="grow">Hub 启动变量</strong>
              <button
                onClick={() => edit({ env: [...draft.env, { name: '', secret: true, value: '' }] })}
              >
                <Plus />
                添加变量
              </button>
            </div>
            <small>
              仅注入托管 Hub，所启动的 Worker 和子进程可能继承这些变量。密钥由 Windows
              当前用户加密保存，留空保留原值。
            </small>
            {draft.env.map((v, i) => {
              const stored = info.settings.env.some((entry) => entry.name === v.name && entry.secret)
              return (
                <div className="variable-row" key={i}>
                  <input
                    aria-label="变量名"
                    autoComplete="off"
                    placeholder="MODEL_API_KEY"
                    value={v.name}
                    readOnly={stored && v.secret && v.value === undefined}
                    onChange={(e) => changeVariable(i, { name: e.target.value })}
                  />
                  <input
                    aria-label="变量值"
                    type={v.secret ? 'password' : 'text'}
                    autoComplete="new-password"
                    placeholder={v.secret && stored ? '已保存 · 输入新值替换' : '变量值'}
                    value={v.value ?? ''}
                    onChange={(e) =>
                      changeVariable(i, {
                        value: stored && v.secret && !e.target.value ? undefined : e.target.value,
                      })
                    }
                  />
                  <select
                    aria-label="变量类型"
                    value={v.secret ? 'secret' : 'plain'}
                    onChange={(e) =>
                      changeVariable(i, { secret: e.target.value === 'secret', value: '' })
                    }
                  >
                    <option value="secret">密钥</option>
                    <option value="plain">普通</option>
                  </select>
                  <button
                    className="icon"
                    title="删除变量"
                    onClick={() => edit({ env: draft.env.filter((_, n) => n !== i) })}
                  >
                    <Trash2 />
                  </button>
                </div>
              )
            })}
          </>
        )}
        {tab === '路径' && (
          <>
            <small>留空使用自动检测结果。只有下次启动托管 Hub 时才会应用这些路径。</small>
            {(Object.keys(files) as FileKey[]).map((k) => (
              <div key={k} className="runtime-file">
                <label htmlFor={'runtime-' + k}>
                  {files[k]}
                  {k === 'hub' && info.paths.version && !draft.hub ? ' · ' + info.paths.version : ''}
                </label>
                <div className="row">
                  <input
                    id={'runtime-' + k}
                    title={draft[k] || info.paths[k] || ''}
                    value={draft[k]}
                    placeholder={
                      info.paths[k] || (k === 'config' ? '使用 Simplex 默认配置' : '未检测到，请手动选择')
                    }
                    onChange={(e) => edit({ [k]: e.target.value })}
                  />
                  <button
                    className="icon"
                    title={'选择 ' + files[k]}
                    onClick={() => void perform(() => pick(k))}
                  >
                    <FolderOpen />
                  </button>
                </div>
              </div>
            ))}
          </>
        )}
        {tab === '日志' && (
          <>
            <div className="row">
              <strong className="grow">本次运行记录</strong>
              <button className="icon" title="刷新日志" onClick={() => void perform(refresh)}>
                <RefreshCw />
              </button>
            </div>
            {!info.log.length && <small>暂无启动记录</small>}
            {[...info.log].reverse().map(([time, text], i) => (
              <small key={i}>
                {new Date(time * 1000).toLocaleTimeString()}　{text}
              </small>
            ))}
          </>
        )}
      </fieldset>
      {error && (
        <small role="alert" className="error">
          {error}
        </small>
      )}
      {notice && <small role="status">{notice}</small>}
      <div className="row actions">
        <div className="grow" />
        <button disabled={busy} onClick={close}>
          {changed ? '取消' : '完成'}
        </button>
        <button className="primary" disabled={busy || !changed} onClick={() => void perform(save)}>
          {busy ? '处理中…' : '保存环境'}
        </button>
      </div>
    </dialog>
  )
}
