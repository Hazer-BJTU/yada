use std::{env, path::PathBuf};

fn main() {
    let target = env::var("TARGET").unwrap();
    assert_eq!(target, "x86_64-pc-windows-msvc");
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    let status = find_msvc_tools::find(&target, "lib.exe")
        .expect("MSVC lib.exe")
        .current_dir(&out)
        .args(["/nologo", "/machine:x64", "/out:yada-sherpa.lib"])
        .arg(format!("/def:{}/sherpa.def", env!("CARGO_MANIFEST_DIR")))
        .status()
        .expect("generate import library");
    assert!(status.success());
    println!("cargo:rerun-if-changed=sherpa.def");
    println!("cargo:rustc-link-search=native={}", out.display());
    println!("cargo:rustc-link-lib=yada-sherpa");
    println!("cargo:rustc-link-lib=delayimp");
    println!("cargo:rustc-link-arg=/DELAYLOAD:sherpa-onnx-c-api.dll");
}
