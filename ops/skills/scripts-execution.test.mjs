import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { conferir, decidir, ehRodar, registroEmMemoria } from "../approval/approval.mjs";
import { EXECUCOES_COM_SIM } from "../approval/routines.mjs";
import { RECUSA, aprovadasDoScript, contarScript, executar, liberarScript, ponteDaPessoa, revogarScript, simDoScript } from "./scripts-execution.mjs";
import { estadoDosScripts, registrarAprovacao } from "./scripts.mjs";
import { usarUso, usoEmMemoria } from "../operations/usage-log.mjs";

function raizCom(decl, codigo) {
  const raiz = mkdtempSync(join(tmpdir(), "raiz-"));
  mkdirSync(join(raiz, "Skills", "demo", "scripts"), { recursive: true });
  writeFileSync(join(raiz, "Skills", "demo", "SKILL.md"), `---\nname: demo\nscripts: ${JSON.stringify(decl)}\n---\n`);
  writeFileSync(join(raiz, "Skills", "demo", "scripts", "a.mjs"), `const { entrada, ponte, responder } = await import(process.argv[2]);\n${codigo}\n`);
  return raiz;
}
const n1 = [{ acao: "a", nivel: 1 }];
const n2 = [{ acao: "a", nivel: 2, tools: ["composio__LISTAR", "composio__ENVIAR"] }];
const n3 = [{ acao: "a", nivel: 3 }];

test("executar: returns JSON and records use as read", async () => {
  const raiz = raizCom(n1, "const e = await entrada(); responder({ dobro: e.x * 2 });");
  const uso = usoEmMemoria(); usarUso(raiz, uso);
  const t = await executar(raiz, { pessoa: "ana", skill: "demo", acao: "a", entrada: { x: 3 } });
  assert.deepEqual(JSON.parse(t), { dobro: 6 });
  const [l] = await uso.daPessoa("ana");
  assert.deepEqual([l.alvo, l.tipo, l.modo, l.resultado], ["demo/a", "script", "leitura", "ok"]);
});

test("executar: script error and missing skill become text and use", async () => {
  const raiz = raizCom(n1, "throw new Error('boom');");
  const uso = usoEmMemoria(); usarUso(raiz, uso);
  assert.match(await executar(raiz, { pessoa: "ana", skill: "demo", acao: "a", entrada: {} }), /^Erro no script: /);
  assert.match(await executar(raiz, { pessoa: "ana", skill: "nada", acao: "a", entrada: {} }), /Skill inexistente/);
  assert.deepEqual((await uso.daPessoa("ana")).map((l) => l.resultado).reverse(), ["erro", "barrado"]);
});

test("executar: big output cut", async () => {
  const raiz = raizCom(n1, "responder({ t: 'x'.repeat(50000) });");
  usarUso(raiz, usoEmMemoria());
  const t = await executar(raiz, { pessoa: "ana", skill: "demo", acao: "a", entrada: {} });
  assert.ok(t.length < 20_100 && /cortado/.test(t));
});

test("level 2: injected bridge answers; refused tool becomes error and barred use", async () => {
  const raiz = raizCom(n2, "await entrada(); const h = await ponte('composio__LISTAR', {}); responder({ h });");
  const uso = usoEmMemoria(); usarUso(raiz, uso);
  const ok = await executar(raiz, { pessoa: "ana", skill: "demo", acao: "a", entrada: {}, ponte: async () => [1, 2] });
  assert.deepEqual(JSON.parse(ok), { h: [1, 2] });
  const raiz2 = raizCom(n2, "await entrada(); await ponte('composio__ENVIAR', {}); responder({});");
  usarUso(raiz2, uso);
  const bloqueado = ponteDaPessoa(raiz2, "ana", { pessoas: { ana: {} }, clienteIntegracao: () => assert.fail("não deveria chamar") });
  assert.match(await executar(raiz2, { pessoa: "ana", skill: "demo", acao: "a", entrada: {}, ponte: bloqueado }), /Erro no script/);
  assert.equal((await uso.daPessoa("ana"))[0].resultado, "barrado");
});

