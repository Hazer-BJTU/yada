use futures_util::{SinkExt, StreamExt};
use reqwest::{
    Client, Method,
    header::{AUTHORIZATION, HeaderValue},
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{collections::HashMap, sync::Arc, time::Duration};
use tauri::{State, ipc::Channel};
use tokio::{
    sync::{Mutex, mpsc},
    time::timeout,
};
use tokio_tungstenite::{
    connect_async,
    tungstenite::{Message, client::IntoClientRequest},
};

type Reply = Result<Value, String>;

#[derive(Default)]
pub struct Hub(Mutex<Option<Arc<Connection>>>);

struct Connection {
    client: Client,
    base: String,
    tx: mpsc::Sender<Value>,
    paged: bool,
    steer: bool,
    compact: bool,
    proof_file: std::path::PathBuf,
    // A library name alone cannot prove the target of an old session snapshot.
    created: Mutex<HashMap<String, (String, String)>>,
}

fn name(value: &str) -> Result<&str, String> {
    if value.is_empty()
        || value.len() > 128
        || !value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return Err("名称限 1–128 个英文字母、数字、下划线或短横线".into());
    }
    Ok(value)
}

fn local(text: &str) -> bool {
    let Ok(doc) =
        serde_json::from_reader::<_, Value>(json_comments::StripComments::new(text.as_bytes()))
    else {
        return false;
    };
    doc.pointer("/management/target/kind")
        .and_then(Value::as_str)
        == Some("local")
        && doc.get("launcher").is_none()
}

fn check_local(text: &str) -> Result<(), String> {
    if !local(text) {
        return Err("仅支持 Local 托管启动配置".into());
    }
    Ok(())
}

pub(crate) fn check_protocol(meta: &Value) -> Result<(), String> {
    if meta["protocol"]["name"] != "simplex-hub-panel"
        || meta["protocol"]["version"] != 1
        || !meta["capabilities"]
            .as_array()
            .is_some_and(|xs| xs.iter().any(|v| v == "worker-events"))
    {
        return Err("Hub 面板协议不兼容，需要支持 worker-events 的 Panel v1".into());
    }
    Ok(())
}

pub(crate) fn main_only(window: &tauri::WebviewWindow) -> Result<(), String> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("请在主窗口执行操作".into())
    }
}

fn supports(value: &Value, capability: &str) -> bool {
    value
        .as_array()
        .is_some_and(|xs| xs.iter().any(|v| v == capability))
}

fn check_target(s: &Value, worker: &str, run: Option<&str>) -> Result<(), String> {
    if worker.is_empty()
        || s["connected"] != true
        || s["identity"]["worker_id"] != worker
        || s["identity"]["state"] != "live"
    {
        return Err("Worker 已断开或被替换。请核对会话后重试".into());
    }
    if let Some(id) = run
        && (id.is_empty() || s["last_run_id"] != id)
    {
        return Err("当前任务已变化，未提交。请核对会话".into());
    }
    Ok(())
}

#[derive(Clone, Copy, Default, Deserialize, serde::Serialize)]
#[serde(rename_all = "lowercase")]
enum ApprovalMode {
    #[default]
    Ask,
    Approve,
    Deny,
}

#[derive(Default, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
struct Confirmation {
    mode: ApprovalMode,
}

#[derive(Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
struct ModelSelection {
    #[serde(skip_serializing_if = "Option::is_none")]
    model: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    reasoning_effort: Option<String>,
}

#[derive(Default, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
struct TurnOptions {
    #[serde(default)]
    confirmation: Confirmation,
    #[serde(skip_serializing_if = "Option::is_none")]
    model: Option<ModelSelection>,
}

#[derive(Deserialize)]
pub struct PromptInput {
    session: String,
    worker: String,
    request: String,
    text: String,
    run: Option<String>,
    options: Option<TurnOptions>,
}

// A compact input starts a run with the current turn options and no content.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CompactInput {
    session: String,
    worker: String,
    request: String,
    options: TurnOptions,
}

