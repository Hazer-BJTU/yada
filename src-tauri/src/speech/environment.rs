use serde::Deserialize;
use std::{
    env,
    ffi::OsString,
    fs,
    path::{Path, PathBuf},
};
use tauri::{Manager, WebviewWindow};

#[derive(Clone, Debug, Default, Deserialize, PartialEq, Eq)]
#[serde(default, rename_all = "camelCase")]
pub struct Options {
    pub stream: String,
    pub sense: String,
    pub vad: String,
    pub model_dir: String,
    pub cpu_dir: String,
    pub cuda_dir: String,
    pub cuda_env: String,
}

pub struct Paths {
    pub home: PathBuf,
    pub models: PathBuf,
    pub allow_legacy: bool,
    pub fallback: bool,
    pub app: PathBuf,
    local: PathBuf,
}

fn directory(name: &str, value: Option<OsString>) -> Result<Option<PathBuf>, String> {
    let Some(value) = value.filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    let dir = PathBuf::from(value);
    if !dir.is_absolute() {
        return Err(format!("{name} 需要绝对路径"));
    }
    Ok(Some(dir))
}

fn setting(name: &str, value: &str) -> Result<Option<PathBuf>, String> {
    directory(
        name,
        if value.is_empty() {
            env::var_os(name)
        } else {
            Some(value.into())
        },
    )
}

fn writable(path: &Path) -> bool {
    path.ancestors()
        .find(|p| p.exists())
        .is_some_and(|dir| tempfile::tempfile_in(dir).is_ok())
}

impl Paths {
    pub fn new(window: &WebviewWindow, opts: &Options) -> Result<Self, String> {
        let app = env::current_exe()
            .map_err(|e| e.to_string())?
            .parent()
            .ok_or("找不到应用目录")?
            .to_owned();
        let local = window.path().local_data_dir().map_err(|e| e.to_string())?;
        let custom = setting("YADA_ASR_HOME", "")?;
        let home = custom.clone().unwrap_or(
            window
                .path()
                .app_local_data_dir()
                .map_err(|e| e.to_string())?
                .join("speech"),
        );
        let preferred = app.join("models").join("asr");
        let override_dir = directory("模型目录", Some(opts.model_dir.clone().into()))?.or(custom);
        let fallback = override_dir.is_none() && !writable(&preferred);
        let models = override_dir.unwrap_or_else(|| {
            if fallback {
                home.join("models")
            } else {
                preferred
            }
        });
        Ok(Self {
            app,
            local,
            home,
            models,
            allow_legacy: opts.model_dir.is_empty(),
            fallback,
        })
    }

    #[cfg(test)]
    pub fn test(dir: &Path) -> Self {
        Self {
            app: dir.into(),
            home: dir.into(),
            local: dir.into(),
            models: dir.join("models"),
            allow_legacy: true,
            fallback: false,
        }
    }

    pub fn helper(&self) -> PathBuf {
        self.app.join("asr").join("yada-asr.exe")
    }

    pub fn libraries(&self, opts: &Options, cuda: bool) -> Result<PathBuf, String> {
        let (var, chosen) = if cuda {
            ("YADA_ASR_CUDA_DIR", &opts.cuda_dir)
        } else {
            ("YADA_ASR_CPU_DIR", &opts.cpu_dir)
        };
        if let Some(dir) = setting(var, chosen)? {
            return runtime_dir(&dir, cuda);
        }
        let base = self.app.join("asr");
        let candidates = if cuda {
            [
                base.join("cuda"),
                base,
                self.home.join("cuda-13-sherpa-2.0.4"),
            ]
        } else {
            [base.join("cpu"), base, self.home.join("cpu")]
        };
        candidates
            .iter()
            .find_map(|dir| runtime_dir(dir, cuda).ok())
            .ok_or_else(|| {
                format!(
                    "未找到 Sherpa-ONNX {} 运行库",
                    if cuda { "CUDA" } else { "CPU" }
                )
            })
    }

    pub fn environment(
        &self,
        opts: &Options,
        lib: Option<&Path>,
    ) -> Result<Option<PathBuf>, String> {
        let chosen = setting("YADA_CUDA_ENV", &opts.cuda_env)?;
        if lib.is_some_and(has_cuda_dll) {
            // Do not mix e.g. a previously installed multi-DLL kit with a venv.
            if chosen.is_some() {
                return Err("该运行库目录已包含 NVIDIA DLL。要使用 uv 环境，请选择干净的 Sherpa CUDA 目录。".into());
            }
            return Ok(None);
        }
        if let Some(dir) = chosen {
            if !dir.join("pyvenv.cfg").is_file() {
                return Err("请选择包含 pyvenv.cfg 的 uv 环境目录".into());
            }
            return Ok(Some(dir));
        }
        if env::var_os("YADA_ASR_DLL_DIRS").is_some() {
            return Ok(None);
        }
        Ok(["cuda13", "cuda12"]
            .iter()
            .map(|s| self.local.join("YADA").join("envs").join(s))
            .find(|dir| dir.join("pyvenv.cfg").is_file()))
    }

