# <img src="src-tauri/icons/icon.svg" width="44" height="44" align="middle" alt="" /> YADA · Yet Another Desktop Agent

[简体中文](README.md) · English

YADA is a Windows desktop assistant for a local [Simplex](https://github.com/Hazer-BJTU/simplex-cpp) Hub. The floating chat and desktop companion move independently. The companion supports custom artwork and changes poses while thinking, running tools or waiting for approval.

- Manage local sessions, models and tools. Review history, add instructions to a running task and approve tool calls.
- Read Markdown replies, copy code and browse chat history by page. Customize the floating chat’s theme, opacity and text size. Approvals and questions share a separate window that docks alongside the chat.
- Speech bubbles show brief model-provided reasoning previews and tool activity. A status-only mode is available for screen sharing, since filtering can miss sensitive text.
- Choose from the models and reasoning levels your provider offers, and set tool approvals per session (ask, deny or approve). Changes apply to the next task. Follow-up messages keep the running task’s settings.
- Use subprocesses, subagents and [desktop control](https://github.com/Hazer-BJTU/simplex-cpp/blob/v1.5.3/docs/deployment/computer-use.md) through Simplex, with separate permissions for screenshots, mouse and keyboard.
- Dictate in English or Chinese with live previews, automatic segmentation and global shortcuts.

## Installation and configuration

YADA requires Windows x64, WebView2, the Visual C++ v14 x64 Redistributable and a separate [Simplex Hub and Worker installation](https://github.com/Hazer-BJTU/simplex-cpp/blob/v1.5.3/docs/getting-started/installation.md#windows) (tested with 1.5.3). Follow the [Hub guide](https://github.com/Hazer-BJTU/simplex-cpp/blob/v1.5.3/docs/deployment/hub.md) to configure the model and credentials, then run `simplex-hub.cmd`. With the [Tauri 2 Windows prerequisites](https://v2.tauri.app/start/prerequisites/) in place, run `npm ci` followed by `npm run build` in the repository root. Start `src-tauri/target/release/yada.exe` with the adjacent `asr/` directory intact. The default address is `127.0.0.1:8800`. Match the port and optional `panel.token` to your Hub settings.

## Local dictation (optional)

### Sherpa-ONNX

**If unsure, choose CPU** and download `win-x64-shared-MD-Release-no-tts-lib`. For NVIDIA acceleration, match the GPU build to the CUDA runtime installed in your inference environment. Both GPU builds require cuDNN 9. Choose **CUDA 13** for the default uv commands below.

| Sherpa-ONNX 2.0.4 download | Detected directory | Environment variable | Validation |
| --- | --- | --- | --- |
| [CPU](https://github.com/k2-fsa/sherpa-onnx/releases/download/v2.0.4/sherpa-onnx-v2.0.4-win-x64-shared-MD-Release-no-tts-lib.tar.bz2) | `asr/cpu/lib/` | `YADA_ASR_CPU_DIR` | Inference tested |
| [CUDA 13 + cuDNN 9](https://github.com/k2-fsa/sherpa-onnx/releases/download/v2.0.4/sherpa-onnx-v2.0.4-cuda-13.x-cudnn-9.x-onnxruntime1.28.2-win-x64-cuda.tar.bz2) | `asr/cuda/lib/` | `YADA_ASR_CUDA_DIR` | Inference tested |
| [CUDA 12.8 + cuDNN 9](https://github.com/k2-fsa/sherpa-onnx/releases/download/v2.0.4/sherpa-onnx-v2.0.4-cuda-12.x-cudnn-9.x-onnxruntime1.28.2-win-x64-cuda.tar.bz2) | `asr/cuda/lib/` | `YADA_ASR_CUDA_DIR` | Dependency resolution only |

The [official builds](https://github.com/k2-fsa/sherpa-onnx/releases/tag/v2.0.4) above include ONNX Runtime 1.28.2 in `lib/`. Place that entire directory under `asr/cpu/` or `asr/cuda/` beside `yada.exe`, or set the corresponding environment variable to the absolute path of `lib/`. Keep DLLs from different packages in separate directories.

<details>
<summary>How to read Sherpa-ONNX release filenames</summary>

Consider `sherpa-onnx-v2.0.4-win-x64-shared-MD-Release-no-tts-lib.tar.bz2`.

| Filename segment | Meaning and recommendation |
| --- | --- |
| `v2.0.4` | The Sherpa-ONNX version. Speech models are versioned separately. |
| `win-x64` | Matches YADA’s Windows x86-64 architecture. Skip `win-x86` (32-bit) and `win-arm64`. |
| `shared` / `static` | For CPU, choose `shared` for the DLLs YADA loads at runtime. The `static` libraries are for linking at build time. |
| [`MD` / `MT`](https://learn.microsoft.com/en-us/cpp/build/reference/md-mt-ld-use-run-time-library) | How the Microsoft C/C++ runtime is linked. `MD` links dynamically and `MT` statically. YADA has been tested with `MD`. |
| `Release` | Choose the optimized `Release` build for everyday use. `MinSizeRel` favors size, `RelWithDebInfo` retains debugging information and `Debug` is for debugging. |
| `no-tts` | Omits text-to-speech while retaining speech recognition. Suitable for dictation. |
| `-lib` | Libraries only. Full archives without this suffix also contain command-line tools and headers. YADA uses native shared libraries, so skip `jni`, `.jar` and `.whl`. |

**CUDA packages use a different naming scheme.** For example, `cuda-13.x-cudnn-9.x-onnxruntime1.28.2-win-x64-cuda` identifies the CUDA, cuDNN and bundled ONNX Runtime versions. These packages include DLLs even though `shared` is omitted. The [ONNX Runtime requirements](https://onnxruntime.ai/docs/execution-providers/CUDA-ExecutionProvider.html#requirements) for the `cuda-12.x` build above specify CUDA 12.8 or a later 12.x release.

Check for `sherpa-onnx-c-api.dll` and `onnxruntime.dll` in `lib/`. CUDA builds also require `onnxruntime_providers_shared.dll` and `onnxruntime_providers_cuda.dll`.

</details>

### NVIDIA acceleration (optional)

CPU dictation works without Python. For GPU inference, use a compatible NVIDIA driver and confirm [uv](https://docs.astral.sh/uv/) is available with `uv --version`. Run these PowerShell commands to let uv manage Python and an isolated CUDA 13 environment.

```powershell
$venv = "$env:LOCALAPPDATA\YADA\envs\cuda13"
uv python install 3.12 --no-bin --no-registry
uv venv --managed-python --python 3.12 $venv
uv pip install --python "$venv\Scripts\python.exe" --only-binary :all: `
  "cuda-toolkit[cudart,cublas,cufft]==13.0.*" "nvidia-cudnn-cu13>=9.17,<10"
```

YADA loads the DLLs directly without activating the environment or editing the system `PATH`. For a custom environment, point `YADA_CUDA_ENV` to the directory containing `pyvenv.cfg`. For CUDA 12.8, use a separate `cuda12` directory and replace the two requirements with `cuda-toolkit[cudart,cublas,cufft]==12.8.*` and `nvidia-cudnn-cu12>=9.17,<10`. The runtime check reports versions and the active inference device. The GPU memory budget is 500 MB.

### Models

Choose versions of Zipformer, SenseVoice and Silero VAD independently. YADA downloads weights on demand and verifies SHA-256 hashes. You can also import the original files listed in the [model catalog](asr/models.json). Versions coexist in `models/asr/` beside the app, with a per-user fallback if that location is read-only. Set `YADA_ASR_HOME` to override the location. Existing `sherpa-v1/` models remain usable.

Other options include local `whisper-cli.exe` and a transcription API compatible with `/v1/audio/transcriptions`.

The app icon adapts the [Simplex logo](https://github.com/Hazer-BJTU/simplex-cpp/blob/v1.5.3/assets/simplex-logo-v4.svg) ([MIT license](src-tauri/icons/LICENSE.txt)). The default companion is AI-generated. [Whale companion artwork and credits](artwork/deepseek-whale/CREDITS.txt) · CC BY-NC-SA 4.0.
