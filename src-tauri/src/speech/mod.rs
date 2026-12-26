pub mod assets;

use serde_json::{Value, json};
use std::{
    fs,
    path::{Path, PathBuf},
    process::Stdio,
    sync::{
        Arc, Mutex as SyncMutex,
        atomic::{AtomicU64, Ordering},
    },
    time::Duration,
};
use tauri::{Manager, State, WebviewWindow, ipc::Channel};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::{Child, Command},
    sync::Mutex,
    time::timeout,
};

const BUDGET: u64 = 500_000_000;
// Leave headroom for driver allocations that DXGI can omit.
fn within_budget(bytes: u64) -> bool {
    (1..=BUDGET - 8_000_000).contains(&bytes)
}

struct Job {
    id: String,
    events: Channel<Value>,
}
type Sink = Arc<SyncMutex<Option<Job>>>;
struct Worker {
    child: Child,
    sink: Sink,
    bytes: Arc<AtomicU64>,
    device: String,
    language: String,
    requested_cuda: bool,
    note: String,
}
#[derive(Default)]
pub struct Speech {
    worker: Mutex<Option<Worker>>,
    install: Mutex<()>,
}

fn root(window: &WebviewWindow) -> Result<PathBuf, String> {
    if window.label() != "main" {
        return Err("请从主窗口调用语音识别".into());
    }
    Ok(window
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?
        .join("speech"))
}

#[tauri::command]
pub fn asr_info(window: WebviewWindow, speech: State<'_, Speech>) -> Result<Value, String> {
    let dir = root(&window)?;
    let lock = speech.worker.try_lock().ok();
    let worker = lock.as_ref().and_then(|w| w.as_ref());
    Ok(
        json!({"models":assets::installed(&dir,false),"cuda":assets::installed(&dir,true),
        "preparing":lock.is_none(),"device":worker.map(|w|&w.device),
        "bytes":worker.map(|w|w.bytes.load(Ordering::Relaxed)),"note":worker.map(|w|&w.note)}),
    )
}

fn executable(root: &Path, cuda: bool) -> Result<PathBuf, String> {
    let cpu = std::env::current_exe()
        .map_err(|e| e.to_string())?
        .with_file_name("asr")
        .join("yada-asr.exe");
    if !cpu.is_file() {
        return Err("缺少 asr/yada-asr.exe，请使用完整的应用目录".into());
    }
    if !cuda {
        return Ok(cpu);
    }
    // Windows loads dependencies from the executable's directory first.
    let gpu = root.join(assets::CUDA).join("yada-asr.exe");
    let bin = fs::read(cpu).map_err(|e| e.to_string())?;
    if fs::read(&gpu).ok().as_ref() != Some(&bin) {
        fs::write(&gpu, bin).map_err(|e| e.to_string())?;
    }
    Ok(gpu)
}

fn deliver(sink: &Sink, event: Value) {
    let mut lock = sink.lock().unwrap();
    if let Some(job) = lock
        .as_ref()
        .filter(|j| event["id"] == j.id || event["kind"] == "error")
    {
        let failed = job.events.send(event.clone()).is_err();
        if failed || matches!(event["kind"].as_str(), Some("done" | "error")) {
            *lock = None
        }
    }
}

async fn launch(
    root: &Path,
    language: &str,
    cuda: bool,
    requested_cuda: bool,
    note: String,
) -> Result<Worker, String> {
    let device = if cuda { "cuda" } else { "cpu" };
    let mut child = Command::new(executable(root, cuda)?)
        .arg(device)
        .arg(language)
        .current_dir(root.join(assets::MODELS))
        .env("CUDA_MODULE_LOADING", "LAZY")
        .creation_flags(0x08000000)
        .kill_on_drop(true)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("无法启动识别器。{e}"))?;
    let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
    let ready = timeout(Duration::from_secs(90), lines.next_line())
        .await
        .map_err(|_| "识别器预热超时")?
        .ok()
        .flatten()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .filter(|v| v["kind"] == "ready")
        .ok_or("无法加载模型或识别运行库")?;
    let bytes = ready["bytes"].as_u64().unwrap_or_default();
    if cuda && !within_budget(bytes) {
        return Err(if bytes == 0 {
            "未能确认 GPU 推理".into()
        } else {
            format!("显存预算不足（{} MB）", bytes / 1_000_000)
        });
    }
    let usage = Arc::new(AtomicU64::new(bytes));
    let worker = Worker {
        child,
        sink: Default::default(),
        bytes: usage.clone(),
        device: device.into(),
        language: language.into(),
        requested_cuda,
        note,
    };
    let sink = worker.sink.clone();
    tauri::async_runtime::spawn(async move {
        while let Ok(Some(line)) = lines.next_line().await {
            let Ok(mut event) = serde_json::from_str::<Value>(&line) else {
                break;
            };
            if event["kind"] == "usage" {
                usage.store(
                    event["bytes"].as_u64().unwrap_or_default(),
                    Ordering::Relaxed,
                );
                continue;
            }
            let fallback =
                cuda && event["kind"] == "done" && !within_budget(usage.load(Ordering::Relaxed));
            if fallback {
                event["reconfigure"] = json!(true);
            }
            deliver(&sink, event);
        }
        deliver(
            &sink,
            json!({"kind":"error","text":"识别进程异常结束，请重试"}),
        );
    });
    Ok(worker)
}

