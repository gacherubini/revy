import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { PADRAO_CONVERSA, escolhaDaConversa, opcoesDaConversa } from "../agent/model.mjs";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bancoDeTeste, semBanco } from "../tests/database-fixture.mjs";
import { criarGastos, deveRegistrar, hashDosArgs, inicioDoMes, registrarUso, usarUso, usoNoBanco } from "./usage-log.mjs";

test("hash does not depend on key order and does not contain arguments", () => {
  const a = hashDosArgs({ to: "ana@x.com", subject: "oi" });
  assert.match(a, /^[a-f0-9]{64}$/);
  assert.equal(a, hashDosArgs({ subject: "oi", to: "ana@x.com" }));
  assert.notEqual(a, hashDosArgs({ to: "bia@x.com", subject: "oi" }));
  assert.equal(hashDosArgs(undefined), hashDosArgs({}));
});

test("records MCP and web tools; private area file ones no", () => {
  for (const t of ["composio__GMAIL_SEND_EMAIL", "brain_ana__ler", "composio_ana__horas", "web_search", "web_fetch"]) assert.equal(deveRegistrar(t), true, t);
  for (const t of ["read", "write", "edit", "", undefined]) assert.equal(deveRegistrar(t), false, String(t));
});

test("registrarUso is best effort: without database returns false, with failed record too", async () => {
  const r = mkdtempSync(join(tmpdir(), "uso-"));
  // Without database configured, even with BRAIN_DB_URL in test runner environment.
  usarUso(r, null);
  assert.equal(await registrarUso(r, { pessoa: "ana", alvo: "composio__X", modo: "leitura", resultado: "ok", args: {} }), false);
  const gravados = [];
  usarUso(r, { registrar: async (e) => gravados.push(e) });
  assert.equal(await registrarUso(r, { pessoa: "ana", alvo: "composio__X", modo: "leitura", resultado: "ok", args: { a: 1 } }), true);
  assert.equal(gravados.length, 1);
  usarUso(r, { registrar: async () => { throw new Error("fora"); } });
  assert.equal(await registrarUso(r, { pessoa: "ana", alvo: "composio__X", modo: "leitura", resultado: "ok" }), false);
});

test("in database: writes hash not arguments, refuses invalid field and lists newest to oldest", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const uso = usoNoBanco(async () => banco);
  await uso.registrar({ pessoa: "ana", alvo: "composio__GMAIL_SEND_EMAIL", modo: "escrita", resultado: "barrado", args: { to: "segredo@x.com" }, quando: new Date("2026-10-19T10:00:00Z") });
  await uso.registrar({ pessoa: "ana", tipo: "script", alvo: "orcamento/somar", modo: "leitura", resultado: "ok", args: {}, quando: new Date("2026-10-19T11:00:00Z") });
  await uso.registrar({ pessoa: "bia", alvo: "brain_bia__ler", modo: "leitura", resultado: "erro", quando: new Date("2026-10-19T12:00:00Z") });
  await assert.rejects(uso.registrar({ pessoa: "ana", alvo: "x__y", modo: "tudo", resultado: "ok" }), /modo/);
  await assert.rejects(uso.registrar({ pessoa: "ana", alvo: "x__y", modo: "leitura", resultado: "talvez" }), /resultado/);
  const { rows } = await banco.consultar("select * from registro_uso");
  assert.ok(!JSON.stringify(rows).includes("segredo"));
  const todos = await uso.listar();
  assert.deepEqual(todos.map((u) => [u.pessoa, u.tipo, u.alvo, u.modo, u.resultado]), [
    ["bia", "tool", "brain_bia__ler", "leitura", "erro"],
    ["ana", "script", "orcamento/somar", "leitura", "ok"],
    ["ana", "tool", "composio__GMAIL_SEND_EMAIL", "escrita", "barrado"],
  ]);
  // How the effect action passed: owner reads this on person sheet. Value outside list does not reach database.
  for (const passou of ["sozinho", "sempre", "aprovado", "talvez"]) await uso.registrar({ pessoa: "zeca", alvo: "x__y", modo: "escrita", resultado: "ok", passou });
  assert.deepEqual((await uso.listar({ pessoa: "zeca" })).map((u) => u.passou).sort(), ["aprovado", "sempre", "sozinho", undefined]);
  // Account and destination of action, and call Claude Code only later says failed.
  await uso.registrar({ pessoa: "rui", alvo: "x__y", modo: "escrita", resultado: "ok", conta: "Pessoal", destino: "a@x.com", chamada: "t1" });
  await uso.registrar({ pessoa: "rui", alvo: "x__y", modo: "escrita", resultado: "ok", chamada: "t2" });
  await uso.falhou("t1");
  assert.deepEqual((await uso.listar({ pessoa: "rui" })).map((u) => [u.resultado, u.conta, u.destino]), [["ok", undefined, undefined], ["erro", "Pessoal", "a@x.com"]]);
  assert.equal(todos[2].hash, hashDosArgs({ to: "segredo@x.com" }));
  assert.equal(todos[0].quando, "2026-10-19T12:00:00.000Z");
  assert.deepEqual((await uso.listar({ pessoa: "ana", limite: 1 })).map((u) => u.alvo), ["orcamento/somar"]);
  await uso.registrar({ pessoa: "ana", alvo: "velha__x", modo: "leitura", resultado: "ok", quando: new Date("2020-01-01T00:00:00Z") });
  assert.equal(await uso.limparAntigos({ dias: 90 }), 1);
  assert.ok(!(await uso.listar()).some((u) => u.alvo === "velha__x"));
});

