fn main() {
    // Bake in where this checkout lives, so the app can start the daemon from
    // it. CLAUDO_ROOT at runtime overrides this if the repo ever moves.
    let manifest = std::env::var("CARGO_MANIFEST_DIR").expect("cargo sets this");
    let root = std::path::Path::new(&manifest)
        .parent()
        .and_then(|p| p.parent())
        .expect("src-tauri sits two levels under the repo root");
    println!("cargo:rustc-env=CLAUDO_ROOT={}", root.display());

    tauri_build::build()
}
