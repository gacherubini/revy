// Dashboard voice conversation (owner only, `voz` module). The browser never talks to the gateway: this module opens a WebSocket connection from the
// server to the OpenClaw gateway (token OPENCLAW_GATEWAY_TOKEN, which does not leave here), asks Talk realtime for a
// Gemini Live session (talk.client.create) and hands the browser only what it needs: Google's address and the
// single-use token. Questions and action requests return by the bridge (talk.client.toolCall) and run the person's agent
// in the conversation session. The finished speech goes to the agent session (talk.client.transcript).
//
// One gateway connection per call: the consultation `chat` events arrive on it, as in Control UI.
import { randomUUID } from 'node:crypto';
import { erro, ehObjeto as registro } from '../../ops/common/util.mjs';
import { portaDoGateway } from '../../ops/common/ports.mjs';

export function chaveDaConversa(pessoa, conversa) { return `agent:${pessoa}:explicit:${conversa.toLowerCase()}`; }

export const urlDoGateway = (env = process.env) => `ws://127.0.0.1:${portaDoGateway(env)}`;
// Use cap: the call drops by itself. The browser warns the person; the server is the real lock.
export const MINUTOS_POR_CHAMADA = 10;
export const SEGUNDOS_DE_SILENCIO = 60;
const FOLGA_DO_SERVIDOR_MS = 60_000;
// The voice waits for the agent reply up to ESPERA_DA_VOZ_MS. After that, or if the person interrupts or hangs up, the
// voice says it is still preparing and the agent goes on: the reply goes written to the conversation (aoEntregar) and push warns.
// Only stops for real whoever asks to stop (the voice calls openclaw_agent_control with cancel).
export const ESPERA_DA_VOZ_MS = 120_000;
const TEMPO_CONSULTA_MS = 20 * 60_000;
export const AINDA_PREPARANDO = 'Ainda estou preparando. Quando ficar pronto, a resposta aparece escrita nesta conversa e chega um aviso.';
const FALHOU_DEPOIS = 'Não consegui terminar o que você pediu na conversa por voz. Pode pedir de novo?';
const TEMPO_PEDIDO_MS = 30_000;
const MAX_FALA = 8000;
const FERRAMENTAS = new Set(['openclaw_agent_consult', 'openclaw_agent_control']);
const ENTRADA = /^[\w.:-]{1,80}$/;

// Google's address arriving from the gateway: only wss on Google's host, without user/password and without query/hash. The single-use
// token is put by the browser; a URL with key (the gateway's non-constrained path) never goes there.
function enderecoDaVoz(websocketUrl) {
  let u;
  try { u = new URL(String(websocketUrl)); } catch { return null; }
  if (u.protocol !== 'wss:' || u.hostname !== 'generativelanguage.googleapis.com' || u.username || u.password) return null;
  return `${u.origin}${u.pathname}`;
}

// --- the voice style: name, conversation mode and per-call settings (config/cliente.json, `voz` key) ---
// Each mode's text is fixed here, chosen by id: nothing the person writes enters the instructions besides the name
// (only letters, space and hyphen). The owner profile rules; saying "switch to mode X" in the call changes nothing.
export const MODOS = Object.freeze({
  debochado: { nome: 'Debochado', descricao: 'Ironia leve e uma piada curta quando cabe.', texto: 'Tom debochado: ironia leve, uma piada curta quando cabe, provocação de colega. A graça vem antes ou depois do dado, nunca no lugar dele. Sem piada com saúde, perda, demissão ou cliente insatisfeito, nem com a pessoa irritada ou com pressa (aí fique direto). Sem palavrão e sem repetir piada.' },
  direto: { nome: 'Direto', descricao: 'Só o que foi pedido, sem piada e sem rodeio.', texto: 'Tom direto: só o que foi pedido, em uma ou duas frases, sem piada e sem rodeio.' },
  parceiro: { nome: 'Parceiro', descricao: 'Calmo, explica o porquê e pergunta antes de supor.', texto: 'Tom de parceiro: calmo, explique o porquê em poucas frases e pergunte antes de supor.' },
  formal: { nome: 'Formal', descricao: 'Para quando tem gente ouvindo: sem gíria e sem piada.', texto: 'Tom formal, para quando tem gente ouvindo: sem gíria e sem piada, frases completas.' },
});
export const VOZES = Object.freeze(['Charon', 'Puck', 'Kore', 'Fenrir', 'Aoede', 'Orus']);
export const PACIENCIAS = Object.freeze({ rapida: { nome: 'Rápida', ms: 500 }, normal: { nome: 'Normal', ms: 800 }, paciente: { nome: 'Paciente', ms: 1400 } });
export const SENSIBILIDADES = Object.freeze({ baixa: { nome: 'Baixa', limiar: 0.7 }, normal: { nome: 'Normal', limiar: 0.5 }, alta: { nome: 'Alta', limiar: 0.3 } });
export const RESPOSTAS = Object.freeze({ curtas: { nome: 'Curtas', texto: 'Respostas curtas: uma ou duas frases, a não ser que peçam mais.' }, normais: { nome: 'Normais', texto: 'Respostas de tamanho normal: o que for preciso, sem encher de detalhe.' } });
export const CAMADAS_AJUSTAVEIS = Object.freeze(['agenda', 'email', 'projetos']);
export const AJUSTES_PADRAO = Object.freeze({ nome: '', modo: 'direto', voz: 'Charon', paciencia: 'normal', sensibilidade: 'normal', respostas: 'curtas', camadas: Object.freeze({ agenda: true, email: true, projetos: true }) });
export const MAX_NOME = 30;

