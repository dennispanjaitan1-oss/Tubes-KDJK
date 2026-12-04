import { useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { toast } from 'sonner';
import { completeDescription, mediaFailure } from './webrtc.js';

const reasons = { timeout: 'Panggilan grup tidak dijawab.', cancelled: 'Panggilan grup dibatalkan.' };

// Mesh: upload tiap laptop = jumlah peserta lain x bitrate, jadi kualitas turun saat ramai.
export function videoQuality(others) {
  if (others <= 1) return { maxBitrate: 600000, scaleResolutionDownBy: 1, maxFramerate: 30 };
  if (others <= 3) return { maxBitrate: 300000, scaleResolutionDownBy: 2, maxFramerate: 24 };
  if (others <= 6) return { maxBitrate: 150000, scaleResolutionDownBy: 2, maxFramerate: 15 };
  return { maxBitrate: 80000, scaleResolutionDownBy: 4, maxFramerate: 10 };
}

async function post(path, body) {
  // Node menunggu tiap peer hingga 15 detik (paralel); browser menunggu lebih lama dari itu.
  const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) });
  const result = await response.json();
  if (!response.ok) throw Error(result.error || 'Signaling gagal.');
  return result;
}

export default function useGroupCall(groups) {
  const [call, setCall] = useState(null), [ready, setReady] = useState(false), [otherTabBusy, setOtherTabBusy] = useState(false);
  const actions = useRef({});
  useEffect(() => {
    const socket = io({ auth: { groupCalls: true } });
    let current = null, mounted = true, leaving = Promise.resolve();

    function publish(s) {
      if (!mounted || current !== s) return;
      setCall({
        groupId: s.groupId, status: s.status, localStream: s.stream || null, muted: s.muted, cameraOff: s.cameraOff,
        callerName: s.callerName,
        participants: [...s.links.values()].map(l => ({ id: l.peer.id, name: l.peer.name, stream: l.stream, state: l.pc.connectionState }))
      });
    }
    const alive = (s, link) => current === s && s.links.get(link.peer.id) === link;

    // Urutan sinyal per peserta harus terjaga (present sebelum offer).
    function send(s, link, type, payload) {
      link.outgoing = link.outgoing.then(async () => {
        if (!alive(s, link)) return;
        await post('/api/group-calls/signal', { socketId: socket.id, session: s.session, to: link.peer.id, type, target: link.session, payload });
      }).catch(e => drop(s, link, `${link.peer.name}: ${e.message}`));
    }

    function tune(s) {
      const quality = videoQuality(s.links.size);
      for (const link of s.links.values()) {
        const sender = link.pc.getSenders().find(x => x.track?.kind === 'video');
        if (!sender) continue;
        const parameters = sender.getParameters();
        if (!parameters.encodings?.length) continue; // Belum dinegosiasikan.
        Object.assign(parameters.encodings[0], quality);
        sender.setParameters(parameters).catch(() => {});
      }
    }

    function closeLink(link) {
      clearTimeout(link.timer);
      link.pc.onicecandidate = link.pc.ontrack = link.pc.onconnectionstatechange = null;
      link.pc.close();
      link.stream.getTracks().forEach(t => t.stop());
    }
    // Satu koneksi gagal tidak mengakhiri panggilan peserta lain.
    function drop(s, link, message) {
      if (!alive(s, link)) return;
      s.links.delete(link.peer.id); closeLink(link);
      if (message) toast.warning(message);
      tune(s); publish(s);
    }

    function createLink(s, peer, session) {
      const old = s.links.get(peer.id);
      if (old?.session === session) return null;
      if (old) { s.links.delete(peer.id); closeLink(old); }
      const pc = new RTCPeerConnection({ iceServers: [] });
      const link = { peer, session, pc, stream: new MediaStream(), candidates: [], outgoing: Promise.resolve(), incoming: Promise.resolve() };
      s.links.set(peer.id, link);
      s.stream.getTracks().forEach(track => pc.addTrack(track, s.stream));
      // Candidate ikut di dalam SDP (completeDescription), tidak dikirim satu per satu.
      pc.ontrack = event => { link.stream.addTrack(event.track); publish(s); };
      pc.onconnectionstatechange = () => {
        if (!alive(s, link)) return;
        clearTimeout(link.timer);
        if (pc.connectionState === 'connected') tune(s);
        else if (pc.connectionState === 'failed') return drop(s, link, `Koneksi media (ICE/UDP) dengan ${peer.name} gagal. Sinyal sampai, tetapi paket media tidak tersambung: periksa firewall browser dan Hamachi.`);
        else if (pc.connectionState === 'disconnected') link.timer = setTimeout(() => drop(s, link, `Koneksi video dengan ${peer.name} terputus.`), 10000);
        publish(s);
      };
      link.timer = setTimeout(() => drop(s, link, `Koneksi video dengan ${peer.name} tidak tersambung.`), 35000);
      publish(s); return link;
    }

    // ID lebih kecil yang membuat offer, supaya dua pihak tidak membuatnya bersamaan.
    function offerIfNeeded(s, link, selfId) {
      if (selfId >= link.peer.id) return;
      link.incoming = link.incoming.then(async () => {
        await link.pc.setLocalDescription(await link.pc.createOffer());
        const offer = await completeDescription(link.pc);
        if (alive(s, link)) send(s, link, 'offer', offer);
      }).catch(e => drop(s, link, `${link.peer.name}: ${e.message}`));
    }

    async function receive(s, link, m) {
      if (!alive(s, link)) return;
      if (m.type === 'ice') {
        if (link.pc.remoteDescription) await link.pc.addIceCandidate(m.payload);
        else if (link.candidates.length < 128) link.candidates.push(m.payload);
        return;
      }
      await link.pc.setRemoteDescription(m.payload);
      while (link.candidates.length && alive(s, link)) await link.pc.addIceCandidate(link.candidates.shift());
      if (m.type === 'offer' && alive(s, link)) {
        await link.pc.setLocalDescription(await link.pc.createAnswer());
        const answer = await completeDescription(link.pc);
        if (alive(s, link)) send(s, link, 'answer', answer);
      }
      tune(s);
    }

    function release(reason) {
      const s = current;
      if (!s) return;
      current = null;
      for (const link of s.links.values()) closeLink(link);
      s.links.clear();
      s.stream?.getTracks().forEach(t => t.stop());
      if (mounted) setCall(null);
      if (reason) toast.info(reason);
    }
    function hangup() {
      if (!current) return;
      release();
      leaving = post('/api/group-calls/leave', { socketId: socket.id }).catch(() => {});
    }

    function create(groupId, status, callerName) {
      current = { groupId, status, callerName, session: null, stream: null, links: new Map(), muted: false, cameraOff: false };
      publish(current); return current;
    }

    // ring = true untuk yang memulai; false saat menerima undangan.
    async function join(s, ring) {
      s.status = 'Connecting'; publish(s);
      try {
        if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection) throw Error('Panggilan memerlukan localhost atau HTTPS dan browser yang mendukung WebRTC.');
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: { width: { ideal: 640 }, height: { ideal: 480 } } });
        if (current !== s) { stream.getTracks().forEach(t => t.stop()); return; }
        s.stream = stream; s.session = crypto.randomUUID(); publish(s);
        await leaving;
        const result = await post('/api/group-calls/join', { socketId: socket.id, groupId: s.groupId, session: s.session, ring });
        if (current !== s) return;
        s.status = 'Joined'; publish(s);
        const skipped = result.deliveries.filter(d => !d.ok || ['busy', 'unavailable'].includes(d.result)).map(d => `${d.name} (${d.result === 'busy' ? 'sedang menelepon' : d.result === 'unavailable' ? 'browser tertutup' : 'tidak terjangkau'})`);
        if (skipped.length) toast.warning(`Tidak bisa diundang: ${skipped.join(', ')}.`);
        // Mesh: tiap pasangan peserta harus saling Connect Peer; node ini belum menyimpan alamat mereka.
        if (result.unknown.length) toast.warning(`Laptop ini belum mengenal ${result.unknown.join(', ')} sebagai peer. Lakukan Connect Peer dari laptop ini ke IP Hamachi mereka, lalu gabung ulang.`);
        const failedDelivery = result.deliveries.find(d => !d.ok && d.error);
        if (failedDelivery) toast.warning(`${failedDelivery.name}: ${failedDelivery.error}`);
      } catch (e) {
        if (current !== s) return;
        hangup();
        toast.error(mediaFailure(e).message || 'Panggilan grup gagal.');
      }
    }

    socket.on('connect', () => { if (mounted) setReady(true); });
    socket.on('disconnect', () => {
      if (mounted) { setReady(false); setOtherTabBusy(false); }
      release(current ? 'Koneksi browser ke node lokal terputus.' : null);
    });
    socket.on('group-call:busy', state => { if (mounted) setOtherTabBusy(Boolean(state && state.ownerId !== socket.id)); });
    socket.on('group-call:ended', event => {
      if (!current) return;
      if (event.session ? current.session === event.session : current.status === 'Incoming') release(reasons[event.reason]);
    });
    socket.on('group-call:signal', m => {
      let s = current;
      if (m.ringing && !s) { create(m.groupId, 'Incoming', m.peer.name); return; }
      if (!s?.session || s.groupId !== m.groupId) return;
      if (m.type === 'leave') {
        const link = s.links.get(m.from);
        if (link) drop(s, link, m.removed ? `${link.peer.name} dikeluarkan dari daftar peer.` : null);
        return;
      }
      if (m.type === 'join' || m.type === 'present') {
        const link = createLink(s, m.peer, m.session);
        if (!link) return;
        if (m.type === 'join') send(s, link, 'present');
        offerIfNeeded(s, link, m.to);
        return;
      }
      const link = s.links.get(m.from);
      if (!link || link.session !== m.session) return;
      link.incoming = link.incoming.then(() => receive(s, link, m)).catch(e => drop(s, link, `${link.peer.name}: ${e.message}`));
    });

    actions.current = {
      start(groupId) { if (!current && socket.connected) void join(create(groupId, 'Connecting'), true); },
      accept() { if (current?.status === 'Incoming') void join(current, false); },
      hangup,
      groupId: () => current?.groupId,
      // Anggota yang keluar dari grup juga diputus dari panggilan.
      prune(isMember) {
        const s = current; if (!s) return;
        for (const link of [...s.links.values()]) if (!isMember(s.groupId, link.peer.id)) drop(s, link);
      },
      mute() {
        const s = current; if (!s?.stream) return;
        s.muted = !s.muted; s.stream.getAudioTracks().forEach(t => { t.enabled = !s.muted; }); publish(s);
      },
      camera() {
        const s = current; if (!s?.stream) return;
        s.cameraOff = !s.cameraOff; s.stream.getVideoTracks().forEach(t => { t.enabled = !s.cameraOff; }); publish(s);
      }
    };
    return () => {
      mounted = false; release();
      socket.disconnect(); // Node mengirim leave kepada peserta lain bila tab ditutup.
    };
  }, []);

  // Jika node ini keluar dari grup, akhiri panggilannya; jika anggota lain keluar, putus koneksinya.
  useEffect(() => {
    const id = actions.current.groupId?.();
    if (!id) return;
    const group = groups.find(g => g.id === id);
    if (!group) return;
    if (group.left) actions.current.hangup();
    else actions.current.prune((_, peerId) => group.members.some(m => m.id === peerId && !m.left));
  }, [groups]);

  return {
    call, ready, otherTabBusy, active: Boolean(call),
    start: id => actions.current.start?.(id), accept: () => actions.current.accept?.(), hangup: () => actions.current.hangup?.(),
    mute: () => actions.current.mute?.(), camera: () => actions.current.camera?.()
  };
}
