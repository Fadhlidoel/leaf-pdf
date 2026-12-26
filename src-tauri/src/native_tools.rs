use serde::Serialize;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

const OFFICE_ENGINE_VERSION: &str = "24.8.4.2";
const OFFICE_ENGINE_WIN_URL: &str = "https://downloadarchive.documentfoundation.org/libreoffice/old/24.8.4.2/win/x86_64/LibreOffice_24.8.4.2_Win_x86-64.msi";
const OFFICE_ENGINE_WIN_DOWNLOAD_BYTES: u64 = 363_819_008;
const OFFICE_ENGINE_WIN_DOWNLOAD_MB: u64 = 347;
const OFFICE_ENGINE_WIN_EXTRACTED_MB: u64 = 700;

static TEMP_COUNTER: AtomicU64 = AtomicU64::new(1);
static DOWNLOAD_CANCEL_FLAG: AtomicBool = AtomicBool::new(false);
static DOWNLOAD_IN_PROGRESS: AtomicBool = AtomicBool::new(false);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeToolStatus {
    pub tool: String,
    pub available: bool,
    pub runtime: String,
    pub version: Option<String>,
    pub binary_path: Option<String>,
    pub reason: Option<String>,
    pub engine_kind: Option<String>,
    pub engine_label: Option<String>,
    pub downloadable: Option<bool>,
    pub download_size_mb: Option<u64>,
    pub extracted_size_mb: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeCommandBytesResult {
    pub data: Vec<u8>,
    pub tool_version: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OfficeEngineDownloadProgress {
    pub stage: String,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub percent: u8,
    pub message: String,
}

struct TempWorkDir {
    path: PathBuf,
}

impl TempWorkDir {
    fn create(prefix: &str) -> Result<Self, String> {
        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        let seq = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("leafpdf-{prefix}-{ts}-{seq}"));
        fs::create_dir_all(&dir)
            .map_err(|e| format!("Gagal membuat direktori sementara: {e}"))?;
        Ok(Self { path: dir })
    }

    fn path(&self) -> &Path {
        &self.path
    }
}

impl Drop for TempWorkDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.path);
    }
}

