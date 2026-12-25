import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { criarPorteiro, decidirPermissao, hojeEmSaoPaulo, liberacoesVencidas, modoDaTool, toolsLiberadas, vigente } from "./permissoes.mjs";

// 19 Oct 2026, 12h in São Paulo.
const AGORA = Date.parse("2026-10-19T15:00:00Z");
const pessoas = {
  gustavo: { dono: true },
  ana: {
    liberado: [
      { tool: "composio__GMAIL_SEND_EMAIL", modo: "escrita", ate: "2026-12-31" },
      { tool: "composio__GMAIL_FETCH_EMAILS", modo: "leitura" },
      { tool: "composio__GOOGLEDRIVE_UPLOAD_FILE", modo: "leitura" },
      { tool: "composio__GMAIL_CREATE_EMAIL_DRAFT", modo: "escrita", ate: "2026-10-18" },
    ],
  },
  bia: {},
};
const decidir = (agente, toolName, params = {}, agora = AGORA) => decidirPermissao({ pessoas, agente, toolName, params, agora });

test("today in São Paulo turns day at 3h UTC", () => {
  assert.equal(hojeEmSaoPaulo(Date.parse("2026-10-20T02:59:00Z")), "2026-10-19");
  assert.equal(hojeEmSaoPaulo(Date.parse("2026-10-20T03:00:00Z")), "2026-10-20");
});

test("validity holds until end of day; without validity, always holds", () => {
  assert.equal(vigente({ ate: "2026-10-19" }, AGORA), true);
  assert.equal(vigente({ ate: "2026-10-18" }, AGORA), false);
  assert.equal(vigente({}, AGORA), true);
});

test("tool mode: write verb, brain propor, write and edit and risky browser click are write", () => {
  assert.equal(modoDaTool("composio__GMAIL_SEND_EMAIL"), "escrita");
  assert.equal(modoDaTool("composio__GMAIL_FETCH_EMAILS"), "leitura");
  assert.equal(modoDaTool("brain_ana__propor"), "escrita");
  assert.equal(modoDaTool("brain_ana__ler"), "leitura");
  assert.equal(modoDaTool("write"), "escrita");
  assert.equal(modoDaTool("read"), "leitura");
  assert.equal(modoDaTool("playwright__browser_click", { element: "botão Enviar" }), "escrita");
  assert.equal(modoDaTool("playwright__browser_snapshot"), "leitura");
});

test("owner passes everything; own tools and OpenClaw ones pass for all", () => {
  assert.equal(decidir("gustavo", "composio__GMAIL_SEND_EMAIL").passa, true);
  assert.equal(decidir("gustavo", "playwright__browser_click", { element: "Enviar" }).passa, true);
  for (const tool of ["read", "write", "web_search", "brain_bia__ler", "brain_bia__propor"]) assert.equal(decidir("bia", tool).passa, true, tool);
});

test("profile outside registry (reflection, tests) passes: config limits", () => {
  assert.equal(decidir("reflexao", "composio__GMAIL_SEND_EMAIL").passa, true);
  assert.equal(decidir(undefined, "composio__GMAIL_SEND_EMAIL").passa, true);
});

test("collaborator without exception uses no integration or browser", () => {
  const r = decidir("bia", "composio__GMAIL_FETCH_EMAILS");
  assert.equal(r.passa, false);
  assert.match(r.motivo, /não tem liberação/);
  assert.equal(r.modo, "leitura");
  assert.equal(decidir("bia", "playwright__browser_snapshot").passa, false);
});

test("current exception releases; write over read exception barred; expired barred with date", () => {
  assert.deepEqual(decidir("ana", "composio__GMAIL_SEND_EMAIL"), { passa: true, modo: "escrita" });
  assert.deepEqual(decidir("ana", "composio__gmail_fetch_emails"), { passa: true, modo: "leitura" });
  const soLeitura = decidir("ana", "composio__GOOGLEDRIVE_UPLOAD_FILE");
  assert.equal(soLeitura.passa, false);
  assert.match(soLeitura.motivo, /só de leitura/);
  const vencida = decidir("ana", "composio__GMAIL_CREATE_EMAIL_DRAFT");
  assert.equal(vencida.passa, false);
  assert.match(vencida.motivo, /venceu em 18\/10\/2026/);
  // The day after the end, the 31/12 one also expires.
  assert.equal(decidir("ana", "composio__GMAIL_SEND_EMAIL", {}, Date.parse("2027-01-01T12:00:00Z")).passa, false);
});

test("toolsLiberadas: only current and with mode covering tool, for config", () => {
  assert.deepEqual(toolsLiberadas(pessoas.ana, AGORA), ["composio__GMAIL_SEND_EMAIL", "composio__GMAIL_FETCH_EMAILS"]);
  assert.deepEqual(toolsLiberadas(pessoas.bia, AGORA), []);
});

function porteiroDeTeste({ ler = () => pessoas, falhar = false } = {}) {
  const gravados = [];
  const uso = { registrar: async (e) => { if (falhar) throw new Error("banco fora"); gravados.push(e); } };
  return { p: criarPorteiro({ pessoas: ler, uso, agora: () => AGORA }), gravados };
}

test("porteiro bars without grant and records barred with arguments, which log reduces to hash", async () => {
  const { p, gravados } = porteiroDeTeste();
  const r = await p.antes({ agente: "bia", toolName: "composio__GMAIL_SEND_EMAIL", params: { to: "x@y" } });
  assert.equal(r.block, true);
  assert.match(r.blockReason, /não tem liberação/);
  assert.deepEqual(gravados, [{ pessoa: "bia", tipo: "tool", alvo: "composio__GMAIL_SEND_EMAIL", modo: "escrita", resultado: "barrado", args: { to: "x@y" }, destino: "x@y" }]);
  assert.equal(await p.antes({ agente: "ana", toolName: "composio__GMAIL_SEND_EMAIL", params: {} }), undefined);
  assert.equal(gravados.length, 1);
});

