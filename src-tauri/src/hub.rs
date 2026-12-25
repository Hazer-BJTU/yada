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

fn check_protocol(meta: &Value) -> Result<(), String> {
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
    port: u16,
    token: String,
    events: Channel<Value>,
    hub: State<'_, Hub>,
) -> Reply {
    if port == 0 {
        return Err("端口必须大于 0".into());
    }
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
    let (tx, mut rx) = mpsc::channel::<Value>(32);
    let connection = Arc::new(Connection {
        client,
        base,
        tx,
        paged,
        created: Mutex::default(),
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
pub async fn disconnect(hub: State<'_, Hub>) -> Result<(), String> {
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
    Watch {
        session: String,
    },
    History {
        session: String,
        request: String,
        start: u32,
        step: u32,
    },
    Input {
        session: String,
        request: String,
        text: String,
    },
    Cancel {
        session: String,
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
            } => {
                name(&session)?;
                name(&worker)?;
                let before = self.read(Kind::Launch, Some(&launch)).await?;
                let spec = json!({"launchConfig": launch, "workerConfig": worker});
                let response = self
                    .post("sessions", json!({"session": session, "spec": spec}))
                    .await?;
                let after = self.read(Kind::Launch, Some(&launch)).await?;
                if before["revision"] != after["revision"] {
                    return Err(
                        "创建期间启动配置发生更改。会话已创建，未启动，请到 Hub 核对。".into(),
                    );
                }
                let created = response["session"]["created_at"]
                    .as_str()
                    .ok_or("没有收到新会话的标识")?;
                self.created
                    .lock()
                    .await
                    .insert(session, (created.to_owned(), launch));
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
            Watch { session } => {
                self.session(&session).await?;
                let mut subscribe =
                    json!({"v": 1, "type": "subscribe", "session": session, "since": 0});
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
            } => {
                name(&session)?;
                self.ws(json!({"v":1,"type":"history","session":session,"request_id":request,"start":start,"step":step,"limit":10})).await
            }
            Input {
                session,
                request,
                text,
            } => {
                self.session(&session).await?;
                if text.trim().is_empty() {
                    return Err("消息不能为空".into());
                }
                self.ws(
                    json!({"v":1,"type":"input","session":session,"request_id":request,
                    "content":[{"type":"text","modality":"text","raw":text}]}),
                )
                .await
            }
            Cancel { session, run } => {
                name(&session)?;
                if run.is_empty() {
                    return Err("没有正在执行的任务".into());
                }
                self.ws(json!({"v":1,"type":"signal","session":session,"run_id":run,"operation":"cancel"})).await
            }
        }
    }
}

#[tauri::command]
pub async fn hub_call(hub: State<'_, Hub>, action: Action) -> Reply {
    let connection = hub.0.lock().await.clone().ok_or("请先连接 Hub")?;
    if connection.tx.is_closed() {
        return Err("连接已断开，请重新连接 Hub".into());
    }
    connection.operate(action).await
}

#[cfg(test)]
mod tests {
    use super::*;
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