test("bridge: read only, only who may, only listed", async () => {
  const raiz = mkdtempSync(join(tmpdir(), "raiz-"));
  const chamadas = [];
  const integracoes = { composio: { modo: "leitura", url: "${U}", headers: {}, tools: ["GMAIL_FETCH_EMAILS"] }, outra: { url: "${U}", tools: ["LISTAR", "ENVIAR"] } };
  const clienteIntegracao = (nome) => ({ executar: async (n) => { chamadas.push(`${nome}__${n}`); return { structuredContent: { ok: 1 } }; } });
  const pessoas = { ana: {}, bia: { dono: true }, cris: {} };
  const ponte = (p) => ponteDaPessoa(raiz, p, { pessoas, integracoes, clienteIntegracao });
  for (const [p, tool] of [["cris", "composio__GMAIL_FETCH_EMAILS"], ["ana", "composio__GMAIL_FETCH_EMAILS"], ["bia", "composio__GMAIL_SEND_EMAIL"], ["bia", "naoexiste__x"], ["bia", "semseparador"], ["bia", "outra__ENVIAR"]]) {
    await assert.rejects(ponte(p)(tool, {}), new RegExp(RECUSA), `${p} ${tool}`);
  }
  assert.deepEqual(await ponte("bia")("composio__GMAIL_FETCH_EMAILS", {}), { ok: 1 });
  assert.deepEqual(chamadas, ["composio__GMAIL_FETCH_EMAILS"]);
});

const aprovacoes = [{ por: "vanusa", papel: "dono", quando: "2026-10-23T12:00:00.000Z" }, { por: "gustavo", papel: "dono+desenvolvedor", quando: "2026-10-23T12:01:00.000Z" }];
const aprovar = (raiz) => registrarAprovacao(raiz, "demo", "a", { proposta: "p1", aprovacoes, agora: Date.parse("2026-10-23T12:01:00Z") });
const rodar = (raiz) => { usarUso(raiz, usoEmMemoria()); return executar(raiz, { pessoa: "gustavo", skill: "demo", acao: "a", entrada: {} }); };

test("level 3: without current version approval neither runs nor asks yes", async () => {
  const raiz = raizCom(n3, "responder({ ok: true });");
  assert.equal(simDoScript(raiz, "demo", "a", {}), null);
  assert.match(await rodar(raiz), /não foi aprovada/);
  aprovar(raiz);
  assert.match(await rodar(raiz), /"ok": true/);
  writeFileSync(join(raiz, "Skills", "demo", "scripts", "a.mjs"), "// editado fora da fila\n");
  assert.match(await rodar(raiz), /não foi aprovada/);
});

test("level 3: changing declared keys also drops approval", () => {
  const raiz = raizCom(n3, "responder({});");
  aprovar(raiz);
  assert.ok(simDoScript(raiz, "demo", "a", {}));
  writeFileSync(join(raiz, "Skills", "demo", "SKILL.md"), `---\nname: demo\nscripts: ${JSON.stringify([{ acao: "a", nivel: 3, chaves: ["RD_TOKEN"] }])}\n---\n`);
  assert.equal(simDoScript(raiz, "demo", "a", {}), null);
  assert.equal(estadoDosScripts(raiz, "demo")[0].aprovacao, null);
});

test("level 3: revoking cuts until new approval; only owner revokes", async () => {
  const raiz = raizCom(n3, "responder({});");
  aprovar(raiz);
  assert.throws(() => revogarScript(raiz, "demo", "a", { por: "ana", ehDono: (p) => p === "gustavo" }), /só um dono/);
  revogarScript(raiz, "demo", "a", { por: "gustavo", ehDono: (p) => p === "gustavo", agora: Date.parse("2026-10-24T09:00:00Z") });
  assert.match(await rodar(raiz), /revogado por @gustavo em 2026-10-24/);
  assert.equal(simDoScript(raiz, "demo", "a", {}), null);
  aprovar(raiz);
  assert.equal(estadoDosScripts(raiz, "demo")[0].bloqueio, null);
});

