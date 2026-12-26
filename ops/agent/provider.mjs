#!/usr/bin/env node
// Checks the provider of the main model and of the fallback, to learn of a refused key or
// zeroed balance before the team does. The result goes to <brain state folder>/brain-provedor.json:
// the dashboard and the watchdog only read that file, they never call the provider.
//
//   deepseek      GET /user/balance: says the balance and whether the key is good. Spends no token.
//                 Format: https://api-docs.deepseek.com/api/get-user-balance
//   opencode-go   has no balance or quota query (https://opencode.ai/docs/go/ says to
//                 look in the console; /v1/models answers 200 even with a wrong key, measured on
//                 10 Oct 2026). The check is a call of 1 output token, once a day.
//
// The one who measures is the watchdog run (ops/operations/watchdog.mjs), which has the .env. Each provider has its own
// interval: balance every 15 minutes, a 1-token call once a day after 6 am, and
// again on every run while it is failing.
//
// Usage:
//   node --env-file=.env ops/agent/provider.mjs [--forcar] [--raiz <dir>]    measures and prints
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { montarConfig } from "./config.mjs";
import { lerModelo } from "./model.mjs";
import { lerTetos, pastaDoBrain, validarTetos } from "../operations/spending.mjs";
import { gravarAtomico } from "../common/util.mjs";
import { diaDe } from "../common/errors.mjs";
import { raizDoWorkspace } from "../common/roots.mjs";
import { fuso } from "../common/timezone.mjs";

const SALDO_MS = 15 * 60 * 1000;
const FALHA_MS = 4 * 60 * 1000;
const DIA_MS = 24 * 60 * 60 * 1000;
const HORA_DA_CHAMADA = 6;
const ESTADOS = ["ok", "sem-saldo", "chave-recusada", "erro", "sem-resposta", "sem-chave"];
const MOEDAS = ["USD", "CNY"];
export const SEM_SALDO = "provedor não informa saldo";

const horaDe = (ms) => Number(new Intl.DateTimeFormat("en-US", { timeZone: fuso(), hourCycle: "h23", hour: "numeric" }).format(new Date(ms)));

// What each known provider offers. A provider outside this list goes unchecked.
const CONHECIDOS = {
  "opencode-go": { variavel: "OPENCODE_API_KEY", tempoMs: 20_000, medir: chamadaMinima },
  deepseek: { variavel: "DEEPSEEK_API_KEY", tempoMs: 8000, medir: saldoDeepSeek },
};

// 402 and 429 as "out of balance or quota": that is what DeepSeek documents; for Go the doc does not give the code.
const estadoDoStatus = (status) => (status === 401 || status === 403 ? "chave-recusada" : status === 402 || status === 429 ? "sem-saldo" : "erro");

async function chamadaMinima({ chave, modelo, buscar, tempoMs }) {
  const res = await buscar("https://opencode.ai/zen/go/v1/chat/completions", {
    method: "POST",
    // Without x-opencode-session Go refuses with 400 (measured on 10 Oct 2026).
    headers: { Authorization: `Bearer ${chave}`, "content-type": "application/json", "x-opencode-session": randomUUID() },
    body: JSON.stringify({ model: modelo, messages: [{ role: "user", content: "ok" }], max_tokens: 1, stream: false }),
    signal: AbortSignal.timeout(tempoMs),
  });
  return { estado: res.status === 200 ? "ok" : estadoDoStatus(res.status), saldo: null };
}

async function saldoDeepSeek({ chave, buscar, tempoMs }) {
  const res = await buscar("https://api.deepseek.com/user/balance", {
    method: "GET",
    headers: { Authorization: `Bearer ${chave}`, Accept: "application/json" },
    signal: AbortSignal.timeout(tempoMs),
  });
  if (res.status !== 200) return { estado: estadoDoStatus(res.status), saldo: null };
  const corpo = await res.json();
  // One balance per currency, values as text ("110.00"). Dollar first when there are both.
  const saldos = (Array.isArray(corpo?.balance_infos) ? corpo.balance_infos : [])
    .map((b) => ({ moeda: String(b?.currency ?? "").trim().toUpperCase(), valor: typeof b?.total_balance === "string" && b.total_balance.trim() ? Number(b.total_balance) : NaN }))
    .filter((b) => MOEDAS.includes(b.moeda) && Number.isFinite(b.valor) && b.valor >= 0)
    .sort((a, b) => MOEDAS.indexOf(a.moeda) - MOEDAS.indexOf(b.moeda));
  if (!saldos.length) return { estado: "erro", saldo: null };
  return { estado: corpo.is_available === false ? "sem-saldo" : "ok", saldo: saldos[0] };
}

