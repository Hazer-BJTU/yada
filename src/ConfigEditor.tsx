import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { confirm, open } from '@tauri-apps/plugin-dialog'
import {
  CheckCircle2,
  Copy,
  FileCheck2,
  FolderOpen,
  Plus,
  RefreshCw,
  Save,
  ShieldAlert,
} from 'lucide-react'
import { call, describe } from './api'
import type { Catalog, RuntimeInfo } from './api'
import {
  readLaunch,
  readWorker,
  writeLaunch,
  writeWorker,
  newProvider,
  identifier,
  intrinsic,
} from './config.ts'
import type { Launcher, Worker, Provider, Source, Kind } from './config.ts'

type EditorProps = {
  kind: Kind
  catalog: Catalog
  runtime?: RuntimeInfo
  initial?: string
  onSaved: (kind: Kind, id: string) => void
  dirty: (value: boolean) => void
  createSession: (kind: Kind, id: string) => void
}
type Editing = { id: string; source: Source } & (
  | { kind: 'launch'; form: Launcher }
  | { kind: 'worker'; form: Worker }
)
const toolLabels = [
  ['命令与子进程', '执行命令，管理交互进程'],
  ['文件读取', '读取文件、搜索项目'],
  ['文件编辑', '允许编辑本地文件'],
  ['归档记忆', '查询上游保存的记忆'],
  ['图像理解', '使用视觉模型分析图像'],
  ['Hub 工具', '使用上游配置的提问、计划与子代理'],
]
const plugins = ['chat-completions', 'deepseek', 'qwen', 'glm', 'openai']
const pluginNames: Record<string, string> = {
  'chat-completions': 'Chat Completions 兼容',
  deepseek: 'DeepSeek',
  qwen: '通义千问',
  glm: '智谱 GLM',
  openai: 'OpenAI Responses',
}
const pluginHints: Record<string, string> = {
  'chat-completions': 'https://api.example.com/v1',
  deepseek: 'https://api.deepseek.com',
  openai: 'https://api.openai.com',
}

export const discardEdits = () =>
  confirm('放弃尚未保存的更改？', {
    title: '确认更改',
    okLabel: '放弃更改',
    cancelLabel: '继续编辑',
    kind: 'warning',
  })

export function Field({
  label,
  hint,
  children,
  wide,
}: {
  label: string
  hint?: string
  children: ReactNode
  wide?: boolean
}) {
  return (
    <label className={wide ? 'wide' : ''}>
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  )
}

function PathInput({
  value,
  change,
  file,
  title,
}: {
  value: string
  change: (s: string) => void
  file?: boolean
  title: string
}) {
  const [error, setError] = useState('')
  const pick = async () => {
    setError('')
    try {
      const path = await open({
        directory: !file,
        multiple: false,
        title,
        filters: file ? [{ name: 'Simplex', extensions: ['exe'] }] : undefined,
      })
      if (path) change(path)
    } catch (e) {
      setError(describe(e))
    }
  }
  return (
    <>
      <span className="path">
        <input aria-label={title} value={value} onChange={(e) => change(e.target.value)} />
        <button type="button" className="icon" aria-label={'浏览' + title} title="浏览" onClick={pick}>
          <FolderOpen />
        </button>
      </span>
      {error && <small className="error">{error}</small>}
    </>
  )
}

function LaunchForm({ data, set }: { data: Launcher; set: (form: Launcher) => void }) {
  return (
    <div className="fields">
      <Field
        wide
        label="Simplex 可执行文件"
        hint="使用 Hub 可找到的 simplex，或直接选择本机 simplex.exe。"
      >
        <PathInput
          file
          title="Simplex 可执行文件"
          value={data.executable}
          change={(executable) => set({ ...data, executable })}
        />
      </Field>
      <Field wide label="工作目录" hint="在本机已经存在的目录中启动进程。">
        <PathInput title="工作目录" value={data.cwd} change={(cwd) => set({ ...data, cwd })} />
      </Field>
      <Field wide label="会话存储根目录" hint="由 Simplex 分配各会话的独立目录。请与 Hub 数据目录分开。">
        <PathInput title="会话存储根目录" value={data.root} change={(root) => set({ ...data, root })} />
      </Field>
      <Field label="工作线程数">
        <input
          type="number"
          min="1"
          value={data.threads || ''}
          onChange={(e) => set({ ...data, threads: Number(e.target.value) })}
        />
      </Field>
      <Field label="管理超时（毫秒）">
        <input
          type="number"
          min="1"
          value={data.timeout || ''}
          onChange={(e) => set({ ...data, timeout: Number(e.target.value) })}
        />
      </Field>
    </div>
  )
}

