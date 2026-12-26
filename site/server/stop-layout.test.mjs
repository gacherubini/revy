// Stop any time, on every agent (21 Dec 2026). Card without live stage on screen (server running tests) shows
// Stop and hears Esc; waiting message stays grey until answer; on gateway (OpenClaw), Esc with message waiting stops
// turn and it runs next. Real server; fake agent, Claude Code and pipeline routes. Photos: PARAR_FOTOS=<folder>.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { encontrarChrome } from '../../ops/files/files.mjs';
import { criarServidor } from './server.mjs';
import { arquivoPessoas } from '../../ops/common/paths.mjs';
import { definirSenha } from '../../ops/people/password.mjs';
import { registroEmMemoria } from '../../ops/approval/approval.mjs';

const CHROME = encontrarChrome();
const FOTOS = process.env.PARAR_FOTOS;
const sem = { skip: !CHROME, timeout: 60_000 };
const T = Date.parse('2026-12-21T22:40:00Z');
const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
// Invented agents: nothing here depends on Developer name.
const AGENTES = {
  'zq-obra-9': { personagem: 'trabalho', instrucoes: '', contas: [], nome: 'Obra', faz: 'Do pedido à PR', criadoEm: '2026-12-03T00:00:00Z', esteira: { etapas: { grill: true, produto: true, dev: true } } },
  'zq-ouvinte-7': { personagem: 'ideias', instrucoes: '', contas: [], nome: 'Ouvinte', faz: 'Trabalha no repo', criadoEm: '2026-12-06T00:00:00Z' },
};
const BANCO = [
  { id: ID(7), titulo: 'Botão quadrado', agente: 'zq-obra-9', mensagens: [{ role: 'user', texto: 'Botão quadrado' }] },
];

async function subir(t, { andamento = [], cliente = {} } = {}) {
  const raiz = await mkdtemp(join(tmpdir(), 'parar-layout-')); t.after(() => rm(raiz, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  await mkdir(join(raiz, 'config'), { recursive: true }); await mkdir(join(raiz, 'estado'), { recursive: true }); await writeFile(join(raiz, '.env'), '');
  await writeFile(join(raiz, 'config', 'cliente.json'), JSON.stringify({ modulos: { desenvolvedor: true }, ...cliente }));
  await writeFile(join(raiz, 'config', 'agentes.json'), JSON.stringify({ agentes: AGENTES }));
  await writeFile(arquivoPessoas(raiz), JSON.stringify({ ana: { dono: true } }));
  definirSenha(raiz, 'ana', 'senha-da-ana-123');
  const envios = [], meio = [], cancelados = [];
  let segurar = null, parar = null;
  const claudeCode = {
    estado: async () => ({ estado: 'logado', dica: '' }), contas: async () => [], enviar: async () => ({ mensagem: 'feito', custo: null, modelo: 'claude-code', uso: null }),
    mensagemNoMeio: () => ({ entregue: false }), naFrente: () => ({ entregue: false }), escrita: () => false, navegador: () => 'nenhum', listarNavegadores: async () => [], andamento: () => andamento.splice(0), cancelar: () => true, falhas: () => [],
  };
  const agente = {
    estado: () => ({ dono: 'ana', disponivel: true }), andamento: () => [], falhas: () => [],
    cancelar: (o) => { cancelados.push(o); parar?.({ mensagem: '_Parado a pedido._', parado: true }); return true; },
    mensagemNoMeio: (o) => { meio.push(o); return { entregue: true, id: `g${meio.length}` }; },
    enviar: async (a) => { envios.push(a); const extra = segurar ? await Promise.race([segurar(a), new Promise((ok) => { parar = ok; })]) : null; return { mensagem: 'feito', custo: null, modelo: a.escolha?.modelo, uso: null, ...(extra && typeof extra === 'object' && extra) }; },
  };
  const conversas = { ocultar: async () => ({ ocultas: 0 }), renomear: async (q, id, titulo) => ({ id, titulo }), donaDe: async () => 'ana', daPessoa: async (id) => { const g = BANCO.find((x) => x.id === id); return g ? { id: g.id, agente: g.agente } : null; }, registrar: async () => ({}), salvar: async (q, c) => ({ id: c.id, quando: new Date(T).toISOString() }),
    listar: async (q, o = {}) => BANCO.filter((c) => (c.agente ?? null) === (o.agente && o.agente !== 'revy' ? o.agente : null)).map((c) => ({ ...c, quando: new Date(T).toISOString() })) };
  const s = criarServidor({ raiz, senha: 'x', agora: () => T, env: { OPENCODE_API_KEY: 'k' }, agente, claudeCode, conversas, aprovacoes: registroEmMemoria(), sincronizar: () => ({ status: 'ok' }), pausaSync: 0, uso: { listar: async () => [] }, push: { avisar: async () => ({}), chavePublica: () => 'k' } });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  t.after(() => new Promise((ok) => { s.closeAllConnections?.(); s.close(ok); }));
  return { url: `http://127.0.0.1:${s.address().port}`, envios, meio, cancelados, travar: (f) => { segurar = f; } };
}
let navegador;
test.after(async () => { await navegador?.close(); });
async function abrir(t, caminho, { preparar, andamento, cliente } = {}) {
  const srv = await subir(t, { andamento, cliente });
  const e = await fetch(srv.url + '/entrar', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ usuario: 'ana', senha: 'senha-da-ana-123' }) });
  const [nome, valor] = e.headers.get('set-cookie').split(';')[0].split('=');
  navegador ??= await chromium.launch({ executablePath: CHROME, headless: true });
  const ctx = await navegador.newContext({ viewport: { width: 1280, height: 860 }, locale: 'pt-BR', reducedMotion: 'reduce', colorScheme: 'light' });
  t.after(() => ctx.close());
  await ctx.addCookies([{ name: nome, value: valor, url: srv.url }]);
  const p = await ctx.newPage();
  const erros = [], posts = [];
  p.on('pageerror', (x) => erros.push(x.message));
  p.on('request', (r) => { if (r.method() === 'POST') posts.push({ url: new URL(r.url()).pathname, corpo: JSON.parse(r.postData() || '{}') }); });
  await preparar?.(p);
  await p.goto(srv.url + caminho);
  await p.locator('#workspace:not(.carregando)').waitFor();
  return { ...srv, p, erros, posts };
}
const esperarPost = async (r, url) => { for (let i = 0; i < 80 && !r.posts.some((x) => x.url === url); i++) await r.p.waitForTimeout(50); return r.posts.find((x) => x.url === url); };
const foto = async (p, nome) => { if (!FOTOS) return; mkdirSync(FOTOS, { recursive: true }); await p.screenshot({ path: join(FOTOS, nome) }); };

