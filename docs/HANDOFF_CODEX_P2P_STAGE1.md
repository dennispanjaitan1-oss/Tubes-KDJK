# Handoff NEXA P2P — Tahap 1

Mode default sekarang: browser → node miliknya sendiri (HTTP/Socket.IO), lalu node → node tujuan melalui HTTP langsung. Tidak ada signaling atau relay pesan pusat. Kode WebRTC/MySQL lama tetap utuh; branch `backup/pre-manual-p2p-stage1` menyimpan baseline. `.env` pengguna dan database MySQL tidak diubah.

## File dan keputusan

- `server/src/manual.js`: server mandiri, identitas UUID, SQLite lokal, handshake, daftar peer, pesan/ACK, deduplikasi dan heartbeat 5 detik terhadap peer yang sudah dikenal.
- `server/package.json`, `server/package-lock.json`: mode manual sebagai start/dev, `start:legacy`, `test:p2p`, kebutuhan Node.js >=24.13.0. Tidak menambah dependency.
- `server/.env.example`, `.gitignore`: contoh konfigurasi dan pengecualian data SQLite.
- `client/src/ManualApp.jsx`, `client/src/main.jsx`: UI tahap 1 memakai CSS messenger lama, tema, informasi node, Connect, chat, status, retry dengan ID sama. `App.jsx` dan `p2p.js` lama tetap tersedia.
- `client/vite.config.js`: proxy API/Socket.IO ke node lokal saat development.
- `server/test/manual.test.js`: satu skenario integrasi tiga proses dengan direktori data sementara.

SQLite bawaan Node dipilih karena skema MySQL lama berpusat pada akun, keanggotaan percakapan, dan signaling bersama. Memaksakannya ke tahap 1 akan memperluas migrasi. Satu laptop memakai satu database `server/data/node.sqlite` untuk identitas, peer, dan pesan. Jangan menyalin direktori data ke laptop lain: UUID node harus berbeda. Jangan jalankan dua proses pada database yang sama.

## Menjalankan di setiap laptop (PowerShell)

Pasang Node.js >=24.13.0. Dari folder proyek:

```powershell
Set-Location 'D:\TI 26\KDJK\nexa-p2p-source\nexa-p2p'
npm.cmd --prefix client ci
npm.cmd --prefix server ci
npm.cmd --prefix client run build
Set-Location server
$env:NODE_HOST = '0.0.0.0'
$env:NODE_PORT = '3000'
$env:NODE_NAME = $env:COMPUTERNAME
npm.cmd start
```

Buka `http://localhost:3000` pada laptop sendiri. Backend juga menyajikan hasil build sehingga Vite tidak diperlukan untuk demo. Ulangi pada laptop B/C; path proyek menyesuaikan lokasi salinan. IP pada info node mengikuti interface akses browser; `127.0.0.1` ketika dibuka lokal bukan IP yang harus dibagikan. Gunakan IPv4 LAN/Hamachi aktual.

Untuk development, jalankan backend seperti di atas dan terminal kedua:

```powershell
Set-Location 'D:\TI 26\KDJK\nexa-p2p-source\nexa-p2p\client'
$env:NODE_PORT = '3000'
npm.cmd run dev
```

Buka `http://localhost:5173`. Jika port frontend berubah, atur `MANUAL_CLIENT_ORIGIN` di terminal backend ke origin frontend yang dipakai. Proxy mengabaikan `VITE_API_URL` lama. `.env` lama tidak perlu ditimpa; env PowerShell di atas memiliki prioritas.

## LAN/Hamachi dan firewall

