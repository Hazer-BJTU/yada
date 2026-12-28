use serde::Deserialize;
use std::{
    env,
    ffi::OsString,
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
}

pub struct Paths {
    pub home: PathBuf,
    pub models: PathBuf,
    pub allow_legacy: bool,
    pub fallback: bool,
    pub app: PathBuf,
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
            models: dir.join("models"),
            allow_legacy: true,
            fallback: false,
        }
    }

    pub fn helper(&self) -> PathBuf {
        self.app.join("asr").join("yada-asr.exe")
    }

    pub fn libraries(&self, opts: &Options) -> Result<PathBuf, String> {
        if let Some(dir) = setting("YADA_ASR_CPU_DIR", &opts.cpu_dir)? {
            return runtime_dir(&dir);
        }
        let base = self.app.join("asr");
        [base.join("cpu"), base, self.home.join("cpu")]
            .iter()
            .find_map(|dir| runtime_dir(dir).ok())
            .ok_or_else(|| "未找到 Sherpa-ONNX CPU 运行库，请指定 lib 目录".into())
    }
}

fn runtime_dir(dir: &Path) -> Result<PathBuf, String> {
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
    Ok(dir)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    #[test]
    fn paths_require_absolute_directories() {
        assert!(directory("test", None).unwrap().is_none());
        assert!(directory("test", Some("".into())).unwrap().is_none());
        assert!(directory("test", Some("..\\speech".into())).is_err());
    }
    #[test]
    fn external_install_needs_no_helper_in_the_library_folder() {
        let root = tempfile::tempdir().unwrap();
        let lib = root.path().join("lib");
        fs::create_dir(&lib).unwrap();
        for dll in ["sherpa-onnx-c-api.dll", "onnxruntime.dll"] {
            fs::write(lib.join(dll), b"test").unwrap();
        }
        assert_eq!(runtime_dir(root.path()).unwrap(), lib);
        assert_eq!(runtime_dir(&lib).unwrap(), lib);
        fs::remove_file(lib.join("onnxruntime.dll")).unwrap();
        assert!(runtime_dir(&lib).is_err());
    }
}