impl CompactInput {
    fn submission(&self, session: &Value, supported: bool) -> Reply {
        check_target(session, &self.worker, None)?;
        if !supported || !supports(&session["worker_capabilities"], "context-compact") {
            return Err("当前 Hub 或 Worker 不支持上下文压缩".into());
        }
        checked_input(json!({
            "v": 1, "type": "input", "operation": "compact",
            "session": self.session, "request_id": name(&self.request)?, "options": self.options
        }))
    }
}

// Hub acceptance only confirms forwarding. The Worker settles the request in a separate event.
fn submission(s: &Value, input: &PromptInput, steer: bool) -> Reply {
    let PromptInput {
        session,
        worker,
        request,
        text,
        run,
        options,
    } = input;
    check_target(s, worker, run.as_deref())?;
    if text.trim().is_empty() || text.len() > 250 * 1024 {
        return Err("消息不能为空，且不能超过 250 KiB".into());
    }
    let mut msg = json!({"v":1,"type":"input","session":session,"request_id":name(request)?,
        "content":[{"type":"text","modality":"text","raw":text}]});
    if let Some(run) = run {
        if !steer || !supports(&s["worker_capabilities"], "steer") {
            return Err("当前 Hub 或 Worker 不支持运行中追加".into());
        }
        msg["type"] = json!("signal");
        msg["operation"] = json!("steer");
        msg["run_id"] = json!(run);
    } else {
        // Only an input starting a new run may carry model or tool authority.
        msg["options"] = options
            .as_ref()
            .map_or_else(|| json!(TurnOptions::default()), |o| json!(o));
    }
    checked_input(msg)
}

fn checked_input(msg: Value) -> Reply {
    if serde_json::to_vec(&msg).map_err(|e| e.to_string())?.len() > 256 * 1024 {
        return Err("本条消息超出协议上限，请分段发送".into());
    }
    Ok(msg)
}

#[derive(serde::Serialize, Deserialize)]
pub struct Cursor {
    part: u32,
    offset: u32,
}

async fn request(
    client: &Client,
    base: &str,
    method: Method,
    path: &str,
    body: Option<Value>,
) -> Reply {
    let mut req = client.request(method, format!("{base}/api/{path}"));
    if let Some(data) = body {
        req = req.json(&data);
    }
    let res = req
        .send()
        .await
        .map_err(|_| "无法访问本机 Hub，请确认端口和运行状态")?;
    let status = res.status();
    if matches!(status.as_u16(), 401 | 403) {
        return Err("访问被拒绝，请检查面板令牌和 Hub 权限".into());
    }
    let value: Value = res.json().await.map_err(|_| "响应不是有效的 Hub 数据")?;
    if !status.is_success() || value["ok"] == false {
        if status.as_u16() == 409 && path.starts_with("configurations/") {
            return Err("配置已被其他窗口修改或名称已存在。请重新载入，或另存为新名称。".into());
        }
        let detail = value["message"]
            .as_str()
            .or(value["error"].as_str())
            .or(value["how"].as_str())
            .unwrap_or("请求失败");
        if status.as_u16() == 409
            && path.ends_with("/configurations")
            && detail.contains("Managed allocation configuration is immutable")
        {
            return Err("托管会话的配置已锁定，请使用新的会话 ID。".into());
        }
        return Err(format!(
            "Hub {} · {}",
            status.as_u16(),
            detail.chars().take(260).collect::<String>()
        ));
    }
    Ok(value)
}

