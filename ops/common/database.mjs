// The brain's Postgres (Projects/2026-10-19-spec-banco-e-aprendizado.md): operating state that is not
// company knowledge. Started by ops/common/database/compose.yml, only on 127.0.0.1.
//
// The URL comes from BRAIN_DB_URL in the environment or, if missing, only from that line of the root .env: the dashboard does not
// load the whole .env on purpose, and no other variable is read from here.
// An unreachable database becomes an error with status 503 and a fixed sentence: the caller shows it and does not write elsewhere.
//
// Usage (with BRAIN_WORKSPACE pointing to the workspace):
//   node ops/common/database.mjs subir      docker compose up -d with the project from config/cliente.json (projetoBanco)
//   node ops/common/database.mjs migrar     applies pending migrations
//   node ops/common/database.mjs saude      exits with 0 if the database answers
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";

const PASTA = dirname(fileURLToPath(import.meta.url));
export const MIGRACOES = join(PASTA, "database", "migrations");
export const FORA_DO_AR = "Banco fora do ar. Avise o dono.";
export const MIGRACAO_FALHOU = "O banco não terminou de atualizar. Avise o dono.";
const SEM_URL = "Banco não configurado: falta BRAIN_DB_URL no .env.";
// Migration lock across processes (dashboard, timer and MCP start together).
const TRAVA = 4_207_190;

// Test lock: under the Node test runner (NODE_TEST_CONTEXT) no process may inherit the real database.
// On 21/12/2026 an `npm test` ran on the VPS with the dashboard's BRAIN_DB_URL in the environment and wrote fake conversations to production.
// The first process of the run (the one without the mark yet) deletes the inherited BRAIN_DB_URL, unless it is the test database's,
// and leaves the mark in the environment: children inherit the mark, so a URL the test puts in their env on purpose does count.
// Tests that want a database use BRAIN_DB_URL_TESTE; a URL passed in an explicit `env` still counts.
export const naCorridaDeTestes = (env = process.env) => Boolean(env.NODE_TEST_CONTEXT);
if (naCorridaDeTestes() && !process.env.BRAIN_TESTE_ISOLADO) {
  process.env.BRAIN_TESTE_ISOLADO = "1";
  if (process.env.BRAIN_DB_URL?.trim() !== process.env.BRAIN_DB_URL_TESTE?.trim()) delete process.env.BRAIN_DB_URL;
}
// The root .env does not count in tests either, except in a temporary root that the test itself created.
const raizTemporaria = (raiz) => { const r = resolve(raiz).toLowerCase(), t = resolve(tmpdir()).toLowerCase(); return r === t || r.startsWith(t + (r.includes("\\") ? "\\" : "/")); };

