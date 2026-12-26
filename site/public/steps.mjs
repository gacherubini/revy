// Turn steps in the browser: joins the events the dashboard receives (ops/agent/steps.mjs) into a simple state.
// State: { passos: [{ id, rotulo, ms, ok, detalhe?, saida? } | { id: 'texto-<n>', texto, ok: true }], pensamento, fim, aprovacoes }. A step without `ok` is still running.
// `aprovacoes` are the turn's "yes" requests (ops/approval/approval.mjs), one per id. `prints`, the browser's follow-up
// screenshots (arquivos/prints/), in order; the last is the live frame.
// `envoltos` keeps the tool_call that left the list because the inner tool already appears (events arrive repeated).
// Trace (trace.mjs): `t0` is the turn's `inicio` hour, `desde` the hour each step started (epoch ms, from the `t` the
// server writes on each line or the end's `desde`), `modelos` the model calls and `resumo` what the engine summed at the end.
import { locale, tx, txDado } from './language.mjs';
import { decimal } from './numbers.mjs';
import { rotuloDaEtapa } from './pipeline-conversation.mjs';

export const novoPassos = () => ({ passos: [], pensamento: '', pensamentoVivo: '', parcial: '', fim: false, aprovacoes: [], prints: [], envoltos: [], t0: null, modelos: [], resumo: null, cortes: [] });
const hora = v => (Number.isFinite(v) && v > 0 ? v : undefined);
const naoNeg = v => (Number.isFinite(v) && v >= 0 ? Math.round(v) : undefined);
const CAMPOS_USO = ['entrada', 'saida', 'cacheLido', 'cacheEscrito'];
// Only the numbers that came: an absent field stays absent (the Trace does not show what was not measured).
const numeros = (e, campos) => Object.fromEntries(campos.map(c => [c, naoNeg(e[c])]).filter(([, v]) => v !== undefined));
function juntarModelo(estado, e) {
  if (typeof e.id !== 'string' || !e.id) return;
  const m = (estado.modelos ??= []).find(x => x.id === e.id) ?? (estado.modelos.push({ id: e.id }), estado.modelos.at(-1));
  const desde = hora(e.desde) ?? (e.fase === 'inicio' ? hora(e.t) : undefined);
  if (desde !== undefined) m.desde = desde;
  if (e.fase !== 'inicio') { const ms = naoNeg(e.ms); if (ms !== undefined) m.ms = ms; Object.assign(m, numeros(e, CAMPOS_USO)); }
}
export const PRINT = /^prints\/print-[\w-]+\.(png|jpeg)$/;
export const MAX_PRINTS = 20;
export const MAX_TEXTO = 8000;

// The approval request holds a call: the `aprovacao` event brings in `passo` its id (the gateway plugin and the
// Claude Code hook). Without `passo` (old event), the newest open call counts. A call not yet arrived is kept
// in `simDe` until it starts. The step takes `sim` (the request id); what the screen shows comes from decisaoDoPasso.
const ID_DO_PEDIDO = /^[a-f0-9]{16}$/;
export const BUSCA_DE_FERRAMENTA = tx('Procurando a ferramenta');
const daTool = x => x && !x.texto && !x.divisor && !x.comentario && !x.reinicio;
function ligarAoPasso(estado, id, passo) {
  const temId = typeof passo === 'string' && passo;
  const p = temId ? estado.passos.find(x => x.id === passo || x.juntos?.includes(passo)) : estado.passos.findLast(x => daTool(x) && !x.envelope && x.ok === undefined);
  if (p) p.sim = id;
  else if (temId) (estado.simDe ??= {})[passo] = id;
}

