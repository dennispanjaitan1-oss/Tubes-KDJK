// Opt-in TLS coverage for the existing smoke suites; never bypass certificate validation.
import { createServer } from 'node:net';
import { once } from 'node:events';
import assert from 'node:assert/strict';
const ports = new Map();
export const tlsTest = process.env.NEXA_TEST_HTTPS === 'true';
export async function tlsEnv(httpPort) {
  if (!tlsTest) return { NODE_HTTPS_ENABLED: 'false' };
  const server = createServer(); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const port = server.address().port; await new Promise(done => server.close(done));
  ports.set(httpPort, port);
  return { NODE_HTTPS_ENABLED: 'true', NODE_HTTPS_PORT: String(port) };
}
export const browserUrl = port => tlsTest ? `https://127.0.0.1:${ports.get(port)}` : `http://127.0.0.1:${port}`;
export async function verifyHttps(page, port) {
  if (!tlsTest) return;
  assert.equal(await page.evaluate(() => window.isSecureContext), true);
  const http = await (await fetch(`http://127.0.0.1:${port}/api/node/info`)).json();
  const https = await page.evaluate(async () => (await fetch('/api/node/info')).json());
  assert.deepEqual(https, http); // Includes the advertised HTTP peer port.
  const updated = await page.evaluate(async name => (await fetch('/api/node/profile', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name })
  })).json(), http.name);
  assert.equal(updated.id, http.id);
  assert.equal((await (await fetch(`http://127.0.0.1:${port}/api/node/info`)).json()).name, updated.name);
}
export function watchHttps(context, errors) {
  if (!tlsTest) return;
  context.on('request', request => { if (request.url().startsWith('http:')) errors.push(`Mixed content: ${request.url()}`); });
  context.on('page', page => {
    page.on('websocket', socket => { if (!socket.url().startsWith('wss:')) errors.push(`Insecure socket: ${socket.url()}`); });
    page.on('console', message => { if (/mixed content/i.test(message.text())) errors.push(message.text()); });
  });
}
