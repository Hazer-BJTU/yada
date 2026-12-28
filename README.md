<p align="center">
  <img src="assets/yada.svg" alt="YADA · Yet Another Desktop Agent" width="520">
</p>

<p align="center">
  <a href="https://github.com/Hazer-BJTU/yada/releases"><strong>下载 Windows 版</strong></a> · <a href="README.en.md">English</a>
</p>

YADA 是连接本机 [Simplex](https://github.com/Hazer-BJTU/simplex-cpp) 的 Windows 桌面助手。悬浮对话和桌宠可以独立移动。桌宠支持自定义立绘，在思考、执行工具或等待确认时变换姿态。

- 管理本地会话、模型和工具配置，查看历史、追加任务要求并审批工具调用。
- 悬浮对话支持 Markdown、代码复制和历史分页，可独立调整主题、透明度和字号。可选任务开始时自动收起，结束后展开。审批与提问使用独立窗口。
- 桌宠气泡可短暂显示模型提供的思考预览和工具动作，也可仅显示任务状态。片段过滤可能遗漏敏感信息。
- 按会话选择模型服务提供的模型和思考强度，设置工具审批规则（每次询问、自动拒绝或自动批准）。更改从下一轮任务生效，运行中追加消息沿用本轮设置。
- 通过 Simplex 使用子进程、子代理和[桌面控制](https://github.com/Hazer-BJTU/simplex-cpp/blob/v1.5.3/docs/deployment/computer-use.md)，分别授权截图、鼠标和键盘。
- 支持中英文流式听写、长语音分段校正和全局快捷键。

## 下载与运行

从 [GitHub Releases](https://github.com/Hazer-BJTU/yada/releases) 下载 Windows x64 版。选 `-setup.exe` 安装，或将 `.zip` 完整解压后运行主程序，保留同目录的 `asr/` 文件夹。

默认版包含原创角色和鲸鱼娘。只想保留原创角色时，选择文件名含 `no-third-party-characters` 的版本。两版都支持单张 PNG、WebP 和 ZIP 角色包。

- 运行 YADA 需要 [Microsoft Edge WebView2 运行时](https://developer.microsoft.com/zh-cn/microsoft-edge/webview2/#download)和 [Visual C++ v14 x64 运行库](https://aka.ms/vc14/vc_redist.x64.exe)。安装版会在缺少 WebView2 时联网安装。
- 请另行安装 [Simplex Hub 和 Worker](https://github.com/Hazer-BJTU/simplex-cpp/blob/v1.5.3/docs/getting-started/installation.md#windows)（已验证 1.5.3）。Hub 需要 x64 Node.js 22.18 或更高版本。按[上游说明](https://github.com/Hazer-BJTU/simplex-cpp/blob/v1.5.3/docs/deployment/hub.md)配置模型和凭据。

YADA 默认检测 `127.0.0.1:8800`，复用已有 Hub，端口空闲时自动在后台启动本机 Hub。启用了 `panel.token` 的 Hub 需要连接时输入令牌。运行环境中的变量由 Windows 当前用户加密保存，只在 YADA 启动托管 Hub 时注入，Worker 和子进程也可能继承。修改变量后需重启托管 Hub。

## 角色包

ZIP 包含 [`character.json`](artwork/default/character.json) 和清单引用的图片，整包最大 32 MiB，单张最大 4 MiB、边长不超过 4096 像素。每种画风只需提供 `poses.idle`，例如 `"idle": "idle.png"`。导入相同 `id` 的角色包可更新本机角色。

清单的 `credits` 可填写 `author`、`source`、`license`、`notice` 四个纯文本字段。完整声明可随包放在清单同目录的 `CREDITS.txt`。参见[鲸鱼娘角色包](artwork/deepseek-whale)。

## Sherpa-ONNX 本地听写（可选）

听写需要另行安装 Sherpa-ONNX 运行库和模型。流式识别、语音分段和校正共用一个推理设备，启用后常驻。自动模式优先使用 CUDA，启动失败时整体切换到 CPU。指定 CUDA 或 CPU 时固定使用所选后端。使用 CUDA 时推荐 SenseVoice FP32。

**不确定时选 CPU**，下载 `win-x64-shared-MD-Release-no-tts-lib` 即可。需要 NVIDIA 加速时，按推理环境中实际安装的 CUDA 运行库选择对应的 GPU 包，两种 GPU 包都需要 cuDNN 9。使用下方默认的 uv 命令时选 **CUDA 13**。

| Sherpa-ONNX 2.0.4 下载 | 自动检测目录 | 目录环境变量 | 验证情况 |
| --- | --- | --- | --- |
| [CPU](https://github.com/k2-fsa/sherpa-onnx/releases/download/v2.0.4/sherpa-onnx-v2.0.4-win-x64-shared-MD-Release-no-tts-lib.tar.bz2) | `asr/cpu/lib/` | `YADA_ASR_CPU_DIR` | 已实测 |
| [CUDA 13 + cuDNN 9](https://github.com/k2-fsa/sherpa-onnx/releases/download/v2.0.4/sherpa-onnx-v2.0.4-cuda-13.x-cudnn-9.x-onnxruntime1.28.2-win-x64-cuda.tar.bz2) | `asr/cuda/lib/` | `YADA_ASR_CUDA_DIR` | 已实测 |
| [CUDA 12.8 + cuDNN 9](https://github.com/k2-fsa/sherpa-onnx/releases/download/v2.0.4/sherpa-onnx-v2.0.4-cuda-12.x-cudnn-9.x-onnxruntime1.28.2-win-x64-cuda.tar.bz2) | `asr/cuda/lib/` | `YADA_ASR_CUDA_DIR` | 仅验证依赖解析 |

表中三个[官方发行包](https://github.com/k2-fsa/sherpa-onnx/releases/tag/v2.0.4)的 `lib/` 均包含配套的 ONNX Runtime 1.28.2。将整个 `lib/` 放到主程序旁的 `asr/cpu/` 或 `asr/cuda/` 下，或将表中的环境变量设为 `lib/` 的绝对路径。不同包的 DLL 请分目录存放。

<details>
<summary>如何看懂 Sherpa-ONNX 发行包文件名</summary>

以 `sherpa-onnx-v2.0.4-win-x64-shared-MD-Release-no-tts-lib.tar.bz2` 为例。

| 文件名片段 | 含义与选择 |
| --- | --- |
| `v2.0.4` | Sherpa-ONNX 版本。语音模型有独立的版本号。 |
| `win-x64` | 对应 YADA 的 Windows x86-64 架构。跳过 `win-x86`（32 位）和 `win-arm64`。 |
| `shared` / `static` | CPU 选 `shared`，它提供 YADA 动态加载的 DLL。`static` 供编译时链接。 |
| [`MD` / `MT`](https://learn.microsoft.com/zh-cn/cpp/build/reference/md-mt-ld-use-run-time-library) | 指 Microsoft C/C++ 运行库的链接方式。`MD` 动态链接，`MT` 静态链接。推荐已验证的 `MD`。 |
| `Release` | 日常使用选优化版 `Release`。`MinSizeRel` 优先减小体积，`RelWithDebInfo` 保留调试信息，`Debug` 用于调试。 |
| `no-tts` | 省去语音合成，保留语音识别。只做听写时选它即可。 |
| `-lib` | 仅打包库文件。省略该后缀的完整包还包含命令行工具和头文件。YADA 只用共享库，可跳过 `jni`、`.jar` 和 `.whl`。 |

**CUDA 包采用另一套命名。** 例如 `cuda-13.x-cudnn-9.x-onnxruntime1.28.2-win-x64-cuda` 标明了 CUDA、cuDNN 和配套 ONNX Runtime 的版本。文件名虽省略 `shared`，包内仍有 DLL。按 [ONNX Runtime 的兼容要求](https://onnxruntime.ai/docs/execution-providers/CUDA-ExecutionProvider.html#requirements)，表中的 `cuda-12.x` 包需要 CUDA 12.8 或更高的 12.x 版本。

解压后，`lib/` 中应有 `sherpa-onnx-c-api.dll` 和 `onnxruntime.dll`。CUDA 包还需有 `onnxruntime_providers_shared.dll` 和 `onnxruntime_providers_cuda.dll`。

</details>

### NVIDIA 加速（可选）

CPU 听写无需 Python。使用显卡时，需要兼容的 NVIDIA 驱动。确认 [uv](https://docs.astral.sh/uv/) 可用（`uv --version`）。以下 PowerShell 命令用 uv 管理 Python 和独立的 CUDA 13 环境。

```powershell
$venv = "$env:LOCALAPPDATA\YADA\envs\cuda13"
uv python install 3.12 --no-bin --no-registry
uv venv --managed-python --python 3.12 $venv
uv pip install --python "$venv\Scripts\python.exe" --only-binary :all: `
  "cuda-toolkit[cudart,cublas,cufft]==13.0.*" "nvidia-cudnn-cu13>=9.17,<10"
```

YADA 直接加载环境中的 DLL，无需激活环境或修改系统 `PATH`。自定义环境可用 `YADA_CUDA_ENV` 指向含 `pyvenv.cfg` 的目录。使用 CUDA 12.8 时，将上例的目录名换为 `cuda12`，依赖换为 `cuda-toolkit[cudart,cublas,cufft]==12.8.*` 和 `nvidia-cudnn-cu12>=9.17,<10`。环境检测可显示版本和当前推理设备。

### 模型权重

Zipformer、SenseVoice 和 Silero VAD 可分别选择版本，由应用按需下载并校验 SHA-256，也可导入[模型清单](asr/models.json)中的原始文件。各版本独立保存在应用旁的 `models/asr/`，不可写时使用当前用户的数据目录。可用 `YADA_ASR_HOME` 自定义位置。升级后仍可使用原有的 `sherpa-v1/` 模型。

应用图标改绘自 [Simplex 标志](https://github.com/Hazer-BJTU/simplex-cpp/blob/v1.5.3/assets/simplex-logo-v4.svg)（[MIT 许可](src-tauri/icons/LICENSE.txt)）。默认桌宠由 AI 生成。[鲸鱼娘素材及来源](artwork/deepseek-whale/CREDITS.txt) · CC BY-NC-SA 4.0。
