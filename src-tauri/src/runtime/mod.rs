mod launch;
mod settings;

use crate::hub::{check_protocol, main_only};
use launch::{Managed, Paths};
use serde::{Deserialize, Serialize};
use settings::Settings;
use std::{
    collections::VecDeque,
    path::PathBuf,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{Manager, State, WebviewWindow};
use tokio::{net::TcpSocket, sync::Mutex};

#[derive(Default)]
pub struct Runtime(Mutex<Service>);

#[derive(Default)]
struct Service {
    managed: Option<Managed>,
    log: VecDeque<(u64, String)>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    settings: Settings,
    paths: Paths,
    probe: Probe,
    managed_port: Option<u16>,
    restart_needed: bool,
    log: VecDeque<(u64, String)>,
}

#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Probe {
    Idle,
    Ready {
        version: String,
        #[serde(skip)]
        epoch: String,
    },
    Blocked {
        reason: String,
    },
}

fn profile(window: &WebviewWindow) -> Result<PathBuf, String> {
    main_only(window)?;
    window
        .app_handle()
        .path()
        .app_local_data_dir()
        .map(|p| p.join("runtime.dpapi"))
        .map_err(|_| "无法定位本地运行环境设置".into())
}

// Only a successful loopback bind permits launch. Timeouts, HTTP
// errors and foreign listeners never get a panel token or a second server.
async fn probe(port: u16) -> Probe {
    let blocked = |message: &str| Probe::Blocked {
        reason: message.to_owned(),
    };
    if port == 0 {
        return blocked("请输入有效端口");
    }
    // Windows retries refused TCP connections for several seconds. Bind
    // briefly without listening. Never treat a failed bind as an empty port.
    let address = std::net::SocketAddr::from(([127, 0, 0, 1], port));
    if TcpSocket::new_v4()
        .and_then(|socket| socket.bind(address))
        .is_ok()
    {
        return Probe::Idle;
    }
    let response = async {
        let client = reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(2))
            .build()
            .ok()?;
        let mut res = client
            .get(format!("http://127.0.0.1:{port}/api/meta"))
            .send()
            .await
            .ok()?;
        if !res.status().is_success() {
            return None;
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = res.chunk().await.ok()? {
            if bytes.len() + chunk.len() > 256 * 1024 {
                return None;
            }
            bytes.extend_from_slice(&chunk);
        }
        serde_json::from_slice::<serde_json::Value>(&bytes).ok()
    }
    .await;
    let Some(meta) = response.filter(|v| v["name"] == "simplex-hub") else {
        return blocked("端口已被占用或服务尚未就绪，请检查端口后重新检测");
    };
    if let Err(e) = check_protocol(&meta) {
        return blocked(&e);
    }
    let Some(epoch) = meta["transcript_epoch"].as_str().filter(|v| !v.is_empty()) else {
        return blocked("无法确认 Hub 实例，请检查面板协议");
    };
    Probe::Ready {
        version: meta["version"]
            .as_str()
            .unwrap_or("未知")
            .chars()
            .take(45)
            .collect(),
        epoch: epoch.into(),
    }
}

impl Service {
    fn record(&mut self, message: impl Into<String>) {
        if self.log.len() == 40 {
            self.log.pop_front();
        }
        self.log.push_back((
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_secs(),
            message.into(),
        ));
    }

    fn reap(&mut self) {
        if let Some(child) = &mut self.managed
            && let Ok(Some(status)) = child.child.try_wait()
        {
            self.managed = None;
            self.record(format!("托管 Hub 已退出（{status}）"));
        }
    }

    fn snapshot(&self, settings: &Settings, probe: Probe) -> Snapshot {
        Snapshot {
            settings: settings.public(),
            paths: Paths::detect(settings),
            probe,
            managed_port: self.managed.as_ref().map(|m| m.port),
            restart_needed: self.managed.as_ref().is_some_and(|m| m.stale),
            log: self.log.clone(),
        }
    }

    async fn stop(&mut self) -> Result<(), String> {
        if let Some(child) = &mut self.managed {
            child.stop().await?;
            self.managed = None;
            self.record("已停止托管 Hub");
        }
        Ok(())
    }

    async fn ensure(
        &mut self,
        cfg: &Settings,
        port: u16,
        start: bool,
    ) -> Result<(String, bool), String> {
        self.reap();
        match probe(port).await {
            Probe::Blocked { reason } => Err(reason),
            Probe::Ready { epoch, .. } => {
                let owned = self
                    .managed
                    .as_ref()
                    .is_some_and(|m| m.port == port && m.epoch == epoch);
                self.record(format!(
                    "已检测到{} Hub · {port}",
                    if owned { "托管" } else { "外部" }
                ));
                Ok((epoch, owned))
            }
            Probe::Idle if !start => Err("Hub 未运行，可点击“启动并连接”".into()),
            Probe::Idle if self.managed.is_some() => {
                Err("已有托管 Hub，请先切回原端口或停止托管".into())
            }
            Probe::Idle => {
                self.record(format!("正在启动托管 Hub · {port}"));
                let mut child = launch::spawn(cfg, port).await?;
                let Probe::Ready { epoch, version } = probe(port).await else {
                    let _ = child.stop().await;
                    return Err("Hub 未通过面板协议检测，请检查运行环境".into());
                };
                if child.child.try_wait().ok().flatten().is_some() {
                    return Err("托管 Hub 已退出，请重新检测".into());
                }
                child.epoch = epoch.clone();
                self.managed = Some(child);
                self.record(format!("托管 Hub {version} 已就绪 · {port}"));
                Ok((epoch, true))
            }
        }
    }
}

