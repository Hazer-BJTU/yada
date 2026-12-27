import { useEffect, useRef, useState } from 'react'
import { FolderOpen, RefreshCw, X } from 'lucide-react'
import { open } from '@tauri-apps/plugin-dialog'
import {
  engineInfo,
  installSpeech,
  cancelInstall,
  configureSpeech,
  type EngineInfo,
  type EngineStatus,
  type InstallProgress,
  type ModelInfo,
} from './sherpa'
import { languages, type Speech } from './settings'

const stages = { stream: '流式预览', sense: '分段校正', vad: '语音分段' }
const folders = {
  cpuDir: 'Sherpa-ONNX · CPU',
  cudaDir: 'Sherpa-ONNX · CUDA',
  cudaEnv: 'uv 虚拟环境',
  modelDir: '模型目录',
}
type Folder = keyof typeof folders

type Props = { voice: Speech; change: (value: Partial<Speech>) => void }

export function SpeechSettings({ voice, change }: Props) {
  return (
    <>
      <h3>语音输入</h3>
      <label className="toggle">
        启用本地听写（Sherpa-ONNX）
        <input
          type="checkbox"
          role="switch"
          checked={voice.enabled}
          onChange={(e) => change({ enabled: e.target.checked })}
        />
      </label>
      {voice.enabled && <EngineSettings voice={voice} change={change} />}
    </>
  )
}

