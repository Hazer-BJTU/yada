pub mod assets;
mod environment;
use environment::{Options, Paths};

use serde_json::{Value, json};
use std::{
    path::PathBuf,
    process::Stdio,
    sync::{
        Arc, Mutex as SyncMutex,
        atomic::{AtomicU64, Ordering},
    },
    time::Duration,
};
use tauri::{State, WebviewWindow, ipc::Channel};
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
    request: Request,
    versions: Value,
    note: String,
}
#[derive(Default)]
pub struct Speech {
    worker: Mutex<Option<Worker>>,
    install: SyncMutex<Option<tokio::sync::watch::Sender<bool>>>,
}

fn main_only(window: &WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("请从主窗口调用语音识别".into());
    }
    Ok(())
}

#[derive(Clone, PartialEq, Eq)]
struct Request {
    mode: String,
    language: String,
    options: Options,
}
impl Worker {
    fn status(&self) -> Value {
        json!({
            "device": self.device,
            "bytes": self.bytes.load(Ordering::Relaxed),
            "note": self.note,
            "sherpa": self.versions["sherpa"],
            "onnx": self.versions["onnx"]
        })
    }
}

#[tauri::command]
pub fn asr_info(
    window: WebviewWindow,
    speech: State<'_, Speech>,
    options: Options,
) -> Result<Value, String> {
    main_only(&window)?;
    let paths = Paths::new(&window, &options)?;
    let cpu = paths.libraries(&options, false);
    let cuda = paths.libraries(&options, true);
    let venv = paths.environment(&options, cuda.as_deref().ok());
    let profile = venv
        .as_ref()
        .ok()
        .and_then(|v| v.as_deref())
        .map(environment::environment_summary);
    let mut lock = speech.worker.try_lock().ok();
    let running = lock
        .as_mut()
        .and_then(|l| l.as_mut())
        .and_then(|w| matches!(w.child.try_wait(), Ok(None)).then(|| w.status()));
    Ok(json!({
        "catalog": assets::catalog(&paths),
        "modelDir": paths.models,
        "fallback": paths.fallback,
        "helper": paths.helper().is_file(),
        "ready": assets::selected(&paths,&options).is_ok(),
        "cpu": cpu.as_ref().ok(),
        "cuda": cuda.as_ref().ok(),
        "venv": venv.as_ref().ok().and_then(|v| v.as_ref()),
        "cpuError": cpu.err(),
        "cudaError": cuda.err(),
        "envError": venv.err(),
        "profile": profile,
        "preparing": lock.is_none(),
        "running": running
    }))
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
    paths: &Paths,
    request: &Request,
    models: &[PathBuf; 3],
    lib: PathBuf,
    cuda: bool,
    note: String,
) -> Result<Worker, String> {
    let device = if cuda { "cuda" } else { "cpu" };
    let dirs = if cuda {
        paths.dll_dirs(&request.options, &lib)?
    } else {
        Vec::new()
    };
    let mut child = Command::new(paths.helper())
        .arg(device)
        .arg(&request.language)
        .arg(&lib)
        .args(models)
        .args(dirs)
        .current_dir(&paths.app)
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
        .ok_or("识别器未能启动，请检查模型、运行库及其版本")?;
    if ready["kind"] != "ready" {
        return Err(ready["text"]
            .as_str()
            .unwrap_or("识别器启动失败")
            .to_owned());
    }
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
        request: request.clone(),
        versions: ready,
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

async fn start(paths: &Paths, request: &Request, over: bool) -> Result<Worker, String> {
    let opts = &request.options;
    let models = assets::selected(paths, opts)?;
    if !paths.helper().is_file() {
        return Err("应用目录缺少 asr/yada-asr.exe".into());
    }
    let gpu = paths.libraries(opts, true);
    let mut note = String::new();
    if request.mode == "auto" {
        if over {
            note = "显存超出预算，已回退到 CPU".into();
        } else if let Ok(lib) = &gpu {
            match launch(paths, request, &models, lib.clone(), true, String::new()).await {
                Ok(w) => return Ok(w),
                Err(err) => note = format!("{err}，已回退到 CPU"),
            }
        } else if !opts.cuda_dir.is_empty() || std::env::var_os("YADA_ASR_CUDA_DIR").is_some() {
            note = format!("{}，已回退到 CPU", gpu.as_ref().unwrap_err());
        }
    }
    // The CUDA build also supports the CPU execution provider.
    let lib = paths.libraries(opts, false).or_else(|e| {
        if opts.cpu_dir.is_empty() && std::env::var_os("YADA_ASR_CPU_DIR").is_none() {
            gpu.map_err(|_| e)
        } else {
            Err(e)
        }
    })?;
    launch(paths, request, &models, lib, false, note).await
}

#[tauri::command]
pub async fn asr_configure(
    window: WebviewWindow,
    speech: State<'_, Speech>,
    mode: String,
    language: String,
    options: Options,
    probe: Option<bool>,
) -> Result<Value, String> {
    main_only(&window)?;
    if mode == "off" {
        *speech.worker.lock().await = None;
        return Ok(Value::Null);
    }
    if !matches!(mode.as_str(), "cpu" | "auto")
        || !matches!(language.as_str(), "auto" | "zh" | "en" | "ko" | "ja")
    {
        return Err("无效的语音设置".into());
    }
    let paths = Paths::new(&window, &options)?;
    let request = Request {
        mode,
        language,
        options,
    };
    let mut lock = speech.worker.lock().await;
    let probe = probe.unwrap_or(false);
    if let Some(w) = lock.as_mut() {
        if w.sink.lock().unwrap().is_some() {
            return Err("请先结束当前听写".into());
        }
        if !probe
            && w.request == request
            && matches!(w.child.try_wait(), Ok(None))
            && (w.device != "cuda" || within_budget(w.bytes.load(Ordering::Relaxed)))
        {
            return Ok(w.status());
        }
    }
    let over = !probe
        && lock.as_ref().is_some_and(|w| {
            w.request == request
                && w.device == "cuda"
                && !within_budget(w.bytes.load(Ordering::Relaxed))
        });
    // Keep at most one CUDA context. A trial using unsaved settings must
    // restore the previously active configuration, including after failure.
    let previous = lock.take().map(|w| w.request);
    let result = start(&paths, &request, over).await;
    if probe && previous.as_ref() != Some(&request) {
        let report = result.map(|worker| worker.status());
        if let Some(old) = previous {
            *lock = Some(start(&Paths::new(&window, &old.options)?, &old, false).await?);
        }
        return report;
    }
    let worker = result?;
    let status = worker.status();
    *lock = Some(worker);
    Ok(status)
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
    main_only(&window)?;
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
