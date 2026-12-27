use super::settings::Settings;
use serde::Serialize;
use std::{
    env,
    path::{Path, PathBuf},
    process::Stdio,
    time::Duration,
};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::{Child, Command},
    time::timeout,
};

#[derive(Serialize)]
pub struct Paths {
    pub node: Option<PathBuf>,
    pub hub: Option<PathBuf>,
    pub worker: Option<PathBuf>,
    pub config: Option<PathBuf>,
    pub version: Option<String>,
}

fn lookup(custom: &str, name: &str, candidates: &[PathBuf]) -> Option<PathBuf> {
    if !custom.is_empty() {
        let file = PathBuf::from(custom);
        return (file.is_absolute()
            && file.is_file()
            && file.file_name()?.eq_ignore_ascii_case(name))
        .then_some(file);
    }
    candidates
        .iter()
        .map(|d| d.join(name))
        .find(|p| p.is_absolute() && p.is_file())
}

impl Paths {
    pub fn detect(settings: &Settings) -> Self {
        let mut dirs: Vec<_> = env::split_paths(&env::var_os("PATH").unwrap_or_default())
            .filter(|p| p.is_absolute())
            .collect();
        for (key, relative) in [
            ("APPDATA", "npm"),
            ("ProgramFiles", "nodejs"),
            ("USERPROFILE", ".simplex/worker/bin"),
        ] {
            if let Some(value) = env::var_os(key) {
                dirs.push(PathBuf::from(value).join(relative))
            }
        }
        let node = lookup(&settings.node, "node.exe", &dirs);
        if let Some(parent) = node.as_deref().and_then(Path::parent) {
            dirs.push(parent.to_owned())
        }
        let worker = lookup(&settings.worker, "simplex.exe", &dirs);
        // npm's .cmd file is only a location hint. Never execute a shell wrapper.
        let cli = "node_modules/@hazer-bjtu/simplex-hub/dist/bin/simplex-hub.js";
        let hub = if settings.hub.is_empty() {
            dirs.iter().map(|d| d.join(cli)).find(|p| p.is_file())
        } else if let Some(shim) = lookup(&settings.hub, "simplex-hub.cmd", &[]) {
            shim.parent()
                .map(|dir| dir.join(cli))
                .filter(|p| p.is_file())
        } else {
            lookup(&settings.hub, "simplex-hub.js", &[])
        };
        let version = hub.as_deref().and_then(|file| {
            let manifest = file.parent()?.parent()?.parent()?.join("package.json");
            let data: serde_json::Value =
                serde_json::from_slice(&std::fs::read(manifest).ok()?).ok()?;
            data["version"].as_str().map(String::from)
        });
        let config = if settings.config.is_empty() {
            env::var_os("USERPROFILE").and_then(|home| {
                let base = PathBuf::from(home).join(".simplex/hub");
                ["hub.config.jsonc", "hub.config.json"]
                    .into_iter()
                    .map(|f| base.join(f))
                    .find(|p| p.is_file())
            })
        } else {
            Some(PathBuf::from(&settings.config)).filter(|p| p.is_file())
        };
        Self {
            node,
            hub,
            worker,
            config,
            version,
        }
    }
}

pub struct Managed {
    pub child: Child,
    pub port: u16,
    pub epoch: String,
    pub stale: bool,
}

impl Managed {
    pub async fn signal(&mut self, command: &str) -> Result<(), String> {
        self.child
            .stdin
            .as_mut()
            .ok_or("Hub 控制通道已关闭")?
            .write_all(format!("{command}\n").as_bytes())
            .await
            .map_err(|_| "无法通知托管的 Hub".into())
    }
    pub async fn stop(&mut self) -> Result<(), String> {
        if self.child.try_wait().ok().flatten().is_none() {
            self.signal("stop").await?;
            timeout(Duration::from_secs(30), self.child.wait())
                .await
                .map_err(|_| "Hub 正在退出，请稍后重新检测")?
                .map_err(|_| "无法确认 Hub 已退出")?;
        }
        Ok(())
    }
}

pub async fn spawn(settings: &Settings, port: u16) -> Result<Managed, String> {
    let paths = Paths::detect(settings);
    let node = paths
        .node
        .ok_or("未找到 node.exe，请在运行环境中指定 Node.js 路径")?;
    let hub = paths
        .hub
        .ok_or("未找到 Simplex Hub，请安装或指定 simplex-hub.cmd 或 simplex-hub.js")?;
    if !settings.worker.is_empty() && paths.worker.is_none() {
        return Err("找不到指定的 simplex.exe".into());
    }
    let mut cmd = Command::new(&node);
    cmd.args([
        "--input-type=module",
        "--eval",
        include_str!("host.mjs"),
        "--",
    ])
    .arg(hub)
    .arg(if settings.stop_on_exit {
        "stop"
    } else {
        "keep"
    })
    .args(["--listen", &format!("127.0.0.1:{port}")]);
    if !settings.config.is_empty() {
        cmd.arg("--config")
            .arg(paths.config.ok_or("找不到指定的 Hub 配置文件")?);
    }
    if !settings.worker.is_empty()
        && let Some(router) = &paths.worker
    {
        let worker = router.with_file_name("simplex_worker.exe");
        if !worker.is_file() {
            return Err("所选 simplex.exe 旁缺少 simplex_worker.exe".into());
        }
        cmd.arg("--worker-bin").arg(worker);
    }
    let mut path = env::var_os("PATH").unwrap_or_default();
    for v in &settings.env {
        let value = v.value.as_deref().ok_or("缺少环境变量值")?;
        if v.name.eq_ignore_ascii_case("PATH") {
            path = value.into();
        } else {
            cmd.env(&v.name, value);
        }
    }
    let dirs = paths
        .worker
        .as_deref()
        .and_then(Path::parent)
        .into_iter()
        .chain(node.parent())
        .map(Path::to_owned)
        .chain(env::split_paths(&path));
    cmd.env(
        "PATH",
        env::join_paths(dirs).map_err(|_| "PATH 目录列表无效")?,
    );
    let mut child = cmd
        .creation_flags(0x08000000)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "未能运行 node.exe，请检查安装路径和权限")?;
    let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
    let result = timeout(Duration::from_secs(25), lines.next_line()).await;
    let error = match result {
        Ok(Ok(Some(line))) => match line.trim() {
            "ready" => {
                return Ok(Managed {
                    child,
                    port,
                    epoch: String::new(),
                    stale: false,
                });
            }
            "busy" => "Hub 端口或工具请求端口已被占用，请检查 Hub 配置（默认工具端口 8801）",
            "config" => "Hub 配置无效，请检查 hub.config.jsonc",
            "unsupported" => "该 Hub 版本不支持托管启动，请手动启动后连接",
            _ => "Hub 启动失败，请检查配置、端口和 Simplex 安装",
        },
        Err(_) => "等待 Hub 启动超时，请重新检测",
        _ => "Hub 已提前退出，请检查 Node.js 版本和 Hub 安装",
    };
    if let Some(pipe) = child.stdin.as_mut() {
        let _ = pipe.write_all(b"stop\n").await;
    }
    let _ = timeout(Duration::from_secs(3), child.wait()).await;
    Err(error.into())
}