// `parcial`: the text Claude Code is still writing (always accumulated: replaces, does not add). Leaves when it becomes definitive
// text (`texto`), a new step or turn; on `fim` it stays until the final reply takes its place.
// `titulos`: skill slug -> title for the owner (/api/skills/lista). The slug stays on the step (`skill`), for the tip.
// The output the gateway gives the tool it skipped to put into the turn the message the owner sent mid-way (OpenClaw 2026.9.6,
// STEERING_TOOL_SKIP_MESSAGE). It did not run and the agent calls it again right after: leaves the list, and the cuts after it
// move back one position.
export const PULOU_PARA_O_MEIO = 'Skipped to process an incoming message.';
const NADA_A_FAZER = /^[\s*_`]*\(?nada a fazer\)?[.!\s*_`]*$/i;
const comecoDoNada = (t) => { const x = String(t ?? '').trim().toLowerCase(); return x.length >= 2 && '(nada a fazer)'.startsWith(x); };
// The heavy turn's hook (ops/claude-code/heavy-hook.mjs) held a test or the browser: the command did not run and the session tries it again. Claude
// Code puts the hook's command, with the server's paths, before the sentence: only the sentence stays, and the step (`vez`) is not a failure.
const RECUSA_DA_VEZ = /^\w+:\S+ hook error: \[[^]*?heavy-hook\.mjs[^]*?\]: *([^]+)$/;
const recusaDaVez = (e) => (e.ok === false && typeof e.saida === 'string' ? RECUSA_DA_VEZ.exec(e.saida)?.[1].trim() : undefined);
export function juntar(estado, eventos, titulos = {}) {
  for (const e of eventos ?? []) {
    if (e.tipo === 'passo' && e.fase === 'fim' && e.saida === PULOU_PARA_O_MEIO) {
      const i = estado.passos.findIndex(x => x.id === e.id && !x.juntos?.length);
      if (i >= 0) { estado.passos.splice(i, 1); for (const c of estado.cortes ?? []) if (c.n > i) c.n -= 1; }
      (estado.envoltos ??= []).push(e.id);
      continue;
    }
    // One more gateway turn in the same block (site/server/agent.mjs, the answer to the mid message left unanswered):
    // its `inicio` follows what is already on screen, without a new line.
    if (e.tipo === 'mais') { estado.retomando = true; continue; }
    // The continuation after the mid message that only says "(nada a fazer)" (site/server/midturn.mjs) does not appear even
    // while arriving: the answer to the message stays as final.
    if (e.tipo === 'parcial' && (NADA_A_FAZER.test(e.texto ?? '') || comecoDoNada(e.texto))) continue;
    if (e.tipo === 'parcial') {
      // The partial already gone to the block before a read message (`cortes`) comes back repeated on each read: does not reappear.
      if (typeof e.texto === 'string' && e.texto !== estado.parcialCortado) estado.parcial = e.texto.slice(0, MAX_TEXTO);
      // The reasoning still arriving (gateway): stays in the thought's place, after those already closed, until the end's `pensamento`.
      if (typeof e.pensamento === 'string') { estado.pensamentoVivo = e.pensamento.slice(0, MAX_TEXTO); estado.pensamentoFeito ??= estado.pensamento; estado.pensamento = estado.pensamentoFeito ? `${estado.pensamentoFeito}\n\n${estado.pensamentoVivo}` : estado.pensamentoVivo; }
      continue;
    }
    // The owner sent a message mid-turn and Claude Code read it (site/server/claude-code.mjs): the cut keeps how many
    // steps there were and the text it had just written (`texto`, whole, when the server has it; else what arrived
    // live). The screen cuts the block there (turn-parts.mjs).
    if (e.tipo === 'lida') {
      if (typeof e.id === 'string' && !(estado.cortes ??= []).some(c => c.id === e.id)) {
        const dito = typeof e.texto === 'string' && e.texto ? e.texto : estado.parcial;
        estado.cortes.push({ id: e.id, n: estado.passos.length, parcial: dito });
        if (dito) { estado.parcialCortado = dito; estado.parcial = ''; }
      }
      continue;
    }
    // `fim` does not erase: live text stays on screen until the stored reply takes its place (card 21, no frame without text).
    if (e.tipo === 'inicio' || e.tipo === 'texto' || (e.tipo === 'passo' && e.fase === 'inicio')) estado.parcial = '';
    // The dashboard restarted mid-turn (site/server/resume-chat.mjs): one line in the list, and the resend's `inicio`
    // continues the same turn, without erasing what already ran. `modo` 'seguiu': the gateway did not even stop; 'retomou': ran again.
    if (e.tipo === 'retomada') { estado.passos.push({ id: `reinicio-${estado.passos.length}`, reinicio: e.modo === 'seguiu' ? 'seguiu' : 'retomou', ok: true }); estado.retomando = e.modo !== 'seguiu'; estado.fim = false; continue; }
    if (e.tipo === 'inicio' && estado.retomando) { estado.retomando = false; estado.fim = false; estado.t0 ??= hora(e.t) ?? null; continue; }
    if (e.tipo === 'inicio') { estado.cortes = []; estado.parcialCortado = undefined; estado.passos = []; estado.pensamento = ''; estado.pensamentoVivo = ''; estado.pensamentoFeito = undefined; estado.fim = false; estado.aprovacoes = []; estado.prints = []; estado.envoltos = []; estado.perguntas = []; estado.simDe = {}; estado.t0 = hora(e.t) ?? null; estado.modelos = []; estado.resumo = null; }
    else if (e.tipo === 'modelo') juntarModelo(estado, e);
    else if (e.tipo === 'resumo') estado.resumo = numeros(e, ['ms', 'chamadas', 'ferramentas', 'erros', ...CAMPOS_USO]);
    else if (e.tipo === 'print') { if (typeof e.nome === 'string' && PRINT.test(e.nome) && !estado.prints.includes(e.nome)) estado.prints = [...estado.prints, e.nome].slice(-MAX_PRINTS); }
    else if (e.tipo === 'aprovacao') { const a = aprovacaoValida(e); if (a) { estado.aprovacoes = [...estado.aprovacoes.filter(x => x.id !== a.id), a]; ligarAoPasso(estado, a.id, e.passo); } }
    else if (e.tipo === 'pensamento' && typeof e.texto === 'string') {
      const antes = estado.pensamentoFeito ?? estado.pensamento; // the live one leaves: the whole text takes its place
      estado.pensamentoFeito = undefined; estado.pensamentoVivo = '';
      estado.pensamento = antes ? `${antes}\n\n${e.texto}` : e.texto;
    }
    else if (e.tipo === 'texto' && typeof e.texto === 'string' && e.texto.trim()) {
      estado.passos.push({ id: `texto-${estado.passos.length}`, texto: e.texto.slice(0, MAX_TEXTO), ok: true });
      // The text between steps is what the last model call wrote: it becomes its detail in the Trace.
      const m = estado.modelos?.at(-1);
      if (m && !m.texto) m.texto = e.texto.trim().split('\n')[0].slice(0, 160);
    }
    // Pipeline stage: divider in the step list. Card question: kept for whoever wants to build the card.
    else if (e.tipo === 'etapa' && typeof e.etapa === 'string') estado.passos.push({ id: `etapa-${estado.passos.length}`, rotulo: tx`Começou a etapa ${rotuloDaEtapa(e.etapa)}`, ok: true, divisor: true, etapa: e.etapa });
    else if (e.tipo === 'pergunta' && typeof e.id === 'string' && Array.isArray(e.perguntas)) estado.perguntas = [...(estado.perguntas ?? []).filter(x => x.id !== e.id), { id: e.id, perguntas: e.perguntas }];
    // Third-party comment on the PR (ops/pipeline/pipeline.mjs): own item, never glued to the assistant's text. One per id.
    else if (e.tipo === 'comentario' && typeof e.id === 'string' && typeof e.autor === 'string') { if (!estado.passos.some(x => x.comentario?.id === e.id)) estado.passos.push({ id: `comentario-${estado.passos.length}`, comentario: { id: e.id, autor: e.autor, texto: String(e.texto ?? '').slice(0, MAX_TEXTO), url: typeof e.url === 'string' ? e.url : '', local: typeof e.local === 'string' ? e.local : '' }, ok: true }); }
    else if (e.tipo === 'fim') estado.fim = true;
    else if (e.tipo === 'passo' && !(estado.envoltos ??= []).includes(e.id)) {
      const p = estado.passos.find(x => x.id && (x.id === e.id || x.juntos?.includes(e.id)));
      const skill = typeof e.skill === 'string' && e.skill ? { skill: e.skill } : {};
      const rotulo = skill.skill ? tx`Usando a skill ${Object.hasOwn(titulos, e.skill) ? titulos[e.skill] : e.skill}` : String(e.rotulo ?? '');
      const envelope = e.tool === 'tool_call';
      if (e.fase === 'inicio' && !p) {
        // tool_call only wraps the real tool: when it starts, the envelope leaves and it stays.
        // With parallel calls, the envelope is the open one with the same label.
        const abertos = envelope ? [] : estado.passos.filter(x => x.envelope && x.ok === undefined);
        const aberto = abertos.find(x => x.rotulo === rotulo) ?? abertos[0];
        if (aberto) { estado.passos = estado.passos.filter(x => x !== aberto); estado.envoltos.push(aberto.id); }
        // Same label and same detail right after (search and describe the tool) is one step. The label no longer
        // carries the argument: two different commands have the same label and only the detail separates them.
        // A tool search that failed (the model got the request wrong) and the next are also one step: if the other works,
        // it got it right by itself and the step is good; its error does not show to the owner.
        const ultimo = estado.passos.at(-1);
        const igual = ultimo?.ok === true && (ultimo.detalhe ?? '') === (typeof e.detalhe === 'string' ? e.detalhe : '');
        const deNovo = ultimo?.ok === false && rotulo === BUSCA_DE_FERRAMENTA && !ultimo.sim;
        if (!envelope && (igual || deNovo) && !ultimo.texto && ultimo.rotulo === rotulo) { ultimo.juntos = [...(ultimo.juntos ?? []), e.id]; ultimo.antes = ultimo.ms ?? 0; ultimo.ok = undefined; if (deNovo) delete ultimo.saida; }
        else estado.passos.push({ id: e.id, rotulo, ...skill, ms: null, ok: undefined, ...(hora(e.t) && { desde: e.t }), ...(typeof e.detalhe === 'string' && e.detalhe && { detalhe: e.detalhe }), ...(envelope ? { envelope } : {}), ...(estado.simDe?.[e.id] && { sim: estado.simDe[e.id] }) });
      } else if (e.fase === 'fim') {
        const recusa = recusaDaVez(e), saida = recusa ? txDado(recusa) : e.saida;
        if (p && typeof saida === 'string' && saida) p.saida = saida;
        // The end may know more than the start (waiting for helpers says how many parts came back).
        if (p && typeof e.detalhe === 'string' && e.detalhe) p.detalhe = e.detalhe;
        if (p && e.ok !== false && typeof e.anotei === 'string' && e.anotei) p.anotei = e.anotei.slice(0, 300);
        // The end's `desde` is the start measured by the server; it counts more than the time the start was written.
        const desde = hora(e.desde) ?? (hora(e.t) && Number.isFinite(e.ms) ? e.t - e.ms : undefined);
        // `sim` at the end: the approval hook held the call waiting for the owner's "yes" (ops/agent/steps.mjs, criarEsperas).
        const barrado = e.ok === false && ID_DO_PEDIDO.test(e.sim ?? '') ? { sim: e.sim, barrado: true } : recusa ? { vez: true } : {};
        if (p) { p.ms = e.ms == null ? null : (p.antes ?? 0) + e.ms; p.ok = p.ok !== false && e.ok !== false; if (desde !== undefined && !p.juntos) p.desde = desde; Object.assign(p, barrado); }
        else estado.passos.push({ id: e.id, rotulo, ...skill, ms: e.ms ?? null, ok: e.ok !== false, ...barrado, ...(estado.simDe?.[e.id] && !barrado.sim && { sim: estado.simDe[e.id] }), ...(desde !== undefined && { desde }), ...(typeof e.detalhe === 'string' && e.detalhe && { detalhe: e.detalhe }), ...(typeof saida === 'string' && saida && { saida }), ...(e.ok !== false && typeof e.anotei === 'string' && e.anotei && { anotei: e.anotei.slice(0, 300) }) });
      }
    }
  }
  return estado;
}

