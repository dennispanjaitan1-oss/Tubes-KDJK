// Edit & hapus pesan lewat UI, dua node lokal.
import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer } from 'node:net';
import assert from 'node:assert/strict';

const root = mkdtempSync(join(tmpdir(), 'nexa-messages-')), children = [], errors = [];
let browser;
const pause = ms => new Promise(r => setTimeout(r, ms));
async function api(port, path, body) {
  const r = await fetch(`http://127.0.0.1:${port}${path}`, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  assert.ok(r.ok, `${path}: ${r.status}`); return r.json();
}
async function start(name) {
  const socket = createServer(); socket.listen(0, '127.0.0.1'); await once(socket, 'listening');
  const port = socket.address().port; await new Promise(r => socket.close(r));
  children.push(spawn(process.execPath, ['src/manual.js'], { cwd: new URL('../../server/', import.meta.url), env: { ...process.env, NODE_HTTPS_ENABLED: 'false', NODE_PORT: String(port), NODE_HOST: '127.0.0.1', NODE_ADDRESS: '', NODE_DATA_DIR: join(root, name), NODE_NAME: name }, stdio: 'ignore' }));
  for (let i = 0; i < 200; i++) { try { await api(port, '/api/node/info'); return port; } catch { await pause(50); } }
  throw Error('Node gagal start');
}
try {
  const [aPort, bPort] = await Promise.all([start('Msg-A'), start('Msg-B')]);
  await api(aPort, '/api/peers/connect', { host: '127.0.0.1', port: bPort });
  const b1 = await api(bPort, '/api/node/info');
  for (const content of ['pesan satu', 'pesan dua']) await api(aPort, '/api/messages', { to: b1.id, content });
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const open = async (port, peer) => {
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
    page.setDefaultTimeout(12000); page.on('pageerror', e => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${port}`);
    await page.locator('.contact').filter({ hasText: peer }).click();
    return page;
  };
  const a = await open(aPort, 'Msg-B'), b = await open(bPort, 'Msg-A');
  const line = (page, text) => page.locator('.message-line').filter({ hasText: text });
  await line(b, 'pesan satu').waitFor();
  assert.equal(await b.getByRole('button', { name: 'Ubah pesan' }).count(), 0);

  await line(a, 'pesan satu').getByRole('button', { name: 'Ubah pesan' }).click();
  await a.getByLabel('Edit pesan', { exact: true }).fill('sudah diubah');
  await a.getByRole('button', { name: 'Simpan', exact: true }).click();
  await line(b, 'sudah diubah').getByText('diedit', { exact: true }).waitFor();

  await line(a, 'pesan dua').getByRole('button', { name: 'Hapus pesan' }).click();
  await a.getByRole('button', { name: 'Hapus untuk semua' }).click();
  await line(b, 'Pesan dihapus').waitFor(); await line(a, 'Pesan dihapus').waitFor();
  await b.locator('.contact').filter({ hasText: 'Pesan dihapus' }).waitFor();

  await line(b, 'sudah diubah').getByRole('button', { name: 'Hapus pesan' }).click();
  assert.equal(await b.getByRole('button', { name: 'Hapus untuk semua' }).count(), 0);
  await b.getByRole('button', { name: 'Hapus untuk saya' }).click();
  await line(b, 'sudah diubah').waitFor({ state: 'detached' });
  await line(a, 'sudah diubah').waitFor();
  await line(a, 'sudah diubah').getByRole('button', { name: 'Ubah pesan' }).click();
  await a.waitForTimeout(400);
  mkdirSync('test-results', { recursive: true });
  await a.screenshot({ path: 'test-results/message-edit.png' });
  await a.keyboard.press('Escape');
  await a.getByLabel('Edit pesan', { exact: true }).waitFor({ state: 'detached' });
  await a.setViewportSize({ width: 390, height: 844 });
  assert.ok(await a.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual(errors, []);
  console.log('PASS edit, hapus untuk semua, hapus untuk saya; 0 pageerror');
} finally {
  await browser?.close();
  for (const child of children) if (child.exitCode === null && child.signalCode === null) { const done = once(child, 'exit'); child.kill(); await done; }
  rmSync(root, { recursive: true, force: true });
}
