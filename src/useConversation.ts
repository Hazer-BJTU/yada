import { useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { call, feed } from './api'
import type { Frame, Session, Meta } from './api'
import { Conversation, memory } from './conversation'
import type { Memory } from './conversation'

const noop = () => () => {}
const zero = () => 0

export function useConversation(meta: Meta | undefined, session: Session | undefined, limit: number) {
  const cache = useRef(new Map<string, Memory>())
  const id =
    session && meta
      ? JSON.stringify([meta.listen_port, meta.transcript_epoch, session.session_id, session.created_at])
      : ''
  const worker = session?.identity?.worker_id
  const view = useMemo(() => {
    if (!meta || !session) return undefined
    if (!cache.current.has(id))
      cache.current.set(
        id,
        memory(session.created_at && meta.listen_port && meta.transcript_epoch ? id : undefined),
      )
    return new Conversation(session, meta, cache.current.get(id)!, call)
  }, [meta, id, worker, session?.connected])
  if (view && session) view.session = session
  useSyncExternalStore(view?.subscribe ?? noop, view?.snapshot ?? zero, zero)
  useLayoutEffect(() => {
    if (view && view.historyLimit !== limit) {
      view.historyLimit = limit
      view.latest()
    }
  }, [view, limit])
  useLayoutEffect(() => {
    if (!view) return
    const listen = (e: Event) => view.receive((e as CustomEvent<Frame>).detail)
    feed.addEventListener('frame', listen)
    view.attach()
    return () => {
      feed.removeEventListener('frame', listen)
      view.detach()
    }
  }, [view])
  return view
}
