#!/usr/bin/env node
// How much each person spent today and their caps. Usage comes from what OpenClaw writes per
// turn in <state>/agents/<person>/agent/openclaw-agent.sqlite (table transcript_events):
// each model reply brings tokens and cost, each tool result is a call.
// Only numbers leave here: message text is read to count and discarded.
//
// The caps live in config/tetos.json: a default and the exception per person. The ops/agent/plugin
// plugin (runs inside the gateway) applies them with the guard created here.
//
// Usage:
//   node ops/operations/spending.mjs [--raiz <dir>] [--estado <OpenClaw folder>]    prints today's usage
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { bancoPreguicoso, urlDoBanco } from "../common/database.mjs";
import { pastaDeEstado, PREAMBULO } from "../approval/crons.mjs";
import { perfilDoOpenClaw } from "../common/client.mjs";
import { gravarAtomico } from "../common/util.mjs";
import { diaDe, registrarErro } from "../common/errors.mjs";
import { fraseEm } from "../common/text.mjs";
import { idiomaDaPessoa } from "../agent/language.mjs";
import { lerPessoas } from "../people/person.mjs";
import { agenteDaEntrada, entradasDasPessoas, pessoaDaEntrada } from "../agent/agents.mjs";
import { arquivoTetos } from "../common/paths.mjs";
import { raizDoWorkspace } from "../common/roots.mjs";

const SLUG = /^[a-z][a-z0-9-]*$/;
const NOME_DE_MODELO = /^[a-z0-9._-]{1,60}$/i;
const DIA_MS = 24 * 60 * 60 * 1000;

// Price per million tokens, in dollars. ESTIMATE: OpenClaw already writes each reply's cost
// with its catalog, and this table only applies when it did not.
// opencode-go: deduced from the cost written in this machine's sessions on 10 Oct 2026.
// deepseek: peak rate cited in OpenClaw 2026.9.9's docs/providers/deepseek.md.
// Go is a subscription: the value is what usage consumes of the quota, not a separate charge.
export const PRECOS = {
  "opencode-go/deepseek-v4.1-flash": { entrada: 0.15, saida: 0.6, cacheLido: 0.003, cacheGravado: 0 },
  "deepseek/deepseek-flash": { entrada: 0.3, saida: 1.2, cacheLido: 0.006, cacheGravado: 0 },
  "deepseek/deepseek-v4.1-flash": { entrada: 0.3, saida: 1.2, cacheLido: 0.006, cacheGravado: 0 },
  // Claude: table from the claude-api skill (cache of 6 Oct 2026). Cache written at 1.25x input (5 min);
  // Haiku's cache read is not in the table and was estimated at 10% of input.
  "anthropic/claude-opus-5-5": { entrada: 4, saida: 20, cacheLido: 0.2, cacheGravado: 5 },
  "anthropic/claude-sonnet-5-5": { entrada: 2, saida: 10, cacheLido: 0.2, cacheGravado: 2.5 },
  "anthropic/claude-haiku-5-5": { entrada: 0.1, saida: 0.5, cacheLido: 0.01, cacheGravado: 0.125 },
};

// Defaults measured on this machine's 24 sessions (10 Oct 2026): a common turn makes 3 tool
// calls (p90 of 9) and costs US$ 0.001; runaway ones made 29, 38, 50 and 102 and the most expensive
// cost US$ 0.023. 20 calls gives twice the p90; US$ 0.50 a day covers about 400 common turns.
// claudeUsdPorMes: the Claude cap chosen on the dashboard, per person per month (database spec, section 6).
export const TETOS_PADRAO = { toolsPorTurno: 20, usdPorDia: 0.5, claudeUsdPorMes: 100 };
export const PISO_PADRAO = { USD: 2, CNY: 15 };