// Card mid server tests: no `claude` of it in progress list, only phase.
const NOS_TESTES = () => ({
  card: { numero: 7, titulo: 'Botão quadrado', repo: 'acme/app', estado: 'fazendo', etapa: 'dev', conversa: ID(7), atualizado: '2026-12-21T22:40:41Z', pr: null, motivo: null, esperandoVoce: false },
  etapas: [{ etapa: 'grill', estado: 'feita' }, { etapa: 'produto', estado: 'feita' }, { etapa: 'aprovacao', estado: 'feita' }, { etapa: 'dev', estado: 'agora' }, { etapa: 'pr', estado: 'falta' }],
  arquivos: { decisoes: '', spec: '# Spec' }, perguntaAberta: null, podeMandarNaMain: false, andamento: [{ id: 1, texto: 'Rodando os testes do que mudou.', quando: '2026-12-21T22:40:42Z', etapa: true }],
  fase: { nome: 'testes', texto: 'Rodando os testes', desde: T - 60_000 }, podeParar: true, respostas: 0,
});
// Pipeline routes in browser: GET returns `estado.card`; each POST answers what test arranged.
function esteiraFalsa(estado, respostas = {}) {
  return async (p) => {
    await p.route('**/api/esteira/**', (rota) => {
      const r = rota.request(), caminho = new URL(r.url()).pathname;
      if (caminho === '/api/esteira/conversa') return rota.fulfill({ contentType: 'application/json', body: JSON.stringify({ deCard: true }) }); // what the server answers for a card's own conversation
      if (r.method() === 'GET' && caminho === '/api/esteira/card') return rota.fulfill({ contentType: 'application/json', body: JSON.stringify(estado.card) });
      if (r.method() === 'GET') return rota.fulfill({ contentType: 'application/json', body: JSON.stringify(caminho.endsWith('/esperando') ? { itens: [] } : {}) });
      const corpo = respostas[caminho]?.(JSON.parse(r.postData() || '{}')) ?? { ok: true };
      return rota.fulfill({ contentType: 'application/json', body: JSON.stringify(corpo) });
    });
  };
}
const DO_CARD = `/conversa?agente=zq-obra-9&abrir=${ID(7)}`;