test("scripts status: who approved, count and what passes alone", () => {
  const raiz = raizCom(n3, "responder({});");
  aprovar(raiz);
  for (let i = 0; i < EXECUCOES_COM_SIM; i++) contarScript(raiz, "demo", "a");
  const [e] = estadoDosScripts(raiz, "demo");
  assert.equal(e.aprovadas, EXECUCOES_COM_SIM);
  assert.equal(e.passaSozinho, true);
  assert.deepEqual(e.aprovacao.por.map((a) => a.por), ["vanusa", "gustavo"]);
  assert.equal(e.aprovacao.proposta, "p1");
  assert.deepEqual(estadoDosScripts(raizCom(n1, ""), "demo"), [{ acao: "a", nivel: 1, tools: [], chaves: [] }]);
});

test("level 3: asks yes up to 5 runs; release and code version", async () => {
  const raiz = raizCom(n3, "responder({});");
  const dono = { por: "gustavo", ehDono: (p) => p === "gustavo" };
  assert.throws(() => liberarScript(raiz, "demo", "a", dono), /não foi aprovada/);
  aprovar(raiz);
  assert.deepEqual(simDoScript(raiz, "demo", "a", { x: 1 }).detalhes.at(-1), ["Chaves", "nenhuma"]);
  assert.equal(simDoScript(raiz, "demo", "inexistente", {}), null);
  assert.throws(() => liberarScript(raiz, "demo", "a", dono), /faltam execuções aprovadas: 0 de 5/);
  for (let i = 0; i < EXECUCOES_COM_SIM - 1; i++) contarScript(raiz, "demo", "a");
  assert.ok(simDoScript(raiz, "demo", "a", {}));
  assert.throws(() => liberarScript(raiz, "demo", "a", { ...dono, por: "ana" }), /só um dono/);
  contarScript(raiz, "demo", "a");
  assert.equal(simDoScript(raiz, "demo", "a", {}), null); // after 5, passes by itself (same as routines)
  liberarScript(raiz, "demo", "a", dono);
  writeFileSync(join(raiz, "Skills", "demo", "scripts", "a.mjs"), "// outro código\n");
  assert.equal(simDoScript(raiz, "demo", "a", {}), null); // new version without approval: barred, without card
  aprovar(raiz);
  assert.ok(simDoScript(raiz, "demo", "a", {}));
  assert.equal(aprovadasDoScript(raiz, "demo", "a"), 0);
  // levels 1 and 2 never ask yes
  assert.equal(simDoScript(raizCom(n1, ""), "demo", "a", {}), null);
  assert.equal(simDoScript(raizCom(n2, ""), "demo", "a", {}), null);
});

test("hook: level 3 brain_<person>__rodar becomes request, passes once after yes; without yes passes directly", async () => {
  assert.ok(ehRodar("brain_ana__rodar") && ehRodar("brain__rodar") && !ehRodar("brain_ana__ler"));
  const raiz = raizCom(n3, "responder({});");
  aprovar(raiz);
  const reg = registroEmMemoria();
  const chamada = { agente: "ana", chave: "k", sessao: "s", toolName: "brain_ana__rodar", params: { skill: "demo", acao: "a", entrada: {} }, sim: simDoScript(raiz, "demo", "a", {}) };
  const a = await conferir(reg, chamada, 1000);
  assert.equal(a.passa, false);
  assert.equal(a.aprovacao.titulo, "Ensaiar o script demo/a (primeira vez: não muda nada)");
  await decidir(reg, { id: a.aprovacao.id, agente: "ana", decisao: "aceitar" }, 1001);
  const b = await conferir(reg, chamada, 1002);
  assert.equal(b.passa, true);
  assert.equal((await conferir(reg, chamada, 1003)).passa, false);
  assert.equal((await conferir(reg, { ...chamada, sim: null }, 1004)).passa, true);
});

