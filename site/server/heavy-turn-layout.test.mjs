// A Developer task waiting for its turn to test, in the four places that show it (board, popup, chat and the task's conversation), in Chrome: the reason
// written, the face still and gray, the change announced once, and everything back to normal when the turn arrives. Answers of /api/esteira are fake.
// Photos: QUEUE_SHOTS=<folder>.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encontrarChrome } from '../../ops/files/files.mjs';
import { arquivoAgentes, arquivoPessoas } from '../../ops/common/paths.mjs';
import { FRASE_DA_ESPERA } from '../../ops/pipeline/heavy-turn.mjs';
import { definirSenha } from '../../ops/people/password.mjs';
import { abrirQuadro, navegar, tarefa } from './fixtures/agents-board.mjs';
import { criarServidor } from './server.mjs';

const CHROME = encontrarChrome(), sem = { skip: !CHROME, timeout: 180_000 }, SHOTS = process.env.QUEUE_SHOTS, MIN = 60_000;
const SIZES = [[1280, 800], [390, 844]], PEDIDO = 'Desenhos do README passam a mostrar o app de verdade', OUTRO = 'Login com Google na tela de entrada';
let nav; test.after(() => nav?.close());
const shot = async (p, nome) => { if (!SHOTS) return; await mkdir(SHOTS, { recursive: true }); await p.waitForTimeout(400); await p.screenshot({ path: join(SHOTS, `${nome}.png`) }); };
const semSobra = (p) => p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
// Everything a screen reader is told by itself, in order, from here on (the turn-wait region and the conversation's status lines).
const ouvir = (p) => p.evaluate(() => {
  window.ditas = []; const lidos = new WeakMap();
  const olhar = () => { for (const n of document.querySelectorAll('.tf-aviso,.es-espera[role=status]')) { const x = n.textContent; if (x && lidos.get(n) !== x) { lidos.set(n, x); window.ditas.push(x); } } };
  for (const n of document.querySelectorAll('.tf-aviso,.es-espera[role=status]')) lidos.set(n, n.textContent);
  new MutationObserver(olhar).observe(document.body, { childList: true, subtree: true, characterData: true });
});
const ditas = (p) => p.evaluate(() => window.ditas);
const cor = (p, sel) => p.locator(sel).first().evaluate((n) => { const s = getComputedStyle(n); return { filtro: s.filter, opaco: Number(s.opacity), cor: s.color, peso: Number(s.fontWeight) }; });
const parado = async (p, caixa) => {
  const cara = await cor(p, `${caixa} .ag-av`); assert.match(cara.filtro, /grayscale\(1\)/); assert.equal(cara.opaco, 0.5);
  const forte = await cor(p, `${caixa} .tf-motivo b`), resto = await cor(p, `${caixa} .tf-motivo`); assert.ok(forte.peso >= 600); assert.notEqual(forte.cor, resto.cor);
  // Whole sentence on screen: nothing cut or behind an ellipsis.
  assert.equal(await p.locator(`${caixa} .tf-motivo`).first().evaluate((n) => {
    const b = n.getBoundingClientRect();
    for (let x = n.parentElement; x && x !== document.body; x = x.parentElement) { const s = getComputedStyle(x), r = x.getBoundingClientRect(); if (/hidden|clip/.test(s.overflow) && (r.right < b.right - 1 || r.bottom < b.bottom - 1)) return `${x.className}: ${r.right} ${r.bottom} for ${b.right} ${b.bottom}`; }
    return n.scrollHeight > n.clientHeight + 1 && getComputedStyle(n).display !== 'inline' ? 'inside itself' : '';
  }), '', 'the whole sentence is on screen');
};
const vivo = async (p, caixa) => { assert.equal((await cor(p, `${caixa} .ag-av`)).filtro, 'none'); assert.equal(await p.locator(`${caixa} .tf-motivo`).count(), 0); };
const comEspera = (t, tipo, desde) => ({ ...t, espera: { frase: FRASE_DA_ESPERA[tipo], tipo, desde }, progresso: { ...t.progresso, frase: FRASE_DA_ESPERA[tipo] } });

