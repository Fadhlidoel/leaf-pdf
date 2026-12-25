# Leaf PDF — Design System Specification (`DESIGN.md`)

Dokumen ini adalah *single source of truth* untuk seluruh keputusan visual, token warna, tipografi, tata letak (*layout*), dan spesifikasi komponen aplikasi desktop **Leaf PDF**. Semua kode UI yang dihasilkan wajib mematuhi spesifikasi ini bersama aturan interaksi di [`UX_RULES.md`](./UX_RULES.md) agar antarmuka konsisten, tajam, nyaman untuk penggunaan jangka panjang, dan bebas dari pola *AI slop*.

---

## 1. Arah Visual & Filosofi Desain

- **Gaya Visual**: *Industrial-Utility Desktop Software* (terinspirasi dari kepadatan informasi dan presisi Linear, VS Code, dan Figma Desktop).
- **Karakter**: Tenang, fokus pada dokumen, minim dekorasi, kontras tinggi tanpa menyilaukan mata (*anti-halation*), dengan struktur garis batas `1px` yang tajam alih-alih *drop-shadow* tebal.
- **Prinsip Aksen**: Warna aksen *Electric Lime* (`#CBF23D`) diperlakukan sebagai sinyal presisi tinggi—hanya muncul pada tombol aksi primer (*CTA*), indikator *tool/tab* aktif, batas seleksi (*bounding box*), dan progres aktif.
- **Offline-First & Jujur**: Seluruh aset (font, ikon, worker, WASM) berjalan lokal. Tanpa angka, status, atau kontrol OS palsu saat berjalan di mode web.

---

## 2. Token Warna (*Color System*)

### A. Surface & Background
| Token CSS | HEX / RGBA | Penggunaan |
|---|---|---|
| `--bg-canvas` | `#0E0F11` | Area kerja utama (*viewport* belakang kertas PDF, latar belakang tabel & *grid* tool). |
| `--bg-surface` | `#15171A` | *Sidebar* kiri, panel *Inspector* kanan, *tab bar*, *toolbar* atas, dan *status bar* bawah. |
| `--bg-elevated` | `#1E2125` | Kartu *Quick Tools*, *input field*, tombol sekunder, *dropdown*, *popover*, dan *radio card*. |
| `--bg-hover` | `#25292E` | Kondisi *hover* pada baris tabel, tombol sekunder, dan item *sidebar*. |
| `--bg-floating` | `rgba(21, 23, 26, 0.92)` | *Floating pill* paginasi & zoom di bawah *canvas* viewer (dengan `backdrop-filter: blur(8px)`). |

### B. Border & Divider
| Token CSS | HEX | Penggunaan |
|---|---|---|
| `--border-subtle` | `#2A2E34` | Garis pemisah panel `1px`, batas kartu, batas *input*, dan garis antar baris tabel. |
| `--border-strong` | `#383E47` | Batas *dropzone* (`dashed`), batas elemen saat *hover*, dan batas *thumbnail* non-aktif. |
| `--border-active` | `#CBF23D` | Batas kartu radio terpilih, *thumbnail* terpilih, dan *drag-over dropzone*. |

### C. Tipografi (*Text Colors*)
| Token CSS | HEX | Penggunaan |
|---|---|---|
| `--text-primary` | `#F2F4F3` | Judul halaman, nama file, teks utama UI, dan ikon aktif (putih lembut, bukan `#FFFFFF`). |
| `--text-secondary` | `#A0A6AF` | Subjudul, deskripsi kartu, label properti, dan *metadata* (tanggal, halaman, ukuran). |
| `--text-muted` | `#858D99` | *Placeholder* input, teks *disabled*, *shortcut badge*, dan teks *status bar* pasif (disesuaikan dari `#6B727E` agar lolos kontras WCAG AA ≥ 4,5:1 di atas `#15171A` dan `#1E2125`). |
| `--text-on-accent` | `#0E0F11` | Teks dan ikon **di atas** latar `#CBF23D` (wajib gelap untuk kontras WCAG AAA). |