// Checks a key before saving (dashboard route, site/server/model-key.mjs): the same measurement as the watchdog, with the
// cheap model of each provider. Returns the state ("ok", "sem-saldo", "chave-recusada", "erro"); never the key.
const MODELO_DA_CONFERENCIA = { "opencode-go": "deepseek-v4.1-flash", deepseek: "deepseek-flash" };
export async function conferirChave({ provedor, chave, buscar = fetch }) {
  const c = CONHECIDOS[provedor];
  if (!c) throw new Error("provedor sem conferência");
  return (await c.medir({ chave, modelo: MODELO_DA_CONFERENCIA[provedor], buscar, tempoMs: c.tempoMs })).estado;
}

// Main and fallback as the gateway config declares: [{ id, papel, modelo }].
export function provedoresDaConfig(raiz) {
  const m = raiz ? lerModelo(raiz) : montarConfig({}).agents.defaults.model;
  const lista = [["principal", m.primary], ...(m.fallbacks ?? []).slice(0, 1).map((f) => ["reserva", f])];
  return lista.flatMap(([papel, ref]) => {
    const corte = typeof ref === "string" ? ref.indexOf("/") : -1;
    if (corte < 1 || !/^[a-z0-9._/-]{1,120}$/i.test(ref)) return [];
    return [{ id: ref.slice(0, corte), papel, modelo: ref.slice(corte + 1), ref }];
  });
}

const arquivoDeEstado = (raiz) => join(pastaDoBrain(raiz), "brain-provedor.json");

// Only fixed, checked fields leave here, even if the file has been edited by hand.
export function lerProvedores(raiz) {
  let bruto = {};
  try {
    bruto = JSON.parse(readFileSync(arquivoDeEstado(raiz), "utf8"));
  } catch {
    // missing or truncated: nobody measured yet
  }
  const medidos = {};
  for (const [id, m] of Object.entries(bruto && typeof bruto === "object" && !Array.isArray(bruto) ? bruto : {})) {
    if (!/^[a-z0-9-]{1,40}$/.test(id) || !m || typeof m !== "object" || !ESTADOS.includes(m.estado) || !Number.isFinite(m.quando)) continue;
    const s = m.saldo;
    const saldo = s && MOEDAS.includes(s.moeda) && typeof s.valor === "number" && Number.isFinite(s.valor) && s.valor >= 0 ? { valor: s.valor, moeda: s.moeda } : null;
    medidos[id] = { estado: m.estado, quando: m.quando, saldo };
  }
  return medidos;
}

function vencido(id, anterior, agora) {
  if (!anterior || anterior.estado === "sem-chave") return true;
  const idade = agora - anterior.quando;
  if (idade < 0) return true;
  if (anterior.estado !== "ok") return idade >= FALHA_MS;
  if (id !== "opencode-go") return idade >= SALDO_MS;
  // A call that spends a token: one per day, on the first run after 6 am São Paulo.
  return idade >= DIA_MS || (diaDe(anterior.quando) !== diaDe(agora) && horaDe(agora) >= HORA_DA_CHAMADA);
}

// Measures what is due and writes. Never throws and never returns or logs the key value.
export async function medirProvedores({ raiz, ambiente = process.env, buscar = fetch, agora = Date.now(), forcar = false }) {
  const medidos = lerProvedores(raiz);
  for (const { id, modelo } of provedoresDaConfig(raiz)) {
    const conhecido = Object.hasOwn(CONHECIDOS, id) ? CONHECIDOS[id] : null;
    if (!conhecido) continue;
    const chave = ambiente[conhecido.variavel];
    if (typeof chave !== "string" || !chave.trim()) {
      medidos[id] = { estado: "sem-chave", quando: agora, saldo: null };
      continue;
    }
    if (!forcar && !vencido(id, medidos[id], agora)) continue;
    let r;
    try {
      r = await conhecido.medir({ chave: chave.trim(), modelo, buscar, tempoMs: conhecido.tempoMs });
    } catch {
      r = { estado: "sem-resposta", saldo: null };
    }
    medidos[id] = { estado: r.estado, quando: agora, saldo: r.saldo };
  }
  try { gravarAtomico(arquivoDeEstado(raiz), JSON.stringify(medidos)); } catch { /* no state folder: it stays only in the return value */ }
  return medidos;
}

