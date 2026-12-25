# YADA · Yet Another Desktop Agent

A lightweight Windows desktop client for [Simplex Hub](https://github.com/Hazer-BJTU/simplex-cpp), built with Tauri 2, React and TypeScript.

YADA 是一个中文桌面客户端，支持悬浮对话、图形化配置和本地会话管理。Hub 和 Worker 由用户独立安装和运行，负责模型调用、工具执行与历史存储。

## 使用

1. 按[上游安装说明](https://github.com/Hazer-BJTU/simplex-cpp#run-your-first-session)准备匹配的 Hub 与 Worker，启动本机 Hub。
2. 在 YADA 输入本机端口（默认 `8800`）和可选面板令牌。
3. 在「模型与工具」新建配置，填写模型及鉴权信息。推荐引用 Hub 进程可用的环境变量。直接填写密钥会将明文写入 Hub 管理的配置与会话快照。
4. 在「本地启动」选择 `simplex.exe`、工作目录和独立的会话存储目录。校验并保存后，选择两份配置新建会话。

仅支持 Local 托管启动。已绑定会话沿用创建时的快照。YADA 可启停本次连接中创建的会话，其他会话请先在 Hub 启动。工具审批和提问仍在 Hub 面板处理。断开 YADA 不会停止 Hub 或 Worker。

## 开发

Windows x64 需要 [Tauri 开发环境](https://v2.tauri.app/start/prerequisites/)、稳定版 Rust MSVC 工具链和 Node.js 24。使用系统 WebView2。

```powershell
npm ci
npm run dev
```

运行 `npm test` 和 `cargo test --manifest-path src-tauri/Cargo.toml` 检查配置编辑与协议约束。`npm run build` 生成 `src-tauri/target/release/yada.exe`。

客户端使用 [Hub Panel v1](https://github.com/Hazer-BJTU/simplex-cpp/blob/main/docs/hub/hub-protocol.md)，连接时检查协议与功能声明。更新上游后，建议用测试会话验证启动、消息收发和历史恢复。