    pub fn dll_dirs(&self, opts: &Options, lib: &Path) -> Result<Vec<PathBuf>, String> {
        if let Some(venv) = self.environment(opts, Some(lib))? {
            let dirs = nvidia_bins(&venv);
            if dirs.is_empty() {
                return Err("uv 环境中未找到 NVIDIA DLL，请检查 CUDA 和 cuDNN 包".into());
            }
            return Ok(dirs);
        }
        if has_cuda_dll(lib) {
            return Ok(vec![]);
        }
        let mut dirs = vec![];
        if let Some(extra) = env::var_os("YADA_ASR_DLL_DIRS") {
            for dir in env::split_paths(&extra) {
                if !dir.is_absolute() || !dir.is_dir() {
                    return Err("YADA_ASR_DLL_DIRS 包含无效目录".into());
                }
                dirs.push(dir)
            }
        }
        if !dirs.is_empty() {
            return Ok(dirs);
        }
        if let Some(base) = env::var_os("CUDA_PATH") {
            let bin = PathBuf::from(base).join("bin");
            dirs.extend([bin.join("x64"), bin]);
        }
        dirs.extend(env::split_paths(&env::var_os("PATH").unwrap_or_default()));
        dirs.retain(|p| p.is_absolute() && has_cuda_dll(p));
        Ok(dirs)
    }
}

// Read metadata only. Do not execute an interpreter from a selected directory.
pub fn environment_summary(venv: &Path) -> String {
    let mut versions = Vec::new();
    if let Ok(config) = fs::read_to_string(venv.join("pyvenv.cfg")) {
        for line in config.lines() {
            if let Some((key, value)) = line.split_once('=') {
                match key.trim() {
                    "uv" => versions.push(format!("uv {}", value.trim())),
                    "version_info" => versions.push(format!("Python {}", value.trim())),
                    _ => {}
                }
            }
        }
    }
    let mut packages = vec![];
    for package in fs::read_dir(venv.join("Lib/site-packages"))
        .into_iter()
        .flatten()
        .flatten()
    {
        let name = package.file_name();
        if let Some(name) = name.to_str().and_then(|s| s.strip_suffix(".dist-info"))
            && let Some((pkg, version)) = name.split_once('-')
        {
            match pkg {
                "cuda_toolkit" => packages.push(format!("CUDA {version}")),
                "nvidia_cudnn_cu13" | "nvidia_cudnn_cu12" => {
                    packages.push(format!("cuDNN {version}"))
                }
                _ => {}
            }
        }
    }
    packages.sort();
    versions.extend(packages);
    if nvidia_bins(venv).is_empty() {
        versions.push("缺少 NVIDIA DLL".into())
    }
    versions.join(" · ")
}

fn runtime_dir(dir: &Path, cuda: bool) -> Result<PathBuf, String> {
    let dir = if dir.join("lib").join("sherpa-onnx-c-api.dll").is_file() {
        dir.join("lib")
    } else {
        dir.to_owned()
    };
    for dll in ["sherpa-onnx-c-api.dll", "onnxruntime.dll"] {
        if !dir.join(dll).is_file() {
            return Err(format!("{} 缺少 {dll}", dir.display()));
        }
    }
    if cuda {
        for dll in [
            "onnxruntime_providers_shared.dll",
            "onnxruntime_providers_cuda.dll",
        ] {
            if !dir.join(dll).is_file() {
                return Err(format!("CUDA 运行库缺少 {dll}"));
            }
        }
    }
    Ok(dir)
}

fn has_cuda_dll(dir: &Path) -> bool {
    fs::read_dir(dir).into_iter().flatten().flatten().any(|f| {
        let name = f.file_name().to_string_lossy().to_ascii_lowercase();
        name.ends_with(".dll")
            && ["cudart64_", "cublas64_", "cudnn64_", "cufft64_"]
                .iter()
                .any(|p| name.starts_with(p))
    })
}

// Wheel layouts differ between CUDA 12 and 13. Inspect only NVIDIA's
// package tree within one virtual environment. Never invoke its Python.
fn nvidia_bins(venv: &Path) -> Vec<PathBuf> {
    let root = venv.join("Lib/site-packages/nvidia");
    let mut dirs = Vec::new();
    for package in fs::read_dir(root).into_iter().flatten().flatten() {
        let bin = package.path().join("bin");
        for candidate in [bin.join("x86_64"), bin.join("x64"), bin] {
            if fs::read_dir(&candidate)
                .into_iter()
                .flatten()
                .flatten()
                .any(|f| {
                    f.path()
                        .extension()
                        .is_some_and(|e| e.eq_ignore_ascii_case("dll"))
                })
            {
                dirs.push(candidate)
            }
        }
    }
    dirs.sort();
    dirs
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn paths_require_absolute_directories() {
        assert!(directory("test", None).unwrap().is_none());
        assert!(directory("test", Some("".into())).unwrap().is_none());
        assert!(directory("test", Some("..\\speech".into())).is_err());
    }
    #[test]
    fn discover_both_windows_wheel_layouts_inside_selected_env() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("Lib/site-packages/nvidia");
        for folder in [
            "cu13/bin/x86_64",
            "cudnn/bin",
            "cuda_runtime/bin",
            "other/lib",
        ] {
            fs::create_dir_all(path.join(folder)).unwrap();
            fs::write(path.join(folder).join("sample.dll"), b"test").unwrap()
        }
        let found = nvidia_bins(temp.path());
        assert_eq!(found.len(), 3);
        assert!(!found.contains(&path.join("other/lib")));
    }
    #[test]
    fn external_install_needs_no_helper_in_the_library_folder() {
        let root = tempfile::tempdir().unwrap();
        let lib = root.path().join("lib");
        fs::create_dir(&lib).unwrap();
        for dll in ["sherpa-onnx-c-api.dll", "onnxruntime.dll"] {
            fs::write(lib.join(dll), b"test").unwrap();
        }
        assert_eq!(runtime_dir(root.path(), false).unwrap(), lib);
        assert!(runtime_dir(&lib, true).is_err());
    }
}
