// The Conversation tied to an agent: header, the conversation model selector (as in Revy), route by the chosen model and `agente`
// on every send, history only of the agent, deleted agent read only and the engine switch line. Real server, fake agent and Claude Code.
// Photo: AGENTE_FOTOS=<folder>.
import { testeDaParte } from '../../ops/tests/parts.mjs';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { encontrarChrome } from '../../ops/files/files.mjs';
import { criarServidor } from './server.mjs';
import { arquivoPessoas, pastaEsteira } from '../../ops/common/paths.mjs';
import { GRAVADOR, analisarQuadros } from './frame-recorder.mjs';
import { definirSenha } from '../../ops/people/password.mjs';
import { registroEmMemoria, conferir, eventoDaAprovacao, publica } from '../../ops/approval/approval.mjs';
import { comFormatoDoPainel } from './presentation.mjs';

// The field's single selector (model-picker.mjs): the <select>s became hidden state; choosing is opening the menu and tapping.
const abrirSeletor = async (p) => { if ((await p.locator('#seletor').getAttribute('aria-expanded')) !== 'true') await p.locator('#seletor').click(); await p.locator('#menu-modelo').waitFor({ state: 'visible' }); };
const escolherNoMenu = async (p, tipo, valor) => {
  await abrirSeletor(p); await p.locator(`#menu-modelo [data-${tipo}="${valor}"]`).click();
  if ((await p.locator('#seletor').getAttribute('aria-expanded')) === 'true') await p.keyboard.press('Escape');
};
const escolherConta = async (p, valor) => { await abrirSeletor(p); await p.locator(`#lista-contas [data-conta="${valor}"]`).click(); await p.keyboard.press('Escape'); };
// The cases run split across conversa-agente-layout-N.test.mjs, so they do not run one by one.
const test = testeDaParte(import.meta.url);
const CHROME = encontrarChrome();
const FOTOS = process.env.AGENTE_FOTOS;
const sem = { skip: !CHROME, timeout: 60_000 };
// The chat is measured at the text size (default 17px, designed for 15px): the old measures times U.
const U = 17 / 15;
const T = Date.parse('2026-12-10T15:00:00Z');
const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const msg = (texto) => [{ role: 'user', texto }, { role: 'assistant', texto: `re: ${texto}` }];
// Only goes in with the guardarSkill module on (the other tests count Revy's conversations).
const CONVERSA_DA_SKILL =
  { id: ID(10), titulo: 'Guardar uma skill', agente: undefined, mensagens: [{ role: 'user', texto: 'guarde isso', quando: T }, { role: 'assistant', texto: 'Montei a skill', quando: T + 1000 }, { role: 'user', texto: 'obrigado', quando: T + 60_000 }, { role: 'assistant', texto: 'De nada', quando: T + 61_000 }] };
const BANCO = [
  { id: ID(1), titulo: 'Conversa da Revy', agente: undefined, mensagens: msg('revy') },
  { id: ID(2), titulo: 'Conversa antiga', agente: null, mensagens: msg('antiga') },
  { id: ID(3), titulo: 'Fechar o mês', agente: 'financas', modelo: 'opencode-go/deepseek-v4.1-flash', esforco: 'max', mensagens: msg('mês') },
  { id: ID(4), titulo: 'Trocou de motor', agente: 'financas', modelo: 'claude-code', esforco: 'high', mensagens: msg('motor') },
  { id: ID(5), titulo: 'Revisar o código', agente: 'codigo', modelo: 'claude-code', esforco: 'high', mensagens: msg('código') },
  { id: ID(6), titulo: 'De um agente apagado', agente: 'sumiu', mensagens: msg('sumiu') },
  { id: ID(11), titulo: 'Rotina: Bom dia — 17/12', agente: 'desenvolvedor', mensagens: [{ role: 'user', texto: 'Ver os PRs abertos', rotina: { id: 'r1', nome: 'Bom dia', titulo: 'Rotina: Bom dia — 17/12' } }, { role: 'assistant', texto: 'Dois PRs abertos.' }] },
  { id: ID(9), titulo: 'Gravada no Claude Code (DeepSeek)', agente: 'desenvolvedor', modelo: 'claude-code-deepseek', esforco: 'high', mensagens: msg('antigo') },
  { id: ID(7), titulo: 'Fazer a tela X', agente: 'desenvolvedor-2', mensagens: [{ role: 'user', texto: 'Fazer a tela X' }] },
  { id: ID(8), titulo: 'Outro card', agente: 'desenvolvedor-2', mensagens: [{ role: 'user', texto: 'Outro card' }] },
];

// `contas`: turns on Claude accounts (personal, the default, and work), as on the VPS.
async function subir(t, { guardarSkill = false, comVoz = false, andamento = [], andamentoClaude = () => [], desenvolvedor = true, banco, design, contas = false, extras = [], maisAgentes = {} } = {}) {
  const raiz = await mkdtemp(join(tmpdir(), 'conversa-agente-')); t.after(() => rm(raiz, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  await mkdir(join(raiz, 'config'), { recursive: true }); await mkdir(join(raiz, 'estado'), { recursive: true }); await writeFile(join(raiz, '.env'), '');
  await writeFile(join(raiz, 'config', 'cliente.json'), JSON.stringify({ modulos: { ...(comVoz && { voz: true }), ...(desenvolvedor && { desenvolvedor: true }), ...(contas && { contasClaude: true }), ...(guardarSkill && { guardarSkill: true }) } }));
  if (contas) await writeFile(join(raiz, 'config', 'contas-claude.json'), JSON.stringify({ padrao: 'pessoal', contas: [{ nome: 'pessoal' }, { nome: 'trabalho' }] }));
  const base = { personagem: 'financas', instrucoes: '', contas: [] };
  await writeFile(join(raiz, 'config', 'agentes.json'), JSON.stringify({ agentes: {
    financas: { ...base, nome: 'Finanças', faz: 'Fecha o mês e cobra o que falta', criadoEm: '2026-12-01T00:00:00Z' },
    codigo: { ...base, nome: 'Código', personagem: 'trabalho', faz: 'Revisa e escreve código', modelo: 'claude', criadoEm: '2026-12-02T00:00:00Z' },
    'desenvolvedor-2': { ...base, nome: 'Desenvolvedor', personagem: 'trabalho', faz: 'Do pedido à PR', criadoEm: '2026-12-03T00:00:00Z', esteira: { chat: false, etapas: { grill: true, produto: true, dev: true } } },
    desenvolvedor: { ...base, nome: 'Dev sem esteira', personagem: 'trabalho', faz: 'Só conversa', criadoEm: '2026-12-04T00:00:00Z' },
    ...maisAgentes,
  } }));
  await writeFile(arquivoPessoas(raiz), JSON.stringify({ ana: { dono: true } }));
  definirSenha(raiz, 'ana', 'senha-da-ana-123');
  if (design) { await mkdir(join(pastaEsteira(raiz), '7'), { recursive: true }); await writeFile(join(pastaEsteira(raiz), '7', 'design.html'), design); }
  const envios = [], claude = []; let segurar = null;
  // Claude Code mid-turn: the send may stay held (travarClaude returns the reply), and no-meio/na-frente answer as agreed.
  const meio = [], frente = []; let segurarClaude = null, aoMeio = () => ({ entregue: false }), aoFrente = () => ({ entregue: false });
  const claudeCode = {
    estado: async () => ({ estado: 'logado', dica: '' }), contas: async () => (contas ? [{ nome: 'pessoal', estado: 'logado', dica: '', limites: null }, { nome: 'trabalho', estado: 'logado', dica: '', limites: null }] : []),
    enviar: async (a) => { claude.push(a); if (segurarClaude) return { mensagem: 'feito', custo: null, modelo: 'claude-code', uso: null, ...(await segurarClaude(a)) }; return { mensagem: 'feito', custo: null, modelo: 'claude-code', uso: null, conta: a.conta }; },
    mensagemNoMeio: (o) => { meio.push(o); return aoMeio(o); }, naFrente: (o) => { frente.push(o); return aoFrente(o); },
    escrita: () => false, navegador: () => 'nenhum', listarNavegadores: async () => [], andamento: () => andamentoClaude(), cancelar: () => true, falhas: () => [],
  };
  // The gateway also listens midway (agent.mjs, mensagemNoMeio): its midway ones go to the same list, with `gateway`.
  const agente = { estado: () => ({ dono: 'ana', disponivel: true }), andamento: () => andamento, falhas: () => [], cancelar: () => true,
    mensagemNoMeio: (o) => { meio.push({ ...o, gateway: true }); return aoMeio(o); },
    enviar: async (a) => { envios.push(a); const extra = segurar ? await segurar(a) : null; return { mensagem: 'feito', custo: null, modelo: a.escolha?.modelo, uso: null, ...(extra && typeof extra === 'object' && extra) }; } };
  const ocultadas = []; // what reached the server at /api/conversas/ocultar (Playwright does not see the exit keepalive)
  const renomeadas = []; // what reached the server at /api/conversas/renomear
  const conversas = { ocultar: async (d, ids) => { ocultadas.push(ids); return { ocultas: ids.length }; }, renomear: async (q, id, titulo) => { renomeadas.push({ id, titulo }); return { id, titulo: titulo.replace(/\s+/g, ' ').trim() }; }, donaDe: async () => 'ana', daPessoa: async (id) => { const g = [...BANCO, CONVERSA_DA_SKILL, ...extras].find((x) => x.id === id); return g ? { id: g.id, agente: g.agente ?? null } : null; }, registrar: async () => ({}), salvar: async (q, c) => ({ id: c.id, quando: new Date(T).toISOString() }),
    listar: async (q, o = {}) => [...BANCO, ...(guardarSkill ? [CONVERSA_DA_SKILL] : []), ...extras].filter((c) => (c.agente ?? null) === (o.agente && o.agente !== 'revy' ? o.agente : null)).map((c) => ({ ...c, quando: new Date(T).toISOString() })) };
  const aprovacoes = registroEmMemoria();
  const pedido = (sessao) => ({ agente: 'ana--financas', chave: 'agent:ana--financas:main', sessao, toolName: 'composio__GMAIL_SEND_EMAIL', params: { recipient_email: 'joao@x.com', subject: 'Oi', body: 'oi' } });
  await conferir(aprovacoes, pedido(ID(3)), T); await conferir(aprovacoes, pedido(ID(1)), T);
  const iniciosDaVoz = [], voz = comVoz ? { iniciar: async (a) => { iniciosDaVoz.push(a.conversa); return { chamada: 'c1' }; }, fim: null, aoEntregar: () => {}, estado: () => ({ pronta: false }), limites: () => ({}), encerrarTodas: async () => {} } : undefined;
  const s = criarServidor({ raiz, ...(voz && { voz }), ...(banco && { banco }), senha: 'x', agora: () => T, env: { OPENCODE_API_KEY: 'k' }, agente, claudeCode, conversas, aprovacoes, sincronizar: () => ({ status: 'ok' }), pausaSync: 0, uso: { listar: async () => [] }, push: { avisar: async () => ({}), chavePublica: () => 'k' } });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  t.after(() => new Promise((ok) => { s.closeAllConnections?.(); s.close(ok); }));
  return { url: `http://127.0.0.1:${s.address().port}`, envios, claude, raiz, ocultadas, renomeadas, iniciosDaVoz, travar: (f) => { segurar = f; },
    meio, frente, travarClaude: (f) => { segurarClaude = f; }, responderMeio: (f) => { aoMeio = f; }, responderFrente: (f) => { aoFrente = f; } };
}
let navegador;
test.after(async () => { await navegador?.close(); });
async function abrir(t, caminho, { guardarSkill = false, largura = 1440, altura = 900, comVoz = false, andamento, andamentoClaude, preparar, desenvolvedor, banco, design, contas, movimento = false, extras, maisAgentes } = {}) {
  const srv = await subir(t, { guardarSkill, comVoz, andamento, andamentoClaude, desenvolvedor, banco, design, contas, extras, maisAgentes });
  const e = await fetch(srv.url + '/entrar', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ usuario: 'ana', senha: 'senha-da-ana-123' }) });
  const [nome, valor] = e.headers.get('set-cookie').split(';')[0].split('=');
  navegador ??= await chromium.launch({ executablePath: CHROME, headless: true });
  const ctx = await navegador.newContext({ viewport: { width: largura, height: altura }, locale: 'pt-BR', reducedMotion: movimento ? 'no-preference' : 'reduce', colorScheme: 'light' });
  t.after(() => ctx.close());
  await ctx.addCookies([{ name: nome, value: valor, url: srv.url }]);
  const p = await ctx.newPage();
  const erros = [], posts = [], gets = [];
  p.on('pageerror', (e) => erros.push(e.message));
  p.on('request', (r) => { if (r.method() === 'POST') posts.push({ url: new URL(r.url()).pathname, corpo: JSON.parse(r.postData() || '{}') }); else gets.push(r.url().replace(srv.url, '')); });
  await preparar?.(p);
  await p.goto(srv.url + caminho);
  await p.locator('#workspace:not(.carregando)').waitFor();
  return { ...srv, p, ctx, erros, posts, gets };
}
const titulos = (p) => p.locator('.hist-titulo').allTextContents();
const foto = async (p, nome) => { if (!FOTOS) return; mkdirSync(FOTOS, { recursive: true }); await p.screenshot({ path: join(FOTOS, nome) }); };

test('agente: cabeçalho, seletor de modelo como o da Revy com o mesmo padrão, histórico só dele e envio pelo painel com agente', sem, async (t) => {
  const r = await abrir(t, '/conversa?agente=financas', { largura: 1920, altura: 1000 });
  await r.p.locator('#cabeca-agente').waitFor();
  assert.match(await r.p.locator('#cabeca-agente').innerText(), /Finanças/);
  assert.match(await r.p.locator('#cabeca-agente').innerText(), /Fecha o mês e cobra o que falta/);
  assert.equal(await r.p.locator('#cabeca-agente .ag-av').evaluate((e) => getComputedStyle(e).width), '56px');
  assert.equal(await r.p.locator('#cabeca-agente a').count(), 0, 'o Configurar saiu do topo: mora na gaveta de ajustes');
  assert.equal(await r.p.locator('#gv-configurar').getAttribute('href'), '/agente?id=financas');
  assert.equal(await r.p.locator('#seletor').isVisible(), true);
  assert.equal(await r.p.locator('#seletor .cv-seletor-esforco').isVisible(), true);
  const revy = await abrir(t, '/conversa');
  assert.equal(await r.p.locator('#escolher-modelo').inputValue(), await revy.p.locator('#escolher-modelo').inputValue());
  assert.equal(await r.p.locator('#escolher-modelo').inputValue(), 'opencode-go/deepseek-v4.1-flash');
  assert.deepEqual((await titulos(r.p)).sort(), ['Fechar o mês', 'Trocou de motor']);
  assert.ok(r.gets.includes('/api/conversas?agente=financas'));
  // Opening: the agent's face and name, without Revy's suggestions.
  assert.equal(await r.p.locator('#chat-inicio h2').innerText(), 'Finanças');
  assert.equal(await r.p.locator('#chat-inicio .ag-av').count(), 1);
  assert.equal(await r.p.locator('.cv-sugestoes button').count(), 0);
  await foto(r.p, 'conversa-agente-financas-1920.png');
  await r.p.locator('#pedido').fill('oi');
  await r.p.locator('#enviar').click();
  await r.p.waitForFunction(() => document.querySelector('#conversa').textContent.includes('feito'));
  const envio = r.posts.find((x) => x.url === '/api/agente/mensagem');
  assert.equal(envio.corpo.agente, 'financas');
  assert.equal(envio.corpo.modelo, 'opencode-go/deepseek-v4.1-flash');
  assert.equal(r.envios[0].entrada, 'ana--financas');
  const salvar = r.posts.find((x) => x.url === '/api/conversas/salvar');
  assert.equal(salvar?.corpo.agente, 'financas');
  assert.deepEqual(r.erros, []);
});

test('agente: o modelo escolhido na conversa decide a rota, mesmo num agente gravado com modelo antigo', sem, async (t) => {
  const r = await abrir(t, '/conversa?agente=codigo');
  await r.p.locator('#cabeca-agente').waitFor();
  assert.equal(await r.p.locator('#seletor').isVisible(), true);
  assert.deepEqual(await titulos(r.p), ['Revisar o código']);
  // Conversation default: DeepSeek through the gateway, despite the old `claude` model stored in the agent.
  await r.p.locator('#pedido').fill('um');
  await r.p.locator('#enviar').click();
  await r.p.waitForFunction(() => document.querySelector('#conversa').textContent.includes('feito'));
  assert.equal(r.posts.find((x) => x.url === '/api/agente/mensagem').corpo.agente, 'codigo');
  assert.equal(r.envios[0].entrada, 'ana--codigo');
  // Switched to Claude Code in the selector: the next message goes through its route, with the agent.
  await escolherNoMenu(r.p, 'modelo', 'claude-code');
  assert.match(await r.p.locator('.cv-aviso-motor').innerText(), /^Daqui em diante, Código responde com Claude\.$/);
  await r.p.locator('#pedido').fill('dois');
  await r.p.locator('#enviar').click();
  await r.p.waitForFunction(() => document.querySelectorAll('#conversa .cv-msg.assistant').length >= 2);
  const cc = r.posts.find((x) => x.url === '/api/claude-code/mensagem');
  assert.equal(cc.corpo.agente, 'codigo');
  assert.equal(r.claude[0].agente, 'codigo');
  assert.equal(r.posts.filter((x) => x.url === '/api/agente/mensagem').length, 1);
  assert.deepEqual(r.erros, []);
});

test('sem agente: Revy como hoje, sem cabeçalho, com as conversas antigas e o seletor', sem, async (t) => {
  const r = await abrir(t, '/conversa');
  assert.equal(await r.p.locator('#cabeca-agente').isVisible(), false);
  assert.deepEqual((await titulos(r.p)).sort(), ['Conversa antiga', 'Conversa da Revy']);
  assert.ok(r.gets.includes('/api/conversas'));
  await r.p.locator('#pedido').fill('oi');
  await r.p.locator('#enviar').click();
  await r.p.waitForFunction(() => document.querySelector('#conversa').textContent.includes('feito'));
  assert.equal('agente' in r.posts.find((x) => x.url === '/api/agente/mensagem').corpo, false);
});

// Delete vanishes at once and only reaches the database when the notice with Undo leaves (6 s); Undo brings it back and nothing is sent.
const ocultar = (r) => r.posts.filter((x) => x.url === '/api/conversas/ocultar');
const fingirOcultar = (p) => p.route('**/api/conversas/ocultar', (x) => x.fulfill({ json: { ocultas: 1 } }));

test('barra: clicar no agente aberto recolhe e mostra as conversas, e a escolha fica depois de recarregar; sem "Apagar histórico"', sem, async (t) => {
  const r = await abrir(t, '/conversa');
  await r.p.locator('.hist-titulo').first().waitFor();
  const agente = r.p.locator('.sb-ag-link[aria-current=true]');
  assert.equal(await agente.getAttribute('aria-expanded'), 'true');
  assert.equal(await r.p.locator('#hist-limpar').count(), 0);
  await agente.click();
  assert.equal(await agente.getAttribute('aria-expanded'), 'false');
  assert.equal(await r.p.locator('#cv-hist').isHidden(), true);
  assert.equal(new URL(r.p.url()).pathname, '/conversa', 'não recarregou a página');
  await r.p.reload(); await r.p.locator('#workspace:not(.carregando)').waitFor();
  assert.equal(await r.p.locator('.sb-ag-link[aria-current=true]').getAttribute('aria-expanded'), 'false');
  assert.equal(await r.p.locator('#cv-hist').isHidden(), true);
  await r.p.locator('.sb-ag-link[aria-current=true]').press('Enter');
  assert.equal(await r.p.locator('#cv-hist').isVisible(), true);
  assert.deepEqual(r.erros, []);
});

test('barra: histórico grande mostra as 8 mais novas e "Ver mais" com quantas faltam; a escolha fica; Ver menos volta', sem, async (t) => {
  const extras = Array.from({ length: 12 }, (_, i) => ({ id: ID(100 + i), titulo: `Extra ${i + 1}`, agente: undefined, mensagens: msg(`extra ${i + 1}`) }));
  const r = await abrir(t, '/conversa', { extras });
  await r.p.locator('.hist-titulo').first().waitFor();
  assert.equal((await titulos(r.p)).length, 8);
  const mais = r.p.locator('#hist-mais');
  assert.equal(await mais.textContent(), 'Ver mais (6)');
  assert.equal(await mais.getAttribute('aria-expanded'), 'false');
  await mais.click();
  assert.equal((await titulos(r.p)).length, 14);
  assert.equal(await mais.textContent(), 'Ver menos');
  await r.p.reload(); await r.p.locator('#workspace:not(.carregando)').waitFor(); await r.p.locator('.hist-titulo').first().waitFor();
  assert.equal((await titulos(r.p)).length, 14, 'aberto continua aberto depois de recarregar');
  await r.p.locator('#hist-mais').click();
  assert.equal((await titulos(r.p)).length, 8);
  assert.deepEqual(r.erros, []);
});

// Keyboard only: Tab to the trash, Enter; focus goes to Undo (does not fall to body) and returns to the list when the notice leaves.
const focado = (p) => p.evaluate(() => { const a = document.activeElement; return a === document.body ? 'body' : a.id ? '#' + a.id : a.className + (a.closest('.hist-item') ? ' ' + a.closest('.hist-item').querySelector('.hist-titulo').textContent : ''); });
async function tabAte(p, alvo) {
  for (let i = 0; i < 40; i++) { if (await p.evaluate(alvo)) return; await p.keyboard.press('Tab'); }
  throw new Error('Tab não chegou: ' + await focado(p));
}
const lixeiraDa = (titulo) => new Function(`const a = document.activeElement; return a?.classList.contains('hist-apagar') && a.closest('.hist-item').textContent.includes(${JSON.stringify(titulo)});`);
test('lixeira de um item, só no teclado: Enter leva o foco ao Desfazer; Enter desfaz e o foco volta na conversa; no prazo, o foco vai para a vizinha', { ...sem, timeout: 90_000 }, async (t) => {
  const r = await abrir(t, '/conversa', { preparar: fingirOcultar });
  await r.p.locator('.hist-titulo').first().waitFor();
  await tabAte(r.p, lixeiraDa('Conversa antiga'));
  await r.p.keyboard.press('Enter');
  assert.deepEqual(await titulos(r.p), ['Conversa da Revy']);
  assert.equal(await r.p.locator('.toast-texto').textContent(), 'Conversa apagada');
  assert.equal(await focado(r.p), 'toast-acao', 'o foco foi para o Desfazer');
  await r.p.keyboard.press('Enter');
  assert.deepEqual((await titulos(r.p)).sort(), ['Conversa antiga', 'Conversa da Revy']);
  assert.equal(await focado(r.p), 'hist-abrir Conversa antiga', 'o foco volta para a conversa que voltou');
  // Without undo: the deadline runs with focus on Undo, the POST goes out and focus goes to the conversation that stayed.
  await r.p.keyboard.press('Tab'); // the Rename pencil comes before the trash
  assert.equal(await focado(r.p), 'hist-renomear Conversa antiga');
  await r.p.keyboard.press('Tab');
  assert.equal(await r.p.evaluate(lixeiraDa('Conversa antiga')), true);
  await r.p.keyboard.press('Enter');
  assert.equal(await focado(r.p), 'toast-acao');
  await r.p.waitForFunction(() => !document.querySelector('.toast'), null, { timeout: 8000 });
  await r.p.waitForTimeout(300);
  assert.deepEqual(ocultar(r).map((x) => x.corpo.ids), [[ID(2)]]);
  assert.equal(await focado(r.p), 'hist-abrir Conversa da Revy', 'o foco fica na lista, na vizinha');
  assert.deepEqual(r.erros, []);
});

// Leaving the page closes the Undo window: what was pending (the screen's and the queue's) is written on exit.
test('apagar e sair da página antes dos 6 s: a exclusão sai na saída, a da fila também', { ...sem, timeout: 60_000 }, async (t) => {
  const r = await abrir(t, '/conversa');
  await r.p.locator('.hist-titulo').first().waitFor();
  await r.p.locator('.hist-item', { hasText: 'Conversa antiga' }).locator('.hist-apagar').click({ force: true });
  // The list repaints after each deletion: the second click waits for the first to vanish, otherwise it catches the old row.
  await r.p.locator('.hist-item', { hasText: 'Conversa antiga' }).waitFor({ state: 'detached' });
  await r.p.locator('.hist-item', { hasText: 'Conversa da Revy' }).locator('.hist-apagar').click({ force: true });
  await r.p.locator('.hist-item', { hasText: 'Conversa da Revy' }).waitFor({ state: 'detached' });
  await r.p.waitForTimeout(1000);
  assert.deepEqual(r.ocultadas, []);
  await r.p.goto(r.url + '/mapa');
  // The two sends leave together on exit, but, with the machine full, arrive at any time and in any order.
  for (let i = 0; i < 100 && r.ocultadas.length < 2; i++) await r.p.waitForTimeout(50);
  assert.deepEqual([...r.ocultadas].sort(), [[ID(1)], [ID(2)]]);
});

test('aba escondida antes dos 6 s: a exclusão é gravada e o aviso sai', { ...sem, timeout: 60_000 }, async (t) => {
  const r = await abrir(t, '/conversa', { preparar: fingirOcultar });
  await r.p.locator('.hist-titulo').first().waitFor();
  await r.p.locator('.hist-item', { hasText: 'Conversa antiga' }).locator('.hist-apagar').click({ force: true });
  await r.p.locator('.toast').waitFor();
  await r.p.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }); document.dispatchEvent(new Event('visibilitychange')); });
  await r.p.waitForTimeout(500);
  assert.equal(ocultar(r).length, 1);
  assert.deepEqual(ocultar(r)[0].corpo.ids, [ID(2)]);
  assert.equal(await r.p.locator('.toast').count(), 0);
  assert.deepEqual(r.erros, []);
});

test('aba escondida e a gravação falha: ao voltar para a aba, avisa "Histórico não salvo" e a lista volta', { ...sem, timeout: 60_000 }, async (t) => {
  const r = await abrir(t, '/conversa', { preparar: (p) => p.route('**/api/conversas/ocultar', (x) => x.fulfill({ status: 500, json: { erro: 'falhou' } })) });
  await r.p.locator('.hist-titulo').first().waitFor();
  const antes = await r.p.locator('.hist-titulo').count();
  await r.p.locator('.hist-item', { hasText: 'Conversa antiga' }).locator('.hist-apagar').click({ force: true });
  await r.p.locator('.toast').waitFor();
  const aba = (estado) => r.p.evaluate((e) => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => e }); document.dispatchEvent(new Event('visibilitychange')); }, estado);
  await aba('hidden');
  await r.p.waitForTimeout(500);
  assert.equal(await r.p.locator('.toast').count(), 0, 'escondida, nada aparece');
  await aba('visible');
  await r.p.locator('.toast', { hasText: 'Histórico não salvo' }).waitFor({ timeout: 3000 });
  assert.equal(await r.p.locator('.hist-titulo').count(), antes, 'as conversas que não saíram do banco voltam à lista');
  assert.deepEqual(r.erros, []);
});

test('histórico que não abriu: o aviso na linha de status some quando a conversa seguinte grava', sem, async (t) => {
  let falhar = true;
  const preparar = (p) => p.route((u) => new URL(u).pathname === '/api/conversas', (x) => (falhar ? x.fulfill({ status: 503, json: { erro: 'Não consegui ler o histórico agora.' } }) : x.fallback()));
  const r = await abrir(t, '/conversa', { preparar });
  await r.p.locator('#mensagem-status:not([hidden])', { hasText: 'Não consegui ler o histórico agora.' }).waitFor();
  falhar = false;
  await r.p.locator('#pedido').fill('oi');
  await r.p.locator('#pedido').press('Enter');
  for (let i = 0; i < 60 && !r.posts.some((x) => x.url === '/api/conversas/salvar'); i++) await r.p.waitForTimeout(50);
  await r.p.waitForFunction(() => document.getElementById('mensagem-status').hidden, null, { timeout: 5000 });
});

test('gravar o histórico falha: avisa no toast, como a exclusão que não salvou, e não na linha de status', sem, async (t) => {
  const r = await abrir(t, '/conversa', { preparar: (p) => p.route('**/api/conversas/salvar', (x) => x.fulfill({ status: 500, json: { erro: 'Disco cheio.' } })) });
  await r.p.locator('#pedido').fill('oi');
  await r.p.locator('#pedido').press('Enter');
  await r.p.locator('.toast', { hasText: 'Histórico não salvo' }).waitFor({ timeout: 5000 });
  assert.equal(await r.p.locator('#mensagem-status').evaluate((n) => n.hidden || !n.textContent.includes('Histórico')), true);
});

test('agente fora do ar: a mensagem que não foi fica na conversa, sem resposta, com o motivo e Tentar de novo', sem, async (t) => {
  const r = await abrir(t, '/conversa', { preparar: (p) => p.route('**/api/agente/mensagem', (x) => x.fulfill({ status: 503, json: { erro: 'O agente está fora do ar.' } })) });
  await r.p.locator('.hist-titulo').first().waitFor();
  await r.p.locator('#sb-nova').click();
  await r.p.locator('#pedido').fill('oi');
  await r.p.locator('#pedido').press('Enter');
  const pe = r.p.locator('#conversa .cv-mandar');
  await pe.waitFor();
  assert.equal(await r.p.locator('#conversa .cv-msg.user.nao-lida').innerText(), 'oi', 'a mensagem fica na conversa');
  assert.match(await pe.innerText(), /Sem resposta: O agente está fora do ar\./);
  assert.equal((await pe.locator('.cv-continuar-botao').innerText()).trim(), 'Tentar de novo');
  assert.equal(await r.p.locator('#pedido').inputValue(), '', 'o campo fica livre para a próxima');
  assert.equal(await r.p.locator('#chat-erro').isHidden(), true, 'o motivo está no pé da mensagem, não repetido embaixo');
  const salva = r.posts.filter((x) => x.url === '/api/conversas/salvar').at(-1);
  assert.deepEqual(salva.corpo.mensagens, [{ role: 'user', texto: 'oi', naoLida: true, motivo: 'O agente está fora do ar.' }], 'vai ao banco marcada');
  assert.deepEqual(r.erros, []);
});

test('conversa que não continua com o agente: o pé leva a pergunta para uma conversa nova, que nasce sem o aviso', sem, async (t) => {
  const r = await abrir(t, '/conversa', { preparar: (p) => p.route('**/api/agente/mensagem', (x) => x.fulfill({ status: 409, json: { erro: 'Os projetos deste agente mudaram.', codigo: 'conversa-encerrada' } })) });
  await r.p.locator('.hist-titulo').first().waitFor();
  await r.p.locator('#sb-nova').click();
  await r.p.locator('#pedido').fill('e o prazo?');
  await r.p.locator('#pedido').press('Enter');
  const botao = r.p.locator('#conversa .cv-mandar .cv-continuar-botao');
  await botao.waitFor();
  assert.equal((await botao.innerText()).trim(), 'Nova conversa');
  const salva = r.posts.filter((x) => x.url === '/api/conversas/salvar').at(-1);
  assert.equal(salva.corpo.mensagens.at(-1).encerrada, true, 'reabrir a conversa mostra o mesmo botão');
  await botao.click();
  await r.p.locator('#conversa .cv-mandar').waitFor({ state: 'detached' });
  assert.equal(await r.p.locator('#conversa .cv-msg').count(), 0);
  assert.equal(await r.p.locator('#pedido').inputValue(), 'e o prazo?');
  assert.deepEqual(r.erros, []);
});

test('o aviso de "Sem resposta" fica na conversa dele: a Nova conversa nasce limpa', sem, async (t) => {
  const r = await abrir(t, '/conversa', { preparar: (p) => p.route('**/api/agente/mensagem', (x) => x.fulfill({ status: 503, json: { erro: 'O agente está fora do ar.' } })) });
  await r.p.locator('.hist-titulo').first().waitFor();
  await r.p.locator('#pedido').fill('oi');
  await r.p.locator('#pedido').press('Enter');
  await r.p.locator('#conversa .cv-mandar').waitFor();
  await r.p.locator('#sb-nova').click();
  await r.p.locator('#conversa .cv-mandar').waitFor({ state: 'detached', timeout: 3000 });
});

test('cabeçalho da conversa: o agente é de uma pessoa, dita pelo nome, sem "perfil" e sem id', sem, async (t) => {
  const r = await abrir(t, '/conversa');
  await r.p.waitForFunction(() => document.getElementById('nome-agente')?.textContent.trim());
  assert.equal(await r.p.locator('#nome-agente').textContent(), 'Agente de Ana');
});

test('"Salvo" no meio do Desfazer não grava a exclusão antes da hora e aparece depois dele', { ...sem, timeout: 90_000 }, async (t) => {
  const r = await abrir(t, '/conversa', { preparar: fingirOcultar });
  await r.p.locator('.hist-titulo').first().waitFor();
  const clique = Date.now();
  await r.p.locator('.hist-item', { hasText: 'Conversa antiga' }).locator('.hist-apagar').click({ force: true });
  await r.p.locator('.toast').waitFor();
  await r.p.waitForTimeout(1000);
  // The same module the page uses: the server puts `?v=` on the address, and another address would be another queue.
  await r.p.evaluate(async () => {
    const url = performance.getEntriesByType('resource').map((e) => e.name).find((n) => new URL(n).pathname === '/toast.mjs');
    const { mostrarAviso } = await import(url);
    mostrarAviso('Salvo.');
  });
  await r.p.waitForTimeout(300);
  assert.deepEqual(ocultar(r), [], 'o "Salvo" não encerrou o Desfazer');
  assert.equal(await r.p.locator('.toast-texto').textContent(), 'Conversa apagada');
  assert.equal(await r.p.locator('.toast-acao').textContent(), 'Desfazer');
  await r.p.waitForFunction(() => document.querySelector('.toast-texto')?.textContent === 'Salvo.', null, { timeout: 8000 });
  assert.ok(Date.now() - clique >= 5500, 'o "Salvo" esperou o Desfazer sair');
  await r.p.waitForTimeout(300);
  assert.equal(ocultar(r).length, 1, 'a exclusão foi gravada quando o Desfazer saiu');
  assert.deepEqual(r.erros, []);
});

test('?abrir= de uma conversa de agente: o agente e o modelo vêm da conversa, sem linha de troca', sem, async (t) => {
  const r = await abrir(t, `/conversa?abrir=${ID(4)}`);
  await r.p.locator('#cabeca-agente').waitFor();
  assert.match(await r.p.locator('#cabeca-agente').innerText(), /Finanças/);
  assert.equal(await r.p.locator('#escolher-modelo').inputValue(), 'claude-code');
  assert.equal(await r.p.locator('.cv-aviso-motor').count(), 0);
  assert.equal(await r.p.locator('#pedido').isDisabled(), false);
  await r.p.locator('.hist-abrir', { hasText: 'Fechar o mês' }).click();
  await r.p.waitForFunction(() => document.querySelector('#escolher-modelo').value === 'opencode-go/deepseek-v4.1-flash');
  assert.equal(await r.p.locator('.cv-aviso-motor').count(), 0);
  assert.deepEqual(r.erros, []);
});

test('?abrir= de uma conversa aberta por rotina: o pedido leva a etiqueta da rotina; continuar mantém o título e a marca', sem, async (t) => {
  const r = await abrir(t, `/conversa?abrir=${ID(11)}`);
  const pedido = r.p.locator('.cv-msg.user.cv-da-rotina');
  await pedido.waitFor();
  assert.equal(await pedido.locator('.cv-rotina-rotulo').textContent(), 'Rotina · Bom dia');
  assert.match(await pedido.innerText(), /Ver os PRs abertos/);
  const salvou = r.p.waitForRequest((q) => q.url().endsWith('/api/conversas/salvar') && JSON.parse(q.postData() || '{}').id === ID(11));
  await r.p.locator('#pedido').fill('e os de ontem?');
  await r.p.locator('#enviar').click();
  const salvo = JSON.parse((await salvou).postData());
  assert.equal(salvo.titulo, 'Rotina: Bom dia — 17/12');
  assert.deepEqual(salvo.mensagens[0].rotina, { id: 'r1', nome: 'Bom dia', titulo: 'Rotina: Bom dia — 17/12' });
  assert.deepEqual(r.erros, []);
});

test('?abrir= de um agente apagado: leitura, com o aviso, e o envio desabilitado', sem, async (t) => {
  const r = await abrir(t, `/conversa?agente=sumiu&abrir=${ID(6)}`);
  await r.p.locator('#agente-motivo').waitFor({ state: 'visible' });
  assert.equal(await r.p.locator('#agente-motivo').innerText(), 'Esse agente foi apagado. A conversa fica aqui para consulta.');
  assert.equal(await r.p.locator('#pedido').isDisabled(), true);
  assert.equal(await r.p.locator('#enviar').isDisabled(), true);
  assert.match(await r.p.locator('#conversa').innerText(), /re: sumiu/);
  assert.equal(await r.p.locator('#cabeca-agente a').count(), 0);
  assert.deepEqual(r.erros, []);
});

test('?abrir= sozinho de um agente apagado: abre em leitura com o aviso', sem, async (t) => {
  const r = await abrir(t, `/conversa?abrir=${ID(6)}`);
  await r.p.locator('#agente-motivo').waitFor({ state: 'visible' });
  assert.equal(await r.p.locator('#agente-motivo').innerText(), 'Esse agente foi apagado. A conversa fica aqui para consulta.');
  assert.equal(await r.p.locator('#pedido').isDisabled(), true);
  assert.equal(await r.p.locator('#enviar').isDisabled(), true);
  assert.match(await r.p.locator('#conversa').innerText(), /re: sumiu/);
  assert.deepEqual(r.erros, []);
});

test('GET /api/conversas?id=: a conversa da pessoa com o agente; de fora, 404', sem, async (t) => {
  const r = await abrir(t, '/conversa');
  const ler = (id) => r.p.evaluate(async (i) => { const x = await fetch('/api/conversas?id=' + i); return { status: x.status, corpo: await x.json() }; }, id);
  assert.deepEqual((await ler(ID(3))).corpo.conversa.agente, 'financas');
  assert.equal((await ler(ID(1))).corpo.conversa.agente, undefined);
  assert.equal((await ler('nao-e-uma-conversa')).status, 404);
});

test('aprovação de um agente aparece na conversa dele, decide-se de lá e não aparece numa conversa da Revy', sem, async (t) => {
  const r = await abrir(t, '/conversa');
  const res = await r.p.evaluate(async ([a, b]) => {
    const csrf = (await (await fetch('/api/agentes')).json()).csrf;
    const lista = async (id) => (await (await fetch('/api/aprovacoes?conversa=' + id)).json()).aprovacoes;
    const doAgente = await lista(a), daRevy = await lista(b);
    const d = await fetch('/api/aprovacoes/decidir', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Painel-CSRF': csrf }, body: JSON.stringify({ id: doAgente[0].id, decisao: 'aceitar' }) });
    return { doAgente: doAgente.length, daRevy: daRevy.length, decisao: d.status, depois: (await lista(a))[0].estado };
  }, [ID(3), ID(1)]);
  assert.deepEqual(res, { doAgente: 1, daRevy: 0, decisao: 200, depois: 'aceito' });
});

test('troca de motor no seletor de uma conversa de agente: a linha avisa uma vez e só quando o motor muda', sem, async (t) => {
  const r = await abrir(t, `/conversa?abrir=${ID(3)}`);
  await r.p.locator('#cabeca-agente').waitFor();
  // The line only appears when the engine changes underneath: DeepSeek -> Ember (both on the gateway) does not notify; -> Claude notifies; back, notifies again.
  await escolherNoMenu(r.p, 'modelo', 'opencode-go/muse-ember-1.1');
  assert.equal(await r.p.locator('.cv-aviso-motor').count(), 0);
  await escolherNoMenu(r.p, 'modelo', 'claude-code');
  assert.match(await r.p.locator('.cv-aviso-motor').innerText(), /^Daqui em diante, Finanças responde com Claude\.$/);
  await escolherNoMenu(r.p, 'modelo', 'opencode-go/deepseek-v4.1-flash');
  assert.equal(await r.p.locator('.cv-aviso-motor').count(), 2);
  assert.deepEqual(r.erros, []);
});

test('versão do Claude no meio da conversa: recarregar mantém a dela, o envio vai nela, e o aviso de custo só para quem liga os detalhes técnicos', sem, async (t) => {
  const uso = { contexto: 120000, janela: 200000, cache: 0.5 };
  const extras = [{ id: ID(20), titulo: 'Em Sonnet', agente: 'financas', modelo: 'claude-code:sonnet', esforco: 'max', mensagens: [{ role: 'user', texto: 'oi' }, { role: 'assistant', texto: 'olá', uso }] }];
  const r = await abrir(t, `/conversa?abrir=${ID(20)}`, { extras });
  const nome = () => r.p.locator('.cv-seletor-nome').textContent(), marcada = () => r.p.locator('#lista-versoes [aria-checked=true]').textContent();
  await r.p.waitForFunction(() => document.querySelector('.cv-seletor-nome').textContent === 'Claude Sonnet');
  await r.p.reload();
  await r.p.waitForFunction(() => document.querySelector('.cv-seletor-nome').textContent === 'Claude Sonnet');
  // Without technical details: switches at once, without question and without the engine switch line.
  await escolherNoMenu(r.p, 'versao', 'claude-code:opus');
  assert.equal(await nome(), 'Claude Opus');
  assert.equal(await r.p.locator('#troca-modelo').isVisible(), false);
  assert.equal(await r.p.locator('.cv-aviso-motor').count(), 0);
  // With them: giving up returns the previous version; confirming switches. The effort stays.
  await r.p.evaluate(async () => (await import('/preferences.mjs')).definirTecnico(true));
  await escolherNoMenu(r.p, 'versao', 'claude-code:haiku');
  await r.p.locator('#troca-modelo').waitFor({ state: 'visible' });
  assert.match(await r.p.locator('#troca-texto').textContent(), /^Trocar para Claude Haiku recomeça o cache/);
  await r.p.locator('#troca-nao').click();
  assert.equal(await nome(), 'Claude Opus'); assert.equal(await marcada(), 'Opus');
  await escolherNoMenu(r.p, 'versao', 'claude-code:haiku');
  assert.equal(await r.p.locator('#troca-sim').textContent(), 'Trocar para Claude Haiku');
  await r.p.locator('#troca-sim').click();
  assert.equal(await nome(), 'Claude Haiku');
  assert.equal(await r.p.locator('#escolher-esforco').inputValue(), 'max');
  await r.p.locator('#pedido').fill('segue'); await r.p.locator('#enviar').click();
  await r.p.waitForFunction(() => document.querySelectorAll('#conversa .cv-msg.assistant').length >= 2);
  assert.equal(r.claude[0].modelo, 'claude-code:haiku');
  // Went to another model and came back to Claude: the version and effort the conversation used come back, instead of the factory Opus.
  await r.p.evaluate(async () => (await import('/preferences.mjs')).definirTecnico(false));
  const outro = await r.p.locator('#escolher-modelo option:not([disabled])').evaluateAll((os) => os.map((o) => o.value).find((v) => !v.startsWith('claude')));
  await escolherNoMenu(r.p, 'modelo', outro);
  assert.doesNotMatch(await nome(), /Claude/);
  await escolherNoMenu(r.p, 'modelo', 'claude-code');
  assert.equal(await nome(), 'Claude Haiku');
  assert.equal(await r.p.locator('#escolher-esforco').inputValue(), 'max');
  assert.deepEqual(r.erros, []);
});

test('voz: conversa de agente recebe 409, a da Revy segue; e o andamento traz o agente', sem, async (t) => {
  const r = await abrir(t, '/conversa', { comVoz: true });
  const res = await r.p.evaluate(async ([a, b]) => {
    const csrf = (await (await fetch('/api/agentes')).json()).csrf;
    const iniciar = async (conversa) => { const x = await fetch('/api/agente/voz/iniciar', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Painel-CSRF': csrf }, body: JSON.stringify({ conversa }) }); return { status: x.status, erro: (await x.json()).erro }; };
    return { agente: await iniciar(a), revy: (await iniciar(b)).status };
  }, [ID(3), ID(1)]);
  assert.deepEqual(res.agente, { status: 409, erro: 'A voz ainda não fala com este agente.' });
  assert.equal(res.revy, 200);
  assert.deepEqual(r.iniciosDaVoz, [ID(1)]);
});

test('mensagem sem agente numa conversa de agente: 404 nas três rotas', sem, async (t) => {
  const r = await abrir(t, '/conversa');
  const res = await r.p.evaluate(async (id) => {
    const csrf = (await (await fetch('/api/agentes')).json()).csrf;
    const post = async (url) => (await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Painel-CSRF': csrf }, body: JSON.stringify({ texto: 'oi', conversa: id }) })).status;
    return [await post('/api/agente/mensagem'), await post('/api/agente/resumir'), await post('/api/claude-code/mensagem')];
  }, ID(3));
  assert.deepEqual(res, [404, 404, 404]);
  assert.equal(r.envios.length, 0);
});

test('andamento de outro agente não entra na lista da Revy nem na de outro agente; na dele, sim', sem, async (t) => {
  const abrirCom = async (caminho) => { const r = await abrir(t, caminho, { andamento: [{ conversa: ID(4), texto: 'em curso', agente: 'financas', desde: T }] }); return r; };
  const revy = await abrirCom('/conversa');
  assert.deepEqual((await titulos(revy.p)).sort(), ['Conversa antiga', 'Conversa da Revy']);
  const outro = await abrirCom('/conversa?agente=codigo');
  assert.deepEqual(await titulos(outro.p), ['Revisar o código']);
  const dele = await abrirCom('/conversa?agente=financas');
  assert.deepEqual((await titulos(dele.p)).sort(), ['Fechar o mês', 'Trocou de motor']);
  assert.equal(await dele.p.locator('.hist-item.respondendo').count(), 1);
});

// The request to the agent carries the dashboard instruction (comFormatoDoPainel). If it reaches the screen by any path (here, the
// progress of a server that still sends it), the owner's bubble shows only their text.
test('turno em andamento com a instrução do painel: a bolha do dono mostra só o texto dele', sem, async (t) => {
  const r = await abrir(t, '/conversa?agente=financas', { andamento: [{ conversa: ID(4), texto: comFormatoDoPainel('fecha o mês de novembro'), agente: 'financas', desde: T }] });
  await r.p.locator('.hist-item', { hasText: 'Trocou de motor' }).locator('.hist-abrir').click();
  const bolha = r.p.locator('#conversa .cv-msg.user').last();
  await bolha.filter({ hasText: 'fecha o mês de novembro' }).waitFor();
  assert.equal((await bolha.innerText()).trim(), 'fecha o mês de novembro');
  assert.equal(await r.p.locator('#conversa').getByText('Instrução do painel').count(), 0);
  assert.deepEqual(r.erros, []);
});

// ---- Developer pipeline: a card conversation, with the /api/esteira routes stubbed in the browser ----
const PERGUNTA = { id: 'p1', perguntas: [
  { question: 'Qual abordagem?', header: 'Rota', multiSelect: false, options: [{ label: 'Nova rota', description: 'Cria /x' }, { label: 'Reusar', description: 'Usa /y' }] },
  { question: 'Quais telas?', header: 'Telas', multiSelect: true, options: [{ label: 'Lista', description: '' }, { label: 'Detalhe', description: '' }] },
] };
const CARD = (extra = {}, card = {}) => ({
  card: { numero: 7, titulo: 'Fazer a tela X', repo: 'gustavocardoso/app-a', estado: 'fazendo', etapa: 'dev', conversa: ID(7), atualizado: '2026-12-10T15:00:00Z', pr: null, motivo: null, esperandoVoce: false, ...card },
  etapas: [{ etapa: 'grill', estado: 'feita' }, { etapa: 'produto', estado: 'feita' }, { etapa: 'design', estado: 'pulada' }, { etapa: 'aprovacao', estado: 'feita' }, { etapa: 'dev', estado: 'agora' }, { etapa: 'pr', estado: 'falta' }],
  arquivos: { decisoes: '- escolhi A', spec: '# Spec\n\nFazer a tela.' }, perguntaAberta: null, podeMandarNaMain: false, ...extra,
});
// The "New request" options, in the GET /api/esteira/opcoes format.
const ESFORCOS_CLAUDE = ['low', 'medium', 'high', 'xhigh', 'max'];
const OPCOES = { modelos: [{ ref: 'claude-code-deepseek', nome: 'DeepSeek', esforcos: ESFORCOS_CLAUDE, padrao: 'high' }, { ref: 'claude-code-ember', nome: 'Ember', esforcos: ESFORCOS_CLAUDE, padrao: 'high' }, { ref: 'claude-code', nome: 'Claude', esforcos: ESFORCOS_CLAUDE, padrao: 'high' }], contas: ['pessoal', 'trabalho'], padrao: { conta: 'pessoal', modelo: 'claude-code', esforco: 'high' } };
// `estado.card` applies to GET /api/esteira/card; POSTs answer ok. `passos`: events the card conversation returns.
const stubEsteira = (estado) => async (p) => {
  await p.route('**/api/esteira/**', (rota) => {
    const r = rota.request();
    if (new URL(r.url()).pathname === '/api/esteira/design') return rota.fallback(); // the screen comes from the real server, with its CSP
    if (new URL(r.url()).pathname === '/api/esteira/opcoes') return rota.fulfill({ contentType: 'application/json', body: JSON.stringify(OPCOES) });
    return rota.fulfill({ contentType: 'application/json', body: JSON.stringify(r.method() === 'GET' ? estado.card : { ok: true, entregue: true, card: estado.card.card }) });
  });
  // As in the server: only what came after `desde`. Repeating everything on each read (250 ms) remade the block nonstop, and the test
  // caught nodes that had already left. Whoever wants to check the redraw breaks nothing turns on `p.repetirPassos`.
  if (estado.passos) await p.route('**/api/agente/passos**', (rota) => {
    const desde = new URL(rota.request().url()).searchParams.get('desde'), todos = estado.passos;
    if (desde === '-1') return rota.fulfill({ json: { pos: 0, eventos: [] } });
    return rota.fulfill({ json: { pos: todos.length, eventos: desde === 'turno' || p.repetirPassos ? todos : todos.slice(Number(desde)) } });
  });
};
const DO_CARD = `/conversa?agente=desenvolvedor-2&abrir=${ID(7)}`;
// The steps list (with Cancel card, "In <place>" and the file links) only appears on tapping the trail.
const abrirPassos = async (r) => { const b = r.p.locator('#faixa-esteira .ps-abre'); if ((await b.getAttribute('aria-expanded')) !== 'true') await b.click(); };
const nomesDoTrilho = (p) => p.locator('#faixa-esteira .ps-trilho .ps-txt').allTextContents();
// The live work block already comes open (19 Dec mockup); closed by the person, it opens again at the top.
const abrirBloco = async (p) => { const d = p.locator('.cv-msg.digitando .cv-cartao-passos'); await d.waitFor(); if (!(await d.evaluate((e) => e.open))) await p.locator('.cv-msg.digitando .cv-cartao-topo').click(); await p.locator('.cv-msg.digitando .cv-cartao-dentro').waitFor(); };
const ETAPA_RODANDO = [{ conversa: ID(7), texto: 'prompt da etapa', agente: 'desenvolvedor-2', card: 7, etapa: 'dev', desde: T }];

test('esteira: a faixa de etapas aparece na conversa do card, com o Dev em andamento e os arquivos', sem, async (t) => {
  const r = await abrir(t, DO_CARD, { preparar: stubEsteira({ card: CARD() }) });
  await r.p.locator('#faixa-esteira').waitFor({ state: 'visible' });
  assert.deepEqual(await nomesDoTrilho(r.p), ['Entender', 'Plano', 'Aprovação', 'Fazer', 'Revisar']);
  assert.equal(await r.p.locator('#faixa-esteira .ps-trilho [aria-current="step"]').innerText(), 'Fazer');
  assert.equal(await r.p.locator('#faixa-esteira .ps-abre').getAttribute('aria-expanded'), 'false');
  assert.equal(await r.p.locator('#faixa-esteira .ps-lista-dentro').isVisible(), false, 'fechada: só o trilho');
  await abrirPassos(r);
  assert.deepEqual(await r.p.locator('#faixa-esteira .es-link').allInnerTexts(), ['Cancelar card']);
  assert.equal(await r.p.locator('#faixa-esteira .ps-tempo').count(), 0, 'sem ms do servidor, sem coluna de tempo');
  await r.p.locator('.ps-link', { hasText: 'Ver o plano' }).click();
  assert.match(await r.p.locator('#esteira-ponta .es-arquivo').innerText(), /Fazer a tela\./);
  assert.deepEqual(r.erros, []);
});

// The conversation without card does not talk to the pipeline. The sidebar reads the waiting cards (the pipeline agent's signal) on every page.
const daConversaNaEsteira = (g) => g.startsWith('/api/esteira') && g !== '/api/esteira/esperando';
test('esteira: conversa comum do mesmo agente e agente sem esteira ficam sem faixa', sem, async (t) => {
  const r = await abrir(t, '/conversa?agente=codigo', { preparar: stubEsteira({ card: CARD() }) });
  assert.equal(await r.p.locator('#faixa-esteira').isVisible(), false);
  assert.equal(r.gets.some(daConversaNaEsteira), false);
});

test('esteira: as perguntas vêm como conversa, uma por vez, e a última resposta manda todas', sem, async (t) => {
  const r = await abrir(t, DO_CARD, { preparar: stubEsteira({ card: CARD({ perguntaAberta: PERGUNTA }, { estado: 'grill', etapa: 'grill' }) }) });
  await r.p.locator('.es-fala').waitFor();
  assert.match(await r.p.locator('.es-fala').innerText(), /Qual abordagem\?/);
  assert.equal(await r.p.locator('.es-fala .ag-av').count(), 1, 'quem pergunta é o agente, com o rosto dele');
  assert.equal(await r.p.locator('#esteira-ponta input').count(), 0, 'sem formulário: a resposta livre é o campo da conversa');
  await r.p.locator('.es-opcao', { hasText: 'Reusar' }).click();
  assert.equal(await r.p.locator('.es-dita .cv-corpo').innerText(), 'Reusar');
  assert.equal(r.posts.some((x) => x.url === '/api/esteira/responder'), false, 'falta a segunda');
  // Change reopens the previous one.
  await r.p.locator('.es-mudar').click();
  assert.equal(await r.p.locator('.es-fala').count(), 1);
  await r.p.locator('.es-opcao', { hasText: 'Reusar' }).click();
  const enviar = r.p.locator('.es-enviar');
  assert.equal(await enviar.isDisabled(), true);
  await r.p.locator('.es-opcao', { hasText: 'Lista' }).click();
  await r.p.locator('.es-opcao', { hasText: 'Detalhe' }).click();
  const [botao, lista] = await Promise.all([enviar.boundingBox(), r.p.locator('.es-opcoes').boundingBox()]);
  assert.ok(Math.abs(botao.x + botao.width - (lista.x + lista.width)) <= 1, 'Enviar fica à direita');
  await enviar.click();
  assert.deepEqual((await esperarPost(r, '/api/esteira/responder')).corpo, { numero: 7, id: 'p1', respostas: { 'Qual abordagem?': 'Reusar', 'Quais telas?': 'Lista, Detalhe' } });
  assert.deepEqual(r.erros, []);
});

test('esteira: clicar numa opção leva junto a foto que está no campo', sem, async (t) => {
  const uma = { id: 'p3', perguntas: [PERGUNTA.perguntas[0]] };
  const r = await abrir(t, DO_CARD, { preparar: async (p) => {
    await stubEsteira({ card: CARD({ perguntaAberta: uma }, { estado: 'grill', etapa: 'grill' }) })(p);
    await p.route('**/api/arquivos/enviar', (rota) => rota.fulfill({ contentType: 'application/json', body: JSON.stringify({ nome: 'recebido-x-foto.png', bytes: 3 }) }));
  } });
  await r.p.locator('.es-fala').waitFor();
  await r.p.locator('#arquivo').setInputFiles({ name: 'foto.png', mimeType: 'image/png', buffer: Buffer.from('abc') });
  await r.p.waitForFunction(() => !document.querySelector('#anexos').hidden && !/%|Enviando/.test(document.querySelector('#anexos').textContent));
  await r.p.locator('.es-opcao', { hasText: 'Reusar' }).click();
  assert.deepEqual((await esperarPost(r, '/api/esteira/responder')).corpo, { numero: 7, id: 'p3', respostas: { 'Qual abordagem?': 'Reusar' }, anexos: ['recebido-x-foto.png'] });
  assert.deepEqual(r.erros, []);
});

test('esteira: setas e teclado respondem a pergunta; dentro do card o agente fica na linha do topo', sem, async (t) => {
  const r = await abrir(t, DO_CARD, { preparar: stubEsteira({ card: CARD({ perguntaAberta: PERGUNTA }, { estado: 'grill', etapa: 'grill' }) }) });
  await r.p.locator('.es-fala').waitFor();
  assert.equal(await r.p.locator('.cv-topo #cabeca-agente').count(), 1);
  const focada = () => r.p.evaluate(() => document.activeElement.querySelector('.es-opcao-rotulo')?.textContent ?? document.activeElement.id);
  await r.p.locator('#pedido').focus();
  await r.p.keyboard.press('ArrowDown'); assert.equal(await focada(), 'Nova rota');
  await r.p.keyboard.press('ArrowDown'); assert.equal(await focada(), 'Reusar');
  await r.p.keyboard.press('ArrowDown'); assert.equal(await focada(), 'Nova rota', 'dá a volta');
  await r.p.keyboard.press('ArrowUp'); await r.p.keyboard.press('Enter');
  assert.equal(await r.p.locator('.es-dita .cv-corpo').innerText(), 'Reusar');
  // Multiple: Space marks without sending, Enter sends. The focused option stays focused after marking.
  await r.p.locator('#pedido').focus();
  await r.p.keyboard.press('ArrowUp'); await r.p.keyboard.press(' '); assert.equal(await focada(), 'Detalhe');
  assert.equal(r.posts.some((x) => x.url === '/api/esteira/responder'), false);
  await r.p.keyboard.press('Enter');
  assert.deepEqual((await esperarPost(r, '/api/esteira/responder')).corpo.respostas, { 'Qual abordagem?': 'Reusar', 'Quais telas?': 'Detalhe' });
  // Outside the card, the header returns to its place.
  await r.p.locator('#sb-nova').click();
  assert.equal(await r.p.locator('.cv-topo #cabeca-agente').count(), 0);
  assert.deepEqual(r.erros, []);
});

test('esteira: o campo da conversa responde a pergunta aberta; recusada, ela volta com o motivo e o texto', sem, async (t) => {
  const uma = { id: 'p2', perguntas: [PERGUNTA.perguntas[0]] };
  const r = await abrir(t, DO_CARD, { preparar: async (p) => {
    await stubEsteira({ card: CARD({ perguntaAberta: uma }, { estado: 'grill', etapa: 'grill' }) })(p);
    await p.route('**/api/esteira/responder', (rota) => rota.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ erro: 'Não achei esse repo.' }) }));
  } });
  await r.p.locator('.es-fala').waitFor();
  await r.p.locator('#pedido').fill('Outra coisa');
  await r.p.locator('#enviar').click();
  assert.deepEqual((await esperarPost(r, '/api/esteira/responder')).corpo, { numero: 7, id: 'p2', respostas: { 'Qual abordagem?': 'Outra coisa' } });
  assert.equal(r.posts.some((x) => x.url === '/api/esteira/mensagem'), false);
  await r.p.locator('#chat-erro', { hasText: 'Não achei esse repo.' }).waitFor();
  await r.p.locator('.es-opcao', { hasText: 'Reusar' }).waitFor();
  assert.equal(await r.p.locator('#pedido').inputValue(), 'Outra coisa');
});

test('ajudantes: "Delegando uma parte" com o modelo em destaque e "Esperando as partes" com quantas voltaram', sem, async (t) => {
  const passo = (id, rotulo, ini, fim = ini) => [{ tipo: 'passo', fase: 'inicio', id, rotulo, detalhe: ini }, { tipo: 'passo', fase: 'fim', id, rotulo, detalhe: fim, ms: 1500, ok: true }];
  const passos = [{ tipo: 'inicio' }, { tipo: 'etapa', etapa: 'dev' }, ...passo('a', 'Delegando uma parte', 'Haiku: Ler a pasta A'), ...passo('b', 'Delegando uma parte', 'Sonnet: Comparar: contrato e proposta'), ...passo('c', 'Esperando as partes', '2 partes', '1 de 2 partes voltaram')];
  const r = await abrir(t, DO_CARD, { andamento: ETAPA_RODANDO, preparar: stubEsteira({ card: CARD(), passos }) });
  await abrirBloco(r.p);
  const detalhes = r.p.locator('.cv-passo-detalhe');
  await detalhes.nth(2).waitFor();
  assert.deepEqual(await r.p.locator('.cv-passo-detalhe .cv-modelo').allInnerTexts(), ['Haiku:', 'Sonnet:']);
  assert.deepEqual(await detalhes.allInnerTexts(), ['Haiku: Ler a pasta A', 'Sonnet: Comparar: contrato e proposta', '1 de 2 partes voltaram']);
  assert.ok(await r.p.locator('.cv-passo-nome', { hasText: 'Esperando as partes' }).count());
  await foto(r.p, 'ajudantes-passos.png');
  assert.deepEqual(r.erros, []);
});

test('esteira: duas etapas no mesmo turno viram grupos, a última vem aberta; os textos compridos ficam à vista fora do bloco, e o de antes não sai para o seguinte entrar', sem, async (t) => {
  const passo = (id) => [{ tipo: 'passo', fase: 'inicio', id, rotulo: 'Rodando um comando', detalhe: id }, { tipo: 'passo', fase: 'fim', id, rotulo: 'Rodando um comando', ms: 5, ok: true }];
  const passos = [{ tipo: 'inicio' }, { tipo: 'etapa', etapa: 'grill' }, ...passo('a'), ...passo('b'), { tipo: 'etapa', etapa: 'dev' }, ...passo('c'), { tipo: 'texto', texto: `Relatório\n\n${'linha comprida '.repeat(60)}` }, ...passo('d'), { tipo: 'texto', texto: `Agora o resto.\n\n${'outra linha '.repeat(30)}` }];
  const r = await abrir(t, DO_CARD, { andamento: ETAPA_RODANDO, preparar: stubEsteira({ card: CARD(), passos }) });
  await abrirBloco(r.p);
  const dobras = r.p.locator('.bt-grupo');
  await dobras.nth(1).waitFor();
  // Only with the nodes attached: the live block redraws itself, and the innerText of a detached node comes without the layout spaces.
  const titulos = await doLigado(() => dobras.locator(':scope > summary').evaluateAll((l) => (l.every((x) => x.isConnected) ? l.map((x) => x.innerText.replace(/\s+/g, ' ').trim()) : null)));
  assert.deepEqual(titulos, ['Entender · 2 passos', 'Fazer · 2 passos']);
  assert.equal((await r.p.locator('.cv-msg.digitando .bt-etq').innerText()).trim(), 'Fazer ·', 'o topo diz a etapa que roda');
  assert.deepEqual(await dobras.evaluateAll((l) => l.map((d) => d.open)), [false, true]);
  assert.match(await r.p.locator('.cv-msg.digitando .cv-parcial').innerText(), /^Relatório\s[\s\S]*Agora o resto\./);
  assert.doesNotMatch(await r.p.locator('.cv-cartao-dentro').innerText(), /Relatório|Agora o resto/, 'cada texto uma vez só');
  await foto(r.p, 'esteira-etapas.png');
  await dobras.nth(1).locator(':scope > summary').click();
  assert.deepEqual(await dobras.evaluateAll((l) => l.map((d) => d.open)), [false, false]);
  assert.match(await r.p.locator('.cv-cartao-ver').innerText(), /Recolher/);
  await r.p.locator('.cv-cartao-topo').click();
  await r.p.locator('.cv-cartao-dentro').waitFor({ state: 'detached' });
  assert.deepEqual(r.erros, []);
});

test('esteira: os comandos ao vivo ficam numa caixa de altura fixa; chegando pergunta, ela se recolhe e a pergunta fica à vista', sem, async (t) => {
  const passos = [{ tipo: 'inicio' }, { tipo: 'etapa', etapa: 'grill' }, ...Array.from({ length: 30 }, (_, i) => ({ tipo: 'passo', fase: 'inicio', id: `c${i}`, rotulo: 'Rodando um comando' }))];
  const estado = { card: CARD({}, { estado: 'grill', etapa: 'grill' }), passos };
  const r = await abrir(t, DO_CARD, { andamento: ETAPA_RODANDO, preparar: stubEsteira(estado) });
  await abrirBloco(r.p);
  await r.p.locator('.cv-cartao-dentro').waitFor();
  // The box is rebuilt on each new steps read: measure the one on screen in a single read, without keeping one that already left.
  const caixa = await r.p.evaluate(() => { const e = document.querySelector('.cv-cartao-dentro'); return { altura: e.getBoundingClientRect().height, rola: e.scrollHeight > e.clientHeight, topo: e.scrollTop }; });
  assert.ok(caixa.altura <= 260 * U + 2);
  assert.ok(caixa.rola && caixa.topo > 0, 'rola dentro, no fim');
  estado.card = CARD({ perguntaAberta: PERGUNTA }, { estado: 'grill', etapa: 'grill' });
  await r.p.locator('.es-fala').waitFor();
  assert.equal(await r.p.locator('.cv-cartao-passos').evaluate((e) => e.open), false);
  await r.p.waitForFunction(() => document.querySelector('.cv-msg.digitando .cv-pilula').textContent === 'Esperando você');
  await foto(r.p, 'esteira-pergunta.png');
  assert.deepEqual(r.erros, []);
});

// The redrawn conversation (another conversation and back, or the card reread) puts the live bubble back on screen: the open
// steps box stays at the end, does not go back to the top.
test('esteira: redesenhar a conversa não joga a caixa de passos ao vivo para o topo', sem, async (t) => {
  const passos = [{ tipo: 'inicio' }, { tipo: 'etapa', etapa: 'grill' }, ...Array.from({ length: 30 }, (_, i) => ({ tipo: 'passo', fase: 'inicio', id: `c${i}`, rotulo: 'Rodando um comando' }))];
  const r = await abrir(t, DO_CARD, { andamento: ETAPA_RODANDO, preparar: stubEsteira({ card: CARD({}, { estado: 'grill', etapa: 'grill' }), passos }) });
  await abrirBloco(r.p);
  await r.p.locator('.cv-cartao-dentro').waitFor();
  await r.p.locator('.hist-abrir', { hasText: 'Outro card' }).click();
  await r.p.locator('.hist-item.atual', { hasText: 'Outro card' }).waitFor();
  await r.p.locator('.hist-abrir', { hasText: 'Fazer a tela X' }).click();
  await r.p.locator('.cv-cartao-dentro').waitFor();
  assert.ok(await r.p.evaluate(() => { const e = document.querySelector('.cv-cartao-dentro'); return e.scrollHeight > e.clientHeight && e.scrollHeight - e.scrollTop - e.clientHeight < 40; }), 'a caixa segue no fim');
  assert.deepEqual(r.erros, []);
});

test('esteira: plano para aprovar vem renderizado, sem HTML do modelo, e Aprovar faz POST em /api/esteira/aprovar', sem, async (t) => {
  const spec = '# Spec\n\n<img src=x onerror="window.__xss=1"> e **forte**';
  const r = await abrir(t, DO_CARD, { preparar: stubEsteira({ card: CARD({ arquivos: { decisoes: '', spec } }, { estado: 'spec-para-aprovar', etapa: 'aprovacao' }) }) });
  await r.p.locator('.es-spec').waitFor();
  assert.equal(await r.p.locator('.es-spec img').count(), 0);
  assert.equal(await r.p.evaluate(() => window.__xss), undefined);
  assert.match(await r.p.locator('.es-spec').innerText(), /<img src=x/);
  assert.equal(await r.p.getByRole('button', { name: 'Pedir mudança' }).isVisible(), true);
  // Cancel card stays in the stages strip (at the foot of the list), outside the conversation.
  await abrirPassos(r);
  assert.equal(await r.p.locator('#faixa-esteira').getByRole('button', { name: 'Cancelar card', exact: true }).isVisible(), true);
  assert.equal(await r.p.locator('#esteira-ponta > .es-acoes').count(), 0);
  await r.p.getByRole('button', { name: 'Aprovar' }).click();
  await r.p.waitForFunction(() => true);
  for (let i = 0; i < 50 && !r.posts.some((x) => x.url === '/api/esteira/aprovar'); i++) await r.p.waitForTimeout(50);
  assert.deepEqual(r.posts.find((x) => x.url === '/api/esteira/aprovar').corpo, { numero: 7 });
});

// The click does not wait for the server: the work card appears at once, and vanishes when the stage appears with its steps.
// The tab gaining focus during opening reread the list before knowing the agent: Revy's went on top of its own.
test('aba que volta no meio da abertura não troca a lista do agente pela da Revy', sem, async (t) => {
  let soltarAgentes, soltarRevy; const agentes = new Promise((ok) => { soltarAgentes = ok; }), revy = new Promise((ok) => { soltarRevy = ok; });
  let pedidosDaRevy = 0;
  const abrindo = abrir(t, '/conversa?agente=desenvolvedor-2', { preparar: async (p) => {
    await stubEsteira({ card: CARD() })(p);
    await p.route((u) => new URL(u).pathname === '/api/agentes', async (x) => { await agentes; await x.fallback(); });
    // The first request of Revy's list is the opening's own; the second, if it comes, is that of the tab that came back, and takes long.
    await p.route((u) => new URL(u).pathname === '/api/conversas' && !new URL(u).search, async (x) => { if (++pedidosDaRevy > 1) await revy; await x.fallback(); });
    const espera = p.waitForRequest((q) => new URL(q.url()).pathname === '/api/agentes');
    espera.then(async () => { await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await p.waitForTimeout(300); soltarAgentes(); });
  } });
  const r = await abrindo;
  await r.p.locator('.hist-item', { hasText: 'Fazer a tela X' }).waitFor();
  soltarRevy(); await r.p.waitForTimeout(400);
  assert.ok((await titulos(r.p)).includes('Fazer a tela X'));
  // An agent's opening does not even ask for Revy's list (the agent comes from the address); the returned tab does not either.
  assert.equal(pedidosDaRevy, 0);
});

// From Brazil to the VPS each round trip costs ~250 ms: the opening asked /api/agente, then /api/agentes, then the agent's list.
test('abertura: a lista do agente sai junto com /api/agente e /api/agentes, e cada leitura vai uma vez só', sem, async (t) => {
  let listaComPreso = false;
  const r = await abrir(t, '/conversa?agente=financas', { preparar: async (p) => {
    let soltar; const preso = new Promise((ok) => { soltar = ok; });
    for (const rota of ['/api/agente', '/api/agentes']) await p.route((u) => new URL(u).pathname === rota, async (x) => { await preso; await x.fallback(); });
    p.waitForRequest((q) => { const u = new URL(q.url()); return u.pathname + u.search === '/api/conversas?agente=financas'; }, { timeout: 8000 })
      .then(() => { listaComPreso = true; soltar(); }, () => soltar());
  } });
  assert.ok(listaComPreso, 'a lista do agente saiu com /api/agente e /api/agentes ainda sem resposta');
  assert.deepEqual((await titulos(r.p)).sort(), ['Fechar o mês', 'Trocou de motor']);
  const vezes = (caminho) => r.gets.filter((u) => u.split('?')[0] === caminho).length;
  assert.equal(vezes('/api/agente'), 1, 'conversa, sino e push dividem /api/agente');
  assert.equal(vezes('/api/agentes'), 1, 'conversa e barra dividem /api/agentes');
  assert.equal(vezes('/api/agente/andamento'), 1, 'conversa e barra dividem o andamento');
  assert.ok(!r.gets.includes('/api/conversas'), 'sem a lista da Revy na página de um agente');
  assert.deepEqual(r.erros, []);
});

test('segunda visita: lista, cabeçalho e rosto do agente aparecem do guardado antes da rede, e a rede troca', sem, async (t) => {
  const r = await abrir(t, '/conversa?agente=financas');
  await r.p.waitForFunction(() => Object.keys(localStorage).some((k) => k.startsWith('revy:conversa:') && localStorage.getItem(k).includes('Fechar o mês')));
  const csp = []; r.p.on('console', (m) => { if (/Content Security Policy/i.test(m.text())) csp.push(m.text()); });
  let soltar; const preso = new Promise((ok) => { soltar = ok; });
  await r.p.route((u) => new URL(u).pathname.startsWith('/api/'), async (x) => { await preso; await x.fallback(); });
  await r.p.goto(r.url + '/conversa?agente=financas', { waitUntil: 'domcontentloaded' });
  // Before any response: the cached one, already in the bar under the agent.
  assert.equal(await r.p.locator('#workspace').evaluate((e) => e.classList.contains('carregando')), true);
  assert.deepEqual((await titulos(r.p)).sort(), ['Fechar o mês', 'Trocou de motor']);
  assert.equal(await r.p.locator('.sb-ag[data-id="financas"] #cv-hist').count(), 1);
  assert.equal(await r.p.locator('#historico .hist-item.atual').count(), 0);
  assert.match(await r.p.locator('#cabeca-agente').innerText(), /Finanças/);
  assert.equal(await r.p.locator('#cabeca-agente .ag-av').evaluate((e) => getComputedStyle(e).width), '56px');
  // New conversation: the opening with face and name already appears, without Revy's suggestions.
  assert.equal(await r.p.locator('#workspace').getAttribute('data-cedo'), 'nova');
  assert.equal(await r.p.locator('#chat-inicio h2').innerText(), 'Finanças');
  assert.equal(await r.p.locator('#chat-inicio .ag-av').count(), 1);
  assert.equal(await r.p.locator('.cv-sugestoes button').count(), 0);
  assert.equal(await r.p.locator('#conversa').evaluate((e) => getComputedStyle(e).opacity), '1');
  soltar();
  await r.p.locator('#workspace:not(.carregando)').waitFor();
  assert.deepEqual((await titulos(r.p)).sort(), ['Fechar o mês', 'Trocou de motor']);
  assert.equal(await r.p.locator('#chat-inicio .ag-av').count(), 1);
  assert.deepEqual(csp, []);
  assert.deepEqual(r.erros, []);
});

// Nothing already on screen is remade when a message arrives: remaking blinked, jumped and turned off writing for a moment.
test('esteira: mensagem nova só se acrescenta; as de antes e os passos ao vivo ficam no lugar', sem, async (t) => {
  const estado = { card: CARD(), passos: [{ tipo: 'inicio' }, { tipo: 'etapa', etapa: 'dev' }, { tipo: 'passo', fase: 'inicio', id: 'a', rotulo: 'Lendo arquivos' }] };
  let extra = [];
  const r = await abrir(t, DO_CARD, { andamento: ETAPA_RODANDO, preparar: async (p) => {
    await stubEsteira(estado)(p);
    await p.route((u) => new URL(u).pathname === '/api/conversas' && /agente=/.test(u), async (x) => {
      const resposta = await x.fetch(), corpo = await resposta.json();
      for (const c of corpo.conversas) if (c.id === ID(7)) c.mensagens = [...c.mensagens, ...extra];
      await x.fulfill({ response: resposta, json: corpo });
    });
  } });
  await r.p.locator('.cv-msg.digitando .cv-cartao').waitFor();
  await r.p.evaluate(() => {
    window.__saiu = 0; for (const e of document.querySelectorAll('#conversa > .cv-msg')) e.__antes = true;
    new MutationObserver((ms) => { for (const m of ms) for (const n of m.removedNodes) if (n.__antes) window.__saiu++; }).observe(document.getElementById('conversa'), { childList: true });
  });
  const antes = await r.p.locator('#conversa > .cv-msg').count();
  extra = [{ role: 'assistant', texto: 'Qual cor?' }, { role: 'user', texto: 'Azul' }];
  estado.card = CARD({}, { atualizado: '2026-12-10T15:01:00Z' });
  await r.p.locator('.cv-msg.user', { hasText: 'Azul' }).waitFor();
  assert.equal(await r.p.locator('#conversa > .cv-msg').count(), antes + 2);
  assert.equal(await r.p.evaluate(() => window.__saiu), 0);
  assert.equal(await r.p.locator('#conversa > .cv-msg').last().evaluate((e) => e.classList.contains('digitando')), true);
  assert.deepEqual(r.erros, []);
});

test('esteira: Aprovar mostra o cartão trabalhando no clique, e erro devolve a aprovação', sem, async (t) => {
  const estado = { card: CARD({ etapas: ETAPAS_APROVACAO }, PARA_APROVAR) };
  const r = await abrir(t, DO_CARD, { preparar: stubEsteira(estado) });
  let soltar, resposta = { status: 500, contentType: 'application/json', body: JSON.stringify({ erro: 'Não deu.' }) };
  await r.p.route('**/api/esteira/aprovar', async (rota) => { await new Promise((ok) => { soltar = ok; }); await rota.fulfill(resposta); });
  const aprovar = r.p.getByRole('button', { name: 'Aprovar', exact: true }), cartao = r.p.locator('#esteira-ponta .es-espera .cv-cartao[data-estado=trabalhando]');
  await aprovar.click();
  await cartao.waitFor(); // the reply is still held
  assert.match(await cartao.innerText(), /Trabalhando\s+Começando…/);
  assert.equal(await aprovar.isVisible(), false);
  soltar();
  await cartao.waitFor({ state: 'detached' });
  assert.equal(await aprovar.isEnabled(), true);
  resposta = { status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) };
  await aprovar.click(); await cartao.waitFor();
  estado.card = CARD({}, { estado: 'na-fila', atualizado: new Date().toISOString() }); soltar();
  await r.p.locator('#faixa-esteira .ps-trilho [aria-current="step"]', { hasText: 'Fazer' }).waitFor();
  assert.equal(await cartao.count(), 1);
  assert.equal(await r.p.locator('.es-aprovacao').count(), 0);
  await foto(r.p, 'comecando.png');
});

test('esteira: na lista, a bolinha diz o estado do card: verde, amarela ou cinza, com o nome na dica', sem, async (t) => {
  const estado = { card: CARD() };
  const r = await abrir(t, DO_CARD, { andamento: ETAPA_RODANDO, preparar: async (p) => {
    await stubEsteira(estado)(p);
    await p.route('**/api/esteira/cards**', (x) => x.fulfill({ json: { cards: [{ ...estado.card.card }, { ...estado.card.card, numero: 8, conversa: ID(8), estado: 'travou' }] } }));
  } });
  const item = r.p.locator('.hist-item.atual'), bola = item.locator('.hist-bola');
  // In a single trip to the browser: the list repaints by itself, and the dot found before the read may already have left the DOM (color '').
  const cor = () => r.p.evaluate(() => { const e = document.querySelector('.hist-item.atual .hist-bola'); return e && getComputedStyle(e).backgroundColor; }), token = (n) => r.p.evaluate((v) => { const e = document.createElement('i'); e.style.color = `var(${v})`; document.body.append(e); const c = getComputedStyle(e).color; e.remove(); return c; }, n);
  await item.locator('.hist-bola[data-bola=trabalhando]').waitFor();
  assert.equal(await cor(), await token('--ok'));
  assert.equal(await bola.getAttribute('title'), 'Trabalhando');
  assert.doesNotMatch(await item.innerText(), /trabalhando/i);
  assert.match(await item.locator('.hist-abrir').getAttribute('aria-label'), /Trabalhando/);
  // Open question with the stage still alive: it is the person's turn.
  estado.card = CARD({}, { estado: 'grill', esperandoVoce: true, atualizado: '2026-12-10T15:02:00Z' });
  await item.locator('.hist-bola[data-bola=voce]').waitFor();
  assert.equal(await cor(), await token('--warn'));
  await r.p.evaluate(() => { document.documentElement.dataset.theme = 'dark'; }); await r.p.waitForTimeout(400); await foto(r.p, 'lista-bolinhas.png');
  estado.card = CARD({}, { estado: 'na-fila', atualizado: '2026-12-10T15:03:00Z' });
  await item.locator('.hist-bola[data-bola=fila]').waitFor();
  estado.card = CARD({}, { estado: 'feito', atualizado: '2026-12-10T15:04:00Z' });
  await bola.waitFor({ state: 'detached' });
});

test('esteira: card parado pelo limite diz quando continua', sem, async (t) => {
  const r = await abrir(t, DO_CARD, { preparar: stubEsteira({ card: CARD({}, { estado: 'na-fila', motivo: 'limite da conta pessoal', retomarEm: new Date(Date.now() + 3600_000).toISOString() }) }) });
  await r.p.locator('#esteira-ponta .es-espera').waitFor();
  assert.match(await r.p.locator('#esteira-ponta .es-espera').innerText(), /O limite de uso acabou\. Continuo sozinho .*\d\d:\d\d\./);
  assert.equal(await r.p.locator('#esteira-ponta .cv-cartao').count(), 0);
});

test('esteira: Pedir mudança manda o texto para /api/esteira/mudar', sem, async (t) => {
  const r = await abrir(t, DO_CARD, { preparar: stubEsteira({ card: CARD({}, { estado: 'spec-para-aprovar', etapa: 'aprovacao' }) }) });
  await r.p.getByRole('button', { name: 'Pedir mudança' }).click();
  await r.p.locator('.es-mudanca textarea').fill('Troque o botão');
  await r.p.getByRole('button', { name: 'Enviar mudança' }).click();
  for (let i = 0; i < 50 && !r.posts.some((x) => x.url === '/api/esteira/mudar'); i++) await r.p.waitForTimeout(50);
  assert.deepEqual(r.posts.find((x) => x.url === '/api/esteira/mudar').corpo, { numero: 7, texto: 'Troque o botão' });
});

test('esteira: Mandar na main só existe quando o servidor permite', sem, async (t) => {
  const sem_ = await abrir(t, DO_CARD, { preparar: stubEsteira({ card: CARD({ podeMandarNaMain: false }, { estado: 'pr-pronta', etapa: 'pr', pr: 'https://github.com/gustavocardoso/app-a/pull/3' }) }) });
  await sem_.p.locator('#faixa-esteira').waitFor({ state: 'visible' });
  assert.equal(await sem_.p.getByRole('button', { name: 'Mandar na main' }).count(), 0);
  assert.equal(await sem_.p.locator('#faixa-esteira a.es-link').getAttribute('href'), 'https://github.com/gustavocardoso/app-a/pull/3');
  assert.equal(await sem_.p.locator('#faixa-esteira a.es-link').innerText(), 'Ver as mudanças');
  // Without the button, the conversation says why, as the chat card and the popup do.
  const rodando = await abrir(t, DO_CARD, { preparar: stubEsteira({ card: CARD({ podeMandarNaMain: false, aceitaMain: true, prCommit: 'c1', lida: true, conflito: 'nao-sei', testes: { estado: 'rodando', pode: false, desde: null } }, { estado: 'pr-pronta', etapa: 'pr' }) }) });
  await rodando.p.locator('.rf-testes').first().waitFor();
  assert.deepEqual((await rodando.p.locator('.rf-testes').allTextContents()).map((x) => x.slice(0, 24)), ['Testes rodando. Dá para ', 'Não consegui conferir se']);
  assert.equal(await rodando.p.getByRole('button', { name: 'Mandar na main' }).count(), 0);
  const com = await abrir(t, DO_CARD, { preparar: stubEsteira({ card: CARD({ podeMandarNaMain: true, prCommit: 'c1' }, { estado: 'pr-pronta', etapa: 'pr' }) }) });
  await com.p.getByRole('button', { name: 'Mandar na main' }).click();
  await com.p.getByRole('button', { name: 'Confirmar: mandar na main?' }).waitFor();
  await com.p.waitForTimeout(200);
  assert.equal(com.posts.some((x) => x.url === '/api/esteira/main'), false);
  await com.p.getByRole('button', { name: 'Confirmar: mandar na main?' }).click();
  for (let i = 0; i < 50 && !com.posts.some((x) => x.url === '/api/esteira/main'); i++) await com.p.waitForTimeout(50);
  assert.deepEqual(com.posts.find((x) => x.url === '/api/esteira/main').corpo, { numero: 7, commit: 'c1' });
});

test('esteira: mensagem com o card rodando vai para /api/esteira/mensagem, não para as rotas comuns', sem, async (t) => {
  const r = await abrir(t, DO_CARD, { andamento: ETAPA_RODANDO, preparar: stubEsteira({ card: CARD(), passos: [{ tipo: 'inicio' }, { tipo: 'etapa', etapa: 'dev' }] }) });
  await r.p.locator('#faixa-esteira').waitFor({ state: 'visible' });
  await r.p.locator('#pedido').fill('use o botão azul');
  await r.p.locator('#enviar').click();
  for (let i = 0; i < 50 && !r.posts.some((x) => x.url === '/api/esteira/mensagem'); i++) await r.p.waitForTimeout(50);
  assert.deepEqual(r.posts.find((x) => x.url === '/api/esteira/mensagem').corpo, { numero: 7, texto: 'use o botão azul' });
  assert.equal(r.posts.some((x) => ['/api/agente/mensagem', '/api/claude-code/mensagem'].includes(x.url)), false);
  await r.p.locator('#conversa .cv-msg.user', { hasText: 'use o botão azul' }).waitFor();
});

// Equal agents: the card Stop is the same for every agent. Cancels nothing: the card stays "Stopped", waiting for you, and the next
// message (or Resume) goes on. Cancelling the card is the action of the card menu (the foot of the steps list), with confirmation.
test('esteira: com a etapa rodando, a conversa mostra os passos ao vivo; Parar para o card sem cancelar, e ele fica "Parado"', sem, async (t) => {
  const passos = [{ tipo: 'inicio' }, { tipo: 'etapa', etapa: 'dev' }, { tipo: 'passo', fase: 'inicio', id: 'a', rotulo: 'Rodando um comando' }];
  const estado = { card: CARD(), passos };
  const r = await abrir(t, DO_CARD, { andamento: ETAPA_RODANDO, preparar: async (p) => {
    await stubEsteira(estado)(p);
    await p.route('**/api/esteira/parar', (rota) => {
      estado.card = CARD({ podeRetomar: true, etapas: [{ etapa: 'grill', estado: 'feita' }, { etapa: 'dev', estado: 'agora' }, { etapa: 'pr', estado: 'falta' }] }, { estado: 'travou', motivo: 'Você parou o card.', parado: true, esperandoVoce: true });
      return rota.fulfill({ contentType: 'application/json', body: JSON.stringify({ card: estado.card.card }) });
    });
  } });
  await r.p.locator('.cv-msg.digitando .cv-cartao').waitFor();
  await abrirBloco(r.p);
  assert.equal((await r.p.locator('.cv-msg.digitando .bt-etq').innerText()).trim(), 'Fazer ·');
  assert.match(await r.p.locator('.cv-cartao-dentro').innerText(), /Rodando um comando/);
  assert.equal(await r.p.locator('#cancelar').isVisible(), true);
  assert.equal(await r.p.locator('#cancelar').getAttribute('aria-label'), 'Parar', 'o mesmo Parar de todo agente');
  assert.equal(await r.p.locator('#parar-conf').count(), 0, 'sem pedido de confirmação: parar não destrói nada');
  await foto(r.p, 'esteira-parar-antes.png');
  await r.p.locator('#cancelar').click();
  assert.deepEqual((await esperarPost(r, '/api/esteira/parar')).corpo, { numero: 7 });
  // The card stays stopped waiting for you: the piece says "Stopped", the tip says what to do and offers Resume. Nothing was cancelled.
  await r.p.locator('#esteira-ponta .es-retomar', { hasText: 'ou escreva abaixo o que mudar' }).waitFor();
  assert.match(await r.p.locator('#faixa-esteira').innerText(), /Parado/);
  assert.doesNotMatch(await r.p.locator('#faixa-esteira').innerText(), /Travou/);
  assert.equal(await r.p.locator('#esteira-ponta').getByRole('button', { name: 'Retomar' }).isVisible(), true);
  assert.equal(await r.p.locator('#pedido').isDisabled(), false, 'o campo segue aberto: a próxima mensagem continua o card');
  assert.equal(r.posts.some((x) => x.url === '/api/esteira/cancelar' || x.url === '/api/claude-code/cancelar'), false);
  await foto(r.p, 'esteira-parado.png');
  assert.deepEqual(r.erros, []);
});

// Stop does not vanish with the work: the server writes the "_Stopped on request._" speech (parado: true) before cutting the stage, and the turn
// that ended becomes its block, with the steps that had already appeared and marked as stopped.
test('esteira: depois do Parar, o bloco do Fazer fica na conversa com os passos, marcado como parado', sem, async (t) => {
  const desde = Date.now() - 30_000;
  const lote = [{ tipo: 'inicio', t: desde }, { tipo: 'etapa', etapa: 'dev' }, { tipo: 'passo', fase: 'inicio', id: 'a', rotulo: 'Rodando um comando', detalhe: 'npm test' }];
  const estado = { card: CARD(), passos: lote };
  const msgs = [falaT('user', 'Fazer a tela X', desde - 60_000)], turnos = [], andamento = [...ETAPA_RODANDO];
  const r = await abrir(t, DO_CARD, { andamento, preparar: async (p) => {
    await comMensagens(estado, msgs)(p);
    await comTurnos(turnos)(p);
    await p.route('**/api/esteira/parar', (rota) => {
      const agora = Date.now();
      msgs.push({ ...falaT('assistant', '_Parado a pedido._', agora), parado: true });
      turnos.push({ desde, fim: agora + 50, eventos: [...lote, { tipo: 'fim', ok: false, t: agora + 50 }] });
      andamento.splice(0);
      estado.card = CARD({ podeRetomar: true }, { estado: 'travou', motivo: 'Você parou o card.', parado: true, esperandoVoce: true });
      return rota.fulfill({ contentType: 'application/json', body: JSON.stringify({ card: estado.card.card }) });
    });
  } });
  await r.p.locator('.cv-msg.digitando .cv-cartao').waitFor();
  await r.p.locator('#cancelar').click();
  await esperarPost(r, '/api/esteira/parar');
  const bloco = r.p.locator('#conversa > .cv-msg.assistant:not(.digitando) .cv-cartao');
  await bloco.waitFor();
  await r.p.locator('.cv-msg.digitando').waitFor({ state: 'detached' });
  assert.match(await bloco.innerText(), /Fazer · 1 passo/);
  assert.equal(await bloco.getAttribute('data-estado'), 'parado');
  assert.match(await r.p.locator('#conversa > .cv-msg.assistant:not(.digitando)').last().innerText(), /Parado a pedido\./);
  if (!(await bloco.locator('.cv-cartao-passos').evaluate((e) => e.open))) await bloco.locator('.cv-cartao-topo').click();
  assert.match(await bloco.locator('.cv-cartao-dentro').innerText(), /Rodando testes/, 'o passo que já tinha aparecido continua');
  await r.p.locator('#esteira-ponta .es-retomar', { hasText: 'ou escreva abaixo o que mudar' }).waitFor();
  await foto(r.p, 'esteira-parado-com-bloco.png');
  assert.deepEqual(r.erros, []);
});

test('esteira: com a etapa rodando, Cancelar card no menu do card (pé da lista de passos) pede confirmação e cancela; o Parar não', sem, async (t) => {
  const r = await abrir(t, DO_CARD, { andamento: ETAPA_RODANDO, preparar: stubEsteira({ card: CARD(), passos: [{ tipo: 'inicio' }, { tipo: 'etapa', etapa: 'dev' }] }) });
  await r.p.locator('#cancelar').waitFor({ state: 'visible' });
  await abrirPassos(r);
  const cancelar = r.p.locator('#faixa-esteira').getByRole('button', { name: 'Cancelar card', exact: true });
  await cancelar.click();
  await r.p.getByRole('button', { name: 'Confirmar: cancelar o card?' }).waitFor();
  await foto(r.p, 'esteira-cancelar-menu.png');
  assert.equal(r.posts.some((x) => x.url === '/api/esteira/cancelar'), false);
  await r.p.getByRole('button', { name: 'Confirmar: cancelar o card?' }).click();
  assert.deepEqual((await esperarPost(r, '/api/esteira/cancelar')).corpo, { numero: 7 });
  assert.equal(r.posts.some((x) => x.url === '/api/esteira/parar'), false);
});

test('esteira: Esc com a etapa rodando e nada na fila é o Parar (como no chat de todo agente)', sem, async (t) => {
  const r = await abrir(t, DO_CARD, { andamento: ETAPA_RODANDO, preparar: stubEsteira({ card: CARD(), passos: [{ tipo: 'inicio' }, { tipo: 'etapa', etapa: 'dev' }] }) });
  await r.p.locator('#cancelar').waitFor({ state: 'visible' });
  await r.p.locator('#pedido').focus();
  await r.p.keyboard.press('Escape');
  assert.deepEqual((await esperarPost(r, '/api/esteira/parar')).corpo, { numero: 7 });
  assert.equal(r.posts.some((x) => x.url === '/api/esteira/na-frente' || x.url === '/api/esteira/cancelar'), false);
});

test('esteira: mensagem com a etapa rodando fica "Na fila" até o agente ler; Esc faz ele parar, e a resposta entra na conversa', sem, async (t) => {
  const passo = (id, fase) => ({ tipo: 'passo', fase, id, rotulo: 'Rodando um comando', ...(fase === 'fim' && { ms: 5, ok: true }) });
  const estado = { card: CARD(), lote: [{ tipo: 'inicio' }, { tipo: 'etapa', etapa: 'dev' }, passo('a', 'inicio')], pos: 1 };
  const r = await abrir(t, DO_CARD, { andamento: ETAPA_RODANDO, preparar: async (p) => {
    await stubEsteira(estado)(p);
    await p.route('**/api/agente/passos**', (rota) => {
      const desde = new URL(rota.request().url()).searchParams.get('desde');
      const eventos = desde === 'turno' || Number(desde) < estado.pos ? estado.lote : [];
      return rota.fulfill({ contentType: 'application/json', body: JSON.stringify({ pos: estado.pos, eventos }) });
    });
  } });
  await r.p.locator('.cv-msg.digitando .cv-cartao').waitFor();
  const mandar = async (texto) => { await r.p.locator('#pedido').fill(texto); await r.p.keyboard.press('Enter'); await r.p.locator('.cv-msg.user', { hasText: texto }).waitFor(); };
  await mandar('da uma paradinha');
  const fila = r.p.locator('.cv-msg.user.na-fila');
  assert.match(await fila.innerText(), /Na fila · Esc para rodar agora/);
  await foto(r.p, 'esteira-na-fila.png');
  // The step ends and another starts: the agent read.
  estado.lote = [passo('a', 'fim'), passo('b', 'inicio')]; estado.pos = 2;
  await fila.waitFor({ state: 'detached' });
  // The reply to whoever wrote mid-work goes in as soon as it speaks, without waiting for the end of the stage.
  const salvas = BANCO.find((c) => c.id === ID(7)), eram = salvas.mensagens;
  t.after(() => { salvas.mensagens = eram; });
  salvas.mensagens = [...eram, { role: 'user', texto: 'da uma paradinha' }, { role: 'assistant', texto: 'Anotei, sigo daqui.' }];
  estado.lote = [{ tipo: 'texto', texto: 'Anotei, sigo daqui.' }]; estado.pos = 3;
  await r.p.locator('#conversa > .cv-msg.assistant:not(.digitando)', { hasText: 'Anotei, sigo daqui.' }).waitFor();
  await mandar('olha isso antes');
  await fila.waitFor();
  await r.p.keyboard.press('Escape');
  assert.deepEqual((await esperarPost(r, '/api/esteira/na-frente')).corpo, { numero: 7 });
  await fila.waitFor({ state: 'detached' });
  // Without notice: the speech stays full and the "thinking" (the live block) right below it.
  await pensandoLogoDepois(r.p, 'olha isso antes');
  assert.doesNotMatch(await r.p.locator('#conversa').innerText(), SEM_AVISO_DE_PARADA);
  await foto(r.p, 'esteira-ouvindo.png');
  assert.equal(r.posts.filter((x) => x.url === '/api/esteira/mensagem').length, 2, 'o Esc não manda a mensagem de novo');
  // A step still ending changes nothing; its speech appears below the message.
  estado.lote = [passo('b', 'fim'), { tipo: 'pensamento', texto: 'x' }]; estado.pos = 4;
  await r.p.waitForTimeout(1000);
  await pensandoLogoDepois(r.p, 'olha isso antes');
  estado.lote = [{ tipo: 'texto', texto: 'Parei. Vou olhar isso.' }]; estado.pos = 5;
  await r.p.waitForFunction(() => { const x = [...document.querySelectorAll('#conversa > .cv-msg.user')].at(-1); let y = x; while ((y = y.nextElementSibling)) if (y.textContent.includes('Parei. Vou olhar isso')) return true; return false; });
  assert.deepEqual(r.erros, []);
});

test('passo de skill: diz o título da skill (de /api/skills/lista) e deixa o slug só na dica', sem, async (t) => {
  const passos = [{ tipo: 'inicio' }, { tipo: 'etapa', etapa: 'dev' }, { tipo: 'passo', fase: 'inicio', id: 'a', skill: 'relatorio-semanal' }];
  const preparar = async (p) => {
    await stubEsteira({ card: CARD(), passos })(p);
    await p.route('**/api/skills/lista', (rota) => rota.fulfill({ contentType: 'application/json', body: JSON.stringify({ skills: [{ nome: 'relatorio-semanal', titulo: 'Relatório da semana', descricao: '' }] }) }));
  };
  const r = await abrir(t, DO_CARD, { andamento: ETAPA_RODANDO, preparar });
  await r.p.locator('.cv-msg.digitando .cv-cartao').waitFor();
  await abrirBloco(r.p);
  const nome = r.p.locator('.cv-passo-nome', { hasText: 'Usando a skill' });
  assert.equal(await nome.innerText(), 'Usando a skill Relatório da semana…');
  assert.equal(await nome.getAttribute('title'), 'relatorio-semanal');
});

test('esteira: Novo pedido usa o seletor da conversa (DeepSeek, Ember e Claude, com esforço), sem o OpenClaw nem o padrão da conta', sem, async (t) => {
  const r = await abrir(t, '/conversa?agente=desenvolvedor-2', { contas: true, preparar: stubEsteira({ card: CARD() }) });
  await r.p.locator('#escolher-modelo option[value="claude-code-deepseek"]').waitFor({ state: 'attached' });
  await r.p.locator('#cc-conta:not([hidden])').waitFor({ state: 'attached' });
  assert.equal(await r.p.locator('#esteira-modelo').count(), 0);
  assert.equal(await r.p.locator('#esteira-repo').count(), 0);
  assert.deepEqual(await r.p.locator('#escolher-modelo option').allInnerTexts(), ['DeepSeek', 'Ember', 'Claude']);
  assert.equal(await r.p.locator('#escolher-modelo').inputValue(), 'claude-code');
  assert.equal(await r.p.locator('#seletor .cv-seletor-esforco').isVisible(), true);
  assert.deepEqual(await r.p.locator('#escolher-esforco option').allInnerTexts(), ['baixo', 'médio', 'alto', 'muito alto', 'máximo']);
  assert.equal(await r.p.locator('#escolher-esforco').inputValue(), 'high');
  assert.equal(await r.p.locator('#escolher-conta').inputValue(), 'pessoal');
  for (const id of ['#escolher-modelo', '#escolher-esforco', '#escolher-conta']) assert.equal(await r.p.locator(id).isDisabled(), false, id);
  // The options come once per page.
  assert.equal(r.gets.filter((g) => g === '/api/esteira/opcoes').length, 1);
  assert.match(await r.p.locator('#pedido').getAttribute('placeholder'), /^Novo pedido/);
  // DeepSeek: no account or login dot; back to Claude and the account pill returns.
  await escolherNoMenu(r.p, 'modelo', 'claude-code-deepseek');
  assert.equal(await r.p.locator('#cc-conta').evaluate((e) => !e.hidden), false);
  assert.equal(await r.p.locator('#cc-estado').isVisible(), false);
  assert.equal(await r.p.locator('#escolher-esforco').inputValue(), 'high');
  await escolherNoMenu(r.p, 'modelo', 'claude-code');
  assert.equal(await r.p.locator('#cc-conta').evaluate((e) => !e.hidden), true);
  await escolherNoMenu(r.p, 'esforco', 'max');
  await escolherConta(r.p, 'trabalho');
  await r.p.locator('#pedido').fill('Fazer a tela X');
  assert.equal(await r.p.locator('#enviar').isDisabled(), false);
  await r.p.locator('#enviar').click();
  await r.p.locator('#faixa-esteira').waitFor({ state: 'visible' });
  assert.deepEqual(r.posts.find((x) => x.url === '/api/esteira/criar').corpo, { agente: 'desenvolvedor-2', pedido: 'Fazer a tela X', conta: 'trabalho', modelo: 'claude-code:opus', esforco: 'max' });
  assert.equal(r.posts.some((x) => x.url === '/api/agente/mensagem' || x.url === '/api/claude-code/mensagem'), false);
  assert.equal(r.gets.filter((g) => g === '/api/esteira/opcoes').length, 1);
  assert.deepEqual(r.erros, []);
});

test('esteira: Novo pedido sem mexer vai no Claude Code alto; no DeepSeek vai sem conta; agente sem esteira não tem Novo pedido', sem, async (t) => {
  const r = await abrir(t, '/conversa?agente=desenvolvedor-2', { contas: true, preparar: stubEsteira({ card: CARD() }) });
  await r.p.locator('#escolher-modelo option[value="claude-code-deepseek"]').waitFor({ state: 'attached' });
  await r.p.locator('#pedido').fill('Fazer a tela X');
  await r.p.locator('#enviar').click();
  const criar = await esperarPost(r, '/api/esteira/criar');
  assert.deepEqual(criar.corpo, { agente: 'desenvolvedor-2', pedido: 'Fazer a tela X', conta: 'pessoal', modelo: 'claude-code:opus', esforco: 'high' });
  const ds = await abrir(t, '/conversa?agente=desenvolvedor-2', { contas: true, preparar: stubEsteira({ card: CARD() }) });
  await ds.p.locator('#escolher-modelo option[value="claude-code-deepseek"]').waitFor({ state: 'attached' });
  await escolherNoMenu(ds.p, 'modelo', 'claude-code-deepseek');
  await escolherNoMenu(ds.p, 'esforco', 'low');
  await ds.p.locator('#pedido').fill('Fazer a tela Y');
  await ds.p.locator('#enviar').click();
  assert.deepEqual((await esperarPost(ds, '/api/esteira/criar')).corpo, { agente: 'desenvolvedor-2', pedido: 'Fazer a tela Y', modelo: 'claude-code-deepseek', esforco: 'low' });
  const em = await abrir(t, '/conversa?agente=desenvolvedor-2', { contas: true, preparar: stubEsteira({ card: CARD() }) });
  await em.p.locator('#escolher-modelo option[value="claude-code-ember"]').waitFor({ state: 'attached' });
  await escolherNoMenu(em.p, 'modelo', 'claude-code-ember');
  await em.p.locator('#pedido').fill('Fazer a tela Z');
  await em.p.locator('#enviar').click();
  assert.deepEqual((await esperarPost(em, '/api/esteira/criar')).corpo, { agente: 'desenvolvedor-2', pedido: 'Fazer a tela Z', modelo: 'claude-code-ember', esforco: 'high' });
  const sem_ = await abrir(t, '/conversa?agente=desenvolvedor', { preparar: stubEsteira({ card: CARD() }) });
  await sem_.p.locator('#cabeca-agente').waitFor();
  assert.match(await sem_.p.locator('#pedido').getAttribute('placeholder'), /^Mensagem para /);
  assert.equal(sem_.gets.some(daConversaNaEsteira), false);
  assert.deepEqual([...r.erros, ...ds.erros, ...em.erros, ...sem_.erros], []);
});

test('seletor único: "<modelo> · <esforço>" no campo; o menu tem os modelos e o esforço; em 390 cabe na linha do campo', sem, async (t) => {
  const comum = await abrir(t, '/conversa?agente=financas');
  await comum.p.locator('#seletor .cv-seletor-esforco').waitFor({ state: 'visible' });
  assert.match(await comum.p.locator('#seletor').getAttribute('aria-label'), /^Modelo e esforço: /);
  const novo = await abrir(t, '/conversa?agente=desenvolvedor-2', { largura: 390, altura: 844, contas: true, preparar: stubEsteira({ card: CARD() }) });
  await novo.p.locator('#escolher-modelo option[value="claude-code-deepseek"]').waitFor({ state: 'attached' });
  for (const modelo of ['claude-code', 'claude-code-deepseek']) {
    await escolherNoMenu(novo.p, 'modelo', modelo);
    assert.equal(await novo.p.locator('#escolher-modelo').inputValue(), modelo);
    const [s, c] = await Promise.all(['#seletor', '#pedido'].map((id) => novo.p.locator(id).boundingBox()));
    assert.ok(s.x + s.width <= 390 && s.y >= c.y - 20, `${modelo}: o seletor fica dentro do campo`);
  }
  await abrirSeletor(novo.p);
  assert.ok(await novo.p.locator('#lista-modelos [role=radio]').count() >= 3);
  assert.equal(await novo.p.locator('#lista-esforcos [data-esforco="max"]').isVisible(), true);
  await escolherNoMenu(novo.p, 'esforco', 'max');
  assert.equal(await novo.p.locator('#escolher-esforco').inputValue(), 'max');
  assert.equal(await novo.p.locator('#menu-modelo').isVisible(), false, 'escolher o esforço fecha o menu');
  // At 390 the effort stays only in the menu (the field comes first); the button label still says which one.
  assert.match(await novo.p.locator('#seletor').getAttribute('aria-label'), /máximo/i);
  assert.deepEqual([...comum.erros, ...novo.erros], []);
});

test('esteira: agente com `esteira` sem `repos` (o formato de 11 dez) abre o modo esteira', sem, async (t) => {
  const r = await abrir(t, '/conversa?agente=desenvolvedor-2', { preparar: stubEsteira({ card: CARD() }) });
  await r.p.locator('#seletor').waitFor({ state: 'visible' });
  assert.match(await r.p.locator('#pedido').getAttribute('placeholder'), /^Novo pedido/);
  const card = await abrir(t, DO_CARD, { preparar: stubEsteira({ card: CARD() }) });
  await card.p.locator('#faixa-esteira').waitFor({ state: 'visible' });
});

test('esteira: na conversa do card, modelo, esforço e conta ficam travados com os do card, e a faixa diz o repo e o projeto', sem, async (t) => {
  const r = await abrir(t, DO_CARD, { contas: true, preparar: stubEsteira({ card: CARD({}, { projeto: 'app-a', modelo: 'claude-code', modeloNome: 'Claude', esforco: 'max', conta: 'trabalho' }) }) });
  await r.p.locator('#faixa-esteira').waitFor({ state: 'visible' });
  await r.p.locator('#cc-conta:not([hidden])').waitFor({ state: 'attached' });
  await r.p.locator('#escolher-esforco option[value="max"]').waitFor({ state: 'attached' });
  for (const [id, valor] of [['#escolher-modelo', 'claude-code'], ['#escolher-esforco', 'max'], ['#escolher-conta', 'trabalho']]) {
    assert.equal(await r.p.locator(id).isDisabled(), true, id);
    assert.equal(await r.p.locator(id).inputValue(), valor, id);
    assert.equal(await r.p.locator(id).getAttribute('title'), 'Fixo neste card', id);
  }
  assert.equal(await r.p.locator('#escolher-modelo option:checked').innerText(), 'Claude');
  assert.equal(await r.p.locator('#escolher-esforco option:checked').innerText(), 'máximo');
  await abrirPassos(r);
  assert.equal(await r.p.locator('#faixa-esteira .ps-onde').innerText(), 'Em App a');
  assert.equal(await r.p.locator('#faixa-esteira .ps-onde').getAttribute('title'), 'gustavocardoso/app-a · projeto app-a');
  assert.match(await r.p.locator('#faixa-esteira .ps-onde').evaluate((e) => getComputedStyle(e).fontFamily), /Manrope/);
  assert.equal(r.gets.some((g) => g === '/api/esteira/opcoes'), false, 'o card traz o que precisa');
  // In the card menu, only its account, without button.
  await abrirSeletor(r.p);
  assert.deepEqual(await r.p.locator('#lista-contas .cv-conta-nome').allInnerTexts(), ['trabalho']);
  assert.equal(await r.p.locator('#lista-contas [role=radio], #lista-contas button').count(), 0);
  assert.equal(await r.p.locator('#nota-modelo').innerText(), 'Fixo neste card.');
  assert.equal(await r.p.locator('#lista-versoes').isVisible(), false);
  // DeepSeek: locked, and without the account pill.
  const ds = await abrir(t, DO_CARD, { contas: true, preparar: stubEsteira({ card: CARD({}, { projeto: null, modelo: 'claude-code-deepseek', modeloNome: 'DeepSeek', esforco: 'low', conta: null }) }) });
  await ds.p.locator('#faixa-esteira').waitFor({ state: 'visible' });
  await ds.p.locator('#escolher-modelo option[value="claude-code-deepseek"]').waitFor({ state: 'attached' });
  assert.equal(await ds.p.locator('#escolher-modelo').isDisabled(), true);
  assert.equal(await ds.p.locator('#escolher-modelo option:checked').innerText(), 'DeepSeek');
  assert.equal(await ds.p.locator('#escolher-esforco').inputValue(), 'low');
  assert.equal(await ds.p.locator('#cc-conta').evaluate((e) => !e.hidden), false);
  assert.equal(await ds.p.locator('#cc-estado').isVisible(), false);
  // An old card (--model alias, without effort): the name the server sends, without effort.
  const antigo = await abrir(t, DO_CARD, { contas: true, preparar: stubEsteira({ card: CARD({}, { projeto: null, modelo: 'opus', modeloNome: 'Claude (Opus)', esforco: null, conta: 'pessoal' }) }) });
  await antigo.p.locator('#faixa-esteira').waitFor({ state: 'visible' });
  await antigo.p.locator('#escolher-modelo option[value="opus"]').waitFor({ state: 'attached' });
  assert.equal(await antigo.p.locator('#escolher-modelo option:checked').innerText(), 'Claude (Opus)');
  assert.equal(await antigo.p.locator('#escolher-modelo').isDisabled(), true);
  assert.equal(await antigo.p.locator('#seletor .cv-seletor-esforco').isVisible(), false);
  assert.equal(await antigo.p.locator('#escolher-conta').inputValue(), 'pessoal');
  await abrirPassos(antigo);
  assert.equal(await antigo.p.locator('#faixa-esteira .ps-onde').innerText(), 'Em App a');
  assert.deepEqual([...r.erros, ...ds.erros, ...antigo.erros], []);
});

// Each selector comes after the owner's last message in the conversation (the card tip stays at the end, not above the request).
const depoisDoPedido = (p, seletores) => p.evaluate((sels) => {
  const msgs = document.querySelectorAll('#conversa .cv-msg.user'), ultima = msgs[msgs.length - 1];
  return sels.map((s) => Boolean(ultima.compareDocumentPosition(document.querySelector(s)) & Node.DOCUMENT_POSITION_FOLLOWING));
}, seletores);
const PERGUNTA_DO_REPO = { id: 'repo-1f2e', perguntas: [{ header: 'Repo', question: 'Em qual repo é este pedido?', multiSelect: false, options: [{ label: 'acme/app' }, { label: 'acme/site' }] }] };

test('esteira: card sem repo pergunta o repo com as opções; o nome escrito no campo vai para /api/esteira/responder', sem, async (t) => {
  const r = await abrir(t, DO_CARD, { preparar: stubEsteira({ card: CARD({ perguntaAberta: PERGUNTA_DO_REPO, etapas: [{ etapa: 'grill', estado: 'agora' }] }, { repo: null, projeto: null, estado: 'grill', etapa: 'grill' }) }) });
  await r.p.locator('.es-fala').waitFor();
  assert.match(await r.p.locator('.es-fala').innerText(), /Em qual repo é este pedido\?/);
  assert.deepEqual(await r.p.locator('.es-opcao-rotulo').allInnerTexts(), ['acme/app', 'acme/site']);
  await abrirPassos(r);
  assert.equal(await r.p.locator('#faixa-esteira .ps-onde').innerText(), 'Lugar a escolher');
  await r.p.locator('#conversa .cv-msg.user').first().waitFor();
  assert.deepEqual(await depoisDoPedido(r.p, ['.es-fala']), [true]);
  await r.p.locator('#pedido').fill('novo');
  await r.p.locator('#enviar').click();
  assert.deepEqual((await esperarPost(r, '/api/esteira/responder')).corpo, { numero: 7, id: 'repo-1f2e', respostas: { 'Em qual repo é este pedido?': 'novo' } });
  assert.deepEqual(r.erros, []);
});

test('esteira: card cancelado fecha o campo e aponta a Nova conversa; com pergunta aberta, o campo pede a resposta', sem, async (t) => {
  const r = await abrir(t, DO_CARD, { preparar: stubEsteira({ card: CARD({}, { estado: 'cancelado' }) }) });
  await r.p.locator('#faixa-esteira').waitFor({ state: 'visible' });
  assert.equal(await r.p.locator('#pedido').isDisabled(), true);
  assert.equal(await r.p.locator('#enviar').isDisabled(), true);
  assert.match(await r.p.locator('#pedido').getAttribute('placeholder'), /Card cancelado.*Nova conversa/);
  const aberto = await abrir(t, DO_CARD, { preparar: stubEsteira({ card: CARD({ perguntaAberta: PERGUNTA_DO_REPO }, { repo: null, projeto: null, estado: 'grill', etapa: 'grill' }) }) });
  await aberto.p.locator('.es-fala').waitFor();
  assert.equal(await aberto.p.locator('#pedido').isDisabled(), false);
  assert.match(await aberto.p.locator('#pedido').getAttribute('placeholder'), /escreva sua resposta/);
  assert.deepEqual([...r.erros, ...aberto.erros], []);
});

test('esteira: a foto anexada vai com o Novo pedido e com a mensagem do card, e sai do campo depois', sem, async (t) => {
  const PNG = { name: 'grog.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') };
  for (const [caminho, rota] of [['/conversa?agente=desenvolvedor-2', '/api/esteira/criar'], [DO_CARD, '/api/esteira/mensagem']]) {
    const r = await abrir(t, caminho, { contas: true, preparar: stubEsteira({ card: CARD() }) });
    if (caminho === DO_CARD) await r.p.locator('#faixa-esteira').waitFor({ state: 'visible' });
    await r.p.locator('#anexar:not([disabled])').waitFor({ state: 'attached' });
    await r.p.locator('#arquivo').setInputFiles(PNG);
    await r.p.locator('#anexos .cv-anexo.ok').waitFor();
    await r.p.locator('#pedido').fill('Siga a foto');
    await r.p.locator('#enviar').click();
    const { corpo } = await esperarPost(r, rota);
    assert.equal(corpo.anexos.length, 1, rota);
    assert.match(corpo.anexos[0], /^recebido-\d{4}-\d\d-\d\d-grog.*\.png$/);
    await r.p.waitForFunction(() => document.querySelector('#anexos').hidden);
    assert.deepEqual(r.erros, []);
  }
});

test('esteira: os avisos do card aparecem como texto, do mais novo ao mais velho', sem, async (t) => {
  const avisos = [{ texto: 'Nenhum teste rodou: o repo não tem npm test.', em: '2026-12-10T15:00:00Z' }, { texto: '<img src=x onerror="window.__xss=1"> casa com dois projetos', em: '2026-12-10T14:00:00Z' }];
  const r = await abrir(t, DO_CARD, { preparar: stubEsteira({ card: CARD({ avisos }) }) });
  await r.p.locator('.es-avisos').waitFor();
  assert.deepEqual(await r.p.locator('.es-avisos li').allInnerTexts(), avisos.map((a) => a.texto));
  // Notices stay after the request; a new message to the card goes in before them.
  await r.p.locator('#conversa .cv-msg.user').first().waitFor();
  assert.deepEqual(await depoisDoPedido(r.p, ['.es-avisos']), [true]);
  await r.p.locator('#pedido').fill('Use a cor da marca');
  await r.p.locator('#enviar').click();
  await r.p.waitForFunction(() => [...document.querySelectorAll('#conversa .cv-msg.user')].some((m) => m.textContent.includes('Use a cor da marca')));
  assert.equal(await r.p.evaluate(() => {
    const nova = [...document.querySelectorAll('#conversa .cv-msg.user')].find((m) => m.textContent.includes('Use a cor da marca'));
    return Boolean(nova.compareDocumentPosition(document.getElementById('esteira-ponta')) & Node.DOCUMENT_POSITION_FOLLOWING);
  }), true);
  assert.equal(await r.p.locator('.es-avisos img').count(), 0);
  assert.equal(await r.p.evaluate(() => window.__xss), undefined);
  const sem_ = await abrir(t, DO_CARD, { preparar: stubEsteira({ card: CARD({ avisos: [] }) }) });
  await sem_.p.locator('#faixa-esteira').waitFor({ state: 'visible' });
  assert.equal(await sem_.p.locator('.es-avisos').count(), 0);
});

test('esteira: o link da PR só vale para github.com', sem, async (t) => {
  for (const pr of ['https://evil.example/gustavocardoso/app-a/pull/3', 'javascript:alert(1)', 'https://github.com.evil.example/x']) {
    const r = await abrir(t, DO_CARD, { preparar: stubEsteira({ card: CARD({}, { estado: 'pr-pronta', etapa: 'pr', pr }) }) });
    await r.p.locator('#faixa-esteira').waitFor({ state: 'visible' });
    assert.equal(await r.p.locator('#faixa-esteira a').count(), 0, pr);
  }
});

test('esteira: Cancelar pede confirmação no botão e só o segundo clique faz POST', sem, async (t) => {
  const r = await abrir(t, DO_CARD, { preparar: stubEsteira({ card: CARD() }) });
  await abrirPassos(r);
  const cancelar = r.p.locator('#faixa-esteira').getByRole('button', { name: 'Cancelar card', exact: true });
  await cancelar.click();
  await r.p.getByRole('button', { name: 'Confirmar: cancelar o card?' }).waitFor();
  await r.p.waitForTimeout(200);
  assert.equal(r.posts.some((x) => x.url === '/api/esteira/cancelar'), false);
  await r.p.getByRole('button', { name: 'Confirmar: cancelar o card?' }).click();
  for (let i = 0; i < 50 && !r.posts.some((x) => x.url === '/api/esteira/cancelar'); i++) await r.p.waitForTimeout(50);
  assert.deepEqual(r.posts.find((x) => x.url === '/api/esteira/cancelar').corpo, { numero: 7 });
});

test('esteira: cancelar o card tira o item do sino na hora, sem esperar a releitura de 45 s nem voltar à aba', sem, async (t) => {
  let cancelado = false;
  const esperando = async (p) => {
    await p.route('**/api/esteira/esperando', (rota) => rota.fulfill({ json: { itens: cancelado ? [] : [{ numero: 7, titulo: 'Tela travada', tipo: 'travou', conversa: ID(7), agente: 'desenvolvedor-2', atualizado: new Date().toISOString() }] } }));
    await p.route('**/api/esteira/cancelar', (rota) => { cancelado = true; return rota.fulfill({ json: { ok: true } }); });
  };
  const r = await abrir(t, DO_CARD, { preparar: juntos(stubEsteira({ card: CARD() }), esperando) });
  // This server does not have the proposals queue (/api/fila gives 503): the card goes into the bell anyway.
  // The drawer mounts on first opening (asynchronous): Esc only closes after it opened, and the test waits for it to close before going on.
  const noSino = async () => {
    await r.p.click('#notif-botao'); await r.p.locator('.notif.aberta').waitFor();
    const titulos = await r.p.locator('#notif-voce .notif-titulo').allTextContents();
    await r.p.keyboard.press('Escape'); await r.p.locator('.notif-fundo.aberta').waitFor({ state: 'detached' });
    return titulos;
  };
  await r.p.waitForFunction(() => /^\d+$/.test(document.querySelector('#notif-n')?.textContent ?? ''));
  await r.p.locator('#notif-botao').waitFor();
  assert.ok((await noSino()).some((x) => x.includes('Tela travada')), 'o card travado está no sino');
  const antes = Number(await r.p.locator('#notif-n').textContent());
  await abrirPassos(r);
  await r.p.locator('#faixa-esteira').getByRole('button', { name: 'Cancelar card', exact: true }).click();
  await r.p.getByRole('button', { name: 'Confirmar: cancelar o card?' }).click();
  // No new focus or hidden tab: only the page's notice.
  await r.p.waitForFunction((n) => (document.querySelector('#notif-n')?.textContent || '0') === String(n - 1), antes, { timeout: 3000 });
  assert.equal((await noSino()).some((x) => x.includes('Tela travada')), false, 'o card cancelado saiu do sino');
  assert.deepEqual(r.erros, []);
});

test('esteira: o que a pessoa já respondeu e marcou sobrevive à atualização do card', sem, async (t) => {
  const estado = { card: CARD({ perguntaAberta: PERGUNTA }, { estado: 'grill', etapa: 'grill' }) };
  const r = await abrir(t, DO_CARD, { preparar: stubEsteira(estado) });
  await r.p.locator('.es-opcao', { hasText: 'Reusar' }).click();
  await r.p.locator('.es-opcao', { hasText: 'Lista' }).click();
  estado.card = CARD({ perguntaAberta: PERGUNTA, etapas: [{ etapa: 'grill', estado: 'feita' }, { etapa: 'pr', estado: 'agora' }] }, { estado: 'grill', etapa: 'grill' });
  await r.p.waitForFunction(() => document.querySelector('#faixa-esteira .ps-trilho [aria-current="step"]')?.textContent.includes('Revisar'));
  assert.equal(await r.p.locator('.es-dita .cv-corpo').innerText(), 'Reusar');
  assert.equal(await r.p.locator('.es-opcao', { hasText: 'Lista' }).getAttribute('aria-pressed'), 'true');
});

test('esteira: o texto da mudança não passa de um card para outro, e voltar ao card rodando não para nada', sem, async (t) => {
  const cards = { [ID(7)]: CARD({}, { estado: 'spec-para-aprovar', etapa: 'aprovacao' }), [ID(8)]: CARD({}, { numero: 8, conversa: ID(8), estado: 'spec-para-aprovar', etapa: 'aprovacao' }) };
  const preparar = async (p) => {
    await p.route('**/api/esteira/**', (rota) => {
      const r = rota.request(), u = new URL(r.url());
      return rota.fulfill({ contentType: 'application/json', body: JSON.stringify(r.method() === 'GET' ? cards[u.searchParams.get('conversa')] : { ok: true }) });
    });
  };
  const r = await abrir(t, DO_CARD, { andamento: ETAPA_RODANDO, preparar });
  await r.p.locator('#cancelar').waitFor({ state: 'visible' });
  await r.p.getByRole('button', { name: 'Pedir mudança' }).click();
  await r.p.locator('.es-mudanca textarea').fill('texto do card 7');
  await r.p.locator('.hist-abrir', { hasText: 'Outro card' }).click();
  await r.p.waitForFunction(() => document.querySelector('#faixa-esteira') && !document.querySelector('#faixa-esteira').hidden && document.querySelector('#esteira-ponta .es-spec'));
  assert.equal(await r.p.locator('#esteira-ponta .es-mudanca').count(), 0);
  await r.p.getByRole('button', { name: 'Pedir mudança' }).click();
  assert.equal(await r.p.locator('.es-mudanca textarea').inputValue(), '');
  // Card 7's stage keeps running in the progress list; coming back, Stop is there and nothing was stopped or cancelled.
  await r.p.locator('.hist-abrir', { hasText: 'Fazer a tela X' }).click();
  await r.p.locator('#cancelar').waitFor({ state: 'visible' });
  await r.p.waitForTimeout(300);
  assert.equal(r.posts.some((x) => x.url === '/api/esteira/cancelar' || x.url === '/api/esteira/parar'), false);
});

// ---- Rename conversation (equal agents): in the sidebar history, in every agent, with inline editing ----
const lapis = (p, titulo) => p.locator('.hist-item', { hasText: titulo }).getByRole('button', { name: `Renomear a conversa ${titulo}` });
test('renomear: o lápis abre o campo no lugar do título; Enter salva no servidor e o próximo salvar mantém o nome', sem, async (t) => {
  const r = await abrir(t, `/conversa?agente=financas&abrir=${ID(3)}`);
  await r.p.locator('.hist-item.atual', { hasText: 'Fechar o mês' }).waitFor();
  await r.p.locator('.hist-item', { hasText: 'Fechar o mês' }).hover();
  await lapis(r.p, 'Fechar o mês').click();
  const campo = r.p.locator('.hist-renomear-campo');
  await campo.waitFor();
  assert.equal(await campo.inputValue(), 'Fechar o mês');
  assert.equal(await campo.evaluate((c) => document.activeElement === c && c.selectionStart === 0 && c.selectionEnd === c.value.length), true, 'o texto vem selecionado');
  await foto(r.p, 'renomear-campo.png');
  await campo.fill('Fechamento de novembro');
  await r.p.keyboard.press('Enter');
  assert.deepEqual((await esperarPost(r, '/api/conversas/renomear')).corpo, { id: ID(3), titulo: 'Fechamento de novembro' });
  await r.p.locator('.hist-titulo', { hasText: 'Fechamento de novembro' }).waitFor();
  assert.equal(await r.p.locator('.hist-renomear-campo').count(), 0);
  assert.equal(await r.p.evaluate(() => document.activeElement?.closest('.hist-item')?.querySelector('.hist-titulo')?.textContent), 'Fechamento de novembro', 'o foco volta para a conversa');
  assert.deepEqual(r.renomeadas, [{ id: ID(3), titulo: 'Fechamento de novembro' }]);
  // Sending a message rewrites the conversation: the title is what the owner gave, not the start of the first question.
  await r.p.locator('#pedido').fill('e o mês que vem?');
  await r.p.locator('#enviar').click();
  for (let i = 0; i < 100 && !r.posts.some((x) => x.url === '/api/conversas/salvar' && x.corpo.id === ID(3)); i++) await r.p.waitForTimeout(50);
  assert.equal(r.posts.filter((x) => x.url === '/api/conversas/salvar' && x.corpo.id === ID(3)).at(-1).corpo.titulo, 'Fechamento de novembro');
  assert.deepEqual(r.erros, []);
});

test('renomear: Esc cancela sem ir ao servidor; vazio só fecha', sem, async (t) => {
  const r = await abrir(t, '/conversa?agente=financas');
  await r.p.locator('.hist-item', { hasText: 'Trocou de motor' }).hover();
  await lapis(r.p, 'Trocou de motor').click();
  await r.p.locator('.hist-renomear-campo').fill('Outro nome');
  await r.p.keyboard.press('Escape');
  await r.p.locator('.hist-renomear-campo').waitFor({ state: 'detached' });
  assert.equal(await r.p.locator('.hist-titulo', { hasText: 'Trocou de motor' }).count(), 1);
  assert.equal(await r.p.locator('.hist-titulo', { hasText: 'Outro nome' }).count(), 0);
  await r.p.locator('.hist-item', { hasText: 'Trocou de motor' }).hover();
  await lapis(r.p, 'Trocou de motor').click();
  await r.p.locator('.hist-renomear-campo').fill('   ');
  await r.p.keyboard.press('Enter');
  await r.p.locator('.hist-renomear-campo').waitFor({ state: 'detached' });
  await r.p.waitForTimeout(300);
  assert.equal(r.posts.some((x) => x.url === '/api/conversas/renomear'), false);
  assert.equal(await r.p.locator('.hist-titulo', { hasText: 'Trocou de motor' }).count(), 1);
  assert.deepEqual(r.erros, []);
});

test('renomear: agente de id inventado e a Revy também; a lista que se repinta no meio não perde o texto', sem, async (t) => {
  const inventada = { id: ID(40), titulo: 'Conversa do inventado', agente: 'zq-inventado-7', mensagens: msg('inventado') };
  const r = await abrir(t, '/conversa?agente=zq-inventado-7', { extras: [inventada], maisAgentes: { 'zq-inventado-7': { personagem: 'financas', instrucoes: '', contas: [], nome: 'Inventado', faz: 'Nada em especial', criadoEm: '2026-12-05T00:00:00Z' } } });
  // A reply arrives mid-edit (the list repaints when the turn ends): the field, text and focus stay.
  let soltar; r.travar(() => new Promise((ok) => { soltar = ok; }));
  await r.p.locator('#pedido').fill('oi');
  await r.p.locator('#enviar').click();
  await r.p.locator('.cv-msg.digitando').waitFor();
  await r.p.locator('.hist-item', { hasText: 'Conversa do inventado' }).hover();
  await lapis(r.p, 'Conversa do inventado').click();
  await r.p.locator('.hist-renomear-campo').fill('Nome nov');
  await r.p.locator('.hist-renomear-campo').evaluate((c) => { c.dataset.antes = '1'; });
  soltar();
  await r.p.locator('#conversa .cv-msg.assistant:not(.digitando)', { hasText: 'feito' }).waitFor();
  await r.p.waitForFunction(() => !document.querySelector('.hist-renomear-campo[data-antes]'));
  assert.equal(await r.p.locator('.hist-renomear-campo').count(), 1, 'a lista repintou com o campo no lugar');
  await r.p.keyboard.type('o');
  assert.equal(await r.p.locator('.hist-renomear-campo').inputValue(), 'Nome novo');
  await r.p.keyboard.press('Enter');
  assert.deepEqual((await esperarPost(r, '/api/conversas/renomear')).corpo, { id: ID(40), titulo: 'Nome novo' });
  const revy = await abrir(t, '/conversa');
  await revy.p.locator('.hist-item', { hasText: 'Conversa da Revy' }).hover();
  await lapis(revy.p, 'Conversa da Revy').click();
  await revy.p.locator('.hist-renomear-campo').fill('Da Revy, renomeada');
  await revy.p.keyboard.press('Enter');
  assert.deepEqual((await esperarPost(revy, '/api/conversas/renomear')).corpo, { id: ID(1), titulo: 'Da Revy, renomeada' });
  assert.deepEqual([...r.erros, ...revy.erros], []);
});

test('renomear: a conversa de card não tem o lápis (o título é o do card), e o servidor recusa com 409', sem, async (t) => {
  const banco = async () => ({ consultar: async (sql, v) => ({ rows: /from esteira_cards where conversa = \$1/.test(sql) && v?.[0] === ID(7) ? [LINHA_DO_CARD] : [] }) });
  const r = await abrir(t, DO_CARD, { banco, preparar: stubEsteira({ card: CARD() }) });
  await r.p.locator('#faixa-esteira').waitFor();
  await r.p.locator('.hist-item', { hasText: 'Fazer a tela X' }).hover();
  assert.equal(await lapis(r.p, 'Fazer a tela X').isVisible(), false);
  assert.equal(await lapis(r.p, 'Outro card').isVisible(), true, 'a outra conversa do agente, que não é card, renomeia');
  const status = await r.p.evaluate(async (id) => {
    const csrf = (await (await fetch('/api/agentes')).json()).csrf;
    const x = await fetch('/api/conversas/renomear', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Painel-CSRF': csrf }, body: JSON.stringify({ id, titulo: 'outro' }) });
    return [x.status, (await x.json()).erro];
  }, ID(7));
  assert.deepEqual(status, [409, 'A conversa de um card leva o título do card.']);
  assert.deepEqual(r.renomeadas, []);
});

test('esteira: o cabeçalho ganha o link Quadro só no agente que tem esteira', sem, async (t) => {
  const com = await abrir(t, '/conversa?agente=desenvolvedor-2');
  assert.equal(await com.p.locator('#cabeca-agente a', { hasText: 'Quadro' }).getAttribute('href'), '/quadro?agente=desenvolvedor-2');
  const sem_ = await abrir(t, '/conversa?agente=desenvolvedor');
  assert.equal(await sem_.p.locator('#cabeca-agente a', { hasText: 'Quadro' }).count(), 0);
  // The model selector is the same in both; with a pipeline, only the models that run the pipeline (without OpenClaw).
  await com.p.locator('#escolher-modelo option[value="claude-code"]').waitFor({ state: 'attached' });
  assert.equal(await com.p.locator('#seletor').isVisible(), true);
  assert.equal(await com.p.locator('#escolher-modelo option[value="opencode-go/deepseek-v4.1-flash"]').count(), 0);
  assert.equal(await sem_.p.locator('#seletor').isVisible(), true);
  assert.equal(await sem_.p.locator('#escolher-modelo option[value="opencode-go/deepseek-v4.1-flash"]').count(), 1);
  const card = await abrir(t, DO_CARD, { preparar: stubEsteira({ card: CARD() }) });
  await card.p.locator('#faixa-esteira').waitFor();
  assert.equal(await card.p.locator('#escolher-modelo').isDisabled(), true);
});

// Final review, I1: with the module off the agent with a pipeline becomes a common Claude agent in the conversation.
test('módulo desenvolvedor desligado: sem Quadro, sem Novo pedido, sem faixa e sem chamada a /api/esteira', sem, async (t) => {
  const r = await abrir(t, '/conversa?agente=desenvolvedor-2', { desenvolvedor: false, preparar: stubEsteira({ card: CARD() }) });
  await r.p.locator('#cabeca-agente').waitFor();
  assert.equal(await r.p.locator('#cabeca-agente a', { hasText: 'Quadro' }).count(), 0);
  assert.match(await r.p.locator('#pedido').getAttribute('placeholder'), /^Mensagem para /);
  const c = await abrir(t, DO_CARD, { desenvolvedor: false, preparar: stubEsteira({ card: CARD() }) });
  await c.p.locator('#cabeca-agente').waitFor();
  await c.p.waitForTimeout(300);
  assert.equal(await c.p.locator('#faixa-esteira').isVisible(), false);
  assert.equal([...r.gets, ...c.gets].some((g) => g.startsWith('/api/esteira')), false);
  assert.deepEqual([...r.erros, ...c.erros], []);
});

// Final review, I2 (page side): the card GET failed (not 404) or has not returned yet: the send does not fall to the common route.
test('esteira: GET do card com erro numa conversa do agente com esteira: enviar mostra o aviso e não usa a rota comum', sem, async (t) => {
  let falhar = true;
  const preparar = async (p) => {
    await p.route('**/api/esteira/**', (rota) => (falhar ? rota.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ erro: 'banco fora' }) })
      : rota.fulfill({ contentType: 'application/json', body: JSON.stringify(rota.request().method() === 'GET' ? CARD() : { ok: true, entregue: true, card: CARD().card }) })));
  };
  const r = await abrir(t, DO_CARD, { preparar });
  await r.p.locator('#cabeca-agente').waitFor();
  for (let i = 0; i < 50 && !r.gets.some((g) => g.startsWith('/api/esteira/card')); i++) await r.p.waitForTimeout(50);
  await r.p.waitForTimeout(200);
  await r.p.locator('#pedido').fill('manda na main');
  await r.p.locator('#enviar').click();
  await r.p.locator('#chat-erro').waitFor({ state: 'visible' });
  assert.match(await r.p.locator('#chat-erro').innerText(), /conferir se esta conversa é de um card/);
  assert.equal(r.posts.some((x) => ['/api/agente/mensagem', '/api/claude-code/mensagem'].includes(x.url)), false);
  // Each attempt with the card in error asks for the card again: with the server back, the next send goes to the card.
  falhar = false;
  await r.p.locator('#enviar').click();
  await r.p.locator('#faixa-esteira').waitFor({ state: 'visible' });
  assert.equal(r.posts.some((x) => ['/api/agente/mensagem', '/api/claude-code/mensagem'].includes(x.url)), false);
  await r.p.locator('#enviar').click();
  for (let i = 0; i < 50 && !r.posts.some((x) => x.url === '/api/esteira/mensagem'); i++) await r.p.waitForTimeout(50);
  assert.deepEqual(r.posts.find((x) => x.url === '/api/esteira/mensagem').corpo, { numero: 7, texto: 'manda na main' });
  assert.equal(r.posts.some((x) => ['/api/agente/mensagem', '/api/claude-code/mensagem'].includes(x.url)), false);
});

const ETAPAS_QA = [{ etapa: 'grill', estado: 'feita' }, { etapa: 'produto', estado: 'feita' }, { etapa: 'aprovacao', estado: 'feita' }, { etapa: 'dev', estado: 'feita' }, { etapa: 'qa', estado: 'agora' }, { etapa: 'review', estado: 'falta' }, { etapa: 'pr', estado: 'falta' }];
const esperarPost = async (r, url) => { for (let i = 0; i < 50 && !r.posts.some((x) => x.url === url); i++) await r.p.waitForTimeout(50); return r.posts.find((x) => x.url === url); };

test('esteira: a faixa mostra QA e Review, o bloco QA tem ✓ e ✗ e o texto do arquivo não vira HTML', sem, async (t) => {
  const criterios = [{ numero: 1, passou: true, titulo: 'Abre a tela', evidencia: 'viu', prints: ['c1.png'] }, { numero: 2, passou: false, titulo: '<img src=x onerror="window.__xss=1">', evidencia: 'erro', prints: [] }];
  const achados = [{ id: 'R1', bloqueante: false, local: 'a.js', texto: 'leve' }, { id: 'R2', bloqueante: true, local: 'b.js', texto: 'grave' }];
  const r = await abrir(t, DO_CARD, { preparar: stubEsteira({ card: CARD({ etapas: ETAPAS_QA, criterios, achados, prints: ['c1.png'], arquivos: { decisoes: '', spec: '', qa: 'x', review: 'y' }, discordancias: [], podeRetomar: false, relatorios: { qa: '2026-12-10T14:00:00Z', review: null } }) }) });
  await r.p.locator('.es-qa').waitFor();
  const etapasNaFaixa = await nomesDoTrilho(r.p);
  assert.deepEqual(etapasNaFaixa.slice(etapasNaFaixa.indexOf('Testar'), etapasNaFaixa.indexOf('Testar') + 2), ['Testar', 'Conferir']);
  assert.equal(await r.p.locator('#faixa-esteira .ps-trilho [aria-current="step"]').innerText(), 'Testar');
  const qa = await r.p.locator('.es-qa').innerText();
  assert.match(qa, /✗\s+Testes: 1 de 2 falhou/); // with failure, the block opens by itself and shows only what failed
  assert.equal(await r.p.locator('.es-qa img').count(), 0);
  assert.equal(await r.p.locator('.es-qa a.es-link-prints').getAttribute('href'), '/card/7/prints');
  assert.equal(await r.p.evaluate(() => window.__xss), undefined);
  assert.match(qa, /<img src=x/);
  const nomes = await r.p.locator('.es-review .es-achado strong').allInnerTexts();
  assert.match(nomes[0], /R2/);
});

// 13 Dec: QA always stayed at the end, and a message sent after it appeared above.
test('esteira: com a PR pronta, a mensagem nova fica embaixo do QA e do Review, que não saem do lugar', sem, async (t) => {
  const criterios = [{ numero: 1, passou: true, titulo: 'Abre a tela', evidencia: 'viu', prints: [] }], achados = [{ id: 'R1', bloqueante: false, local: 'a.js', texto: 'leve' }];
  const card = CARD({ criterios, achados, arquivos: { decisoes: '', spec: '', qa: 'x', review: 'y' }, podeMandarNaMain: true, relatorios: { qa: '2026-12-10T14:00:00Z', review: '2026-12-10T14:05:00Z' } }, { estado: 'pr-pronta', etapa: 'review' });
  const r = await abrir(t, DO_CARD, { largura: 390, altura: 844, preparar: stubEsteira({ card }) });
  await r.p.locator('.es-review').waitFor();
  await r.p.locator('#pedido').fill('arruma e manda'); await r.p.locator('#enviar').click();
  await r.p.locator('#conversa > .es-relatorio.es-review').waitFor();
  const ordem = await r.p.locator('#conversa').evaluate((c) => [...c.querySelectorAll('.cv-msg, .es-qa, .es-review, #esteira-ponta')].map((x) => x.id || (x.matches('.es-qa') ? 'qa' : x.matches('.es-review') ? 'review' : x.matches('.digitando') ? 'pensando' : x.innerText.trim())));
  // The "thinking" goes in with the message, right below it (the agent is going to answer); QA and Review do not go inside it.
  assert.deepEqual(ordem, ['Fazer a tela X', 'qa', 'review', 'arruma e manda', 'pensando', 'esteira-ponta']);
  assert.equal(await r.p.locator('.es-qa').count(), 1);
  await r.p.screenshot({ path: process.env.FOTO_CARD || undefined });
  assert.deepEqual(r.erros, []);
});

test('esteira: card travado com discordância pede a decisão e Descartar achado faz POST em /api/esteira/decidir', sem, async (t) => {
  const discordancias = [{ achado: 'R2', motivo: 'O código já trata isso', local: 'b.js', texto: 'grave' }];
  const r = await abrir(t, DO_CARD, { preparar: stubEsteira({ card: CARD({ discordancias, podeRetomar: false }, { estado: 'travou', motivo: 'O Dev discorda do achado R2. Decida no card.' }) }) });
  await r.p.locator('.es-discorda').waitFor();
  assert.match(await r.p.locator('.es-discorda').innerText(), /O código já trata isso/);
  assert.equal(await r.p.getByRole('button', { name: 'Retomar' }).count(), 0);
  await r.p.locator('.es-discorda input').fill('é verdade');
  await r.p.getByRole('button', { name: 'Descartar achado' }).click();
  const post = await esperarPost(r, '/api/esteira/decidir');
  assert.deepEqual(post.corpo, { numero: 7, achado: 'R2', decisao: 'descartar', texto: 'é verdade' });
});

test('esteira: card travado sem discordância mostra Retomar e faz POST em /api/esteira/retomar', sem, async (t) => {
  const r = await abrir(t, DO_CARD, { preparar: stubEsteira({ card: CARD({ discordancias: [], podeRetomar: true }, { estado: 'travou', motivo: 'cinco voltas' }) }) });
  await r.p.getByRole('button', { name: 'Retomar' }).waitFor();
  assert.equal(await r.p.locator('.es-discorda').count(), 0);
  await r.p.getByRole('button', { name: 'Retomar' }).click();
  const post = await esperarPost(r, '/api/esteira/retomar');
  assert.deepEqual(post.corpo, { numero: 7 });
});


// The undo question (QA wants to undo what the owner asked): the card waits locked by it, and it comes like the other
// card questions, with both options. Final review of 20 Dec: before, only "Stuck", without the buttons.
const PERGUNTA_DESFAZER = { id: 'desfazer-1f2e', perguntas: [{ header: 'Desfazer?', question: 'O conferente quer desfazer o que você pediu, porque o plano antigo dizia outra coisa. O que eu faço?', multiSelect: false, options: [
  { label: 'Manter o que fiz', description: 'Fica o que você pediu; atualizo o plano para contar com isso.' },
  { label: 'Desfazer', description: 'Volto ao plano antigo e desfaço o trabalho.' },
] }] };
const CARD_DESFAZER = () => CARD({ discordancias: [], podeRetomar: true, perguntaAberta: PERGUNTA_DESFAZER, etapas: [{ etapa: 'grill', estado: 'feita' }, { etapa: 'produto', estado: 'feita' }, { etapa: 'aprovacao', estado: 'feita' }, { etapa: 'dev', estado: 'agora' }, { etapa: 'qa', estado: 'falta' }, { etapa: 'pr', estado: 'falta' }] },
  { estado: 'travou', motivo: 'O conferente quer desfazer o que você pediu. Escolha na pergunta: manter ou desfazer.', esperandoVoce: true });

test('esteira: card travado pela pergunta de desfazer mostra as duas opções; escolher uma faz POST em /api/esteira/responder', sem, async (t) => {
  for (const [rotulo, n] of [['Manter o que fiz', 0], ['Desfazer', 1]]) {
    const r = await abrir(t, DO_CARD, { preparar: stubEsteira({ card: CARD_DESFAZER() }) });
    await r.p.locator('#esteira-ponta .es-opcao').first().waitFor();
    assert.deepEqual(await r.p.locator('#esteira-ponta .es-opcao-rotulo').allInnerTexts(), ['Manter o que fiz', 'Desfazer']);
    assert.match(await r.p.locator('#esteira-ponta .es-fala').innerText(), /O conferente quer desfazer o que você pediu/);
    assert.equal(await r.p.locator('#pedido').getAttribute('placeholder'), 'Escolha acima ou escreva sua resposta…');
    // The question is the action: without the "Stuck" line and without Resume (which counts as Undo) in front of it.
    assert.equal(await r.p.locator('#esteira-ponta .es-aviso').count(), 0);
    assert.equal(await r.p.getByRole('button', { name: 'Retomar' }).count(), 0);
    assert.match(await r.p.locator('.ps-abre').getAttribute('aria-label'), /Esperando você$/, 'espera a resposta, não é erro');
    assert.equal(await r.p.locator('#faixa-esteira .ps').evaluate((e) => e.classList.contains('ps-voce')), true);
    await r.p.locator('#esteira-ponta .es-opcao').nth(n).click();
    const post = await esperarPost(r, '/api/esteira/responder');
    assert.deepEqual(post.corpo, { numero: 7, id: 'desfazer-1f2e', respostas: { [PERGUNTA_DESFAZER.perguntas[0].question]: rotulo } });
    assert.deepEqual(r.erros, []);
    await r.ctx.close();
  }
});

test('fotos: a pergunta de desfazer no card travado, 1440 e 390, claro e escuro', { ...sem, timeout: 120_000 }, async (t) => {
  if (!FOTOS) return t.skip('sem AGENTE_FOTOS');
  for (const [largura, altura] of [[1440, 900], [390, 844]]) for (const tema of ['light', 'dark']) {
    const r = await abrir(t, DO_CARD, { largura, altura, preparar: stubEsteira({ card: CARD_DESFAZER() }) });
    if (tema === 'dark') { await r.p.emulateMedia({ colorScheme: 'dark' }); await r.p.evaluate(() => { document.documentElement.dataset.theme = 'dark'; }); }
    await r.p.locator('#esteira-ponta .es-opcao').first().waitFor();
    await r.p.locator('#conversa').evaluate((c) => { c.scrollTop = c.scrollHeight; });
    await r.p.waitForTimeout(400);
    await foto(r.p, `desfazer-${largura}-${tema === 'light' ? 'claro' : 'escuro'}.png`);
    await r.ctx.close();
  }
});

test('esteira: comentário de terceiro na PR aparece como texto, Ignorar faz POST em /api/esteira/comentario e o bloco passa a dizer Ignorado', sem, async (t) => {
  const comentarios = [{ id: 'rc-1', autor: 'fulano', texto: '<img src=x onerror=alert(1)> ajuste isto', url: 'https://github.com/gustavocardoso/app-a/pull/3#rc-1', local: 'a.mjs:9' }];
  const r = await abrir(t, DO_CARD, { preparar: stubEsteira({ card: CARD({ comentarios }, { estado: 'pr-pronta', etapa: 'pr', pr: 'https://github.com/gustavocardoso/app-a/pull/3' }) }) });
  await r.p.locator('.es-comentario').waitFor();
  assert.match(await r.p.locator('.es-comentario').innerText(), /Comentário de fulano[\s\S]*<img src=x onerror=alert\(1\)> ajuste isto/);
  assert.equal(await r.p.locator('.es-comentario img').count(), 0);
  assert.equal(await r.p.getByRole('button', { name: 'Atender' }).count(), 1);
  await r.p.getByRole('button', { name: 'Ignorar' }).click();
  const post = await esperarPost(r, '/api/esteira/comentario');
  assert.deepEqual(post.corpo, { numero: 7, id: 'rc-1', acao: 'ignorar' });
  await r.p.locator('.es-comentario .es-decidido').waitFor();
  assert.match(await r.p.locator('.es-comentario').innerText(), /ignorado/i);
  assert.equal(await r.p.locator('.es-comentario button').count(), 0);
});
// ---- Design: the approval is a speech with the screen link (opened in another tab, opaque origin) and the plan collapsed ----
const DESIGN_TESTE = '<!doctype html><html><head><style>body{margin:0;font:16px system-ui;background:#f6f3ee}h1{margin:24px}</style></head><body><h1>Tela de teste</h1><script>document.body.dataset.rodou = "1"</script></body></html>';
const LINHA_DO_CARD = { numero: 7, agente: 'desenvolvedor-2', pessoa: 'ana', repo: 'gustavocardoso/app-a', projeto: 'app-a', conta: null, titulo: 'Fazer a tela X', pedido: 'x', estado: 'spec-para-aprovar', etapa: 'aprovacao', volta: 0, sem_progresso: 0, conversa: ID(7), atualizado: '2026-12-10T15:00:00Z', limpo_em: null };
// Only the card 7 read has a line; the rest of the dashboard reads empty.
const bancoDoCard = async () => ({ consultar: async (sql, v) => ({ rows: /from esteira_cards where numero = \$1/.test(sql) && Number(v?.[0]) === 7 ? [LINHA_DO_CARD] : [] }) });
const PARA_APROVAR = { estado: 'spec-para-aprovar', etapa: 'aprovacao' };
const ETAPAS_APROVACAO = [['grill', 'feita'], ['produto', 'feita'], ['design', 'feita'], ['aprovacao', 'agora'], ['dev', 'falta'], ['qa', 'falta'], ['review', 'falta'], ['pr', 'falta']].map(([etapa, estado]) => ({ etapa, estado }));
const comTela = (largura = 1440, altura = 900) => ({ largura, altura, banco: bancoDoCard, design: DESIGN_TESTE, preparar: stubEsteira({ card: CARD({ etapas: ETAPAS_APROVACAO, arquivos: { decisoes: '', spec: '# Spec\n\nFazer a tela.', design: true, designVersao: 1 } }, PARA_APROVAR) }) });
const PLANO_LONGO = '# Plano\n\n' + Array.from({ length: 60 }, (_, i) => `Passo ${i + 1}: fazer a parte ${i + 1} da tela.`).join('\n\n');
const comPlanoLongo = (extra = {}) => ({ ...comTela(), preparar: stubEsteira({ card: CARD({ etapas: ETAPAS_APROVACAO, arquivos: { decisoes: '', spec: PLANO_LONGO, design: true, designVersao: 1 } }, PARA_APROVAR) }), ...extra });
const botoesDaFala = (r) => r.p.locator('#esteira-ponta .es-aprovacao .es-decidir > .es-acoes > button');

test('design: com tela, a fala traz a miniatura isolada, o link da tela, o plano recolhido e Aprovar primeiro', sem, async (t) => {
  const r = await abrir(t, DO_CARD, comTela());
  const fala = r.p.locator('#esteira-ponta .es-aprovacao');
  await fala.waitFor();
  assert.match(await fala.innerText(), /A tela está pronta\. Dá uma olhada e me diz se posso fazer\./);
  // The thumbnail is the real screen, shrunk to fit, without focus, click or access to the dashboard.
  const mini = fala.locator('.es-mini iframe');
  assert.deepEqual(await mini.evaluate((x) => [x.getAttribute('sandbox'), x.inert, x.getAttribute('src')]), ['allow-scripts', true, '/api/esteira/design?numero=7&v=1']);
  assert.equal(await r.p.frameLocator('.es-mini iframe').locator('h1').textContent(), 'Tela de teste');
  assert.equal(await r.p.frames().find((f) => /\/api\/esteira\/design/.test(f.url())).evaluate(() => self.origin), 'null');
  const medida = await mini.evaluate((x) => { const a = x.getBoundingClientRect(), b = x.parentElement.getBoundingClientRect(); return [a.width - b.width, a.height - b.height].map(Math.abs); });
  assert.ok(medida.every((d) => d <= 1), `a tela cabe inteira na miniatura: ${medida}`);
  assert.equal(await r.p.locator('#esteira-ponta .es-caixa').count(), 0);
  const link = fala.getByRole('link', { name: /Abrir a tela/ });
  assert.equal(await link.getAttribute('href'), '/api/esteira/design?numero=7&v=1');
  assert.equal(await link.getAttribute('target'), '_blank');
  assert.equal(await link.getAttribute('rel'), 'noopener noreferrer');
  assert.equal(await link.getAttribute('aria-label'), 'Abrir a tela (abre em outra aba)');
  // A click anywhere on the thumbnail is the link's.
  assert.equal(await mini.evaluate((x) => { const b = x.getBoundingClientRect(); return document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)?.classList.contains('es-tela'); }), true);
  assert.deepEqual(await link.evaluate((x) => { const c = getComputedStyle(x); return [c.textDecorationLine, c.display]; }), ['none', 'flex']);
  assert.equal(await r.p.locator('details.es-plano').evaluate((d) => d.open), false);
  assert.equal(await r.p.getByRole('button', { name: 'Pedir mudança' }).count(), 0);
  assert.equal(await r.p.getByRole('button', { name: 'Mudar o spec' }).count(), 0);
  // Row on the left, on the text line: Approve first.
  assert.deepEqual(await botoesDaFala(r).allInnerTexts(), ['Aprovar', 'Mudar a tela']);
  const corpo = await fala.locator('.es-decidir').boundingBox(), aprovar = await r.p.getByRole('button', { name: 'Aprovar', exact: true }).boundingBox();
  assert.ok(Math.abs(aprovar.x - corpo.x) <= 1, 'Aprovar começa na linha do texto');
  assert.equal(await r.p.locator('#esteira-ponta > .es-acoes').count(), 0);
  // "Change the plan" lives inside the plan, after the text.
  await r.p.locator('details.es-plano summary').click();
  const dentro = await r.p.evaluate(() => { const d = document.querySelector('details.es-plano'), spec = d.querySelector('.es-spec'), b = [...d.querySelectorAll('button')].find((x) => x.textContent === 'Mudar o plano'); return Boolean(b) && Boolean(spec.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING); });
  assert.equal(dentro, true);
  assert.deepEqual(r.erros, []);
});

test('design: clicar no link abre a rota numa aba nova de origem opaca: o script roda, mas cookie, API e o painel ficam fora de alcance', sem, async (t) => {
  const r = await abrir(t, DO_CARD, comTela());
  const [aba] = await Promise.all([r.ctx.waitForEvent('page'), r.p.getByRole('link', { name: /Abrir a tela/ }).click()]);
  await aba.waitForLoadState();
  assert.match(aba.url(), /\/api\/esteira\/design\?numero=7&v=1$/);
  assert.equal(await aba.locator('h1').textContent(), 'Tela de teste');
  assert.equal(await aba.evaluate(() => document.body.dataset.rodou), '1');
  assert.equal(await aba.evaluate(() => self.origin), 'null');
  assert.equal(await aba.evaluate(() => window.opener), null);
  assert.equal(await aba.evaluate(() => fetch('/api/estado').then(() => 'resolveu', () => 'rejeitou')), 'rejeitou');
  assert.equal(await aba.evaluate(() => { try { return typeof document.cookie; } catch (e) { return `lançou ${e.name}`; } }), 'lançou SecurityError');
  assert.equal(await aba.evaluate(() => { try { return typeof localStorage; } catch (e) { return `lançou ${e.name}`; } }), 'lançou SecurityError');
});

test('design: versão nova da tela troca o link sem nenhuma pintura no meio, e o plano novo aparece', sem, async (t) => {
  const estado = { card: CARD({ etapas: ETAPAS_APROVACAO, arquivos: { decisoes: '', spec: '# Plano\n\nFazer a tela.', design: true, designVersao: 1 } }, PARA_APROVAR) };
  const r = await abrir(t, DO_CARD, { banco: bancoDoCard, design: DESIGN_TESTE, preparar: stubEsteira(estado) });
  const link = r.p.getByRole('link', { name: /Abrir a tela/ });
  assert.equal(await link.getAttribute('href'), '/api/esteira/design?numero=7&v=1');
  estado.card = CARD({ etapas: ETAPAS_APROVACAO, arquivos: { decisoes: '', spec: '# Plano\n\nFazer a tela, versão 2.', design: true, designVersao: 2 } }, PARA_APROVAR);
  await r.p.waitForFunction(() => /\/api\/esteira\/design\?numero=7&v=2$/.test(document.querySelector('#esteira-ponta .es-tela')?.getAttribute('href') ?? ''), null, { timeout: 10_000 });
  assert.equal(await r.p.locator('#esteira-ponta .es-tela').count(), 1);
  assert.deepEqual(r.erros, []);
});

test('design: o plano abre e fecha por escolha da pessoa, e a escolha sobrevive à repintura do mesmo card', sem, async (t) => {
  const r = await abrir(t, DO_CARD, comPlanoLongo());
  const plano = r.p.locator('details.es-plano');
  await plano.locator('summary').waitFor();
  assert.equal(await plano.evaluate((d) => d.open), false);
  await plano.locator('summary').click();
  assert.equal(await plano.evaluate((d) => d.open), true);
  // Opening plan.md in the strip repaints the whole tip.
  await abrirPassos(r); await r.p.locator('.ps-link', { hasText: 'Ver o plano' }).click();
  await r.p.locator('#esteira-ponta .es-arquivo').waitFor();
  assert.equal(await r.p.locator('details.es-plano').evaluate((d) => d.open), true);
  // Open, the plan has a maximum height and its own scrolling.
  const caixa = await r.p.locator('details.es-plano .es-spec').evaluate((x, u) => ({ h: x.clientHeight, rolagem: x.scrollHeight, max: Math.min(420 * u, innerHeight * 0.5), sobrou: getComputedStyle(x).overflowY }), U);
  assert.ok(caixa.h <= caixa.max + 1 && caixa.rolagem > caixa.h, `altura ${caixa.h}, máximo ${caixa.max}, conteúdo ${caixa.rolagem}`);
  assert.equal(caixa.sobrou, 'auto');
  await r.p.locator('details.es-plano summary').click();
  await abrirPassos(r); await r.p.locator('.ps-link', { hasText: 'Ver o plano' }).click();
  await r.p.locator('#esteira-ponta .es-arquivo').waitFor({ state: 'detached' });
  assert.equal(await r.p.locator('details.es-plano').evaluate((d) => d.open), false);
});

test('design: sem tela, o plano vem aberto, a fala pergunta se pode fazer e a fileira só tem Aprovar e Pedir mudança', sem, async (t) => {
  const r = await abrir(t, DO_CARD, { preparar: stubEsteira({ card: CARD({ arquivos: { decisoes: '', spec: '# Plano', design: false } }, PARA_APROVAR) }) });
  await r.p.locator('.es-spec').waitFor();
  assert.match(await r.p.locator('#esteira-ponta .es-aprovacao').innerText(), /O plano está pronto\. Posso fazer\?/);
  assert.equal(await r.p.locator('details.es-plano').evaluate((d) => d.open), true);
  assert.equal(await r.p.locator('iframe, a.es-tela').count(), 0);
  assert.deepEqual(await botoesDaFala(r).allInnerTexts(), ['Aprovar', 'Pedir mudança']);
  assert.equal(await r.p.getByRole('button', { name: 'Mudar a tela' }).count(), 0);
  assert.equal(await r.p.getByRole('button', { name: 'Mudar o plano' }).count(), 0);
  assert.equal(r.gets.some((g) => g.startsWith('/api/esteira/design')), false);
  await r.p.getByRole('button', { name: 'Pedir mudança' }).click();
  await r.p.locator('.es-mudanca textarea').fill('Tirar o filtro');
  await r.p.getByRole('button', { name: 'Enviar mudança' }).click();
  assert.deepEqual((await esperarPost(r, '/api/esteira/mudar')).corpo, { numero: 7, texto: 'Tirar o filtro' });
});

test('design: Mudar a tela e Mudar o plano abrem o mesmo campo e mandam a etapa; trocar de botão mantém o texto', sem, async (t) => {
  const r = await abrir(t, DO_CARD, comTela());
  await r.p.locator('details.es-plano summary').click();
  await r.p.getByRole('button', { name: 'Mudar a tela' }).click();
  const campo = r.p.locator('.es-mudanca textarea');
  assert.equal(await campo.getAttribute('placeholder'), 'O que mudar na tela?');
  // The field follows the dashboard fields (Manrope, thin border in the line color), not the browser textarea in monospace.
  // Focused: thin border, a soft 3px ring, none of the global 5px ring; the placeholder in the same font as the text.
  const estilo = await campo.evaluate((x) => { const c = getComputedStyle(x); return { foco: document.activeElement === x, fonte: c.fontFamily, dica: getComputedStyle(x, '::placeholder').fontFamily, borda: c.borderTopWidth, contorno: c.outlineStyle, anel: c.boxShadow, raio: c.borderTopLeftRadius }; });
  assert.match(estilo.fonte, /^Manrope/);
  assert.equal(estilo.dica, estilo.fonte);
  assert.deepEqual([estilo.foco, estilo.borda, estilo.contorno], [true, '1px', 'none']);
  assert.ok(Math.abs(parseFloat(estilo.raio) - 10 * U) < 0.1, `raio ${estilo.raio}`);
  assert.match(estilo.anel, /^\S.*0px 0px 0px 3px$/);
  assert.doesNotMatch(estilo.anel, /5px/);
  // The focused composer: the textarea without its own ring, its frame with a light border and the same soft ring.
  await r.p.locator('#pedido').focus();
  const comp = await r.p.evaluate(() => { const t = getComputedStyle(document.getElementById('pedido')), f = getComputedStyle(document.getElementById('chat-form')); return { t: [t.outlineStyle, t.boxShadow], moldura: f.boxShadow }; });
  assert.deepEqual(comp.t, ['none', 'none']);
  assert.match(comp.moldura, /0px 0px 0px 3px$/);
  assert.doesNotMatch(comp.moldura, /5px$/);
  await campo.fill('Botão maior');
  await r.p.getByRole('button', { name: 'Mudar o plano' }).click();
  assert.equal(await r.p.locator('.es-mudanca textarea').count(), 1);
  assert.equal(await campo.getAttribute('placeholder'), 'O que mudar no plano?');
  assert.equal(await campo.inputValue(), 'Botão maior');
  assert.doesNotMatch((await r.p.locator('#esteira-ponta button').allInnerTexts()).join(' '), /spec/i);
  await r.p.getByRole('button', { name: 'Mudar a tela' }).click();
  // Send change also stays on the right, after Close.
  assert.deepEqual(await r.p.locator('.es-mudanca .es-acoes').getByRole('button').allInnerTexts(), ['Fechar', 'Enviar mudança']);
  await r.p.getByRole('button', { name: 'Enviar mudança' }).click();
  assert.deepEqual((await esperarPost(r, '/api/esteira/mudar')).corpo, { numero: 7, texto: 'Botão maior', etapa: 'design' });
  assert.deepEqual(r.erros, []);
});

test('esteira: a tarefa que nasceu no chat não se aprova na conversa dela; o botão abre o plano inteiro no popup, na aba do plano', sem, async (t) => {
  for (const telaPronta of [false, true]) {
    const card = CARD({ etapas: ETAPAS_APROVACAO, arquivos: { decisoes: '', spec: '# Spec\n\nFazer a tela.', ...(telaPronta && { design: true, designVersao: 1 }) }, plano: { versao: 'v1', pedido: { texto: 'O pedido inteiro', de: 'telegram' }, spec: '# Spec', decisoes: '', anexos: [], comentariosNaTela: [], falas: [], voltas: '', instrucoes: '' } }, { ...PARA_APROVAR, noChat: true, agente: 'dev', acao: { tipo: 'aprovar' }, papeis: [] });
    const r = await abrir(t, DO_CARD, { banco: bancoDoCard, design: DESIGN_TESTE, preparar: stubEsteira({ card }) });
    const botoes = botoesDaFala(r); await botoes.first().waitFor();
    assert.deepEqual(await botoes.allTextContents(), ['Ver o plano', telaPronta ? 'Mudar a tela' : 'Pedir mudança']); assert.equal(await r.p.getByRole('button', { name: 'Aprovar', exact: true }).count(), 0);
    await botoes.first().click(); await r.p.locator('dialog.tarefa[open] .ta-cru').first().waitFor();
    assert.equal(await r.p.locator('dialog.tarefa[open] .ta-cru').first().textContent(), 'O pedido inteiro'); assert.equal(await r.p.locator('dialog.tarefa[open]').getByRole('button', { name: 'Aprovar', exact: true }).isEnabled(), true); assert.ok(!r.posts.some((x) => x.url === '/api/esteira/aprovar'));
  }
});

test('design: Mudar o plano manda etapa produto e Aprovar faz o POST do card', sem, async (t) => {
  const r = await abrir(t, DO_CARD, comTela());
  await r.p.locator('details.es-plano summary').click();
  await r.p.getByRole('button', { name: 'Mudar o plano' }).click();
  await r.p.locator('.es-mudanca textarea').fill('Tirar o filtro');
  await r.p.getByRole('button', { name: 'Enviar mudança' }).click();
  assert.deepEqual((await esperarPost(r, '/api/esteira/mudar')).corpo, { numero: 7, texto: 'Tirar o filtro', etapa: 'produto' });
  const r2 = await abrir(t, DO_CARD, comTela());
  await r2.p.getByRole('button', { name: 'Aprovar', exact: true }).click();
  assert.deepEqual((await esperarPost(r2, '/api/esteira/aprovar')).corpo, { numero: 7 });
});

test('design: o texto do campo e o foco sobrevivem à repintura; Fechar devolve o foco ao botão; Cancelar card fica na faixa', sem, async (t) => {
  const r = await abrir(t, DO_CARD, comTela());
  await r.p.getByRole('button', { name: 'Mudar a tela' }).click();
  await r.p.locator('.es-mudanca textarea').fill('Botão maior');
  await abrirPassos(r); await r.p.locator('.ps-link', { hasText: 'Ver o plano' }).click();
  await r.p.locator('#esteira-ponta .es-arquivo').waitFor();
  assert.equal(await r.p.locator('.es-mudanca textarea').inputValue(), 'Botão maior');
  await r.p.getByRole('button', { name: 'Fechar', exact: true }).click();
  assert.equal(await r.p.locator('.es-mudanca').count(), 0);
  assert.equal(await r.p.getByRole('button', { name: 'Mudar a tela' }).getAttribute('aria-expanded'), 'false');
  assert.equal(await r.p.evaluate(() => document.activeElement?.textContent), 'Mudar a tela');
  assert.equal(await r.p.locator('#faixa-esteira').getByRole('button', { name: 'Cancelar card', exact: true }).isVisible(), true);
  assert.equal(r.posts.some((x) => x.url === '/api/esteira/mudar' || x.url === '/api/esteira/cancelar'), false);
});

test('design: no celular a fala cabe sem rolagem lateral, com e sem plano aberto', sem, async (t) => {
  for (const [largura, altura] of [[1440, 900], [390, 844]]) {
    const r = await abrir(t, DO_CARD, comPlanoLongo({ largura, altura }));
    await r.p.locator('#esteira-ponta .es-aprovacao').waitFor();
    for (const aberto of [false, true]) {
      if (aberto) await r.p.locator('details.es-plano summary').click();
      assert.equal(await r.p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${largura} aberto=${aberto}`);
      const caixas = await r.p.locator('#esteira-ponta .es-aprovacao').evaluate((x) => [...x.querySelectorAll('a, button, summary')].map((e) => e.getBoundingClientRect()).map((b) => [b.left, b.right]));
      assert.ok(caixas.every(([l, d]) => l >= 0 && d <= largura), `${largura}: tudo cabe na tela`);
    }
    if (FOTOS) {
      mkdirSync(FOTOS, { recursive: true });
      await r.p.locator('#esteira-ponta .es-aprovacao').evaluate((x) => x.scrollIntoView({ block: 'end' }));
      await foto(r.p, `aprovacao-com-tela-${largura}.png`);
    }
  }
});

test('design: HTML do modelo no plano não vira HTML', sem, async (t) => {
  const r = await abrir(t, DO_CARD, { preparar: stubEsteira({ card: CARD({ arquivos: { decisoes: '', spec: '# Plano\n\n<img src=x onerror="window.__xss=1"> e **forte**', design: false } }, PARA_APROVAR) }) });
  await r.p.locator('.es-spec').waitFor();
  assert.equal(await r.p.locator('.es-spec img').count(), 0);
  assert.equal(await r.p.evaluate(() => window.__xss), undefined);
  assert.match(await r.p.locator('.es-spec').innerText(), /<img src=x/);
});

test('plano do card: lista numerada com linha em branco entre os itens segue 1, 2, 3', sem, async (t) => {
  const spec = '# Plano\n\n## Critérios de aceite\n\n1. O arquivo existe.\n   Como verificar: abrir o repo.\n\n2. O bot lê o arquivo.\n\n3. O teste passa.\n';
  const r = await abrir(t, DO_CARD, { preparar: stubEsteira({ card: CARD({ arquivos: { decisoes: '', spec, design: false } }, PARA_APROVAR) }) });
  await r.p.locator('.es-spec li').first().waitFor();
  const numeros = await r.p.locator('.es-spec').evaluate((x) => [...x.querySelectorAll('ol > li')].map((li) => {
    const ol = li.parentElement, antes = [...ol.children].indexOf(li);
    return li.value || (ol.start || 1) + antes;
  }));
  assert.deepEqual(numeros, [1, 2, 3]);
  assert.equal(await r.p.locator('.es-spec').innerText().then((x) => x.includes('O arquivo existe.')), true);
});

// Claude Code: the hook holds the turn until the "yes". The request arrives through the steps and the card with the buttons goes in live,
// without waiting for the end of the reply. The OpenClaw one (without path) also goes in live and, at the end, moves below the reply.
test('aprovação do Claude Code: o cartão aparece ao vivo no turno e Aceitar decide sem mandar mensagem nova', sem, async (t) => {
  const pedido = (id, extra = {}) => ({ tipo: 'aprovacao', id, titulo: 'Você quer mandar um e-mail para ana@exemplo.com?', onde: 'Gmail', detalhes: [['Assunto', 'Teste']], criado: Date.now(), expira: Date.now() + 30 * 60_000, estado: 'pendente', ...extra });
  const passos = [{ tipo: 'inicio' }, { tipo: 'etapa', etapa: 'dev' }, { tipo: 'passo', fase: 'inicio', id: 'a', rotulo: 'Mandando o e-mail' }, pedido('a1b2c3d4e5f60718', { caminho: 'claude-code' }), pedido('b1b2c3d4e5f60718')];
  const decididas = [];
  const preparar = async (p) => {
    await stubEsteira({ card: CARD(), passos })(p);
    await p.route('**/api/aprovacoes/decidir', (rota) => { const c = rota.request().postDataJSON(); decididas.push(c); rota.fulfill({ contentType: 'application/json', body: JSON.stringify({ aprovacao: { ...pedido(c.id, { caminho: 'claude-code' }), estado: 'aceito', decidido: Date.now() } }) }); });
  };
  const r = await abrir(t, DO_CARD, { andamento: ETAPA_RODANDO, preparar });
  const card = r.p.locator('.cv-msg.digitando .cv-aprov[data-id="a1b2c3d4e5f60718"]');
  await card.waitFor();
  await r.p.locator('.cv-msg.digitando .cv-aprov[data-id="b1b2c3d4e5f60718"]').waitFor();
  assert.equal(await r.p.locator('.cv-msg.digitando .cv-aprov').count(), 2, 'os dois motores entram ao vivo');
  assert.match(await card.locator('.cv-aprov-acao').innerText(), /mandar um e-mail para ana@exemplo\.com/);
  assert.equal(await card.locator('.cv-aprov-selo').textContent(), 'Precisa da sua aprovação');
  await card.locator('.cv-aprov-sim').click();
  for (let i = 0; i < 50 && !decididas.length; i++) await r.p.waitForTimeout(50);
  assert.deepEqual(decididas, [{ id: 'a1b2c3d4e5f60718', decisao: 'aceitar' }]);
  await r.p.waitForFunction(() => document.querySelector('.cv-msg.digitando .cv-aprov-aviso')?.textContent === 'O Claude Code continua.');
  assert.equal(await card.locator('.cv-aprov-sim').isVisible(), false);
  assert.equal(r.posts.some((x) => ['/api/agente/mensagem', '/api/claude-code/mensagem', '/api/esteira/mensagem'].includes(x.url)), false);
  assert.deepEqual(r.erros, []);
});

// F5 with the Claude Code turn stopped on the "yes": the reopened conversation reads the turn from the start (desde=turno) and
// redraws the status and card with Accept; before it read from the end and stayed only with the three dots.
test('F5 no meio do turno: a conversa reaberta mostra o pedido de aprovação que já estava esperando', sem, async (t) => {
  const pedido = { tipo: 'aprovacao', id: 'a1b2c3d4e5f60718', titulo: 'Você quer mandar um e-mail para ana@exemplo.com?', onde: 'Gmail', detalhes: [], criado: Date.now(), expira: Date.now() + 30 * 60_000, estado: 'pendente', caminho: 'claude-code' };
  const pedidos = [];
  const preparar = async (p) => {
    await p.route('**/api/agente/passos**', (rota) => {
      const desde = new URL(rota.request().url()).searchParams.get('desde'); pedidos.push(desde);
      rota.fulfill({ contentType: 'application/json', body: JSON.stringify(desde === 'turno' ? { pos: 10, eventos: [{ tipo: 'inicio' }, { tipo: 'passo', fase: 'inicio', id: 'a', rotulo: 'Mandando o e-mail' }, pedido] } : { pos: 10, eventos: [] }) });
    });
  };
  const r = await abrir(t, `/conversa?agente=financas&abrir=${ID(4)}`, { andamento: [{ conversa: ID(4), texto: 'manda o e-mail', agente: 'financas', desde: T, claudeCode: true }], preparar });
  const card = r.p.locator('.cv-msg.digitando .cv-aprov');
  await card.waitFor();
  assert.equal(await card.getAttribute('data-id'), 'a1b2c3d4e5f60718');
  assert.equal(await card.locator('.cv-aprov-sim').isVisible(), true);
  assert.ok(pedidos.includes('turno'), JSON.stringify(pedidos));
  assert.ok(!pedidos.includes('-1'), 'turno retomado não começa do fim');
});

// Selector only with models (modelos-sem-motor spec, 12 Dec): the same three names in every agent, no engine name,
// and each choice falls on the right engine without the owner seeing.
const NOMES = ['DeepSeek', 'Ember', 'Claude'];
// For the photo, the selector menu open.
const fotoAberta = async (p, nome) => { await abrirSeletor(p); await foto(p, nome); await p.keyboard.press('Escape'); };
const semMotor = (t) => assert.doesNotMatch(t.join(' '), /claude code|openclaw|opencode|terminal/i);

test('modelos: Revy e Desenvolvedor mostram os mesmos três nomes, sem nome de motor', sem, async (t) => {
  const revy = await abrir(t, '/conversa');
  await revy.p.locator('#escolher-modelo option[value="claude-code"]').waitFor({ state: 'attached' });
  const dev = await abrir(t, '/conversa?agente=desenvolvedor-2', { contas: true, preparar: stubEsteira({ card: CARD() }) });
  await dev.p.locator('#escolher-modelo option[value="claude-code-ember"]').waitFor({ state: 'attached' });
  const comum = await abrir(t, '/conversa?agente=financas');
  await comum.p.locator('#escolher-modelo option[value="claude-code"]').waitFor({ state: 'attached' });
  for (const r of [revy, dev, comum]) {
    const nomes = await r.p.locator('#escolher-modelo option').allInnerTexts();
    assert.deepEqual(nomes, NOMES);
    await abrirSeletor(r.p);
    assert.deepEqual((await r.p.locator('#lista-modelos .cv-menu-texto b').allInnerTexts()), NOMES, 'o menu mostra os mesmos nomes');
    semMotor([...nomes, await r.p.locator('#menu-modelo').innerText(), await r.p.locator('#seletor').getAttribute('aria-label')]);
    await r.p.keyboard.press('Escape');
  }
  await fotoAberta(revy.p, 'modelos-revy-1440.png'); await fotoAberta(dev.p, 'modelos-desenvolvedor-1440.png');
});

test('modelos: no agente comum DeepSeek e Ember vão pelo gateway (cada um com o seu modelo) e Claude pelo Claude Code', sem, async (t) => {
  const r = await abrir(t, '/conversa?agente=financas');
  await r.p.locator('#escolher-modelo option[value="claude-code"]').waitFor({ state: 'attached' });
  const enviar = async (texto, n) => { await r.p.locator('#pedido').fill(texto); await r.p.locator('#enviar').click(); await r.p.waitForFunction((k) => document.querySelectorAll('#conversa .cv-msg.assistant').length >= k, n); };
  await enviar('um', 1);
  await escolherNoMenu(r.p, 'modelo', 'opencode-go/muse-ember-1.1');
  assert.deepEqual(await r.p.locator('#escolher-esforco option').allInnerTexts(), ['máximo']);
  await enviar('dois', 2);
  await escolherNoMenu(r.p, 'modelo', 'claude-code');
  await enviar('tres', 3);
  assert.deepEqual(r.posts.filter((x) => /\/mensagem$/.test(x.url)).map((x) => [x.url, x.corpo.modelo]),
    [['/api/agente/mensagem', 'opencode-go/deepseek-v4.1-flash'], ['/api/agente/mensagem', 'opencode-go/muse-ember-1.1'], ['/api/claude-code/mensagem', undefined]]);
  assert.equal(r.envios[1].escolha.modelo, 'opencode-go/muse-ember-1.1');
  assert.equal(r.claude[0].modelo ?? 'claude-code', 'claude-code');
  assert.deepEqual(r.erros, []);
});

test('Claude Code num agente inventado: skill e projeto vão no envio; perto de compactar, nada de contador nem de resumir: a conversa segue a mesma', sem, async (t) => {
  const json = (rota, corpo) => rota.fulfill({ contentType: 'application/json', body: JSON.stringify(corpo) });
  const preparar = async (p) => {
    await p.route('**/api/skills/lista', (rota) => json(rota, { skills: [{ nome: 'anotar', titulo: 'Anotar', descricao: 'Anota o que pedir.' }] }));
    await p.route('**/api/projetos', (rota) => json(rota, { projetos: [{ slug: 'casa-lima', nome: 'Casa Lima', icone: 'C', cor: '#112233' }] }));
    // Context almost full: the conversation compacts itself and the owner sees nothing of it (22 Dec 2026).
    await p.route('**/api/claude-code/mensagem', (rota) => json(rota, { mensagem: 'feito', custo: null, modelo: 'claude-code', uso: { contexto: 190000, janela: 200000, cache: 0.5 }, escolha: { modelo: 'claude-code', esforco: 'high' } }));
  };
  const r = await abrir(t, '/conversa?agente=zq-inventado', { preparar, maisAgentes: { 'zq-inventado': { personagem: 'ideias', instrucoes: '', contas: [], nome: 'Zq', faz: 'Testa', criadoEm: '2026-12-05T00:00:00Z' } } });
  await r.p.locator('#escolher-modelo option[value="claude-code"]').waitFor({ state: 'attached' });
  await escolherNoMenu(r.p, 'modelo', 'claude-code');
  // Project by "+", skill by "/": neither vanishes or locks in Claude Code.
  await r.p.locator('#mais').click();
  assert.equal(await r.p.locator('#escolher-projeto').isDisabled(), false);
  await r.p.locator('#escolher-projeto').click();
  await r.p.locator('#lista-projetos li', { hasText: 'Casa Lima' }).click();
  await r.p.locator('#pedido').fill('/an');
  await r.p.locator('#slash li', { hasText: '/anotar' }).dispatchEvent('mousedown');
  assert.equal(await r.p.locator('#chip-skill').isVisible(), true);
  await r.p.locator('#pedido').fill('quanto falta?');
  await r.p.locator('#enviar').click();
  await r.p.waitForFunction(() => document.querySelectorAll('#conversa .cv-msg.assistant').length >= 1);
  const envio = r.posts.find((x) => x.url === '/api/claude-code/mensagem').corpo;
  assert.deepEqual([envio.agente, envio.skill, envio.chamada, envio.projeto], ['zq-inventado', 'anotar', true, 'casa-lima']);
  await r.p.waitForFunction(() => !document.querySelector('#enviar').hidden && !document.querySelector('.cv-msg.digitando'));
  assert.equal(await r.p.getByText('Resumir e continuar').count(), 0);
  assert.equal(await r.p.locator('#contexto').isVisible(), false, 'sem contador para quem não ligou os detalhes técnicos');
  await r.p.locator('#pedido').fill('segue');
  await r.p.locator('#enviar').click();
  await r.p.waitForFunction(() => document.querySelectorAll('#conversa .cv-msg.assistant').length >= 2);
  const segundo = r.posts.filter((x) => x.url === '/api/claude-code/mensagem')[1].corpo;
  assert.equal(segundo.conversa, envio.conversa, 'a mesma conversa, a mesma sessão');
  // With "Show technical details" on, the counter appears at once; the button, never.
  await r.p.evaluate(async () => (await import('/preferences.mjs')).definirTecnico(true));
  await r.p.locator('#contexto').waitFor({ state: 'visible' });
  assert.equal(await r.p.getByText('Resumir e continuar').count(), 0);
  assert.equal(segundo.projeto, 'casa-lima');
  assert.deepEqual(r.erros, []);
});

test('modelos: conversa gravada como "Claude Code (DeepSeek)" num agente comum reabre como DeepSeek; a gravada no Claude Code, como Claude', sem, async (t) => {
  const r = await abrir(t, `/conversa?abrir=${ID(9)}`);
  await r.p.locator('#cabeca-agente').waitFor();
  assert.equal(await r.p.locator('#escolher-modelo option:checked').innerText(), 'DeepSeek');
  const c = await abrir(t, `/conversa?abrir=${ID(4)}`);
  await c.p.locator('#cabeca-agente').waitFor();
  assert.equal(await c.p.locator('#escolher-modelo option:checked').innerText(), 'Claude');
  assert.deepEqual([...r.erros, ...c.erros], []);
});

test('modelos: o seletor aberto em 390 de largura, Revy e Desenvolvedor', sem, async (t) => {
  for (const [nome, caminho, extra] of [['revy', '/conversa', {}], ['desenvolvedor', '/conversa?agente=desenvolvedor-2', { contas: true, preparar: stubEsteira({ card: CARD() }) }]]) {
    const r = await abrir(t, caminho, { largura: 390, altura: 800, ...extra });
    await r.p.locator('#escolher-modelo option[value="claude-code"]').waitFor({ state: 'attached' });
    await abrirSeletor(r.p);
    const caixa = await r.p.locator('#menu-modelo').boundingBox();
    assert.ok(caixa.x >= 0 && caixa.x + caixa.width <= 390, `${nome}: o menu cabe na tela`);
    await r.p.keyboard.press('Escape');
    assert.equal(await r.p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await fotoAberta(r.p, `modelos-${nome}-390.png`);
  }
});

// ---- 13 Dec: the card conversation order is by time, and the page does not jump while the person types ----
const AGORA = Date.now();
const CRITERIOS_T1 = [{ numero: 1, passou: true, titulo: 'Abre a tela', evidencia: 'viu', prints: [] }];
const ACHADOS_T1 = [{ id: 'R1', bloqueante: false, local: 'a.js', texto: 'leve' }];
const ARQUIVOS_T1 = { decisoes: '', spec: '', qa: 'x', review: 'y' };
const PRONTO = (relatorios, extra = {}) => CARD({ criterios: CRITERIOS_T1, achados: ACHADOS_T1, arquivos: ARQUIVOS_T1, podeMandarNaMain: true, relatorios, ...extra }, { estado: 'pr-pronta', etapa: 'review' });
const falaT = (role, texto, quando) => ({ role, texto, quando });
// The card messages come from the list (`msgs`, which the test changes); the one the person sends goes in with the current time.
const comMensagens = (estado, msgs) => async (p) => {
  await stubEsteira(estado)(p);
  await p.route('**/api/esteira/mensagem', (rota) => { msgs.push(falaT('user', rota.request().postDataJSON().texto, Date.now())); return rota.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, entregue: false, card: estado.card.card }) }); });
  await p.route((u) => new URL(u).pathname === '/api/conversas' && /agente=/.test(u), async (x) => {
    const resposta = await x.fetch(), corpo = await resposta.json();
    for (const c of corpo.conversas) if (c.id === ID(7)) c.mensagens = msgs.map((m) => ({ ...m }));
    await x.fulfill({ response: resposta, json: corpo });
  });
};
const ordemT1 = (p) => p.locator('#conversa').evaluate((c) => [...c.querySelectorAll('.cv-msg:not(.digitando), .es-qa, .es-review')].map((x) => (x.matches('.es-qa') ? 'qa' : x.matches('.es-review') ? 'review' : x.innerText.trim().split('\n')[0]) + (x.closest('#esteira-ponta') ? '(ponta)' : '')));
const noFim = (p) => p.locator('#conversa').evaluate((c) => c.scrollHeight - c.scrollTop - c.clientHeight < 3);
const MENSAGENS_T1 = () => [falaT('user', 'Fazer a tela X', AGORA - 3_000_000), falaT('assistant', 'Plano pronto.', AGORA - 2_900_000)];
const RELATORIOS_ANTIGOS = { qa: new Date(AGORA - 3_100_000).toISOString(), review: new Date(AGORA - 3_050_000).toISOString() };

test('esteira: mensagem nova fica abaixo do QA e do Review sem horário', sem, async (t) => {
  const msgs = MENSAGENS_T1(), estado = { card: PRONTO({ qa: null, review: null }) };
  const r = await abrir(t, DO_CARD, { largura: 390, altura: 844, preparar: comMensagens(estado, msgs) });
  await r.p.locator('.es-review').waitFor();
  await r.p.locator('#pedido').fill('arruma e manda'); await r.p.locator('#enviar').click();
  await r.p.locator('.cv-msg.user', { hasText: 'arruma e manda' }).waitFor();
  assert.deepEqual((await ordemT1(r.p)).at(-1), 'arruma e manda');
  assert.deepEqual(await ordemT1(r.p), ['Fazer a tela X', 'Plano pronto.', 'qa', 'review', 'arruma e manda']);
  await r.p.reload(); await r.p.locator('.es-review').waitFor();
  assert.deepEqual(await ordemT1(r.p), ['Fazer a tela X', 'Plano pronto.', 'qa', 'review', 'arruma e manda']);
  assert.deepEqual(r.erros, []);
});

test('esteira: mensagem que chega sozinha depois do relatório fica abaixo dele, já na primeira pintura', sem, async (t) => {
  const msgs = MENSAGENS_T1(), estado = { card: PRONTO({ qa: new Date(AGORA - 1_000_000).toISOString(), review: new Date(AGORA - 900_000).toISOString() }) };
  const r = await abrir(t, DO_CARD, { largura: 390, altura: 844, preparar: comMensagens(estado, msgs) });
  await r.p.locator('.es-review').waitFor();
  assert.deepEqual(await ordemT1(r.p), ['Fazer a tela X', 'Plano pronto.', 'qa', 'review']);
  msgs.push(falaT('assistant', 'Mexi no botão.', AGORA - 500_000));
  estado.card = PRONTO({ qa: new Date(AGORA - 1_000_000).toISOString(), review: new Date(AGORA - 900_000).toISOString() }, {}); estado.card.card.atualizado = '2026-12-10T15:05:00Z';
  await r.p.locator('.cv-msg', { hasText: 'Mexi no botão.' }).waitFor();
  assert.deepEqual(await ordemT1(r.p), ['Fazer a tela X', 'Plano pronto.', 'qa', 'review', 'Mexi no botão.']);
  assert.deepEqual(r.erros, []);
});

test('esteira: QA que termina depois da mensagem digitada entra no bloco da etapa, embaixo dela, igual ao recarregar', sem, async (t) => {
  const msgs = MENSAGENS_T1(), estado = { card: CARD({ etapas: ETAPAS_QA, criterios: [], achados: [], arquivos: { decisoes: '', spec: '' }, relatorios: { qa: null, review: null } }, { etapa: 'qa' }) };
  const r = await abrir(t, DO_CARD, { largura: 390, altura: 844, andamento: [{ ...ETAPA_RODANDO[0], etapa: 'qa' }], preparar: comMensagens(estado, msgs) });
  await r.p.locator('#pedido').fill('cuidado com o botão'); await r.p.locator('#enviar').click();
  await r.p.locator('.cv-msg.user', { hasText: 'cuidado com o botão' }).waitFor();
  const depois = new Date(Date.now() + 2000).toISOString();
  estado.card = PRONTO({ qa: depois, review: new Date(Date.now() + 3000).toISOString() }); estado.card.card.atualizado = '2026-12-10T15:09:00Z';
  // With the stage block in the conversation, the result goes into it (block v2, 19 Dec): no loose card, and the message stays before.
  const resultado = r.p.locator('.cv-msg.digitando .bt-servidor li', { hasText: 'Conferência: nada grave' });
  await resultado.waitFor({ timeout: 8000 });
  const esperado = ['Fazer a tela X', 'Plano pronto.', 'cuidado com o botão'];
  assert.deepEqual(await ordemT1(r.p), esperado);
  assert.equal(await r.p.locator('.cv-msg.digitando .bt-servidor li', { hasText: 'Testes: 1 de 1 passou' }).count(), 1);
  await r.p.reload(); await resultado.waitFor({ timeout: 8000 });
  assert.deepEqual(await ordemT1(r.p), esperado);
});

test('esteira: QA rodando não põe caixa na conversa', sem, async (t) => {
  const msgs = MENSAGENS_T1(), estado = { card: CARD({ etapas: ETAPAS_QA, criterios: [], achados: [], prints: [], relatorios: { qa: null, review: null } }, { etapa: 'qa' }) };
  const r = await abrir(t, DO_CARD, { largura: 390, altura: 844, andamento: [{ ...ETAPA_RODANDO[0], etapa: 'qa' }], preparar: comMensagens(estado, msgs) });
  await r.p.locator('#faixa-esteira .ps-trilho').waitFor();
  await r.p.waitForTimeout(300);
  assert.equal(await r.p.locator('.es-qa, .es-review').count(), 0);
});

// Many speeches, so the conversation scrolls. `desde` is the time of the first.
const MUITAS = (n, desde) => Array.from({ length: n }, (_, i) => falaT(i % 2 ? 'assistant' : 'user', `Fala ${i + 1}: ${'texto '.repeat(8)}`, desde + i * 1000));

test('esteira: digitando no campo, conteúdo novo não rola a conversa e mostra o botão "Mensagem nova"', { ...sem, timeout: 90_000 }, async (t) => {
  const msgs = MUITAS(24, AGORA - 3_000_000), estado = { card: PRONTO(RELATORIOS_ANTIGOS) };
  const r = await abrir(t, DO_CARD, { largura: 390, altura: 844, preparar: comMensagens(estado, msgs) });
  await r.p.locator('.es-review').waitFor();
  await r.p.setViewportSize({ width: 390, height: 420 });
  await r.p.locator('#conversa').evaluate((c) => { c.scrollTop = c.scrollHeight; });
  await r.p.locator('#pedido').focus(); await r.p.keyboard.type('escrevendo a resposta');
  const antes = await r.p.locator('#conversa').evaluate((c) => Math.round(c.scrollTop));
  for (let i = 0; i < 3; i++) {
    msgs.push(falaT('assistant', `Novidade ${i}: ${'texto '.repeat(12)}`, Date.now()));
    estado.card = PRONTO(RELATORIOS_ANTIGOS); estado.card.card.atualizado = `2026-12-10T15:1${i}:00Z`;
    await r.p.locator('.cv-msg', { hasText: `Novidade ${i}` }).waitFor({ timeout: 8000 });
    assert.equal(await r.p.locator('#conversa').evaluate((c) => Math.round(c.scrollTop)), antes, `leitura ${i}`);
  }
  assert.equal(await r.p.evaluate(() => document.activeElement.id), 'pedido');
  assert.equal(await r.p.locator('#rolar-fim').isVisible(), true);
  assert.match(await r.p.locator('#rolar-fim').innerText(), /Mensagem nova/);
  await r.p.locator('#rolar-fim').click();
  await r.p.waitForFunction(() => { const c = document.getElementById('conversa'); return c.scrollHeight - c.scrollTop - c.clientHeight < 3; });
  assert.deepEqual(r.erros, []);
});

test('esteira: mandar mensagem leva ao fim', sem, async (t) => {
  const msgs = MUITAS(24, AGORA - 3_000_000), estado = { card: PRONTO({ qa: null, review: null }) };
  const r = await abrir(t, DO_CARD, { largura: 390, altura: 844, preparar: comMensagens(estado, msgs) });
  await r.p.locator('.es-review').waitFor();
  await r.p.locator('#conversa').evaluate((c) => { c.scrollTop = 0; });
  await r.p.locator('#pedido').fill('segue'); await r.p.locator('#enviar').click();
  await r.p.locator('.cv-msg.user', { hasText: 'segue' }).waitFor();
  await r.p.waitForFunction(() => { const c = document.getElementById('conversa'); return c.scrollHeight - c.scrollTop - c.clientHeight < 3; });
});

test('esteira: repintar o card não muda a rolagem de quem está lendo no meio', sem, async (t) => {
  const msgs = MUITAS(24, AGORA - 3_000_000), estado = { card: PRONTO({ qa: new Date(AGORA - 3_100_000).toISOString(), review: new Date(AGORA - 3_050_000).toISOString() }) };
  const r = await abrir(t, DO_CARD, { largura: 390, altura: 844, preparar: comMensagens(estado, msgs) });
  await r.p.locator('.es-review').waitFor();
  await r.p.locator('#conversa').evaluate((c) => { c.scrollTop = c.scrollHeight / 2; });
  const marca = () => r.p.evaluate(() => { const c = document.getElementById('conversa'), topo = c.getBoundingClientRect().top; const m = [...c.querySelectorAll('.cv-msg')].find((x) => x.getBoundingClientRect().top > topo + 20); return { texto: m.innerText.slice(0, 12), y: Math.round(m.getBoundingClientRect().top) }; });
  const antes = await marca();
  estado.card = PRONTO({ qa: new Date(AGORA - 3_100_000).toISOString(), review: new Date(AGORA - 3_050_000).toISOString() }, { avisos: [{ texto: 'Aviso novo do card', em: '2026-12-10T15:20:00Z' }] }); estado.card.card.atualizado = '2026-12-10T15:20:00Z';
  await r.p.locator('.es-avisos').waitFor({ timeout: 8000 });
  const depois = await marca();
  assert.equal(depois.texto, antes.texto);
  assert.ok(Math.abs(depois.y - antes.y) <= 1, `${antes.y} -> ${depois.y}`);
});

// ---- QA and Review collapsed into one line (13 Dec) ----
const CRITS = (n, falham = []) => Array.from({ length: n }, (_, i) => ({ numero: i + 1, passou: !falham.includes(i + 1), titulo: `O botão ${i + 1} responde ao toque`, evidencia: 'Abri a 390px e toquei no botão.', prints: [`c${i + 1}.png`] }));
const DOZE_PRINTS = Array.from({ length: 12 }, (_, i) => `c${i + 1}.png`);
const RODADA = (qa, rodadaQa = 1) => ({ qa: new Date(AGORA - 3_000_000 + rodadaQa * 1000).toISOString(), review: new Date(AGORA - 2_900_000).toISOString(), rodadaQa, rodadaReview: 1, ...qa });
const comQa = (criterios, rodadaQa = 1, extra = {}) => PRONTO(RODADA({}, rodadaQa), { criterios, prints: DOZE_PRINTS, ...extra });
const QA_ABERTO = (p) => p.locator('.es-qa details').evaluate((d) => d.open);
const tique = (estado, card) => { estado.card = card; estado.card.card.atualizado = new Date().toISOString(); };

test('esteira: QA com 12 prints ocupa uma linha, com o link dos prints ao lado', sem, async (t) => {
  const estado = { card: comQa(CRITS(16)) };
  const r = await abrir(t, DO_CARD, { largura: 390, altura: 844, preparar: comMensagens(estado, MENSAGENS_T1()) });
  await r.p.locator('.es-qa').waitFor();
  const caixa = await r.p.locator('.es-qa').boundingBox();
  assert.ok(caixa.height <= 56, `altura ${caixa.height}`);
  assert.equal(await QA_ABERTO(r.p), false);
  assert.match(await r.p.locator('.es-qa summary').innerText(), /Testes: 16 de 16 passaram/);
  assert.equal(await r.p.locator('.es-qa img').count(), 0);
  const resumo = await r.p.locator('.es-qa summary').boundingBox(), link = r.p.locator('.es-qa a.es-link-prints');
  assert.ok(resumo.height >= 44);
  assert.equal(await link.innerText(), 'Ver prints (12)');
  assert.ok((await link.boundingBox()).height >= 44);
  assert.equal(await link.getAttribute('href'), '/card/7/prints');
  assert.equal(await r.p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await foto(r.p, 'qa-recolhido-390.png');
  assert.deepEqual(r.erros, []);
});

test('esteira: o bloco que a pessoa abriu continua aberto, na mesma posição, depois de três leituras', { ...sem, timeout: 90_000 }, async (t) => {
  const msgs = MUITAS(14, AGORA - 3_000_000), estado = { card: comQa(CRITS(4)) };
  const r = await abrir(t, DO_CARD, { largura: 390, altura: 844, preparar: comMensagens(estado, msgs) });
  await r.p.locator('.es-qa summary').click();
  assert.equal(await QA_ABERTO(r.p), true);
  const y = () => r.p.locator('.es-qa summary').evaluate((e) => Math.round(e.getBoundingClientRect().top));
  const antes = await y();
  for (let i = 0; i < 3; i++) {
    tique(estado, comQa(CRITS(4), 1, { avisos: [{ texto: `aviso ${i}`, em: new Date().toISOString() }] }));
    await r.p.locator('.es-avisos li', { hasText: `aviso ${i}` }).waitFor({ timeout: 8000 });
    assert.equal(await QA_ABERTO(r.p), true, `leitura ${i}`);
    assert.ok(Math.abs((await y()) - antes) <= 1, `leitura ${i}`);
  }
});

test('esteira: o que a pessoa fechou fica fechado; a rodada nova com falha abre sozinha; "Ver todos" mostra o resto', { ...sem, timeout: 90_000 }, async (t) => {
  const estado = { card: comQa(CRITS(16, [4, 9]), 1) };
  const r = await abrir(t, DO_CARD, { largura: 390, altura: 844, preparar: comMensagens(estado, MENSAGENS_T1()) });
  await r.p.locator('.es-qa').waitFor();
  assert.equal(await QA_ABERTO(r.p), true);
  assert.equal(await r.p.locator('.es-qa .es-criterio').count(), 2);
  await foto(r.p, 'qa-falha-aberto-390.png');
  await r.p.locator('.es-qa .es-ver-todos').click();
  assert.equal(await r.p.locator('.es-qa .es-criterio').count(), 16);
  assert.equal(await QA_ABERTO(r.p), true);
  await r.p.locator('.es-qa summary').click();
  assert.equal(await QA_ABERTO(r.p), false);
  tique(estado, comQa(CRITS(16, [4, 9]), 1, { avisos: [{ texto: 'outra leitura', em: new Date().toISOString() }] }));
  await r.p.locator('.es-avisos li', { hasText: 'outra leitura' }).waitFor({ timeout: 8000 });
  assert.equal(await QA_ABERTO(r.p), false, 'mesma rodada: continua fechado');
  tique(estado, comQa(CRITS(16, [2]), 2, { avisos: [{ texto: 'rodada dois', em: new Date().toISOString() }] }));
  await r.p.locator('.es-avisos li', { hasText: 'rodada dois' }).waitFor({ timeout: 8000 });
  assert.equal(await QA_ABERTO(r.p), true, 'rodada 2 com falha abre sozinha');
  assert.match(await r.p.locator('.es-qa summary').innerText(), /Testes: 1 de 16 falhou/);
});

test('esteira: sem rolagem lateral em 390px, com QA e Review abertos e fechados, e o texto de HTML não vira elemento', sem, async (t) => {
  const achados = [{ id: 'R1', bloqueante: true, local: 'site/public/um/caminho/muito/comprido/de/arquivo/que/nao/quebra.js:123', texto: '<img src=x onerror="window.__xss=1"> ' + 'palavra '.repeat(30) }];
  const estado = { card: comQa(CRITS(16, [3]), 1, { achados }) };
  const r = await abrir(t, DO_CARD, { largura: 390, altura: 844, preparar: comMensagens(estado, MENSAGENS_T1()) });
  await r.p.locator('.es-review').waitFor();
  const cabe = () => r.p.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.es-recolhe')].every((e) => e.getBoundingClientRect().right <= innerWidth + 0.5));
  assert.equal(await cabe(), true); // open (they have failures)
  for (const d of await r.p.locator('.es-recolhe summary').all()) await d.click();
  assert.equal(await cabe(), true); // fechados
  for (const d of await r.p.locator('.es-recolhe summary').all()) await d.click();
  assert.equal(await cabe(), true);
  assert.equal(await r.p.evaluate(() => window.__xss), undefined);
  assert.equal(await r.p.locator('.es-review img').count(), 0);
  await foto(r.p, 'qa-review-abertos-390.png');
});

// ---- Server progress and phase lines (13 Dec) ----
const iso = (ms) => new Date(ms).toISOString();
const LINHA = (id, texto, ms, link) => ({ id, texto, quando: iso(ms), ...(link && { link }) });
const comAndamento = (andamento, fase, extra = {}) => { const c = PRONTO({ qa: null, review: null }, { andamento, ...(fase !== undefined && { fase }), ...extra }); return c; };
const ordemLinhas = (p) => p.locator('#conversa').evaluate((c) => [...c.querySelectorAll(':scope > .cv-msg:not(.digitando), :scope > .es-andamento')].map((x) => x.matches('.es-andamento') ? `> ${x.querySelector('.es-linha-texto').innerText}` : x.innerText.trim().split('\n')[0]));

test('andamento: as linhas ficam na hora delas entre as mensagens, sem balão (linha do trabalho), com a hora na dica e o link', sem, async (t) => {
  const msgs = [falaT('user', 'Fazer a tela X', AGORA - 3_000_000), falaT('assistant', 'Plano pronto.', AGORA - 2_900_000), falaT('user', 'Pode mandar', AGORA - 1_000_000)];
  const estado = { card: comAndamento([
    LINHA('a', 'Rodando os testes do que mudou.', AGORA - 2_800_000), LINHA('b', 'Testes passaram.', AGORA - 2_700_000),
    LINHA('c', 'Pronto para você ver.', AGORA - 500_000, { texto: 'Ver a PR', url: 'https://github.com/a/b/pull/3' }), LINHA('d', 'Está no ar.', AGORA - 400_000),
    LINHA('e', 'Link ruim.', AGORA - 300_000, 'https://evil.com/x'),
  ]) };
  const r = await abrir(t, DO_CARD, { largura: 390, altura: 844, preparar: comMensagens(estado, msgs) });
  await r.p.locator('.es-andamento').first().waitFor();
  assert.deepEqual(await ordemLinhas(r.p), ['Fazer a tela X', 'Plano pronto.', '> Rodando os testes do que mudou.', '> Testes passaram.', 'Pode mandar', '> Pronto para você ver.', '> Está no ar.', '> Link ruim.']);
  const linha = r.p.locator('.es-andamento', { hasText: 'Pronto para você ver.' });
  assert.match(await linha.getAttribute('title'), /^\d{2}:\d{2}$/);
  assert.equal(await linha.locator('a').getAttribute('href'), 'https://github.com/a/b/pull/3');
  assert.equal(await linha.locator('a').innerText(), 'Ver a PR');
  assert.equal(await r.p.locator('.es-andamento', { hasText: 'Link ruim.' }).locator('a').count(), 0);
  const estilo = await linha.evaluate((e) => { const s = getComputedStyle(e); return { fundo: s.backgroundColor, borda: s.borderTopWidth, fonte: parseFloat(s.fontSize) }; });
  assert.equal(estilo.fundo, 'rgba(0, 0, 0, 0)', 'sem balão: a fala de andamento é uma linha do trabalho (bloco de trabalho, 19 dez 2026)');
  assert.equal(estilo.borda, '0px');
  assert.ok(estilo.fonte <= 14 * U + 0.01, `fonte ${estilo.fonte}`);
  const noAr = r.p.locator('.es-andamento.no-ar');
  assert.equal(await noAr.count(), 1);
  assert.equal(await noAr.locator('.es-linha-sinal svg').count(), 1, 'o check do que deu certo');
  assert.equal(await r.p.locator('.es-andamento.certo', { hasText: 'Testes passaram.' }).count(), 1);
  assert.match(await noAr.locator('.es-linha-sinal').evaluate((e) => getComputedStyle(e).color), /^rgb/);
  assert.equal(await r.p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await r.p.reload(); await r.p.locator('.es-andamento').first().waitFor();
  assert.equal((await ordemLinhas(r.p)).length, 8);
  assert.deepEqual(r.erros, []);
});

test('andamento: mais de 4 linhas seguidas recolhem as antigas em "Ver mais N"; abrir sobrevive às leituras e a nova linha entra', { ...sem, timeout: 90_000 }, async (t) => {
  const msgs = [falaT('user', 'Fazer a tela X', AGORA - 3_000_000)];
  const dez = Array.from({ length: 10 }, (_, i) => LINHA(`l${i}`, `Passo ${i + 1} do servidor.`, AGORA - 2_000_000 + i * 1000));
  const estado = { card: comAndamento(dez) };
  const r = await abrir(t, DO_CARD, { largura: 390, altura: 844, preparar: comMensagens(estado, msgs) });
  await r.p.locator('.es-andamento-mais').waitFor();
  const visiveis = () => r.p.locator('.es-andamento:not(.es-andamento-mais):visible').count();
  assert.equal(await visiveis(), 4);
  assert.equal((await r.p.locator('.es-andamento-mais').innerText()).trim(), 'Ver mais 6');
  assert.equal(await r.p.locator('.es-andamento-mais').evaluate((b) => b.getBoundingClientRect().height >= 44 || b.offsetParent !== null), true);
  assert.equal(await r.p.locator('.es-andamento:visible', { hasText: 'Passo 7 do servidor.' }).count(), 1);
  assert.equal(await r.p.locator('.es-andamento:visible', { hasText: 'Passo 6 do servidor.' }).count(), 0);
  await foto(r.p, 'andamento-grupo-recolhido-390.png');
  await r.p.locator('.es-andamento-mais').click();
  assert.equal(await visiveis(), 10);
  assert.equal(await r.p.locator('.es-andamento-mais').getAttribute('aria-expanded'), 'true');
  tique(estado, comAndamento([...dez, LINHA('l10', 'Passo 11 do servidor.', AGORA - 1_000_000)]));
  await r.p.locator('.es-andamento', { hasText: 'Passo 11 do servidor.' }).waitFor({ timeout: 8000 });
  assert.equal(await visiveis(), 11, 'aberto continua aberto');
  await r.p.locator('.es-andamento-mais').click();
  assert.equal(await visiveis(), 4);
  tique(estado, comAndamento([...dez, LINHA('l10', 'Passo 11 do servidor.', AGORA - 1_000_000), LINHA('l11', 'Passo 12 do servidor.', AGORA - 900_000)]));
  await r.p.locator('.es-andamento', { hasText: 'Passo 12 do servidor.' }).waitFor({ timeout: 8000 });
  assert.equal(await visiveis(), 4, 'fechado continua fechado');
  assert.equal((await r.p.locator('.es-andamento-mais').innerText()).trim(), 'Ver mais 8');
  // A midway message splits the group in two.
  assert.deepEqual(r.erros, []);
});

test('andamento: repintar não refaz a animação das linhas que já estavam, nem mexe na rolagem de quem lê no meio', { ...sem, timeout: 90_000 }, async (t) => {
  const msgs = MUITAS(24, AGORA - 3_000_000);
  const base = [LINHA('a', 'Rodando os testes do que mudou.', AGORA - 2_990_000), LINHA('b', 'Testes passaram.', AGORA - 2_980_000)];
  const estado = { card: comAndamento(base) };
  const r = await abrir(t, DO_CARD, { largura: 390, altura: 844, preparar: comMensagens(estado, msgs) });
  await r.p.locator('.es-andamento').first().waitFor();
  assert.equal(await r.p.locator('.es-andamento.nova').count(), 0, 'o que já existia ao abrir não anima');
  await r.p.locator('#conversa').evaluate((c) => { c.scrollTop = c.scrollHeight / 2; });
  const y = () => r.p.evaluate(() => { const c = document.getElementById('conversa'), topo = c.getBoundingClientRect().top; const m = [...c.querySelectorAll('.cv-msg')].find((x) => x.getBoundingClientRect().top > topo + 20); return { texto: m.innerText.slice(0, 12), y: Math.round(m.getBoundingClientRect().top) }; });
  const antes = await y();
  tique(estado, comAndamento([...base, LINHA('c', 'Pronto para você ver.', AGORA - 2_970_000)]));
  await r.p.locator('.es-andamento', { hasText: 'Pronto para você ver.' }).waitFor({ timeout: 8000 });
  assert.equal(await r.p.locator('.es-andamento.nova').count(), 1);
  assert.equal(await r.p.locator('.es-andamento.nova').innerText().then((x) => /Pronto/.test(x)), true);
  tique(estado, comAndamento([...base, LINHA('c', 'Pronto para você ver.', AGORA - 2_970_000)], undefined, { avisos: [{ texto: 'aviso', em: iso(Date.now()) }] }));
  await r.p.locator('.es-avisos').waitFor({ timeout: 8000 });
  assert.equal(await r.p.locator('.es-andamento.nova').count(), 0, 'a segunda repintura não anima de novo');
  const depois = await y();
  assert.equal(depois.texto, antes.texto);
  assert.ok(Math.abs(depois.y - antes.y) <= 1, `${antes.y} -> ${depois.y}`);
});

const FASE_VIVA = 'Rodando os testes'; // the phase text on the server (ops/pipeline/voice.mjs), with `desde` in ms
test('fase: o cartão ao vivo mostra o texto e o tempo correndo; a linha igual à fase só aparece quando a fase acaba, sem pisca nem pulo', { ...sem, timeout: 90_000 }, async (t) => {
  const msgs = MUITAS(24, AGORA - 3_000_000);
  const FASE = 'Rodando os testes do que mudou.';
  const linhas = [LINHA('x', 'Entrou na main.', AGORA - 2_990_000), LINHA('f', FASE, Date.now() - 62_000)];
  const estado = { card: comAndamento(linhas, { nome: 'testes', texto: FASE_VIVA, desde: Date.now() - 62_000 }) };
  const r = await abrir(t, DO_CARD, { largura: 390, altura: 844, preparar: comMensagens(estado, msgs) });
  await r.p.locator('#esteira-ponta .cv-cartao.fase').waitFor();
  const cartao = r.p.locator('#esteira-ponta .cv-cartao.fase');
  assert.match(await cartao.innerText(), new RegExp(FASE_VIVA));
  assert.match(await cartao.locator('.cv-cartao-tempo').innerText(), /^1 min$/);
  assert.equal(await r.p.locator('.es-andamento', { hasText: FASE }).count(), 0, 'a linha da fase viva não aparece');
  assert.equal(await r.p.locator('.es-andamento', { hasText: 'Entrou na main.' }).count(), 1);
  assert.equal(await r.p.getByText(FASE_VIVA).count(), 1, 'a mesma frase uma vez só na tela');
  assert.equal(await cartao.evaluate((e) => getComputedStyle(e.closest('.es-fala')).animationName), 'none', 'o cartão da fase não entra animado');
  await foto(r.p, 'fase-viva-390.png');
  // Time runs without repainting the card.
  await r.p.waitForFunction(() => /^\d+ s$|^\d+ min$/.test(document.querySelector('#esteira-ponta .cv-cartao.fase .cv-cartao-tempo').textContent));
  // Scrolling: at the end, stays at the end; in the middle, does not move.
  await r.p.locator('#conversa').evaluate((c) => { c.scrollTop = c.scrollHeight; });
  tique(estado, comAndamento([...linhas, LINHA('y', 'Entrou outra mudança.', Date.now() - 30_000)], { nome: 'testes', texto: FASE_VIVA, desde: Date.now() - 64_000 }));
  await r.p.locator('.es-andamento', { hasText: 'Entrou outra mudança.' }).waitFor({ timeout: 8000 });
  assert.equal(await noFim(r.p), true, 'quem estava no fim continua no fim');
  await r.p.locator('#conversa').evaluate((c) => { c.scrollTop = c.scrollHeight / 2; });
  const topo = () => r.p.evaluate(() => { const c = document.getElementById('conversa'), t = c.getBoundingClientRect().top; const m = [...c.querySelectorAll('.cv-msg')].find((x) => x.getBoundingClientRect().top > t + 20); return Math.round(m.getBoundingClientRect().top); });
  const antes = await topo();
  tique(estado, comAndamento(linhas, { nome: 'testes', texto: FASE_VIVA, desde: Date.now() - 65_000 }, { avisos: [{ texto: 'outra leitura', em: iso(Date.now()) }] }));
  await r.p.locator('.es-avisos li', { hasText: 'outra leitura' }).waitFor({ timeout: 8000 });
  assert.equal(await r.p.locator('#esteira-ponta .cv-cartao.fase').count(), 1);
  assert.ok(Math.abs((await topo()) - antes) <= 1);
  // The phase ends: the card leaves and the line goes in.
  tique(estado, comAndamento(linhas, null));
  await r.p.locator('.es-andamento', { hasText: FASE }).waitFor({ timeout: 8000 });
  assert.equal(await r.p.locator('.cv-cartao.fase').count(), 0);
  assert.equal(await r.p.getByText(FASE_VIVA).count(), 1);
  assert.ok(Math.abs((await topo()) - antes) <= 1);
  assert.deepEqual(r.erros, []);
});

test('fase: sem etapa viva e sem fase, nada novo; servidor antigo (sem os campos) fica como hoje; conversa sem card não muda', sem, async (t) => {
  const estado = { card: CARD({}, { estado: 'pr-pronta', etapa: 'review' }) };
  const r = await abrir(t, DO_CARD, { largura: 390, altura: 844, preparar: comMensagens(estado, MENSAGENS_T1()) });
  await r.p.locator('#faixa-esteira .ps-trilho').waitFor(); await r.p.waitForTimeout(300);
  assert.equal(await r.p.locator('.es-andamento, .cv-cartao.fase').count(), 0);
  const comum = await abrir(t, `/conversa?agente=desenvolvedor-2&abrir=${ID(8)}`, { largura: 390, altura: 844 });
  await comum.p.locator('.cv-msg').first().waitFor();
  assert.equal(await comum.p.locator('.es-andamento, .cv-cartao.fase').count(), 0);
});

test('fase: com a etapa do agente rodando o cartão dela basta: nenhum cartão de fase', sem, async (t) => {
  const FASE = 'Rodando os testes do que mudou.';
  const estado = { card: comAndamento([LINHA('f', FASE, Date.now() - 10_000)], { nome: 'testes', texto: FASE_VIVA, desde: Date.now() - 10_000 }), passos: [{ tipo: 'inicio' }, { tipo: 'etapa', etapa: 'dev' }, { tipo: 'passo', fase: 'inicio', id: 'a', rotulo: 'Rodando um comando' }] };
  const r = await abrir(t, DO_CARD, { largura: 390, altura: 844, andamento: ETAPA_RODANDO, preparar: comMensagens(estado, MENSAGENS_T1()) });
  await r.p.locator('.cv-msg.digitando .cv-cartao').waitFor();
  await r.p.waitForTimeout(300);
  assert.equal(await r.p.locator('.cv-cartao.fase').count(), 0);
});

// The captures of the whole conversation: from the request to "It is live.", light and dark, 390 and 1280 (AGENTE_FOTOS).
test('capturas: conversa inteira de um card, e com a fase viva', { ...sem, timeout: 120_000 }, async (t) => {
  if (!FOTOS) return t.skip('sem AGENTE_FOTOS');
  const m = (min) => AGORA - 3_000_000 + min * 60_000;
  const msgs = [falaT('user', 'Quero um botão de exportar na lista de clientes.', m(0)), falaT('assistant', 'Entendi. Vou fazer o botão e a exportação em CSV.', m(1)), falaT('assistant', 'O botão está na lista e exporta o que está filtrado.', m(14)), falaT('user', 'Pode mandar para a main.', m(30))];
  const andamento = [
    LINHA('1', 'Rodando os testes do que mudou.', m(15)), LINHA('2', 'Um teste falhou. Voltei para arrumar.', m(16)), LINHA('3', 'Rodando os testes do que mudou.', m(18)), LINHA('4', 'Testes passaram.', m(19)),
    LINHA('5', 'Testando como um usuário.', m(20)), LINHA('6', 'Revisando o código.', m(24)), LINHA('7', 'Pronto para você ver.', m(26), { texto: 'Ver a PR', url: 'https://github.com/a/b/pull/3' }),
    LINHA('8', 'Entrou na main. Sobe às 14:10.', m(31)), LINHA('9', 'Subindo agora.', m(35)), LINHA('10', 'Está no ar.', m(36)),
  ];
  for (const [largura, altura] of [[390, 1500], [1280, 1000]]) for (const tema of ['light', 'dark']) {
    const estado = { card: comAndamento(andamento, null, { podeMandarNaMain: false, relatorios: { qa: iso(m(21)), review: iso(m(25)) } }) };
    const r = await abrir(t, DO_CARD, { largura, altura, preparar: comMensagens(estado, msgs) });
    if (tema === 'dark') { await r.p.emulateMedia({ colorScheme: 'dark' }); await r.p.evaluate(() => { document.documentElement.dataset.theme = 'dark'; }); }
    await r.p.locator('.es-andamento.no-ar').waitFor();
    await r.p.locator('#conversa').evaluate((c) => { c.scrollTop = c.scrollHeight; });
    await r.p.waitForTimeout(150);
    await foto(r.p, `conversa-completa-${largura}-${tema}.png`);
    if (tema === 'light') {
      const f = { nome: 'checagem', texto: 'Rodando os testes do que mudou.', desde: iso(Date.now() - 95_000) };
      tique(estado, comAndamento([...andamento.slice(0, 6), LINHA('f', f.texto, Date.now() - 95_000)], f, { podeMandarNaMain: false, relatorios: { qa: iso(m(21)), review: iso(m(25)) } }));
      await r.p.locator('.cv-cartao.fase').waitFor({ timeout: 8000 });
      await r.p.locator('#conversa').evaluate((c) => { c.scrollTop = c.scrollHeight; });
      await r.p.waitForTimeout(150);
      await foto(r.p, `fase-viva-${largura}-${tema}.png`);
    }
    await r.ctx.close();
  }
});

test('fase: da etapa viva para a fase e de volta, só um cartão por vez, sem a linha repetida e sem sair do fim', { ...sem, timeout: 90_000 }, async (t) => {
  const FASE = 'Rodando os testes do que mudou.', desde = Date.now() - 20_000;
  const passos = [{ tipo: 'inicio' }, { tipo: 'etapa', etapa: 'dev' }, { tipo: 'passo', fase: 'inicio', id: 'a', rotulo: 'Rodando um comando' }];
  const viva = [{ ...ETAPA_RODANDO[0], desde: Date.now() }], andamento = [...viva];
  const estado = { card: comAndamento([LINHA('f', FASE, desde)], { nome: 'testes', texto: FASE_VIVA, desde }), passos };
  estado.card.card.estado = 'fazendo'; // a stopped card does not look for a new stage
  estado.card.podeMandarNaMain = false;
  const r = await abrir(t, DO_CARD, { largura: 390, altura: 844, andamento, preparar: comMensagens(estado, MUITAS(24, AGORA - 3_000_000)) });
  await r.p.locator('.cv-msg.digitando .cv-cartao').waitFor();
  assert.equal(await r.p.locator('.cv-cartao.fase').count(), 0);
  await r.p.locator('#conversa').evaluate((c) => { c.scrollTop = c.scrollHeight; });
  andamento.length = 0; // the stage ended; the server keeps working on the phase
  await r.p.locator('.cv-cartao.fase').waitFor({ timeout: 20_000 });
  assert.equal(await r.p.locator('.cv-msg.digitando').count(), 0);
  assert.equal(await r.p.getByText(FASE_VIVA).count(), 1);
  assert.equal(await noFim(r.p), true);
  tique(estado, comAndamento([LINHA('f', FASE, desde)], null)); estado.card.card.estado = 'fazendo'; estado.card.podeMandarNaMain = false; // the phase ended
  andamento.push(...viva); // another stage starts
  await r.p.locator('.cv-msg.digitando .cv-cartao').waitFor({ timeout: 20_000 });
  assert.equal(await r.p.locator('.cv-cartao.fase').count(), 0);
  assert.equal(await r.p.getByText(FASE_VIVA).count(), 1, 'a linha igual à fase fica de fora enquanto a fase vale, e depois entra uma vez só');
  assert.equal(await r.p.locator('.cv-cartao').count(), 1);
  assert.deepEqual(r.erros, []);
});

// ---- Card level and the spend line ----
const COM_NIVEL = (nivel = 'normal', pode = true, extra = {}, card = {}) => CARD({ nivel, podeTrocarNivel: pode, ...extra }, card);
const GASTO = { ms: 24 * 60_000, entrada: 100_000, cacheLido: 2_500_000, cacheEscrito: 400_000, saida: 100_000 };
const CARD_PRONTO = { estado: 'pr-pronta', etapa: 'pr' };
const ETAPAS_PRONTO = ['grill', 'produto', 'aprovacao', 'dev', 'qa', 'review', 'pr'].map((etapa) => ({ etapa, estado: 'feita' }));
// POST /api/esteira/nivel: `resposta` decides (or holds) the reply; requests stay in `pedidos`.
const comNivel = (estado, { resposta } = {}) => async (p) => {
  await stubEsteira(estado)(p);
  estado.pedidos = [];
  await p.route('**/api/esteira/nivel', async (rota) => {
    estado.pedidos.push(rota.request().postDataJSON());
    const r = (await resposta?.(estado)) ?? { status: 200, json: { ok: true } };
    if (r.status === 200) estado.card = { ...estado.card, nivel: estado.pedidos.at(-1).nivel };
    return rota.fulfill({ status: r.status, contentType: 'application/json', body: JSON.stringify(r.json) });
  });
};
const faixaNivel = (r) => r.p.locator('#faixa-esteira .es-nivel');

test('nível: sem os campos (servidor antigo) ou com valor desconhecido, a faixa e o card ficam como eram', sem, async (t) => {
  for (const card of [CARD(), COM_NIVEL('turbo')]) {
    const r = await abrir(t, DO_CARD, { preparar: stubEsteira({ card }) });
    await r.p.locator('#faixa-esteira .ps-trilho').waitFor();
    assert.equal(await r.p.locator('.es-nivel, .es-nivel-opcoes, .es-gasto').count(), 0);
  }
  const concluido = await abrir(t, DO_CARD, { preparar: stubEsteira({ card: CARD({ etapas: ETAPAS_PRONTO, gasto: GASTO }, CARD_PRONTO) }) }); // spend without level: the line counts
  await concluido.p.locator('.es-gasto').waitFor();
});

test('nível: o botão "Normal" com seta cabe na faixa de 390 sem rolar e sem aumentar a faixa; sem podeTrocarNivel só o nome', sem, async (t) => {
  const r = await abrir(t, DO_CARD, { largura: 390, altura: 844, preparar: comNivel({ card: COM_NIVEL('normal', true) }) });
  await faixaNivel(r).waitFor();
  assert.equal((await faixaNivel(r).innerText()).replace(/\s+/g, ' '), 'Normal', 'um botão só: o nome com a seta, sem "Trocar"');
  const barra = await r.p.locator('#faixa-esteira').boundingBox(), trocar = await r.p.locator('.es-nivel-trocar').boundingBox();
  assert.ok(trocar.x >= 0 && trocar.x + trocar.width <= 390, 'Trocar à vista sem rolar');
  assert.ok(trocar.height >= 44 && trocar.width >= 44, `alvo de 44 px (${trocar.width}x${trocar.height})`);
  assert.ok(barra.height < 60, `a faixa continua numa fileira (${barra.height})`);
  assert.equal(await r.p.locator('#faixa-esteira').evaluate((e) => e.scrollLeft), 0);
  assert.equal(await r.p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  await foto(r.p, 'nivel-390-claro-fechado.png');
  const fixo = await abrir(t, DO_CARD, { largura: 390, altura: 844, preparar: comNivel({ card: COM_NIVEL('cuidadosa', false) }) });
  await abrirPassos(fixo);
  await faixaNivel(fixo).waitFor();
  assert.equal((await faixaNivel(fixo).innerText()).replace(/\s+/g, ' ').trim(), 'Nível: Cuidadosa', 'fixo: a linha dentro da lista, não na faixa');
  assert.equal(await fixo.p.locator('.es-nivel-trocar').count(), 0);
  assert.deepEqual([r.erros, fixo.erros], [[], []]);
});

test('nível: abre as três opções com a frase de cada uma, a atual marcada; setas andam, Esc fecha e o foco volta ao botão', sem, async (t) => {
  const r = await abrir(t, DO_CARD, { preparar: comNivel({ card: COM_NIVEL('normal', true) }) });
  const trocar = r.p.locator('.es-nivel-trocar');
  await trocar.waitFor();
  assert.equal(await r.p.locator('.es-nivel-opcoes').count(), 0);
  await trocar.click();
  const ops = r.p.locator('.es-nivel-opcao');
  assert.equal(await ops.count(), 3);
  assert.equal(await trocar.getAttribute('aria-expanded'), 'true');
  assert.deepEqual(await ops.evaluateAll((l) => l.map((b) => b.getAttribute('aria-checked'))), ['false', 'true', 'false']);
  assert.match(await ops.nth(0).innerText(), /Rápida\s+Faço e reviso\./);
  assert.match(await ops.nth(2).innerText(), /Cuidadosa\s+Faço, testo tudo e reviso com atenção à segurança\./);
  assert.equal(await ops.evaluateAll((l) => l.every((b) => b.getBoundingClientRect().height >= 44)), true);
  assert.equal(await r.p.evaluate(() => document.activeElement.dataset.nivel), 'normal', 'o foco entra na opção atual');
  await r.p.keyboard.press('ArrowDown');
  assert.equal(await r.p.evaluate(() => document.activeElement.dataset.nivel), 'cuidadosa');
  await r.p.keyboard.press('ArrowDown');
  assert.equal(await r.p.evaluate(() => document.activeElement.dataset.nivel), 'rapida', 'dá a volta');
  await r.p.keyboard.press('ArrowUp');
  assert.equal(await r.p.evaluate(() => document.activeElement.dataset.nivel), 'cuidadosa');
  await foto(r.p, 'nivel-1280-claro-aberto.png');
  await r.p.keyboard.press('Escape');
  assert.equal(await r.p.locator('.es-nivel-opcoes').count(), 0);
  assert.equal(await r.p.evaluate(() => document.activeElement.className), 'es-nivel-trocar');
  assert.equal(await trocar.getAttribute('aria-expanded'), 'false');
  assert.deepEqual(r.erros, []);
});

test('nível: repintar o card a cada 3 s não fecha as opções, não tira o foco e não troca os elementos', sem, async (t) => {
  const estado = { card: COM_NIVEL('normal', true) };
  const r = await abrir(t, DO_CARD, { preparar: comNivel(estado) });
  await r.p.locator('.es-nivel-trocar').click();
  await r.p.keyboard.press('ArrowDown');
  await r.p.evaluate(() => { document.querySelector('.es-nivel-opcoes').dataset.marca = 'a'; document.querySelector('.es-nivel-nome').dataset.marca = 'a'; });
  const antes = r.gets.filter((g) => g.startsWith('/api/esteira/card')).length;
  tique(estado, estado.card);
  await r.p.waitForFunction(([n]) => performance.getEntriesByType('resource').filter((e) => e.name.includes('/api/esteira/card')).length >= n, [antes + 2], { timeout: 20_000 });
  assert.equal(await r.p.locator('.es-nivel-opcao').count(), 3, 'segue aberto');
  assert.equal(await r.p.evaluate(() => document.activeElement.dataset.nivel), 'cuidadosa', 'o foco ficou onde estava');
  assert.equal(await r.p.locator('.es-nivel-opcoes[data-marca], .es-nivel-nome[data-marca]').count(), 2, 'nada foi refeito sem mudança');
  assert.deepEqual(r.erros, []);
});

test('nível: escolher manda uma vez só, trava os botões enquanto manda, fecha e volta o foco ao botão', sem, async (t) => {
  const estado = { card: COM_NIVEL('normal', true) };
  let soltar; const segurar = new Promise((ok) => { soltar = ok; });
  const r = await abrir(t, DO_CARD, { preparar: comNivel(estado, { resposta: async () => { await segurar; return { status: 200, json: { ok: true } }; } }) });
  await r.p.locator('.es-nivel-trocar').click();
  const rapida = r.p.locator('.es-nivel-opcao[data-nivel="rapida"]');
  await rapida.dblclick();
  await r.p.waitForFunction(() => [...document.querySelectorAll('.es-nivel-opcao')].every((b) => b.disabled));
  assert.equal(await r.p.locator('.es-nivel-trocar').isDisabled(), true);
  soltar();
  await r.p.locator('.es-nivel-opcoes').waitFor({ state: 'detached' });
  assert.deepEqual(estado.pedidos, [{ numero: 7, nivel: 'rapida' }]);
  assert.equal(await r.posts.filter((p) => p.url === '/api/esteira/nivel').length, 1);
  await r.p.waitForFunction(() => document.querySelector('.es-nivel-nome')?.textContent === 'Rápida');
  assert.equal(await r.p.evaluate(() => document.activeElement.className), 'es-nivel-trocar');
  assert.equal(await r.p.locator('.es-nivel-trocar').isDisabled(), false);
  assert.deepEqual(r.erros, []);
});

test('nível: escolher o que já está só fecha, sem pedir ao servidor', sem, async (t) => {
  const estado = { card: COM_NIVEL('normal', true) };
  const r = await abrir(t, DO_CARD, { preparar: comNivel(estado) });
  await r.p.locator('.es-nivel-trocar').click();
  await r.p.locator('.es-nivel-opcao[data-nivel="normal"]').click();
  await r.p.locator('.es-nivel-opcoes').waitFor({ state: 'detached' });
  assert.deepEqual(estado.pedidos, []);
});

test('nível: a recusa do servidor aparece onde os outros erros da conversa aparecem, e o nível não muda', sem, async (t) => {
  const estado = { card: COM_NIVEL('cuidadosa', true) };
  const r = await abrir(t, DO_CARD, { preparar: comNivel(estado, { resposta: () => ({ status: 409, json: { erro: 'Este card mexe em login: fica cuidadosa.' } }) }) });
  await r.p.locator('.es-nivel-trocar').click();
  await r.p.locator('.es-nivel-opcao[data-nivel="rapida"]').click();
  await r.p.locator('#chat-erro:not([hidden])').waitFor();
  assert.equal(await r.p.locator('#chat-erro').textContent(), 'Este card mexe em login: fica cuidadosa.');
  assert.equal(await r.p.locator('.es-nivel-nome').textContent(), 'Cuidadosa');
  assert.equal(await r.p.locator('.es-nivel-opcao').first().isDisabled(), false);
});

test('gasto: card pronto ou concluído com dado ganha a linha apagada; sem dado, em andamento ou travado, nada', sem, async (t) => {
  const LINHA = 'Levou 24 min de trabalho.'; // without technical details there is no token on screen (the technical mode: pipeline-conversation.test.mjs)
  for (const [card, extra, esperado] of [
    [CARD_PRONTO, { etapas: ETAPAS_PRONTO, gasto: GASTO }, LINHA],
    [{ estado: 'feito', etapa: 'pr' }, { etapas: ETAPAS_PRONTO, gasto: GASTO }, LINHA],
    [CARD_PRONTO, { etapas: ETAPAS_PRONTO, gasto: null }, null],
    [CARD_PRONTO, { etapas: ETAPAS_PRONTO }, null],
    [{ estado: 'fazendo' }, { gasto: GASTO }, null],
    [{ estado: 'travou', motivo: 'x' }, { gasto: GASTO }, null],
  ]) {
    const r = await abrir(t, DO_CARD, { largura: 390, altura: 844, preparar: stubEsteira({ card: COM_NIVEL('normal', false, extra, card) }) });
    await r.p.locator('#faixa-esteira .ps-trilho').waitFor();
    await r.p.waitForTimeout(150);
    assert.deepEqual(await r.p.locator('.es-gasto').allInnerTexts(), esperado ? [esperado] : [], `${card.estado} ${esperado}`);
    if (esperado) {
      const g = r.p.locator('.es-gasto');
      assert.ok(await g.evaluate((e, u) => parseFloat(getComputedStyle(e).fontSize) <= 12.5 * u + 0.01, U));
      assert.equal(await r.p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
      if (card.estado === 'feito') await foto(r.p, 'gasto-390-claro-concluido.png');
    }
    assert.deepEqual(r.erros, []);
  }
});

// ---- Steps: the card conversation trail ----
const ETAPAS_MS = [{ etapa: 'grill', estado: 'feita', ms: 180_000 }, { etapa: 'produto', estado: 'feita', ms: 360_000 }, { etapa: 'aprovacao', estado: 'feita' }, { etapa: 'dev', estado: 'agora', ms: 38 * 60_000 }, { etapa: 'qa', estado: 'falta' }, { etapa: 'review', estado: 'falta' }, { etapa: 'pr', estado: 'falta' }];
const PR_URL = 'https://github.com/gustavocardoso/app-a/pull/3';

test('passos: tocar no trilho abre a lista com o tempo, os links e "Em <lugar>"; Esc fecha e devolve o foco; o nível e a lista não ficam abertos juntos', sem, async (t) => {
  const r = await abrir(t, DO_CARD, { preparar: comNivel({ card: COM_NIVEL('normal', true, { etapas: ETAPAS_MS }) }) });
  const abre = r.p.locator('#faixa-esteira .ps-abre');
  await abre.waitFor();
  assert.equal(await abre.getAttribute('aria-expanded'), 'false');
  assert.match(await abre.getAttribute('aria-label'), /^Passos, 4 de 7: Fazer\. Trabalhando$/);
  await abre.click();
  assert.equal(await abre.getAttribute('aria-expanded'), 'true');
  assert.deepEqual(await r.p.locator('.ps-item .ps-tempo').allInnerTexts(), ['3 min', '6 min', '38 min']);
  assert.deepEqual(await r.p.locator('.ps-link').allInnerTexts(), ['Ver as decisões', 'Ver o plano']);
  assert.equal(await r.p.locator('.ps-item.agora .ps-sit').innerText(), 'Trabalhando');
  assert.equal(await r.p.locator('.ps-onde').innerText(), 'Em App a');
  assert.equal(await r.p.locator('.ps button button, button button').count(), 0);
  await r.p.locator('.ps-link', { hasText: 'Ver as decisões' }).focus();
  await r.p.keyboard.press('Escape');
  assert.equal(await abre.getAttribute('aria-expanded'), 'false');
  assert.equal(await r.p.evaluate(() => document.activeElement.className), 'ps-abre', 'o foco volta ao trilho');
  // The level opens the options and closes the list; the list closes the level.
  await abre.click();
  await r.p.locator('.es-nivel-trocar').click();
  assert.equal(await abre.getAttribute('aria-expanded'), 'false');
  assert.equal(await r.p.locator('.es-nivel-opcao').count(), 3);
  await abre.click();
  assert.equal(await r.p.locator('.es-nivel-opcao').count(), 0);
  assert.equal(await r.p.locator('.es-nivel-trocar').getAttribute('aria-expanded'), 'false');
  assert.equal(await abre.getAttribute('aria-expanded'), 'true');
  assert.deepEqual(r.erros, []);
});

test('passos: a leitura de 3 s não fecha a lista, não tira o foco, não reinicia o ponto e não muda a altura da faixa fechada', sem, async (t) => {
  const estado = { card: COM_NIVEL('normal', true, { etapas: ETAPAS_MS }) };
  const r = await abrir(t, DO_CARD, { preparar: comNivel(estado) });
  const altura = async () => (await r.p.locator('#faixa-esteira').boundingBox()).height;
  await r.p.locator('#faixa-esteira .ps-abre').waitFor();
  const fechada = await altura();
  await r.p.evaluate(() => { document.querySelector('.ps-passo.agora').dataset.marca = 'a'; });
  const antes = r.gets.filter((g) => g.startsWith('/api/esteira/card')).length;
  tique(estado, estado.card);
  await r.p.waitForFunction(([n]) => performance.getEntriesByType('resource').filter((e) => e.name.includes('/api/esteira/card')).length >= n, [antes + 2], { timeout: 20_000 });
  assert.equal(await altura(), fechada);
  assert.equal(await r.p.locator('.ps-passo[data-marca]').count(), 1, 'o trilho não foi refeito sem mudança');
  await r.p.locator('#faixa-esteira .ps-abre').click();
  await r.p.locator('.ps-link', { hasText: 'Ver o plano' }).focus();
  const antes2 = r.gets.filter((g) => g.startsWith('/api/esteira/card')).length;
  estado.card = COM_NIVEL('normal', true, { etapas: ETAPAS_MS.map((e) => (e.etapa === 'dev' ? { ...e, ms: 39 * 60_000 } : e)) }, { atualizado: '2026-12-10T15:09:00Z' });
  await r.p.waitForFunction(([n]) => performance.getEntriesByType('resource').filter((e) => e.name.includes('/api/esteira/card')).length >= n, [antes2 + 2], { timeout: 20_000 });
  await r.p.locator('.ps-tempo', { hasText: '39 min' }).waitFor();
  assert.equal(await r.p.locator('#faixa-esteira .ps-abre').getAttribute('aria-expanded'), 'true', 'a lista continua aberta');
  assert.equal(await r.p.evaluate(() => document.activeElement.dataset.link), 'spec', 'o foco ficou no mesmo link');
  assert.equal(await r.p.locator('.ps-passo[data-marca]').count(), 1, 'o ponto que respira não foi refeito');
  assert.deepEqual(r.erros, []);
});

test('passos: em 390 só o passo atual leva nome, com 7 passos, o nível e o link das mudanças, sem rolar e sem cortar nem sobrepor', sem, async (t) => {
  for (const largura of [390]) {
    const r = await abrir(t, DO_CARD, { largura, altura: 800, preparar: stubEsteira({ card: COM_NIVEL('normal', true, { etapas: ETAPAS_MS }, { pr: PR_URL, estado: 'fazendo' }) }) });
    await r.p.locator('#faixa-esteira .ps-abre').waitFor();
    assert.deepEqual(await r.p.locator('#faixa-esteira .ps-passo .ps-txt').evaluateAll((l) => l.filter((e) => e.getBoundingClientRect().width > 0).map((e) => e.textContent)), ['Fazer'], `${largura}`);
    const caixa = (s) => r.p.locator(s).boundingBox();
    const [faixa, atual, nivel, link, abre] = await Promise.all([caixa('#faixa-esteira'), caixa('.ps-passo.agora'), caixa('.es-nivel-trocar'), caixa('.es-link-pr'), caixa('.ps-abre')]);
    for (const [nome, c] of [['atual', atual], ['nível', nivel], ['link', link]]) assert.ok(c.x >= faixa.x && c.x + c.width <= faixa.x + faixa.width + 0.5, `${nome} dentro da faixa em ${largura}`);
    assert.ok(atual.x + atual.width <= abre.x + abre.width + 0.5, 'o passo atual não é cortado');
    const sobrepoe = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
    assert.equal(sobrepoe(nivel, link), false);
    assert.equal(sobrepoe(nivel, atual) || sobrepoe(link, atual), false);
    assert.ok(nivel.height >= 44 && link.height >= 44 && abre.height >= 44, 'alvos de 44 px');
    assert.equal(await r.p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    assert.equal(await r.p.locator('#faixa-esteira').evaluate((e) => e.scrollLeft), 0);
    assert.equal(await r.p.locator('.es-link-pr').getAttribute('href'), PR_URL);
    assert.equal(await r.p.locator('.es-link-pr').getAttribute('aria-label'), 'Ver as mudanças');
    assert.equal(await r.p.getByRole('link', { name: 'Ver as mudanças' }).count(), 1, 'o nome acessível é o longo');
    assert.deepEqual(r.erros, []);
  }
});

test('passos: a situação vem do card, em texto e na classe; movimento reduzido para a respiração', sem, async (t) => {
  const casos = [
    [{ estado: 'fazendo' }, {}, 'trabalhando', 'Trabalhando'],
    [{ estado: 'spec-para-aprovar', esperandoVoce: true }, {}, 'voce', 'Esperando você'],
    [{ estado: 'grill', esperandoVoce: true }, { perguntaAberta: PERGUNTA_DO_REPO }, 'voce', 'Esperando você'],
    [{ estado: 'pr-pronta', etapa: 'pr' }, { etapas: ETAPAS_PRONTO.map((e, i, l) => (i === l.length - 1 ? { ...e, estado: 'agora' } : e)) }, 'voce', 'Esperando você'],
    [{ estado: 'travou', motivo: 'x' }, {}, 'travou', 'Travou'],
    [{ estado: 'feito', etapa: 'pr' }, { etapas: ETAPAS_PRONTO }, 'pronto', 'Pronto'],
    [{ estado: 'cancelado' }, {}, 'neutra', 'Cancelado'],
    [{ estado: 'na-fila' }, {}, 'neutra', 'Na fila'],
  ];
  for (const [card, extra, classe, rotulo] of casos) {
    const r = await abrir(t, DO_CARD, { preparar: stubEsteira({ card: COM_NIVEL('normal', false, extra, card) }) });
    await r.p.locator('#faixa-esteira .ps-abre').waitFor();
    assert.equal(await r.p.locator('#faixa-esteira .ps').evaluate((e, c) => e.classList.contains(`ps-${c}`), classe), true, card.estado);
    assert.match(await r.p.locator('.ps-abre').getAttribute('aria-label'), new RegExp(`${rotulo}$`), card.estado);
    assert.equal(await r.p.locator('.ps-abre .ps-sit, .ps-abre .ps-fim').count(), classe === 'trabalhando' ? 0 : 1, 'texto no trilho, a cor não vai sozinha');
    // The test context asks for reduced motion: not even the working one breathes.
    if (classe !== 'pronto') assert.equal(await r.p.locator('.ps-passo.agora .ps-bola').first().evaluate((e) => getComputedStyle(e, '::after').animationName), 'none');
    if (classe === 'pronto') assert.equal(await r.p.locator('.ps-passo.feita').count(), 7, 'tudo verde');
    assert.deepEqual(r.erros, []);
  }
});

test('passos: a faixa fechada tem uma linha só de 44 px em 360, 390 e 1280; nível fixo vai para a lista e o link fica à vista', sem, async (t) => {
  for (const [largura, estadoCard, extra] of [[360, { pr: PR_URL, estado: 'pr-pronta', etapa: 'pr' }, { etapas: ETAPAS_PRONTO.map((e, i, l) => (i === l.length - 1 ? { ...e, estado: 'agora' } : e)) }], [390, { pr: PR_URL, estado: 'feito', etapa: 'pr' }, { etapas: ETAPAS_PRONTO }], [1280, { pr: PR_URL, estado: 'travou', motivo: 'x' }, {}], [360, { pr: PR_URL, estado: 'fazendo' }, { etapas: ETAPAS_MS }]]) {
    const r = await abrir(t, DO_CARD, { largura, altura: 800, preparar: stubEsteira({ card: COM_NIVEL('normal', false, extra, estadoCard) }) });
    await r.p.locator('#faixa-esteira .ps-abre').waitFor();
    const nome = `${largura} ${estadoCard.estado}`;
    assert.equal((await r.p.locator('#faixa-esteira .ps-linha').boundingBox()).height, 44, nome);
    assert.equal(await r.p.locator('.ps-linha .es-nivel').count(), 0, 'o nível fixo não fica na linha');
    const link = await r.p.locator('.es-link-pr').boundingBox(), faixa = await r.p.locator('#faixa-esteira').boundingBox();
    assert.ok(link.x + link.width <= faixa.x + faixa.width && link.height >= 44, nome);
    const vistos = await r.p.locator('.ps-trilho > *').evaluateAll((l) => l.map((e) => { const c = e.getBoundingClientRect(), pai = e.parentElement.getBoundingClientRect(); return { dentro: c.right <= pai.right + 0.5 && c.left >= pai.left - 0.5, traco: e.classList.contains('ps-traco') ? Math.round(c.width * 10) / 10 : null }; }));
    assert.ok(vistos.every((v) => v.dentro), `nada cortado ${nome}`);
    const tracos = vistos.filter((v) => v.traco !== null).map((v) => v.traco);
    assert.ok(tracos.every((w) => Math.abs(w - tracos[0]) <= 0.5), `traços iguais ${nome}: ${tracos}`);
    await abrirPassos(r);
    assert.equal((await r.p.locator('.ps-lista-extra .es-nivel').innerText()).replace(/\s+/g, ' '), 'Nível: Normal');
    assert.deepEqual(r.erros, []);
  }
  // Switchable level without PR, at 360: 7 steps and the level button on the same line.
  const n360 = await abrir(t, DO_CARD, { largura: 360, altura: 800, preparar: stubEsteira({ card: COM_NIVEL('normal', true, { etapas: ETAPAS_MS }) }) });
  await n360.p.locator('.es-nivel-trocar').waitFor();
  assert.equal((await n360.p.locator('#faixa-esteira .ps-linha').boundingBox()).height, 44);
  const nb = await n360.p.locator('.es-nivel-trocar').boundingBox(), ab = await n360.p.locator('.ps-abre').boundingBox();
  assert.ok(nb.x >= ab.x + ab.width - 0.5 && nb.x + nb.width <= 360, 'o nível não cobre o trilho');
  // Switchable level and link together: the link becomes only the icon, with accessible name, and the line stays one.
  const j = await abrir(t, DO_CARD, { largura: 390, altura: 800, preparar: stubEsteira({ card: COM_NIVEL('normal', true, { etapas: ETAPAS_MS }, { pr: PR_URL }) }) });
  await j.p.locator('.es-link-pr').waitFor();
  assert.equal((await j.p.locator('#faixa-esteira .ps-linha').boundingBox()).height, 44);
  assert.equal(await j.p.getByRole('link', { name: 'Ver as mudanças' }).count(), 1);
  assert.equal(await j.p.locator('.es-link-pr .es-link-svg').isVisible(), true);
  assert.equal(await j.p.locator('.es-link-pr .es-link-longo').isVisible(), false);
});

// ---- answering by option: nothing blinks, vanishes or changes place ----
// Writes, on each frame, the visible speeches (U: owner's, A: agent's, D: typing, E: wait), the distance from the end and the speeches that
// were visible in the previous frame, were remade and ran the entry animation again (`pisca`).
const GRAVAR_FALAS = () => {
  const c = document.getElementById('conversa');
  window.__q = []; window.__pisca = []; window.__parar = false;
  const vis = (e) => e.getClientRects().length > 0 && !e.closest('[hidden]');
  const chave = (e) => `${e.matches('.es-espera') ? 'E' : e.matches('.digitando') ? 'D' : e.matches('.cv-msg.user, .es-dita') ? 'U' : 'A'}:${(e.querySelector('.cv-corpo p') ?? e.querySelector('.cv-corpo') ?? e).textContent.trim().slice(0, 30)}`;
  let antes = new Set(), nos = new Set(), ultimo = '';
  const passo = () => {
    const falas = [...c.querySelectorAll('.cv-msg, .es-fala, .es-dita, .es-espera')].filter(vis), chaves = falas.map(chave);
    // A new node with the speech of a node of the previous frame, entering again: it was remade in view.
    for (const [i, e] of falas.entries()) if (antes.has(chaves[i]) && !nos.has(e) && e.getAnimations().some((a) => a.animationName === 'entra' && a.playState === 'running')) window.__pisca.push(chaves[i]);
    antes = new Set(chaves); nos = new Set(falas);
    const f = { falas: chaves, fim: Math.round(c.scrollHeight - c.scrollTop - c.clientHeight) }, k = JSON.stringify(f);
    if (k !== ultimo) { window.__q.push(f); ultimo = k; }
  };
  // The photo comes from what will be painted: after all requestAnimationFrame of the frame (the screen also scrolls in one of them, like
  // mostrarPergunta) and layout. ResizeObserver runs at this point; the probe changes width each frame for it to fire.
  const sonda = document.createElement('div'); sonda.style.cssText = 'position:fixed;top:0;left:0;height:1px;pointer-events:none'; document.body.append(sonda);
  new ResizeObserver(() => passo()).observe(sonda);
  let largura = 1;
  const quadro = () => { if (window.__parar) return; largura = 3 - largura; sonda.style.width = `${largura}px`; requestAnimationFrame(quadro); };
  passo(); quadro();
};
// The one answering is reading the last speech: the conversation starts from the end, with the entries already settled.
const semEntrar = (p) => p.waitForFunction(() => !document.getAnimations().some((a) => a.animationName === 'entra' && a.playState === 'running'));
const umQuadro = (p) => p.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
const irAoFim = async (p) => { await semEntrar(p); await p.evaluate(() => { const c = document.getElementById('conversa'); c.scrollTo({ top: c.scrollHeight, behavior: 'instant' }); }); await umQuadro(p); };
// The click goes straight to the button: Playwright's click() scrolls the conversation to it when it is past the screen, and that scroll (its, not
// the page's) appeared as a jump.
const clicar = (l) => l.evaluate((b) => b.click());
const pararDeGravar = (p) => p.evaluate(() => { window.__parar = true; return { quadros: window.__q, pisca: [...new Set(window.__pisca)] }; });
const HISTORIA = Array.from({ length: 8 }, (_, i) => [{ role: 'user', texto: `pedido ${i}` }, { role: 'assistant', texto: `resposta ${i}\n\n${'linha comprida de texto. '.repeat(12)}` }]).flat();
// `seq` enters at the end of the conversation and, from the frame it entered on, stays together, in order, each speech only once (typing and
// waiting do not count). The live bubble (D:), when there is one, stays on the same side of them all the time: `vivo` says which.
function semPulo(quadros, seq, vivo = null) {
  const so = (q) => q.falas.filter((x) => !/^[DE]:/.test(x));
  const i = quadros.findIndex((q) => so(q).includes(seq.at(-1)));
  assert.ok(i >= 0, `${seq.at(-1)} nunca apareceu`);
  assert.deepEqual(so(quadros[i]).slice(-seq.length), seq, 'entrou fora do fim');
  for (const q of quadros.slice(i)) {
    const falas = so(q), k = falas.indexOf(seq[0]);
    assert.deepEqual(falas.slice(k, k + seq.length), seq, `fora de ordem ou sumida: ${falas.slice(-6).join(' | ')}`);
    for (const x of seq) assert.equal(falas.filter((y) => y === x).length, 1, `${x} em dobro`);
    const d = q.falas.findIndex((x) => x.startsWith('D:'));
    if (vivo && d >= 0) assert.equal(d < q.falas.indexOf(seq[0]) ? 'antes' : 'depois', vivo, `a bolha ao vivo trocou de lado: ${q.falas.slice(-6).join(' | ')}`);
  }
}
// Scrolling starts from the end and only moves away from it (to return, smoothly) when a speech arrives that had not yet been on screen.
function rolagemFirme(quadros) {
  const vistas = new Set();
  for (const [i, q] of quadros.entries()) {
    const nova = q.falas.some((x) => !vistas.has(x)); for (const x of q.falas) vistas.add(x);
    if (i && !nova) assert.ok(q.fim <= quadros[i - 1].fim + 2, `a rolagem pulou sem fala nova (${quadros[i - 1].fim} → ${q.fim}px)`);
  }
  assert.ok(quadros[0].fim <= 2 && quadros.at(-1).fim <= 2, 'fora do fim');
}

test('esteira: responder a pergunta por opção não pisca nem tira as falas do lugar, até elas entrarem na conversa', { ...sem, timeout: 60_000 }, async (t) => {
  // The stage that asked stays alive (live steps on screen) and continues after the answer.
  const estado = { card: CARD({ perguntaAberta: PERGUNTA }, { estado: 'grill', etapa: 'grill', esperandoVoce: true }), passos: [{ tipo: 'inicio' }, { tipo: 'etapa', etapa: 'grill' }, { tipo: 'passo', fase: 'inicio', id: 'a', rotulo: 'Lendo arquivos' }] };
  let extra = [];
  const r = await abrir(t, DO_CARD, { altura: 700, movimento: true, andamento: [{ ...ETAPA_RODANDO[0], etapa: 'grill' }], preparar: async (p) => {
    await stubEsteira(estado)(p);
    // Like the server: the question leaves the card at once, the speeches enter the conversation and then the response returns.
    await p.route('**/api/esteira/responder', async (x) => {
      estado.card = CARD({ perguntaAberta: null }, { estado: 'grill', etapa: 'grill', esperandoVoce: false });
      extra = [{ role: 'assistant', texto: 'Qual abordagem?' }, { role: 'user', texto: 'Reusar' }, { role: 'assistant', texto: 'Quais telas?' }, { role: 'user', texto: 'Lista' }];
      await new Promise((ok) => setTimeout(ok, 300));
      await x.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, entregue: true }) });
    });
    await p.route((u) => new URL(u).pathname === '/api/conversas' && /agente=/.test(u), async (x) => {
      const resposta = await x.fetch(), corpo = await resposta.json();
      for (const c of corpo.conversas) if (c.id === ID(7)) c.mensagens = [...HISTORIA, ...c.mensagens, ...extra];
      if (extra.length) await new Promise((ok) => setTimeout(ok, 250)); // the conversation read takes long, as on the VPS
      await x.fulfill({ response: resposta, json: corpo });
    });
  } });
  await r.p.locator('.es-opcao', { hasText: 'Reusar' }).waitFor();
  await irAoFim(r.p);
  await r.p.evaluate(GRAVAR_FALAS);
  await clicar(r.p.locator('.es-opcao', { hasText: 'Reusar' }));
  // People do not click twice in the same frame: without waiting one, the photo of the second question sometimes did not even exist.
  await umQuadro(r.p);
  await clicar(r.p.locator('.es-opcao', { hasText: 'Lista' }));
  await clicar(r.p.locator('.es-enviar'));
  await r.p.locator('#conversa > .cv-msg.user', { hasText: 'Lista' }).waitFor();
  // Two card reads pass after the switch: the 3 s one undoes nothing.
  const lidas = r.gets.filter((g) => g.startsWith('/api/esteira/card')).length;
  while (r.gets.filter((g) => g.startsWith('/api/esteira/card')).length < lidas + 2) await r.p.waitForTimeout(100);
  await semEntrar(r.p); await umQuadro(r.p);
  const { quadros, pisca } = await pararDeGravar(r.p);
  assert.deepEqual(pisca, [], 'fala que já estava na tela entrou de novo');
  semPulo(quadros, ['A:Qual abordagem?', 'U:Reusar', 'A:Quais telas?']); // the second question comes along with the first answer
  semPulo(quadros, ['A:Qual abordagem?', 'U:Reusar', 'A:Quais telas?', 'U:Lista'], 'depois');
  rolagemFirme(quadros);
  assert.equal(await r.p.locator('#esteira-ponta .es-conversa').count(), 0, 'a pergunta respondida saiu da ponta');
  assert.deepEqual(r.erros, []);
});

test('agente: responder por opção não pisca nem tira as falas do lugar', { ...sem, timeout: 60_000 }, async (t) => {
  const bloco = 'Escolha uma:\n\n```opcoes\n{"pergunta": "Qual cor?", "opcoes": ["Azul", "Verde"]}\n```';
  const r = await abrir(t, `/conversa?agente=financas&abrir=${ID(3)}`, { altura: 700, movimento: true, preparar: async (p) => {
    await p.route((u) => new URL(u).pathname === '/api/conversas' && /agente=/.test(u), async (x) => {
      const resposta = await x.fetch(), corpo = await resposta.json();
      for (const c of corpo.conversas) if (c.id === ID(3)) c.mensagens = [...HISTORIA, { role: 'user', texto: 'me pergunta' }, { role: 'assistant', texto: bloco }];
      await x.fulfill({ response: resposta, json: corpo });
    });
  } });
  await r.p.locator('.cv-perg-opcao', { hasText: 'Azul' }).waitFor();
  r.travar(() => new Promise((ok) => setTimeout(ok, 1000)));
  await irAoFim(r.p);
  await r.p.evaluate(GRAVAR_FALAS);
  await clicar(r.p.locator('.cv-perg-opcao', { hasText: 'Azul' }));
  await r.p.locator('#conversa > .cv-msg.assistant', { hasText: 'feito' }).waitFor();
  await semEntrar(r.p); await umQuadro(r.p);
  const { quadros, pisca } = await pararDeGravar(r.p);
  assert.deepEqual(pisca, [], 'fala que já estava na tela entrou de novo');
  semPulo(quadros, ['A:Escolha uma:', 'U:Azul']);
  semPulo(quadros, ['A:Escolha uma:', 'U:Azul', 'A:feito']);
  rolagemFirme(quadros);
  assert.equal(await r.p.locator('.cv-perg-opcao.escolhida .cv-perg-txt').innerText(), 'Azul');
  assert.deepEqual(r.erros, []);
});

// ---- the card of the skill proposed in the conversation (guardarSkill module) ----
const SKILL_MD = '---\nname: ata-de-reuniao\ndescription: Monta a ata\n---\n# Ata\n<img src=x onerror="window.__xss=1">\n1. Liste os presentes.';
const proposta = (extra = {}) => ({ id: 'sk1', nome: 'ata-de-reuniao', quando: 'Ao fechar uma reunião <b>longa</b>', conteudo: SKILL_MD, estado: 'pendente', criado: T + 500, podeAprovar: true, ...extra });
const comSkills = (skills) => async (p) => {
  await p.route('**/api/fila/skills?*', (rota) => rota.fulfill({ json: { skills } }));
  await p.route('**/api/fila/aprovar', (rota) => rota.fulfill({ json: { ok: true } }));
  await p.route('**/api/fila/recusar', (rota) => rota.fulfill({ json: { ok: true } }));
};

test('skill proposta: cartão depois da fala do agente, conteúdo só como texto, Aprovar guarda e Ajustar escreve na caixa sem enviar', sem, async (t) => {
  const r = await abrir(t, `/conversa?abrir=${ID(10)}`, { guardarSkill: true, preparar: comSkills([proposta()]) });
  const cartao = r.p.locator('section.cv-skill');
  await cartao.waitFor();
  assert.match(await cartao.innerText(), /ata-de-reuniao/);
  assert.match(await cartao.innerText(), /Quando usar/);
  assert.equal(await cartao.locator('.cv-skill-quando').textContent(), 'Ao fechar uma reunião <b>longa</b>');
  assert.equal(await cartao.locator('pre').textContent(), SKILL_MD);
  assert.equal(await cartao.locator('b, img').count(), 0);
  assert.equal(await r.p.evaluate(() => window.__xss), undefined);
  // Stays right after the "I built the skill" speech (and before the next question).
  const ordem = await r.p.locator('#conversa > .cv-msg, #conversa > .cv-skill').evaluateAll((els) => els.map((e) => (e.classList.contains('cv-skill') ? 'skill' : e.textContent.trim().slice(0, 5))));
  assert.deepEqual(ordem.slice(0, 4), ['guard', 'Monte', 'skill', 'obrig']);
  await foto(r.p, 'cartao-skill.png');
  // Adjust: text in the box, focus on it, nothing sent.
  await cartao.getByRole('button', { name: 'Ajustar' }).click();
  assert.equal(await r.p.locator('#pedido').inputValue(), 'Ajuste na skill ata-de-reuniao: ');
  assert.equal(await r.p.evaluate(() => document.activeElement?.id), 'pedido');
  assert.equal(r.posts.filter((x) => x.url === '/api/agente/mensagem').length, 0);
  // Approve: calls the queue route and the card becomes the short notice.
  await cartao.getByRole('button', { name: 'Aprovar' }).click();
  await r.p.getByText('Skill guardada · vale para todos os agentes').waitFor();
  assert.deepEqual(r.posts.find((x) => x.url === '/api/fila/aprovar').corpo, { id: 'sk1' });
  assert.equal(await r.p.locator('section.cv-skill button').count(), 0);
});

test('skill proposta: Não guardar manda o motivo da conversa e o cartão vira o aviso de não guardada', sem, async (t) => {
  const r = await abrir(t, `/conversa?abrir=${ID(10)}`, { guardarSkill: true, preparar: comSkills([proposta()]) });
  const cartao = r.p.locator('section.cv-skill');
  await cartao.waitFor();
  await cartao.getByRole('button', { name: 'Não guardar' }).click();
  await r.p.getByText('Não guardada · ata-de-reuniao').waitFor();
  assert.deepEqual(r.posts.find((x) => x.url === '/api/fila/recusar').corpo, { id: 'sk1', motivo: 'recusada na conversa' });
  assert.equal(r.posts.some((x) => x.url === '/api/fila/aprovar'), false);
  assert.equal(await r.p.locator('section.cv-skill button').count(), 0);
});

test('skill proposta: um focus da aba sem mudança não recria o cartão e o foco em Aprovar fica', sem, async (t) => {
  const r = await abrir(t, `/conversa?abrir=${ID(10)}`, { guardarSkill: true, preparar: comSkills([proposta()]) });
  const cartao = r.p.locator('section.cv-skill');
  await cartao.waitFor();
  await cartao.getByRole('button', { name: 'Aprovar' }).focus();
  const antes = r.gets.filter((g) => g.startsWith('/api/fila/skills')).length;
  await r.p.evaluate(() => { window.__cartao = document.querySelector('section.cv-skill'); window.dispatchEvent(new Event('focus')); });
  await r.p.waitForFunction((n) => performance.getEntriesByType('resource').filter((e) => e.name.includes('/api/fila/skills')).length > n - 1, antes);
  await r.p.waitForTimeout(300);
  assert.equal(await r.p.evaluate(() => window.__cartao === document.querySelector('section.cv-skill')), true, 'o cartão foi recriado');
  assert.equal(await r.p.evaluate(() => document.activeElement?.textContent), 'Aprovar');
});

test('skill proposta: colaborador sem Aprovar; estados finais sem botões', sem, async (t) => {
  const r = await abrir(t, `/conversa?abrir=${ID(10)}`, { guardarSkill: true, preparar: comSkills([
    proposta({ id: 'a', podeAprovar: false }),
    proposta({ id: 'b', nome: 'b-skill', estado: 'recusada', podeAprovar: false }),
    proposta({ id: 'c', nome: 'c-skill', estado: 'expirada', podeAprovar: false }),
    proposta({ id: 'd', nome: 'd-skill', estado: 'substituida', podeAprovar: false }),
  ]) });
  await r.p.locator('section.cv-skill').nth(3).waitFor();
  const [a, b, c, d] = await r.p.locator('section.cv-skill').allInnerTexts();
  assert.match(a, /Enviada ao dono para aprovar\./);
  assert.equal(await r.p.locator('section.cv-skill').nth(0).getByRole('button', { name: 'Aprovar' }).count(), 0);
  assert.match(b, /Não guardada/); assert.match(c, /Venceu sem resposta/); assert.match(d, /Trocada por uma versão nova/);
  assert.equal(await r.p.locator('section.cv-skill').nth(1).locator('button').count(), 0);
  assert.equal(await r.p.locator('section.cv-skill').nth(3).locator('button').count(), 0);
});

test('skill proposta: módulo desligado não pede nada e a frase de criar skill fica a antiga', sem, async (t) => {
  const r = await abrir(t, '/conversa?criar=skill');
  assert.match(await r.p.locator('#criar-passo').innerText(), /chega nas notificações \(sino\)/);
  assert.equal(r.gets.some((g) => g.startsWith('/api/fila/skills')), false);
  assert.equal(await r.p.locator('section.cv-skill').count(), 0);
  const l = await abrir(t, '/conversa?criar=skill', { guardarSkill: true, preparar: comSkills([]) });
  assert.match(await l.p.locator('#criar-passo').innerText(), /mostra aqui na conversa para você aprovar\./);
});

// ---- Settings drawer (19 Dec 2026): gear next to the bell, conversation color, model along with the field, instructions, memory ----
const corDaConversa = (p) => p.locator('#painel-chat').evaluate((e) => e.style.getPropertyValue('--cv-cor'));
test('gaveta: abre pela engrenagem, Esc fecha e devolve o foco; cor padrão por tipo; trocar a cor pinta na hora e grava', sem, async (t) => {
  const r = await abrir(t, '/conversa?agente=financas');
  await r.p.locator('#cabeca-agente').waitFor();
  assert.equal(await corDaConversa(r.p), '#8a8f98', 'agente comum: grafite');
  await r.p.locator('#ajustes').click();
  await r.p.locator('#gaveta').waitFor();
  assert.equal(await r.p.locator('#ajustes').getAttribute('aria-expanded'), 'true');
  assert.equal(Math.round((await r.p.locator('#gaveta').boundingBox()).width), 372);
  await r.p.locator('#gv-linhas .gv-linha', { hasText: 'Instruções' }).waitFor();
  assert.deepEqual(await r.p.locator('#gv-cores [role=radio]').evaluateAll((l) => l.map((b) => b.getAttribute('aria-label'))), ['Azul', 'Violeta', 'Verde-mar', 'Petróleo', 'Rosa', 'Âmbar', 'Coral', 'Grafite']);
  assert.equal(await r.p.locator('#gv-cores [aria-checked=true]').getAttribute('aria-label'), 'Grafite');
  await r.p.locator('#gv-cores [aria-label="Rosa"]').click();
  assert.equal(await corDaConversa(r.p), '#e25c9e');
  await r.p.locator('#gv-cor-msg', { hasText: 'Cor Rosa guardada.' }).waitFor();
  assert.deepEqual(r.posts.find((x) => x.url === '/api/agentes/cor').corpo, { id: 'financas', cor: '#e25c9e' });
  assert.equal(JSON.parse(await readFile(join(r.raiz, 'config', 'agentes.json'), 'utf8')).agentes.financas.cor, '#e25c9e');
  assert.equal(await r.p.locator('#gv-linhas', { hasText: 'Acesso completo' }).count(), 1);
  assert.equal(await r.p.locator('#gv-configurar').innerText(), 'Abrir o Configurar completo');
  await r.p.keyboard.press('Escape');
  assert.equal(await r.p.locator('#gaveta').isVisible(), false);
  assert.equal(await r.p.evaluate(() => document.activeElement.id), 'ajustes');
  // Reload: the saved color comes back.
  await r.p.reload(); await r.p.locator('#cabeca-agente').waitFor();
  await r.p.waitForFunction(() => document.querySelector('#painel-chat').style.getPropertyValue('--cv-cor') === '#e25c9e');
  assert.deepEqual(r.erros, []);
});

test('gaveta: modelo e esforço são os mesmos do campo, nos dois sentidos', sem, async (t) => {
  const r = await abrir(t, '/conversa?agente=financas');
  await r.p.locator('#escolher-modelo option[value="claude-code"]').waitFor({ state: 'attached' });
  await r.p.locator('#ajustes').click();
  await r.p.locator('#gv-modelos [data-modelo="claude-code"]').click();
  assert.equal(await r.p.locator('#escolher-modelo').inputValue(), 'claude-code');
  assert.match(await r.p.locator('#seletor').getAttribute('aria-label'), /^Modelo e esforço: Claude/);
  await r.p.locator('#gv-esforcos [data-esforco="max"]').click();
  assert.equal(await r.p.locator('#escolher-esforco').inputValue(), 'max');
  // The versions: the same as the menu, and changing one side changes the other.
  assert.deepEqual(await r.p.locator('#gv-versoes [role=radio]').allInnerTexts(), ['Opus', 'Sonnet', 'Haiku', 'Fable']);
  await r.p.locator('#gv-versoes [data-versao="claude-code:fable"]').click();
  assert.equal(await r.p.locator('.cv-seletor-nome').textContent(), 'Claude Fable');
  await foto(r.p, 'gaveta-versoes-1440.png');
  await r.p.keyboard.press('Escape');
  await escolherNoMenu(r.p, 'versao', 'claude-code:sonnet');
  await r.p.locator('#ajustes').click();
  assert.equal(await r.p.locator('#gv-versoes [aria-checked=true]').innerText(), 'Sonnet');
  await r.p.keyboard.press('Escape');
  await escolherNoMenu(r.p, 'modelo', 'opencode-go/deepseek-v4.1-flash');
  await r.p.locator('#ajustes').click();
  assert.equal(await r.p.locator('#gv-versoes').isVisible(), false);
  assert.equal(await r.p.locator('#gv-modelos [aria-checked=true]').getAttribute('data-modelo'), 'opencode-go/deepseek-v4.1-flash');
  assert.deepEqual(r.erros, []);
});

test('gaveta: instruções numa subtela que salva pela rota do Configurar; Voltar e Esc voltam à lista; Desenvolvedor azul', sem, async (t) => {
  const r = await abrir(t, '/conversa?agente=desenvolvedor-2', { preparar: async (p) => { await stubEsteira({ card: CARD() })(p); await p.route('**/api/agentes/salvar', (x) => x.fulfill({ contentType: 'application/json', body: '{"ok":true}' })); } });
  await r.p.locator('#cabeca-agente').waitFor();
  assert.equal(await corDaConversa(r.p), '#4f7df3', 'agente de cards: azul');
  await r.p.locator('#ajustes').click();
  await r.p.locator('#gv-linhas .gv-linha', { hasText: 'Instruções' }).click();
  await r.p.locator('#gv-instrucoes').fill('Sempre rode os testes antes de entregar.');
  await r.p.getByRole('button', { name: 'Salvar instruções' }).click();
  await r.p.locator('#gv-sub .gv-msg', { hasText: 'Instruções salvas' }).waitFor();
  const corpo = r.posts.find((x) => x.url === '/api/agentes/salvar').corpo;
  assert.equal(corpo.id, 'desenvolvedor-2');
  assert.equal(corpo.dados.instrucoes, 'Sempre rode os testes antes de entregar.');
  assert.deepEqual(Object.keys(corpo.dados).sort(), ['contas', 'faz', 'instrucoes', 'nome', 'personagem'], 'sem esteira: o servidor mantém a gravada');
  await r.p.keyboard.press('Escape');
  assert.equal(await r.p.locator('#gv-principal').isVisible(), true, 'Esc na subtela volta à lista');
  assert.equal(await r.p.locator('#gv-linhas', { hasText: 'Como ele trabalha' }).count(), 1);
  assert.deepEqual(r.erros, []);
});

test('gaveta em 390: cobre a tela, com voltar e fechar; a Revy tem memória com Apagar', sem, async (t) => {
  const r = await abrir(t, '/conversa', { largura: 390, altura: 844, preparar: async (p) => {
    await p.route('**/api/perfil/memoria', (x) => x.fulfill({ contentType: 'application/json', body: JSON.stringify({ quem: [], lembro: [], areas: [], agentes: [{ id: 'revy', nome: 'Revy', itens: [{ id: 'g:1', texto: 'Prefere respostas curtas.', data: '2026-12-18' }] }] }) }));
    await p.route('**/api/perfil/memoria/esquecer', (x) => x.fulfill({ contentType: 'application/json', body: '{"commit":"ok"}' }));
  } });
  // At the top on mobile the A− / A+ leaves (the agent name fits whole) and lives in the drawer, which changes the text the same way.
  assert.equal(await r.p.locator('#tamanho').isVisible(), false);
  const nome = await r.p.locator('#nome-agente').evaluate((e) => e.scrollWidth <= e.clientWidth);
  assert.equal(nome, true, 'o nome do agente não corta');
  await r.p.locator('#ajustes').click();
  const caixa = await r.p.locator('#gaveta').boundingBox();
  assert.deepEqual([Math.round(caixa.x), Math.round(caixa.width)], [0, 390]);
  const fs = () => r.p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--fs'));
  const antes = await fs();
  await r.p.locator('#gaveta .gv-tamanho [data-tamanho="1"]').click();
  assert.notEqual(await fs(), antes);
  await r.p.locator('#gaveta .gv-tamanho [data-tamanho="0"]').click();
  assert.equal(await r.p.getByRole('button', { name: 'Voltar para a conversa' }).isVisible(), true);
  await r.p.locator('#gv-linhas .gv-linha', { hasText: 'Memória' }).click();
  await r.p.getByRole('button', { name: 'Apagar: Prefere respostas curtas.' }).click();
  await r.p.locator('#gv-sub .gv-msg', { hasText: 'Apagado.' }).waitFor();
  assert.deepEqual(r.posts.find((x) => x.url === '/api/perfil/memoria/esquecer').corpo, { id: 'g:1', antes: 'Prefere respostas curtas.' });
  await r.p.locator('#gv-voltar').click();
  await r.p.getByRole('button', { name: 'Voltar para a conversa' }).click();
  assert.equal(await r.p.locator('#gaveta').isVisible(), false);
  assert.equal(await r.p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.deepEqual(r.erros, []);
});

// ---- "Notify me" (equal notifications for every agent): the row in the drawer and the sub-screen with the three levels ----
const PRINTS_AVISOS = process.env.PRINTS_AVISOS;
const printAvisos = async (p, nome) => { if (!PRINTS_AVISOS) return; mkdirSync(PRINTS_AVISOS, { recursive: true }); await p.screenshot({ path: join(PRINTS_AVISOS, nome) }); };
const meAvisar = (gravados) => async (p) => {
  await p.route('**/api/avisos/me-avisar**', async (x) => {
    const agente = new URL(x.request().url()).searchParams.get('agente') ?? JSON.parse(x.request().postData() || '{}').agente;
    if (x.request().method() === 'POST') {
      const { nivel } = JSON.parse(x.request().postData());
      if (gravados.falhar) return x.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ erro: 'Não consegui guardar agora. Tente de novo em instantes.' }) });
      gravados[agente] = nivel; return x.fulfill({ contentType: 'application/json', body: JSON.stringify({ nivel }) });
    }
    // Like the server: without a stored choice "precisa" applies. `semNivel`: response without the field (the drawer falls to the same default).
    return x.fulfill({ contentType: 'application/json', body: JSON.stringify({ agente, ...(!gravados.semNivel && { nivel: gravados[agente] ?? 'precisa' }), niveis: ['tudo', 'precisa', 'nada'] }) });
  });
};
for (const [agente, rotulo] of [['zq-inventado-77', 'agente comum de id inventado'], ['desenvolvedor-2', 'agente de cards']]) {
  test(`gaveta: "Me avisar" com três níveis, o escolhido grava por agente e a linha mostra (${rotulo})`, sem, async (t) => {
    const gravados = {};
    const r = await abrir(t, `/conversa?agente=${agente}`, { maisAgentes: { 'zq-inventado-77': { personagem: 'ideias', instrucoes: '', contas: [], nome: 'Faísca', faz: 'Junta ideias soltas' } },
      preparar: async (p) => { await meAvisar(gravados)(p); if (agente === 'desenvolvedor-2') await stubEsteira({ card: CARD() })(p); } });
    await r.p.locator('#cabeca-agente').waitFor();
    await r.p.locator('#ajustes').click();
    const linha = r.p.locator('#gv-avisos #gv-me-avisar');
    await linha.waitFor();
    // Without a stored choice: "When it needs you", for every agent.
    assert.equal(await linha.locator('.gv-linha-valor').innerText(), 'Quando precisar de você');
    assert.equal(await r.p.locator('#gaveta .gv-nota').innerText(), 'Vale só para você, em todos os seus aparelhos.');
    await linha.click();
    assert.equal(await r.p.locator('#gv-sub-titulo').innerText(), 'Me avisar');
    const radios = r.p.locator('#gv-sub [role=radio]');
    assert.deepEqual(await radios.evaluateAll((l) => l.map((b) => [b.querySelector('.gv-nivel-rotulo').textContent, b.getAttribute('aria-checked')])),
      [['Tudo', 'false'], ['Quando precisar de você', 'true'], ['Nada', 'false']]);
    await r.p.locator('#gv-sub [data-nivel="tudo"]').click();
    await r.p.locator('#gv-sub .gv-msg', { hasText: 'Guardado: Tudo.' }).waitFor();
    assert.deepEqual(r.posts.filter((x) => x.url === '/api/avisos/me-avisar').map((x) => x.corpo), [{ agente, nivel: 'tudo' }]);
    assert.equal(gravados[agente], 'tudo');
    // Arrows change the choice, like the color swatches.
    await r.p.locator('#gv-sub [data-nivel="tudo"]').focus();
    await r.p.keyboard.press('ArrowDown');
    await r.p.keyboard.press('ArrowDown');
    await r.p.locator('#gv-sub .gv-msg', { hasText: 'Guardado: Nada.' }).waitFor();
    assert.equal(await r.p.evaluate(() => document.activeElement.dataset.nivel), 'nada');
    // Esc returns to the list with focus on the row, which already says the new level.
    await r.p.keyboard.press('Escape');
    assert.equal(await r.p.evaluate(() => document.activeElement.id), 'gv-me-avisar');
    assert.equal(await linha.locator('.gv-linha-valor').innerText(), 'Nada');
    assert.deepEqual(r.erros, []);
  });
}

test('gaveta: "Me avisar" que não grava volta à escolha de antes e diz o que houve', sem, async (t) => {
  const gravados = { financas: 'precisa', falhar: true };
  const r = await abrir(t, '/conversa?agente=financas', { preparar: meAvisar(gravados) });
  await r.p.locator('#ajustes').click();
  await r.p.locator('#gv-me-avisar', { hasText: 'Quando precisar de você' }).click();
  await r.p.locator('#gv-sub [data-nivel="tudo"]').click();
  await r.p.locator('#gv-sub .gv-msg', { hasText: 'Não consegui guardar agora.' }).waitFor();
  assert.equal(await r.p.locator('#gv-sub [aria-checked=true]').getAttribute('data-nivel'), 'precisa');
  assert.deepEqual(r.erros, []);
});

test('gaveta: "Me avisar" sem nível na resposta mostra o padrão, Quando precisar de você', sem, async (t) => {
  const r = await abrir(t, '/conversa?agente=financas', { preparar: meAvisar({ semNivel: true }) });
  await r.p.locator('#ajustes').click();
  await r.p.locator('#gv-me-avisar', { hasText: 'Quando precisar de você' }).click();
  assert.equal(await r.p.locator('#gv-sub [aria-checked=true]').getAttribute('data-nivel'), 'precisa');
  assert.deepEqual(r.erros, []);
});

test('gaveta: prints do "Me avisar" (1440 e 390, claro e escuro)', { ...sem, skip: !CHROME || !PRINTS_AVISOS }, async (t) => {
  for (const [largura, altura] of [[1440, 900], [390, 844]]) {
    for (const tema of ['light', 'dark']) {
      const r = await abrir(t, '/conversa?agente=zq-inventado-77', { largura, altura, maisAgentes: { 'zq-inventado-77': { personagem: 'ideias', instrucoes: 'Anote tudo em tópicos.', contas: [], nome: 'Faísca', faz: 'Junta ideias soltas' } },
        preparar: async (p) => { await meAvisar({ 'zq-inventado-77': 'precisa' })(p); await p.addInitScript((t) => { try { localStorage.setItem('revy-tema', t); } catch {} }, tema); await p.emulateMedia({ colorScheme: tema }); } });
      await r.p.locator('#ajustes').click();
      await r.p.locator('#gv-me-avisar').waitFor();
      await r.p.locator('#gv-principal .gv-corpo').evaluate((e) => { e.scrollTop = e.scrollHeight; });
      await printAvisos(r.p, `gaveta-${largura}-${tema === 'light' ? 'claro' : 'escuro'}.png`);
      await r.p.locator('#gv-me-avisar').click();
      await r.p.locator('#gv-sub [aria-checked=true]').waitFor();
      await r.p.waitForTimeout(300);
      await printAvisos(r.p, `me-avisar-${largura}-${tema === 'light' ? 'claro' : 'escuro'}.png`);
    }
  }
});

// ---- Publish now: the button on the "Goes up at" line while the deploy holds the 10 minutes ----
const SOBE_ANDAMENTO = () => [LINHA('m', 'Entrou na main.', AGORA - 120_000), LINHA('s', 'Sobe às 14:10.', AGORA - 110_000)];
const ESPERA = { sha: 'd'.repeat(40), sobeAs: new Date(AGORA + 8 * 60_000).toISOString() };
const comEspera = (espera, andamento = SOBE_ANDAMENTO()) => comAndamento(andamento, null, { podeMandarNaMain: false, esperaAoVivo: espera });
// POST /api/esteira/publicar: `resposta(estado)` decides; requests stay in `estado.publicados`. A route after the stub: it counts.
const comPublicar = (estado, msgs, resposta) => async (p) => {
  await comMensagens(estado, msgs)(p);
  estado.publicados = [];
  await p.route('**/api/esteira/publicar', async (rota) => {
    estado.publicados.push(rota.request().postDataJSON());
    const r = await resposta(estado);
    return rota.fulfill({ status: r.status ?? 200, contentType: 'application/json', body: JSON.stringify(r.json) });
  });
};
const botaoPublicar = (p) => p.locator('.es-andamento .es-publicar');

test('publicar: o botão fica na linha "Sobe às" só com a espera ao vivo, claro e escuro, 1440 e 390, com alvo de toque de 44px', { ...sem, timeout: 120_000 }, async (t) => {
  for (const [largura, altura] of [[1440, 900], [390, 844]]) for (const tema of ['light', 'dark']) {
    const estado = { card: comEspera(ESPERA) };
    const r = await abrir(t, DO_CARD, { largura, altura, preparar: comMensagens(estado, MENSAGENS_T1()) });
    if (tema === 'dark') await r.p.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
    const b = botaoPublicar(r.p);
    await b.waitFor();
    assert.equal(await b.innerText(), 'Publicar agora');
    assert.equal(await r.p.locator('.es-andamento', { has: r.p.locator('.es-publicar') }).locator('.es-linha-texto').innerText(), 'Sobe às 14:10.');
    assert.equal(await b.isEnabled(), true);
    // The touch target goes past the drawing: 44px high, counted by what the finger hits.
    const alvo = await b.evaluate((e) => { const q = e.getBoundingClientRect(), x = q.left + q.width / 2; let topo = q.top; while (document.elementFromPoint(x, topo - 1)?.closest('.es-publicar')) topo--; let fundo = q.bottom; while (document.elementFromPoint(x, fundo)?.closest('.es-publicar')) fundo++; return fundo - topo; });
    assert.ok(alvo >= 44, `alvo ${alvo}`);
    // Contrast: the button text does not vanish into the background.
    const [cor, fundo] = await b.evaluate((e) => [getComputedStyle(e).color, getComputedStyle(e).backgroundColor]);
    assert.notEqual(cor, fundo);
    await r.p.locator('#conversa').evaluate((c) => { c.scrollTop = c.scrollHeight; });
    await foto(r.p, `publicar-${largura}-${tema}.png`);
    assert.deepEqual(r.erros, []);
    await r.ctx.close();
  }
  const semEspera = await abrir(t, DO_CARD, { largura: 390, altura: 844, preparar: comMensagens({ card: comEspera(null) }, MENSAGENS_T1()) });
  await semEspera.p.locator('.es-andamento', { hasText: 'Sobe às 14:10.' }).waitFor();
  assert.equal(await botaoPublicar(semEspera.p).count(), 0);
  // Without a scheduled time: the button goes on the tests line, the newest.
  const FALHARAM = 'Os testes falharam e não subiu. O que estava no ar continua.';
  const vermelho = comEspera({ sha: 'd'.repeat(40), fase: 'testes-falharam' }, [LINHA('m', 'Entrou na main.', AGORA - 120_000), LINHA('e', 'Esperando os testes para subir.', AGORA - 110_000), LINHA('f', FALHARAM, AGORA - 100_000)]);
  const r = await abrir(t, DO_CARD, { largura: 390, altura: 844, preparar: comMensagens({ card: vermelho }, MENSAGENS_T1()) });
  await botaoPublicar(r.p).waitFor();
  assert.equal(await botaoPublicar(r.p).count(), 1);
  assert.equal(await r.p.locator('.es-andamento', { has: r.p.locator('.es-publicar') }).locator('.es-linha-texto').innerText(), FALHARAM);
});

test('publicar: um clique sem confirmação, o botão trava em Publicando… e, com a resposta, a linha nova entra e o botão some', { ...sem, timeout: 60_000 }, async (t) => {
  let soltar; const segura = new Promise((ok) => { soltar = ok; });
  const estado = { card: comEspera(ESPERA) };
  const resposta = async (e) => {
    await segura;
    tique(e, comEspera(null, [...SOBE_ANDAMENTO(), LINHA('p', 'Publicando agora, pedido do dono.', Date.now())]));
    return { json: { card: e.card.card, disparou: true } };
  };
  const r = await abrir(t, DO_CARD, { largura: 390, altura: 844, preparar: comPublicar(estado, MENSAGENS_T1(), resposta) });
  const dialogos = []; r.p.on('dialog', (d) => { dialogos.push(d.message()); d.dismiss(); });
  await botaoPublicar(r.p).click();
  await r.p.waitForFunction(() => document.querySelector('.es-publicar')?.disabled === true);
  assert.equal(await botaoPublicar(r.p).innerText(), 'Publicando…');
  assert.deepEqual(estado.publicados, [{ numero: 7 }]);
  soltar();
  await r.p.locator('.es-andamento', { hasText: 'Publicando agora, pedido do dono.' }).waitFor({ timeout: 8000 });
  await r.p.waitForFunction(() => !document.querySelector('.es-publicar'));
  assert.deepEqual(dialogos, []);
  assert.equal(await r.p.locator('.es-publicar-aviso').count(), 0);
  assert.deepEqual(r.erros, []);
});

test('publicar: 409 e disparo que falhou viram aviso com o texto do servidor, sem quebrar a tela', { ...sem, timeout: 60_000 }, async (t) => {
  const casos = [
    [{ status: 409, json: { erro: 'Não há nada esperando.' } }, 'Não há nada esperando.'],
    [{ json: { card: {}, disparou: false, aviso: 'Pedido gravado. Sobe na próxima volta do relógio, em até 1 minuto.' } }, 'Pedido gravado. Sobe na próxima volta do relógio, em até 1 minuto.'],
  ];
  for (const [resposta, frase] of casos) {
    const estado = { card: comEspera(ESPERA) };
    const r = await abrir(t, DO_CARD, { largura: 390, altura: 844, preparar: comPublicar(estado, MENSAGENS_T1(), async () => resposta) });
    await botaoPublicar(r.p).click();
    const aviso = r.p.locator('.es-publicar-aviso');
    await aviso.waitFor({ timeout: 8000 });
    assert.equal(await aviso.innerText(), frase);
    assert.equal(await aviso.getAttribute('role'), 'status');
    // The notice sits right below the "Goes up at" line, in the text column.
    const [linha, caixa] = [await r.p.locator('.es-andamento', { hasText: 'Sobe às 14:10.' }).locator('.es-linha-texto').boundingBox(), await aviso.boundingBox()];
    assert.ok(caixa.y >= linha.y + linha.height - 1, 'abaixo da linha');
    assert.ok(Math.abs(caixa.x - linha.x) <= 1, 'mesma coluna');
    // The wait still counts (the server changed nothing): the button can be clicked again.
    assert.equal(await botaoPublicar(r.p).isEnabled(), true);
    assert.deepEqual(r.erros, []);
    await r.ctx.close();
  }
});

// Open Developer card: the effort switches midway (counts from the next stage); the model stays locked, as text.
const comEsforcoLivre = (estado, { escuro = false } = {}) => async (p) => {
  if (escuro) await p.addInitScript(() => localStorage.setItem('revy-tema', 'dark'));
  await p.route('**/api/esteira/**', (rota) => {
    const r = rota.request(), caminho = new URL(r.url()).pathname;
    if (caminho === '/api/esteira/design') return rota.fallback();
    if (caminho === '/api/esteira/esforco') { estado.card.card = { ...estado.card.card, esforco: JSON.parse(r.postData()).esforco }; return rota.fulfill({ json: { card: estado.card.card } }); }
    return rota.fulfill({ json: r.method() === 'GET' ? estado.card : { ok: true, card: estado.card.card } });
  });
};
const CARD_ABERTO = () => ({ card: CARD({}, { modelo: 'claude-code', modeloNome: 'Claude', esforco: 'high', conta: 'pessoal', esforcos: ESFORCOS_CLAUDE, podeTrocarEsforco: true }) });

test('esteira: no card aberto, Máximo manda POST /api/esteira/esforco e o modelo fica travado como texto; a gaveta espelha', sem, async (t) => {
  const estado = CARD_ABERTO();
  const r = await abrir(t, DO_CARD, { preparar: comEsforcoLivre(estado) });
  await r.p.locator('#faixa-esteira').waitFor({ state: 'visible' });
  await r.p.locator('#escolher-esforco option[value="max"]').waitFor({ state: 'attached' });
  assert.equal(await r.p.locator('#escolher-modelo').isDisabled(), true);
  assert.equal(await r.p.locator('#escolher-esforco').isDisabled(), false);
  await abrirSeletor(r.p);
  assert.equal(await r.p.locator('#lista-modelos [role=radio], #lista-modelos button').count(), 0, 'o modelo não tem cara de botão');
  assert.match(await r.p.locator('#lista-modelos .cv-menu-modelo-fixo').innerText(), /^Claude\b/);
  assert.equal(await r.p.locator('#nota-modelo').innerText(), 'Modelo fixo neste card. O esforço vale a partir da próxima etapa.');
  assert.deepEqual(await r.p.locator('#lista-esforcos [data-esforco]').evaluateAll((l) => l.map((b) => [b.dataset.esforco, b.getAttribute('aria-disabled')])),
    [['low', null], ['medium', null], ['high', null], ['xhigh', null], ['max', null]]);
  await foto(r.p, 'esforco-card-claro-1440.png');
  await r.p.locator('#menu-modelo [data-esforco="max"]').click();
  const post = await esperarPost(r, '/api/esteira/esforco');
  assert.deepEqual(post.corpo, { numero: 7, esforco: 'max' });
  await r.p.waitForFunction(() => document.querySelector('#escolher-esforco').value === 'max');
  assert.equal(await r.p.locator('#escolher-modelo').inputValue(), 'claude-code');
  assert.match(await r.p.locator('#seletor').getAttribute('aria-label'), /^Modelo e esforço: Claude, máximo\. Modelo fixo neste card$/);
  assert.equal(r.posts.filter((x) => x.url === '/api/esteira/criar').length, 0);
  // The drawer: the same model in text and the efforts free.
  await r.p.locator('#ajustes').click();
  assert.match(await r.p.locator('#gv-modelos .cv-menu-modelo-fixo').innerText(), /^Claude\b/);
  assert.equal(await r.p.locator('#gv-modelos [role=radio]').count(), 0);
  assert.equal(await r.p.locator('#gv-nota-modelo').innerText(), 'Modelo fixo neste card. O esforço vale a partir da próxima etapa.');
  assert.equal(await r.p.locator('#gv-esforcos [data-esforco="max"]').getAttribute('aria-checked'), 'true');
  await r.p.locator('#gv-esforcos [data-esforco="medium"]').click();
  await r.p.waitForFunction(() => document.querySelector('#escolher-esforco').value === 'medium');
  assert.deepEqual(r.posts.filter((x) => x.url === '/api/esteira/esforco').map((x) => x.corpo.esforco), ['max', 'medium']);
  assert.deepEqual(r.erros, []);
  // Closed card: both locked, as before.
  const fechado = await abrir(t, DO_CARD, { preparar: stubEsteira({ card: CARD({}, { estado: 'feito', modelo: 'claude-code', modeloNome: 'Claude', esforco: 'high', esforcos: ESFORCOS_CLAUDE, podeTrocarEsforco: false }) }) });
  await fechado.p.locator('#escolher-esforco option[value="high"]').waitFor({ state: 'attached' });
  assert.equal(await fechado.p.locator('#escolher-esforco').isDisabled(), true);
  assert.deepEqual(await fechado.p.locator('#escolher-esforco option').allInnerTexts(), ['alto']);
  assert.deepEqual(fechado.erros, []);
});

test('shortcuts: ? in the message field is only a character; outside it, the window opens', sem, async (t) => {
  const r = await abrir(t, '/conversa'), field = r.p.locator('#pedido'), dialog = r.p.locator('dialog.at');
  await field.click();
  await r.p.keyboard.type('tudo certo?');
  await r.p.waitForTimeout(300);
  assert.equal(await field.inputValue(), 'tudo certo?');
  assert.equal(await dialog.count(), 0);
  await field.evaluate((e) => e.blur());
  await r.p.keyboard.press('?');
  await dialog.waitFor();
  await r.p.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  assert.equal(await field.inputValue(), 'tudo certo?', 'closing keeps what was written');
  assert.deepEqual(r.erros, []);
});

test('esteira: prints do esforço livre no card (claro e escuro, 1440 e 390)', { ...sem, skip: !CHROME || !FOTOS }, async (t) => {
  for (const escuro of [false, true]) for (const [largura, altura] of [[1440, 900], [390, 844]]) {
    const r = await abrir(t, DO_CARD, { largura, altura, preparar: comEsforcoLivre(CARD_ABERTO(), { escuro }) });
    await r.p.locator('#escolher-esforco option[value="max"]').waitFor({ state: 'attached' });
    await abrirSeletor(r.p); await r.p.waitForTimeout(300);
    await foto(r.p, `esforco-card-${escuro ? 'escuro' : 'claro'}-${largura}.png`);
    await r.p.keyboard.press('Escape');
    await r.p.locator('#ajustes').click(); await r.p.waitForTimeout(400);
    await foto(r.p, `esforco-gaveta-${escuro ? 'escuro' : 'claro'}-${largura}.png`);
  }
});

// Wide column (19 Dec 2026): the conversation uses the area right of the bar, with margin and a cap only for ultrawide screens;
// the reply text stops at ~100ch and what is wide (table, code) uses the whole column. The message box follows.
const RESPOSTA_LONGA = [
  'Fechei o resumo da semana. A equipe lançou 142 horas, 9% acima da semana passada, e quase todo o aumento veio do projeto de integração com o banco, que entrou na fase de testes e puxou o time de backend para revisões mais longas do que o previsto no planejamento da sprint.',
  '',
  '- **Integração bancária:** 58 h, com duas pessoas revisando o fluxo de conciliação e uma corrigindo os arquivos de retorno que chegavam com a data no formato errado.',
  '- **Painel do cliente:** 41 h, quase tudo na tela de faturas e na exportação em planilha.',
  '- **Suporte:** 23 h, a maior parte em chamados de acesso depois da troca de senha obrigatória.',
  '- **Reuniões:** 20 h, contando o planejamento e duas conversas com o cliente sobre o prazo.',
  '',
  '| Pessoa | Integração | Painel | Suporte | Reuniões | Total | Variação |',
  '| --- | --- | --- | --- | --- | --- | --- |',
  '| Ana Souza | 22 h | 8 h | 3 h | 5 h | 38 h | +4 h |',
  '| Bruno Lima | 18 h | 12 h | 2 h | 4 h | 36 h | +1 h |',
  '| Carla Mendes | 10 h | 15 h | 6 h | 5 h | 36 h | −2 h |',
  '| Diego Rocha | 8 h | 6 h | 12 h | 6 h | 32 h | +9 h |',
  '',
  'Vale olhar o Diego: as 12 h de suporte vieram quase todas da troca de senha, e isso deve cair na semana que vem. A consulta que usei:',
  '',
  '```sql',
  "SELECT pessoa, projeto, SUM(horas) AS horas, SUM(horas) - LAG(SUM(horas)) OVER (PARTITION BY pessoa, projeto ORDER BY semana) AS variacao FROM lancamentos WHERE semana BETWEEN '2026-12-07' AND '2026-12-18' GROUP BY pessoa, projeto, semana ORDER BY pessoa;",
  '```',
].join('\n');
const CONVERSA_LONGA = { id: ID(60), titulo: 'Horas da semana', agente: undefined, mensagens: [
  { role: 'user', texto: 'Resuma as horas lançadas esta semana por pessoa, com uma tabela e o que mudou em relação à semana passada.' },
  { role: 'assistant', texto: RESPOSTA_LONGA },
  { role: 'user', texto: 'Ótimo. E o Diego?' },
  { role: 'assistant', texto: 'O Diego ficou com o suporte porque estava de plantão. Na semana que vem ele volta para a integração.' },
] };
const comTema = (escuro) => async (p) => { if (escuro) await p.addInitScript(() => localStorage.setItem('revy-tema', 'dark')); };

test('coluna larga: em 1920 a conversa ocupa ≥ 75% da área à direita da barra, a caixa tem a largura da coluna e o texto para em ~100ch', sem, async (t) => {
  const r = await abrir(t, `/conversa?abrir=${ID(60)}`, { largura: 1920, altura: 1080, extras: [CONVERSA_LONGA] });
  await r.p.locator('#conversa .cv-tabela').waitFor();
  const m = await r.p.evaluate(() => {
    const caixa = (s) => document.querySelector(s).getBoundingClientRect();
    const rol = document.querySelector('#conversa'), cs = getComputedStyle(rol);
    const area = caixa('#painel-chat');
    const coluna = { x: caixa('#conversa').x + parseFloat(cs.paddingLeft), largura: rol.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) };
    const p = document.querySelector('.cv-msg.assistant .cv-corpo p');
    const ch = (() => { const s = document.createElement('span'); s.textContent = '0'.repeat(100); p.append(s); const w = s.getBoundingClientRect().width; s.remove(); return w; })();
    const user = [...document.querySelectorAll('.cv-msg.user .cv-corpo')].pop().getBoundingClientRect();
    return { area: area.width, areaX: area.x, coluna, composer: caixa('#chat-form'), codigo: caixa('.cv-msg.assistant .cv-corpo pre'), p: p.getBoundingClientRect().width, ch, user };
  });
  assert.ok(m.coluna.largura >= 0.75 * m.area, `coluna ${m.coluna.largura} de ${m.area}`);
  assert.ok(Math.abs(m.composer.width - m.coluna.largura) <= 16, `caixa ${m.composer.width} x coluna ${m.coluna.largura}`);
  assert.ok(Math.abs(m.composer.x - m.coluna.x) <= 16, 'caixa alinhada à coluna');
  assert.ok(m.p <= m.ch * 1.01, `parágrafo ${m.p} passa de 100ch (${m.ch})`);
  assert.ok(m.p > m.ch * 0.8, 'o parágrafo comprido chega perto de 100ch');
  assert.ok(m.codigo.width > m.p + 100, `o código (${m.codigo.width}) passa da medida do texto (${m.p})`);
  assert.ok(Math.abs(m.user.right - (m.coluna.x + m.coluna.largura)) <= 2, 'a fala do dono encosta à direita da coluna');
  assert.deepEqual(r.erros, []);
  // 390: the usual 16 margin.
  const cel = await abrir(t, `/conversa?abrir=${ID(60)}`, { largura: 390, altura: 844, extras: [CONVERSA_LONGA] });
  await cel.p.locator('#conversa .cv-tabela').waitFor();
  const pad = await cel.p.locator('#conversa').evaluate((e) => getComputedStyle(e).paddingLeft);
  assert.equal(Math.round(parseFloat(pad)), Math.round(16 * U));
});

test('coluna larga: prints com conversa longa (claro e escuro, 1920, 1440 e 390)', { ...sem, skip: !CHROME || !FOTOS, timeout: 120_000 }, async (t) => {
  for (const escuro of [false, true]) for (const [largura, altura] of [[1920, 1080], [1440, 900], [390, 844]]) {
    const r = await abrir(t, `/conversa?abrir=${ID(60)}`, { largura, altura, extras: [CONVERSA_LONGA], preparar: comTema(escuro) });
    await r.p.locator('#conversa .cv-tabela').waitFor();
    await r.p.locator('#conversa').evaluate((e) => { e.scrollTop = 0; });
    await r.p.waitForTimeout(300);
    await foto(r.p, `chat-largo-${escuro ? 'escuro' : 'claro'}-${largura}.png`);
  }
});

// ---- 19 Dec: the work block on the Developer card (approved mockup, state "Card in Check", "by task"
// variant). The done stages become the line "Understand · 9 steps ›" with the reply below; the running stage is the live block,
// with the agent's speeches as groups; the progress speech does not become a balloon; the card notice is a yellow line. ----
const MIN = 60_000;
const PASSO_EV = (id, rotulo, detalhe, ms, ok = true, saida = 'ok') => [{ tipo: 'passo', fase: 'inicio', id, rotulo, detalhe }, ...(ok === null ? [] : [{ tipo: 'passo', fase: 'fim', id, rotulo, ms, ok, saida }])];
const TURNO_FEITO = (desde, fim, etapa, passos) => ({ desde, fim, eventos: [{ tipo: 'inicio', t: desde }, { tipo: 'etapa', etapa }, ...passos.flatMap(([rotulo, detalhe, ms], i) => PASSO_EV(`${etapa}${i}`, rotulo, detalhe, ms)), { tipo: 'fim', ok: true, t: fim }] });
const ENTENDER = TURNO_FEITO(AGORA - 20 * MIN, AGORA - 19.5 * MIN, 'grill', [['Lendo arquivos', 'site/public/conversation.js', 500], ['Procurando nos arquivos', '"thinking"', 300], ['Lendo arquivos', 'ops/agent/steps.mjs', 400], ['Procurando nos arquivos', '"reasoning"', 300], ['Lendo arquivos', 'site/public/conversation.css', 400], ['Lendo as anotações', 'Projects/brain-motor/INSTRUCOES.md', 200], ['Rodando um comando', 'git log --oneline -5', 600], ['Lendo arquivos', 'site/DESIGN.md', 500], ['Montando o plano', '3 mudanças, 1 teste', 2400]]);
const FAZER = TURNO_FEITO(AGORA - 18 * MIN, AGORA - 15 * MIN, 'dev', [['Editando arquivos', 'ops/agent/steps.mjs', 700], ['Editando arquivos', 'site/public/conversation.js', 900], ['Editando arquivos', 'site/public/conversation.css', 500], ['Gerando o arquivo', 'site/public/pensamento.mjs', 400], ['Gerando o arquivo', 'site/public/pensamento.test.mjs', 400], ['Rodando um comando', 'node --test site/public/pensamento.test.mjs', 5800], ['Editando arquivos', 'site/public/pensamento.mjs', 300], ['Rodando um comando', 'node --test site/public/pensamento.test.mjs', 5500], ['Rodando um comando', 'git commit -m "Show model thinking live"', 900], ['Rodando um comando', 'git push', 2200]]);
const ERRO_DOS_TESTES = '✖ card.test.mjs › fraseDoPasso: rótulo antigo\n✖ trace.test.mjs › custo sem cache\n\n# pass 212\n# fail 2';
// The Check stage running: the speeches become groups, a step failed, the agent explained and went on.
const CONFERIR = (desde, { terminado = false } = {}) => [
  { tipo: 'inicio', t: desde }, { tipo: 'etapa', etapa: 'review' }, { tipo: 'pensamento', texto: 'O card pede o pensamento do modelo no chat enquanto ele roda. Começo pelo que mudou e pelos testes da área.' },
  { tipo: 'texto', texto: 'Rodando os testes do que mudou.' },
  ...PASSO_EV('c1', 'Procurando nos arquivos', '"pensamento" · *.test.mjs', 800), ...PASSO_EV('c2', 'Rodando um comando', 'node --test site/public/pensamento.test.mjs', 6200), ...PASSO_EV('c3', 'Lendo a saída de um comando', '14 testes · 14 ok', 400),
  { tipo: 'texto', texto: 'Testes passaram.' }, { tipo: 'texto', texto: 'Revisando o código.' },
  ...PASSO_EV('c4', 'Rodando um comando', 'git diff main --stat', 1100), ...PASSO_EV('c5', 'Lendo arquivos', 'site/public/conversation.js', 600),
  ...PASSO_EV('c6', 'Rodando um comando', 'node --test site/public/', 18_000, false, ERRO_DOS_TESTES),
  { tipo: 'texto', texto: 'Dois testes falharam e nenhum toca no que mudei. Rodo os mesmos na main para ver se já falhavam antes.' },
  ...PASSO_EV('c7', 'Rodando um comando', 'node --test site/public/ (na main)', 15_000), ...PASSO_EV('c8', 'Lendo arquivos', 'site/public/conversation.css', 400),
  ...PASSO_EV('c9', 'Usando o navegador', 'localhost:8080/conversa · 390 px', 3800, terminado ? true : null),
  ...(terminado ? [{ tipo: 'fim', ok: true, t: desde + 4 * MIN }] : []),
];
const AVISO_DA_MAIN = { texto: 'Os testes que falharam já falham na main; segui.', em: new Date(AGORA - MIN).toISOString(), interno: true };
const AVISO_DA_SKILL = { texto: 'Falta a skill frontend-design na VPS; a etapa design roda sem ela.', em: new Date(AGORA - 30 * MIN).toISOString(), interno: false };
const NO_CONFERIR = (card = {}) => CARD({ avisos: [AVISO_DA_MAIN, AVISO_DA_SKILL], etapas: [{ etapa: 'grill', estado: 'feita' }, { etapa: 'dev', estado: 'feita' }, { etapa: 'review', estado: 'agora' }, { etapa: 'pr', estado: 'falta' }] }, { titulo: 'Mostrar o pensamento do modelo', etapa: 'review', ...card });
const MSGS_DO_CARD = () => [
  falaT('user', 'Card #231: mostrar o pensamento do modelo enquanto ele roda.', AGORA - 21 * MIN),
  falaT('assistant', 'É uma tarefa rápida. Já vou fazer: mostrar o pensamento do modelo no chat enquanto ele roda. Se não for isso, me fala.', AGORA - 19.4 * MIN),
  falaT('assistant', '**Pronto: o pensamento aparece no chat enquanto o modelo roda.**\n\n- O bloco abre recolhido e conta os segundos.\n- Quando a resposta chega, ele fecha e vai para o resumo dos passos.\n- Testes novos em pensamento.test.mjs.', AGORA - 14.9 * MIN),
  // The midway speeches of Check, marked by the server as progress: none becomes a balloon.
  { ...falaT('assistant', 'Rodando os testes do que mudou.', AGORA - 70_000), andamento: true },
  { ...falaT('assistant', 'Revisando o código.', AGORA - 50_000), andamento: true },
];
const comTurnos = (turnos) => async (p) => { await p.route('**/api/agente/turnos**', (rota) => rota.fulfill({ contentType: 'application/json', body: JSON.stringify({ turnos }) })); };
const juntos = (...fs) => async (p) => { for (const f of fs) await f(p); };
async function abrirConferir(t, { largura = 1440, altura = 900, escuro = false, terminado = false } = {}) {
  const desde = AGORA - 74_000, msgs = MSGS_DO_CARD();
  if (terminado) msgs.push(falaT('assistant', '**Conferi: está pronto para você ver.** Dois testes falham também na main, então não são deste card. O bloco do pensamento abre e fecha certo em 390 px.', desde + 4.1 * MIN));
  // The last event has the server time, as in the steps file: time counts from the start of the turn.
  const vivo = CONFERIR(desde); vivo[vivo.length - 1] = { ...vivo.at(-1), t: AGORA - 3000 };
  const estado = { card: NO_CONFERIR(terminado ? { estado: 'pr-pronta', etapa: 'pr' } : {}), ...(!terminado && { passos: vivo }) };
  const turnos = [ENTENDER, FAZER, ...(terminado ? [{ desde, fim: desde + 4 * MIN, eventos: CONFERIR(desde, { terminado: true }) }] : [])];
  const andamento = terminado ? [] : [{ ...ETAPA_RODANDO[0], etapa: 'review', desde }];
  return abrir(t, DO_CARD, { largura, altura, andamento, preparar: juntos(comTema(escuro), comMensagens(estado, msgs), comTurnos(turnos)) });
}

test('bloco no card: a etapa que roda é o bloco vivo com grupos; as feitas são uma linha cada; fala de andamento não é balão; o aviso é uma linha', sem, async (t) => {
  const r = await abrirConferir(t);
  const bloco = r.p.locator('.cv-msg.digitando .cv-cartao.bt.ao-vivo');
  await bloco.locator('.bt-grupo').nth(2).waitFor({ timeout: 8000 });
  // Live top: the agent's face breathing, the stage and the sentence of the running step, with the detail in mono.
  assert.equal(await bloco.locator('.bt-av.vivo .ag-av img').count(), 1);
  assert.equal((await bloco.locator('.bt-etq').innerText()).trim(), 'Conferir ·');
  assert.equal(await bloco.locator('.cv-cartao-frase').innerText(), 'Usando o navegador…');
  assert.equal(await bloco.locator('.bt-det').innerText(), 'localhost:8080/conversa · 390 px');
  assert.match(await bloco.locator('.cv-cartao-tempo').innerText(), /^1 min$/, 'conta do começo do turno no servidor');
  // The groups: the speech in the title, the green result seal, the failure counted; only the current one open.
  const grupos = bloco.locator('.bt-grupo');
  // An element in the middle of a swap returns the text without the layout spaces: read until it is drawn.
  const nomes = await (await r.p.waitForFunction(() => { const l = [...document.querySelectorAll('.cv-msg.digitando .cv-cartao.bt.ao-vivo .bt-grupo > summary')]; return l.length >= 3 && l.every((x) => x.isConnected && x.getClientRects().length) && l.map((x) => x.innerText.replace(/\s+/g, ' ').trim()); })).jsonValue();
  assert.deepEqual(nomes, ['Rodando os testes do que mudou · 3 passos Testes passaram', 'Revisando o código · 3 passos 1 falhou', 'Dois testes falharam e nenhum toca no que mudei. Rodo os mesmos na main para ver se já falhavam antes · 3 passos']);
  assert.equal(await grupos.nth(0).locator('.bt-selo:not(.ruim)').count(), 1);
  assert.deepEqual(await grupos.evaluateAll((l) => l.map((d) => d.open)), [false, false, true]);
  assert.equal(await bloco.locator('.bt-pensamento').count(), 1);
  // The done stages: one line for each, without repeating the header, and the reply below.
  const linhas = r.p.locator('#conversa > .cv-msg.assistant:not(.digitando) .cv-cartao.bt.linha');
  await linhas.nth(1).waitFor({ timeout: 8000 });
  assert.deepEqual(await linhas.locator('.cv-cartao-frase').allInnerTexts(), ['Entender · 9 passos', 'Fazer · 10 passos']);
  // The progress speeches do not become balloons: the marked ones, which the block already shows as title, leave the conversation.
  for (const texto of ['Rodando os testes do que mudou.', 'Revisando o código.']) assert.equal(await r.p.locator('#conversa > .cv-msg.assistant:not(.digitando):visible', { hasText: texto }).count(), 0, texto);
  // The notice the pipeline resolved by itself goes into the block, discreet; the one that asks the owner is a yellow line below it.
  await bloco.locator('.bt-servidor .cv-passo.srv', { hasText: AVISO_DA_MAIN.texto }).waitFor({ timeout: 8000 });
  assert.equal(await bloco.locator('.bt-servidor .cv-passo.srv', { hasText: AVISO_DA_MAIN.texto }).count(), 1);
  const aviso = r.p.locator('#esteira-ponta .es-avisos');
  assert.equal(await aviso.locator('li').innerText(), AVISO_DA_SKILL.texto);
  const estilo = await aviso.evaluate((e) => ({ borda: getComputedStyle(e).borderTopWidth, fundo: getComputedStyle(e).backgroundColor, cor: getComputedStyle(e.querySelector('li')).color }));
  assert.equal(estilo.borda, '0px'); assert.equal(estilo.fundo, 'rgba(0, 0, 0, 0)');
  assert.notEqual(estilo.cor, await r.p.locator('#conversa').evaluate((e) => getComputedStyle(e).color), 'a linha tem a cor do aviso');
  assert.ok((await r.p.locator('#esteira-ponta .es-avisos h3').boundingBox()).height <= 1, 'o título "Avisos" fica só para o leitor de tela');
  // Groups open and close: the one with failure opens and shows "See error" with the output.
  await grupos.nth(1).locator(':scope > summary').click();
  const erro = grupos.nth(1).locator('.cv-passo.erro');
  await erro.locator('.cv-passo-saida > summary', { hasText: 'Ver erro' }).click();
  assert.match(await erro.locator('pre:not(.cv-passo-cmd)').innerText(), /fail 2/);
  r.p.repetirPassos = true; await r.p.waitForTimeout(1600); r.p.repetirPassos = false; // the remade block does not undo the choice
  assert.deepEqual(await bloco.locator('.bt-grupo').evaluateAll((l) => l.map((d) => d.open)), [false, true, true]);
  assert.equal(await bloco.locator('.cv-passo-saida.erro').evaluate((d) => d.open), true);
  await grupos.nth(2).locator(':scope > summary').click();
  // The choice is written on toggle, a moment after the click; from then on the reads do not undo it.
  await r.p.waitForFunction(() => !document.querySelectorAll('.cv-msg.digitando .cv-cartao.bt.ao-vivo .bt-grupo')[2].open, null, { timeout: 3000 });
  await r.p.waitForTimeout(800);
  assert.equal(await bloco.locator('.bt-grupo').nth(2).evaluate((d) => d.open), false);
  assert.equal(await r.p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.deepEqual(r.erros, []);
});

test('bloco no card: terminado, a etapa recolhe numa linha com a falha e o Trace, e a resposta fica embaixo', sem, async (t) => {
  const r = await abrirConferir(t, { terminado: true });
  const linhas = r.p.locator('#conversa > .cv-msg.assistant .cv-cartao.bt.linha');
  await linhas.nth(2).waitFor({ timeout: 8000 });
  const conferir = linhas.nth(2);
  assert.equal(await conferir.locator('.cv-cartao-frase').innerText(), 'Conferir · 9 passos');
  assert.equal(await conferir.locator('.cv-cartao-falhou').innerText(), '1 falhou');
  assert.equal(await conferir.locator('.cv-cartao-trace').count(), 1);
  assert.equal(await conferir.locator('.cv-cartao-passos').evaluate((d) => d.open), false, 'acabado, recolhido');
  assert.equal(await r.p.locator('.cv-msg.digitando').count(), 0);
  // Open, the finished one shows the groups closed, with each one's total.
  await conferir.locator('.cv-cartao-frase').click();
  await conferir.locator('.bt-grupo').nth(2).waitFor();
  assert.deepEqual(await conferir.locator('.bt-grupo').evaluateAll((l) => l.map((d) => d.open)), [false, false, false]);
  assert.deepEqual(r.erros, []);
});

test('bloco no card: a fala que chega depois não repete o cabeçalho da etapa de cima', sem, async (t) => {
  const msgs = [falaT('user', 'Card #231', AGORA - 21 * MIN), falaT('assistant', 'Vou fazer o pensamento aparecer na hora.', AGORA - 19.45 * MIN)];
  const estado = { card: NO_CONFERIR({ estado: 'pr-pronta', etapa: 'pr' }) };
  const r = await abrir(t, DO_CARD, { preparar: juntos(comMensagens(estado, msgs), comTurnos([ENTENDER])) });
  await r.p.locator('.cv-cartao.bt.linha').first().waitFor({ timeout: 8000 });
  msgs.push(falaT('assistant', 'É uma tarefa rápida. Já vou fazer.', AGORA - 19.4 * MIN));
  estado.card.card.atualizado = new Date(AGORA).toISOString(); // the card moved: the screen rereads the messages and the new one goes in by itself
  await r.p.locator('#conversa > .cv-msg.assistant', { hasText: 'É uma tarefa rápida' }).waitFor({ timeout: 15_000 });
  await r.p.waitForTimeout(800);
  assert.deepEqual(await r.p.locator('.cv-cartao.bt.linha .cv-cartao-frase').allInnerTexts(), ['Entender · 9 passos']);
  assert.deepEqual(r.erros, []);
});

// Screenshots of the card block: light and dark at 1920, 1440 and 390, mid-Check, with the error open and finished.
test('bloco no card: prints (meio do Conferir, com erro e terminado)', { ...sem, skip: !CHROME || !FOTOS, timeout: 240_000 }, async (t) => {
  for (const escuro of [false, true]) for (const [largura, altura] of [[1920, 1080], [1440, 900], [390, 844]]) {
    const nome = `${escuro ? 'escuro' : 'claro'}-${largura}`;
    const r = await abrirConferir(t, { largura, altura, escuro });
    const bloco = r.p.locator('.cv-msg.digitando .cv-cartao.bt.ao-vivo');
    await bloco.locator('.bt-grupo').nth(2).waitFor({ timeout: 8000 });
    await r.p.locator('.cv-cartao.bt.linha').nth(1).waitFor({ timeout: 8000 });
    await r.p.locator('#conversa').evaluate((e) => { e.scrollTop = e.scrollHeight; });
    await r.p.waitForTimeout(300);
    await foto(r.p, `bloco-dev-conferir-${nome}.png`);
    await bloco.locator('.bt-grupo').nth(1).locator(':scope > summary').click();
    await bloco.locator('.bt-grupo').nth(2).locator(':scope > summary').click();
    await bloco.locator('.cv-passo.erro .cv-passo-saida > summary').click();
    await bloco.locator('.cv-passo.erro pre:not(.cv-passo-cmd)').scrollIntoViewIfNeeded();
    await r.p.waitForTimeout(300);
    await foto(r.p, `bloco-dev-erro-${nome}.png`);
    const fim = await abrirConferir(t, { largura, altura, escuro, terminado: true });
    await fim.p.locator('.cv-cartao.bt.linha').nth(2).waitFor({ timeout: 8000 });
    await fim.p.locator('#conversa').evaluate((e) => { e.scrollTop = e.scrollHeight; });
    await fim.p.waitForTimeout(300);
    await foto(fim.p, `bloco-dev-terminado-${nome}.png`);
  }
});

// ---- 19 Dec, night: block v2 (the owner's screenshot on a Developer card in Do). The loose "Tests: 1 of 8 failed" card, the loose
// yellow lines and the raw command became noise outside the block; now everything the pipeline says about the work stays inside the
// agent's block, only once, and the command becomes a human sentence. Outside stay only the speeches, questions and the notice that asks the owner. ----
const SEGUI = 'Os testes que falharam já falham na main; segui.';
const NADA_LIGADO = 'Nenhum teste cobre o que esta volta mudou: a checagem não rodou nada. O último ticket roda os testes do card inteiro.';
const FALTA_SKILL = 'Falta a skill frontend-design na VPS; a etapa design roda sem ela.';
const UTIL = 'node --test ops/common/util.test.mjs 2>&1 | tail -12';
const LACO = 'for f in desktop/local/task.test.mjs ops/agent/model.test.mjs ops/files/files.test.mjs ops/files/design.test.mjs ops/files/documents.test.mjs ops/common/util.test.mjs ops/connections/composio-apps.test.mjs ops/company/brain.test.mjs; do echo "== $f"; node --test $f 2>&1 | tail -3; done';
const NM = 'ls node_modules >/dev/null 2>&1 && echo has-nm || echo no-nm';
const em = (min) => new Date(AGORA - min * MIN).toISOString();
const LINHA_E = (id, texto, min) => ({ id, texto, quando: em(min), etapa: true });
const CRITERIOS_8 = Array.from({ length: 8 }, (_, i) => ({ numero: i + 1, titulo: ['Abre o bloco', 'Mostra o pensamento', 'Recolhe no fim', 'Conta o tempo', 'O botão Trace abre', 'Funciona em 390 px', 'Tema escuro', 'Sem texto cru'][i], passou: i !== 4, evidencia: i === 4 ? 'O botão Trace não abre a janela no card terminado.' : 'conferido' }));
const ENT_V2 = TURNO_FEITO(AGORA - 44 * MIN, AGORA - 41 * MIN, 'grill', [['Lendo arquivos', 'site/public/conversation.js', 500], ['Montando o plano', '2 mudanças', 2400]]);
const FAZ1_V2 = TURNO_FEITO(AGORA - 40 * MIN, AGORA - 35 * MIN, 'dev', [['Editando arquivos', 'site/public/conversation.js', 700], ['Rodando um comando', 'node --test site/public/trace.test.mjs 2>&1 | tail -20', 5800], ['Rodando um comando', 'git status --short', 300]]);
const QA_V2 = TURNO_FEITO(AGORA - 32 * MIN, AGORA - 25.5 * MIN, 'qa', [['Usando o navegador', 'localhost:8080/conversa', 3800], ['Usando o navegador', 'localhost:8080/conversa · 390 px', 4100]]);
const FAZ2_V2 = TURNO_FEITO(AGORA - 24 * MIN, AGORA - 20 * MIN, 'dev', [['Lendo arquivos', 'site/public/trace-dialog.mjs', 400], ['Editando arquivos', 'site/public/trace-dialog.mjs', 900]]);
// The running Do: one done group and the current one, with the three commands of the screenshot (the last still running).
const FAZ3_V2 = (desde) => [
  { tipo: 'inicio', t: desde }, { tipo: 'etapa', etapa: 'dev' }, { tipo: 'pensamento', texto: 'O revisor apontou o Trace. Confiro o que mudou e rodo os testes da área.' },
  { tipo: 'texto', texto: 'Vou conferir o que o revisor apontou no Trace.' },
  ...PASSO_EV('f1', 'Lendo arquivos', 'site/public/trace-dialog.mjs', 400), ...PASSO_EV('f2', 'Procurando nos arquivos', '"abrirTrace"', 300), ...PASSO_EV('f3', 'Editando arquivos', 'site/public/conversation.js', 800),
  ...PASSO_EV('f4', 'Rodando um comando', 'git diff --stat origin/main...HEAD | tail -30', 700), ...PASSO_EV('f5', 'Lendo arquivos', 'site/public/conversation.css', 300), ...PASSO_EV('f6', 'Editando arquivos', 'site/public/conversation.css', 600),
  { tipo: 'texto', texto: 'O código voltou a ser idêntico ao da main nos testes; rodo os da área.' },
  ...PASSO_EV('f7', 'Rodando um comando', NM, 200, true, 'has-nm'), ...PASSO_EV('f8', 'Rodando um comando', UTIL, 59_600, true, '# pass 31\n# fail 0'), ...PASSO_EV('f9', 'Rodando um comando', LACO, 0, null),
];
const MSGS_V2 = () => [
  falaT('user', 'Card #240: o Trace do card terminado não abre.', AGORA - 45 * MIN),
  falaT('assistant', 'É uma tarefa rápida. Já vou fazer: o Trace do card terminado abrir. Se não for isso, me fala.', AGORA - 40.9 * MIN),
  falaT('assistant', 'Pronto: o Trace abre de novo no card terminado.', AGORA - 34.9 * MIN),
  falaT('assistant', 'Testei como você usaria: 7 de 8 ok. O botão Trace não abre a janela no card terminado.', AGORA - 25.4 * MIN),
  falaT('assistant', '**Arrumei o Trace no card terminado.** O botão chama a janela com o turno lido do arquivo, e o teste novo cobre o caso.', AGORA - 19.9 * MIN),
];
function cardDoPrint(numero = 7, conversaId = ID(7)) {
  return CARD({
    etapas: [{ etapa: 'grill', estado: 'feita' }, { etapa: 'dev', estado: 'agora' }, { etapa: 'qa', estado: 'feita' }, { etapa: 'review', estado: 'falta' }, { etapa: 'pr', estado: 'falta' }],
    criterios: CRITERIOS_8, prints: ['c5.png'], relatorios: { qa: em(25.6), review: null, rodadaQa: 1, rodadaReview: 0 },
    arquivos: { decisoes: '', spec: '# Trace', qa: 'x', review: '' },
    andamento: [LINHA_E('l1', 'Rodando os testes do que mudou.', 34.5), LINHA_E('l2', 'Testes passaram.', 33.9), LINHA_E('l3', 'Testando como um usuário.', 32), LINHA_E('l4', 'O teste achou 1 problema. Voltei para arrumar.', 25.5), LINHA_E('l5', 'Rodando os testes do que mudou.', 19.6)],
    avisos: [{ texto: NADA_LIGADO, em: em(19.5), interno: true }, { texto: SEGUI, em: em(34), interno: true }, { texto: FALTA_SKILL, em: em(44), interno: false }],
  }, { numero, conversa: conversaId, titulo: 'O Trace do card terminado não abre', etapa: 'dev' });
}
// The card `id` messages come from the list; the stored turns and the live steps of the running Do.
const comMensagensDe = (id, estado, msgs) => async (p) => {
  await stubEsteira(estado)(p);
  await p.route((u) => new URL(u).pathname === '/api/conversas' && /agente=/.test(u), async (x) => {
    const resposta = await x.fetch(), corpo = await resposta.json();
    for (const c of corpo.conversas) if (c.id === id) c.mensagens = msgs.map((m) => ({ ...m }));
    await x.fulfill({ response: resposta, json: corpo });
  });
};
async function abrirDoPrint(t, { largura = 1440, altura = 900, escuro = false, agente = 'desenvolvedor-2', id = ID(7), maisAgentes, extras } = {}) {
  const desde = AGORA - 2 * MIN, vivo = FAZ3_V2(desde); vivo[vivo.length - 1] = { ...vivo.at(-1), t: AGORA - 2000 };
  const estado = { card: cardDoPrint(7, id), passos: vivo };
  return abrir(t, `/conversa?agente=${agente}&abrir=${id}`, { largura, altura, maisAgentes, extras, andamento: [{ conversa: id, texto: 'prompt da etapa', agente, card: 7, etapa: 'dev', desde }],
    preparar: juntos(comTema(escuro), comMensagensDe(id, estado, MSGS_V2()), comTurnos([ENT_V2, FAZ1_V2, QA_V2, FAZ2_V2])) });
}
const blocoVivo = (p) => p.locator('.cv-msg.digitando .cv-cartao.bt.ao-vivo');
const linhasFeitas = (p) => p.locator('#conversa > .cv-msg.assistant:not(.digitando) .cv-cartao.bt.linha');
async function esperarDoPrint(p) {
  await blocoVivo(p).locator('.bt-grupo').nth(1).waitFor({ timeout: 8000 });
  await linhasFeitas(p).nth(3).waitFor({ timeout: 8000 });
  await p.waitForFunction(() => document.querySelectorAll('.cv-cartao.bt .bt-selo-srv:not([hidden])').length >= 1, null, { timeout: 8000 });
}
// What is left loose in the conversation, outside speeches and blocks: test card, review card, progress line and notice.
const soltos = (p) => p.evaluate(() => [...document.querySelectorAll('#conversa .es-qa, #conversa .es-review, #conversa > .es-andamento, #esteira-ponta .es-avisos li')].filter((e) => e.getClientRects().length).map((e) => e.innerText.trim()));

async function conferirDoPrint(r) {
  await esperarDoPrint(r.p);
  // Nothing loose: neither the "Tests" card nor the pipeline lines; only the notice that asks the owner.
  assert.deepEqual(await soltos(r.p), [FALTA_SKILL]);
  // The collapsed QA block shows the problem seal; open, the tests line with "See error" and the criterion that failed.
  const feitas = linhasFeitas(r.p);
  assert.deepEqual(await feitas.locator('.cv-cartao-frase').allInnerTexts(), ['Entender · 2 passos', 'Fazer · 3 passos', 'Testar · 2 passos', 'Fazer · 2 passos']);
  const qa = feitas.nth(2);
  assert.equal(await qa.locator('.bt-selo-srv').innerText(), 'testes: 1 falhou');
  assert.equal(await feitas.nth(1).locator('.bt-selo-srv').isVisible(), false, 'verde não ganha selo');
  await qa.locator('.cv-cartao-frase').click();
  const srv = qa.locator('.bt-servidor');
  await srv.waitFor();
  assert.deepEqual(await srv.locator(':scope > li .cv-passo-nome').allInnerTexts(), ['Testando como um usuário.', 'Testes: 8 critérios, 1 falhou', 'O teste achou 1 problema. Voltei para arrumar.']);
  const linhaQa = srv.locator(':scope > li', { hasText: 'Testes: 8 critérios' });
  await linhaQa.locator('.cv-passo-saida > summary', { hasText: 'Ver erro' }).click();
  assert.match(await linhaQa.locator('.bt-criterios li').first().innerText(), /C5 O botão Trace abre[\s\S]*não abre a janela/);
  // The internal notices: each once, in the block of the turn where they happened.
  await feitas.nth(1).locator('.cv-cartao-frase').click();
  await feitas.nth(1).locator('.bt-servidor').waitFor(); // the content enters on toggle, which comes after the click
  assert.equal(await feitas.nth(1).locator('.bt-servidor li', { hasText: SEGUI }).count(), 1);
  await feitas.nth(3).locator('.cv-cartao-frase').click();
  await feitas.nth(3).locator('.bt-servidor').waitFor();
  assert.equal(await feitas.nth(3).locator('.bt-servidor li', { hasText: 'Nenhum teste cobre' }).count(), 1);
  assert.equal(await r.p.locator('.bt-servidor li', { hasText: SEGUI }).count(), 1, 'o aviso aparece uma vez só na conversa');
  // The live block: the raw command does not appear as detail; it becomes a human sentence, and the command stays in "see command".
  const vivo = blocoVivo(r.p);
  assert.equal(await vivo.locator('.cv-cartao-frase').innerText(), 'Rodando testes…');
  assert.equal(await vivo.locator('.bt-det').innerText(), '8 arquivos');
  const nomes = await vivo.locator('.bt-grupo.atual .cv-passo').evaluateAll((l) => l.map((li) => [li.querySelector('.cv-passo-nome').innerText, li.querySelector('.cv-passo-detalhe')?.innerText ?? '']));
  assert.deepEqual(nomes, [['Conferindo as dependências', ''], ['Rodando testes', 'util.test.mjs'], ['Rodando testes…', '8 arquivos']]);
  assert.equal(await vivo.locator('.cv-passo-detalhe', { hasText: /2>&1|node_modules|for f in/ }).count(), 0);
  const util = vivo.locator('.bt-grupo.atual .cv-passo').nth(1);
  await util.locator('.cv-passo-saida > summary').click();
  assert.equal(await util.locator('pre.cv-passo-cmd').innerText(), `$ ${UTIL}`);
  // The step time stays at the right end of the line.
  // Measured together, inside the page: the live block redraws itself and, between two measures, the element may have already left.
  const folga = await vivo.evaluate((bloco) => { const li = bloco.querySelectorAll('.bt-grupo.atual .cv-passo')[1], [linha, tempo] = ['.cv-passo-linha', '.cv-passo-tempo'].map((c) => li.querySelector(c).getBoundingClientRect()); return tempo.width ? Math.abs(linha.right - tempo.right) : null; });
  assert.ok(folga !== null && folga <= 2, `tempo alinhado à direita (${folga})`);
  assert.equal(await r.p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.deepEqual(r.erros, []);
}

test('bloco v2: card do Desenvolvedor como no print do dono, sem cartão nem aviso solto fora do bloco', { ...sem, timeout: 90_000 }, async (t) => {
  await conferirDoPrint(await abrirDoPrint(t));
});

test('bloco v2: um agente novo, de id inventado, ganha o mesmo bloco (nada por nome de agente)', { ...sem, timeout: 90_000 }, async (t) => {
  const id = ID(41), agente = 'zq-inventado-41';
  const maisAgentes = { [agente]: { personagem: 'financas', instrucoes: '', contas: [], nome: 'Zeca', faz: 'Testa coisas', criadoEm: '2026-12-19T00:00:00Z', esteira: { chat: false, etapas: { grill: true, dev: true, qa: true } } } };
  await conferirDoPrint(await abrirDoPrint(t, { agente, id, maisAgentes, extras: [{ id, titulo: 'O Trace do card terminado não abre', agente, mensagens: [{ role: 'user', texto: 'x' }] }] }));
});

// The top of what was tapped, measured on screen, after the content went in and the conversation reacted.
// Only the measure of an attached node counts. The live block rebuilds what is inside on each read with a new event (atualizarCartao), and the
// stub returns the events on every 250 ms read. Playwright finds the node and measures in two trips (evaluate and evaluateAll): when the
// rebuild fell in between, it measured the already detached node (top 0) and the test failed with "closing does not jump", with the new collapsible in place.
// Detached node: find again (the locator resolves again) and measure what is on screen.
// `medir` returns null with the node detached.
const doLigado = async (medir) => {
  for (let i = 0; i < 20; i++) { const r = await medir(); if (r !== null) return r; }
  throw new Error('o nó não parou ligado em 20 tentativas');
};
const topoDe = (l) => doLigado(() => l.evaluate((e) => (e.isConnected ? e.getBoundingClientRect().top : null)));
// The top of the collapsible at the click, read from the click target itself (the node that existed at that time).
const marcarTopoNoClique = (p) => p.evaluate(() => document.addEventListener('click', (e) => { window.__topoNoClique = e.target.closest('summary')?.getBoundingClientRect().top; }, { once: true, capture: true }));
test('bloco v2: abrir um recolhível deixa o que foi clicado no lugar e abre para baixo, também com a conversa no fim', { ...sem, timeout: 90_000 }, async (t) => {
  const r = await abrirDoPrint(t, { altura: 800 });
  await esperarDoPrint(r.p);
  r.p.repetirPassos = true; // the block remakes itself nonstop, as with steps arriving
  await r.p.locator('#conversa').evaluate((e) => { e.scrollTop = e.scrollHeight; });
  await r.p.waitForTimeout(300);
  for (const alvo of [linhasFeitas(r.p).nth(3).locator('.cv-cartao-topo'), linhasFeitas(r.p).nth(2).locator('.cv-cartao-topo'), blocoVivo(r.p).locator('.bt-grupo').first().locator(':scope > summary')]) {
    // What counts is where the collapsible was AT THE CLICK. Measuring before the click failed sometimes: the end of the conversation (stuck) moves on
    // each new step and Playwright's click still scrolls the target to the middle when it is not stable; the top read before got stale.
    await marcarTopoNoClique(r.p);
    await alvo.click({ position: { x: 60, y: 10 } });
    const antes = await r.p.evaluate(() => window.__topoNoClique);
    await r.p.waitForTimeout(700); // the live block is remade several times here
    const depois = await topoDe(alvo);
    assert.ok(Math.abs(depois - antes) <= 2, `o recolhível ${await alvo.innerText().then((x) => x.slice(0, 30))} ficou no lugar (${antes} → ${depois})`);
    const aberto = await doLigado(() => alvo.evaluate((s) => { if (!s.isConnected) return null; const d = s.closest('details'); const dentro = d.querySelector(':scope > :not(summary)'); return { open: d.open, abaixo: dentro ? dentro.getBoundingClientRect().top >= s.getBoundingClientRect().bottom - 1 : true }; }));
    assert.deepEqual(aberto, { open: true, abaixo: true });
    // Closing does not jump either: the collapsible stays where it was.
    await marcarTopoNoClique(r.p);
    await alvo.click({ position: { x: 60, y: 10 } });
    const antes2 = await r.p.evaluate(() => window.__topoNoClique);
    await r.p.waitForTimeout(400);
    assert.ok(Math.abs((await topoDe(alvo)) - antes2) <= 2, 'fechar não pula');
  }
  assert.deepEqual(r.erros, []);
});

// The conversation pane does not scroll hidden: what is absolute inside the conversation (the cards' .visually-hidden labels) stays
// tied to its scroll, and <main> cuts instead of scrolling. Before, <main> with overflow:hidden gained thousands of px of spare
// (8,856 in a long conversation) and a scrollIntoView scrolled it: the message field stopped in the middle of the screen.
test('conversa longa: o painel não rola escondido e o campo fica embaixo, mesmo com scrollIntoView, em 1440 e 390', { ...sem, timeout: 90_000 }, async (t) => {
  for (const [largura, altura] of [[1440, 800], [390, 844]]) {
    const r = await abrirDoPrint(t, { largura, altura });
    await esperarDoPrint(r.p);
    const medir = () => r.p.evaluate(() => {
      const w = document.querySelector('#workspace'), campo = document.querySelector('.cv-composer').getBoundingClientRect();
      return { sobra: w.scrollHeight - w.clientHeight, rolado: w.scrollTop, campoNoFim: innerHeight - campo.bottom < 40 && campo.bottom <= innerHeight };
    });
    assert.deepEqual(await medir(), { sobra: 0, rolado: 0, campoNoFim: true }, `${largura}: sem sobra escondida`);
    // The worst case: scroll to the last hidden label, to the top of the conversation and tell <main> to scroll by code.
    await r.p.evaluate(() => {
      [...document.querySelectorAll('#conversa .visually-hidden')].at(-1)?.scrollIntoView({ block: 'start' });
      document.querySelector('#conversa .cv-cartao-topo')?.scrollIntoView({ block: 'end' });
      document.querySelector('#workspace').scrollTop = 5000;
    });
    assert.deepEqual(await medir(), { sobra: 0, rolado: 0, campoNoFim: true }, `${largura}: o campo não sai do lugar`);
    await foto(r.p, `campo-no-fim-${largura}.png`);
    assert.deepEqual(r.erros, []);
  }
});

test('bloco v2: clique de mouse num recolhível não deixa anel; pelo Tab, um anel só', { ...sem, timeout: 60_000 }, async (t) => {
  const r = await abrirDoPrint(t);
  await esperarDoPrint(r.p);
  const topo = linhasFeitas(r.p).nth(2).locator('.cv-cartao-topo');
  await topo.click({ position: { x: 60, y: 10 } });
  await r.p.keyboard.press('Shift'); // the screenshot shortcut lit the keyboard ring on whatever had stayed focused
  assert.equal(await r.p.evaluate(() => Boolean(document.querySelector('#conversa :focus-visible'))), false, 'o clique não deixa foco de teclado na conversa');
  // By keyboard: from Trace (inside the line) backwards reaches the collapsible, with the dashboard ring and without --ring added.
  await topo.locator('.cv-cartao-trace').focus();
  await r.p.keyboard.press('Shift+Tab');
  assert.equal(await topo.evaluate((e) => e === document.activeElement && e.matches(':focus-visible')), true);
  const anel = await topo.evaluate((e) => { const s = getComputedStyle(e); return { estilo: s.outlineStyle, largura: s.outlineWidth, sombra: s.boxShadow }; });
  assert.deepEqual(anel, { estilo: 'solid', largura: '2px', sombra: 'none' });
});

test('bloco v2: a frase do topo fica legível; o detalhe encolhe antes e some em tela estreita', { ...sem, timeout: 60_000 }, async (t) => {
  for (const [largura, altura] of [[1440, 900], [390, 844]]) {
    const r = await abrirDoPrint(t, { largura, altura });
    await esperarDoPrint(r.p);
    const vivo = blocoVivo(r.p);
    const medida = await vivo.evaluate((b) => { const f = b.querySelector('.bt-frase'), d = b.querySelector('.bt-det'); return { cortada: f.scrollWidth > f.clientWidth + 1, texto: f.innerText.replace(/\s+/g, ' ').trim(), det: d.getClientRects().length ? d.getBoundingClientRect().width : 0 }; });
    assert.equal(medida.cortada, false, `${largura}: a frase não corta`);
    assert.equal(medida.texto, 'Fazer · Rodando testes…');
    if (largura === 390) assert.equal(medida.det, 0, 'em 390 o detalhe some');
    else assert.ok(medida.det > 20, 'em 1440 o detalhe aparece');
  }
});

// Screenshots of block v2: the scenario of the owner's screenshot, light and dark at 1920, 1440 and 390 (collapsed at the end of the conversation and with the
// QA block open). The same names run on main give the "before".
test('bloco v2: prints do cenário do print do dono', { ...sem, skip: !CHROME || !FOTOS, timeout: 300_000 }, async (t) => {
  for (const escuro of [false, true]) for (const [largura, altura] of [[1920, 1080], [1440, 900], [390, 844]]) {
    const nome = `${escuro ? 'escuro' : 'claro'}-${largura}`;
    const r = await abrirDoPrint(t, { largura, altura, escuro });
    await blocoVivo(r.p).locator('.bt-grupo').nth(1).waitFor({ timeout: 8000 });
    await linhasFeitas(r.p).nth(3).waitFor({ timeout: 8000 });
    await r.p.waitForTimeout(1500);
    await r.p.locator('#conversa').evaluate((e) => { e.scrollTop = e.scrollHeight; });
    await r.p.waitForTimeout(300);
    await foto(r.p, `fim-${nome}.png`);
    const qa = linhasFeitas(r.p).nth(2);
    await qa.scrollIntoViewIfNeeded();
    await qa.locator('.cv-cartao-topo').click({ position: { x: 60, y: 10 } });
    await r.p.waitForTimeout(500);
    const erro = qa.locator('.cv-passo-saida > summary', { hasText: 'Ver erro' });
    if (await erro.count()) { await erro.click(); await r.p.waitForTimeout(300); }
    await foto(r.p, `qa-aberto-${nome}.png`);
  }
});

// ---- Hunt for blink and jump (19 Dec, night): a whole stage, frame by frame. Steps arrive one by one, the stage ends, its
// speech enters, the card moves and the pipeline says the result. A recorder on the page notes, on each frame, what is visible in the conversation and
// the distance from the end; nothing can vanish and return, nothing appears twice, and whoever is at the end stays at the end. ----
// The Do steps arrive bit by bit: each read returns what arrived since `desde`, like the server.
const passosAosPoucos = (estado) => async (p) => {
  await p.route('**/api/agente/passos**', (rota) => {
    const desde = new URL(rota.request().url()).searchParams.get('desde'), todos = estado.passos;
    const eventos = desde === '-1' ? [] : desde === 'turno' ? todos : todos.slice(Number(desde) || 0);
    return rota.fulfill({ contentType: 'application/json', body: JSON.stringify({ pos: todos.length, eventos }) });
  });
};
for (const [nome, opcoes] of [['1440 claro', { largura: 1440, altura: 900 }], ['390 escuro', { largura: 390, altura: 844, escuro: true }]]) test(`bloco v2: a etapa inteira, do primeiro passo ao resultado da esteira, sem pisca, sem pulo e sem repetir (${nome})`, { ...sem, timeout: 120_000 }, async (t) => {
  const id = ID(7), agente = 'desenvolvedor-2', desde = AGORA - 2 * MIN;
  const todos = FAZ3_V2(desde), estado = { card: cardDoPrint(7, id), passos: todos.slice(0, 6) };
  const msgs = MSGS_V2(), turnos = [ENT_V2, FAZ1_V2, QA_V2, FAZ2_V2], andamento = [{ conversa: id, texto: 'prompt da etapa', agente, card: 7, etapa: 'dev', desde }];
  const r = await abrir(t, `/conversa?agente=${agente}&abrir=${id}`, { ...opcoes, andamento,
    preparar: juntos(comTema(opcoes.escuro), async (p) => { await p.addInitScript(GRAVADOR); }, comMensagensDe(id, estado, msgs), passosAosPoucos(estado), comTurnos(turnos)) });
  await blocoVivo(r.p).waitFor({ timeout: 8000 });
  await linhasFeitas(r.p).nth(3).waitFor({ timeout: 8000 });
  await r.p.waitForTimeout(1200);
  const pasta = FOTOS && join(FOTOS, 'caca', nome.replace(' ', '-'));
  let n = 0; const quadro = async (rotulo) => { if (!pasta) return; mkdirSync(pasta, { recursive: true }); await r.p.screenshot({ path: join(pasta, `${String(n++).padStart(2, '0')}-${rotulo}.png`) }); };
  await quadro('aberto');
  // The steps arrive one by one.
  for (let i = 6; i <= todos.length; i++) { estado.passos = todos.slice(0, i); await r.p.waitForTimeout(800); await quadro(`passo-${i}`); }
  // The stage ends: the last step closes, the server drops the turn, the speech and stored turn go in and the card moves to QA.
  const fimEm = Date.now();
  estado.passos = [...todos.slice(0, -1), ...PASSO_EV('f9', 'Rodando um comando', LACO, 12_000, true, '# pass 210'), { tipo: 'texto', texto: 'Tudo verde; mando para o teste.' }, { tipo: 'fim', ok: true, t: fimEm }];
  await r.p.waitForTimeout(900);
  turnos.push({ desde, fim: fimEm, eventos: estado.passos });
  msgs.push(falaT('assistant', 'Arrumei e os testes da área passaram. Mando para o teste como você usaria.', fimEm + 500));
  const card = cardDoPrint(7, id);
  card.card = { ...card.card, etapa: 'qa', atualizado: new Date(fimEm).toISOString() };
  card.etapas = card.etapas.map((e) => (e.etapa === 'dev' ? { ...e, estado: 'feita' } : e.etapa === 'qa' ? { ...e, estado: 'agora' } : e));
  card.andamento = [...card.andamento, LINHA_E('l6', 'Testes passaram.', -0.2)];
  estado.card = card;
  andamento.splice(0);
  for (let i = 0; i < 12; i++) { await r.p.waitForTimeout(400); await quadro(`fim-${i}`); }
  await r.p.locator('.cv-msg.assistant .cv-corpo', { hasText: 'Mando para o teste' }).waitFor({ timeout: 8000 });
  // The pipeline's new result goes into the Do block that just became a line.
  await r.p.waitForTimeout(3500);
  await quadro('depois');
  const quadros = await r.p.evaluate(() => window.__quadros);
  const a = analisarQuadros(quadros);
  if (pasta) writeFileSync(join(pasta, 'quadros.json'), JSON.stringify({ analise: a, quadros }, null, 1));
  assert.deepEqual(a.piscas, [], 'nada some e volta');
  assert.deepEqual(a.duplas, [], 'nada aparece duas vezes');
  assert.deepEqual(a.foraDoFim, [], 'quem está no fim continua no fim');
  assert.equal(a.cru, 0, 'sem JSON, markdown ou id cru');
  assert.equal(await r.p.locator('.cv-msg.digitando').count(), 0);
  assert.equal(await linhasFeitas(r.p).count(), 5, 'o Fazer que acabou virou a quinta linha');
  assert.deepEqual(await soltos(r.p), [FALTA_SKILL]);
  assert.equal(await r.p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.deepEqual(r.erros, []);
});

test('bloco v2: recarregar no meio do Fazer volta igual: o bloco vivo, as linhas e nada solto, sem pisca na abertura', { ...sem, timeout: 90_000 }, async (t) => {
  const r = await abrirDoPrint(t);
  await r.p.addInitScript(GRAVADOR);
  await esperarDoPrint(r.p);
  const antes = await r.p.evaluate(() => [...document.querySelectorAll('#conversa .cv-cartao.bt .cv-cartao-frase')].map((e) => e.innerText));
  await r.p.reload();
  await esperarDoPrint(r.p);
  await r.p.waitForTimeout(1500);
  assert.deepEqual(await r.p.evaluate(() => [...document.querySelectorAll('#conversa .cv-cartao.bt .cv-cartao-frase')].map((e) => e.innerText)).then((l) => l.slice(0, 4)), antes.slice(0, 4));
  const a = analisarQuadros(await r.p.evaluate(() => window.__quadros));
  assert.deepEqual(a.piscas, [], 'nada some e volta na abertura');
  assert.deepEqual(a.duplas, []);
  assert.deepEqual(await soltos(r.p), [FALTA_SKILL]);
  assert.deepEqual(r.erros, []);
});

// Delivery photos (AGENTE_FOTOS=<folder>): the stopped card, Cancel card in the card menu and rename, light and dark, 1440 and 390.
test('fotos: card parado, Cancelar card no menu e renomear, claro e escuro, 1440 e 390', { ...sem, skip: !CHROME || !FOTOS, timeout: 180_000 }, async (t) => {
  const PARADO = CARD({ podeRetomar: true, etapas: [{ etapa: 'grill', estado: 'feita' }, { etapa: 'produto', estado: 'feita' }, { etapa: 'dev', estado: 'agora' }, { etapa: 'pr', estado: 'falta' }] }, { estado: 'travou', motivo: 'Você parou o card.', parado: true, esperandoVoce: true });
  for (const tema of ['claro', 'escuro']) for (const [largura, altura] of [[1440, 900], [390, 844]]) {
    const escuro = async (p) => { if (tema === 'escuro') await p.addInitScript(() => localStorage.setItem('revy-tema', 'dark')); };
    const sufixo = `${tema}-${largura}.png`;
    // Running: Stop is every agent's.
    const rodando = await abrir(t, DO_CARD, { largura, altura, andamento: ETAPA_RODANDO, preparar: async (p) => { await escuro(p); await stubEsteira({ card: CARD(), passos: [{ tipo: 'inicio' }, { tipo: 'etapa', etapa: 'dev' }, { tipo: 'passo', fase: 'inicio', id: 'a', rotulo: 'Rodando os testes' }] })(p); } });
    await rodando.p.locator('#cancelar').waitFor({ state: 'visible' });
    await rodando.p.locator('#cancelar').hover();
    await foto(rodando.p, `parar-rodando-${sufixo}`);
    await abrirPassos(rodando);
    await rodando.p.locator('#faixa-esteira').getByRole('button', { name: 'Cancelar card', exact: true }).click();
    await rodando.p.getByRole('button', { name: 'Confirmar: cancelar o card?' }).waitFor();
    await foto(rodando.p, `cancelar-no-menu-${sufixo}`);
    // Stopped: waits for you, with the note and Resume.
    const parado = await abrir(t, DO_CARD, { largura, altura, preparar: async (p) => { await escuro(p); await stubEsteira({ card: PARADO })(p); } });
    await parado.p.locator('#esteira-ponta .es-retomar', { hasText: 'ou escreva abaixo o que mudar' }).waitFor();
    await foto(parado.p, `card-parado-${sufixo}`);
    // Rename in the bar (on mobile, the bar is the drawer).
    const r = await abrir(t, `/conversa?agente=financas&abrir=${ID(3)}`, { largura, altura, preparar: escuro });
    if (largura < 760) { await r.p.locator('#sb-abrir').click(); await r.p.locator('.hist-item', { hasText: 'Fechar o mês' }).waitFor({ state: 'visible' }); }
    else await r.p.locator('.hist-item', { hasText: 'Fechar o mês' }).hover();
    await foto(r.p, `renomear-botao-${sufixo}`);
    await lapis(r.p, 'Fechar o mês').click();
    await r.p.locator('.hist-renomear-campo').fill('Fechamento de novembro');
    await foto(r.p, `renomear-campo-${sufixo}`);
    await r.p.keyboard.press('Enter');
    await r.p.locator('.hist-titulo', { hasText: 'Fechamento de novembro' }).waitFor();
    await foto(r.p, `renomear-salvo-${sufixo}`);
    assert.deepEqual([...rodando.erros, ...parado.erros, ...r.erros], []);
  }
});

// ---- Equal agents, item 1: the same queue in every agent, with attachment on the item and the clip free during the turn ----
// Invented id agents: a common one and one with a pipeline. No agent name decides anything. Screenshots: FILA_FOTOS=<folder>.
const FILA_FOTOS = process.env.FILA_FOTOS;
const fotoDaFila = async (p, nome) => {
  if (!FILA_FOTOS) return;
  mkdirSync(FILA_FOTOS, { recursive: true });
  const largura = p.viewportSize().width;
  await p.screenshot({ path: join(FILA_FOTOS, `${nome}-1440.png`) });
  await p.setViewportSize({ width: 390, height: 844 }); await p.waitForTimeout(150);
  await p.screenshot({ path: join(FILA_FOTOS, `${nome}-390.png`) });
  await p.setViewportSize({ width: largura, height: 900 }); await p.waitForTimeout(150);
};
// A real image (a piece of the screen itself), for the thumbnail to appear in the screenshot.
const pngDaFila = async (p) => ({ name: 'tela.png', mimeType: 'image/png', buffer: await p.screenshot({ clip: { x: 0, y: 0, width: 320, height: 200 } }) });
const COMUM_INVENTADO = { 'zq-ajudante-4': { personagem: 'financas', instrucoes: '', contas: [], nome: 'Ajudante', faz: 'Ajuda no que vier', criadoEm: '2026-12-06T00:00:00Z' } };
const DEV_INVENTADO = { 'zq-obra-8': { personagem: 'trabalho', instrucoes: '', contas: [], nome: 'Obra', faz: 'Do pedido à PR', criadoEm: '2026-12-06T00:00:00Z', esteira: { chat: false, etapas: { grill: true, produto: true, dev: true } } } };
const CARD_INVENTADO = { id: ID(42), titulo: 'Trocar o botão', agente: 'zq-obra-8', mensagens: [{ role: 'user', texto: 'Trocar o botão' }] };

test('fila igual (comum, agente inventado): clipe livre no turno, 2 itens com anexo, Editar devolve texto e anexo, Tirar tira, e o anexo vai quando o item roda', { ...sem, timeout: 90_000 }, async (t) => {
  const r = await abrir(t, '/conversa?agente=zq-ajudante-4', { maisAgentes: COMUM_INVENTADO });
  let soltar; r.travar(() => new Promise((ok) => { soltar = ok; }));
  await r.p.locator('#pedido').fill('Monte o relatório do mês');
  await r.p.locator('#enviar').click();
  await r.p.locator('.cv-msg.digitando').waitFor();
  // The clip stays free with the agent working.
  assert.equal(await r.p.locator('#anexar').isDisabled(), false, 'clipe livre durante o turno');
  await r.p.locator('#arquivo').setInputFiles(await pngDaFila(r.p));
  await r.p.locator('#anexos .cv-anexo.ok').waitFor();
  await fotoDaFila(r.p, 'clipe-ativo-no-turno');
  await r.p.locator('#pedido').fill('Use esta tela como base');
  await r.p.keyboard.press('Enter');
  await r.p.locator('#fila-envio .cv-fila-item').first().waitFor();
  assert.equal(await r.p.locator('#anexos').isHidden(), true, 'o anexo foi com o item');
  await r.p.locator('#pedido').fill('E mande para a Ana');
  await r.p.keyboard.press('Enter');
  const itens = r.p.locator('#fila-envio .cv-fila-item');
  await itens.nth(1).waitFor();
  assert.equal(await itens.count(), 2);
  assert.match(await itens.nth(0).innerText(), /Use esta tela como base[\s\S]*PNG[\s\S]*tela/);
  // localStorage keeps only the reference to the file on the server.
  const guardado = await r.p.evaluate(() => Object.entries(localStorage).filter(([k]) => k.startsWith('vb:fila:')).map(([, v]) => JSON.parse(v))[0]);
  assert.equal(guardado.itens.length, 2);
  assert.deepEqual(Object.keys(guardado.itens[0].anexos[0]).sort(), ['bytes', 'formato', 'salvo']);
  assert.match(guardado.itens[0].anexos[0].salvo, /^recebido-\d{4}-\d\d-\d\d-tela.*\.png$/);
  assert.deepEqual(guardado.itens[1].anexos, []);
  // Clicking opens the three actions, the same as the card conversation.
  await itens.nth(0).locator('.cv-fila-bolha').click();
  assert.deepEqual(await itens.nth(0).locator('.cv-fila-acoes button').allTextContents(), ['Rodar agora', 'Editar', 'Tirar']);
  await fotoDaFila(r.p, 'fila-2-itens-comum');
  // Remove the second; Edit the first: text and attachment return to the field.
  await itens.nth(1).locator('.cv-fila-bolha').click();
  await itens.nth(1).locator('.cv-fila-tirar').click();
  await r.p.waitForFunction(() => document.querySelectorAll('#fila-envio .cv-fila-item').length === 1);
  await itens.nth(0).locator('.cv-fila-bolha').click();
  await itens.nth(0).locator('.cv-fila-editar').click();
  assert.equal(await r.p.locator('#pedido').inputValue(), 'Use esta tela como base');
  await r.p.locator('#anexos .cv-anexo.ok').waitFor();
  assert.equal(await r.p.locator('#fila-envio').isHidden(), true);
  // Back to the queue, and the turn ends: the item leaves with the attachment.
  await r.p.keyboard.press('Enter');
  await itens.first().waitFor();
  const antes = r.envios.length;
  soltar();
  for (let i = 0; i < 100 && r.envios.length <= antes; i++) await r.p.waitForTimeout(50);
  const segundo = r.envios.at(-1);
  assert.match(segundo.texto, /Use esta tela como base$/);
  assert.equal(segundo.anexos?.length, 1);
  assert.match(segundo.anexos[0], /recebido-\d{4}-\d\d-\d\d-tela.*\.png$/);
  soltar();
  await r.p.locator('#fila-envio').waitFor({ state: 'hidden' });
  assert.deepEqual(r.erros, []);
});

test('fila (comum, agente inventado): Editar o item do meio e mandar de novo o devolve ao mesmo lugar, não ao fim', { ...sem, timeout: 90_000 }, async (t) => {
  const r = await abrir(t, '/conversa?agente=zq-ajudante-4', { maisAgentes: COMUM_INVENTADO });
  const soltas = []; r.travar(() => new Promise((ok) => { soltas.push(ok); }));
  await r.p.locator('#pedido').fill('Turno que segura');
  await r.p.locator('#enviar').click();
  await r.p.locator('.cv-msg.digitando').waitFor();
  const itens = r.p.locator('#fila-envio .cv-fila-item');
  for (const texto of ['Primeiro', 'Segundo', 'Terceiro']) { await r.p.locator('#pedido').fill(texto); await r.p.keyboard.press('Enter'); }
  await itens.nth(2).waitFor();
  const textos = () => itens.locator('.cv-fila-texto').allInnerTexts();
  assert.deepEqual(await textos(), ['Primeiro', 'Segundo', 'Terceiro']);
  await itens.nth(1).locator('.cv-fila-bolha').click();
  await itens.nth(1).locator('.cv-fila-editar').click();
  assert.equal(await r.p.locator('#pedido').inputValue(), 'Segundo');
  await r.p.waitForFunction(() => document.querySelectorAll('#fila-envio .cv-fila-item').length === 2);
  await r.p.locator('#pedido').fill('Segundo, corrigido');
  await r.p.keyboard.press('Enter');
  await itens.nth(2).waitFor();
  assert.deepEqual(await textos(), ['Primeiro', 'Segundo, corrigido', 'Terceiro']);
  await foto(r.p, 'fila-editar-mantem-lugar.png');
  // The order also holds on sending: the turn ends and the three leave in that order.
  const antes = r.envios.length;
  for (let n = 1; n <= 4; n++) {
    soltas.shift()?.();
    for (let i = 0; i < 100 && r.envios.length < antes + n && n < 4; i++) await r.p.waitForTimeout(50);
  }
  await r.p.locator('#fila-envio').waitFor({ state: 'hidden' });
  assert.deepEqual(r.envios.slice(antes).map((e) => e.texto.split('\n').at(-1)), ['Primeiro', 'Segundo, corrigido', 'Terceiro']);
  assert.deepEqual(r.erros, []);
});

test('fila igual (comum, agente inventado): só o anexo, sem texto, também entra na fila e vai quando o turno acaba', { ...sem, timeout: 90_000 }, async (t) => {
  const r = await abrir(t, '/conversa?agente=zq-ajudante-4', { maisAgentes: COMUM_INVENTADO });
  let soltar; r.travar(() => new Promise((ok) => { soltar = ok; }));
  await r.p.locator('#pedido').fill('Leia o contrato');
  await r.p.locator('#enviar').click();
  await r.p.locator('.cv-msg.digitando').waitFor();
  await r.p.locator('#arquivo').setInputFiles(await pngDaFila(r.p));
  await r.p.locator('#anexos .cv-anexo.ok').waitFor();
  assert.equal(await r.p.locator('#enviar').isVisible(), true, 'com anexo o botão de pôr na fila aparece');
  await r.p.locator('#enviar').click();
  await r.p.locator('#fila-envio .cv-fila-item .cv-fila-anexo').waitFor();
  const antes = r.envios.length;
  soltar();
  for (let i = 0; i < 100 && r.envios.length <= antes; i++) await r.p.waitForTimeout(50);
  assert.equal(r.envios.at(-1).anexos?.length, 1);
  soltar();
  assert.deepEqual(r.erros, []);
});

test('fila igual (card de agente inventado com esteira): clipe livre, a foto vai com a mensagem; Rodar agora é o Esc, Tirar e Editar avisam o agente', { ...sem, timeout: 90_000 }, async (t) => {
  const passo = (id, fase) => ({ tipo: 'passo', fase, id, rotulo: 'Rodando um comando', ...(fase === 'fim' && { ms: 5, ok: true }) });
  const estado = { card: CARD({}, { conversa: ID(42), titulo: 'Trocar o botão' }), lote: [{ tipo: 'inicio' }, { tipo: 'etapa', etapa: 'dev' }, passo('a', 'inicio')], pos: 1 };
  const andamento = [{ conversa: ID(42), texto: 'prompt da etapa', agente: 'zq-obra-8', card: 7, etapa: 'dev', desde: T }];
  const r = await abrir(t, `/conversa?agente=zq-obra-8&abrir=${ID(42)}`, { andamento, extras: [CARD_INVENTADO], maisAgentes: DEV_INVENTADO, preparar: async (p) => {
    await stubEsteira(estado)(p);
    await p.route('**/api/agente/passos**', (rota) => {
      const desde = new URL(rota.request().url()).searchParams.get('desde');
      const eventos = desde === 'turno' || Number(desde) < estado.pos ? estado.lote : [];
      return rota.fulfill({ contentType: 'application/json', body: JSON.stringify({ pos: estado.pos, eventos }) });
    });
  } });
  await r.p.locator('.cv-msg.digitando .cv-cartao').waitFor();
  assert.equal(await r.p.locator('#anexar').isDisabled(), false, 'clipe livre com a etapa rodando');
  await r.p.locator('#arquivo').setInputFiles(await pngDaFila(r.p));
  await r.p.locator('#anexos .cv-anexo.ok').waitFor();
  await r.p.locator('#pedido').fill('Use esta tela como base');
  await r.p.keyboard.press('Enter');
  const mensagens = () => r.posts.filter((x) => x.url === '/api/esteira/mensagem');
  for (let i = 0; i < 50 && !mensagens().length; i++) await r.p.waitForTimeout(50);
  assert.equal(mensagens()[0].corpo.texto, 'Use esta tela como base');
  assert.match(mensagens()[0].corpo.anexos[0], /^recebido-\d{4}-\d\d-\d\d-tela.*\.png$/);
  const naFila = r.p.locator('.cv-msg.user.na-fila');
  await naFila.waitFor();
  assert.match(await naFila.innerText(), /Na fila · Esc para rodar agora/);
  await naFila.locator('.cv-fila-card').click();
  assert.deepEqual(await naFila.locator('.cv-fila-acoes button').allTextContents(), ['Rodar agora', 'Editar', 'Tirar'], 'as mesmas ações da fila do chat comum');
  await fotoDaFila(r.p, 'fila-1-item-com-anexo-card');
  // Remove: the notice to disregard goes, the message is struck through and leaves the queue.
  await naFila.locator('.cv-fila-tirar').click();
  for (let i = 0; i < 50 && mensagens().length < 2; i++) await r.p.waitForTimeout(50);
  assert.match(mensagens()[1].corpo.texto, /^Tirei da fila a mensagem anterior: «Use esta tela como base»\. Desconsidere/);
  assert.equal(mensagens()[1].corpo.anexos, undefined);
  await r.p.locator('.cv-msg.user.tirada', { hasText: 'Use esta tela como base' }).waitFor();
  await r.p.locator('.cv-msg.user', { hasText: 'Tirei da fila a mensagem anterior' }).waitFor();
  // Edit: the same notice, and the text returns to the field.
  await r.p.locator('#pedido').fill('Botão azul');
  await r.p.keyboard.press('Enter');
  const azul = r.p.locator('.cv-msg.user.na-fila', { hasText: 'Botão azul' });
  await azul.waitFor();
  await azul.locator('.cv-fila-card').click();
  await azul.locator('.cv-fila-editar').click();
  for (let i = 0; i < 50 && mensagens().length < 4; i++) await r.p.waitForTimeout(50);
  assert.match(mensagens()[3].corpo.texto, /^Tirei da fila a mensagem anterior: «Botão azul»/);
  await r.p.waitForFunction(() => document.querySelector('#pedido').value === 'Botão azul');
  // Run now: the same Esc, it stops and listens; the message does not go again.
  await r.p.keyboard.press('Enter');
  const deNovo = r.p.locator('.cv-msg.user.na-fila', { hasText: 'Botão azul' });
  await deNovo.waitFor();
  await deNovo.locator('.cv-fila-card').click();
  await deNovo.locator('.cv-fila-agora').click();
  assert.deepEqual((await esperarPost(r, '/api/esteira/na-frente')).corpo, { numero: 7 });
  await pensandoLogoDepois(r.p, 'Botão azul');
  assert.equal(mensagens().length, 5, 'Rodar agora não manda a mensagem de novo');
  assert.equal(r.posts.some((x) => ['/api/agente/mensagem', '/api/claude-code/mensagem'].includes(x.url)), false, 'nada vai pelas rotas comuns');
  assert.deepEqual(r.erros, []);
});

// ---- Equal agents: the midway message in Claude Code, as in real Claude Code ----
// Invented id agent. What is written with the turn in progress goes to the process and stays dashed until it reads (the `lida` step); read,
// it becomes speech there: the block of what it did until reading closes above it, and the reply to it and the rest of the work come below, in new
// blocks (turn-parts.mjs). Esc without text cuts the step; Esc with text cuts and sends. Screenshots: MEIO_FOTOS=<folder>.
const MEIO_FOTOS = process.env.MEIO_FOTOS;
const fotoDoMeio = async (p, nome) => {
  if (!MEIO_FOTOS) return;
  mkdirSync(MEIO_FOTOS, { recursive: true });
  for (const [largura, altura] of [[1440, 900], [390, 844]]) {
    await p.setViewportSize({ width: largura, height: altura }); await p.waitForTimeout(200);
    await p.locator('#conversa').evaluate((c) => { c.scrollTop = c.scrollHeight; });
    await p.waitForTimeout(100);
    await p.screenshot({ path: join(MEIO_FOTOS, `${nome}-${largura}.png`) });
  }
  await p.setViewportSize({ width: 1440, height: 900 }); await p.waitForTimeout(150);
};
const OUVINTE = { 'zq-ouvinte-5': { personagem: 'ideias', instrucoes: '', contas: [], nome: 'Ouvinte', faz: 'Trabalha no repo', criadoEm: '2026-12-06T00:00:00Z' } };
// Pretend live steps: the turn with a running step; `lida(id)` puts the `lida` step on the next read.
function passosDoMeio() {
  const lote = [{ tipo: 'inicio' }, { tipo: 'passo', fase: 'inicio', id: 'a', rotulo: 'Rodando um comando', detalhe: 'npm test' }];
  return {
    lote,
    lida: (id) => lote.push({ tipo: 'passo', fase: 'fim', id: 'a', rotulo: 'Rodando um comando', ms: 900, ok: true }, { tipo: 'lida', id }, { tipo: 'passo', fase: 'inicio', id: `b-${id}`, rotulo: 'Lendo arquivos', detalhe: 'CHANGELOG.md' }),
    // The reply to the message (the text it writes before the next tool) and the next tool.
    respondeu: (texto, id) => lote.push({ tipo: 'passo', fase: 'fim', id: `b-${id}`, rotulo: 'Lendo arquivos', ms: 400, ok: true }, { tipo: 'texto', texto }, { tipo: 'passo', fase: 'inicio', id: `c-${id}`, rotulo: 'Editando arquivos', detalhe: 'CHANGELOG.md' }),
    rota: (rota) => {
      const desde = new URL(rota.request().url()).searchParams.get('desde');
      const de = desde === 'turno' || desde === '-1' ? (desde === '-1' ? lote.length : 0) : Number(desde);
      return rota.fulfill({ contentType: 'application/json', body: JSON.stringify({ pos: lote.length, eventos: lote.slice(de) }) });
    },
  };
}
async function abrirOuvinte(t) {
  const passos = passosDoMeio();
  const r = await abrir(t, '/conversa?agente=zq-ouvinte-5', { maisAgentes: OUVINTE, preparar: (p) => p.route('**/api/agente/passos**', passos.rota) });
  await escolherNoMenu(r.p, 'modelo', 'claude-code');
  let soltar; r.travarClaude(() => new Promise((ok) => { soltar = ok; }));
  await r.p.locator('#pedido').fill('Arrume o README');
  await r.p.locator('#enviar').click();
  await r.p.locator('.cv-msg.digitando .cv-cartao').waitFor();
  return { ...r, passos, soltar: (x) => soltar(x) };
}
// The order of what is in the conversation: the role, the text and whether it is the turn block.
const ordem = (p) => p.locator('#conversa > .cv-msg').evaluateAll((ns) => ns.map((n) => (n.classList.contains('digitando') ? 'bloco' : `${n.classList.contains('user') ? 'eu' : 'ele'}: ${n.querySelector('.cv-texto, .cv-corpo')?.innerText.split('\n')[0].trim()}`)));

test('meio do turno (Claude Code, agente inventado): a mensagem vai ao turno, fica tracejada até ele ler e então fica embaixo do que ele já fez, com a resposta e o resto depois', { ...sem, timeout: 90_000 }, async (t) => {
  const r = await abrirOuvinte(t);
  r.responderMeio((o) => ({ entregue: true, id: `m${r.meio.length}` }));
  assert.equal(await r.p.locator('#pedido').getAttribute('placeholder'), 'Escreva; ele lê entre um passo e outro…');
  await r.p.locator('#pedido').fill('E o CHANGELOG também');
  await r.p.keyboard.press('Enter');
  const naFila = r.p.locator('.cv-msg.user.na-fila.no-meio');
  await naFila.waitFor();
  assert.deepEqual((await esperarPost(r, '/api/claude-code/no-meio')).corpo, { conversa: r.meio[0].conversa, texto: 'E o CHANGELOG também' });
  assert.match(await naFila.innerText(), /Lida no próximo passo/, 'ele lê no próximo passo: não é a fila do Esc');
  assert.doesNotMatch(await naFila.innerText(), /Esc para rodar agora/);
  assert.equal(await r.p.locator('#fila-envio').isHidden(), true, 'não espera na fila local');
  assert.deepEqual(await ordem(r.p), ['eu: Arrume o README', 'bloco', 'eu: E o CHANGELOG também'], 'esperando, fica depois do bloco');
  await naFila.locator('.cv-fila-card').click();
  assert.deepEqual(await naFila.locator('.cv-fila-acoes button').allTextContents(), ['Rodar agora', 'Editar', 'Tirar'], 'o mesmo item da fila');
  await naFila.locator('.cv-fila-card').click();
  await fotoDoMeio(r.p, 'meio-1-esperando');
  // It read: the hint leaves and the message stays below the block of what it did until then (closed, "1 step"); the work goes on in a
  // new block, below it. Nothing moves above the block.
  r.passos.lida('m1');
  await r.p.locator('.cv-msg.user.na-fila').waitFor({ state: 'detached' });
  assert.deepEqual(await ordem(r.p), ['eu: Arrume o README', 'ele: ', 'eu: E o CHANGELOG também', 'bloco']);
  assert.equal(await r.p.locator('.cv-msg.user .cv-fila-card').count(), 0);
  const antes = r.p.locator('#conversa > .cv-msg.assistant.so-bloco');
  assert.match(await antes.locator('.cv-cartao').innerText(), /1 passo/, 'o bloco de antes fica com o passo que já tinha');
  assert.equal(await antes.locator('.cv-corpo').isHidden(), true, 'sem balão vazio');
  assert.equal(await r.p.locator('.cv-msg.digitando .cv-cartao').count(), 1, 'o bloco vivo segue embaixo dela');
  await fotoDoMeio(r.p, 'meio-2-lida');
  // The reply to it: text in view, outside "See steps", before the next block.
  r.passos.respondeu('Estou no README; o CHANGELOG entra já.', 'm1');
  await r.p.locator('#conversa > .cv-msg.assistant:not(.digitando)', { hasText: 'Estou no README' }).waitFor();
  assert.deepEqual(await ordem(r.p), ['eu: Arrume o README', 'ele: ', 'eu: E o CHANGELOG também', 'ele: Estou no README; o CHANGELOG entra já.', 'bloco']);
  await fotoDoMeio(r.p, 'meio-3-respondeu');
  // The turn ends: the final reply goes in below, and the order stays the same as the stored conversation.
  r.soltar({ mensagem: 'Arrumei os dois.', noMeio: [{ id: 'm1', texto: 'E o CHANGELOG também', quando: T }] });
  await r.p.locator('.cv-msg.assistant', { hasText: 'Arrumei os dois.' }).waitFor();
  assert.deepEqual(await ordem(r.p), ['eu: Arrume o README', 'ele: ', 'eu: E o CHANGELOG também', 'ele: Estou no README; o CHANGELOG entra já.', 'ele: Arrumei os dois.']);
  const salvo = r.posts.filter((x) => x.url === '/api/conversas/salvar').at(-1);
  assert.deepEqual(salvo.corpo.mensagens.map((m) => m.texto), ['Arrume o README', '', 'E o CHANGELOG também', 'Estou no README; o CHANGELOG entra já.', 'Arrumei os dois.'], 'gravada na ordem do tempo');
  assert.deepEqual(salvo.corpo.mensagens.map((m) => (m.passos ?? []).filter((x) => x.rotulo).map((x) => x.rotulo)), [[], ['Rodando um comando'], [], ['Lendo arquivos'], ['Editando arquivos']], 'cada bloco com os passos dele');
  await fotoDoMeio(r.p, 'meio-4-fim');
  assert.equal(r.claude.length, 1, 'não abriu outro turno');
  assert.deepEqual(r.erros, []);
});

test('meio do turno: a mensagem mandada por outra aba, que esta não conhece, entra na conversa e no que esta aba grava', { ...sem, timeout: 90_000 }, async (t) => {
  const r = await abrirOuvinte(t);
  r.passos.lida('outra-1');
  r.passos.respondeu('Entendi, vai com AZUL.', 'outra-1');
  await r.p.locator('#conversa > .cv-msg.assistant:not(.digitando)', { hasText: 'Entendi, vai com AZUL.' }).waitFor();
  r.soltar({ mensagem: 'Pronto. AZUL', noMeio: [{ id: 'outra-1', texto: 'Termine com AZUL', anexos: ['recebido-2026-12-22-foto.png'], quando: T }] });
  await r.p.locator('.cv-msg.assistant', { hasText: 'Pronto. AZUL' }).waitFor();
  assert.deepEqual(await ordem(r.p), ['eu: Arrume o README', 'ele: ', 'eu: Termine com AZUL', 'ele: Entendi, vai com AZUL.', 'ele: Pronto. AZUL']);
  const salvo = r.posts.filter((x) => x.url === '/api/conversas/salvar').at(-1).corpo.mensagens;
  assert.deepEqual(salvo.map((m) => m.texto), ['Arrume o README', '', 'Termine com AZUL', 'Entendi, vai com AZUL.', 'Pronto. AZUL'], 'gravar por cima não apaga a mensagem da outra aba');
  assert.deepEqual(salvo[2].anexos?.map((a) => a.nome), ['recebido-2026-12-22-foto.png']);
  assert.deepEqual(r.erros, []);
});

test('meio do turno: a página que abre com o turno rodando (F5) põe a mensagem lida embaixo do bloco de antes, e o fim não quebra', { ...sem, timeout: 90_000 }, async (t) => {
  const passos = passosDoMeio();
  passos.lida('m1');
  let vivo = true;
  const conv = ID(77), gravada = { id: conv, titulo: 'Arrume o README', agente: 'zq-ouvinte-5', modelo: 'claude-code', mensagens: [] };
  const r = await abrir(t, `/conversa?agente=zq-ouvinte-5&abrir=${conv}`, { maisAgentes: OUVINTE, extras: [gravada],
    andamentoClaude: () => (vivo ? [{ conversa: conv, texto: 'Arrume o README', desde: T, modelo: 'claude-code', agente: 'zq-ouvinte-5', meio: [{ id: 'm1', texto: 'E o CHANGELOG também', anexos: [], quando: T, lida: true }, { id: 'm2', texto: 'Ainda não lida', anexos: [], quando: T, lida: false }] }] : []),
    preparar: (p) => p.route('**/api/agente/passos**', passos.rota) });
  await r.p.locator('.cv-msg.digitando .cv-cartao').waitFor();
  await r.p.locator('.cv-msg.user', { hasText: 'E o CHANGELOG também' }).and(r.p.locator(':not(.na-fila)')).waitFor();
  assert.deepEqual(await ordem(r.p), ['eu: Arrume o README', 'ele: ', 'eu: E o CHANGELOG também', 'bloco', 'eu: Ainda não lida'], 'a lida no lugar em que ele a leu; a que espera, depois do bloco vivo');
  // The server stored the exchange in time order (turn-switch.mjs) and dropped the turn.
  gravada.mensagens = [{ role: 'user', texto: 'Arrume o README' }, { role: 'assistant', texto: '' }, { role: 'user', texto: 'E o CHANGELOG também', quando: T }, { role: 'assistant', texto: 'Arrumei os dois.' }];
  vivo = false;
  await r.p.locator('.cv-msg.assistant', { hasText: 'Arrumei os dois.' }).waitFor({ timeout: 20_000 });
  assert.deepEqual((await ordem(r.p)).slice(0, 4), ['eu: Arrume o README', 'ele: ', 'eu: E o CHANGELOG também', 'ele: Arrumei os dois.']);
  assert.equal(await r.p.locator('#conversa > .cv-msg.assistant.so-bloco .cv-cartao').count(), 1, 'o bloco de antes ganhou os passos dele');
  assert.equal(await r.p.locator('#fila-envio .cv-fila-item').count(), 0, 'a que ele não leu é do servidor: não volta à fila desta página');
  assert.deepEqual(r.erros, [], 'o fim do turno adotado não quebra');
});

test('meio do turno: Esc sem texto corta o passo para ele ler; Esc com texto corta e manda; Tirar avisa para desconsiderar', { ...sem, timeout: 90_000 }, async (t) => {
  const r = await abrirOuvinte(t);
  r.responderMeio(() => ({ entregue: true, id: `m${r.meio.length}` }));
  r.responderFrente(() => ({ entregue: true }));
  await r.p.locator('#pedido').fill('Use a versão 2');
  await r.p.keyboard.press('Enter');
  await r.p.locator('.cv-msg.user.na-fila.no-meio').waitFor();
  await r.p.locator('#pedido').focus();
  await r.p.keyboard.press('Escape');
  // The conversation comes from the Enter POST (already stored): r.frente is only filled after the route answers.
  assert.deepEqual((await esperarPost(r, '/api/claude-code/na-frente')).corpo, { conversa: r.meio[0].conversa });
  await pensandoLogoDepois(r.p, 'Use a versão 2');
  assert.doesNotMatch(await r.p.locator('#conversa').innerText(), SEM_AVISO_DE_PARADA);
  await fotoDoMeio(r.p, 'meio-3-esc');
  r.passos.lida('m1');
  await r.p.waitForTimeout(600);
  await pensandoLogoDepois(r.p, 'Use a versão 2'); // the `lida` step finds the reading already done
  // Esc with text: goes with `agora`, and already enters full, with the "thinking" below.
  await r.p.locator('#pedido').fill('Pare e rode só o lint');
  await r.p.keyboard.press('Escape');
  for (let i = 0; i < 50 && r.meio.length < 2; i++) await r.p.waitForTimeout(50);
  assert.equal(r.meio[1].agora, true); assert.equal(r.meio[1].texto, 'Pare e rode só o lint');
  await pensandoLogoDepois(r.p, 'Pare e rode só o lint');
  assert.equal(r.posts.some((x) => x.url === '/api/claude-code/cancelar'), false, 'nada foi parado de vez');
  // Remove: the notice goes by the same path and the message is struck through.
  await r.p.locator('#pedido').fill('Mude o título');
  await r.p.keyboard.press('Enter');
  const titulo = r.p.locator('.cv-msg.user.na-fila', { hasText: 'Mude o título' });
  await titulo.waitFor();
  await titulo.locator('.cv-fila-card').click();
  await titulo.locator('.cv-fila-tirar').click();
  for (let i = 0; i < 50 && r.meio.length < 4; i++) await r.p.waitForTimeout(50);
  assert.match(r.meio[3].texto, /^Tirei da fila a mensagem anterior: «Mude o título»\. Desconsidere/);
  await r.p.locator('.cv-msg.user.tirada', { hasText: 'Mude o título' }).waitFor();
  assert.equal(r.claude.length, 1);
  r.soltar({ mensagem: 'Pronto.', noMeio: [{ id: 'm1' }, { id: 'm2' }, { id: 'm3' }, { id: 'm4' }].map((m) => ({ ...m, texto: 'x', quando: T })) });
  await r.p.locator('.cv-msg.assistant', { hasText: 'Pronto.' }).waitFor();
  assert.deepEqual(r.erros, []);
});

test('meio do turno: o que ele não leu, ou o que chegou com o turno fechando, roda como o próximo turno', { ...sem, timeout: 90_000 }, async (t) => {
  const r = await abrirOuvinte(t);
  r.responderMeio(() => ({ entregue: true, id: 'm1' }));
  await r.p.locator('#pedido').fill('Não lida');
  await r.p.keyboard.press('Enter');
  await r.p.locator('.cv-msg.user.na-fila.no-meio').waitFor();
  // The server no longer listens (the turn was closing): goes to the local queue.
  r.responderMeio(() => ({ entregue: false }));
  await r.p.locator('#pedido').fill('Tarde demais');
  await r.p.keyboard.press('Enter');
  await r.p.locator('#fila-envio .cv-fila-item', { hasText: 'Tarde demais' }).waitFor();
  // Ends without reading the first: it leaves the conversation, goes to the front of the queue, and both run in order.
  r.travarClaude(null);
  r.soltar({ mensagem: 'Feito o README.', naoLidas: [{ id: 'm1', texto: 'Não lida', quando: T }] });
  for (let i = 0; i < 100 && r.claude.length < 3; i++) await r.p.waitForTimeout(50);
  assert.deepEqual(r.claude.map((a) => a.texto.split('\n').at(-1)), ['Arrume o README', 'Não lida', 'Tarde demais']);
  await r.p.waitForFunction(() => document.querySelectorAll('#conversa .cv-msg.assistant').length === 3);
  assert.deepEqual((await ordem(r.p)).filter((x) => x.startsWith('eu')), ['eu: Arrume o README', 'eu: Não lida', 'eu: Tarde demais']);
  assert.equal(await r.p.locator('.cv-msg.na-fila').count(), 0);
  assert.deepEqual(r.erros, []);
});

// 22 Dec 2026, in Prospecting in production: it stopped with the midway message unanswered, and it stayed stuck in the queue with "Resume".
for (const caso of ['lida', 'esperando', 'a caminho']) test(`meio do turno: Parar com a mensagem ${caso} e sem resposta: ela desce para baixo do Parado e roda sozinha`, { ...sem, timeout: 90_000 }, async (t) => {
  const r = await abrirOuvinte(t);
  let chegar; const caminho = new Promise((ok) => { chegar = ok; });
  if (caso === 'a caminho') await r.p.route('**/api/claude-code/no-meio', async (x) => { await caminho; return x.fulfill({ json: { entregue: false } }); });
  else r.responderMeio(() => ({ entregue: true, id: 'm1' }));
  await r.p.locator('#pedido').fill('quanto é 6 vezes 7?'); await r.p.keyboard.press('Enter');
  if (caso !== 'a caminho') await r.p.locator('.cv-msg.user.na-fila.no-meio').waitFor();
  if (caso === 'lida') { r.passos.lida('m1'); await r.p.locator('.cv-msg.user:not(.na-fila)', { hasText: '6 vezes 7' }).waitFor(); }
  await r.p.locator('#cancelar').click();
  await esperarPost(r, '/api/claude-code/cancelar');
  if (caso === 'a caminho') { chegar(); await r.p.waitForTimeout(300); }
  r.travarClaude(null);
  r.soltar({ mensagem: '_Parado a pedido._', parado: true, ...(caso !== 'a caminho' && { naoLidas: [{ id: 'm1', texto: 'quanto é 6 vezes 7?', quando: T }] }) });
  for (let i = 0; i < 100 && r.claude.length < 2; i++) await r.p.waitForTimeout(50);
  assert.equal(r.claude.length, 2, 'rodou sem outro toque'); assert.match(r.claude[1].texto, /6 vezes 7\?$/);
  await r.p.waitForFunction(() => document.querySelectorAll('#conversa > .cv-msg.assistant:not(.digitando)').length >= 2);
  const falas = await ordem(r.p), parado = falas.findIndex((x) => x.includes('Parado a pedido')), pergunta = falas.findIndex((x) => x.includes('6 vezes 7'));
  assert.ok(parado > 0 && pergunta > parado, falas.join(' | '));
  assert.equal(falas.filter((x) => x.includes('6 vezes 7')).length, 1);
  assert.equal(await r.p.locator('#fila-envio .cv-fila-item').count(), 0);
  assert.deepEqual(r.erros, []);
});

// ---- dashboard restart in the middle of a chat turn (resume-chat.mjs), on an invented id agent ----
const RETOMA = { 'zq-retoma-9': { personagem: 'financas', instrucoes: '', contas: [], nome: 'Relatórios', faz: 'Lê e resume relatórios', criadoEm: '2026-12-05T00:00:00Z' } };
const PEDIDO_RETOMADO = 'Lê o relatório de novembro e resume os gastos por área';
const PASSOS_RETOMADOS = [
  { tipo: 'inicio', t: T }, { tipo: 'passo', fase: 'fim', id: 'a', rotulo: 'Lendo arquivos', detalhe: 'relatorio-novembro.pdf', ms: 2400, ok: true },
  { tipo: 'fim', ok: false }, { tipo: 'retomada', modo: 'retomou' },
  { tipo: 'inicio', t: T + 60_000 }, { tipo: 'passo', fase: 'fim', id: 'b', rotulo: 'Lendo arquivos', detalhe: 'relatorio-novembro.pdf', ms: 1800, ok: true },
  { tipo: 'passo', fase: 'inicio', id: 'c', rotulo: 'Somando os gastos', detalhe: 'planilha de áreas' },
];
const rotaRetomada = (p) => p.route('**/api/agente/passos**', (rota) => {
  const desde = new URL(rota.request().url()).searchParams.get('desde');
  return rota.fulfill({ contentType: 'application/json', body: JSON.stringify(desde === '-1' ? { pos: PASSOS_RETOMADOS.length, eventos: [] } : { pos: PASSOS_RETOMADOS.length, eventos: desde === 'turno' || desde === '0' ? PASSOS_RETOMADOS : [] }) });
});
for (const [largura, altura] of [[1440, 900], [390, 844]]) {
  test(`reinício (${largura}): o turno que o painel retomou segue no mesmo bloco, com uma linha do reinício entre os passos`, sem, async (t) => {
    const r = await abrir(t, `/conversa?agente=zq-retoma-9&abrir=${ID(71)}`, { largura, altura, maisAgentes: RETOMA, preparar: rotaRetomada,
      extras: [{ id: ID(71), titulo: 'Gastos de novembro', agente: 'zq-retoma-9', mensagens: msg('o relatório de outubro') }],
      andamento: [{ conversa: ID(71), texto: PEDIDO_RETOMADO, agente: 'zq-retoma-9', desde: T, retomando: true }] });
    await abrirBloco(r.p);
    const linha = r.p.locator('.cv-msg.digitando .cv-passo-reinicio');
    await linha.waitFor();
    assert.equal((await linha.innerText()).trim(), 'O painel reiniciou. Retomei de onde parei.');
    const itens = await r.p.locator('.cv-msg.digitando .cv-cartao-dentro li').evaluateAll((ns) => ns.map((n) => (n.classList.contains('cv-passo-reinicio') ? 'reinício' : n.innerText.split('\n')[0].trim())));
    assert.equal(itens.indexOf('reinício') > 0 && itens.indexOf('reinício') < itens.length - 1, true, `a linha fica entre os passos de antes e os de depois: ${itens}`);
    assert.equal(await r.p.locator('.cv-msg.user', { hasText: PEDIDO_RETOMADO }).count(), 1, 'o pedido aparece uma vez');
    await foto(r.p, `reinicio-${largura}.png`);
    assert.deepEqual(r.erros, []);
  });
  test(`reinício (${largura}): sem como retomar, o aviso fica na conversa e Continuar manda o pedido de continuar`, sem, async (t) => {
    const continuar = 'Continue de onde parou.';
    const r = await abrir(t, `/conversa?agente=zq-retoma-9&abrir=${ID(72)}`, { largura, altura, maisAgentes: RETOMA,
      extras: [{ id: ID(72), titulo: 'Gastos de novembro', agente: 'zq-retoma-9', mensagens: [
        { role: 'user', texto: PEDIDO_RETOMADO, quando: T }, { role: 'user', texto: 'e separa o que é fixo', quando: T + 20_000 },
        { role: 'assistant', texto: 'O painel reiniciou no meio desta resposta e não consegui continuar sozinho.', quando: T + 90_000, interrompido: true, continuar },
      ] }] });
    const botao = r.p.locator('#conversa .cv-msg.assistant.interrompido .cv-continuar-botao');
    await botao.waitFor();
    assert.equal((await botao.innerText()).trim(), 'Continuar');
    await foto(r.p, `interrompido-${largura}.png`);
    await botao.click();
    await r.p.waitForFunction(() => document.querySelectorAll('#conversa .cv-msg.assistant').length === 2);
    assert.ok(r.envios.at(-1).texto.endsWith(`[Mensagem do dono]\n${continuar}`), 'vai como mensagem do dono');
    const post = r.posts.filter((x) => x.url === '/api/agente/mensagem').at(-1);
    assert.equal(post.corpo.continuar, true, 'o servidor junta as do meio não lidas');
    assert.equal((await r.p.locator('#conversa .cv-msg.user').last().innerText()).trim(), continuar, 'a bolha diz só o pedido');
    assert.equal(r.envios.at(-1).conversa, ID(72));
    assert.equal(await r.p.locator('.cv-continuar-botao').count(), 0, 'o botão sai depois de usado');
    assert.equal(await r.p.locator('#conversa .cv-msg.assistant.interrompido').count(), 1, 'o aviso fica na conversa');
    await foto(r.p, `interrompido-continuado-${largura}.png`);
    assert.deepEqual(r.erros, []);
  });
}

// ---- queue in two tabs: the actions find the item by id and the other tab redraws by the `storage` event (invented id agent) ----
test('fila em duas abas: a outra aba vê a fila mudar sem recarregar, e Tirar/Editar acham o item pelo id, não pela posição', { ...sem, timeout: 90_000 }, async (t) => {
  const conversaDaFila = { id: ID(81), titulo: 'Relatório do mês', agente: 'zq-ajudante-4', mensagens: msg('o relatório de outubro') };
  const r = await abrir(t, `/conversa?agente=zq-ajudante-4&abrir=${ID(81)}`, { maisAgentes: COMUM_INVENTADO, extras: [conversaDaFila] });
  const outra = await r.ctx.newPage();
  const errosDaOutra = []; outra.on('pageerror', (e) => errosDaOutra.push(e.message));
  await outra.goto(r.url + `/conversa?agente=zq-ajudante-4&abrir=${ID(81)}`);
  await outra.locator('#workspace:not(.carregando)').waitFor();
  let soltar; r.travar(() => new Promise((ok) => { soltar = ok; }));
  await r.p.locator('#pedido').fill('Monte o relatório do mês');
  await r.p.locator('#enviar').click();
  await r.p.locator('.cv-msg.digitando').waitFor();
  for (const texto of ['um', 'dois', 'três']) { await r.p.locator('#pedido').fill(texto); await r.p.keyboard.press('Enter'); }
  const naFila = (p) => p.locator('#fila-envio .cv-fila-item .cv-fila-texto').allTextContents();
  await r.p.waitForFunction(() => document.querySelectorAll('#fila-envio .cv-fila-item').length === 3);
  // The other tab receives the queue by `storage`, without reload, with the same id on each item.
  await outra.waitForFunction(() => document.querySelectorAll('#fila-envio .cv-fila-item').length === 3);
  assert.deepEqual(await outra.locator('#fila-envio .cv-fila-item').evaluateAll((ns) => ns.map((n) => n.dataset.id)), await r.p.locator('#fila-envio .cv-fila-item').evaluateAll((ns) => ns.map((n) => n.dataset.id)));
  // The other tab opens "three" (position 2); in this one, "one" leaves. There, the drawing follows and "three" stays open.
  await outra.locator('#fila-envio .cv-fila-item').nth(2).locator('.cv-fila-bolha').click();
  await r.p.locator('#fila-envio .cv-fila-item').nth(0).locator('.cv-fila-bolha').click();
  await r.p.locator('#fila-envio .cv-fila-item').nth(0).locator('.cv-fila-tirar').click();
  await outra.waitForFunction(() => document.querySelectorAll('#fila-envio .cv-fila-item').length === 2);
  assert.deepEqual((await naFila(outra)).map((x) => x.trim()), ['dois', 'três']);
  assert.match(await outra.locator('#fila-envio .cv-fila-item.aberto').innerText(), /três/, 'o aberto é o mesmo item, não a mesma posição');
  // Editing in the other tab takes "three" (and not whatever is at the old position) to its field; here, the queue keeps only "two".
  await outra.locator('#fila-envio .cv-fila-item.aberto .cv-fila-editar').click();
  assert.equal(await outra.locator('#pedido').inputValue(), 'três');
  await r.p.waitForFunction(() => document.querySelectorAll('#fila-envio .cv-fila-item').length === 1);
  assert.deepEqual((await naFila(r.p)).map((x) => x.trim()), ['dois']);
  // The item the other tab already removed does nothing here: the action looks up by id and does not find it.
  const sobrou = await r.p.evaluate(async (conversa) => { const { criarFilas } = await import('/send-queue.mjs'); const f = criarFilas(); return { tirou: f.tirar(conversa, 'id-que-nao-existe'), itens: f.itens(conversa).map((i) => i.texto) }; }, ID(81));
  assert.deepEqual(sobrou, { tirou: null, itens: ['dois'] });
  await fotoDaFila(r.p, 'fila-duas-abas');
  soltar();
  assert.deepEqual([...r.erros, ...errosDaOutra], []);
});

// ---- midway messages the agent did not read, stored after the reply: the page opening later shows them with Send ----
test('não lidas na conversa: ficam no fim, tracejadas, com Mandar; Mandar as manda e elas saem da conversa gravada', { ...sem, timeout: 90_000 }, async (t) => {
  const conversa = { id: ID(82), titulo: 'Relatório do mês', agente: 'zq-ajudante-4', mensagens: [
    { role: 'user', texto: 'Monte o relatório do mês', quando: T }, { role: 'assistant', texto: 'Montei o relatório.', quando: T + 60_000 },
    { role: 'user', texto: 'e separa o que é fixo', quando: T + 30_000, naoLida: true },
  ] };
  const r = await abrir(t, `/conversa?agente=zq-ajudante-4&abrir=${ID(82)}`, { maisAgentes: COMUM_INVENTADO, extras: [conversa] });
  const botao = r.p.locator('#conversa .cv-mandar .cv-continuar-botao');
  await botao.waitFor();
  assert.equal((await botao.innerText()).trim(), 'Mandar');
  assert.equal(await r.p.locator('#conversa .cv-msg.user.nao-lida').count(), 1);
  assert.match(await r.p.locator('#conversa .cv-mandar').innerText(), /não chegou ao agente/);
  await foto(r.p, 'nao-lida-mandar-1440.png');
  await botao.click();
  await r.p.waitForFunction(() => document.querySelectorAll('#conversa .cv-msg.assistant').length === 2);
  assert.ok(r.envios.at(-1).texto.endsWith('e separa o que é fixo'), 'vai como a próxima mensagem do dono');
  assert.equal(await r.p.locator('#conversa .cv-msg.user.nao-lida').count(), 0);
  assert.equal(await r.p.locator('.cv-mandar').count(), 0);
  const salvas = r.posts.filter((x) => x.url === '/api/conversas/salvar');
  assert.ok(salvas.length > 0);
  assert.equal(salvas.at(-1).corpo.mensagens.some((m) => m.naoLida), false, 'a conversa gravada não fica com a pendente');
  assert.deepEqual(r.erros, []);
});

// ---------- real chat test (20 Dec): Stop, failing turn, csrf after restart, resume line, queue hint ----------
const PRINTS_TESTE_REAL = process.env.CHAT_TESTE_REAL_FOTOS;
const fotoReal = async (p, nome) => { if (!PRINTS_TESTE_REAL) return; mkdirSync(PRINTS_TESTE_REAL, { recursive: true }); await p.screenshot({ path: join(PRINTS_TESTE_REAL, nome) }); };
const esperarEnvios = async (r, n) => { for (let i = 0; i < 100 && r.envios.length < n; i++) await r.p.waitForTimeout(50); return r.envios.length; };

test('Parar com item na fila (OpenClaw): a fila não roda sozinha; mensagem nova a solta; a dica do Esc só no primeiro', { ...sem, timeout: 90_000 }, async (t) => {
  const r = await abrir(t, '/conversa?agente=zq-ajudante-4', { maisAgentes: COMUM_INVENTADO });
  let soltar; r.travar(() => new Promise((ok) => { soltar = ok; }));
  await r.p.locator('#pedido').fill('Monte o relatório do mês');
  await r.p.locator('#enviar').click();
  await r.p.locator('.cv-msg.digitando').waitFor();
  for (const texto of ['Depois mande para a Ana', 'E arquive']) { await r.p.locator('#pedido').fill(texto); await r.p.keyboard.press('Enter'); }
  const itens = r.p.locator('#fila-envio .cv-fila-item');
  await itens.nth(1).waitFor();
  assert.match(await itens.nth(0).innerText(), /Esc para rodar agora/, 'o primeiro leva a dica');
  assert.doesNotMatch(await itens.nth(1).innerText(), /Esc para rodar agora/, 'o segundo, não');
  assert.match(await itens.nth(1).innerText(), /Na fila/);
  await r.p.locator('#cancelar').click();
  await r.p.locator('.cv-msg.assistant').last().waitFor();
  soltar(); // the server drops the stopped turn
  await r.p.waitForTimeout(1500);
  assert.equal(r.envios.length, 1, 'depois do Parar nada da fila foi');
  await r.p.locator('#fila-envio .cv-fila-parada', { hasText: 'Você parou. A fila espera.' }).waitFor();
  assert.equal(await r.p.locator('#fila-envio .cv-fila-item:not(.cv-fila-parada)').count(), 2);
  // "_Parado a pedido._" comes out in italic, without the underscores.
  const parado = r.p.locator('.cv-msg.assistant').last();
  assert.doesNotMatch(await parado.innerText(), /_Parado/);
  assert.equal(await parado.locator('em', { hasText: 'Parado a pedido.' }).count(), 1);
  // New message: goes, and the queue moves after it.
  r.travar(null);
  await r.p.locator('#pedido').fill('Na verdade, só o resumo');
  await r.p.keyboard.press('Enter');
  assert.equal(await esperarEnvios(r, 4), 4);
  assert.deepEqual(r.envios.slice(1).map((e) => e.texto.split('\n').at(-1)), ['Na verdade, só o resumo', 'Depois mande para a Ana', 'E arquive']);
  assert.deepEqual(r.erros, []);
});

test('Parar com item na fila: Rodar agora no item manda ele e o resto da fila segue', { ...sem, timeout: 90_000 }, async (t) => {
  const r = await abrir(t, '/conversa?agente=zq-ajudante-4', { maisAgentes: COMUM_INVENTADO });
  let soltar; r.travar(() => new Promise((ok) => { soltar = ok; }));
  await r.p.locator('#pedido').fill('Monte o relatório do mês');
  await r.p.locator('#enviar').click();
  await r.p.locator('.cv-msg.digitando').waitFor();
  await r.p.locator('#pedido').fill('Depois mande para a Ana'); await r.p.keyboard.press('Enter');
  await r.p.locator('#fila-envio .cv-fila-item').first().waitFor();
  await r.p.locator('#cancelar').click();
  await r.p.locator('#fila-envio .cv-fila-parada').waitFor();
  soltar(); r.travar(null);
  await r.p.waitForTimeout(600);
  assert.equal(r.envios.length, 1);
  const item = r.p.locator('#fila-envio .cv-fila-item:not(.cv-fila-parada)').first();
  await item.locator('.cv-fila-bolha').click();
  await item.locator('.cv-fila-agora').click();
  assert.equal(await esperarEnvios(r, 2), 2);
  assert.match(r.envios[1].texto, /Depois mande para a Ana$/);
  await r.p.locator('#fila-envio').waitFor({ state: 'hidden' });
  assert.deepEqual(r.erros, []);
});

test('turno que falha: a mensagem e os itens da fila ficam na conversa, sem resposta, com o motivo; Tentar de novo manda todos', { ...sem, timeout: 120_000 }, async (t) => {
  let falhar = true, n = 0;
  const r = await abrir(t, '/conversa?agente=zq-ajudante-4', { maisAgentes: COMUM_INVENTADO, preparar: (p) => p.route('**/api/agente/mensagem', (x) => {
    n += 1;
    return n > 1 && falhar ? x.fulfill({ status: 410, json: { erro: 'Esse modelo saiu do ar. Escolha outro no seletor.' } }) : x.continue();
  }) });
  let soltar; r.travar(() => new Promise((ok) => { soltar = ok; }));
  await r.p.locator('#pedido').fill('Monte o relatório do mês');
  await r.p.locator('#enviar').click();
  await r.p.locator('.cv-msg.digitando').waitFor();
  for (const texto of ['Separe o que é fixo', 'E mande para a Ana']) { await r.p.locator('#pedido').fill(texto); await r.p.keyboard.press('Enter'); }
  await r.p.locator('#fila-envio .cv-fila-item').nth(1).waitFor();
  r.travar(null); soltar();
  // The first of the queue fails: stays in the conversation, and the queue stops with the second.
  const semResposta = r.p.locator('#conversa .cv-msg.user.nao-lida');
  await semResposta.first().waitFor();
  assert.equal(await semResposta.innerText(), 'Separe o que é fixo');
  await r.p.locator('#fila-envio .cv-fila-parada', { hasText: 'A fila parou depois de um erro.' }).waitFor();
  assert.match(await r.p.locator('#conversa .cv-mandar').innerText(), /Sem resposta: Esse modelo saiu do ar\. Escolha outro no seletor\./);
  // Resume: the second fails too, and nothing is lost (before, one of the two vanished).
  await r.p.locator('#fila-envio .cv-fila-parada button', { hasText: 'Retomar' }).click();
  await r.p.waitForFunction(() => document.querySelectorAll('#conversa .cv-msg.user.nao-lida').length === 2);
  assert.deepEqual(await semResposta.allInnerTexts(), ['Separe o que é fixo', 'E mande para a Ana']);
  assert.equal(await r.p.locator('#fila-envio').isHidden(), true);
  const pe = r.p.locator('#conversa .cv-mandar');
  assert.match(await pe.innerText(), /Sem resposta para estas: Esse modelo saiu do ar/);
  const salva = r.posts.filter((x) => x.url === '/api/conversas/salvar').at(-1);
  assert.deepEqual(salva.corpo.mensagens.filter((m) => m.naoLida).map((m) => [m.texto, m.motivo]), [['Separe o que é fixo', 'Esse modelo saiu do ar. Escolha outro no seletor.'], ['E mande para a Ana', 'Esse modelo saiu do ar. Escolha outro no seletor.']], 'as duas vão ao banco marcadas');
  await fotoReal(r.p, 'sem-resposta-1440.png');
  await r.p.setViewportSize({ width: 390, height: 844 });
  await pe.scrollIntoViewIfNeeded();
  await fotoReal(r.p, 'sem-resposta-390.png');
  assert.ok(await r.p.evaluate(() => document.documentElement.scrollWidth <= 390), 'sem rolagem lateral em 390');
  await r.p.setViewportSize({ width: 1440, height: 900 });
  // Try again: both go, in order, and leave the mark.
  falhar = false;
  await pe.locator('.cv-continuar-botao', { hasText: 'Tentar de novo' }).click();
  assert.equal(await esperarEnvios(r, 3), 3);
  assert.deepEqual(r.envios.slice(1).map((e) => e.texto.split('\n').at(-1)), ['Separe o que é fixo', 'E mande para a Ana']);
  await r.p.waitForFunction(() => document.querySelectorAll('#conversa .cv-msg.assistant').length === 3);
  assert.equal(await semResposta.count(), 0);
  await fotoReal(r.p, 'sem-resposta-depois-1440.png');
  assert.deepEqual(r.erros, []);
});

test('turno que falha, aberto de novo: a pergunta gravada sem resposta volta com o motivo e Tentar de novo', sem, async (t) => {
  const conversa = { id: ID(83), titulo: 'Relatório', agente: 'zq-ajudante-4', mensagens: [
    { role: 'user', texto: 'Monte o relatório', quando: T }, { role: 'assistant', texto: 'Montei.', quando: T + 1000 },
    { role: 'user', texto: 'Separe o que é fixo', quando: T + 2000, naoLida: true, motivo: 'Esse modelo saiu do ar.' },
  ] };
  const r = await abrir(t, `/conversa?agente=zq-ajudante-4&abrir=${ID(83)}`, { maisAgentes: COMUM_INVENTADO, extras: [conversa] });
  const pe = r.p.locator('#conversa .cv-mandar');
  await pe.waitFor();
  assert.match(await pe.innerText(), /Sem resposta: Esse modelo saiu do ar\./);
  assert.equal((await pe.locator('.cv-continuar-botao').innerText()).trim(), 'Tentar de novo');
  await fotoReal(r.p, 'sem-resposta-reaberta-1440.png');
  assert.deepEqual(r.erros, []);
});

test('painel reiniciou (csrf novo): a mensagem não some; a página pega o csrf novo e manda de novo, sem pedir para recarregar', sem, async (t) => {
  let primeira = true;
  const r = await abrir(t, '/conversa?agente=zq-ajudante-4', { maisAgentes: COMUM_INVENTADO, preparar: (p) => p.route('**/api/agente/mensagem', (x) => {
    if (!primeira) return x.continue();
    primeira = false;
    return x.fulfill({ status: 403, json: { erro: 'Reabra a página para continuar.', codigo: 'csrf' } });
  }) });
  await r.p.locator('#pedido').fill('Monte o relatório do mês');
  await r.p.locator('#enviar').click();
  await r.p.locator('.cv-msg.assistant', { hasText: 'feito' }).waitFor();
  assert.equal(r.envios.length, 1);
  assert.match(r.envios[0].texto, /Monte o relatório do mês$/);
  assert.equal(await r.p.locator('#chat-erro').isHidden(), true, 'nada de "Reabra a página"');
  assert.equal(await r.p.locator('#conversa .cv-msg.user.nao-lida').count(), 0);
  // The server marks the csrf 403, for the page to know it is that.
  const cookie = (await r.ctx.cookies())[0];
  const resp = await fetch(r.url + '/api/agente/mensagem', { method: 'POST', headers: { 'content-type': 'application/json', 'x-painel-csrf': 'velho', cookie: `${cookie.name}=${cookie.value}` }, body: '{}' });
  assert.equal(resp.status, 403);
  assert.deepEqual(await resp.json(), { erro: 'Reabra a página para continuar.', codigo: 'csrf' });
  assert.deepEqual(r.erros, []);
});

test('painel reiniciou no meio do turno: a linha "Retomei de onde parei" aparece ao vivo, fica no bloco depois e vai ao banco', { ...sem, timeout: 90_000 }, async (t) => {
  const lote = [{ tipo: 'inicio', t: T }, { tipo: 'passo', fase: 'inicio', id: 'a', rotulo: 'Lendo arquivos', detalhe: 'README.md' }];
  const rota = (x) => {
    const desde = new URL(x.request().url()).searchParams.get('desde');
    const de = desde === 'turno' ? 0 : desde === '-1' ? lote.length : Number(desde);
    return x.fulfill({ contentType: 'application/json', body: JSON.stringify({ pos: lote.length, eventos: lote.slice(de) }) });
  };
  const r = await abrir(t, '/conversa?agente=zq-ajudante-4', { maisAgentes: COMUM_INVENTADO, preparar: (p) => p.route('**/api/agente/passos**', rota) });
  let soltar; r.travar(() => new Promise((ok) => { soltar = ok; }));
  await r.p.locator('#pedido').fill('Arrume o README');
  await r.p.locator('#enviar').click();
  await r.p.locator('.cv-msg.digitando .cv-cartao').waitFor();
  lote.push({ tipo: 'passo', fase: 'fim', id: 'a', rotulo: 'Lendo arquivos', ms: 30, ok: true }, { tipo: 'retomada', modo: 'retomou' }, { tipo: 'inicio', t: T + 5000 }, { tipo: 'passo', fase: 'fim', id: 'b', rotulo: 'Editando arquivos', ms: 40, ok: true });
  const linha = r.p.locator('.cv-passo-reinicio', { hasText: 'O painel reiniciou. Retomei de onde parei.' });
  await linha.waitFor();
  lote.push({ tipo: 'fim' });
  soltar();
  await r.p.locator('.cv-msg.assistant', { hasText: 'feito' }).waitFor();
  const det = r.p.locator('.cv-msg.assistant .cv-cartao-passos').last();
  if (!(await det.evaluate((d) => d.open))) await det.locator('summary').click();
  await linha.waitFor();
  const salva = r.posts.filter((x) => x.url === '/api/conversas/salvar').at(-1);
  const passos = salva.corpo.mensagens.at(-1).passos;
  assert.deepEqual(passos.map((p) => p.rotulo ?? p.reinicio), ['Lendo arquivos', 'retomou', 'Editando arquivos'], 'a linha vai ao banco no lugar dela');
  assert.deepEqual(r.erros, []);
});

// ---- approval in chat (20 Dec): the OpenClaw WhatsApp request stayed only in the bell ----
// The request as the registry writes it (invented name and number). The turn event comes from eventoDaAprovacao, the same as the plugin's; the
// server list, from publica(): it is what /api/aprovacoes returns.
const ZAP_ID = 'c0ffee00c0ffee01';
const pedidoDoZap = (extra = {}) => ({ id: ZAP_ID, agente: 'ana', sessao: ID(1), chave: `agent:ana:explicit:${ID(1)}`, tool: 'whatsapp_ana__acao_enviar_mensagem', titulo: 'Você quer mandar esta mensagem no WhatsApp?', onde: 'Seu WhatsApp',
  detalhes: [['Para', 'Fulano Teste, +55 11 90000-0000'], ['Mensagem', 'que horas vamos?']], criado: Date.now(), expira: Date.now() + 30 * 60_000, estado: 'pendente', ...extra });
// /api/aprovacoes?conversa= returns `lista()`; /decidir answers accepted and notes the request.
const rotasDeAprovacao = (lista, decididas) => async (p) => {
  await p.route('**/api/aprovacoes?conversa=**', (rota) => rota.fulfill({ contentType: 'application/json', body: JSON.stringify({ aprovacoes: lista().map(publica) }) }));
  await p.route('**/api/aprovacoes/decidir', (rota) => { const c = rota.request().postDataJSON(); decididas.push(c); rota.fulfill({ contentType: 'application/json', body: JSON.stringify({ aprovacao: publica(pedidoDoZap({ id: c.id, estado: c.decisao === 'aceitar' ? 'aceito' : 'recusado', decidido: Date.now() })) }) }); });
};
// The click on Accept in the bell or Team, which the tab notes before going to the conversation (decide-approval.mjs).
const comClique = (preparar, decisao = 'aceitar') => async (p) => { await p.addInitScript(([id, d]) => sessionStorage.setItem('revy-decisao', `${id} ${d}`), [ZAP_ID, decisao]); await preparar(p); };
const mensagensAoAgente = (r) => r.posts.filter((x) => ['/api/agente/mensagem', '/api/claude-code/mensagem'].includes(x.url)).map((x) => x.corpo.texto);
const esperarQue = async (r, f) => { for (let i = 0; i < 80 && !f(); i++) await r.p.waitForTimeout(50); };

for (const [quem, caminho, extras] of [['Revy', '/conversa', {}], ['agente inventado', '/conversa?agente=zq-ajudante-4', { maisAgentes: COMUM_INVENTADO }]]) {
  test(`aprovação do OpenClaw (${quem}): o pedido do WhatsApp entra ao vivo, fica abaixo da resposta, vai ao banco e Aceitar manda o "Aprovado"`, { ...sem, timeout: 90_000 }, async (t) => {
    const lote = [{ tipo: 'inicio', t: Date.now() }, { tipo: 'passo', fase: 'inicio', id: 'z', tool: 'whatsapp_ana__acao_enviar_mensagem', rotulo: 'Mandando a mensagem no WhatsApp' }];
    const rota = (x) => {
      const desde = new URL(x.request().url()).searchParams.get('desde');
      const de = desde === 'turno' ? 0 : desde === '-1' ? lote.length : Number(desde);
      return x.fulfill({ contentType: 'application/json', body: JSON.stringify({ pos: lote.length, eventos: lote.slice(de) }) });
    };
    const decididas = [];
    const r = await abrir(t, caminho, { ...extras, preparar: async (p) => { await p.route('**/api/agente/passos**', rota); await p.route('**/api/aprovacoes/decidir', (x) => { decididas.push(x.request().postDataJSON()); x.fulfill({ contentType: 'application/json', body: JSON.stringify({ aprovacao: publica(pedidoDoZap({ estado: 'aceito', decidido: Date.now() })) }) }); }); } });
    let soltar; r.travar(() => new Promise((ok) => { soltar = ok; }));
    await r.p.locator('#pedido').fill('manda uma mensagem pro Fulano no whatsapp perguntando que horas vamos');
    await r.p.locator('#enviar').click();
    await r.p.locator('.cv-msg.digitando .cv-cartao').waitFor();
    // The request arrives as the plugin writes: the eventoDaAprovacao event, round trip through JSON (the steps file).
    lote.push(JSON.parse(JSON.stringify(eventoDaAprovacao(pedidoDoZap()))), { tipo: 'passo', fase: 'fim', id: 'z', tool: 'whatsapp_ana__acao_enviar_mensagem', rotulo: 'Mandando a mensagem no WhatsApp', ms: 90, ok: false });
    const vivo = r.p.locator(`.cv-msg.digitando .cv-aprov[data-id="${ZAP_ID}"]`);
    await vivo.waitFor();
    assert.equal(await vivo.locator('.cv-aprov-sim').isVisible(), true);
    assert.match(await vivo.innerText(), /Fulano Teste[\s\S]*que horas vamos\?/);
    lote.push({ tipo: 'fim', ok: true });
    soltar();
    await r.p.locator('.cv-msg.assistant', { hasText: 'feito' }).waitFor();
    const card = r.p.locator(`#conversa .cv-aprov[data-id="${ZAP_ID}"]`);
    await card.waitFor();
    assert.equal(await card.count(), 1, 'um cartão só');
    assert.equal(await card.evaluate((c) => !c.closest('.digitando') && c.previousElementSibling?.matches('.cv-msg.assistant')), true, 'abaixo da resposta');
    assert.equal(await card.locator('.cv-aprov-selo').textContent(), 'Precisa da sua aprovação');
    // Reload draws from the stored conversation: the request goes along with the reply.
    const salva = r.posts.filter((x) => x.url === '/api/conversas/salvar').at(-1);
    assert.deepEqual(salva.corpo.mensagens.at(-1).aprovacoes?.map((a) => [a.id, a.estado]), [[ZAP_ID, 'pendente']]);
    await card.locator('.cv-aprov-sim').click();
    await esperarQue(r, () => mensagensAoAgente(r).length >= 2);
    assert.deepEqual(decididas, [{ id: ZAP_ID, decisao: 'aceitar' }]);
    assert.equal(mensagensAoAgente(r).at(-1), 'Aprovado: Você quer mandar esta mensagem no WhatsApp?. Pode fazer.');
    assert.deepEqual(r.erros, []);
  });
}

// The production case: the stored speech does not bring the request (the step was lost) and it stays pending on the server.
test('pedido pendente que a fala não traz: abrir a conversa desenha o cartão; o Aceitar do sino e da Equipe decide por ele', sem, async (t) => {
  const decididas = [];
  const r = await abrir(t, `/conversa?abrir=${ID(1)}&aprov=${ZAP_ID}&decisao=aceitar`, { preparar: comClique(rotasDeAprovacao(() => [pedidoDoZap()], decididas)) });
  const card = r.p.locator(`#conversa .cv-aprov[data-id="${ZAP_ID}"]`);
  await card.waitFor();
  await esperarQue(r, () => mensagensAoAgente(r).length >= 1);
  assert.deepEqual(decididas, [{ id: ZAP_ID, decisao: 'aceitar' }]);
  assert.deepEqual(mensagensAoAgente(r), ['Aprovado: Você quer mandar esta mensagem no WhatsApp?. Pode fazer.']);
  assert.equal(new URL(r.p.url()).search, '', 'o endereço fica limpo: F5 não decide de novo');
  assert.deepEqual(r.erros, []);
});

test('o endereço do Aceitar sem o clique (um link que chegou por mensagem): a conversa abre com o cartão, e nada é decidido', sem, async (t) => {
  const decididas = [];
  const r = await abrir(t, `/conversa?abrir=${ID(1)}&aprov=${ZAP_ID}&decisao=aceitar`, { preparar: rotasDeAprovacao(() => [pedidoDoZap()], decididas) });
  const card = r.p.locator(`#conversa .cv-aprov.pendente[data-id="${ZAP_ID}"]`);
  await card.waitFor();
  await r.p.waitForTimeout(500);
  assert.deepEqual(decididas, []);
  assert.deepEqual(mensagensAoAgente(r), []);
  assert.equal(await card.locator('.cv-aprov-sim').isVisible(), true);
  assert.equal(new URL(r.p.url()).search, '');
  assert.deepEqual(r.erros, []);
});

test('Aceitar de fora que não dá: pedido vencido, já respondido ou sumido diz o porquê no chat, sem decidir', sem, async (t) => {
  for (const [lista, frase] of [
    [[pedidoDoZap({ estado: 'expirado' })], 'Esse pedido expirou.'],
    [[pedidoDoZap({ expira: Date.now() - 1000 })], 'Esse pedido expirou.'],
    [[pedidoDoZap({ estado: 'aceito', decidido: Date.now() })], 'Esse pedido já foi aceito.'],
    [[], 'Não achei o pedido nesta conversa.'],
  ]) {
    const decididas = [];
    const r = await abrir(t, `/conversa?abrir=${ID(1)}&aprov=${ZAP_ID}&decisao=aceitar`, { preparar: comClique(rotasDeAprovacao(() => lista, decididas)) });
    await r.p.waitForFunction((f) => document.querySelector('#chat-erro:not([hidden])')?.textContent === f, frase);
    assert.deepEqual(decididas, [], frase);
    assert.deepEqual(mensagensAoAgente(r), [], frase);
    await r.ctx.close();
  }
});

test('"sim" digitado: com um pedido pendente aprova pelo cartão; com dois pede o cartão; "ok" e "aceitei" vão ao agente', { ...sem, timeout: 90_000 }, async (t) => {
  let lista = [pedidoDoZap()];
  const decididas = [];
  const r = await abrir(t, `/conversa?abrir=${ID(1)}`, { preparar: rotasDeAprovacao(() => lista, decididas) });
  await r.p.locator(`#conversa .cv-aprov[data-id="${ZAP_ID}"]`).waitFor();
  // "ok" and "accepted" are not on the Telegram list: they go on as a message and nothing is decided.
  for (const texto of ['ok', 'aceitei']) {
    await r.p.locator('#pedido').fill(texto); await r.p.locator('#enviar').click();
    await esperarQue(r, () => mensagensAoAgente(r).includes(texto));
    await r.p.locator('.cv-msg.assistant', { hasText: 'feito' }).nth(mensagensAoAgente(r).length - 1).waitFor();
  }
  assert.deepEqual(decididas, []);
  // Two pending: none is approved and the "yes" stays in the field.
  lista = [pedidoDoZap(), pedidoDoZap({ id: 'c0ffee00c0ffee02', criado: Date.now() + 1 })];
  await r.p.locator('#pedido').fill('Sim'); await r.p.keyboard.press('Enter');
  await r.p.waitForFunction(() => /2 pedidos esperam o seu sim/.test(document.querySelector('#chat-erro:not([hidden])')?.textContent ?? ''));
  assert.deepEqual(decididas, []);
  assert.equal(await r.p.locator('#pedido').inputValue(), 'Sim');
  assert.deepEqual(mensagensAoAgente(r), ['ok', 'aceitei']);
  // One pending: "yes" approves through the card, and the agent receives "Approved" in place of the "yes".
  lista = [pedidoDoZap()];
  await r.p.locator('#pedido').fill('sim'); await r.p.keyboard.press('Enter');
  await esperarQue(r, () => mensagensAoAgente(r).length >= 3);
  assert.deepEqual(decididas, [{ id: ZAP_ID, decisao: 'aceitar' }]);
  assert.deepEqual(mensagensAoAgente(r), ['ok', 'aceitei', 'Aprovado: Você quer mandar esta mensagem no WhatsApp?. Pode fazer.']);
  assert.deepEqual(r.erros, []);
});

// ---- 21 Dec: the step waiting for the "yes" is not a failure. The gateway turn where the tool search erred and succeeded (one
// good step) and the send was barred waiting for the yes: the turn line does not say "failed", and the step shows "waiting for your yes".
// Refused, the step says "refused"; a real error in the same turn remains "1 failed". Invented agent and ids. ----
const PEDIDO_SIM = 'abcdef0123456789';
const PEDIDO_DO_TURNO = (estado) => ({ id: PEDIDO_SIM, titulo: 'Você quer mandar esta mensagem no WhatsApp?', onde: 'WhatsApp', detalhes: [['Para', 'Contato de teste']], criado: AGORA - 60_000, expira: AGORA + 29 * MIN, estado, decidido: estado === 'pendente' ? null : AGORA - 30_000 });
const CONVERSA_DO_SIM = (estado, { erro = false } = {}) => ({ id: ID(70), titulo: 'Mandar o recado', agente: 'financas', mensagens: [
  { role: 'user', texto: 'Manda um oi no WhatsApp do contato de teste', quando: AGORA - 70_000 },
  { role: 'assistant', texto: 'Preparei a mensagem. Aceite no cartão para eu mandar.', quando: AGORA - 55_000, duracao: 15_200,
    passos: [
      { rotulo: 'Procurando a ferramenta', ms: 290, ok: true, ini: 3200 },
      ...(erro ? [{ rotulo: 'Lendo arquivos', detalhe: 'notas.md', ms: 40, ok: false, ini: 9000 }] : []),
      { rotulo: 'Olhando o seu WhatsApp', ms: 137, ok: true, ini: 12_200 },
      { rotulo: 'Mandando a mensagem no WhatsApp', ms: 92, ok: false, ini: 14_000, sim: PEDIDO_SIM, barrado: true },
    ],
    aprovacoes: [PEDIDO_DO_TURNO(estado)] },
] });
async function abrirTurnoDoSim(t, estado, opcoes = {}) {
  const r = await abrir(t, `/conversa?abrir=${ID(70)}`, { extras: [CONVERSA_DO_SIM(estado, opcoes)], largura: opcoes.largura ?? 1440, altura: opcoes.altura ?? 900 });
  const card = r.p.locator('#conversa > .cv-msg.assistant .cv-cartao.bt').first();
  await card.waitFor({ timeout: 8000 });
  return { ...r, card };
}

test('pedido de sim no turno: a linha do turno não diz "falharam" e o passo mostra "esperando seu sim"', sem, async (t) => {
  const r = await abrirTurnoDoSim(t, 'pendente');
  assert.equal(await r.card.locator('.cv-cartao-falhou').isVisible(), false, 'nada falhou');
  await r.card.locator('.cv-cartao-frase').click();
  const envio = r.card.locator('.cv-passo', { hasText: 'Mandando a mensagem no WhatsApp' });
  await envio.waitFor();
  assert.equal(await envio.locator('.bt-sim').innerText(), 'esperando seu sim');
  assert.equal(await envio.locator('.bt-falhou').count(), 0);
  assert.equal(await envio.evaluate((li) => li.classList.contains('erro')), false);
  assert.equal(await r.card.locator('.cv-passo.erro').count(), 0);
  assert.equal(await r.card.locator('.cv-passo', { hasText: 'Procurando a ferramenta' }).count(), 1);
  assert.equal(await r.p.locator(`.cv-aprov[data-id="${PEDIDO_SIM}"]`).count(), 1, 'o cartão do pedido segue embaixo');
  await foto(r.p, 'turno-com-aprovacao-esperando.png');
  // The turn's Trace: the send is a wait, and "Errors" stays at 0.
  await r.card.locator('.cv-cartao-trace').click();
  const janela = r.p.locator('dialog.tr[open]');
  await janela.waitFor();
  assert.equal((await janela.locator('.tr-num', { hasText: 'Erros' }).locator('dd').innerText()).trim(), '0');
  assert.equal(await janela.locator('.tr-linha.falhou').count(), 0);
  await foto(r.p, 'turno-com-aprovacao-trace.png');
  assert.deepEqual(r.erros, []);
});

test('pedido de sim recusado: o passo diz "recusado", sem "falhou"; um erro de verdade no mesmo turno segue "1 falhou"', sem, async (t) => {
  const r = await abrirTurnoDoSim(t, 'recusado', { erro: true });
  assert.equal(await r.card.locator('.cv-cartao-falhou').innerText(), '1 falhou');
  await r.card.locator('.cv-cartao-frase').click();
  const envio = r.card.locator('.cv-passo', { hasText: 'Mandando a mensagem no WhatsApp' });
  await envio.waitFor();
  assert.equal(await envio.locator('.bt-sim').innerText(), 'recusado');
  assert.equal(await r.card.locator('.cv-passo.erro').count(), 1, 'só o erro de verdade');
  assert.equal(await r.card.locator('.cv-passo.erro', { hasText: 'Lendo arquivos' }).count(), 1);
  await foto(r.p, 'turno-com-aprovacao-recusado.png');
  assert.deepEqual(r.erros, []);
});

// "Always allow" (ops/approval/autonomy.mjs): only on the request the server marked; the click accepts and sends `sempre`.
const DO_EMAIL = (sempre) => [CONVERSA_DO_SIM('pendente')].map((c) => ({ ...c, mensagens: c.mensagens.map((m) => (m.aprovacoes ? { ...m, aprovacoes: [{ ...PEDIDO_DO_TURNO('pendente'), titulo: 'Você quer mandar um e-mail para ana@exemplo.com?', onde: 'Gmail', detalhes: [['Assunto', 'Orçamento']], ...(sempre && { sempre: true }) }] } : m)) }));
test('cartão com "Sempre deixar": aceita com sempre: true; sem a marca do servidor o botão não existe', sem, async (t) => {
  for (const largura of [1440, 390]) {
    const decididas = [];
    const r = await abrir(t, `/conversa?abrir=${ID(70)}`, { extras: DO_EMAIL(true), largura, altura: largura === 390 ? 844 : 900, preparar: (p) => p.route('**/api/aprovacoes/decidir', (rota) => { decididas.push(rota.request().postDataJSON()); rota.fulfill({ json: { aprovacao: { ...DO_EMAIL(true)[0].mensagens[1].aprovacoes[0], estado: 'aceito', decidido: AGORA } } }); }) });
    const card = r.p.locator(`.cv-aprov[data-id="${PEDIDO_SIM}"]`), sempre = card.locator('.cv-aprov-sempre');
    await sempre.waitFor();
    assert.equal(await sempre.innerText(), 'Sempre deixar');
    await foto(r.p, `cartao-sempre-${largura}.png`);
    await sempre.click();
    for (let i = 0; i < 50 && !decididas.length; i++) await r.p.waitForTimeout(50);
    assert.deepEqual(decididas, [{ id: PEDIDO_SIM, decisao: 'aceitar', sempre: true }]);
    assert.deepEqual(r.erros, []);
  }
  const sem2 = await abrir(t, `/conversa?abrir=${ID(70)}`, { extras: DO_EMAIL(false) });
  await sem2.p.locator(`.cv-aprov[data-id="${PEDIDO_SIM}"] .cv-aprov-sim`).waitFor();
  assert.equal(await sem2.p.locator('.cv-aprov-sempre').count(), 0);
});

// The speeches' text selects with the mouse, as on any page: dragging over the owner's bubble and over Revy's leaves the
// text in the selection (before the app right-click menu, the reported problem was the bubble "dragging" instead of selecting).
test('seleção: arrastar o mouse sobre a bolha do dono e sobre a fala da Revy seleciona o texto', sem, async (t) => {
  const PERGUNTA = 'Pode me mandar a lista de vagas abertas desta semana';
  const RESPOSTA = 'Separei as vagas abertas desta semana e deixei os links prontos';
  const extras = [{ id: ID(40), titulo: 'Seleção', agente: undefined, mensagens: [{ role: 'user', texto: PERGUNTA }, { role: 'assistant', texto: RESPOSTA }] }];
  const r = await abrir(t, '/conversa', { extras });
  await r.p.locator('.hist-titulo', { hasText: 'Seleção' }).click();
  const doDono = r.p.locator('.cv-msg.user .cv-corpo', { hasText: PERGUNTA });
  const daRevy = r.p.locator('.cv-msg.assistant .cv-corpo', { hasText: RESPOSTA });
  await doDono.waitFor(); await daRevy.waitFor();
  const arrastarSobre = async (alvo, texto) => {
    // From start to end of the text: the tips come from a Range over the text node, not from the bubble box (which has padding).
    const { x0, x1, y } = await alvo.evaluate((el, t) => {
      const andar = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let no; while ((no = andar.nextNode()) && !no.textContent.includes(t)) { /* looks for the node with the text */ }
      const rg = document.createRange(); const i = no.textContent.indexOf(t); rg.setStart(no, i); rg.setEnd(no, i + t.length);
      const linhas = rg.getClientRects(), a = linhas[0], b = linhas[linhas.length - 1];
      return { x0: a.left + 1, x1: b.right - 1, y: (a.top + a.bottom) / 2, y1: (b.top + b.bottom) / 2 };
    }, texto);
    await r.p.evaluate(() => window.getSelection().removeAllRanges());
    await r.p.mouse.move(x0, y); await r.p.mouse.down();
    await r.p.mouse.move((x0 + x1) / 2, y, { steps: 5 }); await r.p.mouse.move(x1, y, { steps: 5 });
    await r.p.mouse.up();
    return r.p.evaluate(() => window.getSelection().toString().replace(/\s+/g, ' ').trim());
  };
  for (const [alvo, texto] of [[doDono, PERGUNTA], [daRevy, RESPOSTA]]) {
    assert.notEqual(await alvo.evaluate((el) => getComputedStyle(el).userSelect), 'none');
    assert.equal(await alvo.evaluate((el) => el.closest('[draggable="true"]') === null), true, 'nada em volta da fala é arrastável');
    const selecionado = await arrastarSobre(alvo, texto);
    assert.ok(selecionado.includes(texto.slice(1, -1)), `a seleção tem o texto da fala: "${selecionado}"`);
  }
  assert.deepEqual(r.erros, []);
});

test('meio do turno (gateway, agente inventado): a mensagem vai a /api/agente/no-meio e fica embaixo do que ele já fez', { ...sem, timeout: 90_000 }, async (t) => {
  const passos = passosDoMeio();
  const r = await abrir(t, '/conversa?agente=zq-ouvinte-5', { maisAgentes: OUVINTE, preparar: (p) => p.route('**/api/agente/passos**', passos.rota) });
  let soltar; r.travar(() => new Promise((ok) => { soltar = ok; }));
  r.responderMeio(() => ({ entregue: true, id: 'g1' }));
  await r.p.locator('#pedido').fill('Leia os sete arquivos');
  await r.p.locator('#enviar').click();
  await r.p.locator('.cv-msg.digitando .cv-cartao').waitFor();
  assert.equal(await r.p.locator('#pedido').getAttribute('placeholder'), 'Escreva; ele lê entre um passo e outro…');
  await r.p.locator('#pedido').fill('oq ta fazendo? quantos já leu?');
  await r.p.keyboard.press('Enter');
  const naFila = r.p.locator('.cv-msg.user.na-fila.no-meio');
  await naFila.waitFor();
  assert.deepEqual((await esperarPost(r, '/api/agente/no-meio')).corpo, { conversa: r.meio[0].conversa, texto: 'oq ta fazendo? quantos já leu?' });
  assert.equal(r.meio[0].gateway, true);
  assert.equal(r.posts.some((x) => x.url.startsWith('/api/claude-code/')), false, 'nada vai ao Claude Code');
  await naFila.locator('.cv-fila-card').click();
  assert.deepEqual(await naFila.locator('.cv-fila-acoes button').allTextContents(), ['Rodar agora', 'Editar', 'Tirar'], 'o gateway não corta o passo: o Rodar agora para o turno e ela roda em seguida (stop-layout.test.mjs)');
  await naFila.locator('.cv-fila-card').click();
  passos.lida('g1');
  await r.p.locator('.cv-msg.user.na-fila').waitFor({ state: 'detached' });
  assert.deepEqual(await ordem(r.p), ['eu: Leia os sete arquivos', 'ele: ', 'eu: oq ta fazendo? quantos já leu?', 'bloco']);
  passos.respondeu('Li 2 de 7; sigo no RULES.md.', 'g1');
  await r.p.locator('#conversa > .cv-msg.assistant:not(.digitando)', { hasText: 'Li 2 de 7' }).waitFor();
  soltar({ mensagem: 'Li os sete.', noMeio: [{ id: 'g1', texto: 'oq ta fazendo? quantos já leu?', quando: T }] });
  await r.p.locator('.cv-msg.assistant', { hasText: 'Li os sete.' }).waitFor();
  assert.deepEqual(await ordem(r.p), ['eu: Leia os sete arquivos', 'ele: ', 'eu: oq ta fazendo? quantos já leu?', 'ele: Li 2 de 7; sigo no RULES.md.', 'ele: Li os sete.']);
  assert.equal(r.envios.length, 1, 'não abriu outro turno');
  assert.deepEqual(r.erros, []);
});

// ---- Instant message: the owner's speech and the "thinking" enter before any server response, in every agent ----
// The route stays held and the screen is checked before releasing. The agents here have invented names (no agent list in the
// code decides this), plus Revy and the Developer card.
const INVENTADO = { 'quitanda-do-zeca': { personagem: 'financas', instrucoes: '', contas: [], nome: 'Quitanda do Zeca', faz: 'Cuida da quitanda', criadoEm: '2026-12-06T00:00:00Z' } };
const INVENTADO_COM_ESTEIRA = { 'obra-da-lu': { personagem: 'trabalho', instrucoes: '', contas: [], nome: 'Obra da Lu', faz: 'Do pedido à PR', criadoEm: '2026-12-07T00:00:00Z', esteira: { chat: false, etapas: { grill: true, produto: true, dev: true } } } };
// Holds the route until `soltar()`; `chegou` resolves when the request reaches the browser. `responder` decides the response, once released.
async function segurarRota(p, caminho, responder = (rota) => rota.continue()) {
  let soltar, chegou; const solta = new Promise((ok) => { soltar = ok; }), chegada = new Promise((ok) => { chegou = ok; });
  await p.route((u) => { const x = new URL(u); return x.pathname === caminho && !x.search; }, async (rota) => { chegou(rota.request()); await solta; await responder(rota); });
  return { soltar, chegada };
}
// What is on screen now: the owner's speeches with the text, whether the "thinking" is visible right after the last of them, and the field.
const telaDoEnvio = (p, texto) => p.evaluate((texto) => {
  const c = document.getElementById('conversa'), vista = (e) => Boolean(e) && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
  const falas = [...c.querySelectorAll(':scope > .cv-msg.user')].filter((d) => d.querySelector('.cv-corpo')?.textContent.includes(texto) ?? d.textContent.includes(texto));
  const pensando = [...c.querySelectorAll(':scope > .cv-msg.digitando')].find(vista);
  const fala = falas.at(-1);
  return { falas: falas.length, falaVisivel: vista(fala), pensando: vista(pensando), pensandoDepois: Boolean(fala && pensando && (fala.compareDocumentPosition(pensando) & Node.DOCUMENT_POSITION_FOLLOWING)), campo: document.getElementById('pedido').value };
}, texto);

for (const [quem, caminho, maisAgentes] of [['Revy', '/conversa', undefined], ['agente inventado', '/conversa?agente=quitanda-do-zeca', INVENTADO]]) {
  for (const modelo of ['gateway', 'claude-code']) {
    test(`na hora: ${quem} no ${modelo}, a fala e o "pensando" aparecem antes da resposta do servidor, e a fala fica uma só`, sem, async (t) => {
      const r = await abrir(t, caminho, { maisAgentes });
      const rota = modelo === 'gateway' ? '/api/agente/mensagem' : '/api/claude-code/mensagem';
      if (modelo === 'claude-code') { await r.p.locator('#escolher-modelo option[value="claude-code"]').waitFor({ state: 'attached' }); await escolherNoMenu(r.p, 'modelo', 'claude-code'); }
      const s = await segurarRota(r.p, rota);
      const texto = `pode ver o caixa de hoje? (${quem}, ${modelo})`;
      await r.p.locator('#pedido').fill(texto);
      await r.p.locator('#pedido').press('Enter');
      await s.chegada;
      assert.deepEqual(await telaDoEnvio(r.p, texto), { falas: 1, falaVisivel: true, pensando: true, pensandoDepois: true, campo: '' }, 'antes de soltar a rota');
      await foto(r.p, `na-hora-${quem === 'Revy' ? 'revy' : 'inventado'}-${modelo}.png`);
      s.soltar();
      await r.p.locator('#conversa > .cv-msg.digitando').waitFor({ state: 'detached' });
      const depois = await telaDoEnvio(r.p, texto);
      assert.equal(depois.falas, 1, 'a fala do dono não aparece duas vezes');
      assert.equal(await r.p.locator('#conversa > .cv-msg').last().innerText().then((x) => x.trim().split('\n')[0]), 'feito', 'a resposta entra embaixo da fala');
      assert.equal(r.posts.filter((x) => x.url === rota).length, 1);
      assert.deepEqual(r.erros, []);
    });
  }
}

// The Claude account still without a good read: the check comes after the speech is on screen. Signed in, goes on; without login, the speech leaves,
// the text returns to the field and the reason appears.
test('na hora: com a conta do Claude ainda sendo conferida, a fala e o "pensando" aparecem já; sem login, voltam ao campo com o motivo', { ...sem, timeout: 90_000 }, async (t) => {
  for (const resultado of ['logado', 'expirou']) {
    let segurando = false, soltar; const solta = new Promise((ok) => { soltar = ok; });
    const preparar = async (p) => {
      await p.route((u) => new URL(u).pathname === '/api/agente', async (x) => { const resposta = await x.fetch(), corpo = await resposta.json(); corpo.claudeCode = null; await x.fulfill({ response: resposta, json: corpo }); });
      // Until sending the account read fails (unknown state); on sending, it stays held until released.
      await p.route((u) => { const x = new URL(u); return x.pathname === '/api/claude-code/estado' && !x.search; }, async (x) => {
        if (!segurando) return x.fulfill({ status: 503, json: { erro: 'ainda lendo' } });
        await solta;
        return x.fulfill({ json: resultado === 'logado' ? { estado: 'logado', dica: '' } : { estado: 'expirou', dica: 'O login do Claude expirou. Entre de novo em Meu perfil.' } });
      });
    };
    const r = await abrir(t, '/conversa?agente=quitanda-do-zeca', { maisAgentes: INVENTADO, preparar });
    await r.p.locator('#escolher-modelo option[value="claude-code"]').waitFor({ state: 'attached' });
    await escolherNoMenu(r.p, 'modelo', 'claude-code');
    await r.p.waitForTimeout(300);
    segurando = true;
    const texto = `confere a conta (${resultado})`;
    await r.p.locator('#pedido').fill(texto);
    await r.p.locator('#pedido').press('Enter');
    await r.p.waitForTimeout(300);
    assert.deepEqual(await telaDoEnvio(r.p, texto), { falas: 1, falaVisivel: true, pensando: true, pensandoDepois: true, campo: '' }, `antes de soltar a conferência (${resultado})`);
    assert.equal(r.posts.some((x) => x.url === '/api/claude-code/mensagem'), false, 'nada foi ao servidor ainda');
    if (resultado === 'expirou') await foto(r.p, 'na-hora-conta-conferindo.png');
    soltar();
    if (resultado === 'logado') {
      await r.p.locator('#conversa > .cv-msg.digitando').waitFor({ state: 'detached' });
      assert.equal((await telaDoEnvio(r.p, texto)).falas, 1);
      assert.equal(r.posts.filter((x) => x.url === '/api/claude-code/mensagem').length, 1);
    } else {
      await r.p.locator('#chat-erro').waitFor({ state: 'visible' });
      assert.match(await r.p.locator('#chat-erro').innerText(), /login do Claude expirou/);
      assert.deepEqual(await telaDoEnvio(r.p, texto), { falas: 0, falaVisivel: false, pensando: false, pensandoDepois: false, campo: texto });
      assert.equal(r.posts.some((x) => x.url === '/api/claude-code/mensagem'), false);
      await foto(r.p, 'na-hora-conta-recusada.png');
    }
    assert.deepEqual(r.erros, []);
  }
});

// The simulated card with the conversation coming from `msgs`; the send to the card stays held (segurarRota) and answers `resposta`.
const cardParado = (estado, msgs, resposta) => async (p) => {
  await comMensagens(estado, msgs)(p);
  const s = await segurarRota(p, '/api/esteira/mensagem', (rota) => {
    if (resposta.status) return rota.fulfill({ status: resposta.status, json: { erro: resposta.erro } });
    msgs.push(falaT('user', rota.request().postDataJSON().texto, Date.now()));
    return rota.fulfill({ json: { ok: true, card: estado.card.card, ...resposta } });
  });
  p.segurado = s;
};

test('na hora: no card sem etapa rodando, a fala, o campo vazio e o "pensando" vêm antes do servidor; a resposta do agente entra embaixo e o "pensando" sai', sem, async (t) => {
  const msgs = MENSAGENS_T1(), estado = { card: PRONTO({ qa: null, review: null }) };
  const r = await abrir(t, DO_CARD, { preparar: cardParado(estado, msgs, { entregue: false }) });
  await r.p.locator('#faixa-esteira').waitFor({ state: 'visible' });
  await r.p.locator('.cv-msg', { hasText: 'Plano pronto.' }).waitFor();
  const texto = 'troca o verde por azul';
  await r.p.locator('#pedido').fill(texto);
  await r.p.locator('#pedido').press('Enter');
  await r.p.segurado.chegada;
  assert.deepEqual(await telaDoEnvio(r.p, texto), { falas: 1, falaVisivel: true, pensando: true, pensandoDepois: true, campo: '' }, 'antes de soltar a rota');
  assert.match(await r.p.locator('#conversa > .cv-msg.digitando').innerText(), /Pensando…/, 'o mesmo bloco "Pensando…" de toda conversa');
  await foto(r.p, 'na-hora-card.png');
  // The speech and "thinking" are the same elements after the server response and the rereads.
  await r.p.evaluate(() => { const c = document.getElementById('conversa'); [...c.querySelectorAll(':scope > .cv-msg.user')].at(-1).dataset.marca = 'fala'; c.querySelector(':scope > .cv-msg.digitando').dataset.marca = 'pensando'; });
  r.p.segurado.soltar();
  await esperarPost(r, '/api/esteira/mensagem');
  estado.card.card.atualizado = '2026-12-10T15:20:00Z';
  await r.p.waitForTimeout(3500);
  assert.equal((await telaDoEnvio(r.p, texto)).falas, 1, 'uma fala só, também depois da releitura');
  assert.equal(await r.p.locator('#conversa > [data-marca="fala"]').count(), 1);
  assert.equal(await r.p.locator('#conversa > [data-marca="pensando"]').isVisible(), true, 'o "pensando" segue até a resposta');
  assert.equal(await r.p.locator('#esteira-ponta .es-espera').count(), 0, 'sem um segundo sinal de trabalho');
  msgs.push(falaT('assistant', 'Troquei o verde por azul.', Date.now()));
  estado.card.card.atualizado = '2026-12-10T15:21:00Z';
  await r.p.locator('#conversa > .cv-msg.assistant', { hasText: 'Troquei o verde por azul.' }).waitFor({ timeout: 8000 });
  assert.equal(await r.p.locator('#conversa > .cv-msg.digitando').count(), 0, 'a resposta chegou: o "pensando" sai');
  const ordem = (await ordemT1(r.p)).filter((x) => x !== 'qa' && x !== 'review');
  assert.deepEqual(ordem.slice(-2), [texto, 'Troquei o verde por azul.']);
  assert.deepEqual(r.erros, []);
});

// In production (22 Dec 2026): the conversation was being reread when the speech went out. The read, taken before the send, arrived after, with
// a new agent speech and without the owner's; the following one brought the owner's and drew it again.
for (const respondendo of [true, false]) test(`na hora: no card, a leitura que já vinha quando a fala saiu não a mostra duas vezes (${respondendo ? 'servidor testando' : 'card parado'})`, sem, async (t) => {
  const msgs = MENSAGENS_T1(), estado = { card: PRONTO({ qa: null, review: null }) };
  const r = await abrir(t, DO_CARD, { preparar: cardParado(estado, msgs, { entregue: false, respondendo, id: 'm-1' }) });
  await r.p.locator('#faixa-esteira').waitFor({ state: 'visible' });
  await r.p.locator('.cv-msg', { hasText: 'Plano pronto.' }).waitFor();
  const texto = 'os testes passaram?';
  // The next conversation read goes out already with the new agent speech and only arrives after the send.
  let soltar, saiu; const solta = new Promise((ok) => { soltar = ok; }), noAr = new Promise((ok) => { saiu = ok; });
  await r.p.route((u) => new URL(u).pathname === '/api/conversas' && /agente=/.test(u), async (rota) => {
    const resposta = await rota.fetch(), corpo = await resposta.json();
    for (const c of corpo.conversas) if (c.id === ID(7)) c.mensagens = msgs.map((m) => ({ ...m }));
    saiu(); await solta;
    await rota.fulfill({ response: resposta, json: corpo });
  }, { times: 1 });
  msgs.push(falaT('assistant', 'Vou rodar os testes.', Date.now()));
  estado.card.card.atualizado = '2026-12-10T15:20:00Z';
  await noAr;
  await r.p.locator('#pedido').fill(texto);
  await r.p.locator('#pedido').press('Enter');
  await r.p.segurado.chegada;
  soltar();
  await r.p.locator('#conversa > .cv-msg.assistant', { hasText: 'Vou rodar os testes.' }).waitFor({ timeout: 8000 });
  r.p.segurado.soltar();
  await esperarPost(r, '/api/esteira/mensagem');
  estado.card.card.atualizado = '2026-12-10T15:21:00Z';
  await r.p.waitForTimeout(3500);
  assert.equal((await telaDoEnvio(r.p, texto)).falas, 1, 'uma fala só');
  assert.deepEqual((await ordemT1(r.p)).filter((x) => x !== 'qa' && x !== 'review').slice(-2), ['Vou rodar os testes.', texto], 'na ordem da conversa gravada');
  // The same sentence from another device is another message: that one goes in.
  msgs.push(falaT('assistant', 'Passaram.', Date.now()), falaT('user', texto, Date.now()));
  estado.card.card.atualizado = '2026-12-10T15:22:00Z';
  await r.p.locator('#conversa > .cv-msg.assistant', { hasText: 'Passaram.' }).waitFor({ timeout: 8000 });
  assert.equal((await telaDoEnvio(r.p, texto)).falas, 2, 'a repetida de verdade aparece');
  assert.deepEqual(r.erros, []);
});

test('na hora: no card, o "pensando" da fala vira o bloco da etapa quando ela abre: o mesmo elemento, um só', sem, async (t) => {
  const msgs = MENSAGENS_T1(), estado = { card: PRONTO({ qa: null, review: null }), passos: [{ tipo: 'inicio' }, { tipo: 'etapa', etapa: 'dev' }] }, andamento = [];
  const r = await abrir(t, DO_CARD, { andamento, preparar: cardParado(estado, msgs, { entregue: false }) });
  await r.p.locator('#faixa-esteira').waitFor({ state: 'visible' });
  await r.p.locator('#pedido').fill('pode corrigir');
  await r.p.locator('#pedido').press('Enter');
  await r.p.segurado.chegada;
  await r.p.evaluate(() => { document.querySelector('#conversa > .cv-msg.digitando').dataset.marca = 'pensando'; });
  r.p.segurado.soltar();
  await esperarPost(r, '/api/esteira/mensagem');
  // The stage opens: the card becomes fazendo and the progress brings its conversation stage.
  andamento.push(...ETAPA_RODANDO);
  estado.card = CARD({ qa: null, review: null }); estado.card.card.atualizado = '2026-12-10T15:40:00Z';
  await r.p.locator('#cancelar').waitFor({ state: 'visible', timeout: 8000 });
  await r.p.waitForTimeout(500);
  assert.equal(await r.p.locator('#conversa > .cv-msg.digitando').count(), 1, 'um bloco ao vivo só');
  assert.equal(await r.p.locator('#conversa > .cv-msg.digitando').getAttribute('data-marca'), 'pensando', 'o mesmo elemento do "pensando"');
  assert.equal(await r.p.locator('#esteira-ponta .es-espera').count(), 0);
  assert.deepEqual(r.erros, []);
});

test('na hora: no card com a etapa rodando, a fala aparece já e ganha "Na fila" no mesmo elemento, sem um segundo "pensando"', sem, async (t) => {
  const estado = { card: CARD(), passos: [{ tipo: 'inicio' }, { tipo: 'etapa', etapa: 'dev' }] }, msgs = [falaT('user', 'Fazer a tela X', T)];
  const r = await abrir(t, DO_CARD, { andamento: ETAPA_RODANDO, preparar: async (p) => {
    await stubEsteira(estado)(p);
    await cardParado(estado, msgs, { entregue: true, id: 'm-na-fila' })(p);
  } });
  await r.p.locator('.cv-msg.digitando .cv-cartao').waitFor();
  const texto = 'usa o ícone novo';
  await r.p.locator('#pedido').fill(texto);
  await r.p.locator('#pedido').press('Enter');
  await r.p.segurado.chegada;
  const tela = await telaDoEnvio(r.p, texto);
  assert.deepEqual([tela.falas, tela.falaVisivel, tela.campo], [1, true, '']);
  assert.equal(await r.p.locator('#conversa > .cv-msg.digitando').count(), 1, 'o bloco ao vivo é o "pensando": nada de outro');
  await r.p.evaluate(() => { [...document.querySelectorAll('#conversa > .cv-msg.user')].at(-1).dataset.marca = 'fala'; });
  r.p.segurado.soltar();
  // All in one read: on a slow machine the following reread already removes "In queue".
  const naFila = await (await r.p.waitForFunction(() => { const f = document.querySelector('#conversa > .cv-msg.user.na-fila'); return f && { marca: f.dataset.marca, texto: f.innerText }; })).jsonValue();
  assert.equal(naFila.marca, 'fala', 'o mesmo elemento ganhou a marca');
  assert.match(naFila.texto, /Na fila/);
  assert.equal((await telaDoEnvio(r.p, texto)).falas, 1);
  assert.deepEqual(r.erros, []);
});

test('na hora: card recusa a mensagem: a fala sai, texto e anexo voltam ao campo e o motivo aparece; vinda da fila, volta para a fila', { ...sem, timeout: 90_000 }, async (t) => {
  const PNG = { name: 'grog.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') };
  const msgs = MENSAGENS_T1(), estado = { card: PRONTO({ qa: null, review: null }) };
  const r = await abrir(t, DO_CARD, { contas: true, preparar: cardParado(estado, msgs, { status: 409, erro: 'Não deu para mandar: este card foi cancelado.' }) });
  await r.p.locator('#faixa-esteira').waitFor({ state: 'visible' });
  await r.p.locator('#anexar:not([disabled])').waitFor({ state: 'attached' });
  // Two, and not one, when the earlier speeches fall one on each side of midnight.
  const horas = await r.p.locator('#conversa > .cv-quando').count();
  await r.p.locator('#arquivo').setInputFiles(PNG);
  await r.p.locator('#anexos .cv-anexo.ok').waitFor();
  const texto = 'pode mandar a PR';
  await r.p.locator('#pedido').fill(texto);
  await r.p.locator('#pedido').press('Enter');
  await r.p.segurado.chegada;
  assert.deepEqual(await telaDoEnvio(r.p, texto), { falas: 1, falaVisivel: true, pensando: true, pensandoDepois: true, campo: '' });
  assert.equal(await r.p.locator('#anexos').isHidden(), true, 'o anexo foi com a fala');
  r.p.segurado.soltar();
  await r.p.locator('#chat-erro').waitFor({ state: 'visible' });
  assert.match(await r.p.locator('#chat-erro').innerText(), /card foi cancelado/);
  assert.deepEqual(await telaDoEnvio(r.p, texto), { falas: 0, falaVisivel: false, pensando: false, pensandoDepois: false, campo: texto });
  await r.p.locator('#anexos .cv-anexo.ok').waitFor();
  assert.equal(await r.p.locator('#conversa > .cv-quando').count(), horas, 'a hora da fala que saiu não fica sozinha na conversa');
  await foto(r.p, 'na-hora-card-recusada.png');
  // The queue item of this conversation leaves by the same send to the card; refused, it returns to the queue, and not to the field.
  await r.p.locator('#pedido').fill('');
  await r.p.locator('#anexos .cv-anexo .cv-anexo-x, #anexos .cv-anexo button').first().click().catch(() => {});
  await r.p.evaluate((id) => { localStorage.setItem(`vb:fila:${id}`, JSON.stringify({ itens: [{ id: 'item-da-fila', texto: 'da fila: olha o rodapé', aba: 'aba-que-morreu' }], parada: false })); document.dispatchEvent(new Event('visibilitychange')); }, ID(7));
  await r.p.locator('#fila-envio', { hasText: 'da fila: olha o rodapé' }).waitFor();
  assert.equal(await r.p.locator('#conversa > .cv-msg.user', { hasText: 'da fila: olha o rodapé' }).count(), 0, 'a fala recusada não fica na conversa');
  assert.equal(await r.p.locator('#pedido').inputValue(), '', 'o item da fila não vai para o campo');
  assert.equal(r.posts.filter((x) => x.url === '/api/esteira/mensagem').length, 2);
  assert.deepEqual(r.erros, []);
});

test('na hora: Novo pedido num agente inventado com esteira: o pedido e o "pensando" vêm antes de o card existir; falhou, volta ao campo', { ...sem, timeout: 90_000 }, async (t) => {
  for (const falha of [false, true]) {
    let segurado;
    const preparar = async (p) => {
      await stubEsteira({ card: CARD() })(p);
      segurado = await segurarRota(p, '/api/esteira/criar', (rota) => (falha ? rota.fulfill({ status: 503, json: { erro: 'Não deu para criar o card: o GitHub não está conectado.' } }) : rota.fulfill({ json: { card: CARD().card } })));
    };
    const r = await abrir(t, '/conversa?agente=obra-da-lu', { maisAgentes: INVENTADO_COM_ESTEIRA, preparar });
    await r.p.locator('#escolher-modelo option[value="claude-code-deepseek"]').waitFor({ state: 'attached' });
    const texto = falha ? 'o botão de anexar some no celular' : 'arruma o rodapé no celular';
    await r.p.locator('#pedido').fill(texto);
    await r.p.locator('#pedido').press('Enter');
    await segurado.chegada;
    assert.deepEqual(await telaDoEnvio(r.p, texto), { falas: 1, falaVisivel: true, pensando: true, pensandoDepois: true, campo: '' }, 'antes de o card ser criado');
    assert.equal(await r.p.locator('#chat-inicio').isHidden(), true);
    if (!falha) await foto(r.p, 'na-hora-novo-pedido.png');
    assert.match(await r.p.locator('#conversa > .cv-msg.digitando').innerText(), /Pensando…/);
    await r.p.evaluate(() => { document.querySelector('#conversa > .cv-msg.digitando').dataset.marca = 'pensando'; });
    segurado.soltar();
    if (falha) {
      await r.p.locator('#chat-erro').waitFor({ state: 'visible' });
      assert.match(await r.p.locator('#chat-erro').innerText(), /GitHub não está conectado/);
      assert.deepEqual(await telaDoEnvio(r.p, texto), { falas: 0, falaVisivel: false, pensando: false, pensandoDepois: false, campo: texto });
    } else {
      await r.p.locator('#faixa-esteira').waitFor({ state: 'visible' });
      await r.p.waitForTimeout(500);
      assert.equal((await telaDoEnvio(r.p, texto)).falas, 1, 'o pedido fica uma vez só na conversa do card');
      assert.equal(await r.p.locator('#conversa > [data-marca="pensando"]').isVisible(), true, 'o mesmo "pensando" segue na conversa do card');
      assert.equal(await r.p.locator('#esteira-ponta .es-espera').count(), 0, 'sem o "Começando…" junto');
    }
    assert.deepEqual(r.erros, []);
  }
});

// The go-to-end button has 8px square corners in both modes: with the "New message" text and with only the arrow (40×40).
test('botão de ir ao fim: cantos de 8px com o texto e só com a seta, que mede 40×40', sem, async (t) => {
  const msgs = MUITAS(24, AGORA - 3_000_000), estado = { card: PRONTO(RELATORIOS_ANTIGOS) };
  const r = await abrir(t, DO_CARD, { largura: 390, altura: 844, preparar: comMensagens(estado, msgs) });
  await r.p.locator('.es-review').waitFor();
  await r.p.locator('#conversa').evaluate((c) => { c.scrollTop = 0; });
  await r.p.locator('#rolar-fim').waitFor({ state: 'visible' });
  const medida = () => r.p.locator('#rolar-fim').evaluate((b) => { const s = getComputedStyle(b), q = b.getBoundingClientRect(); return { raio: [s.borderTopLeftRadius, s.borderTopRightRadius, s.borderBottomRightRadius, s.borderBottomLeftRadius], largura: Math.round(q.width), altura: Math.round(q.height), novo: b.classList.contains('novo') }; });
  const seta = await medida();
  assert.equal(seta.novo, false);
  // The chat unit (--u) measured on the page: 100 units in a test box.
  const u = await r.p.evaluate(() => { const d = document.createElement('div'); d.style.cssText = 'position:absolute;width:calc(100*var(--u))'; document.body.append(d); const w = d.getBoundingClientRect().width / 100; d.remove(); return w; });
  const oito = `${Math.round(8 * u * 100) / 100}px`;
  for (const v of seta.raio) assert.equal(`${Math.round(parseFloat(v) * 100) / 100}px`, oito, 'só a seta');
  assert.deepEqual([seta.largura, seta.altura], [Math.round(40 * u), Math.round(40 * u)]);
  await foto(r.p, 'rolar-fim-seta.png');
  // With text: new content arrives with the person typing.
  await r.p.locator('#conversa').evaluate((c) => { c.scrollTop = c.scrollHeight; });
  await r.p.locator('#pedido').focus(); await r.p.keyboard.type('escrevendo');
  msgs.push(falaT('assistant', `Novidade: ${'texto '.repeat(30)}`, Date.now()));
  estado.card.card.atualizado = '2026-12-10T15:30:00Z';
  await r.p.locator('#rolar-fim.novo').waitFor({ state: 'visible', timeout: 8000 });
  const texto = await medida();
  assert.match(await r.p.locator('#rolar-fim').innerText(), /Mensagem nova/);
  for (const v of texto.raio) assert.equal(`${Math.round(parseFloat(v) * 100) / 100}px`, oito, 'com o texto');
  assert.equal(texto.altura, Math.round(44 * u), 'com o texto, a altura de 44');
  assert.ok(texto.largura > texto.altura, 'com o texto ele é mais largo que alto, sem virar pílula');
  await foto(r.p, 'rolar-fim-texto.png');
  await r.p.locator('#rolar-fim').click();
  await r.p.waitForFunction(() => { const c = document.getElementById('conversa'); return c.scrollHeight - c.scrollTop - c.clientHeight < 3; });
  assert.deepEqual(r.erros, []);
});

// ---- Screen without blinking (21 Dec, card 21): what is already on screen stays; the new only enters or changes in place, in every agent ----
// The observer counts elements taken from the conversation and the card tip (moving also takes: leaves and re-enters). With `texto`,
// checks on each change whether it stays visible as speech after the first time it appeared.
const vigiarTela = (p, texto = null) => p.evaluate((texto) => {
  const c = document.getElementById('conversa'), ponta = document.getElementById('esteira-ponta');
  const v = window.__vigia = { saiu: [], mudancas: 0, sem: [], viu: false, entrou: [] };
  // The arrival animation (`entra`) on a speech: what was already in view and plays it again blinks, even without leaving the DOM.
  c.addEventListener('animationstart', (e) => { if (e.animationName === 'entra' && e.target.matches('.cv-msg')) v.entrou.push(nome(e.target)); });
  const nome = (n) => `${[...n.classList].join('.')}|${(n.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 60)}`;
  // Visible as speech: in the live text or in the body of a speech, not only as title of a steps block.
  const aVista = () => [...c.querySelectorAll('.cv-parcial, :scope > .cv-msg:not(.digitando) > .cv-corpo')].some((e) => e.innerText.includes(texto));
  const olhar = () => { if (!texto) return; v.mudancas++; if (aVista()) v.viu = true; else if (v.viu) v.sem.push(v.mudancas); };
  new MutationObserver((ms) => {
    for (const m of ms) if (m.type === 'childList' && (m.target === c || m.target === ponta)) for (const n of m.removedNodes) if (n.nodeType === 1 && !n.matches('.cv-quando')) v.saiu.push(nome(n));
    olhar();
  }).observe(c, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['hidden', 'open', 'class'] });
  olhar();
}, texto);
const vigia = (p) => p.evaluate(() => window.__vigia);
// The current elements get a mark; later, how many of the marked are still in the conversation (the same objects).
const marcarTela = (p) => p.evaluate(() => { window.__marcados = [...document.querySelectorAll('#conversa > .cv-msg, #conversa > .es-relatorio, #conversa > .es-eco, #esteira-ponta > *')]; return window.__marcados.length; });
const marcadosNaTela = (p) => p.evaluate(() => window.__marcados.filter((e) => e.isConnected).length);
const CARD_CHEIO = (extra = {}) => PRONTO(RELATORIOS_ANTIGOS, {
  andamento: [LINHA('a1', 'Rodando os testes do que mudou.', AGORA - 3_080_000), LINHA('a2', 'Testes passaram.', AGORA - 3_070_000)],
  avisos: [{ texto: 'Falta a skill de deploy neste repo.', em: new Date(AGORA - 3_000_000).toISOString() }], ...extra,
});

test('sem piscar: o card relido a cada 3 s, sem mudança que se veja, não tira nem recoloca nada da conversa nem da ponta', { ...sem, timeout: 60_000 }, async (t) => {
  const msgs = MENSAGENS_T1(), estado = { card: CARD_CHEIO() };
  const r = await abrir(t, DO_CARD, { preparar: comMensagens(estado, msgs) });
  await r.p.locator('.es-review').waitFor();
  await r.p.locator('.es-andamento').first().waitFor();
  await r.p.waitForTimeout(500);
  await vigiarTela(r.p);
  const marcados = await marcarTela(r.p);
  // Two rereads with nothing new, and two with the card reread (its time changes, what is seen does not).
  await r.p.waitForTimeout(6500);
  estado.card = CARD_CHEIO(); estado.card.card.atualizado = '2026-12-10T15:31:00Z';
  await r.p.waitForTimeout(3500);
  estado.card = CARD_CHEIO(); estado.card.card.atualizado = '2026-12-10T15:32:00Z';
  await r.p.waitForTimeout(3500);
  assert.deepEqual((await vigia(r.p)).saiu, []);
  assert.equal(await marcadosNaTela(r.p), marcados);
  assert.deepEqual(r.erros, []);
});

test('sem piscar: o card muda (etapa nova, relatório novo, aviso novo) e o que já estava fica o mesmo elemento; só o novo entra', { ...sem, timeout: 60_000 }, async (t) => {
  const msgs = MENSAGENS_T1(), estado = { card: CARD_CHEIO({ relatorios: { qa: RELATORIOS_ANTIGOS.qa, review: null }, achados: null, arquivos: { ...ARQUIVOS_T1, review: '' } }) };
  const r = await abrir(t, DO_CARD, { preparar: comMensagens(estado, msgs) });
  await r.p.locator('.es-qa').waitFor();
  await r.p.waitForTimeout(500);
  await vigiarTela(r.p);
  const marcados = await marcarTela(r.p);
  estado.card = CARD_CHEIO({ avisos: [{ texto: 'Falta a skill de deploy neste repo.', em: new Date(AGORA - 3_000_000).toISOString() }, { texto: 'O gh pediu login de novo.', em: new Date(AGORA - 1000).toISOString() }] });
  estado.card.card.atualizado = '2026-12-10T15:33:00Z';
  await r.p.locator('.es-review').waitFor({ timeout: 8000 });
  await r.p.locator('#esteira-ponta', { hasText: 'O gh pediu login de novo.' }).waitFor();
  assert.equal(await marcadosNaTela(r.p), marcados, 'os que estavam continuam os mesmos');
  assert.deepEqual((await vigia(r.p)).saiu, []);
  assert.deepEqual(r.erros, []);
});

test('sem piscar: o campo de mudança guarda texto, cursor e foco depois de uma releitura com o card mudando', { ...sem, timeout: 60_000 }, async (t) => {
  const estado = { card: CARD({}, { estado: 'spec-para-aprovar', etapa: 'aprovacao' }) };
  const r = await abrir(t, DO_CARD, { preparar: stubEsteira(estado) });
  await r.p.getByRole('button', { name: 'Pedir mudança' }).click();
  const campo = r.p.locator('.es-mudanca textarea');
  await campo.fill('Troque o botão azul pelo verde');
  await campo.evaluate((e) => { e.focus(); e.setSelectionRange(6, 11); e.__antes = true; });
  estado.card = CARD({ avisos: [{ texto: 'O gh pediu login de novo.', em: new Date().toISOString() }] }, { estado: 'spec-para-aprovar', etapa: 'aprovacao', atualizado: '2026-12-10T15:34:00Z' });
  await r.p.locator('#esteira-ponta', { hasText: 'O gh pediu login de novo.' }).waitFor({ timeout: 8000 });
  const agora = await r.p.evaluate(() => { const e = document.activeElement; return { mesmo: e.__antes === true, valor: e.value, ini: e.selectionStart, fim: e.selectionEnd }; });
  assert.deepEqual(agora, { mesmo: true, valor: 'Troque o botão azul pelo verde', ini: 6, fim: 11 });
  assert.deepEqual(r.erros, []);
});

test('sem piscar: trocar de conversa limpa a ponta do card de antes e mostra só a do novo', { ...sem, timeout: 60_000 }, async (t) => {
  const estado = { card: CARD({ avisos: [{ texto: 'Aviso do card sete.', em: new Date().toISOString() }] }, { estado: 'travou', motivo: 'falta o repo' }) };
  const r = await abrir(t, DO_CARD, { preparar: async (p) => {
    await stubEsteira(estado)(p);
    await p.route('**/api/esteira/card?**', (x) => {
      const c = new URL(x.request().url()).searchParams.get('conversa');
      const card = c === ID(8) ? CARD({ avisos: [{ texto: 'Aviso do card oito.', em: new Date().toISOString() }] }, { numero: 8, conversa: ID(8), titulo: 'Outro card', estado: 'travou', motivo: 'outro motivo' }) : estado.card;
      return x.fulfill({ json: card });
    });
  } });
  await r.p.locator('#esteira-ponta', { hasText: 'Aviso do card sete.' }).waitFor();
  await r.p.locator('.hist-abrir', { hasText: 'Outro card' }).click();
  await r.p.locator('#esteira-ponta', { hasText: 'Aviso do card oito.' }).waitFor();
  assert.doesNotMatch(await r.p.locator('#conversa').innerText(), /card sete|falta o repo/);
  assert.match(await r.p.locator('#esteira-ponta').innerText(), /outro motivo/);
  assert.deepEqual(r.erros, []);
});

// The step's live text ("Understood: …") stays on screen from start to end, with a reread in the middle, and becomes the stored speech in place.
const ENTENDI = 'Entendi: o pisca-pisca e o "carrega uma coisa e troca por outra" acontecem em todos os agentes, não só na conversa do card.\n\nEntão a correção vale para todos.';
const passosDoLote = (lote) => (rota) => {
  const desde = new URL(rota.request().url()).searchParams.get('desde');
  const de = desde === 'turno' ? 0 : desde === '-1' ? lote.length : Number(desde);
  return rota.fulfill({ contentType: 'application/json', body: JSON.stringify({ pos: lote.length, eventos: lote.slice(de) }) });
};
test('sem piscar: o "Entendi: …" do passo fica visível do começo ao fim, com a conversa relida no meio, e vira a fala gravada no mesmo lugar', { ...sem, timeout: 90_000 }, async (t) => {
  const desde = Date.now() - 20_000;
  const lote = [{ tipo: 'inicio', t: desde }, { tipo: 'etapa', etapa: 'grill' }, { tipo: 'passo', fase: 'inicio', id: 'a', rotulo: 'Lendo arquivos', detalhe: 'spec.md' }];
  const msgs = [falaT('user', 'Fazer a tela X', desde - 60_000)], turnos = [], andamento = [{ ...ETAPA_RODANDO[0], etapa: 'grill', desde }];
  const estado = { card: CARD({}, { estado: 'grill', etapa: 'grill' }) };
  const r = await abrir(t, DO_CARD, { andamento, preparar: juntos(comMensagens(estado, msgs), comTurnos(turnos), (p) => p.route('**/api/agente/passos**', passosDoLote(lote))) });
  await r.p.locator('.cv-msg.digitando .cv-cartao').waitFor();
  await vigiarTela(r.p, 'Entendi:');
  await r.p.evaluate(() => { document.querySelector('#conversa > .cv-msg.digitando').__vivo = true; });
  lote.push({ tipo: 'passo', fase: 'fim', id: 'a', rotulo: 'Lendo arquivos', ms: 300, ok: true }, { tipo: 'parcial', texto: ENTENDI.slice(0, 30) });
  await r.p.locator('#conversa', { hasText: 'Entendi: o pisca-pisca' }).waitFor();
  lote.push({ tipo: 'parcial', texto: ENTENDI.slice(0, 90) });
  await r.p.waitForTimeout(600);
  lote.push({ tipo: 'texto', texto: ENTENDI }, { tipo: 'passo', fase: 'inicio', id: 'b', rotulo: 'Lendo arquivos', detalhe: 'conversation.js' });
  await r.p.waitForTimeout(800);
  // The pipeline writes a progress speech and the card changes: the conversation is reread mid-step.
  msgs.push({ ...falaT('assistant', 'Lendo a conversa.', Date.now()), andamento: true });
  estado.card = CARD({}, { estado: 'grill', etapa: 'grill', atualizado: '2026-12-10T15:41:00Z' });
  await r.p.waitForTimeout(3500);
  // The step closes: the reply is stored, the turn too, and the card goes on.
  const fim = Date.now();
  lote.push({ tipo: 'passo', fase: 'fim', id: 'b', rotulo: 'Lendo arquivos', ms: 200, ok: true }, { tipo: 'fim', t: fim });
  msgs.push(falaT('assistant', ENTENDI, fim));
  turnos.push({ desde, fim: fim + 10, eventos: [...lote] });
  andamento.splice(0);
  estado.card = CARD({}, { estado: 'produto', etapa: 'produto', atualizado: '2026-12-10T15:42:00Z' });
  await r.p.locator('#conversa > .cv-msg.digitando').waitFor({ state: 'detached', timeout: 15_000 });
  await r.p.waitForTimeout(3500);
  const v = await vigia(r.p);
  assert.equal(v.viu, true);
  assert.deepEqual(v.sem, [], 'nenhuma mudança da tela sem o "Entendi:"');
  const falas = await r.p.locator('#conversa > .cv-msg.assistant:not(.digitando)', { hasText: 'Entendi: o pisca-pisca' }).evaluateAll((l) => l.filter((e) => e.getClientRects().length).map((e) => e.__vivo === true));
  assert.deepEqual(falas, [true], 'uma fala só, e é a mesma que estava ao vivo');
  assert.deepEqual(r.erros, []);
});

// The order the owner sees, on each screen change: their speech comes before the text that answers it.
const vigiarOrdem = (p, fala, resposta) => p.evaluate(([fala, resposta]) => {
  const c = document.getElementById('conversa');
  const v = window.__ordem = { fora: [], parou: 0, mudancas: 0, viuResposta: false };
  const olhar = () => {
    v.mudancas++;
    if (/Ele parou para te ouvir|Parando…/.test(c.innerText)) v.parou++;
    const f = [...c.querySelectorAll(':scope > .cv-msg.user')].find((d) => d.textContent.includes(fala));
    const w = document.createTreeWalker(c, NodeFilter.SHOW_TEXT); let n, achou = null;
    while ((n = w.nextNode())) if (n.textContent.includes(resposta) && n.parentElement.getClientRects().length) { achou = n; break; }
    if (achou) v.viuResposta = true;
    if (f && achou && !(f.compareDocumentPosition(achou) & Node.DOCUMENT_POSITION_FOLLOWING)) v.fora.push(v.mudancas);
  };
  new MutationObserver(olhar).observe(c, { childList: true, subtree: true, characterData: true });
  olhar();
}, [fala, resposta]);
const ordemVista = (p) => p.evaluate(() => window.__ordem);
const SEM_AVISO_DE_PARADA = /Ele parou para te ouvir|Parando…/;
// The owner's speech is full (without the queue mark) and the "thinking" (the live block) is the next speech, visible.
const pensandoLogoDepois = (p, fala) => p.waitForFunction((fala) => {
  const x = [...document.querySelectorAll('#conversa > .cv-msg.user')].find((d) => d.textContent.includes(fala));
  if (!x || x.classList.contains('na-fila') || x.querySelector('.cv-fila-card')) return false;
  let y = x.nextElementSibling; while (y && !y.matches('.cv-msg')) y = y.nextElementSibling;
  return Boolean(y?.matches('.digitando') && y.getClientRects().length);
}, fala, { timeout: 8000 });

for (const jeito of ['ele leu depois da resposta do envio', 'ele leu antes da resposta do envio', 'Esc', 'sem o passo lida']) {
  test(`ordem na hora (card, ${jeito}): a fala do dono vem antes da resposta desde o primeiro quadro, com o "pensando" logo embaixo, e a releitura não mexe`, { ...sem, timeout: 90_000 }, async (t) => {
    const FALA = 'Sobre esse 2 aqui: a tela pisca', RESPOSTA = 'Entendi o 2: o pisca vem da repintura';
    const lote = [{ tipo: 'inicio' }, { tipo: 'etapa', etapa: 'dev' }, { tipo: 'passo', fase: 'inicio', id: 'a', rotulo: 'Rodando um comando', detalhe: 'npm test' }];
    const msgs = [falaT('user', 'Fazer a tela X', T)], estado = { card: CARD() };
    let segurado = null;
    const r = await abrir(t, DO_CARD, { andamento: ETAPA_RODANDO, preparar: async (p) => {
      await comMensagens(estado, msgs)(p);
      await p.route('**/api/agente/passos**', passosDoLote(lote));
      const responder = (x) => { msgs.push({ ...falaT('user', x.request().postDataJSON().texto, Date.now()), meio: 'm1' }); return x.fulfill({ json: { ok: true, entregue: true, id: 'm1', card: estado.card.card } }); };
      if (jeito.includes('antes')) segurado = await segurarRota(p, '/api/esteira/mensagem', responder);
      else await p.route('**/api/esteira/mensagem', responder);
    } });
    await r.p.locator('.cv-msg.digitando .cv-cartao').waitFor();
    await vigiarOrdem(r.p, FALA, RESPOSTA);
    await r.p.locator('#pedido').fill(FALA); await r.p.keyboard.press('Enter');
    await r.p.locator('#conversa > .cv-msg.user', { hasText: FALA }).waitFor();
    const leu = [{ tipo: 'passo', fase: 'fim', id: 'a', rotulo: 'Rodando um comando', ms: 900, ok: true }, ...(jeito === 'sem o passo lida' ? [{ tipo: 'passo', fase: 'inicio', id: 'b', rotulo: 'Lendo arquivos' }] : [{ tipo: 'lida', id: 'm1' }])];
    if (segurado) {
      await segurado.chegada;
      lote.push(...leu);
      await pensandoLogoDepois(r.p, FALA);
      lote.push({ tipo: 'parcial', texto: RESPOSTA });
      await r.p.waitForTimeout(800);
      segurado.soltar();
    } else {
      await r.p.locator('#conversa > .cv-msg.user.na-fila', { hasText: FALA }).waitFor();
      if (jeito === 'Esc') { await r.p.locator('#pedido').focus(); await r.p.keyboard.press('Escape'); await esperarPost(r, '/api/esteira/na-frente'); }
      else lote.push(...leu);
      await pensandoLogoDepois(r.p, FALA);
    }
    lote.push({ tipo: 'parcial', texto: `${RESPOSTA}.` });
    await r.p.waitForTimeout(600);
    const dita = `${RESPOSTA}. Vou trocar o redesenho por atualizar no lugar.`;
    lote.push({ tipo: 'texto', texto: dita }, { tipo: 'passo', fase: 'inicio', id: 'c', rotulo: 'Editando arquivos', detalhe: 'conversation.js' });
    // The pipeline writes the reply into the conversation (falar) and the screen rereads.
    msgs.push(falaT('assistant', dita, Date.now()));
    await r.p.locator('#conversa > .cv-msg.assistant:not(.digitando)', { hasText: RESPOSTA }).waitFor({ timeout: 8000 });
    await r.p.waitForTimeout(500);
    // The stored conversation reread (the card changed) finds the same order: nothing moves out of place.
    await vigiarTela(r.p);
    const marcados = await marcarTela(r.p);
    estado.card = CARD({}, { atualizado: '2026-12-10T15:05:00Z' });
    await r.p.waitForTimeout(3500);
    const o = await ordemVista(r.p);
    assert.equal(o.viuResposta, true);
    assert.deepEqual(o.fora, [], 'nenhum quadro com a resposta acima da fala');
    assert.equal(o.parou, 0, 'sem "Ele parou para te ouvir" nem "Parando…"');
    assert.deepEqual((await vigia(r.p)).saiu, []);
    assert.equal(await marcadosNaTela(r.p), marcados);
    assert.deepEqual(r.erros, []);
  });
}

test('ordem na hora (card de agente inventado): duas falas lidas juntas ficam na ordem, cheias, com o bloco de antes em cima e um "pensando" só embaixo', { ...sem, timeout: 60_000 }, async (t) => {
  const lote = [{ tipo: 'inicio' }, { tipo: 'etapa', etapa: 'dev' }, { tipo: 'passo', fase: 'inicio', id: 'a', rotulo: 'Rodando um comando', detalhe: 'npm test' }];
  const msgs = [falaT('user', 'Fazer a tela X', T)], estado = { card: CARD({}, { conversa: ID(42) }) };
  const andamento = [{ conversa: ID(42), texto: 'prompt da etapa', agente: 'zq-obra-8', card: 7, etapa: 'dev', desde: T }];
  let n = 0;
  const r = await abrir(t, `/conversa?agente=zq-obra-8&abrir=${ID(42)}`, { andamento, extras: [CARD_INVENTADO], maisAgentes: DEV_INVENTADO, preparar: async (p) => {
    await comMensagensDe(ID(42), estado, msgs)(p);
    await p.route('**/api/agente/passos**', passosDoLote(lote));
    await p.route('**/api/esteira/mensagem', (x) => { const id = `m${++n}`; msgs.push({ ...falaT('user', x.request().postDataJSON().texto, Date.now()), meio: id }); return x.fulfill({ json: { ok: true, entregue: true, id, card: estado.card.card } }); });
  } });
  await r.p.locator('.cv-msg.digitando .cv-cartao').waitFor();
  for (const texto of ['Primeira coisa', 'Segunda coisa']) { await r.p.locator('#pedido').fill(texto); await r.p.keyboard.press('Enter'); await r.p.locator('.cv-msg.user.na-fila', { hasText: texto }).waitFor(); }
  lote.push({ tipo: 'passo', fase: 'fim', id: 'a', rotulo: 'Rodando um comando', ms: 900, ok: true }, { tipo: 'lida', id: 'm1' }, { tipo: 'lida', id: 'm2' }, { tipo: 'parcial', texto: 'Li as duas' });
  await pensandoLogoDepois(r.p, 'Segunda coisa');
  const linhas = () => r.p.locator('#conversa > .cv-msg').evaluateAll((ns) => ns.map((d) => (d.classList.contains('digitando') ? 'vivo' : d.classList.contains('user') ? d.textContent.trim() : 'bloco')));
  assert.deepEqual(await linhas(), ['Fazer a tela X', 'bloco', 'Primeira coisa', 'Segunda coisa', 'vivo']);
  assert.equal(await r.p.locator('.cv-msg.user.na-fila').count(), 0);
  await vigiarTela(r.p);
  estado.card = CARD({}, { conversa: ID(42), atualizado: '2026-12-10T15:06:00Z' });
  await r.p.waitForTimeout(3500);
  assert.deepEqual((await vigia(r.p)).saiu, []);
  assert.deepEqual(await linhas(), ['Fazer a tela X', 'bloco', 'Primeira coisa', 'Segunda coisa', 'vivo']);
  assert.deepEqual(r.erros, []);
});

// Proof of 22 Dec, with the real claude: the read message closed the block and the long text in view vanished into it;
// and, with one stage joined to another, the start of the next erased the last speech of the previous one until the conversation was reread.
test('sem piscar: o texto longo fica à vista quando a mensagem do meio fecha o bloco e quando a etapa seguinte começa emendada', { ...sem, timeout: 60_000 }, async (t) => {
  const LONGO = `Entendi: ${'a ponta do card era refeita a cada leitura, '.repeat(5)}e vou trocar isso.`, FIM = `Terminei: ${'troquei o redesenho por atualizar no lugar, '.repeat(5)}está pronto.`;
  const desde = Date.now() - 20_000, passo = (id, fase) => ({ tipo: 'passo', fase, id, rotulo: 'Lendo arquivos', detalhe: `${id}.md`, t: desde + 2000, ...(fase === 'fim' && { ms: 50, ok: true }) });
  const lote = [{ tipo: 'inicio', t: desde }, { tipo: 'etapa', etapa: 'dev' }, { tipo: 'texto', texto: LONGO }, passo('a', 'inicio')];
  const msgs = [falaT('user', 'Fazer a tela X', desde - 90_000)], estado = { card: CARD({}, { conversa: ID(42) }) }, turnos = [];
  const andamento = [{ conversa: ID(42), texto: 'prompt da etapa', agente: 'zq-obra-8', card: 7, etapa: 'dev', desde }];
  let turno = lote; // what "turno" returns: the newest turn of the file
  const r = await abrir(t, `/conversa?agente=zq-obra-8&abrir=${ID(42)}`, { andamento, movimento: true, extras: [CARD_INVENTADO], maisAgentes: DEV_INVENTADO, preparar: async (p) => {
    await comMensagensDe(ID(42), estado, msgs)(p); await comTurnos(turnos)(p);
    await p.route('**/api/agente/passos**', (x) => { const d = new URL(x.request().url()).searchParams.get('desde'); return x.fulfill({ json: { pos: lote.length, eventos: d === 'turno' ? turno : d === '-1' ? [] : lote.slice(Number(d)) } }); });
    await p.route('**/api/esteira/mensagem', (x) => { msgs.push({ ...falaT('user', x.request().postDataJSON().texto, Date.now()), meio: 'm1' }); return x.fulfill({ json: { ok: true, entregue: true, id: 'm1', card: estado.card.card } }); });
  } });
  await r.p.locator('.cv-msg.digitando .cv-parcial', { hasText: 'Entendi:' }).waitFor();
  await vigiarTela(r.p, 'Entendi:');
  await r.p.locator('#pedido').fill('Qual é a capital?'); await r.p.keyboard.press('Enter');
  await r.p.locator('.cv-msg.user.na-fila').waitFor(); await r.p.waitForTimeout(500);
  await r.p.evaluate(() => { window.__vigia.entrou = []; });
  lote.push(passo('a', 'fim'), { tipo: 'lida', id: 'm1' });
  await pensandoLogoDepois(r.p, 'Qual é a capital?');
  const linhas = () => r.p.locator('#conversa > .cv-msg').evaluateAll((ns) => ns.filter((d) => d.getClientRects().length).map((d) => (d.classList.contains('digitando') ? 'vivo' : d.textContent.includes('Entendi:') ? 'bloco com o texto' : d.textContent.includes('Terminei:') ? 'final' : d.classList.contains('user') ? 'dono' : 'outro')));
  assert.deepEqual(await linhas(), ['dono', 'bloco com o texto', 'dono', 'vivo']);
  assert.match(await r.p.locator('#conversa > .cv-msg.assistant:not(.digitando) .cv-cartao-frase').first().innerText(), /^Fazer · 1 passo$/, 'a etapa no nome, sem contar o começo dela');
  await r.p.waitForTimeout(400);
  assert.deepEqual((await vigia(r.p)).sem, []); assert.deepEqual((await vigia(r.p)).entrou, [], 'nada que já estava à vista esmaece e volta');
  // The reply to it was in the live block and becomes a stored speech: element swap without fading.
  const RESPOSTA = 'Resposta: é Brasília.\n\nSigo o trabalho de onde parei.';
  lote.push({ tipo: 'texto', texto: RESPOSTA }, passo('b', 'inicio'));
  await r.p.locator('.cv-msg.digitando .cv-parcial', { hasText: 'Resposta:' }).waitFor();
  msgs.push(falaT('assistant', RESPOSTA, Date.now())); estado.card = CARD({}, { conversa: ID(42), atualizado: new Date().toISOString() });
  await r.p.locator('#conversa > .cv-msg.assistant:not(.digitando)', { hasText: 'Resposta:' }).waitFor();
  await r.p.waitForTimeout(400);
  assert.deepEqual((await vigia(r.p)).entrou, []);
  // The same when the reread also brings a progress from before the message: the conversation is settled speech by speech (pintarFalas).
  const OUTRA = 'Mais uma parte pronta.\n\nFalta conferir.';
  lote.push(passo('b', 'fim'), { tipo: 'texto', texto: OUTRA }, passo('c', 'inicio'));
  await r.p.locator('.cv-msg.digitando .cv-parcial', { hasText: 'Falta conferir.' }).waitFor();
  msgs.splice(1, 0, { ...falaT('assistant', 'Vou começar.', desde + 1000), andamento: true }); msgs.push(falaT('assistant', OUTRA, Date.now()));
  estado.card = CARD({}, { conversa: ID(42), atualizado: new Date().toISOString() });
  await r.p.locator('#conversa > .cv-msg.assistant:not(.digitando)', { hasText: 'Falta conferir.' }).waitFor();
  await r.p.waitForTimeout(400);
  assert.deepEqual((await vigia(r.p)).entrou.filter((x) => x.includes('Falta conferir')), []);
  // The last speech arrives only as partial; the stage ends and the next starts in the same piece, before the conversation is reread.
  await vigiarTela(r.p, 'Terminei:');
  lote.push({ tipo: 'parcial', texto: FIM });
  await r.p.locator('.cv-msg.digitando .cv-parcial', { hasText: 'Terminei:' }).waitFor();
  lote.push({ tipo: 'parcial', texto: '' }); // the stage's turn end (claude-code.mjs): the stored speech has not arrived yet
  await r.p.waitForTimeout(900);
  const fim = Date.now(); turnos.push({ desde, fim, eventos: [...lote, { tipo: 'fim', t: fim }] });
  turno = [{ tipo: 'inicio', t: fim + 100 }, { tipo: 'etapa', etapa: 'qa' }, passo('q', 'inicio')];
  andamento[0] = { ...andamento[0], etapa: 'qa', desde: fim + 100 };
  lote.push({ tipo: 'fim', t: fim }, ...turno);
  setTimeout(() => msgs.push(falaT('assistant', FIM, fim)), 300);
  await r.p.locator('.cv-msg.digitando .bt-etq', { hasText: 'Testar' }).waitFor({ timeout: 10_000 });
  await r.p.waitForTimeout(3500);
  assert.deepEqual((await vigia(r.p)).sem, []); assert.deepEqual((await vigia(r.p)).entrou.filter((x) => x.includes('Terminei:')), []);
  assert.deepEqual(await linhas(), ['dono', 'bloco com o texto', 'outro', 'dono', 'outro', 'outro', 'final', 'vivo']);
  assert.deepEqual(r.erros, []);
});

test('sem piscar: a releitura do card traz a última fala antes de a tela ver o fim da etapa, e ela entra no bloco ao vivo', { ...sem, timeout: 60_000 }, async (t) => {
  const FIM = 'Terminei a tela X e está tudo no lugar.', desde = Date.now() - 20_000;
  const lote = [{ tipo: 'inicio', t: desde }, { tipo: 'etapa', etapa: 'dev' }, { tipo: 'parcial', texto: FIM }];
  const msgs = [falaT('user', 'Fazer a tela X', desde - 90_000)], estado = { card: CARD({}, { conversa: ID(42) }) };
  const andamento = [{ conversa: ID(42), texto: 'prompt da etapa', agente: 'zq-obra-8', card: 7, etapa: 'dev', desde }];
  let acabou = false, segurar = false;
  const r = await abrir(t, `/conversa?agente=zq-obra-8&abrir=${ID(42)}`, { andamento, extras: [CARD_INVENTADO], maisAgentes: DEV_INVENTADO, preparar: async (p) => {
    await comMensagensDe(ID(42), estado, msgs)(p);
    // `fim` only appears after the conversation was already reread with the speech: the order the real screen caught.
    await p.route('**/api/agente/passos**', (x) => { const d = new URL(x.request().url()).searchParams.get('desde'); return x.fulfill({ json: { pos: lote.length, eventos: d === 'turno' ? lote : d === '-1' ? [] : lote.slice(Number(d)) } }); });
    await p.route('**/api/conversas?**', async (x) => { if (acabou && !segurar) { segurar = true; lote.push({ tipo: 'fim', t: Date.now() }); andamento.length = 0; } return x.fallback(); });
  } });
  await r.p.locator('.cv-msg.digitando .cv-parcial', { hasText: 'Terminei' }).waitFor();
  await vigiarTela(r.p, 'Terminei');
  await r.p.evaluate(() => { document.querySelector('.cv-msg.digitando').__vivo = true; });
  msgs.push(falaT('assistant', FIM, Date.now())); estado.card = CARD({}, { conversa: ID(42), atualizado: new Date().toISOString() }); acabou = true;
  await r.p.waitForFunction(() => !document.querySelector('.cv-msg.digitando'), null, { timeout: 10_000 });
  await r.p.waitForTimeout(2500);
  assert.equal(segurar, true, 'a conversa foi relida com a etapa ainda ao vivo na tela');
  const v = await vigia(r.p); assert.deepEqual(v.sem, []); assert.deepEqual(v.saiu ?? [], []);
  assert.equal(await r.p.locator('#conversa > .cv-msg.assistant').evaluateAll((ns) => ns.length === 1 && ns[0].__vivo === true), true, 'o mesmo elemento, uma vez só');
  assert.deepEqual(r.erros, []);
});

test('sem piscar: a fala que entra no bloco ao vivo é maior que ele, e quem está no fim continua no fim, com o card ainda por reler', { ...sem, timeout: 60_000 }, async (t) => {
  const FIM = Array.from({ length: 14 }, (_, i) => `Parágrafo ${i + 1} do que ficou pronto na tela X.`).join('\n\n'), desde = Date.now() - 20_000;
  const lote = [{ tipo: 'inicio', t: desde }, { tipo: 'etapa', etapa: 'dev' }, { tipo: 'passo', fase: 'inicio', id: 'a', rotulo: 'Lendo arquivos', detalhe: 'a.md', t: desde + 1000 }];
  const msgs = [falaT('user', 'Fazer a tela X', desde - 90_000)], estado = { card: CARD({}, { conversa: ID(42) }) };
  const andamento = [{ conversa: ID(42), texto: 'prompt da etapa', agente: 'zq-obra-8', card: 7, etapa: 'dev', desde }];
  let demora = 0;
  const r = await abrir(t, `/conversa?agente=zq-obra-8&abrir=${ID(42)}`, { largura: 390, altura: 844, andamento, extras: [CARD_INVENTADO], maisAgentes: DEV_INVENTADO, preparar: async (p) => {
    await comMensagensDe(ID(42), estado, msgs)(p); await p.route('**/api/agente/passos**', passosDoLote(lote));
    await p.route('**/api/esteira/card**', async (x) => { if (demora) await new Promise((ok) => setTimeout(ok, demora)); return x.fallback(); });
  } });
  await r.p.locator('.cv-msg.digitando .cv-cartao').waitFor(); await r.p.waitForTimeout(500);
  await r.p.evaluate(() => {
    const c = document.getElementById('conversa'), v = window.__fim = [];
    const olhar = () => { v.push(Math.round(c.scrollHeight - c.scrollTop - c.clientHeight)); requestAnimationFrame(olhar); }; requestAnimationFrame(olhar);
  });
  demora = 1500; msgs.push(falaT('assistant', FIM, Date.now())); lote.push({ tipo: 'fim', t: Date.now() }); andamento.length = 0;
  await r.p.locator('#conversa > .cv-msg.assistant:not(.digitando)', { hasText: 'Parágrafo 14' }).waitFor();
  await r.p.waitForTimeout(800);
  assert.ok(Math.max(...await r.p.evaluate(() => window.__fim)) <= 60, 'nenhum quadro longe do fim');
  assert.deepEqual(r.erros, []);
});

test('sem piscar: a própria peça da aprovação muda (o plano foi reescrito) e o campo de mudança segue com texto, cursor e foco', { ...sem, timeout: 60_000 }, async (t) => {
  const estado = { card: CARD({}, { estado: 'spec-para-aprovar', etapa: 'aprovacao' }) };
  const r = await abrir(t, DO_CARD, { preparar: stubEsteira(estado) });
  await r.p.getByRole('button', { name: 'Pedir mudança' }).click();
  const campo = r.p.locator('.es-mudanca textarea');
  await campo.fill('Troque o botão azul pelo verde');
  await campo.evaluate((e) => { e.focus(); e.setSelectionRange(6, 11); });
  await vigiarTela(r.p);
  estado.card = CARD({ arquivos: { decisoes: '- escolhi A', spec: '# Spec\n\nFazer a tela com o plano novo.' } }, { estado: 'spec-para-aprovar', etapa: 'aprovacao', atualizado: '2026-12-10T15:35:00Z' });
  await r.p.locator('.es-plano', { hasText: 'plano novo' }).waitFor({ timeout: 8000 });
  assert.deepEqual(await r.p.evaluate(() => { const e = document.activeElement; return { valor: e.value, ini: e.selectionStart, fim: e.selectionEnd }; }), { valor: 'Troque o botão azul pelo verde', ini: 6, fim: 11 });
  assert.deepEqual((await vigia(r.p)).saiu, [], 'a peça muda no lugar');
  // The buttons of the redrawn piece keep acting on it.
  await r.p.locator('.es-mudanca').getByRole('button', { name: 'Fechar' }).click();
  await campo.waitFor({ state: 'detached' });
  await r.p.getByRole('button', { name: 'Pedir mudança' }).click();
  await campo.waitFor();
  assert.deepEqual(r.erros, []);
});

// Each text only once: a progress speech that is already a balloon does not also become a block group title (live, with the turn
// closed and after reloading). The same short text in an earlier turn does not hide the current turn's title.
test('cada texto uma vez: ao vivo, depois de o turno fechar e depois de recarregar; o texto igual de um turno antigo não conta', { ...sem, timeout: 90_000 }, async (t) => {
  const LONGO = `Achei a causa do pisca: ${'a ponta do card era refeita a cada leitura, '.repeat(5)}e vou trocar isso.`, CURTO = 'Rodando os testes.';
  const desde = Date.now() - 20_000, passo = (id) => [{ tipo: 'passo', fase: 'inicio', id, rotulo: 'Lendo arquivos', detalhe: `${id}.md`, t: desde + 2000 }, { tipo: 'passo', fase: 'fim', id, rotulo: 'Lendo arquivos', ms: 50, ok: true }];
  const lote = [{ tipo: 'inicio', t: desde }, { tipo: 'etapa', etapa: 'dev' }, ...passo('a'), { tipo: 'texto', texto: LONGO }];
  const msgs = [falaT('user', 'Fazer a tela X', desde - 90_000), falaT('assistant', CURTO, desde - 80_000)], turnos = [], andamento = [{ ...ETAPA_RODANDO[0], desde }];
  const estado = { card: CARD() };
  const r = await abrir(t, DO_CARD, { andamento, preparar: juntos(comMensagens(estado, msgs), comTurnos(turnos), (p) => p.route('**/api/agente/passos**', passosDoLote(lote))) });
  await r.p.locator('.cv-msg.digitando .cv-parcial', { hasText: 'Achei a causa' }).waitFor();
  // How many times the text is drawn in the conversation, with every steps block open.
  const vezes = async (texto) => { await r.p.evaluate(() => { for (const d of document.querySelectorAll('#conversa .cv-cartao-passos')) d.open = true; }); await r.p.waitForTimeout(150);
    return r.p.evaluate((texto) => { const w = document.createTreeWalker(document.querySelector('#conversa'), NodeFilter.SHOW_TEXT); let n, v = 0; while ((n = w.nextNode())) if (n.textContent.includes(texto) && n.parentElement.getClientRects().length) v++; return v; }, texto); };
  assert.equal(await vezes('Achei a causa'), 1, 'ao vivo, no balão');
  lote.push(...passo('b'));
  msgs.push({ ...falaT('assistant', LONGO, Date.now()), andamento: true });
  estado.card = CARD({}, { atualizado: '2026-12-10T15:51:00Z' });
  await r.p.locator('#conversa > .cv-msg.assistant:not(.digitando)', { hasText: 'Achei a causa' }).waitFor({ timeout: 8000 });
  assert.equal(await vezes('Achei a causa'), 1, 'gravada no meio do turno');
  lote.push({ tipo: 'texto', texto: CURTO }, ...passo('c'));
  await r.p.locator('.cv-msg.digitando .bt-grupo-nome', { hasText: 'Rodando os testes' }).waitFor({ timeout: 8000 });
  const fim = Date.now();
  lote.push({ tipo: 'texto', texto: 'Pronto, troquei.' }, { tipo: 'fim', t: fim });
  msgs.push(falaT('assistant', 'Pronto, troquei.', fim)); turnos.push({ desde, fim: fim + 10, eventos: [...lote] }); andamento.splice(0);
  estado.card = CARD({}, { estado: 'produto', etapa: 'produto', atualizado: '2026-12-10T15:52:00Z' });
  await r.p.locator('#conversa > .cv-msg.digitando').waitFor({ state: 'detached', timeout: 15_000 });
  await r.p.locator('#conversa > .cv-msg.assistant .cv-cartao').last().waitFor();
  for (const quando of ['turno fechado', 'recarregada']) {
    if (quando === 'recarregada') { await r.p.reload(); await r.p.locator('#conversa > .cv-msg.assistant .cv-cartao').last().waitFor(); }
    assert.equal(await vezes('Achei a causa'), 1, quando);
    assert.equal(await vezes('Pronto, troquei'), 1, quando);
    assert.equal(await r.p.locator('#conversa > .cv-msg.assistant').last().locator('.bt-grupo-nome, .bt-selo', { hasText: 'Rodando os testes' }).count(), 1, `${quando}: o título do turno de agora fica, com o mesmo texto num balão antigo`);
  }
  assert.deepEqual(r.erros, []);
});

test('sem piscar (chat comum, agente inventado): uma releitura que muda só o que não se vê, e uma que muda uma fala, não refazem as outras nem pulam a leitura', { ...sem, timeout: 60_000 }, async (t) => {
  const longa = (i) => `Resposta ${i}: ${'mais uma linha do relatório. '.repeat(20)}`;
  const gravada = { id: ID(93), titulo: 'Caixa', agente: 'quitanda-do-zeca', mensagens: Array.from({ length: 16 }, (_, i) => falaT(i % 2 ? 'assistant' : 'user', i % 2 ? longa(i) : `Pedido ${i}`, T + i * 1000)) };
  const r = await abrir(t, `/conversa?agente=quitanda-do-zeca&abrir=${ID(93)}`, { maisAgentes: INVENTADO, extras: [gravada] });
  await r.p.locator('#conversa > .cv-msg').nth(15).waitFor();
  await r.p.waitForTimeout(500);
  await r.p.locator('#conversa').evaluate((c) => { c.scrollTop = 700; c.dispatchEvent(new WheelEvent('wheel', { deltaY: -10 })); });
  await r.p.waitForTimeout(300);
  await vigiarTela(r.p);
  const marcados = await marcarTela(r.p);
  const naVista = () => r.p.evaluate(() => { const c = document.querySelector('#conversa'), topo = c.getBoundingClientRect().top; const d = [...c.querySelectorAll(':scope > .cv-msg')].find((x) => x.getBoundingClientRect().bottom > topo + 1); return [d.textContent.slice(0, 14), Math.round(d.getBoundingClientRect().top - topo)]; });
  const antes = await naVista();
  const reler = async () => { await r.p.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await r.p.waitForTimeout(1200); };
  gravada.mensagens = gravada.mensagens.map((m) => ({ ...m, texto: `${m.texto} \n` }));
  await reler();
  assert.equal(await marcadosNaTela(r.p), marcados);
  assert.deepEqual((await vigia(r.p)).saiu, []);
  assert.deepEqual(await naVista(), antes);
  // The first reply really changed elsewhere: only it swaps, and whoever reads further down does not move.
  gravada.mensagens = gravada.mensagens.map((m, i) => (i === 1 ? { ...m, texto: 'Resposta curta agora.' } : m));
  await reler();
  await r.p.locator('#conversa', { hasText: 'Resposta curta agora.' }).waitFor();
  assert.equal(await marcadosNaTela(r.p), marcados - 1);
  assert.equal((await vigia(r.p)).saiu.length, 1);
  assert.deepEqual(await naVista(), antes);
  assert.deepEqual(r.erros, []);
});

// The common chat (gateway and Claude Code), on an invented id agent and on Revy: the turn ends, the stored conversation is reread, and
// no speech leaves the screen; the live text becomes the reply in the same element.
for (const [quem, agente, maisAgentes] of [['agente inventado', 'quitanda-do-zeca', INVENTADO], ['Revy', null, undefined]]) {
  for (const modelo of ['gateway', 'claude-code']) {
    test(`sem piscar: ${quem} no ${modelo}, o fim do turno e a releitura não tiram nenhuma fala, e o texto ao vivo vira a resposta no lugar`, { ...sem, timeout: 90_000 }, async (t) => {
      const conv = ID(modelo === 'gateway' ? 91 : 92) , gravada = { id: conv, titulo: 'Caixa', agente: agente ?? undefined, mensagens: [falaT('user', 'Oi', T), falaT('assistant', 'Oi! Em que ajudo?', T + 1000)] };
      const lote = [];
      const caminho = agente ? `/conversa?agente=${agente}&abrir=${conv}` : `/conversa?abrir=${conv}`;
      const r = await abrir(t, caminho, { maisAgentes, extras: [gravada], preparar: (p) => p.route('**/api/agente/passos**', passosDoLote(lote)) });
      if (modelo === 'claude-code') { await r.p.locator('#escolher-modelo option[value="claude-code"]').waitFor({ state: 'attached' }); await escolherNoMenu(r.p, 'modelo', 'claude-code'); }
      let soltar; const solta = new Promise((ok) => { soltar = ok; });
      const RESP = 'Fechei o caixa de hoje: entrou R$ 1.240 e saiu R$ 310.';
      (modelo === 'gateway' ? r.travar : r.travarClaude)(async () => { await solta; return { mensagem: RESP }; });
      await r.p.locator('#pedido').fill('fecha o caixa'); await r.p.keyboard.press('Enter');
      await r.p.locator('#conversa > .cv-msg.digitando').waitFor();
      lote.push({ tipo: 'inicio', t: Date.now() }, { tipo: 'parcial', texto: RESP.slice(0, 24) });
      await r.p.locator('#conversa', { hasText: 'Fechei o caixa' }).waitFor();
      await vigiarTela(r.p, 'Fechei o caixa');
      await r.p.evaluate(() => { document.querySelector('#conversa > .cv-msg.digitando').__vivo = true; });
      lote.push({ tipo: 'parcial', texto: RESP }, { tipo: 'fim', t: Date.now() });
      await r.p.waitForTimeout(500);
      // The server stores the exchange (with an extra space at the end, which nobody sees) before answering.
      gravada.mensagens = [...gravada.mensagens, falaT('user', 'fecha o caixa', Date.now()), falaT('assistant', `${RESP}\n`, Date.now())];
      soltar();
      await r.p.locator('#conversa > .cv-msg.digitando').waitFor({ state: 'detached' });
      await r.p.waitForTimeout(400);
      await r.p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await r.p.waitForTimeout(1500);
      const v = await vigia(r.p);
      assert.deepEqual(v.saiu, []);
      assert.deepEqual(v.sem, []);
      assert.deepEqual(await r.p.locator('#conversa > .cv-msg.assistant', { hasText: 'Fechei o caixa' }).evaluateAll((l) => l.map((e) => e.__vivo === true)), [true]);
      assert.deepEqual(r.erros, []);
    });
  }
}

test('ordem na hora (Claude Code, agente inventado): a "Lida no próximo passo", quando lida, fica antes do texto que a responde desde o primeiro quadro', { ...sem, timeout: 90_000 }, async (t) => {
  const r = await abrirOuvinte(t);
  r.responderMeio(() => ({ entregue: true, id: `m${r.meio.length}` }));
  const FALA = 'E o CHANGELOG também', RESPOSTA = 'Estou no README; o CHANGELOG entra já.';
  await vigiarOrdem(r.p, FALA, RESPOSTA);
  await r.p.locator('#pedido').fill(FALA); await r.p.keyboard.press('Enter');
  await r.p.locator('.cv-msg.user.na-fila.no-meio').waitFor();
  r.passos.lote.push({ tipo: 'passo', fase: 'fim', id: 'a', rotulo: 'Rodando um comando', ms: 900, ok: true }, { tipo: 'lida', id: 'm1' });
  await pensandoLogoDepois(r.p, FALA);
  r.passos.lote.push({ tipo: 'parcial', texto: RESPOSTA.slice(0, 18) });
  await r.p.waitForTimeout(500);
  r.passos.lote.push({ tipo: 'texto', texto: RESPOSTA }, { tipo: 'passo', fase: 'inicio', id: 'c', rotulo: 'Editando arquivos', detalhe: 'CHANGELOG.md' });
  await r.p.waitForTimeout(800);
  r.soltar({ mensagem: 'Arrumei os dois.', noMeio: [{ id: 'm1', texto: FALA, quando: T }] });
  await r.p.locator('.cv-msg.assistant', { hasText: 'Arrumei os dois.' }).waitFor();
  await r.p.waitForTimeout(500);
  const o = await ordemVista(r.p);
  assert.equal(o.viuResposta, true);
  assert.deepEqual(o.fora, []);
  assert.equal(o.parou, 0);
  assert.deepEqual(r.erros, []);
});

// ---- questions with options that stay open until their answer (24 Dec 2026) ----
// The owner received two questions in the same speech, sent an unrelated message and both locked. Now each only closes with its
// answer, also with the agent working, on both engines. The stored conversation is the one the page saved: reloading rereads it.
const PERGUNTADOR = { 'zq-perguntas-9': { personagem: 'ideias', instrucoes: '', contas: [], nome: 'Redator', faz: 'Escreve os textos', criadoEm: '2026-12-06T00:00:00Z' } };
const MOTORES_DAS_PERGUNTAS = [['Claude Code', 'claude-code', '/api/claude-code'], ['gateway', 'opencode-go/deepseek-v4.1-flash', '/api/agente']];
const emOpcoes = (pergunta, opcoes, varias) => `\`\`\`opcoes\n${JSON.stringify({ pergunta, opcoes, ...(varias && { varias }) })}\n\`\`\``;
const P_POST = 'O que mudar no post do fórum?', P_TROCO = 'No comentário 5, troco para "a gente"?';
const DUAS = `Os sete textos estão prontos. Só faltam duas escolhas suas.\n\n${emOpcoes(P_POST, ['Reescrever tudo', 'Só o título', 'Cortar pela metade', 'Nada, pode ir assim'])}\n\n${emOpcoes(P_TROCO, ['Sim, troca', 'Não, deixa'])}`;
const comPerguntas = (modelo, falas) => ({ id: ID(95), titulo: 'Textos do lançamento', agente: 'zq-perguntas-9', modelo, esforco: 'high', mensagens: [{ role: 'user', texto: 'Revise os textos', quando: T - 90_000 }, ...falas.map((texto, i) => ({ role: i % 2 ? 'user' : 'assistant', texto, quando: T - 80_000 + i * 1000 }))] });
async function abrirPerguntas(t, modelo, falas = [DUAS], o = {}) {
  const gravada = comPerguntas(modelo, falas);
  const r = await abrir(t, `/conversa?agente=zq-perguntas-9&abrir=${ID(95)}`, { maisAgentes: PERGUNTADOR, extras: [gravada], ...o });
  await r.p.locator('#conversa .cv-perg').first().waitFor();
  const salva = () => r.posts.filter((x) => x.url === '/api/conversas/salvar' && x.corpo.id === ID(95)).at(-1);
  return { ...r, gravada,
    card: (pergunta) => r.p.locator('#conversa .cv-perg', { hasText: pergunta }).last(),
    opcao: (texto) => r.p.locator('#conversa .cv-perg-opcao', { hasText: texto }).last(),
    mandar: async (texto) => { await r.p.locator('#pedido').fill(texto); await r.p.keyboard.press('Enter'); },
    textos: (url) => r.posts.filter((x) => x.url === url).map((x) => x.corpo.texto),
    // Reload with what the page stored, as the database would return.
    recarregar: async () => { gravada.mensagens = salva()?.corpo.mensagens ?? gravada.mensagens; await r.p.reload(); await r.p.locator('#workspace:not(.carregando)').waitFor(); await r.p.locator('#conversa .cv-perg').first().waitFor(); } };
}
// Each question on screen on one line: open, quiet, or what was answered.
const perguntasNaTela = (p) => p.locator('#conversa .cv-perg').evaluateAll((l) => l.map((c) => {
  const escolhidas = [...c.querySelectorAll('.escolhida .cv-perg-txt')].map((n) => n.textContent), dita = c.querySelector('.cv-perg-dita');
  const travada = [...c.querySelectorAll('.cv-perg-opcao')].every((b) => b.disabled) && c.querySelector('.cv-perg-livre').hidden;
  return `${travada ? 'fechada' : c.classList.contains('antiga') ? 'quieta' : 'aberta'}${escolhidas.length ? `: ${escolhidas.join(' + ')}` : dita && !dita.hidden ? `: "${dita.textContent}"` : ''}`;
}));
const esperarPerguntas = async (p, certo, porque) => { for (let i = 0; i < 80 && JSON.stringify(await perguntasNaTela(p)) !== JSON.stringify(certo); i++) await p.waitForTimeout(50); assert.deepEqual(await perguntasNaTela(p), certo, porque); };
// The owner's bubbles, with the quoted question: "[question] answer".
const bolhasDoDono = (p) => p.locator('#conversa .cv-msg.user .cv-corpo, #fila-envio .cv-fila-item').evaluateAll((l) => l.map((c) => { const n = c.cloneNode(true); n.querySelectorAll('.cv-fila-linha, .cv-fila-dica, .cv-fila-acoes').forEach((x) => x.remove()); const q = n.querySelector('.cv-citada'); q?.remove(); return `${q ? `[${q.textContent}] ` : ''}${n.textContent.trim()}`; }));

for (const [motor, modelo, api] of MOTORES_DAS_PERGUNTAS) {
  test(`perguntas abertas (${motor}, agente inventado): a mensagem sem relação não fecha nenhuma; o clique leva a pergunta e fecha só a dela, também depois de recarregar`, { ...sem, timeout: 90_000 }, async (t) => {
    const r = await abrirPerguntas(t, modelo);
    await r.mandar('tem como postar aqui?');
    await r.p.locator('#conversa > .cv-msg.assistant', { hasText: 'feito' }).waitFor();
    await esperarPerguntas(r.p, ['aberta', 'aberta'], 'a mensagem sem relação não fecha nada');
    await r.opcao('Só o título').click();
    await esperarPerguntas(r.p, ['fechada: Só o título', 'aberta']);
    await r.p.waitForFunction(() => document.querySelectorAll('#conversa > .cv-msg.assistant:not(.digitando)').length === 3);
    assert.deepEqual(r.textos(`${api}/mensagem`), ['tem como postar aqui?', `> ${P_POST}\n\nSó o título`], 'o agente sabe a qual pergunta é a resposta');
    const bolhas = ['Revise os textos', 'tem como postar aqui?', `[${P_POST}] Só o título`];
    assert.deepEqual(await bolhasDoDono(r.p), bolhas, 'a pergunta em cima da resposta, sem o ">"');
    await r.recarregar();
    await esperarPerguntas(r.p, ['fechada: Só o título', 'aberta'], 'depois de recarregar');
    assert.deepEqual(await bolhasDoDono(r.p), bolhas);
    // The card field also takes the question, and what was written appears in it.
    await r.card(P_TROCO).locator('input').fill('troca só na primeira frase');
    await r.p.keyboard.press('Enter');
    await esperarPerguntas(r.p, ['fechada: Só o título', 'fechada: "troca só na primeira frase"']);
    await r.p.waitForFunction(() => document.querySelectorAll('#conversa > .cv-msg.assistant:not(.digitando)').length === 4);
    await r.recarregar();
    await esperarPerguntas(r.p, ['fechada: Só o título', 'fechada: "troca só na primeira frase"']);
    // Answered on the other device: this tab, on returning, shows the same answer.
    r.gravada.mensagens = [...r.gravada.mensagens, { role: 'assistant', texto: emOpcoes('Publico agora?', ['Agora', 'Amanhã']), quando: T }];
    const voltar = () => r.p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await voltar();
    await esperarPerguntas(r.p, ['fechada: Só o título', 'fechada: "troca só na primeira frase"', 'aberta']);
    r.gravada.mensagens = [...r.gravada.mensagens, { role: 'user', texto: '> Publico agora?\n\nAmanhã', quando: T + 1000 }, { role: 'assistant', texto: 'Fica para amanhã.', quando: T + 2000 }];
    await voltar();
    await r.p.locator('#conversa > .cv-msg.assistant', { hasText: 'Fica para amanhã.' }).waitFor();
    await esperarPerguntas(r.p, ['fechada: Só o título', 'fechada: "troca só na primeira frase"', 'fechada: Amanhã']);
    assert.deepEqual(r.erros, []);
  });

  test(`perguntas abertas (${motor}, agente inventado): dois cliques com o agente trabalhando empilham duas respostas; o clique repetido não manda de novo`, { ...sem, timeout: 90_000 }, async (t) => {
    // The server takes long to say it received: the card mark does not wait for it.
    const r = await abrirPerguntas(t, modelo, [DUAS], { preparar: (p) => p.route(`**${api}/no-meio`, async (x) => { await new Promise((ok) => setTimeout(ok, 400)); await x.fallback(); }) });
    let soltar; const preso = () => new Promise((ok) => { soltar = ok; }); r.travar(preso); r.travarClaude(preso);
    r.responderMeio(() => ({ entregue: true, id: `m${r.meio.length}` }));
    await r.mandar('tem como postar aqui?');
    await r.p.locator('.cv-msg.digitando').waitFor();
    // The field draft and attachment are not of the question: they stay where they are.
    await r.p.locator('#arquivo').setInputFiles(await pngDaFila(r.p));
    await r.p.locator('#anexos .cv-anexo.ok').waitFor();
    await r.p.locator('#pedido').fill('meu rascunho');
    await r.opcao('Sim, troca').dblclick();
    assert.deepEqual(await perguntasNaTela(r.p), ['aberta', 'fechada: Sim, troca'], 'marcada na hora, antes de o servidor responder');
    await r.opcao('Cortar pela metade').click();
    await esperarPerguntas(r.p, ['fechada: Cortar pela metade', 'fechada: Sim, troca']);
    await r.p.waitForFunction(() => document.querySelectorAll('#conversa .cv-msg.user.na-fila').length === 2);
    assert.deepEqual(r.textos(`${api}/no-meio`), [`> ${P_TROCO}\n\nSim, troca`, `> ${P_POST}\n\nCortar pela metade`], 'uma mensagem por pergunta');
    assert.deepEqual((await bolhasDoDono(r.p)).slice(-2).sort(), [`[${P_TROCO}] Sim, troca`, `[${P_POST}] Cortar pela metade`].sort());
    assert.equal(await r.p.locator('#pedido').inputValue(), 'meu rascunho');
    assert.equal(await r.p.locator('#anexos .cv-anexo.ok').count(), 1);
    // Remove one of those waiting: its card opens again, and only it.
    r.responderMeio(() => ({ entregue: true, id: 'aviso' }));
    const tirar = r.p.locator('#conversa .cv-msg.user.na-fila', { hasText: 'Sim, troca' });
    await tirar.locator('.cv-fila-card').click(); await tirar.locator('.cv-fila-tirar').click();
    await esperarPerguntas(r.p, ['fechada: Cortar pela metade', 'aberta'], 'tirada, a pergunta abre de novo');
    assert.match(r.textos(`${api}/no-meio`).at(-1), /troco para "a gente"\? Sim, troca/, 'o aviso não leva a citação crua');
    // The turn ends having read everything: the stored conversation tells the same story.
    r.travar(null); r.travarClaude(null);
    soltar({ mensagem: 'Cortei o post.', noMeio: r.meio.map((m, i) => ({ id: i === 2 ? 'aviso' : `m${i + 1}`, texto: m.texto, quando: T })) });
    await r.p.locator('#conversa > .cv-msg.assistant', { hasText: 'Cortei o post.' }).waitFor();
    await esperarPerguntas(r.p, ['fechada: Cortar pela metade', 'aberta']);
    await r.recarregar();
    await esperarPerguntas(r.p, ['fechada: Cortar pela metade', 'aberta'], 'depois de recarregar');
    assert.deepEqual(r.erros, []);
  });

  test(`perguntas abertas (${motor}, agente inventado): quando ele não ouve no meio, a resposta espera na fila; tirar da fila abre o cartão, e a que fica roda sozinha`, { ...sem, timeout: 90_000 }, async (t) => {
    const r = await abrirPerguntas(t, modelo);
    let soltar; const preso = () => new Promise((ok) => { soltar = ok; }); r.travar(preso); r.travarClaude(preso);
    await r.mandar('tem como postar aqui?');
    await r.p.locator('.cv-msg.digitando').waitFor();
    await r.opcao('Reescrever tudo').click();
    await r.opcao('Não, deixa').click();
    const itens = r.p.locator('#fila-envio .cv-fila-item');
    await r.p.waitForFunction(() => document.querySelectorAll('#fila-envio .cv-fila-item').length === 2);
    await esperarPerguntas(r.p, ['fechada: Reescrever tudo', 'fechada: Não, deixa']);
    assert.deepEqual((await bolhasDoDono(r.p)).slice(-2), [`[${P_POST}] Reescrever tudo`, `[${P_TROCO}] Não, deixa`]);
    await itens.first().locator('.cv-fila-bolha').click(); await itens.first().locator('.cv-fila-tirar').click();
    await esperarPerguntas(r.p, ['aberta', 'fechada: Não, deixa'], 'tirada da fila, a pergunta abre de novo');
    r.travar(null); r.travarClaude(null); soltar();
    await r.p.waitForFunction(() => document.querySelectorAll('#conversa > .cv-msg.assistant:not(.digitando)').length === 3);
    assert.deepEqual(r.textos(`${api}/mensagem`), ['tem como postar aqui?', `> ${P_TROCO}\n\nNão, deixa`]);
    await esperarPerguntas(r.p, ['aberta', 'fechada: Não, deixa']);
    assert.deepEqual(r.erros, []);
  });
}

test('perguntas abertas: o envio que falha abre o cartão de novo, sem mexer no rascunho; "Tentar de novo" manda a mesma resposta', { ...sem, timeout: 90_000 }, async (t) => {
  let falhar = true;
  const r = await abrirPerguntas(t, 'claude-code', [DUAS], { preparar: (p) => p.route('**/api/claude-code/mensagem', (x) => (falhar ? x.fulfill({ status: 503, json: { erro: 'O agente está fora do ar.' } }) : x.fallback())) });
  await r.p.locator('#pedido').fill('meu rascunho');
  await r.opcao('Só o título').click();
  await r.p.locator('#conversa .cv-mandar', { hasText: 'O agente está fora do ar.' }).waitFor();
  await esperarPerguntas(r.p, ['aberta', 'aberta'], 'não chegou ao agente: segue sem resposta');
  assert.equal(await r.p.locator('#pedido').inputValue(), 'meu rascunho');
  falhar = false;
  await r.p.locator('#conversa .cv-mandar button').click();
  await r.p.locator('#conversa > .cv-msg.assistant', { hasText: 'feito' }).waitFor();
  await esperarPerguntas(r.p, ['fechada: Só o título', 'aberta']);
  assert.deepEqual(r.textos('/api/claude-code/mensagem'), [`> ${P_POST}\n\nSó o título`, `> ${P_POST}\n\nSó o título`]);
  assert.deepEqual(r.erros, []);
});

test('perguntas abertas: a recusada no meio do turno não vai para o campo; o cartão abre de novo com o motivo e o que estava escrito nele', { ...sem, timeout: 90_000 }, async (t) => {
  const r = await abrirPerguntas(t, 'claude-code', [DUAS], { preparar: (p) => p.route('**/api/claude-code/no-meio', (x) => x.fulfill({ status: 400, json: { erro: 'Mensagem recusada.' } })) });
  r.travarClaude(() => new Promise(() => {}));
  await r.mandar('tem como postar aqui?');
  await r.p.locator('.cv-msg.digitando').waitFor();
  await r.p.locator('#pedido').fill('meu rascunho');
  await r.card(P_TROCO).locator('input').fill('só na primeira');
  await r.p.keyboard.press('Enter');
  await r.p.locator('#chat-erro', { hasText: 'Mensagem recusada.' }).waitFor();
  await esperarPerguntas(r.p, ['aberta', 'aberta']);
  assert.equal(await r.p.locator('#pedido').inputValue(), 'meu rascunho');
  assert.equal(await r.card(P_TROCO).locator('input').inputValue(), 'só na primeira');
  assert.deepEqual(r.erros, []);
});

test('perguntas abertas, só no teclado: o foco fica no cartão respondido, o Tab chega na próxima e o fim do turno não o tira de lá', { ...sem, timeout: 90_000 }, async (t) => {
  const r = await abrirPerguntas(t, 'claude-code');
  const onde = () => r.p.evaluate(() => { const a = document.activeElement; return a === document.body ? 'body' : a.id || (a.classList.contains('cv-perg') ? `cartão: ${a.getAttribute('aria-label')}` : a.textContent.replace(/^\d/, '')); });
  await r.opcao('Só o título').focus();
  await r.p.keyboard.press('Enter');
  await esperarPerguntas(r.p, ['fechada: Só o título', 'aberta']);
  assert.equal(await onde(), `cartão: ${P_POST} Respondida: Só o título`, 'o leitor de tela ouve a pergunta e a resposta');
  await r.p.locator('#conversa > .cv-msg.assistant', { hasText: 'feito' }).waitFor();
  await r.p.waitForTimeout(300);
  assert.match(await onde(), /^cartão: /, 'o fim do turno não leva o foco com pergunta aberta logo abaixo');
  await r.p.keyboard.press('Tab');
  assert.equal(await onde(), 'Sim, troca');
  await r.p.keyboard.press('Enter');
  await r.p.waitForFunction(() => document.querySelectorAll('#conversa > .cv-msg.assistant:not(.digitando)').length === 3);
  await r.p.waitForFunction(() => document.activeElement?.id === 'pedido', null, { timeout: 5000 });
  assert.deepEqual(r.erros, []);
});

test('perguntas abertas: conversa antiga não vira pilha de pendências, e quem escreve num cartão não perde o texto quando chega fala nova', { ...sem, timeout: 90_000 }, async (t) => {
  const cor = emOpcoes('Qual cor?', ['Azul', 'Verde']), dia = emOpcoes('Que dia?', ['Hoje', 'Amanhã']);
  // The same question asked twice, the one answered with the plain option text (as was stored before) and the one left behind.
  const falas = [cor, 'Verde', dia, 'depois eu vejo', `De novo.\n\n${dia}`, 'espera', emOpcoes('Qual formato?', ['Texto', 'Vídeo']), 'mudei de assunto', DUAS];
  const r = await abrirPerguntas(t, 'claude-code', falas);
  await esperarPerguntas(r.p, ['fechada: Verde', 'fechada', 'quieta', 'quieta', 'aberta', 'aberta']);
  // The quiet one still answers, and says which question it is.
  const campo = r.card(P_TROCO).locator('input');
  await campo.fill('pela metade');
  let soltar; r.travarClaude(() => new Promise((ok) => { soltar = ok; }));
  await r.p.locator('#conversa .cv-perg-opcao', { hasText: 'Vídeo' }).click();
  await campo.focus();
  await esperarPerguntas(r.p, ['fechada: Verde', 'fechada', 'quieta', 'fechada: Vídeo', 'aberta', 'aberta']);
  assert.deepEqual(r.textos('/api/claude-code/mensagem'), ['> Qual formato?\n\nVídeo']);
  soltar({ mensagem: 'Vídeo, então.' });
  await r.p.locator('#conversa > .cv-msg.assistant', { hasText: 'Vídeo, então.' }).waitFor();
  await r.p.waitForTimeout(300);
  assert.equal(await campo.inputValue(), 'pela metade');
  assert.equal(await campo.evaluate((n) => n === document.activeElement), true, 'o foco segue no campo do cartão');
  assert.deepEqual(r.erros, []);
});

test('várias escolhas com vírgula na opção: vira cartão, volta uma por linha e fica marcada depois de recarregar', { ...sem, timeout: 90_000 }, async (t) => {
  const r = await abrirPerguntas(t, 'opencode-go/deepseek-v4.1-flash', [emOpcoes('Quais textos estão aprovados?', ['Todos os 7', '1, 2 e 3', '4 e 5', '6 e 7', 'Quero mudar algum, vou dizer qual'], true)]);
  assert.doesNotMatch(await r.p.locator('#conversa').innerText(), /"opcoes"/);
  await r.opcao('1, 2 e 3').click(); await r.opcao('6 e 7').click();
  await r.p.locator('.cv-perg-enviar').click();
  await r.p.locator('#conversa > .cv-msg.assistant', { hasText: 'feito' }).waitFor();
  assert.deepEqual(r.textos('/api/agente/mensagem'), ['1, 2 e 3\n6 e 7'], 'uma pergunta só na última fala: vai só a resposta');
  await r.recarregar();
  await esperarPerguntas(r.p, ['fechada: 1, 2 e 3 + 6 e 7']);
  assert.deepEqual(r.erros, []);
});

test('opção "Sim" de uma pergunta não aprova o pedido que espera na conversa: vai como mensagem', { ...sem, timeout: 60_000 }, async (t) => {
  const decididas = [];
  const r = await abrirPerguntas(t, 'opencode-go/deepseek-v4.1-flash', [emOpcoes('Coloco o Fulano em cópia?', ['Sim', 'Não'])], { preparar: rotasDeAprovacao(() => [pedidoDoZap({ sessao: ID(95) })], decididas) });
  await r.p.locator('#conversa .cv-aprov .cv-aprov-sim').waitFor();
  await r.opcao('Sim').click();
  await r.p.locator('#conversa > .cv-msg.assistant', { hasText: 'feito' }).waitFor();
  assert.deepEqual(r.posts.filter((x) => x.url === '/api/agente/mensagem').map((x) => x.corpo.texto), ['Sim']);
  assert.deepEqual(decididas, [], 'o cartão da aprovação segue esperando');
  assert.deepEqual(r.erros, []);
});

test('agente que prospecta: a opção de aprovar pelo chat não vira botão, nem com vírgula ou como objeto; o resto do cartão responde', { ...sem, timeout: 60_000 }, async (t) => {
  const bloco = `\`\`\`opcoes\n${JSON.stringify({ pergunta: 'Como seguimos?', opcoes: ['Aprovo, pode seguir', { label: 'Aprovar assim' }, 'Mudar cidades, só as do sul'], varias: true })}\n\`\`\``;
  // The real module asks the database: here only the agent type arrives as the server would say it.
  const preparar = (p) => p.route((u) => u.pathname === '/api/agentes', async (rota) => {
    const resposta = await rota.fetch(), corpo = await resposta.json();
    await rota.fulfill({ response: resposta, json: { ...corpo, agentes: corpo.agentes.map((a) => (a.id === 'zq-perguntas-9' ? { ...a, tipo: 'prospeccao' } : a)) } });
  });
  const r = await abrirPerguntas(t, 'claude-code', [bloco], { preparar });
  assert.deepEqual(await r.p.locator('#conversa .cv-perg-txt').allTextContents(), ['Mudar cidades, só as do sul']);
  await r.opcao('Mudar cidades').click();
  await r.p.locator('#conversa > .cv-msg.assistant', { hasText: 'feito' }).waitFor();
  assert.deepEqual(r.textos('/api/claude-code/mensagem'), ['Mudar cidades, só as do sul']);
});

// With the cards far apart, if each click went to the end, the owner would have to come all the way back to find the next.
test('perguntas abertas: com outra aberta na mesma fala, responder não rola a conversa nem a resposta ao vivo a puxa; respondida a última, vai ao fim', { ...sem, timeout: 120_000 }, async (t) => {
  const linhas = (n, nome) => Array.from({ length: n }, (_, i) => `${nome} ${i + 1}, com o motivo de cada escolha.`).join('\n\n');
  const comprida = `${linhas(4, 'Texto')}\n\n${emOpcoes(P_POST, ['Reescrever tudo', 'Só o título'])}\n\n`;
  for (const [largura, altura] of [[1440, 900], [390, 844]]) {
    const passos = passosDoMeio();
    // The cards are at the end of the speech: what separates the first from the last is the long middle one.
    const r = await abrirPerguntas(t, 'claude-code', [comprida + emOpcoes('Qual destes ganchos?', Array.from({ length: 9 }, (_, i) => `Gancho ${i + 1}: ${'uma frase comprida de verdade '.repeat(4)}`)) + '\n\n' + emOpcoes(P_TROCO, ['Sim, troca', 'Não, deixa'])], { largura, altura, preparar: (p) => p.route('**/api/agente/passos**', passos.rota) });
    let soltar; r.travarClaude(() => new Promise((ok) => { soltar = ok; }));
    r.responderMeio(() => ({ entregue: true, id: `m${r.meio.length}` }));
    const onde = (texto) => r.opcao(texto).evaluate((b) => Math.round(b.getBoundingClientRect().top));
    const medida = () => r.p.evaluate(() => { const c = document.getElementById('conversa'); return { topo: Math.round(c.scrollTop), longe: Math.round(c.scrollHeight - c.scrollTop - c.clientHeight), botao: !document.getElementById('rolar-fim').hidden }; });
    await r.opcao('Só o título').evaluate((b) => b.scrollIntoView({ block: 'center' }));
    await r.p.waitForTimeout(200);
    const antes = await onde('Só o título');
    await r.opcao('Só o título').click();
    await r.p.locator('.cv-msg.digitando .cv-cartao').waitFor();
    passos.lote.push({ tipo: 'inicio', t: Date.now() }, { tipo: 'parcial', texto: linhas(10, 'Resposta') });
    await r.p.locator('.cv-msg.digitando', { hasText: 'Resposta 10' }).waitFor();
    await r.p.waitForTimeout(400);
    assert.equal(await onde('Só o título'), antes, `${largura}: a opção clicada não saiu do lugar`);
    assert.ok((await medida()).botao, `${largura}: o botão do fim diz que há coisa nova embaixo`);
    // The second, with the turn running, at the end of the speech: near the end of the conversation it does not pull either.
    await r.opcao('Gancho 9').evaluate((b) => b.scrollIntoView({ block: 'center' }));
    await r.p.waitForTimeout(200);
    const segunda = await onde('Gancho 9');
    await r.opcao('Gancho 9').click();
    await r.p.locator('#conversa .cv-msg.user.na-fila').waitFor();
    passos.lote.push({ tipo: 'parcial', texto: linhas(18, 'Resposta') });
    await r.p.locator('.cv-msg.digitando', { hasText: 'Resposta 18' }).waitFor();
    await r.p.waitForTimeout(400);
    assert.equal(await onde('Gancho 9'), segunda, `${largura}: a segunda também fica no lugar`);
    // The last: the conversation follows the end again, also with what arrives later.
    await r.opcao('Não, deixa').evaluate((b) => b.scrollIntoView({ block: 'center' }));
    await r.opcao('Não, deixa').click();
    await r.p.waitForFunction(() => document.querySelectorAll('#conversa .cv-msg.user.na-fila').length === 2);
    await r.p.waitForTimeout(500);
    let m = await medida();
    assert.ok(m.longe < 2 && !m.botao, `${largura}: no fim depois da última (${JSON.stringify(m)})`);
    soltar({ mensagem: linhas(40, 'Final'), noMeio: r.meio.map((x, i) => ({ id: `m${i + 1}`, texto: x.texto, quando: T })) });
    await r.p.locator('#conversa > .cv-msg.assistant:not(.digitando)', { hasText: 'Final 40' }).waitFor();
    await r.p.waitForTimeout(500);
    m = await medida();
    assert.ok(m.longe < 2, `${largura}: segue o fim (${JSON.stringify(m)})`);
    assert.deepEqual(r.erros, []);
  }
});

// Delivery photos (PERGUNTAS_FOTOS=<folder>): in dark, 1440 and 390.
const PERGUNTAS_FOTOS = process.env.PERGUNTAS_FOTOS;
test('fotos: perguntas abertas depois de outra mensagem, uma respondida com ele trabalhando, duas empilhadas, depois de recarregar', { ...sem, skip: !CHROME || !PERGUNTAS_FOTOS, timeout: 180_000 }, async (t) => {
  mkdirSync(PERGUNTAS_FOTOS, { recursive: true });
  for (const [largura, altura] of [[1440, 900], [390, 844]]) {
    const passos = passosDoMeio();
    const r = await abrirPerguntas(t, 'claude-code', [DUAS, 'tem como postar aqui?', 'Daqui eu não publico no fórum. Deixo o texto pronto e você cola lá.'], { largura, altura, preparar: async (p) => { await p.addInitScript(() => localStorage.setItem('revy-tema', 'dark')); await p.route('**/api/agente/passos**', passos.rota); } });
    const tirar = async (nome, onde) => { await r.p.waitForTimeout(350); if (onde != null) await r.p.locator('#conversa').evaluate((c, y) => { c.scrollTop = y === 'fim' ? c.scrollHeight : y; }, onde); await r.p.mouse.move(2, 2); await r.p.waitForTimeout(250); await r.p.screenshot({ path: join(PERGUNTAS_FOTOS, `${nome}-${largura}.png`) }); };
    await tirar('1-duas-abertas-depois-de-outra-mensagem', largura > 400 ? 0 : 150);
    let soltar; r.travarClaude(() => new Promise((ok) => { soltar = ok; }));
    r.responderMeio(() => ({ entregue: true, id: `m${r.meio.length}` }));
    await r.opcao('Só o título').click();
    await r.p.locator('.cv-msg.digitando .cv-cartao').waitFor();
    await tirar('2-uma-respondida-com-ele-trabalhando');
    await r.opcao('Sim, troca').click();
    await r.p.locator('#conversa .cv-msg.user.na-fila').waitFor();
    await tirar('3-duas-respostas-empilhadas', 'fim');
    soltar({ mensagem: 'Feito: título novo no post e "a gente" no comentário 5.', noMeio: [{ id: 'm1', texto: r.meio[0].texto, quando: T }] });
    await r.p.locator('#conversa > .cv-msg.assistant', { hasText: 'Feito: título novo' }).waitFor();
    await r.recarregar();
    await tirar('4-depois-de-recarregar', 'fim');
    if (largura < 400) await tirar('4b-depois-de-recarregar-cartoes', 150);
    const antiga = await abrirPerguntas(t, 'opencode-go/deepseek-v4.1-flash', [emOpcoes('Qual formato?', ['Texto', 'Vídeo']), 'mudei de assunto', emOpcoes('Quais textos estão aprovados?', ['Todos os 7', '1, 2 e 3', '4 e 5', 'Quero mudar algum, vou dizer qual'], true)], { largura, altura, preparar: (p) => p.addInitScript(() => localStorage.setItem('revy-tema', 'dark')) });
    antiga.travar(() => new Promise(() => {}));
    await antiga.p.waitForTimeout(350); await antiga.p.locator('#conversa').evaluate((c) => { c.scrollTop = 0; }); await antiga.p.waitForTimeout(250); await antiga.p.screenshot({ path: join(PERGUNTAS_FOTOS, `5-pergunta-antiga-quieta-e-virgula-${largura}.png`) });
    await antiga.mandar('espera'); await antiga.p.locator('.cv-msg.digitando').waitFor();
    await antiga.opcao('1, 2 e 3').click(); await antiga.opcao('4 e 5').click(); await antiga.p.locator('.cv-perg-enviar').last().click();
    await antiga.p.locator('#fila-envio .cv-fila-item').waitFor(); await antiga.p.waitForTimeout(350);
    await antiga.p.screenshot({ path: join(PERGUNTAS_FOTOS, `6-na-fila-quando-ele-nao-ouve-${largura}.png`) });
  }
});

test('lists: an indented item sits inside the one above, and a task shows a box that says its state', sem, async (t) => {
  const conversation = { id: ID(62), titulo: 'Lista', agente: undefined, mensagens: [
    { role: 'user', texto: 'O que falta?' },
    { role: 'assistant', texto: ['- Groceries', '  - Milk', '  - Bread', '- [x] Pay rent', '- [ ] Call the bank', '', '1. Open the app', '   - on the phone', '2. Sign in', '', '- One', '- Two'].join('\n') },
  ] };
  for (const [dark, largura, altura] of [[false, 1280, 800], [true, 1280, 800], [true, 390, 844]]) {
    const r = await abrir(t, `/conversa?abrir=${ID(62)}`, { largura, altura, extras: [conversation], preparar: comTema(dark) });
    const body = r.p.locator('#conversa .cv-msg.assistant > .cv-corpo');
    await body.locator('ol').waitFor();
    assert.deepEqual(await body.evaluate((e) => [...e.children].map((x) => x.localName)), ['ul', 'ol', 'ul']);
    assert.deepEqual(await body.locator('ul ul li, ol ul li').allTextContents(), ['Milk', 'Bread', 'on the phone']);
    assert.deepEqual(await body.locator('ol > li').evaluateAll((all) => all.map((li) => li.value)), [1, 2]);
    assert.deepEqual(await body.getByRole('img').evaluateAll((all) => all.map((x) => [x.getAttribute('aria-label'), x.parentElement.textContent])), [['Feito', 'Pay rent'], ['Não feito', 'Call the bank']]);
    assert.doesNotMatch(await body.innerText(), /\[[ x]\]/);
    assert.deepEqual(await body.locator('.cv-caixa').evaluateAll((all) => all.map((x) => Boolean(x.querySelector('svg')))), [true, false], 'only a done task has the tick');
    await foto(r.p, `lists-${dark ? 'dark' : 'light'}-${largura}.png`);
    assert.deepEqual(r.erros, []);
  }
});

test('code block: shows its language and copies only the code, by mouse and by keyboard', sem, async (t) => {
  const code = 'const total = [1, 2];\nconsole.log(total);', plain = 'npm run teste';
  const conversation = { id: ID(61), titulo: 'Script', agente: undefined, mensagens: [
    { role: 'user', texto: 'Me passa um script?' },
    { role: 'assistant', texto: ['Aqui está:', '```js', code, '```', 'E para rodar:', '```', plain, '```'].join('\n') },
  ] };
  for (const [dark, largura, altura] of [[false, 1280, 800], [true, 1280, 800], [false, 390, 844], [true, 390, 844]]) {
    const r = await abrir(t, `/conversa?abrir=${ID(61)}`, { largura, altura, extras: [conversation], preparar: comTema(dark) });
    await r.p.evaluate(() => { window.copied = []; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text) => { window.copied.push(text); } } }); });
    const blocks = r.p.locator('#conversa .cv-codigo'), copy = blocks.locator('button');
    await blocks.first().waitFor();
    assert.deepEqual(await blocks.locator('.cv-codigo-lingua').allTextContents(), ['js', '']);
    assert.deepEqual(await blocks.locator('code').allTextContents(), [code, plain]);
    await foto(r.p, `code-block-${dark ? 'dark' : 'light'}-${largura}.png`);
    await copy.first().click();
    assert.equal(await copy.first().innerText(), 'Copiado');
    await copy.last().focus(); await r.p.keyboard.press('Enter');
    assert.deepEqual(await r.p.evaluate(() => window.copied), [code, plain]);
    await r.p.waitForFunction(() => [...document.querySelectorAll('.cv-codigo button')].every((b) => b.innerText === 'Copiar'));
    assert.equal(await copy.first().getAttribute('aria-label'), 'Copiar código');
    const outside = await blocks.first().evaluate((e) => e.querySelector('button').getBoundingClientRect().right > e.getBoundingClientRect().right + 1);
    assert.equal(outside, false, 'the button stays inside the block');
    assert.deepEqual(r.erros, []);
  }
});
