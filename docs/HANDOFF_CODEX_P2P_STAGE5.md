# Handoff NEXA v2 — Tahap 5: Voice & Video Call

Panggilan pribadi satu lawan satu tersedia untuk voice dan video. Voice call diimplementasikan dan diuji dahulu, kemudian video memakai signaling yang sama. Private/group chat, file sharing, voice note, Network Monitor, Liquid Glass, Motion, dan Sonner tetap dipertahankan. Tidak ada dependency baru, perubahan `.env`, database, atau kode legacy.

## File tahap 5

| File | Fungsi |
| --- | --- |
| `server/src/calls.js` | Signaling HTTP, satu sesi per node, pemilihan tab pemilik, validasi urutan SDP, busy, timeout, hangup |
| `server/src/manual.js` | Memasang modul call; parser JSON 64 KiB khusus endpoint signaling |
| `client/src/useCall.js` | State/cleanup panggilan, izin perangkat, RTCPeerConnection, antrean ICE, mute/kamera dan statistik aktual |
| `client/src/components/CallPanel.jsx` | Incoming/Accept/Decline, voice/video aktif, preview lokal, durasi, mute, kamera, End, minimize dan fallback autoplay |
| `client/src/ManualApp.jsx` | Tombol Phone/Video pada private header dan integrasi panel/monitor |
| `client/src/components/MediaComposer.jsx` | Rekaman voice note dihentikan/diblokir selama panggilan agar tidak memakai mikrofon bersamaan; chat/file tetap tersedia |
| `client/src/components/NetworkMonitor.jsx`, `client/src/style.css` | Status WebRTC/ICE/selected pair dan styling Liquid Glass responsif |
| `client/tests/calls.smoke.mjs` | Dua node/Chrome, media sintetis, siklus panggilan dan kondisi gagal |

## Signaling dan media

```text
Browser A → Node A → HTTP /call/signal → Node B → Socket.IO lokal → Browser B
Browser A ←──────────── WebRTC audio/video langsung ────────────→ Browser B
```

- Browser mengirim `POST /api/calls/signal` dengan `socketId`, `callId` UUID, `to`, `type`, `mediaType`, dan `payload`. Node mengisi `from` dari identitas lokal, lalu menghubungi IP:port peer yang sudah dikenal.
- Node penerima menerima `POST /call/signal`; undangan, accept/decline, offer/answer, ICE dan hangup disampaikan kepada satu browser pemilik sesi. Hasil busy/unavailable dikembalikan melalui ACK HTTP. Tidak ada server signaling atau relay media pusat.
- `GET /api/calls/status` hanya menunjukkan slot signaling lokal, bukan bukti bahwa media tersambung. Status ini tidak disimpan ke SQLite.
- Node menyimpan satu sesi aktif dalam memori. Incoming memilih tab call pertama yang terhubung; tab lain diberi status busy. Pemanggil dapat memakai tab mana pun saat node idle. Menutup tab pemilik mengakhiri sesi dan mengirim hangup ke peer.
- Dua undangan bersamaan dapat menghasilkan busy pada keduanya atau satu undangan masuk yang menang. Tidak ada auto-accept; pengguna bisa mencoba kembali setelah sesi selesai. Cache UUID sesi selesai dibatasi untuk menolak sinyal/undangan terlambat selama proses berjalan.

Sesudah penerima menekan **Accept**, browser meminta izin mikrofon/kamera, lalu mengirim accept. Pemanggil baru mengambil perangkat dan membuat offer setelah accept diterima. Jawaban dan ICE dikirim lewat HTTP; candidate yang tiba sebelum remote description disimpan dalam antrean. Kedua browser menggunakan `RTCPeerConnection({iceServers: []})`: **tanpa STUN/TURN default**. Backend tidak menerima atau menyimpan stream panggilan.

## State, kontrol dan cleanup

State UI: Idle (panel tertutup), Calling, Incoming, Connecting, Connected, Ended, Failed. **Connected dan durasi baru dimulai ketika RTCPeerConnection tersambung serta remote track tersedia**, bukan dari ACK signaling. Monitor mengambil `connectionState`, `iceConnectionState`, dan pair yang dipilih transport melalui `getStats`; field yang tidak tersedia ditampilkan demikian. Tidak menyimpulkan Hamachi hanya dari keberadaan koneksi.

Voice: Accept/Decline, avatar/nama peer, mute/unmute, durasi, End. Video: remote video utama, preview lokal muted, kamera on/off, mute/unmute, durasi dan End. Tombol minimize menjaga media berjalan agar chat/Network Monitor tetap dapat digunakan. Bila autoplay audio diblokir browser, tersedia tombol **Aktifkan audio**.

Timeout undangan node **45 detik**, negosiasi **30 detik** setelah accept; browser memiliki batas cadangan 50/35 detik. Disconnect media mendapat waktu pemulihan 10 detik; status failed ICE/WebRTC langsung mengakhiri panggilan. Hangup, decline, cancel, error, timeout, kehilangan Socket.IO, dan unmount menutup PC, menghentikan track lokal/remote, serta membersihkan timer/listener media. Jika izin perangkat baru selesai setelah sesi dibatalkan, stream yang terlambat itu langsung dihentikan.

