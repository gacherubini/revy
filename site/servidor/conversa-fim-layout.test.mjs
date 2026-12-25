// Opening agent conversation lands on last message, with or without animation, even when card arrives later;
// who scrolled up to read is not pulled down. Real server, fake agent. Photo: FIM_FOTOS=<folder>.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { encontrarChrome } from '../../ops/arquivos/arquivos.mjs';
import { criarServidor } from './server.mjs';
import { arquivoPessoas } from '../../ops/comum/caminhos.mjs';
import { definirSenha } from '../../ops/pessoas/senha.mjs';

const CHROME = encontrarChrome();
const FOTOS = process.env.FIM_FOTOS;
const sem = { skip: !CHROME, timeout: 60_000 };
const T = Date.parse('2026-12-16T15:00:00Z');
const ID = '00000000-0000-4000-8000-000000000042';
// Long conversation, with markdown (list, code, table) so height only comes after drawing.
const LONGA = Array.from({ length: 40 }, (_, i) => [
  { role: 'user', texto: `Pergunta ${i + 1}: como está o lead ${i + 1}?`, quando: T + i * 60_000 },
  { role: 'assistant', texto: `Resposta ${i + 1}.\n\n- ponto um\n- ponto dois\n\n\`\`\`\nlinha de código ${i + 1}\n\`\`\`\n\n| a | b |\n|---|---|\n| ${i} | ${i * 2} |`, quando: T + i * 60_000 + 1000 },
]).flat();
LONGA.push({ role: 'assistant', texto: 'ÚLTIMA MENSAGEM DA CONVERSA', quando: T + 41 * 60_000 });

async function subir(t) {
  const raiz = await mkdtemp(join(tmpdir(), 'conversa-fim-')); t.after(() => rm(raiz, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  await mkdir(join(raiz, 'config'), { recursive: true }); await mkdir(join(raiz, 'estado'), { recursive: true }); await writeFile(join(raiz, '.env'), '');
  await writeFile(join(raiz, 'config', 'cliente.json'), JSON.stringify({ modulos: {} }));
  await writeFile(join(raiz, 'config', 'agentes.json'), JSON.stringify({ agentes: { vendas: { nome: 'Vendas', personagem: 'vendas', faz: 'Acha clientes', instrucoes: '', contas: [], criadoEm: '2026-12-01T00:00:00Z' } } }));
  await writeFile(arquivoPessoas(raiz), JSON.stringify({ ana: { dono: true } }));
  definirSenha(raiz, 'ana', 'senha-da-ana-123');
  const conversa = { id: ID, titulo: 'Leads da semana', agente: 'vendas', mensagens: LONGA };
  const agente = { estado: () => ({ dono: 'ana', disponivel: true }), andamento: () => [], falhas: () => [], cancelar: () => true, enviar: async () => ({ mensagem: 'feito', custo: null, uso: null }) };
  const claudeCode = { estado: async () => ({ estado: 'logado', dica: '' }), contas: async () => [], escrita: () => false, navegador: () => 'nenhum', listarNavegadores: async () => [], andamento: () => [], cancelar: () => true, falhas: () => [] };
  const conversas = { donaDe: async () => 'ana', daPessoa: async (id) => (id === ID ? { id, agente: 'vendas' } : null), registrar: async () => ({}), salvar: async (q, c) => ({ id: c.id, quando: new Date(T).toISOString() }), ocultar: async () => ({ ocultas: 0 }),
    listar: async (q, o = {}) => (o.agente === 'vendas' ? [{ ...conversa, quando: new Date(T).toISOString() }] : []) };
  const s = criarServidor({ raiz, senha: 'x', agora: () => T, env: { OPENCODE_API_KEY: 'k' }, agente, claudeCode, conversas, sincronizar: () => ({ status: 'ok' }), pausaSync: 0, uso: { listar: async () => [] }, push: { avisar: async () => ({}), chavePublica: () => 'k' } });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  t.after(() => new Promise((ok) => { s.closeAllConnections?.(); s.close(ok); }));
  return `http://127.0.0.1:${s.address().port}`;
}
let navegador;
test.after(async () => { await navegador?.close(); });
async function abrir(t, { movimento, altura = 900, largura = 1440 }) {
  const url = await subir(t);
  const e = await fetch(url + '/entrar', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ usuario: 'ana', senha: 'senha-da-ana-123' }) });
  const [nome, valor] = e.headers.get('set-cookie').split(';')[0].split('=');
  navegador ??= await chromium.launch({ executablePath: CHROME, headless: true });
  const ctx = await navegador.newContext({ viewport: { width: largura, height: altura }, locale: 'pt-BR', reducedMotion: movimento ? 'no-preference' : 'reduce' });
  t.after(() => ctx.close());
  await ctx.addCookies([{ name: nome, value: valor, url }]);
  const p = await ctx.newPage();
  const erros = []; p.on('pageerror', (er) => erros.push(er.message));
  // Agent's active conversation, as left after use (it returns on clicking agent in Team).
  await p.addInitScript((id) => { localStorage.setItem('vb:conversa-atual:ana:vendas', id); }, ID);
  await p.goto(url + '/conversa?agente=vendas');
  await p.locator('#workspace:not(.carregando)').waitFor();
  await p.getByText('ÚLTIMA MENSAGEM DA CONVERSA').waitFor();
  return { p, erros };
}
const folga = (p) => p.evaluate(() => { const c = document.getElementById('conversa'); return Math.round(c.scrollHeight - c.scrollTop - c.clientHeight); });
// Waits scroll to stop (animation included) and returns gap to end. Each read comes after two drawn frames:
// chat follows end on next frame (requestAnimationFrame, ResizeObserver) and mouse wheel also moves per frame;
// with busy machine a frame passes 100 ms, and reading before measures previous end.
async function parada(p) {
  let antes = -1;
  for (let i = 0; i < 40; i++) {
    const agora = await p.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok(document.getElementById('conversa').scrollTop)))));
    if (agora === antes) break;
    antes = agora; await p.waitForTimeout(100);
  }
  return folga(p);
}
// A card mounting only after conversation (proposal, preview, options), 360px, at end.
const cartaoTardio = (p, ms) => p.evaluate((ms) => new Promise((ok) => setTimeout(() => {
  const c = document.getElementById('conversa'), d = document.createElement('div');
  d.className = 'cv-cartao'; d.dataset.tardio = ''; d.style.height = '360px'; d.textContent = 'Cartão que chegou depois';
  c.append(d); ok();
}, ms)), ms);