test('card in server tests: Stop shows and stops card (no live stage on screen)', sem, async (t) => {
  const estado = { card: NOS_TESTES() };
  const r = await abrir(t, DO_CARD, { preparar: esteiraFalsa(estado, { '/api/esteira/parar': () => { estado.card = { ...estado.card, card: { ...estado.card.card, estado: 'travou', motivo: 'Você parou o card.' }, fase: null, podeParar: false }; return { card: estado.card.card }; } }) });
  await r.p.locator('.fase-viva').waitFor();
  await r.p.locator('#cancelar').waitFor({ state: 'visible' });
  await foto(r.p, '1-testes-com-parar.png');
  await r.p.locator('#cancelar').click();
  assert.deepEqual((await esperarPost(r, '/api/esteira/parar')).corpo, { numero: 7 });
  await r.p.locator('#cancelar').waitFor({ state: 'hidden' });
  assert.deepEqual(r.erros, []);
});

// Esc counted: talk stays full, without notice, and live signal ("thinking", or phase card) comes right below.
const cheiaComPensando = (p, fala) => p.waitForFunction((fala) => {
  const x = [...document.querySelectorAll('#conversa > .cv-msg.user')].find((d) => d.textContent.includes(fala));
  if (!x || x.classList.contains('na-fila') || x.querySelector('.cv-fila-card') || /Ele parou para te ouvir|Parando…/.test(x.parentElement.innerText)) return false;
  let y = x.nextElementSibling; while (y && !y.matches('.cv-msg, #esteira-ponta')) y = y.nextElementSibling;
  return Boolean((y?.matches('.digitando') ? y : y?.querySelector('.fase-viva'))?.getClientRects().length);
}, fala, { timeout: 8000 });

test('card in server tests: message stays gray until answer; Esc stops what runs and makes it heard', sem, async (t) => {
  const estado = { card: NOS_TESTES() };
  const r = await abrir(t, DO_CARD, { preparar: esteiraFalsa(estado, {
    '/api/esteira/mensagem': () => ({ entregue: false, respondendo: true }),
    '/api/esteira/na-frente': () => ({ entregue: true, reaberta: true }),
  }) });
  await r.p.locator('.fase-viva').waitFor();
  await r.p.locator('#pedido').fill('vamos puxar toda essa task pro meu PC');
  await r.p.keyboard.press('Enter');
  const cinza = r.p.locator('.cv-msg.user.na-fila', { hasText: 'vamos puxar' });
  await cinza.waitFor();
  assert.match(await cinza.innerText(), /Esc para rodar agora/);
  // Truly grey: queue drawing (dashed, no background, faded text), not read message bubble.
  const tom = (sel) => r.p.locator(sel).evaluate((el) => { const s = getComputedStyle(el); return { contorno: s.outlineStyle, fundo: s.backgroundColor, cor: s.color }; });
  const espera = await tom('.cv-msg.user.na-fila .cv-corpo'), lida = await tom('#conversa .cv-msg.user:not(.na-fila) .cv-corpo');
  assert.equal(espera.contorno, 'dashed'); assert.equal(espera.fundo, 'rgba(0, 0, 0, 0)');
  assert.notEqual(espera.cor, lida.cor, 'o texto da que espera é mais apagado que o da lida');
  await foto(r.p, '2-mensagem-cinza-nos-testes.png');
  await r.p.keyboard.press('Escape');
  assert.deepEqual((await esperarPost(r, '/api/esteira/na-frente')).corpo, { numero: 7 });
  await cheiaComPensando(r.p, 'vamos puxar');
  await foto(r.p, '3-esc-parou-para-ouvir.png');
  assert.equal(r.posts.filter((x) => x.url === '/api/esteira/mensagem').length, 1, 'o Esc não manda a mensagem de novo');
  assert.equal(r.posts.some((x) => x.url === '/api/esteira/parar'), false, 'o Esc com mensagem esperando é o na-frente, que para e reabre');
  assert.deepEqual(r.erros, []);
});

