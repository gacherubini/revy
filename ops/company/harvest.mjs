#!/usr/bin/env node
// The weekly harvest: builds, for the owner, the numbered list of what is worth improving.
// Sources: pending proposals of the queue (the nightly reflection ones among them; "1, 3" approves), errors
// repeated in the week (estado/erros-YYYY-MM.log), usage signals of the week (ops/company/signals.mjs) and lint
// error findings. ops/company/learning.mjs delivers. Never shows the `frase` of the error
// log or the signal texts: only origin, type, counts and dates.
// An error that became a correction leaves the list: estado/colheita-estado.json keeps the resolved
// keys and the date; the group only comes back with a new occurrence after it.
//
// Usage:
//   node ops/company/harvest.mjs [--json]
//   node ops/company/harvest.mjs resolver <number|key>   [--raiz <dir>]
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve as caminho } from "node:path";
import { pathToFileURL } from "node:url";
import { umaLinha } from "../routines/event.mjs";
import { gravarAtomico } from "../common/util.mjs";
import { lerErros } from "../common/errors.mjs";
import { lint as lintar } from "../skills/lint.mjs";
import { arquivoColheitaEstado } from "../common/paths.mjs";
import { raizDoWorkspace } from "../common/roots.mjs";
import { tx, txFrase } from "../common/text.mjs";
import { noFuso } from "../common/timezone.mjs";

const JANELA_MS = 7 * 24 * 60 * 60 * 1000;
const MIN_REPETIDO = 2;
const MAX_LINT = 5;
const VAZIO = "Colheita: nada novo esta semana.";

const FORMATO = noFuso("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" });
const diaDe = (ms) => FORMATO.format(new Date(ms));
const arquivoEstado = (raiz) => arquivoColheitaEstado(raiz);

// { resolvidos: { key: ISO } }. A missing, broken or differently shaped file counts as empty.
export function lerEstado(raiz) {
  const resolvidos = {};
  try {
    const e = JSON.parse(readFileSync(arquivoEstado(raiz), "utf8"));
    if (e && typeof e.resolvidos === "object" && e.resolvidos && !Array.isArray(e.resolvidos)) {
      for (const [k, v] of Object.entries(e.resolvidos)) if (typeof v === "string" && Number.isFinite(Date.parse(v))) resolvidos[k] = v;
    }
  } catch {
    // missing or broken: start empty
  }
  return { resolvidos };
}

function errosDaJanela(raiz, agora) {
  const meses = new Set([diaDe(agora).slice(0, 7), diaDe(agora - JANELA_MS).slice(0, 7)]);
  return [...meses].flatMap((mes) => lerErros(raiz, { mes }))
    .filter((e) => { const t = Date.parse(e.quando); return t > agora - JANELA_MS && t <= agora; });
}

// Candidates: repeated errors first (more times first), then lint findings.
// `lint` can be swapped in tests.
// The last complete result of the behavior gate goes into the harvest as a
// skill failure; it does not block proposals nor depend on the weekly run having
// just finished.
function falhasDeSkills(raiz) {
  try {
    const pasta = join(raiz, "estado", "evals-resultados");
    const arquivos = readdirSync(pasta).filter((n) => /^skills-\d{4}-\d{2}-\d{2}\.json$/.test(n)).sort();
    const ultimo = arquivos.at(-1);
    if (!ultimo) return [];
    const r = JSON.parse(readFileSync(join(pasta, ultimo), "utf8"));
    return (Array.isArray(r?.skills) ? r.skills : [])
      .filter((s) => s.estado === "falhou")
      .slice(0, 5)
      .map((s) => ({
        chave: `skill:${s.nome}:${ultimo}`, fonte: "skill", nome: s.nome,
        casos: (Array.isArray(s.itens) ? s.itens : []).filter((i) => i.estado === "falhou").map((i) => i.caso).slice(0, 3),
        arquivo: `estado/evals-resultados/${ultimo}`,
      }));
  } catch {
    return [];
  }
}

