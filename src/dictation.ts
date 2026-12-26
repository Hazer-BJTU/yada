import type { Conversation } from './conversation.ts'

// The recorded command belongs only to the worker and turn the user spoke to.
export function deliverSpeech(chat: Conversation, target: string, result: string, autoSend: boolean) {
  const text = result.trim()
  if (!text) return
  const draft = chat.mem.draft
  if (autoSend && chat.target === target && chat.action !== 'blocked' && chat.submit(text, target)) {
    if (draft) chat.setDraft(draft)
    return
  }
  chat.setDraft(draft + (draft ? ' ' : '') + text)
  if (autoSend && !chat.error) chat.report('会话或任务状态已变化，语音已保留在草稿中。')
}