export const duracao = ms => ms == null ? '' : ms < 950 ? `${Math.max(1, Math.round(ms / 10) * 10)} ms` : `${decimal(ms / 1000, 1, 1)} s`;

// Approval request as the card uses: coming from gateway or local history, nothing out of format enters.
const ESTADOS_APROVACAO = new Set(['pendente', 'aceito', 'recusado', 'expirado', 'usado']);
// The "Mensagem" line (personal WhatsApp, ops/connections/personal-whatsapp/send.mjs) goes whole: the yes counts for that text.
export function aprovacaoValida(a) {
  if (!a || typeof a.id !== 'string' || !/^[a-f0-9]{16}$/.test(a.id) || typeof a.titulo !== 'string' || !Number.isFinite(a.expira)) return null;
  const detalhes = Array.isArray(a.detalhes) ? a.detalhes.filter(d => Array.isArray(d) && d.length === 2 && d.every(x => typeof x === 'string')).slice(0, 6).map(([r, v]) => [r.slice(0, 40), v.slice(0, r === 'Mensagem' ? 2000 : 200)]) : [];
  return { id: a.id, titulo: a.titulo.slice(0, 120), onde: typeof a.onde === 'string' ? a.onde.slice(0, 60) : '', detalhes, expira: a.expira, estado: ESTADOS_APROVACAO.has(a.estado) ? a.estado : 'pendente', decidido: Number.isFinite(a.decidido) ? a.decidido : null, ...(Number.isFinite(a.criado) && { criado: a.criado }), ...(['telegram', 'whatsapp', 'claude-code', 'engine'].includes(a.caminho) && { caminho: a.caminho }), ...(a.caminho === 'engine' && ['merge', 'tests'].includes(a.tipo) && { tipo: a.tipo, pr: a.pr }), ...(a.sempre === true && { sempre: true }) };
}
// Index of the message after which the zap card enters; -1 = end (or before all, when nothing comes before).
// The request is born mid-turn, so it goes after the agent's first speech from it; without one, after the last previous.
export function ancoraDaAprovacao(mensagens, criado) {
  if (!Number.isFinite(criado)) return -1;
  const temHora = m => Number.isFinite(m.quando);
  const fala = mensagens.findIndex(m => m.role === 'assistant' && temHora(m) && m.quando >= criado);
  if (fala >= 0) return fala;
  let ultimo = -1;
  mensagens.forEach((m, k) => { if (temHora(m) && m.quando <= criado) ultimo = k; });
  return ultimo;
}
// What the card foot says. `agora` in ms; an expired pending one already counts as expired.
export function situacaoDaAprovacao(a, agora) {
  const hora = ms => new Date(ms).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  if (a.estado === 'pendente' && agora < a.expira) {
    const s = Math.ceil((a.expira - agora) / 1000);
    // A merge or a test release waits for days: a minute countdown would read as "10079:53".
    if (s > 86_400) return { pendente: true, texto: tx`vence em ${Math.ceil(s / 86_400)} dias` };
    if (s > 3600) return { pendente: true, texto: tx`vence em ${Math.ceil(s / 3600)} h` };
    return { pendente: true, texto: tx`expira em ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` };
  }
  if (a.estado === 'aceito' || a.estado === 'usado') return { pendente: false, texto: a.decidido ? tx`Aceito às ${hora(a.decidido)}` : tx('Aceito') };
  if (a.estado === 'recusado') return { pendente: false, texto: tx('Recusado') };
  return { pendente: false, texto: tx('Expirou, não foi feito') };
}

