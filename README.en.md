<p align="center">
  <img src="assets/yada.svg" alt="Yet Another Desktop Agent" width="774">
</p>

<p align="center">
  <a href="https://github.com/Hazer-BJTU/yada/releases"><strong>Download for Windows</strong></a> · <a href="README.md">简体中文</a>
</p>

YADA is a Windows desktop assistant for a local [Simplex](https://github.com/Hazer-BJTU/simplex-cpp) Hub. The floating chat and desktop companion move independently. The companion supports custom artwork and changes poses while thinking, running tools or waiting for approval.

- Manage local sessions, models and tools. Review history, add instructions to a running task and approve tool calls. When the session is idle, compact its context and review the summary without losing your draft.
- Approval previews highlight PowerShell 7 commands and Git operations in the original text, with explanations and argument details available on demand. Text edits show line and inline differences. These text-based hints leave the approval policy unchanged.
- Read Markdown replies, copy code and browse history by page. Customize the floating chat’s theme, opacity and text size, or let it hide when a task starts and reopen when it ends. Approvals and questions share a separate window.
- The companion changes poses while reading, editing, running commands and coordinating subagents. Longer thinking periods include subtle variations. Speech bubbles can show reasoning previews and tool activity or just task status. Filtering can miss sensitive text.
- Choose from the models and reasoning levels your provider offers, and set tool approvals per session (ask, deny or approve). Changes apply to the next task. Follow-up messages keep the running task’s settings.
- Use subprocesses, subagents and [desktop control](https://github.com/Hazer-BJTU/simplex-cpp/blob/v1.5.3/docs/deployment/computer-use.md) through Simplex, with separate permissions for screenshots, mouse and keyboard.
- Dictate in English or Chinese with live previews, automatic segmentation and global shortcuts.

## Download and run

Download the Windows x64 edition from [GitHub Releases](https://github.com/Hazer-BJTU/yada/releases). Choose the `-setup.exe` installer or extract the entire portable `.zip` and run the app. Keep the `asr/` folder beside the executable.

The assistant shows its status with text and emoticons by default. The standard edition also includes anime and chibi versions of the whale companion. Files marked `no-third-party-characters` contain no character images. Both editions accept individual PNG and WebP files and ZIP character packs.

- YADA requires the [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/en-us/microsoft-edge/webview2/#download) and the [Visual C++ v14 x64 Redistributable](https://aka.ms/vc14/vc_redist.x64.exe). The installer downloads WebView2 if it is missing.
- Install the [Simplex Hub and Worker](https://github.com/Hazer-BJTU/simplex-cpp/blob/v1.5.3/docs/getting-started/installation.md#windows) separately (tested with 1.5.3). The Hub requires x64 Node.js 22.18 or later. Follow the [Hub guide](https://github.com/Hazer-BJTU/simplex-cpp/blob/v1.5.3/docs/deployment/hub.md) to configure the model and credentials.

By default, YADA checks `127.0.0.1:8800` and connects to an existing Hub or starts one in the background if the port is free. Enter the panel token when connecting if `panel.token` is set. Windows encrypts saved environment variables for the current user. YADA passes them only to a Hub it starts, and workers and child processes may inherit them. Restart the managed Hub to apply changes.

## Character packs

A ZIP pack contains [`character.json`](artwork/deepseek-whale/character.json) and its PNG or WebP images. The limit is 32 MiB per pack and 4 MiB per image, with a maximum side length of 4096 pixels. YADA also imports v1 packs and individual images. Importing a pack with the same `id` updates its local copy.

In a v2 pack, each style lists relative image paths in `assets`, defines poses from individual images or sprite sheets in `frames`, and maps behaviors to poses in `bindings`. Only `idle.default` is required. Missing behaviors fall back to a related pose or the default stance.

The optional `credits` object has four plain-text fields named `author`, `source`, `license` and `notice`. A full statement can accompany the manifest as `CREDITS.txt`. See the [whale character pack](artwork/deepseek-whale).

## Local dictation with Sherpa-ONNX (optional)

Dictation runs locally on the CPU. Models stay in memory while dictation is enabled. Threads sleep when idle. Turning off dictation releases the models. No Python or GPU runtime is required.

Download the [Sherpa-ONNX 2.0.4 Windows x64 CPU shared libraries](https://github.com/k2-fsa/sherpa-onnx/releases/download/v2.0.4/sherpa-onnx-v2.0.4-win-x64-shared-MD-Release-no-tts-lib.tar.bz2), which include ONNX Runtime 1.28.2. Place the entire extracted `lib/` folder under `asr/cpu/` beside the app so that `asr/cpu/lib/` contains `sherpa-onnx-c-api.dll` and `onnxruntime.dll`. You can also set `YADA_ASR_CPU_DIR` to the absolute path of `lib/`.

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

</details>

### Models

The recommended combination uses Zipformer 14M for live Chinese previews, Silero VAD v5 for segmentation and Qwen3-ASR 0.6B INT8 for final transcription of mixed Chinese and English. Choose Zipformer Small for bilingual previews or SenseVoice INT8 for lower latency and memory use.

Select each model independently. YADA downloads weights on demand and verifies SHA-256 hashes. You can also import the original files listed in the [model catalog](asr/models.json). Versions coexist in `models/asr/` beside the app, with a per-user fallback if that location is read-only. Set `YADA_ASR_HOME` to override the location. Existing `sherpa-v1/` models remain usable.

## License

YADA's source code and documentation are available under the [MIT License](LICENSE). The app icon adapts the [Simplex logo](https://github.com/Hazer-BJTU/simplex-cpp/blob/v1.5.3/assets/simplex-logo-v4.svg) and retains its [original MIT license](src-tauri/icons/LICENSE.txt).

The standard edition includes [AI-assisted redraws of the whale companion](artwork/deepseek-whale/CREDITS.txt), licensed separately under [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) for noncommercial use only. Give credit when sharing the artwork and use the same license for adaptations you share. The `no-third-party-characters` edition omits these illustrations.