// ---------- board and popup ----------

const T0 = Date.parse('2026-12-23T15:00:00Z');
const testando = () => tarefa(38, 'fazendo', { titulo: OUTRO, etapa: 'qa', papeis: [{ id: 'qa' }], progresso: { pct: 80, corrigindo: false, frase: 'Testando como um usuário' }, tempo: { tipo: 'faixa', min: 5, max: 10, cards: 9 } });
const escrevendo = () => tarefa(40, 'fazendo', { titulo: PEDIDO, papeis: [{ id: 'dev' }], progresso: { pct: 45, corrigindo: false, frase: 'Escrevendo o código, parte 3 de 4' } });
const peca = (role, what, from, to, extra = {}) => ({ role, what, from: T0 - from * MIN, to: T0 - to * MIN, ...extra });
const FAIXA = [peca('pm', 'grill', 60, 55), peca('pm', 'plan', 55, 49), peca('you', 'approval', 49, 40), peca('dev', 'part', 40, 26, { parts: { from: 1, to: 1, total: 4 }, writing: 11 * MIN }), peca('dev', 'part', 26, 3, { parts: { from: 2, to: 3, total: 4 } })];
const faixa = (pieces) => ({ timeStrip: { total: 60 * MIN, running: true, pieces } });

test('board: the card stays in its column with the reason, the bar and the time; each change is announced once', sem, async (t) => {
  for (const [largura, altura] of SIZES) for (const tema of largura === 1280 ? ['light', 'dark'] : ['light']) {
    const base = escrevendo(), { p, estado } = await abrirQuadro(t, nav ??= await navegar(CHROME), { largura, altura, tema, cards: [testando(), base] }), card = '.qa-tc[data-numero="40"]', nome = `board-${largura}-${tema}`;
    const seletor = (await p.locator(card).count()) ? card : `.qa-tc:has-text("${PEDIDO}")`;
    const coluna = () => p.locator(seletor).evaluate((n) => [n.closest('[data-coluna],section,.qa-col')?.textContent.slice(0, 12), n.querySelector('[role=progressbar],progress,.qa-barra')?.outerHTML ?? null]);
    const antes = await coluna(), reler = async (c) => { estado.cards = [testando(), c]; await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await p.waitForTimeout(500); };
    await vivo(p, seletor); await ouvir(p); await shot(p, `${nome}-before`);
    await reler(comEspera(base, 'vez', T0 - 3 * MIN));
    await parado(p, seletor); assert.equal(await p.locator(`${seletor} .tf-motivo`).innerText(), FRASE_DA_ESPERA.vez);
    assert.deepEqual(await coluna(), antes); assert.equal(await semSobra(p), 0); await vivo(p, `.qa-tc:has-text("${OUTRO}")`);
    await reler(comEspera(base, 'vez', T0 - 3 * MIN)); await reler(comEspera(base, 'vez', T0 - 3 * MIN));
    assert.deepEqual(await ditas(p), [`${PEDIDO}: ${FRASE_DA_ESPERA.vez}`]);
    await shot(p, `${nome}-vez`);
    await reler(comEspera(base, 'folga', T0 - 3 * MIN));
    assert.equal(await p.locator(`${seletor} .tf-motivo`).innerText(), FRASE_DA_ESPERA.folga); await parado(p, seletor); await shot(p, `${nome}-folga`);
    await reler(base); await vivo(p, seletor); await shot(p, `${nome}-after`);
    assert.deepEqual(await ditas(p), [FRASE_DA_ESPERA.vez, FRASE_DA_ESPERA.folga, base.progresso.frase].map((x) => `${PEDIDO}: ${x}`));
    assert.deepEqual(estado.erros, []);
  }
});

