# Handoff NEXA P2P — Tahap 2 (Liquid Glass UI & Manual P2P Integration)

Implementasi antarmuka Liquid Glass untuk mode Manual P2P tanpa mengubah fondasi backend maupun kontrak API Tahap 1.

## File yang Diubah / Ditambahkan

- `client/src/style.css`: Design system Liquid Glass (CSS variables Light Mode warm grey/taupe/silver & Dark Mode smoky graphite, `backdrop-filter`, gradient transparan, inset specular highlight, soft shadows, responsive desktop/tablet/mobile, serta styling toast Sonner).
- `client/src/ManualApp.jsx`: Integrasi penuh UI messenger (floating pill rail, sidebar identitas node & daftar percakapan, private chat real-time via Socket.IO + REST, retry dengan ID sama, tab Peers, tab Settings, Motion animations dengan `MotionConfig reducedMotion="user"`, dan notifikasi Sonner).
- `client/src/components/ConnectPeerModal.jsx`: Modal Connect Peer Liquid Glass dengan validasi IPv4:port, copy IP:port, serta penjagaan alamat loopback (`127.0.0.1` / `localhost` tidak ditampilkan sebagai alamat untuk laptop lain).
- `client/src/components/NetworkMonitor.jsx`: Halaman P2P Network Monitor yang menampilkan identitas node lokal, status browser ↔ node lokal, jumlah peer total/online/offline, waktu pemeriksaan terakhir (`checkedAt`), dan daftar peer tanpa metrik palsu.

## Perubahan Desain & Fitur Terintegrasi

- **Visual Liquid Glass**: Floating pill rail di sisi kiri (berubah menjadi bottom pill rail di mobile), jendela utama kaca bertingkat, bubble masuk (taupe frosted) dan keluar (silver-white frosted), serta header dan composer proporsional tanpa tombol fitur palsu (tanpa voice/video call, grup, atau file sharing).
- **Manual Connect Peer**: `GET /api/node/info`, `GET /api/peers`, `POST /api/peers/connect` (`{ host, port }`).
- **Private Chat Real-Time**: `POST /api/messages`, `GET /api/messages?peer=UUID`, event Socket.IO `peers` dan `message`, Enter untuk kirim, Shift+Enter baris baru, status `pending` / `delivered` (berdasarkan ACK) / `failed` + tombol **Coba lagi** dengan ID pesan yang sama.
- **Notifikasi Sonner**: Toast untuk peer terhubung, koneksi gagal, IP:port tidak valid, pesan gagal dikirim, alamat disalin, dan browser terputus dari node lokal (tidak menampilkan toast untuk setiap pesan terkirim).

## Hasil Pengujian

| Pengujian | Hasil |
| --- | --- |
| `npm --prefix client run build` | PASS (0 error, bundle `dist/` terbarui) |
| `npm --prefix server run test:p2p` | PASS (1/1 skenario 3-node, handshake, deduplikasi, persistensi, offline handling) |
| Playwright 2-node lokal (`127.0.0.1:3101` ↔ `127.0.0.1:3102`) | PASS — Connect Peer, kirim & terima pesan real-time, Network Monitor, Light/Dark mode, dan layout mobile (`390×844`) berjalan tanpa JS error (hanya 404 `favicon.ico`) |
| Pengujian lintas laptop fisik via Hamachi / LAN | NOT TESTED — belum dilakukan pada dua perangkat fisik terpisah |

## Kendala & Catatan

- Pada lingkungan Windows sandbox, `test:p2p` dan Playwright memerlukan akses loopback lokal (`BypassSandbox`) agar proses uji dapat menjangkau port lokal.
- Saat dibuka melalui `http://localhost:3000` atau `127.0.0.1`, node menampilkan status *Lokal / Loopback*; untuk demo antar-laptop gunakan IPv4 Hamachi/LAN atau set `NODE_ADDRESS`.

## Bagian untuk Codex Astra Selanjutnya

1. Pengujian langsung dua atau tiga laptop fisik melalui Wi-Fi/LAN atau Hamachi beserta verifikasi Windows Firewall port `3000`.
2. Opsional: menambahkan `favicon` pada `client/index.html` untuk menghilangkan 404 `favicon.ico` di console browser.
3. Jika dibutuhkan pada tahap berikutnya: migrasi bertahap fitur tambahan (mis. lampiran file atau grup) setelah fondasi P2P manual diverifikasi di praktikum.