export const FRASE_TETO_DIA = "Seu limite de uso de hoje acabou. Amanhã eu volto a responder.";
export const FRASE_TETO_AGENTE = "Cheguei ao meu limite de gasto de hoje. Libere mais em Ajustes, Agentes, ou fale comigo amanhã.";
export const FRASE_TETO_TOOLS = "Limite de chamadas de tool deste turno atingido. Não chame mais nenhuma tool: responda agora com o que já tem e diga o que faltou.";
// How a scheduled request starts (ops/approval/crons.mjs): cron is not barred by the day cap.
// Read on the spot: crons.mjs -> ... -> model.mjs -> spending.mjs closes a cycle, and whoever enters through
// crons.mjs gets here before PREAMBULO exists.
const marcaDeCron = () => PREAMBULO.slice(0, PREAMBULO.indexOf(","));

// Where OpenClaw keeps the profile state: the same path ops/agent/gateway.sh builds.
export function estadoDoOpenClaw(ambiente = process.env) {
  const perfil = perfilDoOpenClaw({ env: ambiente });
  return join(homedir(), perfil ? `.openclaw-${perfil}` : ".openclaw");
}

const inteiro = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
const valor = (v, max) => typeof v === "number" && Number.isFinite(v) && v > 0 && v <= max;

function validarTeto(t, onde) {
  if (!t || typeof t !== "object" || Array.isArray(t)) throw new Error(`tetos: ${onde} deve ser objeto`);
  for (const k of Object.keys(t)) if (!Object.hasOwn(TETOS_PADRAO, k)) throw new Error(`tetos: campo desconhecido em ${onde}: ${k}`);
  if (t.toolsPorTurno !== undefined && !inteiro(t.toolsPorTurno, 1, 200)) throw new Error(`tetos: toolsPorTurno de ${onde} deve ser inteiro de 1 a 200`);
  if (t.usdPorDia !== undefined && !valor(t.usdPorDia, 1000)) throw new Error(`tetos: usdPorDia de ${onde} deve ser número maior que zero`);
  if (t.claudeUsdPorMes !== undefined && !valor(t.claudeUsdPorMes, 100000)) throw new Error(`tetos: claudeUsdPorMes de ${onde} deve ser número maior que zero`);
  return t;
}

// Refuses the whole file if one line is wrong: half a cap is worse than the default.
export function validarTetos(bruto) {
  if (!bruto || typeof bruto !== "object" || Array.isArray(bruto)) throw new Error("tetos: o arquivo deve ser um objeto");
  for (const k of Object.keys(bruto)) if (!["padrao", "pessoas", "pisoSaldo", "extras", "agentes", "extrasAgentes"].includes(k)) throw new Error(`tetos: campo desconhecido: ${k}`);
  const padrao = { ...TETOS_PADRAO, ...validarTeto(bruto.padrao ?? {}, "padrao") };
  const pessoas = {};
  const lista = bruto.pessoas ?? {};
  if (typeof lista !== "object" || Array.isArray(lista)) throw new Error("tetos: pessoas deve ser objeto");
  for (const [p, t] of Object.entries(lista)) {
    if (!SLUG.test(p)) throw new Error(`tetos: nome inválido: ${p}`);
    pessoas[p] = { ...validarTeto(t, p) };
  }
  const piso = { ...PISO_PADRAO };
  const pisos = bruto.pisoSaldo ?? {};
  if (typeof pisos !== "object" || Array.isArray(pisos)) throw new Error("tetos: pisoSaldo deve ser objeto");
  for (const [moeda, v] of Object.entries(pisos)) {
    if (!Object.hasOwn(PISO_PADRAO, moeda)) throw new Error(`tetos: moeda desconhecida em pisoSaldo: ${moeda}`);
    if (!(typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 100000)) throw new Error(`tetos: pisoSaldo.${moeda} deve ser número`);
    piso[moeda] = v;
  }
  // The dashboard's "Allow more": an extra amount on the day cap, only on the marked day.
  const extras = {};
  const brutos = bruto.extras ?? {};
  if (typeof brutos !== "object" || Array.isArray(brutos)) throw new Error("tetos: extras deve ser objeto");
  for (const [p, e] of Object.entries(brutos)) {
    if (!SLUG.test(p)) throw new Error(`tetos: nome inválido em extras: ${p}`);
    if (!e || typeof e !== "object" || !/^\d{4}-\d{2}-\d{2}$/.test(e.dia ?? "") || !valor(e.usd, 1000)) throw new Error(`tetos: extras.${p} deve ter dia e usd`);
    extras[p] = { dia: e.dia, usd: e.usd };
  }
  // An agent's daily limit (Settings, Agents) and its "Allow more". They only show when there is some.
  const porAgente = {};
  for (const [campo, conferir] of [["agentes", (e) => valor(e?.usdPorDia, 1000) && { usdPorDia: e.usdPorDia }], ["extrasAgentes", (e) => /^\d{4}-\d{2}-\d{2}$/.test(e?.dia ?? "") && valor(e.usd, 1000) && { dia: e.dia, usd: e.usd }]]) {
    const linhas = bruto[campo] ?? {};
    if (typeof linhas !== "object" || Array.isArray(linhas)) throw new Error(`tetos: ${campo} deve ser objeto`);
    for (const [a, e] of Object.entries(linhas)) {
      const lido = SLUG.test(a) && conferir(e);
      if (!lido) throw new Error(`tetos: ${campo}.${a} inválido`);
      (porAgente[campo] ??= {})[a] = lido;
    }
  }
  return { padrao, pessoas, pisoSaldo: piso, extras, ...porAgente };
}