// The step an approval request held is not a failure: { estado, texto } of what the screen shows on it, or null (common step).
// - open request: "waiting for your yes" (on gateway the call returns barred at once; on Claude Code it waits running);
// - refused or expired: "refused" / "expired" (the action was not done because the owner did not want it, not an error);
// - accepted: on gateway the barred call (`barrado`) stays "accepted" and the action runs in the next turn; on Claude Code the call
//   runs after the yes, and its result is that of a common step (its error is an error).
// - without a request, `vez`: the heavy turn had not come and the command did not run.
// `aprovacoes`: those of the message (state updated by the card); without the request in them, the barred call stays "asked your yes".
export const TEXTO_DA_DECISAO = Object.freeze({ esperando: tx('esperando seu sim'), aceito: 'aceito', recusado: 'recusado', expirado: 'expirou', pediu: tx('pediu seu sim'), vez: tx('não rodou') });
export function decisaoDoPasso(p, aprovacoes, agora = Date.now()) {
  if (p?.vez === true && p.ok === false) return { estado: 'vez', texto: TEXTO_DA_DECISAO.vez };
  if (!p || typeof p.sim !== 'string' || !p.sim || p.ok === true) return null;
  const a = (Array.isArray(aprovacoes) ? aprovacoes : []).find(x => x?.id === p.sim);
  const estado = !a ? (p.barrado || p.ok === undefined ? 'pediu' : null)
    : situacaoDaAprovacao(a, agora).pendente ? 'esperando'
    : a.estado === 'recusado' ? 'recusado'
    : a.estado === 'aceito' || a.estado === 'usado' ? (p.barrado ? 'aceito' : null)
    : 'expirado';
  return estado ? { estado, texto: TEXTO_DA_DECISAO[estado] } : null;
}
// The steps with each one's `decisao` (screen and Trace read it). A step without decision goes as it came.
export const comDecisao = (passos, aprovacoes, agora = Date.now()) => (Array.isArray(passos) ? passos : []).map(p => {
  const d = decisaoDoPasso(p, aprovacoes, agora);
  return d ? { ...p, decisao: d } : p;
});
// Really failed: errored and it was not the approval request holding it (comDecisao).
export const falhou = p => p?.ok === false && !p.decisao;