fn new_command(binary: &Path) -> Command {
    let mut cmd = Command::new(binary);
    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

fn probe_binary_version(binary: &Path, version_arg: &str) -> Option<String> {
    let output = new_command(binary).arg(version_arg).output().ok()?;
    if !output.status.success() {
        return None;
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);
    let raw = if !stdout.trim().is_empty() {
        stdout.trim()
    } else {
        stderr.trim()
    };
    let first_line = raw.lines().next().unwrap_or("").trim();
    if first_line.is_empty() {
        Some("installed".to_string())
    } else {
        Some(first_line.to_string())
    }
}

#[cfg(target_os = "windows")]
#[derive(Debug, Clone)]
struct MsOfficeCapabilities {
    word: bool,
    excel: bool,
    powerpoint: bool,
}

#[cfg(target_os = "windows")]
impl MsOfficeCapabilities {
    fn summary_label(&self) -> String {
        let mut apps = Vec::new();
        if self.word {
            apps.push("Word");
        }
        if self.excel {
            apps.push("Excel");
        }
        if self.powerpoint {
            apps.push("PowerPoint");
        }
        format!("Microsoft Office ({})", apps.join(", "))
    }

    fn supports_conversion(&self, source_ext: &str, target_ext: &str) -> bool {
        match (source_ext, target_ext) {
            ("docx" | "doc" | "odt" | "rtf", "pdf") => self.word,
            ("xlsx" | "xls" | "ods", "pdf") => self.excel,
            ("pptx" | "ppt" | "odp", "pdf") => self.powerpoint,
            ("pdf", "docx") => self.word,
            _ => false,
        }
    }
}

#[cfg(target_os = "windows")]
fn check_com_progid(prog_id: &str) -> bool {
    let key = format!(r"HKCR\{prog_id}\CLSID");
    new_command(Path::new("reg"))
        .args(["query", &key])
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

#[cfg(target_os = "windows")]
fn detect_ms_office() -> Option<MsOfficeCapabilities> {
    let word = check_com_progid("Word.Application");
    let excel = check_com_progid("Excel.Application");
    let powerpoint = check_com_progid("PowerPoint.Application");
    if word || excel || powerpoint {
        Some(MsOfficeCapabilities {
            word,
            excel,
            powerpoint,
        })
    } else {
        None
    }
}

fn managed_libreoffice_dir(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_local_data_dir()
        .ok()
        .map(|dir| dir.join("engines").join("libreoffice"))
}

fn find_managed_libreoffice_binary(app: &AppHandle) -> Option<(PathBuf, String)> {
    let base = managed_libreoffice_dir(app)?;
    if !base.exists() {
        return None;
    }

    let exe_name = if cfg!(target_os = "windows") {
        "soffice.exe"
    } else {
        "soffice"
    };

    let direct_candidates = [
        base.join("program").join(exe_name),
        base.join("LibreOffice").join("program").join(exe_name),
        base.join("LibreOffice 24").join("program").join(exe_name),
    ];

    for candidate in direct_candidates {
        if candidate.exists() {
            if let Some(version) = probe_binary_version(&candidate, "--version") {
                return Some((candidate, version));
            }
        }
    }

    // Scan 1-2 levels deep in case msiexec extracts under ProgramFiles64Folder/LibreOffice/...
    if let Ok(entries) = fs::read_dir(&base) {
        for entry in entries.flatten() {
            let p1 = entry.path().join("program").join(exe_name);
            if p1.exists() {
                if let Some(version) = probe_binary_version(&p1, "--version") {
                    return Some((p1, version));
                }
            }
            if let Ok(sub_entries) = fs::read_dir(entry.path()) {
                for sub in sub_entries.flatten() {
                    let p2 = sub.path().join("program").join(exe_name);
                    if p2.exists() {
                        if let Some(version) = probe_binary_version(&p2, "--version") {
                            return Some((p2, version));
                        }
                    }
                }
            }
        }
    }

    None
}

fn candidate_paths_for_tool(tool: &str) -> Vec<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();

    match tool {
        "ghostscript" => {
            #[cfg(target_os = "windows")]
            {
                candidates.push(PathBuf::from("gswin64c"));
                candidates.push(PathBuf::from("gswin32c"));
                candidates.push(PathBuf::from("gs"));

                for base in [r"C:\Program Files\gs", r"C:\Program Files (x86)\gs"] {
                    if let Ok(entries) = fs::read_dir(base) {
                        for entry in entries.flatten() {
                            let bin = entry.path().join("bin");
                            candidates.push(bin.join("gswin64c.exe"));
                            candidates.push(bin.join("gswin32c.exe"));
                        }
                    }
                }
            }
            #[cfg(not(target_os = "windows"))]
            {
                candidates.push(PathBuf::from("gs"));
                candidates.push(PathBuf::from("/opt/homebrew/bin/gs"));
                candidates.push(PathBuf::from("/usr/local/bin/gs"));
                candidates.push(PathBuf::from("/usr/bin/gs"));
            }
        }
        "libreoffice" => {
            #[cfg(target_os = "windows")]
            {
                candidates.push(PathBuf::from("soffice"));
                candidates.push(PathBuf::from("libreoffice"));
                candidates.push(PathBuf::from(
                    r"C:\Program Files\LibreOffice\program\soffice.exe",
                ));
                candidates.push(PathBuf::from(
                    r"C:\Program Files (x86)\LibreOffice\program\soffice.exe",
                ));
            }
            #[cfg(target_os = "macos")]
            {
                candidates.push(PathBuf::from("soffice"));
                candidates.push(PathBuf::from(
                    "/Applications/LibreOffice.app/Contents/MacOS/soffice",
                ));
                candidates.push(PathBuf::from("/opt/homebrew/bin/soffice"));
            }
            #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
            {
                candidates.push(PathBuf::from("soffice"));
                candidates.push(PathBuf::from("libreoffice"));
                candidates.push(PathBuf::from("/usr/bin/soffice"));
                candidates.push(PathBuf::from("/usr/bin/libreoffice"));
            }
        }
        "qpdf" => {
            #[cfg(target_os = "windows")]
            {
                candidates.push(PathBuf::from("qpdf"));
                for base in [r"C:\Program Files", r"C:\Program Files (x86)"] {
                    if let Ok(entries) = fs::read_dir(base) {
                        for entry in entries.flatten() {
                            let name = entry.file_name().to_string_lossy().to_lowercase();
                            if name.starts_with("qpdf") {
                                candidates.push(entry.path().join("bin").join("qpdf.exe"));
                            }
                        }
                    }
                }
            }
            #[cfg(not(target_os = "windows"))]
            {
                candidates.push(PathBuf::from("qpdf"));
                candidates.push(PathBuf::from("/opt/homebrew/bin/qpdf"));
                candidates.push(PathBuf::from("/usr/local/bin/qpdf"));
                candidates.push(PathBuf::from("/usr/bin/qpdf"));
            }
        }
        _ => {}
    }

    candidates
}

fn find_tool_binary(tool: &str) -> Option<(PathBuf, String)> {
    let version_arg = "--version";
    for candidate in candidate_paths_for_tool(tool) {
        if let Some(version) = probe_binary_version(&candidate, version_arg) {
            return Some((candidate, version));
        }
    }
    None
}

fn detect_office_engine_internal(app: &AppHandle) -> NativeToolStatus {
    // Priority 1: Microsoft Office installed on Windows
    #[cfg(target_os = "windows")]
    if let Some(ms_office) = detect_ms_office() {
        let label = ms_office.summary_label();
        return NativeToolStatus {
            tool: "libreoffice".to_string(),
            available: true,
            runtime: "tauri".to_string(),
            version: Some(label.clone()),
            binary_path: Some("COM Automation".to_string()),
            reason: None,
            engine_kind: Some("ms-office".to_string()),
            engine_label: Some(label),
            downloadable: Some(true),
            download_size_mb: Some(OFFICE_ENGINE_WIN_DOWNLOAD_MB),
            extracted_size_mb: Some(OFFICE_ENGINE_WIN_EXTRACTED_MB),
        };
    }

    // Priority 2: Managed Portable Offline Engine downloaded by Leaf PDF
    if let Some((bin, version)) = find_managed_libreoffice_binary(app) {
        return NativeToolStatus {
            tool: "libreoffice".to_string(),
            available: true,
            runtime: "tauri".to_string(),
            version: Some(version),
            binary_path: Some(bin.to_string_lossy().to_string()),
            reason: None,
            engine_kind: Some("libreoffice-portable".to_string()),
            engine_label: Some(format!("Offline Office Engine ({OFFICE_ENGINE_VERSION})")),
            downloadable: Some(false),
            download_size_mb: Some(OFFICE_ENGINE_WIN_DOWNLOAD_MB),
            extracted_size_mb: Some(OFFICE_ENGINE_WIN_EXTRACTED_MB),
        };
    }

    // Priority 3: System-installed LibreOffice
    if let Some((bin, version)) = find_tool_binary("libreoffice") {
        return NativeToolStatus {
            tool: "libreoffice".to_string(),
            available: true,
            runtime: "tauri".to_string(),
            version: Some(version),
            binary_path: Some(bin.to_string_lossy().to_string()),
            reason: None,
            engine_kind: Some("libreoffice-system".to_string()),
            engine_label: Some("LibreOffice (Sistem)".to_string()),
            downloadable: Some(false),
            download_size_mb: Some(OFFICE_ENGINE_WIN_DOWNLOAD_MB),
            extracted_size_mb: Some(OFFICE_ENGINE_WIN_EXTRACTED_MB),
        };
    }

    // None detected — offer one-time offline engine download on Windows
    let can_download = cfg!(target_os = "windows");
    let reason = if can_download {
        format!(
            "Microsoft Office maupun LibreOffice tidak terdeteksi di perangkat ini. Anda dapat mengunduh Engine Office Offline (~{OFFICE_ENGINE_WIN_DOWNLOAD_MB} MB) satu kali saja agar fitur ini berjalan 100% offline."
        )
    } else {
        "Engine Office lokal (LibreOffice) tidak ditemukan di perangkat. Pasang LibreOffice untuk mengaktifkan konversi Office <-> PDF secara lokal.".to_string()
    };

    NativeToolStatus {
        tool: "libreoffice".to_string(),
        available: false,
        runtime: "tauri".to_string(),
        version: None,
        binary_path: None,
        reason: Some(reason),
        engine_kind: None,
        engine_label: None,
        downloadable: Some(can_download),
        download_size_mb: Some(OFFICE_ENGINE_WIN_DOWNLOAD_MB),
        extracted_size_mb: Some(OFFICE_ENGINE_WIN_EXTRACTED_MB),
    }
}

fn detect_tool_internal(app: &AppHandle, tool: &str) -> NativeToolStatus {
    if tool == "libreoffice" {
        return detect_office_engine_internal(app);
    }

    match find_tool_binary(tool) {
        Some((bin, version)) => NativeToolStatus {
            tool: tool.to_string(),
            available: true,
            runtime: "tauri".to_string(),
            version: Some(version),
            binary_path: Some(bin.to_string_lossy().to_string()),
            reason: None,
            engine_kind: Some(tool.to_string()),
            engine_label: Some(tool.to_string()),
            downloadable: Some(false),
            download_size_mb: None,
            extracted_size_mb: None,
        },
        None => {
            let reason = match tool {
                "ghostscript" => "Ghostscript (gswin64c / gs) tidak ditemukan di perangkat. Menggunakan engine kompresi offline bawaan.",
                "qpdf" => "Binary qpdf lokal tidak ditemukan. Menggunakan engine qpdf-wasm offline bawaan.",
                _ => "Tool lokal tidak dikenali.",
            };
            NativeToolStatus {
                tool: tool.to_string(),
                available: false,
                runtime: "tauri".to_string(),
                version: None,
                binary_path: None,
                reason: Some(reason.to_string()),
                engine_kind: None,
                engine_label: None,
                downloadable: Some(false),
                download_size_mb: None,
                extracted_size_mb: None,
            }
        }
    }
}

#[tauri::command]
pub fn detect_native_tool(app: AppHandle, tool: String) -> NativeToolStatus {
    detect_tool_internal(&app, tool.trim())
}

#[tauri::command]
pub fn detect_all_native_tools(app: AppHandle) -> Vec<NativeToolStatus> {
    vec![
        detect_tool_internal(&app, "ghostscript"),
        detect_tool_internal(&app, "libreoffice"),
        detect_tool_internal(&app, "qpdf"),
    ]
}

#[tauri::command]
pub fn cancel_office_engine_download() {
    DOWNLOAD_CANCEL_FLAG.store(true, Ordering::SeqCst);
}

#[tauri::command]
pub async fn download_office_engine(app: AppHandle) -> Result<NativeToolStatus, String> {
    #[cfg(not(target_os = "windows"))]
    {
        let _ = app;
        return Err(
            "Unduhan engine otomatis saat ini hanya tersedia untuk Windows. Silakan pasang LibreOffice secara manual.".to_string(),
        );
    }

    #[cfg(target_os = "windows")]
    {
        if DOWNLOAD_IN_PROGRESS
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_err()
        {
            return Err("Proses unduhan engine sedang berjalan.".to_string());
        }

        struct ResetGuard;
        impl Drop for ResetGuard {
            fn drop(&mut self) {
                DOWNLOAD_IN_PROGRESS.store(false, Ordering::SeqCst);
            }
        }
        let _guard = ResetGuard;
        DOWNLOAD_CANCEL_FLAG.store(false, Ordering::SeqCst);

        let install_dir = managed_libreoffice_dir(&app)
            .ok_or_else(|| "Gagal menentukan direktori data aplikasi lokal.".to_string())?;
        let tmp_dir = install_dir
            .parent()
            .unwrap_or(&install_dir)
            .join(".tmp-office-engine");
        fs::create_dir_all(&tmp_dir)
            .map_err(|e| format!("Gagal membuat folder unduhan sementara: {e}"))?;

        let msi_path = tmp_dir.join(format!("LibreOffice_{OFFICE_ENGINE_VERSION}_Win_x86-64.msi"));

        let emit_progress = |stage: &str, downloaded: u64, total: u64, pct: u8, msg: &str| {
            let _ = app.emit(
                "office-engine-download-progress",
                OfficeEngineDownloadProgress {
                    stage: stage.to_string(),
                    downloaded_bytes: downloaded,
                    total_bytes: total,
                    percent: pct,
                    message: msg.to_string(),
                },
            );
        };

        emit_progress(
            "downloading",
            0,
            OFFICE_ENGINE_WIN_DOWNLOAD_BYTES,
            0,
            "Menghubungkan ke server paket engine offline...",
        );

        let client = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(30))
            .build()
            .map_err(|e| format!("Gagal menginisialisasi HTTP client: {e}"))?;

        let mut response = client
            .get(OFFICE_ENGINE_WIN_URL)
            .send()
            .await
            .map_err(|e| format!("Gagal mengunduh engine. Periksa koneksi internet Anda: {e}"))?;

        if !response.status().is_success() {
            return Err(format!(
                "Server mengembalikan status HTTP {}. Silakan coba lagi nanti.",
                response.status()
            ));
        }

        let total_bytes = response
            .content_length()
            .unwrap_or(OFFICE_ENGINE_WIN_DOWNLOAD_BYTES);

        let mut file = fs::File::create(&msi_path)
            .map_err(|e| format!("Gagal membuat file paket sementara: {e}"))?;

        let mut downloaded_bytes: u64 = 0;
        let mut last_emit = Instant::now();

        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|e| format!("Koneksi terputus saat mengunduh paket engine: {e}"))?
        {
            if DOWNLOAD_CANCEL_FLAG.load(Ordering::SeqCst) {
                drop(file);
                let _ = fs::remove_dir_all(&tmp_dir);
                emit_progress("canceled", downloaded_bytes, total_bytes, 0, "Unduhan dibatalkan.");
                return Err("Unduhan engine dibatalkan oleh pengguna.".to_string());
            }

            file.write_all(&chunk)
                .map_err(|e| format!("Gagal menulis data paket ke disk: {e}"))?;
            downloaded_bytes += chunk.len() as u64;

            if last_emit.elapsed() >= Duration::from_millis(150) || downloaded_bytes >= total_bytes {
                let pct = if total_bytes > 0 {
                    ((downloaded_bytes.saturating_mul(85)) / total_bytes).min(85) as u8
                } else {
                    0
                };
                emit_progress(
                    "downloading",
                    downloaded_bytes,
                    total_bytes,
                    pct,
                    "Mengunduh paket Offline Office Engine...",
                );
                last_emit = Instant::now();
            }
        }

        file.flush()
            .map_err(|e| format!("Gagal menyelesaikan penulisan paket: {e}"))?;
        drop(file);

        if DOWNLOAD_CANCEL_FLAG.load(Ordering::SeqCst) {
            let _ = fs::remove_dir_all(&tmp_dir);
            return Err("Unduhan engine dibatalkan oleh pengguna.".to_string());
        }

        emit_progress(
            "extracting",
            total_bytes,
            total_bytes,
            88,
            "Mengekstrak komponen engine offline (tanpa hak admin)...",
        );

        // Clean previous partial install if any
        if install_dir.exists() {
            let _ = fs::remove_dir_all(&install_dir);
        }
        fs::create_dir_all(&install_dir)
            .map_err(|e| format!("Gagal menyiapkan direktori instalasi engine: {e}"))?;

        let msi_clone = msi_path.clone();
        let target_clone = install_dir.clone();

        let extract_result = tauri::async_runtime::spawn_blocking(move || {
            let target_arg = format!("TARGETDIR={}", target_clone.display());
            new_command(Path::new("msiexec"))
                .arg("/a")
                .arg(&msi_clone)
                .arg("/qn")
                .arg(&target_arg)
                .output()
        })
        .await
        .map_err(|e| format!("Proses ekstraksi terhenti: {e}"))?
        .map_err(|e| format!("Gagal menjalankan msiexec untuk ekstraksi: {e}"))?;

        // Always remove temp installer archive to free ~347 MB of disk space
        let _ = fs::remove_dir_all(&tmp_dir);

        if !extract_result.status.success() {
            let _ = fs::remove_dir_all(&install_dir);
            return Err(format!(
                "Ekstraksi paket engine gagal (kode {:?}). Pastikan ruang disk mencukupi (~1 GB).",
                extract_result.status.code()
            ));
        }

        emit_progress(
            "verifying",
            total_bytes,
            total_bytes,
            96,
            "Memverifikasi engine offline...",
        );

        let app_clone = app.clone();
        let status = tauri::async_runtime::spawn_blocking(move || detect_office_engine_internal(&app_clone))
            .await
            .map_err(|e| format!("Gagal memverifikasi engine: {e}"))?;

        if !status.available {
            return Err(
                "Paket selesai diekstrak tetapi binary soffice.exe tidak dapat dijalankan.".to_string(),
            );
        }

        emit_progress(
            "done",
            total_bytes,
            total_bytes,
            100,
            "Engine siap! Sekarang fitur konversi Office dapat berjalan 100% offline.",
        );

        Ok(status)
    }
}