#[tauri::command]
pub async fn connect(
    window: tauri::WebviewWindow,
    port: u16,
    token: String,
    start: bool,
    runtime: State<'_, crate::runtime::Runtime>,
    events: Channel<Value>,
    hub: State<'_, Hub>,
) -> Reply {
    use tauri::Manager;
    main_only(&window)?;
    if port == 0 {
        return Err("端口必须大于 0".into());
    }
    let (epoch, managed) = runtime.ensure(&window, port, start).await?;
    let host = format!("127.0.0.1:{port}");
    let base = format!("http://{host}");
    let mut ws = format!("ws://{host}/panel/ws")
        .into_client_request()
        .map_err(|_| "无法创建连接")?;
    let mut headers = reqwest::header::HeaderMap::new();
    if !token.is_empty() {
        let mut value =
            HeaderValue::from_str(&format!("Bearer {token}")).map_err(|_| "面板令牌格式错误")?;
        value.set_sensitive(true);
        headers.insert(AUTHORIZATION, value.clone());
        ws.headers_mut().insert(AUTHORIZATION, value);
    }
    let client = Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(3))
        .timeout(Duration::from_secs(30))
        .default_headers(headers)
        .build()
        .map_err(|_| "HTTP 初始化失败")?;
    let mut meta = request(&client, &base, Method::GET, "meta", None).await?;
    check_protocol(&meta)?;
    if meta["transcript_epoch"] != epoch {
        return Err("Hub 实例已变化，请重新连接".into());
    }
    meta["managed"] = json!(managed);
    let (mut socket, _) = timeout(Duration::from_secs(5), connect_async(ws))
        .await
        .map_err(|_| "面板连接超时")?
        .map_err(|_| "面板连接被拒绝，请检查端口和令牌")?;
    let greeting = timeout(Duration::from_secs(5), socket.next())
        .await
        .map_err(|_| "面板握手超时")?
        .and_then(Result::ok)
        .ok_or("Hub 已断开")?;
    let welcome: Value =
        serde_json::from_slice(&greeting.into_data()).map_err(|_| "面板握手失败")?;
    if welcome["type"] != "welcome"
        || welcome["hub"]["transcript_epoch"] != meta["transcript_epoch"]
    {
        return Err("Hub 已重启，请重新连接".into());
    }
    check_protocol(&welcome["hub"])?;
    let live = welcome["hub"]["capabilities"]
        .as_array()
        .ok_or("缺少面板功能列表")?;
    let features = meta["capabilities"]
        .as_array_mut()
        .ok_or("缺少 Hub 功能列表")?;
    features.retain(|feature| live.contains(feature));
    let paged = features.iter().any(|v| v == "transcript-pages");
    let steer = features.iter().any(|v| v == "steer");
    let compact = features.iter().any(|v| v == "context-compact");
    let data_dir = window
        .app_handle()
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&data_dir).map_err(|e| e.to_string())?;
    let proof_file = data_dir.join(format!("local-{port}.json"));
    let proofs = std::fs::read(&proof_file)
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default();
    meta["listen_port"] = json!(port);
    let (tx, mut rx) = mpsc::channel::<Value>(32);
    let connection = Arc::new(Connection {
        client,
        base,
        tx,
        paged,
        steer,
        compact,
        proof_file,
        created: Mutex::new(proofs),
    });
    *hub.0.lock().await = Some(connection);
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::select! {
                cmd = rx.recv() => {
                    let Some(cmd) = cmd else {break};
                    if socket.send(Message::Text(cmd.to_string().into())).await.is_err() {break;}
                }
                frame = socket.next() => match frame {
                    Some(Ok(Message::Text(s))) => {
                        let Ok(data) = serde_json::from_str::<Value>(&s) else {break};
                        if data.get("v").is_some_and(|v| v != 1) {break;}
                        if events.send(data).is_err() {break;}
                    }
                    Some(Ok(Message::Ping(_))) => {if socket.flush().await.is_err(){break;}},
                    Some(Ok(Message::Pong(_))) => {},
                    _ => break,
                }
            }
        }
        let _ = events.send(json!({"type": "disconnected"}));
        let _ = socket.close(None).await;
    });
    Ok(meta)
}

#[tauri::command]
pub async fn disconnect(window: tauri::WebviewWindow, hub: State<'_, Hub>) -> Result<(), String> {
    main_only(&window)?;
    hub.0.lock().await.take();
    Ok(())
}

#[derive(Deserialize, PartialEq, Clone, Copy)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Worker,
    Launch,
}
impl Kind {
    fn key(self) -> &'static str {
        match self {
            Self::Worker => "worker",
            Self::Launch => "launch",
        }
    }
}

