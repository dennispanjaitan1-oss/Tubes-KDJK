# Handoff NEXA v2 — Media Preview Polish

Pembaruan tampilan attachment pada private chat dan group chat NEXA agar menyerupai messenger modern (WhatsApp/Telegram) dengan material Liquid Glass, tanpa mengubah arsitektur Manual P2P, UUID, TTL, checksum SHA-256, atau mekanisme forwarding.

## File yang Diubah

- `server/src/media.js`:
  - Mengizinkan `GET /api/media/:id?inline=1` untuk video (`video/mp4`, `video/webm`, `video/ogg`, `video/quicktime`) dan dokumen PDF (`application/pdf`) menggunakan `res.sendFile` (mendukung HTTP Range otomatis untuk playback video) sambil tetap mempertahankan `X-Content-Type-Options: nosniff` dan `Content-Security-Policy: sandbox; default-src 'none'`.
- `client/package.json` & `client/package-lock.json`:
  - Menambahkan `pdfjs-dist` (`0 vulnerabilities` pada `npm audit`) untuk merender thumbnail halaman pertama PDF secara langsung di browser tanpa thumbnail palsu.
- `client/src/components/MediaComposer.jsx`:
  - **Video**: Preview frame asli video (`#t=0.1` + `preload="metadata"`), tombol play di tengah, badge durasi aktual, pemutaran langsung di dalam bubble, tombol fullscreen, tombol download, serta fallback ke kartu dokumen jika format video tidak didukung browser.
  - **PDF**: Lazy-loaded preview halaman pertama menggunakan `IntersectionObserver` + `pdfjs-dist` (`canvas`), badge halaman & ikon PDF, nama & ukuran file, tombol **Buka** (tab baru) dan **Unduh**.
  - **Gambar**: Preview proporsional (`loading="lazy"`), klik gambar untuk membuka modal Lightbox Liquid Glass, caption tetap terlihat, dan tombol download.
  - **Dokumen lainnya**: Kartu kaca dengan ikon & badge sesuai tipe file (Word, Excel, PowerPoint, ZIP/Arsip, Code, atau generik), nama, ukuran file, dan tombol **Unduh** (bukan hyperlink bergaris bawah).
  - **Voice Note**: Pemutar audio Liquid Glass custom dengan tombol play/pause, slider progress aktual, durasi berjalan/total, dan tombol unduh; fungsi recording tetap dipertahankan.
- `client/src/ManualApp.jsx`:
  - Menambahkan modal **Image Lightbox** Liquid Glass saat gambar diklik (`imagePreview`).
- `client/src/style.css`:
  - Menambahkan styling Liquid Glass untuk kartu video, preview PDF, kartu dokumen, voice note player, dan modal lightbox.
- `client/tests/media.smoke.mjs`:
  - Menyesuaikan selector gambar grup ke `.media-image[alt="group.png"]` karena bubble gambar kini menampilkan preview gambar bersih tanpa teks nama file di bawahnya.

## Hasil Pengujian

| Pengujian | Hasil |
| --- | --- |
| `npm --prefix client run build` | PASS (bundle `dist/` termasuk `pdf.worker.min` terbangun tanpa error) |
| `npm --prefix server run test:p2p` | PASS (3/3 skenario: private, media, grup) |
| `node client/tests/media.smoke.mjs` | PASS (download biner identik, gambar + caption, voice note record/play/pause di private & grup, desktop & mobile dark tanpa overflow) |
| Playwright Media Polish E2E (`127.0.0.1:3301` ↔ `3302`) | PASS — Preview halaman 1 PDF via PDF.js, Image Lightbox + caption, kartu DOCX/ZIP, endpoint `?inline=1` PDF, dan 0 error JS |
| Pemutaran MP4 fisik & PDF multi-halaman besar di dua laptop berbeda | NOT TESTED — siap diuji pada praktikum fisik |
