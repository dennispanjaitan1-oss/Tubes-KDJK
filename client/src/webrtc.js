// Tanpa STUN/TURN, pengumpulan ICE host selesai dalam ±150 ms. Menunggu sampai selesai lalu
// mengirim SDP yang sudah memuat semua candidate menghindari belasan request ICE berurutan,
// yang lewat Hamachi relay (2–4 detik per request) bisa melewati tenggat koneksi.
export async function completeDescription(pc, maxWait = 3000) {
  if (pc.iceGatheringState !== 'complete') {
    await new Promise(done => {
      const timer = setTimeout(finish, maxWait);
      function check() { if (pc.iceGatheringState === 'complete') finish(); }
      function finish() { clearTimeout(timer); pc.removeEventListener('icegatheringstatechange', check); done(); }
      pc.addEventListener('icegatheringstatechange', check);
    });
  }
  return pc.localDescription.toJSON();
}

// Kode alasan dikirim ke peer saat panggilan gagal (bukan pesan bebas, tanpa detail sensitif).
export function mediaFailure(e) {
  if (e?.name === 'NotAllowedError' || e?.name === 'SecurityError') return { code: 'media-permission', message: 'Izin mikrofon/kamera ditolak. Periksa izin situs pada browser.' };
  if (e?.name === 'NotFoundError' || e?.name === 'OverconstrainedError') return { code: 'media-unavailable', message: 'Mikrofon atau kamera tidak ditemukan.' };
  if (e?.name === 'NotReadableError' || e?.name === 'AbortError') return { code: 'media-busy', message: 'Kamera/mikrofon tidak dapat digunakan; mungkin sedang dipakai aplikasi lain (Zoom, Meet, tab lain).' };
  if (e?.code === 'unsupported') return { code: 'unsupported', message: e.message };
  return { code: 'failed', message: e?.message || 'Panggilan gagal.' };
}
