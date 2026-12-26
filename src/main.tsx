import { useCallback, useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { confirm } from '@tauri-apps/plugin-dialog'
import { useConversation } from './useConversation'
import { useVoice } from './voice'
import { applyTheme, loadPreferences, PreferencesDialog } from './Preferences'
import { createRoot } from 'react-dom/client'
import { getCurrentWindow, LogicalSize } from '@tauri-apps/api/window'
import {
  AlertCircle,
  ArrowRight,
  Check,
  CirclePlus,
  Cpu,
  LogOut,
  Maximize2,
  MessageSquare,
  Minimize2,
  Monitor,
  Pin,
  Plug,
  RefreshCw,
  Settings2,
  Shield,
  Play,
  Settings,
  PanelBottomClose,
  X,
} from 'lucide-react'
import { call, connect, describe, disconnect, feed, runtimeInfo } from './api'
import type { Frame, Meta, Catalog, Session, RuntimeInfo } from './api'
import { identifier } from './config.ts'
import type { Kind } from './config.ts'
import { ConfigEditor, Field, discardEdits } from './ConfigEditor'
import { Chat, StartPage } from './Chat'
import { AppearanceButton, AppearanceProvider, Companion } from './Companion'
import { Floating, useDesktopAssistant } from './Floating'
import './style.css'
import './desktop.css'

const win = getCurrentWindow()
type Page = Kind | 'chat'
const blank: Catalog = { worker: [], launch: [] }

function App() {
  const [meta, setMeta] = useState<Meta>()
  const [port, setPort] = useState(() => localStorage.getItem('hub.port') || '8800')
  const [runtime, setRuntime] = useState<RuntimeInfo>()
  const [preferences, setPreferences] = useState(loadPreferences)
  const [showSettings, settings] = useState(false)
  const managedStarted = useRef(false)
  const [token, setToken] = useState('')
  const [catalog, setCatalog] = useState<Catalog>(blank)
  const [sessions, setSessions] = useState<Session[]>([])
  const [page, setPage] = useState<Page>('chat')
  const [active, setActive] = useState('')
  const [modal, setModal] = useState<'create' | 'permissions' | 'rebind'>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [modalError, setModalError] = useState('')
  const [pinned, setPinned] = useState(false)
  const [compact, setCompact] = useState(false)
  const [selection, setSelection] = useState({ worker: '', launch: '' })
  const [name, setName] = useState('')
  const [access, setAccess] = useState({ observe: false, mouse: false, keyboard: false, revision: '' })
  const dirty = useRef(false)
  const generation = useRef(0)
  const load = useRef(0)
  const list = sessions.filter(
    (s) => s.kind !== 'headless' && catalog.launch.includes(s.spec?.launchConfig ?? ''),
  )
  const current = list.find((s) => s.session_id === active)
  const view = useConversation(meta, current)
  const voice = useVoice(view, preferences.speech, () => settings(true), setError)
  const { quick, releaseQuick } = useDesktopAssistant(view, preferences, voice, setError, () => {
    if (active && !dirty.current) setPage('chat')
  })
  useEffect(() => {
    runtimeInfo()
      .then(setRuntime)
      .catch((e) => setError(describe(e)))
    void invoke('set_shortcut', { keys: preferences.shortcut }).catch((e) => setError(describe(e)))
  }, [])
  useEffect(() => applyTheme(preferences.theme), [preferences.theme])
  const prefs = showSettings && (
    <PreferencesDialog
      value={preferences}
      meta={meta}
      save={setPreferences}
      close={() => settings(false)}
    />
  )
  const preferenceButton = (
    <button
      type="button"
      title="桌面偏好"
      aria-label="桌面偏好"
      className="icon"
      onClick={() => settings(true)}
    >
      <Settings />
    </button>
  )

  const refresh = useCallback(async () => {
    const sequence = ++load.current
    try {
      const result = await call<{ sessions: Session[] }>('sessions')
      if (load.current === sequence) setSessions(result.sessions)
    } catch (e) {
      if (load.current === sequence) setError(describe(e))
    }
  }, [])
  async function reload() {
    setError('')
    try {
      setCatalog(await call<Catalog>('catalog'))
      await refresh()
    } catch (e) {
      setError(describe(e))
    }
  }
  useEffect(() => {
    const unlisten = win.onCloseRequested(async (e) => {
      if (dirty.current && !(await discardEdits())) {
        e.preventDefault()
        return
      }
      if (
        managedStarted.current &&
        !(await confirm('退出将结束内置 Hub 和它管理的进程。若要继续运行，请取消并收起到托盘。', {
          title: '退出桌面助手',
          okLabel: '退出',
          cancelLabel: '取消',
          kind: 'warning',
        }))
      )
        e.preventDefault()
    })
    return () => {
      void unlisten.then((f) => f())
    }
  }, [])
  async function leave() {
    if (dirty.current && !(await discardEdits())) return false
    dirty.current = false
    setError('')
    return true
  }
  function reset(message = '') {
    generation.current++
    load.current++
    void disconnect().catch(() => {})
    setMeta(undefined)
    setSessions([])
    setCatalog(blank)
    setPage('chat')
    setActive('')
    setSelection({ worker: '', launch: '' })
    setError(message)
    dirty.current = false
    setModal(undefined)
    setBusy(false)
  }
  async function join(bundled = false) {
    const target = Number(port)
    if (!bundled && (!Number.isInteger(target) || target < 1 || target > 65535)) {
      setError('请输入有效端口')
      return
    }
    setBusy(true)
    setError('')
    const seq = ++generation.current
    let timer: number | undefined
    function receive(m: Frame) {
      if (seq !== generation.current) return
      if (m.type === 'disconnected') {
        feed.dispatchEvent(new CustomEvent('frame', { detail: m }))
        reset('与 Hub 的连接已断开，未确认的消息不会重发。请重新连接。')
        return
      }
      if (
        m.type === 'process' &&
        m.process &&
        ['failed', 'exited'].includes(m.process.state) &&
        !m.process.stop_requested
      )
        setError('Worker 已退出。请检查可执行文件、模型参数、Hub 环境变量和运行日志。')
      if (
        [
          'session',
          'sessions',
          'process',
          'connection',
          'session_removed',
          'confirmation',
          'questions',
        ].includes(m.type)
      ) {
        clearTimeout(timer)
        timer = window.setTimeout(() => {
          if (seq === generation.current) void refresh()
        }, 130)
      }
      feed.dispatchEvent(new CustomEvent('frame', { detail: m }))
    }
    try {
      const info = await connect(bundled ? 8800 : target, bundled ? '' : token, receive, bundled)
      if (bundled) managedStarted.current = true
      else localStorage.setItem('hub.port', String(target))
      const [configs, state] = await Promise.all([
        call<Catalog>('catalog'),
        call<{ sessions: Session[] }>('sessions'),
      ])
      if (seq !== generation.current) return
      setToken('')
      setMeta(info)
      setCatalog(configs)
      setSessions(state.sessions)
      const first = state.sessions.find(
        (s) =>
          s.connected && s.kind !== 'headless' && configs.launch.includes(s.spec?.launchConfig ?? ''),
      )
      setActive(first?.session_id ?? '')
      if (!first) setPage('worker')
    } catch (e) {
      if (seq === generation.current) reset(describe(e))
    } finally {
      setBusy(false)
    }
  }
  const navigate = async (next: Page, id?: string) => {
    if (!(await leave())) return
    setPage(next)
    if (next === 'chat') setActive(id ?? '')
  }
  function openNew(kind?: Kind, id?: string) {
    if (dirty.current) {
      setError('请先保存正在编辑的配置。')
      return
    }
    const choose = (k: Kind) =>
      kind === k && id
        ? id
        : catalog[k].includes(selection[k])
          ? selection[k]
          : k === 'launch' && catalog.launch.includes('local')
            ? 'local'
            : (catalog[k].find((x) => x !== 'default') ?? catalog[k][0] ?? '')
    setSelection({ worker: choose('worker'), launch: choose('launch') })
    setName('')
    setModalError('')
    setModal('create')
  }
  function rebind() {
    if (!current) return
    setSelection({ worker: current.spec.workerConfig ?? '', launch: current.spec.launchConfig ?? '' })
    setName(active)
    setModalError('')
    setModal('rebind')
  }
  async function create() {
    if (!identifier.test(name) || name.startsWith('subagent-')) {
      setModalError('请填写 1–128 个英文字母、数字、下划线或短横线，不可使用 subagent- 前缀。')
      return
    }
    setBusy(true)
    setModalError('')
    try {
      if (modal === 'rebind') {
        await call('rebind', { session: name, ...selection })
        setModal(undefined)
        await refresh()
        return
      }
      await call('create', { session: name, ...selection })
      setModal(undefined)
      setActive(name)
      setPage('chat')
      setError('')
      try {
        await call('start', { session: name })
      } catch (e) {
        setError('会话已创建，启动未成功。' + describe(e))
      }
      await refresh()
    } catch (e) {
      setModalError(describe(e))
    } finally {
      setBusy(false)
    }
  }
  function permissions() {
    const grant = current?.computer_use
    setModalError('')
    setAccess({
      observe: false,
      mouse: false,
      keyboard: false,
      ...grant?.access,
      revision: grant?.revision ?? '',
    })
    setModal('permissions')
  }
  async function saveAccess() {
    setBusy(true)
    setModalError('')
    try {
      await call('desktop', { session: active, ...access })
      await refresh()
      setModal(undefined)
    } catch (e) {
      setModalError(describe(e))
    } finally {
      setBusy(false)
    }
  }
  async function resize() {
    try {
      if (!compact && page !== 'chat' && !(await leave())) return
      if (!compact) setPage('chat')
      await win.setSize(compact ? new LogicalSize(960, 730) : new LogicalSize(430, 590))
      setCompact(!compact)
    } catch (e) {
      setError(describe(e))
    }
  }
  if (!meta)
    return (
      <main className="connect">
        <div className="intro">
          <Companion />
          <AppearanceButton label />
        </div>
        <form
          className="join"
          onSubmit={(e) => {
            e.preventDefault()
            void join()
          }}
        >
          <div className="row">
            <h1>连接本机 Hub</h1>
            <div className="grow" />
            {preferenceButton}
          </div>
          <p>
            {runtime?.available
              ? '启动随包运行时，或连接已运行的 Simplex Hub。'
              : '请先启动 Simplex Hub，再连接已有配置与会话。'}
          </p>
          {runtime?.available && (
            <button type="button" disabled={busy} className="primary" onClick={() => join(true)}>
              <Play />
              启动内置 Hub
            </button>
          )}
          <Field label="Hub 地址">
            <span className="port">
              <span>127.0.0.1</span>
              <span>:</span>
              <input
                aria-label="Hub 端口"
                value={port}
                type="number"
                min="1"
                max="65535"
                onChange={(e) => setPort(e.target.value)}
              />
            </span>
          </Field>
          <Field label="面板令牌">
            <input
              type="password"
              autoComplete="off"
              placeholder="未启用验证时留空"
              value={token}
              onChange={(e) => setToken(e.target.value)}
            />
          </Field>
          {error && (
            <div className="notice error" role="alert">
              <AlertCircle />
              {error}
            </div>
          )}
          <button disabled={busy} className={runtime?.available ? undefined : 'primary'}>
            {busy ? '连接中…' : '连接 Hub'}
            <ArrowRight />
          </button>
          <small>
            <Shield />
            令牌仅用于本次连接
          </small>
        </form>
        {prefs}
      </main>
    )
  const title =
    page === 'worker' ? '模型与工具' : page === 'launch' ? '本地启动' : current?.session_id || '会话'
  const policy = catalog.computerUse
  return (
    <main className={'app' + (compact ? ' compact' : '')}>
      <aside>
        <button title="新建会话" className="primary new" onClick={() => openNew()}>
          <CirclePlus />
          <span>新建会话</span>
        </button>
        <div className="aside-label">配置库</div>
        <button
          title="模型与工具"
          className={page === 'worker' ? 'nav active' : 'nav'}
          onClick={() => {
            if (page !== 'worker') navigate('worker')
          }}
        >
          <Cpu />
          <span>模型与工具</span>
        </button>
        <button
          title="本地启动"
          className={page === 'launch' ? 'nav active' : 'nav'}
          onClick={() => {
            if (page !== 'launch') navigate('launch')
          }}
        >
          <Monitor />
          <span>本地启动</span>
        </button>
        <div className="aside-label">
          本地会话 <span>{list.length}</span>
        </div>
        <div className="session-list">
          {list.map((s) => (
            <button
              key={s.session_id}
              title={s.session_id}
              aria-label={s.session_id}
              className={page === 'chat' && s.session_id === active ? 'nav active' : 'nav'}
              onClick={() => navigate('chat', s.session_id)}
            >
              <MessageSquare />
              <span className="ellipsis">{s.session_id}</span>
              {s.confirmations?.length ||
              s.pending_questions ||
              sessions.some((c) => c.subagent?.parent === s.session_id && c.confirmations?.length) ? (
                <span className="attention" title="有待处理请求">
                  !
                </span>
              ) : (
                s.connected && <i className="dot" />
              )}
            </button>
          ))}
          {!list.length && <small>暂时没有本地会话</small>}
        </div>
        <div className="hub">
          <Plug />
          <span>
            Hub {meta.version}
            <small>
              {meta.bundled ? '内置 · ' : ''}127.0.0.1:{meta.listen_port ?? port}
            </small>
          </span>
          <button
            className="icon"
            title="断开连接"
            onClick={async () => {
              if (await leave()) reset()
            }}
          >
            <LogOut />
          </button>
        </div>
      </aside>
      <article>
        <header>
          <h1 title={title}>{title}</h1>
          <div className="grow" />
          {preferenceButton}
          <AppearanceButton />
          <button className="icon" title="收起到托盘" onClick={() => void win.hide()}>
            <PanelBottomClose />
          </button>
          <button className="icon" title="刷新会话和配置列表" onClick={reload}>
            <RefreshCw />
          </button>
          <button
            className={pinned ? 'icon selected' : 'icon'}
            title={pinned ? '取消置顶' : '窗口置顶'}
            onClick={() =>
              win
                .setAlwaysOnTop(!pinned)
                .then(() => setPinned(!pinned))
                .catch((e) => setError(describe(e)))
            }
          >
            <Pin />
          </button>
          <button className="icon" title={compact ? '展开窗口' : '悬浮对话'} onClick={resize}>
            {compact ? <Maximize2 /> : <Minimize2 />}
          </button>
        </header>
        {error && (
          <div className="notice error" role="alert">
            <AlertCircle />
            {error}
            <div className="grow" />
            <button className="icon" onClick={() => setError('')}>
              <X />
            </button>
          </div>
        )}
        {page === 'chat' ? (
          current && view ? (
            <Chat
              key={active}
              view={view}
              sessions={sessions}
              voice={voice}
              quick={quick}
              releaseQuick={releaseQuick}
              rebind={rebind}
              removed={() => setActive('')}
              refresh={refresh}
              permissions={permissions}
            />
          ) : (
            <StartPage create={() => openNew()} models={() => navigate('worker')} />
          )
        ) : (
          <ConfigEditor
            key={page}
            kind={page}
            catalog={catalog}
            runtime={meta.bundled ? runtime : undefined}
            initial={selection[page] || undefined}
            dirty={(value) => {
              dirty.current = value
            }}
            createSession={openNew}
            onSaved={(k, id) => {
              setCatalog((old) => ({ ...old, [k]: [...new Set([...old[k], id])].sort() }))
              setSelection((s) => ({ ...s, [k]: id }))
            }}
          />
        )}
      </article>
      {prefs}
      {modal && (
        <div className="overlay">
          <section role="dialog" aria-modal="true" className="modal">
            <div className="row">
              <div className="square">{modal !== 'permissions' ? <Settings2 /> : <Shield />}</div>
              <h2>
                {modal === 'create'
                  ? '新建本地会话'
                  : modal === 'rebind'
                    ? '更新本机会话配置'
                    : '桌面权限'}
              </h2>
              <div className="grow" />
              <button
                className="icon"
                aria-label="关闭"
                disabled={busy}
                onClick={() => setModal(undefined)}
              >
                <X />
              </button>
            </div>
            {modal !== 'permissions' ? (
              <>
                <Field label="会话 ID">
                  <input
                    autoFocus
                    disabled={modal === 'rebind'}
                    placeholder="例如 project-01"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </Field>
                {(['worker', 'launch'] as Kind[]).map((k) => (
                  <Field key={k} label={k === 'worker' ? '模型与工具配置' : '本地启动配置'}>
                    <select
                      value={selection[k]}
                      onChange={(e) => setSelection({ ...selection, [k]: e.target.value })}
                    >
                      {!catalog[k].length && <option value="">请先新建配置</option>}
                      {catalog[k].map((s) => (
                        <option key={s}>{s}</option>
                      ))}
                    </select>
                  </Field>
                ))}
                <small>
                  {modal === 'rebind'
                    ? '将使用所选配置覆盖此会话的启动和模型快照。请确认工作目录和工具权限。'
                    : '仅在本机启动。会话使用创建时的配置快照，不会随配置库更新。启用桌面访问前请检查权限。'}
                </small>
                {selection.worker === 'default' && (
                  <small>Hub 的默认配置可能含有待填写的模型占位符，请先检查。</small>
                )}
              </>
            ) : (
              <>
                <p>截图可能发送给模型，并保存在上游会话记录中。输入操作作用于本机前台窗口。</p>
                {!access.revision || policy?.authorization !== 'session' ? (
                  <small>此 Hub 未开启按会话授权。请在 Hub 启用 Computer Use。</small>
                ) : current?.connected ? (
                  <small>停止并断开 Worker 后可修改授权。</small>
                ) : (
                  <small>保存后重新启动会话。撤销权限不会清除原有历史。</small>
                )}
                {(['observe', 'mouse', 'keyboard'] as const).map((k) => (
                  <label className="toggle" key={k}>
                    {{ observe: '查看主屏幕', mouse: '鼠标操作', keyboard: '键盘输入' }[k]}
                    <input
                      type="checkbox"
                      role="switch"
                      checked={access[k]}
                      disabled={
                        current?.connected ||
                        !access.revision ||
                        (k !== 'observe' && (!access.observe || !policy?.[k]))
                      }
                      onChange={(e) =>
                        setAccess(
                          k === 'observe' && !e.target.checked
                            ? { ...access, observe: false, mouse: false, keyboard: false }
                            : { ...access, [k]: e.target.checked },
                        )
                      }
                    />
                  </label>
                ))}
              </>
            )}
            {modalError && <div className="notice error">{modalError}</div>}
            <div className="row">
              <div className="grow" />
              <button disabled={busy} onClick={() => setModal(undefined)}>
                取消
              </button>
              {modal !== 'permissions' ? (
                <button
                  className="primary"
                  disabled={busy || !selection.worker || !selection.launch}
                  onClick={create}
                >
                  <ArrowRight />
                  {modal === 'create' ? '创建并启动' : '更新快照'}
                </button>
              ) : (
                <button
                  className="primary"
                  disabled={busy || !access.revision || current?.connected}
                  onClick={saveAccess}
                >
                  <Check />
                  保存权限
                </button>
              )}
            </div>
          </section>
        </div>
      )}
    </main>
  )
}

matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
  if (document.documentElement.dataset.theme === 'system') applyTheme('system')
})
const floating = win.label === 'companion'
if (floating) document.documentElement.classList.add('floating-page')
createRoot(document.getElementById('root')!).render(
  floating ? (
    <Floating />
  ) : (
    <AppearanceProvider>
      <App />
    </AppearanceProvider>
  ),
)
