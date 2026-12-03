# Handoff NEXA v2 — Tahap 3: Decentralized Group Chat

Grup menggunakan HTTP langsung antarnode, SQLite masing-masing node, dan Socket.IO hanya browser–node lokal. Pembuat grup bukan host wajib. Liquid Glass, Motion, Sonner, private chat, Network Monitor, dan kode legacy dipertahankan. Tidak ada dependency baru, perubahan `.env`, atau penghapusan data pengguna.

## File tahap 3

| File | Perubahan |
| --- | --- |
| `server/src/groups.js` | Modul grup: schema tambahan, create/distribusi metadata, pesan, forwarding, TTL, deduplication, leave, statistik/log |
| `server/src/manual.js` | Memasang modul grup dengan database, HTTP client, peer lokal, dan Socket.IO yang sudah ada |
| `server/test/manual.test.js` | Skenario integrasi grup tiga proses; perbaikan cleanup proses yang sudah dihentikan |
| `client/src/ManualApp.jsx` | Percakapan grup, anggota, nama pengirim, status ACK langsung, Leave Group, event realtime; isolasi pesan saat berpindah percakapan |
| `client/src/components/CreateGroupModal.jsx` | Modal nama grup dan pemilihan peer dengan komponen/style yang tersedia |
| `client/src/components/NetworkMonitor.jsx` | Grup aktif lokal, counter forwarding/duplikat dan 20 log terakhir |
| `client/src/style.css` | Tambahan kecil untuk form dan daftar anggota |
| `client/index.html`, `client/public/favicon.svg` | Favicon lokal untuk mengatasi 404 tahap 2 |

## Data lokal

Schema ditambahkan melalui `CREATE TABLE IF NOT EXISTS`; tabel identitas, peer, private messages, dan MySQL lama tidak diubah.

- `chat_groups`: UUID, nama, UUID pembuat, waktu pembuatan.
- `group_members`: pasangan unik `(groupId,id)`, snapshot nama anggota.
- `group_messages`: UUID pesan sebagai primary key global antargrup, `groupId`, pengirim asli, teks, timestamp, TTL saat diterima, status, hasil ACK peer langsung dalam JSON.
- `group_leaves`: UUID event dan pasangan unik `(groupId,nodeId)` sebagai catatan keluar permanen. Metadata lama tidak dapat mengaktifkan ulang anggota yang sudah keluar.

Nama grup 1–80 karakter, maksimal 32 anggota termasuk pembuat, pesan 1–4000 karakter. Anggota dipilih saat pembuatan dari daftar peer lokal; tidak ada discovery otomatis atau penambahan peer dari daftar anggota grup. Grup yang ditinggalkan tetap muncul sebagai riwayat dan composer dinonaktifkan.

## Alur jaringan

1. Pembuat menyimpan grup lokal lalu mengirim `POST /group/hello` langsung kepada semua peer terpilih. Setiap penerima menyimpan definisi lengkap grup. Respons create memuat hasil per peer; kegagalan ditampilkan melalui Sonner, tanpa klaim semua anggota menerima.
2. Pesan baru dibuat dengan UUID dan TTL **8**, lalu disimpan sebelum dikirim. Tujuan hanya irisan **peer dikenal** dan **anggota aktif grup**, kecuali pengirim asli dan peer hop sebelumnya.
3. Setiap transmisi mengurangi TTL satu. Field `from`, `id`, `groupId`, `content`, dan `timestamp` tidak berubah. `via` menunjuk node yang meneruskan.
4. Penerima memvalidasi grup, keanggotaan pengirim asli/hop sebelumnya, peer yang dikenal, dan TTL. Pesan disimpan sebelum ACK. Setelah ACK lokal, penerima meneruskan ke anggota yang dikenalnya; tidak menunggu seluruh jalur sehingga siklus tidak deadlock.
5. UUID yang sudah tersimpan diberi ACK duplicate, tetapi tidak disimpan/diteruskan lagi. Isi berbeda untuk UUID sama ditolak 409. Deduplikasi tetap berlaku setelah restart. TTL **0** boleh diterima/disimpan tetapi tidak diteruskan; TTL di luar 0–8 ditolak.
6. Leave Group menyimpan catatan keluar lokal lalu menyebarkan event dengan deduplication dan TTL melalui peer anggota. Riwayat tidak dihapus. Anggota yang diketahui sudah keluar tidak lagi menjadi tujuan forwarding dan tidak dapat mengirim pesan baru.

Tidak ada kebutuhan node pembuat tetap hidup: setelah metadata tersedia dan B–C saling mengenal, B dan C berkomunikasi menggunakan salinan lokal masing-masing.

## Kontrak API dan status

| Endpoint | Fungsi |
| --- | --- |
| `GET /api/groups` | Semua grup lokal, anggota, flag `left` |
| `POST /api/groups` | `{name,memberIds}` → `{group,deliveries}`; 201 berarti tersimpan lokal, periksa `deliveries` untuk distribusi |
| `GET /api/groups/:id/messages` | Riwayat grup, termasuk sesudah leave |
| `POST /api/groups/:id/messages` | `{content}` → pesan dan `deliveries`; periksa status, bukan hanya HTTP 200 |
| `POST /api/groups/:id/leave` | Keluar lokal dan hasil pemberitahuan peer langsung |
| `GET /api/groups/stats` | Jumlah grup aktif, forwarding ber-ACK, duplikat, log terakhir |
| `POST /group/hello` | Metadata grup dari peer pembuat yang dikenal |
| `POST /group/message` | Pesan antarnode + `via`, `ttl` |
| `POST /group/leave` | Event keluar antarnode + `via`, `ttl` |

