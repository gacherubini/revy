// /api/agente/voz/* routes, state in /api/agente, conversation CSP and dashboard voz* files.
// Real server on free port, temporary workspace, fake gateway: nothing here touches network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { criarServidor } from './server.mjs';
import { criarVoz, MINUTOS_POR_CHAMADA, AINDA_PREPARANDO } from './voice.mjs';
import { iniciarPanorama, SemConexao } from './voice-overview.mjs';
import { arquivoPessoas } from '../../ops/common/paths.mjs';
import { VOZ_NAO_TERMINOU } from '../../ops/operations/agent-notice.mjs';
import { definirSenha } from '../../ops/people/password.mjs';
import { conferir, registroEmMemoria } from '../../ops/approval/approval.mjs';

const AGORA = Date.parse('2026-11-11T15:00:00Z');
const ENV = { GEMINI_API_KEY: 'chave-falsa-teste', OPENCLAW_GATEWAY_TOKEN: 'token-do-gateway-falso' };
const GOOGLE = 'wss://generativelanguage.googleapis.com';
const SESSAO = { voiceSessionId: 'vs-1', provider: 'google', transport: 'provider-websocket', protocol: 'google-live-bidi', clientSecret: 'token-de-uso-unico', websocketUrl: `${GOOGLE}/ws/falso`, audio: {}, initialMessage: { setup: {} }, model: 'modelo-falso' };
const ROTAS = ['iniciar', 'contexto', 'ferramenta', 'fala', 'encerrar'].map((r) => `/api/agente/voz/${r}`);
const ESTATICOS = ['/voice-screen.js', '/voice.css', '/voice.mjs', '/voice-worklet.js'];
// Addresses from before the English names, still asked for by a tab left open.
const ANTIGOS = ['/voz-tela.js', '/voz-worklet.js', '/voz-perfil.js', '/voz.css'];
// Other spellings of same file (percent and case): off must 404 on all.
const GRAFIAS = ['/%76oice.mjs', '/%76oice-worklet.js', '/Voice.mjs'];

function gatewayFalso(respostas = {}) {
  const pedidos = [], ouvintes = new Set(), aoFechar = new Set();
  let aberto = true;
  return {
    pedidos,
    async pedir(metodo, params) { pedidos.push([metodo, params]); const r = respostas[metodo]; return typeof r === 'function' ? r(params) : (r ?? {}); },
    ouvir: (f) => { ouvintes.add(f); return () => ouvintes.delete(f); },
    aoFechar: (f) => { aoFechar.add(f); return () => aoFechar.delete(f); },
    fechar() { if (!aberto) return; aberto = false; [...aoFechar].forEach((f) => f()); },
    get aberto() { return aberto; },
    emitir: (ev) => [...ouvintes].forEach((f) => f(ev)),
    chamou: (m) => pedidos.filter(([x]) => x === m),
  };
}
const chat = (runId, state, message) => ({ type: 'event', event: 'chat', payload: { runId, state, message } });
const vozCom = (gw, extra = {}) => criarVoz({ env: ENV, conectar: async () => gw, ...extra });

// Fake voice only counting calls: off and non-owner cannot reach it.
function vozQueConta() {
  const chamadas = [];
  const marca = (nome, volta = {}) => async (...a) => { chamadas.push(nome); return volta; };
  return {
    chamadas,
    aoEntregar() {}, encerrarTodas: async () => {},
    estado: () => { chamadas.push('estado'); return { pronta: true, falta: [] }; },
    limites: () => ({ minutos: MINUTOS_POR_CHAMADA, silencioSegundos: 60 }),
    iniciar: marca('iniciar', { chamada: 'c', inicio: 1, sessao: {}, limites: {}, camadas: [] }),
    contexto: marca('contexto'), ferramenta: marca('ferramenta'), fala: marca('fala', { repetida: false }), encerrar: marca('encerrar'),
  };
}