test("month start is São Paulo midnight of day 1", () => {
  assert.equal(inicioDoMes(Date.parse("2026-10-19T12:00:00Z")).toISOString(), "2026-10-01T03:00:00.000Z");
  // 01:00 of 1 November in São Paulo is 04:00 UTC; 23:00 of 31 October is 02:00 UTC.
  assert.equal(inicioDoMes(Date.parse("2026-11-01T04:00:00Z")).toISOString(), "2026-11-01T03:00:00.000Z");
  assert.equal(inicioDoMes(Date.parse("2026-11-01T02:00:00Z")).toISOString(), "2026-10-01T03:00:00.000Z");
});

test("conversation choice: default DeepSeek at max; only model with key and effort it accepts", () => {
  const env = { OPENCODE_API_KEY: "x", ANTHROPIC_API_KEY: "y" };
  assert.deepEqual(escolhaDaConversa({}, env), PADRAO_CONVERSA);
  assert.deepEqual(PADRAO_CONVERSA, { modelo: "opencode-go/deepseek-v4.1-flash", esforco: "max" });
  assert.deepEqual(escolhaDaConversa({ modelo: "anthropic/claude-haiku-5-5", esforco: "low" }, env), { modelo: "anthropic/claude-haiku-5-5", esforco: "low" });
  assert.throws(() => escolhaDaConversa({ modelo: "anthropic/claude-haiku-5-5", esforco: "off" }, env), /Esforço/);
  assert.throws(() => escolhaDaConversa({ modelo: "anthropic/claude-haiku-5-5" }, { OPENCODE_API_KEY: "x" }), /Modelo indisponível/);
  assert.throws(() => escolhaDaConversa({ modelo: "openai/gpt" }, env), /Modelo indisponível/);
  assert.deepEqual(opcoesDaConversa({ OPENCODE_API_KEY: "x" }).map((m) => m.ref).filter((r) => r.startsWith("anthropic/")), []);
});

test("spends: conversation, month and Claude summed per person", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const g = criarGastos(async () => banco), c = randomUUID();
  await g.registrar({ pessoa: "gustavo", conversa: c, modelo: "anthropic/claude-haiku-5-5", custo: 0.5 });
  await g.registrar({ pessoa: "gustavo", conversa: c, modelo: "opencode-go/deepseek-v4.1-flash", custo: 0.25 });
  await g.registrar({ pessoa: "gustavo", conversa: randomUUID(), modelo: "anthropic/claude-opus-5-5", custo: 1 });
  await g.registrar({ pessoa: "vanusa", conversa: c, modelo: "anthropic/claude-haiku-5-5", custo: 9 });
  await g.registrar({ pessoa: "gustavo", modelo: "x", custo: Number.NaN });
  assert.deepEqual(await g.resumo("gustavo", { conversa: c }), { mes: 1.75, claudeMes: 1.5, conversa: 0.75 });
  assert.deepEqual(await g.resumo("gustavo", { agora: Date.now() + 40 * 86400000 }), { mes: 0, claudeMes: 0, conversa: 0 });
});
