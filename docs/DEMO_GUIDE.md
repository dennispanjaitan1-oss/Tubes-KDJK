# Panduan Demo & Presentasi NEXA P2P (KDJK)

Panduan ringkas menjalankan dan mendemonstrasikan **NEXA Manual Peer-to-Peer Messenger** pada 2–3 laptop melalui LAN atau Hamachi.

---

## 1. Prasyarat & Instalasi (Laptop Baru)

- **Node.js** versi `>= 24.13.0` (`node -v`).
- **Browser modern** (Chrome / Edge).

Dari folder proyek `nexa-p2p`:

```powershell
npm.cmd --prefix client ci
npm.cmd --prefix server ci
npm.cmd --prefix client run build
```

> Catatan: Jangan menyalin folder `server/data/` antar-laptop agar setiap laptop memiliki `UUID` node dan database SQLite lokal yang unik.

Distribusikan source terbaru beserta `package.json` dan `package-lock.json` pada client/server. Jangan sertakan `.env`, `node_modules`, `.git`, hasil pengujian, SQLite/WAL/SHM, atau media pengguna. Jika memakai `NODE_DATA_DIR`, kecualikan seluruh direktori tersebut juga (lokasi khusus tidak otomatis diabaikan Git). Jangan memakai arsip dari commit lama jika perubahan final belum masuk commit. Jalankan instalasi/build di laptop tujuan; node membuat identitas baru saat pertama dijalankan.

---

## 2. Cek IP LAN / Hamachi & Menjalankan Node

1. **Cek IPv4 aktual**:
   - **Hamachi**: Lihat IPv4 di sebelah nama komputer pada aplikasi Hamachi (atau jalankan `ipconfig` dan cari adapter Hamachi).
   - **LAN / Wi-Fi**: Jalankan `ipconfig` dan catat `IPv4 Address` pada adapter Wi-Fi/Ethernet.
2. **Jalankan node** di masing-masing laptop (PowerShell):

```powershell
Set-Location server
$env:NODE_HOST = '0.0.0.0'
$env:NODE_PORT = '3000'
$env:NODE_NAME = $env:COMPUTERNAME
# Opsional jika memiliki banyak adapter jaringan:
# $env:NODE_ADDRESS = 'IPv4-LAN-atau-Hamachi-Anda'
npm.cmd start
```

3. **Buka aplikasi**: Di masing-masing laptop, buka **`http://localhost:3000`** pada browser laptop itu sendiri.

`NODE_HOST` adalah alamat bind; `NODE_ADDRESS` adalah IPv4 yang diumumkan kepada peer, bukan `0.0.0.0`. Sesuaikan alamat ketika berpindah LAN/Hamachi lalu reconnect. `NODE_NAME` adalah nama awal/fallback; nama profil yang sudah tersimpan di SQLite lebih diutamakan. Data default berada di `server/data`; `NODE_DATA_DIR` dapat menentukan lokasi lain.

---

## 3. Pengaturan Windows Firewall

Jangan mematikan firewall secara keseluruhan. Buat rule khusus port praktikum:

1. Buka **Windows Defender Firewall → Advanced settings → Inbound Rules → New Rule**.
2. Pilih **Port → TCP → Specific local ports: `3000` → Allow the connection**.
3. Pilih profil jaringan yang sesuai (Private/Public sesuai adapter LAN/Hamachi), beri nama `NEXA Praktikum TCP 3000`.
4. Pada **Properties → Scope → Remote IP addresses**, batasi hanya ke IPv4 laptop peer praktikum (atau subnet LAN praktikum).
5. Untuk **Voice/Video Call (WebRTC)**, media memakai port UDP browser yang dinegosiasikan. Jika terblokir, izinkan aplikasi browser pada profil adapter yang sama dengan pembatasan Remote IP peer.

---

## 4. Menghubungkan Peer (Manual Handshake)

1. Buka modal **Connect Peer** di Laptop A.
2. Masukkan **IPv4 LAN/Hamachi** dan **Port (`3000`)** Laptop B, lalu klik **Connect**.
3. Laptop A mengirim `POST /hello` ke B; kedua node saling menyimpan identitas (`UUID`, nama, `IP:port`) ke SQLite lokal.
4. Gunakan menu **Peers** atau **Network Monitor** untuk **Reconnect** atau **Remove Peer** (menghapus peer menghentikan heartbeat & forwarding tanpa menghapus riwayat chat/media).
5. Gunakan **Settings → Edit Profil Node** untuk mengubah nama node tanpa mengubah UUID.