export function colher(raiz, { agora = Date.now(), lint = lintar } = {}) {
  const { resolvidos } = lerEstado(raiz);
  const grupos = new Map();
  for (const e of errosDaJanela(raiz, agora)) {
    const chave = `erro:${e.origem}:${e.tipo}`;
    if (resolvidos[chave] && Date.parse(e.quando) <= Date.parse(resolvidos[chave])) continue;
    if (!grupos.has(chave)) grupos.set(chave, { chave, origem: e.origem, tipo: e.tipo, quandos: [], pessoas: new Set() });
    const g = grupos.get(chave);
    g.quandos.push(Date.parse(e.quando));
    if (e.pessoa) g.pessoas.add(e.pessoa);
  }
  const erros = [...grupos.values()].filter((g) => g.quandos.length >= MIN_REPETIDO)
    .map((g) => ({
      chave: g.chave, fonte: "erro", origem: g.origem, tipo: g.tipo, vezes: g.quandos.length, pessoas: g.pessoas.size,
      primeiro: diaDe(Math.min(...g.quandos)), ultimo: diaDe(Math.max(...g.quandos)),
    }))
    .sort((a, b) => b.vezes - a.vezes || a.chave.localeCompare(b.chave));

  let achados = [];
  try {
    achados = lint(raiz).categorias.filter((c) => c.nivel === "erro")
      .flatMap((c) => c.achados.map((a) => ({ regra: c.id, arquivo: a.arquivo, linha: a.linha, mensagem: a.mensagem })));
  } catch {
    // a broken lint does not bring down the harvest
  }
  const lints = achados.slice(0, MAX_LINT).map((a) => ({ chave: `lint:${a.arquivo ?? "-"}:${a.regra}`, fonte: "lint", ...a }));
  const skills = falhasDeSkills(raiz);
  return { candidatos: [...erros, ...skills, ...lints], omitidosLint: Math.max(0, achados.length - MAX_LINT) };
}

// With the parentheses: a loose word in language-en.mjs would also swap data equal to it in API responses (tipo: "linha").
const ROTULO_PROPOSTA = { confirmacao: "(ainda vale?)", linha: "(linha)", skill: "(skill nova)", cron: "(rotina)", edicao: "(edição)", arquivo: "(anexo)" };
const NOME_SINAL = { recusa_sim: ["recusa de \"sim\"", "recusas de \"sim\""], recusa_fila: ["recusa na fila", "recusas na fila"], falha: ["falha registrada", "falhas registradas"], cortado: ["turno cortado", "turnos cortados"], reformulada: ["pergunta refeita", "perguntas refeitas"], reflexao: ["reflexão noturna", "reflexões noturnas"] };

// The harvest with what lives in the database: pending proposals first (they are the ones "1, 3" approves), then
// the rest of `colher`, and the week's signals counted by type. `sinais` and `pendentes` come from the caller.
export async function colherTudo(raiz, { agora = Date.now(), sinais, pendentes, lint } = {}) {
  const base = colher(raiz, { agora, lint });
  const propostas = (pendentes ? await pendentes() : []).map((p) => ({ chave: `proposta:${p.id}`, fonte: p.tipo === "cron" && p.gatilho ? "rotina-evento" : "proposta", id: p.id, pessoa: p.pessoa, tipo: p.tipo ?? "linha", alvo: p.tipo === "skill" ? p.nome : p.tipo === "cron" ? umaLinha(p.nome ?? p.pedido ?? "", 80) : p.caminho ?? "", ...(p.tipo === "confirmacao" ? { linha: p.linha } : {}) }));
  const lidos = sinais ? await sinais.desde(agora - JANELA_MS, agora) : [];
  const porTipo = new Map();
  for (const s of lidos) porTipo.set(s.tipo, (porTipo.get(s.tipo) ?? 0) + 1);
  const resumo = [...porTipo].map(([tipo, vezes]) => ({ chave: `sinal:${tipo}`, fonte: "sinal", tipo, vezes }));
  const erros = base.candidatos.filter((c) => c.fonte === "erro"), skills = base.candidatos.filter((c) => c.fonte === "skill"), lints = base.candidatos.filter((c) => c.fonte === "lint");
  return { candidatos: [...propostas, ...erros, ...skills, ...resumo, ...lints], omitidosLint: base.omitidosLint };
}