#[tauri::command]
pub fn run_ghostscript_compress(
    input_bytes: Vec<u8>,
    preset: String,
) -> Result<NativeCommandBytesResult, String> {
    let normalized_preset = match preset.as_str() {
        "screen" | "ebook" | "printer" | "prepress" => preset.as_str(),
        _ => return Err("Preset Ghostscript tidak valid.".to_string()),
    };

    let (bin, version) = find_tool_binary("ghostscript")
        .ok_or_else(|| "TOOL_NOT_INSTALLED: Ghostscript tidak ditemukan.".to_string())?;

    let workdir = TempWorkDir::create("gs")?;
    let in_path = workdir.path().join("input.pdf");
    let out_path = workdir.path().join("output.pdf");

    fs::write(&in_path, &input_bytes)
        .map_err(|e| format!("Gagal menulis file input sementara: {e}"))?;

    let output = new_command(&bin)
        .arg("-sDEVICE=pdfwrite")
        .arg("-dCompatibilityLevel=1.4")
        .arg(format!("-dPDFSETTINGS=/{normalized_preset}"))
        .arg("-dNOPAUSE")
        .arg("-dQUIET")
        .arg("-dBATCH")
        .arg(format!("-sOutputFile={}", out_path.display()))
        .arg(&in_path)
        .output()
        .map_err(|e| format!("EXECUTION_FAILED: Gagal menjalankan Ghostscript: {e}"))?;

    if !output.status.success() || !out_path.exists() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!(
            "EXECUTION_FAILED: Ghostscript gagal mengompresi PDF. {}",
            stderr.trim()
        ));
    }

    let data = fs::read(&out_path)
        .map_err(|e| format!("Gagal membaca hasil kompresi Ghostscript: {e}"))?;

    Ok(NativeCommandBytesResult {
        data,
        tool_version: Some(version),
    })
}

