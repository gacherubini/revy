import test from "node:test";
import assert from "node:assert/strict";
import { avaliarCI, estadoDosTestes, semSuperados, separarComentarios } from "./watchdog-rules.mjs";

const run = (id, status, conclusao, tentativa = 1) => ({ id, nome: `r${id}`, status, conclusao, tentativa });

test("without runs: nothing", () => assert.deepEqual(avaliarCI({ runs: [] }), { acao: "nada", ids: [] }));
test("run in progress: waits, even with another failed", () => {
  assert.equal(avaliarCI({ runs: [run(1, "in_progress", null), run(2, "completed", "failure")], rerun: new Map() }).acao, "esperar");
});
test("failure without rerun: reruns only failed", () => {
  assert.deepEqual(avaliarCI({ runs: [run(1, "completed", "failure"), run(2, "completed", "success")], rerun: new Map() }), { acao: "rodar-de-novo", ids: [1] });
});
test("failure with attempt 2 and id in rerun: returns", () => {
  assert.deepEqual(avaliarCI({ runs: [run(1, "completed", "failure", 2)], rerun: new Map([[1, "ok"]]) }), { acao: "voltar", ids: [1] });
});
test("id in rerun, attempt 1: waits; with failed rerun: returns", () => {
  const runs = [run(1, "completed", "failure", 1)];
  assert.equal(avaliarCI({ runs, rerun: new Map([[1, "ok"]]) }).acao, "esperar");
  assert.deepEqual(avaliarCI({ runs, rerun: new Map([[1, "falhou"]]) }), { acao: "voltar", ids: [1] });
});
test("podeRodarDeNovo false: returns right away", () => {
  assert.deepEqual(avaliarCI({ runs: [run(1, "completed", "timed_out")], rerun: new Map(), podeRodarDeNovo: false }), { acao: "voltar", ids: [1] });
});
test("success and skipped: nothing", () => {
  assert.equal(avaliarCI({ runs: [run(1, "completed", "success"), run(2, "completed", "skipped")], rerun: new Map() }).acao, "nada");
});

test("separarComentarios: owner, third parties, seen and empty", () => {
  const c = (id, autor, texto = "oi", bot = false) => ({ id, autor, bot, texto, url: "u", local: null });
  const r = separarComentarios(
    [c(1, "GustavoCardoso"), c(2, "github-actions[bot]", "x", true), c(3, "fulano"), c(4, "fulano"), c(5, "fulano", "   ")],
    { vistos: new Set([4]), eu: "gustavocardoso" },
  );
  assert.deepEqual(r.doDono.map((x) => x.id), [1]);
  assert.deepEqual(r.deTerceiros.map((x) => x.id), [2, 3]);
});

test("separarComentarios: without eu, without author or bot with owner login go to third parties", () => {
  const c = (id, autor, bot = false) => ({ id, autor, bot, texto: "oi", url: "u", local: null });
  const sem = separarComentarios([c(1, ""), c(2, null)], { vistos: new Set(), eu: "" });
  assert.deepEqual(sem.doDono, []);
  assert.deepEqual(sem.deTerceiros.map((x) => x.id), [1, 2]);
  const semAutor = separarComentarios([c(3, null), c(4, "")], { vistos: new Set(), eu: "gustavocardoso" });
  assert.deepEqual(semAutor.doDono, []);
  const bot = separarComentarios([c(5, "gustavocardoso", true)], { vistos: new Set(), eu: "gustavocardoso" });
  assert.deepEqual(bot.doDono, []);
  assert.deepEqual(bot.deTerceiros.map((x) => x.id), [5]);
  assert.equal(separarComentarios([c(6, "x")], { eu: undefined }).doDono.length, 0);
});
test("partial avaliarCI: one decided and one waiting: wait", () => {
  const runs = [run(1, "completed", "failure", 2), run(2, "completed", "failure", 1)];
  assert.equal(avaliarCI({ runs, rerun: new Map([[1, "ok"], [2, "ok"]]) }).acao, "esperar");
});
test("partial avaliarCI: one already rerunning and one new failed: reruns only new", () => {
  const runs = [run(1, "completed", "failure", 2), run(2, "completed", "failure", 1)];
  assert.deepEqual(avaliarCI({ runs, rerun: new Map([[1, "ok"]]) }), { acao: "rodar-de-novo", ids: [2] });
});
test("avaliarCI: run in rerun still queued or in_progress waits without new rerun", () => {
  for (const status of ["queued", "in_progress"]) {
    const r = avaliarCI({ runs: [{ id: 1, nome: "r", status, conclusao: null, tentativa: 2 }], rerun: new Map([[1, "ok"]]) });
    assert.deepEqual(r, { acao: "esperar", ids: [] });
  }
});