test("porteiro records tool end as ok or erro, only counting tools", async () => {
  const { p, gravados } = porteiroDeTeste();
  await p.depois({ agente: "ana", toolName: "brain_ana__ler", params: { caminho: "MEMORY.md" } });
  await p.depois({ agente: "ana", toolName: "composio__GMAIL_SEND_EMAIL", params: {}, error: "falhou" });
  await p.depois({ agente: "ana", toolName: "read", params: {} });
  await p.depois({ toolName: "brain_ana__ler", params: {} });
  assert.deepEqual(gravados.map((g) => [g.alvo, g.modo, g.resultado]), [["brain_ana__ler", "leitura", "ok"], ["composio__GMAIL_SEND_EMAIL", "escrita", "erro"]]);
});

test("porteiro uses approval hook mark: block becomes barred, not error, and mark counts once", async () => {
  const gravados = [];
  const barrados = new Set(["run-1:composio__GMAIL_SEND_EMAIL"]);
  const p = criarPorteiro({ pessoas: () => pessoas, uso: { registrar: async (e) => gravados.push(e) }, barrados, agora: () => AGORA });
  await p.depois({ agente: "ana", toolName: "composio__GMAIL_SEND_EMAIL", params: {}, error: "barrada", runId: "run-1" });
  await p.depois({ agente: "ana", toolName: "composio__GMAIL_SEND_EMAIL", params: {}, error: "falhou de verdade", runId: "run-1" });
  assert.deepEqual(gravados.map((g) => g.resultado), ["barrado", "erro"]);
  assert.equal(barrados.size, 0);
});

test("porteiro: log down does not change decision; unreadable people registry closes only what comes from outside", async () => {
  const { p } = porteiroDeTeste({ falhar: true });
  assert.equal((await p.antes({ agente: "bia", toolName: "composio__GMAIL_FETCH_EMAILS", params: {} })).block, true);
  await p.depois({ agente: "ana", toolName: "brain_ana__ler", params: {} });
  const ilegivel = porteiroDeTeste({ ler: () => { throw new Error("json quebrado"); } }).p;
  assert.equal((await ilegivel.antes({ agente: "gustavo", toolName: "composio__GMAIL_FETCH_EMAILS", params: {} })).block, true);
  assert.equal((await ilegivel.antes({ agente: "gustavo", toolName: "playwright__browser_snapshot", params: {} })).block, true);
  assert.equal(await ilegivel.antes({ agente: "gustavo", toolName: "brain_gustavo__ler", params: {} }), undefined);
  assert.equal(await ilegivel.antes({ agente: "gustavo", toolName: "web_search", params: {} }), undefined);
});

test("plugin hooks porteiro before approval hook: barred here opens no yes request", () => {
  const plugin = readFileSync(new URL("../agente/plugin/index.js", import.meta.url), "utf8");
  const porteiro = plugin.indexOf("p.antes({ agente: p.pessoaDe(ctx)");
  const aprovacao = plugin.indexOf("a.precisaDeSim(ev.toolName, ev.params)");
  assert.ok(porteiro > 0 && aprovacao > porteiro);
  assert.ok(plugin.includes('api.on("after_tool_call", async'));
});

test("liberacoesVencidas lists person, tool and date", () => {
  assert.deepEqual(liberacoesVencidas(pessoas, AGORA), [{ pessoa: "ana", tool: "composio__GMAIL_CREATE_EMAIL_DRAFT", ate: "2026-10-18" }]);
});

test("I5: own person agent adapter and their timesheet pass without grant; another's does not", () => {
  for (const tool of ["composio_ana--financas__GMAIL_SEND_EMAIL", "composio_ana--financas__GMAIL_FETCH_EMAILS", "timesheet_ana__listar", "timesheet_ana__acao_lancar"])
    assert.equal(decidir("ana", tool).passa, true, tool);
  // write stays write: the owner's "yes" comes from the approval hook
  assert.equal(decidir("ana", "composio_ana--financas__GMAIL_SEND_EMAIL").modo, "escrita");
  assert.equal(decidir("ana", "composio_ana--financas__GMAIL_FETCH_EMAILS").modo, "leitura");
  assert.equal(decidir("ana", "timesheet_ana__acao_lancar").modo, "escrita");
  for (const tool of ["composio_bia--financas__X", "composio_bia__GMAIL_FETCH_EMAILS", "timesheet_bia__listar", "composio_ana__GMAIL_FETCH_EMAILS", "composio_anabela--x__GMAIL_FETCH_EMAILS", "timesheet_gustavo__listar", "composio_ana--__X"])
    assert.equal(decidir("ana", tool).passa, false, tool);
});

test("I5: by porteiro, ana agent tool passes and bia's stays barred", async () => {
  const porteiro = criarPorteiro({ pessoas: () => pessoas, uso: { registrar: async () => {} }, agora: () => AGORA });
  assert.equal(await porteiro.antes({ agente: "ana", toolName: "composio_ana--financas__GMAIL_SEND_EMAIL", params: {} }), undefined);
  assert.equal(await porteiro.antes({ agente: "ana", toolName: "timesheet_ana__listar", params: {} }), undefined);
  assert.equal((await porteiro.antes({ agente: "ana", toolName: "composio_bia--financas__X", params: {} })).block, true);
});
