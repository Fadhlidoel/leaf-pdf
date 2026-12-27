mod native_tools;

use std::path::PathBuf;

#[tauri::command]
fn get_startup_file_paths() -> Vec<String> {
    std::env::args()
        .skip(1)
        .filter(|arg| !arg.starts_with('-'))
        .filter_map(|arg| {
            let path = PathBuf::from(&arg);
            let is_pdf = path
                .extension()
                .and_then(|ext| ext.to_str())
                .map(|ext| ext.eq_ignore_ascii_case("pdf"))
                .unwrap_or(false);
            if !is_pdf || !path.is_file() {
                return None;
            }
            Some(path.to_string_lossy().into_owned())
        })
        .collect()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .invoke_handler(tauri::generate_handler![
            get_startup_file_paths,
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