const T0 = Date.parse("2026-12-25T12:00:00Z");
const testes = (runs, x = {}) => { const { estado, pode } = estadoDosTestes({ runs, configurado: true, enviadoEm: T0, agora: T0 + 60_000, ...x }); return [estado, pode]; };
test("PR tests: green only when all ended well; running, red and unfinished do not let it go", () => {
  assert.deepEqual(testes([run(1, "completed", "success"), run(2, "completed", "skipped"), run(3, "completed", "neutral")]), ["verdes", true]);
  assert.deepEqual(testes([run(1, "completed", "success"), run(2, "in_progress", null)]), ["rodando", false]);
  assert.deepEqual(testes([run(1, "completed", "success"), run(2, "completed", "failure")]), ["vermelhos", false]);
  for (const c of ["cancelled", "action_required", "stale", null]) assert.deepEqual(testes([run(1, "completed", "success"), run(2, "completed", c)]), ["parados", false], String(c));
  assert.deepEqual(testes([run(1, "waiting", null)]), ["parados", false], "à espera de aprovação");
});
test("PR tests: without tests only when the repo has none, or none began 10 minutes after the push; a failed read never counts", () => {
  const MIN = 60_000;
  assert.deepEqual(testes([], { configurado: false }), ["sem-testes", true]);
  assert.deepEqual(testes([], { agora: T0 + 9 * MIN }), ["rodando", false]);
  assert.deepEqual(testes([], { agora: T0 + 11 * MIN }), ["sem-testes", true]);
  assert.deepEqual(testes([], { configurado: null, agora: T0 + 60 * MIN }), ["nao-sei", false]);
  assert.deepEqual(testes(null, { configurado: false, agora: T0 + 60 * MIN }), ["nao-sei", false]);
  assert.deepEqual(testes([], { enviadoEm: null, agora: T0 + 60 * MIN }), ["nao-sei", false], "sem saber quando foi enviado");
});
test("PR tests: green only from outside services waits up to 10 minutes for the Actions run that has not shown up; a red one doesn't wait", () => {
  const MIN = 60_000, cla = (conclusao) => ({ ...run("status-1", "completed", conclusao), fora: "" });
  assert.deepEqual(testes([cla("success")]), ["rodando", false]);
  assert.deepEqual(testes([cla("success")], { agora: T0 + 11 * MIN }), ["verdes", true], "a workflow that does not run on PRs");
  assert.deepEqual(testes([cla("success")], { configurado: false }), ["verdes", true], "no workflow to wait for");
  assert.deepEqual(testes([cla("success")], { configurado: null, agora: T0 + 60 * MIN }), ["nao-sei", false]);
  assert.deepEqual(testes([cla("success")], { enviadoEm: null, agora: T0 + 60 * MIN }), ["nao-sei", false]);
  assert.deepEqual(testes([cla("failure")]), ["vermelhos", false]);
  assert.deepEqual(testes([cla("success"), run(2, "completed", "success")]), ["verdes", true]);
});
test("semSuperados: a run that ended badly leaves only when a newer one of the same workflow and event passed", () => {
  const r = (id, conclusao, x = {}) => ({ ...run(id, conclusao ? "completed" : "in_progress", conclusao), fluxo: "9 pull_request", ...x }), ids = (...runs) => semSuperados(runs).map((x) => x.id);
  assert.deepEqual(ids(r(2, "success"), r(1, "cancelled")), [2]);
  assert.deepEqual(ids(r(1, "failure"), r(2, "success")), [2]);
  for (const c of ["skipped", "neutral", "failure", "cancelled", null]) assert.deepEqual(ids(r(1, "failure"), r(2, c)), [1, 2], `newer: ${c}`);
  assert.deepEqual(ids(r(1, "success"), r(2, "failure")), [1, 2], "the newer one failed");
  assert.deepEqual(ids(r(1, null), r(2, "success")), [1, 2], "still running");
  assert.deepEqual(ids(r(1, "failure"), r(2, "success", { fluxo: "9 push" })), [1, 2], "another event");
  assert.deepEqual(ids(r(1, "failure"), r(2, "success", { fluxo: "8 pull_request" })), [1, 2], "another workflow");
  assert.deepEqual(ids({ ...run("status-1", "completed", "failure"), fora: "" }, { ...run("status-2", "completed", "success"), fora: "" }), ["status-1", "status-2"], "outside services");
});
test("PR tests: while running, since when is the oldest one still running", () => {
  const r = (id, status, inicio) => ({ ...run(id, status, null), inicio });
  assert.equal(estadoDosTestes({ runs: [r(1, "in_progress", "2026-12-25T12:02:00Z"), r(2, "queued", "2026-12-25T12:01:00Z"), { ...run(3, "completed", "success"), inicio: "2026-12-25T11:00:00Z" }] }).desde, "2026-12-25T12:01:00Z");
  assert.equal(estadoDosTestes({ runs: [run(1, "completed", "success")] }).desde, null);
});

test("avaliarCI: a failed check of an outside service goes back to Dev, with no rerun; an Actions run beside it is rerun first", () => {
  const circle = { id: "status-1", status: "completed", conclusao: "failure", tentativa: 1, fora: "" };
  assert.deepEqual(avaliarCI({ runs: [circle] }), { acao: "voltar", ids: ["status-1"] });
  assert.deepEqual(avaliarCI({ runs: [circle, { id: 2, status: "completed", conclusao: "failure", tentativa: 1 }] }), { acao: "rodar-de-novo", ids: [2] });
});
