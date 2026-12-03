# Handoff NEXA v2.1 — Final Responsive UI & Media Fix

Perbaikan tata letak layar penuh (*full-viewport*), responsivitas seluruh orientasi perangkat, penghapusan *double frame* pada bubble media, perbaikan suara playback video, serta optimasi bundle melalui *lazy loading* PDF.js.

## File yang Diubah

- `client/index.html`: Menambahkan `viewport-fit=cover` untuk dukungan *safe area* perangkat mobile/tablet.
- `client/src/style.css`:
  - **Full-Viewport Layout**: Menghapus margin luar `.app` dan batas `max-width`/`max-height` pada `.glass-shell`; `.rail` terpasang rata di tepi kiri (atau bawah pada mode portrait sempit) sehingga aplikasi memenuhi 100% viewport tanpa ruang kosong berlebih.
  - **Responsive Semua Orientasi**: Menyesuaikan breakpoint berbasis ruang (`>= 900px` split view adaptif dengan sidebar `clamp(255px, 26vw, 336px)`; `<= 899px` single-panel dengan tombol kembali; serta `@media (max-width: 899px) and (max-height: 500px)` untuk HP landscape agar rail berpindah ke samping kiri dan header/composer tetap ringkas).
  - **Single-Frame Media Bubble**: Menambahkan `.bubble.has-media` (`width: fit-content`, `padding: 4px`) dan menghapus border/background ganda pada `.media-image-wrap`, `.media-video-card`, `.media-pdf-card`, serta `.media-doc-card`. Mempertahankan aspect ratio asli gambar & video serta membatasi tinggi preview portrait (`max-height: min(44dvh, 340px)`).
- `client/src/ManualApp.jsx`: Menambahkan class `has-media` pada bubble yang memiliki `m.attachment`.
- `client/src/components/MediaComposer.jsx`:
  - **Perbaikan Suara Video**: Menghapus `muted={!playing}` dan pergantian `src` saat tombol play ditekan; menjaga `src` tetap stabil dan melakukan `el.muted = false; el.volume = 1; el.play()` secara sinkron di dalam event klik pengguna dengan native `controls`.
  - **Optimasi Bundle (P1)**: Mengubah import `pdfjs-dist` dan worker-nya menjadi dynamic `import()` (`loadPdfJs()`) yang hanya dimuat ketika preview PDF terlihat di viewport.

## Penyebab Masalah Sebelumnya

1. **Layout tidak full-screen**: `.app` memiliki `padding: clamp(10px, 2vw, 24px)` dan `.glass-shell` dibatasi `max-width: 1380px; max-height: 920px`.
2. **Double frame media**: `.bubble` dan komponen media di dalamnya sama-sama memiliki border, padding, dan background kaca sehingga media tampak terkurung dua bingkai dengan ruang kosong di samping.
3. **Video tanpa suara**: Prop `muted={!playing}` di React membuat elemen `<video>` terinisialisasi dalam keadaan *muted*, dan pergantian `src` dari `#t=0.1` saat klik play memicu reload asinkron yang memutus konteks *user gesture* / mempertahankan state muted.

## Perbandingan Ukuran Bundle (`vite build`)

| Asset | Sebelum (Media Polish) | Sesudah (v2.1 Dynamic Import) |
| --- | --- | --- |
| Main JS (`dist/assets/index-*.js`) | 966.70 kB (gzip 295.72 kB) | **466.62 kB** (gzip **145.69 kB**) — turun ~51.7% |
| PDF.js Chunk (`dist/assets/pdf-*.js`) | Tergabung di main JS | **501.34 kB** (lazy-loaded saat PDF terlihat) |
| CSS (`dist/assets/index-*.css`) | 32.54 kB (gzip 6.77 kB) | 33.29 kB (gzip 6.93 kB) |

## Hasil Pengujian

| Pengujian | Hasil |
| --- | --- |
| `npm --prefix client run build` | PASS |
| `npm --prefix server run test:p2p` | PASS (3/3 skenario: private, media, grup) |
| `node client/tests/media.smoke.mjs` | PASS |
| Playwright 10 Viewport (`1920×1080`, `1366×768`, `1280×800`, `1024×768`, `800×1280`, `768×1024`, `390×844`, `844×390`, `360×640`, `640×360`) | PASS — 0 horizontal overflow, full-viewport, header & composer terlihat, 0 JS error |
| Playwright Video Audio Playback (`portrait-audio.webm` dengan track audio) | PASS — `muted: false`, `volume: 1`, `paused: false`, `currentTime > 0`, `controls: true` |
| Pengujian audio fisik pada speaker laptop/tablet & HP fisik | NOT TESTED — perlu verifikasi langsung pada perangkat fisik |