const nomeValido = (v) => typeof v === 'string' && v.length >= 1 && v.length <= MAX_NOME && /^[\p{L} -]+$/u.test(v) && /\p{L}/u.test(v);
const naLista = (mapa, v) => typeof v === 'string' && Object.hasOwn(mapa, v);

// File with a bad value: each field falls to its default and the rest goes on.
export function normalizarVoz(bruto) {
  const b = registro(bruto) ? bruto : {};
  const c = registro(b.camadas) ? b.camadas : {};
  const nome = typeof b.nome === 'string' ? b.nome.trim() : '';
  return {
    nome: nomeValido(nome) ? nome : AJUSTES_PADRAO.nome,
    modo: naLista(MODOS, b.modo) ? b.modo : AJUSTES_PADRAO.modo,
    voz: VOZES.includes(b.voz) ? b.voz : AJUSTES_PADRAO.voz,
    paciencia: naLista(PACIENCIAS, b.paciencia) ? b.paciencia : AJUSTES_PADRAO.paciencia,
    sensibilidade: naLista(SENSIBILIDADES, b.sensibilidade) ? b.sensibilidade : AJUSTES_PADRAO.sensibilidade,
    respostas: naLista(RESPOSTAS, b.respostas) ? b.respostas : AJUSTES_PADRAO.respostas,
    camadas: Object.fromEntries(CAMADAS_AJUSTAVEIS.map((k) => [k, typeof c[k] === 'boolean' ? c[k] : true])),
  };
}

// What the person sends by the profile: closed list, nothing extra, no hidden default (except the name, which may be missing).
export function validarVoz(d) {
  const ruim = (campo) => erro(400, `Valor inválido em ${campo}.`);
  if (!registro(d)) throw erro(400, 'Pedido inválido.');
  const permitidas = ['nome', 'modo', 'voz', 'paciencia', 'sensibilidade', 'respostas', 'camadas'];
  for (const k of Object.keys(d)) if (!permitidas.includes(k)) throw ruim(k);
  const nome = d.nome === undefined ? '' : d.nome;
  if (typeof nome !== 'string') throw erro(400, 'O nome só pode ter letras, espaço e hífen, até 30.');
  const limpo = nome.trim();
  if (limpo && !nomeValido(limpo)) throw erro(400, 'O nome só pode ter letras, espaço e hífen, até 30.');
  if (!naLista(MODOS, d.modo)) throw ruim('modo');
  if (!VOZES.includes(d.voz)) throw ruim('voz');
  if (!naLista(PACIENCIAS, d.paciencia)) throw ruim('paciência');
  if (!naLista(SENSIBILIDADES, d.sensibilidade)) throw ruim('sensibilidade');
  if (!naLista(RESPOSTAS, d.respostas)) throw ruim('respostas');
  const c = d.camadas;
  if (!registro(c) || Object.keys(c).length !== CAMADAS_AJUSTAVEIS.length || !CAMADAS_AJUSTAVEIS.every((k) => typeof c[k] === 'boolean')) throw ruim('camadas');
  return { nome: limpo, modo: d.modo, voz: d.voz, paciencia: d.paciencia, sensibilidade: d.sensibilidade, respostas: d.respostas, camadas: Object.fromEntries(CAMADAS_AJUSTAVEIS.map((k) => [k, c[k]])) };
}

