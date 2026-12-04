import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function freePort() {
  const server = createServer(); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const port = server.address().port; await new Promise(resolve => server.close(resolve)); return port;
}
async function api(node, path, body) {
  const response = await fetch(`http://127.0.0.1:${node.port}${path}`, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(6000) });
  return { status: response.status, body: await response.json() };
}
async function start(node) {
  node.logs = '';
  node.child = spawn(process.execPath, ['src/manual.js'], { cwd: new URL('..', import.meta.url), env: { ...process.env, NODE_PORT: String(node.port), NODE_HOST: '127.0.0.1', NODE_ADDRESS: '', NODE_DATA_DIR: node.dir, NODE_NAME: node.name }, stdio: ['ignore', 'pipe', 'pipe'] });
  node.child.stdout.on('data', d => node.logs += d);
  node.child.stderr.on('data', d => node.logs += d);
  for (let i = 0; i < 100; i++) {
    try { const result = await api(node, '/api/node/info'); assert.equal(result.status, 200); node.info = result.body; return; } catch { await pause(50); }
  }
  throw Error(`Node gagal start: ${node.logs}`);
}
async function stop(node) {
  if (node.child && node.child.exitCode === null && node.child.signalCode === null) { const done = once(node.child, 'exit'); node.child.kill(); await done; }
  node.child = null;
}

test('manual P2P: tiga node, handshake, balasan, deduplikasi, persistensi dan kegagalan', { timeout: 30000 }, async t => {
  const root = mkdtempSync(join(tmpdir(), 'nexa-stage1-'));
  const nodes = await Promise.all(['A', 'B', 'C'].map(async name => ({ name, port: await freePort(), dir: join(root, name) })));
  const [a, b, c] = nodes;
  t.after(async () => { await Promise.all(nodes.map(stop)); rmSync(root, { recursive: true, force: true }); });
  await Promise.all(nodes.map(start));
  assert.equal(new Set(nodes.map(n => n.info.id)).size, 3);
  const connect = (from, to) => api(from, '/api/peers/connect', { host: '127.0.0.1', port: to.port });
  assert.equal((await connect(a, b)).status, 200);
  assert.equal((await api(b, '/api/peers')).body[0].id, a.info.id);
  const send = (from, to, content) => api(from, '/api/messages', { to: to.info.id, content });
  const first = await send(a, b, 'Halo B');
  assert.equal(first.body.status, 'delivered');
  assert.equal((await api(b, `/api/messages?peer=${a.info.id}`)).body[0].content, 'Halo B');
  assert.equal((await send(b, a, 'Balasan B')).body.status, 'delivered');
  assert.equal((await api(a, `/api/messages?peer=${b.info.id}`)).body.length, 2);
  const duplicate = await api(b, '/message', first.body);
  assert.equal(duplicate.body.duplicate, true);
  assert.equal((await api(b, `/api/messages?peer=${a.info.id}`)).body.length, 2);
  assert.equal((await api(b, '/message', { ...first.body, content: 'berbeda' })).status, 409);
  assert.equal((await api(b, '/message', { ...first.body, id: randomUUID(), to: c.info.id })).status, 400);
  assert.equal((await connect(b, c)).status, 200);
  const oldId = a.info.id;
  await stop(a);
  assert.equal((await send(b, a, 'Saat offline')).status, 502);
  assert.equal((await api(b, '/api/peers')).body.find(p => p.id === oldId).status, 'Offline');
  assert.equal((await connect(b, a)).status, 502);
  assert.equal((await send(b, c, 'A sudah mati')).body.status, 'delivered');
  assert.equal((await send(c, b, 'B dan C mandiri')).body.status, 'delivered');
  await start(a);
  assert.equal(a.info.id, oldId);
  assert.equal((await api(a, '/api/peers')).body[0].id, b.info.id);
  assert.equal((await api(a, `/api/messages?peer=${b.info.id}`)).body.length, 2);
  const failed = (await api(b, `/api/messages?peer=${a.info.id}`)).body.find(m => m.status === 'failed');
  assert.equal((await api(b, '/api/messages', failed)).body.status, 'delivered');
  assert.equal((await api(b, '/api/messages', failed)).body.status, 'delivered');
  assert.equal((await api(a, `/api/messages?peer=${b.info.id}`)).body.length, 3);
  const page = await fetch(`http://127.0.0.1:${a.port}/`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<div id="root">/);
});

