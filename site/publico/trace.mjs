// Turn Trace: the window showing, on a timeline, each model call and each tool of a reply.
// Here only calculation (without `document`); trace-janela.mjs draws. Data comes from engine events (ops/agente/passos.mjs and
// ops/claude-code/fluxo.mjs) joined in passos.mjs: each step with `ini` (ms after turn start) and `ms`, the model
// calls and summary. A number the engine did not measure does not appear: nothing here invents time, tokens or cost.
import { tx } from './idioma.mjs';
import { abreviado, decimal, dinheiro } from './numeros.mjs';
import { decisaoDoPasso } from './passos.mjs';
import { detalheVisivel, rotuloVisivel, tecnicoLigado } from './preferencias.mjs';

const MAX_MODELOS = 100;
const CAMPOS_USO = ['entrada', 'saida', 'cacheLido', 'cacheEscrito'];
const naoNeg = (v) => (Number.isFinite(v) && v >= 0 ? Math.round(v) : undefined);
const so = (o, campos) => Object.fromEntries(campos.map((c) => [c, naoNeg(o?.[c])]).filter(([, v]) => v !== undefined));

// ---- formats (numbers in screen language, numeros.mjs) ----
// 420 ms, 8,9s, 36s, 2 min 5s, 1 h 3 min.
export function tempoCurto(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '';
  if (ms < 950) return `${Math.max(1, Math.round(ms / 10) * 10)} ms`;
  const s = ms / 1000;
  if (s < 10) return `${decimal(s)}s`;
  if (s < 59.5) return `${Math.round(s)}s`;
  const total = Math.round(s), min = Math.floor(total / 60), seg = total % 60;
  if (min < 60) return seg ? tx`${min} min ${seg}s` : `${min} min`;
  return `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}`;
}
// 940, 55 mil, 158,1 mil, 1,2 mi.
export function milhares(n) {
  if (!Number.isFinite(n) || n < 0) return '';
  return abreviado(n, n < 1e5 ? 1 : 0);
}

// ---- write and read ----
// From live state (passos.mjs) to what goes in the database with the message: calls with `ini` relative to start and the summary.
// `espera`: from send to the engine `inicio` (gateway CLI or Claude starting, repo prepared), measured by the screen on the
// turn it sent (conversa.js, acompanhar). Below ESPERA_MINIMA does not enter: just the request path.
export const ESPERA_MINIMA = 1000;
const espera = (v) => { const ms = naoNeg(v); return ms !== undefined && ms >= ESPERA_MINIMA ? { espera: ms } : {}; };
export function traceParaGravar(estado) {
  const t0 = estado?.t0;
  const modelos = (Array.isArray(estado?.modelos) ? estado.modelos : [])
    .filter((m) => Number.isFinite(t0) && Number.isFinite(m?.desde) && Number.isFinite(m.ms))
    .slice(0, MAX_MODELOS)
    .map((m) => ({ ini: Math.max(0, Math.round(m.desde - t0)), ms: Math.round(m.ms), ...so(m, CAMPOS_USO), ...(typeof m.texto === 'string' && m.texto && { texto: m.texto.slice(0, 160) }) }));
  const resumo = estado?.resumo && typeof estado.resumo === 'object' ? so(estado.resumo, ['ms', 'chamadas', 'ferramentas', 'erros', ...CAMPOS_USO]) : null;
  if (!modelos.length && !(resumo && Object.keys(resumo).length)) return null;
  return { ...(modelos.length && { modelos }), ...(resumo && Object.keys(resumo).length && { resumo }), ...espera(estado?.espera) };
}
// What came from the database (or another tab): only the known shape passes.
export function traceValido(t) {
  if (!t || typeof t !== 'object') return null;
  const modelos = (Array.isArray(t.modelos) ? t.modelos : []).filter((m) => m && naoNeg(m.ini) !== undefined && naoNeg(m.ms) !== undefined).slice(0, MAX_MODELOS)
    .map((m) => ({ ini: naoNeg(m.ini), ms: naoNeg(m.ms), ...so(m, CAMPOS_USO), ...(typeof m.texto === 'string' && m.texto && { texto: m.texto.slice(0, 160) }) }));
  const resumo = t.resumo && typeof t.resumo === 'object' ? so(t.resumo, ['ms', 'chamadas', 'ferramentas', 'erros', ...CAMPOS_USO]) : {};
  if (!modelos.length && !Object.keys(resumo).length) return null;
  return { ...(modelos.length && { modelos }), ...(Object.keys(resumo).length && { resumo }), ...espera(t.espera) };
}