fn sanitize_input_filename(raw_name: &str) -> String {
    let base = Path::new(raw_name)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("document");
    let cleaned: String = base
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();
    if cleaned.is_empty() {
        "document".to_string()
    } else {
        cleaned
    }
}

fn path_to_file_url(path: &Path) -> String {
    let normalized = path.to_string_lossy().replace('\\', "/");
    if normalized.starts_with('/') {
        format!("file://{normalized}")
    } else {
        format!("file:///{normalized}")
    }
}

#[cfg(target_os = "windows")]
fn run_ms_office_convert(
    in_path: &Path,
    out_path: &Path,
    source_ext: &str,
    target_ext: &str,
) -> Result<NativeCommandBytesResult, String> {
    let script = match (source_ext, target_ext) {
        ("docx" | "doc" | "odt" | "rtf", "pdf") => r#"
$ErrorActionPreference = 'Stop'
$word = $null
$doc = $null
try {
  $word = New-Object -ComObject Word.Application
  $word.Visible = $false
  $word.DisplayAlerts = 0
  $doc = $word.Documents.Open($env:LEAFPDF_IN, $false, $true)
  $doc.ExportAsFixedFormat($env:LEAFPDF_OUT, 17)
} finally {
  if ($doc -ne $null) { try { $doc.Close($false) } catch {} }
  if ($word -ne $null) { try { $word.Quit($false) } catch {} }
}
"#,
        ("xlsx" | "xls" | "ods", "pdf") => r#"
$ErrorActionPreference = 'Stop'
$excel = $null
$wb = $null
try {
  $excel = New-Object -ComObject Excel.Application
  $excel.Visible = $false
  $excel.DisplayAlerts = $false
  $wb = $excel.Workbooks.Open($env:LEAFPDF_IN, 0, $true)
  $wb.ExportAsFixedFormat(0, $env:LEAFPDF_OUT)
} finally {
  if ($wb -ne $null) { try { $wb.Close($false) } catch {} }
  if ($excel -ne $null) { try { $excel.Quit() } catch {} }
}
"#,
        ("pptx" | "ppt" | "odp", "pdf") => r#"
$ErrorActionPreference = 'Stop'
$ppt = $null
$pres = $null
try {
  $ppt = New-Object -ComObject PowerPoint.Application
  $pres = $ppt.Presentations.Open($env:LEAFPDF_IN, -1, 0, 0)
  $pres.SaveAs($env:LEAFPDF_OUT, 32)
} finally {
  if ($pres -ne $null) { try { $pres.Close() } catch {} }
  if ($ppt -ne $null) { try { $ppt.Quit() } catch {} }
}
"#,
        ("pdf", "docx") => r#"
$ErrorActionPreference = 'Stop'
$word = $null
$doc = $null
try {
  $word = New-Object -ComObject Word.Application
  $word.Visible = $false
  $word.DisplayAlerts = 0
  $doc = $word.Documents.Open($env:LEAFPDF_IN, $false, $true)
  $doc.SaveAs2($env:LEAFPDF_OUT, 16)
} finally {
  if ($doc -ne $null) { try { $doc.Close($false) } catch {} }
  if ($word -ne $null) { try { $word.Quit($false) } catch {} }
}
"#,
        _ => {
            return Err("Format konversi ini tidak didukung oleh Microsoft Office COM.".to_string());
        }
    };

    let output = new_command(Path::new("powershell"))
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            script,
        ])
        .env("LEAFPDF_IN", in_path)
        .env("LEAFPDF_OUT", out_path)
        .output()
        .map_err(|e| format!("EXECUTION_FAILED: Gagal menjalankan Microsoft Office: {e}"))?;

    if !output.status.success() || !out_path.exists() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!(
            "EXECUTION_FAILED: Microsoft Office gagal mengonversi dokumen. {}",
            stderr.trim()
        ));
    }

    let data = fs::read(out_path)
        .map_err(|e| format!("Gagal membaca hasil konversi Microsoft Office: {e}"))?;

    Ok(NativeCommandBytesResult {
        data,
        tool_version: Some("Microsoft Office".to_string()),
    })
}

