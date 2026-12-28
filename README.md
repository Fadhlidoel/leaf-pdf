<div align="center">
  <img src="src-tauri/icons/128x128.png" alt="Leaf PDF Logo" width="84" height="84" />
  <h1>Leaf PDF</h1>
  <p>
    <strong>Aplikasi desktop PDF offline-first</strong> untuk membaca, mengatur halaman, mengompres, memindai dokumen, OCR offline, dan mengamankan file PDF langsung di perangkat Anda.
  </p>
  <p>
    <a href="https://github.com/Fadhlidoel/leaf-pdf/releases"><img src="https://img.shields.io/github/v/release/Fadhlidoel/leaf-pdf?label=Rilis&color=CBF23D" alt="Rilis Terbaru" /></a>
    <a href="https://github.com/Fadhlidoel/leaf-pdf/actions/workflows/ci.yml"><img src="https://github.com/Fadhlidoel/leaf-pdf/actions/workflows/ci.yml/badge.svg" alt="Status CI" /></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/Lisensi-MIT-blue.svg" alt="Lisensi MIT" /></a>
    <img src="https://img.shields.io/badge/Platform-Windows%20x64-0078D6.svg" alt="Platform Windows x64" />
  </p>
</div>

---

## Tentang Leaf PDF

**Leaf PDF** adalah aplikasi PDF desktop open-source yang dibangun dengan pendekatan **100% pemrosesan lokal (offline-first)**. Seluruh dokumen diproses langsung di perangkat Anda tanpa perlu mengunggah file ke server pihak ketiga.

---

## Fitur Utama

- **PDF Viewer Cepat & Ringan**
  - Virtualisasi halaman dan thumbnail agar tetap responsif saat membuka dokumen besar (120+ halaman).
  - Mode *split-screen*, zoom fleksibel, pencarian teks, *auto-hide toolbar*, dan menu klik-kanan per halaman.
- **Atur Halaman (Merge, Split & Organize)**
  - Gabung beberapa PDF (*Merge*), pisah halaman (*Split*), putar, hapus, ekstrak, dan urutkan ulang halaman secara visual.
- **Kompresi & Konversi**
  - Kompresi ukuran file PDF langsung di lokal.
  - Konversi **Gambar ↔ PDF** secara offline.
  - Dukungan konversi **Office ↔ PDF** dan kompresi lanjutan melalui engine lokal opsional (**LibreOffice** / **Ghostscript**).
- **Scan Dokumen**
  - Impor foto dokumen ke antrean scan, koreksi perspektif, terapkan filter dokumen, lalu ekspor menjadi PDF.
- **OCR Offline (Bahasa Indonesia & Inggris)**
  - Ekstraksi teks dari gambar atau PDF hasil scan menggunakan `tesseract.js` dengan paket bahasa `ind` & `eng` yang sudah terpaket di dalam installer (bekerja tanpa internet).
- **Keamanan, Watermark & Anotasi**
  - Enkripsi dan dekripsi password PDF menggunakan `qpdf-wasm`.
  - Tambahkan watermark, anotasi teks/gambar, dan tanda tangan visual.

---

## Download & Instalasi (Windows x64)

