import test from 'node:test';
import assert from 'node:assert/strict';
import { esquecer, lerJunto } from './leitura-junta.mjs';

const servidor = () => {
  const pedidos = [];
  let n = 0;
  const buscar = async (url) => { pedidos.push(url); n++; return new Response(JSON.stringify({ n }), { status: 200, headers: { 'content-type': 'application/json' } }); };
  return { pedidos, buscar };
};

test('lerJunto: same read asked together gets same request, each its own Response', async () => {
  const s = servidor();
  const [a, b, c] = await Promise.all([lerJunto('/x1', { buscar: s.buscar }), lerJunto('/x1', { buscar: s.buscar }), lerJunto('/y1', { buscar: s.buscar })]);
  assert.deepEqual(s.pedidos, ['/x1', '/y1']);
  assert.deepEqual(await a.json(), await b.json()); // dois corpos lidos: Responses diferentes
  assert.equal(c.status, 200);
});

test('lerJunto: within window uses returned; after, goes to network', async () => {
  const s = servidor();
  await lerJunto('/x2', { buscar: s.buscar, janela: 30 });
  await lerJunto('/x2', { buscar: s.buscar, janela: 30 });
  assert.equal(s.pedidos.length, 1);
  await new Promise((r) => setTimeout(r, 60));
  assert.deepEqual(await (await lerJunto('/x2', { buscar: s.buscar, janela: 30 })).json(), { n: 2 });
  assert.equal(s.pedidos.length, 2);
});

test('lerJunto: network failure not stored', async () => {
  let vez = 0;
  const buscar = async () => { if (++vez === 1) throw new Error('sem rede'); return new Response('{}', { status: 200 }); };
  await assert.rejects(lerJunto('/x3', { buscar }));
  assert.equal((await lerJunto('/x3', { buscar })).status, 200);
});

test('lerJunto: error status and body pass to all (401, 403)', async () => {
  const buscar = async () => new Response('{"erro":"só o dono"}', { status: 403, headers: { 'content-type': 'application/json' } });
  const r = await lerJunto('/x4', { buscar });
  assert.equal(r.status, 403); assert.equal(r.ok, false); assert.deepEqual(await r.json(), { erro: 'só o dono' });
});

test('esquecer: who changed resource reads again, even within window', async () => {
  const s = servidor();
  await lerJunto('/x5', { buscar: s.buscar }); esquecer('/x5');
  assert.deepEqual(await (await lerJunto('/x5', { buscar: s.buscar })).json(), { n: 2 });
});