async function subir(t, { modulos = { voz: true }, voz, dona = {}, registros = [], avisos = [], env, aprovacoes } = {}) {
  const raiz = await mkdtemp(join(tmpdir(), 'voz-rotas-')); t.after(() => rm(raiz, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
  await mkdir(join(raiz, 'config'), { recursive: true }); await mkdir(join(raiz, 'estado'), { recursive: true }); await writeFile(join(raiz, '.env'), '');
  if (modulos) await writeFile(join(raiz, 'config', 'cliente.json'), JSON.stringify({ modulos }));
  await writeFile(arquivoPessoas(raiz), JSON.stringify({ ana: { dono: true }, bia: { dono: true } }));
  definirSenha(raiz, 'ana', 'senha-da-ana-123'); definirSenha(raiz, 'bia', 'senha-da-bia-123');
  const conversas = { donaDe: async (id) => dona[id] ?? null, registrar: async (p, e) => { registros.push([p, e]); return {}; }, listar: async () => [] };
  const push = { avisar: async (...a) => { avisos.push(a); return {}; }, chavePublica: () => 'k' };
  const s = criarServidor({ raiz, senha: 'x', agora: () => AGORA, sincronizar: () => ({ status: 'ok' }), pausaSync: 0, uso: { listar: async () => [] }, conversas, push, voz, env, ...(aprovacoes && { aprovacoes }) });
  await new Promise((r) => s.listen(0, '127.0.0.1', r)); t.after(() => new Promise((r) => s.close(r)));
  const url = `http://127.0.0.1:${s.address().port}`;
  const entrar = async (usuario, senha) => {
    const r = await fetch(url + '/entrar', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ usuario, senha }) });
    const cookie = r.headers.get('set-cookie').split(';')[0];
    const { csrf } = await (await fetch(url + '/api/agente', { headers: { cookie } })).json();
    return {
      cookie, csrf,
      get: (rota) => fetch(url + rota, { headers: { cookie }, redirect: 'manual' }),
      post: (rota, corpo = {}) => fetch(url + rota, { method: 'POST', headers: { cookie, 'content-type': 'application/json', 'x-painel-csrf': csrf }, body: JSON.stringify(corpo) }),
    };
  };
  const tirarDono = (pessoa) => writeFile(arquivoPessoas(raiz), JSON.stringify({ ana: { dono: true }, [pessoa]: {} }));
  return { url, raiz, entrar, tirarDono };
}
const cru = async (r) => ({ status: r.status, corpo: await r.text(), tipo: r.headers.get('content-type') });

test('voice off: five routes, voz key, CSP and voz* files stay as today', async (t) => {
  const voz = vozQueConta();
  const { entrar } = await subir(t, { modulos: {}, voz });
  const ana = await entrar('ana', 'senha-da-ana-123');
  const inexistente = await cru(await ana.post('/api/agente/inexistente'));
  assert.equal(inexistente.status, 404);
  for (const rota of ROTAS) assert.deepEqual(await cru(await ana.post(rota, { conversa: randomUUID() })), inexistente, rota);
  assert.ok(!('voz' in await (await ana.get('/api/agente')).json()));
  const csp = (await ana.get('/conversa')).headers.get('content-security-policy');
  assert.equal(csp, (await ana.get('/')).headers.get('content-security-policy'));
  assert.ok(!csp.includes('googleapis'));
  const ausente = await cru(await ana.get('/nao-existe.js'));
  for (const arq of [...ESTATICOS, ...ANTIGOS, ...GRAFIAS]) assert.deepEqual(await cru(await ana.get(arq)), ausente, arq);
  assert.deepEqual(voz.chamadas, []);
});

test('voice on: voz* files served with right type, session only', async (t) => {
  const { url, entrar } = await subir(t, { voz: vozQueConta() });
  const ana = await entrar('ana', 'senha-da-ana-123');
  for (const arq of [...ESTATICOS, ...ANTIGOS]) {
    const sem = await fetch(url + arq, { redirect: 'manual' });
    assert.notEqual(sem.status, 200, `${arq} sem sessão`);
    const r = await ana.get(arq);
    assert.equal(r.status, 200, arq);
    assert.match(r.headers.get('content-type'), arq.endsWith('.css') ? /^text\/css/ : /^text\/javascript/);
  }
});