const plural = (n, um, varios) => `${n} ${tx(n === 1 ? um : varios)}`;

export function formatar({ candidatos, omitidosLint = 0 }) {
  if (!candidatos.length) return tx(VAZIO);
  const linhas = candidatos.map((c, i) => {
    if (c.fonte === "proposta" && c.tipo === "confirmacao") return `${i + 1}. ${tx("Ainda vale?")} (${c.alvo}) ${String(c.linha ?? "").replace(/^- /, "").slice(0, 160)}`;
    if (c.fonte === "rotina-evento") return `${i + 1}. ${tx`Rotina por evento de @${c.pessoa} esperando no painel: ${c.alvo}`}`;
    if (c.fonte === "proposta") return `${i + 1}. ${tx`Proposta de @${c.pessoa} ${tx(ROTULO_PROPOSTA[c.tipo] ?? `(${c.tipo})`)}: ${c.alvo}`}`;
    if (c.fonte === "sinal") { const [um, varios] = NOME_SINAL[c.tipo] ?? [c.tipo, c.tipo]; return `${i + 1}. ${tx`Na semana: ${plural(c.vezes, um, varios)}`}`; }
    if (c.fonte === "skill") {
      const casos = Array.isArray(c.casos) && c.casos.length;
      return `${i + 1}. ${casos ? tx`Skill ${c.nome}: caso(s) ${c.casos.join(", ")} falharam (${c.arquivo})` : tx`Skill ${c.nome}: falhou (${c.arquivo})`}`;
    }
    if (c.fonte === "erro") {
      const onde = `${c.origem}/${c.tipo}`, pessoas = c.pessoas === 1 ? tx("1 pessoa") : tx`${c.pessoas} pessoas`;
      return `${i + 1}. ${c.primeiro === c.ultimo ? tx`Erro repetido: ${onde}, ${c.vezes} vezes, ${pessoas}, ${c.primeiro}` : tx`Erro repetido: ${onde}, ${c.vezes} vezes, ${pessoas}, ${c.primeiro} a ${c.ultimo}`}`;
    }
    const onde = c.arquivo ? `${c.arquivo}${c.linha ? `:${c.linha}` : ""}: ` : "";
    return `${i + 1}. Lint: ${onde}${txFrase(c.mensagem)}`;
  });
  if (omitidosLint) linhas.push(omitidosLint === 1 ? tx("(mais 1 achado do lint ficou de fora)") : tx`(mais ${omitidosLint} achados do lint ficaram de fora)`);
  return [tx("Colheita da semana:"), ...linhas].join("\n");
}

// Marks an error group as resolved now. Lint disappears by itself when fixed.
export function resolver(raiz, chave, { agora = Date.now() } = {}) {
  if (typeof chave !== "string" || !chave.startsWith("erro:")) throw new Error("só erros repetidos se resolvem; achados do lint somem quando corrigidos");
  const estado = lerEstado(raiz);
  estado.resolvidos[chave] = new Date(agora).toISOString();
  gravarAtomico(arquivoEstado(raiz), JSON.stringify(estado, null, 2) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(caminho(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const i = args.indexOf("--raiz");
  const raiz = caminho(i < 0 ? raizDoWorkspace() : args.splice(i, 2)[1] ?? ".");
  const uso = () => { console.error("uso: harvest.mjs [--json] | resolver <numero|chave>  [--raiz <dir>]"); process.exit(1); };
  const [comando, alvo] = args;
  if (args.length === 0 || (args.length === 1 && comando === "--json")) {
    const r = colher(raiz);
    console.log(comando === "--json" ? JSON.stringify(r, null, 2) : formatar(r));
  } else if (comando === "resolver" && alvo !== undefined && args.length === 2) {
    const { candidatos } = colher(raiz);
    const chave = /^\d+$/.test(alvo) ? candidatos[Number(alvo) - 1]?.chave : alvo;
    if (!chave) { console.error(`não há candidato ${alvo}`); process.exit(1); }
    try { resolver(raiz, chave); } catch (err) { console.error(err.message); process.exit(1); }
    console.log(`resolvido: ${chave}`);
  } else {
    uso();
  }
}
