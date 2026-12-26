import { useEffect, useState } from 'react'
import { engineInfo, installSpeech, type EngineInfo, type InstallProgress } from './sherpa'

export function SpeechSettings({ device, select }: { device: string; select: (value: string) => void }) {
  const [info, setInfo] = useState<EngineInfo>()
  const [progress, report] = useState<InstallProgress>()
  const [error, fail] = useState('')
  useEffect(() => {
    let active = true
    let timer: number | undefined
    const check = async () => {
      try {
        const data = await engineInfo()
        if (!active) return
        setInfo(data)
        if (data.preparing) timer = window.setTimeout(check, 1000)
      } catch (e) {
        if (active) fail(String(e))
      }
    }
    void check()
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [])
  async function install(cuda: boolean) {
    fail('')
    report({ percent: 0, unpacking: false })
    try {
      await installSpeech(cuda, report)
      setInfo(await engineInfo())
    } catch (e) {
      fail(String(e))
    } finally {
      report(undefined)
    }
  }
  return (
    <div className="speech-settings">
      <label>
        实时识别设备
        <select value={device} onChange={(e) => select(e.target.value)}>
          <option value="auto">自动 · 优先使用 NVIDIA 显卡</option>
          <option value="cpu">仅 CPU</option>
        </select>
      </label>
      <small>
        Zipformer 实时预览中英文，停顿后用 SenseVoice 在 CPU
        上逐段校正和补标点。启用后常驻，开始录音才会使用麦克风。
      </small>
      {info && (
        <div className="row">
          <span>{info.models ? '语音模型已安装' : '本地语音模型'}</span>
          <div className="grow" />
          {!info.models && (
            <button disabled={!!progress} onClick={() => void install(false)}>
              下载模型 · 622 MB
            </button>
          )}
          {info.models && device === 'auto' && !info.cuda && (
            <button disabled={!!progress} onClick={() => void install(true)}>
              下载 CUDA · 1.45 GB
            </button>
          )}
          {info.models && device === 'auto' && info.cuda && <span>CUDA 已安装</span>}
        </div>
      )}
      {device === 'auto' && (
        <small>
          {info?.cuda
            ? '显存预算 500 MB。预热时无法确认显卡可用或用量过高会回退到 CPU。'
            : '未安装加速组件时使用 CPU。CUDA 可选，需支持 CUDA 13 的 NVIDIA 驱动。'}
        </small>
      )}
      {info?.preparing ? (
        <small>正在预热识别器…</small>
      ) : (
        info?.device && (
          <small>
            当前运行在{' '}
            {info.device === 'cuda'
              ? 'NVIDIA 显卡 · 约 ' + Math.round((info.bytes || 0) / 1e6) + ' MB 专用显存'
              : 'CPU'}
            {info.note && ' · ' + info.note}
          </small>
        )
      )}
      {progress && (
        <small role="status">
          {progress.unpacking ? '正在解压…' : '正在下载并校验…'} {progress.percent}%
        </small>
      )}
      {error && (
        <small className="error" role="alert">
          {error}
        </small>
      )}
    </div>
  )
}
