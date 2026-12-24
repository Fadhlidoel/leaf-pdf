# Leaf PDF — Rencana Proyek

Aplikasi PDF desktop open-source dengan pendekatan **Web-first -> Desktop App**.

## 1. Tujuan & Lingkup
- **Nama Aplikasi:** Leaf PDF
- **Target Akhir:** Desktop App (Windows/macOS/Linux), dibangun sebagai Web App terlebih dahulu agar pengembangan dan pengujian cepat.
- **Sifat Proyek:** Pribadi & Open-Source (GitHub).
- **Pemrosesan File:** Offline / lokal di perangkat pengguna (tanpa server wajib).

## 2. Tech Stack
- **Frontend:** React + TypeScript + Vite + Tailwind CSS
- **Desktop Wrapper (tahap lanjutan):** Tauri v2 (atau Electron jika nanti lebih nyaman tanpa Rust)
- **View PDF:** `pdfjs-dist` (Apache-2.0)
- **Manipulasi & Edit Ringan:** `pdf-lib` (MIT)
- **Compress & Convert (bertahap):**
  - Tahap web: Gambar <-> PDF, kompresi berbasis optimasi gambar/canvas
  - Tahap desktop: Integrasi tool lokal opsional (`Ghostscript`, `LibreOffice`) untuk kompresi kuat & konversi Office <-> PDF
- **Scan:** Import foto/gambar -> koreksi perspektif -> filter dokumen -> simpan ke PDF (+ OCR opsional)

## 3. Arah Visual (Dark Mode Utama)
- **Background Utama (Base):** `#111315`
- **Surface Panel:** `#1A1D21`
- **Border Halus:** `#2A2F36`
- **Teks Utama:** `#E8ECEF` (rasio kontras `15.67:1` terhadap `#111315`)
- **Teks Sekunder:** `#9CA3AF` (rasio kontras `6.66:1` terhadap `#1A1D21`)
- **Aksen Utama:** `#CBF23D` (rasio kontras `14.46:1` dengan teks `#111315`)
- **Aksen Destruktif / Error:** `#F87171`
- **Aksen Info:** `#38BDF8`

## 4. Roadmap Pengembangan
1. **Fase 0 — Fondasi:** Setup proyek React + TypeScript + Vite + Tailwind + `pdfjs-dist` + `pdf-lib` di `D:\Project\leafpdf`.
2. **Fase 1 — Home & PDF Viewer:** Drag & drop / buka PDF, render halaman, zoom, navigasi halaman, thumbnail, pencarian teks.
3. **Fase 2 — Manipulasi & Edit Dasar:** Merge, split, putar/hapus/urutkan halaman, tambah teks/gambar/anotasi, simpan PDF baru.
4. **Fase 3 — Compress & Convert:** Kompresi PDF, Gambar <-> PDF, lalu PDF <-> Office.
5. **Fase 4 — Fitur Scan:** Import foto dokumen, crop & luruskan perspektif, filter dokumen, ekspor PDF (opsional OCR).
6. **Fase 5 — Tanda Tangan & Keamanan:** Password protect/unlock, watermark, tanda tangan visual/digital.
7. **Fase 6 — Desktop Build & Rilis:** Bungkus dengan Tauri v2, optimasi performa file besar, rilis open-source di GitHub.