test('popup: reason on the top and on the running piece of the strip, without a character; past waits say what they were', sem, async (t) => {
  for (const [largura, altura] of SIZES) for (const tema of largura === 1280 ? ['light', 'dark'] : ['light']) {
    const base = escrevendo(), aberta = peca('idle', 'turn', 3, 0), nome = `popup-${largura}-${tema}`;
    const { p, estado } = await abrirQuadro(t, nav ??= await navegar(CHROME), { largura, altura, tema, cards: [testando(), comEspera(base, 'vez', T0 - 3 * MIN)], detalhes: { 40: faixa([...FAIXA, aberta]) } });
    await p.evaluate(() => import('/task-popup.mjs').then((m) => m.abrirTarefa(40))); await p.locator('.ts-track').waitFor(); await p.waitForTimeout(400);
    await parado(p, '.ta-quem'); assert.equal(await p.locator('.ta-quem .tf-motivo').innerText(), FRASE_DA_ESPERA.vez);
    assert.deepEqual(await p.locator('.ts-say > *').allTextContents(), ['3 min', FRASE_DA_ESPERA.vez]);
    assert.match(await p.locator('.ts-track').getAttribute('aria-valuetext'), /3 min, Esperando a vez de testar/);
    const onde = () => p.evaluate(() => { const q = (s) => document.querySelector(s).getBoundingClientRect(), d = q('dialog.tarefa'), s = q('.ts-say'), k = q('.ts-track'), b = q('.ts-track > .chosen'); return { dentro: s.left >= d.left && s.right <= d.right && s.bottom <= k.top && s.top >= q('.ts-sum').bottom - 1, borda: Math.min(Math.abs(s.left - b.left), Math.abs(s.right - b.right)) }; });
    assert.equal((await onde()).dentro, true); if (largura > 760) assert.ok((await onde()).borda < 2, 'the text starts at the edge of the piece');
    assert.equal(await p.locator('.ts-who img').count(), 0); await ouvir(p); await shot(p, `${nome}-vez`);
    const reler = async (c, pieces) => { estado.cards = [testando(), c]; estado.detalhes[40] = faixa(pieces); await p.waitForTimeout(4600); };
    await reler(comEspera(base, 'folga', T0 - 3 * MIN), [...FAIXA, aberta]);
    assert.equal(await p.locator('.ta-quem .tf-motivo').innerText(), FRASE_DA_ESPERA.folga); await shot(p, `${nome}-folga`);
    await reler(base, [...FAIXA, peca('idle', 'turn', 3, 1), peca('dev', 'part', 1, 0, { parts: { from: 2, to: 3, total: 4 } })]);
    await vivo(p, '.ta-quem'); assert.equal((await p.locator('.ts-say > *').allTextContents())[1], base.progresso.frase); await shot(p, `${nome}-after`);
    await p.locator('.ts-track').press('End'); await p.keyboard.press('ArrowLeft'); await p.waitForTimeout(350);
    assert.deepEqual(await p.locator('.ts-say > *').allTextContents(), ['2 min', 'Esperou a vez de testar']); assert.equal((await onde()).dentro, true);
    assert.deepEqual(await ditas(p), [FRASE_DA_ESPERA.folga, base.progresso.frase].map((x) => `${PEDIDO}: ${x}`));
    assert.equal(await p.evaluate(() => Boolean(document.querySelector('.tf-aviso').closest('dialog[open]'))), true, 'said inside the modal, the rest is inert');
    assert.deepEqual(estado.erros, []);
  }
});

