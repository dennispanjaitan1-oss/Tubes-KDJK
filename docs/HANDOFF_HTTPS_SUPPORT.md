# NEXA v2.1 — Local HTTPS Support

3 Desember 2026. HTTPS opsional sudah diimplementasikan dengan `node:https`, tanpa dependency npm baru. HTTP tetap default dan tetap dipakai antarnode. HTTPS menyajikan aplikasi browser, REST, media dan Socket.IO melalui instance Express, Engine.IO/Socket.IO, SQLite, identitas dan state panggilan yang sama.

## File diubah

- `server/src/manual.js`: konfigurasi TLS, listener tambahan, validasi port/file/key, Socket.IO bersama dan shutdown kedua listener.
- `server/.env.example`: contoh variabel HTTPS; `.env` pengguna tidak diubah.
- `.gitignore`: direktori `/server/certs/` tetap diabaikan, ditambah `rootCA-key.pem`.
- `client/tests/https-support.mjs`, `https.smoke.mjs`: pemeriksaan TLS, identitas/database dan socket lintas listener; mode HTTPS opsional untuk smoke test yang ada.
- `client/tests/media.smoke.mjs`, `calls.smoke.mjs`: dapat memakai HTTPS tepercaya tanpa bypass sertifikat.
- `docs/DEMO_GUIDE.md` dan laporan ini.

Frontend aktif sudah menggunakan `fetch('/api/...')`, media relatif `/api/media/...`, serta `io()` tanpa hardcoded origin. Karena itu browser HTTPS memakai HTTPS/WSS secara otomatis. HTTP backend untuk /hello, /message, grup, media dan signaling tidak diubah. UUID/TTL/checksum/forwarding/ICE tetap sama. Bundle Socket.IO berasal dari build Vite; gunakan hasil build, bukan endpoint script Socket.IO eksternal.

## Konfigurasi

| Variabel | Default | Arti |
| --- | --- | --- |
| NODE_HTTPS_ENABLED | false | Aktif jika `true` atau `1` (case-insensitive) |
| NODE_HTTPS_PORT | 3443 | Port browser HTTPS, harus berbeda dari NODE_PORT |
| NODE_TLS_CERT | server/certs/nexa-cert.pem | Sertifikat PEM |
| NODE_TLS_KEY | server/certs/nexa-key.pem | Private key PEM yang cocok |

Default path sertifikat dihitung dari lokasi source server, tidak tergantung working directory. Override relatif dihitung dari working directory; path absolut disarankan. Bind kedua listener memakai NODE_HOST. NODE_ADDRESS dan port pada identitas peer tetap alamat/port **HTTP**. Tidak ada redirect HTTP ke HTTPS. Port HTTPS yang sudah dipakai atau sertifikat/key tidak terbaca/tidak cocok menyebabkan startup gagal dengan error, bukan fallback diam-diam ke HTTP.

## Sertifikat mkcert