#[tauri::command]
pub fn run_libreoffice_convert(
    app: AppHandle,
    input_bytes: Vec<u8>,
    file_name: String,
    target_ext: String,
) -> Result<NativeCommandBytesResult, String> {
    let ext = match target_ext.to_lowercase().as_str() {
        "pdf" => "pdf",
        "docx" => "docx",
        "pptx" => "pptx",
        "odt" => "odt",
        _ => return Err("Format target Office tidak didukung.".to_string()),
    };

    let workdir = TempWorkDir::create("office")?;
    let safe_name = sanitize_input_filename(&file_name);
    let source_ext = Path::new(&safe_name)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();

    let in_path = workdir.path().join(&safe_name);
    fs::write(&in_path, &input_bytes)
        .map_err(|e| format!("Gagal menulis file input sementara: {e}"))?;

    // Priority 1: Microsoft Office COM on Windows (when installed & supports this format pair)
    #[cfg(target_os = "windows")]
    {
        if let Some(ms_office) = detect_ms_office() {
            if ms_office.supports_conversion(&source_ext, ext) {
                let out_path = workdir.path().join(format!("output.{ext}"));
                match run_ms_office_convert(&in_path, &out_path, &source_ext, ext) {
                    Ok(res) => return Ok(res),
                    Err(ms_err) => {
                        // Fall through to LibreOffice if available, otherwise return MS Office error
                        if find_managed_libreoffice_binary(&app).is_none()
                            && find_tool_binary("libreoffice").is_none()
                        {
                            return Err(ms_err);
                        }
                    }
                }
            }
        }
    }

    // Priority 2 & 3: Managed Portable LibreOffice, then System LibreOffice
    let (bin, version) = find_managed_libreoffice_binary(&app)
        .or_else(|| find_tool_binary("libreoffice"))
        .ok_or_else(|| {
            "TOOL_NOT_INSTALLED: Engine Office offline belum tersedia. Unduh Engine Office Offline (~347 MB) satu kali untuk mengaktifkan format ini.".to_string()
        })?;

    let profile_dir = workdir.path().join("profile");
    let out_dir = workdir.path().join("out");
    fs::create_dir_all(&profile_dir).map_err(|e| format!("Gagal menyiapkan profil: {e}"))?;
    fs::create_dir_all(&out_dir).map_err(|e| format!("Gagal menyiapkan folder output: {e}"))?;

    let mut cmd = new_command(&bin);
    cmd.arg(format!("-env:UserInstallation={}", path_to_file_url(&profile_dir)))
        .arg("--headless")
        .arg("--norestore")
        .arg("--nolockcheck");

    // When converting PDF -> Office, specify the matching PDF import filter
    let is_pdf_input = source_ext == "pdf";
    if is_pdf_input {
        match ext {
            "docx" | "odt" => {
                cmd.arg("--infilter=writer_pdf_import");
            }
            "pptx" => {
                cmd.arg("--infilter=impress_pdf_import");
            }
            _ => {}
        }
    }

    let output = cmd
        .arg("--convert-to")
        .arg(ext)
        .arg("--outdir")
        .arg(&out_dir)
        .arg(&in_path)
        .output()
        .map_err(|e| format!("EXECUTION_FAILED: Gagal menjalankan LibreOffice: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!(
            "EXECUTION_FAILED: LibreOffice gagal mengonversi dokumen. {}",
            stderr.trim()
        ));
    }

    // Locate the converted file inside out_dir matching the target extension
    let converted_path = fs::read_dir(&out_dir)
        .map_err(|e| format!("Gagal membaca direktori output LibreOffice: {e}"))?
        .flatten()
        .map(|entry| entry.path())
        .find(|p| {
            p.extension()
                .and_then(|e| e.to_str())
                .map(|e| e.eq_ignore_ascii_case(ext))
                .unwrap_or(false)
        })
        .ok_or_else(|| {
            "EXECUTION_FAILED: File hasil konversi LibreOffice tidak ditemukan.".to_string()
        })?;

    let data = fs::read(&converted_path)
        .map_err(|e| format!("Gagal membaca hasil konversi LibreOffice: {e}"))?;

    Ok(NativeCommandBytesResult {
        data,
        tool_version: Some(version),
    })
}