test('media P2P: binary, retry, forwarding, dedup, batas ukuran dan persistensi', { timeout: 40000 }, async t => {
  const root = mkdtempSync(join(tmpdir(), 'nexa-stage4-'));
  const nodes = await Promise.all(['A', 'B', 'C'].map(async name => ({ name, port: await freePort(), dir: join(root, name) })));
  const [a, b, c] = nodes;
  t.after(async () => { await Promise.all(nodes.map(stop)); rmSync(root, { recursive: true, force: true }); });
  await Promise.all(nodes.map(start));
  for (const [from, to] of [[a, b], [a, c], [b, c]]) assert.equal((await api(from, '/api/peers/connect', { host: '127.0.0.1', port: to.port })).status, 200);
  async function upload(n, path, metadata, bytes) {
    const r = await fetch(`http://127.0.0.1:${n.port}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-Nexa-Message': encodeURIComponent(JSON.stringify(metadata)) }, body: bytes });
    return { status: r.status, body: await r.json() };
  }
  async function download(n, id) {
    const r = await fetch(`http://127.0.0.1:${n.port}/api/media/${id}`);
    assert.equal(r.status, 200); assert.match(r.headers.get('content-disposition'), /^attachment/);
    return Buffer.from(await r.arrayBuffer());
  }
  const bytes = Buffer.from('NEXA binary\u0000\u0001\u00ff — isi harus identik');
  const metadata = { to: b.info.id, content: 'praktikum.txt', attachment: { name: 'praktikum.txt', mime: 'text/plain', kind: 'file', size: bytes.length } };
  const sent = await upload(a, '/api/messages', metadata, bytes);
  assert.equal(sent.status, 200); assert.equal(sent.body.status, 'delivered');
  assert.deepEqual(await download(b, sent.body.id), bytes);
  const count = readdirSync(join(b.dir, 'media')).length;
  assert.equal((await upload(b, '/message', sent.body, bytes)).body.duplicate, true);
  assert.equal(readdirSync(join(b.dir, 'media')).length, count);
  assert.equal((await upload(b, '/message', sent.body, Buffer.alloc(bytes.length))).status, 400);
  assert.equal((await api(b, '/message', sent.body)).status, 413); // metadata saja tidak cukup
  assert.equal((await upload(a, '/api/messages', { ...metadata, attachment: { ...metadata.attachment, name: '../unsafe.txt' } }, bytes)).status, 400);
  const big = Buffer.alloc(10 * 1024 * 1024 + 1);
  assert.equal((await upload(a, '/api/messages', { ...metadata, attachment: { ...metadata.attachment, size: big.length } }, big)).status, 413);
  const created = await api(a, '/api/groups', { name: 'Media ABC', memberIds: [b.info.id, c.info.id] });
  const g = created.body.group;
  // Fixture saja: hilangkan edge A-C setelah metadata grup lengkap.
  for (const [n, other] of [[a, c], [c, a]]) { const fixture = new DatabaseSync(join(n.dir, 'node.sqlite')); fixture.prepare('DELETE FROM peers WHERE id=?').run(other.info.id); fixture.close(); }
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aRZkAAAAASUVORK5CYII=', 'base64');
  const wav = Buffer.alloc(44 + 16000); wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(16000, 40);
  const received = [];
  for (const [kind, mime, name, data] of [['file', 'text/plain', 'group.txt', bytes], ['image', 'image/png', 'image.png', png], ['voice', 'audio/wav', 'voice.wav', wav]]) {
    const result = await upload(a, `/api/groups/${g.id}/messages`, { content: name, attachment: { name, mime, kind, size: data.length, ...(kind === 'image' ? { caption: 'Caption tetap sampai C' } : {}), ...(kind === 'voice' ? { duration: 1 } : {}) } }, data);
    assert.equal(result.body.status, 'direct-acked');
    let remote;
    for (let i = 0; i < 100; i++) { remote = (await api(c, `/api/groups/${g.id}/messages`)).body.find(m => m.id === result.body.id); if (remote) break; await pause(30); }
    assert.ok(remote); assert.equal(remote.from, a.info.id); assert.equal(remote.ttl, result.body.ttl - 2);
    if (kind === 'image') assert.equal(remote.attachment.caption, 'Caption tetap sampai C');
    assert.deepEqual(await download(c, remote.id), data);
    const before = readdirSync(join(c.dir, 'media')).length;
    assert.equal((await upload(c, '/group/message', { ...remote, via: b.info.id }, data)).body.duplicate, true);
    assert.equal(readdirSync(join(c.dir, 'media')).length, before);
    received.push([remote, data]);
  }
  await stop(b);
  const failed = await upload(a, '/api/messages', metadata, bytes);
  assert.equal(failed.status, 502); assert.equal(failed.body.message.status, 'failed');
  await start(b);
  const retry = await api(a, '/api/messages', { id: failed.body.message.id, to: b.info.id, content: metadata.content });
  assert.equal(retry.body.status, 'delivered'); assert.deepEqual(await download(b, retry.body.id), bytes);
  await stop(a); await stop(c); await start(c);
  for (const [m, data] of received) {
    assert.deepEqual(await download(c, m.id), data);
    assert.equal((await upload(c, '/group/message', { ...m, via: b.info.id }, data)).body.duplicate, true);
  }
  assert.deepEqual(await download(b, sent.body.id), bytes);
});

test('grup P2P: metadata, forwarding, TTL, dedup restart, nonanggota dan leave', { timeout: 40000 }, async t => {
  const root = mkdtempSync(join(tmpdir(), 'nexa-stage3-'));
  const nodes = await Promise.all(['A', 'B', 'C'].map(async name => ({ name, port: await freePort(), dir: join(root, name) })));
  const [a, b, c] = nodes;
  t.after(async () => { await Promise.all(nodes.map(stop)); rmSync(root, { recursive: true, force: true }); });
  await Promise.all(nodes.map(start));
  const connect = (from, to) => api(from, '/api/peers/connect', { host: '127.0.0.1', port: to.port });
  for (const [from, to] of [[a, b], [a, c], [b, c]]) assert.equal((await connect(from, to)).status, 200);
  const created = await api(a, '/api/groups', { name: 'Praktikum', memberIds: [b.info.id, c.info.id] });
  assert.equal(created.status, 201);
  assert.ok(created.body.deliveries.every(d => d.ok));
  const g = created.body.group;
  for (const n of nodes) assert.equal((await api(n, '/api/groups')).body.find(x => x.id === g.id).members.length, 3);
  const history = async (n, id = g.id) => (await api(n, `/api/groups/${id}/messages`)).body;
  const send = (n, content) => api(n, `/api/groups/${g.id}/messages`, { content });
  async function eventually(check) {
    for (let i = 0; i < 100; i++) { if (await check()) return; await pause(30); }
    assert.fail('Kondisi tidak tercapai');
  }
  // Hilangkan edge A-C hanya dari database fixture: metadata sudah tersebar,
  // kini satu-satunya jalur pesan A ke C adalah A -> B -> C.
  for (const [n, other] of [[a, c], [c, a]]) {
    const fixture = new DatabaseSync(join(n.dir, 'node.sqlite'));
    fixture.prepare('DELETE FROM peers WHERE id=?').run(other.info.id); fixture.close();
  }
  assert.equal((await api(a, '/api/peers')).body.length, 1);
  const first = (await send(a, 'Lewat B')).body;
  assert.equal(first.status, 'direct-acked');
  assert.equal(first.deliveries.length, 1);
  await eventually(async () => (await history(c)).some(m => m.id === first.id));
  const atB = (await history(b)).find(m => m.id === first.id);
  const atC = (await history(c)).find(m => m.id === first.id);
  assert.equal(atC.from, a.info.id);
  assert.equal(atB.ttl, first.ttl - 1);
  assert.equal(atC.ttl, atB.ttl - 1);
  assert.equal((await api(c, '/api/peers')).body.some(p => p.id === a.info.id), false);
  const stopped = { id: randomUUID(), groupId: g.id, from: a.info.id, via: a.info.id, content: 'TTL habis', timestamp: new Date().toISOString(), ttl: 0 };
  assert.equal((await api(b, '/group/message', stopped)).status, 200);
  assert.equal((await api(b, '/group/message', { ...stopped, id: randomUUID(), ttl: -1 })).status, 400);
  await pause(100);
  assert.ok(!(await history(c)).some(m => m.id === stopped.id));
  // Segitiga: pesan sampai lewat beberapa jalur tetapi hanya satu salinan.
  await connect(a, c);
  const triangle = (await send(a, 'Banyak jalur')).body;
  await eventually(async () => (await api(c, '/api/groups/stats')).body.duplicates + (await api(b, '/api/groups/stats')).body.duplicates > 0);
  for (const n of nodes) assert.equal((await history(n)).filter(m => m.id === triangle.id).length, 1);
  await stop(c); await start(c);
  const duplicate = await api(c, '/group/message', { ...triangle, via: a.info.id, ttl: 7 });
  assert.equal(duplicate.body.duplicate, true);
  assert.equal((await history(c)).filter(m => m.id === triangle.id).length, 1);
  assert.equal((await api(c, '/api/groups/stats')).body.forwarded, 0);
  assert.equal((await api(c, '/group/message', { ...triangle, via: a.info.id, ttl: 7, content: 'Konflik' })).status, 409);
  // C adalah peer dikenal A/B tetapi bukan anggota grup kedua.
  const pair = (await api(a, '/api/groups', { name: 'Hanya AB', memberIds: [b.info.id] })).body.group;
  const privateGroup = (await api(a, `/api/groups/${pair.id}/messages`, { content: 'Bukan untuk C' })).body;
  assert.deepEqual(privateGroup.deliveries.map(d => d.peerId), [b.info.id]);
  assert.equal((await api(c, '/api/groups')).body.some(x => x.id === pair.id), false);
  await eventually(async () => (await history(b, pair.id)).length === 1);
  assert.deepEqual((await history(b, pair.id))[0].deliveries, []);
  assert.equal((await api(c, '/group/message', { ...privateGroup, via: a.info.id, ttl: 7 })).status, 403);
  // Pembuat bukan host wajib.
  await stop(a);
  assert.ok((await send(b, 'A mati, B jalan')).body.deliveries.some(d => d.peerId === c.info.id && d.ok));
  assert.ok((await send(c, 'Balasan C')).body.deliveries.some(d => d.peerId === b.info.id && d.ok));
  await eventually(async () => (await history(b)).some(m => m.content === 'Balasan C'));
  const partial = await api(b, '/api/groups', { name: 'A offline', memberIds: [a.info.id, c.info.id] });
  assert.equal(partial.status, 201);
  assert.equal(partial.body.deliveries.find(d => d.peerId === a.info.id).ok, false);
  const leave = await api(c, `/api/groups/${g.id}/leave`, {});
  assert.equal(leave.status, 200);
  await eventually(async () => (await api(b, '/api/groups')).body.find(x => x.id === g.id).members.find(m => m.id === c.info.id).left === 1);
  assert.equal((await send(c, 'Sesudah keluar')).status, 403);
  assert.ok(!(await send(b, 'C sudah keluar')).body.deliveries.some(d => d.peerId === c.info.id));
  await stop(c); await start(c);
  assert.equal((await api(c, '/api/groups')).body.find(x => x.id === g.id).left, true);
  assert.ok((await history(c)).some(m => m.content === 'Balasan C'));
  // Metadata retry menjangkau node yang offline saat create, tanpa UUID grup baru.
  await start(a);
  const retried = await api(b, `/api/groups/${partial.body.group.id}/resend-hello`, {});
  assert.ok(retried.body.deliveries.every(d => d.ok));
  assert.ok((await api(a, '/api/groups')).body.some(x => x.id === partial.body.group.id));
  await api(b, `/api/peers/${c.info.id}/remove`, {});
  assert.ok((await history(b)).some(m => m.content === 'Balasan C'));
  const missing = await api(b, `/api/groups/${partial.body.group.id}/resend-hello`, {});
  assert.equal(missing.body.deliveries.find(d => d.peerId === c.info.id).ok, false);
});

test('edit dan hapus pesan: pribadi, grup berantai, antrean offline dan hak akses', { timeout: 60000 }, async t => {
  const root = mkdtempSync(join(tmpdir(), 'nexa-changes-'));
  const nodes = await Promise.all(['A', 'B', 'C'].map(async name => ({ name, port: await freePort(), dir: join(root, name) })));
  const [a, b, c] = nodes;
  t.after(async () => { await Promise.all(nodes.map(stop)); rmSync(root, { recursive: true, force: true }); });
  await Promise.all(nodes.map(start));
  for (const [from, to] of [[a, b], [a, c], [b, c]]) assert.equal((await api(from, '/api/peers/connect', { host: '127.0.0.1', port: to.port })).status, 200);
  const eventually = async check => { for (let i = 0; i < 300; i++) { if (await check()) return; await pause(50); } assert.fail('Kondisi tidak tercapai'); };
  const at = async (n, peer, id) => (await api(n, `/api/messages?peer=${peer.info.id}`)).body.find(m => m.id === id);
  const send = async (n, to, content, extra = {}) => (await api(n, '/api/messages', { to: to.info.id, content, ...extra })).body;
  const edit = (n, id, content) => api(n, `/api/messages/${id}/edit`, { content });
  const del = (n, id, scope) => api(n, `/api/messages/${id}/delete`, { scope });
  // Edit pribadi, kutipan ikut berubah, dan kiriman ulang versi lama tetap duplikat.
  const m = await send(a, b, 'lama');
  const reply = await send(b, a, 'balas', { replyTo: { id: m.id, senderName: 'A', preview: 'lama' } });
  assert.deepEqual((await edit(a, m.id, 'baru')).body.undelivered, []);
  assert.equal((await at(b, a, m.id)).content, 'baru');
  assert.ok((await at(b, a, m.id)).editedAt);
  assert.equal((await at(a, b, reply.id)).replyTo.preview, 'baru');
  assert.equal((await api(b, '/message', m)).body.duplicate, true);
  assert.equal((await at(b, a, m.id)).content, 'baru');
  // Hanya pengirim yang boleh mengubah.
  assert.equal((await edit(b, m.id, 'bajak')).status, 403);
  assert.equal((await del(b, m.id, 'all')).status, 403);
  const forged = { id: m.id, from: c.info.id, groupId: '', via: c.info.id, ttl: 7, version: 99, content: 'bajak', deleted: false, at: new Date().toISOString() };
  assert.equal((await api(b, '/message/change', forged)).status, 403);
  assert.equal((await edit(a, m.id, ' ')).status, 400);
  // Hapus untuk saya hanya lokal.
  assert.equal((await del(b, m.id, 'me')).status, 200);
  assert.equal(await at(b, a, m.id), undefined);
  assert.equal((await at(a, b, m.id)).content, 'baru');
  assert.equal((await api(b, '/message', m)).body.duplicate, true);
  assert.equal(await at(b, a, m.id), undefined);
  // Peer offline: perubahan antre, bertahan setelah restart, dan file ikut hilang.
  const second = await send(a, b, 'kedua');
  const bytes = Buffer.from('rahasia');
  const metadata = { to: b.info.id, content: 'x.txt', attachment: { name: 'x.txt', mime: 'text/plain', kind: 'file', size: bytes.length } };
  const upload = await fetch(`http://127.0.0.1:${a.port}/api/messages`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-Nexa-Message': encodeURIComponent(JSON.stringify(metadata)) }, body: bytes });
  const file = await upload.json();
  assert.equal(file.status, 'delivered');
  assert.equal((await edit(a, file.id, 'y.txt')).status, 409);
  await stop(b);
  const failed = (await send(a, b, 'belum sampai')).message;
  assert.equal(failed.status, 'failed');
  assert.deepEqual((await edit(a, failed.id, 'sudah diedit')).body.undelivered, ['B']);
  assert.deepEqual((await edit(a, second.id, 'kedua baru')).body.undelivered, ['B']);
  assert.deepEqual((await del(a, file.id, 'all')).body.undelivered, ['B']);
  await stop(a); await start(a); await start(b);
  await eventually(async () => (await at(b, a, second.id)).content === 'kedua baru' && (await at(b, a, file.id)).deletedAt);
  assert.equal((await at(b, a, file.id)).attachment, undefined);
  assert.deepEqual(readdirSync(join(b.dir, 'media')), []);
  assert.equal((await api(b, `/api/media/${file.id}`)).status, 404);
  assert.equal((await api(a, '/api/messages', { id: failed.id, to: b.info.id, content: 'sudah diedit' })).body.status, 'delivered');
  assert.equal((await at(b, a, failed.id)).content, 'sudah diedit');
  assert.equal((await edit(a, file.id, 'hidup lagi')).status, 409);
  // Grup tanpa edge A-C: perubahan diteruskan lewat B.
  const g = (await api(a, '/api/groups', { name: 'G', memberIds: [b.info.id, c.info.id] })).body.group;
  for (const [n, other] of [[a, c], [c, a]]) {
    const fixture = new DatabaseSync(join(n.dir, 'node.sqlite'));
    fixture.prepare('DELETE FROM peers WHERE id=?').run(other.info.id); fixture.close();
  }
  const inGroup = async (n, id) => (await api(n, `/api/groups/${g.id}/messages`)).body.find(x => x.id === id);
  const gm = (await api(a, `/api/groups/${g.id}/messages`, { content: 'grup' })).body;
  await eventually(() => inGroup(c, gm.id));
  assert.equal((await edit(a, gm.id, 'grup baru')).status, 200);
  await eventually(async () => (await inGroup(c, gm.id)).content === 'grup baru');
  assert.equal((await del(c, gm.id, 'all')).status, 403);
  assert.equal((await del(a, gm.id, 'all')).status, 200);
  await eventually(async () => (await inGroup(c, gm.id)).deletedAt);
  assert.equal((await inGroup(c, gm.id)).content, '');
  // Perubahan yang mendahului pesannya tetap berlaku.
  const early = { id: randomUUID(), groupId: g.id, from: a.info.id, via: b.info.id, content: 'awal', timestamp: new Date().toISOString(), ttl: 0 };
  assert.equal((await api(c, '/message/change', { id: early.id, from: a.info.id, groupId: g.id, via: b.info.id, ttl: 0, version: 1, content: 'akhir', deleted: false, at: early.timestamp })).status, 200);
  assert.equal((await api(c, '/group/message', early)).status, 200);
  assert.equal((await inGroup(c, early.id)).content, 'akhir');
});