---

## 5. Skenario Demo Fitur

- **Private Chat**: Pilih peer → kirim pesan teks (Enter) → gunakan **Reply**, **Copy**, atau **Search** pesan. Status `Delivered` muncul setelah ACK HTTP dari peer diterima.
- **Group Chat Terdesentralisasi**:
  1. Hubungkan A–B, A–C, dan B–C.
  2. Klik **Create Group** di A, beri nama, pilih B dan C.
  3. Jika salah satu anggota sempat offline saat pembuatan, klik **Kirim Ulang Metadata** di header grup.
  4. Kirim pesan grup dan gunakan **Leave Group** bila perlu (riwayat lokal tetap tersimpan).
- **File Sharing & Voice Note**:
  - Klik ikon **Paperclip** untuk mengirim gambar/file (maks. 10 MiB, verifikasi SHA-256).
  - Untuk gambar, isi **Caption gambar** opsional (maks. 500 karakter); berlaku pada private maupun group chat.
  - Klik ikon **Mikrofon** untuk merekam voice note (maks. 120 detik), lalu **Stop → Send**.
- **Voice & Video Call (WebRTC)**:
  - Buka private chat → klik **Phone** atau **Video**.
  - Di laptop tujuan klik **Accept** dan izinkan mikrofon/kamera.
  - Uji **Mute**, **Camera off/on**, **Minimize** (untuk membuka chat/Network Monitor saat panggilan berlangsung), lalu **End call**.
  - Periksa **Settings → Riwayat panggilan**: arah, voice/video, waktu, status, dan durasi sejak media terhubung. Riwayat tetap ada setelah restart; durasi sesi yang terputus karena restart node ditandai tidak diketahui.

---

## 6. Membuktikan Arsitektur Tanpa Server Pusat (A Dimatikan)

1. Pastikan B dan C sudah saling terhubung via **Connect Peer** dan sudah menerima metadata grup.
2. Hentikan proses server di **Laptop A** (`Ctrl+C`).
3. Lanjutkan **Private Chat** maupun **Group Chat** antara **Laptop B dan Laptop C**.
4. B dan C tetap dapat berkomunikasi normal karena tidak ada server pusat maupun host grup wajib.

---

## 7. Cara Membaca Network Monitor

Buka tab **Network Monitor** untuk menjelaskan konsep P2P saat presentasi:
- **Browser ↔ Node Lokal**: Status koneksi Socket.IO/REST antara browser dan node di laptop sendiri.
- **Peer Online / Offline**: Hasil heartbeat `GET /api/node/info` setiap 5 detik.
- **Group Forwarding & Duplicate Counter**: Jumlah pesan yang diteruskan antar-peer (dengan penurunan TTL) dan jumlah duplikat UUID yang ditolak/diabaikan.
- **WebRTC / ICE / Selected Candidate Pair**: Status koneksi media langsung dari `RTCPeerConnection.getStats()` saat panggilan aktif (tanpa STUN/TURN default).

---

## 8. Keterbatasan Localhost & Secure Context

Dukungan HTTPS opsional tersedia untuk HP/tablet: lihat [panduan HTTPS lokal](HANDOFF_HTTPS_SUPPORT.md). Contoh node B tetap memakai HTTP 3001 untuk peer, sementara tablet membuka `https://192.168.1.5:3444` dengan root CA mkcert yang sudah dipercaya. HTTP/HTTPS pasangan tersebut menggunakan node dan database yang sama.

- **Mikrofon & Kamera (`getUserMedia`)** memerlukan *secure context*: akses aplikasi melalui **`http://localhost:3000`** di laptop pemilik node. Membuka `http://IP-LAN:3000` dari perangkat lain lewat HTTP biasa dapat ditolak browser untuk akses mikrofon/kamera.
- **Alamat `127.0.0.1`** hanya berlaku lokal di laptop sendiri dan tidak boleh diberikan ke laptop lain.
- Aplikasi dirancang untuk **jaringan praktikum tepercaya** (LAN/Hamachi) tanpa server TURN publik, tanpa enkripsi/autentikasi enterprise, dan tanpa penambahan anggota grup setelah grup dibuat.
