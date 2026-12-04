import { tlsEnv, browserUrl, verifyHttps, watchHttps } from './https-support.mjs';
// Media sintetis Chrome, dua node lokal. Bukan uji perangkat/Hamachi fisik.
import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer } from 'node:net';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
const root = mkdtempSync(join(tmpdir(), 'nexa-calls-')), children = [], errors = [];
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
  child.nodePort = port; children.push(child);
  for (let i = 0; i < 100; i++) { try { await api(port, '/api/node/info'); return port; } catch { await pause(50); } }
  throw Error('Node gagal start');
}
const panel = page => page.getByRole('dialog', { name: 'Panggilan pribadi' });
const connected = page => panel(page).locator('.call-status').filter({ hasText: /^Connected/ }).waitFor({ timeout: 20000 });
const ended = page => panel(page).locator('.call-status').filter({ hasText: /^(Ended|Failed)/ }).waitFor();
async function clean(page) {
  assert.ok(await page.evaluate(() => window.testStreams.every(s => s.getTracks().every(t => t.readyState === 'ended'))));
  assert.ok(await page.evaluate(() => window.testPCs.every(pc => pc.connectionState === 'closed')));
}
try {
  const [aPort, bPort] = await Promise.all([start('Call-A'), start('Call-B')]);
  const bInfo = await api(aPort, '/api/peers/connect', { host: '127.0.0.1', port: bPort });
  const aInfo = await api(aPort, '/api/node/info');
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-fake-device-for-media-stream'] });
  const context = await browser.newContext({ permissions: ['microphone', 'camera'], viewport: { width: 1366, height: 900 } });
  watchHttps(context, errors);
  await context.addInitScript(() => {
    window.testStreams = []; window.testPCs = [];
    const gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async options => { const stream = await gum(options); window.testStreams.push(stream); return stream; };
    const PC = window.RTCPeerConnection;
    window.RTCPeerConnection = class extends PC { constructor(...args) { super(...args); window.testPCs.push(this); } };
  });
  const a = await context.newPage(), b = await context.newPage();
  for (const page of [a, b]) { page.setDefaultTimeout(12000); page.on('pageerror', e => errors.push(e.message)); }
  await a.goto(browserUrl(aPort)); await b.goto(browserUrl(bPort));
  await verifyHttps(a, aPort); await verifyHttps(b, bPort);
  await a.locator('.contact').filter({ hasText: 'Call-B' }).click(); await b.locator('.contact').filter({ hasText: 'Call-A' }).click();
  await a.getByRole('button', { name: 'Start voice call', exact: true }).click();
  await panel(b).getByRole('button', { name: 'Accept', exact: true }).waitFor();
  assert.equal(await b.evaluate(() => window.testStreams.length), 0);
  await panel(b).getByRole('button', { name: 'Accept', exact: true }).click();
  await Promise.all([connected(a), connected(b)]);
  for (const page of [a, b]) {
    await page.waitForFunction(async () => {
      const pc = window.testPCs.at(-1); const report = pc && await pc.getStats();
      return pc?.getReceivers().some(r => r.track?.kind === 'audio' && r.track.readyState === 'live') && [...report.values()].some(r => r.type === 'inbound-rtp' && r.kind === 'audio' && r.bytesReceived > 0);
    });
  }
  await panel(a).getByRole('button', { name: 'Mute microphone', exact: true }).click();
  assert.ok(await a.evaluate(() => window.testStreams.at(-1).getAudioTracks().every(t => !t.enabled)));
  await panel(a).getByRole('button', { name: 'Unmute microphone', exact: true }).click();
  assert.ok(await a.evaluate(() => window.testStreams.at(-1).getAudioTracks().every(t => t.enabled)));
  mkdirSync('test-results', { recursive: true }); await a.screenshot({ path: 'test-results/call-voice.png' });
  await panel(a).getByRole('button', { name: 'End call', exact: true }).click(); await Promise.all([ended(a), ended(b)]);
  await clean(a); await clean(b);
  assert.equal((await api(aPort, '/api/calls/status')).active, null); assert.equal((await api(bPort, '/api/calls/status')).active, null);
  for (const [port, direction] of [[aPort, 'outgoing'], [bPort, 'incoming']]) {
    const h = (await api(port, '/api/calls/history'))[0];
    assert.equal(h.status, 'ended'); assert.equal(h.direction, direction); assert.equal(h.mediaType, 'voice');
    assert.ok(h.durationSeconds > 0 && h.durationSeconds < 60);
  }
  console.log('PASS voice: invitation/accept, real remote audio tracks + RTP bytes, mute/unmute, hangup and track/PC cleanup');
  // Decline tidak boleh meminta mikrofon penerima.
  const captures = await b.evaluate(() => window.testStreams.length);
  await a.getByRole('button', { name: 'Start voice call', exact: true }).click(); await panel(b).getByRole('button', { name: 'Decline', exact: true }).click();
  await Promise.all([ended(a), ended(b)]); assert.equal(await b.evaluate(() => window.testStreams.length), captures);
  await clean(a); await clean(b);
  assert.deepEqual(errors, []);
  console.log('PASS decline and no unsolicited capture; 0 pageerror');
  // Video memakai jalur signaling yang sama, dengan track kamera tambahan.
  await a.getByRole('button', { name: 'Start video call', exact: true }).click();
  await panel(b).getByRole('button', { name: 'Accept', exact: true }).waitFor();
  assert.equal(await b.evaluate(() => window.testStreams.length), captures);
  await panel(b).getByRole('button', { name: 'Accept', exact: true }).click(); await Promise.all([connected(a), connected(b)]);
  for (const page of [a, b]) {
    await page.waitForFunction(async () => {
      const pc = window.testPCs.at(-1), report = await pc.getStats();
      return pc.getReceivers().some(r => r.track?.kind === 'video' && r.track.readyState === 'live') && [...report.values()].some(r => r.type === 'inbound-rtp' && r.kind === 'video' && r.framesDecoded > 0);
    });
    await page.waitForFunction(() => document.querySelector('.remote-video')?.videoWidth > 0 && document.querySelector('.local-video')?.videoWidth > 0);
  }
  await panel(a).getByRole('button', { name: 'Turn camera off', exact: true }).click();
  assert.ok(await a.evaluate(() => window.testStreams.at(-1).getVideoTracks().every(t => !t.enabled)));
  await panel(a).getByRole('button', { name: 'Turn camera on', exact: true }).click();
  assert.ok(await a.evaluate(() => window.testStreams.at(-1).getVideoTracks().every(t => t.enabled)));
  await a.screenshot({ path: 'test-results/call-video-desktop.png' });
  await panel(a).getByRole('button', { name: 'Minimalkan panggilan' }).click();
  await a.getByRole('button', { name: 'Network Monitor', exact: true }).click();
  await a.locator('.call-monitor').getByText('Rute Pair Aktif', { exact: true }).waitFor();
  await a.screenshot({ path: 'test-results/call-monitor.png' });
  await a.getByRole('button', { name: 'Chats', exact: true }).click();
  // Tab kedua tidak menerima undangan/stream atau mengambil sesi aktif.
  const extra = await context.newPage(); extra.setDefaultTimeout(12000);
  await extra.goto(browserUrl(bPort)); await extra.locator('.contact').filter({ hasText: 'Call-A' }).click();
  await extra.waitForFunction(() => document.querySelector('button[aria-label="Start voice call"]')?.disabled);
  assert.equal(await extra.evaluate(() => window.testStreams.length), 0);
  const busy = await api(bPort, '/call/signal', { callId: randomUUID(), from: aInfo.id, to: bInfo.id, type: 'invite', mediaType: 'voice' });
  assert.equal(busy.result, 'busy');
  await extra.close();
  await b.getByRole('button', { name: 'Aktifkan Dark Mode', exact: true }).click(); await b.setViewportSize({ width: 390, height: 844 });
  await b.screenshot({ path: 'test-results/call-video-mobile.png' });
  assert.ok(await b.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await api(aPort, `/api/peers/${bInfo.id}/remove`, {});
  await Promise.all([ended(a), ended(b)]); await clean(a); await clean(b);
  assert.equal((await api(bPort, '/api/calls/status')).active, null);
  assert.equal((await api(aPort, '/api/calls/history'))[0].reason, 'peer-removed');
  await api(aPort, '/api/peers/connect', { host: '127.0.0.1', port: bPort });
  await a.locator('.contact').filter({ hasText: 'Call-B' }).click();
  await b.setViewportSize({ width: 1366, height: 900 });
  console.log('PASS video: remote frames, camera toggle, selected candidate pair, multi-tab/busy, mobile, cleanup');
  // Batalkan sebelum diterima: kedua sisi berhenti tanpa capture baru.
  const beforeCancel = await b.evaluate(() => window.testStreams.length);
  await a.getByRole('button', { name: 'Start voice call', exact: true }).click(); await panel(b).getByRole('button', { name: 'Accept', exact: true }).waitFor();
  await panel(a).getByRole('button', { name: 'End call', exact: true }).click(); await Promise.all([ended(a), ended(b)]);
  assert.equal(await b.evaluate(() => window.testStreams.length), beforeCancel);
  // Dua start pada saat bersamaan boleh sama-sama busy; tidak pernah auto-accept.
  // Dispatch langsung: jangan menunggu tombol yang sengaja dinonaktifkan jika undangan lain sudah menang.
  await Promise.all([a, b].map(page => page.getByRole('button', { name: 'Start voice call', exact: true }).evaluate(button => button.click())));
  await pause(1000);
  // Busy/remote hangup dapat menutup panel antara pemeriksaan dan click Playwright.
  await Promise.all([a, b].map(page => page.evaluate(() => {
    const buttons = [...document.querySelectorAll('.call-panel button')];
    const button = buttons.find(b => b.textContent.trim() === 'Decline')
      || buttons.find(b => b.textContent.trim() === 'End call');
    button?.click();
  })));
  await Promise.all([ended(a), ended(b)]); await clean(a); await clean(b);
  // Izin pemanggil ditolak setelah peer menerima; track penerima harus dibersihkan.
  const deniedContext = await browser.newContext(); await deniedContext.grantPermissions([]);
  const denied = await deniedContext.newPage(); denied.setDefaultTimeout(12000); denied.on('pageerror', e => errors.push(e.message));
  await denied.goto(browserUrl(aPort)); await denied.locator('.contact').filter({ hasText: 'Call-B' }).click();
  await denied.getByRole('button', { name: 'Start voice call', exact: true }).click(); await panel(b).getByRole('button', { name: 'Accept', exact: true }).click();
  await Promise.all([ended(denied), ended(b)]);
  await panel(denied).getByText('Izin mikrofon/kamera ditolak. Periksa izin situs pada browser.', { exact: true }).waitFor();
  // Peer menerima alasan spesifik, bukan "Panggilan gagal pada peer".
  await panel(b).getByText('Peer menolak izin mikrofon/kamera.', { exact: true }).waitFor();
  assert.equal((await api(bPort, '/api/calls/history'))[0].reason, 'media-permission');
  await clean(b); await deniedContext.close();
  console.log('PASS cancel, simultaneous calls, denied permission and remote cleanup');
  // Timeout real 45 detik; tidak memalsukan status atau waktu backend.
  await a.getByRole('button', { name: 'Start voice call', exact: true }).click(); await panel(b).getByRole('button', { name: 'Accept', exact: true }).waitFor();
  console.log('Testing unanswered-call timeout (45 seconds)...');
  await Promise.all([panel(a).locator('.call-status').filter({ hasText: /^Ended/ }).waitFor({ timeout: 55000 }), panel(b).locator('.call-status').filter({ hasText: /^Ended/ }).waitFor({ timeout: 55000 })]);
  await clean(a); await clean(b);
  await b.close();
  await a.getByRole('button', { name: 'Start voice call', exact: true }).click(); await ended(a);
  await panel(a).getByText('Browser peer belum terbuka untuk menerima panggilan.', { exact: true }).waitFor();
  // Hentikan node tujuan sesungguhnya untuk menguji offline.
  const bChild = children.find(child => child.nodePort === bPort);
  const stopped = once(bChild, 'exit'); bChild.kill(); await stopped;
  await a.getByRole('button', { name: 'Start voice call', exact: true }).click(); await ended(a);
  await clean(a); assert.deepEqual(errors, []);
  assert.equal((await api(aPort, '/api/calls/status')).active, null);
  const history = await api(aPort, '/api/calls/history');
  for (const status of ['ended', 'declined', 'failed', 'missed']) assert.ok(history.some(h => h.status === status), status);
  const restartedPort = await start('Call-B');
  const persisted = await api(restartedPort, '/api/calls/history');
  assert.ok(persisted.some(h => h.mediaType === 'video' && h.reason === 'peer-removed'));
  await a.getByRole('button', { name: 'Call Log', exact: true }).click();
  await a.locator('.call-history').getByText('Riwayat panggilan', { exact: true }).waitFor();
  assert.ok(await a.locator('.call-history-row').count() >= 4);
  console.log('PASS actual timeout, browser unavailable, peer offline; no remaining media streams or JS errors');
} finally {
  await browser?.close();
  for (const child of children) if (child.exitCode === null && child.signalCode === null) { const done = once(child, 'exit'); child.kill(); await done; }
  rmSync(root, { recursive: true, force: true });
}
