use super::{Options, Paths, Speech, main_only};
use reqwest::Client;
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::LazyLock,
    time::Duration,
};
use tauri::{State, WebviewWindow, ipc::Channel};
use tokio::{process::Command, sync::watch};

#[derive(Deserialize)]
struct Model {
    id: String,
    kind: String,
    title: String,
    legacy: bool,
    url: String,
    size: u64,
    sha: String,
    prefix: String,
    files: Vec<String>,
}

static CATALOG: LazyLock<Vec<Model>> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../../asr/models.json")).expect("model catalog")
});

impl Model {
    fn complete(&self, dir: &Path) -> bool {
        self.files.iter().all(|f| {
            dir.join(f)
                .metadata()
                .is_ok_and(|m| m.is_file() && m.len() > 0)
        })
    }

    fn locate(&self, paths: &Paths) -> Option<PathBuf> {
        let mut dir = paths.models.join(&self.id);
        if !self.complete(&dir) {
            if !self.legacy || !paths.allow_legacy {
                return None;
            }
            dir = paths.home.join("sherpa-v1");
            if self.kind != "vad" {
                dir.push(&self.kind);
            }
            if !self.complete(&dir) {
                return None;
            }
        }
        if self.kind == "vad" {
            dir.push(&self.files[0]);
        }
        Some(dir)
    }
}

// Empty IDs in saved settings predate version selection. Prefer an installed
// version in catalog order, or offer the first one for a new installation.
pub fn resolve_defaults(paths: &Paths, opts: &mut Options) {
    for (kind, id) in [
        ("stream", &mut opts.stream),
        ("sense", &mut opts.sense),
        ("vad", &mut opts.vad),
    ] {
        if !id.is_empty() {
            continue;
        }
        let mut versions = CATALOG.iter().filter(|m| m.kind == kind);
        if let Some(model) = versions
            .clone()
            .find(|m| m.locate(paths).is_some())
            .or_else(|| versions.next())
        {
            id.clone_from(&model.id);
        }
    }
}

pub fn catalog(paths: &Paths) -> Vec<Value> {
    CATALOG
        .iter()
        .map(|m| {
            json!({
               "id":m.id,"kind":m.kind,"title":m.title,"url":m.url,"size":m.size,
               "path":m.locate(paths)
            })
        })
        .collect()
}

pub fn selected(paths: &Paths, opts: &Options) -> Result<[PathBuf; 3], String> {
    let get = |kind: &str, id: &str| {
        let model = CATALOG
            .iter()
            .find(|m| m.kind == kind && m.id == id)
            .ok_or("所选模型版本已不可用")?;
        model
            .locate(paths)
            .ok_or_else(|| format!("请先下载或导入 {}", model.title))
    };
    Ok([
        get("stream", &opts.stream)?,
        get("sense", &opts.sense)?,
        get("vad", &opts.vad)?,
    ])
}

fn io_error(e: std::io::Error) -> String {
    format!("语音文件操作失败。{e}")
}

async fn fetch(
    client: &Client,
    item: &Model,
    file: &Path,
    offline: &Path,
    report: impl Fn(u64),
) -> Result<(), String> {
    let mut output = fs::File::create(file).map_err(io_error)?;
    let mut hash = Sha256::new();
    let mut bytes = 0;
    let mut tick = 0;
    let mut chunk = |buf: &[u8]| -> Result<(), String> {
        bytes += buf.len() as u64;
        if bytes > item.size {
            return Err("语音文件长度异常".into());
        }
        hash.update(buf);
        output.write_all(buf).map_err(io_error)?;
        if bytes - tick >= 2_000_000 {
            report(bytes);
            tick = bytes
        }
        Ok(())
    };
    if offline.is_file() {
        let mut src = fs::File::open(offline).map_err(io_error)?;
        let mut buf = vec![0; 256 * 1024];
        loop {
            let len = src.read(&mut buf).map_err(io_error)?;
            if len == 0 {
                break;
            }
            chunk(&buf[..len])?;
            tokio::task::yield_now().await;
        }
    } else {
        let mut resp = client
            .get(&item.url)
            .send()
            .await
            .and_then(|r| r.error_for_status())
            .map_err(|_| "无法下载语音组件，请检查与 GitHub 的连接")?;
        while let Some(buf) = resp.chunk().await.map_err(|_| "下载已中断，请重试")? {
            chunk(&buf)?;
        }
    }
    if bytes != item.size
        || hash
            .finalize()
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect::<String>()
            != item.sha
    {
        return Err("SHA-256 校验失败，语音组件未安装".into());
    }
    Ok(())
}