test('in English the reason, the closed piece and the split of the sentence work the same', sem, async (t) => {
  const c = tarefa(40, 'fazendo', { titulo: 'Real screenshots', papeis: [{ id: 'dev' }] }), frase = 'Waiting for its turn to test: another task is testing right now.';
  const { p } = await abrirQuadro(t, nav ??= await navegar(CHROME), { largura: 1280, altura: 800, idioma: 'en', cards: [{ ...c, espera: { frase, tipo: 'vez', desde: T0 }, progresso: { ...c.progresso, frase } }], detalhes: { 40: faixa([...FAIXA, peca('idle', 'turn', 3, 1), peca('dev', 'part', 1, 0, { parts: { from: 2, to: 3, total: 4 } })]) } });
  assert.equal(await p.locator('.qa-tc .tf-motivo b').innerText(), 'Waiting for its turn to test:');
  await p.evaluate(() => import('/task-popup.mjs').then((m) => m.abrirTarefa(40))); await p.locator('.ts-track').waitFor();
  await p.locator('.ts-track').press('End'); await p.keyboard.press('ArrowLeft');
  assert.deepEqual(await p.locator('.ts-say > *').allTextContents(), ['2 min', 'Waited for its turn to test']);
});

// ---------- chat and the task's conversation ----------

const CHAT = '11111111-1111-4111-8111-111111111111', DA_TAREFA = '44444444-4444-4444-8444-000000000040', em = (min) => new Date(Date.now() - min * MIN).toISOString();
const FALAS = (mundo) => (mundo.card ? [{ role: 'user', texto: 'Trocar os desenhos do README por imagens do app rodando.' }, { role: 'assistant', texto: 'Escrevi a parte 3. Agora falta testar.' }] : [{ role: 'user', texto: 'Troca os desenhos do README por imagens do app.' }, { role: 'assistant', texto: 'Criei a tarefa. O Dev já começou.' }])
  .map((m, i) => ({ ...m, quando: Date.now() - (30 - i) * MIN }));