test('voice on, owner: state in /api/agente, server inicio, what is missing without leaking value, CSP only in conversation', async (t) => {
  const ligada = await subir(t, { voz: vozCom(gatewayFalso({ 'talk.client.create': SESSAO })), env: { ...ENV } });
  const ana = await ligada.entrar('ana', 'senha-da-ana-123');
  const csp0 = (await (await fetch(ligada.url + '/entrar')).headers.get('content-security-policy'));
  assert.deepEqual((await (await ana.get('/api/agente')).json()).voz, { pronta: true, falta: [], minutos: 10, silencioSegundos: 60 });
  const conversa = randomUUID();
  const iniciada = await ana.post('/api/agente/voz/iniciar', { conversa });
  // conversation has no owner yet: first person who used it counts (like /api/agente/mensagem)
  assert.equal(iniciada.status, 200);
  assert.equal((await iniciada.json()).inicio, AGORA);
  const csp = (await ana.get('/conversa')).headers.get('content-security-policy');
  assert.ok(csp.includes(`connect-src 'self' ${GOOGLE}`));
  assert.equal(csp, csp0.replace("connect-src 'self'", `connect-src 'self' ${GOOGLE}`));
  for (const pagina of ['/', '/rotinas']) assert.ok(!(await ana.get(pagina)).headers.get('content-security-policy').includes('googleapis'), pagina);

  const sem = await subir(t, { voz: vozCom(gatewayFalso(), { env: {} }), env: { OPENCLAW_GATEWAY_TOKEN: 'valor-secreto-do-token' } });
  const ana2 = await sem.entrar('ana', 'senha-da-ana-123');
  const texto = await (await ana2.get('/api/agente')).text();
  assert.deepEqual(JSON.parse(texto).voz.falta, ['GEMINI_API_KEY', 'OPENCLAW_GATEWAY_TOKEN']);
  assert.ok(!texto.includes('valor-secreto-do-token'));
});

test('voice on, stopped owner: entrance CSP does not open Google, five routes 401 without calling voice', async (t) => {
  const voz = vozQueConta();
  const { entrar, tirarDono } = await subir(t, { voz });
  const bia = await entrar('bia', 'senha-da-bia-123');
  const cspDono = (await (await entrar('ana', 'senha-da-ana-123')).get('/conversa')).headers.get('content-security-policy');
  voz.chamadas.length = 0; // state owner read above does not count
  await tirarDono('bia');
  assert.equal((await bia.get('/api/agente')).status, 401);
  const csp = (await bia.get('/conversa')).headers.get('content-security-policy');
  assert.ok(!csp.includes('googleapis'));
  assert.equal(csp, cspDono.replace(` ${GOOGLE}`, ''));
  for (const rota of ROTAS) assert.equal((await bia.post(rota, { conversa: randomUUID() })).status, 401, rota);
  assert.deepEqual(voz.chamadas, []);
});

test('voice routes: iniciar checks conversation owner and delivers Google session without gateway secrets', async (t) => {
  const gw = gatewayFalso({ 'talk.client.create': SESSAO });
  const conversa = randomUUID();
  const { entrar } = await subir(t, { voz: vozCom(gw), dona: { [conversa]: 'ana' } });
  const ana = await entrar('ana', 'senha-da-ana-123'), bia = await entrar('bia', 'senha-da-bia-123');
  assert.equal((await bia.post('/api/agente/voz/iniciar', { conversa })).status, 404);
  assert.equal((await ana.post('/api/agente/voz/iniciar', { conversa: 'nao-e-uuid' })).status, 400);
  assert.equal(gw.chamou('talk.client.create').length, 0);
  const r = await ana.post('/api/agente/voz/iniciar', { conversa });
  assert.equal(r.status, 200);
  const corpo = await r.json();
  assert.equal(corpo.sessao.clientSecret, 'token-de-uso-unico');
  assert.ok(!JSON.stringify(corpo).includes('token-do-gateway-falso'));
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.equal(gw.chamou('talk.client.create')[0][1].sessionKey, `agent:ana:explicit:${conversa}`);
  // Call is of who opened: other person gets 404.
  assert.equal((await bia.post('/api/agente/voz/encerrar', { chamada: corpo.chamada })).status, 404);
  assert.equal((await ana.post('/api/agente/voz/encerrar', { chamada: corpo.chamada })).status, 200);
});

