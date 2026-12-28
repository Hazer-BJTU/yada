//! Private, single-user pipe protocol. Audio and transcripts never go to disk.
mod runtime;
use base64::{Engine, engine::general_purpose::STANDARD};
use serde::Deserialize;
use serde_json::{Value, json};
use sherpa_onnx::{
    OfflineRecognizer, OfflineRecognizerConfig, OnlineRecognizer, OnlineRecognizerConfig,
    OnlineStream, SileroVadModelConfig, VadModelConfig, VoiceActivityDetector,
};
use std::path::{Path, PathBuf};
use std::{
    io::{self, BufRead, Write},
    sync::mpsc::{SyncSender, sync_channel},
    thread,
};

const RATE: i32 = 16_000;
const QWEN_PROMPT: &str = "如实转写，保留 GitHub、CUDA、DeepSeek 等术语。";

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "lowercase")]
enum Command {
    Start { id: String },
    Audio { id: String, data: String },
    Finish { id: String },
    Cancel { id: String },
}

fn emit(event: Value) {
    let mut out = io::stdout().lock();
    if writeln!(out, "{event}").and_then(|_| out.flush()).is_err() {
        std::process::exit(0);
    }
}

fn online_model(provider: &str, dir: &Path) -> OnlineRecognizer {
    let mut config = OnlineRecognizerConfig::default();
    let model = &mut config.model_config;
    model.transducer.encoder = Some(
        dir.join("encoder-epoch-99-avg-1.onnx")
            .to_string_lossy()
            .into_owned(),
    );
    model.transducer.decoder = Some(
        dir.join("decoder-epoch-99-avg-1.onnx")
            .to_string_lossy()
            .into_owned(),
    );
    model.transducer.joiner = Some(
        dir.join("joiner-epoch-99-avg-1.onnx")
            .to_string_lossy()
            .into_owned(),
    );
    model.tokens = Some(dir.join("tokens.txt").to_string_lossy().into_owned());
    model.provider = Some(provider.into());
    model.num_threads = 2;
    config.decoding_method = Some("greedy_search".into());
    let model = OnlineRecognizer::create(&config).expect("Zipformer");
    let stream = model.create_stream();
    stream.accept_waveform(RATE, &[0.0; 16000]);
    while model.is_ready(&stream) {
        model.decode(&stream);
    }
    model
}

fn detector(provider: &str, vad: &Path) -> VoiceActivityDetector {
    let config = VadModelConfig {
        silero_vad: SileroVadModelConfig {
            model: Some(vad.to_string_lossy().into_owned()),
            threshold: 0.45,
            min_silence_duration: 0.6,
            min_speech_duration: 0.15,
            window_size: 512,
            max_speech_duration: 18.0,
        },
        sample_rate: RATE,
        num_threads: 1,
        provider: Some(provider.into()),
        ..Default::default()
    };
    let detector = VoiceActivityDetector::create(&config, 30.0).expect("Silero VAD");
    detector.accept_waveform(&[0.0; 1024]);
    detector.reset();
    detector
}

enum Work {
    Speech {
        id: String,
        index: usize,
        audio: Vec<f32>,
    },
    Finish(String),
}

fn qwen_language(language: &str) -> Option<&'static str> {
    match language {
        "zh" => Some("Chinese"),
        "en" => Some("English"),
        "ja" => Some("Japanese"),
        "ko" => Some("Korean"),
        _ => None,
    }
}

#[test]
fn qwen_uses_full_language_names_and_keeps_auto_unconstrained() {
    assert_eq!(qwen_language("auto"), None);
    assert_eq!(qwen_language("zh"), Some("Chinese"));
    assert_eq!(qwen_language("en"), Some("English"));
    assert_eq!(qwen_language("ja"), Some("Japanese"));
    assert_eq!(qwen_language("ko"), Some("Korean"));
}

fn refinement_config(provider: &str, language: &str, dir: &Path) -> OfflineRecognizerConfig {
    let mut config = OfflineRecognizerConfig::default();
    let model = &mut config.model_config;
    let path = |file: &str| Some(dir.join(file).to_string_lossy().into_owned());
    if dir.join("decoder.int8.onnx").is_file() {
        let qwen = &mut model.qwen3_asr;
        qwen.conv_frontend = path("conv_frontend.onnx");
        qwen.encoder = path("encoder.int8.onnx");
        qwen.decoder = path("decoder.int8.onnx");
        qwen.tokenizer = path("tokenizer");
        // Sherpa places hotwords in Qwen's system prompt.
        qwen.hotwords = Some(QWEN_PROMPT.into());
    } else {
        model.sense_voice.model = path(if dir.join("model.onnx").is_file() {
            "model.onnx"
        } else {
            "model.int8.onnx"
        });
        model.sense_voice.language = Some(language.into());
        model.sense_voice.use_itn = true;
        model.tokens = path("tokens.txt");
    }
    model.provider = Some(provider.into());
    model.num_threads = 4;
    config.decoding_method = Some("greedy_search".into());
    config
}