#[derive(Deserialize, serde::Serialize, Clone, Copy)]
pub struct Grant {
    observe: bool,
    mouse: bool,
    keyboard: bool,
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "camelCase")]
pub enum Action {
    Catalog,
    Read {
        kind: Kind,
        id: Option<String>,
    },
    Validate {
        kind: Kind,
        text: String,
    },
    Save {
        kind: Kind,
        id: String,
        text: String,
        revision: Option<String>,
    },
    Sessions,
    Create {
        session: String,
        launch: String,
        worker: String,
        access: Option<Grant>,
    },
    Start {
        session: String,
    },
    Stop {
        session: String,
    },
    Desktop {
        session: String,
        revision: String,
        observe: bool,
        mouse: bool,
        keyboard: bool,
    },
    Rebind {
        session: String,
        launch: String,
        worker: String,
    },
    Remove {
        session: String,
        created: String,
    },
    Inspect {
        session: String,
    },
    Logs {
        session: String,
    },
    DesktopCheck {
        session: String,
    },
    Confirm {
        session: String,
        parent: Option<String>,
        worker: String,
        run: String,
        prompt: String,
        request: String,
        allow: bool,
    },
    Answer {
        session: String,
        question: String,
        text: Option<String>,
        index: Option<usize>,
    },
    Watch {
        session: String,
        request: String,
        since: u64,
    },
    History {
        session: String,
        request: String,
        start: u32,
        step: u32,
        cursor: Option<Cursor>,
    },
    Options {
        session: String,
        worker: String,
    },
    Input(PromptInput),
    Compact(CompactInput),
    Cancel {
        session: String,
        worker: String,
        run: String,
    },
}

