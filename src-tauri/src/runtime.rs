use serde_json::{Value, json};
use std::{path::PathBuf, process::Stdio, time::Duration};
use tauri::{Manager, WebviewWindow};
use tokio::{
    io::{AsyncBufReadExt, BufReader},
    process::{Child, Command},
    sync::Mutex,
    time::timeout,
};

struct Running {
    _lock: std::fs::File,
    child: Child,
    port: u16,
    token: String,
}
#[derive(Default)]
pub struct Managed(Mutex<Option<Running>>);

fn paths(window: &WebviewWindow) -> Result<(PathBuf, PathBuf), String> {
    if window.label() != "main" {
        return Err("请在主窗口管理运行时".into());
    }
    let home = std::env::current_exe()
        .map_err(|e| e.to_string())?
        .parent()
        .ok_or("应用路径未知")?
        .join("runtime");
    let data = window
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?
        .join("simplex");
    Ok((home, data))
}
fn installed(home: &std::path::Path) -> bool {
    [
        "node_modules/node-win-x64/bin/node.exe",
        "node_modules/@hazer-bjtu/simplex-hub/dist/bin/simplex-hub.js",
        "bootstrap.mjs",
        "worker/bin/simplex.exe",
        "worker/bin/simplex_worker.exe",
    ]
    .iter()
    .all(|p| home.join(p).is_file())
}
#[tauri::command]
pub fn runtime_info(window: WebviewWindow) -> Result<Value, String> {
    let (home, data) = paths(&window)?;
    let present = installed(&home);
    Ok(
        json!({"available":present,"executable":home.join("worker/bin/simplex.exe"),"root":data.join("sessions"),"cwd":data.join("workspace")}),
    )
}

impl Managed {
    pub async fn start(&self, window: &WebviewWindow) -> Result<(u16, String), String> {
        let (home, data) = paths(window)?;
        let mut guard = self.0.lock().await;
        if let Some(running) = guard.as_mut()
            && running
                .child
                .try_wait()
                .map_err(|e| e.to_string())?
                .is_none()
        {
            return Ok((running.port, running.token.clone()));
        }
        if !installed(&home) {
            return Err("完整包的运行时文件缺失".into());
        }
        guard.take();
        for folder in ["sessions", "workspace"] {
            std::fs::create_dir_all(data.join(folder)).map_err(|e| e.to_string())?;
        }
        use std::os::windows::fs::OpenOptionsExt;
        let lock = std::fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(false)
            .share_mode(0)
            .open(data.join("desktop.lock"))
            .map_err(|_| "内置运行时目录被占用，请先退出其他实例")?;
        let token = uuid::Uuid::new_v4().simple().to_string();
        let mut child = Command::new(home.join("node_modules/node-win-x64/bin/node.exe"))
            .current_dir(&home)
            .args([
                "--import",
                "./bootstrap.mjs",
                "./node_modules/@hazer-bjtu/simplex-hub/dist/bin/simplex-hub.js",
            ])
            .env_remove("NODE_OPTIONS")
            .env_remove("NODE_PATH")
            .env("YADA_PRIVATE_TOKEN", &token)
            .env("YADA_DATA_DIR", &data)
            .creation_flags(0x08000000)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("无法启动内置 Hub。{e}"))?;
        let mut lines = BufReader::new(child.stderr.take().ok_or("无法读取 Hub 状态")?).lines();
        let ready = timeout(Duration::from_secs(25), async {
            while let Ok(Some(line)) = lines.next_line().await {
                if let Some((_, tail)) = line.split_once("panel: http://127.0.0.1:")
                    && let Ok(port) = tail
                        .chars()
                        .take_while(char::is_ascii_digit)
                        .collect::<String>()
                        .parse::<u16>()
                {
                    return Some(port);
                }
            }
            None
        })
        .await;
        let Ok(Some(port)) = ready else {
            let _ = child.kill().await;
            return Err("内置 Hub 未就绪，请检查完整包、数据目录和是否重复启动".into());
        };
        tokio::spawn(async move { while let Ok(Some(_)) = lines.next_line().await {} });
        *guard = Some(Running {
            _lock: lock,
            child,
            port,
            token: token.clone(),
        });
        Ok((port, token))
    }
}