### D. Aksen & Status Semantik
| Token CSS | HEX / RGBA | Penggunaan |
|---|---|---|
| `--accent-primary` | `#CBF23D` | Tombol primer (`Open PDF`, `Save All`, `Export`), *active indicator*, *progress bar*, *scissor badge*. |
| `--accent-hover` | `#D8F764` | Kondisi *hover* tombol primer. |
| `--accent-soft` | `rgba(203, 242, 61, 0.12)` | Latar belakang *active tool* di *toolbar*, *active nav* di *sidebar*, dan *highlight* teks. |
| `--accent-row-bg` | `rgba(203, 242, 61, 0.08)` | Latar belakang baris tabel yang sedang terpilih (seperti baris aktif di `Recent Files`). |
| `--status-success` | `#4ADE80` | Status `Done`, *scanner connected*, indikator *saved* (bg badge: `rgba(74, 222, 128, 0.12)`). |
| `--status-warning` | `#FBBF24` | Peringatan *unsaved changes* atau *large file* (bg badge: `rgba(251, 191, 36, 0.12)`). |
| `--status-error` | `#F87171` | Status `Password required`, *failed*, aksi *destructive* (bg badge: `rgba(248, 113, 113, 0.12)`). |

### E. Source File Coding (Khusus Mode *Merge PDF*)
Untuk membedakan asal halaman pada *Visual Grid* `Merge & Split`, gunakan garis atas (`3px solid`) pada *thumbnail* dengan urutan warna berikut:
- File 1: `#2DD4BF` (Teal)
- File 2: `#F59E0B` (Amber)
- File 3: `#60A5FA` (Sky Blue)
- File 4: `#A78BFA` (Soft Violet)

---

## 3. Tipografi (*Typography*)

- **Font Utama (UI & Dokumen)**: `'Inter', 'Segoe UI', -apple-system, BlinkMacSystemFont, sans-serif` (offline-safe; gunakan font sistem atau bundel `.woff2` lokal, tanpa CDN eksternal).
- **Font Monospace (Data, Path, Shortcut)**: `'JetBrains Mono', 'Cascadia Code', ui-monospace, monospace`

### Skala Tipografi
| Peran | Ukuran | Weight | Line-Height | Aturan Khusus |
|---|---|---|---|---|
| **Page Title** (`Home`, `Compress PDF`) | `20px` | `600` | `1.3` | `letter-spacing: -0.02em` |
| **Section / Panel Header** (`Recent Files`, `Settings`) | `14px` | `600` | `1.4` | Warna `--text-primary` |
| **Body & Table Cell** (Nama file, tombol) | `13px` | `400` / `500` | `1.4` | Nama file pakai `500` |
| **Secondary / Description** | `12px` | `400` | `1.45` | Warna `--text-secondary` |
| **Inspector Label / Eyebrow** (`COMPRESSION LEVEL`) | `11px` | `600` | `1.2` | `uppercase`, `letter-spacing: 0.06em`, warna `--text-muted` |
| **Shortcut Badge & Status Bar** | `11px` | `500` | `1.2` | Gunakan font *monospace* untuk *shortcut* (`Ctrl+K`) |

### Aturan Numerik (Wajib)
Semua angka yang disejajarkan atau berubah dinamis (**ukuran file, jumlah halaman, persentase progres, zoom %, timestamp**) **WAJIB** menggunakan:
```css
font-variant-numeric: tabular-nums;
```
Kolom angka di tabel (`Pages`, `Size`) wajib **rata kanan (*right-aligned*)**.

---

## 4. Arsitektur Layout & Dimensi Shell

Aplikasi menggunakan **Frameless Desktop Shell** dengan struktur tinggi tetap:

1. **Top Tab Bar (`height: 38px`, `--bg-surface`)**:
   - Berisi tab `Home` (pinned, tanpa tombol tutup), tab dokumen aktif, tab tool aktif (menampilkan indikator progres seperti `Compress PDF (2/5)` + titik `#CBF23D`), tombol `+`, dan kontrol jendela OS di kanan (`—`, `□`, `×` — hanya dirender di runtime Tauri v2, disembunyikan di mode web).