async function conversa(t, mundo, { largura, altura, tema = 'light', chat = true }) {
  const raiz = await mkdtemp(join(tmpdir(), 'vez-')); t.after(() => rm(raiz, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  for (const d of ['config', 'estado']) await mkdir(join(raiz, d), { recursive: true }); await writeFile(join(raiz, '.env'), '');
  await writeFile(join(raiz, 'config', 'cliente.json'), JSON.stringify({ modulos: { desenvolvedor: true } })); await writeFile(arquivoPessoas(raiz), JSON.stringify({ ana: { dono: true } }));
  await writeFile(arquivoAgentes(raiz), JSON.stringify({ agentes: { dev: { nome: 'Desenvolvedor', personagem: 'trabalho', faz: 'Do pedido à PR', instrucoes: '', contas: [], criadoEm: '2026-12-01T00:00:00Z', esteira: { etapas: { grill: true, produto: true, design: false, dev: true, qa: true, review: true }, chat } } } })); definirSenha(raiz, 'ana', 'senha-da-ana-123');
  const aoVivo = () => (mundo.turno ? [mundo.turno] : []);
  const claudeCode = { estado: async () => ({ estado: 'logado', dica: '' }), contas: async () => [], enviar: async () => ({ mensagem: 'ok' }), escrita: () => false, navegador: () => 'nenhum', listarNavegadores: async () => [], andamento: aoVivo, cancelar: () => true, falhas: () => [] };
  const id = mundo.card ? DA_TAREFA : CHAT, daPessoa = { id, titulo: PEDIDO, agente: 'dev', mensagens: FALAS(mundo) };
  const s = criarServidor({ raiz, senha: 'x', env: {}, claudeCode, agente: { estado: () => ({ dono: 'ana', disponivel: true }), andamento: () => [], falhas: () => [], cancelar: () => true, enviar: async () => ({ mensagem: 'ok' }) }, sincronizar: () => ({ status: 'ok' }), pausaSync: 0, uso: { listar: async () => [] }, banco: { consultar: async () => ({ rows: [] }) },
    conversas: { ocultar: async () => ({ ocultas: 0 }), donaDe: async () => 'ana', daPessoa: async () => daPessoa, registrar: async () => ({}), salvar: async (_, c) => ({ id: c.id, quando: em(0) }), listar: async () => [{ ...daPessoa, quando: em(1) }] } });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok)); t.after(() => new Promise((ok) => { s.closeAllConnections?.(); s.close(ok); }));
  const url = `http://127.0.0.1:${s.address().port}`, e = await fetch(`${url}/entrar`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ usuario: 'ana', senha: 'senha-da-ana-123' }) });
  const [name, value] = e.headers.get('set-cookie').split(';')[0].split('='), ctx = await (nav ??= await navegar(CHROME)).newContext({ viewport: { width: largura, height: altura }, locale: 'pt-BR', reducedMotion: 'reduce', serviceWorkers: 'block' });
  t.after(() => ctx.close()); await ctx.addCookies([{ name, value, url }]); await ctx.addInitScript((x) => localStorage.setItem('revy-tema', x), tema);
  const p = await ctx.newPage(); mundo.erros = []; p.on('pageerror', (x) => mundo.erros.push(x.message));
  await p.route(/\/api\/(esteira\/|conversas\?)/, async (r) => {
    const u = new URL(r.request().url()), json = (corpo, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ csrf: 'x', ...corpo }) });
    const daConversa = () => (mundo.card ? { tarefas: [], avisos: [], confirmacoes: [], deCard: true } : { tarefas: mundo.tarefas, avisos: [{ id: 'criada-40', numero: 40, titulo: PEDIDO, tipo: 'criada', quando: em(28), aberto: false }], confirmacoes: [] });
    if (u.pathname === '/api/esteira/conversa') return json({ agora: em(0), ...daConversa() });
    if (u.pathname === '/api/conversas') return u.searchParams.get('id') ? json({ conversa: { ...daPessoa, agora: em(0), ...daConversa() } }) : json({ conversas: [{ ...daPessoa, quando: em(1) }] });
    if (u.pathname === '/api/esteira/card') return mundo.card ? json(mundo.card) : json({ erro: 'Card não encontrado.' }, 404);
    return json({ cards: [], itens: [], modelos: [] });
  });
  await p.route('**/api/agente/passos**', (r) => { const d = new URL(r.request().url()).searchParams.get('desde'), de = d === 'turno' ? 0 : Number(d); return r.fulfill({ json: { agora: Date.now(), pos: mundo.passos?.length ?? 0, eventos: (mundo.passos ?? []).slice(de < 0 ? Infinity : de) } }); });
  await p.goto(`${url}/conversa?agente=dev&abrir=${id}`); await p.locator('#workspace:not(.carregando)').waitFor(); await p.waitForTimeout(500);
  return p;
}

test('chat: the task card dims and the running line says the reason, still; the change is announced once', sem, async (t) => {
  for (const [largura, altura] of SIZES) for (const tema of largura === 1280 ? ['light', 'dark'] : ['light']) {
    const base = { ...escrevendo(), papeis: ['dev'], conversa: DA_TAREFA, origem: CHAT }, desde = Date.now() - 3 * MIN, nome = `chat-${largura}-${tema}`;
    const mundo = { tarefas: [base] }, p = await conversa(t, mundo, { largura, altura, tema });
    await p.locator('.ch-ct').waitFor(); await p.locator('.ch-anda').waitFor();
    assert.equal(await p.locator('.ch-anda .bt-av.vivo').count(), 1); await ouvir(p); await shot(p, `${nome}-before`);
    const reler = async (c) => { mundo.tarefas = [c]; await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await p.waitForTimeout(500); };
    for (const tipo of ['vez', 'folga']) {
      await reler(comEspera(base, tipo, desde)); await reler(comEspera(base, tipo, desde));
      for (const x of ['.ch-anda', '.ch-ct']) { const c = await cor(p, `${x} .ag-av`); assert.match(c.filtro, /grayscale\(1\)/); assert.equal(c.opaco, 0.5); }
      assert.equal((await p.locator('.ch-anda-um > span:last-child').innerText()).split('\n')[0], `Dev ${FRASE_DA_ESPERA[tipo][0].toLowerCase()}${FRASE_DA_ESPERA[tipo].slice(1)}`);
      assert.equal(await p.locator('.ch-anda .bt-pontos').count(), 0); assert.equal(await semSobra(p), 0); await shot(p, `${nome}-${tipo}`);
    }
    await reler(base); await vivo(p, '.ch-anda'); assert.equal((await cor(p, '.ch-ct .ag-av')).filtro, 'none'); assert.equal(await p.locator('.ch-anda .bt-av.vivo .bt-pontos').count(), 1); await shot(p, `${nome}-after`);
    assert.deepEqual(await ditas(p), [FRASE_DA_ESPERA.vez, FRASE_DA_ESPERA.folga, base.progresso.frase].map((x) => `${PEDIDO}: ${x}`));
    assert.deepEqual(mundo.erros, []);
  }
});

