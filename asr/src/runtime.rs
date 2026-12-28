use std::{ffi::CString, path::Path};
use windows::{
    Win32::System::LibraryLoader::*,
    core::{HSTRING, PCSTR},
};

// The import library is delay-loaded. Set up a private search path before
// the first Sherpa call, excluding the model directory and inherited PATH.
pub fn load(lib: &Path) -> Result<(), String> {
    let flags = LOAD_LIBRARY_SEARCH_SYSTEM32 | LOAD_LIBRARY_SEARCH_USER_DIRS;
    // SAFETY: paths are passed as owned, NUL-terminated wide strings. Library
    // handles and directory registrations remain valid for the process lifetime.
    unsafe {
        SetDefaultDllDirectories(flags).map_err(|e| e.to_string())?;
        if !lib.is_absolute()
            || !lib.is_dir()
            || AddDllDirectory(&HSTRING::from(lib.as_os_str())).is_null()
        {
            return Err(format!("无法加载运行库目录 {}", lib.display()));
        }
        let open = |file: &str| {
            let path = lib.join(file);
            LoadLibraryExW(
                &HSTRING::from(path.as_os_str()),
                None,
                flags | LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR,
            )
            .map_err(|e| format!("请检查 {file} 及其 x64 依赖。{e}"))
        };
        open("onnxruntime.dll")?;
        let sherpa = open("sherpa-onnx-c-api.dll")?;
        for symbol in include_str!("../sherpa.def")
            .lines()
            .skip(2)
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            let name = CString::new(symbol).unwrap();
            if GetProcAddress(sherpa, PCSTR(name.as_ptr().cast())).is_none() {
                return Err(format!("Sherpa-ONNX 缺少接口 {symbol}"));
            }
        }
    }
    Ok(())
}

#[test]
#[ignore = "requires YADA_ASR_CPU_DIR pointing to a Sherpa shared library directory"]
fn load_external_runtime_and_query_both_versions() {
    let dir = std::env::var_os("YADA_ASR_CPU_DIR").unwrap();
    load(Path::new(&dir)).unwrap();
    assert!(!sherpa_onnx::version().is_empty());
    assert!(!sherpa_onnx::onnxruntime_version().is_empty());
}