test('voice routes: finished speech goes to agent session and conversation history', async (t) => {
  const gw = gatewayFalso({ 'talk.client.create': SESSAO });
  const conversa = randomUUID();
  const registros = [];
  const { entrar } = await subir(t, { voz: vozCom(gw), dona: { [conversa]: 'ana' }, registros });
  const ana = await entrar('ana', 'senha-da-ana-123');
  const { chamada } = await (await ana.post('/api/agente/voz/iniciar', { conversa })).json();
  assert.equal((await ana.post('/api/agente/voz/fala', { chamada, entryId: 'u1', role: 'user', texto: 'Quanto falta para o prazo?' })).status, 200);
  assert.equal((await ana.post('/api/agente/voz/fala', { chamada, entryId: 'a1', role: 'assistant', texto: 'Faltam três dias.' })).status, 200);
  // Resending same chunk: does not write again.
  assert.equal((await ana.post('/api/agente/voz/fala', { chamada, entryId: 'a1', role: 'assistant', texto: 'Faltam três dias.' })).status, 200);
  assert.deepEqual(registros.map(([p, e]) => [p, e.id, e.mensagens[0].role, e.mensagens[0].texto]), [['ana', conversa, 'user', 'Quanto falta para o prazo?'], ['ana', conversa, 'assistant', 'Faltam três dias.']]);
  assert.equal(registros[0][1].mensagens[0].voz, true);
  assert.equal(gw.chamou('talk.client.transcript').length, 2);
  assert.equal((await ana.post('/api/agente/voz/fala', { chamada, entryId: 'x', role: 'user', texto: '' })).status, 400);
  await ana.post('/api/agente/voz/encerrar', { chamada });
});

test('voice routes: agent query via bridge and ended call error', async (t) => {
  const gw = gatewayFalso({ 'talk.client.create': SESSAO, 'talk.client.toolCall': () => ({ runId: 'r', agentId: 'ana', agentSessionKey: 'k' }) });
  const conversa = randomUUID();
  const { entrar } = await subir(t, { voz: vozCom(gw), dona: { [conversa]: 'ana' } });
  const ana = await entrar('ana', 'senha-da-ana-123');
  const { chamada } = await (await ana.post('/api/agente/voz/iniciar', { conversa })).json();
  const resposta = ana.post('/api/agente/voz/ferramenta', { chamada, id: 'c1', nome: 'openclaw_agent_consult', args: { question: 'oi' } });
  await new Promise((ok) => setTimeout(ok, 50));
  gw.emitir(chat('r', 'final', { text: 'Resposta do agente.' }));
  assert.deepEqual(await (await resposta).json(), { resultado: 'Resposta do agente.' });
  await ana.post('/api/agente/voz/encerrar', { chamada });
  assert.equal((await ana.post('/api/agente/voz/ferramenta', { chamada, id: 'c2', nome: 'openclaw_agent_consult', args: {} })).status, 404);
  assert.equal((await ana.post('/api/agente/voz/fala', { chamada, entryId: 'e2', role: 'user', texto: 'ainda aí?' })).status, 404);
  assert.equal((await ana.post('/api/agente/voz/rota-que-nao-existe', {})).status, 404);
});

