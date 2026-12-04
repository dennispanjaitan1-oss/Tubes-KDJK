// Media sintetis Chrome, empat node lokal. Bukan uji perangkat/Hamachi fisik.
import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer } from 'node:net';
import assert from 'node:assert/strict';

const names = ['Grup-A', 'Grup-B', 'Grup-C', 'Grup-D'];
const root = mkdtempSync(join(tmpdir(), 'nexa-group-calls-')), children = [], errors = [];
let browser;
const pause = ms => new Promise(r => setTimeout(r, ms));
async function api(port, path, body) {
  const r = await fetch(`http://127.0.0.1:${port}${path}`, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  assert.ok(r.ok, `${path}: ${r.status}`); return r.json();
}
async function start(name) {
  const socket = createServer(); socket.listen(0, '127.0.0.1'); await once(socket, 'listening');
  const port = socket.address().port; await new Promise(r => socket.close(r));
  const child = spawn(process.execPath, ['src/manual.js'], { cwd: new URL('../../server/', import.meta.url), env: { ...process.env, NODE_HTTPS_ENABLED: 'false', NODE_PORT: String(port), NODE_HOST: '127.0.0.1', NODE_ADDRESS: '', NODE_DATA_DIR: join(root, name), NODE_NAME: name }, stdio: 'ignore' });
  children.push(child);
  for (let i = 0; i < 100; i++) { try { await api(port, '/api/node/info'); return port; } catch { await pause(50); } }
  throw Error('Node gagal start');
}
const panel = page => page.getByRole('dialog', { name: 'Panggilan grup' });
const button = (page, name) => panel(page).getByRole('button', { name, exact: true });
// Setiap peserta harus menerima frame video dari semua peserta lain.
// Polling di Node: waitForFunction tidak menunggu predikat async.
async function meshState(page) {
  return page.evaluate(async () => {
    const open = window.testPCs.filter(pc => pc.connectionState !== 'closed');
    const decoded = await Promise.all(open.map(async pc => [...(await pc.getStats()).values()].some(r => r.type === 'inbound-rtp' && r.kind === 'video' && r.framesDecoded > 0)));
    return { states: open.map(pc => pc.connectionState), decoded, widths: [...document.querySelectorAll('.group-tile video')].map(v => v.videoWidth), captions: [...document.querySelectorAll('.group-tile figcaption')].map(e => e.textContent) };
  });
}
async function mesh(pages) {
  const expected = pages.length - 1;
  for (const page of pages) {
    await page.bringToFront();
    let state;
    const ok = () => state.states.length === expected && state.states.every(x => x === 'connected') && state.decoded.every(Boolean)
      && state.widths.length === expected + 1 && state.widths.every(w => w > 2) && state.captions.every(c => !c.includes('menyambung'));
    for (let i = 0; i < 120; i++) { state = await meshState(page); if (ok()) break; await pause(250); }
    assert.ok(ok(), `Mesh ${expected + 1} peserta belum tersambung: ${JSON.stringify(state)}`);
  }
}
const clean = page => page.waitForFunction(() => window.testStreams.every(s => s.getTracks().every(t => t.readyState === 'ended')) && window.testPCs.every(pc => pc.connectionState === 'closed'));

try {
  const ports = await Promise.all(names.map(start));
  for (let i = 0; i < ports.length; i++) for (let j = i + 1; j < ports.length; j++) await api(ports[i], '/api/peers/connect', { host: '127.0.0.1', port: ports[j] });
  const infos = await Promise.all(ports.map(port => api(port, '/api/node/info')));
  const { group } = await api(ports[0], '/api/groups', { name: 'Tim Video', memberIds: infos.slice(1).map(i => i.id) });
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-fake-device-for-media-stream'] });
  const context = await browser.newContext({ permissions: ['microphone', 'camera'], viewport: { width: 1366, height: 900 } });
  await context.addInitScript(() => {
    window.testStreams = []; window.testPCs = [];
    const gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async options => { const stream = await gum(options); window.testStreams.push(stream); return stream; };
    const PC = window.RTCPeerConnection;
    window.RTCPeerConnection = class extends PC { constructor(...args) { super(...args); window.testPCs.push(this); } };
  });
  const pages = [];
  for (const port of ports) {
    const page = await context.newPage(); page.setDefaultTimeout(15000); page.on('pageerror', e => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${port}`);
    await page.locator('.contact').filter({ hasText: 'Tim Video' }).click();
    pages.push(page);
  }
  const [a, b, c, d] = pages;
  const startButton = page => page.getByRole('button', { name: 'Start group video call', exact: true });

  await startButton(a).click();
  for (const page of [b, c, d]) await button(page, 'Gabung').waitFor();
  for (const page of [b, c, d]) assert.equal(await page.evaluate(() => window.testStreams.length), 0);
  // Gabung hampir bersamaan: menguji tabrakan join/present.
  await Promise.all([b, c, d].map(page => button(page, 'Gabung').click()));
  await mesh(pages);
  mkdirSync('test-results', { recursive: true }); await a.screenshot({ path: 'test-results/group-call.png' });
  console.log('PASS 4 peserta: undangan, gabung bersamaan, video diterima di semua pasangan');

  // Panggilan pribadi ditolak selama panggilan grup berlangsung.
  const callId = crypto.randomUUID();
  const busy = await api(ports[1], '/call/signal', { callId, from: infos[0].id, to: infos[1].id, type: 'invite', mediaType: 'voice' });
  assert.equal(busy.result, 'busy');

  await button(d, 'Keluar').click(); await clean(d); await mesh([a, b, c]);
  await startButton(d).click(); await mesh(pages);
  console.log('PASS keluar tidak memutus peserta lain; gabung kembali masuk ke ruang yang sama; panggilan pribadi = busy');

  await d.close(); await mesh([a, b, c]);
  for (const page of [a, b, c]) await button(page, 'Keluar').click();
  for (const page of [a, b, c]) { await clean(page); await panel(page).waitFor({ state: 'detached' }); }

  // Tolak, lalu pemanggil batal sebelum diterima.
  await startButton(a).click(); await button(b, 'Gabung').waitFor(); await button(c, 'Gabung').waitFor();
  await button(b, 'Tolak').click(); await panel(b).waitFor({ state: 'detached' });
  await button(a, 'Keluar').click(); await panel(c).waitFor({ state: 'detached' });
  await startButton(b).click(); await button(a, 'Gabung').waitFor();
  await button(a, 'Gabung').click(); await mesh([a, b]);
  await button(a, 'Keluar').click(); await button(b, 'Keluar').click();
  await clean(a); await clean(b);
  const history = await api(ports[0], '/api/calls/history');
  assert.ok(history.length >= 3 && history.every(h => h.peerId === `group:${group.id}` && h.peerName === 'Tim Video' && h.endedAt));
  assert.equal(history[0].direction, 'incoming'); assert.equal(history[0].status, 'ended'); assert.ok(history[0].durationSeconds > 0);
  assert.equal(history[1].direction, 'outgoing'); assert.equal(history[1].status, 'cancelled');
  assert.ok((await api(ports[1], '/api/calls/history')).some(h => h.status === 'declined'));
  await a.getByRole('button', { name: 'Call Log', exact: true }).click();
  await a.locator('.call-history-row').first().waitFor();
  assert.equal(await a.locator('.call-history-row').count(), history.length);
  await a.screenshot({ path: 'test-results/call-log.png' });
  await a.setViewportSize({ width: 390, height: 844 });
  assert.ok(await a.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await a.screenshot({ path: 'test-results/call-log-mobile.png' });
  assert.deepEqual(errors, []);
  console.log('PASS tutup tab, tolak, batal, panggilan ulang, cleanup media; 0 pageerror');
} finally {
  await browser?.close();
  for (const child of children) if (child.exitCode === null && child.signalCode === null) { const done = once(child, 'exit'); child.kill(); await done; }
  rmSync(root, { recursive: true, force: true });
}
