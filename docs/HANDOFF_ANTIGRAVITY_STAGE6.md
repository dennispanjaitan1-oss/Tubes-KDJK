# Handoff NEXA v2 — Tahap 6: Final Polish & Feature Completion

Penyempurnaan akhir untuk peer management, group metadata retry, messenger polish, Network Monitor, dan panduan demo tanpa mengubah fondasi Manual P2P maupun desain Liquid Glass.

## File yang Diubah / Ditambahkan

- `server/src/manual.js`:
  - Migrasi aman kolom `identity.name` dan `messages.replyTo`.
  - Endpoint `POST /api/node/profile` untuk mengubah nama node sambil mempertahankan `UUID` dan memperbarui peer via `/hello`.
  - Endpoint `DELETE /api/peers/:id` & `POST /api/peers/:id/remove` untuk menghapus peer dari daftar koneksi aktif (menghentikan heartbeat, forwarding langsung, dan panggilan aktif dengan peer tersebut tanpa menghapus riwayat pesan & media).
  - Endpoint `POST /api/typing` & `POST /typing` untuk typing indicator private chat antarnode tanpa disimpan ke database.
  - Dukungan field opsional `replyTo` pada pesan private.
- `server/src/groups.js`:
  - Dukungan `getName` agar grup baru memakai nama node terbaru.
  - Migrasi aman `group_messages.replyTo` dan dukungan `replyTo` pada pesan grup.
  - Endpoint `POST /api/groups/:id/resend-hello` khusus pembuat grup untuk mengirim ulang metadata `/group/hello` dengan UUID grup yang sama kepada anggota aktif tanpa mengaktifkan anggota yang sudah keluar.
- `server/src/calls.js`:
  - Menambahkan `removePeer(id)` agar penghapusan peer mengakhiri panggilan aktif dengan peer tersebut secara bersih.
- `client/src/ManualApp.jsx`:
  - **Settings**: Form Edit Profil Node (`POST /api/node/profile`).
  - **Peers & Network Monitor**: Tombol **Reconnect** (`POST /api/peers/connect`) dan **Remove Peer** dengan modal konfirmasi Liquid Glass.
  - **Group Chat**: Tombol **Kirim Ulang Metadata** bagi pembuat grup dengan laporan distribusi ACK yang jujur.
  - **Messenger Polish**: Reply Message (private & group), Typing Indicator (private chat), Copy Message, dan Search percakapan aktif.
- `client/src/components/NetworkMonitor.jsx` & `client/src/style.css`:
  - Penyempurnaan kartu `Group Forwarding & Deduplikasi`, informasi WebRTC/ICE/Selected Candidate Pair, tombol Reconnect/Remove pada daftar peer, serta styling Liquid Glass untuk quote reply, search bar, dan tombol aksi pesan.
- `docs/DEMO_GUIDE.md`: Panduan ringkas instalasi, IP LAN/Hamachi, firewall, demo seluruh fitur, pembuktian node A mati, pembacaan Network Monitor, dan keterbatasan `localhost` / secure context.

## Hasil Pengujian

| Pengujian | Hasil |
| --- | --- |
| `npm --prefix client run build` | PASS (`dist/` terbangun tanpa error) |
| `npm --prefix server run test:p2p` | PASS (3/3 skenario: private, media, grup) |
| `npm --prefix server test` & `npm --prefix client test` | PASS (4/4 unit test backend, 3/3 unit test frontend) |
| Playwright E2E 2-node lokal (`127.0.0.1:3201` ↔ `127.0.0.1:3202`) | PASS — Edit Profil Node (UUID tetap), Connect/Reconnect/Remove Peer (riwayat tetap tersimpan), Typing Indicator, Reply Message, Create Group + Kirim Ulang Metadata, Network Monitor, dan layout mobile (`390×844`) tanpa error JS |
| Uji fisik lintas laptop (Hamachi/LAN), mikrofon & kamera fisik | NOT TESTED — siap diuji mengikuti `docs/DEMO_GUIDE.md` |

## Fitur Opsional yang Dilewati

- **Tambah anggota setelah grup dibuat**: Tidak diimplementasikan karena definisi keanggotaan grup dikunci oleh validasi konsistensi `/group/hello` (409 bila roster berubah) dan memerlukan sinkronisasi terdistribusi tambahan. Dicatat sebagai keterbatasan.

## Keterbatasan & Kesiapan Pengujian Fisik

- Tidak ada server aplikasi pusat, TURN publik, atau sinkronisasi offline otomatis.
- Akses mikrofon/kamera membutuhkan *secure context* (`http://localhost:3000` di laptop masing-masing node).
- Aplikasi siap diuji pada 3 laptop fisik melalui LAN atau Hamachi menggunakan panduan pada `docs/DEMO_GUIDE.md`.