fn refiner(provider: &str, language: &str, dir: &Path) -> SyncSender<Work> {
    let config = refinement_config(provider, language, dir);
    let language = config
        .model_config
        .qwen3_asr
        .decoder
        .as_ref()
        .and_then(|_| qwen_language(language));
    let recognizer = OfflineRecognizer::create(&config).expect("offline ASR");
    let decode = move |audio: &[f32]| {
        let stream = recognizer.create_stream();
        if let Some(language) = language {
            stream.set_option("language", language);
        }
        stream.accept_waveform(RATE, audio);
        recognizer.decode(&stream);
        stream.get_result().map(|r| r.text).unwrap_or_default()
    };
    decode(&[0.0; 16000]);
    // The same FIFO carries the finish fence. The main thread can already
    // decode the next sentence while the offline model refines the previous one.
    let (tx, rx) = sync_channel(2);
    thread::spawn(move || {
        for work in rx {
            match work {
                Work::Speech { id, index, audio } => {
                    let text = decode(&audio);
                    emit(json!({"kind":"refined", "id":id, "index":index, "text":text.trim()}));
                }
                Work::Finish(id) => emit(json!({"kind":"done", "id":id})),
            }
        }
    });
    tx
}

struct Recording {
    id: String,
    stream: OnlineStream,
    index: usize,
    elapsed: usize,
    last: String,
}

impl Recording {
    fn accept(
        &mut self,
        samples: &[f32],
        online: &OnlineRecognizer,
        vad: &VoiceActivityDetector,
        queue: &SyncSender<Work>,
        end: bool,
    ) {
        self.elapsed += samples.len();
        self.stream.accept_waveform(RATE, samples);
        vad.accept_waveform(samples);
        // Bound both streams even when there is no gap at all, or no speech.
        let boundary = end || self.elapsed >= 24 * RATE as usize;
        if boundary {
            self.stream.input_finished();
            vad.flush();
        }
        while online.is_ready(&self.stream) {
            online.decode(&self.stream);
        }
        if let Some(result) = online.get_result(&self.stream) {
            let text = result.text.trim();
            if !text.is_empty() && text != self.last {
                text.clone_into(&mut self.last);
                emit(json!({"kind":"partial", "id":self.id, "index":self.index, "text":text}));
            }
        }
        let mut split = boundary;
        while let Some(segment) = vad.front() {
            let audio = segment.samples().to_vec();
            vad.pop();
            if !audio.is_empty() {
                queue
                    .send(Work::Speech {
                        id: self.id.clone(),
                        index: self.index,
                        audio,
                    })
                    .expect("refiner");
                self.index += 1;
                split = true;
            }
        }
        if split && !end {
            if boundary {
                vad.reset();
            }
            self.stream = online.create_stream();
            self.elapsed = 0;
            self.last.clear();
        }
    }
}

fn main() {
    let mut args = std::env::args_os().skip(1);
    let language = args.next().unwrap().into_string().unwrap();
    let lib = PathBuf::from(args.next().unwrap());
    let stream = PathBuf::from(args.next().unwrap());
    let refinement = PathBuf::from(args.next().unwrap());
    let vad_file = PathBuf::from(args.next().unwrap());
    let config = PathBuf::from(args.next().unwrap());
    if let Err(text) = runtime::load(&lib) {
        emit(json!({"kind":"error","text":text}));
        return;
    }
    let provider = format!("cpu:{}", config.display());
    let online = online_model(&provider, &stream);
    let vad = detector(&provider, &vad_file);
    let queue = refiner(&provider, &language, &refinement);
    emit(
        json!({"kind":"ready","device":"cpu","sherpa":sherpa_onnx::version(),"onnx":sherpa_onnx::onnxruntime_version()}),
    );
    let mut active: Option<Recording> = None;
    for line in io::stdin().lock().lines().map_while(Result::ok) {
        match serde_json::from_str::<Command>(&line).expect("protocol") {
            Command::Start { id } => {
                vad.reset();
                active = Some(Recording {
                    id,
                    stream: online.create_stream(),
                    index: 0,
                    elapsed: 0,
                    last: String::new(),
                });
            }
            Command::Audio { id, data } => {
                if let Some(job) = active.as_mut().filter(|j| j.id == id) {
                    let bytes = STANDARD.decode(data).expect("PCM16");
                    let pcm: Vec<f32> = bytes
                        .as_chunks::<2>()
                        .0
                        .iter()
                        .map(|p| i16::from_le_bytes(*p) as f32 / 32768.0)
                        .collect();
                    job.accept(&pcm, &online, &vad, &queue, false);
                }
            }
            Command::Finish { id } => {
                if let Some(mut job) = active.take_if(|j| j.id == id) {
                    job.accept(&[0.0; 12000], &online, &vad, &queue, true);
                    queue.send(Work::Finish(id)).expect("refiner");
                }
            }
            Command::Cancel { id } => {
                active.take_if(|j| j.id == id);
            }
        }
    }
}