async fn extract(archive: &Path, stage: &Path, item: &Model) -> Result<(), String> {
    if item.prefix.is_empty() {
        return fs::copy(archive, stage.join(&item.files[0]))
            .map(|_| ())
            .map_err(io_error);
    }
    let tar = PathBuf::from(std::env::var_os("SystemRoot").ok_or("无法定位 Windows")?)
        .join("System32/tar.exe");
    let status = Command::new(tar)
        .creation_flags(0x08000000)
        .kill_on_drop(true)
        .arg("-xf")
        .arg(archive)
        .arg("-C")
        .arg(stage)
        .args(["--strip-components", "1"])
        .args(item.files.iter().map(|f| format!("{}/{f}", item.prefix)))
        .output()
        .await
        .map_err(io_error)?
        .status;
    if !status.success() {
        return Err("无法解压模型，请检查 tar.exe 和磁盘空间".into());
    }
    Ok(())
}

async fn install(
    paths: Paths,
    model: &Model,
    source: Option<String>,
    progress: Channel<Value>,
) -> Result<(), String> {
    if model.locate(&paths).is_some() {
        return Ok(());
    }
    let root = &paths.models;
    fs::create_dir_all(root).map_err(io_error)?;
    let dest = root.join(&model.id);
    if dest.exists() {
        return Err(format!(
            "目录 {} 已存在且文件不完整。请先移走该目录或另选模型目录。",
            dest.display()
        ));
    }
    let tmp = tempfile::tempdir_in(root).map_err(io_error)?;
    let stage = tmp.path().join("model");
    fs::create_dir(&stage).map_err(io_error)?;
    let archive = tmp.path().join("download");
    let name = model.url.rsplit('/').next().unwrap();
    let offline = if let Some(source) = source {
        let path = PathBuf::from(source);
        if !path.is_absolute() || !path.is_file() {
            return Err("请选择原始模型文件".into());
        }
        path
    } else {
        let cached = root.join("downloads").join(name);
        if cached.is_file() {
            cached
        } else {
            paths.home.join("downloads").join(name)
        }
    };
    let client = Client::builder()
        .https_only(true)
        .connect_timeout(Duration::from_secs(25))
        .timeout(Duration::from_secs(1200))
        .user_agent("YADA local speech")
        .build()
        .map_err(|_| "无法初始化下载")?;
    let report = |bytes: u64| {
        let _ =
            progress.send(json!({"percent":bytes*100/model.size,"unpacking":bytes==model.size}));
    };
    report(0);
    fetch(&client, model, &archive, &offline, report).await?;
    report(model.size);
    extract(&archive, &stage, model).await?;
    if !model.complete(&stage) {
        return Err("模型文件不完整".into());
    }
    // Publish a complete version only. Never replace a different or user-supplied version.
    fs::rename(stage, dest).map_err(io_error)
}

#[tauri::command]
pub async fn asr_install(
    window: WebviewWindow,
    speech: State<'_, Speech>,
    options: Options,
    id: String,
    source: Option<String>,
    progress: Channel<Value>,
) -> Result<(), String> {
    main_only(&window)?;
    let paths = Paths::new(&window, &options)?;
    let model = CATALOG.iter().find(|m| m.id == id).ok_or("未知模型版本")?;
    let (tx, mut rx) = watch::channel(false);
    {
        let mut lock = speech.install.lock().unwrap();
        if lock.is_some() {
            return Err("正在安装其他模型".into());
        }
        *lock = Some(tx);
    }
    let result = tokio::select! {
        biased;
        _ = rx.changed() => Err("已取消安装".into()),
        result = install(paths, model, source, progress) => result,
    };
    *speech.install.lock().unwrap() = None;
    result
}

