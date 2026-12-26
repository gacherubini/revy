import test from "node:test";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { abrir, bancoPreguicoso, FORA_DO_AR, MIGRACAO_FALHOU, MIGRACOES, migracoesPendentes, migrar, saude, urlDoBanco } from "./database.mjs";
import { comandoDeParar, comandoDeSubir } from "./database-compose.mjs";
import { bancoDeTeste, semBanco, URL_TESTE } from "../tests/database-fixture.mjs";

test("URL: environment first; otherwise only the BRAIN_DB_URL line of .env", (t) => {
  const raiz = mkdtempSync(join(tmpdir(), "banco-")); t.after(() => rmSync(raiz, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
  assert.equal(urlDoBanco({ raiz, env: {} }), null);
  writeFileSync(join(raiz, ".env"), 'OUTRA=x\r\nBRAIN_DB_URL="postgres://a@b/c"\r\n');
  assert.equal(urlDoBanco({ raiz, env: {} }), "postgres://a@b/c");
  assert.equal(urlDoBanco({ raiz, env: { BRAIN_DB_URL: " postgres://amb " } }), "postgres://amb");
});

test("no URL and database off answer 503 with fixed sentence", async () => {
  assert.throws(() => abrir(null), (e) => e.status === 503);
  const banco = abrir("postgres://brain:x@127.0.0.1:1/brain");
  await assert.rejects(banco.consultar("select 1"), (e) => e.status === 503 && e.message === FORA_DO_AR);
  assert.equal(await saude(banco), false);
  await banco.fechar();
});

test("migrar applies once, in order, and second round does nothing", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t);
  const pasta = mkdtempSync(join(tmpdir(), "migr-")); t.after(() => rmSync(pasta, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
  writeFileSync(join(pasta, "002-b.sql"), "insert into a values (2);");
  writeFileSync(join(pasta, "001-a.sql"), "create table a (n int);");
  writeFileSync(join(pasta, "leia-me.txt"), "ignorado");
  assert.deepEqual(await migrar(banco, pasta), ["001-a.sql", "002-b.sql"]);
  assert.deepEqual(await migrar(banco, pasta), []);
  assert.deepEqual((await banco.consultar("select n from a")).rows, [{ n: 2 }]);
  assert.equal(await saude(banco), true);
});

test("older code on database with newer migration: opens and applies nothing (what lets deploy roll back alone)", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t), novo = mkdtempSync(join(tmpdir(), "migracoes-")), velho = mkdtempSync(join(tmpdir(), "migracoes-"));
  t.after(() => { for (const p of [novo, velho]) rmSync(p, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }); });
  for (const p of [novo, velho]) writeFileSync(join(p, "001-a.sql"), "create table a (n int);");
  writeFileSync(join(novo, "002-b.sql"), "alter table a add column m int;");
  await migrar(banco, novo);
  assert.deepEqual(await migrar(banco, velho), []);
  assert.deepEqual(await migracoesPendentes(banco, velho), []);
});

test("migration with error leaves nothing half done", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t);
  const pasta = mkdtempSync(join(tmpdir(), "migr-")); t.after(() => rmSync(pasta, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
  writeFileSync(join(pasta, "001-a.sql"), "create table a (n int);");
  writeFileSync(join(pasta, "002-b.sql"), "isto não é sql;");
  await assert.rejects(migrar(banco, pasta));
  assert.equal((await banco.consultar("select count(*)::int n from information_schema.tables where table_schema = current_schema() and table_name = 'a'")).rows[0].n, 0);
});

test("repository migrations apply on empty schema", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t);
  assert.ok((await migrar(banco)).includes("001-conversas.sql"));
});