// ---- scale ----
// Ruler marks: a round step (1, 2, 5, 10, 15, 30 s, 1, 2, 5... min) giving at most 5 intervals.
const PASSOS_DA_REGUA = [100, 200, 500, 1000, 2000, 5000, 10_000, 15_000, 30_000, 60_000, 120_000, 300_000, 600_000, 900_000, 1_800_000, 3_600_000];
export function marcas(total) {
  if (!Number.isFinite(total) || total <= 0) return [{ ms: 0, texto: '0s' }];
  const passo = PASSOS_DA_REGUA.find((p) => total / p <= 5) ?? Math.ceil(total / 5 / 3_600_000) * 3_600_000;
  const lista = [];
  for (let ms = 0; ms <= total + 1e-6; ms += passo) lista.push({ ms, texto: ms === 0 ? '0s' : ms < 1000 ? `${ms} ms` : tempoCurto(ms) });
  return lista;
}
// Where the bar sits, in % of the strip: start and width (minimum, so a 30 ms step is still seen), not passing 100.
export const LARGURA_MINIMA = 0.5;
export function posicao(ini, ms, total) {
  if (!(total > 0)) return { esq: 0, larg: LARGURA_MINIMA };
  const larg = Math.max(LARGURA_MINIMA, (Math.max(0, ms) / total) * 100);
  const esq = Math.min(Math.max(0, (Math.max(0, ini) / total) * 100), 100 - larg);
  return { esq: +esq.toFixed(3), larg: +larg.toFixed(3) };
}

// ---- montar ----
const daTool = (p) => p && !p.texto && !p.divisor && !p.comentario && !p.reinicio && typeof p.rotulo === 'string';
const ESPERA = /^Esperando\b/;
const tipoDe = (p) => (ESPERA.test(p.rotulo) ? 'espera' : 'ferramenta');