impl Connection {
    async fn get(&self, path: &str) -> Reply {
        request(&self.client, &self.base, Method::GET, path, None).await
    }
    async fn post(&self, path: &str, body: Value) -> Reply {
        request(&self.client, &self.base, Method::POST, path, Some(body)).await
    }
    async fn put(&self, path: &str, body: Value) -> Reply {
        request(&self.client, &self.base, Method::PUT, path, Some(body)).await
    }
    async fn ws(&self, body: Value) -> Reply {
        self.tx.send(body).await.map_err(|_| "请重新连接 Hub")?;
        Ok(Value::Null)
    }
    async fn read(&self, kind: Kind, id: Option<&str>) -> Reply {
        let k = kind.key();
        let file = match id {
            Some(id) => {
                self.get(&format!("configurations/{k}/{}/source", name(id)?))
                    .await?
            }
            None => self.get(&format!("configurations/{k}/template")).await?,
        };
        let text = file["text"].as_str().ok_or("配置内容缺失")?;
        if kind == Kind::Launch {
            check_local(text)?;
        }
        Ok(json!({"text":text,"revision":file["revision"]}))
    }
    async fn validate(&self, kind: Kind, text: &str) -> Reply {
        if kind == Kind::Launch {
            check_local(text)?;
        }
        self.post(
            &format!("configurations/{}/validate", kind.key()),
            json!({"text":text}),
        )
        .await
    }
    async fn session(&self, id: &str) -> Reply {
        let info = self.get(&format!("sessions/{}", name(id)?)).await?;
        let s = &info["session"];
        let launch = s["spec"]["launchConfig"]
            .as_str()
            .ok_or("此会话没有可验证的本地启动配置")?;
        if s["kind"] == "headless" {
            return Err("子代理由上游管理".into());
        }
        self.read(Kind::Launch, Some(launch)).await?;
        Ok(s.clone())
    }
    async fn operate(&self, action: Action) -> Reply {
        use Action::*;
        let grant = match &action {
            Create { access, .. } => *access,
            _ => None,
        };
        let rebind = matches!(action, Rebind { .. });
        match action {
            Catalog => {
                let mut catalog = self.get("configurations").await?;
                let mut local_ids = vec![];
                for id in catalog["launch"].as_array().ok_or("未找到启动配置列表")? {
                    let Some(id) = id.as_str() else { continue };
                    let file = self
                        .get(&format!("configurations/launch/{}/source", name(id)?))
                        .await?;
                    if file["text"].as_str().is_some_and(local) {
                        local_ids.push(id.to_owned());
                    }
                }
                catalog["launch"] = json!(local_ids);
                Ok(catalog)
            }
            Read { kind, id } => self.read(kind, id.as_deref()).await,
            Validate { kind, text } => self.validate(kind, &text).await,
            Save {
                kind,
                id,
                text,
                revision,
            } => {
                let path = format!("configurations/{}/{}", kind.key(), name(&id)?);
                if kind == Kind::Launch && revision.is_some() {
                    self.read(kind, Some(&id)).await?;
                }
                self.validate(kind, &text).await?;
                self.put(&path, json!({"text":text,"revision":revision}))
                    .await
            }
            Sessions => {
                let mut result = self.get("sessions").await?;
                let proofs = self.created.lock().await;
                if let Some(items) = result["sessions"].as_array_mut() {
                    for session in items {
                        let can_start = proofs
                            .get(session["session_id"].as_str().unwrap_or(""))
                            .is_some_and(|(created, launcher)| {
                                session["created_at"] == *created
                                    && session["spec"]["launchConfig"] == *launcher
                            });
                        session["can_start"] = json!(can_start);
                    }
                }
                Ok(result)
            }
            Create {
                session,
                launch,
                worker,
                ..
            }
            | Rebind {
                session,
                launch,
                worker,
            } => {
                name(&session)?;
                name(&worker)?;
                let before = self.read(Kind::Launch, Some(&launch)).await?;
                let spec = json!({"launchConfig": launch, "workerConfig": worker});
                let response = if rebind {
                    self.session(&session).await?;
                    self.post(&format!("sessions/{session}/configurations"), spec)
                        .await?
                } else {
                    let mut body = json!({"session":session,"spec":spec});
                    if let Some(access) = grant {
                        if !access.observe && (access.mouse || access.keyboard) {
                            return Err("使用键鼠前需要允许观察桌面".into());
                        }
                        body["computerUse"] = json!(access);
                    }
                    self.post("sessions", body).await?
                };
                let after = self.read(Kind::Launch, Some(&launch)).await?;
                if before["revision"] != after["revision"] {
                    return Err(
                        "创建期间启动配置发生更改。会话已创建，未启动，请到 Hub 核对。".into(),
                    );
                }
                let created = response["session"]["created_at"]
                    .as_str()
                    .ok_or("没有收到新会话的标识")?;
                let mut known = self.created.lock().await;
                known.insert(session, (created.to_owned(), launch));
                if let Ok(data) = serde_json::to_vec(&*known) {
                    let _ = std::fs::write(&self.proof_file, data);
                }
                Ok(response)
            }
            Start { session } => {
                let s = self.session(&session).await?;
                let known =
                    self.created
                        .lock()
                        .await
                        .get(&session)
                        .is_some_and(|(created, launch)| {
                            s["created_at"] == *created && s["spec"]["launchConfig"] == *launch
                        });
                if !known {
                    return Err("无法确认旧会话绑定的启动目标，请从 Hub 启动该会话".into());
                }
                self.post(&format!("sessions/{session}/start"), json!({}))
                    .await
            }
            Stop { session } => {
                self.session(&session).await?;
                self.post(&format!("sessions/{session}/stop"), json!({}))
                    .await
            }
            Desktop {
                session,
                revision,
                observe,
                mouse,
                keyboard,
            } => {
                self.session(&session).await?;
                if !observe && (mouse || keyboard) {
                    return Err("使用键鼠前需要允许观察桌面".into());
                }
                self.put(&format!("sessions/{session}/computer-use"),
                    json!({"revision":revision,"computerUse":{"observe":observe,"mouse":mouse,"keyboard":keyboard}})).await
            }
            Watch {
                session,
                request,
                since,
            } => {
                self.session(&session).await?;
                let mut subscribe = json!({"v":1,"type":"subscribe","session":session,"since":since,"request_id":name(&request)?});
                if self.paged {
                    subscribe["paged"] = json!(true);
                    subscribe["replace"] = json!(true);
                }
                self.ws(subscribe).await
            }
            History {
                session,
                request,
                start,
                step,
                cursor,
            } => {
                name(&session)?;
                let mut msg = json!({"v":1,"type":"history","session":session,"request_id":name(&request)?,"start":start,"step":step,"limit":10});
                if let Some(cursor) = cursor {
                    msg["user_cursor"] = json!(cursor);
                }
                self.ws(msg).await
            }
            Options { session, worker } => {
                let s = self.session(&session).await?;
                check_target(&s, &worker, None)?;
                self.ws(json!({"v":1,"type":"signal","session":session,"operation":"options"}))
                    .await
            }
            Input(input) => {
                let s = self.session(&input.session).await?;
                self.ws(submission(&s, &input, self.steer)?).await
            }
            Compact(input) => {
                let s = self.session(&input.session).await?;
                self.ws(input.submission(&s, self.compact)?).await
            }
            Cancel {
                session,
                worker,
                run,
            } => {
                let s = self.session(&session).await?;
                check_target(&s, &worker, Some(&run))?;
                self.ws(json!({"v":1,"type":"signal","session":session,"run_id":run,"operation":"cancel"})).await
            }
            Confirm {
                session,
                parent,
                worker,
                run,
                prompt,
                request,
                allow,
            } => {
                let s = if let Some(owner) = parent {
                    self.session(&owner).await?;
                    let child = self.get(&format!("sessions/{}", name(&session)?)).await?;
                    let s = &child["session"];
                    if s["kind"] != "headless" || s["subagent"]["parent"] != owner {
                        return Err("子代理归属已变化".into());
                    }
                    s.clone()
                } else {
                    self.session(&session).await?
                };
                check_target(&s, &worker, Some(&run))?;
                let item = s["confirmations"].as_array().and_then(|items| {
                    items.iter().find(|p| {
                        p["confirmation_id"] == prompt
                            && p["run_id"] == run
                            && p["worker_id"] == worker
                            && p["session_id"] == session
                            && p["verified"] == true
                            && p["state"] == "awaiting-decision"
                    })
                });
                if item.is_none() {
                    return Err("请求已失效或尚未验证".into());
                }
                if allow && item.is_some_and(|p| p["arguments_truncated"] == true) {
                    return Err("参数显示不完整，无法在此授权".into());
                }
                self.ws(json!({"v":1,"type":"confirmation","session":session,"request_id":name(&request)?,"confirmation_id":prompt,"decision":if allow {"approved"} else {"denied"}})).await
            }
            Answer {
                session,
                question,
                text,
                index,
            } => {
                self.session(&session).await?;
                let answer = match (text, index) {
                    (Some(s), None) if !s.trim().is_empty() => json!({"text":s}),
                    (None, Some(i)) => json!({"option_index":i}),
                    _ => return Err("请选择一个选项或填写回答".into()),
                };
                self.ws(json!({"v":1,"type":"question_answer","session":session,"question_id":question,"answer":answer})).await
            }
            DesktopCheck { session } => {
                self.session(&session).await?;
                self.post("configurations/computer-use", json!({"session":session}))
                    .await
            }
            Inspect { session } => self.session(&session).await,
            Logs { session } => {
                self.session(&session).await?;
                self.get(&format!("sessions/{session}/logs?limit=100"))
                    .await
            }
            Remove { session, created } => {
                let s = self.session(&session).await?;
                if s["connected"] == true || s["created_at"] != created {
                    return Err("会话仍在运行或已发生变化".into());
                }
                let result = request(
                    &self.client,
                    &self.base,
                    Method::DELETE,
                    &format!("sessions/{session}"),
                    None,
                )
                .await?;
                self.created.lock().await.remove(&session);
                Ok(result)
            }
        }
    }
}

