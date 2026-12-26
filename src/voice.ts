import { useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import type { Conversation } from './conversation'
import { deliverSpeech } from './dictation'

export const speechDefaults = {
  mode: 'off',
  autoSend: true,
  language: 'auto',
  executable: '',
  modelPath: '',
  endpoint: '',
  model: 'whisper-1',
  key: '',
}
export type Speech = typeof speechDefaults
export type Dictation = {
  stage: 'idle' | 'requesting' | 'recording' | 'transcribing'
  toggle: (chat: Conversation, hold?: boolean) => void
  release: () => void
  cancel: () => void
}

type Recording = { target: string; hold: boolean; recorder?: MediaRecorder; timer?: number }

async function wave(blob: Blob) {
  const decoder = new OfflineAudioContext(1, 1, 16000)
  const samples = await decoder.decodeAudioData(await blob.arrayBuffer())
  const count = Math.min(samples.length, 16000 * 95)
  const bytes = new Uint8Array(44 + count * 2)
  const view = new DataView(bytes.buffer)
  const ascii = (at: number, text: string) => bytes.set(new TextEncoder().encode(text), at)
  ascii(0, 'RIFF')
  view.setUint32(4, bytes.length - 8, true)
  ascii(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, 16000, true)
  view.setUint32(28, 32000, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  ascii(36, 'data')
  view.setUint32(40, count * 2, true)
  const pcm = samples.getChannelData(0)
  for (let i = 0; i < count; i++)
    view.setInt16(44 + 2 * i, Math.round(Math.max(-1, Math.min(1, pcm[i])) * 32767), true)
  let text = ''
  for (let i = 0; i < bytes.length; i += 16384)
    text += String.fromCharCode(...bytes.subarray(i, i + 16384))
  return btoa(text)
}

export function useVoice(
  view: Conversation | undefined,
  options: Speech,
  settings: () => void,
  fail: (error: string) => void,
): Dictation {
  const [stage, setStage] = useState<Dictation['stage']>('idle')
  const active = useRef<Recording | null>(null)
  function cancel() {
    const job = active.current
    active.current = null
    clearTimeout(job?.timer)
    if (job?.recorder) {
      if (job.recorder.state === 'recording') job.recorder.stop()
      job.recorder.stream.getTracks().forEach((track) => track.stop())
    }
    setStage('idle')
  }
  useEffect(() => cancel, [view])
  function release() {
    const job = active.current
    if (!job?.hold) return
    if (!job.recorder) cancel()
    else if (job.recorder.state === 'recording') job.recorder.stop()
  }
  async function toggle(chat: Conversation, hold = false) {
    if (options.mode === 'off') {
      settings()
      return
    }
    if (active.current) {
      if (!hold && active.current.recorder?.state === 'recording') active.current.recorder.stop()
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
      const recorder = new MediaRecorder(stream)
      job.recorder = recorder
      const chunks: Blob[] = []
      recorder.ondataavailable = (e) => {
        if (e.data.size) chunks.push(e.data)
      }
      recorder.onerror = () => {
        if (active.current === job) {
          cancel()
          fail('无法录音，请检查麦克风权限')
        }
      }
      recorder.onstop = async () => {
        clearTimeout(job.timer)
        recorder.stream.getTracks().forEach((t) => t.stop())
        if (active.current !== job) return
        setStage('transcribing')
        try {
          const audio = await wave(new Blob(chunks, { type: recorder.mimeType }))
          if (active.current !== job) return
          const result = await invoke<string>('transcribe', { options, audio })
          if (active.current === job) deliverSpeech(chat, job.target, result, options.autoSend)
        } catch (e) {
          if (active.current === job) fail('转写失败。' + String(e))
        } finally {
          if (active.current === job) {
            active.current = null
            setStage('idle')
          }
        }
      }
      recorder.start()
      setStage('recording')
      job.timer = window.setTimeout(() => {
        if (recorder.state === 'recording') recorder.stop()
      }, 90000)
    } catch {
      stream?.getTracks().forEach((t) => t.stop())
      if (active.current === job) {
        cancel()
        fail('无法访问麦克风，请检查 Windows 录音权限和 WebView2 设备。')
      }
    }
  }
  return { stage, toggle, release, cancel }
}