// 21 Dec proof: Dev was closing and screen still showed it running when message went; it stayed "Stored for next
// stage", without Esc, and Esc became only Stop. Who knows nobody reads it is server (`respondendo`): it stays grey with Run now.
test('card: stage screen still shows just closed; server says nobody reads, Esc stops and makes it heard', sem, async (t) => {
  const estado = { card: NOS_TESTES() };
  const r = await abrir(t, DO_CARD, { andamento: [{ conversa: ID(7), texto: 'prompt da etapa', agente: 'zq-obra-9', card: 7, etapa: 'dev', desde: T }],
    preparar: esteiraFalsa(estado, { '/api/esteira/mensagem': () => ({ entregue: false, respondendo: true }), '/api/esteira/na-frente': () => ({ entregue: true, reaberta: true }) }) });
  await r.p.locator('#conversa .cv-msg.digitando').first().waitFor();
  await r.p.locator('#pedido').fill('para e me escuta');
  await r.p.keyboard.press('Enter');
  const cinza = r.p.locator('.cv-msg.user.na-fila', { hasText: 'para e me escuta' });
  await cinza.waitFor();
  assert.match(await cinza.innerText(), /Esc para rodar agora/);
  await r.p.keyboard.press('Escape');
  assert.deepEqual((await esperarPost(r, '/api/esteira/na-frente')).corpo, { numero: 7 });
  await cheiaComPensando(r.p, 'para e me escuta');
  assert.equal(r.posts.some((x) => x.url === '/api/esteira/parar'), false);
  assert.deepEqual(r.erros, []);
});

test('card in server tests: arriving answer removes message gray', sem, async (t) => {
  const estado = { card: NOS_TESTES() };
  const r = await abrir(t, DO_CARD, { preparar: esteiraFalsa(estado, { '/api/esteira/mensagem': () => ({ entregue: false, respondendo: true }) }) });
  await r.p.locator('.fase-viva').waitFor();
  await r.p.locator('#pedido').fill('o que está fazendo?');
  await r.p.keyboard.press('Enter');
  const cinza = r.p.locator('.cv-msg.user.na-fila', { hasText: 'o que está fazendo?' });
  await cinza.waitFor();
  const salva = BANCO[0], eram = salva.mensagens;
  t.after(() => { salva.mensagens = eram; });
  salva.mensagens = [...eram, { role: 'user', texto: 'o que está fazendo?' }, { role: 'assistant', texto: 'Estou rodando os testes do que mudou. Pode parar quando quiser.' }];
  estado.card = { ...estado.card, respostas: 1 };
  await r.p.locator('#conversa .cv-msg.assistant', { hasText: 'Pode parar quando quiser' }).waitFor({ timeout: 15_000 });
  await cinza.waitFor({ state: 'detached', timeout: 10_000 });
  await foto(r.p, '4-respondida-nos-testes.png');
  assert.deepEqual(r.erros, []);
});

test('gateway (invented agent): Esc with waiting message stops turn and it runs next', { ...sem, timeout: 90_000 }, async (t) => {
  const lote = [{ tipo: 'inicio' }, { tipo: 'passo', fase: 'inicio', id: 'a', rotulo: 'Rodando um comando', detalhe: 'npm test' }];
  const r = await abrir(t, '/conversa?agente=zq-ouvinte-7', { preparar: (p) => p.route('**/api/agente/passos**', (rota) => {
    const desde = new URL(rota.request().url()).searchParams.get('desde');
    const de = desde === 'turno' ? 0 : desde === '-1' ? lote.length : Number(desde);
    return rota.fulfill({ contentType: 'application/json', body: JSON.stringify({ pos: lote.length, eventos: lote.slice(de) }) });
  }) });
  r.travar(() => new Promise(() => {}));
  await r.p.locator('#pedido').fill('Leia os sete arquivos');
  await r.p.locator('#enviar').click();
  await r.p.locator('.cv-msg.digitando .cv-cartao').waitFor();
  await r.p.locator('#pedido').fill('para e me diz quantos leu');
  await r.p.keyboard.press('Enter');
  const cinza = r.p.locator('.cv-msg.user.na-fila.no-meio');
  await cinza.waitFor();
  await cinza.locator('.cv-fila-card').click();
  assert.deepEqual(await cinza.locator('.cv-fila-acoes button').allTextContents(), ['Rodar agora', 'Editar', 'Tirar']);
  await cinza.locator('.cv-fila-card').click();
  await r.p.locator('#pedido').focus();
  await r.p.keyboard.press('Escape');
  await esperarPost(r, '/api/agente/cancelar');
  for (let i = 0; i < 100 && !r.cancelados.length; i++) await r.p.waitForTimeout(50);
  assert.equal(r.cancelados.length, 1, 'o turno do gateway parou (chat.abort no servidor)');
  for (let i = 0; i < 100 && r.envios.length < 2; i++) await r.p.waitForTimeout(50);
  assert.equal(r.envios.length, 2, 'a mensagem que esperava rodou como o turno seguinte');
  assert.match(r.envios[1].texto, /para e me diz quantos leu$/);
  await foto(r.p, '5-gateway-esc.png');
  assert.deepEqual(r.erros, []);
});

