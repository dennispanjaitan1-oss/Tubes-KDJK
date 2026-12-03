# NEXA v2 — Final Verification & Completion

Tanggal: 3 Desember 2026. Implementasi lokal siap didistribusikan untuk pengujian tiga laptop. **Kesiapan LAN/Hamachi fisik belum terverifikasi.** Handoff tahap 1–6, DEMO_GUIDE dan source aktual menjadi dasar pemeriksaan; desain Liquid Glass dipertahankan.

## 1. Ketentuan KDJK

Node mandiri menjalankan server HTTP sekaligus client HTTP, menerima peer manual IPv4:port melalui POST /hello dan pesan private melalui POST /message. Peer, UUID dan riwayat disimpan di SQLite lokal. Grup meneruskan pesan melalui anggota yang dikenal, UUID tetap/dedup persisten dan TTL awal 8. Pengujian proses lokal membuktikan B–C tetap berkomunikasi ketika A berhenti. Tidak ada server aplikasi pusat. Rincian source/bukti ada di [FINAL_COMPLIANCE_CHECKLIST.md](FINAL_COMPLIANCE_CHECKLIST.md).

## 2. Fitur tersedia

Private/group chat; create/leave group dan retry metadata oleh pembuat; manual connect/reconnect/remove peer; profil; reply, typing, search, copy; history; file/image preview; voice note; voice/video call; Network Monitor; light/dark, responsive UI, Motion dan Sonner.

Tambahan final:

- **Call History** di Settings: SQLite lokal `call_history`, arah masuk/keluar, voice/video, waktu, durasi sejak koneksi media aktual, selesai/ditolak/gagal/tidak terjawab/dibatalkan. API mengembalikan 100 terbaru. Restart menandai sesi belum selesai sebagai gagal dengan durasi tidak diketahui, bukan menghitung downtime sebagai durasi.
- **Image Caption** opsional maksimal 500 karakter untuk private/grup; kolom nullable `attachments.caption` ditambahkan tanpa menghapus data lama. Metadata caption diteruskan bersama attachment; UUID, checksum biner, ACK, dedup dan TTL tetap berlaku. Search mencakup caption.

## 3. Perbaikan

- Remove peer saat panggilan aktif kini mengirim hangup sebelum alamat peer dihapus, sehingga sisi tujuan ikut membersihkan media.
- Retry metadata melaporkan anggota aktif yang belum dikenal sebagai gagal dihubungi, bukan diam-diam melewatinya.
- Header grup mobile membungkus tombol agar nama/keterangan tidak bertumpuk.
- Smoke test call disesuaikan dengan label Network Monitor tahap 6 dan race saat panggilan simultan selesai sebelum klik pembatalan.

## 4. File diubah pada finalisasi

`server/src/{manual,calls,groups,media}.js`; `client/src/ManualApp.jsx`, `client/src/useCall.js`, `client/src/components/MediaComposer.jsx`, `client/src/style.css`; `server/test/manual.test.js`; `client/tests/{media,calls}.smoke.mjs`; `.gitignore`; `docs/DEMO_GUIDE.md`; kedua laporan final ini. Tidak ada dependency baru, perubahan .env pengguna, penghapusan database atau kode legacy. Perubahan tahap sebelumnya masih ada dalam working tree dan harus ikut distribusi.

## 5. Hasil pengujian

Lingkungan: Windows, Node 24.13.1, Chrome lokal dengan media sintetis, node subprocess memakai database sementara terpisah.

| Pemeriksaan | Status | Bukti/cakupan |
| --- | --- | --- |
| Frontend production build | PASS | `npm.cmd --prefix client run build`; warning directive Motion/Sonner tidak memblokir build |
| Backend test:p2p | PASS, 3/3 | Private/media/groups, persistence, UUID/TTL, B–C tanpa A, caption sampai C, retry metadata dan remove |
| Unit backend | PASS, 4/4 | `npm.cmd --prefix server test` |
| Unit frontend | PASS, 3/3 | `npm.cmd --prefix client test` |
| Browser media/final polish | PASS | Binary download, caption private/grup, voice note sintetis, permission/cancel/cleanup, profil UUID tetap, reply/typing/copy/search, reconnect/remove mempertahankan data, metadata retry/leave |
| Browser voice/video | PASS | Audio RTP/video frames aktual dengan perangkat sintetis, mute/kamera, decline/cancel/busy/multitab, izin ditolak, timeout nyata 45 detik, offline, remove peer mengakhiri kedua sisi, history/status/durasi dan persistence setelah restart, cleanup tanpa JS error |
| Package/lock dan dependency terpasang | PASS | Root dependencies/devDependencies/engines cocok; npm ls --depth=0 |
| Tampilan desktop/mobile | PASS pemeriksaan singkat | Screenshot Chrome 1366px/390px, light/dark; header grup diperbaiki dan tidak ada horizontal overflow |
| npm audit client dan server, masing-masing sekali | FAIL menjalankan audit | Registry advisories tidak dapat diakses; tidak ada hasil kerentanan yang dapat disimpulkan, tidak mengubah dependency |
| LAN/Hamachi, firewall, mikrofon/kamera fisik, browser selain Chrome | NOT TESTED | Memerlukan laptop/perangkat nyata |

