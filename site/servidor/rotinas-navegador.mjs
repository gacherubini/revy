// The browser of the Routines screen tests (rotinas-layout and rotina-pagina-layout).
// Real server with the fake data of rotinas-fixture.mjs; the PC's Chrome through Playwright, in the mold of memoria-layout.test.mjs.
import test from 'node:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { encontrarChrome } from '../../ops/arquivos/arquivos.mjs';
import { criarServidor } from './server.mjs';
import { arquivoCrons } from '../../ops/comum/caminhos.mjs';
import { definirSenha } from '../../ops/pessoas/senha.mjs';
import { filaEmMemoria } from '../../ops/rotinas/fila.mjs';
import { AGORA, LOG, montarWorkspace } from './rotinas-fixture.mjs';

export const CHROME = encontrarChrome();
// One Chrome per file and one context per test: opening Chrome on each test was a good part of the check time.
let navegador;
test.after(async () => { await navegador?.close(); });
export const EVENTO = {
  id: 'ev', pessoa: 'ana', nome: 'Review das PRs do caixa-de-ferramentas', pedido: 'Revise a PR em inglês e deixe um rascunho de review.', enviaPara: ['rotinas'],
  gatilho: { tipo: 'github', alvo: 'prs', consulta: 'repo:AcmeLabs/caixa-de-ferramentas review-requested:@me', semRascunho: true, semBot: true },
  executor: { tipo: 'claude-code', conta: 'trabalho', repo: 'AcmeLabs/caixa-de-ferramentas' },
  entrega: 'review',
};
export const LOG_EVENTO = [
  ...LOG,
  { quando: '2026-12-07T13:10:00.000Z', id: 'ev', pessoa: 'ana', erro: 'leitura da fonte falhou' },
  { quando: '2026-12-07T13:20:00.000Z', id: 'ev', pessoa: 'ana', destino: 'rotinas', entregue: true },
];

// One server, one Chrome, one context in Tokyo (a time computed in the browser zone would break 09:00 and 07:30).
export async function abrir(t, { modulos = { rotinas: true }, largura = 1440, agora = AGORA, crons, log, rotas = {}, caminho = '/rotinas', fila = filaEmMemoria(), agentes, escuro = false } = {}) {
  const opcoes = { modulos };
  if (crons !== undefined) opcoes.crons = crons;
  if (log !== undefined) opcoes.log = log;
  const raiz = montarWorkspace(t, opcoes);
  if (agentes) writeFileSync(join(raiz, 'config', 'agentes.json'), JSON.stringify({ agentes }));
  definirSenha(raiz, 'ana', 'senha-da-ana-123');
  const s = criarServidor({ raiz, fila, senha: 'x', agora: () => agora, sincronizar: () => ({ status: 'ok' }), pausaSync: 0, env: {} });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${s.address().port}`;
  const e = await fetch(url + '/entrar', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ usuario: 'ana', senha: 'senha-da-ana-123' }) });
  const [nome, valor] = e.headers.get('set-cookie').split(';')[0].split('=');
  navegador ??= await chromium.launch({ executablePath: CHROME, headless: true, args: ['--lang=pt-BR'] });
  const contexto = await navegador.newContext({ viewport: { width: largura, height: 900 }, timezoneId: 'Asia/Tokyo', locale: 'pt-BR', reducedMotion: 'reduce', ...(escuro && { colorScheme: 'dark' }) });
  t.after(async () => { await contexto.close(); s.closeAllConnections(); await new Promise((ok) => s.close(ok)); });
  await contexto.addCookies([{ name: nome, value: valor, url }]);
  if (escuro) await contexto.addInitScript(() => localStorage.setItem('revy-tema', 'dark'));
  const p = await contexto.newPage();
  // The fixed clock for Date.now() but not the timers: no test waits for the 60 s reread.
  await p.clock.setFixedTime(new Date(agora));
  for (const [padrao, resposta] of Object.entries(rotas)) await p.route(padrao, (r) => r.fulfill(resposta));
  await p.goto(url + caminho);
  if (caminho.startsWith('/rotinas')) await p.locator('#rotinas[aria-busy="false"]').waitFor();
  return { p, raiz, url, cookie: `${nome}=${valor}` };
}
export const semRolagem = (p) => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const crons = (raiz) => JSON.parse(readFileSync(arquivoCrons(raiz), 'utf8'));
export const lerRotina = (raiz, id) => crons(raiz).find((c) => c.id === id);
export const MOD_EVENTO = { rotinas: true, rotinasEvento: true };
export const PR = { titulo: "recruiters can edit a candidate's source", url: 'https://github.com/AcmeLabs/caixa-de-ferramentas/pull/519', github: { slug: 'AcmeLabs/caixa-de-ferramentas', numero: 519, autor: 'ana' } };
export async function itemNaFila(fila, id, dados, estado, terminou, motivo = null, rotina = 'ev') {
  await fila.registrar(rotina, [{ id, resumo: {}, ...dados }], { estado: 'fila', agora: terminou - 1000 });
  await fila.tomar(rotina, id, terminou - 1000);
  await fila.concluir(rotina, id, { estado, motivo, agora: terminou });
}