// 22 Dec 2026, on his phone: mid message already read stayed above "Stopped on request" and did not run. Goes below and runs.
for (const [lida, falou] of [[true, false], [true, true], [false, false]]) test(`gateway (invented agent): Stop with middle message${lida ? 'lida e sem resposta' : 'ainda não lida'}${falou ? ', depois de ele já ter escrito' : ''}: it goes below Stopped and runs`, { ...sem, timeout: 90_000 }, async (t) => {
  const lote = [{ tipo: 'inicio' }, ...(falou ? [{ tipo: 'texto', texto: 'Vou ler os oito.' }] : []), { tipo: 'passo', fase: 'inicio', id: 'a', rotulo: 'Lendo', detalhe: 'a.md' }];
  const r = await abrir(t, '/conversa?agente=zq-ouvinte-7', { preparar: (p) => p.route('**/api/agente/passos**', (rota) => {
    const desde = new URL(rota.request().url()).searchParams.get('desde');
    const de = desde === 'turno' ? 0 : desde === '-1' ? lote.length : Number(desde);
    return rota.fulfill({ contentType: 'application/json', body: JSON.stringify({ pos: lote.length, eventos: lote.slice(de) }) });
  }) });
  r.travar(() => (r.envios.length > 1 ? null : new Promise(() => {})));
  await r.p.locator('#pedido').fill('comi isso'); await r.p.locator('#enviar').click();
  await r.p.locator('.cv-msg.digitando .cv-cartao').waitFor();
  await r.p.locator('#pedido').fill('era o tradicional'); await r.p.keyboard.press('Enter');
  await r.p.locator('.cv-msg.user.na-fila.no-meio').waitFor();
  if (lida) { lote.push({ tipo: 'lida', id: 'g1' }); await r.p.locator('.cv-msg.user:not(.na-fila)', { hasText: 'era o tradicional' }).waitFor(); }
  await r.p.locator('#cancelar').click();
  for (let i = 0; i < 100 && r.envios.length < 2; i++) await r.p.waitForTimeout(50);
  assert.equal(r.envios.length, 2, 'rodou em seguida, sem outro toque'); assert.match(r.envios[1].texto, /era o tradicional$/);
  await r.p.locator('#conversa .cv-msg.assistant', { hasText: 'feito' }).waitFor();
  const falas = (await r.p.locator('#conversa > .cv-msg').allInnerTexts()).map((x) => ['comi isso', 'era o tradicional', 'Parado a pedido', 'feito'].find((y) => x.includes(y)) ?? x);
  assert.deepEqual(falas, ['comi isso', 'Parado a pedido', 'era o tradicional', 'feito']);
  await foto(r.p, `parar-meio-${lida ? 'lida' : 'nao-lida'}${falou ? '-falou' : ''}.png`);
  assert.deepEqual(r.erros, []);
});