// An agent's day limit, already including what was allowed today. No limit: null.
export function tetoDoAgente(tetos, agente, agora = Date.now()) {
  const base = tetos.agentes && Object.hasOwn(tetos.agentes, agente) ? tetos.agentes[agente].usdPorDia : null;
  if (base === null) return null;
  const extra = tetos.extrasAgentes?.[agente], hoje = extra?.dia === diaDe(agora) ? extra.usd : 0;
  return { usdPorDia: Math.round((base + hoje) * 100) / 100, base, ...(hoje && { extraHoje: hoje }) };
}

// Writes the agent's limit (`usd` null removes it) or, with `liberar`, adds an amount for today only.
export function definirTetoDoAgente(raiz, agente, { usd, liberar = false }, agora = Date.now()) {
  if (!SLUG.test(agente ?? "")) throw new Error("agente inválido");
  if (usd !== null && !valor(usd, 1000)) throw new Error("valor inválido");
  const arquivo = arquivoTetos(raiz);
  const bruto = existsSync(arquivo) ? JSON.parse(readFileSync(arquivo, "utf8")) : {};
  if (liberar) {
    const dia = diaDe(agora), antes = bruto.extrasAgentes?.[agente]?.dia === dia ? bruto.extrasAgentes[agente].usd : 0;
    bruto.extrasAgentes = { ...bruto.extrasAgentes, [agente]: { dia, usd: Math.round((antes + usd) * 100) / 100 } };
  } else {
    bruto.agentes = { ...bruto.agentes };
    if (usd === null) delete bruto.agentes[agente]; else bruto.agentes[agente] = { usdPorDia: Math.round(usd * 100) / 100 };
    if (bruto.extrasAgentes) delete bruto.extrasAgentes[agente];
  }
  validarTetos(bruto);
  gravarAtomico(arquivo, JSON.stringify(bruto, null, 2) + "\n");
}

// Without a file the default applies. An invalid file throws: the caller decides (the guard falls to the default).
export function lerTetos(raiz) {
  const arquivo = arquivoTetos(raiz);
  return validarTetos(existsSync(arquivo) ? JSON.parse(readFileSync(arquivo, "utf8")) : {});
}

export function tetoDe(tetos, pessoa, agora = Date.now()) {
  const teto = { ...tetos.padrao, ...(Object.hasOwn(tetos.pessoas, pessoa) ? tetos.pessoas[pessoa] : {}) };
  const extra = Object.hasOwn(tetos.extras ?? {}, pessoa) ? tetos.extras[pessoa] : null;
  if (extra && extra.dia === diaDe(agora)) { teto.extraHoje = extra.usd; teto.usdPorDia = Math.round((teto.usdPorDia + extra.usd) * 100) / 100; }
  return teto;
}

