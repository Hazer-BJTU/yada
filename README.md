<p align="center">
  <img src="assets/yada.svg" alt="Yet Another Desktop Agent" width="774">
</p>

<p align="center">
  <a href="https://github.com/Hazer-BJTU/yada/releases"><strong>下载 Windows 版</strong></a> · <a href="README.en.md">English</a>
</p>

YADA 是连接本机 [Simplex](https://github.com/Hazer-BJTU/simplex-cpp) 的 Windows 桌面助手。悬浮对话和桌宠可以独立移动。桌宠支持自定义立绘，在思考、执行工具或等待确认时变换姿态。

- 管理本地会话、模型和工具配置，查看历史、追加任务要求并审批工具调用。会话空闲时可手动压缩上下文，查看摘要并保留输入草稿。
- 审批预览直接在原文中高亮 PowerShell 7 命令和 Git 操作，按需显示操作说明和参数详情。文本编辑支持行级和行内差异对比。提示仅依据请求文本，不改变审批规则。
- 悬浮对话支持 Markdown、代码复制和历史分页，可独立调整主题、透明度和字号。可选任务开始时自动收起，结束后展开。审批与提问使用独立窗口。
- 桌宠会随阅读、编辑、运行命令和子代理协作切换姿态，长时间思考时也会有细微变化。气泡可短暂显示思考预览和工具动作，也可仅显示任务状态。片段过滤可能遗漏敏感信息。
- 按会话选择模型服务提供的模型和思考强度，设置工具审批规则（每次询问、自动拒绝或自动批准）。更改从下一轮任务生效，运行中追加消息沿用本轮设置。
- 通过 Simplex 使用子进程、子代理和[桌面控制](https://github.com/Hazer-BJTU/simplex-cpp/blob/v1.5.3/docs/deployment/computer-use.md)，分别授权截图、鼠标和键盘。
- 支持中英文流式听写、长语音分段校正和全局快捷键。

## 下载与运行

从 [GitHub Releases](https://github.com/Hazer-BJTU/yada/releases) 下载 Windows x64 版。选 `-setup.exe` 安装，或将 `.zip` 完整解压后运行主程序，保留同目录的 `asr/` 文件夹。

默认以文字和表情显示助手状态。标准版另含鲸鱼娘的动漫立绘和 Q 版，文件名含 `no-third-party-characters` 的版本不附带角色图片。两版都支持导入单张 PNG、WebP 和 ZIP 角色包。

- 运行 YADA 需要 [Microsoft Edge WebView2 运行时](https://developer.microsoft.com/zh-cn/microsoft-edge/webview2/#download)和 [Visual C++ v14 x64 运行库](https://aka.ms/vc14/vc_redist.x64.exe)。安装版会在缺少 WebView2 时联网安装。
- 请另行安装 [Simplex Hub 和 Worker](https://github.com/Hazer-BJTU/simplex-cpp/blob/v1.5.3/docs/getting-started/installation.md#windows)（已验证 1.5.3）。Hub 需要 x64 Node.js 22.18 或更高版本。按[上游说明](https://github.com/Hazer-BJTU/simplex-cpp/blob/v1.5.3/docs/deployment/hub.md)配置模型和凭据。

YADA 默认检测 `127.0.0.1:8800`，复用已有 Hub，端口空闲时自动在后台启动本机 Hub。启用了 `panel.token` 的 Hub 需要连接时输入令牌。运行环境中的变量由 Windows 当前用户加密保存，只在 YADA 启动托管 Hub 时注入，Worker 和子进程也可能继承。修改变量后需重启托管 Hub。

## 角色包

ZIP 包含 [`character.json`](artwork/deepseek-whale/character.json) 和清单引用的 PNG 或 WebP。整包最大 32 MiB，单张最大 4 MiB、边长不超过 4096 像素。支持导入 v1 角色包和单张图片。导入相同 `id` 的角色包可更新本机角色。

v2 角色包按画风组织。每种画风的 `assets` 列出相对路径，`frames` 定义独立立绘或图集中的姿态，`bindings` 将行为绑定到姿态。只需绑定 `idle.default` 即可使用。缺少专用姿态时会复用相近姿态或默认站姿。

清单的 `credits` 可填写 `author`、`source`、`license`、`notice` 四个纯文本字段。完整声明可随包放在清单同目录的 `CREDITS.txt`。参见[鲸鱼娘角色包](artwork/deepseek-whale)。

## Sherpa-ONNX 本地听写（可选）

听写在本机 CPU 上运行。启用后模型常驻内存，空闲时线程休眠，关闭听写后释放模型。无需 Python 或显卡运行库。

下载 [Sherpa-ONNX 2.0.4 Windows x64 CPU 共享库](https://github.com/k2-fsa/sherpa-onnx/releases/download/v2.0.4/sherpa-onnx-v2.0.4-win-x64-shared-MD-Release-no-tts-lib.tar.bz2)，其中已包含 ONNX Runtime 1.28.2。将解压出的整个 `lib/` 放到主程序旁的 `asr/cpu/` 下，使 `asr/cpu/lib/` 包含 `sherpa-onnx-c-api.dll` 和 `onnxruntime.dll`。也可用 `YADA_ASR_CPU_DIR` 指定 `lib/` 的绝对路径。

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

</details>

### 模型权重

推荐 Zipformer 14M 提供中文流式预览，Silero VAD v5 负责分段，Qwen3-ASR 0.6B INT8 校正中英混说。需要中英双语预览时可选 Zipformer Small。更看重低延迟和内存占用时可用 SenseVoice INT8 校正。

各阶段的模型可独立选择，由应用按需下载并校验 SHA-256，或导入[模型清单](asr/models.json)中的原始文件。模型保存在应用旁的 `models/asr/`，不可写时使用当前用户的数据目录。可用 `YADA_ASR_HOME` 自定义位置。升级后仍可使用原有的 `sherpa-v1/` 模型。

## 许可证

YADA 的源代码和文档采用 [MIT 许可证](LICENSE)。应用图标改绘自 [Simplex 标志](https://github.com/Hazer-BJTU/simplex-cpp/blob/v1.5.3/assets/simplex-logo-v4.svg)，保留[原 MIT 许可](src-tauri/icons/LICENSE.txt)。

标准版中的[鲸鱼娘立绘](artwork/deepseek-whale/CREDITS.txt)由 AI 改绘，单独采用 [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) 授权，仅限非商业使用。分享时须署名，分享改编作品时还须采用相同许可。`no-third-party-characters` 版不含这些立绘。