const cardDa = (c, fase = null) => ({ card: { ...c, conversa: DA_TAREFA, agente: 'dev', respondendo: false }, etapas: ['grill', 'produto', 'dev', 'review', 'qa', 'pr'].map((etapa, i) => ({ etapa, estado: i < 2 ? 'feita' : etapa === 'dev' ? 'agora' : 'falta' })), arquivos: { spec: '# Plano' }, perguntaAberta: null, andamento: [], prints: [], criterios: [], achados: [], comentarios: [], avisos: [], fase, respostas: 0,
  entregas: { total: 4, feitas: 2, itens: [1, 2, 3, 4].map((numero) => ({ numero, titulo: `Parte ${numero}`, criterios: [numero], estado: numero < 3 ? 'feita' : numero === 3 ? 'fazendo' : 'falta', commit: null })) }, podeParar: true });

test("the task's conversation: the wait takes the place of the live block, the rail says it, and it is read once", sem, async (t) => {
  for (const [largura, altura] of SIZES) for (const tema of largura === 1280 ? ['light', 'dark'] : ['light']) {
    const base = escrevendo(), desde = Date.now() - 3 * MIN, fase = { nome: 'checagem', texto: 'Rodando os testes', desde: Date.now() - MIN }, nome = `conversation-${largura}-${tema}`;
    const mundo = { card: cardDa(base, fase) }, p = await conversa(t, mundo, { largura, altura, tema }), bloco = '#conversa .es-espera .cv-cartao';
    await p.locator('#conversa .bt-av.vivo').first().waitFor(); await ouvir(p); await shot(p, `${nome}-before`);
    const reler = async (dados) => { mundo.card = dados; await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await p.waitForTimeout(3600); };
    await reler(cardDa(comEspera(base, 'vez', desde), fase));
    await shot(p, `${nome}-vez`); await parado(p, bloco); assert.equal(await p.locator(`${bloco} .tf-motivo`).innerText(), FRASE_DA_ESPERA.vez);
    assert.equal(await p.locator('#conversa .bt-av.vivo').count(), 0); assert.equal(await p.locator('#conversa .bt-brilho').count(), 0);
    assert.match(await p.locator(`${bloco} .cv-cartao-tempo`).innerText(), /^[34] min$/);
    const etapa = p.locator('#faixa-esteira .ps-neutra').first(); assert.match(await etapa.innerText(), /Esperando a vez/); assert.equal(await p.locator('#faixa-esteira .ps-trabalhando').count(), 0);
    assert.equal(await semSobra(p), 0);
    await p.evaluate((s) => { document.querySelector(s).marcado = true; }, bloco);
    await reler({ ...cardDa(comEspera(base, 'vez', desde), fase), respostas: 1 });
    assert.equal(await p.evaluate((s) => document.querySelector(s).marcado, bloco), true, 'same block after a refresh');
    assert.equal((await ditas(p)).length, 1);
    await reler(cardDa(comEspera(base, 'folga', desde), fase)); assert.equal(await p.locator(`${bloco} .tf-motivo`).innerText(), FRASE_DA_ESPERA.folga); await shot(p, `${nome}-folga`);
    assert.equal((await ditas(p)).length, 2);
    await reler(cardDa(base, fase)); await vivo(p, '#conversa .cv-cartao'); assert.equal(await p.locator('#conversa .bt-av.vivo').count(), 1); await shot(p, `${nome}-after`);
    assert.deepEqual(mundo.erros, []);
  }
});