// Allowing more for a person: "hoje" adds to the day's extra; "teto" changes their daily cap for good.
export function liberarMais(raiz, pessoa, { modo, usd }, agora = Date.now()) {
  if (!SLUG.test(pessoa ?? "")) throw new Error("pessoa inválida");
  if (!valor(usd, 1000)) throw new Error("valor inválido");
  const arquivo = arquivoTetos(raiz);
  const bruto = existsSync(arquivo) ? JSON.parse(readFileSync(arquivo, "utf8")) : {};
  if (modo === "hoje") {
    const dia = diaDe(agora), antes = bruto.extras?.[pessoa]?.dia === dia ? bruto.extras[pessoa].usd : 0;
    bruto.extras = { ...(bruto.extras ?? {}), [pessoa]: { dia, usd: Math.round((antes + usd) * 100) / 100 } };
  } else if (modo === "teto") bruto.pessoas = { ...(bruto.pessoas ?? {}), [pessoa]: { ...(bruto.pessoas?.[pessoa] ?? {}), usdPorDia: Math.round(usd * 100) / 100 } };
  else throw new Error("modo inválido");
  validarTetos(bruto);
  gravarAtomico(arquivo, JSON.stringify(bruto, null, 2) + "\n");
  return tetoDe(validarTetos(bruto), pessoa, agora);
}

const numero = (v) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);
const ZERO = () => ({ tokensEntrada: 0, tokensSaida: 0, tokensCache: 0, custoUsd: 0, chamadasModelo: 0, chamadasTool: 0, turnos: 0, semPreco: 0 });
const CAMPOS = Object.keys(ZERO());
// A session's models in the diary: only valid name and numbers, what came from outside does not pass.
const modelosValidos = (m) => Object.entries(m && typeof m === "object" ? m : {}).filter(([nome, v]) => /^[a-z0-9._-]{1,60}\/[a-z0-9._-]{1,60}$/i.test(nome) && v && typeof v === "object").map(([nome, v]) => [nome, { usd: numero(v.usd), respostas: numero(v.respostas) }]);
// Two readings of the same day: the larger of each model stays, as in the other session fields.
function juntarModelos(antes, agora) {
  const saida = Object.fromEntries(modelosValidos(antes));
  for (const [m, v] of modelosValidos(agora)) saida[m] = { usd: Math.max(saida[m]?.usd ?? 0, v.usd), respostas: Math.max(saida[m]?.respostas ?? 0, v.respostas) };
  return saida;
}

function custoPelaTabela(modelo, u) {
  const p = Object.hasOwn(PRECOS, modelo) ? PRECOS[modelo] : null;
  if (!p) return null;
  return (numero(u.input) * p.entrada + numero(u.output) * p.saida + numero(u.cacheRead) * p.cacheLido + numero(u.cacheWrite) * p.cacheGravado) / 1e6;
}
// Cost of one model call (the `usage` of a transcript message). OpenClaw's counts when it
// exists; zero with tokens is a model without price in its catalog. Null when not even the table has a price.
export const custoDaChamada = (modelo, u) => numero(u?.cost?.total) || custoPelaTabela(modelo, u ?? {});

