// Dashboard opening from what browser stored (site/publico/sw.js, sw-cache.js and pegar-rapido.mjs), in real Chrome:
// second visit shows stored data before network answers and then new; /sair leaves nothing of person;
// page redirecting to /entrar is not stored.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { encontrarChrome } from '../../ops/arquivos/arquivos.mjs';
import { arquivoAgentes, arquivoComposioContas, relativo } from '../../ops/comum/caminhos.mjs';
import { definirSenha } from '../../ops/pessoas/senha.mjs';
import { registroEmMemoria } from '../../ops/aprovacao/aprovacao.mjs';
import { criarServidor } from './server.mjs';

const CHROME = encontrarChrome();
// One Chrome per file and one context per test: opening Chrome per test was good part of check time.
let navegador;
test.after(async () => { await navegador?.close(); });
delete process.env.BRAIN_DB_URL;
const sem = { skip: !CHROME, timeout: 90_000 };
const agente = (nome, personagem) => ({ nome, personagem, faz: 'Cuida.', instrucoes: '', modelo: 'claude', contas: [], criadoEm: '2026-12-01T00:00:00.000Z' });

async function subir(t) {
  const raiz = await mkdtemp(join(tmpdir(), 'rapido-')); t.after(() => rm(raiz, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  await mkdir(join(raiz, 'config'), { recursive: true }); await mkdir(join(raiz, 'estado'), { recursive: true }); await writeFile(join(raiz, '.env'), '');
  await writeFile(join(raiz, relativo.pessoas), JSON.stringify({ ana: { dono: true } }));
  await writeFile(arquivoComposioContas(raiz), JSON.stringify({ migrado: true, contas: {} }));
  const agentes = (lista) => writeFile(arquivoAgentes(raiz), JSON.stringify({ agentes: lista }));
  await agentes({ financas: agente('Finanças', 'financas') });
  definirSenha(raiz, 'ana', 'senha-da-ana-123');
  const s = criarServidor({ raiz, aprovacoes: registroEmMemoria(), agora: () => Date.now(), buscar: async () => ({ json: async () => ({}) }) });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${s.address().port}`;
  navegador ??= await chromium.launch({ executablePath: CHROME, headless: true });
  const ctx = await navegador.newContext({ viewport: { width: 1280, height: 900 } });
  t.after(async () => { await ctx.close(); s.closeAllConnections(); await new Promise((r) => s.close(r)); });
  const p = await ctx.newPage();
  // Enters by form, like person: login sets session and its mark.
  await p.goto(url + '/entrar');
  await p.fill('[name=usuario]', 'ana'); await p.fill('[name=senha]', 'senha-da-ana-123');
  await Promise.all([p.waitForURL(url + '/'), p.press('[name=senha]', 'Enter')]);
  await p.waitForSelector('.equipe .eq-link');
  return { url, ctx, p, agentes };
}
// Cache names and, for each, stored addresses.
const guardado = (p) => p.evaluate(async () => {
  const saida = {};
  for (const n of await caches.keys()) saida[n] = (await (await caches.open(n)).keys()).map((r) => new URL(r.url).pathname + new URL(r.url).search);
  return saida;
});
// Waits service worker to control page and agent list to be stored.
async function prontoParaVoltar(p) {
  await p.evaluate(() => navigator.serviceWorker.ready);
  await p.waitForFunction(async () => {
    const dados = (await caches.keys()).find((n) => n.startsWith('painel-v1-dados-'));
    return dados && (await (await caches.open(dados)).match('/api/agentes')) && (await (await caches.open('painel-v1-paginas')).match(location.origin + '/'));
  });
}

test('segunda visita: a Equipe abre com a lista guardada antes da rede, e a lista nova entra quando a rede responde', sem, async (t) => {
  const { url, ctx, p, agentes } = await subir(t);
  await prontoParaVoltar(p);
  await agentes({ financas: agente('Finanças', 'financas'), agenda: agente('Agenda', 'agenda') });
  let soltar;
  const segura = new Promise((r) => { soltar = r; });
  await ctx.route('**/api/agentes', async (r) => { await segura; await r.continue(); });
  await p.goto(url + '/');
  await p.locator('.eq-link', { hasText: 'Finanças' }).waitFor();
  assert.equal(await p.locator('.eq-link', { hasText: 'Agenda' }).count(), 0, 'antes da rede: a lista guardada');
  // Page came from service worker (stored HTML), without waiting server.
  assert.ok(await p.evaluate(() => performance.getEntriesByType('navigation')[0].workerStart > 0), 'navegação pelo service worker');
  soltar();
  await p.locator('.eq-link', { hasText: 'Agenda' }).waitFor({ timeout: 10_000 });
  const visto = await guardado(p);
  const dados = Object.keys(visto).find((n) => n.startsWith('painel-v1-dados-'));
  assert.ok(visto[dados].includes('/api/agentes'));
  assert.ok(Object.values(visto).flat().every((e) => !/qr|andamento|esperar|parear|\/api\/tela|\/api\/whatsapp|\/api\/canal-whatsapp/.test(e)), 'nada da lista do nunca');
  // csrf not stored anywhere.
  const comCsrf = await p.evaluate(async (n) => { for (const r of await (await caches.open(n)).keys()) if ((await (await caches.match(r)).text()).includes('"csrf"')) return r.url; return null; }, dados);
  assert.equal(comCsrf, null);
});

test('sair não deixa página nem dado guardado; a página que cai no /entrar (302) não é guardada', sem, async (t) => {
  const { url, ctx, p } = await subir(t);
  await prontoParaVoltar(p);
  await p.goto(url + '/memoria'); await p.locator('#mem').waitFor();
  await p.evaluate(() => document.querySelector('form[action="/sair"]').requestSubmit());
  await p.waitForURL(url + '/entrar');
  let visto = await guardado(p);
  assert.deepEqual(Object.keys(visto).filter((n) => n === 'painel-v1-paginas' || n.startsWith('painel-v1-dados-')).flatMap((n) => visto[n]), [], `sobrou: ${JSON.stringify(visto)}`);
  assert.equal(await p.evaluate(() => document.cookie.includes('painel_vista=')), false);
  // Without session page redirects (302) to /entrar: nothing of it stored.
  await ctx.clearCookies();
  await p.goto(url + '/conexoes');
  await p.waitForURL(url + '/entrar');
  visto = await guardado(p);
  assert.equal((visto['painel-v1-paginas'] ?? []).includes('/conexoes'), false);
  assert.equal(Object.keys(visto).some((n) => n.startsWith('painel-v1-dados-')), false);
});
