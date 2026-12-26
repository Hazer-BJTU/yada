# YADA · Yet Another Desktop Agent

Windows x64 桌面助手，基于 Tauri 2、React 和系统 WebView2。只对接 [Simplex](https://github.com/Hazer-BJTU/simplex-cpp/releases/tag/v1.5.3)。模型调用、历史存储、工具、子进程、子代理和桌面能力由本机 Hub 与 Worker 提供。仅支持 Local 托管启动。

## 开始使用

Windows 需要 WebView2 和 [Visual C++ v14 x64 运行库](https://learn.microsoft.com/cpp/windows/latest-supported-vc-redist)。交互式终端的 ConPTY 依赖见[上游发布说明](https://github.com/Hazer-BJTU/simplex-cpp/releases/tag/v1.5.3)。

1. 完整包包含 Node、Hub、Worker 和 Windows 桌面模块。运行安装程序，或将 ZIP 整体解压到固定目录。打开应用后点「启动内置 Hub」。轻量版和开发模式可以连接已启动的本机 Hub，填写端口和可选面板令牌即可。
2. 在「本地启动」新建配置。完整包会预填程序路径和独立存储目录。外部运行时请选择 `simplex.exe`、已有工作目录和会话存储根目录。
3. 在「模型与工具」新建配置并填写模型与接口。推荐引用 Hub 可用的环境变量。使用内置 Hub 时，在启动应用前设置变量。直接填写密钥会将其写入 Hub 的配置和会话快照。
4. 点「新建会话」选择两份配置。创建后自动在助手旁展开对话。主面板负责配置、会话启停、桌面权限和进程日志。创建时可以展开「桌面权限」选择授权范围。
5. 进「调整模型与工具」选择配置或修改模型、接口和工具。修改后另存为独立配置。尚未分配的会话可以直接更新。Simplex 1.5.3 会锁定已分配的托管快照，这时点「创建并切换」启动新会话。原会话及其历史保留，新会话不继承桌面权限。可以选择将最近六条可见对话复制到新草稿，每条最多 4000 字符，确认后再发送。

内置 Hub 在本机随机端口运行，使用临时令牌，数据位于 `%LOCALAPPDATA%\io.github.hazer-bjtu.yada\simplex`。断开连接保留进程，退出应用会结束内置 Hub。外部 Hub 始终独立运行。桌面观察、鼠标和键盘按会话授权，默认不授予。授权后截图可能发送给模型，输入可能影响前台窗口。请在可信环境使用。

## 桌面操作

- 人物和对话是两个独立窗口。拖动人物移动角色，拖动对话顶部空白处移动会话窗口。第一次打开时对话出现在人物旁边，此后分别记住位置。需要找回窗口时，点「桌面偏好 → 重置位置 → 保存偏好」。
- 在主面板选择会话并点「打开对话」，或用人物上方的消息按钮、双击人物、`Ctrl+Alt+Space` 和托盘菜单切换对话。关闭对话只会收起对话，隐藏人物仍可继续聊天。
- 消息、历史、工具审批、提问和语音输入都在悬浮窗中。顶部可切换会话，点「任务详情」查看工具、计划和子代理。`Enter` 提交，`Shift+Enter` 换行，`Esc` 收起。切换会话或收起时分别保留各会话的草稿，退出应用后清除。
- 追加的消息在当前步骤结束后合入同一任务。可以取消整轮，未确认的输入不会自动重发。
- 「桌面偏好」可分别调节助手大小（50%–300%）、对话宽度（340–800）和高度（360–960），保存后生效。尺寸按 Windows 显示缩放换算，超出可用工作区时会自动适配。展开的对话在发送、审批和执行任务时保持可见，可能出现在截图中。自动避让只在调用截图或键鼠工具时隐藏人物，对话不受影响。
- 通过「桌面权限」调整截图、鼠标和键盘。Hub 须允许会话授权，模型配置须支持对应的桌面工具。空闲时点「保存并重启」会等待当前 Worker 停止，保存权限并重新启动。无法验证启动目标的外部会话需要从 Hub 手动重启。
- 听写结束后默认只发送本次语音，保留原草稿。当前任务支持追加时可继续补充要求。目标任务变化或不能发送时仅写入草稿。可在偏好中关闭直发。
- 启用语音后，按 `Ctrl+Alt+V` 开始或结束录音，或按住 `Ctrl+Alt+R` 说话、松开提交。录音中按 `Esc` 取消，切换会话或收起对话也会取消听写。「桌面偏好 → 全局快捷键」可自定义这些组合，以及取消听写、打开主面板的按键。键盘提交也可改成 `Ctrl+Enter`。

### 本地流式听写

语音默认关闭。在「桌面偏好 → 语音输入」选择「本地 Sherpa-ONNX · 流式」，点「下载模型」（约 622 MB，安装后约 355 MB），保存即可。程序启用时预热并常驻，按键录音时才使用麦克风。关闭语音或切换识别方式会释放进程。识别期间音频只在本机内存中处理，发送给会话的是文字。

- [Zipformer Small 中英双语](https://k2-fsa.github.io/sherpa/onnx/pretrained_models/online-transducer/zipformer-transducer-models.html) 边说边显示，Silero VAD 按停顿分段，[SenseVoice Small INT8](https://k2-fsa.github.io/sherpa/onnx/sense-voice/pretrained.html) 在 CPU 上逐段校正并加标点。支持长时间听写，停顿不会提交，松键或停止时统一发送。
- 可选「下载 CUDA」（约 1.45 GB，需支持 CUDA 13 的 NVIDIA 驱动）。自动模式优先使用显卡做实时预览。预热和录音结束时检查识别进程的专用显存，预留余量后超过 500 MB 预算或无法确认 GPU 可用时回退至 CPU。首次预热可能需要数十秒，显存预算不限制瞬时峰值。
- 下载自 Sherpa-ONNX 官方发布和 NVIDIA 的 PyPI 包，按 [清单](asr/assets.json) 校验 SHA-256。离线安装时将对应组的原始文件按原名放入 `%LOCALAPPDATA%\io.github.hazer-bjtu.yada\speech\downloads`，再点下载。重分发前请核对各模型及依赖许可。
- 仍可选本机 [whisper.cpp](https://github.com/ggml-org/whisper.cpp) 的 `whisper-cli.exe` 和模型，或支持 multipart WAV 的 `/v1/audio/transcriptions` 接口。两者单次限 90 秒。接口模式会上传录音，仅支持 HTTPS 或本机 HTTP，密钥只保留在内存中。

## 助手形象

- 「助手形象 → 本机图片」可导入每张不超过 4 MiB 的 PNG / WebP。只需一张站姿图，其余姿态可选。自定义图片保存在本机 WebView2 数据库中。

人物使用 Windows 原生逐像素透明窗口，首次启动在屏幕右下角显示 Q 版形象。鼠标悬停时可以开关对话、打开主面板、手动更换待机姿态或隐藏人物。托盘可以恢复人物或单独开启人物鼠标穿透。收起主面板到托盘后，人物和对话仍可使用。退出应用时所有窗口一起关闭。

在连接页点「切换形象」，或在连接后点右上角的图片按钮。可以预览七种姿态、切换角色和画风、开关人物窗口与随机待机。点击「应用形象」后设置保存在本机。预览不会更改正在运行的任务。

待机时会在自然站立、闭眼微笑、整理头发之间随机切换。助手跟随当前会话显示思考、执行工具、等待确认或回答等状态，任务结束后短暂显示结果再回到待机。执行工具时，助手会轻轻抱臂，视线朝向所在屏幕的中央。

- 默认形象与应用图标 · AI 生成
- [DeepSeek 鲸鱼娘](artwork/deepseek-whale/CREDITS.txt) 由 AI 根据[上善无形的原设](https://www.bilibili.com/opus/1231977657712771073)和 [ZipZipPipe 的二次设计](https://www.bilibili.com/opus/1231980045693616162)改绘。这组立绘与姿态图按 [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/deed.zh-hans) 分享，仅限非商业用途。再分发时请保留署名、来源、许可和修改说明，改编后公开分享须采用相同许可。

<details>
<summary>立绘预览与六格姿态图</summary>

| 画风 | 默认形象 | DeepSeek 鲸鱼娘 |
| --- | :---: | :---: |
| Q 版 | <img src="artwork/default/chibi.png" alt="默认形象 Q 版" height="160"><br>[六种姿态](artwork/default/chibi-poses.png) | <img src="artwork/deepseek-whale/chibi.png" alt="Q 版鲸鱼娘" height="160"><br>[六种姿态](artwork/deepseek-whale/chibi-poses.png) |
| 动漫立绘 | <img src="artwork/default/anime.png" alt="默认形象立绘" height="200"><br>[六种姿态](artwork/default/anime-poses.png) | <img src="artwork/deepseek-whale/anime.png" alt="鲸鱼娘立绘" height="200"><br>[六种姿态](artwork/deepseek-whale/anime-poses.png) |

[素材目录与生成提示词](artwork/PROMPTS.md)

</details>

## Windows 开发与打包

使用 Node.js 24、稳定版 Rust MSVC 工具链和 [Tauri Windows 开发环境](https://v2.tauri.app/start/prerequisites/)。`npm ci` 后运行 `npm run dev`，连接自装 Hub。测试命令为 `npm test` 和 `cargo test --manifest-path src-tauri/Cargo.toml`。

| 命令 | 产物 |
| --- | --- |
| `npm run build` / `npm run build:no-whale` | `src-tauri/target/release/` 下的客户端 EXE 和 `asr/` 目录 |
| `npm run package:windows` | 含运行时和两位角色的完整包 |
| `npm run package:windows:no-whale` | 含运行时、仅默认角色的完整包 |
| `npm run package:client` | 连接外部 Hub 的轻量包 |

开发与构建自动执行 `npm run asr:prepare`，编译独立的 Rust 识别进程并准备 [Sherpa-ONNX 2.0.4](https://github.com/k2-fsa/sherpa-onnx/releases/tag/v2.0.4) CPU 运行库。请保留 EXE 旁的 `asr/` 目录及其中的许可文件。

发布命令在 `build/windows/` 生成当前用户 NSIS 安装程序、便携 ZIP 和 SHA-256 清单。可加 `-- --portable-only` 只生成 ZIP。构建时使用 Windows 自带的 curl 和 tar，首次按需下载依赖。程序使用系统 WebView2，不附带浏览器内核、转写模型、密钥或可选的 Python PTC 环境。签名和对外发布单独处理。

## 运行时升级

基线为 Simplex 1.5.3。连接时核对 [Panel v1](https://github.com/Hazer-BJTU/simplex-cpp/blob/v1.5.3/docs/hub/hub-protocol.md) 和能力声明。只有 Hub 和当前 Worker 都支持 `steer` 才启用追加。新能力按需适配，协议主版本不匹配时拒绝连接。

- `npm run test:runtime` 会准备固定版本并在临时目录运行离线测试，覆盖真实 Worker、工具审批、64 条追加和中文历史分页。可用 `npm run test:runtime -- D:\path\to\runtime` 检查同目录结构的候选版本。
- 升级内置版本时同步更新根目录的 SDK 开发依赖、`packaging/runtime/package.json` 与两份 npm 锁文件，并核对 `scripts/windows-runtime.mjs` 的官方校验值。配对版本、协议指纹、原生模块和回归测试都通过后再打包。