const MOTIVOS = {
  "sem-saldo": "sem saldo ou cota esgotada",
  "chave-recusada": "chave recusada",
  erro: "conferência com erro",
  "sem-resposta": "sem resposta",
  "sem-chave": "chave ausente",
};
const dinheiro = (valor, moeda) => `${moeda === "USD" ? "US$" : "CN¥"} ${valor.toFixed(2)}`;

// What the dashboard shows for each provider, with fixed text only:
//   { id, papel, modelo, estado, falha, saldo, motivo, quando, piso, abaixoDoPiso }
// `estado` is ok, falha, sem-chave or sem-medicao, and `falha` says which one. `saldo` is
// { valor, moeda } or null with `motivo`; `quando` is the measurement time or null.
export function situacaoDosProvedores(raiz) {
  const medidos = lerProvedores(raiz);
  let pisos;
  try { pisos = lerTetos(raiz).pisoSaldo; } catch { pisos = validarTetos({}).pisoSaldo; }
  return provedoresDaConfig(raiz).map(({ id, papel, ref }) => {
    const m = Object.hasOwn(medidos, id) ? medidos[id] : null;
    const base = { id, papel, modelo: ref };
    if (!Object.hasOwn(CONHECIDOS, id)) return { ...base, estado: "sem-medicao", falha: null, saldo: null, motivo: "provedor sem conferência", quando: null, piso: null, abaixoDoPiso: false };
    if (!m) return { ...base, estado: "sem-medicao", falha: null, saldo: null, motivo: "ainda não medido", quando: null, piso: null, abaixoDoPiso: false };
    const piso = m.saldo ? pisos[m.saldo.moeda] : null;
    return {
      ...base,
      estado: m.estado === "ok" ? "ok" : m.estado === "sem-chave" ? "sem-chave" : "falha",
      falha: m.estado === "ok" || m.estado === "sem-chave" ? null : MOTIVOS[m.estado],
      saldo: m.saldo,
      motivo: m.saldo ? null : m.estado === "ok" ? SEM_SALDO : MOTIVOS[m.estado],
      quando: new Date(m.quando).toISOString(),
      piso,
      abaixoDoPiso: m.saldo !== null && m.saldo.valor < piso,
    };
  });
}

// Problems in the watchdog format ({ chave, detalhe }), read from the file. A missing key does not
// go in: ops/agent/gateway.sh already warns on startup, and it would be an email a day forever.
export function problemasDoProvedor(raiz) {
  try {
    return situacaoDosProvedores(raiz).flatMap((p) => {
      const quem = `provedor ${p.id} (${p.papel})`;
      if (p.estado === "falha") return [{ chave: `provedor:${p.id}`, detalhe: `${quem}: ${p.falha}` }];
      if (p.abaixoDoPiso) return [{ chave: `provedor:${p.id}:piso`, detalhe: `${quem}: saldo em ${dinheiro(p.saldo.valor, p.saldo.moeda)}, abaixo do piso de ${dinheiro(p.piso, p.saldo.moeda)}` }];
      return [];
    });
  } catch {
    return [];
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const i = process.argv.indexOf("--raiz");
  const raiz = resolve(i > 0 && process.argv[i + 1] ? process.argv[i + 1] : raizDoWorkspace());
  await medirProvedores({ raiz, forcar: process.argv.includes("--forcar") });
  console.log(JSON.stringify(situacaoDosProvedores(raiz), null, 2));
  const problemas = problemasDoProvedor(raiz);
  for (const p of problemas) console.error(`ALERTA provedor: ${p.detalhe}`);
  process.exit(problemas.length ? 2 : 0);
}
