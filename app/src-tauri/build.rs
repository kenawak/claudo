fn main() {
    // Bake in where this checkout lives, as the last place the app looks for
    // one. It is right on the machine that built the app and meaningless on
    // any other, which is why project_root() tries everything else first.
    let manifest = std::env::var("CARGO_MANIFEST_DIR").expect("cargo sets this");
    let root = std::path::Path::new(&manifest)
        .parent()
        .and_then(|p| p.parent())
        .expect("src-tauri sits two levels under the repo root");
    println!("cargo:rustc-env=CLAUDO_ROOT={}", root.display());

    tauri_build::build()
}
