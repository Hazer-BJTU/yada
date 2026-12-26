import { useEffect, useState } from 'react'
import { confirm } from '@tauri-apps/plugin-dialog'
import {
  ArrowUpRight,
  FolderCog,
  MessageSquare,
  Play,
  Shield,
  Square,
  RefreshCw,
  Trash2,
  Settings2,
  ScrollText,
} from 'lucide-react'
import { call, describe } from './api'
import type { Conversation } from './conversation'

export function SessionManager({
  view,
  refresh,
  permissions,
  rebind,
  removed,
  openChat,
}: {
  view: Conversation
  refresh: () => Promise<void>
  permissions: () => void
  rebind: () => void
  removed: () => void
  openChat: () => void
}) {
  const session = view.session,
    id = view.id
  const [pending, setPending] = useState(false)
  const [error, fail] = useState('')
  const cleanup = session.process?.process_group_cleanup_pending || session.child_job_cleanup_pending
  const working = ['starting', 'stopping'].includes(session.process?.state ?? '') || cleanup

  const locked = !!(working || pending || session.connected)
  const [logs, setLogs] = useState('')
  const [check, setCheck] = useState('')
  async function load() {
    try {
      const result = await call<{ lines?: string[] }>('logs', { session: view.id })
      setLogs(result.lines?.join('\n') || '暂无输出')
    } catch (e) {
      setLogs(describe(e))
    }
  }
  async function inspect() {
    try {
      const r = await call<{
        deliveryMode?: string
        observationBlocked?: string
        inputBlocked?: string
        warning?: string
      }>('desktopCheck', { session: view.id })
      setCheck(
        [
          r.deliveryMode === 'direct'
            ? '直接返回截图'
            : r.deliveryMode === 'reference'
              ? '路径引用'
              : '未启用桌面工具',
          r.observationBlocked,
          r.inputBlocked,
          r.warning,
        ]
          .filter(Boolean)
          .join(' · '),
      )
    } catch (e) {
      setCheck(describe(e))
    }
  }

  useEffect(() => {
    if (!working) return
    const timer = window.setTimeout(() => void refresh(), 850)
    return () => clearTimeout(timer)
  }, [working, session, refresh])

  async function power() {
    setPending(true)
    fail('')
    try {
      await call(session.connected ? 'stop' : 'start', { session: id })
    } catch (e) {
      fail(describe(e))
    } finally {
      await refresh()
      setPending(false)
    }
  }
  async function remove() {
    if (
      !(await confirm('删除会话 ' + id + ' 会请求 Hub 清理会话数据和托管存储，无法撤销。', {
        title: '确认删除',
        kind: 'warning',
        okLabel: '删除',
        cancelLabel: '取消',
      }))
    )
      return
    try {
      await call('remove', { session: id, created: session.created_at })
      removed()
      await refresh()
    } catch (e) {
      fail(describe(e))
    }
  }

  const access = session.computer_use?.access
  const busy = !!view.run
  const steer = view.meta.capabilities.includes('steer') && session.worker_capabilities?.includes('steer')
  return (
    <section className="manager scroller">
      <div className="manager-top">
        <div className="row">
          <span className={session.connected ? 'badge' : 'badge muted'}>
            {session.connected ? '已连接' : working ? '处理中' : '已停止'}
          </span>
          {session.connected && <small>{view.status || '就绪'}</small>}
        </div>
        <div className="row">
          {session.can_start || session.connected ? (
            <button onClick={power} disabled={!!(pending || busy || working)}>
              {session.connected ? (
                <>
                  <Square />
                  停止
                </>
              ) : (
                <>
                  <Play />
                  启动
                </>
              )}
            </button>
          ) : (
            <button onClick={rebind} disabled={!!working}>
              绑定配置
            </button>
          )}
          <button className="primary" onClick={openChat}>
            <MessageSquare />
            打开对话
            <ArrowUpRight />
          </button>
        </div>
      </div>
      {error && (
        <div className="notice error" role="alert">
          {error}
        </div>
      )}
      <section>
        <div className="row">
          <FolderCog />
          <h2>会话配置</h2>
          <div className="grow" />
          <button disabled={locked} onClick={rebind}>
            <Settings2 />
            更新快照
          </button>
        </div>
        <dl>
          <dt>模型与工具</dt>
          <dd>{session.spec.workerConfig || '待绑定'}</dd>
          <dt>本地启动</dt>
          <dd>{session.spec.launchConfig || '待绑定'}</dd>
          {session.spec.model && (
            <>
              <dt>模型</dt>
              <dd>{session.spec.model}</dd>
            </>
          )}
          <dt>运行中追加</dt>
          <dd>{steer ? '支持' : '暂不可用'}</dd>
        </dl>
        <small>停止会话后可以更新配置快照。</small>
      </section>
      <section>
        <div className="row">
          <Shield />
          <h2>桌面访问</h2>
          <div className="grow" />
          <button onClick={permissions} disabled={!!(working || pending)}>
            桌面权限
          </button>
        </div>
        <div className="row grants">
          <span>{access?.observe ? '可查看主屏幕' : '未授权截图'}</span>
          <span>{access?.mouse ? '鼠标已启用' : '鼠标关闭'}</span>
          <span>{access?.keyboard ? '键盘已启用' : '键盘关闭'}</span>
          <button className="link" onClick={inspect}>
            检查配置
          </button>
        </div>
        {check && <small>{check}</small>}
      </section>
      <section>
        <div className="row">
          <ScrollText />
          <h2>进程日志</h2>
          <div className="grow" />
          <button onClick={load}>
            <RefreshCw />
            获取最近日志
          </button>
        </div>
        <small>Worker · {session.identity?.worker_id || '未连接'}</small>
        {logs && <pre>{logs}</pre>}
      </section>
      <div className="row">
        <button className="link remove" disabled={locked} onClick={remove}>
          <Trash2 />
          删除会话
        </button>
      </div>
    </section>
  )
}

export function StartPage({ create, models }: { create: () => void; models: () => void }) {
  return (
    <section className="welcome pane">
      <div className="square">
        <MessageSquare />
      </div>
      <h2>本地会话</h2>
      <p>选择已有会话或新建会话，在悬浮助手中对话。</p>
      <div className="row">
        <button onClick={models}>配置模型</button>
        <button className="primary" onClick={create}>
          <MessageSquare />
          新建会话
        </button>
      </div>
    </section>
  )
}