// The block the screen sends Gemini right after the session opens, before the layers. Pure function.
export function jeitoDaVoz(cfg) {
  const a = normalizarVoz(cfg ?? AJUSTES_PADRAO);
  return ['JEITO DA CONVERSA', a.nome && `Seu nome é ${a.nome}.`, MODOS[a.modo].texto, RESPOSTAS[a.respostas].texto].filter(Boolean).join('\n');
}

// Only what talk.client.create accepts per call.
export function paramsDaVoz(cfg) {
  const a = normalizarVoz(cfg ?? AJUSTES_PADRAO);
  return { voice: a.voz, silenceDurationMs: PACIENCIAS[a.paciencia].ms, vadThreshold: SENSIBILIDADES[a.sensibilidade].limiar };
}

// The profile form options (labels and descriptions come from here, the screen does not repeat the lists).
export const opcoesDaVoz = () => ({
  modos: Object.entries(MODOS).map(([id, m]) => ({ id, nome: m.nome, descricao: m.descricao })),
  vozes: [...VOZES],
  paciencias: Object.entries(PACIENCIAS).map(([id, p]) => ({ id, nome: p.nome })),
  sensibilidades: Object.entries(SENSIBILIDADES).map(([id, p]) => ({ id, nome: p.nome })),
  respostas: Object.entries(RESPOSTAS).map(([id, p]) => ({ id, nome: p.nome })),
});

// The reply text of a `chat` event: `text`, or the text-type parts of `content`.
export function textoDaMensagem(m) {
  if (!registro(m)) return '';
  if (typeof m.text === 'string') return m.text;
  return (Array.isArray(m.content) ? m.content : []).map((p) => (registro(p) && p.type === 'text' && typeof p.text === 'string' ? p.text : '')).filter(Boolean).join('\n\n').trim();
}

