# Leaf PDF — DESIGN.md

Sumber kebenaran visual untuk Leaf PDF. Token di bawah sama dengan `@theme` di `src/index.css`; ubah keduanya bersamaan.

Pembacaan desain: aplikasi desktop PDF offline untuk penggunaan pribadi, bahasa visual workspace gelap minimalis, satu aksen lime. Dial: ENERGY 2, RHYTHM 2, MOTION 1. Kepadatan sedang-tinggi (alat kerja, bukan halaman pemasaran).

## 1. Prinsip

1. **Kanvas dulu.** Dokumen adalah fokus; kontrol ringan dan melayang di atasnya, bukan membingkainya.
2. **Satu aksen.** Lime `#CBF23D` hanya untuk: aksi utama, item/alat/tab aktif, thumbnail terpilih, fokus keyboard. Selain itu netral.
3. **Datar.** Tanpa glow, gradien, glassmorphism, atau latar grid. Bayangan hanya untuk elemen melayang (satu tingkat).
4. **Jujur.** Tanpa angka, nama, atau status karangan. Kosong diberi keterangan penyebab dan langkah berikutnya.
5. **Offline.** Tampilkan bahwa file diproses lokal bila relevan, tanpa klaim keamanan yang tidak terbukti.

## 2. Token Warna (hanya mode gelap)

| Token | Hex | Peran | Kontras (terverifikasi) |
|---|---|---|---|
| `--color-base` | `#111315` | Latar aplikasi, kanvas | - |
| `--color-surface` | `#1A1D21` | Sidebar, panel, bar atas | - |
| `--color-surface-elevated` | `#22262C` | Elemen melayang, menu, hover baris | - |
| `--color-border` | `#2A2F36` | Pemisah halus | - |
| `--color-text` | `#E8ECEF` | Teks utama | 15.67:1 di atas base |
| `--color-text-secondary` | `#9CA3AF` | Keterangan, metadata | 6.66:1 di atas surface |
| `--color-accent` | `#CBF23D` | Satu-satunya aksen | 14.46:1 dengan teks `#111315` |
| `--color-accent-ink` | `#111315` | Teks/ikon di atas lime | - |
| `--color-error` | `#F87171` | Hapus, galat (selalu disertai teks/ikon) | - |
| `--color-info` | `#38BDF8` | Info non-utama, jarang | - |

Aturan: teks selalu memakai pasangan di atas. Warna tidak pernah menjadi satu-satunya penanda status. Pasangan baru wajib dicek kontrasnya (4.5:1 teks, 3:1 komponen non-teks).

> Catatan: `--color-lavender` (`#A78BFA`) ada di kode tetapi tidak termasuk palet yang disepakati. Hapus kecuali ada kebutuhan nyata.

## 3. Tipografi

- Sans: tumpukan sistem (`ui-sans-serif, system-ui, "Segoe UI", ...`). Alasan: aplikasi offline, tanpa unduhan font, terasa native di Windows.
- Mono: hanya untuk angka tabular (ukuran file, zoom, nomor halaman) via `.font-mono-tabular`.
- Skala: 12 (keterangan/meta), 13 (kontrol), 14 (isi/baris), 16 (judul panel), 20 (judul layar). Teks isi tidak di bawah 12px.
- Bobot: 400 isi, 500 label kontrol, 600 judul. Tanpa huruf kapital melebar (tracking).

## 4. Bentuk, Jarak, Elevasi

- Radius: 6px kontrol kecil, 8px kartu/panel/pil, 9999px hanya tombol bulat tunggal (collapse). Tidak semua elemen pil.
- Jarak: skala 4 / 8 / 12 / 16 / 24 / 32.
- Garis: 1px `--color-border`. Kontainer maksimal satu lapis per grup.
- Elevasi: datar secara default. Elemen melayang (pil alat, kontrol zoom, tombol collapse) memakai satu bayangan lembut `0 4px 16px rgb(0 0 0 / 0.4)` dan latar `surface-elevated`.

## 5. Ikon

Ikon solid/outline sederhana, abu netral (`text-secondary`), menjadi `text` saat hover dan lime hanya saat aktif. Hanya ikon yang relevan dengan fungsi; tanpa sparkle, bintang, atau emoji. Tombol ikon wajib `aria-label`, ikon `aria-hidden`.

## 6. Layar

