// /quadro page in browser: three lanes, cards, "Also running" line, finished, 390 px, rail and module off.
// Real server with fake pipeline; /api/esteira routes answered in browser (mold of conversa-agente-layout.test.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { encontrarChrome } from '../../ops/files/files.mjs';
import { criarServidor } from './server.mjs';
import { arquivoAgentes, arquivoPessoas } from '../../ops/common/paths.mjs';
import { definirSenha } from '../../ops/people/password.mjs';

const CHROME = encontrarChrome();
const sem = { skip: !CHROME, timeout: 60_000 };
const AGORA = Date.parse('2026-12-10T15:00:00Z');
const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const card = (numero, estado, extra = {}) => ({ numero, titulo: `Card ${numero}`, repo: 'gustavocardoso/app-a', estado, etapa: 'dev', volta: 0, conta: 'pessoal', motivo: null, pr: null, conversa: ID(numero), atualizado: new Date(AGORA - 5 * 60000).toISOString(), esperandoVoce: false, ...extra });
const CARDS = [
  card(1, 'grill', { etapa: 'grill', titulo: 'Pedido em conversa' }),
  card(2, 'travou', { titulo: 'Vai travar', volta: 2, conta: 'trabalho', motivo: 'npm test falhou: 3 testes' }),
  card(3, 'pr-pronta', { etapa: 'pr', titulo: 'Pronto para revisar' }),
  card(4, 'feito', { titulo: 'Já terminou' }),
];
const VPS = { conversas: [{ conversa: ID(9), texto: 'Revisar o deploy', desde: AGORA - 3 * 60000 }], rotinas: [] };

async function subir(t, { ligado = true } = {}) {
  const raiz = await mkdtemp(join(tmpdir(), 'quadro-')); t.after(() => rm(raiz, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  await mkdir(join(raiz, 'config'), { recursive: true }); await mkdir(join(raiz, 'estado'), { recursive: true }); await writeFile(join(raiz, '.env'), '');
  if (ligado) await writeFile(join(raiz, 'config', 'cliente.json'), JSON.stringify({ modulos: { desenvolvedor: true } }));
  await writeFile(arquivoPessoas(raiz), JSON.stringify({ ana: { dono: true } }));
  definirSenha(raiz, 'ana', 'senha-da-ana-123');
  await writeFile(arquivoAgentes(raiz), JSON.stringify({ agentes: { 'desenvolvedor-2': { nome: 'Desenvolvedor', personagem: 'trabalho', faz: 'Do pedido à PR', instrucoes: '', modelo: 'claude', contas: [], criadoEm: '2026-12-03T00:00:00Z', esteira: { chat: false, freios: { voltas: 4 } } } } }));
  const s = criarServidor({ raiz, senha: 'x', agora: () => AGORA, sincronizar: () => ({ status: 'ok' }), pausaSync: 0, banco: { consultar: async () => ({ rows: [] }) }, esteira: {} });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok)); t.after(() => new Promise((ok) => { s.closeAllConnections?.(); s.close(ok); }));
  const url = `http://127.0.0.1:${s.address().port}`;
  const e = await fetch(url + '/entrar', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ usuario: 'ana', senha: 'senha-da-ana-123' }) });
  return { url, cookie: e.headers.get('set-cookie').split(';')[0] };
}
let navegador;
test.after(async () => { await navegador?.close(); });
async function abrir(t, { largura = 1440, cards = CARDS, vps = VPS, relogio = false } = {}) {
  const srv = await subir(t);
  navegador ??= await chromium.launch({ executablePath: CHROME, headless: true });
  const ctx = await navegador.newContext({ viewport: { width: largura, height: 900 }, locale: 'pt-BR', reducedMotion: 'reduce' });
  t.after(() => ctx.close());
  const [nome, valor] = srv.cookie.split('=');
  await ctx.addCookies([{ name: nome, value: valor, url: srv.url }]);
  const p = await ctx.newPage(); const estado = { cards, vps, falhar: false, pedidos: 0 };
  p.on('pageerror', (e) => (estado.erros ??= []).push(e.message));
  await p.route('**/api/esteira/**', (rota) => {
    const u = new URL(rota.request().url());
    if (u.pathname === '/api/esteira/cards') { estado.pedidos++; if (estado.falhar) return rota.fulfill({ status: 500, contentType: 'application/json', body: '{"erro":"x"}' }); return rota.fulfill({ contentType: 'application/json', body: JSON.stringify({ cards: estado.cards }) }); }
    if (u.pathname === '/api/esteira/vps') return rota.fulfill({ contentType: 'application/json', body: JSON.stringify(estado.vps) });
    return rota.fulfill({ status: 404, body: '{}' });
  });
  if (relogio) await p.clock.install({ time: AGORA }); else await p.clock.setFixedTime(new Date(AGORA));
  await p.goto(srv.url + '/quadro?agente=desenvolvedor-2');
  await p.locator('#colunas .coluna, #quadro-vazio:not([hidden])').first().waitFor();
  return { p, estado, ...srv };
}
test('Claude Code (DeepSeek) card says model and no account; Claude Code one keeps account', sem, async (t) => {
  const ds = card(5, 'fazendo', { titulo: 'No DeepSeek', conta: null, modelo: 'claude-code-deepseek', modeloNome: 'Claude Code (DeepSeek)' });
  const cc = card(6, 'fazendo', { titulo: 'Na assinatura', conta: 'trabalho', modelo: 'claude-code', modeloNome: 'Claude Code' });
  const { p, estado } = await abrir(t, { cards: [ds, cc] });
  const meta = (titulo) => p.locator('.card', { hasText: titulo }).locator('.rodape').innerText();
  assert.match(await meta('No DeepSeek'), /Claude Code \(DeepSeek\)/);
  assert.doesNotMatch(await meta('No DeepSeek'), /pessoal/);
  assert.match(await meta('Na assinatura'), /trabalho/);
  assert.doesNotMatch(await meta('Na assinatura'), /DeepSeek/);
  assert.equal(estado.erros, undefined);
});

