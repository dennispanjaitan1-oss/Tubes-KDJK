// Requires existing trusted certificates; no certificate generation or TLS bypass.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { request } from 'node:https';
import { once } from 'node:events';
import { io } from 'socket.io-client';

assert.ok(process.env.NEXA_TEST_CA, 'Set NEXA_TEST_CA to the public mkcert rootCA.pem');
const ca = readFileSync(process.env.NEXA_TEST_CA);
const root = mkdtempSync(join(tmpdir(), 'nexa-https-'));
const cwd = new URL('../../server/', import.meta.url);
const sockets = [];
let child;
async function freePort() {
  const s = createServer(); s.listen(0, '127.0.0.1'); await once(s, 'listening');
  const port = s.address().port; await new Promise(done => s.close(done)); return port;
}
const httpPort = await freePort(), httpsPort = await freePort();
const env = { ...process.env, NODE_HOST: '127.0.0.1', NODE_ADDRESS: '', NODE_DATA_DIR: root,
  NODE_PORT: String(httpPort), NODE_HTTPS_ENABLED: 'true', NODE_HTTPS_PORT: String(httpsPort) };
function tlsApi(path, body) {
  return new Promise((resolve, reject) => {
    const req = request(`https://127.0.0.1:${httpsPort}${path}`, { ca, method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json' } }, res => {
      let text = ''; res.on('data', b => text += b); res.on('end', () => {
        try { assert.equal(res.statusCode, 200); resolve(JSON.parse(text)); } catch (e) { reject(e); }
      });
    });
    req.on('error', reject); req.end(body ? JSON.stringify(body) : undefined);
  });
}
const httpInfo = async () => (await fetch(`http://127.0.0.1:${httpPort}/api/node/info`)).json();
try {
  const missing = spawnSync(process.execPath, ['src/manual.js'], { cwd, env: { ...env, NODE_TLS_CERT: join(root, 'missing.pem') }, encoding: 'utf8' });
  assert.notEqual(missing.status, 0); assert.match(missing.stderr, /HTTPS aktif tetapi sertifikat\/key tidak dapat dibaca/);
  const collision = spawnSync(process.execPath, ['src/manual.js'], { cwd, env: { ...env, NODE_HTTPS_PORT: String(httpPort) }, encoding: 'utf8' });
  assert.notEqual(collision.status, 0); assert.match(collision.stderr, /berbeda dari NODE_PORT/);
  child = spawn(process.execPath, ['src/manual.js'], { cwd, env, stdio: 'ignore' });
  let info;
  for (let i = 0; i < 100; i++) {
    try { info = await tlsApi('/api/node/info'); break; } catch { await new Promise(done => setTimeout(done, 50)); }
  }
  assert.ok(info, 'HTTPS node started with verified certificate');
  assert.deepEqual(await httpInfo(), info); assert.equal(info.port, httpPort);
  for (const [url, transports] of [
    [`http://127.0.0.1:${httpPort}`, ['websocket']],
    [`https://127.0.0.1:${httpsPort}`, ['websocket']],
    [`https://127.0.0.1:${httpsPort}`, ['polling']]
  ]) {
    const s = io(url, { transports, ca, reconnection: false, timeout: 5000 }); sockets.push(s);
    await Promise.race([once(s, 'connect'), once(s, 'connect_error').then(([e]) => { throw e; })]);
  }
  const events = sockets.map(s => once(s, 'node', { signal: AbortSignal.timeout(5000) }));
  await tlsApi('/api/node/profile', { name: 'HTTPS shared node' });
  for (const [event] of await Promise.all(events)) { assert.equal(event.id, info.id); assert.equal(event.name, 'HTTPS shared node'); }
  assert.equal((await httpInfo()).name, 'HTTPS shared node');
  assert.deepEqual(await tlsApi('/api/node/info'), await httpInfo());
  console.log('PASS verified TLS, same identity/database, HTTP + WSS + HTTPS polling shared events, missing certificate and conflicting port errors');
} finally {
  sockets.forEach(s => s.close());
  if (child && child.exitCode === null && child.signalCode === null) { const done = once(child, 'exit'); child.kill(); await done; }
  rmSync(root, { recursive: true, force: true });
}