Pasang mkcert dari [proyek resmi](https://github.com/FiloSottile/mkcert), lalu jalankan PowerShell sebagai pengguna yang membuka browser. Dari root proyek:

```powershell
mkcert -install
New-Item -ItemType Directory -Force server/certs | Out-Null
mkcert -cert-file server/certs/nexa-cert.pem -key-file server/certs/nexa-key.pem localhost 127.0.0.1 192.168.1.5
mkcert -CAROOT
```

Jalankan pembuatan sertifikat hanya jika belum tersedia atau alamat SAN perlu diperbarui; restart node sesudah menggantinya. Tambahkan IPv4 Hamachi jika browser memakai alamat itu. Jika IP berubah, sertifikat harus mencakup IP baru. Port tidak termasuk SAN sehingga dua node pada laptop yang sama dapat memakai pasangan sertifikat yang sama.

Pada sesi implementasi, pasangan mkcert sudah tersedia dengan SAN localhost/127.0.0.1/192.168.1.5 dan dipakai tanpa diganti. Tidak ada CA atau sertifikat yang dibuat/diinstal otomatis. Sertifikat dan private key tidak disajikan lewat static Express. Jangan sertakan `server/certs` dalam paket distribusi atau commit; setiap laptop lain menyiapkan sertifikatnya sendiri.

## Trust root CA pada tablet

Hanya pindahkan **rootCA.pem** dari direktori hasil `mkcert -CAROOT` melalui sarana tepercaya, misalnya USB/AirDrop. Bila pemilih file memerlukannya, salin sertifikat publik tersebut dengan ekstensi `.crt`. Jangan pindahkan `rootCA-key.pem` maupun `nexa-key.pem`; tablet tidak memerlukan private key. Pastikan CA berasal dari laptop sendiri. [Panduan mobile mkcert](https://github.com/FiloSottile/mkcert#mobile-devices).

**Android (Chrome):** buka Settings → Security & privacy → More security settings → Encryption & credentials → Install a certificate → **CA certificate**, lalu pilih root CA tadi dan ikuti konfirmasi perangkat. Nama menu tergantung vendor/versi; cari “CA certificate” jika berbeda. Ini CA untuk trust HTTPS, bukan sertifikat Wi-Fi/client. Tutup/buka Chrome dan kunjungi URL HTTPS. Kebijakan perangkat terkelola atau browser tertentu dapat membatasi user CA. Referensi lokasi pengaturan kredensial: [Google Android/Pixel](https://support.google.com/pixelphone/answer/2844832).

**iPadOS (Safari):** buka root CA yang dikirim, instal melalui Settings → Profile Downloaded (atau General → VPN & Device Management). Sesudah instalasi, buka Settings → General → About → Certificate Trust Settings, lalu aktifkan full trust untuk CA tersebut. Instalasi profil saja belum otomatis memberi trust TLS. [Panduan Apple](https://support.apple.com/en-us/102390).

Buka kembali browser, pastikan tidak ada peringatan sertifikat, lalu izinkan mikrofon/kamera saat diminta. Jangan melewati warning atau menonaktifkan validasi TLS. Jika masih ditolak: periksa CA yang dipasang, IP dalam SAN, tanggal perangkat dan izin situs. Pengujian tablet fisik masih diperlukan.

## Menjalankan dua node pada satu laptop

Dari root proyek, build sekali: `npm.cmd --prefix client run build`. Kedua terminal berikut berada di folder `server`. Sesuaikan NODE_DATA_DIR dengan direktori node yang sudah digunakan jika ingin mempertahankan identitas/riwayat lama; contoh direktori baru di bawah menghasilkan node baru. Jangan menjalankan dua proses pada database yang sama.

Terminal A:

```powershell
$env:NODE_HOST = '0.0.0.0'
$env:NODE_ADDRESS = '192.168.1.5'
$env:NODE_PORT = '3000'
$env:NODE_DATA_DIR = Join-Path $PWD 'data/node-a'
$env:NODE_NAME = 'NEXA-A'
$env:NODE_HTTPS_ENABLED = 'true'
$env:NODE_HTTPS_PORT = '3443'
npm.cmd start
```

Terminal B:

```powershell
$env:NODE_HOST = '0.0.0.0'
$env:NODE_ADDRESS = '192.168.1.5'
$env:NODE_PORT = '3001'
$env:NODE_DATA_DIR = Join-Path $PWD 'data/node-b'
$env:NODE_NAME = 'NEXA-B'
$env:NODE_HTTPS_ENABLED = 'true'
$env:NODE_HTTPS_PORT = '3444'
npm.cmd start
```

Laptop dapat membuka `https://localhost:3443`; tablet membuka **https://192.168.1.5:3444**. Connect Peer dari A ke B menggunakan **192.168.1.5:3001**, bukan 3444; sebaliknya B ke A memakai 3000. HTTP 3000/3001 tetap tersedia. Untuk kembali ke default, set NODE_HTTPS_ENABLED=false lalu restart. Jika port lama masih ditempati proses sebelumnya, hentikan proses node itu dahulu; jangan menggandakan proses terhadap data yang sama.

Firewall: izinkan TCP 3443/3444 untuk browser perangkat praktikum dan TCP 3000/3001 untuk peer, dengan profil adapter dan remote IP yang sesuai. Media WebRTC memakai port browser yang dinegosiasikan; aturan HTTP/HTTPS saja tidak menjamin media lolos. Tidak perlu mematikan firewall.

## Pengujian

| Pemeriksaan | Hasil |
| --- | --- |
| Production build | PASS |
| HTTP default backend test:p2p | PASS 3/3, private/media/grup/TTL/dedup/persistence |
| TLS dengan sertifikat yang ada dan validasi root CA | PASS; OpenSSL verify dan request HTTPS memvalidasi CA/hostname |
| Identitas/port/database HTTP dan HTTPS sama | PASS; baca kedua listener dan update profil lewat HTTPS terlihat lewat HTTP |
| Socket HTTP, HTTPS polling dan WSS | PASS; ketiganya menerima event profil yang sama |
| Sertifikat hilang dan port HTTP/HTTPS sama | PASS; startup gagal dengan pesan jelas |
| Chrome HTTPS secure context dan mixed content | PASS; isSecureContext=true, tanpa request HTTP/WS atau warning mixed content dalam suite |
| HTTPS media/chat/grup/file/voice note | PASS; smoke suite existing, termasuk caption, download, reply/typing dan cleanup |
| HTTPS voice/video | PASS; RTP audio/video aktual dengan media sintetis, mute/kamera, Network Monitor, multi-tab/busy, cleanup, timeout nyata 45 detik, offline dan call history |
| Tablet Android/iPadOS, perangkat fisik dan ICE LAN/Hamachi | NOT TESTED |

Chrome sandbox awalnya menolak CA (`ERR_CERT_AUTHORITY_INVALID`); suite HTTPS dijalankan ulang dalam konteks pengguna dengan trust store yang sesuai dan tanpa `ignoreHTTPSErrors`, flag bypass browser, atau perubahan trust store. Media uji tetap sintetis. HTTPS secure context tidak sama dengan bukti koneksi ICE antarperangkat.

Perintah reproduksi dari `client` setelah build (Chrome pengguna harus mempercayai CA):

```powershell
$env:NEXA_TEST_CA = Join-Path (mkcert -CAROOT) 'rootCA.pem'
node tests/https.smoke.mjs
$env:NEXA_TEST_HTTPS = 'true'
node tests/media.smoke.mjs
node tests/calls.smoke.mjs
Remove-Item Env:NEXA_TEST_HTTPS
```

Log sesi lokal: `client/https-{build,listeners,media,calls}.log`, `server/https-p2p.log` (diabaikan Git). Tanpa NEXA_TEST_HTTPS=true, smoke suite tetap memakai HTTP.

## Batasan

HTTPS melindungi browser ↔ node dan menyediakan secure context jika CA dipercaya. Komunikasi antarnode tetap HTTP pada jaringan praktikum tepercaya; tidak ditambahkan autentikasi, server pusat, STUN/TURN atau perubahan ICE. Listener HTTPS juga melayani route Express yang sama, bukan layanan/node terpisah. Satu slot panggilan per node berlaku lintas tab HTTP/HTTPS. Kepercayaan CA, izin kamera/mikrofon, kebijakan autoplay/browser dan keterjangkauan ICE perlu diuji di tablet aktual. Private key tidak boleh ikut distribusi.
