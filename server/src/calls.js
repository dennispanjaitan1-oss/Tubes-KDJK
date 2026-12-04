// Signaling saja. Media audio/video tidak pernah melewati backend ini.
export function installCalls({ app, io, db, nodeId, peers, request, uuid, wrap, otherBusy }) {
  db.exec(`CREATE TABLE IF NOT EXISTS call_history (callId TEXT PRIMARY KEY, peerId TEXT, peerName TEXT, direction TEXT, mediaType TEXT, startedAt TEXT, connectedAt TEXT, endedAt TEXT, durationSeconds REAL, status TEXT, reason TEXT);`);
  // Jangan menghitung waktu node mati sebagai durasi panggilan.
  db.prepare("UPDATE call_history SET endedAt=?, durationSeconds=NULL, status='failed', reason='node-restarted' WHERE endedAt IS NULL").run(new Date().toISOString());
  let active = null;
  const ended = new Map();
  const terminal = new Set(['decline', 'hangup']);
  const browser = id => io.sockets.sockets.get(id)?.handshake.auth?.calls === true;
  const snapshot = () => active ? { callId: active.callId, peerId: active.peerId, mediaType: active.mediaType, ownerId: active.ownerId, phase: active.phase, connected: active.connected } : null;
  const broadcast = () => io.to('call-ui').emit('call:busy', snapshot());
  function remember(id) {
    ended.set(id, Date.now());
    for (const [key, time] of ended) if (Date.now() - time > 120000 || ended.size > 128) ended.delete(key);
  }
  async function notifyPeer(s, reason) {
    const peer = peers().find(p => p.id === s.peerId);
    if (peer) await request(peer, '/call/signal', { callId: s.callId, from: nodeId, to: peer.id, type: 'hangup', mediaType: s.mediaType, payload: { reason } }).catch(() => {});
  }
  // Kode alasan dari browser (lokal/peer) agar Call Log dan pesan error tidak hanya "gagal".
  const failures = new Set(['busy', 'unavailable', 'peer-offline', 'connection-timeout', 'failed', 'expired',
    'media-permission', 'media-unavailable', 'media-busy', 'unsupported', 'ice-failed', 'media-timeout', 'media-disconnected', 'signaling-failed']);
  function end(s, reason, notify = false, detail = null) {
    if (active !== s) return;
    const now = Date.now();
    const status = reason === 'decline' ? 'declined' : reason === 'timeout' ? 'missed'
      : failures.has(reason) ? 'failed'
      : s.connectedAt ? 'ended' : 'cancelled';
    db.prepare('UPDATE call_history SET endedAt=?, durationSeconds=?, status=?, reason=? WHERE callId=?')
      .run(new Date(now).toISOString(), s.connectedAt ? (now - s.connectedAt) / 1000 : 0, status, reason, s.callId);
    io.emit('call:history');
    clearTimeout(s.timer); active = null; remember(s.callId);
    io.to(s.ownerId).emit('call:ended', { callId: s.callId, reason, detail }); broadcast();
    if (notify) void notifyPeer(s, reason);
  }
  function deadline(s, ms) {
    clearTimeout(s.timer);
    s.timer = setTimeout(() => end(s, s.phase === 'ringing' ? 'timeout' : 'connection-timeout', true), ms);
    s.timer.unref();
  }
  function reserve(m, ownerId, direction) {
    active = { callId: m.callId, peerId: direction === 'outgoing' ? m.to : m.from, mediaType: m.mediaType, ownerId, direction, phase: 'ringing', connected: false };
    const peerName = peers().find(p => p.id === active.peerId)?.name || active.peerId;
    db.prepare('INSERT INTO call_history VALUES (?,?,?,?,?,?,NULL,NULL,0,?,NULL)').run(m.callId, active.peerId, peerName, direction, m.mediaType, new Date().toISOString(), 'ringing');
    io.emit('call:history');
    deadline(active, 45000); broadcast(); return active;
  }
  function valid(m) {
    if (!m || !uuid(m.callId) || !uuid(m.from) || !uuid(m.to) || m.from === m.to || !['voice', 'video'].includes(m.mediaType) || !['invite', 'accept', 'decline', 'offer', 'answer', 'ice', 'hangup'].includes(m.type)) return false;
    if (m.type === 'offer' || m.type === 'answer') return m.payload?.type === m.type && typeof m.payload.sdp === 'string' && m.payload.sdp.length > 0 && m.payload.sdp.length <= 32000;
    if (m.type === 'ice') {
      const p = m.payload;
      return p && typeof p.candidate === 'string' && p.candidate.length <= 2048 && (p.sdpMid == null || typeof p.sdpMid === 'string' && p.sdpMid.length <= 64) && (p.sdpMLineIndex == null || Number.isInteger(p.sdpMLineIndex) && p.sdpMLineIndex >= 0 && p.sdpMLineIndex < 32) && (p.usernameFragment == null || typeof p.usernameFragment === 'string' && p.usernameFragment.length <= 256);
    }
    return m.payload == null || typeof m.payload === 'object' && !Array.isArray(m.payload) && Object.keys(m.payload).every(k => k === 'reason') && (m.payload.reason == null || typeof m.payload.reason === 'string' && m.payload.reason.length <= 160);
  }
  function advance(s, type, local) {
    const caller = local ? s.direction === 'outgoing' : s.direction === 'incoming';
    if (terminal.has(type)) return type !== 'decline' || !caller && s.phase === 'ringing';
    if (type === 'ice') return s.phase !== 'ringing';
    const next = type === 'accept' && !caller && s.phase === 'ringing' ? 'accepted'
      : type === 'offer' && caller && s.phase === 'accepted' ? 'offered'
      : type === 'answer' && !caller && s.phase === 'offered' ? 'answered' : null;
    if (!next) return false;
    s.phase = next;
    if (type === 'accept') deadline(s, 30000);
    broadcast(); return true;
  }
  io.on('connection', socket => {
    if (socket.handshake.auth?.calls !== true) return;
    socket.join('call-ui'); socket.emit('call:busy', snapshot());
    socket.on('call:connected', ({ callId } = {}) => {
      if (active?.callId === callId && active.ownerId === socket.id && active.phase !== 'ringing') {
        if (!active.connectedAt) {
          active.connectedAt = Date.now();
          db.prepare("UPDATE call_history SET connectedAt=?, status='connected' WHERE callId=?").run(new Date(active.connectedAt).toISOString(), callId);
          io.emit('call:history');
        }
        active.connected = true; clearTimeout(active.timer); broadcast();
      }
    });
    socket.on('disconnect', () => { if (active?.ownerId === socket.id) end(active, 'browser-disconnected', true); });
  });
  app.get('/api/calls/status', (_req, res) => res.json({ active: snapshot() }));
  app.get('/api/calls/history', (_req, res) => res.json(db.prepare('SELECT * FROM call_history ORDER BY startedAt DESC, rowid DESC LIMIT 100').all()));
  app.post('/api/calls/signal', wrap(async (req, res) => {
    const b = req.body || {};
    const m = { callId: b.callId, from: nodeId, to: b.to, type: b.type, mediaType: b.mediaType, payload: b.payload };
    if (!valid(m) || !browser(b.socketId)) return res.status(400).json({ error: 'Signal atau sesi browser tidak valid.' });
    const peer = peers().find(p => p.id === m.to);
    if (!peer) return res.status(404).json({ error: 'Peer belum dikenal.' });
    let s = active;
    if (m.type === 'invite') {
      if (s || otherBusy()) return res.status(409).json({ error: 'Node sedang menerima/menjalankan panggilan lain.' });
      if (ended.has(m.callId) || db.prepare('SELECT 1 FROM call_history WHERE callId=?').get(m.callId)) return res.status(409).json({ error: 'Sesi panggilan sudah selesai.' });
      s = reserve(m, b.socketId, 'outgoing');
    } else {
      if (!s || s.callId !== m.callId || s.peerId !== m.to || s.ownerId !== b.socketId || s.mediaType !== m.mediaType) return res.status(409).json({ error: 'Panggilan tidak aktif pada tab ini.' });
      if (!advance(s, m.type, true)) return res.status(409).json({ error: 'Urutan signaling tidak valid.' });
      if (terminal.has(m.type)) end(s, m.payload?.reason || m.type);
    }
    try {
      const ack = await request(peer, '/call/signal', m);
      if (ack.ok !== true || ack.callId !== m.callId) throw Error('ACK signaling tidak valid.');
      if (ack.result !== 'delivered') end(s, ack.result || 'failed');
      // Jika dibatalkan saat HTTP invite masih berjalan, pastikan tujuan juga berhenti.
      if (m.type === 'invite' && active !== s && ack.result === 'delivered') void notifyPeer(s, 'cancelled');
      res.json(ack);
    } catch (e) {
      console.error(`Call signal ${m.type} ke ${peer.name} gagal: ${e.message}`);
      // Peer menjawab tapi menolak (status HTTP) berbeda dengan peer tak terjangkau.
      end(s, e.status ? 'signaling-failed' : 'peer-offline', true, `${peer.name}: ${e.message}`);
      res.status(502).json({ error: `Signaling gagal: ${e.message}` });
    }
  }));
  app.post('/call/signal', (req, res) => {
    const m = req.body;
    if (!valid(m) || m.to !== nodeId) return res.status(400).json({ error: 'Signal tidak valid.' });
    const peer = peers().find(p => p.id === m.from);
    if (!peer) return res.status(403).json({ error: 'Peer pengirim belum dikenal.' });
    const ack = result => res.json({ ok: true, callId: m.callId, result });
    let s = active;
    if (m.type === 'invite') {
      if (ended.has(m.callId) || !s && db.prepare('SELECT 1 FROM call_history WHERE callId=?').get(m.callId)) return ack('expired');
      if (s) return ack(s.callId === m.callId && s.peerId === m.from && s.direction === 'incoming' ? 'delivered' : 'busy');
      if (otherBusy()) return ack('busy');
      const owner = [...io.sockets.sockets.values()].find(socket => socket.handshake.auth?.calls === true);
      if (!owner) return ack('unavailable');
      s = reserve(m, owner.id, 'incoming');
    } else {
      if (!s || s.callId !== m.callId || s.peerId !== m.from || s.mediaType !== m.mediaType) {
        if (terminal.has(m.type)) { remember(m.callId); return ack('delivered'); }
        return res.status(409).json({ error: 'Sesi panggilan tidak aktif.' });
      }
      if (!advance(s, m.type, false)) return res.status(409).json({ error: 'Urutan signaling tidak valid.' });
      if (terminal.has(m.type)) { end(s, m.payload?.reason || m.type); return ack('delivered'); }
    }
    io.to(s.ownerId).emit('call:signal', { ...m, peer: { id: peer.id, name: peer.name } });
    ack('delivered');
  });
  return {
    busy: () => Boolean(active),
    removePeer(id) {
      if (active?.peerId === id) end(active, 'peer-removed', true);
    }
  };
}