// Composio bridge with people module: script only uses account the person running it may use.
function composioFalsa({ ligado = true, registro }) {
  const raiz = mkdtempSync(join(tmpdir(), "raiz-"));
  mkdirSync(join(raiz, "config"), { recursive: true });
  if (ligado) writeFileSync(join(raiz, "config", "cliente.json"), JSON.stringify({ modulos: { pessoas: true } }));
  if (registro) writeFileSync(join(raiz, "config", "composio-contas.json"), JSON.stringify({ migrado: true, contas: registro, pendentes: [] }));
  const executadas = [];
  const buscar = async (_url, o) => {
    const m = JSON.parse(o.body);
    const result = m.method === "tools/call" ? (executadas.push(m.params.arguments.tools[0]), { structuredContent: { ok: 1 } }) : {};
    return { ok: true, status: 200, headers: new Headers(), text: async () => JSON.stringify({ jsonrpc: "2.0", id: m.id, result }) };
  };
  const integracoes = { composio: { modo: "leitura", url: "${COMPOSIO_URL}", headers: {}, tools: ["GMAIL_FETCH_EMAILS"] } };
  const pessoas = { bia: { dono: true }, cris: { dono: true }, ana: {} };
  const ponte = (p) => ponteDaPessoa(raiz, p, { pessoas, integracoes, buscar, env: { COMPOSIO_URL: "http://fake" } });
  return { ponte, executadas };
}
const C = (dona, apelido) => ({ toolkit: "gmail", dona, apelido });

test("Composio bridge, people on: with one allowed account uses only it, never another owner's", async () => {
  const { ponte, executadas } = composioFalsa({ registro: { g_emp: C("empresa", "Contato"), g_cris: C("cris", "Da Cris") } });
  assert.deepEqual(await ponte("bia")("composio__GMAIL_FETCH_EMAILS", {}), { ok: 1 });
  assert.equal(executadas[0].account, "g_emp");
  await assert.rejects(ponte("bia")("composio__GMAIL_FETCH_EMAILS", { conta: "Da Cris" }), /não liberada/i);
  assert.equal(executadas.length, 1);
});

test("Composio bridge, people on: with several and no choice uses company one if single; else asks `conta`", async () => {
  const { ponte, executadas } = composioFalsa({ registro: { g_emp: C("empresa", "Contato"), g_bia: C("bia", "Da Bia"), g_emp2: C("empresa", "Vendas") } });
  await assert.rejects(ponte("bia")("composio__GMAIL_FETCH_EMAILS", {}), /conta/);
  assert.equal(executadas.length, 0);
  await ponte("bia")("composio__GMAIL_FETCH_EMAILS", { conta: "Da Bia" });
  assert.equal(executadas[0].account, "g_bia");
  const so = composioFalsa({ registro: { g_emp: C("empresa", "Contato"), g_bia: C("bia", "Da Bia") } });
  await so.ponte("bia")("composio__GMAIL_FETCH_EMAILS", {});
  assert.equal(so.executadas[0].account, "g_emp");
  assert.equal(so.executadas.length, 1);
});

test("Composio bridge, people on: without allowed account refuses with clear error; collaborator refused", async () => {
  const { ponte, executadas } = composioFalsa({ registro: { g_cris: C("cris", "Da Cris"), g_sem: C(null, "Sem dona") } });
  await assert.rejects(ponte("bia")("composio__GMAIL_FETCH_EMAILS", {}), /nenhuma conta liberada/i);
  await assert.rejects(ponte("ana")("composio__GMAIL_FETCH_EMAILS", {}), new RegExp(RECUSA));
  assert.equal(executadas.length, 0);
});

test("Composio bridge, people off: call goes without `account`, as before", async () => {
  const { ponte, executadas } = composioFalsa({ ligado: false, registro: { g_cris: C("cris", "Da Cris") } });
  assert.deepEqual(await ponte("bia")("composio__GMAIL_FETCH_EMAILS", {}), { ok: 1 });
  assert.deepEqual(executadas[0], { tool_slug: "GMAIL_FETCH_EMAILS", arguments: {} });
});
