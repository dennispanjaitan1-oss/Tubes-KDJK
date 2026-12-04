import { randomUUID } from 'node:crypto';

// Semua data lokal. Tidak ada host grup, discovery, atau sinkronisasi offline.
export function installGroups({ app, db, io, nodeId, name, getName, peers, request, uuid, wrap, media, changes }) {
  const MAX_TTL = 8;
  db.exec(`CREATE TABLE IF NOT EXISTS chat_groups (id TEXT PRIMARY KEY, name TEXT, creator TEXT, createdAt TEXT);
    CREATE TABLE IF NOT EXISTS group_members (groupId TEXT, id TEXT, name TEXT, PRIMARY KEY(groupId,id));
    CREATE TABLE IF NOT EXISTS group_messages (id TEXT PRIMARY KEY, groupId TEXT, "from" TEXT, content TEXT, timestamp TEXT, ttl INTEGER, status TEXT, deliveries TEXT);
    CREATE TABLE IF NOT EXISTS group_leaves (id TEXT UNIQUE, groupId TEXT, nodeId TEXT, PRIMARY KEY(groupId,nodeId));`);
  if (!db.prepare('PRAGMA table_info(group_messages)').all().some(c => c.name === 'replyTo')) {
    db.exec('ALTER TABLE group_messages ADD COLUMN replyTo TEXT');
  }
  const currentName = () => (typeof getName === 'function' ? getName() : name);
  const parseReply = raw => {
    if (!raw) return null;
    if (typeof raw === 'string') { try { return JSON.parse(raw); } catch { return null; } }
    return raw;
  };
  const validReply = r => {
    if (r == null) return null;
    if (typeof r !== 'object' || !uuid(r.id) || typeof r.senderName !== 'string' || typeof r.preview !== 'string') return false;
    return { id: r.id, senderName: r.senderName.slice(0, 80), preview: r.preview.slice(0, 140) };
  };
  const stats = { forwarded: 0, duplicates: 0, log: [] };
  const validTTL = ttl => Number.isInteger(ttl) && ttl >= 0 && ttl <= MAX_TTL;
  const group = id => {
    const g = db.prepare('SELECT * FROM chat_groups WHERE id=?').get(id);
    if (!g) return null;
    g.members = db.prepare('SELECT m.*, EXISTS(SELECT 1 FROM group_leaves l WHERE l.groupId=m.groupId AND l.nodeId=m.id) AS left FROM group_members m WHERE groupId=? ORDER BY id').all(id);
    g.left = Boolean(g.members.find(m => m.id === nodeId)?.left);
    return g;
  };
  const allGroups = () => db.prepare('SELECT id FROM chat_groups ORDER BY createdAt').all().map(g => group(g.id));
  const member = (g, id) => g?.members.some(m => m.id === id && !m.left);
  const known = id => peers().some(p => p.id === id);
  const message = id => {
    const m = db.prepare('SELECT * FROM group_messages WHERE id=?').get(id);
    return m ? media.decorate({ ...m, deliveries: JSON.parse(m.deliveries), replyTo: parseReply(m.replyTo) }) : null;
  };
  const sending = new Set();
  const emitGroups = () => io.emit('groups', allGroups());
  function log(text) {
    stats.log.push({ timestamp: new Date().toISOString(), text });
    stats.log = stats.log.slice(-20);
    io.emit('group:stats', { ...stats, groups: allGroups().filter(g => !g.left).length });
    console.log(`[group] ${text}`);
  }
  function saveGroup(g) {
    db.exec('BEGIN');
    try {
      db.prepare('INSERT INTO chat_groups VALUES (?,?,?,?)').run(g.id, g.name, g.creator, g.createdAt);
      for (const m of g.members) db.prepare('INSERT INTO group_members VALUES (?,?,?)').run(g.id, m.id, m.name);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    emitGroups();
  }
  async function deliver(targets, path, payload) {
    return Promise.all(targets.map(async p => {
      try {
        const ack = await request(p, path, payload);
        if (ack.ok !== true || ack.id !== payload.id) throw Error('ACK tidak valid.');
        return { peerId: p.id, name: p.name, ok: true };
      } catch (e) { return { peerId: p.id, name: p.name, ok: false, error: e.message }; }
    }));
  }
  const targets = (g, via, original) => peers().filter(p => member(g, p.id) && p.id !== via && p.id !== original);
  async function forward(m, via, originating = false) {
    const g = group(m.groupId);
    if (!member(g, nodeId) || m.ttl === 0) return [];
    const destinations = targets(g, via, m.from);
    const deliveries = await deliver(destinations, '/group/message', { ...m, via: nodeId, ttl: m.ttl - 1 });
    if (!originating) stats.forwarded += deliveries.filter(d => d.ok).length;
    for (const d of deliveries) log(`${m.id}: ${nodeId.slice(0, 8)} → ${d.name}, TTL ${m.ttl - 1}, ${d.ok ? 'ACK' : 'gagal'}`);
    const status = originating ? (deliveries.length && deliveries.every(d => d.ok) ? 'direct-acked' : deliveries.some(d => d.ok) ? 'partial' : 'failed') : 'received';
    db.prepare('UPDATE group_messages SET status=?, deliveries=? WHERE id=?').run(status, JSON.stringify(deliveries), m.id);
    if (!changes().hidden(m.id)) io.emit('group:message', message(m.id));
    return deliveries;
  }
  app.get('/api/groups', (_req, res) => res.json(allGroups()));
  app.get('/api/groups/stats', (_req, res) => res.json({ ...stats, groups: allGroups().filter(g => !g.left).length }));
  app.post('/api/groups', wrap(async (req, res) => {
    const { name: title, memberIds } = req.body || {};
    if (typeof title !== 'string' || !title.trim() || title.trim().length > 80 || !Array.isArray(memberIds) || memberIds.length < 1 || memberIds.length > 31 || memberIds.some(id => !uuid(id) || id === nodeId || !known(id)) || new Set(memberIds).size !== memberIds.length) return res.status(400).json({ error: 'Nama grup 1–80 karakter; pilih 1–31 peer yang dikenal.' });
    const selected = peers().filter(p => memberIds.includes(p.id));
    const g = { id: randomUUID(), name: title.trim(), creator: nodeId, createdAt: new Date().toISOString(), members: [{ id: nodeId, name: currentName() }, ...selected.map(p => ({ id: p.id, name: p.name }))] };
    saveGroup(g);
    const deliveries = await deliver(selected, '/group/hello', { ...g, via: nodeId });
    res.status(201).json({ group: group(g.id), deliveries });
  }));
  app.post('/api/groups/:id/resend-hello', wrap(async (req, res) => {
    const g = group(req.params.id);
    if (!g) return res.status(404).json({ error: 'Grup tidak ditemukan.' });
    if (g.creator !== nodeId) return res.status(403).json({ error: 'Hanya pembuat grup yang dapat mengirim ulang metadata grup.' });
    const activeIds = new Set(g.members.filter(m => !m.left && m.id !== nodeId).map(m => m.id));
    const destinations = peers().filter(p => activeIds.has(p.id));
    const payload = { id: g.id, name: g.name, creator: g.creator, createdAt: g.createdAt, members: g.members.map(m => ({ id: m.id, name: m.name })), via: nodeId };
    const deliveries = await deliver(destinations, '/group/hello', payload);
    for (const id of activeIds) if (!destinations.some(p => p.id === id)) deliveries.push({ peerId: id, name: g.members.find(m => m.id === id).name, ok: false, error: 'Peer belum dikenal; lakukan Connect Peer terlebih dahulu.' });
    res.json({ group: g, deliveries });
  }));
  app.post('/group/hello', (req, res) => {
    const g = req.body;
    if (!g || !uuid(g.id) || !uuid(g.creator) || g.via !== g.creator || !known(g.via) || typeof g.name !== 'string' || !g.name.trim() || g.name.length > 80 || typeof g.createdAt !== 'string' || !Number.isFinite(Date.parse(g.createdAt)) || !Array.isArray(g.members) || g.members.length < 2 || g.members.length > 32 || g.members.some(m => !m || !uuid(m.id) || typeof m.name !== 'string' || m.name.length > 80) || new Set(g.members.map(m => m.id)).size !== g.members.length || !g.members.some(m => m.id === nodeId) || !g.members.some(m => m.id === g.creator)) return res.status(400).json({ error: 'Definisi grup tidak valid.' });
    const old = group(g.id);
    const roster = members => JSON.stringify(members.map(m => ({ id: m.id, name: m.name })).sort((a, b) => a.id.localeCompare(b.id)));
    if (old && (old.creator !== g.creator || old.name !== g.name || old.createdAt !== g.createdAt || roster(old.members) !== roster(g.members))) return res.status(409).json({ error: 'UUID grup memiliki definisi berbeda.' });
    if (!old) saveGroup(g);
    res.json({ ok: true, id: g.id });
  });
  app.get('/api/groups/:id/messages', (req, res) => {
    if (!group(req.params.id)) return res.status(404).json({ error: 'Grup tidak ditemukan.' });
    res.json(db.prepare('SELECT id FROM group_messages WHERE groupId=? AND id NOT IN (SELECT id FROM hidden_messages) ORDER BY timestamp,rowid').all(req.params.id).map(m => message(m.id)));
  });
  function insert(m, status, bytes) {
    const replyJson = m.replyTo ? JSON.stringify(m.replyTo) : null;
    media.persist(m, bytes, () => db.prepare('INSERT INTO group_messages (id, groupId, "from", content, timestamp, ttl, status, deliveries, replyTo) VALUES (?,?,?,?,?,?,?,?,?)').run(m.id, m.groupId, m.from, m.content, m.timestamp, m.ttl, status, '[]', replyJson));
    changes().apply(m.id, m.from, m.groupId);
    io.emit('group:message', message(m.id));
  }
  app.post('/api/groups/:id/messages', wrap(async (req, res) => {
    media.prepare(req);
    const g = group(req.params.id);
    if (!member(g, nodeId)) return res.status(403).json({ error: 'Bukan anggota aktif grup.' });
    const content = req.body?.content;
    const replyTo = validReply(req.body?.replyTo);
    if (replyTo === false) return res.status(400).json({ error: 'Format reply tidak valid.' });
    if (typeof content !== 'string' || !content.trim() || content.length > 4000) return res.status(400).json({ error: 'Pesan harus 1–4000 karakter.' });
    const m = { id: randomUUID(), groupId: g.id, from: nodeId, content, timestamp: new Date().toISOString(), ttl: MAX_TTL, attachment: req.body.attachment, ...(replyTo ? { replyTo } : {}) };
    insert(m, 'pending', req.mediaBytes);
    sending.add(m.id);
    try { await forward(m, null, true); } finally { sending.delete(m.id); }
    res.json(message(m.id));
  }));
  app.post('/group/message', (req, res) => {
    media.prepare(req, true);
    const m = req.body;
    const replyTo = validReply(m?.replyTo);
    if (!m || !uuid(m.id) || !uuid(m.groupId) || !uuid(m.from) || !uuid(m.via) || !validTTL(m.ttl) || replyTo === false || typeof m.content !== 'string' || !m.content.trim() || m.content.length > 4000 || typeof m.timestamp !== 'string' || !Number.isFinite(Date.parse(m.timestamp))) return res.status(400).json({ error: 'Pesan grup tidak valid.' });
    const g = group(m.groupId);
    if (!member(g, nodeId) || !member(g, m.from) || !member(g, m.via) || !known(m.via)) return res.status(403).json({ error: 'Grup/anggota/peer pengirim tidak dikenal atau sudah keluar.' });
    const old = message(m.id);
    if (old && (!['groupId', 'from', 'timestamp'].every(k => old[k] === m[k]) || !changes().touched(old) && (old.content !== m.content || !media.same(old, m)))) return res.status(409).json({ error: 'UUID pesan memiliki isi berbeda.' });
    if (old) { stats.duplicates++; log(`${m.id}: duplikat diabaikan`); return res.json({ ok: true, id: m.id, duplicate: true }); }
    insert({ ...m, ...(replyTo ? { replyTo } : {}) }, 'received', req.mediaBytes);
    // ACK setelah simpan, sebelum forward: siklus A-B-C tidak saling menunggu.
    res.json({ ok: true, id: m.id, duplicate: false });
    forward(m, m.via).catch(e => log(`${m.id}: forwarding gagal (${e.message})`));
  });
  async function forwardLeave(event, via) {
    if (event.ttl === 0) return [];
    return deliver(targets(group(event.groupId), via, event.nodeId), '/group/leave', { ...event, via: nodeId, ttl: event.ttl - 1 });
  }
  function saveLeave(event) {
    db.prepare('INSERT INTO group_leaves VALUES (?,?,?)').run(event.id, event.groupId, event.nodeId);
    emitGroups();
  }
  app.post('/api/groups/:id/leave', wrap(async (req, res) => {
    const g = group(req.params.id);
    if (!member(g, nodeId)) return res.status(403).json({ error: 'Bukan anggota aktif grup.' });
    const event = { id: randomUUID(), groupId: g.id, nodeId, ttl: MAX_TTL };
    saveLeave(event);
    res.json({ group: group(g.id), deliveries: await forwardLeave(event, null) });
  }));
  app.post('/group/leave', (req, res) => {
    const e = req.body;
    if (!e || !uuid(e.id) || !uuid(e.groupId) || !uuid(e.nodeId) || !uuid(e.via) || !validTTL(e.ttl)) return res.status(400).json({ error: 'Leave tidak valid.' });
    const g = group(e.groupId);
    if (!g || !g.members.some(m => m.id === e.nodeId) || !g.members.some(m => m.id === e.via) || !known(e.via)) return res.status(403).json({ error: 'Anggota tidak dikenal.' });
    const old = db.prepare('SELECT * FROM group_leaves WHERE id=? OR (groupId=? AND nodeId=?)').get(e.id, e.groupId, e.nodeId);
    if (old && (old.groupId !== e.groupId || old.nodeId !== e.nodeId)) return res.status(409).json({ error: 'UUID leave berbeda.' });
    if (!old) saveLeave(e);
    res.json({ ok: true, id: e.id });
    if (!old) forwardLeave(e, e.via).catch(error => log(`Leave gagal: ${error.message}`));
  });
  return { group, member, message, targets, sending };
}