export function WorkerForm({ data, set }: { data: Worker; set: (form: Worker) => void }) {
  const [tab, setTab] = useState(0)
  const [current, setCurrent] = useState(
    Math.max(
      0,
      data.providers.findIndex((p) => p.name === data.driver),
    ),
  )
  const p = data.providers[current]
  const edit = (patch: Partial<Worker>) => set({ ...data, ...patch })
  const update = (patch: Partial<Provider>) =>
    edit({ providers: data.providers.map((item, i) => (i === current ? { ...item, ...patch } : item)) })
  function add() {
    let i = data.providers.length + 1
    while (data.providers.some((p) => p.name === 'model_' + i)) i++
    setCurrent(data.providers.length)
    edit({ providers: [...data.providers, newProvider('model_' + i)] })
  }
  const choices = data.providers.map((p) => (
    <option key={p.name} value={p.name}>
      {p.name} {p.model ? '· ' + p.model : ''}
    </option>
  ))
  const has = (tool: string) => data.tools.includes(tool)
  function toggle(tool: string) {
    edit({
      implicit: false,
      tools: has(tool) ? data.tools.filter((t) => t !== tool) : [...data.tools, tool],
    })
  }
  function delivery(desktop: Worker['desktop']) {
    const tools = new Set(data.tools)
    if (desktop !== 'off') tools.add('hub_remote_call')
    if (desktop === 'reference') tools.add('modality_assist')
    edit({
      desktop,
      tools: [...tools],
      vision: desktop === 'reference' && !data.vision ? data.driver : data.vision,
    })
  }
  return (
    <>
      <nav className="tabs">
        {['模型服务', '工具与桌面', '运行参数'].map((name, i) => (
          <button key={i} className={tab === i ? 'active' : ''} onClick={() => setTab(i)}>
            {name}
          </button>
        ))}
      </nav>
      {tab === 0 && p && (
        <>
          <div className="providers">
            {data.providers.map((item, i) => (
              <button key={i} className={i === current ? 'selected' : ''} onClick={() => setCurrent(i)}>
                {item.name}
                {item.name === data.driver && <small>主模型</small>}
              </button>
            ))}
            <button className="link" onClick={add}>
              <Plus />
              添加服务
            </button>
          </div>
          <div className="fields">
            <Field label="服务插件">
              <select value={p.plugin} onChange={(e) => update({ plugin: e.target.value })}>
                {[...new Set([...plugins, p.plugin])].map((k) => (
                  <option key={k} value={k}>
                    {pluginNames[k] ?? k}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="模型名称">
              <input
                placeholder="填写服务商提供的模型 ID"
                value={p.model}
                onChange={(e) => update({ model: e.target.value })}
              />
            </Field>
            <Field wide label="API 地址">
              <input
                type="url"
                spellCheck={false}
                placeholder={
                  p.plugin === 'chat-completions' ? pluginHints[p.plugin] : '留空使用插件默认地址'
                }
                value={p.url}
                onChange={(e) => update({ url: e.target.value })}
              />
            </Field>
            <Field label="请求路径" hint="可留空，使用插件默认路径。">
              <input
                placeholder={p.plugin === 'chat-completions' ? '/chat/completions' : '默认'}
                value={p.path}
                onChange={(e) => update({ path: e.target.value })}
              />
            </Field>
            <Field label="鉴权方式">
              <select value={p.auth} onChange={(e) => update({ auth: e.target.value })}>
                <option value="bearer">Bearer Token</option>
                <option value="custom_header">自定义请求头</option>
                <option value="none">无需密钥</option>
              </select>
            </Field>
            {p.auth === 'custom_header' && (
              <Field wide label="请求头名称">
                <input value={p.header} onChange={(e) => update({ header: e.target.value })} />
              </Field>
            )}
            {p.auth !== 'none' && (
              <>
                <Field label="密钥来源">
                  <select
                    value={p.keyMode}
                    onChange={(e) =>
                      update({
                        keyMode: e.target.value as Provider['keyMode'],
                        key: e.target.value === 'env' ? 'MODEL_API_KEY' : '',
                      })
                    }
                  >
                    {p.keyMode === 'keep' && <option value="keep">保留已保存的密钥</option>}
                    <option value="env">环境变量（推荐）</option>
                    <option value="literal">直接填写</option>
                  </select>
                </Field>
                {p.keyMode === 'env' && (
                  <Field label="环境变量名称" hint="变量需在 Hub 进程的环境中可用。">
                    <input
                      placeholder="MODEL_API_KEY"
                      value={p.key}
                      onChange={(e) => update({ key: e.target.value })}
                    />
                  </Field>
                )}
                {p.keyMode === 'literal' && (
                  <Field label="API 密钥" hint="会明文写入 Hub 配置和会话快照。">
                    <input
                      type="password"
                      autoComplete="new-password"
                      value={p.key}
                      onChange={(e) => update({ key: e.target.value })}
                    />
                  </Field>
                )}
              </>
            )}
            <div className="divider wide" />
            <Field label="主模型">
              <select value={data.driver} onChange={(e) => edit({ driver: e.target.value })}>
                {choices}
              </select>
            </Field>
            <Field label="视觉模型">
              <select value={data.vision} onChange={(e) => edit({ vision: e.target.value })}>
                <option value="">未启用</option>
                {choices}
              </select>
            </Field>
          </div>
        </>
      )}
      {tab === 1 && (
        <>
          <div className="tools">
            {intrinsic.map((tool, i) => (
              <label className="toggle" key={tool}>
                <span>
                  {toolLabels[i][0]}
                  <small>{toolLabels[i][1]}</small>
                </span>
                <input role="switch" type="checkbox" checked={has(tool)} onChange={() => toggle(tool)} />
              </label>
            ))}
          </div>
          <div className="fields">
            <Field
              wide
              label="桌面截图传递方式"
              hint="只添加工具声明。查看屏幕、鼠标与键盘需要在会话中另行授权。"
            >
              <select
                value={data.desktop}
                disabled={data.desktop === 'custom'}
                onChange={(e) => delivery(e.target.value as Worker['desktop'])}
              >
                <option value="off">不添加桌面工具</option>
                <option value="reference">截图引用 · 需要视觉模型</option>
                <option value="direct">直接回图 · 主模型须支持工具图片</option>
                {data.desktop === 'custom' && <option value="custom">保留已有的自定义声明</option>}
              </select>
            </Field>
          </div>
        </>
      )}
      {tab === 2 && (
        <div className="fields">
          <Field label="每轮交互上限">
            <input
              type="number"
              min="1"
              value={data.exchanges || ''}
              onChange={(e) => edit({ exchanges: Number(e.target.value) })}
            />
          </Field>
          <Field label="自动压缩阈值" hint="按 token 计，填 0 关闭。">
            <input
              type="number"
              min="0"
              value={data.threshold}
              onChange={(e) => edit({ threshold: Number(e.target.value) })}
            />
          </Field>
          <Field wide label="工作区提示" hint="告诉模型项目所在位置，不会改变进程的工作目录。">
            <PathInput
              title="工作区提示"
              value={data.workspace}
              change={(workspace) => edit({ workspace })}
            />
          </Field>
          <Field wide label="系统提示词文件" hint="可选，填写 Worker 安装目录内的相对路径。">
            <input
              value={data.prompt}
              onChange={(e) => edit({ prompt: e.target.value })}
              placeholder="prompts/default.yaml"
            />
          </Field>
          <Field wide label="上游会话存储">
            <select value={data.backend} onChange={(e) => edit({ backend: e.target.value })}>
              <option value="">由 Worker 自动选择</option>
              <option value="sqlite">SQLite</option>
              <option value="json">JSON</option>
            </select>
          </Field>
        </div>
      )}
    </>
  )
}

export function ConfigEditor({
  kind,
  catalog,
  runtime,
  initial,
  onSaved,
  dirty,
  createSession,
}: EditorProps) {
  const list = catalog[kind]
  const [editing, setEditing] = useState<Editing>()
  const [changed, setChanged] = useState(false)
  const [id, setId] = useState(initial ?? list[0] ?? '')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState({ text: '', error: false })
  const [epoch, bump] = useState(0)
  const flag = (value: boolean) => {
    setChanged(value)
    dirty(value)
  }
  const error = (e: unknown) => setNote({ text: describe(e), error: true })
  const load = async (target: string) => {
    if (changed && !(await discardEdits())) return
    setBusy(true)
    setNote({ text: '', error: false })
    try {
      const source = await call<Source>('read', { kind, id: target || null })
      const common = { id: target, source }
      setEditing(
        kind === 'launch'
          ? {
              ...common,
              kind,
              form: {
                ...readLaunch(source.text),
                ...(!target && runtime
                  ? { executable: runtime.executable, root: runtime.root, cwd: runtime.cwd }
                  : {}),
              },
            }
          : { ...common, kind, form: readWorker(source.text) },
      )
      setId(target)
      setName(target)
      flag(false)
      bump((n) => n + 1)
    } catch (e) {
      error(e)
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    void load(id)
  }, [])
  const modify = (item: Editing) => {
    setEditing(item)
    flag(true)
    setNote({ text: '', error: false })
  }
  function copy() {
    if (!editing) return
    setEditing({ ...editing, id: '', source: { ...editing.source, revision: null } })
    setName(id ? id + '-copy' : '')
    setId('')
    flag(true)
    setNote({ text: '', error: false })
  }
  async function submit(validate: boolean) {
    if (!editing || busy) return
    setBusy(true)
    try {
      if (!validate && (!identifier.test(name) || name === 'template'))
        throw Error('请填写 1–128 个英文字母、数字、下划线或短横线作为配置名。')
      const text =
        editing.kind === 'launch'
          ? writeLaunch(editing.source.text, editing.form)
          : writeWorker(editing.source.text, editing.form)
      if (validate) {
        await call('validate', { kind, text })
        setNote({ text: '已通过 Hub 校验。模型与本地资源将在启动时检查。', error: false })
      } else {
        const source = await call<Source>('save', {
          kind,
          id: name,
          text,
          revision: editing.source.revision,
        })
        const common = { id: name, source }
        setEditing(
          kind === 'launch'
            ? { ...common, kind, form: readLaunch(source.text) }
            : { ...common, kind, form: readWorker(source.text) },
        )
        setId(name)
        flag(false)
        onSaved(kind, name)
        setNote({ text: '已保存。已有会话仍使用原配置。', error: false })
      }
    } catch (e) {
      error(e)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="editor pane">
      <div className="toolbar">
        <select
          aria-label="选择配置"
          value={id}
          disabled={busy}
          onChange={(e) => void load(e.target.value)}
        >
          <option value="">新配置</option>
          {list.map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
        <button
          className="icon"
          title="重新载入"
          aria-label="重新载入"
          disabled={busy}
          onClick={() => load(id)}
        >
          <RefreshCw />
        </button>
        <div className="grow" />
        <button disabled={!id || busy} onClick={copy}>
          <Copy />
          另存为
        </button>
        <button disabled={busy} onClick={() => load('')}>
          <Plus />
          新建
        </button>
      </div>
      <div className="scroller" key={epoch}>
        <fieldset disabled={busy} className="editor-body">
          {!id && (
            <div className="name">
              <Field label="配置名称">
                <input
                  placeholder={kind === 'worker' ? '例如 my-model' : '例如 local-work'}
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value)
                    flag(true)
                  }}
                />
              </Field>
            </div>
          )}
          {editing?.kind === 'launch' && (
            <>
              <div className="local-badge">
                <span className="dot" />
                Local · 本机进程
              </div>
              <LaunchForm data={editing.form} set={(form) => modify({ ...editing, form })} />
            </>
          )}
          {editing?.kind === 'worker' && (
            <WorkerForm data={editing.form} set={(form) => modify({ ...editing, form })} />
          )}
        </fieldset>
      </div>
      {note.text && (
        <div role="status" className={note.error ? 'notice error' : 'notice'}>
          {note.error ? <ShieldAlert /> : <CheckCircle2 />}
          {note.text}
        </div>
      )}
      <div className="actions">
        {changed ? (
          <small>有未保存的更改</small>
        ) : id && editing ? (
          <button className="link" disabled={busy} onClick={() => createSession(kind, id)}>
            用此配置新建会话
          </button>
        ) : null}
        <div className="grow" />
        <button disabled={busy || !editing} onClick={() => submit(true)}>
          <FileCheck2 />
          校验
        </button>
        <button className="primary" disabled={busy || !editing} onClick={() => submit(false)}>
          <Save />
          保存配置
        </button>
      </div>
    </section>
  )
}
