import type { Session } from './api.ts'
import type { Line } from './history.ts'

export type Access = { observe: boolean; mouse: boolean; keyboard: boolean }
export const noAccess: Access = { observe: false, mouse: false, keyboard: false }

export function nextName(base: string, existing: string[]) {
  for (let n = 2; ; n++) {
    const suffix = '-' + n
    const candidate = base.slice(0, 128 - suffix.length) + suffix
    if (!existing.includes(candidate)) return candidate
  }
}

// Carry only displayed text, never tool arguments, grants or credentials from settings.
export function contextDraft(lines: Line[]) {
  return lines
    .filter((l) => l.text && (l.role === 'assistant' || l.role === 'user'))
    .slice(-6)
    .map((l) => (l.role === 'assistant' ? '助手' : '用户') + '　' + l.text.slice(0, 4000))
    .join('\n\n')
}

export function transitioning(session: Session) {
  return !!(
    session.process?.process_group_cleanup_pending ||
    session.child_job_cleanup_pending ||
    ['starting', 'stopping'].includes(session.process?.state ?? '')
  )
}

type Request = <T = void>(op: string, fields: Record<string, unknown>) => Promise<T>
type Check = { observationBlocked?: string; inputBlocked?: string }
export async function changeDesktop(
  session: Session,
  access: Access & { revision: string },
  request: Request,
  safe: () => boolean,
  delay = () => new Promise<void>((resolve) => setTimeout(resolve, 180)),
) {
  const id = session.session_id
  const inspect = async () => {
    const state = await request<Session>('inspect', { session: id })
    if (
      !safe() ||
      state.session_id !== id ||
      state.created_at !== session.created_at ||
      state.computer_use?.revision !== access.revision
    )
      throw Error('会话或桌面权限已变化，请重新打开设置。')
    return state
  }
  if (access.observe) {
    const check = await request<Check>('desktopCheck', { session: id })
    if (check.observationBlocked)
      throw Error(
        '当前模型配置不能截图。请在「调整模型与工具」中检查桌面工具。' + check.observationBlocked,
      )
    if ((access.mouse || access.keyboard) && check.inputBlocked)
      throw Error('当前配置不支持键鼠输入。' + check.inputBlocked)
  }
  let state = await inspect()
  if (
    state.connected !== session.connected ||
    state.identity?.worker_id !== session.identity?.worker_id ||
    transitioning(state)
  )
    throw Error('Worker 状态发生变化，请稍后重试。')
  if (state.connected) {
    await request('stop', { session: id })
    for (let i = 0; i < 70; i++) {
      await delay()
      state = await inspect()
      if (!state.connected && !transitioning(state) && state.process?.state !== 'running') break
      if (i === 69) throw Error('等待 Worker 停止超时，尚未更改权限。')
    }
  }
  if (!safe()) throw Error('会话状态已变化，请重新打开设置。')
  await request('desktop', { session: id, ...access })
  if (session.connected && session.can_start && safe()) {
    try {
      await request('start', { session: id })
    } catch (e) {
      throw Error('权限已更新，重新启动失败。请关闭设置后手动启动。' + String(e))
    }
  }
}