test('voice routes: hanging up while agent prepares writes answer to conversation; ready answer push stays for All', async (t) => {
  const gw = gatewayFalso({ 'talk.client.create': SESSAO, 'talk.client.toolCall': () => ({ runId: 'r-fundo', agentId: 'ana', agentSessionKey: 'k' }) });
  const conversa = randomUUID();
  const registros = [], avisos = [];
  const { entrar } = await subir(t, { voz: vozCom(gw), dona: { [conversa]: 'ana' }, registros, avisos });
  const ana = await entrar('ana', 'senha-da-ana-123');
  const { chamada } = await (await ana.post('/api/agente/voz/iniciar', { conversa })).json();
  const resposta = ana.post('/api/agente/voz/ferramenta', { chamada, id: 'c1', nome: 'openclaw_agent_consult', args: { question: 'prepara o resumo' } });
  await new Promise((ok) => setTimeout(ok, 50));
  await ana.post('/api/agente/voz/encerrar', { chamada });
  assert.deepEqual(await (await resposta).json(), { resultado: AINDA_PREPARANDO, depois: true });
  gw.emitir(chat('r-fundo', 'final', { text: 'Resumo pronto.' }));
  await new Promise((ok) => setTimeout(ok, 50));
  assert.deepEqual(registros.map(([p, e]) => [p, e.id, e.mensagens[0].role, e.mensagens[0].texto]), [['ana', conversa, 'assistant', 'Resumo pronto.']]);
  // Without stored choice "When I need you" counts: ready answer does not become push.
  assert.equal(avisos.length, 0);
});

test('voice routes: query failing after voice pushes on default, with Revy name', async (t) => {
  const gw = gatewayFalso({ 'talk.client.create': SESSAO, 'talk.client.toolCall': () => ({ runId: 'r-erro', agentId: 'ana', agentSessionKey: 'k' }) });
  const conversa = randomUUID();
  const registros = [], avisos = [];
  const { entrar } = await subir(t, { voz: vozCom(gw), dona: { [conversa]: 'ana' }, registros, avisos });
  const ana = await entrar('ana', 'senha-da-ana-123');
  const { chamada } = await (await ana.post('/api/agente/voz/iniciar', { conversa })).json();
  const resposta = ana.post('/api/agente/voz/ferramenta', { chamada, id: 'c1', nome: 'openclaw_agent_consult', args: { question: 'x' } });
  await new Promise((ok) => setTimeout(ok, 50));
  await ana.post('/api/agente/voz/encerrar', { chamada });
  assert.deepEqual(await (await resposta).json(), { resultado: AINDA_PREPARANDO, depois: true });
  gw.emitir(chat('r-erro', 'error', undefined, 'falhou'));
  await new Promise((ok) => setTimeout(ok, 50));
  assert.equal(registros.length, 1);
  assert.equal(avisos.length, 1, 'a falha pede o dono: passa no "Quando precisar de você"');
  assert.equal(avisos[0][0], 'ana');
  assert.deepEqual([avisos[0][1].titulo, avisos[0][1].corpo], ['Revy', VOZ_NAO_TERMINOU]);
  assert.ok(avisos[0][1].url.includes(conversa));
});