#[tauri::command]
pub async fn asr_configure(
    window: WebviewWindow,
    speech: State<'_, Speech>,
    mode: String,
    language: String,
) -> Result<(), String> {
    let root = root(&window)?;
    let mut lock = speech.worker.lock().await;
    if mode == "off" {
        *lock = None;
        return Ok(());
    }
    if !matches!(mode.as_str(), "cpu" | "auto")
        || !matches!(language.as_str(), "auto" | "zh" | "en" | "ko" | "ja")
    {
        return Err("无效的语音设置".into());
    }
    if !assets::installed(&root, false) {
        return Err("请先在桌面偏好中安装语音模型".into());
    }
    let cuda = mode == "auto" && assets::installed(&root, true);
    let over = lock
        .as_ref()
        .is_some_and(|w| w.device == "cuda" && !within_budget(w.bytes.load(Ordering::Relaxed)));
    if !over
        && let Some(worker) = lock.as_mut()
        && worker.requested_cuda == cuda
        && worker.language == language
        && matches!(worker.child.try_wait(), Ok(None))
    {
        return Ok(());
    }
    *lock = None;
    let mut note = if over && cuda {
        "显存超出预算，已回退到 CPU".into()
    } else {
        String::new()
    };
    if cuda && !over {
        match launch(&root, &language, true, true, String::new()).await {
            Ok(worker) => {
                *lock = Some(worker);
                return Ok(());
            }
            Err(e) => note = format!("{e}，已回退到 CPU"),
        }
    }
    *lock = Some(launch(&root, &language, false, cuda, note).await?);
    Ok(())
}

async fn write(worker: &mut Worker, msg: Value) -> Result<(), String> {
    let mut data = msg.to_string().into_bytes();
    data.push(b'\n');
    let stdin = worker.child.stdin.as_mut().ok_or("识别器不可用")?;
    if !matches!(
        timeout(Duration::from_secs(5), stdin.write_all(&data)).await,
        Ok(Ok(()))
    ) {
        let _ = worker.child.start_kill();
        return Err("识别器没有响应".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn asr_start(
    window: WebviewWindow,
    speech: State<'_, Speech>,
    id: String,
    events: Channel<Value>,
) -> Result<(), String> {
    root(&window)?;
    if uuid::Uuid::parse_str(&id).is_err() {
        return Err("无效的录音编号".into());
    }
    let mut lock = speech.worker.lock().await;
    let worker = lock.as_mut().ok_or("请先启用本地语音识别")?;
    *worker.sink.lock().unwrap() = Some(Job {
        id: id.clone(),
        events,
    });
    write(worker, json!({"op":"start","id":id})).await
}

#[tauri::command]
pub async fn asr_input(
    window: WebviewWindow,
    speech: State<'_, Speech>,
    id: String,
    op: String,
    data: Option<String>,
) -> Result<(), String> {
    if window.label() != "main"
        || !matches!(op.as_str(), "audio" | "finish" | "cancel")
        || data.as_ref().is_some_and(|s| s.len() > 4400)
        || (op == "audio" && data.as_ref().is_none_or(String::is_empty))
    {
        return Err("无效的录音帧".into());
    }
    let mut lock = speech.worker.lock().await;
    let worker = lock.as_mut().ok_or("本地语音已关闭")?;
    {
        let mut job = worker.sink.lock().unwrap();
        if job.as_ref().is_none_or(|j| j.id != id) {
            return Err("录音已结束".into());
        }
        if op == "cancel" {
            *job = None
        }
    }
    write(worker, json!({"op":op,"id":id,"data":data})).await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn require_measured_usage_and_headroom() {
        assert!(!within_budget(0));
        assert!(within_budget(405_000_000));
        assert!(!within_budget(499_900_000));
        assert!(!within_budget(600_000_000));
    }
}
