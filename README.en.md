<p align="center">
  <img src="assets/yada.svg" alt="YADA · Yet Another Desktop Agent" width="520">
</p>

<p align="center">
  <a href="https://github.com/Hazer-BJTU/yada/releases"><strong>Download for Windows</strong></a> · <a href="README.md">简体中文</a>
</p>

YADA is a Windows desktop assistant for a local [Simplex](https://github.com/Hazer-BJTU/simplex-cpp) Hub. The floating chat and desktop companion move independently. The companion supports custom artwork and changes poses while thinking, running tools or waiting for approval.

- Manage local sessions, models and tools. Review history, add instructions to a running task and approve tool calls.
- Read Markdown replies, copy code and browse history by page. Customize the floating chat’s theme, opacity and text size, or let it hide when a task starts and reopen when it ends. Approvals and questions share a separate window.
- Speech bubbles show brief model-provided reasoning previews and tool activity. A status-only mode is available for screen sharing, since filtering can miss sensitive text.
- Choose from the models and reasoning levels your provider offers, and set tool approvals per session (ask, deny or approve). Changes apply to the next task. Follow-up messages keep the running task’s settings.
- Use subprocesses, subagents and [desktop control](https://github.com/Hazer-BJTU/simplex-cpp/blob/v1.5.3/docs/deployment/computer-use.md) through Simplex, with separate permissions for screenshots, mouse and keyboard.
- Dictate in English or Chinese with live previews, automatic segmentation and global shortcuts.

## Download and run

Download the Windows x64 edition from [GitHub Releases](https://github.com/Hazer-BJTU/yada/releases). Choose the `-setup.exe` installer or extract the entire portable `.zip` and run the app. Keep the `asr/` folder beside the executable.

The default edition includes the original companion and the whale companion. Files marked `no-third-party-characters` include only the original companion. Both editions accept individual PNG and WebP files and ZIP character packs.

- YADA requires the [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/en-us/microsoft-edge/webview2/#download) and the [Visual C++ v14 x64 Redistributable](https://aka.ms/vc14/vc_redist.x64.exe). The installer downloads WebView2 if it is missing.
- Install the [Simplex Hub and Worker](https://github.com/Hazer-BJTU/simplex-cpp/blob/v1.5.3/docs/getting-started/installation.md#windows) separately (tested with 1.5.3). The Hub requires x64 Node.js 22.18 or later. Follow the [Hub guide](https://github.com/Hazer-BJTU/simplex-cpp/blob/v1.5.3/docs/deployment/hub.md) to configure the model and credentials.

By default, YADA checks `127.0.0.1:8800` and connects to an existing Hub or starts one in the background if the port is free. Enter the panel token when connecting if `panel.token` is set. Windows encrypts saved environment variables for the current user. YADA passes them only to a Hub it starts, and workers and child processes may inherit them. Restart the managed Hub to apply changes.

## Character packs

A ZIP pack contains [`character.json`](artwork/default/character.json) and its images. The limit is 32 MiB per pack and 4 MiB per image, with a maximum side length of 4096 pixels. Each style needs only `poses.idle`, for example `"idle": "idle.png"`. Importing a pack with the same `id` updates its local copy.

The optional `credits` object has four plain-text fields named `author`, `source`, `license` and `notice`. A full statement can accompany the manifest as `CREDITS.txt`. See the [whale character pack](artwork/deepseek-whale).

## Local dictation with Sherpa-ONNX (optional)

Dictation requires the separate Sherpa-ONNX runtime and speech models. Streaming recognition, voice detection and correction stay loaded on one backend while dictation is enabled. Auto prefers CUDA and falls back to CPU for all three models if startup fails. Selecting CUDA or CPU fixes the backend. SenseVoice FP32 is recommended for CUDA.

**If unsure, choose CPU** and download `win-x64-shared-MD-Release-no-tts-lib`. For NVIDIA acceleration, match the GPU build to the CUDA runtime installed in your inference environment. Both GPU builds require cuDNN 9. Choose **CUDA 13** for the default uv commands below.

| Sherpa-ONNX 2.0.4 download | Detected directory | Environment variable | Validation |
| --- | --- | --- | --- |
| [CPU](https://github.com/k2-fsa/sherpa-onnx/releases/download/v2.0.4/sherpa-onnx-v2.0.4-win-x64-shared-MD-Release-no-tts-lib.tar.bz2) | `asr/cpu/lib/` | `YADA_ASR_CPU_DIR` | Inference tested |
| [CUDA 13 + cuDNN 9](https://github.com/k2-fsa/sherpa-onnx/releases/download/v2.0.4/sherpa-onnx-v2.0.4-cuda-13.x-cudnn-9.x-onnxruntime1.28.2-win-x64-cuda.tar.bz2) | `asr/cuda/lib/` | `YADA_ASR_CUDA_DIR` | Inference tested |
| [CUDA 12.8 + cuDNN 9](https://github.com/k2-fsa/sherpa-onnx/releases/download/v2.0.4/sherpa-onnx-v2.0.4-cuda-12.x-cudnn-9.x-onnxruntime1.28.2-win-x64-cuda.tar.bz2) | `asr/cuda/lib/` | `YADA_ASR_CUDA_DIR` | Dependency resolution only |

The [official builds](https://github.com/k2-fsa/sherpa-onnx/releases/tag/v2.0.4) above include ONNX Runtime 1.28.2 in `lib/`. Place that entire directory under `asr/cpu/` or `asr/cuda/` beside the app executable, or set the corresponding environment variable to the absolute path of `lib/`. Keep DLLs from different packages in separate directories.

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

YADA loads the DLLs directly without activating the environment or editing the system `PATH`. For a custom environment, point `YADA_CUDA_ENV` to the directory containing `pyvenv.cfg`. For CUDA 12.8, use a separate `cuda12` directory and replace the two requirements with `cuda-toolkit[cudart,cublas,cufft]==12.8.*` and `nvidia-cudnn-cu12>=9.17,<10`. The runtime check reports versions and the active inference device.

### Models

Choose versions of Zipformer, SenseVoice and Silero VAD independently. YADA downloads weights on demand and verifies SHA-256 hashes. You can also import the original files listed in the [model catalog](asr/models.json). Versions coexist in `models/asr/` beside the app, with a per-user fallback if that location is read-only. Set `YADA_ASR_HOME` to override the location. Existing `sherpa-v1/` models remain usable.

The app icon adapts the [Simplex logo](https://github.com/Hazer-BJTU/simplex-cpp/blob/v1.5.3/assets/simplex-logo-v4.svg) ([MIT license](src-tauri/icons/LICENSE.txt)). The default companion is AI-generated. [Whale companion artwork and credits](artwork/deepseek-whale/CREDITS.txt) · CC BY-NC-SA 4.0.