#[tauri::command]
pub async fn hub_call(window: tauri::WebviewWindow, hub: State<'_, Hub>, action: Action) -> Reply {
    main_only(&window)?;
    let connection = hub.0.lock().await.clone().ok_or("请先连接 Hub")?;
    if connection.tx.is_closed() {
        return Err("连接已断开，请重新连接 Hub".into());
    }
    connection.operate(action).await
}

#[cfg(test)]
mod tests {
    use super::*;
    fn sample(worker: &str, run: Option<&str>) -> PromptInput {
        serde_json::from_value(json!({"session":"desk","worker":worker,"request":"follow","text":"追加","run":run,
            "options":{"confirmation":{"mode":"approve"},"model":{"model":"deepseek-v4-pro","reasoning_effort":"max"}}})).unwrap()
    }
    #[test]
    fn options_on_new_inputs_only() {
        let s = json!({"connected":true,"identity":{"state":"live","worker_id":"w"}});
        let mut input = sample("w", None);
        let msg = submission(&s, &input, false).unwrap();
        assert_eq!(
            msg["options"],
            json!({"model":{"model":"deepseek-v4-pro","reasoning_effort":"max"},"confirmation":{"mode":"approve"}})
        );
        input.options = None;
        assert_eq!(
            submission(&s, &input, false).unwrap()["options"],
            json!({"confirmation":{"mode":"ask"}})
        );
        for options in [
            json!({"confirmation":{"mode":"always"}}),
            json!({"model":{"plugin":"x"}}),
            json!({"tools":{}}),
        ] {
            assert!(serde_json::from_value::<Action>(json!({"op":"input","session":"desk","worker":"w","request":"id","text":"msg","options":options})).is_err());
        }
        assert!(
            serde_json::from_value::<Action>(json!({"op":"options","session":"desk","worker":"w"}))
                .is_ok()
        );
    }
    #[test]
    fn compact_requires_both_capabilities_and_never_sends_a_message() {
        let options = json!({"confirmation":{"mode":"deny"},"model":{"model":"test","reasoning_effort":"high"}});
        let action =
            json!({"op":"compact","session":"desk","worker":"w","request":"c1","options":options});
        let Action::Compact(input) = serde_json::from_value(action.clone()).unwrap() else {
            panic!("wrong action")
        };
        let mut s = json!({"connected":true,"identity":{"state":"live","worker_id":"w"},"worker_capabilities":["context-compact"]});
        assert_eq!(
            input.submission(&s, true).unwrap(),
            json!({
                "v":1, "type":"input", "operation":"compact", "session":"desk",
                "request_id":"c1", "options": options
            })
        );
        assert!(input.submission(&s, false).is_err());
        s["identity"]["worker_id"] = json!("new-worker");
        assert!(input.submission(&s, true).is_err());
        s["identity"]["worker_id"] = json!("w");
        s["worker_capabilities"] = json!(["steer"]);
        assert!(input.submission(&s, true).is_err());
        for key in ["text", "run", "content"] {
            let mut invalid = action.clone();
            invalid[key] = json!("draft");
            assert!(serde_json::from_value::<Action>(invalid).is_err());
        }
    }
    #[test]
    fn steering_requires_both_capabilities_and_the_same_live_run() {
        let mut session = json!({"connected":true,"identity":{"state":"live","worker_id":"w"},"last_run_id":"r","worker_capabilities":["steer","future-feature"]});
        let msg = submission(&session, &sample("w", Some("r")), true).unwrap();
        assert_eq!(msg["operation"], "steer");
        assert_eq!(msg["type"], "signal");
        assert_eq!(msg["run_id"], "r");
        assert_eq!(msg["request_id"], "follow");
        assert!(msg.get("options").is_none());
        for (worker, run, cap) in [("x", "r", true), ("w", "new", true), ("w", "r", false)] {
            assert!(submission(&session, &sample(worker, Some(run)), cap).is_err());
        }
        session["worker_capabilities"] = json!([]);
        assert!(submission(&session, &sample("w", Some("r")), true).is_err());
        assert_eq!(
            submission(&session, &sample("w", None), false).unwrap()["type"],
            "input"
        );
    }
    #[test]
    fn only_managed_local_profiles() {
        assert!(local(
            r#"{"management":{/*配置*/ "target":{"kind":"local"}}}"#
        ));
        for t in ["ssh", "docker", "custom", ""] {
            let text = json!({"management":{"target":{"kind":t}}}).to_string();
            assert!(!local(&text));
        }
        assert!(!local(r#"{"launcher":{"kind":"command"}}"#));
        assert!(!local(
            r#"{"management":{"target":{"kind":"local"}},"launcher":{"kind":"command"}}"#
        ));
    }
    #[test]
    fn accepts_additions_but_not_unknown_protocols() {
        let mut m = json!({"protocol":{"name":"simplex-hub-panel","version":1},"capabilities":["extra","worker-events"]});
        assert!(check_protocol(&m).is_ok());
        m["protocol"]["version"] = json!(2);
        assert!(check_protocol(&m).is_err());
    }
    #[test]
    fn rejects_path_segments() {
        for id in ["", "..", "a/b", "?", "a b", "a#b", "a%2Fb"] {
            assert!(name(id).is_err());
        }
    }
}
