// One row per agent reply, on both engines (`turnos` table, migration 043), for the Monitor screen: who, which agent, through
// where, on which model, how long it took and cost, which tools it used and, on failure, why.
//
// Only numbers, ids, names from the closed label list and the product failure sentence go in. Conversation text, command, path and
// tool output never get here: what does not have the expected shape comes out null, and a tool outside the list becomes "Trabalhando".
//
// Writers: the gateway plugin (gateway-turns.mjs) and Claude Code (site/server/claude-code.mjs). As in the usage log
// (ops/operations/usage-log.mjs), writing is best effort: without database does nothing, and no failure here disturbs or holds the reply.
import { resolve } from "node:path";
import { nomeDoArquivo, ROTULOS_DAS_TOOLS, rotuloDaTool, usoDe } from "../agent/steps.mjs";
import { ROTULOS_DO_CLAUDE, rotuloDoClaude } from "../claude-code/stream.mjs";
import { bancoPreguicoso, urlDoBanco } from "../common/database.mjs";
import { limparFrase } from "../common/errors.mjs";

export const CANAIS = ["painel", "telegram", "whatsapp", "rotina", "agente", "fabrica", "sistema"];
export const MOTORES = ["openclaw", "claude-code"];
export const RESULTADOS = ["ok", "falhou", "parado"];
export const MOTIVOS = ["limite", "login", "modelo", "tempo", "conexao", "teto", "outro"];
// A year and a month: allows comparing with the same month of last year. It is a few hundred rows a month.
export const DIAS_RETENCAO = 400;

// What the screen shows when whoever failed has no product sentence of its own (the gateway, which only gives the provider's raw text).
export const FRASES = {
  limite: "O modelo chegou ao limite de uso.",
  login: "O modelo recusou o acesso.",
  modelo: "O modelo não conseguiu responder.",
  tempo: "O modelo demorou demais.",
  conexao: "A conexão com o modelo caiu.",
  teto: "O limite de gasto do dia acabou.",
  outro: "O agente não conseguiu responder.",
};

