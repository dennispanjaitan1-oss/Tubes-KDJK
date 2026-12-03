import { tlsEnv, browserUrl, verifyHttps, watchHttps } from './https-support.mjs';
// Chrome memakai mikrofon sintetis; tidak membuktikan mikrofon/Hamachi fisik.
import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer } from 'node:net';
import assert from 'node:assert/strict';

const root = mkdtempSync(join(tmpdir(), 'nexa-media-browser-'));
const children = [], errors = [];
let browser;
const pause = ms => new Promise(r => setTimeout(r, ms));
async function api(port, path, body) {
  const r = await fetch(`http://127.0.0.1:${port}${path}`, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  assert.ok(r.ok, `${path}: ${r.status}`); return r.json();
}
async function start(name) {
  const socket = createServer(); socket.listen(0, '127.0.0.1'); await once(socket, 'listening');
  const port = socket.address().port; await new Promise(r => socket.close(r));
  const httpsEnv = await tlsEnv(port);
  const child = spawn(process.execPath, ['src/manual.js'], { cwd: new URL('../../server/', import.meta.url), env: { ...process.env, ...httpsEnv, NODE_PORT: String(port), NODE_HOST: '127.0.0.1', NODE_ADDRESS: '', NODE_DATA_DIR: join(root, name), NODE_NAME: name }, stdio: 'ignore' });
  children.push(child);
  for (let i = 0; i < 100; i++) { try { await api(port, '/api/node/info'); return port; } catch { await pause(50); } }
  throw Error('Node gagal dijalankan');
}
try {
  const [aPort, bPort] = await Promise.all([start('Media-A'), start('Media-B')]);
  const bInfo = await api(aPort, '/api/peers/connect', { host: '127.0.0.1', port: bPort });
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-fake-device-for-media-stream'] });
  const context = await browser.newContext({ permissions: ['microphone'], viewport: { width: 1366, height: 900 }, acceptDownloads: true });
  watchHttps(context, errors);
  await context.addInitScript(() => {
    window.testStreams = [];
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async options => { const stream = await original(options); window.testStreams.push(stream); return stream; };
  });
  const a = await context.newPage(), b = await context.newPage();
  for (const page of [a, b]) { page.setDefaultTimeout(12000); page.on('pageerror', e => errors.push(e.message)); }
  await a.goto(browserUrl(aPort)); await b.goto(browserUrl(bPort));
  await verifyHttps(a, aPort); await verifyHttps(b, bPort);
  await a.locator('.contact').filter({ hasText: 'Media-B' }).click();
  await b.locator('.contact').filter({ hasText: 'Media-A' }).click();
  const send = () => a.getByRole('button', { name: 'Kirim pesan', exact: true }).click();
  const file = Buffer.from('File browser NEXA: isi tetap sama.');
  await a.getByLabel('Pilih attachment').setInputFiles({ name: 'browser.txt', mimeType: 'text/plain', buffer: file });
  await a.locator('.media-selection').getByText('browser.txt', { exact: true }).waitFor(); await send();
  const link = b.locator('.attachment-download').filter({ hasText: 'browser.txt' }); await link.waitFor();
  const downloadEvent = b.waitForEvent('download'); await link.click(); const download = await downloadEvent;
  assert.deepEqual(readFileSync(await download.path()), file);
  // Buat PNG valid lewat canvas browser; binary dikirim lewat upload biasa.
  const png = Buffer.from(await a.evaluate(async () => { const canvas = document.createElement('canvas'); canvas.width = 96; canvas.height = 64; const c = canvas.getContext('2d'); c.fillStyle = '#356b52'; c.fillRect(0, 0, 96, 64); const blob = await new Promise(r => canvas.toBlob(r)); return [...new Uint8Array(await blob.arrayBuffer())]; }));
  await a.getByLabel('Pilih attachment').setInputFiles({ name: 'preview.png', mimeType: 'image/png', buffer: png });
  await a.getByLabel('Caption gambar').fill('Caption private final'); await send();
  await b.waitForFunction(() => [...document.querySelectorAll('.media-image')].some(img => img.complete && img.naturalWidth === 96));
  await b.locator('.bubble-text').filter({ hasText: 'Caption private final' }).waitFor();
  await a.getByLabel('Pilih attachment').setInputFiles({ name: 'too-big.bin', mimeType: 'application/octet-stream', buffer: Buffer.alloc(10 * 1024 * 1024 + 1) });
  await a.getByText('File harus berisi 1 byte sampai 10 MiB.', { exact: true }).waitFor();
  await a.getByRole('button', { name: 'Record voice note' }).click(); await a.getByRole('button', { name: 'Stop recording', exact: true }).waitFor(); await pause(1400);
  await a.getByRole('button', { name: 'Stop recording', exact: true }).click(); await a.getByLabel('Preview voice note').waitFor();
  assert.ok(await a.evaluate(() => window.testStreams.every(s => s.getTracks().every(t => t.readyState === 'ended'))));
  await send(); const audio = b.locator('.media-bubble audio'); await audio.waitFor();
  await audio.evaluate(async element => { await element.play(); });
  await b.waitForFunction(() => document.querySelector('.media-bubble audio')?.currentTime > .1);
  await audio.evaluate(element => element.pause());
  assert.ok(await audio.evaluate(element => element.paused));
  // Cancel dan ganti percakapan harus menghentikan semua track.
  await a.getByRole('button', { name: 'Record voice note' }).click(); await a.getByRole('button', { name: 'Stop recording', exact: true }).waitFor();
  await a.getByRole('button', { name: 'Cancel recording' }).click();
  assert.equal(await a.locator('.media-selection').count(), 0);
  assert.ok(await a.evaluate(() => window.testStreams.every(s => s.getTracks().every(t => t.readyState === 'ended'))));
  const group = (await api(aPort, '/api/groups', { name: 'Media Group', memberIds: [bInfo.id] })).group;
  await a.locator('.contact').filter({ hasText: 'Media Group' }).click(); await b.locator('.contact').filter({ hasText: 'Media Group' }).click();
  await a.getByLabel('Pilih attachment').setInputFiles({ name: 'group.png', mimeType: 'image/png', buffer: png });
  await a.getByLabel('Caption gambar').fill('Caption grup final'); await send();
  await b.locator('.media-image[alt="group.png"]').waitFor();
  await b.locator('.bubble-text').filter({ hasText: 'Caption grup final' }).waitFor();
  await a.getByRole('button', { name: 'Record voice note' }).click(); await a.getByRole('button', { name: 'Stop recording', exact: true }).waitFor(); await pause(1100); await a.getByRole('button', { name: 'Stop recording', exact: true }).click(); await a.getByLabel('Preview voice note').waitFor(); await send(); await b.locator('.media-bubble audio').waitFor();
  await b.locator('.media-bubble audio').evaluate(async element => { await element.play(); });
  await b.waitForFunction(() => document.querySelector('.media-bubble audio')?.currentTime > .1);
  await b.locator('.media-bubble audio').evaluate(element => element.pause());
  mkdirSync(new URL('../test-results/', import.meta.url), { recursive: true });
  await pause(300); await b.screenshot({ path: 'test-results/media-desktop.png' });
  await b.getByRole('button', { name: 'Aktifkan Dark Mode', exact: true }).click(); await b.setViewportSize({ width: 390, height: 844 });
  await b.screenshot({ path: 'test-results/media-mobile-dark.png' });
  assert.ok(await b.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await a.getByRole('button', { name: 'Record voice note' }).click(); await a.getByRole('button', { name: 'Stop recording', exact: true }).waitFor();
  await a.locator('.contact').filter({ hasText: 'Media-B' }).click();
  assert.ok(await a.evaluate(() => window.testStreams.every(s => s.getTracks().every(t => t.readyState === 'ended'))));
  // Penolakan permission browser nyata pada context terpisah (perangkat tetap sintetis).
  const denied = await browser.newContext(); await denied.grantPermissions([]);
  const deniedPage = await denied.newPage(); deniedPage.setDefaultTimeout(10000);
  await deniedPage.goto(browserUrl(aPort)); await deniedPage.locator('.contact').filter({ hasText: 'Media-B' }).click();
  await deniedPage.getByRole('button', { name: 'Record voice note' }).click();
  await deniedPage.getByText('Izin mikrofon ditolak. Izinkan mikrofon melalui pengaturan situs untuk merekam.', { exact: true }).waitFor();
  await denied.close();
  // Final polish tahap 6: profil, typing, reply, copy/search, metadata retry dan remove/reconnect.
  const before = await api(aPort, '/api/node/info');
  await a.getByRole('button', { name: 'Settings', exact: true }).click();
  await a.getByLabel('Nama node', { exact: true }).fill('Final-A'); await a.getByRole('button', { name: 'Simpan Nama', exact: true }).click();
  await b.setViewportSize({ width: 1366, height: 900 });
  await b.locator('.contact').filter({ hasText: 'Final-A' }).waitFor();
  assert.equal((await api(aPort, '/api/node/info')).id, before.id);
  await a.getByRole('button', { name: 'Chats', exact: true }).click(); await a.locator('.contact').filter({ hasText: 'Media-B' }).click();
  await b.locator('.contact').filter({ hasText: 'Final-A' }).click();
  await a.getByLabel('Tulis pesan', { exact: true }).fill('Pesan final untuk reply');
  await b.locator('.typing-pill').waitFor(); await send();
  const original = b.locator('.bubble').filter({ has: b.locator('.bubble-text').filter({ hasText: 'Pesan final untuk reply' }) });
  await original.getByRole('button', { name: 'Balas pesan', exact: true }).click();
  await b.getByLabel('Tulis pesan', { exact: true }).fill('Balasan final'); await b.getByRole('button', { name: 'Kirim pesan', exact: true }).click();
  await a.locator('.reply-quote').getByText('Pesan final untuk reply', { exact: true }).waitFor();
  await context.grantPermissions(['microphone', 'clipboard-read', 'clipboard-write']);
  await a.bringToFront();
  await a.locator('.bubble').filter({ has: a.locator('.bubble-text').filter({ hasText: 'Balasan final' }) }).getByRole('button', { name: 'Salin pesan', exact: true }).click();
  assert.equal(await a.evaluate(() => navigator.clipboard.readText()), 'Balasan final');
  await a.getByRole('button', { name: 'Cari pesan', exact: true }).click();
  await a.getByPlaceholder('Cari kata dalam percakapan ini...').fill('Balasan final');
  assert.equal(await a.locator('.message-line').count(), 1);
  await a.getByRole('button', { name: 'Bersihkan pencarian', exact: true }).click();
  const saved = await api(aPort, `/api/messages?peer=${bInfo.id}`);
  const attachmentId = saved.find(m => m.attachment)?.id;
  await a.getByRole('button', { name: 'Peers', exact: true }).click();
  await a.getByTitle('Reconnect handshake /hello').click();
  await a.getByRole('button', { name: 'Hapus peer Media-B', exact: true }).click();
  await a.getByRole('dialog', { name: 'Hapus Peer?' }).getByRole('button', { name: 'Hapus Peer', exact: true }).click();
  await a.getByRole('dialog', { name: 'Hapus Peer?' }).waitFor({ state: 'hidden' });
  assert.equal((await api(aPort, '/api/peers')).length, 0);
  assert.equal((await api(aPort, `/api/messages?peer=${bInfo.id}`)).length, saved.length);
  assert.equal((await fetch(`http://127.0.0.1:${aPort}/api/media/${attachmentId}`)).status, 200);
  assert.ok((await api(aPort, '/api/groups')).some(g => g.id === group.id));
  await api(aPort, '/api/peers/connect', { host: '127.0.0.1', port: bPort });
  await a.getByRole('button', { name: 'Chats', exact: true }).click(); await a.locator('.contact').filter({ hasText: 'Media Group' }).click();
  await a.getByRole('button', { name: 'Kirim Ulang Metadata', exact: true }).click();
  assert.equal((await api(bPort, '/api/groups')).filter(g => g.id === group.id).length, 1);
  await a.setViewportSize({ width: 390, height: 844 }); await a.screenshot({ path: 'test-results/final-mobile.png' });
  assert.ok(await a.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await a.getByRole('button', { name: 'Leave Group', exact: true }).click();
  await a.locator('.chat-heading').getByText(/Anda sudah keluar/).waitFor();
  assert.ok((await api(aPort, `/api/groups/${group.id}/messages`)).length > 0);
  console.log('PASS final polish: profile UUID, typing/reply, copy/search, reconnect/remove retained data, metadata retry, leave');
  assert.deepEqual(errors, []);
  console.log(`PASS media UI: binary download, image, private/group synthetic recording/play/pause, cancel, track cleanup, permission denied, oversize, desktop/mobile. Group ${group.id}`);
} finally {
  await browser?.close();
  for (const child of children) if (child.exitCode === null && child.signalCode === null) { const done = once(child, 'exit'); child.kill(); await done; }
  rmSync(root, { recursive: true, force: true });
}
