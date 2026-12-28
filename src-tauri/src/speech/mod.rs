pub mod assets;
mod environment;
use environment::{Options, Paths};

use serde_json::{Value, json};
use std::{
    io::Write,
    process::Stdio,
    sync::{Arc, Mutex as SyncMutex},
    time::Duration,
};
use tauri::{State, WebviewWindow, ipc::Channel};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::{Child, Command},
    sync::Mutex,
    time::timeout,
};

const CPU_SESSION_OPTIONS: &str = concat!(
    "SessionConfig.session.intra_op.allow_spinning=0\n",
    "SessionConfig.session.inter_op.allow_spinning=0\n",
);

struct Job {
    id: String,
    events: Channel<Value>,
}
type Sink = Arc<SyncMutex<Option<Job>>>;
struct Worker {
    child: Child,
    sink: Sink,
    request: Request,
    status: Value,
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
    language: String,
    options: Options,
}

#[tauri::command]
pub fn asr_info(
    window: WebviewWindow,
    speech: State<'_, Speech>,
    options: Options,
) -> Result<Value, String> {
    main_only(&window)?;
    let paths = Paths::new(&window, &options)?;
    let mut options = options;
    assets::resolve_defaults(&paths, &mut options);
    let cpu = paths.libraries(&options);
    let mut lock = speech.worker.try_lock().ok();
    let running = lock
        .as_mut()
        .and_then(|l| l.as_mut())
        .and_then(|w| matches!(w.child.try_wait(), Ok(None)).then(|| w.status.clone()));
    Ok(json!({
        "catalog": assets::catalog(&paths),
        "selection": {"stream": options.stream, "sense": options.sense, "vad": options.vad},
        "modelDir": paths.models,
        "fallback": paths.fallback,
        "helper": paths.helper().is_file(),
        "ready": assets::selected(&paths,&options).is_ok(),
        "cpu": cpu.as_ref().ok(),
        "cpuError": cpu.err(),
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

async fn start(paths: &Paths, request: &Request) -> Result<Worker, String> {
    let models = assets::selected(paths, &request.options)?;
    if !paths.helper().is_file() {
        return Err("应用目录缺少 asr/yada-asr.exe".into());
    }
    let lib = paths.libraries(&request.options)?;
    // Sherpa reads session options from a file when creating each model.
    // Keep it only until the worker has finished loading all three.
    let mut config = tempfile::NamedTempFile::new().map_err(|e| e.to_string())?;
    config
        .write_all(CPU_SESSION_OPTIONS.as_bytes())
        .map_err(|e| e.to_string())?;
    let config = config.into_temp_path();
    let mut child = Command::new(paths.helper())
        .arg(&request.language)
        .arg(&lib)
        .args(models)
        .arg(&config)
        .current_dir(&paths.app)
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
    let worker = Worker {
        child,
        sink: Default::default(),
        request: request.clone(),
        status: ready,
    };
    let sink = worker.sink.clone();
    tauri::async_runtime::spawn(async move {
        while let Ok(Some(line)) = lines.next_line().await {
            let Ok(event) = serde_json::from_str::<Value>(&line) else {
                break;
            };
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
    enabled: bool,
    language: String,
    options: Options,
    probe: Option<bool>,
) -> Result<Value, String> {
    main_only(&window)?;
    if !enabled {
        *speech.worker.lock().await = None;
        return Ok(Value::Null);
    }
    if !matches!(language.as_str(), "auto" | "zh" | "en" | "ko" | "ja") {
        return Err("无效的语音设置".into());
    }
    let paths = Paths::new(&window, &options)?;
    let mut options = options;
    assets::resolve_defaults(&paths, &mut options);
    let request = Request { language, options };
    let mut lock = speech.worker.lock().await;
    let probe = probe.unwrap_or(false);
    if let Some(w) = lock.as_mut() {
        if w.sink.lock().unwrap().is_some() {
            return Err("请先结束当前听写".into());
        }
        if !probe && w.request == request && matches!(w.child.try_wait(), Ok(None)) {
            return Ok(w.status.clone());
        }
    }
    // Keep only one set of models in memory. A trial using unsaved settings must
    // restore the previously active configuration, including after failure.
    let previous = lock.take().map(|w| w.request);
    let result = start(&paths, &request).await;
    if probe && (previous.as_ref() != Some(&request) || result.is_err()) {
        let report = result.map(|worker| worker.status);
        if let Some(old) = previous {
            *lock = Some(start(&Paths::new(&window, &old.options)?, &old).await?);
        }
        return report;
    }
    let worker = result?;
    let status = worker.status.clone();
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
#[tokio::test]
#[ignore = "requires YADA_ASR_HOME, YADA_ASR_CPU_DIR and a staged release helper"]
async fn staged_cpu_helper_loads_the_selected_models() {
    let mut paths =
        Paths::test(&std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("target/release"));
    paths.models = std::env::var_os("YADA_ASR_HOME").unwrap().into();
    let mut options = Options::default();
    assets::resolve_defaults(&paths, &mut options);
    let request = Request {
        language: "auto".into(),
        options,
    };
    let mut worker = start(&paths, &request).await.unwrap();
    assert_eq!(worker.status["device"], "cpu");
    assert!(worker.status["onnx"].is_string());
    worker.child.kill().await.unwrap();
}
