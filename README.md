# YADA · Yet Another Desktop Agent

A lightweight Windows desktop client for [Simplex Hub](https://github.com/Hazer-BJTU/simplex-cpp), built with Tauri 2, React and TypeScript.

YADA 是一个中文桌面客户端，支持悬浮对话、图形化配置和本地会话管理。Hub 和 Worker 由用户独立安装和运行，负责模型调用、工具执行与历史存储。

## 使用

1. 按[上游安装说明](https://github.com/Hazer-BJTU/simplex-cpp#run-your-first-session)准备匹配的 Hub 与 Worker，启动本机 Hub。
2. 在 YADA 输入本机端口（默认 `8800`）和可选面板令牌。
3. 在「模型与工具」新建配置，填写模型及鉴权信息。推荐引用 Hub 进程可用的环境变量。直接填写密钥会将明文写入 Hub 管理的配置与会话快照。
4. 在「本地启动」选择 `simplex.exe`、工作目录和独立的会话存储目录。校验并保存后，选择两份配置新建会话。

仅支持 Local 托管启动。已绑定会话沿用创建时的快照。YADA 可启停本次连接中创建的会话，其他会话请先在 Hub 启动。工具审批和提问仍在 Hub 面板处理。断开 YADA 不会停止 Hub 或 Worker。

## 助手形象

在连接页点「切换形象」，或在连接后点右上角的图片按钮。两位角色都提供 Q 版和动漫立绘，应用后会在本机记住选择。默认版首次启动显示 Q 版鲸鱼娘。

- [DeepSeek 鲸鱼娘](artwork/deepseek-whale/CREDITS.txt) 由 AI 根据[上善无形的原设](https://www.bilibili.com/opus/1231977657712771073)和 [ZipZipPipe 的二次设计](https://www.bilibili.com/opus/1231980045693616162)改绘。两张图按 [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/deed.zh-hans) 分享，仅限非商业用途。再分发时请保留署名、来源、许可和修改说明，改编后公开分享须采用相同许可。
- [小熊猫档案员](artwork/red-panda/CREDITS.txt)由 AI 根据独立设定生成。两组图片的[生成提示词](artwork/PROMPTS.md)均已公开。

<details>
<summary>预览四张透明立绘</summary>

| 画风 | DeepSeek 鲸鱼娘 | 小熊猫档案员 |
| --- | :---: | :---: |
| Q 版 | <img src="artwork/deepseek-whale/chibi.png" alt="Q 版鲸鱼娘" height="160"> | <img src="artwork/red-panda/chibi.png" alt="Q 版小熊猫档案员" height="160"> |
| 动漫立绘 | <img src="artwork/deepseek-whale/anime.png" alt="鲸鱼娘立绘" height="200"> | <img src="artwork/red-panda/anime.png" alt="小熊猫档案员立绘" height="200"> |

</details>

## 开发

Windows x64 需要 [Tauri 开发环境](https://v2.tauri.app/start/prerequisites/)、稳定版 Rust MSVC 工具链和 Node.js 24。使用系统 WebView2。

```powershell
npm ci
npm run dev
```

运行 `npm test` 和 `cargo test --manifest-path src-tauri/Cargo.toml` 检查素材、配置编辑与协议约束。

| 命令 | 内置形象 | 输出到 `src-tauri/target/release/` |
| --- | --- | --- |
| `npm run build` | 鲸鱼娘、小熊猫 | `yada.exe` |
| `npm run build:no-whale` | 仅小熊猫 | `yada-no-whale.exe` |

两种构建共用 Cargo 输出目录。如需同时保留两个文件，请先构建仅含小熊猫的版本，再构建默认版。排除鲸鱼娘只改变内置素材，其他许可条件不变。

客户端使用 [Hub Panel v1](https://github.com/Hazer-BJTU/simplex-cpp/blob/main/docs/hub/hub-protocol.md)，连接时检查协议与功能声明。更新上游后，建议用测试会话验证启动、消息收发和历史恢复。