test("the task's conversation with the Dev on screen: its own block waits, then goes on with the steps", sem, async (t) => {
  for (const [largura, altura] of SIZES) {
    const base = escrevendo(), t0 = Date.now() - 20 * MIN, passo = (id, detalhe) => ({ tipo: 'passo', fase: 'inicio', id, tool: 'Read', rotulo: 'Lendo arquivos', detalhe, desde: t0 + MIN, t: Date.now() });
    const mundo = { card: cardDa(base), turno: { conversa: DA_TAREFA, texto: 'x', agente: 'dev', dono: 'ana', card: 40, etapa: 'dev', desde: t0 }, passos: [{ tipo: 'inicio', t: t0 }, { tipo: 'etapa', etapa: 'dev' }, passo('a', 'README.md')] };
    const p = await conversa(t, mundo, { largura, altura }), bloco = '#conversa .digitando .cv-cartao', topo = `${bloco} .bt-cabeca`;
    await p.locator(`${bloco} .bt-av.vivo`).waitFor(); const antes = await p.locator(topo).innerText();
    const reler = async (c) => { mundo.card = cardDa(c); await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await p.waitForTimeout(3600); };
    await reler(comEspera(base, 'folga', Date.now() - 3 * MIN));
    await parado(p, bloco); assert.equal(await p.locator(`${bloco} .tf-motivo`).innerText(), FRASE_DA_ESPERA.folga);
    assert.equal(await p.locator(`${bloco} .bt-av.vivo`).count(), 0); assert.equal(await p.locator(`${topo} .bt-brilho`).count(), 0); assert.match(await p.locator(`${bloco} .cv-cartao-tempo`).innerText(), /^[34] min$/);
    assert.equal(await p.locator('#conversa .es-espera').count(), 0, 'one live block, not two'); assert.equal(await semSobra(p), 0);
    await shot(p, `conversation-${largura}-live-folga`);
    // A step arriving meanwhile (the read of the steps repaints the block) does not take the reason away.
    mundo.passos.push({ ...passo('a'), fase: 'fim', ok: true, ms: 5 }, { ...passo('b', 'npm test'), rotulo: 'Rodando um comando' },
      { tipo: 'passo', fase: 'fim', id: 'b', rotulo: 'Rodando um comando', ok: false, ms: 5, saida: 'PreToolUse:Bash hook error: ["/srv/exemplo/bin/node" "/srv/exemplo/heavy-hook.mjs" --pasta "/srv/exemplo/x" || exit 2]: Ainda não chegou a vez de testar desta tarefa.' });
    await p.waitForTimeout(1500); await parado(p, bloco);
    // The command the hook refused: the sentence, without the paths, and nothing failed.
    assert.equal(await p.locator(`${bloco} .bt-sim`).innerText(), 'não rodou'); assert.equal(await p.locator(`${bloco} :is(.bt-falhou,.cv-passo.erro)`).count(), 0);
    assert.equal(await p.locator(`${bloco} pre`).last().textContent(), 'Ainda não chegou a vez de testar desta tarefa.'); assert.doesNotMatch(await p.locator(bloco).evaluate((n) => n.outerHTML), /srv\/exemplo|hook error/);
    await shot(p, `conversation-${largura}-live-refused`);
    await reler(base); await vivo(p, bloco); assert.equal(await p.locator(`${bloco} .bt-av.vivo`).count(), 1); assert.match(await p.locator(`${bloco} .cv-cartao-tempo`).innerText(), /^2\d min$/); assert.ok(antes);
    assert.deepEqual(mundo.erros, []);
  }
});