#[tauri::command]
pub fn run_qpdf_encrypt(
    input_bytes: Vec<u8>,
    user_password: String,
    owner_password: String,
    allow_printing: bool,
    allow_copying: bool,
    allow_modifying: bool,
) -> Result<Vec<u8>, String> {
    let (bin, _) = find_tool_binary("qpdf")
        .ok_or_else(|| "TOOL_NOT_INSTALLED: qpdf tidak ditemukan.".to_string())?;

    let workdir = TempWorkDir::create("qpdf-enc")?;
    let in_path = workdir.path().join("input.pdf");
    let out_path = workdir.path().join("output.pdf");
    fs::write(&in_path, &input_bytes)
        .map_err(|e| format!("Gagal menulis file input sementara: {e}"))?;

    let output = new_command(&bin)
        .arg("--encrypt")
        .arg(&user_password)
        .arg(&owner_password)
        .arg("256")
        .arg(format!("--print={}", if allow_printing { "full" } else { "none" }))
        .arg(format!("--extract={}", if allow_copying { "y" } else { "n" }))
        .arg(format!("--modify={}", if allow_modifying { "all" } else { "none" }))
        .arg("--")
        .arg(&in_path)
        .arg(&out_path)
        .output()
        .map_err(|e| format!("EXECUTION_FAILED: Gagal menjalankan qpdf: {e}"))?;

    if !output.status.success() || !out_path.exists() {
        let stderr = String::from_utf8_lossy(&output.stderr).to_lowercase();
        if stderr.includes_any(&["invalid password", "encrypted"]) {
            return Err("PASSWORD_REQUIRED".to_string());
        }
        return Err(format!("EXECUTION_FAILED: {}", stderr.trim()));
    }

    fs::read(&out_path).map_err(|e| format!("Gagal membaca hasil enkripsi qpdf: {e}"))
}

