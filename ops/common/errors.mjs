#!/usr/bin/env node
// The agent's error log: one file per month, estado/erros-YYYY-MM.log, one
// JSON line per error. It stays out of git (*.log) and out of the agents' reach
// (ops/ is not in the list of what ops/company/brain.mjs lets be read). It does not keep reply
// text or integration data: controlled sentences at the production sources.
// Imports only node:* and git-sync.mjs: brain, pessoa and crons are the ones that import this.
//
// Uso:
//   node ops/common/errors.mjs listar [--mes AAAA-MM] [--pessoa <slug>] [--origem <origem>]
//   node ops/common/errors.mjs resumo [--mes AAAA-MM]      [--raiz <dir>]
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { acharSegredos } from "../company/git-sync.mjs";
import { arquivoErros } from "./paths.mjs";
import { raizDoWorkspace } from "./roots.mjs";
import { noFuso } from "./timezone.mjs";

const ORIGENS = ["tool", "cron", "timer", "agente", "mcps"];
const SLUG = /^[a-z][a-z0-9-]*$/;
// The same control characters that ops/company/brain.mjs rejects: C0, C1, line and text direction separators.
const CONTROLE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;
const MAX_TIPO = 40;
const MAX_FRASE = 200;
const OMITIDA = "(omitida: parecia conter segredo)";

const FORMATO = noFuso("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" });
// "YYYY-MM-DD" of the instant, on the São Paulo day.
export const diaDe = (ms) => FORMATO.format(new Date(ms));
const mesDe = (ms) => diaDe(ms).slice(0, 7);

export function limparFrase(frase) {
  const unica = String(frase ?? "").replace(/\r\n|[\r\n]/g, " ").replace(CONTROLE, "").replace(/\s+/g, " ").trim();
  return acharSegredos(unica).length ? OMITIDA : unica.slice(0, MAX_FRASE);
}

function limparTipo(tipo) {
  const t = String(tipo ?? "").toLowerCase().replace(/[^a-z0-9_.-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, MAX_TIPO);
  return t || "outro";
}

export function lerErros(raiz, { mes = mesDe(Date.now()), pessoa, origem } = {}) {
  const arquivo = arquivoErros(raiz, mes);
  let texto;
  try { texto = readFileSync(arquivo, "utf8"); }
  catch (err) { if (err.code === "ENOENT") return []; throw err; }
  const erros = [];
  for (const l of texto.split("\n")) {
    try {
      const e = JSON.parse(l);
      if (e && !Array.isArray(e) && typeof e.quando === "string" && Number.isFinite(Date.parse(e.quando))
        && (e.pessoa === null || typeof e.pessoa === "string" && SLUG.test(e.pessoa))
        && ORIGENS.includes(e.origem) && typeof e.tipo === "string" && /^[a-z0-9_.-]{1,40}$/.test(e.tipo)
        && typeof e.frase === "string") erros.push(e);
    } catch {
      // truncated or hand-edited line: ignored
    }
  }
  return erros.filter((e) => (pessoa === undefined || e.pessoa === pessoa) && (origem === undefined || e.origem === origem));
}

const mesmoDia = (e, agora) => typeof e.quando === "string" && diaDe(Date.parse(e.quando)) === diaDe(agora);

// How many errors of this person, origin and type have already been logged on the day of `agora`.
export function contarDoDia(raiz, { pessoa, origem, tipo, agora = Date.now() }) {
  return lerErros(raiz, { mes: mesDe(agora), pessoa, origem }).filter((e) => e.tipo === tipo && mesmoDia(e, agora)).length;
}

// Returns true if it wrote. An invalid argument throws; a disk failure does not: logging an error does not bring down the caller.
export function registrarErro(raiz, { pessoa = null, origem, tipo, frase, agora = Date.now(), unico = false }) {
  if (!ORIGENS.includes(origem)) throw new Error(`origem inválida: use ${ORIGENS.join(", ")}`);
  if (pessoa !== null && !(typeof pessoa === "string" && SLUG.test(pessoa))) throw new Error("pessoa inválida");
  const linha = { quando: new Date(agora).toISOString(), pessoa, origem, tipo: limparTipo(tipo), frase: limparFrase(frase) };
  try {
    if (unico && lerErros(raiz, { mes: mesDe(agora), pessoa: linha.pessoa, origem }).some((e) => e.tipo === linha.tipo && e.frase === linha.frase && mesmoDia(e, agora))) return false;
    const arquivo = arquivoErros(raiz, mesDe(agora));
    mkdirSync(dirname(arquivo), { recursive: true });
    appendFileSync(arquivo, JSON.stringify(linha) + "\n");
    return true;
  } catch {
    return false;
  }
}

function contar(lista) {
  const c = {};
  for (const x of lista) Object.defineProperty(c, x, { value: (Object.hasOwn(c, x) ? c[x] : 0) + 1, enumerable: true, configurable: true });
  return c;
}

export function resumir(erros) {
  const frases = Object.entries(contar(erros.map((e) => e.frase))).filter(([, n]) => n > 1);
  return {
    total: erros.length,
    porOrigem: contar(erros.map((e) => e.origem)),
    porTipo: contar(erros.map((e) => e.tipo)),
    porPessoa: contar(erros.map((e) => e.pessoa ?? "(ninguém)")),
    repetidos: frases.sort((a, b) => b[1] - a[1]).slice(0, 10).map(([frase, vezes]) => ({ frase, vezes })),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const opcao = (nome) => {
    const i = args.indexOf(nome);
    if (i < 0) return undefined;
    return args.splice(i, 2)[1];
  };
  const raiz = resolve(opcao("--raiz") ?? raizDoWorkspace());
  const filtros = { mes: opcao("--mes"), pessoa: opcao("--pessoa"), origem: opcao("--origem") };
  for (const k of Object.keys(filtros)) if (filtros[k] === undefined) delete filtros[k];
  const [comando] = args;
  if (comando === "listar") {
    // The line goes to the terminal: the sentence was cleaned when written, but the file may have been edited.
    for (const e of lerErros(raiz, filtros)) console.log([e.quando, e.pessoa ?? "-", e.origem, e.tipo, e.frase].map((c) => String(c).replace(CONTROLE, "?")).join("\t"));
  } else if (comando === "resumo") {
    console.log(JSON.stringify(resumir(lerErros(raiz, { mes: filtros.mes })), null, 2));
  } else {
    console.error("uso: errors.mjs listar [--mes AAAA-MM] [--pessoa <slug>] [--origem <origem>] | resumo [--mes AAAA-MM]  [--raiz <dir>]");
    process.exit(1);
  }
}
