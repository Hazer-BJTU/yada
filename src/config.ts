import { applyEdits, modify, parse as jsonc, type ParseError } from 'jsonc-parser'
import { isMap, isSeq, parseDocument } from 'yaml'

export type Kind = 'launch' | 'worker'
export type Source = { text: string; revision: string | null }
export type Launcher = { executable: string; cwd: string; root: string; threads: number; timeout: number }
export type Provider = {
  name: string
  plugin: string
  model: string
  url: string
  path: string
  auth: string
  header: string
  keyMode: 'keep' | 'env' | 'literal'
  key: string
}
export type Worker = {
  providers: Provider[]
  driver: string
  vision: string
  tools: string[]
  implicit: boolean
  desktop: 'off' | 'reference' | 'direct' | 'custom'
  exchanges: number
  threshold: number
  workspace: string
  prompt: string
  backend: string
}
export const identifier = /^[A-Za-z0-9_-]{1,128}$/
export const intrinsic = [
  'process',
  'reading',
  'editing',
  'archive_memory',
  'modality_assist',
  'hub_remote_call',
]
const schemas = ['computer-use.yaml', 'computer-use-direct.yaml']
const builtins = ['plan', 'ask_user', 'subagent_fork', 'subagent_send', 'subagent_receive']
const fullPath = /^(?:[a-z]:[\\/]|\\\\[^\\]+\\[^\\]+|\/\/[^/]+\/[^/]+)/i
function integer(value: number, min: number, title: string) {
  if (!Number.isSafeInteger(value) || value < min || value > 2147483647)
    throw Error(title + '需要填写不小于 ' + min + ' 的整数')
}

export function readLaunch(text: string): Launcher {
  const errors: ParseError[] = []
  const data = jsonc(text, errors)
  const mgmt = data?.management
  if (errors.length || mgmt?.target?.kind !== 'local' || data.launcher !== undefined)
    throw Error('只支持 Local 托管启动配置')
  return {
    executable: mgmt.executable ?? 'simplex',
    cwd: mgmt.cwd ?? '',
    root: mgmt.root ?? '',
    threads: data.worker?.threads ?? 1,
    timeout: mgmt.timeoutMs ?? 30000,
  }
}

