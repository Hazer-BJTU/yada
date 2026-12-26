use super::{Speech, root};
use reqwest::Client;
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    time::Duration,
};
use tauri::{State, WebviewWindow, ipc::Channel};
use tokio::process::Command;

#[derive(Deserialize)]
struct Archive {
    url: String,
    size: u64,
    sha: String,
    prefix: String,
    dir: String,
    files: Vec<String>,
    license: Option<String>,
}
#[derive(Deserialize)]
struct Assets {
    models: Vec<Archive>,
    cuda: Vec<Archive>,
}

pub const MODELS: &str = "sherpa-v1";
pub const CUDA: &str = "cuda-13-sherpa-2.0.4";

fn archives(cuda: bool) -> Vec<Archive> {
    let list: Assets =
        serde_json::from_str(include_str!("../../../asr/assets.json")).expect("ASR manifest");
    if cuda { list.cuda } else { list.models }
}
fn directory(root: &Path, cuda: bool) -> PathBuf {
    root.join(if cuda { CUDA } else { MODELS })
}
pub fn installed(root: &Path, cuda: bool) -> bool {
    let home = directory(root, cuda);
    archives(cuda).iter().all(|a| {
        a.files.iter().all(|file| {
            home.join(&a.dir)
                .join(file)
                .metadata()
                .is_ok_and(|m| m.is_file() && m.len() > 0)
        })
    })
}

fn io_error(e: std::io::Error) -> String {
    format!("语音文件操作失败。{e}")
}

async fn fetch(
    client: &Client,
    item: &Archive,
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
        }
    } else {
        let mut resp = client
            .get(&item.url)
            .send()
            .await
            .and_then(|r| r.error_for_status())
            .map_err(|_| "无法下载语音组件，请检查与 GitHub 和 PyPI 的连接")?;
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

async fn extract(archive: &Path, dest: &Path, item: &Archive) -> Result<(), String> {
    let folder = dest.join(&item.dir);
    fs::create_dir_all(&folder).map_err(io_error)?;
    if item.prefix.is_empty() {
        return fs::copy(archive, folder.join(&item.files[0]))
            .map(|_| ())
            .map_err(io_error);
    }
    let tar = PathBuf::from(std::env::var_os("SystemRoot").ok_or("无法定位 Windows")?)
        .join("System32/tar.exe");
    // Only extract the pinned files. Preserve the wheel license alongside the DLLs.
    for license in [false, true] {
        if license && item.license.is_none() {
            continue;
        }
        let mut cmd = Command::new(&tar);
        cmd.creation_flags(0x08000000)
            .kill_on_drop(true)
            .arg("-xf")
            .arg(archive)
            .arg("-C")
            .arg(&folder);
        if let Some(name) = item.license.as_ref().filter(|_| license) {
            cmd.arg(name);
        } else {
            cmd.arg("--strip-components")
                .arg(item.prefix.split('/').count().to_string())
                .args(item.files.iter().map(|f| format!("{}/{f}", item.prefix)));
        }
        if !cmd.output().await.map_err(io_error)?.status.success() {
            return Err("解压语音组件失败，请确认系统 tar.exe 可用且磁盘空间足够".into());
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn asr_install(
    window: WebviewWindow,
    speech: State<'_, Speech>,
    cuda: bool,
    progress: Channel<Value>,
) -> Result<(), String> {
    let root = root(&window)?;
    let _lock = speech.install.try_lock().map_err(|_| "正在安装语音组件")?;
    if installed(&root, cuda) {
        return Ok(());
    }
    fs::create_dir_all(&root).map_err(io_error)?;
    let tmp = tempfile::tempdir_in(&root).map_err(io_error)?;
    let stage = directory(tmp.path(), cuda);
    let archive = tmp.path().join("download");
    let items = archives(cuda);
    let total = items.iter().map(|a| a.size).sum::<u64>();
    let mut done = 0;
    let client = Client::builder()
        .https_only(true)
        .connect_timeout(Duration::from_secs(25))
        .timeout(Duration::from_secs(1200))
        .user_agent("YADA local speech")
        .build()
        .map_err(|_| "无法初始化下载")?;
    for item in items {
        let name = item.url.rsplit('/').next().unwrap();
        let offline = root.join("downloads").join(name);
        let report = |bytes: u64| {
            let _ = progress
                .send(json!({"percent":(done+bytes)*100/total,"unpacking":bytes==item.size}));
        };
        report(0);
        fetch(&client, &item, &archive, &offline, report)
            .await
            .map_err(|e| format!("{e}（{name}）"))?;
        report(item.size);
        extract(&archive, &stage, &item).await?;
        done += item.size;
    }
    if !installed(tmp.path(), cuda) {
        return Err("语音组件不完整".into());
    }
    let dest = directory(&root, cuda);
    // Keep an incomplete installation recoverable, including any user-added files.
    let previous = root.join(format!("incomplete-{}", uuid::Uuid::new_v4()));
    if dest.exists() {
        fs::rename(&dest, &previous).map_err(io_error)?;
    }
    if let Err(err) = fs::rename(&stage, &dest) {
        let _ = fs::rename(previous, dest);
        return Err(io_error(err));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn offline_install_rejects_modified_sources_before_extraction() {
        let tmp = tempfile::tempdir().unwrap();
        let file = tmp.path().join("file");
        let cache = tmp.path().join("cached");
        let mut item = archives(false).remove(0);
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

    #[test]
    fn fixed_packages_and_paths() {
        for cuda in [false, true] {
            let items = archives(cuda);
            assert_eq!(items.len(), if cuda { 5 } else { 3 });
            for a in items {
                assert!(
                    a.url
                        .starts_with("https://github.com/k2-fsa/sherpa-onnx/releases/download/")
                        || a.url
                            .starts_with("https://files.pythonhosted.org/packages/")
                );
                assert!(
                    a.size > 0 && a.sha.len() == 64 && a.sha.bytes().all(|b| b.is_ascii_hexdigit())
                );
                assert!(
                    a.files
                        .iter()
                        .all(|f| !f.contains(['/', '\\', ':']) && !f.contains(".."))
                );
            }
        }
    }
}