test('voice routes: require session and CSRF', async (t) => {
  const { url, entrar } = await subir(t, { voz: vozCom(gatewayFalso({ 'talk.client.create': SESSAO })) });
  const ana = await entrar('ana', 'senha-da-ana-123');
  assert.equal((await fetch(url + '/api/agente/voz/iniciar', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 401);
  assert.equal((await fetch(url + '/api/agente/voz/iniciar', { method: 'POST', headers: { cookie: ana.cookie, 'content-type': 'application/json' }, body: '{}' })).status, 403);
});

test('context route: iniciar lists layers, each arrives alone, only call owner reads', async (t) => {
  const esperar = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const fonte = (id, ler) => ({ id, nome: id.toUpperCase(), ler });
  const pessoas = [];
  const panorama = ({ pessoa }) => { pessoas.push(pessoa); return iniciarPanorama({ registrar: () => {}, fontes: [fonte('lenta', async () => { await esperar(300); return 'dado lento'; }), fonte('rapida', async () => 'dado rapido'), fonte('sem', async () => { throw new SemConexao('x'); })] }); };
  const conversa = randomUUID();
  const { entrar } = await subir(t, { voz: vozCom(gatewayFalso({ 'talk.client.create': SESSAO }), { panorama }), dona: { [conversa]: 'ana' } });
  const ana = await entrar('ana', 'senha-da-ana-123'), bia = await entrar('bia', 'senha-da-bia-123');
  const iniciada = await (await ana.post('/api/agente/voz/iniciar', { conversa })).json();
  assert.deepEqual(iniciada.camadas, ['lenta', 'rapida', 'sem']);
  assert.deepEqual(pessoas, ['ana']);
  const t0 = Date.now();
  const lenta = ana.post('/api/agente/voz/contexto', { chamada: iniciada.chamada, camada: 'lenta' }).then(async (r) => [Date.now() - t0, await r.json()]);
  const rapida = await (await ana.post('/api/agente/voz/contexto', { chamada: iniciada.chamada, camada: 'rapida' })).json();
  assert.deepEqual(rapida, { fonte: 'RAPIDA', texto: 'dado rapido' });
  assert.ok(Date.now() - t0 < 250, 'a rápida não espera a lenta');
  const [ms, corpo] = await lenta;
  assert.deepEqual(corpo, { fonte: 'LENTA', texto: 'dado lento' });
  assert.ok(ms >= 200);
  assert.deepEqual(await (await ana.post('/api/agente/voz/contexto', { chamada: iniciada.chamada, camada: 'sem' })).json(), { vazia: true });
  assert.equal((await ana.post('/api/agente/voz/contexto', { chamada: iniciada.chamada, camada: 'nao-existe' })).status, 400);
  assert.equal((await ana.post('/api/agente/voz/contexto', { chamada: iniciada.chamada })).status, 400);
  assert.equal((await bia.post('/api/agente/voz/contexto', { chamada: iniciada.chamada, camada: 'rapida' })).status, 404);
  await ana.post('/api/agente/voz/encerrar', { chamada: iniciada.chamada });
  assert.equal((await ana.post('/api/agente/voz/contexto', { chamada: iniciada.chamada, camada: 'rapida' })).status, 404);
});

test('iniciar: panorama failing at start does not drop call', async () => {
  const v = criarVoz({ env: ENV, conectar: async () => gatewayFalso({ 'talk.client.create': SESSAO }), panorama: () => { throw new Error('quebrou'); } });
  const orig = console.error; console.error = () => {};
  try { const r = await v.iniciar({ pessoa: 'ana', conversa: randomUUID() }); assert.deepEqual(r.camadas, []); } finally { console.error = orig; }
  await v.encerrarTodas();
});

test('a spoken "sim" approves nothing: request stays pending, only card button decides', async (t) => {
  const estado = registroEmMemoria();
  const gw = gatewayFalso({ 'talk.client.create': SESSAO });
  const conversa = randomUUID();
  const clique = { toolName: 'playwright__browser_click', params: { element: 'Enviar', ref: 'e1' } };
  const pedido = (await conferir(estado, { agente: 'ana', chave: `agent:ana:explicit:${conversa}`, sessao: conversa, ...clique })).aprovacao;
  const { entrar } = await subir(t, { voz: vozCom(gw), dona: { [conversa]: 'ana' }, aprovacoes: estado });
  const ana = await entrar('ana', 'senha-da-ana-123');
  const { chamada } = await (await ana.post('/api/agente/voz/iniciar', { conversa })).json();
  const pendente = async () => (await (await ana.get('/api/aprovacoes/pendentes')).json()).aprovacoes.map((a) => [a.id, a.estado]);
  for (const [i, texto] of ['sim', 'pode fazer'].entries()) {
    assert.equal((await ana.post('/api/agente/voz/fala', { chamada, entryId: `u${i}`, role: 'user', texto })).status, 200);
    assert.deepEqual(await pendente(), [[pedido.id, 'pendente']], texto);
  }
  assert.equal((await estado.ler(pedido.id)).estado, 'pendente');
  const r = await ana.post('/api/aprovacoes/decidir', { id: pedido.id, decisao: 'aceitar' });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).aprovacao.estado, 'aceito');
  await ana.post('/api/agente/voz/encerrar', { chamada });
});

