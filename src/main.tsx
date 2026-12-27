import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useConversation } from './useConversation'
import { outstanding } from './conversation'
import { useVoice } from './voice'
import { loadPreferences } from './settings'
import { applyTheme } from './panelAppearance'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { confirm } from '@tauri-apps/plugin-dialog'
import {
  RuntimeAccess,
  RuntimeDialog,
  hubLabel,
  runtimeControl,
  runtimeStatus,
  type RuntimeInfo,
} from './Runtime'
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
  Server,
  Shield,
  Settings,
  PanelBottomClose,
  X,
} from 'lucide-react'
import { call, connect, describe, disconnect, feed, registerShortcuts } from './api'
import type { Frame, Meta, Catalog, Session } from './api'
import { identifier } from './config.ts'
import type { Kind } from './config.ts'
import { ConfigEditor, Field, discardEdits } from './ConfigEditor'
import { SessionProfile } from './SessionProfile'
import { changeDesktop, noAccess, transitioning } from './sessionSettings'
import { SessionManager, StartPage } from './SessionManager'
import { AppearanceButton, AppearanceProvider, Companion } from './Companion'
import { ConversationWindow, useDesktopAssistant } from './Floating'
import { DecisionWindow } from './Decision'
import './style.css'
import './desktop.css'
import './panels.css'

const PreferencesDialog = lazy(() => import('./Preferences'))
const win = getCurrentWindow()
type Page = Kind | 'sessions'
const blank: Catalog = { worker: [], launch: [] }