// Sums the day of `agora` (São Paulo) of a profile, per session. `abrir` and `descomprimir` come from
// node:sqlite and node:zlib; an event that cannot be read counts in `ilegiveis` and does not break the sum.
function somarPerfil(arquivo, { agora, abrir, descomprimir }) {
  const hoje = diaDe(agora);
  const sessoes = {};
  let ultimo = null;
  let ilegiveis = 0;
  const db = abrir(arquivo);
  try {
    const linhas = db.prepare("select session_id, event_json, event_zstd, created_at from transcript_events where created_at >= ? order by created_at").all(agora - DIA_MS - 60 * 60 * 1000);
    const turnos = {};
    for (const l of linhas) {
      if (!Number.isFinite(l.created_at) || diaDe(l.created_at) !== hoje || typeof l.session_id !== "string") continue;
      let m;
      try {
        m = JSON.parse(l.event_json ?? descomprimir(l.event_zstd).toString("utf8")).message;
      } catch {
        ilegiveis++;
        continue;
      }
      if (!m || typeof m !== "object") continue;
      const s = (sessoes[l.session_id] ??= ZERO());
      if (m.role === "toolResult") s.chamadasTool++;
      if (m.role !== "assistant") continue;
      const u = m.usage && typeof m.usage === "object" ? m.usage : {};
      const modelo = NOME_DE_MODELO.test(m.provider ?? "") && NOME_DE_MODELO.test(m.model ?? "") ? `${m.provider}/${m.model}` : null;
      s.chamadasModelo++;
      s.tokensEntrada += numero(u.input);
      s.tokensSaida += numero(u.output);
      s.tokensCache += numero(u.cacheRead) + numero(u.cacheWrite);
      const custo = custoDaChamada(modelo, u);
      if (custo === null) s.semPreco++;
      else s.custoUsd += custo;
      // How much of each model: Usage and My profile show it per person.
      if (modelo) { const mm = ((s.modelos ??= {})[modelo] ??= { usd: 0, respostas: 0 }); mm.usd += custo ?? 0; mm.respostas++; }
      const run = m.__openclaw?.runId;
      if (typeof run === "string" && !(turnos[l.session_id] ??= new Set()).has(run)) {
        turnos[l.session_id].add(run);
        s.turnos++;
      }
      if (modelo && (!ultimo || l.created_at >= ultimo.quando)) ultimo = { modelo, quando: l.created_at };
    }
  } finally {
    db.close();
  }
  return { sessoes, ultimo, ilegiveis };
}

// pastaDeEstado calls git each time, and the dashboard goes through here every 5 seconds: cache per root.
const pastas = new Map();
export function pastaDoBrain(raiz) {
  if (!pastas.has(raiz)) pastas.set(raiz, pastaDeEstado(raiz));
  return pastas.get(raiz);
}

// Where the day diary lives: the consumo_dia database table. Without a configured database (tests, a machine
// without Postgres), only in process memory. Database down: reads empty and does not write; nothing goes to a file.
export function diarioNoBanco(abrirBanco) {
  return {
    async ler(dia) {
      const { rows } = await (await abrirBanco()).consultar("select quando, pessoas from consumo_dia where dia = $1", [dia]);
      return rows[0] ? { dia, quando: Number(rows[0].quando), pessoas: rows[0].pessoas } : null;
    },
    async gravar(d) {
      await (await abrirBanco()).consultar(
        "insert into consumo_dia (dia, quando, pessoas) values ($1, $2, $3) on conflict (dia) do update set quando = excluded.quando, pessoas = excluded.pessoas",
        [d.dia, d.quando, JSON.stringify(d.pessoas)],
      );
    },
  };
}
export function diarioEmMemoria() {
  let guardado = null;
  return {
    async ler(dia) { return guardado?.dia === dia ? structuredClone(guardado) : null; },
    async gravar(d) { guardado = structuredClone(d); },
  };
}
const diarios = new Map();
export function diarioDe(raiz) {
  const chave = resolve(raiz);
  if (!diarios.has(chave)) diarios.set(chave, urlDoBanco({ raiz }) ? diarioNoBanco(bancoPreguicoso({ raiz })) : diarioEmMemoria());
  return diarios.get(chave);
}