const naColuna = (p, id) => p.locator(`[data-coluna="${id}"] .card .titulo`).allTextContents();

test('three columns in order; each card in own, state in words and stuck reason', sem, async (t) => {
  const { p } = await abrir(t);
  assert.deepEqual(await p.locator('#colunas .coluna h2 span:first-child').allTextContents(), ['Com você', 'Trabalhando', 'Na fila']);
  assert.deepEqual(await naColuna(p, 'voce'), ['Vai travar', 'Pronto para revisar']);
  assert.deepEqual(await naColuna(p, 'trabalhando'), ['Pedido em conversa']);
  assert.equal(await p.locator('[data-coluna="fila"] .vazio').textContent(), 'Fila vazia.');
  assert.equal(await p.locator('[data-coluna="voce"] h2 .n').textContent(), '2');
  assert.equal(await p.locator('[data-coluna="fila"] h2 .n').count(), 0, 'sem número quando zero');
  // Stage in owner words, not internal name (Grill, Spec, Dev, PR).
  assert.equal(await p.locator('[data-coluna="trabalhando"] .card .estado-t').textContent(), 'Entender');
  assert.equal(await p.locator('[data-coluna="trabalhando"] .card .rec').count(), 1);
  const travado = p.locator('[data-coluna="voce"] .card[data-numero="2"]');
  assert.equal(await travado.locator('.estado-t').textContent(), 'Travou');
  assert.equal(await travado.locator('.motivo').textContent(), 'npm test falhou: 3 testes');
  assert.match(await travado.locator('.rodape').innerText(), /volta 2 de 4/);
  assert.match(await travado.locator('.rodape').innerText(), /trabalho/);
  assert.match(await travado.locator('.rodape').innerText(), /há 5 min/);
  assert.equal(await p.locator('[data-coluna="voce"] .card[data-numero="3"] .estado-t').textContent(), 'Pronto para revisar');
  assert.equal(await travado.getAttribute('href'), `/conversa?agente=desenvolvedor-2&abrir=${ID(2)}`);
  assert.equal(await p.locator('#terminados-botao').isVisible(), true);
  assert.equal(await p.locator('#terminados-botao').getAttribute('aria-expanded'), 'false');
  assert.equal(await p.locator('[data-coluna="feito"]').count(), 0, 'terminados fechado a cada visita');
  assert.equal(await p.locator('#trilho a[data-s="equipe"]').getAttribute('aria-current'), 'page');
  const seta = p.locator('#quadro-voltar');
  assert.equal(await seta.getAttribute('href'), '/conversa?agente=desenvolvedor-2');
  assert.equal(await seta.getAttribute('aria-label'), 'Voltar à conversa');
  assert.equal(await seta.getAttribute('title'), 'Voltar à conversa');
  assert.equal(await seta.evaluate((n) => n.getBoundingClientRect().width), 40);
  assert.equal(await p.locator('h1').textContent(), 'Quadro');
  assert.doesNotMatch(await p.locator('header.cabeca').innerText(), /Desenvolvedor|Voltar/);
  assert.equal(await p.title(), 'Quadro · Desenvolvedor');
});

