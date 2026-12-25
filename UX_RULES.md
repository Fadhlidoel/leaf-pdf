# Leaf PDF — UX Architecture & Interaction Rules

Dokumen ini menjadi acuan standar perilaku antarmuka (UI/UX) untuk aplikasi **Leaf PDF**. Setiap komponen dan alur fitur wajib mengikuti aturan kondisi (*state*) di bawah ini agar pengalaman pengguna tetap konsisten, non-blocking, dan bebas dari pola *AI slop*.

---

## 1. Prinsip Dasar & Arsitektur Global

1. **Non-Blocking Multi-Tab Workspace**:
   - Semua *Quick Tools* (`Kompres`, `Konversi`, `OCR`, `Gabung & Pisah`, `Scan`) **WAJIB** dibuka sebagai **Dedicated Tool Tab** di baris *title bar* (sejajar dengan tab `Home` dan tab dokumen), bukan *pop-up modal*.
   - Proses berat (seperti *batch* OCR atau kompresi) berjalan di latar belakang per tab. Judul tab wajib menampilkan indikator progres ringkas (contoh: `OCR (4/10)`).
2. **Jangan Memaksa Native File Dialog**:
   - Mengklik tombol tool di `Home` tidak boleh langsung memunculkan jendela *Open File* OS.
   - Buka wadah tab-nya terlebih dahulu dan sediakan **3 cara input sekaligus**: *Drag & Drop Zone*, tombol *Browse Files*, dan pintasan *Pick from Recent Files*.
3. **Konsistensi Visual & Aksen `#CBF23D`**:
   - Aksen primer `#CBF23D` hanya digunakan untuk: tombol eksekusi utama (*CTA*), indikator *active tool/tab*, *bounding box* objek terpilih, dan *progress bar* aktif.
   - Dilarang menggunakan efek *outer neon glow* pada tombol utama.
4. **Adaptasi Istilah Simpan (Desktop vs Web)**:
   - Jika berjalan **Offline/Desktop**: gunakan istilah **`Save`** (satu-satu) dan **`Save All to Folder`** (*batch*).
   - Jika berjalan **Web/Cloud**: gunakan istilah **`Download`** (satu-satu) dan **`Download All (.zip)`** (*batch*).
5. **OS-Aware Shortcuts**:
   - Deteksi OS secara dinamis. Tampilkan `Ctrl + K` / `Ctrl + F` di Windows/Linux, dan `⌘K` / `⌘F` hanya di macOS.

---

## 2. Flowchart Navigasi Global

```mermaid
flowchart TD
    A[Halaman Home] -->|Klik File / Open PDF / Drop PDF| B[Tab Document Viewer & Editor]
    A -->|Klik Kompres / Konversi / OCR| C[Tab Tool: Queue-Based Batch]
    A -->|Klik Gabung & Pisah| D[Tab Tool: Visual Grid]
    A -->|Klik Scan| E[Tab Tool: Capture Queue]

    C -->|Selesai: Klik 'Open'| B
    D -->|Selesai Export: Klik 'Open'| B
    E -->|Selesai Save PDF: Klik 'Open'| B

    C -.->|Proses Background| F[User Bebas Pindah Tab Lain]
    D -.->|Proses Background| F
    E -.->|Proses Background| F
```

---

## 3. Aturan UX per Halaman & Fitur

### A. Halaman Home
- **Drag & Drop Global**: Seluruh area panel utama `Home` adalah *dropzone* aktif. Saat pengguna menyeret file PDF ke atas jendela aplikasi, tampilkan *overlay* tipis berbingkai putus-putus `#CBF23D` bertuliskan *"Drop PDF to open instantly"*.
- **Tabel Recent Files**:
  - Kepadatan baris (*row height*): `40px–44px`.
  - Kolom wajib: `File name`, `Location` (badge folder), `Pages` (rata kanan, `tabular-nums`), `Last modified` (panah sortir akurat: `↓` untuk terbaru dulu), `Size` (rata kanan, `tabular-nums`), dan menu aksi `...`.
  - **Empty State**: Jika belum ada riwayat file, sembunyikan tabel dan tampilkan *dropzone* besar dengan tombol `Open PDF`.
  - **Clear History**: Wajib memicu dialog konfirmasi (*destructive action*), bukan langsung menghapus.

---