export function writeLaunch(text: string, form: Launcher) {
  const old = readLaunch(text)
  if (!form.executable.trim() || /[\n\r"]/.test(form.executable))
    throw Error('请填写可执行文件路径，不要带引号或命令行参数')
  if (!fullPath.test(form.cwd) || !fullPath.test(form.root))
    throw Error('工作目录与会话目录都需要使用 Windows 绝对路径')
  integer(form.threads, 1, '工作线程数')
  integer(form.timeout, 1, '管理超时')
  for (const key of Object.keys(old) as (keyof Launcher)[]) {
    if (old[key] === form[key]) continue
    const path =
      key === 'threads' ? ['worker', 'threads'] : ['management', key === 'timeout' ? 'timeoutMs' : key]
    text = applyEdits(
      text,
      modify(text, path, form[key], { formattingOptions: { tabSize: 2, insertSpaces: true } }),
    )
  }
  readLaunch(text)
  return text
}

function documentOf(text: string) {
  const doc = parseDocument(text, { intAsBigInt: true, prettyErrors: false })
  if (doc.errors.length || !isMap(doc.contents) || !isMap(doc.get('providers')))
    throw Error('无法读取模型配置。请确认配置为有效的 Worker YAML。')
  return doc
}

export function newProvider(name: string): Provider {
  return {
    name,
    plugin: 'chat-completions',
    model: '',
    url: '',
    path: '',
    auth: 'bearer',
    header: 'x-api-key',
    keyMode: 'env',
    key: 'MODEL_API_KEY',
  }
}

export function readWorker(text: string): Worker {
  const doc = documentOf(text)
  const data = doc.toJS({ maxAliasCount: 100, mapAsMap: false })
  if (
    !data.providers ||
    !Object.keys(data.providers).length ||
    (data.tools?.intrinsic && !Array.isArray(data.tools.intrinsic))
  )
    throw Error('此配置缺少可编辑的模型服务，或包含无法识别的工具格式。')
  const providers = Object.keys(data.providers).map((id): Provider => {
    const p = data.providers[id],
      ep = p.endpoint ?? {},
      auth = ep.auth ?? {}
    const ref = /^\$\{([A-Za-z_]\w*)\}$/.exec(auth.api_key ?? '')
    return {
      name: id === 'YOUR_PROVIDER' ? 'primary' : id,
      plugin: p.plugin === 'YOUR_PROVIDER_PLUGIN' ? 'chat-completions' : (p.plugin ?? id),
      model: p.model === 'YOUR_MODEL' ? '' : (p.model ?? ''),
      url: ep.base_url === 'YOUR_PROVIDER_BASE_URL' ? '' : (ep.base_url ?? ''),
      path: ep.request_path === 'YOUR_REQUEST_PATH' ? '' : (ep.request_path ?? ''),
      auth: auth.scheme ?? (auth.api_key ? 'bearer' : 'none'),
      header: auth.header_name ?? 'x-api-key',
      keyMode: ref ? 'env' : auth.api_key ? 'keep' : 'env',
      key: ref?.[1] ?? (auth.api_key ? '' : 'MODEL_API_KEY'),
    }
  })
  const list = data.hub_remote_call?.tools ?? []
  const desktop = list.some(
    (x: any) =>
      x.name === 'computer_observe' ||
      x.name === 'computer_act' ||
      (x.schema_file && !schemas.includes(x.schema_file)),
  )
    ? 'custom'
    : list.some((x: any) => x.schema_file === schemas[1])
      ? 'direct'
      : list.some((x: any) => x.schema_file === schemas[0])
        ? 'reference'
        : 'off'
  return {
    providers,
    driver: data.driver_model === 'YOUR_PROVIDER' ? 'primary' : data.driver_model,
    vision: data.modality_assist_model ?? '',
    desktop,
    tools: data.tools?.intrinsic ?? [...intrinsic],
    implicit: data.tools?.intrinsic === undefined,
    exchanges: Number(data.worker?.max_exchanges ?? 512),
    threshold: Number(data.worker?.auto_compact_threshold ?? 0),
    workspace: data.worker?.environment?.workspace ?? '',
    prompt: data.worker?.system_prompt_file ?? '',
    backend: data.persistence?.backend ?? '',
  }
}

export function writeWorker(text: string, form: Worker) {
  const doc = documentOf(text)
  const old = readWorker(text)
  const placeholder = doc.get('driver_model') === 'YOUR_PROVIDER'
  if (placeholder) {
    if (doc.hasIn(['providers', 'primary'])) throw Error('模板中的 primary 名称已被占用')
    const entry = doc.getIn(['providers', 'YOUR_PROVIDER'], true)
    doc.deleteIn(['providers', 'YOUR_PROVIDER'])
    doc.setIn(['providers', 'primary'], entry)
    doc.set('driver_model', 'primary')
  }
  const set = (path: string[], value: unknown) => {
    if (value === '' || value === undefined) {
      if (doc.hasIn(path)) doc.deleteIn(path)
    } else doc.setIn(path, Array.isArray(value) ? doc.createNode(value) : value)
  }
  const ids = new Set(form.providers.map((p) => p.name))
  if (!ids.has(form.driver) || (form.vision && !ids.has(form.vision)))
    throw Error('请选择可用的主模型与视觉模型')
  if (ids.size !== form.providers.length) throw Error('服务名称不能重复')
  if (form.providers.some((p) => !p.model.trim() || !p.plugin.trim()))
    throw Error('请为每个模型服务填写模型名称和插件')
  for (const p of form.providers) {
    const prev = old.providers.find((x) => x.name === p.name)
    if (!prev && !identifier.test(p.name)) throw Error('请为新服务填写有效名称')
    const template = placeholder && p.name === 'primary'
    const prefix = ['providers', p.name],
      ep = [...prefix, 'endpoint'],
      auth = [...ep, 'auth']
    if (template || p.plugin !== prev?.plugin) set([...prefix, 'plugin'], p.plugin.trim())
    if (template || p.model !== prev?.model) set([...prefix, 'model'], p.model.trim())
    if (
      !p.url &&
      p.plugin === 'chat-completions' &&
      (template || !prev || p.plugin !== prev.plugin || prev.url)
    )
      throw Error(p.name + ' 需要填写兼容服务的 API 地址')
    if (
      prev?.keyMode === 'keep' &&
      p.keyMode === 'keep' &&
      p.auth !== 'none' &&
      (p.url !== prev.url || p.plugin !== prev.plugin)
    )
      throw Error('更改服务地址或插件时请重新指定密钥，避免把原密钥发送到其他服务')
    if (template || p.url !== prev?.url) {
      if (p.url) {
        let u: URL
        try {
          u = new URL(p.url)
        } catch {
          throw Error('请填写正确的 API 地址')
        }
        if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password || u.search || u.hash)
          throw Error('请使用不含凭据、查询参数和片段的 HTTP 或 HTTPS 地址')
      }
      set([...ep, 'base_url'], p.url.trim())
    }
    if (p.path && !p.path.startsWith('/')) throw Error('请求路径必须以 / 开头')
    if (
      template ||
      p.path !== prev?.path ||
      ((p.url !== prev?.url || p.plugin !== prev?.plugin) && !p.path)
    ) {
      const auto = p.plugin === 'chat-completions' && /\/v1\/?$/i.test(p.url) ? '/chat/completions' : ''
      set([...ep, 'request_path'], p.path || auto)
    }
    if (p.auth !== prev?.auth) set([...auth, 'scheme'], p.auth)
    if (p.auth === 'none') {
      if (prev?.auth !== 'none') {
        set([...auth, 'api_key'], '')
        set([...auth, 'header_name'], '')
      }
    } else {
      if (p.auth === 'custom_header') {
        if (!p.header.trim()) throw Error('请填写鉴权请求头名称')
        if (p.header !== prev?.header || p.auth !== prev.auth)
          set([...auth, 'header_name'], p.header.trim())
      }
      if (
        p.keyMode !== 'keep' &&
        (p.keyMode !== prev?.keyMode || p.key !== prev.key || p.auth !== prev.auth || template)
      ) {
        if (!p.key.trim()) throw Error('请填写密钥或环境变量名称')
        if (p.keyMode === 'env' && !/^[A-Za-z_]\w*$/.test(p.key))
          throw Error('只需填写环境变量名，例如 MODEL_API_KEY')
        set([...auth, 'api_key'], p.keyMode === 'env' ? '$' + '{' + p.key + '}' : p.key.trim())
      }
    }
  }
  integer(form.exchanges, 1, '交互上限')
  integer(form.threshold, 0, '自动压缩阈值')
  if (
    form.prompt &&
    (/^(?:[\\/]|[A-Za-z]:)/.test(form.prompt) || form.prompt.split(/[\\/]/).includes('..'))
  )
    throw Error('系统提示词文件需相对 Worker 安装目录，不能包含 ..')
  if (form.driver !== old.driver) set(['driver_model'], form.driver)
  if (form.vision !== old.vision) set(['modality_assist_model'], form.vision)
  if (form.exchanges !== old.exchanges) set(['worker', 'max_exchanges'], form.exchanges)
  if (form.threshold !== old.threshold) set(['worker', 'auto_compact_threshold'], form.threshold)
  if (form.workspace !== old.workspace) set(['worker', 'environment', 'workspace'], form.workspace)
  if (form.prompt !== old.prompt) set(['worker', 'system_prompt_file'], form.prompt)
  if (form.backend !== old.backend) set(['persistence', 'backend'], form.backend)
  if (form.tools.join('|') !== old.tools.join('|') || form.implicit !== old.implicit)
    set(['tools', 'intrinsic'], form.tools)
  const remote = form.tools.includes('hub_remote_call')
  if (
    remote &&
    !doc.has('hub_remote_call') &&
    (placeholder || !old.tools.includes('hub_remote_call') || form.desktop !== 'off')
  )
    set(['hub_remote_call', 'endpoint'], '{{hub.tools_endpoint}}')
  if (form.desktop === 'reference' && (!form.vision || !form.tools.includes('modality_assist')))
    throw Error('截图引用需要视觉模型和图像理解工具')
  if (form.desktop !== 'custom' && form.desktop !== 'off' && !remote)
    throw Error('桌面工具需要启用 Hub 工具')
  if (form.desktop !== old.desktop && old.desktop !== 'custom') {
    const tools = ['hub_remote_call', 'tools']
    if (!doc.hasIn(tools))
      set(
        tools,
        builtins.map((builtin) => ({ builtin })),
      )
    const list = doc.getIn(tools, true)
    if (!isSeq(list)) throw Error('Hub 工具列表格式不支持图形编辑')
    for (let i = list.items.length - 1; i >= 0; i--) {
      const item = list.items[i]
      if (isMap(item) && schemas.includes(String(item.get('schema_file')))) list.delete(i)
    }
    if (form.desktop !== 'off')
      list.add(doc.createNode({ schema_file: schemas[form.desktop === 'direct' ? 1 : 0] }))
  }
  if (form.desktop === 'direct' && (old.desktop !== 'direct' || old.driver !== form.driver))
    set(['providers', form.driver, 'endpoint', 'extras', 'multimodal_tool_results'], true)
  if (!placeholder && JSON.stringify(old) === JSON.stringify(form)) return text
  return doc.toString({ lineWidth: 0 })
}