// `m`: the message as chat keeps it ({ passos, trace, duracao, custo, aprovacoes }). A step the approval request
// held (passos.mjs, decisaoDoPasso) becomes a wait with what happened ("waiting for your yes", "refused") in detail, not error. Returns null when there is nothing to draw (no
// tool with time). `medido`: starts came from the engine; without them steps are in sequence, in run order,
// and the window says so. `comModelo`: the engine measured model calls. `tecnico`: with technical details off
// (default) the raw tool name does not enter, not even in search.
export function montarTrace(m, { tecnico = tecnicoLigado() } = {}) {
  const tools = (Array.isArray(m?.passos) ? m.passos : []).filter(daTool).filter((p) => naoNeg(p.ms) !== undefined);
  const trace = traceValido(m?.trace) ?? {};
  // A turn without tool (only the model answered) also opens, as long as the call was measured.
  if (!tools.length && !chamadasDoTrace(trace).length) return null;
  const medido = tools.every((p) => naoNeg(p.ini) !== undefined);
  // The wait until the engine starts opens the timeline, and the rest moves after it: duration is that of the card clock.
  const antes = medido ? trace.espera ?? 0 : 0;
  let fim = antes;
  const linhas = antes ? [{ id: 'espera', tipo: 'espera', rotulo: ROTULO_ESPERA, detalhe: DETALHE_ESPERA, ini: 0, ms: antes, ok: true }] : [];
  for (const [i, p] of tools.entries()) {
    const ini = medido ? antes + naoNeg(p.ini) : fim;
    const ms = naoNeg(p.ms);
    fim = medido ? Math.max(fim, ini + ms) : ini + ms;
    const decisao = decisaoDoPasso(p, m?.aprovacoes), detalhe = detalheVisivel(p, tecnico);
    linhas.push({ id: `p${i}`, tipo: decisao ? 'espera' : tipoDe(p), rotulo: rotuloVisivel(p.rotulo, tecnico), detalhe: decisao ? [decisao.texto, detalhe].filter(Boolean).join(' · ') : detalhe, ini, ms, ok: p.ok !== false || Boolean(decisao), ...(decisao && { sim: decisao.estado }), ...(typeof p.saida === 'string' && p.saida.trim() && { saida: p.saida }) });
  }
  const modelos = medido ? chamadasDoTrace(trace, tools.length) : [];
  for (const [i, x] of modelos.entries()) {
    linhas.push({ id: `m${i}`, tipo: 'modelo', rotulo: x.texto || ROTULO_MODELO, detalhe: detalheDaChamada(x), ini: antes + x.ini, ms: x.ms, ok: true });
    fim = Math.max(fim, antes + x.ini + x.ms);
  }
  // Time order; a tie keeps arrival order (the model before the tool it asked).
  linhas.sort((a, b) => a.ini - b.ini || (a.tipo === 'modelo' ? -1 : 0) - (b.tipo === 'modelo' ? -1 : 0));
  const resumo = trace.resumo ?? {};
  // With the wait measured, duration is that of the whole turn as the person saw (same as card); without it, what the engine measured.
  const duracaoDoTurno = !medido ? undefined : antes ? Math.max(naoNeg(m.duracao) ?? 0, antes + (resumo.ms ?? 0)) || undefined : resumo.ms ?? naoNeg(m.duracao);
  const total = Math.max(fim, duracaoDoTurno ?? 0) || 1;
  // Slowest: only with two or more steps, and with real time.
  if (linhas.length > 1) {
    const lento = linhas.reduce((a, b) => (b.ms > a.ms ? b : a));
    if (lento.ms > 0) lento.lento = true;
  }
  for (const l of linhas) { l.tempo = tempoCurto(l.ms); Object.assign(l, posicao(l.ini, l.ms, total)); }
  return { medido, comModelo: modelos.length > 0, total, duracao: duracaoDoTurno ?? fim, linhas, marcas: marcas(total), numeros: numerosDo({ linhas, modelos, resumo, duracao: duracaoDoTurno ?? fim, custo: m.custo, medido }) };
}

// "15,2 mil input (14,5 mil from cache), 148 output": only what the engine measured; nothing measured, empty text.
export function tokensDaChamada(x) {
  const ent = entradaToda(x ?? {});
  return [ent !== undefined && tx`${milhares(ent)} de entrada${x.cacheLido ? tx` (${milhares(x.cacheLido)} do cache)` : ''}`, x?.saida !== undefined && tx`${milhares(x.saida)} de saída`].filter(Boolean).join(', ');
}

// A reply without tool (a "hi"): the card lists model calls as steps, to have "See steps" and Trace like
// any other reply, of any model and agent. Accepts the stored calls (trace.modelos) and those of the live turn
// (passos.mjs: `desde`, and `ms` only when finished). They do not go to the database: come from the trace at draw time.
export const ROTULO_MODELO = tx('Chamada ao modelo');
// The first line of a turn sent from the screen, when the wait was measured (traceParaGravar).
export const ROTULO_ESPERA = tx('Preparando o agente');
const DETALHE_ESPERA = tx('do envio até o agente começar');
export function passosDoModelo(modelos) {
  return (Array.isArray(modelos) ? modelos : []).filter((x) => x && (naoNeg(x.ms) !== undefined || naoNeg(x.desde) !== undefined)).map((x) => {
    const ms = naoNeg(x.ms), detalhe = detalheDaChamada(x);
    return { rotulo: ROTULO_MODELO, modelo: true, ...(detalhe && { detalhe }), ...(ms !== undefined ? { ms, ok: true } : { desde: x.desde }) };
  });
}