// Same with connection lost midway (phone screen off): page closes turn by stored conversation.
test('gateway (invented agent): page lost connection and turn stopped: unanswered middle one still drops and runs', { ...sem, timeout: 90_000 }, async (t) => {
  const lote = [{ tipo: 'inicio' }, { tipo: 'passo', fase: 'inicio', id: 'a', rotulo: 'Lendo', detalhe: 'a.md' }];
  let conversa = null, vivo = true, cair, envios = 0;
  const r = await abrir(t, '/conversa?agente=zq-ouvinte-7', { preparar: async (p) => {
    await p.route('**/api/agente/passos**', (rota) => {
      const desde = new URL(rota.request().url()).searchParams.get('desde');
      const de = desde === 'turno' ? 0 : desde === '-1' ? lote.length : Number(desde);
      return rota.fulfill({ json: { pos: lote.length, eventos: lote.slice(de) } });
    });
    await p.route('**/api/agente/mensagem', async (x) => {
      if (++envios > 1) return x.continue();
      conversa = JSON.parse(x.request().postData()).conversa; await new Promise((ok) => { cair = ok; }); return x.abort('connectionreset');
    });
    await p.route('**/api/agente/no-meio', (x) => x.fulfill({ json: { entregue: true, id: 'g1' } }));
    await p.route('**/api/agente/andamento', (x) => x.fulfill({ json: { falhas: [], andamento: conversa && vivo ? [{ conversa, texto: 'comi isso', agente: 'zq-ouvinte-7', desde: T, ouve: true }] : [] } }));
  } });
  await r.p.locator('#pedido').fill('comi isso'); await r.p.locator('#enviar').click();
  await r.p.locator('.cv-msg.digitando .cv-cartao').waitFor();
  await r.p.locator('#pedido').fill('era o tradicional'); await r.p.keyboard.press('Enter');
  await r.p.locator('.cv-msg.user.na-fila.no-meio').waitFor();
  lote.push({ tipo: 'lida', id: 'g1' }); await r.p.locator('.cv-msg.user:not(.na-fila)', { hasText: 'era o tradicional' }).waitFor();
  BANCO.push({ id: conversa, titulo: 'comi isso', agente: 'zq-ouvinte-7', mensagens: [{ role: 'user', texto: 'comi isso' }, { role: 'assistant', texto: '_Parado a pedido._', parado: true }, { role: 'user', texto: 'era o tradicional', naoLida: true }] });
  t.after(() => BANCO.splice(BANCO.findIndex((x) => x.id === conversa), 1));
  cair(); await r.p.waitForTimeout(300); vivo = false;
  for (let i = 0; i < 160 && !r.envios.length; i++) await r.p.waitForTimeout(50);
  assert.equal(r.envios.length, 1, 'a do meio rodou'); assert.match(r.envios[0].texto, /era o tradicional$/);
  await r.p.locator('#conversa .cv-msg.assistant', { hasText: 'feito' }).waitFor();
  const falas = (await r.p.locator('#conversa > .cv-msg').allInnerTexts()).map((x) => ['comi isso', 'era o tradicional', 'Parado a pedido', 'feito'].find((y) => x.includes(y)) ?? x);
  assert.deepEqual(falas, ['comi isso', 'Parado a pedido', 'era o tradicional', 'feito']);
  assert.deepEqual(r.erros, []);
});

// 22 Dec 2026: owner sent "ok" on one screen, other did not show turn running, and second "ok" stayed as "No answer:
// This conversation is still answering". Message did not fail: screen starts showing turn in progress and message enters it.
for (const [motor, claudeCode] of [['gateway', false], ['Claude Code', true]]) {
  test(`turn open on another screen (${motor}, invented agent): screen shows turn and message enters it, without "Sem resposta"`, sem, async (t) => {
    let conversa = null; const meio = [];
    const r = await abrir(t, '/conversa?agente=zq-ouvinte-7', { preparar: async (p) => {
      await p.route('**/api/agente/mensagem', (x) => { conversa = JSON.parse(x.request().postData()).conversa; return x.fulfill({ status: 503, json: { erro: 'This chat is still answering. Wait or open another one.', codigo: 'chat-busy' } }); });
      await p.route('**/api/agente/andamento', (x) => x.fulfill({ json: { falhas: [], andamento: conversa ? [{ conversa, texto: 'faz a demo', agente: 'zq-ouvinte-7', desde: T - 60_000, ouve: true, claudeCode }] : [] } }));
      await p.route((u) => /\/api\/(agente|claude-code)\/no-meio$/.test(new URL(u).pathname), (x) => { meio.push([new URL(x.request().url()).pathname, JSON.parse(x.request().postData())]); return x.fulfill({ json: { entregue: true, id: 'm1' } }); });
    } });
    await r.p.locator('#pedido').fill('ok, pode ir'); await r.p.keyboard.press('Enter');
    await r.p.locator('.cv-msg.user.na-fila', { hasText: 'ok, pode ir' }).waitFor();
    await foto(r.p, `outra-tela-${claudeCode ? 'claude' : 'gateway'}.png`);
    assert.equal(meio.length, 1); assert.equal(meio[0][0], claudeCode ? '/api/claude-code/no-meio' : '/api/agente/no-meio');
    assert.deepEqual([meio[0][1].conversa, meio[0][1].texto], [conversa, 'ok, pode ir']);
    assert.equal(await r.p.locator('.cv-msg.user', { hasText: 'faz a demo' }).count(), 1, 'a pergunta da outra tela aparece');
    assert.equal(await r.p.locator('.cv-msg.digitando').count(), 1, 'o turno em curso aparece ao vivo');
    assert.equal(await r.p.locator('.cv-msg.user', { hasText: 'ok, pode ir' }).count(), 1, 'uma vez só');
    assert.equal(await r.p.getByText('Sem resposta').count(), 0);
    assert.equal(await r.p.locator('#cancelar').isVisible(), true);
    assert.deepEqual(r.erros, []);
  });
}

