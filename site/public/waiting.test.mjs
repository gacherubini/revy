// acaoComEtapas: what status region shows while create, save or delete runs, reading progress route.
import test from 'node:test';
import assert from 'node:assert/strict';
import { acaoComEtapas } from './waiting.mjs';

const regiao = () => ({ innerHTML: '', replaceChildren() { this.innerHTML = ''; } });
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));
// Progress route returns `etapa.atual`; keeps read requests.
function andamento(t) {
  const etapa = { atual: null, lidos: [] };
  const antes = globalThis.fetch;
  globalThis.fetch = async (url) => { etapa.lidos.push(url); return { json: async () => ({ etapa: etapa.atual }) }; };
  t.after(() => { globalThis.fetch = antes; });
  return etapa;
}

test('shows ring and first step at once, swaps to server text and empties at end', async (t) => {
  const etapa = andamento(t), r = regiao();
  let soltar, pedido;
  const feito = acaoComEtapas(r, (p) => { pedido = p; return new Promise((ok) => { soltar = ok; }); }, { primeira: 'Guardando o agente…' });
  assert.match(r.innerHTML, /class="anel"/);
  assert.match(r.innerHTML, /Guardando o agente…/);
  assert.match(pedido, /^[A-Za-z0-9-]{8,64}$/);
  etapa.atual = { chave: 'validar', texto: 'Validando com o gateway…' };
  await pausa(650);
  assert.match(r.innerHTML, /Validando com o gateway…/);
  assert.match(r.innerHTML, /O gateway confere a config inteira antes de ligar o agente\./);
  assert.ok(etapa.lidos.every((u) => u === `/api/agentes/andamento?pedido=${pedido}`));
  soltar({ id: 'vendas' });
  assert.deepEqual(await feito, { id: 'vendas' });
  assert.equal(r.innerHTML, '');
  const lidas = etapa.lidos.length; await pausa(650);
  assert.equal(etapa.lidos.length, lidas, 'parou de ler depois do fim');
});

test('send error: region empties, error reaches caller', async (t) => {
  andamento(t); const r = regiao();
  await assert.rejects(acaoComEtapas(r, async () => { throw new Error('O gateway recusou o agente novo; nada foi salvo.'); }, { primeira: 'Guardando o agente…' }), /recusou/);
  assert.equal(r.innerHTML, '');
});

test('failing progress read does not stop action: last text stays', async (t) => {
  const antes = globalThis.fetch; globalThis.fetch = async () => { throw new Error('rede'); }; t.after(() => { globalThis.fetch = antes; });
  const r = regiao(); let soltar;
  const feito = acaoComEtapas(r, () => new Promise((ok) => { soltar = ok; }), { primeira: 'Apagando o agente…' });
  await pausa(650);
  assert.match(r.innerHTML, /Apagando o agente…/);
  soltar('ok'); assert.equal(await feito, 'ok');
});

test('no ring: text only (New agent puts ring around portrait)', async (t) => {
  andamento(t); const r = regiao(); let soltar;
  const feito = acaoComEtapas(r, () => new Promise((ok) => { soltar = ok; }), { primeira: 'Guardando o agente…', anel: false });
  assert.doesNotMatch(r.innerHTML, /class="anel"/);
  assert.match(r.innerHTML, /Guardando o agente…/);
  soltar(); await feito;
});

test('keep: right, ring stays until page changes; wrong, leaves as always', async (t) => {
  andamento(t); const r = regiao();
  await acaoComEtapas(r, async () => 'ok', { primeira: 'Apagando o agente…', manter: true });
  assert.match(r.innerHTML, /class="anel"/);
  await assert.rejects(acaoComEtapas(r, async () => { throw new Error('não'); }, { primeira: 'Apagando o agente…', manter: true }));
  assert.equal(r.innerHTML, '');
});
