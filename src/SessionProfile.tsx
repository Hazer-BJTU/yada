import { useEffect, useState } from 'react'
import { ArrowRight, X } from 'lucide-react'
import { call, describe, type Catalog, type Session } from './api'
import { WorkerForm, Field, discardEdits } from './ConfigEditor'
import { identifier, readWorker, writeWorker, type Source, type Worker } from './config'
import { nextName, contextDraft } from './sessionSettings'
import type { Conversation } from './conversation'

export function SessionProfile({
  view,
  catalog,
  sessions,
  close,
  applied,
  created,
  saved,
}: {
  view: Conversation
  catalog: Catalog
  sessions: Session[]
  close: () => void
  applied: () => Promise<void>
  created: (id: string, draft: string) => Promise<void>
  saved: (id: string) => void
}) {
  const s = view.session
  const [worker, choose] = useState(s.spec.workerConfig ?? '')
  const [launch, select] = useState(s.spec.launchConfig ?? '')
  const [profile, edit] = useState<{ source: Source; form: Worker }>()
  const [changed, mark] = useState(false)
  const [workerName, setWorkerName] = useState('')
  const [id, setID] = useState(() =>
    nextName(
      view.id,
      sessions.map((s) => s.session_id),
    ),
  )
  const [fresh, fork] = useState(!!(s.connected || s.process || s.last_run_id || s.identity?.worker_id))
  const [copy, setCopy] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState('')
  const [locked, lock] = useState(false)
  const newSession = fresh || s.connected || locked
  const context = contextDraft(view.mem.lines)
  useEffect(() => {
    let alive = true
    edit(undefined)
    fail('')
    mark(false)
    setWorkerName(nextName(worker || 'model', catalog.worker))
    if (!worker) return
    void call<Source>('read', { kind: 'worker', id: worker })
      .then((source) => {
        if (alive) edit({ source, form: readWorker(source.text) })
      })
      .catch((e) => {
        if (alive) fail(describe(e))
      })
    return () => {
      alive = false
    }
  }, [worker])
  async function save() {
    if (busy || !profile || !launch || !worker) return
    if (
      newSession &&
      (!identifier.test(id) || id.startsWith('subagent-') || sessions.some((s) => s.session_id === id))
    ) {
      fail('请填写可用的新会话 ID。仅支持英文字母、数字、下划线和短横线。')
      return
    }
    if (changed && (!identifier.test(workerName) || catalog.worker.includes(workerName))) {
      fail('请给修改后的模型配置取一个未使用的名称。')
      return
    }
    setBusy(true)
    fail('')
    try {
      let selected = worker
      if (changed) {
        const text = writeWorker(profile.source.text, profile.form)
        await call('save', { kind: 'worker', id: workerName, text, revision: null })
        selected = workerName
        saved(selected)
        choose(selected)
        mark(false)
      } else {
        const latest = await call<Source>('read', { kind: 'worker', id: worker })
        if (latest.revision !== profile.source.revision)
          throw Error('模型配置已在其他窗口更改，请重新打开设置。')
      }
      if (newSession) {
        await call('create', { session: id, launch, worker: selected })
        await created(
          id,
          copy && context ? '以下是上一个会话的部分对话记录。\n\n' + context + '\n\n' : '',
        )
      } else {
        await call('rebind', { session: view.id, launch, worker: selected })
        await applied()
        close()
      }
    } catch (e) {
      const message = describe(e)
      if (!newSession && message.includes('托管会话的配置已锁定')) {
        lock(true)
        fail('Hub 已锁定这份快照。原会话未修改，可以用所选配置新建会话。')
      } else fail(message)
    } finally {
      setBusy(false)
    }
  }
  const quit = async () => {
    if (!changed || (await discardEdits())) close()
  }
  return (
    <div className="overlay">
      <section role="dialog" aria-modal="true" aria-label="调整模型与工具" className="modal profile">
        <div className="row">
          <h2>调整模型与工具</h2>
          <small className="ellipsis">{view.id}</small>
          <div className="grow" />
          <button className="icon" disabled={busy} title="关闭配置" onClick={quit}>
            <X />
          </button>
        </div>
        <div className="scroller profile-scroll">
          <fieldset disabled={busy} className="profile-body">
            <div className="settings-pair">
              <Field label="模型与工具配置">
                <select
                  value={worker}
                  onChange={async (e) => {
                    const id = e.target.value
                    if (!changed || (await discardEdits())) choose(id)
                  }}
                >
                  {!catalog.worker.includes(worker) && (
                    <option value={worker} disabled>
                      请重新选择
                    </option>
                  )}
                  {catalog.worker.map((w) => (
                    <option key={w}>{w}</option>
                  ))}
                </select>
              </Field>
              <Field label="本地启动配置">
                <select value={launch} onChange={(e) => select(e.target.value)}>
                  {catalog.launch.map((l) => (
                    <option key={l}>{l}</option>
                  ))}
                </select>
              </Field>
            </div>
            {newSession && (
              <Field label="新会话 ID">
                <input value={id} onChange={(e) => setID(e.target.value)} />
              </Field>
            )}
            {newSession ? (
              <small>
                已分配的托管会话使用固定快照。新会话使用配置库里的当前版本，原会话和历史保留，桌面权限需重新授权。
              </small>
            ) : (
              <small>将用当前配置库更新尚未分配的会话。若 Hub 已锁定快照，可另建会话。</small>
            )}
            {!s.connected && !locked && (
              <label className="toggle">
                以新会话使用所选配置
                <input
                  role="switch"
                  type="checkbox"
                  checked={fresh}
                  onChange={(e) => fork(e.target.checked)}
                />
              </label>
            )}
            {newSession && context && (
              <label className="toggle">
                复制最近 6 条对话到新草稿，手动确认发送
                <input
                  type="checkbox"
                  role="switch"
                  checked={copy}
                  onChange={(e) => setCopy(e.target.checked)}
                />
              </label>
            )}
            {profile && (
              <WorkerForm
                key={worker}
                data={profile.form}
                set={(form) => {
                  edit({ ...profile, form })
                  mark(true)
                }}
              />
            )}
          </fieldset>
        </div>
        {changed && (
          <Field label="另存为独立模型配置" hint="原配置保留。已有的密钥设置随配置复制。">
            <input disabled={busy} value={workerName} onChange={(e) => setWorkerName(e.target.value)} />
          </Field>
        )}
        {error && (
          <div className="notice error" role="alert">
            {error}
          </div>
        )}
        <div className="row">
          <div className="grow" />
          <button disabled={busy} onClick={quit}>
            取消
          </button>
          <button className="primary" disabled={busy || !profile || !launch || !worker} onClick={save}>
            <ArrowRight />
            {busy ? '正在应用…' : newSession ? '创建并切换' : '更新当前会话'}
          </button>
        </div>
      </section>
    </div>
  )
}