// Gateway protocol client (v4): the gateway sends `connect.challenge`, the client answers with `connect`
// (local backend with the shared token, without device) and from then on it is request/response and events.
// `Socket` is injectable: tests use a fake. `scopes`: the chat turn also asks operator.admin, as the CLI does when
// switching the model (the gateway only lets a local backend with the token pass --model).
export const ESCOPOS_PADRAO = Object.freeze(['operator.read', 'operator.write']);
export function abrirGateway({ url = urlDoGateway(), token, Socket = globalThis.WebSocket, tempoDeConexao = 20_000, scopes = ESCOPOS_PADRAO } = {}) {
  return new Promise((pronto, falhou) => {
    if (!Socket) return falhou(new Error('sem WebSocket neste Node'));
    if (!token) return falhou(new Error('falta OPENCLAW_GATEWAY_TOKEN'));
    let ws;
    try { ws = new Socket(url); } catch (e) { return falhou(e); }
    let n = 0, aberto = false, fechado = false;
    const pendentes = new Map(), ouvintes = new Set(), aoFechar = new Set();
    const encerrar = (porque) => {
      if (fechado) return;
      fechado = true; clearTimeout(limite);
      for (const p of pendentes.values()) { clearTimeout(p.relogio); p.no(porque); }
      pendentes.clear();
      for (const f of [...aoFechar]) { try { f(); } catch { /* listener does not bring down */ } }
      try { ws.close(); } catch { /* already closed */ }
    };
    const limite = setTimeout(() => { falhou(new Error('o gateway não respondeu à conexão')); encerrar(new Error('conexão cortada')); }, tempoDeConexao);
    limite.unref?.();
    // `final`: the request the gateway accepts before finishing (`agent`). The first response, with status "accepted", goes to
    // `aoAceitar` (brings the runId); the promise waits for the final response, with the same id.
    const pedir = (method, params, { timeoutMs = TEMPO_PEDIDO_MS, sinal, final = false, aoAceitar } = {}) => new Promise((ok, no) => {
      if (fechado) return no(new Error('conexão com o gateway fechada'));
      if (sinal?.aborted) return no(Object.assign(new Error('cancelado'), { name: 'AbortError' }));
      const id = String(++n);
      const relogio = setTimeout(() => { pendentes.delete(id); no(new Error(`o gateway não respondeu a ${method}`)); }, timeoutMs);
      relogio.unref?.();
      pendentes.set(id, { ok, no, relogio, final, aoAceitar });
      sinal?.addEventListener('abort', () => { if (pendentes.delete(id)) { clearTimeout(relogio); no(Object.assign(new Error('cancelado'), { name: 'AbortError' })); } }, { once: true });
      try { ws.send(JSON.stringify({ type: 'req', id, method, params })); } catch (e) { pendentes.delete(id); clearTimeout(relogio); no(e); }
    });
    const gateway = {
      pedir,
      ouvir: (f) => { ouvintes.add(f); return () => ouvintes.delete(f); },
      aoFechar: (f) => { aoFechar.add(f); return () => aoFechar.delete(f); },
      fechar: () => encerrar(new Error('conexão fechada')),
      get aberto() { return aberto && !fechado; },
    };
    ws.addEventListener('message', (m) => {
      let f;
      try { f = JSON.parse(typeof m.data === 'string' ? m.data : String(m.data)); } catch { return; }
      if (!registro(f)) return;
      if (f.type === 'event' && f.event === 'connect.challenge') {
        pedir('connect', { minProtocol: 4, maxProtocol: 4, client: { id: 'gateway-client', version: '1.0.0', platform: 'node', mode: 'backend' }, role: 'operator', scopes: [...scopes], caps: [], auth: { token } })
          .then(() => { aberto = true; clearTimeout(limite); pronto(gateway); }, (e) => { falhou(e); encerrar(e); });
        return;
      }
      if (f.type === 'res') {
        const p = pendentes.get(f.id);
        if (!p) return;
        if (f.ok && p.final && registro(f.payload) && f.payload.status === 'accepted') { try { p.aoAceitar?.(f.payload); } catch { /* listener does not bring down */ } return; }
        pendentes.delete(f.id); clearTimeout(p.relogio);
        if (f.ok) p.ok(f.payload); else p.no(Object.assign(new Error(f.error?.message ?? 'erro do gateway'), { codigo: f.error?.code, detalhes: f.error?.details, tentarDeNovo: f.error?.retryable === true, payload: f.payload }));
        return;
      }
      if (f.type === 'event') for (const o of [...ouvintes]) { try { o(f); } catch { /* listener does not bring down */ } }
    });
    ws.addEventListener('close', () => { falhou(new Error('o gateway fechou a conexão')); encerrar(new Error('o gateway fechou a conexão')); });
    ws.addEventListener('error', () => { falhou(new Error('não consegui falar com o gateway')); encerrar(new Error('erro de conexão')); });
  });
}

// Waits for the end of a consultation (`runId`): the `chat` event with state final brings the text. Those arriving before anyone
// waits stay stored. Returns the text; cancel (signal) or agent failure reject.
function esperador(gateway) {
  const guardados = new Map(), esperando = new Map();
  const GUARDADOS_MAX = 50; // ownerless events are bounded: the operator connection may see chats of other sessions.
  const concluir = (runId, ev) => {
    const e = esperando.get(runId);
    if (!e) return false;
    esperando.delete(runId); clearTimeout(e.relogio);
    if (ev.state === 'final') e.ok(textoDaMensagem(ev.message) || 'O agente terminou sem texto.');
    else if (ev.state === 'aborted') e.no(Object.assign(new Error('consulta cancelada'), { name: 'AbortError' }));
    else e.no(new Error(ev.errorMessage || 'o agente falhou'));
    return true;
  };
  gateway.ouvir((f) => {
    if (f.event !== 'chat' || !registro(f.payload) || typeof f.payload.runId !== 'string') return;
    if (!['final', 'aborted', 'error'].includes(f.payload.state)) return;
    if (!concluir(f.payload.runId, f.payload)) {
      guardados.set(f.payload.runId, f.payload);
      while (guardados.size > GUARDADOS_MAX) guardados.delete(guardados.keys().next().value);
    }
  });
  gateway.aoFechar(() => { for (const [runId, e] of [...esperando]) { esperando.delete(runId); clearTimeout(e.relogio); e.no(new Error('chamada encerrada')); } });
  return (runId, { timeoutMs = TEMPO_CONSULTA_MS, sinal } = {}) => new Promise((ok, no) => {
    const relogio = setTimeout(() => { esperando.delete(runId); no(new Error('o agente demorou demais')); }, timeoutMs);
    relogio.unref?.();
    esperando.set(runId, { ok, no, relogio });
    sinal?.addEventListener('abort', () => { if (esperando.delete(runId)) { clearTimeout(relogio); no(Object.assign(new Error('consulta cancelada'), { name: 'AbortError' })); } }, { once: true });
    const ja = guardados.get(runId);
    if (ja) { guardados.delete(runId); concluir(runId, ja); }
  });
}