impl Runtime {
    pub async fn ensure(
        &self,
        window: &WebviewWindow,
        port: u16,
        start: bool,
    ) -> Result<(String, bool), String> {
        let cfg = settings::read(&profile(window)?)?;
        let mut service = self.0.lock().await;
        let result = service.ensure(&cfg, port, start).await;
        if let Err(e) = &result {
            service.record(e.clone());
        }
        result
    }
}

#[tauri::command]
pub async fn runtime_status(
    window: WebviewWindow,
    state: State<'_, Runtime>,
    port: u16,
) -> Result<Snapshot, String> {
    let file = profile(&window)?;
    let result = probe(port).await;
    let mut service = state.0.lock().await;
    service.reap();
    Ok(service.snapshot(&settings::read(&file)?, result))
}

#[tauri::command]
pub async fn save_runtime(
    window: WebviewWindow,
    state: State<'_, Runtime>,
    mut settings: Settings,
    port: u16,
) -> Result<Snapshot, String> {
    let file = profile(&window)?;
    let mut service = state.0.lock().await;
    service.reap();
    let saved = settings::read(&file)?;
    settings.merge(&saved)?;
    settings::write(&file, &settings)?;
    if let Some(child) = &mut service.managed {
        child.stale |= saved.launch_changed(&settings);
        if settings.stop_on_exit != saved.stop_on_exit {
            child
                .signal(if settings.stop_on_exit {
                    "stopOnExit"
                } else {
                    "keep"
                })
                .await?;
        }
    }
    service.record("已保存本机运行环境");
    Ok(service.snapshot(&settings, probe(port).await))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Control {
    Stop,
    Exit,
}

#[tauri::command]
pub async fn runtime_control(
    window: WebviewWindow,
    state: State<'_, Runtime>,
    action: Control,
    port: u16,
) -> Result<(), String> {
    let file = profile(&window)?;
    let mut service = state.0.lock().await;
    service.reap();
    match action {
        Control::Exit if service.managed.is_none() || !settings::read(&file)?.stop_on_exit => {
            Ok(())
        }
        Control::Stop if !service.managed.as_ref().is_some_and(|m| m.port == port) => {
            Err("只能停止本应用托管的 Hub".into())
        }
        _ => service.stop().await,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::{
        io::{AsyncReadExt, AsyncWriteExt},
        net::TcpListener,
    };
    async fn vacant_port() -> u16 {
        TcpListener::bind("127.0.0.1:0")
            .await
            .unwrap()
            .local_addr()
            .unwrap()
            .port()
    }

    #[tokio::test]
    async fn occupied_port_never_starts_hub_or_receives_a_secret() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = tokio::spawn(async move {
            let (mut client, _) = listener.accept().await.unwrap();
            let mut buf = [0; 2048];
            let n = client.read(&mut buf).await.unwrap();
            let request = String::from_utf8_lossy(&buf[..n]).to_lowercase();
            assert!(request.starts_with("get /api/meta "));
            assert!(!request.contains("authorization"));
            client
                .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n{}")
                .await
                .unwrap();
        });
        let mut service = Service::default();
        let err = service
            .ensure(&Settings::default(), port, true)
            .await
            .unwrap_err();
        assert!(err.contains("占用"));
        assert!(service.managed.is_none());
        server.await.unwrap();
    }

    #[tokio::test]
    #[ignore = "requires Node.js and npm ci"]
    async fn hidden_hub_is_reused_only_owner_can_stop_and_relaunch() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("hub.config.jsonc");
        std::fs::write(
            &path,
            serde_json::json!({
                "dataDir":root.path().join("data"),"panel":{"token":"test-only"},
                "toolRequests":{"port":0},"mock":{"enabled":true,"listen":"127.0.0.1:0"}
            })
            .to_string(),
        )
        .unwrap();
        let cfg = Settings {
            config: path.display().to_string(),
            hub: PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .parent()
                .unwrap()
                .join("node_modules/@hazer-bjtu/simplex-hub/dist/bin/simplex-hub.js")
                .display()
                .to_string(),
            ..Settings::default()
        };
        let port = vacant_port().await;
        let mut owner = Service::default();
        assert!(owner.ensure(&cfg, port, false).await.is_err());
        let (id, ours) = owner.ensure(&cfg, port, true).await.unwrap();
        assert!(ours);
        assert_eq!(
            owner.ensure(&cfg, port, true).await.unwrap(),
            (id.clone(), true)
        );
        let mut visitor = Service::default();
        assert_eq!(
            visitor.ensure(&cfg, port, true).await.unwrap(),
            (id.clone(), false)
        );
        visitor.stop().await.unwrap();
        assert!(matches!(probe(port).await, Probe::Ready { .. }));
        owner.stop().await.unwrap();
        assert!(matches!(probe(port).await, Probe::Idle));
        let (next, _) = owner.ensure(&cfg, port, true).await.unwrap();
        assert_ne!(next, id);
        // Dropping the desktop's private pipe simulates app exit.
        let mut managed = owner.managed.take().unwrap();
        drop(managed.child.stdin.take());
        tokio::time::timeout(Duration::from_secs(5), managed.child.wait())
            .await
            .unwrap()
            .unwrap();
        assert!(matches!(probe(port).await, Probe::Idle));

        let mut detached = launch::spawn(&cfg, port).await.unwrap();
        detached.signal("keep").await.unwrap();
        drop(detached.child.stdin.take());
        tokio::time::sleep(Duration::from_millis(300)).await;
        let kept = matches!(probe(port).await, Probe::Ready { .. });
        // Our isolated test child has no control pipe after detaching.
        let _ = detached.child.kill().await;
        assert!(kept);
    }
}