test('GET /api/agente with voice on neither opens gateway nor builds panorama', async (t) => {
  let conectou = 0, panoramas = 0;
  const voz = criarVoz({ env: ENV, conectar: async () => { conectou++; return gatewayFalso(); }, panorama: () => { panoramas++; return []; } });
  const { entrar } = await subir(t, { voz });
  const ana = await entrar('ana', 'senha-da-ana-123');
  await ana.get('/api/agente'); await ana.get('/api/agente');
  assert.deepEqual([conectou, panoramas], [0, 0]);
});

// --- voice settings in profile (Task 7b) ---
import { readFile } from 'node:fs/promises';
const AJUSTE = { nome: 'Jarvis', modo: 'debochado', voz: 'Puck', paciencia: 'paciente', sensibilidade: 'baixa', respostas: 'normais', camadas: { agenda: true, email: false, projetos: true } };
const T7B = { timeout: 60_000 };

test('profile/voice on, owner: GET brings settings and options; POST writes config/cliente.json and returns commit', T7B, async (t) => {
  const { entrar, raiz } = await subir(t, { voz: vozQueConta() });
  const ana = await entrar('ana', 'senha-da-ana-123');
  const antes = await (await ana.get('/api/perfil')).json();
  assert.equal(antes.voz.ajustes.nome, '');
  assert.equal(antes.voz.ajustes.voz, 'Charon');
  assert.deepEqual(antes.voz.opcoes.modos.map((m) => m.id), ['debochado', 'direto', 'parceiro', 'formal']);
  assert.ok(antes.voz.opcoes.modos.every((m) => m.nome && m.descricao));
  const r = await ana.post('/api/perfil/voz', AJUSTE);
  assert.equal(r.status, 200);
  const corpo = await r.json();
  assert.equal(corpo.commit, 'ok');
  assert.deepEqual(corpo.ajustes, AJUSTE);
  const arquivo = JSON.parse(await readFile(join(raiz, 'config', 'cliente.json'), 'utf8'));
  assert.deepEqual(arquivo.voz, AJUSTE);
  assert.deepEqual(arquivo.modulos, { voz: true });
  assert.deepEqual((await (await ana.get('/api/perfil')).json()).voz.ajustes, AJUSTE);
});

test('profile/voice: value outside list is 400, file unchanged; without CSRF 403', T7B, async (t) => {
  const { entrar, raiz, url } = await subir(t, { voz: vozQueConta() });
  const ana = await entrar('ana', 'senha-da-ana-123');
  const antes = await readFile(join(raiz, 'config', 'cliente.json'), 'utf8');
  for (const ruim of [{ ...AJUSTE, modo: 'sarcastico' }, { ...AJUSTE, voz: 'Zeca' }, { ...AJUSTE, nome: 'x'.repeat(31) }, { ...AJUSTE, nome: 'Jar<vis>' }, { ...AJUSTE, camadas: { agenda: 1, email: true, projetos: true } }, { ...AJUSTE, extra: true }]) {
    assert.equal((await ana.post('/api/perfil/voz', ruim)).status, 400, JSON.stringify(ruim));
  }
  assert.equal(await readFile(join(raiz, 'config', 'cliente.json'), 'utf8'), antes);
  const semCsrf = await fetch(url + '/api/perfil/voz', { method: 'POST', headers: { cookie: ana.cookie, 'content-type': 'application/json' }, body: JSON.stringify(AJUSTE) });
  assert.equal(semCsrf.status, 403);
  assert.equal(await readFile(join(raiz, 'config', 'cliente.json'), 'utf8'), antes);
});

test('profile/voice: stopped owner gets 401, writes nothing', T7B, async (t) => {
  const { entrar, raiz, tirarDono } = await subir(t, { voz: vozQueConta() });
  const bia = await entrar('bia', 'senha-da-bia-123');
  await tirarDono('bia');
  assert.equal((await bia.get('/api/perfil')).status, 401);
  assert.equal((await bia.post('/api/perfil/voz', AJUSTE)).status, 401);
  assert.ok(!('voz' in JSON.parse(await readFile(join(raiz, 'config', 'cliente.json'), 'utf8'))));
});

