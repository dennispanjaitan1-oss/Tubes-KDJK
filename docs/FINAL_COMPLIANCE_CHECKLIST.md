# Final Compliance KDJK — 3 Desember 2026

PASS lokal berarti pemeriksaan source dan pengujian proses/browser pada satu komputer. Tidak berarti pengujian jaringan atau perangkat fisik sudah dilakukan.

| Ketentuan | Implementasi aktual | Hasil lokal | Tiga laptop fisik |
| --- | --- | --- | --- |
| Node mandiri sebagai server dan client | `server/src/manual.js`: Express listen, HTTP fetch ke peer, SQLite per NODE_DATA_DIR | PASS, node dengan port/data terpisah | NOT TESTED |
| Manual IP:port dan POST /hello | `manual.js`: /api/peers/connect, /hello; `client/src/components/ConnectPeerModal.jsx` | PASS handshake/reconnect | NOT TESTED |
| Private langsung POST /message | `manual.js`: /api/messages, /message | PASS kirim/ACK/history | NOT TESTED |
| Daftar peer dan database lokal | `manual.js`: identity, peers, messages; `media.js`: attachment/media lokal | PASS persistensi, remove tidak menghapus data | NOT TESTED |
| Tanpa server aplikasi pusat | `manual.js`, `groups.js`: HTTP antarnode; Socket.IO hanya browser lokal | PASS proses A dihentikan, B–C berkomunikasi | NOT TESTED |
| Forwarding melalui anggota grup | `server/src/groups.js`: anggota aktif dan peer dikenal, ACK lalu forwarding | PASS rantai A–B–C dan retry metadata | NOT TESTED |
| UUID dedup dan TTL | `groups.js`: UUID tetap, dedup persisten, TTL awal 8 dan dikurangi | PASS duplikat, batas TTL, restart | NOT TESTED |
| LAN/Hamachi | `manual.js`: IPv4/NODE_ADDRESS, bind default 0.0.0.0; `docs/DEMO_GUIDE.md` | PASS dukungan konfigurasi/source; konektivitas lintas laptop belum diuji | NOT TESTED |

Bukti lokal: `server/test/manual.test.js`, `client/tests/media.smoke.mjs`, `client/tests/calls.smoke.mjs`. Panggilan memakai signaling HTTP dan media WebRTC langsung (`server/src/calls.js`, `client/src/useCall.js`); keberhasilan HTTP tidak menjamin ICE/media berhasil pada LAN/VPN. Lihat laporan final untuk hasil suite dan keterbatasan audit.