// Today's usage per person. OpenClaw deletes and compacts transcripts, so what was already
// counted is kept in a diary (diarioDe), per session, and only grows during the day. A reading younger
// than `maxIdadeMs` returns the diary without opening OpenClaw's sqlite.
// Never throws: a profile without reading goes into `falhas` and the others go on.
export async function usoDoDia({ raiz, estado, pessoas, agora = Date.now(), maxIdadeMs = 30_000, diario: diarioDado = null }) {
  const hoje = diaDe(agora);
  const guarda = diarioDado ?? (raiz ? diarioDe(raiz) : null);
  const lido = guarda ? await guarda.ler(hoje).catch(() => null) : null;
  const diario = lido && lido.pessoas && typeof lido.pessoas === "object" ? lido : { dia: hoje, quando: 0, pessoas: {} };
  const nomes = pessoas.filter((p) => typeof p === "string" && SLUG.test(p));
  // The diary is per gateway entry (Revy and each person--agent); the sum per person comes at the end.
  const entradas = entradasDasPessoas(nomes, estado ?? "");
  const falhasDe = new Set();
  const fresco = agora - diario.quando < maxIdadeMs && agora >= diario.quando && entradas.every((p) => Object.hasOwn(diario.pessoas, p));
  if (!fresco) {
    let sqlite, zlib;
    try {
      sqlite = await import("node:sqlite");
      zlib = await import("node:zlib");
    } catch {
      return { dia: hoje, quando: null, motivo: "este Node não lê o banco do OpenClaw", pessoas: {}, ultimo: null, falhas: nomes };
    }
    const opcoes = { agora, abrir: (a) => new sqlite.DatabaseSync(a, { readOnly: true }), descomprimir: zlib.zstdDecompressSync };
    for (const p of entradas) {
      const arquivo = join(estado, "agents", p, "agent", "openclaw-agent.sqlite");
      const anterior = Object.hasOwn(diario.pessoas, p) ? diario.pessoas[p] : { sessoes: {}, ultimo: null };
      // A profile that never talked has no database: zero usage, not a failure.
      if (!existsSync(arquivo)) { diario.pessoas[p] = anterior; continue; }
      try {
        const lido = somarPerfil(arquivo, opcoes);
        const sessoes = { ...anterior.sessoes };
        for (const [id, s] of Object.entries(lido.sessoes)) {
          const antes = Object.hasOwn(sessoes, id) ? sessoes[id] : ZERO();
          sessoes[id] = { ...Object.fromEntries(CAMPOS.map((c) => [c, Math.max(numero(antes[c]), s[c])])), modelos: juntarModelos(antes.modelos, s.modelos) };
        }
        const ultimo = [anterior.ultimo, lido.ultimo].filter(Boolean).sort((a, b) => b.quando - a.quando)[0] ?? null;
        diario.pessoas[p] = { sessoes, ultimo, ...(lido.ilegiveis ? { ilegiveis: lido.ilegiveis } : {}) };
      } catch {
        falhasDe.add(pessoaDaEntrada(p));
        diario.pessoas[p] = anterior;
      }
    }
    diario.quando = agora;
    // Without a diary: the next reading redoes the count.
    await guarda?.gravar(diario).catch(() => {});
  }
  const porPessoa = {};
  let ultimo = null;
  for (const p of nomes) {
    const soma = ZERO();
    const porModelo = {};
    for (const e of entradas.filter((x) => pessoaDaEntrada(x) === p)) {
      const d = Object.hasOwn(diario.pessoas, e) ? diario.pessoas[e] : { sessoes: {}, ultimo: null };
      for (const s of Object.values(d.sessoes ?? {})) {
        for (const c of CAMPOS) soma[c] += numero(s?.[c]);
        for (const [m, v] of modelosValidos(s?.modelos)) { const t = (porModelo[m] ??= { usd: 0, respostas: 0 }); t.usd += v.usd; t.respostas += v.respostas; }
      }
      const u = d.ultimo;
      if (u && typeof u.modelo === "string" && Number.isFinite(u.quando) && (!ultimo || u.quando > ultimo.quando)) ultimo = { modelo: u.modelo, quando: u.quando };
    }
    porPessoa[p] = { ...soma, porModelo };
  }
  // Today's spend per agent, summing people: it is what the per-agent limit looks at.
  const porAgente = {};
  for (const e of entradas) {
    for (const s of Object.values(diario.pessoas[e]?.sessoes ?? {})) porAgente[agenteDaEntrada(e)] = (porAgente[agenteDaEntrada(e)] ?? 0) + numero(s?.custoUsd);
  }
  return { dia: hoje, quando: diario.quando, motivo: null, agentes: porAgente, pessoas: porPessoa, ultimo, falhas: [...falhasDe] };
}

