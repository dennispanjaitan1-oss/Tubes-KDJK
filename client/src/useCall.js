import { useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { toast } from 'sonner';

const activeStates = ['Calling', 'Incoming', 'Connecting', 'Connected'];
const reasons = {
  busy: 'Peer sedang menelepon.', unavailable: 'Browser peer belum terbuka untuk menerima panggilan.',
  decline: 'Panggilan ditolak.', hangup: 'Panggilan berakhir.', cancelled: 'Panggilan dibatalkan.',
  'peer-removed': 'Panggilan berakhir karena peer dihapus.', failed: 'Panggilan gagal pada peer.',
  timeout: 'Panggilan tidak dijawab.', 'connection-timeout': 'Koneksi WebRTC tidak tersambung. Periksa jaringan/firewall.',
  'peer-offline': 'Peer tidak dapat dihubungi.', 'browser-disconnected': 'Browser peer terputus.', expired: 'Sesi panggilan sudah selesai.'
};
function permissionMessage(e) {
  if (e.name === 'NotAllowedError') return 'Izin mikrofon/kamera ditolak. Periksa izin situs pada browser.';
  if (e.name === 'NotFoundError') return 'Mikrofon atau kamera tidak ditemukan.';
  if (e.name === 'NotReadableError') return 'Perangkat tidak dapat digunakan; mungkin sedang dipakai aplikasi lain.';
  return e.message || 'Panggilan gagal.';
}

export default function useCall() {
  const [call, setCall] = useState(null), [ready, setReady] = useState(false), [otherTabBusy, setOtherTabBusy] = useState(false);
  const actions = useRef({});
  useEffect(() => {
    const socket = io({ auth: { calls: true } });
    let current = null, mounted = true;
    function publish(s) {
      if (!mounted || current !== s) return;
      setCall({ callId: s.callId, peer: s.peer, mediaType: s.mediaType, status: s.status, incoming: s.incoming,
        localStream: s.stream || null, remoteStream: s.remote || null, connectedAt: s.connectedAt || null,
        muted: s.muted || false, cameraOff: s.cameraOff || false,
        connectionState: s.pc?.connectionState || 'new', iceState: s.pc?.iceConnectionState || 'new', pair: s.pair || null });
    }
    function send(s, type, payload) {
      // Menjaga urutan HTTP lokal; ICE tetap dapat mendahului SDP di browser tujuan.
      const task = s.outgoing.then(async () => {
        if (s.closed && !['decline', 'hangup'].includes(type)) return;
        const r = await fetch('/api/calls/signal', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ socketId: socket.id, callId: s.callId, to: s.peer.id, type, mediaType: s.mediaType, payload }), signal: AbortSignal.timeout(20000) });
        const result = await r.json();
        if (!r.ok) throw Error(result.error || 'Signaling gagal.');
        if (result.result !== 'delivered') throw Error(reasons[result.result] || 'Peer tidak menerima panggilan.');
      });
      s.outgoing = task.catch(() => {});
      return task;
    }
    function release(s) {
      s.closed = true;
      clearTimeout(s.timer); clearTimeout(s.disconnectTimer); clearInterval(s.statsTimer);
      if (s.pc) {
        s.pc.onicecandidate = s.pc.ontrack = s.pc.onconnectionstatechange = s.pc.oniceconnectionstatechange = null;
        s.pc.close();
      }
      s.stream?.getTracks().forEach(track => track.stop());
      s.remote?.getTracks().forEach(track => track.stop());
      s.candidates = [];
    }
    function finish(s, status, reason, notify = false) {
      if (current !== s) return;
      release(s); current = null;
      if (notify) void send(s, 'hangup', { reason: status === 'Failed' ? 'failed' : s.connectedAt ? 'hangup' : 'cancelled' }).catch(() => {});
      if (mounted) {
        setCall({ callId: s.callId, peer: s.peer, mediaType: s.mediaType, status, reason, connectedAt: s.connectedAt || null, endedAt: Date.now(), connectionState: 'closed', iceState: 'closed' });
        if (status === 'Failed') toast.error(reason);
      }
    }
    function timeout(s, milliseconds, reason) {
      clearTimeout(s.timer);
      s.timer = setTimeout(() => finish(s, 'Failed', reason, true), milliseconds);
    }
    function create(peer, mediaType, incoming, callId) {
      const s = { peer, mediaType, incoming, callId, status: incoming ? 'Incoming' : 'Calling', candidates: [], outgoing: Promise.resolve(), incomingQueue: Promise.resolve() };
      current = s; publish(s); timeout(s, 50000, 'Panggilan tidak dijawab.'); return s;
    }
    function checkSupport() {
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection) throw Error('Panggilan memerlukan localhost atau HTTPS dan browser yang mendukung WebRTC. Buka localhost pada laptop pemilik node.');
    }
    async function stats(s) {
      if (current !== s || !s.pc) return;
      try {
        const report = await s.pc.getStats();
        const transport = [...report.values()].find(r => r.type === 'transport' && r.selectedCandidatePairId);
        const pair = transport && report.get(transport.selectedCandidatePairId);
        const local = pair && report.get(pair.localCandidateId), remote = pair && report.get(pair.remoteCandidateId);
        s.pair = pair ? { id: pair.id, local: `${local?.candidateType || '?'} ${local?.address || '(alamat tidak tersedia)'}:${local?.port ?? '?'}`, remote: `${remote?.candidateType || '?'} ${remote?.address || '(alamat tidak tersedia)'}:${remote?.port ?? '?'}`, protocol: local?.protocol || '?' } : null;
        publish(s);
      } catch { /* getStats dapat berakhir sesudah cleanup. */ }
    }
    function connectionChanged(s) {
      if (current !== s) return;
      if (s.pc.connectionState === 'connected' && s.remote.getTracks().length) {
        clearTimeout(s.timer); clearTimeout(s.disconnectTimer); s.disconnectTimer = null;
        s.status = 'Connected'; s.connectedAt ||= Date.now(); socket.emit('call:connected', { callId: s.callId });
      } else if (s.pc.connectionState === 'failed' || s.pc.iceConnectionState === 'failed') {
        finish(s, 'Failed', 'Koneksi ICE/WebRTC gagal. Periksa keterjangkauan LAN/Hamachi dan firewall.', true); return;
      } else if (s.pc.connectionState === 'disconnected' || s.pc.iceConnectionState === 'disconnected') {
        s.status = 'Connecting';
        s.disconnectTimer ||= setTimeout(() => finish(s, 'Failed', 'Koneksi media terputus.', true), 10000);
      }
      publish(s); void stats(s);
    }
    async function setup(s) {
      checkSupport();
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: s.mediaType === 'video' ? { width: { ideal: 640 }, height: { ideal: 480 } } : false });
      // Izin bisa selesai sesudah pemanggil membatalkan; jangan biarkan track tertinggal.
      if (current !== s || s.closed) { stream.getTracks().forEach(t => t.stop()); return false; }
      s.stream = stream; s.remote = new MediaStream();
      const pc = new RTCPeerConnection({ iceServers: [] }); s.pc = pc;
      stream.getTracks().forEach(track => pc.addTrack(track, stream));
      pc.onicecandidate = event => {
        if (event.candidate && current === s) send(s, 'ice', event.candidate.toJSON()).catch(e => finish(s, 'Failed', e.message, true));
      };
      pc.ontrack = event => {
        if (current !== s) return;
        if (!s.remote.getTracks().some(t => t.id === event.track.id)) s.remote.addTrack(event.track);
        connectionChanged(s);
      };
      pc.onconnectionstatechange = pc.oniceconnectionstatechange = () => connectionChanged(s);
      s.statsTimer = setInterval(() => void stats(s), 2000);
      publish(s); return true;
    }
    async function remoteDescription(s, description) {
      await s.pc.setRemoteDescription(description);
      while (s.candidates.length && current === s) await s.pc.addIceCandidate(s.candidates.shift());
    }
    async function receive(s, m) {
      if (current !== s || s.closed) return;
      if (m.type === 'accept' && !s.incoming) {
        s.status = 'Connecting'; publish(s); timeout(s, 35000, 'Koneksi media tidak tersambung.');
        if (!await setup(s)) return;
        await s.pc.setLocalDescription(await s.pc.createOffer());
        await send(s, 'offer', s.pc.localDescription.toJSON());
      } else if (m.type === 'offer' && s.incoming && s.pc) {
        await remoteDescription(s, m.payload);
        if (current !== s) return;
        await s.pc.setLocalDescription(await s.pc.createAnswer());
        await send(s, 'answer', s.pc.localDescription.toJSON());
      } else if (m.type === 'answer' && !s.incoming && s.pc) await remoteDescription(s, m.payload);
      else if (m.type === 'ice') {
        if (s.pc?.remoteDescription) await s.pc.addIceCandidate(m.payload);
        else if (s.candidates.length < 128) s.candidates.push(m.payload);
        else throw Error('Terlalu banyak ICE candidate.');
      }
    }
    socket.on('connect', () => { if (mounted) setReady(true); });
    socket.on('disconnect', () => {
      if (mounted) { setReady(false); setOtherTabBusy(false); }
      if (current) finish(current, 'Failed', 'Koneksi browser ke node lokal terputus.');
    });
    socket.on('call:busy', state => { if (mounted) setOtherTabBusy(Boolean(state && state.ownerId !== socket.id)); });
    socket.on('call:ended', event => {
      if (current?.callId === event.callId) finish(current, ['peer-offline', 'connection-timeout'].includes(event.reason) ? 'Failed' : 'Ended', reasons[event.reason] || event.reason);
    });
    socket.on('call:signal', m => {
      if (m.type === 'invite') {
        if (current?.callId === m.callId) return;
        // Node sudah menentukan sesi pemenang ketika dua undangan bersamaan.
        if (current) finish(current, 'Ended', 'Panggilan diganti undangan masuk.');
        create(m.peer, m.mediaType, true, m.callId); return;
      }
      const s = current;
      if (!s || s.callId !== m.callId || s.peer.id !== m.from) return;
      s.incomingQueue = s.incomingQueue.then(() => receive(s, m)).catch(e => finish(s, 'Failed', permissionMessage(e), true));
    });
    actions.current = {
      start(peer, mediaType = 'voice') {
        if (current || !socket.connected) return;
        try { checkSupport(); } catch (e) { toast.error(e.message); return; }
        const s = create(peer, mediaType, false, crypto.randomUUID());
        send(s, 'invite').catch(e => finish(s, 'Failed', e.message, true));
      },
      async accept() {
        const s = current;
        if (!s || s.status !== 'Incoming') return;
        s.status = 'Connecting'; publish(s); timeout(s, 35000, 'Izin perangkat atau koneksi media terlalu lama.');
        try { if (await setup(s)) await send(s, 'accept'); }
        catch (e) { finish(s, 'Failed', permissionMessage(e), true); }
      },
      decline() {
        const s = current; if (!s) return;
        void send(s, 'decline').catch(() => {});
        finish(s, 'Ended', 'Panggilan ditolak.');
      },
      hangup() { if (current) finish(current, 'Ended', 'Panggilan berakhir.', true); },
      mute() {
        const s = current; if (!s?.stream) return;
        s.muted = !s.muted; s.stream.getAudioTracks().forEach(t => { t.enabled = !s.muted; }); publish(s);
      },
      camera() {
        const s = current; if (!s?.stream || s.mediaType !== 'video') return;
        s.cameraOff = !s.cameraOff; s.stream.getVideoTracks().forEach(t => { t.enabled = !s.cameraOff; }); publish(s);
      },
      close() { if (!current && mounted) setCall(null); }
    };
    return () => {
      mounted = false;
      if (current) { release(current); current = null; }
      socket.disconnect(); // Node mengirim hangup kepada peer bila owner ditutup.
    };
  }, []);
  return { call, ready, otherTabBusy, active: Boolean(call && activeStates.includes(call.status)),
    start: (...args) => actions.current.start?.(...args), accept: () => actions.current.accept?.(), decline: () => actions.current.decline?.(),
    hangup: () => actions.current.hangup?.(), mute: () => actions.current.mute?.(), camera: () => actions.current.camera?.(), close: () => actions.current.close?.() };
}
