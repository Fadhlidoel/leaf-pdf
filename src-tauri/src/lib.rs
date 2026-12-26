mod native_tools;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .invoke_handler(tauri::generate_handler![
            native_tools::detect_native_tool,
            native_tools::detect_all_native_tools,
            native_tools::download_office_engine,
            native_tools::cancel_office_engine_download,
            native_tools::run_ghostscript_compress,
            native_tools::run_libreoffice_convert,
            native_tools::run_qpdf_encrypt,
            native_tools::run_qpdf_decrypt,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Leaf PDF desktop application");
}
