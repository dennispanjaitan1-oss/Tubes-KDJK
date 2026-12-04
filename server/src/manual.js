import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { createServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { randomUUID } from 'node:crypto';
import { isIP, connect as connectSocket } from 'node:net';
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { Server } from 'socket.io';
import { installGroups } from './groups.js';
import { installMedia } from './media.js';
import { installMessageChanges } from './messageChanges.js';
import { installCalls } from './calls.js';
import { installGroupCalls } from './groupCalls.js';

const port = Number(process.env.NODE_PORT || 3000);
const host = process.env.NODE_HOST || '0.0.0.0';
const advertised = process.env.NODE_ADDRESS || '';
const validPort = p => Number.isInteger(p) && p > 0 && p <= 65535;
if (!validPort(port) || (advertised && isIP(advertised) !== 4)) throw Error('NODE_PORT / NODE_ADDRESS tidak valid (gunakan IPv4).');
const httpsEnabled = /^(true|1)$/i.test(process.env.NODE_HTTPS_ENABLED || 'false');
const httpsPort = Number(process.env.NODE_HTTPS_PORT || 3443);
let tlsOptions;
if (httpsEnabled) {
  if (!validPort(httpsPort) || httpsPort === port) throw Error('NODE_HTTPS_PORT harus 1–65535 dan berbeda dari NODE_PORT HTTP.');
  const certPath = resolve(process.env.NODE_TLS_CERT || fileURLToPath(new URL('../certs/nexa-cert.pem', import.meta.url)));
  const keyPath = resolve(process.env.NODE_TLS_KEY || fileURLToPath(new URL('../certs/nexa-key.pem', import.meta.url)));
  try { tlsOptions = { cert: readFileSync(certPath), key: readFileSync(keyPath) }; }
  catch (error) { throw Error(`HTTPS aktif tetapi sertifikat/key tidak dapat dibaca. Periksa NODE_TLS_CERT (${certPath}) dan NODE_TLS_KEY (${keyPath}): ${error.code}`); }
}
const dataDir = resolve(process.env.NODE_DATA_DIR || fileURLToPath(new URL('../data', import.meta.url)));
mkdirSync(dataDir, { recursive: true });
const db = new DatabaseSync(resolve(dataDir, 'node.sqlite'));
db.exec(`PRAGMA journal_mode=WAL;
 CREATE TABLE IF NOT EXISTS identity (id TEXT PRIMARY KEY);
 CREATE TABLE IF NOT EXISTS peers (id TEXT PRIMARY KEY, name TEXT, host TEXT, port INTEGER);
 CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, "from" TEXT, "to" TEXT, content TEXT, timestamp TEXT, status TEXT);`);
if (!db.prepare('SELECT id FROM identity').get()) db.prepare('INSERT INTO identity VALUES (?)').run(randomUUID());
if (!db.prepare('PRAGMA table_info(identity)').all().some(c => c.name === 'name')) {
  db.exec('ALTER TABLE identity ADD COLUMN name TEXT');
}
if (!db.prepare('PRAGMA table_info(messages)').all().some(c => c.name === 'replyTo')) {
  db.exec('ALTER TABLE messages ADD COLUMN replyTo TEXT');
}
const identityRow = db.prepare('SELECT id, name FROM identity').get();
const nodeId = identityRow.id;
let name = (identityRow.name || process.env.NODE_NAME || `NEXA-${nodeId.slice(0, 8)}`).slice(0, 80);
// Naikkan bila protokol antarnode berubah, supaya keempat laptop mudah dicek memakai versi yang sama.
const VERSION = '8336b8f+callfix.1';
const identity = address => ({ id: nodeId, name, host: advertised || address, port, version: VERSION });
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const validPeer = p => p && uuid(p.id) && p.id !== nodeId && typeof p.name === 'string' && p.name.length <= 80 && isIP(p.host) === 4 && validPort(p.port);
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
let changes; // Edit/hapus pesan; dipasang setelah grup.
const statuses = new Map(); // Status selalu berdasarkan request aktual, tidak dipersist.
const app = express();
const http = createServer(app);
// Default Node menutup koneksi keep-alive setelah 5 detik menganggur, sedangkan fetch peer memakainya
// ulang hingga ±3 detik. Bila RTT Hamachi > 2 detik, request tiba setelah socket ditutup -> "fetch failed"
// (UND_ERR_SOCKET). Dengan 65 detik, peer pengirim selalu menutup lebih dulu.
http.keepAliveTimeout = 65000;
http.headersTimeout = 66000;
let https;
if (httpsEnabled) {
  try { https = createHttpsServer(tlsOptions, app); }
  catch (error) { throw Error(`Konfigurasi TLS tidak valid; periksa sertifikat dan pasangan private key: ${error.message}`); }
}
const origin = process.env.MANUAL_CLIENT_ORIGIN || 'http://localhost:5173';
app.use(cors({ origin }));
app.use(['/api/calls/signal', '/call/signal', '/api/group-calls/signal', '/group-call/signal'], express.json({ limit: '64kb' }));
app.use(express.json({ limit: '16kb' }));
const io = new Server(http, { cors: { origin } });
// Satu Engine.IO/Socket.IO: socket HTTP dan HTTPS berbagi room, owner dan call state.
if (https) io.engine.attach(https, { path: '/socket.io' });
const media = installMedia({ app, db, dataDir, uuid });
const peers = () => db.prepare('SELECT * FROM peers').all().map(p => ({ ...p, ...(statuses.get(p.id) || { status: 'Offline', checkedAt: null }) }));
function mark(id, connected, extra = {}) {
  const previous = statuses.get(id) || {};
  statuses.set(id, { version: previous.version ?? null, error: null, ...extra, status: connected ? 'Connected' : 'Offline', checkedAt: new Date().toISOString() });
  io.emit('peers', peers());
}
function savePeer(p) {
  db.prepare('INSERT INTO peers VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name=excluded.name, host=excluded.host, port=excluded.port').run(p.id, p.name, p.host, p.port);
  mark(p.id, true);
}
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
// Hamachi relay terukur 2–4 detik per request (kadang lebih); 4 detik terlalu ketat.
const SIGNAL_TIMEOUT = 15000, REQUEST_TIMEOUT = 10000, ATTACHMENT_TIMEOUT = 30000;
const signalPaths = new Set(['/call/signal', '/group-call/signal']);
// Pesan singkat yang membedakan alamat salah, server mati, timeout, dan versi berbeda (tanpa stack/SDP).
function networkError(error, peer, path, ms) {
  if (error.name === 'TimeoutError' || error.name === 'AbortError') return `${peer.host}:${peer.port} tidak menjawab dalam ${ms / 1000} detik (jaringan/Hamachi lambat atau terputus)`;
  const code = error.cause?.code || error.code;
  const known = {
    ECONNREFUSED: 'koneksi ditolak (node NEXA peer tidak aktif atau port salah)',
    ECONNRESET: 'koneksi diputus di tengah jalan',
    EHOSTUNREACH: 'host tidak terjangkau (Hamachi/LAN terputus atau IP salah)',
    ENETUNREACH: 'jaringan tidak terjangkau',
    ETIMEDOUT: 'timeout membuka koneksi TCP (firewall memblokir atau IP salah)',
    UND_ERR_CONNECT_TIMEOUT: 'timeout membuka koneksi TCP (firewall memblokir atau IP salah)',
    UND_ERR_SOCKET: 'koneksi socket terputus'
  };
  return `${peer.host}:${peer.port} ${known[code] || `gagal dihubungi${code ? ` (${code})` : ''}`}`;
}
async function request(peer, path, body) {
  const ms = body?.attachment ? ATTACHMENT_TIMEOUT : signalPaths.has(path) ? SIGNAL_TIMEOUT : REQUEST_TIMEOUT;
  let response;
  try {
    response = await fetch(`http://${peer.host}:${peer.port}${path}`, {
      method: body ? 'POST' : 'GET',
      ...(body?.attachment ? media.outgoing(body) : { headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }),
      signal: AbortSignal.timeout(ms), redirect: 'error'
    });
  } catch (error) { throw Object.assign(Error(networkError(error, peer, path, ms)), { network: true }); }
  let result;
  try { result = await response.json(); }
  catch {
    // Express membalas 404 HTML bila endpoint tidak ada: biasanya peer menjalankan versi NEXA lain.
    throw Object.assign(Error(response.status === 404 ? `peer tidak punya endpoint ${path} (versi NEXA peer berbeda; samakan commit)` : `balasan peer bukan JSON (HTTP ${response.status})`), { status: response.status });
  }
  if (!response.ok) throw Object.assign(Error(result.error || `HTTP ${response.status}`), { status: response.status });
  return result;
}
// OS memilih interface yang benar untuk tujuan LAN/Hamachi; NODE_ADDRESS bisa mengoverride.
function sourceAddress(peer) {
  if (advertised) return Promise.resolve(advertised);
  return new Promise((resolveAddress, reject) => {
    const socket = connectSocket({ host: peer.host, port: peer.port });
    socket.setTimeout(REQUEST_TIMEOUT);
    socket.once('connect', () => { const address = socket.localAddress.replace(/^::ffff:/, ''); socket.destroy(); resolveAddress(address); });
    socket.once('timeout', () => socket.destroy(Error(`${peer.host}:${peer.port} tidak merespons dalam ${REQUEST_TIMEOUT / 1000} detik (IP salah, node mati, atau firewall)`)));
    socket.once('error', error => reject(error.code ? Error(networkError(error, peer, '', REQUEST_TIMEOUT)) : error));
  });
}
app.get('/api/node/info', (req, res) => res.json(identity(req.socket.localAddress.replace(/^::ffff:/, ''))));
app.post('/api/node/profile', wrap(async (req, res) => {
  const nextName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  if (!nextName || nextName.length > 80) return res.status(400).json({ error: 'Nama node harus 1–80 karakter.' });
  name = nextName;
  db.prepare('UPDATE identity SET name=? WHERE id=?').run(name, nodeId);
  const info = identity(req.socket.localAddress.replace(/^::ffff:/, ''));
  io.emit('node', info);
  void Promise.allSettled(peers().map(async p => {
    const addr = await sourceAddress(p);
    await request(p, '/hello', identity(addr));
  }));
  res.json(info);
}));
app.get('/api/peers', (_req, res) => res.json(peers()));
app.post('/api/peers/connect', wrap(async (req, res) => {
  const target = { host: req.body?.host, port: Number(req.body?.port) };
  if (isIP(target.host) !== 4 || !validPort(target.port)) return res.status(400).json({ error: 'Masukkan IPv4 dan port 1–65535.' });
  try {
    const remote = await request(target, '/hello', identity(await sourceAddress(target)));
    if (!validPeer(remote)) throw Error('Identitas peer tidak valid atau terhubung ke node sendiri.');
    savePeer({ ...remote, ...target });
    res.json(peers().find(p => p.id === remote.id));
  } catch (error) {
    for (const p of peers().filter(p => p.host === target.host && p.port === target.port)) mark(p.id, false);
    res.status(502).json({ error: `Connect gagal: ${error.message}` });
  }
}));
app.post('/hello', (req, res) => {
  if (!validPeer(req.body)) return res.status(400).json({ error: 'Identitas peer tidak valid atau node sendiri.' });
  savePeer(req.body);
  res.json(identity(req.socket.localAddress.replace(/^::ffff:/, '')));
});
const decorateMessage = row => row ? media.decorate({ ...row, replyTo: parseReply(row.replyTo) }) : null;
const getMessage = id => decorateMessage(db.prepare('SELECT * FROM messages WHERE id=?').get(id));
// Pesan yang sudah diedit/dihapus tetap dianggap pesan yang sama saat dikirim ulang.
const sameMessage = (a, b) => ['id', 'from', 'to', 'timestamp'].every(k => a[k] === b[k]) && (changes.touched(a) || a.content === b.content && media.same(a, b));
function insertMessage(m, status, bytes) {
  const replyJson = m.replyTo ? JSON.stringify(m.replyTo) : null;
  media.persist(m, bytes, () => db.prepare('INSERT INTO messages (id, "from", "to", content, timestamp, status, replyTo) VALUES (?, ?, ?, ?, ?, ?, ?)').run(m.id, m.from, m.to, m.content, m.timestamp, status, replyJson));
  changes.apply(m.id, m.from);
  io.emit('message', getMessage(m.id));
}
app.post('/message', (req, res) => {
  media.prepare(req, true);
  const m = req.body;
  const replyTo = validReply(m?.replyTo);
  if (!m || !uuid(m.id) || m.to !== nodeId || !db.prepare('SELECT id FROM peers WHERE id=?').get(String(m.from)) || replyTo === false || typeof m.content !== 'string' || !m.content.trim() || m.content.length > 4000 || typeof m.timestamp !== 'string' || !Number.isFinite(Date.parse(m.timestamp))) return res.status(400).json({ error: 'Pesan tidak valid; lakukan /hello terlebih dahulu.' });
  const old = getMessage(m.id);
  if (old && !sameMessage(old, m)) return res.status(409).json({ error: 'ID sudah digunakan untuk pesan berbeda.' });
  if (!old) insertMessage({ ...m, ...(replyTo ? { replyTo } : {}) }, 'received', req.mediaBytes);
  mark(m.from, true);
  res.json({ ok: true, id: m.id, duplicate: Boolean(old) });
});
app.get('/api/messages', (req, res) => res.json(db.prepare('SELECT * FROM messages WHERE ("from"=? OR "to"=?) AND id NOT IN (SELECT id FROM hidden_messages) ORDER BY timestamp, rowid').all(String(req.query.peer || ''), String(req.query.peer || '')).map(decorateMessage)));
const sending = new Set();
app.post('/api/messages', wrap(async (req, res) => {
  media.prepare(req);
  const { id = randomUUID(), to, content } = req.body || {};
  const replyTo = validReply(req.body?.replyTo);
  if (!uuid(id) || replyTo === false || typeof content !== 'string' || !content.trim() || content.length > 4000 || !uuid(to)) return res.status(400).json({ error: 'Pesan harus berisi 1–4000 karakter dan ID valid.' });
  const peer = db.prepare('SELECT * FROM peers WHERE id=?').get(to);
  if (!peer) return res.status(404).json({ error: 'Peer belum ditambahkan.' });
  let m = getMessage(id);
  if (m && (m.deletedAt || changes.hidden(id))) return res.status(409).json({ error: 'Pesan sudah dihapus.' });
  if (m && req.body.attachment && !media.same(m, req.body)) return res.status(409).json({ error: 'UUID attachment berbeda.' });
  if (m && (m.from !== nodeId || m.to !== to || m.content !== content)) return res.status(409).json({ error: 'ID sudah digunakan.' });
  if (m?.status === 'delivered') return res.json(m);
  if (sending.has(id)) return res.status(409).json({ error: 'Pesan sedang dikirim.' });
  if (!m) { insertMessage({ id, from: nodeId, to, content, timestamp: new Date().toISOString(), attachment: req.body.attachment, ...(replyTo ? { replyTo } : {}) }, 'pending', req.mediaBytes); m = getMessage(id); }
  sending.add(id);
  try {
    await changes.flush(peer.id, id);
    const ack = await request(peer, '/message', m);
    if (ack.ok !== true || ack.id !== id) throw Error('ACK peer tidak valid.');
    db.prepare('UPDATE messages SET status=? WHERE id=?').run('delivered', id);
    mark(to, true);
    res.json(getMessage(id));
  } catch (error) {
    db.prepare('UPDATE messages SET status=? WHERE id=?').run('failed', id);
    mark(to, false);
    res.status(502).json({ error: `Pengiriman belum terkonfirmasi: ${error.message}`, message: getMessage(id) });
  } finally { sending.delete(id); io.emit('message', getMessage(id)); }
}));
const groups = installGroups({ app, db, io, nodeId, name, getName: () => name, peers, request, uuid, wrap, media, changes: () => changes });
changes = installMessageChanges({ app, db, io, nodeId, peers, request, uuid, wrap, media, getMessage, groups, isSending: id => sending.has(id) || groups.sending.has(id) });
// Panggilan pribadi dan grup saling mengunci: satu node hanya satu panggilan.
let groupCalls;
const calls = installCalls({ app, io, db, nodeId, peers, request, uuid, wrap, otherBusy: () => groupCalls.busy() });
groupCalls = installGroupCalls({ app, io, db, nodeId, peers, request, uuid, wrap, otherBusy: () => calls.busy() });
function removePeerById(req, res) {
  const id = String(req.params.id || '');
  if (!uuid(id)) return res.status(400).json({ error: 'ID peer tidak valid.' });
  const existing = db.prepare('SELECT * FROM peers WHERE id=?').get(id);
  if (!existing) return res.status(404).json({ error: 'Peer tidak ditemukan.' });
  calls.removePeer(id); // Kirim hangup sebelum alamat peer dihapus.
  groupCalls.removePeer(id);
  db.prepare('DELETE FROM peers WHERE id=?').run(id);
  statuses.delete(id);
  io.emit('peers', peers());
  res.json({ ok: true, id });
}
app.delete('/api/peers/:id', removePeerById);
app.post('/api/peers/:id/remove', removePeerById);
app.post('/api/typing', (req, res) => {
  const to = String(req.body?.to || '');
  const typing = Boolean(req.body?.typing);
  if (!uuid(to)) return res.status(400).json({ error: 'Peer tidak valid.' });
  const peer = db.prepare('SELECT * FROM peers WHERE id=?').get(to);
  if (peer) void request(peer, '/typing', { from: nodeId, typing }).catch(() => {});
  res.json({ ok: true });
});
app.post('/typing', (req, res) => {
  const from = String(req.body?.from || '');
  if (!uuid(from) || !db.prepare('SELECT id FROM peers WHERE id=?').get(from)) return res.status(400).json({ error: 'Peer tidak dikenal.' });
  io.emit('typing', { peerId: from, typing: Boolean(req.body?.typing) });
  res.json({ ok: true });
});
// Hanya memeriksa peer yang sudah ditambahkan; tidak melakukan discovery.
let checking = false;
const heartbeat = setInterval(async () => {
  if (checking) return;
  checking = true;
  try { await Promise.all(peers().map(async p => {
    // version null = peer memakai build lama tanpa penanda versi.
    try { const remote = await request(p, '/api/node/info'); mark(p.id, remote.id === p.id, { version: typeof remote.version === 'string' ? remote.version.slice(0, 40) : null, error: remote.id === p.id ? null : 'UUID di alamat ini berbeda' }); if (remote.id === p.id) void changes.flush(p.id); }
    catch (error) { mark(p.id, false, { error: error.message.slice(0, 200) }); }
  })); } finally { checking = false; }
}, 5000);
const clientDist = resolve(dirname(fileURLToPath(import.meta.url)), '../../client/dist');
app.use(express.static(clientDist));
app.use((error, _req, res, _next) => {
  if (res.headersSent) return _next(error);
  console.error(error.message);
  res.status(error.status || 500).json({ error: error.status === 413 ? 'File terlalu besar atau kosong (maksimum 10 MiB).' : error.status ? error.message : 'Kesalahan penyimpanan/server.' });
});
http.listen(port, host, () => console.log(`NEXA ${nodeId} listening http://${host}:${port}`));
http.on('error', error => { console.error(error.message); process.exit(1); });
if (https) {
  https.on('error', error => { console.error(`Listener HTTPS ${httpsPort}: ${error.message}`); process.exit(1); });
  https.listen(httpsPort, host, () => console.log(`NEXA ${nodeId} browser HTTPS https://${host}:${httpsPort} (peer HTTP port ${port})`));
}
let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, async () => {
  if (stopping) return;
  stopping = true;
  clearInterval(heartbeat);
  io.disconnectSockets(true);
  await new Promise(done => io.close(done));
  if (https) await new Promise(done => https.close(done));
  db.close(); process.exit(0);
});
