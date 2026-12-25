import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { caiuNoCaminho, lerJson, semJson } from './resposta.mjs';
import { enviar, pegar } from './agente-api.mjs';

test('semJson: tunnel error during restart asks to wait; rest still points at server', () => {
  for (const s of [502, 503, 504]) assert.match(semJson(s), /reiniciando/);
  for (const s of [500, 404, 200]) assert.match(semJson(s), /O painel não respondeu/);
});

test('caiuNoCaminho: tunnel error page (includes 524 of 100 s cut); dashboard error not', () => {
  for (const s of [502, 503, 504, 520, 522, 524]) assert.equal(caiuNoCaminho(s), true);
  for (const s of [500, 404, 401, 200]) assert.equal(caiuNoCaminho(s), false);
});

const PAGINA_DO_TUNEL = '<!DOCTYPE html><title>502: Bad gateway</title>';
test('lerJson: dashboard JSON; tunnel error page becomes sentence and status; cancelled stays cancelled', async () => {
  assert.deepEqual(await lerJson(new Response('{"erro":"x"}', { status: 409 })), { erro: 'x' });
  await assert.rejects(lerJson(new Response(PAGINA_DO_TUNEL, { status: 502 })), (e) => e.status === 502 && e.message === semJson(502));
  const cancelado = Object.assign(new Error('parou'), { name: 'AbortError' });
  await assert.rejects(lerJson({ status: 200, json: async () => { throw cancelado; } }), (e) => e === cancelado);
});

test('agente-api: dashboard sentence, or tunnel one when not dashboard answered', async (t) => {
  let resposta; t.mock.method(globalThis, 'fetch', async () => resposta());
  resposta = () => new Response(JSON.stringify({ erro: 'A Composio não respondeu.', codigo: 'x' }), { status: 500 });
  await assert.rejects(enviar('/api/x', 'c', {}), (e) => e.status === 500 && e.codigo === 'x' && e.message === 'A Composio não respondeu.');
  resposta = () => new Response(PAGINA_DO_TUNEL, { status: 502 });
  await assert.rejects(pegar('/api/x'), (e) => e.status === 502 && e.message === semJson(502));
  resposta = () => { throw new TypeError('Failed to fetch'); };
  await assert.rejects(pegar('/api/x'), (e) => e.status === 0 && e.message === 'O painel não respondeu.');
});

// entrar.js stays out: page of who has not entered, without translated sentences.
test('no screen reads tunnel error page as empty object', () => {
  const pasta = import.meta.dirname, vazias = [];
  for (const f of readdirSync(pasta).filter((f) => /\.m?js$/.test(f) && !f.endsWith('.test.mjs') && f !== 'entrar.js'))
    readFileSync(join(pasta, f), 'utf8').split('\n').forEach((l, i) => { if (/\.json\(\)\.catch\(\(\) ?=> ?\(\{\}\)\)(?!\)\.(?:itens|avisos|pendencias))/.test(l)) vazias.push(`${f}:${i + 1}`); });
  assert.deepEqual(vazias, []);
});