test('which column each state falls in, with and without esperandoVoce', sem, async (t) => {
  const cs = [
    card(1, 'spec-para-aprovar', { titulo: 'a-spec' }), card(2, 'travou', { titulo: 'a-travou' }), card(3, 'pr-pronta', { titulo: 'a-pr' }),
    card(4, 'grill', { etapa: 'grill', titulo: 'a-grill-pergunta', esperandoVoce: true }),
    card(5, 'grill', { etapa: 'grill', titulo: 'a-grill-livre' }), card(6, 'produto', { etapa: 'produto', titulo: 'a-produto' }), card(7, 'fazendo', { titulo: 'a-fazendo' }),
    card(8, 'na-fila', { titulo: 'a-fila' }), card(9, 'estado-novo', { titulo: 'a-desconhecido' }), card(10, 'feito', { titulo: 'a-feito' }),
  ];
  const { p } = await abrir(t, { cards: cs });
  assert.deepEqual(await naColuna(p, 'voce'), ['a-spec', 'a-travou', 'a-pr', 'a-grill-pergunta']);
  assert.deepEqual(await naColuna(p, 'trabalhando'), ['a-grill-livre', 'a-produto', 'a-fazendo']);
  assert.deepEqual(await naColuna(p, 'fila'), ['a-fila', 'a-desconhecido']);
  assert.equal(await p.locator('#colunas .card').count(), 9, 'terminado não entra nas colunas');
  const est = (n) => p.locator(`.card[data-numero="${n}"] .estado-t`).textContent();
  assert.equal(await est(1), 'Plano para aprovar'); assert.equal(await est(4), 'Fez uma pergunta');
  assert.equal(await est(7), 'Fazer'); assert.equal(await est(8), 'Esperando a vez');
});

test('queued: with future retomarEm says return time', sem, async (t) => {
  const { p } = await abrir(t, { cards: [card(1, 'na-fila', { retomarEm: new Date(AGORA + 3600_000).toISOString() })] });
  assert.match(await p.locator('.card .estado-t').textContent(), /^Volta às \d{2}:\d{2}$/);
});

