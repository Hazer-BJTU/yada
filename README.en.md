# YADA · Yet Another Desktop Agent

[简体中文](README.md) · English

YADA is a Windows desktop assistant for a local [Simplex](https://github.com/Hazer-BJTU/simplex-cpp) Hub. The floating chat and desktop companion move independently. The companion supports custom artwork and changes poses while thinking, running tools or waiting for approval.

- Manage local sessions, models and tools. Review history, add instructions to a running task and approve tool calls.
- Use subprocesses, subagents and [desktop control](https://github.com/Hazer-BJTU/simplex-cpp/blob/v1.5.3/docs/deployment/computer-use.md) through Simplex, with separate permissions for screenshots, mouse and keyboard.
- Dictate in English or Chinese with live previews, automatic segmentation and global shortcuts.

## Requirements

- **Desktop** — Windows x64, WebView2 and the Visual C++ v14 x64 Redistributable.
- **Simplex** — Install matching Hub and Worker versions separately. The Hub requires x64 Node.js 22.18 or later and npm. YADA uses Panel v1 and Local launch profiles, tested with Simplex 1.5.3.

## Installation and configuration

Follow the [Simplex Windows installation guide](https://github.com/Hazer-BJTU/simplex-cpp/blob/v1.5.3/docs/getting-started/installation.md#windows). Use the [Hub deployment guide](https://github.com/Hazer-BJTU/simplex-cpp/blob/v1.5.3/docs/deployment/hub.md) and [configuration reference](https://github.com/Hazer-BJTU/simplex-cpp/blob/v1.5.3/docs/hub/configurations.md) to configure your model, credentials and local Worker, then run `simplex-hub.cmd`. With the [Tauri 2 Windows prerequisites](https://v2.tauri.app/start/prerequisites/) installed, run `npm ci` followed by `npm run build` in the repository root. Start `src-tauri/target/release/yada.exe` with the adjacent `asr/` directory intact. The default Hub address is `127.0.0.1:8800`. Match the port and optional `panel.token` to your Hub settings.

## Optional speech recognition

Local dictation uses [Sherpa-ONNX 2.0.4](https://github.com/k2-fsa/sherpa-onnx/releases/tag/v2.0.4) with ONNX Runtime 1.28.2. Zipformer streams a preview, Silero VAD detects pauses and SenseVoice INT8 refines each segment and adds punctuation. The client includes the CPU runtime. Models download on demand (622 MB). NVIDIA acceleration requires a CUDA 13–compatible driver and an extra 1.45 GB download. YADA falls back to CPU when the 500 MB VRAM budget is exceeded.

To override the defaults, set these environment variables to absolute paths before starting YADA.

| Variable | Purpose |
| --- | --- |
| `YADA_ASR_HOME` | Speech data directory. Defaults to `%LOCALAPPDATA%\io.github.hazer-bjtu.yada\speech`. Models go in `sherpa-v1/` and GPU libraries in `cuda-13-sherpa-2.0.4/`. |
| `YADA_ASR_CPU_DIR` | Custom CPU runtime directory. Defaults to `asr/` next to the app. Include the matching `yada-asr.exe` and compatible x64 copies of `sherpa-onnx-c-api.dll`, `onnxruntime.dll` and `onnxruntime_providers_shared.dll`. |

For offline setup, place the original files from the [dependency manifest](asr/assets.json) in `downloads/` under the speech data directory. The installer checks local files first and verifies SHA-256 hashes. Custom models must match the supported architectures and the manifest’s `dir` and `files` layout. Alternatives include `whisper-cli.exe` with a local model and an API compatible with `/v1/audio/transcriptions`.

The default companion and icon are AI-generated. [Whale companion artwork and credits](artwork/deepseek-whale/CREDITS.txt) · CC BY-NC-SA 4.0.
