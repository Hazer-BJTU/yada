# YADA · Yet Another Desktop Agent

简体中文 · [English](README.en.md)

YADA 是连接本机 [Simplex](https://github.com/Hazer-BJTU/simplex-cpp) 的 Windows 桌面助手。悬浮对话和桌宠可以独立移动。桌宠支持自定义立绘，在思考、执行工具或等待确认时变换姿态。

- 管理本地会话、模型和工具配置，查看历史、追加任务要求并审批工具调用。
- 通过 Simplex 使用子进程、子代理和[桌面控制](https://github.com/Hazer-BJTU/simplex-cpp/blob/v1.5.3/docs/deployment/computer-use.md)，分别授权截图、鼠标和键盘。
- 支持中英文流式听写、长语音分段校正和全局快捷键。

## 安装与配置

需要 Windows x64、WebView2、Visual C++ v14 x64 运行库，以及独立安装的 [Simplex Hub 和 Worker](https://github.com/Hazer-BJTU/simplex-cpp/blob/v1.5.3/docs/getting-started/installation.md#windows)（已验证 1.5.3）。按[上游说明](https://github.com/Hazer-BJTU/simplex-cpp/blob/v1.5.3/docs/deployment/hub.md)配置模型和凭据，运行 `simplex-hub.cmd`。准备好 [Tauri 2 Windows 环境](https://v2.tauri.app/start/prerequisites/)后，在仓库根目录依次运行 `npm ci`、`npm run build`。启动 `src-tauri/target/release/yada.exe`，保留旁边的 `asr/`。默认连接 `127.0.0.1:8800`，端口和可选的 `panel.token` 与 Hub 保持一致。

## 本地听写（可选）

### Sherpa-ONNX

自行下载并解压一套 [Sherpa-ONNX Windows x64 共享库](https://github.com/k2-fsa/sherpa-onnx/releases/tag/v2.0.4)。下列包的 `lib/` 已含配套的 ONNX Runtime 1.28.2，请保留同一包内的 DLL。将解压后的 `lib/` 放在下表的应用相对目录，或指定其绝对路径。

| Sherpa-ONNX 2.0.4 下载 | 自动检测目录 | 自定义目录 | 验证情况 |
| --- | --- | --- | --- |
| [CPU](https://github.com/k2-fsa/sherpa-onnx/releases/download/v2.0.4/sherpa-onnx-v2.0.4-win-x64-shared-MD-Release-no-tts-lib.tar.bz2) | `asr/cpu/lib/` | `YADA_ASR_CPU_DIR` | 已实测 |
| [CUDA 13 + cuDNN 9](https://github.com/k2-fsa/sherpa-onnx/releases/download/v2.0.4/sherpa-onnx-v2.0.4-cuda-13.x-cudnn-9.x-onnxruntime1.28.2-win-x64-cuda.tar.bz2) | `asr/cuda/lib/` | `YADA_ASR_CUDA_DIR` | 已实测 |
| [CUDA 12.8 + cuDNN 9](https://github.com/k2-fsa/sherpa-onnx/releases/download/v2.0.4/sherpa-onnx-v2.0.4-cuda-12.x-cudnn-9.x-onnxruntime1.28.2-win-x64-cuda.tar.bz2) | `asr/cuda/lib/` | `YADA_ASR_CUDA_DIR` | 仅验证依赖解析 |

### NVIDIA 加速（可选）

CPU 听写无需 Python。使用显卡时，需要兼容的 NVIDIA 驱动。确认 [uv](https://docs.astral.sh/uv/) 可用（`uv --version`）。以下 PowerShell 命令用 uv 管理 Python 和独立的 CUDA 13 环境。

```powershell
$venv = "$env:LOCALAPPDATA\YADA\envs\cuda13"
uv python install 3.12 --no-bin --no-registry
uv venv --managed-python --python 3.12 $venv
uv pip install --python "$venv\Scripts\python.exe" --only-binary :all: `
  "cuda-toolkit[cudart,cublas,cufft]==13.0.*" "nvidia-cudnn-cu13>=9.17,<10"
```

YADA 直接加载环境中的 DLL，无需激活环境或修改系统 `PATH`。自定义环境可用 `YADA_CUDA_ENV` 指向含 `pyvenv.cfg` 的目录。使用 CUDA 12.8 时，将上例的目录名换为 `cuda12`，依赖换为 `cuda-toolkit[cudart,cublas,cufft]==12.8.*` 和 `nvidia-cudnn-cu12>=9.17,<10`。环境检测可显示版本和实际推理设备，显存预算为 500 MB。

### 模型权重

Zipformer、SenseVoice 和 Silero VAD 可分别选择版本，由应用按需下载并校验 SHA-256，也可导入[模型清单](asr/models.json)中的原始文件。各版本独立保存在应用旁的 `models/asr/`，不可写时使用当前用户的数据目录。可用 `YADA_ASR_HOME` 自定义位置。升级后仍可使用原有的 `sherpa-v1/` 模型。

另支持本地 `whisper-cli.exe` 和兼容 `/v1/audio/transcriptions` 的转写接口。

默认形象和图标由 AI 生成。[鲸鱼娘素材及来源](artwork/deepseek-whale/CREDITS.txt) · CC BY-NC-SA 4.0。