test('repoless card (repo question open) shows "Onde: a escolher"; with repo, name in words, slug only in tooltip', sem, async (t) => {
  const { p } = await abrir(t, { cards: [card(6, 'grill', { etapa: 'grill', titulo: 'Sem repo ainda', repo: null, projeto: null }), card(7, 'grill', { etapa: 'grill', titulo: 'Com repo' })] });
  const semRepo = p.locator('.card[data-numero="6"] .repo');
  assert.equal(await semRepo.textContent(), 'Onde: a escolher');
  const fonte = (l) => l.evaluate((n) => getComputedStyle(n).fontFamily);
  const doCorpo = await p.evaluate(() => getComputedStyle(document.body).fontFamily);
  assert.equal(await fonte(semRepo), doCorpo);
  const comRepo = p.locator('.card[data-numero="7"] .repo');
  assert.equal(await comRepo.textContent(), 'App a');
  assert.equal(await comRepo.getAttribute('title'), 'gustavocardoso/app-a');
  assert.equal(await fonte(comRepo), doCorpo, 'texto comum, não mono');
  assert.doesNotMatch(await p.locator('#colunas').innerText(), /gustavocardoso/);
  assert.deepEqual(await naColuna(p, 'trabalhando'), ['Sem repo ainda', 'Com repo']);
});

test('Finished: button only with finished card; opens equal fourth lane, closed each visit', sem, async (t) => {
  const { p } = await abrir(t);
  const botao = p.locator('#terminados-botao');
  assert.match(await botao.innerText(), /Terminados\s*1/);
  await botao.focus(); await p.keyboard.press('Enter');
  assert.equal(await botao.getAttribute('aria-expanded'), 'true');
  assert.deepEqual(await p.locator('#colunas .coluna h2 span:first-child').allTextContents(), ['Com você', 'Trabalhando', 'Na fila', 'Terminados']);
  const fim = p.locator('[data-coluna="feito"] .card');
  assert.equal(await fim.count(), 1);
  assert.match(await fim.innerText(), /Feito[\s\S]*Já terminou[\s\S]*há 5 min/);
  const larguras = await p.locator('#colunas .coluna').evaluateAll((l) => l.map((n) => Math.round(n.getBoundingClientRect().width)));
  assert.equal(larguras.length, 4); assert.ok(Math.max(...larguras) - Math.min(...larguras) <= 1, String(larguras));
  assert.equal(await p.locator('#colunas .card[data-numero="4"]').count(), 1);
  await p.keyboard.press('Enter');
  assert.equal(await p.locator('[data-coluna="feito"]').count(), 0);
});

test('no finished card, no Finished button', sem, async (t) => {
  const { p } = await abrir(t, { cards: CARDS.filter((c) => c.estado !== 'feito') });
  assert.equal(await p.locator('#terminados-botao').isVisible(), false);
});

test('symmetric lanes: same width and height, near window end, page does not scroll at 1440x900', sem, async (t) => {
  const { p } = await abrir(t);
  const caixas = await p.locator('#colunas .coluna').evaluateAll((l) => l.map((n) => { const r = n.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), fim: Math.round(r.bottom) }; }));
  assert.equal(caixas.length, 3);
  assert.ok(Math.max(...caixas.map((c) => c.w)) - Math.min(...caixas.map((c) => c.w)) <= 1, JSON.stringify(caixas));
  assert.ok(new Set(caixas.map((c) => c.h)).size === 1, JSON.stringify(caixas));
  assert.ok(caixas[0].fim >= 900 - 28 - 100, `a raia termina em ${caixas[0].fim}`);
  assert.equal(await p.evaluate(() => document.documentElement.scrollHeight <= innerHeight), true);
  const titulos = await p.locator('#colunas .coluna h2').evaluateAll((l) => l.map((n) => { const s = getComputedStyle(n); return [s.fontSize, s.fontWeight, s.color].join('|'); }));
  assert.equal(new Set(titulos).size, 1, 'mesmo peso e cor de título');
  assert.equal(await p.locator('[data-coluna="voce"] .card').first().evaluate((n) => getComputedStyle(n).backgroundColor !== getComputedStyle(n.parentElement).backgroundColor), true, 'card destaca da raia');
});

