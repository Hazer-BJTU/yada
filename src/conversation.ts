import type { ConfirmationPrompt, OperatorQuestion } from '@hazer-bjtu/simplex-hub/ui'
import type { Frame, Meta, Session } from './api.ts'
import { History, parts } from './history.ts'
import type { Line, Boundary } from './history.ts'
import { TurnOptions, type Choice } from './turnOptions.ts'

type Envelope = NonNullable<Frame['envelope']>
type Transport = (op: string, fields: Record<string, unknown>) => Promise<void>
type DeliveryState =
  | 'sending'
  | 'forwarded'
  | 'pending'
  | 'committed'
  | 'rejected'
  | 'cancelled'
  | 'unknown'
export const deliveryLabels: Record<DeliveryState, string> = {
  sending: '发送中',
  forwarded: '已转发',
  pending: '待合入',
  committed: '已合入本轮',
  rejected: '未接收',
  cancelled: '已取消',
  unknown: '结果待核对',
}
type Delivery = {
  request: string
  sentAt?: number
  autoApproved?: boolean
  worker: string
  run: string
  text: string
  status: DeliveryState
  reason?: string
}
type Tool = { name: string; id: string; args: unknown; result?: string }
export type Memory = {
  draft: string
  deliveries: Delivery[]
  lines: Line[]
  tools: Tool[]
  options: TurnOptions
}
export const memory = (scope?: string): Memory => ({
  draft: '',
  deliveries: [],
  lines: [],
  tools: [],
  options: new TurnOptions(scope),
})
export const outstanding = (job: Delivery) => ['sending', 'forwarded', 'pending'].includes(job.status)
const token = () => crypto.randomUUID()

function storedSummary(env: Envelope) {
  const { summary, durable, revision, removed_turns, memory_file, archive, archive_cleanup_error } =
    env.data ?? {}
  const saved =
    (typeof memory_file === 'string' && memory_file.length > 0) ||
    (archive?.restorable === true &&
      archive.session_id === env.session_id &&
      typeof archive.archive_id === 'string' &&
      archive.archive_id.length > 0 &&
      ['sqlite', 'json'].includes(archive.storage_kind))
  if (
    !saved ||
    durable !== true ||
    typeof summary !== 'string' ||
    !summary.trim() ||
    !Number.isSafeInteger(revision) ||
    revision < 0 ||
    !Number.isSafeInteger(removed_turns) ||
    removed_turns < 0
  )
    return
  return {
    run: env.run_id,
    turns: removed_turns as number,
    summary,
    cleanupFailed: !!archive_cleanup_error,
  }
}