// 25 Dec 2026: with the dashboard in English, an answer given while the previous reply was closing stayed as "No response:
// This chat is still answering", and the queue stopped. The screen waits a moment and sends again.
test('sent while the previous reply is closing: goes alone a moment later, without "Sem resposta"', sem, async (t) => {
  let sends = 0;
  const r = await abrir(t, '/conversa?agente=zq-ouvinte-7', { preparar: async (p) => {
    await p.route('**/api/agente/andamento', (x) => x.fulfill({ json: { falhas: [], andamento: [] } }));
    await p.route('**/api/agente/mensagem', (x) => x.fulfill(++sends < 3 ? { status: 503, json: { erro: 'This chat is still answering. Wait or open another one.', codigo: 'chat-busy' } } : { json: { mensagem: 'Combinado.' } }));
  } });
  await r.p.locator('#pedido').fill('Links no comentário'); await r.p.keyboard.press('Enter');
  await r.p.getByText('Combinado.').first().waitFor();
  assert.equal(sends, 3);
  assert.equal(await r.p.locator('.cv-msg.user', { hasText: 'Links no comentário' }).count(), 1);
  assert.equal(await r.p.getByText('Sem resposta').count(), 0);
  assert.deepEqual(r.erros, []);
});

// 25 Dec 2026: on Claude Code, Stop during that wait did not cancel it, and the message still went out. Whatever the server says about
// the stop, and also when Stop comes before the busy refusal: no resend, and the conversation stays stopped.
for (const [name, reply, early] of [
  ['during the wait', { cancelado: false }],
  ['during the wait, previous reply closing', { cancelado: false, fechando: true }],
  ['before the refusal, previous reply closing', { cancelado: false, fechando: true }, true],
]) {
  test(`Stop cancels the resend on Claude Code (${name})`, sem, async (t) => {
    let sends = 0, refuse; const stopped = new Promise((ok) => { refuse = ok; });
    const r = await abrir(t, '/conversa?agente=zq-ouvinte-7', { cliente: { claudeSemTerminal: true }, preparar: async (p) => {
      p.setDefaultTimeout(8000);
      await p.route('**/api/agente/andamento', (x) => x.fulfill({ json: { falhas: [], andamento: [] } }));
      await p.route('**/api/claude-code/cancelar', (x) => x.fulfill({ json: reply }));
      await p.route('**/api/claude-code/no-meio', (x) => x.fulfill({ json: { entregue: false } }));
      await p.route('**/api/claude-code/mensagem', async (x) => {
        if (++sends > 1) return x.fulfill({ json: { mensagem: 'Combinado.', modelo: 'claude-code' } });
        if (early) await stopped;
        return x.fulfill({ status: 503, json: { erro: 'This chat is still answering. Wait or open another one.', codigo: 'chat-busy' } });
      });
    } });
    await r.p.locator('#seletor').click(); await r.p.locator('#lista-modelos [data-modelo="claude-code"]').click(); await r.p.keyboard.press('Escape');
    const refused = r.p.waitForResponse('**/api/claude-code/mensagem');
    await r.p.locator('#pedido').fill('Links no comentário'); await r.p.keyboard.press('Enter');
    if (!early) { await refused; await r.p.waitForTimeout(300); }
    await r.p.locator('#pedido').fill('e o rodapé'); await r.p.keyboard.press('Enter');
    const queued = r.p.locator('#fila-envio .cv-fila-item', { hasText: 'e o rodapé' });
    await queued.waitFor();
    const answered = r.p.waitForResponse('**/api/claude-code/cancelar');
    await r.p.locator('#cancelar').click(); await answered;
    if (early) { await r.p.waitForTimeout(200); refuse(); await refused; }
    await r.p.waitForTimeout(2500);
    assert.equal(sends, 1, 'the message is not sent again');
    assert.equal(await queued.count(), 1, 'what was queued stays held by the Stop');
    assert.equal(await r.p.getByText('Você parou. A fila espera.').count(), 1);
    assert.equal(await r.p.locator('.cv-msg.user', { hasText: 'Links no comentário' }).count(), 1);
    assert.equal(await r.p.getByText('Parado a pedido').count(), 1);
    assert.equal(await r.p.getByText('Sem resposta').count(), 0);
    assert.equal(await r.p.getByText('Terminando: rodando testes').count(), 0);
    assert.equal(await r.p.locator('#cancelar').isVisible(), false);
    assert.deepEqual(r.erros, []);
  });
}

