import { Channel, invoke } from '@tauri-apps/api/core'
import { Transcript, type Segment } from './transcript'
import type { Speech } from './settings'

type AsrOptions = Speech['asr']
export type ModelInfo = {
  id: string
  kind: 'stream' | 'sense' | 'vad'
  title: string
  size: number
  url: string
  path?: string
}
export type EngineStatus = {
  device: 'cpu' | 'cuda'
  bytes: number
  note: string
  sherpa: string
  onnx: string
}
export type EngineInfo = {
  helper: boolean
  ready: boolean
  catalog: ModelInfo[]
  modelDir: string
  fallback: boolean
  cpu?: string
  cuda?: string
  venv?: string
  profile?: string
  cpuError?: string
  cudaError?: string
  envError?: string
  preparing: boolean
  running?: EngineStatus
}
export const engineInfo = (options: AsrOptions) => invoke<EngineInfo>('asr_info', { options })
export async function validateSpeech(voice: Speech) {
  if (!voice.enabled) return
  const info = await engineInfo(voice.asr)
  if (!info.helper) throw Error('缺少 asr/yada-asr.exe')
  if (!info.cpu && !info.cuda) throw Error('请先指定 Sherpa-ONNX 运行库目录')
  if (voice.device === 'cpu' && voice.asr.cpuDir && !info.cpu) throw Error(info.cpuError)
  if (voice.device === 'auto' && voice.asr.cudaDir && !info.cuda) throw Error(info.cudaError)
  if (voice.device === 'auto' && voice.asr.cudaEnv && info.envError) throw Error(info.envError)
  if (!info.ready) throw Error('请先下载或导入选中的三个模型')
}
export function configureSpeech(options: Speech, probe = false) {
  return invoke<EngineStatus | null>('asr_configure', {
    mode: options.enabled ? options.device : 'off',
    language: options.language,
    options: options.asr,
    probe,
  })
}
export type InstallProgress = { percent: number; unpacking: boolean }
export function installSpeech(
  options: AsrOptions,
  id: string,
  source: string | null,
  update: (value: InstallProgress) => void,
) {
  const progress = new Channel<InstallProgress>()
  progress.onmessage = update
  return invoke<void>('asr_install', { options, id, source, progress })
}
export const cancelInstall = () => invoke<void>('asr_cancel_install')

type Recognition = Segment | { kind: 'done'; reconfigure?: boolean } | { kind: 'error'; text: string }
export type Capture = { finish: () => void; cancel: () => void }

export function streamSpeech(
  media: MediaStream,
  options: Speech,
  preview: (text: string) => void,
  stopped: () => void,
  complete: (text: string) => void,
  fail: (message: string) => void,
): Capture {
  const id = crypto.randomUUID()
  const transcript = new Transcript()
  const events = new Channel<Recognition>()
  const context = new AudioContext({ sampleRate: 16000 })
  const source = context.createMediaStreamSource(media)
  let node: AudioWorkletNode | undefined
  let active = true
  let finishing = false
  let started = false
  let pending = 0
  let timer: number | undefined
  const warming = window.setTimeout(() => {
    if (active && !started) preview('正在预热识别器，已采集的语音将自动处理…')
  }, 550)
  const input = (op: string, data?: string) => invoke<void>('asr_input', { id, op, data })
  function closeMic() {
    media.getTracks().forEach((track) => track.stop())
    if (context.state === 'closed') return
    source.disconnect()
    node?.disconnect()
    node?.port.close()
    void context.close()
  }
  function cancel() {
    if (!active) return
    active = false
    clearTimeout(warming)
    clearTimeout(timer)
    closeMic()
    if (started) void input('cancel').catch(() => {})
  }
  function error(cause: unknown) {
    if (!active) return
    cancel()
    fail('本地识别失败。' + String(cause))
  }
  events.onmessage = (event) => {
    if (!active) return
    if (event.kind === 'error') return error(event.text)
    if (event.kind === 'done') {
      active = false
      clearTimeout(timer)
      closeMic()
      if (event.reconfigure) void configureSpeech(options).catch(() => {})
      const text = transcript.result()
      if (!text) fail('未识别到语音')
      else complete(text)
      return
    }
    transcript.update(event)
    preview(transcript.preview())
  }

  // Start capture immediately, even during CUDA cold start. Serialize writes
  // so the end fence cannot overtake the last (possibly short) PCM frame.
  let tail = configureSpeech(options)
    .then(async () => {
      if (!active) return
      await invoke('asr_start', { id, events })
      started = true
      clearTimeout(warming)
      if (active) preview('')
      else await input('cancel')
    })
    .catch(error)
  function enqueue(frame: Int16Array | null) {
    if (!active) return
    if (++pending > 950) return error('识别进程长时间没有响应')
    if (frame === null) {
      closeMic()
      clearTimeout(timer)
    }
    tail = tail
      .then(async () => {
        pending--
        if (!active) return
        if (frame) await input('audio', btoa(String.fromCharCode(...new Uint8Array(frame.buffer))))
        else {
          timer = window.setTimeout(() => error('等待最后一句超时'), 30000)
          await input('finish')
        }
      })
      .catch(error)
  }
  function finish() {
    if (!active || finishing) return
    finishing = true
    stopped()
    timer = window.setTimeout(() => error('无法结束录音'), 3000)
    node?.port.postMessage('finish')
  }
  for (const track of media.getAudioTracks()) track.onended = () => error('麦克风已断开')
  void (async () => {
    if (context.sampleRate !== 16000 || !context.audioWorklet) throw Error('当前 WebView2 不支持实时采集')
    await context.audioWorklet.addModule('/speech-worklet.js')
    if (!active) return
    node = new AudioWorkletNode(context, 'speech-capture', {
      channelCount: 1,
      channelCountMode: 'explicit',
      numberOfOutputs: 1,
      outputChannelCount: [1],
    })
    node.onprocessorerror = () => error('音频采集意外终止')
    node.port.onmessage = (e: MessageEvent<Int16Array | null>) => enqueue(e.data)
    source.connect(node).connect(context.destination)
    await context.resume()
    if (finishing) node.port.postMessage('finish')
  })().catch(error)
  return { finish, cancel }
}