#[tauri::command]
pub fn asr_cancel_install(window: WebviewWindow, speech: State<'_, Speech>) -> Result<(), String> {
    main_only(&window)?;
    if let Some(tx) = speech.install.lock().unwrap().as_ref() {
        let _ = tx.send(true);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn catalog_is_versioned_and_model_only() {
        let mut seen = std::collections::HashSet::new();
        for m in CATALOG.iter() {
            assert!(seen.insert(m.id.as_str()));
            assert!(m.id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-'));
            assert!(m.url.starts_with(
                "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/"
            ));
            assert!(
                m.size > 0 && m.sha.len() == 64 && m.sha.bytes().all(|b| b.is_ascii_hexdigit())
            );
            assert!(m.files.iter().all(|file| {
                if file == "LICENSE" {
                    return true;
                }
                let name = file.strip_prefix("tokenizer/").unwrap_or(file);
                !name.is_empty()
                    && !name.contains(['/', '\\', ':'])
                    && !name.contains("..")
                    && [".onnx", ".txt", ".json"]
                        .iter()
                        .any(|ext| name.ends_with(ext))
            }));
        }
        for kind in ["stream", "sense", "vad"] {
            let items: Vec<_> = CATALOG.iter().filter(|m| m.kind == kind).collect();
            assert!(items.len() >= 2 && items.iter().filter(|m| m.legacy).count() == 1);
        }
    }

    #[test]
    fn fresh_install_prefers_qwen_but_never_replaces_an_explicit_choice() {
        let root = tempfile::tempdir().unwrap();
        let paths = Paths::test(root.path());
        let mut opts = Options::default();
        resolve_defaults(&paths, &mut opts);
        assert_eq!(opts.stream, "zipformer-zh-14m-2023-02-23");
        assert_eq!(opts.sense, "qwen3-asr-0-6b-int8-2026-03-25");
        assert_eq!(opts.vad, "silero-vad-v5");
        let qwen = CATALOG.iter().find(|m| m.id == opts.sense).unwrap();
        let path = paths.models.join(&qwen.id);
        fs::create_dir_all(path.join("tokenizer")).unwrap();
        for file in &qwen.files {
            fs::write(path.join(file), b"test").unwrap();
        }
        assert_eq!(qwen.locate(&paths).as_ref(), Some(&path));
        opts.sense = "sensevoice-2025-09-09".into();
        resolve_defaults(&paths, &mut opts);
        assert_eq!(opts.sense, "sensevoice-2025-09-09");
        fs::remove_file(path.join("tokenizer/vocab.json")).unwrap();
        assert!(qwen.locate(&paths).is_none());
    }

    #[test]
    fn switching_one_version_does_not_change_other_stages() {
        let root = tempfile::tempdir().unwrap();
        let paths = Paths::test(root.path());
        let mut opts = Options::default();
        for m in CATALOG.iter().filter(|m| m.legacy) {
            let mut path = paths.home.join("sherpa-v1");
            if m.kind != "vad" {
                path.push(&m.kind)
            }
            fs::create_dir_all(&path).unwrap();
            for file in &m.files {
                fs::write(path.join(file), b"old").unwrap()
            }
        }
        resolve_defaults(&paths, &mut opts);
        let old = selected(&paths, &opts).unwrap();
        let new = CATALOG
            .iter()
            .find(|m| m.kind == "sense" && !m.legacy)
            .unwrap();
        opts.sense = new.id.clone();
        assert!(selected(&paths, &opts).is_err());
        let dir = paths.models.join(&new.id);
        fs::create_dir_all(&dir).unwrap();
        for file in &new.files {
            fs::create_dir_all(dir.join(file).parent().unwrap()).unwrap();
            fs::write(dir.join(file), b"new").unwrap()
        }
        assert_eq!(
            selected(&paths, &opts).unwrap(),
            [old[0].clone(), dir, old[2].clone()]
        );
        opts.sense = "../../unsafe".into();
        assert!(selected(&paths, &opts).is_err());
    }

    #[tokio::test]
    async fn offline_install_rejects_modified_sources_before_extraction() {
        let tmp = tempfile::tempdir().unwrap();
        let file = tmp.path().join("file");
        let cache = tmp.path().join("cached");
        let mut item = serde_json::from_str::<Vec<Model>>(include_str!("../../../asr/models.json"))
            .unwrap()
            .remove(0);
        item.size = 3;
        item.sha = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad".into();
        fs::write(&cache, b"abc").unwrap();
        let client = Client::new();
        fetch(&client, &item, &file, &cache, |_| {}).await.unwrap();
        for data in ["def", "ab", "abcd"] {
            fs::write(&cache, data).unwrap();
            assert!(fetch(&client, &item, &file, &cache, |_| {}).await.is_err());
        }
    }
}
