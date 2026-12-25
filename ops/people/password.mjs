#!/usr/bin/env node
// Dashboard password per person (Projects/2026-10-18-spec-contas-por-dono.md, P5). Only the scrypt hash is
// written, in estado/conexoes/senhas.json (0600, outside git); the dashboard checks through here.
//
// Usage:
//   node ops/people/password.mjs definir <person>    asks for the password twice, without echo
//   node ops/people/password.mjs remover <person>
//   node ops/people/password.mjs listar              who has a password (never the hash)
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { gravarAtomico } from "../common/util.mjs";
import { lerPessoas } from "./person.mjs";
import { relConexao, arquivoConexao } from "../common/paths.mjs";
import { raizDoWorkspace } from "../common/roots.mjs";
import { lerEscondido, SAIDA_CANCELADO, SAIDA_SEM_TERMINAL } from "../common/terminal.mjs";

export const ARQUIVO_SENHAS = relConexao("senhas");
export const MIN_SENHA = 10;
// N=2^15 with r=8 spends 32 MB and some 100 ms per check: expensive for guessing, imperceptible on login.
const N = 32768, R = 8, P = 1, TAMANHO = 32, MEMORIA = 64 * 1024 * 1024;

export function hashDaSenha(senha) {
  const sal = randomBytes(16);
  const hash = scryptSync(String(senha).normalize("NFC"), sal, TAMANHO, { N, r: R, p: P, maxmem: MEMORIA });
  return `scrypt$${N}$${R}$${P}$${sal.toString("base64url")}$${hash.toString("base64url")}`;
}

// A record out of format never checks. The comparison is constant time.
export function conferirSenha(senha, registro) {
  const partes = String(registro ?? "").split("$");
  if (partes.length !== 6 || partes[0] !== "scrypt") return false;
  const [n, r, p] = partes.slice(1, 4).map(Number), sal = Buffer.from(partes[4], "base64url"), esperado = Buffer.from(partes[5], "base64url");
  if (![n, r, p].every(Number.isInteger) || n > 1 << 20 || r > 32 || p > 4 || !sal.length || esperado.length !== TAMANHO) return false;
  try {
    return timingSafeEqual(scryptSync(String(senha ?? "").normalize("NFC"), sal, TAMANHO, { N: n, r, p, maxmem: MEMORIA }), esperado);
  } catch { return false; }
}

// { person: record }. Without a file, empty; a broken file throws, so the dashboard does not open without a password.
export function lerSenhas(raiz) {
  const arquivo = arquivoConexao(raiz, "senhas");
  if (!existsSync(arquivo)) return {};
  let dados;
  try { dados = JSON.parse(readFileSync(arquivo, "utf8")); } catch { throw new Error(`${ARQUIVO_SENHAS} corrompido`); }
  if (!dados || typeof dados !== "object" || Array.isArray(dados)) throw new Error(`${ARQUIVO_SENHAS} corrompido`);
  return dados;
}

function gravar(raiz, senhas) {
  const arquivo = arquivoConexao(raiz, "senhas");
  mkdirSync(dirname(arquivo), { recursive: true });
  gravarAtomico(arquivo, JSON.stringify(senhas, null, 2) + "\n");
  try { chmodSync(arquivo, 0o600); } catch { /* Windows: the ops/connections folder is already outside git */ }
}

// Only a profile marked as owner in config/pessoas.json gets into the dashboard (decision P5).
export function definirSenha(raiz, pessoa, senha) {
  if (lerPessoas(raiz)[pessoa]?.dono !== true) throw new Error(`${pessoa} não é dono em config/pessoas.json`);
  if (typeof senha !== "string" || [...senha].length < MIN_SENHA) throw new Error(`a senha precisa de pelo menos ${MIN_SENHA} caracteres`);
  gravar(raiz, { ...lerSenhas(raiz), [pessoa]: hashDaSenha(senha) });
}

export function removerSenha(raiz, pessoa) {
  const senhas = lerSenhas(raiz);
  if (!Object.hasOwn(senhas, pessoa)) throw new Error(`${pessoa} não tem senha`);
  delete senhas[pessoa];
  gravar(raiz, senhas);
}

// The person the password opens, or null. Whoever stopped being owner does not get in, even with a stored password.
export function quemEntra(raiz, usuario, senha) {
  const pessoa = String(usuario ?? "").trim().toLowerCase();
  const senhas = lerSenhas(raiz);
  if (!/^[a-z][a-z0-9-]*$/.test(pessoa) || !Object.hasOwn(senhas, pessoa)) { conferirSenha(senha, hashFalso); return null; }
  if (!conferirSenha(senha, senhas[pessoa])) return null;
  return lerPessoas(raiz)[pessoa]?.dono === true ? pessoa : null;
}
// A nonexistent user spends the same time as an existing one: the answer does not say who has an account.
const hashFalso = hashDaSenha(randomBytes(12).toString("hex"));

// Whoever signed in with the old password stops receiving dashboard notices (push), as on a change through the dashboard. Without database, the change applies
// anyway, and the notice says what was left behind. Imported on the spot: the installer reads this file before node_modules exists.
export async function esquecerAparelhos(raiz, pessoa, { avisar = console.error, abrirBanco } = {}) {
  let banco;
  try {
    const { abrir, urlDoBanco } = await import("../common/database.mjs");
    const url = urlDoBanco({ raiz });
    if (!url && !abrirBanco) return; // an installation without database has no device notice
    banco = abrirBanco ? await abrirBanco() : abrir(url);
    await banco.consultar("delete from push_inscricoes where pessoa = $1", [pessoa]);
  } catch {
    avisar(`O banco não respondeu: os aparelhos que já recebem avisos de ${pessoa} continuam recebendo. Troque a senha de novo com o banco no ar.`);
  } finally { await banco?.fechar().catch(() => {}); }
}

// Asks for the password twice; only writes if both are equal.
export async function pedirSenhaNova(raiz, pessoa, { ler = lerEscondido, ...aparelhos } = {}) {
  const senha = await ler(`Senha nova de ${pessoa} (mínimo ${MIN_SENHA} caracteres): `);
  if ((await ler("De novo: ")) !== senha) throw new Error("as duas não batem; nada mudou");
  const troca = Object.hasOwn(lerSenhas(raiz), pessoa);
  definirSenha(raiz, pessoa, senha);
  if (troca) await esquecerAparelhos(raiz, pessoa, aparelhos);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const raiz = raizDoWorkspace();
  const [comando, pessoa] = process.argv.slice(2);
  try {
    if (comando === "definir" && pessoa) {
      if (lerPessoas(raiz)[pessoa]?.dono !== true) throw new Error(`${pessoa} não é dono em config/pessoas.json`);
      await pedirSenhaNova(raiz, pessoa);
      console.log(`senha de ${pessoa} gravada em ${ARQUIVO_SENHAS}. Vale no próximo login, sem reiniciar o painel.`);
    } else if (comando === "remover" && pessoa) {
      removerSenha(raiz, pessoa);
      await esquecerAparelhos(raiz, pessoa);
      console.log(`senha de ${pessoa} removida`);
    } else if (comando === "listar") {
      for (const p of Object.keys(lerSenhas(raiz))) console.log(p);
    } else {
      console.error("uso: password.mjs definir <pessoa> | remover <pessoa> | listar");
      process.exitCode = 1;
    }
  } catch (err) {
    console.error(err.message);
    process.exitCode = err.codigo === "SEM_TERMINAL" ? SAIDA_SEM_TERMINAL : err.codigo === "CANCELADO" ? SAIDA_CANCELADO : 1;
  }
}