// One owner for an active subscription, even when the settings page or floating editor is open.
export class Conversation {
  ready = false
  run = ''
  cancelling = false
  manualCompact = false
  private compactRequest = ''
  compactResult: ReturnType<typeof storedSummary>
  prompts: ConfirmationPrompt[] = []
  questions: OperatorQuestion[] = []
  plan = ''
  error = ''
  warning = ''
  private older = false
  historyLimit = 30
  private archive?: { lines: Line[]; older: boolean }
  private pages: Boundary[] = []
  private live = 0
  liveRun = ''
  runSentAt?: number
  completedRun = ''
  get pageIndex() {
    return this.pages.length
  }
  get displayed() {
    return (this.archive?.lines ?? this.mem.lines).slice(-this.historyLimit)
  }
  get hasOlder() {
    return this.archive ? this.archive.older : this.older || this.mem.lines.length > this.historyLimit
  }
  get loadingPage() {
    return !!this.history?.buf.before
  }
  get lastLive() {
    return this.live
  }
  cursor = 0
  private watchId = ''
  private optionsTimer?: number
  private history?: { id: string; buf: History; attempt: number; forward: boolean }
  private outgoing = Promise.resolve()
  private pendingAction = new Set<string>()
  private attached = false
  private version = 0
  private listeners = new Set<() => void>()
  readonly worker: string
  readonly id: string
  constructor(
    public session: Session,
    readonly meta: Meta,
    readonly mem: Memory,
    private send: Transport,
  ) {
    this.id = session.session_id
    this.live = mem.lines.reduce((n, m) => Math.max(n, m.live ?? 0), 0)
    this.worker = session.identity?.worker_id ?? ''
    this.prompts = session.confirmations ?? []
  }
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }
  snapshot = () => this.version
  notify = () => {
    this.version++
    this.listeners.forEach((f) => f())
  }
  get target() {
    return JSON.stringify([this.meta.transcript_epoch, this.id, this.worker, this.run])
  }
  get unsettled() {
    return this.mem.deliveries.filter((d) => d.status !== 'committed')
  }
  get pending() {
    return this.mem.deliveries.filter((d) => d.status === 'pending').length
  }
  get compactSupported() {
    return (
      this.session.kind !== 'headless' &&
      this.meta.capabilities.includes('context-compact') &&
      !!this.session.worker_capabilities?.includes('context-compact')
    )
  }
  get compacting() {
    return !!this.compactRequest || this.manualCompact
  }
  get canSteer() {
    return (
      !!this.run &&
      !this.cancelling &&
      !this.manualCompact &&
      this.meta.capabilities.includes('steer') &&
      !!this.session.worker_capabilities?.includes('steer')
    )
  }
  get action() {
    if (
      !this.ready ||
      !this.attached ||
      !!this.compactRequest ||
      !this.worker ||
      !this.session.connected ||
      this.session.identity?.state !== 'live'
    )
      return 'blocked'
    if (this.mem.deliveries.some((d) => !d.run && outstanding(d))) return 'blocked'
    if (!this.run && this.mem.options.waiting) return 'blocked'
    return this.run ? (this.canSteer ? 'steer' : 'blocked') : 'input'
  }
  get status() {
    if (!this.session.connected) return '已停止'
    if (!this.ready) return '正在同步…'
    if (this.cancelling) return '正在取消…'
    if (this.prompts.length) return '等待确认'
    if (this.questions.length) return '等待回答'
    if (this.compacting) return '正在压缩上下文…'
    if (this.run)
      return this.mem.tools.some((t) => t.id.startsWith(this.run + '/') && t.result === undefined)
        ? '执行中…'
        : '思考中…'
    if (this.mem.options.waiting) return '正在同步选项…'
    return this.action === 'blocked' ? '正在受理…' : ''
  }
  setDraft(text: string) {
    this.mem.draft = text
    this.notify()
  }
  report(e: unknown) {
    this.error = String(e instanceof Error ? e.message : e)
    this.notify()
  }
  clearError() {
    this.error = ''
    this.notify()
  }
  private unknown() {
    for (const job of this.mem.deliveries) if (outstanding(job)) job.status = 'unknown'
  }
  attach() {
    this.attached = true
    this.mem.options.begin(this.worker)
    if (this.session.connected && this.worker) this.watch()
  }
  detach() {
    clearTimeout(this.optionsTimer)
    this.attached = false
    this.ready = false
    this.compactRequest = ''
    this.manualCompact = false
    this.history = undefined
    this.unknown()
  }
  watch(since = 0) {
    clearTimeout(this.optionsTimer)
    this.ready = false
    this.history = undefined
    this.watchId = token()
    const request = this.watchId
    if (!since) {
      this.cursor = 0
      this.run = ''
      this.cancelling = false
      this.manualCompact = false
      this.compactRequest = ''
      this.compactResult = undefined
    }
    this.notify()
    void this.send('watch', { session: this.id, request, since }).catch((e) => {
      if (this.watchId === request) this.report(e)
    })
  }
  requestOptions(reset = false) {
    if (!this.attached || !this.ready || !this.worker || !this.session.connected) return
    clearTimeout(this.optionsTimer)
    this.mem.options.begin(this.worker, reset)
    const watch = this.watchId
    const unavailable = () => {
      if (this.attached && this.watchId === watch && this.mem.options.state === 'loading') {
        this.mem.options.state = 'failed'
        this.notify()
      }
    }
    if (typeof window !== 'undefined') this.optionsTimer = window.setTimeout(unavailable, 8000)
    void this.send('options', { session: this.id, worker: this.worker }).catch(unavailable)
    this.notify()
  }
  choose(choice: Choice) {
    if (
      !this.attached ||
      !this.ready ||
      this.session.identity?.worker_id !== this.worker ||
      !this.mem.options.choose(choice)
    )
      return false
    this.notify()
    return true
  }
  private append(row: Line) {
    if (!row.text.trim()) return
    this.mem.lines.push({ ...row, live: ++this.live })
    if (this.mem.lines.length > 100) this.mem.lines.shift()
  }
  compact(target: string) {
    if (
      target !== this.target ||
      !this.compactSupported ||
      this.action !== 'input' ||
      this.session.identity?.worker_id !== this.worker
    )
      return false
    // Reserve the input before notifying subscribers. A Hub acknowledgement
    // only means forwarded, so keep it reserved until the Worker replies.
    const request = token()
    this.compactRequest = request
    this.error = ''
    this.warning = ''
    this.notify()
    void this.send('compact', {
      session: this.id,
      worker: this.worker,
      request,
      options: this.mem.options.payload(),
    }).catch((e) => {
      if (this.compactRequest !== request) return
      this.compactRequest = ''
      this.report(e)
    })
    return true
  }
  submit(text: string, target: string) {
    if (!text.trim()) return false
    if (target !== this.target || this.action === 'blocked') {
      this.report('任务或会话状态已变化，草稿已保留。请确认后再发送。')
      return false
    }
    if (new TextEncoder().encode(text).length > 250 * 1024) {
      this.report('请将本条消息拆分为 250 KiB 以内的片段')
      return false
    }
    const run = this.run,
      request = token()
    const options = run ? undefined : this.mem.options.payload()
    const job: Delivery = {
      request,
      worker: this.worker,
      run,
      text,
      autoApproved: options?.confirmation?.mode === 'approve',
      status: 'sending',
      sentAt: performance.now(),
    }
    this.mem.deliveries.push(job)
    this.mem.draft = ''
    this.error = ''
    this.notify()
    this.outgoing = this.outgoing
      .then(() => {
        if (!this.attached || target !== this.target || this.cancelling)
          throw Error('目标任务已变化，消息未发送')
        return this.send('input', {
          session: this.id,
          worker: this.worker,
          request,
          text,
          run: run || undefined,
          ...(options && { options }),
        })
      })
      .catch((e) => {
        if (job.status === 'sending') {
          job.status = 'rejected'
          job.reason = String(e)
          this.report(e)
        }
      })
    return true
  }
  cancel() {
    if (!this.run || this.cancelling || !this.ready) return
    const run = this.run
    this.cancelling = true
    this.notify()
    void this.send('cancel', { session: this.id, worker: this.worker, run }).catch((e) => {
      if (this.run === run) {
        this.cancelling = false
        this.report(e)
      }
    })
  }
  dismiss(job: Delivery) {
    if (!outstanding(job)) {
      this.mem.deliveries = this.mem.deliveries.filter((d) => d !== job)
      this.notify()
    }
  }
  busy(id: string) {
    return this.pendingAction.has(id)
  }
  decide(item: ConfirmationPrompt, allow: boolean, child?: Session) {
    const worker = child ? child.identity?.worker_id : this.worker
    const prompts = child ? child.confirmations : this.prompts
    if (
      (child && (child.kind !== 'headless' || child.subagent?.parent !== this.id)) ||
      !prompts?.includes(item) ||
      !item.verified ||
      !worker ||
      item.worker_id !== worker ||
      item.state !== 'awaiting-decision' ||
      (allow && item.arguments_truncated)
    )
      return
    this.operation('confirm', item.confirmation_id, {
      ...(child ? { parent: this.id, session: child.session_id } : {}),
      worker,
      run: item.run_id,
      prompt: item.confirmation_id,
      request: token(),
      allow,
    })
  }
  answer(item: OperatorQuestion, value: string | number) {
    if (!this.questions.includes(item)) return
    this.operation('answer', item.question_id, {
      question: item.question_id,
      ...(typeof value === 'string' ? { text: value } : { index: value }),
    })
  }
  private operation(op: string, id: string, fields: Record<string, unknown>) {
    if (this.busy(id) || !this.attached) return
    this.pendingAction.add(id)
    this.notify()
    void this.send(op, { session: this.id, ...fields }).catch((e) => {
      this.pendingAction.delete(id)
      this.report(e)
    })
  }
  readOlder(before?: Boundary) {
    if (this.loadingPage) return
    const at = before ?? this.displayed[0]?.at
    if (
      !at ||
      !Number.isSafeInteger(at.turn) ||
      at.turn < 0 ||
      !Number.isSafeInteger(at.step) ||
      at.step < -1
    )
      return
    this.loadHistory(at)
    this.notify()
  }
  readNewer() {
    if (this.loadingPage) return
    if (this.pages.length < 2) return this.latest()
    this.loadHistory(this.pages[this.pages.length - 2], 0, true)
    this.notify()
  }
  latest() {
    this.clearPage()
    this.loadHistory()
    this.notify()
  }
  private clearPage() {
    this.archive = undefined
    this.pages = []
    if (this.loadingPage) this.history = undefined
  }
  loadHistory(before?: Boundary, attempt = 0, forward = false) {
    if (
      !this.attached ||
      !this.ready ||
      !this.meta.capabilities.includes('session-history') ||
      !this.session.worker_capabilities?.includes('session-history')
    )
      return
    if (!before && this.loadingPage) return
    this.history = { id: token(), buf: new History(this.historyLimit, before), attempt, forward }
    this.fetchPage()
  }
  private fetchPage() {
    const active = this.history
    if (!active) return
    active.id = token()
    const request = active.id
    const cursor =
      active.buf.next.cursor ??
      (this.meta.capabilities.includes('steer') && this.session.worker_capabilities?.includes('steer')
        ? { part: 0, offset: 0 }
        : undefined)
    void this.send('history', { session: this.id, request, ...active.buf.next, cursor }).catch((e) => {
      if (this.history?.id === request) {
        this.history = undefined
        this.report(e)
      }
    })
  }
  private page(env: Envelope) {
    const h = this.history
    if (!h || env.data?.request_id !== h.id || env.worker_id !== this.worker) return
    try {
      const result = h.buf.consume(env.data)
      if (result === 'more') {
        this.fetchPage()
        return
      }
      this.history = undefined
      if (result === 'restart') {
        if (h.attempt < 2) this.loadHistory(h.buf.before, h.attempt + 1, h.forward)
        else this.warning = '历史持续更新，请稍后重新同步。'
        return
      }
      const batchSize = new Map(this.mem.lines.filter((l) => l.batch).map((l) => [l.source, l.batch]))
      const lines = h.buf.lines.map((line) => ({ ...line, batch: batchSize.get(line.source) }))
      if (h.buf.before) {
        if (!lines.length) {
          if (this.archive) this.archive.older = false
          else this.older = false
          return
        }
        if (h.forward) this.pages.pop()
        else this.pages.push(h.buf.before)
        this.archive = { lines, older: h.buf.hasOlder }
        return
      }
      // Keep the React identities of newly received lines when the Worker
      // immediately replaces the tail with its authoritative history page.
      for (let i = 1; i <= lines.length; i++) {
        const live = this.mem.lines.at(-i),
          saved = lines[lines.length - i]
        if (!live || live.role !== saved.role || live.text !== saved.text) break
        saved.live = live.live
      }
      this.mem.lines = lines
      this.older = h.buf.hasOlder
      this.mem.deliveries = this.mem.deliveries.filter(
        (d) =>
          d.status !== 'committed' &&
          !(d.status === 'unknown' && this.mem.lines.some((l) => l.source === d.request)),
      )
    } catch (e) {
      this.history = undefined
      this.report(e)
    }
  }

  private receipt(env: Envelope, replay: boolean) {
    const data = env.data ?? {}
    const ids = Array.isArray(data.request_ids)
      ? (data.request_ids.filter((s: unknown) => typeof s === 'string') as string[])
      : []
    const committed: Delivery[] = []
    for (const request of new Set(ids)) {
      let job = this.mem.deliveries.find(
        (j) => j.worker === env.worker_id && j.request === request && j.run,
      )
      if (!job && data.status === 'pending' && env.run_id === this.run) {
        job = { request, worker: this.worker, run: this.run, status: 'pending', text: '' }
        this.mem.deliveries.push(job)
      }
      if (!job || job.status === 'committed' || job.status === 'cancelled' || job.status === 'rejected')
        continue
      if (
        data.status === 'rejected' &&
        job.status !== 'pending' &&
        (!env.run_id || job.run === env.run_id)
      ) {
        job.status = 'rejected'
        job.reason = data.message
        continue
      }
      if (job.run !== env.run_id) continue
      if (data.status === 'pending' && this.run === job.run) job.status = 'pending'
      if (data.status === 'cancelled') job.status = 'cancelled'
      if (data.status === 'committed') {
        job.status = 'committed'
        committed.push(job)
      }
    }
    if (data.status === 'committed' && !replay) {
      if (committed.length && committed.length === ids.length && committed.every((j) => j.text)) {
        this.append({
          role: 'user',
          source: ids[0],
          text: committed.map((j) => j.text).join('\n\n'),
          batch: ids.length,
        })
      } else if (committed.length || ids.some((id) => !this.mem.deliveries.some((d) => d.request === id)))
        this.loadHistory()
    }
  }

  private apply(env: Envelope, replay = false) {
    if (env.session_id !== this.id) return
    if (env.event === 'history') {
      this.page(env)
      return
    }
    if (env.event === 'history_error') {
      if (env.data?.request_id === this.history?.id) {
        this.history = undefined
        this.report(env.data?.message ?? '读取历史失败')
      }
      return
    }
    if (env.event === 'answer' || env.event === 'answer_error') return
    const sequence = env.hub_sequence
    if (typeof sequence === 'number') {
      if (sequence <= this.cursor) return
      if (!replay && this.ready && sequence > this.cursor + 1) {
        this.warning = '收到的事件有间断，正在重新同步。'
        this.watch(this.cursor)
        return
      }
      this.cursor = sequence
    }
    if (env.worker_id !== this.worker) return
    const data = env.data ?? {}
    if (env.event === 'options') {
      if (!replay) {
        clearTimeout(this.optionsTimer)
        this.mem.options.update(data)
      }
      return
    }
    const root = this.mem.deliveries.find(
      (j) =>
        j.worker === this.worker &&
        !j.run &&
        j.request ===
          (env.event === 'input_rejected' ? (data.request_id ?? env.request_id) : env.request_id),
    )
    if (env.event === 'steer') {
      this.receipt(env, replay)
      return
    }
    if (env.event === 'input_rejected') {
      if (this.compactRequest && this.compactRequest === (data.request_id ?? env.request_id)) {
        this.compactRequest = ''
        this.error = String(data.message || '上下文压缩请求未被接收')
      }
      if (root && root.status !== 'committed') {
        root.status = 'rejected'
        root.reason = data.message
      }
      if (!replay && data.code === 'invalid_options') {
        this.requestOptions(true)
        this.error = '运行选项已失效，已重新请求可用选项。请核对后再发送。'
      }
      return
    }
    if (env.event === 'input_admitted' || env.event === 'run_started') {
      const ownCompact = !!this.compactRequest && this.compactRequest === env.request_id
      if (ownCompact) this.compactRequest = ''
      if (this.run !== env.run_id) {
        this.run = env.run_id
        this.liveRun = ''
        this.runSentAt = undefined
        this.manualCompact = false
        this.cancelling = false
      }
      if (ownCompact || data.operation === 'compact') this.manualCompact = true
      if (!replay && root?.sentAt !== undefined) this.runSentAt = root.sentAt
      if (env.event === 'run_started' && !replay && !this.manualCompact) {
        this.liveRun = env.run_id
        // A live submission from another client has no local send timestamp.
        this.runSentAt ??= performance.now()
      }
      if (!replay && !this.loadingPage) this.history = undefined
      if (root && root.status !== 'committed') {
        root.status = 'committed'
        if (!replay) this.append({ role: 'user', text: root.text, source: root.request })
      }
      return
    }
    if (this.run && env.run_id && env.run_id !== this.run) return
    switch (env.event) {
      case 'status':
        if (data.active === true && env.run_id) this.run = env.run_id
        else if (data.active === false) {
          this.run = ''
          this.manualCompact = false
          this.cancelling = false
        }
        if (data.cancelling === true) this.cancelling = true
        break
      case 'input_committed':
        if (!root && !replay) this.loadHistory()
        break
      case 'model_response': {
        if (!replay && !this.manualCompact) {
          if (!this.loadingPage) this.history = undefined
          this.append({
            role: 'assistant',
            text: parts(data.content),
          })
        }
        break
      }
      case 'tool_calls':
        this.run = env.run_id
        for (const c of Array.isArray(data) ? data : []) {
          if (!c?.id) continue
          const id = env.run_id + '/' + c.id
          if (!this.mem.tools.some((t) => t.id === id))
            this.mem.tools.push({ id, name: String(c.name ?? '工具'), args: c.arguments })
        }
        this.mem.tools = this.mem.tools.slice(-60)
        break
      case 'tool_results':
        for (const result of Array.isArray(data) ? data : []) {
          const t = result?.invoke_return
          const prev = this.mem.tools.find((c) => c.id === env.run_id + '/' + t?.query?.id)
          if (prev) prev.result = String(t.output?.raw ?? '已返回').slice(0, 8192)
        }
        break
      case 'compact_finished': {
        const result = storedSummary(env)
        if (!result) break
        this.compactResult = result
        if (replay) break
        // Retire outstanding pages so late replies cannot restore archived turns.
        this.history = undefined
        this.clearPage()
        this.mem.lines = []
        this.older = false
        this.loadHistory()
        break
      }
      case 'run_finished': {
        const compact = this.manualCompact
        const completed =
          !replay &&
          !compact &&
          data.status === 'completed' &&
          !!env.run_id &&
          this.run === env.run_id
        if (this.compactRequest === env.request_id) this.compactRequest = ''
        this.liveRun = ''
        this.runSentAt = undefined
        this.run = ''
        this.manualCompact = false
        this.cancelling = false
        this.prompts = []
        this.questions = []
        this.pendingAction.clear()
        for (const j of this.mem.deliveries) {
          if (j.worker === this.worker && j.run === env.run_id && outstanding(j)) j.status = 'unknown'
        }
        if (!replay) {
          const task = compact ? '上下文压缩' : '本轮任务'
          this.warning =
            data.status === 'completed'
              ? ''
              : data.status === 'cancelled'
                ? '已取消' + task
                : String(data.error || task + '未完成')
          if (completed) {
            this.completedRun = env.run_id
            this.clearPage()
          }
          this.loadHistory()
        }
        break
      }
    }
  }

  receive = (frame: Frame) => {
    if (!this.attached) return
    if (frame.type === 'disconnected') {
      this.detach()
      this.notify()
      return
    }
    const target =
      typeof frame.session === 'object'
        ? frame.session?.session_id
        : (frame.session ?? frame.request?.session)
    if (target !== this.id) return
    if (frame.type === 'subscribed' && typeof frame.session === 'object') {
      if (frame.request_id && frame.request_id !== this.watchId) return
      if (
        frame.transcript_epoch &&
        this.meta.transcript_epoch &&
        frame.transcript_epoch !== this.meta.transcript_epoch
      ) {
        this.detach()
        this.report('Hub 已重启，请重新连接。')
        return
      }
      if (frame.session.identity?.worker_id !== this.worker) {
        this.detach()
        this.notify()
        return
      }
      for (const env of frame.transcript ?? []) this.apply(env, true)
      this.prompts = frame.session.confirmations ?? []
      this.questions = frame.questions ?? []
      this.plan = frame.plan?.markdown ?? ''
      if (!frame.replay_more) {
        this.ready = true
        this.cursor = Math.max(this.cursor, frame.latest ?? 0)
        this.warning = ''
        this.requestOptions()
        this.loadHistory()
      }
    } else if (frame.type === 'event' && frame.envelope) {
      if (this.ready) this.apply(frame.envelope)
    } else if (frame.type === 'connection' && frame.connected === false) {
      this.detach()
    } else if (frame.type === 'confirmation' && frame.confirmation?.worker_id === this.worker) {
      const p = frame.confirmation
      this.prompts = this.prompts.filter((old) => old.confirmation_id !== p.confirmation_id)
      if (frame.open) this.prompts.push(p)
      else this.pendingAction.delete(p.confirmation_id)
    } else if (frame.type === 'questions') {
      this.questions = frame.questions ?? []
    } else if (frame.type === 'plan') {
      this.plan = frame.plan?.markdown ?? ''
    } else if (frame.type === 'accepted' || frame.type === 'error') {
      if (frame.request?.operation === 'options') {
        if (frame.type === 'error' && this.mem.options.state === 'loading') {
          clearTimeout(this.optionsTimer)
          this.mem.options.state = 'failed'
          this.notify()
        }
        return
      }
      const id = frame.request_id ?? frame.request?.request_id
      const job = this.mem.deliveries.find((j) => j.request === id && j.worker === this.worker)
      if (job && ['sending', 'forwarded'].includes(job.status)) {
        if (frame.type === 'accepted') job.status = 'forwarded'
        else {
          job.status = 'rejected'
          job.reason = frame.message
        }
      }
      if (frame.type === 'error') {
        if (id === this.compactRequest) this.compactRequest = ''
        if (frame.request?.operation === 'cancel') this.cancelling = false
        if (id === this.history?.id) this.history = undefined
        this.pendingAction.delete(
          frame.confirmation_id ??
            frame.question_id ??
            frame.request?.question_id ??
            frame.request?.confirmation_id ??
            '',
        )
        this.error = frame.message || frame.error || 'Hub 拒绝操作'
      }
    }
    this.notify()
  }
}
