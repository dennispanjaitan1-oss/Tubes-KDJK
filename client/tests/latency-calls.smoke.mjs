// Simulasi Hamachi relay yang lambat: semua HTTP antarnode lewat proxy TCP berdelay.
// Tetap uji lokal (satu laptop, media sintetis), bukan bukti uji antarlaptop.
import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer, connect } from 'node:net';
import assert from 'node:assert/strict';

const DELAY = Number(process.env.NEXA_TEST_DELAY_MS || 2000); // per arah; request antarnode ~4 detik
let delay = 0; // handshake awal tanpa delay, sesudahnya semua lalu lintas antarnode tertunda
const root = mkdtempSync(join(tmpdir(), 'nexa-latency-')), children = [], proxies = [], errors = [];
let browser;
const pause = ms => new Promise(r => setTimeout(r, ms));
async function freePort() {
  const s = createServer(); s.listen(0, '127.0.0.1'); await once(s, 'listening');
  const port = s.address().port; await new Promise(r => s.close(r)); return port;
}
async function api(port, path, body) {
  const r = await fetch(`http://127.0.0.1:${port}${path}`, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const json = await r.json(); assert.ok(r.ok, `${path}: ${r.status} ${json.error || ''}`); return json;
}
async function start(name) {
  const port = await freePort();
  const child = spawn(process.execPath, ['src/manual.js'], { cwd: new URL('../../server/', import.meta.url), env: { ...process.env, NODE_HTTPS_ENABLED: 'false', NODE_PORT: String(port), NODE_HOST: '127.0.0.1', NODE_ADDRESS: '', NODE_DATA_DIR: join(root, name), NODE_NAME: name }, stdio: 'ignore' });
  children.push(child);
  for (let i = 0; i < 100; i++) { try { await api(port, '/api/node/info'); return port; } catch { await pause(50); } }
  throw Error('Node gagal start');
}
// Setiap potongan data ditunda DELAY ms; urutan tetap terjaga.
async function delayProxy(target) {
  const server = createServer(client => {
    const upstream = connect(target, '127.0.0.1');
    const pipe = (from, to) => {
      from.on('data', d => setTimeout(() => to.writable && to.write(d), delay));
      from.on('end', () => setTimeout(() => to.end(), delay));
      from.on('error', () => to.destroy());
    };
    pipe(client, upstream); pipe(upstream, client);
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening'); proxies.push(server);
  return server.address().port;
}

try {
  const names = ['Lat-A', 'Lat-B', 'Lat-C'];
  const ports = await Promise.all(names.map(start));
  const viaProxy = await Promise.all(ports.map(delayProxy));
  // Kedua arah disimpan memakai port proxy, jadi semua sinyal antarnode tertunda.
  for (let i = 0; i < ports.length; i++) for (let j = 0; j < ports.length; j++) if (i !== j) await api(ports[i], '/api/peers/connect', { host: '127.0.0.1', port: viaProxy[j] });
  delay = DELAY;
  const t0 = Date.now();
  const infos = await Promise.all(ports.map(p => api(p, '/api/node/info')));
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-fake-device-for-media-stream'] });
  const context = await browser.newContext({ permissions: ['microphone', 'camera'], viewport: { width: 1366, height: 900 } });
  const pages = [];
  for (const port of ports) {
    const page = await context.newPage(); page.setDefaultTimeout(20000);
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${port}`); pages.push(page);
  }
  const [a, b, c] = pages;
  const panel = page => page.getByRole('dialog', { name: 'Panggilan pribadi' });
  const status = page => panel(page).locator('.call-status').textContent();
  const toasts = page => page.locator('[data-sonner-toast]').allTextContents();

  // 1. Video call pribadi A -> B.
  await a.locator('.contact').filter({ hasText: 'Lat-B' }).click();
  await a.getByRole('button', { name: 'Start video call', exact: true }).click();
  await panel(b).getByRole('button', { name: 'Accept', exact: true }).waitFor({ timeout: 30000 });
  const started = Date.now();
  await panel(b).getByRole('button', { name: 'Accept', exact: true }).click();
  const deadline = Date.now() + 70000;
  let sa = '', sb = '';
  while (Date.now() < deadline) {
    [sa, sb] = [await status(a).catch(() => ''), await status(b).catch(() => '')];
    if (/^(Connected|Failed|Ended)/.test(sa) && /^(Connected|Failed|Ended)/.test(sb)) break;
    await pause(500);
  }
  const elapsed = Math.round((Date.now() - started) / 1000);
  if (!/^Connected/.test(sa) || !/^Connected/.test(sb)) {
    throw Error(`FAIL private video (delay ${DELAY} ms/arah) setelah ${elapsed}s: A="${sa}" B="${sb}" toastA=${JSON.stringify(await toasts(a))} toastB=${JSON.stringify(await toasts(b))}`);
  }
  console.log(`PASS private video call tersambung dengan delay ${DELAY} ms/arah dalam ${elapsed}s`);
  await panel(a).getByRole('button', { name: 'End call', exact: true }).click();
  await pause(DELAY * 4);
  for (const port of ports.slice(0, 2)) assert.equal((await api(port, '/api/calls/status')).active, null, 'status busy tertinggal');
  console.log('PASS setelah panggilan berakhir tidak ada status busy tertinggal');

  // 2. VC grup 3 peserta.
  const { group } = await api(ports[0], '/api/groups', { name: 'Grup Lambat', memberIds: infos.slice(1).map(i => i.id) });
  for (const port of ports.slice(1)) for (let i = 0; i < 80 && !(await api(port, '/api/groups')).some(g => g.id === group.id); i++) await pause(250);
  for (const page of pages) await page.locator('.contact').filter({ hasText: 'Grup Lambat' }).click();
  const gpanel = page => page.getByRole('dialog', { name: 'Panggilan grup' });
  await a.getByRole('button', { name: 'Start group video call', exact: true }).click();
  for (const page of [b, c]) await gpanel(page).getByRole('button', { name: 'Gabung', exact: true }).click({ timeout: 40000 });
  const gstart = Date.now();
  const linkStates = page => page.evaluate(() => [...document.querySelectorAll('.group-tile figcaption')].map(e => e.textContent));
  let ok = false;
  while (Date.now() - gstart < 80000) {
    const all = await Promise.all(pages.map(p => p.evaluate(() => [...document.querySelectorAll('.group-tile video')].filter(v => v.videoWidth > 0).length)));
    if (all.every(n => n >= 3)) { ok = true; break; } // video sendiri + 2 peserta
    await pause(1000);
  }
  if (!ok) throw Error(`FAIL group video 3 peserta: tiles=${JSON.stringify(await Promise.all(pages.map(linkStates)))} toasts=${JSON.stringify(await Promise.all(pages.map(toasts)))}`);
  console.log(`PASS VC grup 3 peserta, semua menerima video peserta lain dalam ${Math.round((Date.now() - gstart) / 1000)}s`);
  for (const page of pages) await gpanel(page).getByRole('button', { name: 'Keluar', exact: true }).click().catch(() => {});
  assert.deepEqual(errors, []);
  console.log(`PASS 0 pageerror (setup ${t0 ? 'ok' : ''})`);
} finally {
  await browser?.close();
  for (const p of proxies) p.close();
  for (const child of children) child.kill();
  await pause(300);
  rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}
