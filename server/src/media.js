import express from 'express';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, renameSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

export const MAX_MEDIA = 10 * 1024 * 1024;
export function installMedia({ app, db, dataDir, uuid }) {
  const directory = join(dataDir, 'media');
  mkdirSync(directory, { recursive: true });
  db.exec(`CREATE TABLE IF NOT EXISTS attachments (messageId TEXT PRIMARY KEY, name TEXT, internalName TEXT, mime TEXT, size INTEGER, kind TEXT, timestamp TEXT, sha256 TEXT, duration REAL);`);
  if (!db.prepare('PRAGMA table_info(attachments)').all().some(c => c.name === 'caption')) db.exec('ALTER TABLE attachments ADD COLUMN caption TEXT');
  const error = (text, status = 400) => Object.assign(Error(text), { status });
  const get = id => db.prepare('SELECT * FROM attachments WHERE messageId=?').get(id);
  const decorate = m => m ? { ...m, ...(get(m.id) ? { attachment: get(m.id) } : {}) } : m;
  const same = (a, b) => {
    if (!a.attachment && !b.attachment) return true;
    return Boolean(a.attachment && b.attachment && ['name', 'mime', 'size', 'kind', 'sha256', 'duration'].every(k => a.attachment[k] === b.attachment[k]) && (a.attachment.caption || null) === (b.attachment.caption || null));
  };
  // Hanya metadata kecil di header; isi file tetap binary.
  app.use(express.raw({ type: 'application/octet-stream', limit: MAX_MEDIA }));
  app.use((req, _res, next) => {
    if (!Buffer.isBuffer(req.body)) return next();
    try {
      req.mediaBytes = req.body;
      req.body = JSON.parse(decodeURIComponent(req.get('X-Nexa-Message') || ''));
      next();
    } catch { next(error('Metadata upload tidak valid.')); }
  });
  function prepare(req, incoming = false) {
    const m = req.body;
    if (!m?.attachment) {
      if (req.mediaBytes) throw error('Metadata attachment wajib.');
      return;
    }
    const a = m.attachment, bytes = req.mediaBytes;
    if (a.caption != null && (a.kind !== 'image' || typeof a.caption !== 'string' || a.caption.length > 500)) throw error('Caption gambar maksimal 500 karakter.');
    if (!bytes || !bytes.length || bytes.length > MAX_MEDIA) throw error('Attachment harus berisi 1 byte sampai 10 MiB.', 413);
    if (typeof a.name !== 'string' || !a.name.trim() || a.name.length > 180 || /[\\/\x00-\x1f]/.test(a.name) || a.name === '.' || a.name === '..') throw error('Nama file tidak valid.');
    if (typeof a.mime !== 'string' || !/^[a-z0-9.+-]+\/[a-z0-9.+-]+(?:;[a-z0-9= .,+-]+)?$/i.test(a.mime) || a.mime.length > 120 || !['file', 'image', 'voice'].includes(a.kind) || a.size !== bytes.length) throw error('Tipe atau ukuran attachment tidak valid.');
    if (a.kind === 'image' && !['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(a.mime)) throw error('Format preview gambar tidak didukung.');
    if (a.kind === 'voice' && (!/^audio\/(webm|ogg|mp4|mpeg|wav)(;|$)/.test(a.mime) || !Number.isFinite(a.duration) || a.duration <= 0 || a.duration > 121)) throw error('Format/durasi voice note tidak valid (maksimum 2 menit).');
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    if (incoming && a.sha256 !== sha256) throw error('Checksum attachment berbeda.');
    m.attachment = { name: a.name, mime: a.mime, size: bytes.length, kind: a.kind, sha256, duration: a.kind === 'voice' ? a.duration : null, caption: a.caption?.trim() || null };
  }
  function persist(m, bytes, insert) {
    if (!m.attachment) { insert(); return; }
    if (!uuid(m.id) || get(m.id)) throw error('UUID attachment sudah digunakan.', 409);
    const internalName = `${m.id}.bin`, path = join(directory, internalName), temporary = `${path}.tmp`;
    writeFileSync(temporary, bytes, { flag: 'wx' });
    try {
      renameSync(temporary, path);
      db.exec('BEGIN');
      try {
        const a = m.attachment;
        db.prepare('INSERT INTO attachments (messageId,name,internalName,mime,size,kind,timestamp,sha256,duration,caption) VALUES (?,?,?,?,?,?,?,?,?,?)').run(m.id, a.name, internalName, a.mime, a.size, a.kind, m.timestamp, a.sha256, a.duration, a.caption);
        insert(); db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
    } catch (e) {
      for (const file of [temporary, path]) { try { unlinkSync(file); } catch {} }
      throw e;
    }
  }
  function remove(id) {
    const a = get(id);
    if (!a) return;
    db.prepare('DELETE FROM attachments WHERE messageId=?').run(id);
    try { unlinkSync(join(directory, a.internalName)); } catch (e) { if (e.code !== 'ENOENT') console.error(e.message); }
  }
  function outgoing(m) {
    const a = get(m.id);
    if (!a) throw error('File lokal tidak ditemukan.', 404);
    return { headers: { 'Content-Type': 'application/octet-stream', 'X-Nexa-Message': encodeURIComponent(JSON.stringify(m)) }, body: readFileSync(join(directory, a.internalName)) };
  }
  app.get('/api/media/:id', (req, res, next) => {
    if (!uuid(req.params.id)) return res.status(400).json({ error: 'ID media tidak valid.' });
    const a = get(req.params.id);
    if (!a) return res.status(404).json({ error: 'Media tidak ditemukan.' });
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Content-Security-Policy', "sandbox; default-src 'none'");
    const inlineAllowed = a.kind === 'image' || a.kind === 'voice' || a.mime === 'application/pdf' || /^video\/(mp4|webm|ogg|quicktime)(;|$)/i.test(a.mime);
    if (req.query.inline === '1' && inlineAllowed) {
      res.type(a.mime);
      res.sendFile(join(directory, a.internalName), e => { if (e) next(e); });
    } else res.download(join(directory, a.internalName), a.name, e => { if (e) next(e); });
  });
  return { decorate, same, prepare, persist, outgoing, remove };
}
