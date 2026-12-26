import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { confirm } from '@tauri-apps/plugin-dialog'
import { useConversation } from './useConversation'
import { useVoice } from './voice'
import { applyTheme, loadPreferences, PreferencesDialog, registerShortcuts } from './Preferences'
import { createRoot } from 'react-dom/client'
import { getCurrentWindow } from '@tauri-apps/api/window'
import {
  AlertCircle,
  ArrowRight,
  Check,
  CirclePlus,
  Cpu,
  LogOut,
  MessageSquare,
  Minus,
  Square,
  Copy,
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
import { SessionProfile } from './SessionProfile'
import { changeDesktop, noAccess, transitioning } from './sessionSettings'
import { SessionManager, StartPage } from './SessionManager'
import { AppearanceButton, AppearanceProvider, Companion } from './Companion'
import { Floating, useDesktopAssistant } from './Floating'
import './style.css'
import './desktop.css'

const win = getCurrentWindow()
type Page = Kind | 'sessions'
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
  const [page, setPage] = useState<Page>('sessions')
  const [active, setActive] = useState('')
  const [modal, setModal] = useState<'create' | 'permissions' | 'rebind'>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [modalError, setModalError] = useState('')
  const [pinned, setPinned] = useState(false)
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
  const incoming = useRef<{ id: string; text: string } | null>(null)
  useLayoutEffect(() => {
    if (view && incoming.current?.id === view.id) {
      const { text } = incoming.current
      incoming.current = null
      if (text && !view.mem.draft) view.setDraft(text)
    }
  }, [view])
  const voice = useVoice(
    view,
    preferences.speech,
    () => settings(true),
    (error) => (view ? view.report(error) : setError(error)),
  )
  const { showChat, closeChat } = useDesktopAssistant(
    view,
    sessions,
    modal || busy ? [] : list.map((s) => s.session_id),
    preferences,
    voice,
    setError,
    () => {
      if (!dirty.current && active) setPage('sessions')
    },
    setActive,
    showSettings,
  )
  useEffect(() => {
    runtimeInfo()
      .then(setRuntime)
      .catch((e) => setError(describe(e)))
    void registerShortcuts(preferences).catch(async (e) => {
      setError(describe(e))
      // A conflicting audio shortcut should not strand the chat after a restart.
      if (preferences.shortcuts.chat)
        await registerShortcuts({
          ...preferences,
          shortcuts: { ...preferences.shortcuts, voice: '', hold: '', cancel: '', manage: '' },
        }).catch(() => {})
    })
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
    incoming.current = null
    closeChat()
    generation.current++
    load.current++
    void disconnect().catch(() => {})
    setMeta(undefined)
    setSessions([])
    setCatalog(blank)
    setPage('sessions')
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
      const selected =
        first ??
        state.sessions.find(
          (s) => s.kind !== 'headless' && configs.launch.includes(s.spec?.launchConfig ?? ''),
        )
      setActive(selected?.session_id ?? '')
      setPage(selected ? 'sessions' : 'worker')
    } catch (e) {
      if (seq === generation.current) reset(describe(e))
    } finally {
      setBusy(false)
    }
  }
  const navigate = async (next: Page, id?: string) => {
    if (!(await leave())) return
    setPage(next)
    if (next === 'sessions') setActive(id ?? '')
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
    setAccess({ ...noAccess, revision: '' })
    setModalError('')
    setModal('create')
  }
  async function startCreated(id: string, text = '') {
    const seq = generation.current
    setBusy(true)
    try {
      await refresh()
      if (seq !== generation.current) return
      incoming.current = { id, text }
      setModal(undefined)
      setActive(id)
      showChat()
      setPage('sessions')
      setError('')
      try {
        await call('start', { session: id })
      } catch (e) {
        setError('会话已创建，启动未成功。' + describe(e))
      }
      await refresh()
    } finally {
      setBusy(false)
    }
  }
  async function create() {
    if (!identifier.test(name) || name.startsWith('subagent-')) {
      setModalError('请填写 1–128 个英文字母、数字、下划线或短横线，不可使用 subagent- 前缀。')
      return
    }
    setBusy(true)
    setModalError('')
    try {
      const { observe, mouse, keyboard } = access
      await call('create', {
        session: name,
        ...selection,
        access: observe ? { observe, mouse, keyboard } : undefined,
      })
      await startCreated(name)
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
  const taskBusy = !!(
    (current?.connected && !view?.ready) ||
    view?.unsettled.some((job) => ['sending', 'forwarded', 'pending'].includes(job.status)) ||
    view?.run ||
    view?.questions.length ||
    view?.prompts.length ||
    (current && transitioning(current)) ||
    voice.stage !== 'idle'
  )
  async function saveAccess() {
    if (!current || taskBusy) return
    const seq = generation.current
    setBusy(true)
    setModalError('')
    try {
      await changeDesktop(
        current,
        access,
        call,
        () =>
          seq === generation.current && !view?.run && !view?.prompts.length && !view?.questions.length,
      )
      if (seq === generation.current) setModal(undefined)
    } catch (e) {
      setModalError(describe(e))
    } finally {
      if (seq === generation.current) await refresh()
      setBusy(false)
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
  const permissionFields = (['observe', 'mouse', 'keyboard'] as const).map((k) => (
    <label className="toggle" key={k}>
      {{ observe: '查看主屏幕', mouse: '鼠标操作', keyboard: '键盘输入' }[k]}
      <input
        type="checkbox"
        role="switch"
        checked={access[k]}
        disabled={
          busy ||
          policy?.authorization !== 'session' ||
          (modal === 'permissions' && !access.revision) ||
          (k !== 'observe' && (!access.observe || !policy[k]))
        }
        onChange={(e) =>
          setAccess(
            k === 'observe' && !e.target.checked
              ? { ...access, ...noAccess }
              : { ...access, [k]: e.target.checked },
          )
        }
      />
    </label>
  ))
  return (
    <main className="app">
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
              className={page === 'sessions' && s.session_id === active ? 'nav active' : 'nav'}
              onClick={() => navigate('sessions', s.session_id)}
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
        {page === 'sessions' ? (
          current && view ? (
            <SessionManager
              key={active}
              view={view}
              openChat={showChat}
              rebind={() => setModal('rebind')}
              removed={() => setActive((id) => (id === active ? '' : id))}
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
      {modal === 'rebind' && view && (
        <SessionProfile
          key={view.id}
          view={view}
          catalog={catalog}
          sessions={sessions}
          close={() => setModal(undefined)}
          applied={refresh}
          created={startCreated}
          saved={(id) =>
            setCatalog((old) => ({ ...old, worker: [...new Set([...old.worker, id])].sort() }))
          }
        />
      )}
      {modal && modal !== 'rebind' && (
        <div className="overlay">
          <section role="dialog" aria-modal="true" className="modal">
            <div className="row">
              <div className="square">{modal !== 'permissions' ? <Settings2 /> : <Shield />}</div>
              <h2>{modal === 'create' ? '新建本地会话' : '桌面权限'}</h2>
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
                    disabled={busy}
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
                <small>仅在本机启动。首次启动后模型和工具快照将锁定，配置库更新不会改变会话。</small>
                {policy?.authorization === 'session' && (
                  <details className="initial-grant">
                    <summary>桌面权限 · {access.observe ? '已选择' : '默认关闭'}</summary>
                    <small>截图可能发送给模型。仅在配置已启用桌面工具时授权。</small>
                    {permissionFields}
                  </details>
                )}
                {selection.worker === 'default' && (
                  <small>Hub 的默认配置可能含有待填写的模型占位符，请先检查。</small>
                )}
              </>
            ) : (
              <>
                <p>截图可能发送给模型，并保存在上游会话记录中。输入操作作用于本机前台窗口。</p>
                {!access.revision || policy?.authorization !== 'session' ? (
                  <small>当前 Hub 未启用按会话授权。请先在 Hub 中启用 Computer Use 和会话授权。</small>
                ) : (
                  <>
                    <small>
                      {current?.connected
                        ? current.can_start
                          ? '保存时会短暂停止并重启当前 Worker，保留历史和草稿。'
                          : '保存时会停止当前 Worker。当前会话须从 Hub 手动重启。'
                        : '启动会话后新权限生效。'}
                    </small>
                    {access.revision !== current?.computer_use?.revision && (
                      <small role="alert">权限已被修改，请重新打开设置。</small>
                    )}
                    {(!policy.mouse || !policy.keyboard) && (
                      <small>
                        当前 Hub 禁止
                        {[!policy.mouse && '鼠标', !policy.keyboard && '键盘'].filter(Boolean).join('和')}
                        操作。
                      </small>
                    )}
                    {taskBusy && <small>请等当前任务、录音或进程切换结束后再保存。</small>}
                  </>
                )}
                {permissionFields}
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
                  创建并启动
                </button>
              ) : (
                <button
                  className="primary"
                  disabled={
                    busy ||
                    taskBusy ||
                    !access.revision ||
                    policy?.authorization !== 'session' ||
                    !current ||
                    current.computer_use?.revision !== access.revision
                  }
                  onClick={saveAccess}
                >
                  <Check />
                  {busy
                    ? '正在应用…'
                    : current?.connected
                      ? current.can_start
                        ? '保存并重启'
                        : '停止并保存'
                      : '保存权限'}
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
function WindowControls() {
  const [maximized, setMaximized] = useState(false)
  useEffect(() => {
    const sync = () => {
      void win.isMaximized().then(setMaximized)
    }
    sync()
    const resized = win.onResized(sync)
    return () => {
      void resized.then((off) => off())
    }
  }, [])
  return (
    <div className="window-controls" data-tauri-drag-region>
      <button title="最小化" onClick={() => void win.minimize()}>
        <Minus />
      </button>
      <button title={maximized ? '还原' : '最大化'} onClick={() => void win.toggleMaximize()}>
        {maximized ? <Copy /> : <Square />}
      </button>
      <button title="关闭窗口" onClick={() => void win.close()}>
        <X />
      </button>
    </div>
  )
}
const floating = win.label === 'companion'
if (floating) document.documentElement.classList.add('floating-page')
createRoot(document.getElementById('root')!).render(
  floating ? (
    <Floating />
  ) : (
    <AppearanceProvider>
      <WindowControls />
      <App />
    </AppearanceProvider>
  ),
)