test('Stop on a queued message refused as busy: it is not sent again (Claude Code)', sem, async (t) => {
  let sends = 0, answer, refuse;
  const first = new Promise((ok) => { answer = ok; }), stopped = new Promise((ok) => { refuse = ok; });
  const r = await abrir(t, '/conversa?agente=zq-ouvinte-7', { cliente: { claudeSemTerminal: true }, preparar: async (p) => {
    p.setDefaultTimeout(8000);
    await p.route('**/api/agente/andamento', (x) => x.fulfill({ json: { falhas: [], andamento: [] } }));
    await p.route('**/api/claude-code/cancelar', (x) => x.fulfill({ json: { cancelado: false, fechando: true } }));
    await p.route('**/api/claude-code/no-meio', (x) => x.fulfill({ json: { entregue: false } }));
    await p.route('**/api/claude-code/mensagem', async (x) => {
      if (++sends === 1) { await first; return x.fulfill({ json: { mensagem: 'Combinado.', modelo: 'claude-code' } }); }
      await stopped;
      return x.fulfill({ status: 503, json: { erro: 'This chat is still answering. Wait or open another one.', codigo: 'chat-busy' } });
    });
  } });
  await r.p.locator('#seletor').click(); await r.p.locator('#lista-modelos [data-modelo="claude-code"]').click(); await r.p.keyboard.press('Escape');
  await r.p.locator('#pedido').fill('Links no comentário'); await r.p.keyboard.press('Enter');
  await r.p.locator('#pedido').fill('e o rodapé'); await r.p.keyboard.press('Enter');
  await r.p.locator('#fila-envio .cv-fila-item', { hasText: 'e o rodapé' }).waitFor();
  const second = r.p.waitForRequest('**/api/claude-code/mensagem');
  answer(); await second;
  const answered = r.p.waitForResponse('**/api/claude-code/cancelar');
  await r.p.locator('#cancelar').click(); await answered;
  await r.p.waitForTimeout(200); refuse();
  await r.p.waitForTimeout(6000); // past the queue's 5 s retry
  assert.equal(sends, 2, 'the queued message is not sent again');
  assert.equal(await r.p.locator('.cv-msg.user', { hasText: 'e o rodapé' }).count(), 1);
  assert.equal(await r.p.locator('#fila-envio .cv-fila-item').count(), 0);
  assert.equal(await r.p.getByText('Parado a pedido').count(), 1);
  assert.equal(await r.p.getByText('Sem resposta').count(), 0);
  assert.equal(await r.p.locator('#cancelar').isVisible(), false);
  assert.deepEqual(r.erros, []);
});

test('busy conversation without server turn in progress: stays failure, with reason and Try again', sem, async (t) => {
  const r = await abrir(t, '/conversa?agente=zq-ouvinte-7', { preparar: (p) => p.route('**/api/agente/mensagem', (x) => x.fulfill({ status: 503, json: { erro: 'This chat is still answering. Wait or open another one.', codigo: 'chat-busy' } })) });
  await r.p.locator('#pedido').fill('oi'); await r.p.keyboard.press('Enter');
  await r.p.getByText('Sem resposta').waitFor();
  assert.equal(await r.p.locator('.cv-msg.user', { hasText: 'oi' }).count(), 1);
});