// The guard the gateway plugin calls. `antesDaResposta` runs before the model is called
// and `antesDaTool` before each tool. Any read failure lets through: a broken meter
// must not silence the office.
export function criarGuarda({ raiz, estado = estadoDoOpenClaw(), agora = () => Date.now(), maxIdadeMs = 10_000, diario = null }) {
  const porTurno = new Map();
  const tetos = () => {
    try { return lerTetos(raiz); } catch { return validarTetos({}); }
  };
  return {
    async antesDaResposta({ agentId: entrada, corpo }) {
      try {
        // The gateway entry is the person or person--agent; cap and spend belong to the person.
        const agentId = typeof entrada === "string" ? pessoaDaEntrada(entrada) : entrada;
        const pessoas = lerPessoas(raiz);
        if (typeof agentId !== "string" || !Object.hasOwn(pessoas, agentId)) return undefined;
        // The agent limit applies to anyone, the owner too: they set it. The routine goes on.
        const agente = agenteDaEntrada(String(entrada)), doAgente = tetoDoAgente(tetos(), agente, agora());
        if (doAgente && !(typeof corpo === "string" && corpo.includes(marcaDeCron()))) {
          const gasto = (await usoDoDia({ raiz, estado, pessoas: Object.keys(pessoas), agora: agora(), maxIdadeMs, diario })).agentes?.[agente] ?? 0;
          if (gasto >= doAgente.usdPorDia) {
            registrarErro(raiz, { pessoa: agentId, origem: "agente", tipo: "teto-dia", frase: "limite de gasto do dia atingido", agora: agora(), unico: true });
            return { handled: true, reply: { text: fraseEm(idiomaDaPessoa(raiz, agentId), FRASE_TETO_AGENTE) } };
          }
        }
        // The owner is counted, never blocked.
        if (pessoas[agentId].dono === true) return undefined;
        // Cron always runs: the day cap cuts the conversation, not the office routine.
        if (typeof corpo === "string" && corpo.includes(marcaDeCron())) return undefined;
        const uso = await usoDoDia({ raiz, estado, pessoas: [agentId], agora: agora(), maxIdadeMs, diario });
        const teto = tetoDe(tetos(), agentId).usdPorDia;
        if (!(uso.pessoas[agentId]?.custoUsd >= teto)) return undefined;
        registrarErro(raiz, { pessoa: agentId, origem: "agente", tipo: "teto-dia", frase: "limite de gasto do dia atingido", agora: agora(), unico: true });
        return { handled: true, reply: { text: fraseEm(idiomaDaPessoa(raiz, agentId), FRASE_TETO_DIA) } };
      } catch {
        return undefined;
      }
    },
    antesDaTool({ agentId: entrada, runId, toolName }) {
      try {
        const agentId = typeof entrada === "string" ? pessoaDaEntrada(entrada) : entrada;
        if (typeof agentId !== "string" || !SLUG.test(agentId) || typeof runId !== "string" || !runId) return undefined;
        // In directory mode an MCP tool comes wrapped: the tool_call goes through here and the tool it
        // calls goes through again. Counting both cut the turn at half the real calls.
        if (toolName === "tool_call") return undefined;
        const n = (porTurno.get(runId) ?? 0) + 1;
        porTurno.set(runId, n);
        // A finished turn does not warn: the oldest leave when the map grows.
        if (porTurno.size > 500) porTurno.delete(porTurno.keys().next().value);
        const teto = tetoDe(tetos(), agentId).toolsPorTurno;
        if (n <= teto) return undefined;
        if (n === teto + 1) registrarErro(raiz, { pessoa: agentId, origem: "agente", tipo: "teto-tools", frase: "limite de chamadas de tool do turno atingido", agora: agora() });
        return { block: true, blockReason: FRASE_TETO_TOOLS };
      } catch {
        return undefined;
      }
    },
    fimDoTurno({ runId }) {
      porTurno.delete(runId);
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const arg = (nome) => {
    const i = process.argv.indexOf(nome);
    return i > 0 ? process.argv[i + 1] : undefined;
  };
  const raiz = resolve(arg("--raiz") ?? raizDoWorkspace());
  const pessoas = lerPessoas(raiz);
  const tetos = lerTetos(raiz);
  const uso = await usoDoDia({ raiz, estado: arg("--estado") ?? estadoDoOpenClaw(), pessoas: Object.keys(pessoas), maxIdadeMs: 0 });
  console.log(JSON.stringify({ ...uso, tetos: Object.fromEntries(Object.keys(pessoas).map((p) => [p, tetoDe(tetos, p)])) }, null, 2));
}
