// Token per run of prospecting MCP: counts only while run is `rodando`, only hash in database.
import test from "node:test";
import assert from "node:assert/strict";
import { bancoDeTeste, semBanco } from "../tests/database-fixture.mjs";
import { configMcp, conferirToken, novoToken } from "./mcp.mjs";
import { abrirExecucao, fecharExecucao, recuperarExecucoes } from "./runs.mjs";

const comBanco = { skip: semBanco };

test("token only valid while execution runs, and database keeps only hash", comBanco, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const { id, token } = await abrirExecucao(banco, { agente: "vendas", pessoa: "ana" });
  assert.equal((await conferirToken(banco, id, token)).agente, "vendas");
  const { rows: [r] } = await banco.consultar("select estado, token_hash from prospeccao_rodadas where id = $1", [id]);
  assert.equal(r.estado, "rodando");
  assert.ok(r.token_hash && !r.token_hash.includes(token));

  assert.equal(await conferirToken(banco, id, novoToken()), null, "token de outra execução");
  assert.equal(await conferirToken(banco, id, ""), null);
  assert.equal(await conferirToken(banco, "1 or 1=1", token), null);

  await fecharExecucao(banco, id, "pronta");
  assert.equal(await conferirToken(banco, id, token), null, "depois do fim o token morre");
  const outra = await abrirExecucao(banco, { agente: "vendas" });
  await fecharExecucao(banco, outra.id, "interrompida");
  assert.equal(await conferirToken(banco, outra.id, outra.token), null);
});

test("one request at a time per agent: second gives 409; other agent and first's end release", comBanco, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const a = await abrirExecucao(banco, { agente: "vendas" });
  await assert.rejects(abrirExecucao(banco, { agente: "vendas" }), (e) => e.status === 409 && e.message === "Este agente está ocupado com outra conversa. Espere ele terminar e mande de novo.");
  await abrirExecucao(banco, { agente: "outras" });
  await fecharExecucao(banco, a.id);
  await abrirExecucao(banco, { agente: "vendas" });
});

test("configMcp: token only inside config file, never in argv", () => {
  const cfg = configMcp({ execucao: 7, token: "SEGREDO-123", porta: 4321, perfil: "dono", raiz: "/w", motor: "/m", node: "node" });
  assert.deepEqual(Object.keys(cfg), ["prospeccao_agente"]);
  const s = cfg.prospeccao_agente;
  assert.ok(!JSON.stringify(s.args).includes("SEGREDO-123"));
  assert.equal(s.env.PROSPECCAO_TOKEN, "SEGREDO-123");
  assert.equal(s.env.PROSPECCAO_EXECUCAO, "7");
  assert.equal(s.env.PROSPECCAO_PORTA, "4321");
  assert.deepEqual(Object.keys(configMcp({ execucao: 1, token: "x", porta: 1, perfil: "construtor", motor: "/m" })), ["rodada"]);
});

test("orphan execution: recuperarExecucoes closes what stayed running, erases hash and releases next request", comBanco, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const velha = await abrirExecucao(banco, { agente: "vendas", pessoa: "ana" });
  await assert.rejects(abrirExecucao(banco, { agente: "vendas" }), (e) => e.status === 409);
  assert.equal(await recuperarExecucoes(banco), 1);
  const { rows: [r] } = await banco.consultar("select estado, token_hash, fim from prospeccao_rodadas where id = $1", [velha.id]);
  assert.deepEqual([r.estado, r.token_hash, r.fim !== null], ["interrompida", null, true]);
  assert.equal(await conferirToken(banco, velha.id, velha.token), null, "o token antigo é recusado");
  const nova = await abrirExecucao(banco, { agente: "vendas" });
  assert.equal((await conferirToken(banco, nova.id, nova.token)).agente, "vendas");
});

test("token not valid beyond chat max time, even with execution still running", comBanco, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const { id, token } = await abrirExecucao(banco, { agente: "vendas" });
  await banco.consultar("update prospeccao_rodadas set inicio = now() - interval '40 minutes' where id = $1", [id]);
  assert.ok(await conferirToken(banco, id, token), "turno do chat de 40 min: o token ainda vale (teto de 2 h)");
  await banco.consultar("update prospeccao_rodadas set inicio = now() - interval '3 hours' where id = $1", [id]);
  assert.equal(await conferirToken(banco, id, token), null);
});

test("reply round token valid only 31 min (executor cuts at 25)", comBanco, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const { id, token } = await abrirExecucao(banco, { agente: "vendas", tipo: "respostas" });
  await banco.consultar("update prospeccao_rodadas set inicio = now() - interval '40 minutes' where id = $1", [id]);
  assert.equal(await conferirToken(banco, id, token), null);
});

test("fecharExecucao with invalid state closes as interrupted instead of throwing", comBanco, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const { id, token } = await abrirExecucao(banco, { agente: "vendas" });
  assert.equal(await fecharExecucao(banco, id, "quebrou"), true);
  const { rows: [r] } = await banco.consultar("select estado from prospeccao_rodadas where id = $1", [id]);
  assert.equal(r.estado, "interrompida");
  assert.equal(await conferirToken(banco, id, token), null);
});

test("abrirExecucao closes old running one of same agent (failed closing) and does not give 409 forever", comBanco, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const velha = await abrirExecucao(banco, { agente: "vendas" });
  await banco.consultar("update prospeccao_rodadas set inicio = now() - interval '3 hours' where id = $1", [velha.id]);
  const nova = await abrirExecucao(banco, { agente: "vendas" });
  const { rows: [r] } = await banco.consultar("select estado, token_hash from prospeccao_rodadas where id = $1", [velha.id]);
  assert.deepEqual([r.estado, r.token_hash], ["interrompida", null]);
  assert.ok(nova.id !== velha.id);
  await assert.rejects(abrirExecucao(banco, { agente: "vendas" }), (e) => e.status === 409, "a recente continua valendo");
});