// The raw error text only serves to pick the word: it is not stored itself. The first that matches counts.
const REGRAS = [
  ["teto", /limite de (?:uso|gasto) de hoje/i],
  ["limite", /\b(?:429|402)\b|rate.?limit|too many requests|usage.?limit|hit your [\w ]*limit|quota|insufficient.{0,3}(?:balance|credit|fund)|billing|bateu o limite|chegou ao limite/i],
  ["modelo", /issue with the selected model|is not available with the Claude|\bmodel\b[^.\n]{0,80}?(?:not[\s_-]?found|has been (?:deprecated|retired|removed)|no longer (?:available|supported)|does not exist)|unknown model|saiu do ar/i],
  ["login", /\b40[13]\b|unauthori[sz]ed|forbidden|api.?key|credential|authenticat|oauth|\blogin\b|recusou o acesso/i],
  ["conexao", /ECONN|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|EPIPE|connect ETIMEDOUT|socket hang up|fetch failed|network|connection (?:error|closed|reset|refused|lost|terminated)|gateway (?:closed|not running|unreachable)|websocket/i],
  ["tempo", /tim(?:ed|e)[\s-]?out|ETIMEDOUT|deadline exceeded|passou do tempo|sem responder|demorou/i],
  ["modelo", /(?:^|HTTP |API Error:? |status(?: code)?:? |\()(?:400|404|410|5\d\d)\b|overloaded|service unavailable|internal server error|bad gateway|context.?(?:length|window|overflow)|prompt is too long|LLM request|request (?:failed|rejected)|model_|empty response|incomplete/i],
];
export function motivoDaFalha(texto) {
  const t = String(texto ?? "").slice(0, 4000);
  return REGRAS.find(([, re]) => re.test(t))?.[0] ?? "outro";
}

// ---- tools, first signal and tokens, from the same events that go to the step file ----

const LISTA_FECHADA = new Set([...ROTULOS_DAS_TOOLS, ...ROTULOS_DO_CLAUDE, "Trabalhando"]);
const GENERICO = "Trabalhando";
const DELEGACAO = "Perguntando a um agente";
// The step label is almost always one from the list. Those with a name ("Perguntei ao Finanças") go back to the list one; that of old
// versions, which carried the command, comes out by the tool name; the rest is "Trabalhando".
export function rotuloFechado(rotulo, tool) {
  if (LISTA_FECHADA.has(rotulo)) return rotulo;
  if (/^(?:Perguntei|Não consegui perguntar) ao /.test(String(rotulo ?? ""))) return DELEGACAO;
  const peloNome = [rotuloDaTool(tool), rotuloDoClaude(tool)].find((r) => r !== GENERICO);
  return peloNome && LISTA_FECHADA.has(peloNome) ? peloNome : GENERICO;
}

// The step a midway message made the model skip, same as site/public/steps.mjs. Repeated here because the gateway loads this
// file, and importing from the screen would make it restart on every screen change.
const PULOU_PARA_O_MEIO = "Skipped to process an incoming message.";

const NADA = () => ({ entrada: 0, saida: 0, cacheLido: 0, cacheEscrito: 0 });
const somar = (soma, u) => { for (const k of Object.keys(soma)) soma[k] += Number.isFinite(u?.[k]) && u[k] > 0 ? u[k] : 0; return soma; };
const medido = (u) => Object.keys(NADA()).some((k) => u?.[k] > 0);
export const tokensDoUso = (usage) => { const u = usoDe(usage); return medido(u) ? somar(NADA(), u) : null; };

/**
 * Follows a reply through its step events. `evento(e, t)`: each one, with the time. `inicio`: the start time.
 * `naoEErro(e)`: the end with error that is not a tool failure (the refused "yes" in Claude Code). Keeps no text at all.
 */
export function criarColetor({ inicio, naoEErro = () => false }) {
  const porRotulo = new Map(), nomes = new Map(), acabaram = new Set(), barradas = new Set(), chamadas = new Map();
  const soma = NADA();
  let primeira = null, tokens = false;
  const sinal = (t) => { if (primeira === null && Number.isFinite(t)) primeira = Math.max(0, t - inicio); };
  const fecharChamadas = () => { for (const u of chamadas.values()) { somar(soma, u); tokens = true; } chamadas.clear(); };
  function fimDoPasso(e) {
    const id = typeof e.id === "string" ? e.id : "", tool = e.tool || nomes.get(id);
    // The search mode envelope: the inner tool goes through the hooks again, with its own step.
    if (tool === "tool_call" || e.saida === PULOU_PARA_O_MEIO) return;
    if (id) { if (acabaram.has(id)) return; acabaram.add(id); }
    const nome = rotuloFechado(e.rotulo, tool), f = porRotulo.get(nome) ?? { nome, n: 0, erros: 0, ms: 0 };
    f.n++;
    // Waiting for or not receiving the person's "yes" is not the tool failing.
    if (e.ok === false && !e.sim && !barradas.has(id) && !naoEErro(e)) f.erros++;
    if (Number.isFinite(e.ms) && e.ms > 0) f.ms += e.ms;
    porRotulo.set(nome, f);
  }
  return {
    evento(e, t) {
      if (!e || typeof e !== "object") return;
      if (e.tipo === "passo" && e.fase === "inicio") { sinal(t); if (typeof e.id === "string" && typeof e.tool === "string") nomes.set(e.id, e.tool); }
      else if (e.tipo === "passo" && e.fase === "fim") fimDoPasso(e);
      else if ((e.tipo === "parcial" || e.tipo === "texto") && typeof e.texto === "string" && e.texto.trim()) sinal(t);
      // The call repeats on each of its blocks, with the same id: the last counts. The summary is already the sum of the calls.
      else if (e.tipo === "modelo" && e.fase === "fim") { if (medido(e)) chamadas.set(`${e.id}:${e.desde}`, e); }
      else if (e.tipo === "resumo") { if (medido(e)) { chamadas.clear(); somar(soma, e); tokens = true; } else fecharChamadas(); }
    },
    barrou(id) { if (typeof id === "string" && id) barradas.add(id); },
    ferramentas: () => [...porRotulo.values()].map((f) => ({ ...f, ms: Math.round(f.ms) })),
    primeira: () => primeira,
    tokens: () => { const r = somar(NADA(), soma); for (const u of chamadas.values()) somar(r, u); return tokens || chamadas.size ? r : null; },
  };
}

// ---- the row ----

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG = /^[a-z0-9][a-z0-9-]{0,79}$/;
const MAX_INT = 2_147_483_647;
const seCasa = (v, re) => (typeof v === "string" && re.test(v) ? v : null);
const inteiro = (v, max = Number.MAX_SAFE_INTEGER) => (Number.isFinite(v) && v >= 0 ? Math.min(max, Math.round(v)) : null);
const instante = (v) => { const d = v instanceof Date ? v : new Date(typeof v === "number" ? v : NaN); if (Number.isNaN(d.getTime())) throw new Error("turno sem hora"); return d; };

function ferramentasDe(lista) {
  const juntas = new Map();
  for (const f of Array.isArray(lista) ? lista : []) {
    const n = inteiro(f?.n), nome = rotuloFechado(f?.nome);
    if (!n) continue;
    const j = juntas.get(nome) ?? { nome, n: 0, erros: 0, ms: 0 };
    juntas.set(nome, { nome, n: j.n + n, erros: j.erros + Math.min(n, inteiro(f.erros) ?? 0), ms: j.ms + (inteiro(f.ms) ?? 0) });
  }
  return [...juntas.values()];
}

// { quando, pessoa, agente, canal, motor, modelo, sessao, conversa, rotina, card, etapa, duracaoMs, primeiraMs, entrada, saida,
// cacheLido, cacheEscrito, custo, ferramentas, resultado, motivo, erro } -> the columns. Throws on what is required and came wrong.
function linhaDe(e) {
  const pessoa = seCasa(e.pessoa, SLUG), agente = seCasa(e.agente ?? "revy", SLUG);
  if (!pessoa || !agente) throw new Error("turno sem pessoa ou agente");
  for (const [campo, lista] of [["canal", CANAIS], ["motor", MOTORES], ["resultado", RESULTADOS]]) if (!lista.includes(e[campo])) throw new Error(`${campo} de turno inválido`);
  if (typeof e.sessao !== "string" || !e.sessao) throw new Error("turno sem sessão");
  const falhou = e.resultado === "falhou", card = inteiro(typeof e.card === "string" && /^\d+$/.test(e.card) ? Number(e.card) : e.card);
  return {
    quando: instante(e.quando), pessoa, agente, canal: e.canal, motor: e.motor, modelo: seCasa(e.modelo, /^[\w./:@-]{1,120}$/), sessao: nomeDoArquivo(e.sessao),
    conversa: seCasa(e.conversa, UUID)?.toLowerCase() ?? null, rotina: seCasa(e.rotina, /^[\w:.-]{1,80}$/), card: card || null, etapa: seCasa(e.etapa, /^[a-z][\w-]{0,39}$/i),
    duracao_ms: inteiro(e.duracaoMs, MAX_INT), primeira_ms: inteiro(e.primeiraMs, MAX_INT), entrada: inteiro(e.entrada), saida: inteiro(e.saida), cache_lido: inteiro(e.cacheLido), cache_escrito: inteiro(e.cacheEscrito),
    custo: Number.isFinite(e.custo) && e.custo >= 0 && e.custo < 1e6 ? Math.round(e.custo * 1e6) / 1e6 : null, ferramentas: ferramentasDe(e.ferramentas), resultado: e.resultado,
    motivo: !falhou ? null : MOTIVOS.includes(e.motivo) ? e.motivo : "outro", erro: falhou && e.erro ? limparFrase(e.erro) || null : null,
  };
}
const COLUNAS = ["quando", "pessoa", "agente", "canal", "motor", "modelo", "sessao", "conversa", "rotina", "card", "etapa", "duracao_ms", "primeira_ms", "entrada", "saida", "cache_lido", "cache_escrito", "custo", "ferramentas", "resultado", "motivo", "erro"];
const INSERIR = `insert into turnos (${COLUNAS.join(", ")}) values (${COLUNAS.map((_, i) => `$${i + 1}`).join(", ")}) on conflict (sessao, quando) do nothing`;

export function turnosNoBanco(abrirBanco) {
  const q = async (sql, valores) => (await abrirBanco()).consultar(sql, valores);
  return {
    // true if it wrote; false if the reply was already there.
    async registrar(entrada) {
      const l = linhaDe(entrada);
      return ((await q(INSERIR, COLUNAS.map((c) => (c === "ferramentas" ? JSON.stringify(l[c]) : l[c])))).rowCount ?? 0) > 0;
    },
    // The time of the oldest row, or null with an empty table.
    async maisVelho() { return (await q("select min(quando) as q from turnos")).rows[0]?.q?.getTime() ?? null; },
    async limparAntigos({ dias = DIAS_RETENCAO } = {}) {
      return (await q("delete from turnos where quando < now() - make_interval(days => $1)", [Math.min(Math.max(1, Number(dias) || DIAS_RETENCAO), 3650)])).rowCount ?? 0;
    },
  };
}

// The same interface, in memory, for tests that do not want Postgres. `linhas` has the table columns.
export function turnosEmMemoria({ agora = Date.now } = {}) {
  const linhas = [];
  return {
    linhas,
    async registrar(entrada) {
      const l = linhaDe(entrada);
      if (linhas.some((x) => x.sessao === l.sessao && x.quando.getTime() === l.quando.getTime())) return false;
      linhas.push(l);
      return true;
    },
    async maisVelho() { return linhas.length ? Math.min(...linhas.map((l) => l.quando.getTime())) : null; },
    async limparAntigos({ dias = DIAS_RETENCAO } = {}) {
      const antes = linhas.length;
      for (let i = linhas.length - 1; i >= 0; i--) if (linhas[i].quando.getTime() < agora() - dias * 86_400_000) linhas.splice(i, 1);
      return antes - linhas.length;
    },
  };
}

// One recorder per root, opened on first use. Without BRAIN_DB_URL does not write (tests, machine without database).
const porRaiz = new Map();
export function turnosDe(raiz) {
  const chave = resolve(raiz);
  if (!porRaiz.has(chave)) porRaiz.set(chave, urlDoBanco({ raiz }) ? turnosNoBanco(bancoPreguicoso({ raiz })) : null);
  return porRaiz.get(chave);
}
export function usarTurnos(raiz, turnos) { porRaiz.set(resolve(raiz), turnos); }

// Best effort, without throwing: true if it wrote. Whoever answers the person calls without waiting. The failure goes to the log once per reason:
// silent, the Monitor stayed stopped and nothing said why.
const ditas = new Set();
export async function registrarTurno(raiz, entrada, { avisar = console.error } = {}) {
  try { return (await turnosDe(raiz)?.registrar(entrada)) === true; } catch (e) {
    const motivo = [e?.message, e?.cause?.code].filter(Boolean).join(" ");
    if (!ditas.has(motivo) && ditas.size < 20) { ditas.add(motivo); avisar(`Monitor: a resposta não foi registrada: ${limparFrase(motivo)}`); }
    return false;
  }
}