2. **App Header / Sub-Toolbar (`height: 52px`, `--bg-surface`, `border-bottom: 1px solid #2A2E34`)**:
   - Kiri: Logo ikon daun `#CBF23D` + teks `Leaf PDF` (`15px`, `600`).
   - Tengah/Kiri: *Search bar* (`Search files, folders, or tools...` + badge `Ctrl+K` atau `Ctrl+F` di viewer, adaptif `⌘` di macOS).
   - Kanan: Aksi primer (`+ Open PDF`, `Save` / `Download`).
3. **Workspace Body (`flex: 1`, `overflow: hidden`)**:
   - **Halaman Home**: *Sidebar* kiri (`240px`, `--bg-surface`) + Konten utama (`flex: 1`, `--bg-canvas`, padding `24px 32px`).
   - **Document Viewer**: *Thumbnail Sidebar* kiri (`220px`, collapsible) + *Canvas* tengah (`flex: 1`, `--bg-canvas`) + *Contextual Inspector* kanan (`280px`, `--bg-surface`).
   - **Tool Tabs (`Compress`, `Convert`, `OCR`, `Merge & Split`, `Scan`)**: *Main Stage* kiri (`flex: 1`, `--bg-canvas`, padding `24px 28px`) + *Settings Inspector* kanan (`320px`, `--bg-surface`, `border-left: 1px solid #2A2E34`).
4. **Bottom Status Bar (`height: 28px`, `--bg-surface`, `border-top: 1px solid #2A2E34`)**:
   - Kiri: Indikator *engine* (titik hijau/lime + `Offline Local Engine`), status proses aktif, atau jumlah file.
   - Kanan: *Toggle* `Reading Mode` (khusus viewer), `Zoom %`, dan versi aplikasi.

---

## 5. Spesifikasi Komponen Utama

### A. Radius & Elevasi
- **Border Radius**:
  - Tombol, *input*, *badge*: `6px` (`rounded-md`).
  - Kartu (*Quick Tools*, *Radio Card*, *Thumbnail Container*, Tabel): `8px` (`rounded-lg`).
  - *Floating Pill* (Viewer) & *Status Pill*: `9999px` (`rounded-full`) atau `10px`.
- **Shadow**:
  - Hindari *drop-shadow* pada kartu UI. Gunakan `border: 1px solid #2A2E34`.
  - Hanya gunakan *shadow* pada **kertas PDF di dalam canvas** (`0 8px 24px rgba(0, 0, 0, 0.45)`) dan **floating pagination pill** (`0 4px 16px rgba(0, 0, 0, 0.5)`).

### B. Tombol (*Buttons*)
- **Primary CTA**: `bg: #CBF23D`, `color: #0E0F11`, `font-weight: 600`, `height: 36px` (atau `40px` untuk *full-width inspector CTA*), `padding: 0 16px`. **Dilarang memakai *outer neon glow* (`box-shadow` berwarna hijau).**
- **Secondary**: `bg: #1E2125`, `border: 1px solid #2A2E34`, `color: #F2F4F3`, `hover: #25292E`.
- **Row Action Micro-Button (`Save`, `Open`, `Unlock`, `Retry`)**: `height: 28px`, `padding: 0 10px`, `font-size: 12px`, `bg: #1E2125`, `border: 1px solid #2A2E34`.
- **Disabled State**: `opacity: 0.4`, `pointer-events: none`.

### C. Tabel (`Recent Files` & `Batch Queue`)
- Tinggi baris (*row height*): `42px`–`44px`.
- Header tabel: `12px`, `font-weight: 500`, warna `--text-muted`, `border-bottom: 1px solid #2A2E34`.
- Progress Bar (di dalam sel status): tinggi `4px`, track `#2A2E34`, fill `#CBF23D`, `border-radius: 999px`.

### D. Radio Option Card (Panel Kanan Inspector)
- Digunakan untuk memilih *Compression Level* dan *Split Method*.
- Default: `bg: #1E2125`, `border: 1px solid #2A2E34`, `padding: 12px 14px`.
- Selected: `border: 1.5px solid #CBF23D`, latar tetap gelap (`#1E2125` atau `rgba(203, 242, 61, 0.04)`), lingkaran radio diisi titik `#CBF23D`.