export function criarVoz({ env = process.env, panorama = () => [], conectar = abrirGateway, agendar = setTimeout, desagendar = clearTimeout, agora = () => Date.now(), ajustes = () => null } = {}) {
  const chamadas = new Map(); // call id -> state
  const porPessoa = new Map(); // person -> call id
  let entregar = async () => {};
  const entregarDepois = async (c, extra) => {
    try { await entregar({ pessoa: c.pessoa, conversa: c.conversa, ...extra }); }
    catch (e) { console.error(`Painel: voz, a resposta que ficou pronta depois não foi gravada: ${e?.message ?? e}`); }
  };

  const estado = () => {
    const falta = [];
    if (!String(env.GEMINI_API_KEY ?? '').trim()) falta.push('GEMINI_API_KEY');
    if (!String(env.OPENCLAW_GATEWAY_TOKEN ?? '').trim()) falta.push('OPENCLAW_GATEWAY_TOKEN');
    return { pronta: falta.length === 0, falta };
  };
  const limites = () => ({ minutos: MINUTOS_POR_CHAMADA, silencioSegundos: SEGUNDOS_DE_SILENCIO });

  function dela(pessoa, id) {
    const c = typeof id === 'string' ? chamadas.get(id) : null;
    if (!c || c.pessoa !== pessoa) throw erro(404, 'A conversa por voz já terminou.');
    return c;
  }

  async function encerrar(c) {
    if (c.encerrada) return;
    c.encerrada = true;
    c.resolverFim?.();
    desagendar(c.relogio);
    chamadas.delete(c.id);
    if (porPessoa.get(c.pessoa) === c.id) porPessoa.delete(c.pessoa);
    // Whoever was waiting for the agent stops waiting; the agent goes on and the connection stays open until the last reply.
    [...c.desistencias].forEach((f) => f());
    try {
      if (c.gw.aberto) await c.gw.pedir('talk.client.close', { sessionKey: c.chave, voiceSessionId: c.voiceSessionId }, { timeoutMs: 10_000 });
    } catch (e) { console.error(`Painel: voz, o fechamento não foi confirmado: ${e?.message ?? e}`); }
    if (!c.pendentes.size) c.gw.fechar();
  }

  async function iniciar({ pessoa, conversa, sinal }) {
    if (!estado().pronta) throw erro(503, 'A conversa por voz não está ligada.');
    const cancelada = () => Object.assign(new Error('cancelado'), { name: 'AbortError' });
    if (sinal?.aborted) throw cancelada();
    // One call per person: opening another (other tab, other device) closes the previous.
    const antiga = chamadas.get(porPessoa.get(pessoa));
    if (antiga) await encerrar(antiga);
    // The overview starts now, in parallel with the gateway connection; the layers stay stored on the call.
    // Without the `voz` key in cliente.json (ajustes returns null) all counts as today: no extra parameter on the gateway.
    let cfg = null;
    try { const bruto = ajustes(); cfg = bruto ? normalizarVoz(bruto) : null; } catch (e) { console.error(`Painel: voz, os ajustes não foram lidos: ${e?.message ?? e}`); }
    const ligada = (id) => id === 'pessoa' || cfg?.camadas?.[id] !== false;
    let camadas = [];
    try { camadas = (panorama({ pessoa, camadas: cfg?.camadas }) ?? []).filter((x) => ligada(x.id)); } catch (e) { console.error(`Painel: voz, o panorama não começou: ${e?.message ?? e}`); }
    let gw;
    try { gw = await conectar({ token: String(env.OPENCLAW_GATEWAY_TOKEN).trim() }); }
    catch (e) { console.error(`Painel: voz, sem conexão com o gateway: ${e?.message ?? e}`); throw erro(503, 'O agente está iniciando. Tente de novo em um minuto.'); }
    // The browser gave up (closed the screen, iniciar passed 30 s): creates no session for anyone.
    if (sinal?.aborted) { gw.fechar(); throw cancelada(); }
    const chave = chaveDaConversa(pessoa, conversa);
    let sessao;
    try {
      // The catalog may be warming up right after a restart: tries for a few seconds.
      for (let i = 0; ; i++) {
        if (sinal?.aborted) { gw.fechar(); throw cancelada(); }
        try { sessao = await gw.pedir('talk.client.create', { sessionKey: chave, capabilities: ['voice-transcript'], ...(cfg && paramsDaVoz(cfg)) }, { timeoutMs: 30_000 }); break; }
        catch (e) { if (!e.tentarDeNovo || i >= 12) throw e; await new Promise((ok) => agendar(ok, e.detalhes?.retryAfterMs ?? 500)); }
      }
    } catch (e) {
      gw.fechar();
      if (e?.name === 'AbortError') throw e;
      console.error(`Painel: voz, o gateway recusou a sessão: ${e?.codigo ?? ''} ${e?.message ?? e}`);
      throw erro(503, 'A conversa por voz não está disponível agora. Tente de novo em instantes.');
    }
    const websocketUrl = enderecoDaVoz(sessao?.websocketUrl);
    if (!registro(sessao) || sessao.protocol !== 'google-live-bidi' || typeof sessao.clientSecret !== 'string' || !websocketUrl || typeof sessao.voiceSessionId !== 'string') {
      try { if (typeof sessao?.voiceSessionId === 'string') await gw.pedir('talk.client.close', { sessionKey: chave, voiceSessionId: sessao.voiceSessionId }, { timeoutMs: 5000 }); } catch { /* best effort */ }
      gw.fechar();
      console.error(`Painel: voz, o gateway devolveu uma sessão que o painel não sabe usar (${sessao?.provider}/${sessao?.transport}/${sessao?.protocol}).`);
      throw erro(503, 'A conversa por voz não está disponível agora.');
    }
    const id = randomUUID();
    const c = { id, pessoa, conversa, chave, gw, voiceSessionId: sessao.voiceSessionId, esperar: esperador(gw), pendentes: new Set(), desistencias: new Set(), entradas: new Set(), camadas, desde: agora(), encerrada: false };
    // Resolves when the call ends: the automatic deploy waits for it, as it waits for a running turn.
    c.fim = new Promise((resolver) => { c.resolverFim = resolver; });
    c.relogio = agendar(() => { encerrar(c).catch(() => {}); }, MINUTOS_POR_CHAMADA * 60_000 + FOLGA_DO_SERVIDOR_MS);
    c.relogio?.unref?.();
    gw.aoFechar(() => { encerrar(c).catch(() => {}); });
    chamadas.set(id, c); porPessoa.set(pessoa, id);
    // The single-use token and Google's address go to the browser; the rest (gateway internal id) stays here.
    const { clientSecret, protocol, audio, initialMessage, model } = sessao;
    return { chamada: id, inicio: agora(), sessao: { clientSecret, websocketUrl, protocol, audio, initialMessage, model }, limites: limites(), camadas: camadas.map((x) => x.id), jeito: jeitoDaVoz(cfg), ...(cfg?.nome && { nome: cfg.nome }) };
  }

  // An overview layer, when it arrives. Each layer has its own request: the slow one does not hold the fast one.
  // `{ fonte, texto }`, or `{ vazia: true }` when the source has nothing (no connection, silent failure, total cap).
  async function contexto({ pessoa, chamada, camada }) {
    const c = dela(pessoa, chamada);
    const alvo = typeof camada === 'string' ? c.camadas.find((x) => x.id === camada) : null;
    if (!alvo) throw erro(400, 'Pedido inválido.');
    return (await alvo.promessa) ?? { vazia: true };
  }

  // Query to the agent (or control of a running query). Returns the text the voice will speak.
  // `sinal`: the browser stopped waiting (interrupted, hung up). That does not stop the agent; only the voice stops waiting.
  async function ferramenta({ pessoa, chamada, id, nome, args, sinal }) {
    const c = dela(pessoa, chamada);
    if (typeof id !== 'string' || !ENTRADA.test(id)) throw erro(400, 'Pedido inválido.');
    if (!FERRAMENTAS.has(nome)) return { erro: 'Essa ação não existe na conversa por voz.' };
    let alvo;
    try {
      const argumentos = typeof args === 'string' ? JSON.parse(args || '{}') : registro(args) ? args : {};
      if (nome === 'openclaw_agent_control') {
        const texto = ['text', 'message', 'request', 'query'].map((k) => argumentos[k]).find((v) => typeof v === 'string' && v.trim());
        if (!texto) return { erro: 'Faltou dizer o que fazer.' };
        const modo = ['status', 'steer', 'cancel', 'followup'].includes(argumentos.mode) ? argumentos.mode : undefined;
        return { resultado: await c.gw.pedir('talk.client.steer', { sessionKey: c.chave, text: texto, ...(modo && { mode: modo }) }, { sinal }) };
      }
      alvo = await c.gw.pedir('talk.client.toolCall', { sessionKey: c.chave, voiceSessionId: c.voiceSessionId, callId: id, name: nome, args: argumentos });
      if (!registro(alvo) || typeof alvo.runId !== 'string') throw new Error('o gateway não devolveu a consulta');
    } catch (e) {
      if (sinal?.aborted || e?.name === 'AbortError') return { cancelado: true };
      console.error(`Painel: voz, a consulta ao agente falhou: ${e?.message ?? e}`);
      return { erro: 'Não consegui consultar o agente agora.' };
    }
    const pronto = c.esperar(alvo.runId, { timeoutMs: TEMPO_CONSULTA_MS });
    c.pendentes.add(pronto);
    pronto.catch(() => {}).finally(() => { c.pendentes.delete(pronto); if (c.encerrada && !c.pendentes.size) c.gw.fechar(); });
    let relogio, desistir;
    const desistiu = new Promise((ok) => {
      desistir = ok;
      relogio = agendar(ok, ESPERA_DA_VOZ_MS);
      relogio?.unref?.();
      sinal?.addEventListener('abort', ok, { once: true });
      c.desistencias.add(ok);
    });
    if (c.encerrada || sinal?.aborted) desistir();
    let ficou;
    try {
      ficou = await Promise.race([pronto.then((texto) => ({ texto })), desistiu.then(() => null)]);
    } catch (e) {
      if (e?.name === 'AbortError') return { cancelado: true };
      console.error(`Painel: voz, a consulta ao agente falhou: ${e?.message ?? e}`);
      return { erro: 'Não consegui consultar o agente agora.' };
    } finally { desagendar(relogio); c.desistencias.delete(desistir); }
    if (ficou) return { resultado: ficou.texto };
    // The voice stopped waiting: the agent finishes alone and the reply (or failure notice) goes to the conversation.
    pronto.then(
      (texto) => entregarDepois(c, { texto }),
      (e) => {
        if (e?.name === 'AbortError') return;
        console.error(`Painel: voz, a consulta que seguiu depois da voz falhou: ${e?.message ?? e}`);
        return entregarDepois(c, { texto: FALHOU_DEPOIS, erro: true });
      },
    );
    return { resultado: AINDA_PREPARANDO, depois: true };
  }

  // Finished speech (from the person or assistant). Goes to the agent session; the caller writes to the dashboard history.
  async function fala({ pessoa, chamada, entryId, role, texto }) {
    const c = dela(pessoa, chamada);
    if (typeof entryId !== 'string' || !ENTRADA.test(entryId) || !['user', 'assistant'].includes(role) || typeof texto !== 'string' || !texto.trim() || texto.length > MAX_FALA) throw erro(400, 'Pedido inválido.');
    // Resend of the same piece (bad network): does not write twice.
    if (c.entradas.has(entryId)) return { repetida: true, conversa: c.conversa };
    c.entradas.add(entryId);
    try { await c.gw.pedir('talk.client.transcript', { sessionKey: c.chave, voiceSessionId: c.voiceSessionId, entryId, role, text: texto.trim(), timestamp: agora() }); }
    catch (e) { c.entradas.delete(entryId); console.error(`Painel: voz, a fala não foi para a sessão do agente: ${e?.message ?? e}`); throw erro(502, 'Não consegui guardar o que foi dito.'); }
    return { repetida: false, conversa: c.conversa };
  }

  async function terminar({ pessoa, chamada }) {
    const c = dela(pessoa, chamada);
    await encerrar(c);
    return { encerrada: true };
  }

  return {
    aoEntregar: (f) => { entregar = f; }, estado, limites, iniciar, contexto, ferramenta, fala, encerrar: terminar,
    // The end-of-call promise, for the dashboard to hold the deploy while it exists.
    fim: ({ pessoa, chamada }) => { const c = chamadas.get(chamada); return c && c.pessoa === pessoa ? c.fim : Promise.resolve(); },
    ativas: () => chamadas.size, encerrarTodas: () => Promise.all([...chamadas.values()].map(encerrar)),
  };
}
