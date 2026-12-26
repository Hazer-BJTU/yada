use base64::{Engine, engine::general_purpose::STANDARD};
use reqwest::{Client, Url, multipart};
use serde::Deserialize;
use std::{path::Path, process::Stdio, time::Duration};
use tokio::{process::Command, time::timeout};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Voice {
    pub mode: String,
    pub language: String,
    pub executable: String,
    pub model_path: String,
    pub endpoint: String,
    pub model: String,
    pub key: String,
}

fn validate_url(endpoint: &str) -> Result<Url, String> {
    let url = Url::parse(endpoint).map_err(|_| "请填写完整的转写接口地址")?;
    let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
    if !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || !(url.scheme() == "https" || (local && url.scheme() == "http"))
    {
        return Err("转写接口需使用 HTTPS 或本机 HTTP，鉴权信息请单独填写".into());
    }
    Ok(url)
}

fn validate_wave(audio: &[u8]) -> Result<(), String> {
    if audio.len() <= 44
        || audio.len() > 3_200_044
        || &audio[..4] != b"RIFF"
        || &audio[8..16] != b"WAVEfmt "
        || audio[20..24] != [1, 0, 1, 0]
        || audio[24..28] != 16000u32.to_le_bytes()
        || audio[34..36] != [16, 0]
        || &audio[36..40] != b"data"
        || audio[40..44] != ((audio.len() - 44) as u32).to_le_bytes()
    {
        return Err("录音无效或超过长度限制".into());
    }
    Ok(())
}

async fn recognize(options: Voice, audio: Vec<u8>) -> Result<String, String> {
    validate_wave(&audio)?;
    let lang = options.language.as_str();
    if !matches!(lang, "auto" | "zh" | "en" | "ja" | "ko") {
        return Err("语言选项无效".into());
    }
    let result = match options.mode.as_str() {
        "local" => {
            let program = Path::new(&options.executable);
            let model = Path::new(&options.model_path);
            if !program.is_absolute()
                || !program.is_file()
                || !program
                    .file_name()
                    .is_some_and(|s| s.eq_ignore_ascii_case("whisper-cli.exe"))
                || !model.is_absolute()
                || !model.is_file()
            {
                return Err("请选择受信任的 whisper-cli.exe 和本地模型文件".into());
            }
            let dir = tempfile::tempdir().map_err(|_| "无法创建录音临时目录")?;
            let wave = dir.path().join("speech.wav");
            std::fs::write(&wave, audio).map_err(|_| "无法写入临时录音")?;
            let mut cli = Command::new(program);
            cli.current_dir(dir.path())
                .arg("-m")
                .arg(model)
                .arg("-f")
                .arg(wave)
                .args(["-l", lang, "-nt", "-otxt", "-of", "result"])
                .creation_flags(0x08000000)
                .kill_on_drop(true)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null());
            let status = timeout(Duration::from_secs(180), cli.status())
                .await
                .map_err(|_| "本地转写超时")?
                .map_err(|_| "无法启动 whisper-cli.exe")?;
            if !status.success() {
                return Err("本地转写失败，请检查模型与 whisper.cpp 运行库".into());
            }
            std::fs::read_to_string(dir.path().join("result.txt"))
                .map_err(|_| "本地转写没有产生文本")?
        }
        "api" => {
            let url = validate_url(&options.endpoint)?;
            if options.model.trim().is_empty() {
                return Err("请设置语音识别模型名".into());
            }
            let file = multipart::Part::bytes(audio)
                .file_name("speech.wav")
                .mime_str("audio/wav")
                .map_err(|_| "音频编码出错")?;
            let mut form = multipart::Form::new()
                .part("file", file)
                .text("model", options.model);
            if lang != "auto" {
                form = form.text("language", lang.to_owned());
            }
            let client = Client::builder()
                .timeout(Duration::from_secs(90))
                .redirect(reqwest::redirect::Policy::none())
                .build()
                .map_err(|_| "无法初始化语音服务")?;
            let mut req = client.post(url).multipart(form);
            let key = options.key;
            if !key.is_empty() {
                req = req.bearer_auth(key);
            }
            let res = req.send().await.map_err(|_| "无法连接语音服务")?;
            if !res.status().is_success() {
                return Err(format!("转写服务返回 HTTP {}", res.status().as_u16()));
            }
            let body: serde_json::Value = res.json().await.map_err(|_| "转写接口应返回 JSON")?;
            body["text"]
                .as_str()
                .ok_or("响应没有 text 字段")?
                .to_string()
        }
        _ => return Err("请先设置语音输入".into()),
    };
    let text = result.trim_start_matches('\u{feff}').trim();
    if text.is_empty() {
        return Err("未识别到语音".into());
    }
    Ok(text.to_owned())
}

#[tauri::command]
pub async fn transcribe(
    window: tauri::WebviewWindow,
    options: Voice,
    audio: String,
) -> Result<String, String> {
    if window.label() != "main" || audio.len() > 4_300_000 {
        return Err("无效的转写请求".into());
    }
    recognize(options, STANDARD.decode(audio).map_err(|_| "录音损坏")?).await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn restricted_endpoints() {
        assert!(validate_url("http://127.0.0.1:8000/v1/audio/transcriptions").is_ok());
        assert!(validate_url("https://voice.example.org/transcriptions").is_ok());
        for u in [
            "file:///x",
            "http://remote.test/",
            "https://key@remote.test/",
            "https://host/path?key=abc",
        ] {
            assert!(validate_url(u).is_err());
        }
        assert!(validate_wave(b"RIFF").is_err());
    }
}