test('many cards: scrolls inside lane, fixed title, reread keeps scroll', sem, async (t) => {
  const muitos = Array.from({ length: 14 }, (_, i) => card(20 + i, 'na-fila', { titulo: `Fila ${i}` }));
  const { p, estado } = await abrir(t, { cards: muitos, relogio: true });
  const raia = p.locator('[data-coluna="fila"]');
  assert.equal(await p.evaluate(() => document.documentElement.scrollHeight <= innerHeight), true);
  await raia.evaluate((n) => { n.scrollTop = 200; });
  assert.ok(await raia.evaluate((n) => n.scrollTop) > 0);
  const topo = await raia.locator('h2').evaluate((n) => Math.round(n.getBoundingClientRect().top));
  assert.equal(topo, await raia.evaluate((n) => Math.round(n.getBoundingClientRect().top)), 'título fixo no topo da raia');
  const antes = estado.pedidos;
  estado.cards = [...muitos, card(99, 'na-fila', { titulo: 'Mais um' })];
  await p.clock.runFor(11_000);
  for (let i = 0; i < 80 && (estado.pedidos <= antes || (await p.locator('.card[data-numero="99"]').count()) === 0); i++) await p.waitForTimeout(50);
  assert.equal(await p.locator('.card[data-numero="99"]').count(), 1);
  assert.equal(await raia.evaluate((n) => n.scrollTop), 200);
});

test('Also running: does not repeat board card; outside text not HTML', sem, async (t) => {
  const vps = { conversas: [{ conversa: ID(9), texto: 'Revisar o deploy', desde: AGORA - 3 * 60000 }, { conversa: ID(2), card: 2, etapa: 'design', texto: 'prompt', desde: AGORA - 5 * 60000 }], rotinas: [{ cron: 'fecha-mes', criada: AGORA - 60000 }] };
  const { p } = await abrir(t, { cards: [card(2, 'grill', { etapa: 'design', titulo: '<img src=x onerror="window.pwn=1">' })], vps });
  const linha = await p.locator('#vps-linha').innerText();
  assert.match(linha, /^Também rodando: Revisar o deploy \(há 3 min\), Rotina fecha-mes/);
  assert.doesNotMatch(linha, /Card 2|prompt/);
  assert.equal(await p.locator('#vps-t').count(), 0, 'sem faixa Rodando');
  assert.equal(await p.locator('.card .titulo img').count(), 0);
  assert.equal(await p.evaluate(() => window.pwn), undefined);
  // Stage in words, no error on screen.
  assert.equal(await p.locator('.card .estado-t').textContent(), 'Tela');
  assert.equal(await p.getByText('Não deu para ler o quadro.').isVisible(), false);
});

test('Also running vanishes when only card conversations', sem, async (t) => {
  const { p } = await abrir(t, { cards: [card(2, 'fazendo')], vps: { conversas: [{ conversa: ID(2), card: 2, etapa: 'dev', texto: 'x', desde: AGORA }], rotinas: [] } });
  assert.equal(await p.locator('#vps-linha').isVisible(), false);
});

test('without cards: empty state written, columns do not show', sem, async (t) => {
  const { p } = await abrir(t, { cards: [], vps: { conversas: [], rotinas: [] } });
  assert.match(await p.locator('#quadro-vazio').textContent(), /Nenhum card ainda/);
  assert.equal(await p.locator('#colunas .coluna').count(), 0);
});

test('running did not come: notice says no VPS, stays on end line', sem, async (t) => {
  const { p } = await abrir(t, { vps: null });
  await p.locator('#vps-linha:not([hidden])').waitFor();
  assert.equal(await p.locator('#vps-linha').textContent(), 'Não deu para ler o que está rodando.');
});

