# Handoff NEXA v2 — Tahap 4: File Sharing & Voice Note

File/gambar dan voice note tersedia pada private chat serta grup. Arsitektur tetap browser → node lokal → HTTP langsung ke peer. Liquid Glass, Motion, Sonner, Network Monitor, private/group text, UUID, TTL, dan kode legacy dipertahankan. Tidak ada dependency baru, perubahan `.env`, atau penghapusan data pengguna.

## File yang diubah

| File | Fungsi |
| --- | --- |
| `server/src/media.js` | Upload biner maksimal 10 MiB, validasi metadata/checksum, penyimpanan lokal, download dan preview |
| `server/src/manual.js` | Attachment private, riwayat dengan metadata, transport HTTP biner, ACK dan retry UUID sama |
| `server/src/groups.js` | Attachment memakai penyimpanan, deduplication, dan forwarding grup yang sudah ada |
| `server/test/manual.test.js` | Satu skenario media tiga node ditambahkan ke dua skenario private/grup lama |
| `client/src/components/MediaComposer.jsx` | File picker/preview, rekam–stop–cancel, batas rekaman, cleanup stream, bubble gambar/file/audio |
| `client/src/ManualApp.jsx` | Integrasi composer/bubble, pengiriman biner, status dan Sonner |
| `client/src/style.css` | Tambahan kecil untuk attachment, recording, dan layout media responsif |
| `client/tests/media.smoke.mjs` | Smoke Chrome dengan mikrofon sintetis, private/group media dan penolakan permission |

## Cara kerja file sharing

1. Klik paperclip, pilih file, periksa nama/ukuran/preview, lalu Send. Attachment dikirim terpisah dari draft teks; belum mendukung caption.
2. Browser mengirim body `application/octet-stream` ke endpoint pesan lama. Metadata JSON kecil berada pada header `X-Nexa-Message` dengan `encodeURIComponent`; **isi file tidak di-Base64**.
3. Node lokal memvalidasi ukuran 1 byte–10 MiB, nama, MIME/jenis, menghitung SHA-256, lalu menyimpan file dan pesan lokal sebelum mengirim ke peer.
4. Peer menerima binary lengkap, memverifikasi ukuran/hash, menyimpan file dan commit metadata/pesan sebelum ACK. Semua URL media di browser menunjuk node miliknya sendiri, bukan node pengirim.
5. Private retry menggunakan ID pesan yang sama dan salinan file lokal. Duplikat yang identik diberi ACK tanpa file/pesan baru; konflik ditolak. Tidak ada retry otomatis.

Status private tetap `pending` / `delivered` / `failed`. UI menampilkan spinner **Sending** selama request berlangsung; tidak ada persentase buatan. Timeout HTTP media 30 detik, request teks tetap 4 detik. Jika ACK hilang, pesan bisa belum terkonfirmasi meskipun tujuan sudah menyimpan; retry private tetap idempotent.

## Voice note

Klik mikrofon → izin browser → recording dengan timer → **Stop recording** → preview audio → Send. **Cancel recording** membuang rekaman. Stream dihentikan saat stop, cancel, perpindahan percakapan/tab, unmount, koneksi lokal terputus, atau terjadi error. Object URL preview dibersihkan setelah tidak dipakai.

`MediaRecorder.isTypeSupported` memilih WebM/Opus, Ogg/Opus, atau MP4 sesuai browser. UI menghentikan rekaman otomatis sekitar **120 detik**, juga membatasi byte 10 MiB. Backend memvalidasi durasi metadata dengan toleransi 1 detik; tidak melakukan transcoding atau analisis durasi isi file. Audio memakai HTML `<audio controls>` dengan play/pause/progress asli dan label durasi rekaman, tanpa waveform dekoratif.

Mikrofon memerlukan secure context: buka **`http://localhost:3000` pada laptop pemilik node** untuk demo. Halaman `http://IP-LAN:3000` atau IP Hamachi dari HP bisa tidak menyediakan `getUserMedia`. UI menjelaskan keterbatasan ini; tidak mengubah keamanan browser dan tidak menambahkan konfigurasi HTTPS. Dukungan playback codec bergantung browser; pengujian otomatis memakai Chrome.

## Penyimpanan dan endpoint

Satu tabel baru `attachments`, tanpa perubahan destruktif terhadap tabel lama:

`messageId` (primary key), `name`, `internalName`, `mime`, `size`, `kind` (`file/image/voice`), `timestamp`, `sha256`, `duration`.

File berada di **`NODE_DATA_DIR/media/<UUID-pesan>.bin`** (default `server/data/media/`). Nama asli hanya metadata/download; tidak dipakai sebagai path. Nama dengan separator/path traversal ditolak. File ditulis melalui `.tmp`, lalu metadata attachment dan pesan di-commit dalam satu transaksi SQLite. File baru dibersihkan jika transaksi gagal. Direktori data sudah diabaikan Git.

