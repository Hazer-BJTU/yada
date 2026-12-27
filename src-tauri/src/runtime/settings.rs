use serde::{Deserialize, Serialize};
use std::{collections::HashSet, fs, io::Write, path::Path, ptr};
use windows_sys::Win32::{
    Foundation::LocalFree,
    Security::Cryptography::{
        CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptProtectData, CryptUnprotectData,
    },
};

#[derive(Clone, PartialEq, Deserialize, Serialize)]
pub struct Variable {
    pub name: String,
    pub secret: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub value: Option<String>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct Settings {
    pub node: String,
    pub hub: String,
    pub worker: String,
    pub config: String,
    pub auto_connect: bool,
    pub auto_start: bool,
    pub stop_on_exit: bool,
    pub auto_restart: bool,
    pub env: Vec<Variable>,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            node: String::new(),
            hub: String::new(),
            worker: String::new(),
            config: String::new(),
            auto_connect: true,
            auto_start: true,
            stop_on_exit: true,
            auto_restart: false,
            env: Vec::new(),
        }
    }
}

impl Settings {
    pub fn public(&self) -> Self {
        let mut public = self.clone();
        for entry in &mut public.env {
            if entry.secret {
                entry.value = None;
            }
        }
        public
    }

    pub fn launch_changed(&self, other: &Self) -> bool {
        self.env != other.env
            || self.node != other.node
            || self.hub != other.hub
            || self.worker != other.worker
            || self.config != other.config
    }

    pub fn merge(&mut self, saved: &Self) -> Result<(), String> {
        let mut names = HashSet::new();
        for entry in &mut self.env {
            let name = entry.name.trim();
            if name.is_empty()
                || name.len() > 128
                || name.as_bytes()[0].is_ascii_digit()
                || !name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
            {
                return Err("环境变量名仅支持字母、数字和下划线，不能以数字开头".into());
            }
            if !names.insert(name.to_ascii_uppercase()) {
                return Err("环境变量名重复，Windows 不区分大小写".into());
            }
            // A missing value only preserves the same secret, never a renamed or public entry.
            if entry.secret && entry.value.is_none() {
                entry.value = saved
                    .env
                    .iter()
                    .find(|v| v.secret && v.name.eq_ignore_ascii_case(name))
                    .and_then(|v| v.value.clone());
            }
            if entry
                .value
                .as_ref()
                .is_none_or(|v| v.is_empty() || v.contains('\0') || v.len() > 32766)
            {
                return Err(format!("请填写 {name} 的有效值"));
            }
            entry.name = name.to_owned();
        }
        for path in [
            &mut self.node,
            &mut self.worker,
            &mut self.hub,
            &mut self.config,
        ] {
            *path = path.trim().trim_matches('"').to_owned();
            if !path.is_empty() && !Path::new(path).is_absolute() {
                return Err("请使用 Windows 绝对路径，留空可自动检测".into());
            }
        }
        Ok(())
    }
}

// DPAPI binds the whole profile to the current Windows user. Even temporary
// files contain only protected bytes, never keys or a readable environment.
fn protect(data: &[u8], encrypt: bool) -> Result<Vec<u8>, String> {
    let input = CRYPT_INTEGER_BLOB {
        cbData: data.len().try_into().map_err(|_| "运行环境设置过大")?,
        pbData: data.as_ptr().cast_mut(),
    };
    let mut output = CRYPT_INTEGER_BLOB::default();
    // SAFETY: input is borrowed for this call. On success DPAPI allocates
    // output with LocalAlloc. Copy before releasing that exact allocation.
    unsafe {
        let ok = if encrypt {
            CryptProtectData(
                &input,
                ptr::null(),
                ptr::null(),
                ptr::null(),
                ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        } else {
            CryptUnprotectData(
                &input,
                ptr::null_mut(),
                ptr::null(),
                ptr::null(),
                ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        };
        if ok == 0 || output.pbData.is_null() {
            return Err("Windows 无法保护或读取运行环境，请确认使用原来的 Windows 账户".into());
        }
        let bytes = std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec();
        LocalFree(output.pbData.cast());
        Ok(bytes)
    }
}

pub fn read(path: &Path) -> Result<Settings, String> {
    match fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&protect(&bytes, false)?)
            .map_err(|_| "运行环境设置格式无效".into()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Settings::default()),
        Err(_) => Err("无法读取运行环境设置".into()),
    }
}

pub fn write(path: &Path, settings: &Settings) -> Result<(), String> {
    let data = serde_json::to_vec(settings).map_err(|_| "无法编码运行环境设置")?;
    let encrypted = protect(&data, true)?;
    let dir = path.parent().ok_or("缺少本地配置目录")?;
    let save = || -> std::io::Result<()> {
        fs::create_dir_all(dir)?;
        let mut tmp = tempfile::NamedTempFile::new_in(dir)?;
        tmp.write_all(&encrypted)?;
        tmp.as_file().sync_all()?;
        tmp.persist(path)?;
        Ok(())
    };
    save().map_err(|_| "无法保存运行环境设置".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn secrets_are_encrypted_and_never_restored_into_public_fields() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("env");
        let mut cfg = read(&path).unwrap();
        assert!(cfg.auto_start && cfg.auto_connect && cfg.stop_on_exit && !cfg.auto_restart);
        let value = "test-sensitive-value";
        cfg.env.push(Variable {
            name: "MODEL_API_KEY".into(),
            secret: true,
            value: Some(value.into()),
        });
        cfg.merge(&Settings::default()).unwrap();
        write(&path, &cfg).unwrap();
        let bytes = fs::read(&path).unwrap();
        assert!(!bytes.windows(value.len()).any(|v| v == value.as_bytes()));
        let saved = read(&path).unwrap();
        assert!(
            !serde_json::to_string(&saved.public())
                .unwrap()
                .contains(value)
        );
        let mut edit = saved.public();
        edit.merge(&saved).unwrap();
        assert_eq!(edit.env[0].value.as_deref(), Some(value));
        let mut reveal = saved.public();
        reveal.env[0].secret = false;
        assert!(reveal.merge(&saved).is_err());
        let mut rename = saved.public();
        rename.env[0].name = "NEW_NAME".into();
        assert!(rename.merge(&saved).is_err());
        let mut duplicate = saved.clone();
        duplicate.env.push(Variable {
            name: "model_api_key".into(),
            secret: false,
            value: Some("other".into()),
        });
        assert!(duplicate.merge(&saved).is_err());
        fs::write(&path, b"broken").unwrap();
        assert!(read(&path).is_err());
    }
}