// Machine slow to say what runs: cards do not wait for it, nor agent name.
test('first open: skeleton with three lanes; cards enter without waiting "Also running" or agent', sem, async (t) => {
  const srv = await subir(t);
  navegador ??= await chromium.launch({ executablePath: CHROME, headless: true });
  const ctx = await navegador.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' }); t.after(() => ctx.close());
  const [nome, valor] = srv.cookie.split('='); await ctx.addCookies([{ name: nome, value: valor, url: srv.url }]);
  const p = await ctx.newPage(), solta = {}, portao = (k) => new Promise((ok) => { solta[k] = ok; });
  const portoes = { cards: portao('cards'), vps: portao('vps'), agente: portao('agente') };
  await p.route('**/api/esteira/cards*', async (r) => { await portoes.cards; await r.fulfill({ json: { cards: CARDS } }); });
  await p.route('**/api/esteira/vps', async (r) => { await portoes.vps; await r.fulfill({ json: VPS }); });
  await p.route('**/api/agentes?id=*', async (r) => { await portoes.agente; await r.continue(); });
  await p.goto(srv.url + '/quadro?agente=desenvolvedor-2', { waitUntil: 'commit' });
  const caixas = (alvo) => p.locator(`${alvo} .coluna`).evaluateAll((l) => l.map((n) => { const r = n.getBoundingClientRect(); return [n.querySelector('h2 span').textContent, ...[r.x, r.y, r.width, r.height].map(Math.round)]; }));
  await p.locator('#quadro-osso').waitFor({ state: 'visible' }); await p.evaluate(() => document.fonts.ready);
  const osso = await caixas('#quadro-osso');
  assert.deepEqual(osso.map((c) => c[0]), ['Com você', 'Trabalhando', 'Na fila']);
  assert.equal(await p.locator('#quadro-osso').getAttribute('aria-hidden'), 'true');
  solta.cards();
  await p.locator('#colunas .card').first().waitFor();
  assert.equal(await p.locator('#quadro-osso').isVisible(), false);
  assert.deepEqual(await caixas('#colunas'), osso, 'as raias de verdade ficam onde o esqueleto estava');
  assert.equal(await p.locator('#vps-linha').isVisible(), false);
  assert.equal(await p.locator('#quadro').getAttribute('aria-busy'), null);
  await p.locator('#colunas .card').first().evaluate((n) => { n.dataset.marca = '1'; });
  solta.vps();
  await p.locator('#vps-linha').waitFor({ state: 'visible' });
  assert.equal(await p.locator('#colunas .card[data-marca="1"]').count(), 1, 'a linha entra sem refazer as raias');
  solta.agente();
  await p.waitForFunction(() => document.title.includes('Desenvolvedor'));
});

test('failing first read: skeleton leaves, error stays; Try again does not wait other read', sem, async (t) => {
  const { p, estado, url } = await abrir(t);
  estado.falhar = true;
  await p.route('**/api/esteira/vps', () => { /* never answers */ });
  await p.evaluate(async () => { for (const n of await caches.keys()) await caches.delete(n); });
  await p.goto(url + '/quadro?agente=desenvolvedor-2');
  await p.locator('#quadro-erro').waitFor({ state: 'visible' });
  assert.equal(await p.locator('#quadro-osso').isVisible(), false);
  estado.falhar = false;
  await p.locator('#quadro-tentar').click();
  await p.locator('#colunas .card').first().waitFor();
  assert.equal(await p.locator('#quadro-erro').isVisible(), false);
});

test('failing reread shows error keeping last board; Try again returns', sem, async (t) => {
  const { p, estado } = await abrir(t);
  estado.falhar = true;
  await p.locator('#quadro-tentar').evaluate((b) => b.click()); // button hidden: reread comes from click
  await p.locator('#quadro-erro').waitFor({ state: 'visible' });
  assert.match(await p.locator('#quadro-erro-texto').textContent(), /500/);
  // Read error is not destructive state: server detail stays in secondary grey, like other screens.
  const cores = await p.locator('#quadro-erro-texto').evaluate((n) => {
    const cor = (v) => { const s = document.createElement('span'); s.style.color = v; document.body.append(s); const c = getComputedStyle(s).color; s.remove(); return c; };
    return { detalhe: getComputedStyle(n).color, cinza: cor('var(--muted)') };
  });
  assert.equal(cores.detalhe, cores.cinza, 'detalhe em cinza, não em vermelho');
  assert.deepEqual(await naColuna(p, 'voce'), ['Vai travar', 'Pronto para revisar']);
  estado.falhar = false;
  await p.locator('#quadro-tentar').click();
  await p.locator('#quadro-erro').waitFor({ state: 'hidden' });
});