Unduh installer terbaru melalui halaman **[GitHub Releases](https://github.com/Fadhlidoel/leaf-pdf/releases)**:

| Paket | Format | Keterangan |
| :--- | :--- | :--- |
| `Leaf PDF_x.x.x_x64-setup.exe` | NSIS Installer | Direkomendasikan untuk instalasi cepat di Windows |
| `Leaf PDF_x.x.x_x64_en-US.msi` | MSI Installer | Alternatif paket installer standar Windows |
| `SHA256SUMS.txt` | Checksum | Hash SHA-256 untuk memverifikasi integritas file |

### Catatan Windows Defender SmartScreen

Karena Leaf PDF adalah proyek open-source pribadi yang belum menggunakan sertifikat *code signing* komersial, Windows mungkin menampilkan peringatan **"Windows protected your PC"** saat pertama kali menjalankan installer.

Untuk melanjutkan instalasi:
1. Klik **More info** (*Informasi selengkapnya*).
2. Klik **Run anyway** (*Tetap jalankan*).

Anda dapat memverifikasi keaslian file yang diunduh dengan mencocokkan hash SHA-256 terhadap `SHA256SUMS.txt` melalui PowerShell:

```powershell
Get-FileHash ".\Leaf PDF_0.1.0_x64-setup.exe" -Algorithm SHA256
```

### Kebutuhan Sistem & Engine Opsional

- **Sistem Operasi:** Windows 10 / Windows 11 (64-bit).
- **WebView2 Runtime:** Sudah terpasang otomatis di Windows 11 dan Windows 10 versi terbaru. Pada Windows 10 versi lama yang belum memilikinya, installer akan mengunduh WebView2 secara otomatis saat instalasi.
- **Engine Opsional (LibreOffice & Ghostscript):** Tidak dibundel di dalam installer utama (~22 MB) agar ukuran unduhan tetap ringan. Jika Anda membutuhkan konversi dokumen Office atau kompresi kuat, Leaf PDF dapat mendeteksi instalasi lokal yang sudah ada atau membantu mengunduhnya dari dalam aplikasi.

---

## Tampilan Antarmuka

> *Screenshot antarmuka akan ditambahkan pada rilis resmi di `docs/screenshots/`.*

---

## Pengembangan & Build Lokal

### Prasyarat

- **Node.js** 22 atau lebih baru
- **pnpm** (package manager)
- **Rust toolchain** (`rustup`, `cargo`, `rustc`)
- **Visual Studio Build Tools (C++ workload)** & **WebView2** (untuk build desktop Windows)

### Menjalankan Aplikasi secara Lokal

```bash
# 1. Clone repositori
git clone https://github.com/Fadhlidoel/leaf-pdf.git
cd leaf-pdf

# 2. Install dependensi
pnpm install

# 3. Sinkronkan aset OCR offline (worker, tesseract-core, traineddata eng & ind)
pnpm ocr:sync-assets

# 4. Jalankan mode pengembangan web
pnpm dev

# Atau jalankan langsung sebagai aplikasi desktop Tauri
pnpm tauri:dev
```

### Build Installer Desktop (Produksi)

```bash
# Otomatis menjalankan pnpm ocr:sync-assets && pnpm build, lalu membungkus installer NSIS & MSI
pnpm tauri:build
```

Hasil build installer akan tersimpan di:
- `src-tauri/target/release/bundle/nsis/` (`.exe`)
- `src-tauri/target/release/bundle/msi/` (`.msi`)

### Pengujian & Kualitas Kode

```bash
# Menjalankan seluruh unit test (Vitest)
pnpm test

# Menjalankan linter (ESLint)
pnpm lint
```

---

## Tech Stack

| Lapisan | Teknologi |
| :--- | :--- |
| Desktop Runtime | [Tauri v2](https://v2.tauri.app/) (Rust) |
| Frontend | React 19, TypeScript, Vite, Tailwind CSS v4 |
| Rendering PDF | `pdfjs-dist` |
| Manipulasi PDF | `pdf-lib` |
| Enkripsi / Dekripsi | `@neslinesli93/qpdf-wasm` |
| OCR Offline | `tesseract.js` (`eng` + `ind`) |
| Ikon | `lucide-react` |
| Pengujian | Vitest, ESLint |

---

## Catatan Proyek & Lisensi

Proyek ini dikembangkan sebagai proyek pribadi yang dibuka secara open-source. Anda bebas menggunakan, mempelajari, atau melakukan *fork* terhadap repositori ini sesuai ketentuan lisensi.

Didistribusikan di bawah lisensi **MIT**. Lihat file [LICENSE](LICENSE) untuk detail lengkapnya.