test('pins: profile/voice off: route is unknown route 404, profile GET unchanged', T7B, async (t) => {
  const { entrar, raiz } = await subir(t, { modulos: {}, voz: vozQueConta() });
  const ana = await entrar('ana', 'senha-da-ana-123');
  const inexistente = await cru(await ana.post('/api/agente/inexistente'));
  assert.deepEqual(await cru(await ana.post('/api/perfil/voz', AJUSTE)), inexistente);
  const perfil = await (await ana.get('/api/perfil')).json();
  // `ajustes` only shows when Settings page exists; `google`, when there is way to link account.
  assert.deepEqual(Object.keys(perfil).filter((k) => !['ajustes', 'google'].includes(k)).sort(), ['csrf', 'escolhas', 'foto', 'fuso', 'id', 'idioma', 'minSenha', 'nome', 'papel', 'tecnico', 'telegram', 'temSenha']);
  assert.ok(!('voz' in JSON.parse(await readFile(join(raiz, 'config', 'cliente.json'), 'utf8'))));
});

test('pins: profile/voice: spoken "muda para o modo formal" passes no mode-changing route', T7B, async (t) => {
  const { entrar, raiz } = await subir(t, { voz: vozQueConta() });
  const ana = await entrar('ana', 'senha-da-ana-123');
  const r = await ana.post('/api/agente/voz/fala', { chamada: 'c', entryId: 'e1', role: 'user', texto: 'muda para o modo formal' });
  assert.equal(r.status, 200);
  assert.ok(!('voz' in JSON.parse(await readFile(join(raiz, 'config', 'cliente.json'), 'utf8'))));
});

test('iniciar via server: cliente.json with voz key reaches talk.client.create (default settings path)', { timeout: 60_000 }, async (t) => {
  const gw = gatewayFalso({ 'talk.client.create': SESSAO });
  const raiz = await mkdtemp(join(tmpdir(), 'voz-padrao-')); t.after(() => rm(raiz, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
  await mkdir(join(raiz, 'config'), { recursive: true }); await mkdir(join(raiz, 'estado'), { recursive: true }); await writeFile(join(raiz, '.env'), '');
  await writeFile(join(raiz, 'config', 'cliente.json'), JSON.stringify({ modulos: { voz: true }, voz: { nome: 'Jarvis', modo: 'parceiro', voz: 'Kore', paciencia: 'paciente', sensibilidade: 'alta' } }));
  await writeFile(arquivoPessoas(raiz), JSON.stringify({ ana: { dono: true } }));
  definirSenha(raiz, 'ana', 'senha-da-ana-123');
  const conversa = randomUUID();
  const conversas = { donaDe: async () => null, registrar: async () => ({}), listar: async () => [] };
  const push = { avisar: async () => ({}), chavePublica: () => 'k' };
  const s = criarServidor({ raiz, senha: 'x', agora: () => AGORA, sincronizar: () => ({ status: 'ok' }), pausaSync: 0, uso: { listar: async () => [] }, conversas, push, env: { ...ENV }, conectarVoz: async () => gw });
  await new Promise((r) => s.listen(0, '127.0.0.1', r)); t.after(() => new Promise((r) => s.close(r)));
  const url = `http://127.0.0.1:${s.address().port}`;
  const e = await fetch(url + '/entrar', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ usuario: 'ana', senha: 'senha-da-ana-123' }) });
  const cookie = e.headers.get('set-cookie').split(';')[0];
  const { csrf } = await (await fetch(url + '/api/agente', { headers: { cookie } })).json();
  const r = await fetch(url + '/api/agente/voz/iniciar', { method: 'POST', headers: { cookie, 'content-type': 'application/json', 'x-painel-csrf': csrf }, body: JSON.stringify({ conversa }) });
  assert.equal(r.status, 200);
  const corpo = await r.json();
  const params = gw.chamou('talk.client.create')[0][1];
  assert.equal(params.voice, 'Kore');
  assert.equal(params.silenceDurationMs, 1400);
  assert.equal(params.vadThreshold, 0.3);
  assert.equal(corpo.nome, 'Jarvis');
  assert.ok(corpo.jeito.includes('Tom de parceiro'));
});