### E. Komponen Khusus Tool
- **Dropzone (Empty State)**: `border: 1.5px dashed #383E47`, `bg: rgba(30, 33, 37, 0.4)`, `border-radius: 10px`. Saat *drag-over*, ubah menjadi `border-color: #CBF23D` dan `bg: rgba(203, 242, 61, 0.06)`.
- **Split Cut Line**: Garis vertikal putus-putus `1.5px dashed #CBF23D` di celah antar *thumbnail* dengan tombol lingkaran `28px` berlatar `#CBF23D` dan ikon gunting `#0E0F11`.
- **Scan Crop Handles**: Siku sudut (`L-shape`, ketebalan `2px`, panjang `14px`) berwarna `#CBF23D` di keempat sudut dokumen pada *live preview*.

### F. Ikonografi
- Gunakan satu pustaka ikon garis (*outline*) yang konsisten: **Lucide Icons** (stroke width `1.5px` atau `1.75px`).
- Ukuran standar: `16px` (tombol, *sidebar*, tabel), `18px` (*toolbar* editor), `32px–40px` (*empty state dropzone*).
- **Dilarang keras** menggunakan emoji sebagai pengganti ikon UI.

---

## 6. Variabel CSS Siap Pakai (`tokens.css` / `src/index.css`)

```css
:root {
  /* Surfaces */
  --bg-canvas: #0E0F11;
  --bg-surface: #15171A;
  --bg-elevated: #1E2125;
  --bg-hover: #25292E;
  --bg-floating: rgba(21, 23, 26, 0.92);

  /* Borders */
  --border-subtle: #2A2E34;
  --border-strong: #383E47;
  --border-active: #CBF23D;

  /* Text */
  --text-primary: #F2F4F3;
  --text-secondary: #A0A6AF;
  --text-muted: #858D99;
  --text-on-accent: #0E0F11;

  /* Accent */
  --accent-primary: #CBF23D;
  --accent-hover: #D8F764;
  --accent-soft: rgba(203, 242, 61, 0.12);
  --accent-row-bg: rgba(203, 242, 61, 0.08);

  /* Semantic */
  --status-success: #4ADE80;
  --status-success-bg: rgba(74, 222, 128, 0.12);
  --status-warning: #FBBF24;
  --status-warning-bg: rgba(251, 191, 36, 0.12);
  --status-error: #F87171;
  --status-error-bg: rgba(248, 113, 113, 0.12);

  /* Merge Source File Coding */
  --source-file-1: #2DD4BF;
  --source-file-2: #F59E0B;
  --source-file-3: #60A5FA;
  --source-file-4: #A78BFA;

  /* Typography */
  --font-sans: 'Inter', 'Segoe UI', -apple-system, BlinkMacSystemFont, sans-serif;
  --font-mono: 'JetBrains Mono', 'Cascadia Code', ui-monospace, monospace;

  /* Radii */
  --radius-sm: 4px;
  --radius-md: 6px;
  --radius-lg: 8px;
}
```

---

## 7. Aturan Anti-Slop & Aksesibilitas (Wajib Dicek Sebelum Selesai)

1. **No Neon Glow**: Jangan tambahkan `shadow-lime-400/50` atau efek pendaran cahaya di sekitar tombol `#CBF23D`.
2. **No Generic Gradients**: Jangan gunakan gradasi warna pada latar belakang, kartu, atau *header*. Semua *surface* bersifat *flat solid*.
3. **OS Consistency**: Di jendela Windows/Linux, *shortcut* wajib `Ctrl+K` / `Ctrl+F` (`⌘K` / `⌘F` hanya di macOS).
4. **Accurate Sorting**: Panah sortir pada `Last modified` wajib `↓` (*descending*) saat menampilkan file terbaru di atas.
5. **High Density**: Pertahankan *padding* yang ringkas khas aplikasi desktop—hindari celah kosong berlebih ala *landing page* web.
6. **Keyboard & Contrast**: Seluruh kontrol dapat dioperasikan keyboard dengan `:focus-visible` `#CBF23D`, tombol ikon wajib `aria-label`, dan seluruh teks memenuhi WCAG AA (≥ 4,5:1).