// Turn calls: the measured ones and, with none, the single one the summary counts. The gateway sometimes does not close the call (OpenClaw
// 2026.9.6 fires agent_end before llm_output, and the old plugin lost the end): the summary brings `ms` and
// `chamadas`, and with one call and no tool the turn is that call. The time is the whole turn's, and the detail says so.
// More than one unmeasured call cannot be split: stays without.
export function chamadasDoTrace(trace, ferramentas = 0) {
  if (trace?.modelos?.length) return trace.modelos;
  const r = trace?.resumo, ms = naoNeg(r?.ms);
  if (ferramentas || !r || r.chamadas !== 1 || (r.ferramentas ?? 0) !== 0 || ms === undefined) return [];
  return [{ ini: 0, ms, ...so(r, CAMPOS_USO), doResumo: true }];
}
const detalheDaChamada = (x) => [tokensDaChamada(x), x.doResumo && tx('tempo do turno inteiro')].filter(Boolean).join(' · ');

// All the call sent to the model. `entrada` is only the new part, outside cache (as in Anthropic's and
// OpenClaw's `usage`): with cache, it stays at 2 tokens per call, and summed alone gave "Tokens 32" in a 1.1 mi turn.
const CAMPOS_ENTRADA = ['entrada', 'cacheLido', 'cacheEscrito'];
function entradaToda(o) {
  return CAMPOS_ENTRADA.some((k) => o[k] !== undefined) ? CAMPOS_ENTRADA.reduce((s, k) => s + (o[k] ?? 0), 0) : undefined;
}

// The top numbers strip. `curto`: the phone label, where numbers are in four columns. Each only enters if measured; errors and tools always (counted from steps).
function numerosDo({ linhas, modelos, resumo, duracao, custo, medido }) {
  const soma = (k) => (resumo[k] !== undefined ? resumo[k] : modelos.some((x) => x[k] !== undefined) ? modelos.reduce((s, x) => s + (x[k] ?? 0), 0) : undefined);
  // Tokens: the whole input (new + cache read + cache written) and output. The tip says what entered.
  const cache = soma('cacheLido'), saida = soma('saida');
  const entrada = entradaToda({ entrada: soma('entrada'), cacheLido: cache, cacheEscrito: soma('cacheEscrito') });
  const tokens = entrada !== undefined || saida !== undefined ? (entrada ?? 0) + (saida ?? 0) : undefined;
  const dica = tx`${milhares(entrada ?? 0)} de entrada${cache ? tx` (${milhares(cache)} do cache)` : ''}${saida !== undefined ? tx` e ${milhares(saida)} de saída.` : tx('. A saída não foi medida.')}`;
  const chamadas = resumo.chamadas ?? (modelos.length || undefined);
  const tools = linhas.filter((l) => l.tipo !== 'modelo' && l.id !== 'espera');
  return [
    { chave: 'duracao', rotulo: medido ? tx('Duração') : tx('Soma dos passos'), valor: tempoCurto(duracao) },
    Number.isFinite(custo) && custo > 0 && { chave: 'custo', rotulo: tx('Custo'), valor: dinheiro(custo) },
    tokens !== undefined && { chave: 'tokens', rotulo: tx('Tokens'), valor: milhares(tokens), dica },
    cache !== undefined && { chave: 'cache', rotulo: tx('Entrada em cache'), curto: tx('Em cache'), valor: milhares(cache) },
    chamadas !== undefined && { chave: 'chamadas', rotulo: tx('Chamadas ao modelo'), curto: tx('Modelo'), valor: String(chamadas) },
    { chave: 'ferramentas', rotulo: tx('Chamadas de ferramenta'), curto: tx('Ferramentas'), valor: String(tools.length) },
    { chave: 'erros', rotulo: tx('Erros'), valor: String(tools.filter((l) => !l.ok).length), alerta: tools.some((l) => !l.ok) },
  ].filter(Boolean);
}

// Step search: without accent and case, in label and detail. Empty term returns all.
const plano = (s) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
export function filtrar(linhas, termo) {
  const t = plano(termo).trim();
  if (!t) return linhas;
  return linhas.filter((l) => plano(`${l.rotulo} ${l.detalhe}`).includes(t));
}

// Turn memory: "Memory: 1 saved" / "Memory: 3 saved".
export const rotuloDaMemoria = (n) => tx`Memória: ${n} ${n === 1 ? tx('salva') : tx('salvas')}`;
