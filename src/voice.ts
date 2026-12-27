import { useEffect, useRef, useState } from 'react'
import type { Conversation } from './conversation'
import { deliverSpeech } from './dictation'
import type { Speech } from './settings'
import { configureSpeech, streamSpeech, type Capture } from './sherpa'

export type Dictation = {
  stage: 'idle' | 'requesting' | 'recording' | 'transcribing'
  preview?: string
  toggle: (chat: Conversation, hold?: boolean) => void
  release: () => void
  cancel: () => void
}

type Recording = {
  target: string
  hold: boolean
  capture?: Capture
}

export function useVoice(
  view: Conversation | undefined,
  options: Speech,
  settings: () => void,
  fail: (error: string) => void,
): Dictation {
  const [stage, setStage] = useState<Dictation['stage']>('idle')
  const [preview, setPreview] = useState('')
  const active = useRef<Recording | null>(null)
  function cancel() {
    const job = active.current
    active.current = null
    job?.capture?.cancel()
    setPreview('')
    setStage('idle')
  }
  useEffect(() => cancel, [view, options])
  useEffect(() => {
    let current = true
    void configureSpeech(options).catch((e) => {
      if (current) fail('本地语音启动失败。' + String(e))
    })
    return () => {
      current = false
    }
  }, [options])
  function finish() {
    if (active.current?.capture) active.current.capture.finish()
    else cancel()
  }
  function release() {
    if (active.current?.hold) finish()
  }
  async function toggle(chat: Conversation, hold = false) {
    if (!options.enabled) {
      settings()
      return
    }
    if (active.current) {
      if (!hold) finish()
      return
    }
    const job: Recording = { target: chat.target, hold }
    active.current = job
    setStage('requesting')
    let stream: MediaStream | undefined
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, noiseSuppression: true },
        video: false,
      })
      if (active.current !== job) {
        stream.getTracks().forEach((t) => t.stop())
        return
      }
      job.capture = streamSpeech(
        stream,
        options,
        (text) => {
          if (active.current === job) setPreview(text)
        },
        () => {
          if (active.current === job) setStage('transcribing')
        },
        (text) => {
          if (active.current !== job) return
          cancel()
          deliverSpeech(chat, job.target, text, options.autoSend)
        },
        (message) => {
          if (active.current !== job) return
          cancel()
          fail(message)
        },
      )
      setStage('recording')
    } catch {
      stream?.getTracks().forEach((t) => t.stop())
      if (active.current === job) {
        cancel()
        fail('无法访问麦克风，请检查 Windows 录音权限和 WebView2 设备。')
      }
    }
  }
  return { stage, preview, toggle, release, cancel }
}