Event Socket.IO: `groups` (snapshot), `group:message` (pesan/status), `group:stats` (counter/log). UI mengambil ulang data saat reconnect.

Status pesan asal: `pending`, `direct-acked` (seluruh tujuan langsung memberi ACK), `partial` (sebagian), `failed` (tidak ada ACK/tujuan). Pesan masuk berstatus `received`. Bubble menampilkan **X/Y ACK peer langsung**; ini bukan konfirmasi seluruh anggota ataupun tanda dibaca. `deliveries` memuat UUID/nama tujuan, keberhasilan dan error jika ada. Counter forwarding menghitung transmisi relay yang mendapat ACK per tujuan; counter dan log hanya sejak proses terakhir dinyalakan, bukan histori permanen.

## Menjalankan dan demo

Prasyarat dan pengaturan Hamachi/firewall tetap mengikuti handoff tahap 1. Node.js >=24.13.0.

```powershell
Set-Location 'D:\TI 26\KDJK\nexa-p2p-source\nexa-p2p'
npm.cmd --prefix client run build
npm.cmd --prefix server run test:p2p
Set-Location server
$env:NODE_PORT = '3000'
$env:NODE_HOST = '0.0.0.0'
npm.cmd start
```

Di setiap laptop buka node sendiri (`http://localhost:3000`). Hubungkan A–B, A–C dan B–C melalui Connect Peer; pilih **Create Group** di A, beri nama, pilih B/C. Pastikan grup muncul di ketiga laptop. Kirim/balas pesan, lalu hentikan A dan lanjutkan chat B–C. Buka Network Monitor untuk data/log nyata. Leave Group mempertahankan riwayat lokal.

Pada integrasi otomatis, seluruh metadata disebarkan terlebih dahulu, kemudian edge A–C dihapus **hanya dari database fixture sementara** untuk membuktikan satu-satunya jalur A→B→C. Ini tidak menambah endpoint penghapusan peer atau mengubah database pengguna. Untuk demonstrasi topologi fisik, atur keterjangkauan jaringan setelah metadata tersedia; jangan menghapus data pengguna untuk mengikuti fixture tes.

## Hasil pengujian

| Pengujian | Hasil |
| --- | --- |
| Private chat tahap 1 (handshake, pesan/balasan, retry, restart, offline) | PASS |
| Create grup A/B/C dan metadata pada ketiganya | PASS |
| A→B→C tanpa edge langsung A–C; UUID/pengirim asli sama, TTL turun | PASS |
| Segitiga banyak jalur: satu salinan; duplicate setelah restart tidak forward | PASS |
| TTL 0 berhenti; TTL negatif dan konflik isi UUID ditolak | PASS |
| Peer dikenal yang bukan anggota tidak masuk tujuan; pesan grup asing ditolak | PASS |
| A mati: B↔C tetap berkirim; distribusi metadata ke anggota offline dilaporkan gagal | PASS |
| Leave, penghentian pengiriman kepada anggota keluar, persistensi riwayat/leave | PASS |
| Frontend build | PASS — warning `use client` dari Motion/Sonner, build selesai |
| Chrome: create, roster, realtime grup, pindah private/grup, monitor, creator offline | PASS |
| Layout desktop light dan mobile dark | PASS — screenshot diperiksa |
| Mobile Leave Group, composer nonaktif, navigasi kembali, reload/riwayat, favicon HTTP 200 | PASS — tanpa error JavaScript |
| Unit test lama backend 4 dan frontend 3 | PASS |
| Hamachi/LAN lintas laptop fisik | NOT TESTED |

Tes backend: `npm.cmd --prefix server run test:p2p` menjalankan dua skenario ringkas, dengan port dan SQLite sementara berbeda. Smoke browser memakai Chrome headless lokal; screenshot lokal ada di `client/test-results/group-*.png` (diabaikan Git).

## Batas dan tahap berikutnya

- Tidak ada sinkronisasi offline, retry forwarding otomatis, read receipt terdistribusi, atau jaminan semua anggota menerima. Jika metadata gagal dikirim, peer itu belum siap menerima pesan grup. Belum ada tombol kirim ulang metadata; untuk praktikum, pastikan semua peer online saat create.
- Notifikasi leave yang tidak mencapai anggota offline tidak otomatis disusulkan. Node yang sudah keluar tetap menolak pesan grup tersebut dari salinan lokalnya; node lain dapat memiliki roster yang belum mutakhir.
- Topologi yang terputus atau TTL habis dapat membatasi jangkauan. Pesan duplikat tidak memicu forwarding ulang walaupun jalur sebelumnya gagal. Grup tidak punya tombol retry pesan; private chat tetap mempertahankan retry tahap 2.
- Edit nama, tambah anggota setelah create, dan rejoin belum diimplementasikan. Nama anggota berupa snapshot saat create.
- Jaringan tetap praktikum tepercaya, tanpa autentikasi/enkripsi antarnode. Tidak diperluas menjadi sistem keamanan enterprise.
- Prioritas berikutnya: uji tiga laptop Hamachi beserta firewall; bila dibutuhkan, tambahkan pengiriman ulang metadata secara manual dan pemberitahuan status anggota yang lebih jelas. File sharing, voice note, dan panggilan tetap di luar tahap ini.