### B. Document Viewer & Editor
- **Isolasi Canvas**: Latar belakang *viewport* (`#0E0F11`) harus lebih gelap dari panel (`#15171A`). Kertas PDF diberi *border* halus `1px solid #2A2E34` dan *ambient shadow* lembut.
- **Contextual Inspector (Panel Kanan)**:
  - Isi panel kanan berubah secara dinamis mengikuti *tool* yang aktif di *toolbar* atas (misal: memilih `Highlight` memunculkan `Highlight Properties`; memilih `Text Box` memunculkan `Typography Properties`).
  - Jika tidak ada *tool* atau objek yang dipilih (`Hand` / `Select Cursor`), panel kanan menampilkan *Document Info* atau bisa diciutkan (*collapsible*).
- **Reading Mode / Paper Tint**: Sediakan *toggle* di *bottom status bar* untuk meredupkan kecerahan halaman PDF saat membaca di ruangan gelap tanpa mengubah warna asli dokumen saat di-*export*.
- **Unsaved Changes Guard**: Jika pengguna menutup tab dokumen yang memiliki perubahan belum disimpan, munculkan dialog: `Save` | `Don't Save` | `Cancel`.

---

### C. Pola 1: Queue-Based Batch (`Kompres`, `Konversi`, `OCR`)

Menggunakan tata letak **Split Workspace**: Area Kiri/Tengah (70%) untuk antrean file, Panel Kanan (30%) untuk konfigurasi parameter & tombol eksekusi.

#### State Machine per Item Antrean
```mermaid
stateDiagram-v2
    [*] --> Queued: File ditambahkan
    Queued --> Processing: User klik 'Process All'
    Queued --> Removed: User klik hapus (X)
    Processing --> Done: Berhasil diproses
    Processing --> Failed: Error (Password / Korup)
    Processing --> Canceled: User klik 'Cancel'
    Failed --> Queued: User klik 'Unlock' / 'Retry'
    Canceled --> Queued: User klik 'Retry'
    Done --> [*]: User klik 'Save' / 'Save All'
```

#### Aturan Setiap Kondisi:
1. **Empty State (Belum ada file)**:
   - Area kiri menampilkan *Dropzone* + tombol `Browse Files` + daftar 3–5 file terbaru (*Pick from Recent*).
   - Tombol eksekusi di panel kanan dalam kondisi `disabled`.
2. **Ready State (File masuk antrean)**:
   - Area kiri berubah menjadi tabel antrean. Tombol `Add More Files` tetap tersedia di bagian atas tabel.
   - Panel kanan menampilkan parameter spesifik:
     - **Kompres**: Preset (*Extreme*, *Recommended*, *Low*) + estimasi persentase penghematan.
     - **Konversi**: Target format (*DOCX*, *PNG*, *JPG*, *TXT*) + opsi *page range*.
     - **OCR**: Pilihan bahasa dokumen (mendukung multi-bahasa, misal `ID + EN`) + opsi output (*Searchable PDF* atau *Plain Text*).
   - Tombol primer `#CBF23D`: **`Process All (N)`**.
3. **Processing State (Sedang berjalan)**:
   - Parameter di panel kanan terkunci (*disabled*). Tombol primer berubah menjadi **`Cancel Remaining`**.
   - Setiap baris menampilkan *progress bar* individual. File yang sudah selesai lebih dulu **langsung bisa disimpan/diunduh satu-satu** tanpa menunggu antrean lain beres.
4. **Partial Failure State (Sebagian gagal)**:
   - Proses tidak boleh berhenti total jika 1 file gagal.
   - Baris gagal diberi indikator merah redup (`#F87171`), pesan error singkat (contoh: *"File terkunci password"*), dan tombol aksi kontekstual (`Unlock` atau `Retry`).
5. **Completed State (In-Place Summary)**:
   - Jangan pindah halaman. Tampilkan *summary bar* di bawah tabel atau panel kanan (contoh: *"8 of 10 files compressed · Saved 14.2 MB"*).
   - Aksi per baris: tombol **`Save`** (satu-satu) + ikon **`Open`** (buka di Viewer).
   - Aksi massal (panel kanan): tombol primer `#CBF23D` **`Save All to Folder`** (atau `Download All .zip`) dan tombol sekunder **`Clear Completed`**.

---

### D. Pola 2: Visual Grid (`Gabung & Pisah`)

Menggunakan **Mode Switcher** di bagian atas area kerja: **`[ Merge PDF ]`** | **`[ Split PDF ]`**.

#### Alur Interaksi:
```mermaid
flowchart LR
    M[Mode Switch] -->|Merge| M1[Tambah >= 2 File]
    M1 --> M2[Grid Thumbnail Berkode Warna]
    M2 --> M3[Drag Urutan / Rotate / Hapus Halaman]
    M3 --> M4[Klik 'Merge & Save PDF']

    M -->|Split| S1[Pilih 1 File Sumber]
    S1 --> S2[Pilih Metode: Visual Cut / Range / Every N Pages]
    S2 --> S3[Preview Grup Output]
    S3 --> S4[Save Satu-Satu / Save All to Folder]
```