## Pengujian

| Pengujian lokal | Hasil |
| --- | --- |
| Frontend build | PASS — warning `use client` bawaan Motion/Sonner, build selesai |
| Tiga skenario P2P lama: private, grup, media | PASS |
| Voice invite/accept dan remote audio track kedua arah | PASS — byte RTP audio diterima, sumber sintetis Chrome |
| Decline dan tidak ada capture penerima sebelum Accept | PASS |
| Video remote track dan frame terdekode kedua arah; preview lokal | PASS — video sintetis Chrome |
| Mute/unmute, camera off/on | PASS — memeriksa nilai `MediaStreamTrack.enabled` |
| End dari kedua arah, seluruh track berhenti dan PC tertutup | PASS |
| Busy, tab kedua, start bersamaan, cancel sebelum Accept | PASS |
| Permission ditolak setelah peer menerima; cleanup remote | PASS |
| Timeout undangan nyata 45 detik; browser tujuan tertutup; node offline | PASS |
| Monitor selected candidate pair, desktop light/mobile dark | PASS — screenshot diperiksa, tanpa overflow |
| File/image/voice note private dan grup di browser | PASS — smoke tahap 4 tetap lulus |
| Unit test backend 4 dan frontend 3 | PASS |
| Kualitas mikrofon/kamera fisik, dua laptop, Hamachi, HP/Safari | NOT TESTED |

Uji audio/video memakai `--use-fake-device-for-media-stream` **hanya pada Chrome pengujian**. Keberhasilan ini membuktikan signaling, track, RTP/frame, kontrol, dan cleanup lokal; bukan kualitas panggilan perangkat fisik atau traversal jaringan luar.

```powershell
# Dari root nexa-p2p, Node.js >=24.13.0 dan Chrome terpasang
npm.cmd --prefix client run build
npm.cmd --prefix server run test:p2p
npm.cmd --prefix server test
npm.cmd --prefix client test
Push-Location client
node tests/calls.smoke.mjs
node tests/media.smoke.mjs
Pop-Location
```

Smoke call memerlukan sekitar 1–2 menit termasuk timeout nyata. Node, port dan SQLite uji terpisah dari data pengguna; proses ditutup sesudah tes. Screenshot lokal di `client/test-results/call-*.png` (diabaikan Git).

## Menjalankan dan demo dua laptop

Pada masing-masing laptop, dari folder proyek:

```powershell
npm.cmd --prefix client run build
Push-Location server
$env:NODE_HOST = '0.0.0.0'
$env:NODE_PORT = '3000'
npm.cmd start
# Ctrl+C untuk menghentikan; lalu Pop-Location bila diperlukan
```

1. Buka **`http://localhost:3000` pada laptop sendiri**. Hubungkan peer memakai IPv4 LAN/Hamachi aktual melalui Connect Peer. Browser kedua laptop harus terbuka.
2. Pilih private chat, klik Phone. Di laptop tujuan klik Accept dan izinkan mikrofon; di pemanggil izinkan mikrofon ketika diminta. Uji mute, durasi, lalu End. Coba juga Decline.
3. Ulangi dengan Video; izinkan kamera/mikrofon, uji local/remote video, camera off/on dan End.
4. Minimize panel untuk melihat Network Monitor. Pastikan status berasal dari koneksi WebRTC nyata; jangan menyatakan jalur Hamachi tanpa memeriksa data/jaringan.

HTTP port 3000 hanya untuk aplikasi/signaling. Media WebRTC memakai port jaringan browser yang dinegosiasikan (umumnya UDP), bukan port 3000. Jika firewall menghalangi, gunakan rule aplikasi browser pada profil adapter yang diperlukan dan batasi remote IP ke peer praktikum; jangan mematikan firewall atau membuka seluruh port global. Keterjangkauan HTTP tidak menjamin ICE berhasil.

## Batasan dan tindak lanjut

- Localhost adalah secure context yang sesuai demo. Akses `http://IP-LAN/Hamachi:3000` dari HP mungkin tidak menyediakan getUserMedia. Tidak ada perubahan keamanan browser atau konfigurasi HTTPS tambahan.
- Tidak ada TURN/fallback relay, ICE restart otomatis, atau jaminan bekerja di seluruh NAT/VPN/firewall. Candidate host/mDNS harus dapat dijangkau oleh peer. Kegagalan ditampilkan secara jujur.
- Slot panggilan tidak persisten; restart node/tab mengakhiri sesi. Tidak ada call history, group call, screen sharing, call recording, atau penggantian perangkat saat panggilan aktif.
- Camera off/mute mengubah `track.enabled`; perangkat baru benar-benar dilepas saat End. Putus jaringan dapat memerlukan timeout sebelum kedua sisi selesai membersihkan sesi.
- Kontrol/signaling tetap memakai model LAN tepercaya tahap sebelumnya, tanpa autentikasi enterprise.
- Prioritas berikutnya: uji dua laptop dan perangkat fisik, verifikasi firewall serta jalur candidate LAN/Hamachi; uji browser lain sebelum memperluas fitur.