#[tauri::command]
pub fn run_qpdf_decrypt(input_bytes: Vec<u8>, password: String) -> Result<Vec<u8>, String> {
    let (bin, _) = find_tool_binary("qpdf")
        .ok_or_else(|| "TOOL_NOT_INSTALLED: qpdf tidak ditemukan.".to_string())?;

    let workdir = TempWorkDir::create("qpdf-dec")?;
    let in_path = workdir.path().join("input.pdf");
    let out_path = workdir.path().join("output.pdf");
    fs::write(&in_path, &input_bytes)
        .map_err(|e| format!("Gagal menulis file input sementara: {e}"))?;

    let output = new_command(&bin)
        .arg(format!("--password={password}"))
        .arg("--decrypt")
        .arg(&in_path)
        .arg(&out_path)
        .output()
        .map_err(|e| format!("EXECUTION_FAILED: Gagal menjalankan qpdf: {e}"))?;

    if !output.status.success() || !out_path.exists() {
        let stderr = String::from_utf8_lossy(&output.stderr).to_lowercase();
        if output.status.code() == Some(2) || stderr.includes_any(&["password", "invalid"]) {
            return Err("INVALID_PASSWORD".to_string());
        }
        return Err(format!("EXECUTION_FAILED: {}", stderr.trim()));
    }

    fs::read(&out_path).map_err(|e| format!("Gagal membaca hasil dekripsi qpdf: {e}"))
}

trait StrIncludesAny {
    fn includes_any(&self, needles: &[&str]) -> bool;
}

impl StrIncludesAny for str {
    fn includes_any(&self, needles: &[&str]) -> bool {
        needles.iter().any(|needle| self.contains(needle))
    }
}