#### Aturan Setiap Kondisi:
- **Mode Merge**:
  - Setiap file PDF sumber diberi garis aksen tipis berwarna berbeda di bagian atas *thumbnail* agar pengguna tahu asal halaman saat menggeser urutan (*drag-and-drop*).
  - Hover pada *thumbnail* memunculkan aksi cepat: *Zoom Preview*, *Rotate 90°*, dan *Delete Page*.
- **Mode Split**:
  - Mendukung pemotongan visual: saat hover di celah antar *thumbnail*, muncul garis pemisah dengan ikon gunting (*Click to split here*).
  - Panel kanan menyediakan input cepat: *Split by page ranges* (misal `1-3, 4-10`), *Fixed interval* (setiap $N$ halaman), atau *Extract selected pages*.
  - Karena hasil *Split* berupa banyak file, tampilkan daftar hasil di panel kanan dengan opsi **Save per file** maupun **Save All to Folder**.

---

### E. Pola 3: Capture Queue (`Scan`)

Area tengah menampilkan *live preview* halaman terakhir, bagian bawah menampilkan *filmstrip* urutan halaman, dan panel kanan berisi kontrol *hardware*.

#### Aturan Setiap Kondisi Hardware:
1. **Detecting State**: Menampilkan *skeleton/spinner* ringan saat memindai perangkat WIA/TWAIN/eSCL yang terhubung.
2. **No Scanner Found State**: Tampilkan pesan jelas dengan tombol **`Refresh Devices`** dan opsi alternatif (misal: *"Import from Image/Camera"* jika didukung).
3. **Ready & Scanning State**:
   - Panel kanan mengatur: *Device*, *Source* (`Flatbed` / `ADF Feeder`), *DPI* (`150` / `300` / `600`), *Color Mode* (`Color` / `Grayscale` / `B&W`), dan *toggle* **`Auto-run OCR`**.
   - Saat memindai, tampilkan *progress* per halaman. Jika menggunakan *ADF Feeder*, halaman otomatis masuk berurutan ke *filmstrip*.
4. **Review & Edit State**:
   - Pengguna dapat melakukan *Rotate*, *Auto-Crop*, *Deskew* (meluruskan halaman miring), atau *Delete* pada halaman terpilih di *filmstrip* sebelum menekan tombol primer **`Save as PDF`**.

---

## 4. Matriks Penanganan Edge-Case & Error

| Skenario / Kondisi | Perilaku UX yang Wajib Diterapkan |
|---|---|
| **File PDF Terproteksi Password** | Jangan langsung menolak file. Tampilkan status `Locked` pada baris antrean dengan tombol **`Unlock`** yang membuka *inline input* password. |
| **File Bukan PDF / Korup** | Tolak saat *drop* dengan *toast notification* non-intrusif di pojok kanan bawah (hilang otomatis dalam 4 detik) yang menyebutkan nama file yang ditolak. |
| **File Sangat Besar (> 100 MB)** | Tampilkan *badge* peringatan halus (*"Large file — may take longer"*) tanpa memblokir pengguna. |
| **Menutup Tab Saat Proses Berjalan** | Wajib memunculkan dialog konfirmasi: *"Proses sedang berjalan (4/10). Hentikan proses dan tutup tab?"* (`Keep Running` / `Stop & Close`). |
| **Konflik Nama File Saat Save All** | Di panel kanan *batch*, sediakan opsi aturan penamaan otomatis (contoh: tambahkan akhiran `_compressed` atau `_ocr`) agar tidak menimpa file asli secara tidak sengaja. |

---

## 5. Checklist Singkat untuk AI Coding Agent (Antigravity)

Saat mengimplementasikan komponen dari dokumen ini, agent wajib memastikan:
- [ ] Tidak ada *pop-up modal* untuk alur *batch* `Kompres`, `Konversi`, `OCR`, `Gabung & Pisah`, atau `Scan`.
- [ ] Setiap *Tool Tab* memiliki minimal 4 *state* UI yang terdefinisi: `Empty`, `Ready`, `Processing`, dan `Completed/Error`.
- [ ] Semua angka ukuran file, jumlah halaman, dan persentase progres menggunakan `font-variant-numeric: tabular-nums`.
- [ ] Tombol aksi primer `#CBF23D` selalu menggunakan teks gelap `#0E0F11` (kontras WCAG AAA) dan tanpa *neon box-shadow*.