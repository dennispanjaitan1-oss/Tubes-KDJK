// Edit dan hapus pesan. Setiap perubahan punya nomor versi; versi terbesar yang menang.
// Perubahan yang belum sampai ke peer disimpan di change_outbox dan dikirim ulang lewat heartbeat.
export function installMessageChanges({ app, db, io, nodeId, peers, request, uuid, wrap, media, getMessage, isSending, groups }) {
  const MAX_TTL = 8;
  db.exec(`CREATE TABLE IF NOT EXISTS message_changes (id TEXT, author TEXT, groupId TEXT, version INTEGER, content TEXT, deleted INTEGER, at TEXT, PRIMARY KEY(id, author, groupId));
    CREATE TABLE IF NOT EXISTS change_outbox (id TEXT, author TEXT, groupId TEXT, peerId TEXT, PRIMARY KEY(id, author, groupId, peerId));
    CREATE TABLE IF NOT EXISTS hidden_messages (id TEXT PRIMARY KEY);`);
  for (const table of ['messages', 'group_messages']) {
    const columns = db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
    for (const column of ['editedAt', 'deletedAt']) if (!columns.includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} TEXT`);
  }
  // groupId kosong berarti chat pribadi.
  const tableOf = groupId => groupId ? 'group_messages' : 'messages';
  const read = (id, groupId) => groupId ? groups.message(id) : getMessage(id);
  const find = id => getMessage(id) || groups.message(id);
  const hidden = id => Boolean(db.prepare('SELECT 1 FROM hidden_messages WHERE id=?').get(id));
  const stored = (id, author, groupId) => db.prepare('SELECT * FROM message_changes WHERE id=? AND author=? AND groupId=?').get(id, author, groupId);
  const touched = m => hidden(m.id) || Boolean(stored(m.id, m.from, m.groupId || ''));

  function emit(id, groupId) {
    const m = read(id, groupId);
    if (m) io.emit('message:changed', { id, conversation: groupId ? `group:${groupId}` : m.from === nodeId ? m.to : m.from, message: hidden(id) ? null : m });
  }
  function updateQuotes(id, groupId, preview) {
    db.prepare(`UPDATE ${tableOf(groupId)} SET replyTo=json_set(replyTo,'$.preview',?) WHERE replyTo IS NOT NULL AND json_extract(replyTo,'$.id')=?`).run(preview, id);
  }
  // Menerapkan perubahan tersimpan ke pesan; dipanggil juga saat pesan datang setelah perubahannya.
  function apply(id, author, groupId = '') {
    const change = stored(id, author, groupId), m = read(id, groupId);
    if (!change || !m || m.from !== author || hidden(id)) return;
    if (change.deleted) {
      media.remove(id);
      db.prepare(`UPDATE ${tableOf(groupId)} SET content='', replyTo=NULL, deletedAt=? WHERE id=?`).run(change.at, id);
      updateQuotes(id, groupId, 'Pesan dihapus');
    } else if (!m.attachment) {
      db.prepare(`UPDATE ${tableOf(groupId)} SET content=?, editedAt=? WHERE id=?`).run(change.content, change.at, id);
      updateQuotes(id, groupId, change.content.slice(0, 140));
    }
    emit(id, groupId);
  }
  function save(c) {
    const old = stored(c.id, c.author, c.groupId);
    if (old && (old.deleted || old.version >= c.version)) return false;
    db.prepare('INSERT OR REPLACE INTO message_changes VALUES (?,?,?,?,?,?,?)').run(c.id, c.author, c.groupId, c.version, c.deleted ? '' : c.content, c.deleted ? 1 : 0, c.at);
    apply(c.id, c.author, c.groupId);
    return true;
  }
  function queue(c, peerIds) {
    for (const peerId of peerIds) db.prepare('INSERT OR IGNORE INTO change_outbox VALUES (?,?,?,?)').run(c.id, c.author, c.groupId, peerId);
  }
  const drop = row => db.prepare('DELETE FROM change_outbox WHERE id=? AND author=? AND groupId=? AND peerId=?').run(row.id, row.author, row.groupId, row.peerId);
  async function sendRow(row, ttl = MAX_TTL - 1) {
    const peer = peers().find(p => p.id === row.peerId), c = stored(row.id, row.author, row.groupId);
    if (!c) { drop(row); return false; }
    if (!peer) return false;
    if (c.groupId) {
      const g = groups.group(c.groupId);
      if (!groups.member(g, nodeId) || !groups.member(g, peer.id)) { drop(row); return false; }
    }
    try {
      const ack = await request(peer, '/message/change', { id: c.id, from: c.author, groupId: c.groupId, via: nodeId, ttl, version: c.version, content: c.content, deleted: Boolean(c.deleted), at: c.at });
      if (ack.ok !== true || ack.id !== c.id) throw Error('ACK tidak valid.');
      // Bila versi baru dibuat selama pengiriman, biarkan tetap di antrean.
      if (stored(c.id, c.author, c.groupId).version === c.version) drop(row);
      return true;
    } catch (e) {
      if (e.status >= 400 && e.status < 500) drop(row); // Ditolak permanen oleh peer.
      return false;
    }
  }
  const flushing = new Set();
  async function flush(peerId, messageId = null) {
    const key = `${peerId}:${messageId}`;
    if (flushing.has(key)) return;
    flushing.add(key);
    try {
      for (const row of db.prepare('SELECT * FROM change_outbox WHERE peerId=?').all(peerId)) {
        if (!messageId || row.id === messageId) await sendRow(row);
      }
    } finally { flushing.delete(key); }
  }
  const groupTargets = (c, via) => groups.targets(groups.group(c.groupId), via, c.author);

  // Perubahan dari pengguna node ini.
  async function change(m, content, deleted, res) {
    const groupId = m.groupId || '';
    if (groupId && !groups.member(groups.group(groupId), nodeId)) return res.status(403).json({ error: 'Anda sudah keluar dari grup ini.' });
    const c = { id: m.id, author: nodeId, groupId, version: (stored(m.id, nodeId, groupId)?.version || 0) + 1, content, deleted, at: new Date().toISOString() };
    const targets = groupId ? groupTargets(c, null) : [{ id: m.to }];
    queue(c, targets.map(p => p.id)); // Antre dulu agar tidak hilang bila node berhenti.
    save(c);
    const undelivered = [];
    await Promise.all(targets.map(async p => {
      if (!await sendRow({ id: c.id, author: nodeId, groupId, peerId: p.id })) undelivered.push(peers().find(x => x.id === p.id)?.name || 'peer');
    }));
    res.json({ message: read(m.id, groupId), undelivered });
  }
  function load(req, res) {
    const m = uuid(req.params.id) ? find(req.params.id) : null;
    if (!m || hidden(m.id)) { res.status(404).json({ error: 'Pesan tidak ditemukan.' }); return null; }
    if (isSending(m.id)) { res.status(409).json({ error: 'Pesan masih dikirim; coba lagi sebentar.' }); return null; }
    return m;
  }
  app.post('/api/messages/:id/edit', wrap(async (req, res) => {
    const m = load(req, res);
    if (!m) return;
    const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
    if (!content || content.length > 4000) return res.status(400).json({ error: 'Pesan harus 1–4000 karakter.' });
    if (m.from !== nodeId) return res.status(403).json({ error: 'Hanya pesan sendiri yang dapat diedit.' });
    if (m.deletedAt || m.attachment) return res.status(409).json({ error: 'Pesan ini tidak dapat diedit.' });
    if (content === m.content) return res.json({ message: m, undelivered: [] });
    await change(m, content, false, res);
  }));
  app.post('/api/messages/:id/delete', wrap(async (req, res) => {
    const m = load(req, res);
    if (!m) return;
    if (req.body?.scope === 'me') {
      const groupId = m.groupId || '';
      media.remove(m.id);
      db.prepare(`UPDATE ${tableOf(groupId)} SET content='' WHERE id=?`).run(m.id);
      db.prepare('INSERT OR IGNORE INTO hidden_messages VALUES (?)').run(m.id);
      emit(m.id, groupId);
      return res.json({ message: null, undelivered: [] });
    }
    if (req.body?.scope !== 'all') return res.status(400).json({ error: 'Pilihan hapus tidak valid.' });
    if (m.from !== nodeId) return res.status(403).json({ error: 'Hanya pesan sendiri yang dapat dihapus untuk semua orang.' });
    if (m.deletedAt) return res.status(409).json({ error: 'Pesan sudah dihapus.' });
    await change(m, '', true, res);
  }));

  // Node -> node.
  app.post('/message/change', (req, res) => {
    const b = req.body;
    const validIds = b && uuid(b.id) && uuid(b.from) && b.from !== nodeId && uuid(b.via) && (b.groupId === '' || uuid(b.groupId));
    const validNumbers = b && Number.isInteger(b.ttl) && b.ttl >= 0 && b.ttl <= MAX_TTL && Number.isSafeInteger(b.version) && b.version > 0;
    const validContent = b && typeof b.deleted === 'boolean' && typeof b.content === 'string' && b.content.length <= 4000 && (b.deleted || b.content.trim());
    if (!validIds || !validNumbers || !validContent || typeof b.at !== 'string' || b.at.length > 40 || !Number.isFinite(Date.parse(b.at))) return res.status(400).json({ error: 'Perubahan pesan tidak valid.' });
    if (!peers().some(p => p.id === b.via)) return res.status(403).json({ error: 'Peer pengirim belum dikenal.' });
    if (b.groupId) {
      const g = groups.group(b.groupId);
      if (!groups.member(g, nodeId) || !groups.member(g, b.via) || !g.members.some(x => x.id === b.from)) return res.status(403).json({ error: 'Bukan anggota grup.' });
    } else if (b.via !== b.from) return res.status(403).json({ error: 'Perubahan harus dari pengirim pesan.' });
    const existing = find(b.id);
    if (existing && (existing.from !== b.from || (existing.groupId || '') !== b.groupId)) return res.status(403).json({ error: 'Hanya pengirim yang dapat mengubah pesan.' });
    const c = { id: b.id, author: b.from, groupId: b.groupId, version: b.version, content: b.content, deleted: b.deleted, at: b.at };
    const fresh = save(c);
    res.json({ ok: true, id: b.id, duplicate: !fresh });
    if (!fresh || !c.groupId || b.ttl === 0) return;
    const targets = groupTargets(c, b.via);
    queue(c, targets.map(p => p.id));
    for (const p of targets) void sendRow({ id: c.id, author: c.author, groupId: c.groupId, peerId: p.id }, b.ttl - 1);
  });
  return { apply, touched, hidden, flush };
}
