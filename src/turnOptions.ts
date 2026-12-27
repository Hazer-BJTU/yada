import type { PayloadOptions } from '@hazer-bjtu/simplex-hub/ui'

export const approvalModes = ['ask', 'deny', 'approve'] as const
type Approval = (typeof approvalModes)[number]
export type ChoiceKey = 'model' | 'reasoning_effort' | 'approval'
export type Choice = { field: ChoiceKey; value: string }

type Selection = {
  worker: string
  approval: Approval
  model?: string
  reasoning_effort?: string
}

type Field = { values: string[]; current: string }
const empty = (): Field => ({ values: [], current: '' })
const initial = (worker: string): Selection => ({ worker, approval: 'ask' })
function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function field(group: unknown, name: string): Field {
  const { available, current } = record(group)
  const active = record(current)[name]
  const raw = Array.isArray(available)
    ? record(available.find((x) => record(x).name === name)).options
    : undefined
  const strings = Array.isArray(raw)
    ? raw.filter((v): v is string => typeof v === 'string' && !!v.trim())
    : []
  return { values: [...new Set(strings)], current: typeof active === 'string' ? active : '' }
}

// Store only explicit choices. A new worker must advertise a fresh catalog
// and cannot inherit automatic tool approvals from its predecessor.
export class TurnOptions {
  private chosen = initial('')
  private model = empty()
  private effort = empty()
  private modes: Approval[] = ['ask']
  state: 'loading' | 'ready' | 'failed' = 'loading'
  private key?: string
  constructor(scope?: string) {
    if (scope) {
      this.key = 'desktop.turn.v1.' + scope
      try {
        const value = record(JSON.parse(localStorage.getItem(this.key) ?? 'null'))
        if (typeof value.worker === 'string') {
          this.chosen = initial(value.worker)
          if (value.approval === 'deny' || value.approval === 'approve')
            this.chosen.approval = value.approval
          if (typeof value.model === 'string') this.chosen.model = value.model
          if (typeof value.reasoning_effort === 'string')
            this.chosen.reasoning_effort = value.reasoning_effort
        }
      } catch {
        /* Preferences remain in memory when storage is unavailable. */
      }
    }
  }
  private save() {
    if (!this.key) return
    try {
      if (this.chosen.approval === 'ask' && !this.chosen.model && !this.chosen.reasoning_effort)
        localStorage.removeItem(this.key)
      else localStorage.setItem(this.key, JSON.stringify(this.chosen))
    } catch {
      /* In-memory only. */
    }
  }
  begin(worker: string, reset = false) {
    if (worker && (reset || worker !== this.chosen.worker)) {
      this.chosen = initial(worker)
      this.save()
    }
    this.model = empty()
    this.effort = empty()
    this.modes = ['ask']
    this.state = 'loading'
  }
  update(data: unknown) {
    const { model, confirmation } = record(data)
    this.model = field(model, 'model')
    this.effort = field(model, 'reasoning_effort')
    const modes = field(confirmation, 'mode').values
    this.modes = approvalModes.filter((mode) => mode === 'ask' || modes.includes(mode))
    if (!this.model.values.includes(this.chosen.model ?? '')) delete this.chosen.model
    if (!this.effort.values.includes(this.chosen.reasoning_effort ?? ''))
      delete this.chosen.reasoning_effort
    if (!this.modes.includes(this.chosen.approval)) this.chosen.approval = 'ask'
    this.state = 'ready'
    this.save()
  }
  choose({ field, value }: Choice) {
    if (this.state !== 'ready') return false
    if (field === 'approval') {
      const mode = this.modes.find((m) => m === value)
      if (!mode) return false
      this.chosen.approval = mode
    } else if (field === 'model' || field === 'reasoning_effort') {
      const entry = field === 'model' ? this.model : this.effort
      if (!entry.values.includes(value)) return false
      this.chosen[field] = value
    } else return false
    this.save()
    return true
  }
  get waiting() {
    return (
      this.state === 'loading' &&
      !!(this.chosen.model || this.chosen.reasoning_effort || this.chosen.approval !== 'ask')
    )
  }
  get menu() {
    const live = this.state === 'ready'
    return {
      state: this.state,
      model: { values: this.model.values, value: live ? (this.chosen.model ?? this.model.current) : '' },
      effort: {
        values: this.effort.values,
        value: live ? (this.chosen.reasoning_effort ?? this.effort.current) : '',
      },
      modes: this.modes,
      approval: live ? this.chosen.approval : ('ask' as Approval),
    }
  }
  payload(): PayloadOptions {
    const options: PayloadOptions = { confirmation: { mode: this.menu.approval } }
    if (this.state === 'ready') {
      const { model, reasoning_effort } = this.chosen
      if (model || reasoning_effort)
        options.model = { ...(model && { model }), ...(reasoning_effort && { reasoning_effort }) }
    }
    return options
  }
}