// The gateway runs the plugin from a copy (~/.openclaw/tmp/plugin-captures) that takes the .mjs but not
// the .sql: with `motor`, migrations come from the engine and not the file folder (failure seen 24 Oct 2026).
// Who does not pass `motor` goes by BRAIN_MOTOR: Monitor forgot and, on 25 Dec 2026, no gateway reply was recorded.
test("bancoPreguicoso finds migrations via engine when database.mjs runs from a copy", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t);
  const raiz = join(import.meta.dirname, "..", "..");
  const copia = mkdtempSync(join(raiz, ".copia-plugin-")); t.after(() => rmSync(copia, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
  copyFileSync(join(import.meta.dirname, "database.mjs"), join(copia, "database.mjs"));
  const { bancoPreguicoso } = await import(pathToFileURL(join(copia, "database.mjs")).href);
  const env = { BRAIN_DB_URL: URL_TESTE, BRAIN_DB_ESQUEMA: banco.esquema };
  for (const opcoes of [{ motor: raiz, env }, { env: { ...env, BRAIN_MOTOR: raiz } }]) {
    const aberto = await bancoPreguicoso({ raiz, ...opcoes })();
    t.after(() => aberto.fechar());
    assert.ok((await aberto.consultar("select nome from migracoes")).rows.some((r) => r.nome === "001-conversas.sql"));
  }
  await assert.rejects(bancoPreguicoso({ raiz, env })(), { status: 503 });
});

// Without `fixarProjeto` it is the usual command, the server's: no -p.
test("subir: projeto do cliente.json no ambiente, .env do workspace, compose do motor", () => {
  const { args, env } = comandoDeSubir({ workspace: join("/w"), projeto: "gustavo-banco" });
  assert.deepEqual(env, { BRAIN_DB_PROJETO: "gustavo-banco" });
  assert.deepEqual(args.slice(0, 3), ["compose", "--env-file", join("/w", ".env")]);
  assert.equal(args[4], join(import.meta.dirname, "database", "compose.yml"));
  assert.deepEqual(args.slice(5), ["up", "-d"]);
});

test("parar: stop by default, down -v only when erasing volume, with cliente.json project", () => {
  const subir = comandoDeSubir({ workspace: "/w", projeto: "p" });
  const { args, env } = comandoDeParar({ workspace: "/w", projeto: "p" });
  // -p beats a COMPOSE_PROJECT_NAME from .env, which would beat BRAIN_DB_PROJETO.
  const comProjeto = ["compose", "-p", "p", ...subir.args.slice(1, -2)];
  assert.deepEqual(args, [...comProjeto, "stop"]);
  assert.deepEqual(env, { BRAIN_DB_PROJETO: "p" });
  const apagar = comandoDeParar({ workspace: "/w", projeto: "p", apagarVolume: true });
  assert.deepEqual(apagar.args, [...comProjeto, "down", "-v"]);
  assert.deepEqual(comandoDeSubir({ workspace: "/w", projeto: "p", fixarProjeto: true }).args, [...comProjeto, "up", "-d"]);
  assert.deepEqual(apagar.env, { BRAIN_DB_PROJETO: "p" });
});

