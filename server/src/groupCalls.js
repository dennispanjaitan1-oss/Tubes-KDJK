// Signaling panggilan video grup (mesh). Media tidak pernah melewati backend ini.
// Satu grup = satu ruang. Setiap kali bergabung, browser membuat `session` baru
// sehingga sinyal basi dari sesi sebelumnya otomatis diabaikan.
import { randomUUID } from 'node:crypto';

export function installGroupCalls({ app, io, db, nodeId, peers, request, uuid, wrap, otherBusy }) {
  const RING_MS = 45000;
  let room = null; // { groupId, session, ownerId, phase: 'ringing'|'joined', callers:Set, timer }

  const isMember = (groupId, id) => Boolean(db.prepare('SELECT 1 FROM group_members m WHERE m.groupId=? AND m.id=? AND NOT EXISTS (SELECT 1 FROM group_leaves l WHERE l.groupId=m.groupId AND l.nodeId=m.id)').get(groupId, id));
  const memberPeers = groupId => peers().filter(p => isMember(groupId, p.id));
  const isUi = id => io.sockets.sockets.get(id)?.handshake.auth?.groupCalls === true;
  const snapshot = () => room ? { groupId: room.groupId, ownerId: room.ownerId, phase: room.phase } : null;
  const broadcast = () => io.to('group-call-ui').emit('group-call:busy', snapshot());
  const message = (to, groupId, session, type, extra = {}) => ({ groupId, from: nodeId, to, session, type, ...extra });

  function valid(m) {
    if (!m || !uuid(m.groupId) || !uuid(m.from) || !uuid(m.to) || m.from === m.to || !uuid(m.session)) return false;
    if (m.type === 'join') return typeof m.ring === 'boolean';
    if (m.type === 'leave') return true;
    // Selain join/leave, sinyal ditujukan ke sesi penerima tertentu.
    if (!uuid(m.target)) return false;
    if (m.type === 'present') return true;
    const p = m.payload;
    if (m.type === 'offer' || m.type === 'answer') return p?.type === m.type && typeof p.sdp === 'string' && p.sdp.length > 0 && p.sdp.length <= 32000;
    if (m.type === 'ice') return Boolean(p) && typeof p.candidate === 'string' && p.candidate.length <= 2048 && (p.sdpMid == null || typeof p.sdpMid === 'string' && p.sdpMid.length <= 64) && (p.sdpMLineIndex == null || Number.isInteger(p.sdpMLineIndex) && p.sdpMLineIndex >= 0 && p.sdpMLineIndex < 32) && (p.usernameFragment == null || typeof p.usernameFragment === 'string' && p.usernameFragment.length <= 256);
    return false;
  }

  async function send(peer, m) {
    try {
      const ack = await request(peer, '/group-call/signal', m);
      if (ack.ok !== true) throw Error('ACK signaling tidak valid.');
      return { peerId: peer.id, name: peer.name, ok: true, result: ack.result };
    } catch (e) {
      console.error(`Group call signal ${m.type} ke ${peer.name} gagal: ${e.message}`);
      return { peerId: peer.id, name: peer.name, ok: false, result: 'offline', error: e.message };
    }
  }

  // Riwayat grup memakai tabel call_history (dibuat di calls.js) dengan peerId "group:<id>".
  function record(groupId, direction) {
    const historyId = randomUUID();
    const name = db.prepare('SELECT name FROM chat_groups WHERE id=?').get(groupId)?.name || 'Grup';
    db.prepare('INSERT INTO call_history VALUES (?,?,?,?,?,?,NULL,NULL,0,?,NULL)').run(historyId, `group:${groupId}`, name, direction, 'video', new Date().toISOString(), 'ringing');
    io.emit('call:history');
    return historyId;
  }

  // Dianggap tersambung saat ada pertukaran answer WebRTC dengan peserta lain.
  function markConnected() {
    if (room.connectedAt) return;
    room.connectedAt = Date.now();
    db.prepare("UPDATE call_history SET connectedAt=?, status='connected' WHERE callId=?").run(new Date(room.connectedAt).toISOString(), room.historyId);
    io.emit('call:history');
  }

  function close(reason) {
    const s = room;
    if (!s) return;
    room = null; clearTimeout(s.timer);
    const now = Date.now();
    const status = s.connectedAt ? 'ended' : reason === 'timeout' ? 'missed' : reason === 'decline' ? 'declined' : 'cancelled';
    db.prepare('UPDATE call_history SET endedAt=?, durationSeconds=?, status=?, reason=? WHERE callId=?')
      .run(new Date(now).toISOString(), s.connectedAt ? (now - s.connectedAt) / 1000 : 0, status, reason, s.historyId);
    io.emit('call:history');
    io.to(s.ownerId).emit('group-call:ended', { groupId: s.groupId, session: s.session, reason });
    broadcast();
  }

  function leave(reason = 'hangup') {
    const s = room;
    if (!s) return;
    close(reason);
    if (s.phase === 'joined') void Promise.all(memberPeers(s.groupId).map(p => send(p, message(p.id, s.groupId, s.session, 'leave'))));
  }

  io.on('connection', socket => {
    if (socket.handshake.auth?.groupCalls !== true) return;
    socket.join('group-call-ui'); socket.emit('group-call:busy', snapshot());
    socket.on('disconnect', () => { if (room?.ownerId === socket.id) leave('browser-disconnected'); });
  });

  // Browser -> node sendiri: mulai, terima, atau gabung kembali.
  app.post('/api/group-calls/join', wrap(async (req, res) => {
    const { socketId, groupId, session, ring } = req.body || {};
    if (!uuid(groupId) || !uuid(session) || typeof ring !== 'boolean' || !isUi(socketId)) return res.status(400).json({ error: 'Permintaan panggilan grup tidak valid.' });
    if (!isMember(groupId, nodeId)) return res.status(403).json({ error: 'Bukan anggota aktif grup.' });
    const accepting = room?.phase === 'ringing' && room.groupId === groupId && room.ownerId === socketId;
    if (otherBusy() || room && !accepting) return res.status(409).json({ error: 'Node sedang menerima/menjalankan panggilan lain.' });
    clearTimeout(room?.timer);
    room = { groupId, session, ownerId: socketId, phase: 'joined', historyId: accepting ? room.historyId : record(groupId, 'outgoing') };
    broadcast();
    const targets = memberPeers(groupId);
    const deliveries = await Promise.all(targets.map(p => send(p, message(p.id, groupId, session, 'join', { ring }))));
    // Anggota grup yang belum di-Connect Peer tidak bisa ikut mesh.
    const unknown = db.prepare('SELECT m.id, m.name FROM group_members m WHERE m.groupId=? AND m.id<>? ORDER BY m.name').all(groupId, nodeId)
      .filter(m => isMember(groupId, m.id) && !targets.some(p => p.id === m.id)).map(m => m.name);
    res.json({ deliveries, unknown });
  }));

  app.post('/api/group-calls/signal', wrap(async (req, res) => {
    const { socketId, session, to, type, target, payload } = req.body || {};
    if (!room || room.phase !== 'joined' || room.ownerId !== socketId || room.session !== session) return res.status(409).json({ error: 'Panggilan grup tidak aktif pada tab ini.' });
    const m = message(to, room.groupId, session, type, { target, payload });
    if (!['present', 'offer', 'answer', 'ice'].includes(type) || !valid(m)) return res.status(400).json({ error: 'Signal tidak valid.' });
    const peer = memberPeers(room.groupId).find(p => p.id === to);
    if (!peer) return res.status(404).json({ error: 'Peer bukan anggota yang dikenal.' });
    const result = await send(peer, m);
    if (!result.ok) return res.status(502).json({ error: `Signaling gagal: ${result.error}` });
    if (type === 'answer' && result.result === 'delivered' && room?.session === session) markConnected();
    res.json(result);
  }));

  // Keluar dari panggilan, atau menolak undangan yang sedang berdering.
  app.post('/api/group-calls/leave', (req, res) => {
    if (room && room.ownerId === req.body?.socketId) leave(room.phase === 'ringing' ? 'decline' : 'hangup');
    res.json({ ok: true });
  });

  // Node -> node.
  app.post('/group-call/signal', (req, res) => {
    const m = req.body;
    if (!valid(m) || m.to !== nodeId) return res.status(400).json({ error: 'Signal tidak valid.' });
    const peer = peers().find(p => p.id === m.from);
    if (!peer) return res.status(403).json({ error: 'Peer pengirim belum dikenal.' });
    const ack = result => res.json({ ok: true, result });
    const forward = (extra = {}) => io.to(room.ownerId).emit('group-call:signal', { ...m, ...extra, peer: { id: peer.id, name: peer.name } });
    const sameRoom = room?.groupId === m.groupId;
    if (m.type === 'leave') {
      if (!sameRoom) return ack('ignored');
      if (room.phase === 'joined') forward();
      else { room.callers.delete(m.from); if (!room.callers.size) close('cancelled'); }
      return ack('delivered');
    }
    if (!isMember(m.groupId, nodeId) || !isMember(m.groupId, m.from)) return res.status(403).json({ error: 'Bukan anggota aktif grup.' });
    if (m.type === 'join') {
      if (sameRoom) {
        if (room.phase === 'joined') { forward(); return ack('delivered'); }
        room.callers.add(m.from); return ack('ringing');
      }
      if (room || otherBusy()) return ack('busy');
      if (!m.ring) return ack('ignored');
      const owner = [...io.sockets.sockets.values()].find(socket => socket.handshake.auth?.groupCalls === true);
      if (!owner) return ack('unavailable');
      room = { groupId: m.groupId, session: null, ownerId: owner.id, phase: 'ringing', callers: new Set([m.from]), historyId: record(m.groupId, 'incoming') };
      room.timer = setTimeout(() => close('timeout'), RING_MS); room.timer.unref();
      forward({ ringing: true }); broadcast(); return ack('ringing');
    }
    if (!sameRoom || room.phase !== 'joined' || m.target !== room.session) return ack('ignored');
    if (m.type === 'answer') markConnected();
    forward(); ack('delivered');
  });

  return {
    busy: () => Boolean(room),
    removePeer(id) {
      if (!room) return;
      if (room.phase === 'ringing') { if (room.callers.delete(id) && !room.callers.size) close('cancelled'); }
      else io.to(room.ownerId).emit('group-call:signal', { type: 'leave', from: id, groupId: room.groupId, removed: true });
    }
  };
}