// Without `raiz`, only the environment: this file does not import ops/common/roots.mjs because the gateway runs it from a copy.
export function urlDoBanco({ raiz, env = process.env } = {}) {
  const doAmbiente = String(env.BRAIN_DB_URL ?? "").trim();
  if (doAmbiente) return doAmbiente;
  if (!raiz) return null;
  if (naCorridaDeTestes() && !raizTemporaria(raiz)) return null;
  const arquivo = join(raiz, ".env");
  if (!existsSync(arquivo)) return null;
  const linha = readFileSync(arquivo, "utf8").split(/\r?\n/).find((l) => l.startsWith("BRAIN_DB_URL="));
  const valor = linha?.slice("BRAIN_DB_URL=".length).trim().replace(/^["']|["']$/g, "");
  return valor || null;
}

// pg only loads when there is a database to open: whoever imports this module just for the notice, the dashboard or the routine starts without it.
const pg = { get Pool() { return createRequire(import.meta.url)("pg").Pool; } };
const foraDoAr = (causa) => Object.assign(new Error(FORA_DO_AR, causa ? { cause: causa } : undefined), { status: 503 });
// A connection failure (refused, no route, timeout, authentication) is "out of service"; an SQL error stays as it is.
const deConexao = (e) => !e?.migracao && (["ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "ENOTFOUND", "EHOSTUNREACH", "57P01", "57P03", "28P01", "3D000"].includes(e?.code)
  || /timeout|Connection terminated|connect/i.test(String(e?.message ?? "")));

// Query deadline: a locked table or a frozen database held the 5 connections forever. The server does the cutting
// (statement_timeout); PRAZO_FOLGA_MS later, the client, for a server that does not even answer. pg_dump and LISTEN have their own connection.
const PRAZO_MS = 30_000, PRAZO_FOLGA_MS = 5_000, SEM_PRAZO_MS = 2 ** 31 - 1;

// `esquema` isolates the tests: each one gets its own search_path.
export function abrir(url, { esquema, prazoMs = PRAZO_MS } = {}) {
  if (!url) throw Object.assign(new Error(SEM_URL), { status: 503 });
  const pool = new pg.Pool({ connectionString: url, max: 5, connectionTimeoutMillis: 3000, idleTimeoutMillis: 10_000, keepAlive: true, statement_timeout: prazoMs, query_timeout: prazoMs + PRAZO_FOLGA_MS, ...(esquema && { options: `-c search_path=${esquema}` }) });
  // An idle connection that drops (database restarted) must not bring down the process.
  pool.on("error", () => {});
  const consultar = async (sql, valores) => {
    try { return await pool.query(sql, valores); } catch (e) { throw deConexao(e) ? foraDoAr(e) : e; }
  };
  // Transaction: `fazer` receives a `q(sql, valores)` bound to the same connection. `semPrazo`: migration, which may take minutes.
  const transacao = async (fazer, { semPrazo = false } = {}) => {
    let cliente, caiu = null;
    try { cliente = await pool.connect(); } catch (e) { throw deConexao(e) ? foraDoAr(e) : e; }
    // The pool only listens to idle connections: a borrowed one that drops (database restarted) with no listener would bring down the process.
    const aoCair = (e) => { caiu = e; };
    cliente.on("error", aoCair);
    try {
      await cliente.query("begin");
      if (semPrazo) await cliente.query("set local statement_timeout = 0");
      const r = await fazer((sql, valores) => cliente.query(semPrazo ? { text: sql, values: valores, query_timeout: SEM_PRAZO_MS } : sql, valores));
      await cliente.query("commit");
      return r;
    } catch (e) {
      // Client deadline passed: the query is still running on the server, and the rollback would wait behind it. The connection is discarded.
      if (e?.message === "Query read timeout") caiu ??= e;
      else await cliente.query("rollback").catch((x) => { caiu ??= x; });
      throw deConexao(e) ? foraDoAr(e) : e;
    } finally {
      // The one that dropped leaves the pool; only the good one loses the listener (the dead one can still emit another error).
      if (!caiu) cliente.off("error", aoCair);
      cliente.release(caiu ?? undefined);
    }
  };
  return { consultar, transacao, fechar: () => pool.end() };
}

const arquivosDe = (pasta) => readdirSync(pasta).filter((n) => /^\d{3}-[\w-]+\.sql$/.test(n)).sort();
// Applies in order the missing NNN-name.sql files, all in a single transaction (one that fails undoes the others), and returns those applied.
export async function migrar(banco, pasta = MIGRACOES) {
  const arquivos = arquivosDe(pasta);
  return banco.transacao(async (q) => {
    await q("select pg_advisory_xact_lock($1)", [TRAVA]);
    await q("create table if not exists migracoes (nome text primary key, aplicada timestamptz not null default now())");
    const feitas = new Set((await q("select nome from migracoes")).rows.map((r) => r.nome));
    const novas = [];
    for (const nome of arquivos) {
      if (feitas.has(nome)) continue;
      try { await q(readFileSync(join(pasta, nome), "utf8")); } catch (e) { throw deConexao(e) ? e : Object.assign(new Error(`${nome}: ${e.message}`, { cause: e }), { migracao: nome }); }
      await q("insert into migracoes (nome) values ($1)", [nome]);
      novas.push(nome);
    }
    return novas;
  }, { semPrazo: true });
}

// The ones this code brings that the database does not have yet. A never-migrated database: all of them.
export async function migracoesPendentes(banco, pasta = MIGRACOES) {
  const { rows: [{ existe }] } = await banco.consultar("select to_regclass('migracoes') is not null as existe");
  const feitas = new Set(existe ? (await banco.consultar("select nome from migracoes")).rows.map((r) => r.nome) : []);
  return arquivosDe(pasta).filter((n) => !feitas.has(n));
}

export async function saude(banco) {
  try { await banco.consultar("select 1"); return true; } catch { return false; }
}

// "ok", "fora" (configured and not answering) or "sem" (installation without a database), for the dashboard notice. `abrirBanco` is the lazy function.
export async function estadoDoBanco(abrirBanco) {
  try { await (await abrirBanco()).consultar("select 1"); return "ok"; } catch (e) { return e?.message === SEM_URL ? "sem" : "fora"; }
}

// One database per process, opened and migrated on first use. Without a URL, every use answers 503.
// BRAIN_DB_ESQUEMA only exists in tests: the child process (MCP) uses the schema of the test that started it.
// In the gateway this file runs from a copy that carries the .mjs files and not the .sql ones: without the folder beside it,
// the migrations come from `motor` (the code root; `raiz` is the workspace's, which has no ops/) or, if nobody said, from BRAIN_MOTOR,
// which every gateway has: whoever forgot to pass `motor` was left without a database only there, and only in production.
export function bancoPreguicoso(opcoes = {}) {
  let pronto = null, dita = null;
  const ambiente = opcoes.env ?? process.env, esquema = String(ambiente.BRAIN_DB_ESQUEMA ?? ""), motor = opcoes.motor ?? ambiente.BRAIN_MOTOR;
  const pasta = opcoes.pasta ?? (existsSync(MIGRACOES) || !motor ? MIGRACOES : join(motor, "ops", "common", "database", "migrations"));
  // A migration failure is a defect in the new code, not in the database: the cause goes to the log once, not on every call.
  const daMigracao = (e) => {
    if (dita !== e.message) { dita = e.message; console.error(`Banco: a migração falhou e nada foi aplicado: ${e.message}`); }
    return Object.assign(new Error(MIGRACAO_FALHOU, { cause: e }), { status: 503 });
  };
  return async () => {
    if (!pronto) {
      const banco = abrir(urlDoBanco(opcoes), /^t_[a-z0-9_]+$/.test(esquema) ? { esquema } : {});
      pronto = migrar(banco, pasta).then(() => banco, (e) => { pronto = null; banco.fechar().catch(() => {}); throw e?.migracao ? daMigracao(e) : e?.status ? e : foraDoAr(e); });
    }
    return pronto;
  };
}

async function principal(argv) {
  const [comando] = argv;
  if (!["subir", "migrar", "saude"].includes(comando)) { console.error("Uso: node ops/common/database.mjs subir|migrar|saude"); return 2; }
  let banco;
  const { raizDoWorkspace } = await import("./roots.mjs");
  if (comando === "subir") {
    const { lerCliente } = await import("./client.mjs");
    const { comandoDeSubir } = await import("./database-compose.mjs");
    const { args, env } = comandoDeSubir({ workspace: raizDoWorkspace(), projeto: lerCliente().projetoBanco });
    console.log(`docker ${args.join(" ")} (projeto ${env.BRAIN_DB_PROJETO})`);
    return spawnSync("docker", args, { stdio: "inherit", env: { ...process.env, ...env } }).status ?? 1;
  }
  try { banco = abrir(urlDoBanco({ raiz: raizDoWorkspace() })); } catch (e) { console.error(e.message); return 2; }
  try {
    if (comando === "saude") { const ok = await saude(banco); console.log(ok ? "banco: ok" : FORA_DO_AR); return ok ? 0 : 1; }
    const novas = await migrar(banco);
    console.log(novas.length ? `aplicadas: ${novas.join(", ")}` : "nada a aplicar");
    return 0;
  } catch (e) { console.error(e.status ? e.message : `migração falhou: ${e.message}`); return 1; }
  finally { await banco.fechar().catch(() => {}); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) process.exitCode = await principal(process.argv.slice(2));