for (const movimento of [false, true]) {
  test(`abrir uma conversa longa cai no fim, ${movimento ? 'com' : 'sem'} animação, e continua no fim quando um cartão chega depois`, sem, async (t) => {
    const { p, erros } = await abrir(t, { movimento });
    // Card arrives mid opening scroll (where it stopped midway).
    await cartaoTardio(p, 30);
    assert.ok(await parada(p) <= 2, `folga ${await folga(p)}px depois de abrir`);
    // An image of last card finishes loading and it grows.
    await p.evaluate(() => { document.querySelector('#conversa > [data-tardio]').style.height = '700px'; });
    assert.ok(await parada(p) <= 2, `folga ${await folga(p)}px depois do cartão crescer`);
    assert.equal(await p.locator('#rolar-fim').isVisible(), false);
    if (FOTOS) { mkdirSync(FOTOS, { recursive: true }); await p.screenshot({ path: join(FOTOS, `fim-${movimento ? 'anima' : 'reduz'}.png`) }); }
    assert.deepEqual(erros, []);
  });
}

// Browser lowers position alone when something collapses or area shrinks. Nobody scrolled up: conversation stays at end.
test('um bloco se recolhe e o texto cresce logo depois: a conversa continua no fim, sem "Mensagem nova"', sem, async (t) => {
  const { p } = await abrir(t, { movimento: true });
  await cartaoTardio(p, 0);
  await p.evaluate(() => { document.querySelector('#conversa > [data-tardio]').style.height = '1500px'; });
  assert.ok(await parada(p) <= 2);
  await p.evaluate(() => { const c = document.getElementById('conversa'), d = c.querySelector(':scope > [data-tardio]'); requestAnimationFrame(() => { d.style.height = '100px'; void c.scrollTop; setTimeout(() => { d.style.height = '1100px'; }, 0); }); });
  assert.ok(await parada(p) <= 2, `folga ${await folga(p)}px`);
  assert.equal(await p.locator('#rolar-fim').isVisible(), false);
});
test('a área da conversa encolhe (o quadro de entregas abre em cima): continua no fim', sem, async (t) => {
  const { p } = await abrir(t, { movimento: true });
  assert.ok(await parada(p) <= 2);
  await p.evaluate(() => { const c = document.getElementById('conversa'), d = document.createElement('div'); d.style.cssText = 'flex:none;height:260px'; c.before(d); });
  assert.ok(await parada(p) <= 2, `folga ${await folga(p)}px`);
  assert.equal(await p.locator('#rolar-fim').isVisible(), false);
});
test('subir pelo teclado ou pela barra de rolagem com o texto crescendo solta do fim', sem, async (t) => {
  const { p } = await abrir(t, { movimento: false });
  await cartaoTardio(p, 0); await parada(p);
  await p.evaluate(() => { const d = document.querySelector('#conversa > [data-tardio]'); let h = 360; window.__cresce = setInterval(() => { d.style.height = `${h += 3}px`; }, 16); });
  await p.evaluate(() => { const c = document.getElementById('conversa'); c.tabIndex = -1; c.focus({ preventScroll: true }); });
  await p.keyboard.press('PageUp'); await p.waitForTimeout(500);
  assert.ok(await folga(p) > 200, `teclado: folga ${await folga(p)}px`);
  await p.locator('#rolar-fim').click(); await p.waitForTimeout(200); assert.ok(await folga(p) < 80);
  await p.evaluate(() => { const c = document.getElementById('conversa'); c.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); c.scrollTop -= 600; });
  await p.waitForTimeout(500);
  assert.ok(await folga(p) > 200, `barra: folga ${await folga(p)}px`);
  await p.evaluate(() => { dispatchEvent(new PointerEvent('pointerup')); clearInterval(window.__cresce); });
});

test('quem subiu para ler fica onde está quando um cartão chega no fim', sem, async (t) => {
  const { p } = await abrir(t, { movimento: true });
  await parada(p);
  await p.mouse.move(700, 400);
  await p.mouse.wheel(0, -1500);
  await parada(p);
  const topo = await p.evaluate(() => document.getElementById('conversa').scrollTop);
  await cartaoTardio(p, 0);
  await p.waitForTimeout(300);
  assert.equal(await p.evaluate(() => document.getElementById('conversa').scrollTop), topo);
  assert.equal(await p.locator('#rolar-fim').isVisible(), true);
});