| Endpoint | Perubahan |
| --- | --- |
| `POST /api/messages` | JSON teks/retry tetap; binary + header metadata untuk attachment baru |
| `POST /message` | Peer private menerima binary + envelope pesan + attachment/checksum |
| `POST /api/groups/:id/messages` | Binary + metadata attachment; UUID dibuat node asal |
| `POST /group/message` | Binary lengkap + envelope grup, `via` dan TTL |
| `GET /api/media/:messageId` | Download lokal dengan nama asli |
| `GET /api/media/:messageId?inline=1` | Preview gambar/audio; HTTP range didukung untuk audio |

Respons riwayat/event pesan menambahkan `attachment` jika ada. Metadata upload browser: `{to?, content: namaFile, attachment: {name,mime,size,kind,duration?}}`. Envelope antarnode juga membawa UUID, pengirim asli, timestamp, dan SHA-256. Backend tidak menerima metadata attachment saja sebagai pesan masuk yang berhasil.

Preview gambar dibatasi PNG/JPEG/GIF/WebP. Format lain, termasuk SVG/HTML, diperlakukan sebagai file download. Endpoint memakai `nosniff` dan CSP sandbox; file diterima tidak dieksekusi. MIME adalah metadata yang divalidasi, bukan hasil deteksi/transcoding isi file.

## Grup

Forwarding membaca salinan file lokal dan mengirim byte ke peer anggota aktif yang dikenal. UUID/pengirim asli tetap, TTL berkurang setiap hop, dan duplikat tidak di-forward kembali. ACK diberikan sesudah file serta pesan tersimpan, sebelum forwarding lanjutan, sehingga siklus tidak deadlock.

Status grup tetap **X/Y ACK peer langsung** (`direct-acked`, `partial`, `failed`), bukan konfirmasi seluruh anggota. Batas tahap 3 tetap berlaku: belum ada retry grup/sinkronisasi offline atau pengiriman ulang metadata otomatis. Anggota harus sudah mempunyai metadata grup.

## Hasil pengujian

| Pengujian lokal | Hasil |
| --- | --- |
| Frontend build | PASS — warning `use client` Motion/Sonner, build selesai |
| Regresi private dan decentralized group chat | PASS |
| File A→B, download identik byte-per-byte; private retry UUID sama | PASS |
| Gambar dan voice note grup A→B→C tanpa edge A–C | PASS |
| UUID sama tidak menambah pesan/file; checksum konflik ditolak | PASS |
| Media tersedia ketika pengirim mati dan sesudah penerima restart | PASS |
| Backend menolak >10 MiB, path traversal, metadata tanpa binary | PASS |
| Browser: pilih/preview/download file, preview PNG | PASS |
| Browser: record/send/play/pause private dan grup | PASS — audio sintetis Chrome |
| Cancel, stop, pindah percakapan menghentikan track mikrofon | PASS |
| Permission mikrofon ditolak dan file terlalu besar menampilkan error | PASS |
| Desktop light/mobile dark, tanpa overflow dan error JavaScript | PASS — screenshot diperiksa |
| Unit test backend 4 dan frontend 3 | PASS |
| Mikrofon fisik, Hamachi/LAN lintas laptop, browser HP/Safari | NOT TESTED |

Perintah dari root proyek (Node.js >=24.13.0, dependency tahap sebelumnya terpasang):

```powershell
npm.cmd --prefix client run build
npm.cmd --prefix server run test:p2p
npm.cmd --prefix server test
npm.cmd --prefix client test
Push-Location client
node tests/media.smoke.mjs
Pop-Location
```

Smoke UI membutuhkan Chrome terpasang dan menjalankan dua node dengan SQLite sementara; integrasi backend memakai tiga node. Audio sintetis diaktifkan hanya pada proses Chrome pengujian. Screenshot lokal: `client/test-results/media-desktop.png` dan `media-mobile-dark.png`. Menjalankan aplikasi tetap `cd server; npm.cmd start`, kemudian buka localhost:3000.

## Keterbatasan dan tahap berikutnya

- Transfer sederhana dibuffer di memori hingga 10 MiB per request; tidak ada chunking, resume, persentase transfer, atau antrean otomatis. Sesuai demo kelompok kecil.
- File tidak otomatis dihapus, tidak ada kuota total disk/retensi. Backup perlu mencakup SQLite **dan** direktori media. Crash saat transaksi belum selesai bisa meninggalkan file sementara/orphan; belum ada pembersihan otomatis.
- Tidak ada transcoding atau pemindaian antivirus. Arsitektur tetap untuk LAN praktikum tepercaya, bukan server publik.
- Timer batas 2 menit diimplementasikan; pengujian rekaman otomatis memakai klip singkat, bukan rekaman fisik penuh 2 menit.
- Prioritas berikutnya: uji tiga laptop Hamachi dan mikrofon fisik, periksa kompatibilitas codec lintas browser, lalu pertimbangkan pengiriman ulang metadata grup serta retensi media jika diperlukan. Voice/video call tidak termasuk tahap ini.
