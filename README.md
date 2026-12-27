# YADA · Yet Another Desktop Agent

简体中文 · [English](README.en.md)

YADA 是连接本机 [Simplex](https://github.com/Hazer-BJTU/simplex-cpp) 的 Windows 桌面助手。悬浮对话和桌宠可以独立移动。桌宠支持自定义立绘，在思考、执行工具或等待确认时变换姿态。

- 管理本地会话、模型和工具配置，查看历史、追加任务要求并审批工具调用。
- 通过 Simplex 使用子进程、子代理和[桌面控制](https://github.com/Hazer-BJTU/simplex-cpp/blob/v1.5.3/docs/deployment/computer-use.md)，分别授权截图、鼠标和键盘。
- 支持中英文流式听写、长语音分段校正和全局快捷键。

## 运行要求

- **桌面端**　Windows x64、WebView2 和 Visual C++ v14 x64 运行库。
- **Simplex**　需自行安装同版本的 Hub 和 Worker。Hub 需要 x64 Node.js 22.18 或更高版本及 npm。YADA 使用 Panel v1 和 Local 启动配置，已通过 Simplex 1.5.3 验证。

## 安装与配置

按 [Simplex Windows 安装指南](https://github.com/Hazer-BJTU/simplex-cpp/blob/v1.5.3/docs/getting-started/installation.md#windows)安装运行时，参考 [Hub 部署](https://github.com/Hazer-BJTU/simplex-cpp/blob/v1.5.3/docs/deployment/hub.md)和[配置说明](https://github.com/Hazer-BJTU/simplex-cpp/blob/v1.5.3/docs/hub/configurations.md)设置模型、凭据与本地 Worker，运行 `simplex-hub.cmd`。准备好 [Tauri 2 的 Windows 构建环境](https://v2.tauri.app/start/prerequisites/)后，在本仓库根目录依次运行 `npm ci` 和 `npm run build`。启动 `src-tauri/target/release/yada.exe`，保留同目录的 `asr/`。默认连接 `127.0.0.1:8800`，端口及可选的 `panel.token` 与 Hub 配置一致。

## 可选语音识别

本地听写使用 [Sherpa-ONNX 2.0.4](https://github.com/k2-fsa/sherpa-onnx/releases/tag/v2.0.4) 和 ONNX Runtime 1.28.2。Zipformer 实时出字，Silero VAD 分段，SenseVoice INT8 校正并补标点。CPU 运行库随客户端提供。模型按需下载，约 622 MB。NVIDIA 加速另需约 1.45 GB 组件和支持 CUDA 13 的驱动，显存预算为 500 MB，超出预算时回退到 CPU。

可在启动 YADA 前设置以下环境变量，路径均为绝对路径。

| 变量 | 用途 |
| --- | --- |
| `YADA_ASR_HOME` | 语音数据根目录，默认为 `%LOCALAPPDATA%\io.github.hazer-bjtu.yada\speech`。模型放在 `sherpa-v1/`，GPU 依赖放在 `cuda-13-sherpa-2.0.4/`。 |
| `YADA_ASR_CPU_DIR` | 自备的 CPU 运行库目录，默认使用应用旁的 `asr/`。目录中需有同版 `yada-asr.exe` 和配套的 x64 库 `sherpa-onnx-c-api.dll`、`onnxruntime.dll`、`onnxruntime_providers_shared.dll`。 |

离线安装时，将[依赖清单](asr/assets.json)中的原始文件按原名放入语音数据目录下的 `downloads/`，YADA 会优先读取并校验 SHA-256。自备模型需匹配上述模型架构，并按清单的 `dir` 和 `files` 组织文件。也可指定 `whisper-cli.exe` 与模型文件，或使用兼容 `/v1/audio/transcriptions` 的接口。

默认形象和图标由 AI 生成。[鲸鱼娘素材及来源](artwork/deepseek-whale/CREDITS.txt) · CC BY-NC-SA 4.0。