function App() {
  const [meta, setMeta] = useState<Meta>()
  const [port, setPort] = useState(() => localStorage.getItem('hub.port') || '8800')
  const [preferences, setPreferences] = useState(loadPreferences)
  const [showSettings, settings] = useState(false)
  const [token, setToken] = useState('')
  const [runtime, setRuntime] = useState<RuntimeInfo>()
  const [environment, showEnvironment] = useState<{ variable?: string; bind?: (key: string) => void }>()
  const [checking, check] = useState(true)
  const [attempt, detect] = useState(0)
  const firstProbe = useRef(true)
  const lastRecovery = useRef(0)
  const plannedStop = useRef(false)
  const [exitPrompt, setExitPrompt] = useState(false)
  const validPort = Number.isInteger(Number(port)) && Number(port) > 0 && Number(port) <= 65535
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
  const view = useConversation(meta, current, preferences.messageLimit)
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
  const { showChat, closeChat, bubblePreview } = useDesktopAssistant(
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
    exitPrompt,
  )
  useEffect(() => {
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
    <Suspense fallback={null}>
      <PreferencesDialog
        bubblePreview={bubblePreview}
        value={preferences}
        meta={meta}
        save={setPreferences}
        close={() => settings(false)}
      />
    </Suspense>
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
    if (meta || !validPort) {
      check(false)
      return
    }
    let current = true
    check(true)
    const timer = window.setTimeout(
      async () => {
        try {
          const state = await runtimeStatus(Number(port))
          if (!current) return
          setRuntime(state)
          const automatic = firstProbe.current && state.settings.autoConnect
          firstProbe.current = false
          if (
            automatic &&
            (state.probe.kind === 'ready' || (state.probe.kind === 'idle' && state.settings.autoStart))
          ) {
            await join(state.settings.autoStart)
          }
        } catch (e) {
          if (current) setError(describe(e))
        } finally {
          if (current) check(false)
        }
      },
      firstProbe.current ? 0 : 180,
    )
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [port, meta, attempt])

  useEffect(() => {
    let exiting = false
    const unlisten = win.listen('request-exit', async () => {
      if (exiting) return
      exiting = true
      try {
        const state = await runtimeStatus(0).catch(() => undefined)
        if (dirty.current || (state?.managedPort && state.settings.stopOnExit)) {
          // Revoke the topmost panels before displaying a native modal dialog.
          flushSync(() => setExitPrompt(true))
          await win.show()
          await win.unminimize()
          await win.setFocus()
        }
        if (dirty.current && !(await discardEdits())) return
        if (
          state?.managedPort &&
          state.settings.stopOnExit &&
          !(await confirm(
            '退出会停止本应用托管的 Hub 和它的 Worker，正在执行的任务可能中断。确认退出？',
            { title: '退出桌面助手', kind: 'warning', okLabel: '停止并退出', cancelLabel: '取消' },
          ))
        )
          return
        plannedStop.current = true
        await runtimeControl('exit', 0)
        await win.destroy()
      } catch (e) {
        plannedStop.current = false
        setError(describe(e))
        void win.show()
      } finally {
        exiting = false
        if (!plannedStop.current) setExitPrompt(false)
      }
    })
    return () => {
      void unlisten.then((off) => off())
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
    const done = disconnect().catch(() => {})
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
    detect((n) => n + 1)
    return done
  }
  async function join(start: boolean, credential = token) {
    const target = Number(port)
    if (!Number.isInteger(target) || target < 1 || target > 65535) {
      setError('请输入有效端口')
      return
    }
    setBusy(true)
    setError('')
    const seq = ++generation.current
    let timer: number | undefined
    let owned = false
    function receive(m: Frame) {
      if (seq !== generation.current) return
      if (m.type === 'disconnected') {
        feed.dispatchEvent(new CustomEvent('frame', { detail: m }))
        if (plannedStop.current) return
        const done = reset('与 Hub 的连接已断开，未确认的消息不会重发。请重新连接。')
        if (owned) {
          const expected = generation.current
          window.setTimeout(async () => {
            try {
              await done
              const state = await runtimeStatus(target)
              if (
                generation.current !== expected ||
                !state.settings.autoRestart ||
                plannedStop.current ||
                state.managedPort ||
                state.probe.kind !== 'idle' ||
                Date.now() - lastRecovery.current < 60000
              )
                return
              lastRecovery.current = Date.now()
              await join(true, '')
            } catch (e) {
              if (generation.current === expected) setError(describe(e))
            }
          }, 1000)
        }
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
      const info = await connect(target, credential, start, receive)
      owned = !!info.managed
      localStorage.setItem('hub.port', String(target))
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
      if (seq === generation.current) void reset(describe(e))
    } finally {
      if (seq === generation.current) setBusy(false)
    }
  }
  async function openRuntime(variable?: string, bind?: (name: string) => void) {
    try {
      const status = await runtimeStatus(validPort ? Number(port) : 0)
      setRuntime(status)
      showEnvironment({ variable, bind })
    } catch (e) {
      setError(describe(e))
    }
  }
  async function control(restart: boolean) {
    const target = runtime?.managedPort
    if (!target) return
    if (target !== Number(port) || !(await leave())) return
    plannedStop.current = true
    try {
      await runtimeControl('stop', target)
      showEnvironment(undefined)
      await reset()
      if (restart) await join(true, '')
    } finally {
      plannedStop.current = false
    }
  }
  const runtimeButton = (
    <button
      type="button"
      className="icon"
      aria-label="运行环境"
      title="运行环境"
      disabled={busy}
      onClick={() => void openRuntime()}
    >
      <Server />
    </button>
  )
  const runtimePanel = environment && runtime && (
    <RuntimeDialog
      initial={runtime}
      port={validPort ? Number(port) : 0}
      variable={environment.variable}
      bind={environment.bind}
      close={() => showEnvironment(undefined)}
      update={setRuntime}
      control={control}
    />
  )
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
    view?.unsettled.some(outstanding) ||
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
            void join(runtime?.probe.kind === 'idle')
          }}
        >
          <div className="row">
            <h1>连接本机 Hub</h1>
            <div className="grow" />
            {preferenceButton}
          </div>
          <p role="status">
            {!validPort
              ? '请输入有效端口'
              : busy
                ? '正在准备连接…'
                : checking
                  ? '正在检测本机服务…'
                  : runtime
                    ? hubLabel(runtime, Number(port))
                    : '无法读取运行环境'}
          </p>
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
                disabled={busy}
                onChange={(e) => {
                  firstProbe.current = false
                  generation.current++
                  setError('')
                  setToken('')
                  check(true)
                  setPort(e.target.value)
                }}
              />
            </span>
          </Field>
          <Field label="面板令牌">
            <input
              type="password"
              disabled={busy}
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
          <div className="row join-actions">
            <button
              type="button"
              title="重新检测"
              aria-label="重新检测"
              disabled={busy || checking || !validPort}
              onClick={() => {
                setError('')
                detect((n) => n + 1)
              }}
            >
              <RefreshCw />
            </button>
            <button
              disabled={busy || checking || !validPort || !runtime || runtime.probe.kind === 'blocked'}
              className="primary grow"
            >
              {busy ? '连接中…' : runtime?.probe.kind === 'idle' ? '启动并连接' : '连接 Hub'}
              <ArrowRight />
            </button>
          </div>
          <button
            type="button"
            className="link runtime-open"
            disabled={busy}
            onClick={() => void openRuntime()}
          >
            运行环境设置
          </button>
          <small>
            <Shield />
            令牌仅用于本次连接
          </small>
        </form>
        {prefs}
        {runtimePanel}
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
  const panel = (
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
            {meta.managed ? '托管' : '外部'} Hub {meta.version}
            <small>127.0.0.1:{meta.listen_port ?? port}</small>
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
          {runtimeButton}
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
      {runtimePanel}
    </main>
  )
  return (
    <RuntimeAccess.Provider
      value={{
        names: runtime?.settings.env.map((v) => v.name) ?? [],
        edit: (name, bind) => void openRuntime(name, bind),
      }}
    >
      {panel}
    </RuntimeAccess.Provider>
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
      <button title="收起主窗口" onClick={() => void win.hide()}>
        <X />
      </button>
    </div>
  )
}
const floating = win.label === 'conversation'
if (floating || win.label === 'decision') document.documentElement.dataset.panel = win.label
createRoot(document.getElementById('root')!).render(
  win.label === 'decision' ? (
    <DecisionWindow />
  ) : floating ? (
    <ConversationWindow />
  ) : (
    <AppearanceProvider>
      <WindowControls />
      <App />
    </AppearanceProvider>
  ),
)