### 6.1 Beranda
- Sidebar ramping: wordmark + tanda daun; Beranda (aktif), Terbaru; Pengaturan di bawah.
- Header: judul "Beranda" + tombol utama lime "Buka PDF" di kanan.
- **Alat:** 6 kartu setara dalam grid 3x2: Edit PDF, Lihat PDF, Kompres PDF, Konversi, Scan, Gabung & Pisah. Ikon + judul + satu baris deskripsi. Setara karena bobotnya memang sama.
- **File terakhir:** tabel 10 baris terakhir yang diedit: Nama file, Terakhir diedit, Ukuran, menu "...". Tautan "Hapus riwayat" di kanan judul. Hover baris memakai `surface-elevated`; ikon baris yang di-hover boleh lime.
- Keadaan kosong: "Belum ada file. File yang kamu buka akan muncul di sini." Keadaan memuat dan galat wajib ada (nama file hilang/tidak terbaca: tandai dan tawarkan hapus dari riwayat).

### 6.2 Workspace (saat PDF dibuka)
Urutan dari atas ke bawah:
1. **Baris tab:** tab PDF yang terbuka (tombol tutup, tombol `+`), tab aktif bergaris bawah lime. Kontrol jendela di kanan.
2. **Baris fitur:** 6 fitur utama sebagai tombol berlabel (Edit, Lihat, Kompres, Konversi, Scan, Gabung & Pisah); yang aktif lime. Paling kanan: kolom **Cari** dan tombol **Simpan** (lime).
3. **Di bawah baris fitur:** pil **alat aktif** yang **melayang** di atas kanvas, tengah-atas (contoh fitur Edit: Pilih, Teks, Gambar, Sorot, Gambar bebas, Undo, Redo). Isi pil berubah mengikuti fitur aktif.

Area utama:
- **Kiri:** panel **Halaman** (thumbnail). Tombol **collapse** bulat **melayang** di tepi kanan panel; saat collapse, panel menyempit/hilang dan tombol tetap ada. Halaman terpilih: garis luar lime. Ikon hapus halaman: merah dengan konfirmasi/undo.
- **Tengah:** kanvas gelap berisi halaman dokumen berlatar terang.
- **Bawah-tengah:** pil kontrol **melayang**: zoom (- 100% +), "Muat lebar", navigasi halaman (< 2 / 6 >).
- **Kanan:** panel **Pengaturan** untuk alat aktif (contoh Teks: Font, Ukuran, Warna, Perataan, Gaya, Spasi). Judul dan isi berubah per alat. Tanpa alat aktif, tampilkan keterangan "Pilih alat untuk melihat pengaturannya".

## 7. Komponen & Keadaan

- **Tombol utama:** latar lime, teks `accent-ink`, tinggi minimal 36px (target sentuh/klik nyaman, 44px untuk area padat sentuh). Satu tombol utama per layar.
- **Tombol sekunder/ikon:** transparan, hover `surface-elevated`, aktif: lime teks/ikon + latar `surface-elevated`.
- **Setiap kontrol** punya keadaan hover, active, disabled, dan focus-visible (garis lime 2px, offset 2px). `cursor: pointer` untuk yang aktif, `not-allowed` untuk disabled (sudah di base CSS).
- **Elemen melayang:** tidak boleh menutupi isi penting; dapat disembunyikan/digeser bila kanvas sempit.
- **Dialog/menu:** tutup dengan Escape, fokus kembali ke pemicu.
- **Setiap tampilan data:** punya keadaan kosong, memuat (sebutkan apa yang dimuat), dan galat (sebutkan penyebab + langkah).

## 8. Gerak (MOTION 1)

Hanya transisi 120-180ms untuk hover, fokus, buka/tutup panel, dan collapse. Easing keluar lebih cepat dari masuk. Tanpa animasi berulang tak berujung. Hormati `prefers-reduced-motion` (sudah di base CSS).

## 9. Aksesibilitas (wajib)

- Kontras sesuai tabel; komponen non-teks minimal 3:1.
- Seluruh fungsi dapat dioperasikan keyboard; urutan Tab mengikuti urutan visual; fokus selalu terlihat.
- Tombol ikon bernama; gambar punya `alt` atau `alt=""` bila dekoratif.
- Drag & drop (urut halaman) wajib punya alternatif keyboard/tombol.
- Teks dapat diperbesar 200% tanpa terpotong.

## 10. Yang Dilarang

Gradien biru-ungu, glow, glassmorphism pada banyak elemen, latar grid/titik, badge kapsul dekoratif, titik status tanpa makna, emoji sebagai ikon, statistik atau nama karangan, bento mosaik, banyak warna aksen.

## 11. Rujukan Visual

Mockup disetujui (disimpan di artefak percakapan): Beranda (6 alat + 10 file terakhir) dan Workspace (tab, bar fitur, alat melayang, panel halaman + collapse, kontrol zoom melayang, panel pengaturan kanan).
