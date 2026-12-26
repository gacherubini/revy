// The route that the MCP of a round calls: no cookie, only from this machine and with the token of the round.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { criarServidor } from './server.mjs';
import { erro } from '../../ops/common/util.mjs';

async function start(t, modulos = { openSource: true }) {
  const raiz = mkdtempSync(join(tmpdir(), 'open-source-route-'));
  mkdirSync(join(raiz, 'config')); mkdirSync(join(raiz, 'estado')); writeFileSync(join(raiz, '.env'), '');
  writeFileSync(join(raiz, 'config', 'pessoas.json'), JSON.stringify({ dona: { dono: true } }));
  writeFileSync(join(raiz, 'config', 'cliente.json'), JSON.stringify({ modulos }));
  const server = criarServidor({ raiz, senha: 'senha-de-teste-123' }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { await new Promise((ok) => { server.close(ok); server.closeAllConnections(); }); rmSync(raiz, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }); });
  const calls = [];
  server.openSource = { tool: async (...a) => { calls.push(a); if (a[1] !== 'good') throw erro(403, "this round isn't running"); if (a[2].name === 'boom') throw new Error('secret detail'); return { result: { ok: 1 } }; } };
  const call = (over = {}, path = '/api/open-source/round/7/tool') => fetch(`http://127.0.0.1:${server.address().port}${path}`, { method: 'POST', headers: { authorization: 'Bearer good', 'content-type': 'application/json' }, body: JSON.stringify({ name: 'read_thread', args: {} }), ...over });
  return { server, calls, call };
}

test('the right token reaches the tool of its round', async (t) => {
  const { calls, call } = await start(t), r = await call();
  assert.equal(r.status, 200); assert.deepEqual(await r.json(), { result: { ok: 1 } });
  assert.deepEqual(calls, [['7', 'good', { name: 'read_thread', args: {} }]]);
});

test('without a token, through a proxy, with GET, with a wrong token or with a broken body: refused', async (t) => {
  const { calls, call } = await start(t);
  assert.equal((await call({ headers: {} })).status, 403);
  assert.equal((await call({ headers: { authorization: 'Bearer good', 'x-forwarded-for': '1.2.3.4' } })).status, 403);
  assert.equal((await call({ method: 'GET', body: undefined })).status, 405);
  assert.equal((await call({ body: '{' })).status, 400);
  assert.equal(calls.length, 0);
  assert.equal((await call({ headers: { authorization: 'Bearer bad' } })).status, 403);
  assert.notEqual((await call({}, '/api/open-source/round/7x/tool')).status, 200);
});

test('an unexpected error says nothing of what happened', async (t) => {
  const r = await (await start(t)).call({ body: JSON.stringify({ name: 'boom', args: {} }) });
  assert.equal(r.status, 500); assert.doesNotMatch(await r.text(), /secret/);
});

test('with the module off, or before the background work starts, the route does not exist', async (t) => {
  assert.equal((await (await start(t, {})).call()).status, 404);
  const { server, call } = await start(t); server.openSource = null;
  assert.equal((await call()).status, 404);
});