test('10 s reread stops with tab hidden', sem, async (t) => {
  const { p, estado } = await abrir(t, { relogio: true });
  const antes = estado.pedidos;
  await p.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
  await p.clock.runFor(35_000);
  assert.equal(estado.pedidos, antes);
  await p.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); document.dispatchEvent(new Event('visibilitychange')); });
  await p.clock.runFor(11_000);
  for (let i = 0; i < 50 && estado.pedidos <= antes; i++) await p.waitForTimeout(50);
  assert.ok(estado.pedidos > antes);
});

test('390 px: stacked columns, With you first, empty vanish, no side scroll', sem, async (t) => {
  const { p } = await abrir(t, { largura: 390 });
  assert.equal(await p.locator('#colunas').evaluate((n) => getComputedStyle(n).gridTemplateColumns.split(' ').length), 1);
  assert.equal(await p.locator('[data-coluna="voce"]').evaluate((n) => n.previousElementSibling === null), true);
  assert.equal(await p.locator('[data-coluna="fila"]').isVisible(), false, 'coluna vazia some no celular');
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
});

test('390 px: finished lane enters last', sem, async (t) => {
  const { p } = await abrir(t, { largura: 390 });
  await p.locator('#terminados-botao').click();
  assert.equal(await p.locator('#colunas .coluna:last-child').getAttribute('data-coluna'), 'feito');
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
});

test('390 px: all empty, three columns show', sem, async (t) => {
  const { p } = await abrir(t, { largura: 390, cards: [card(4, 'feito')] });
  assert.equal(await p.locator('#colunas .coluna:visible').count(), 3);
});

test('reread keeps card focus even with data change; relative time moves', sem, async (t) => {
  const { p, estado } = await abrir(t, { relogio: true });
  const alvo = p.locator('.card[data-numero="2"]');
  await alvo.focus();
  const rel = () => alvo.locator('.quando').textContent();
  assert.equal(await rel(), 'há 5 min');
  // Same data: tree stays, time updates.
  await p.evaluate(() => { window.__no = document.querySelector('.card[data-numero="2"]'); });
  await p.clock.runFor(11_000);
  for (let i = 0; i < 50 && (await rel()) === 'há 5 min'; i++) await p.waitForTimeout(50);
  assert.equal(await rel(), 'há 5 min', 'ainda dentro do mesmo minuto');
  assert.equal(await p.evaluate(() => window.__no === document.querySelector('.card[data-numero="2"]')), true, 'sem redesenho');
  // New data: redraws, focus returns to same card.
  const antes = estado.pedidos;
  estado.cards = [...estado.cards, card(8, 'na-fila', { titulo: 'Chegou agora' })];
  await p.clock.runFor(11_000);
  for (let i = 0; i < 80 && (estado.pedidos <= antes || (await p.locator('.card[data-numero="8"]').count()) === 0); i++) await p.waitForTimeout(50);
  assert.equal(await p.locator('.card[data-numero="8"]').count(), 1);
  assert.equal(await p.evaluate(() => document.activeElement?.dataset?.numero), '2');
  await p.locator('#terminados-botao').focus();
  estado.cards = [...estado.cards, card(9, 'na-fila', { titulo: 'Outro' })];
  await p.clock.runFor(11_000);
  for (let i = 0; i < 80 && (await p.locator('.card[data-numero="9"]').count()) === 0; i++) await p.waitForTimeout(50);
  assert.equal(await p.evaluate(() => document.activeElement?.id), 'terminados-botao');
});

test('module off: /quadro 404', sem, async (t) => {
  const srv = await subir(t, { ligado: false });
  assert.equal((await fetch(srv.url + '/quadro', { headers: { cookie: srv.cookie } })).status, 404);
});
