import assert from "node:assert/strict";
import { test } from "node:test";
import { spawn } from "node:child_process";
import { rmSync } from "node:fs";
import net from "node:net";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { conferirAmbiente, prepararConfig, garantirPortaLivre, comFilhos, semearMemoria, conversarJuntas, escolherCasos, montarWorkspace } from "./rodar.mjs";

test("refuses real and missing database", () => {
  assert.throws(() => conferirAmbiente({ OPENCODE_API_KEY: "x" }), /BRAIN_DB_URL_TESTE/);
  assert.throws(() => conferirAmbiente({ OPENCODE_API_KEY: "x", BRAIN_DB_URL: "a", BRAIN_DB_URL_TESTE: "a" }), /mesmo banco/);
  assert.throws(() => conferirAmbiente({ BRAIN_DB_URL_TESTE: "a" }), /OPENCODE_API_KEY/);
  assert.doesNotThrow(() => conferirAmbiente({ OPENCODE_API_KEY: "x", BRAIN_DB_URL: "a", BRAIN_DB_URL_TESTE: "b" }));
});

test("test config changes only port and engine paths", () => {
  const c = prepararConfig({ gateway: { port: 18789 }, plugins: { load: { paths: ["${BRAIN_MOTOR}/p"] } } }, { motor: "/m", porta: 18795 });
  assert.deepEqual(c, { gateway: { port: 18795 }, plugins: { load: { paths: ["/m/p"] } } });
});

test("busy port: error saying port, without killing anyone", async (t) => {
  const srv = net.createServer();
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  t.after(() => srv.close());
  const porta = srv.address().port;
  await assert.rejects(garantirPortaLivre(porta), new RegExp(String(porta)));
  assert.ok(srv.listening);
});

test("midway failure ends with child dead", async () => {
  let filho;
  await assert.rejects(comFilhos(async (registrar) => {
    filho = registrar(spawn(process.execPath, ["-e", "setInterval(()=>{},1000)"], { stdio: "ignore" }));
    await new Promise((ok) => setTimeout(ok, 100));
    throw new Error("quebrou no meio");
  }), /quebrou no meio/);
  await new Promise((ok) => (filho.exitCode !== null || filho.signalCode ? ok() : filho.once("exit", ok)));
  assert.ok(filho.exitCode !== null || filho.signalCode);
});

test("cost: costUsd when present; else parts at list price", async () => {
  const { custoDe } = await import("./rodar.mjs");
  assert.equal(custoDe({ costUsd: 0.5, usage: { cost: { input: 1 } } }), 0.5);
  assert.equal(Number(custoDe({ costUsd: 0, usage: { cost: { total: 0, totalOrigin: "x", input: 0.001, output: 0.002 } } }).toFixed(6)), 0.003);
  assert.equal(custoDe({}), 0);
});

test("Ctrl+C: deletes temp folder, kills children and exits 130", async (t) => {
  const { mkdtempSync, existsSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const pasta = mkdtempSync(join(tmpdir(), "rodar-sinal-"));
  let saiu = null, filho;
  const fim = comFilhos(async (registrar, aoInterromper) => {
    filho = registrar(spawn(process.execPath, ["-e", "setInterval(()=>{},1000)"], { stdio: "ignore" }));
    aoInterromper(() => rmSync(pasta, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
    await new Promise((ok) => setTimeout(ok, 150));
    process.emit("SIGINT");
    await new Promise((ok) => setTimeout(ok, 150));
  }, { sair: (codigo) => { saiu = codigo; } });
  await fim;
  assert.equal(saiu, 130);
  assert.equal(existsSync(pasta), false);
  await new Promise((ok) => (filho.exitCode !== null || filho.signalCode ? ok() : filho.once("exit", ok)));
  assert.ok(filho.exitCode !== null || filho.signalCode);
});

const LINHA = "- 2026-12-01: Não quer guardar como skill: resumo da Loja";

test("semearMemoria creates file and undo deletes it", () => {
  const ws = mkdtempSync(join(tmpdir(), "sem-"));
  const arq = join(ws, "privado", "dono", "MEMORY.md");
  const desfazer = semearMemoria(ws, [LINHA]);
  assert.ok(readFileSync(arq, "utf8").includes(LINHA));
  desfazer();
  assert.equal(existsSync(arq), false);
});

test("semearMemoria appends and undo returns what was", () => {
  const ws = mkdtempSync(join(tmpdir(), "sem-"));
  const arq = join(ws, "privado", "dono", "MEMORY.md");
  mkdirSync(join(ws, "privado", "dono"), { recursive: true });
  writeFileSync(arq, "# Memória\n\n- fato antigo\n");
  const desfazer = semearMemoria(ws, [LINHA]);
  const lido = readFileSync(arq, "utf8");
  assert.ok(lido.startsWith("# Memória\n\n- fato antigo\n"));
  assert.ok(lido.trimEnd().endsWith(LINHA));
  desfazer();
  assert.equal(readFileSync(arq, "utf8"), "# Memória\n\n- fato antigo\n");
});

test("--so accepts list and refuses nonexistent number", () => {
  const casos = [{ numero: 11 }, { numero: 12 }, { numero: 13 }, { numero: 14 }];
  assert.deepEqual(escolherCasos(casos, "12,13").map((c) => c.numero), [12, 13]);
  assert.deepEqual(escolherCasos(casos, "14").map((c) => c.numero), [14]);
  assert.equal(escolherCasos(casos, null).length, 4);
  assert.throws(() => escolherCasos(casos, "12,99"), /99/);
});

test("--modulo turns on modulos.<name> in temp workspace cliente.json", () => {
  const ws = mkdtempSync(join(tmpdir(), "mod-"));
  montarWorkspace(ws, { cache: "nenhum", estado: ws, modulo: "guardarSkill" });
  const cliente = JSON.parse(readFileSync(join(ws, "config", "cliente.json"), "utf8"));
  assert.equal(cliente.modulos.guardarSkill, true);
  assert.equal(cliente.modulos.pessoas, false);
  const ws2 = mkdtempSync(join(tmpdir(), "mod-"));
  montarWorkspace(ws2, { cache: "nenhum", estado: ws2 });
  assert.notEqual(JSON.parse(readFileSync(join(ws2, "config", "cliente.json"), "utf8")).modulos.guardarSkill, true);
});

test("conversarJuntas sends messages in same session, in order, and returns answer texts", async () => {
  const vistas = [];
  const perguntar = async ({ sessao, pergunta }) => { vistas.push([sessao, pergunta]); return { result: { meta: { finalAssistantVisibleText: "r:" + pergunta } } }; };
  const textos = await conversarJuntas(["a", "b"], perguntar, { sessao: "s1" });
  assert.deepEqual(vistas, [["s1", "a"], ["s1", "b"]]);
  assert.deepEqual(textos, ["r:a", "r:b"]);
  const porPayload = await conversarJuntas(["x"], async () => ({ result: { payloads: [{ text: "um" }, { text: "dois" }] } }), { sessao: "s2" });
  assert.deepEqual(porPayload, ["um\ndois"]);
});