1. Semua laptop bergabung ke Wi-Fi/LAN yang sama atau network Hamachi yang sama. Di Hamachi, IPv4 tampil di jendela utama di sebelah nama komputer; dapat diverifikasi lewat `ipconfig` pada adapter Hamachi.
2. Buka `http://IP_B:3000/api/node/info` dari A untuk memeriksa akses. Halaman `http://IP_B:3000` juga bisa dibuka dari A, tetapi itu mengendalikan **node B**. Untuk demo dua node, setiap pengguna membuka `localhost:3000` di laptopnya sendiri.
3. Pada A masukkan `IP_B:3000`, klik **Connect**. B mengenali A melalui `/hello`; kedua sisi dapat membalas. Tambahkan B–C secara manual juga untuk pengujian A mati. Tidak ada discovery atau forwarding otomatis.
4. Jika ada beberapa adapter dan alamat otomatis tidak sesuai, set `$env:NODE_ADDRESS = 'IPv4-Hamachi-aktual'` sebelum start (ganti dengan IPv4 nyata). Semua node harus dapat menjangkau alamat yang diumumkan.
5. Windows Defender Firewall → Advanced settings → Inbound Rules → New Rule → Port → TCP **3000** → Allow connection. Pilih profil jaringan adapter yang benar, beri nama `NEXA Praktikum TCP 3000`, lalu Properties → Scope → Remote IP addresses: tambahkan hanya IPv4 laptop peer praktikum (atau subnet LAN praktikum yang disetujui). Jika Hamachi berprofil Public, terapkan hanya profil yang diperlukan dan tetap batasi Scope. Jangan matikan firewall atau membuka seluruh port. Hapus/nonaktifkan rule setelah praktikum bila tidak diperlukan. Tidak perlu membuka 5173 jika menggunakan hasil build.

## Kontrak untuk integrasi UI

| Endpoint | Input / hasil |
| --- | --- |
| `GET /api/node/info` | `{id,name,host,port}` |
| `GET /api/peers` | Array peer + `status`, `checkedAt` |
| `POST /api/peers/connect` | `{host,port}` → peer setelah respons `/hello` valid |
| `POST /hello` | Identitas `{id,name,host,port}` → identitas penerima |
| `POST /api/messages` | `{to,content,id?}`; ID dibuat backend jika kosong; retry harus memakai ID yang sama |
| `POST /message` | `{id,from,to,content,timestamp}` → `{ok,id,duplicate}` |
| `GET /api/messages?peer=UUID` | Riwayat lokal termasuk `status` |

Event Socket.IO lokal: `peers` (snapshot daftar), `message` (pesan baru/perubahan status). Setelah reconnect, UI mengambil ulang snapshot dan riwayat. Status `delivered` hanya sesudah ACK peer valid; bukan bukti dibaca. Jika respons hilang setelah penerima menyimpan, status bisa `failed`/belum terkonfirmasi; retry ID sama tidak menduplikasi pesan. UUID dengan isi berbeda ditolak 409. Request jaringan timeout 4 detik; heartbeat mendeteksi peer mati sekitar 5–9 detik. Saat restart, status awal Offline sampai request aktual berhasil.

## Pengujian

Jalankan setelah build frontend:

```powershell
npm.cmd --prefix server run test:p2p
npm.cmd --prefix server test
npm.cmd --prefix client run build
```

| Pengujian | Hasil |
| --- | --- |
| Backend start, frontend build | PASS |
| Tiga node memiliki UUID berbeda | PASS |
| A handshake B; B menyimpan A | PASS |
| Pesan A→B dan balasan B→A | PASS |
| Deduplikasi UUID dan penolakan konflik isi | PASS |
| Peer offline, kirim/connect gagal tanpa crash | PASS |
| B↔C tetap berjalan ketika A dihentikan | PASS |
| Restart mempertahankan UUID, peer, riwayat; retry idempotent | PASS |
| Chrome headless: Connect, kirim/balas realtime, navigasi mobile, tanpa error JavaScript | PASS |
| Validasi backend lama (4 tes unit) | PASS |
| Hamachi/LAN lintas laptop dan Windows Firewall | NOT TESTED — perlu praktikum fisik |
| Fitur lama berbasis MySQL/WebRTC | NOT TESTED — di luar migrasi tahap 1 |

## Tahap berikutnya — Antigravity

Integrasikan kontrak di atas ke UI utama tanpa menghidupkan kembali signaling pusat. Pertahankan informasi UUID/IP, timestamp status terakhir, status browser–node, dan kegagalan kirim yang jujur. Login/register lama, grup, voice note, media, voice/video call, serta monitor WebRTC belum dimigrasikan dan ditandai demikian di UI. Pemulihan mode lama: jalankan `npm run start:legacy` dan gunakan `App.jsx` lama pada entry frontend (atau checkout branch backup).

Batas tahap ini: satu identitas per node, IPv4, jaringan praktikum tepercaya, HTTP tanpa enkripsi/autentikasi antarnode maupun kontrol browser. Siapa pun yang bisa menjangkau node dapat mengakses API; jangan expose ke internet. Riwayat belum memakai pagination. Tidak ada sinkronisasi database atau antrean retry otomatis; pengguna melakukan retry eksplisit.