Log lokal build/media/call dan audit tersedia sebagai `client/*-final.log`, `client/test-build-final.log`, `server/audit-final.log` (diabaikan Git). Screenshot lokal di `client/test-results/`. Pengujian browser memakai audio/video sintetis, bukan bukti kualitas mikrofon/kamera nyata.

## 6. Keterbatasan

Jaringan praktikum tepercaya, tanpa autentikasi enterprise. HTTP chat/signaling bukan HTTPS; media WebRTC memakai keamanan bawaan WebRTC. Tidak ada TURN, jaminan lintas NAT/VPN, ICE restart otomatis, group call, screen sharing, recording, atau penambahan anggota grup setelah dibuat. Retry metadata bukan sinkronisasi otomatis pesan offline. Remove peer bukan block permanen dan tidak menghapus riwayat/media/grup. UUID node/database tidak boleh disalin antarlaptop. Audit kerentanan belum terverifikasi.

## 7. Menjalankan dan distribusi

Ikuti [DEMO_GUIDE.md](DEMO_GUIDE.md). Dari root proyek:

```powershell
npm.cmd --prefix client ci
npm.cmd --prefix server ci
npm.cmd --prefix client run build
$env:NODE_HOST = '0.0.0.0'
$env:NODE_PORT = '3000'
$env:NODE_NAME = $env:COMPUTERNAME
# Jika perlu: $env:NODE_ADDRESS = 'IPv4-LAN-atau-Hamachi-Anda'
npm.cmd --prefix server start
```

Buka `http://localhost:3000` di setiap laptop. Node >=24.13.0. Nama profil tersimpan lebih diutamakan daripada NODE_NAME. Distribusikan seluruh source terbaru dan lockfile; kecualikan data default/custom NODE_DATA_DIR, media, .env, node_modules dan hasil pengujian. `.gitignore` mencakup server/data dan file SQLite/WAL/SHM; direktori data khusus tetap harus dikecualikan sendiri. Instalasi di laptop baru menghasilkan UUID baru. Tidak dibuat arsip dari HEAD karena perubahan tahap-tahap terbaru masih belum di-commit.

## 8. Checklist tiga laptop fisik — seluruhnya NOT TESTED

- [ ] Instal source final pada A/B/C; pastikan UUID berbeda dan browser masing-masing membuka localhost.
- [ ] Catat IPv4 LAN/Hamachi; bind 0.0.0.0, alamat diumumkan benar, port sama dengan konfigurasi; firewall TCP dibatasi peer praktikum.
- [ ] Connect A–B, A–C, B–C; uji private dua arah, heartbeat, reconnect dan profil.
- [ ] Buat grup di A, uji retry metadata anggota offline lalu kembali online; uji reply/typing/search/copy, file, caption, voice note dan leave.
- [ ] Hentikan A; buktikan private/grup B–C tetap bekerja dan tidak ada pesan ganda/loop; mulai ulang untuk memeriksa persistensi.
- [ ] Voice/video dua arah: Accept/Decline, mute/kamera, End, tidak terjawab; periksa history/durasi dan pelepasan perangkat.
- [ ] Remove peer saat call; pastikan kedua sisi selesai, data lama tetap ada setelah reconnect.
- [ ] Periksa ICE/selected pair dan jalur adapter LAN/Hamachi; izinkan browser UDP dengan scope peer bila perlu. Jangan menyimpulkan media melalui Hamachi hanya dari keberhasilan HTTP.
- [ ] Periksa desktop/mobile, light/dark dan perangkat fisik; catat hasil serta kegagalan aktual sebelum menyatakan siap presentasi jaringan.