// Step as it goes to the database. Output stays only on screen, except another agent's reply (step "Perguntei ao ..."), cut at 4000.
export const MAX_RESPOSTA_DELEGACAO = 4000;
const iniDe = (p, t0) => Number.isFinite(t0) && Number.isFinite(p.desde) ? { ini: Math.max(0, Math.round(p.desde - t0)) } : Number.isFinite(p.ini) && p.ini >= 0 ? { ini: Math.round(p.ini) } : {};
// The end of a failed step's output, for the Trace to explain the failure: the last `linhas` lines and, of them, the last
// `bytes` in UTF-8 (without splitting a character). Cut, starts with "…". The secret mask already ran in the engine (registrarPasso).
export function fimDaSaida(texto, { linhas = 40, bytes = 4096 } = {}) {
  const todas = String(texto ?? '').replace(/\s+$/, '').split('\n');
  let s = todas.slice(-linhas).join('\n'), cortou = todas.length > linhas;
  const buf = new TextEncoder().encode(s);
  if (buf.length > bytes) {
    let ini = buf.length - bytes;
    while (ini < buf.length && (buf[ini] & 0xc0) === 0x80) ini++;
    s = new TextDecoder().decode(buf.subarray(ini)); cortou = true;
  }
  return cortou && s ? `…${s}` : s;
}
// `t0` (turn start time): with it, the step keeps `ini`, how many ms after start it began (for the Trace).
// `erro`: a failed step takes the end of output (fimDaSaida). Only for the screen (Trace of a turn read from the engine), never the database.
export const passoParaGravar = (p, t0, { erro = false } = {}) => ({ rotulo: p.rotulo.slice(0, 80), ms: Number.isFinite(p.ms) ? p.ms : null, ok: p.ok !== false, ...(p.vez === true && p.ok === false && { vez: true }), ...iniDe(p, t0), ...(typeof p.detalhe === 'string' && p.detalhe && { detalhe: p.detalhe.slice(0, 300) }), ...(typeof p.anotei === 'string' && p.anotei && { anotei: p.anotei.slice(0, 300) }), ...(ID_DO_PEDIDO.test(p.sim ?? '') && { sim: p.sim, ...(p.barrado === true && { barrado: true }) }), ...(p.rotulo.startsWith('Perguntei ao ') && typeof p.saida === 'string' && p.saida ? { saida: p.saida.slice(0, MAX_RESPOSTA_DELEGACAO) }
  : erro && p.ok === false && typeof p.saida === 'string' && p.saida.trim() ? { saida: fimDaSaida(p.saida) } : {}) });

// Live open output: only what the person opened. Nothing opens by itself (chat stays readable at a glance).
export const abertoAoVivo = (id, i, ultimo, abertos) => !!abertos?.has(id);