// 21/12/2026: an `npm test` with the production BRAIN_DB_URL in the environment wrote fake conversations to the real database.
test("under test runner, inherited production BRAIN_DB_URL is not used, nor .env of a real root", async (t) => {
  const BANCO = pathToFileURL(new URL("./database.mjs", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")).href;
  const real = mkdtempSync(join(process.cwd(), ".raiz-real-")); t.after(() => rmSync(real, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
  writeFileSync(join(real, ".env"), "BRAIN_DB_URL=postgres://prod:x@127.0.0.1:1/producao\n");
  const temp = mkdtempSync(join(tmpdir(), "banco-")); t.after(() => rmSync(temp, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
  writeFileSync(join(temp, ".env"), "BRAIN_DB_URL=postgres://tmp:x@127.0.0.1:1/tmp\n");
  const ler = (env, raiz) => JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e",
    `import { urlDoBanco } from ${JSON.stringify(BANCO)}; console.log(JSON.stringify(urlDoBanco({ raiz: ${JSON.stringify(raiz)} })))`],
  { env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot ?? "", ...env }, encoding: "utf8" }));
  const PROD = "postgres://prod:x@127.0.0.1:1/producao";
  // First process of the run (without the mark): the inherited URL vanishes.
  assert.equal(ler({ NODE_TEST_CONTEXT: "child-v8", BRAIN_DB_URL: PROD }, join(temp, "nao-existe")), null);
  assert.equal(ler({ NODE_TEST_CONTEXT: "child-v8", BRAIN_DB_URL: PROD }, real), null);
  // The test database one passes.
  assert.equal(ler({ NODE_TEST_CONTEXT: "child-v8", BRAIN_DB_URL: PROD, BRAIN_DB_URL_TESTE: PROD }, real), PROD);
  // Child of a test (already marked): the URL the test put on purpose counts.
  assert.equal(ler({ NODE_TEST_CONTEXT: "child-v8", BRAIN_TESTE_ISOLADO: "1", BRAIN_DB_URL: "postgres://x:y@127.0.0.1:1/z" }, real), "postgres://x:y@127.0.0.1:1/z");
  // .env: temporary root counts, real root does not.
  assert.equal(ler({ NODE_TEST_CONTEXT: "child-v8" }, temp), "postgres://tmp:x@127.0.0.1:1/tmp");
  // Outside the runner (production) nothing changes.
  assert.equal(ler({ BRAIN_DB_URL: PROD }, real), PROD);
  assert.equal(ler({}, real), "postgres://prod:x@127.0.0.1:1/producao");
});

// Restarting Postgres (57P01) mid transaction: the borrowed client emits `error`, and without listener the whole process died.
test("connection dropping mid transaction becomes 503 error and does not take down process", { skip: semBanco }, () => {
  const BANCO = pathToFileURL(join(import.meta.dirname, "database.mjs")).href;
  const filho = (meio) => execFileSync(process.execPath, ["--input-type=module", "-e", `
    import { abrir } from ${JSON.stringify(BANCO)};
    const b = abrir(process.env.BRAIN_DB_URL_TESTE), adm = abrir(process.env.BRAIN_DB_URL_TESTE);
    const dormir = (ms) => new Promise((ok) => setTimeout(ok, ms));
    const r = await b.transacao(async (q) => {
      const pid = (await q("select pg_backend_pid() p")).rows[0].p;
      setTimeout(() => adm.consultar("select pg_terminate_backend($1)", [pid]).catch(() => {}), 50);
      ${meio}
    }).catch((e) => e.status);
    console.log(r, (await b.consultar("select 1 as n")).rows[0].n);
    await b.fechar(); await adm.fechar();`], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  assert.equal(filho('await dormir(400); await q("select 1");'), "503 1", "entre duas consultas");
  assert.equal(filho('await q("select pg_sleep(5)");'), "503 1", "com a consulta rodando");
});

test("query stuck on locked table has deadline and returns connection; other tables answer again", { skip: semBanco }, async (t) => {
  const dono = await bancoDeTeste(t);
  await dono.consultar("create table presa (n int)");
  const banco = abrir(URL_TESTE, { esquema: dono.esquema, prazoMs: 300 }); t.after(() => banco.fechar());
  let soltar;
  const trava = dono.transacao(async (q) => { await q("lock table presa in access exclusive mode"); await new Promise((ok) => { soltar = ok; }); });
  while (!soltar) await new Promise((ok) => setTimeout(ok, 5));
  const presas = await Promise.allSettled(Array.from({ length: 5 }, () => banco.consultar("select n from presa")));
  assert.ok(presas.every((p) => p.status === "rejected" && p.reason.status === 503));
  assert.equal((await banco.consultar("select 1 as n")).rows[0].n, 1);
  soltar(); await trava;
});

test("query deadline does not apply to migration", { skip: semBanco }, async (t) => {
  const dono = await bancoDeTeste(t);
  const banco = abrir(URL_TESTE, { esquema: dono.esquema, prazoMs: 300 }); t.after(() => banco.fechar());
  const pasta = mkdtempSync(join(tmpdir(), "migr-")); t.after(() => rmSync(pasta, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
  writeFileSync(join(pasta, "001-a.sql"), "create table a (n int); select pg_sleep(1); insert into a values (1);");
  assert.deepEqual(await migrar(banco, pasta), ["001-a.sql"]);
  // The connection returns to the pool with the usual timeout.
  await assert.rejects(banco.consultar("select pg_sleep(1)"), (e) => e.status === 503);
});

test("migration with error does not pass as database down: says which, in log and sentence", { skip: semBanco }, async (t) => {
  const dono = await bancoDeTeste(t);
  const pasta = mkdtempSync(join(tmpdir(), "migr-")); t.after(() => rmSync(pasta, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
  writeFileSync(join(pasta, "001-boa.sql"), "create table boa (n int);");
  writeFileSync(join(pasta, "002-ruim.sql"), "alter table nao_existe add column x int;");
  const log = t.mock.method(console, "error", () => {});
  const usar = bancoPreguicoso({ env: { BRAIN_DB_URL: URL_TESTE, BRAIN_DB_ESQUEMA: dono.esquema }, pasta });
  for (let i = 0; i < 2; i++) await assert.rejects(usar(), (e) => e.status === 503 && e.message === MIGRACAO_FALHOU);
  assert.equal(log.mock.callCount(), 1, "a mesma falha vai ao log uma vez");
  assert.match(log.mock.calls[0].arguments.join(" "), /002-ruim\.sql.*nao_existe/);
  assert.equal(await saude(dono), true);
  assert.deepEqual(await migracoesPendentes(dono, pasta), ["001-boa.sql", "002-ruim.sql"]);
  writeFileSync(join(pasta, "002-ruim.sql"), "create table outra (n int);");
  const banco = await usar(); t.after(() => banco.fechar());
  assert.deepEqual(await migracoesPendentes(dono, pasta), []);
});

test("database down keeps the usual sentence", async () => {
  await assert.rejects(bancoPreguicoso({ env: { BRAIN_DB_URL: "postgres://brain:x@127.0.0.1:1/brain" } })(), (e) => e.status === 503 && e.message === FORA_DO_AR);
});

// The database keeps each applied migration by file name: a renamed file would run again on whoever already has it.
const JA_APLICADAS = "001-conversas.sql 002-whatsapp-copiado.sql 003-propostas.sql 004-aprovacoes.sql 005-consumo.sql 006-rotinas.sql 007-push.sql 008-gastos.sql 009-sinais.sql 010-busca.sql 011-registro-uso.sql 012-push-por-aparelho.sql 013-historico-copiado.sql 014-canal-whatsapp.sql 018-conversa-conta-claude.sql 019-conversa-agente.sql 020-esteira.sql 021-esteira-repo-livre.sql 022-esteira-esforco.sql 023-esteira-nivel.sql 024-esteira-conferir.sql 025-whatsapp-pessoal.sql 026-propostas-substituida.sql 026-rotina-evento.sql 027-prospeccao.sql 028-prospeccao-envio.sql 029-prospeccao-respostas.sql 030-prospeccao-avisos-do-agente.sql 031-prospeccao-aviso-molde.sql 032-prospeccao-pendencia-molde.sql 033-prospeccao-busca-retoma.sql 034-sino-dispensados.sql 035-prospeccao-eventos.sql 036-push-avisos.sql 037-conversa-titulo-proprio.sql 038-avisos-dos-agentes.sql 039-whatsapp-pessoal-midia.sql 040-autonomia-dos-agentes.sql 041-card-da-conversa.sql 042-uso-por-agente.sql 043-turnos.sql 044-open-source.sql 045-open-source-publications.sql 046-open-source-chat.sql";
test("migrations already applied somewhere keep their file names", () => {
  const daqui = readdirSync(MIGRACOES);
  assert.deepEqual(JA_APLICADAS.split(" ").filter((n) => !daqui.includes(n)), []);
});
