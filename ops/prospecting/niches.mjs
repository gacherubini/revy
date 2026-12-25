// Agent niches and lists. The niche is data (regex, searches, excerpts), never code; the server validates and limits on save.
// Every function first receives any `{ consultar }`. A draft (proposed by the agent) does not count until the pending item is approved.
import { erro, ehObjeto as objeto } from "../common/util.mjs";
import { moldeDe } from "./screenshot.mjs";

const SLUG = /^[a-z][a-z0-9-]{1,39}$/;
const ESTADOS = ["rascunho", "ativo", "pausado"];
const ALVOS = ["sem-site", "site-fraco"];
const TRECHOS = ["publico", "busca", "concorrente", "pedidoQueSePerde"];
const CAMPOS = ["slug", "nome", "canal", "buscas", "cidades", "profundidade", "entra", "corta", "alvo", "notaMin", "avaliacoesMin", "exigeCelular", "preco", "trechos", "link", "molde", "previa"];

export const LISTAS_PADRAO = Object.freeze({ franquias: [], regiao: [], cidades: [], ignorar: [], persona: null });

const texto = (v, max) => typeof v === "string" && v.length <= max;

// Scans the expression (well written) skipping what is escaped or in brackets, and returns what to refuse in it, if anything.
// A repeated group (`*`, `+`, `{`) with repetition or choice inside, at any depth, can take hours on a long
// name. And many signs in sequence (`a?a?a?…`, `(a|)(a|)…`) freeze V8 already on compile, when no time limit
// interrupts: hence the cap of signs, which also counts choice within parentheses.
const MAX_SINAIS = 10;
const MAX_VEZES = 50;
const REPETE = /[*+?]|\{\d+(?:,\d*)?\}/y;
const ABRE = /\((?:\?(?:<[=!]|<[^>]*>|[=!]|[a-z-]*:))?/y;
function pesadaDemais(r) {
  const aqui = (re, i) => { re.lastIndex = i; return re.exec(r)?.[0]; };
  const grupos = [false]; // per open level: already has repetition or choice inside?
  let sinais = 0;
  let fechou = null; // the group that just closed, to see whether what comes next repeats it
  for (let i = 0; i < r.length; i++) {
    const grupo = fechou;
    fechou = null;
    const repete = aqui(REPETE, i);
    if (repete) {
      if (grupo && repete !== "?") return { problema: "um trecho entre parênteses que se repete e já tem repetição ou escolha (|) dentro", saida: "Tire o sinal (* + ou {}) de depois do parêntese, ou escreva cada palavra numa linha." };
      if (repete.match(/\d+/g)?.some((n) => Number(n) > MAX_VEZES)) return { problema: `uma repetição acima de ${MAX_VEZES}`, saida: "Use um número menor, ou divida em duas expressões, uma em cada linha." };
      grupos[grupos.length - 1] = true;
      sinais++;
      i += repete.length - 1;
      if (r[i + 1] === "?") i++; // the lazy `?` is part of the sign
    } else if (r[i] === "\\") i++;
    else if (r[i] === "[") { while (r[++i] !== "]") if (r[i] === "\\") i++; }
    else if (r[i] === "(") { i += aqui(ABRE, i).length - 1; grupos.push(false); }
    else if (r[i] === ")") { fechou = grupos.pop(); if (fechou) grupos[grupos.length - 1] = true; }
    else if (r[i] === "|") { grupos[grupos.length - 1] = true; if (grupos.length > 1) sinais++; }
    if (sinais > MAX_SINAIS) return { problema: `sinais demais (mais de ${MAX_SINAIS} entre * + ? {} e | dentro de parênteses)`, saida: "Divida em duas expressões, uma em cada linha." };
  }
  return null;
}

function regexes(campo, lista) {
  if (!Array.isArray(lista) || lista.length > 20) throw erro(400, `O campo ${campo} deve ser uma lista de até 20 expressões.`);
  for (const r of lista) {
    if (!texto(r, 200) || r === "") throw erro(400, `O campo ${campo} tem uma expressão vazia ou com mais de 200 caracteres.`);
    try { new RegExp(r, "i"); } catch { throw erro(400, `O campo ${campo} tem uma expressão escrita errado: ${r.slice(0, 40)}`); }
    const recusa = pesadaDemais(r);
    if (recusa) throw erro(400, `O campo ${campo} tem ${recusa.problema}: ${r.slice(0, 40)} ${recusa.saida}`);
  }
  return [...lista];
}

function cidades(campo, lista) {
  const ok = Array.isArray(lista) && lista.length <= 30 && lista.every((c) => objeto(c) && texto(c.nome, 60) && c.nome !== ""
    && Number.isFinite(c.lat) && c.lat >= -90 && c.lat <= 90 && Number.isFinite(c.lon) && c.lon >= -180 && c.lon <= 180
    && Object.keys(c).every((k) => ["nome", "lat", "lon"].includes(k)));
  if (!ok) throw erro(400, `O campo ${campo} deve ter até 30 cidades com nome, latitude (-90 a 90) e longitude (-180 a 180).`);
  return lista.map(({ nome, lat, lon }) => ({ nome, lat, lon }));
}

const NOME_DO_MOLDE = /^[a-z0-9-]{1,40}$/;

// `raiz` (when it comes) checks that the mold folder exists and is trustworthy (moldeDe); without it only the name format.
export function validarNicho(dados, { raiz } = {}) {
  if (!objeto(dados)) throw erro(400, "O nicho deve ser um objeto.");
  for (const k of Object.keys(dados)) if (!CAMPOS.includes(k)) throw erro(400, `O nicho tem um campo desconhecido: ${k}.`);
  if (typeof dados.slug !== "string" || !SLUG.test(dados.slug)) throw erro(400, "O campo slug deve ter de 2 a 40 letras minúsculas, números ou hífen, começando por letra.");
  if (!texto(dados.nome, 60) || dados.nome.trim() === "") throw erro(400, "O campo nome deve ter de 1 a 60 caracteres.");
  if (!["whatsapp", "instagram"].includes(dados.canal)) throw erro(400, "O campo canal deve ser whatsapp ou instagram.");
  const b = dados.buscas;
  if (!Array.isArray(b) || b.length < 1 || b.length > 10 || !b.every((x) => texto(x, 100) && x.trim() !== "" && !/[\r\n]/.test(x))) {
    throw erro(400, "O campo buscas deve ter de 1 a 10 textos de até 100 caracteres, sem quebra de linha.");
  }
  const n = { slug: dados.slug, nome: dados.nome, canal: dados.canal, buscas: [...b], cidades: cidades("cidades", dados.cidades ?? []) };
  const entra = regexes("entra", dados.entra ?? []);
  if (entra.length === 0) throw erro(400, "O campo entra precisa de ao menos uma expressão.");
  n.entra = entra;
  n.corta = regexes("corta", dados.corta ?? []);
  if (dados.profundidade !== undefined) {
    if (!Number.isInteger(dados.profundidade) || dados.profundidade < 1 || dados.profundidade > 20) throw erro(400, "O campo profundidade deve ser um inteiro de 1 a 20.");
    n.profundidade = dados.profundidade;
  }
  if (dados.alvo !== undefined) {
    if (!Array.isArray(dados.alvo) || !dados.alvo.every((a) => ALVOS.includes(a))) throw erro(400, "O campo alvo deve listar sem-site e/ou site-fraco.");
    n.alvo = [...dados.alvo];
  }
  for (const [k, max] of [["notaMin", 5], ["avaliacoesMin", 100000]]) {
    if (dados[k] === undefined) continue;
    if (typeof dados[k] !== "number" || !Number.isFinite(dados[k]) || dados[k] < 0 || dados[k] > max) throw erro(400, `O campo ${k} deve ser um número de 0 a ${max}.`);
    n[k] = dados[k];
  }
  if (dados.exigeCelular !== undefined) {
    if (typeof dados.exigeCelular !== "boolean") throw erro(400, "O campo exigeCelular deve ser ligado ou desligado.");
    n.exigeCelular = dados.exigeCelular;
  }
  if (dados.preco !== undefined) {
    if (!Array.isArray(dados.preco) || dados.preco.length < 1 || dados.preco.length > 8 || !dados.preco.every((p) => Number.isInteger(p) && p > 0)) throw erro(400, "O campo preco deve ter de 1 a 8 valores inteiros positivos.");
    n.preco = [...dados.preco];
  }
  if (dados.trechos !== undefined) {
    const t = dados.trechos;
    if (!objeto(t) || !Object.keys(t).every((k) => TRECHOS.includes(k)) || !TRECHOS.every((k) => texto(t[k], 300))) throw erro(400, "O campo trechos deve ter publico, busca, concorrente e pedidoQueSePerde, de até 300 caracteres cada.");
    n.trechos = Object.fromEntries(TRECHOS.map((k) => [k, t[k]]));
  }
  const link = dados.link ?? null;
  if (link !== null && !(texto(link, 200) && /^https:\/\/\S+$/.test(link))) throw erro(400, "O campo link deve começar com https:// e ter até 200 caracteres, ou ficar vazio.");
  n.link = link;
  const molde = dados.molde ?? null;
  if (molde !== null) {
    if (typeof molde !== "string" || !NOME_DO_MOLDE.test(molde)) throw erro(400, "O molde deve ser o nome de um dos moldes disponíveis.");
    if (raiz) { try { moldeDe(raiz, molde); } catch { throw erro(400, "Esse molde não existe."); } }
  }
  n.molde = molde;
  const previa = dados.previa ?? "nada";
  if (!["nada", "print"].includes(previa)) throw erro(400, "O campo previa deve ser nada ou print.");
  if (previa === "print" && molde === null) throw erro(400, "Escolha um molde para a prévia.");
  n.previa = previa;
  return n;
}

export function compilar(nicho) {
  const r = (l) => (l ?? []).map((x) => new RegExp(x, "i"));
  return { entra: r(nicho.entra), corta: r(nicho.corta) };
}

const gravado = (l) => !l ? null : { ...l.dados, id: Number(l.id), agente: l.agente, slug: l.slug, nome: l.nome, estado: l.estado, versao: l.versao, atualizado: l.atualizado.toISOString() };

// Upsert by (agent, slug), version +1. A draft never demotes a niche already in force (409).
export async function salvarNicho(banco, { agente, nicho, estado = "rascunho", raiz }) {
  if (!ESTADOS.includes(estado)) throw erro(400, "O estado do nicho deve ser rascunho, ativo ou pausado.");
  const n = validarNicho(nicho, { raiz });
  const { rows } = await banco.consultar(
    `insert into prospeccao_nichos (agente, slug, nome, estado, dados) values ($1, $2, $3, $4, $5)
     on conflict (agente, slug) do update set nome = excluded.nome, estado = excluded.estado, dados = excluded.dados,
       versao = prospeccao_nichos.versao + 1, atualizado = now()
     where excluded.estado <> 'rascunho' or prospeccao_nichos.estado = 'rascunho'
     returning id, versao`,
    [agente, n.slug, n.nome, estado, JSON.stringify(n)],
  );
  if (!rows[0]) throw erro(409, "Esse nicho já vale; um rascunho não o substitui.");
  return { id: Number(rows[0].id), versao: rows[0].versao };
}

export async function listarNichos(banco, agente, { estados } = {}) {
  const { rows } = await banco.consultar(
    "select * from prospeccao_nichos where agente = $1 and ($2::text[] is null or estado = any($2)) order by ordem, id",
    [agente, estados ?? null],
  );
  return rows.map(gravado);
}

/** The slugs of niches that are not active (paused or draft): their leads get no new cold send. */
export async function nichosParados(banco, agente) {
  const { rows } = await banco.consultar("select slug from prospeccao_nichos where agente = $1 and estado <> 'ativo'", [agente]);
  return new Set(rows.map((r) => r.slug));
}

// `travar`: inside a transaction, whoever else wants to write this niche waits.
export async function lerNicho(banco, agente, slug, { travar = false } = {}) {
  const { rows } = await banco.consultar(`select * from prospeccao_nichos where agente = $1 and slug = $2${travar ? " for update" : ""}`, [agente, slug]);
  return gravado(rows[0]);
}

// Only deletes what is still a draft. Returns whether it deleted.
// With `versao`, only deletes if the draft is still that version (the owner may have edited after the request).
export async function apagarRascunho(banco, agente, slug, versao) {
  const { rowCount } = versao === undefined
    ? await banco.consultar("delete from prospeccao_nichos where agente = $1 and slug = $2 and estado = 'rascunho'", [agente, slug])
    : await banco.consultar("delete from prospeccao_nichos where agente = $1 and slug = $2 and estado = 'rascunho' and versao = $3", [agente, slug, versao]);
  return rowCount > 0;
}

export function validarListas(v) {
  if (!objeto(v)) throw erro(400, "As listas do agente devem ser um objeto.");
  for (const k of Object.keys(v)) if (!Object.hasOwn(LISTAS_PADRAO, k)) throw erro(400, `As listas do agente têm uma chave desconhecida: ${k}.`);
  const saida = { ...LISTAS_PADRAO, franquias: [], regiao: [], cidades: [], ignorar: [] };
  for (const k of ["franquias", "regiao", "ignorar"]) {
    if (v[k] === undefined) continue;
    if (!Array.isArray(v[k]) || v[k].length > 500 || !v[k].every((x) => texto(x, 100) && x.trim() !== "")) throw erro(400, `A lista ${k} deve ter até 500 textos de até 100 caracteres.`);
    saida[k] = [...v[k]];
  }
  if (v.cidades !== undefined) saida.cidades = cidades("cidades", v.cidades);
  if (v.persona !== undefined && v.persona !== null) {
    if (!texto(v.persona, 2000)) throw erro(400, "O campo persona deve ter até 2000 caracteres.");
    saida.persona = v.persona;
  }
  return saida;
}

export async function lerListas(banco, agente) {
  const { rows } = await banco.consultar("select listas from prospeccao_agentes where agente = $1", [agente]);
  return validarListas(rows[0]?.listas ?? {});
}

// One write at a time in the agent's Settings: locks its row, born here if it does not exist yet. Only in a transaction.
export async function travarAgente(tx, agente) {
  await tx.consultar("insert into prospeccao_agentes (agente) values ($1) on conflict do nothing", [agente]);
  await tx.consultar("select 1 from prospeccao_agentes where agente = $1 for update", [agente]);
}

export async function salvarListas(banco, agente, listas) {
  const l = validarListas(listas);
  await banco.consultar(
    `insert into prospeccao_agentes (agente, listas) values ($1, $2)
     on conflict (agente) do update set listas = excluded.listas, atualizado = now()`,
    [agente, JSON.stringify(l)],
  );
  return l;
}