function EngineSettings({ voice, change }: Props) {
  const options = voice.asr
  const [info, setInfo] = useState<EngineInfo>()
  const [progress, report] = useState<InstallProgress & { id: string }>()
  const [testing, test] = useState(false)
  const [result, setResult] = useState<EngineStatus>()
  const [error, fail] = useState('')
  const [revision, refresh] = useState(0)
  const transfer = useRef(false)
  const busy = !!progress || testing

  useEffect(
    () => () => {
      if (transfer.current) void cancelInstall().catch(() => {})
    },
    [],
  )
  useEffect(() => {
    let active = true
    let timer: number | undefined
    const check = async () => {
      try {
        const data = await engineInfo(options)
        if (!active) return
        setInfo(data)
        if (data.preparing) timer = window.setTimeout(check, 900)
      } catch (e) {
        if (active) fail(String(e))
      }
    }
    setResult(undefined)
    fail('')
    void check()
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [options, voice.device, voice.language, revision])
  async function install(model: ModelInfo, local: boolean) {
    try {
      const source = local
        ? await open({
            multiple: false,
            filters: [{ name: '模型原始文件', extensions: [model.kind === 'vad' ? 'onnx' : 'bz2'] }],
          })
        : null
      if (local && !source) return
      const update = (p: InstallProgress) => report({ ...p, id: model.id })
      fail('')
      transfer.current = true
      update({ percent: 0, unpacking: false })
      await installSpeech(options, model.id, source, update)
      refresh((n) => n + 1)
    } catch (e) {
      if (String(e) !== '已取消安装') fail(String(e))
    } finally {
      transfer.current = false
      report(undefined)
    }
  }
  async function probe() {
    test(true)
    setResult(undefined)
    fail('')
    try {
      const data = await configureSpeech(voice, true)
      if (data) setResult(data)
      setInfo(await engineInfo(options))
    } catch (e) {
      fail(String(e))
    } finally {
      test(false)
    }
  }
  async function selectFolder(id: Folder) {
    try {
      const path = await open({ directory: true, multiple: false, title: folders[id] })
      if (path) change({ asr: { ...options, [id]: path } })
    } catch (e) {
      fail(String(e))
    }
  }
  const status = result ?? info?.running
  const found = info?.cpu || info?.cuda
  const hint = { cpuDir: info?.cpu, cudaDir: info?.cuda, cudaEnv: info?.venv, modelDir: info?.modelDir }
  return (
    <div className="speech-settings">
      <label>
        识别语言
        <select
          value={voice.language}
          disabled={busy}
          onChange={(e) => change({ language: e.target.value })}
        >
          {Object.entries(languages).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label htmlFor="speech-device">实时识别设备</label>
      <div className="path">
        <select
          id="speech-device"
          disabled={busy}
          value={voice.device}
          onChange={(e) => change({ device: e.target.value })}
        >
          <option value="auto">自动 · 优先使用 NVIDIA 显卡</option>
          <option value="cpu">仅 CPU</option>
        </select>
        <button
          disabled={busy || !info?.ready || !found || !info?.helper || info?.preparing}
          onClick={() => void probe()}
        >
          测试推理
        </button>
      </div>
      <small role="status">
        {testing ? (
          '正在加载模型并测试推理…'
        ) : info?.preparing ? (
          '识别器预热中…'
        ) : status ? (
          <>
            {result ? '测试通过' : '正在运行'} ·{' '}
            {status.device === 'cuda' ? 'CUDA · ' + Math.round(status.bytes / 1e6) + ' MB' : 'CPU'} ·
            Sherpa {status.sherpa} · ONNX {status.onnx}
            {status.note && (
              <>
                <br />
                {status.note}
              </>
            )}
          </>
        ) : !info ? (
          '正在检测…'
        ) : !info.helper ? (
          '缺少 asr/yada-asr.exe'
        ) : !found ? (
          '请指定外部 Sherpa-ONNX 运行库目录。'
        ) : (
          '已找到 ' +
          [info.cpu && 'CPU', info.cuda && 'CUDA'].filter(Boolean).join('、') +
          ' 运行库。启用语音后会预热模型。'
        )}
      </small>
      <details className="asr-dirs">
        <summary>运行环境与目录</summary>
        <small>
          选择官方共享库的 lib 目录和包含 pyvenv.cfg 的 uv 环境。留空自动检测。仅使用可信的本机文件。
        </small>
        {(Object.keys(folders) as Folder[]).map((id) => (
          <div key={id}>
            <label htmlFor={'asr-' + id}>{folders[id]}</label>
            <div className="path">
              <input
                id={'asr-' + id}
                value={options[id]}
                placeholder={hint[id] || '自动检测'}
                title={options[id] || hint[id] || ''}
                readOnly
              />
              <button
                disabled={busy}
                aria-label={'选择' + folders[id]}
                onClick={() => void selectFolder(id)}
              >
                <FolderOpen />
              </button>
              {options[id] && (
                <button
                  className="icon"
                  disabled={busy}
                  aria-label={'重置' + folders[id]}
                  onClick={() => change({ asr: { ...options, [id]: '' } })}
                >
                  <X />
                </button>
              )}
            </div>
          </div>
        ))}
        {info?.profile && voice.device === 'auto' && <small>{info.profile}</small>}
        {info?.fallback && <small>应用目录不可写，已使用本机用户数据目录。</small>}
        {info?.cpuError && <small>{info.cpuError}</small>}
        {info?.cudaError && voice.device === 'auto' && <small>{info.cudaError}</small>}
        {info?.envError && <small className="error">{info.envError}</small>}
      </details>
      <div className="row">
        <strong>语音模型</strong>
        <div className="grow" />
        <button className="link" disabled={busy} onClick={() => refresh((n) => n + 1)}>
          <RefreshCw />
          重新检测
        </button>
      </div>
      {info &&
        (Object.keys(stages) as ModelInfo['kind'][]).map((kind) => {
          const versions = info.catalog.filter((m) => m.kind === kind)
          const version = options[kind] || versions[0].id
          const model = versions.find((m) => m.id === version)
          return (
            <div className="asr-model" key={kind}>
              <label htmlFor={'model-' + kind}>{stages[kind]}</label>
              <select
                id={'model-' + kind}
                disabled={busy}
                value={version}
                onChange={(e) => change({ asr: { ...options, [kind]: e.target.value } })}
              >
                {!model && <option value={version}>版本不可用</option>}
                {versions.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.title}
                    {v.path ? ' · 已安装' : ''}
                  </option>
                ))}
              </select>
              {model && !model.path && (
                <div className="asr-actions">
                  {progress?.id === model.id ? (
                    <>
                      <span role="status">
                        {progress.unpacking ? '正在解压…' : '正在校验或下载…'} {progress.percent}%
                      </span>
                      <button
                        className="link"
                        onClick={() => void cancelInstall().catch((e) => fail(String(e)))}
                      >
                        取消下载
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        className="link"
                        disabled={busy}
                        onClick={() => void install(model, false)}
                        title={model.url}
                      >
                        下载 · {Math.ceil(model.size / 1e6)} MB
                      </button>
                      <button
                        className="link"
                        disabled={busy}
                        onClick={() => void install(model, true)}
                        title={model.url.split('/').at(-1)}
                      >
                        导入原文件
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          )
        })}
      <small>
        模型分别安装，保存后使用所选版本。GPU 预览的显存预算为 500 MB，分段校正在 CPU 上执行。
      </small>
      <label className="toggle">
        转写完成后直接发送
        <input
          type="checkbox"
          role="switch"
          checked={voice.autoSend}
          onChange={(e) => change({ autoSend: e.target.checked })}
        />
      </label>
      <small>
        {voice.autoSend
          ? '停止听写后发送本次语音，保留已有草稿。任务进行中将追加，目标变化时转为草稿。'
          : '停止听写后将结果写入草稿。'}
        按 Esc 取消听写。
      </small>
      {error && (
        <small role="alert" className="error">
          {error}
        </small>
      )}
    </div>
  )
}
