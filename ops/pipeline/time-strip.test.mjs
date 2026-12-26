import test from "node:test";
import assert from "node:assert/strict";
import { timeStrip } from "./time-strip.mjs";
import { ESPEROU, SAIU } from "./heavy-turn.mjs";
import { CARD, EVENTS, ev, at } from "./time-strip.sample.mjs";

const MIN = 60_000;
const sum = (s, role) => s.pieces.filter((p) => p.role === role).reduce((a, p) => a + p.to - p.from, 0);
const covers = (s) => {
  assert.equal(s.pieces.reduce((a, p) => a + p.to - p.from, 0), s.total);
  s.pieces.forEach((p, i) => { assert.ok(p.to > p.from, `piece ${i} is empty`); if (i) assert.equal(p.from, s.pieces[i - 1].to, `gap or overlap at ${i}`); });
};

test("real task: 2 h 20 min, 43 min waiting for the owner, the Dev 1 h 2 min", () => {
  const s = timeStrip(CARD, EVENTS, at("20:00:00"));
  covers(s);
  assert.equal(s.running, false);
  assert.deepEqual([Math.round(s.total / MIN), Math.round(sum(s, "you") / MIN), Math.round(sum(s, "dev") / MIN)], [140, 43, 62]);
  assert.deepEqual(s.pieces.map((p) => `${p.role}:${p.what}`), [
    "pm:grill", "pm:plan", "designer:design", "you:approval", "dev:part", "dev:part", "dev:part", "dev:part", "dev:part", "dev:part",
    "reviewer:review-back", "dev:fix-review", "reviewer:review-ok", "qa:qa-back", "dev:fix-qa", "reviewer:review-ok", "qa:qa-ok",
  ]);
  const fourth = s.pieces[7];
  assert.deepEqual(fourth.parts, { from: 4, to: 4, total: 6 });
  assert.equal(fourth.writing, at("14:59:35") - at("14:53:53"));
});

test("while it runs the last piece goes to now; waiting for approval and for an answer are the owner's", () => {
  const upTo = (time) => EVENTS.filter((e) => Date.parse(e.quando) <= at(time));
  const running = timeStrip({ ...CARD, estado: "fazendo" }, upTo("14:40:00"), at("14:40:00"));
  covers(running);
  assert.equal(running.running, true);
  assert.deepEqual([running.pieces.at(-1).role, running.pieces.at(-1).to, running.pieces.at(-1).writing], ["dev", at("14:40:00"), at("14:38:07") - at("14:33:16")]);
  const approval = timeStrip({ ...CARD, estado: "spec-para-aprovar" }, upTo("13:50:14"), at("14:00:14"));
  assert.deepEqual([approval.pieces.at(-1).role, approval.pieces.at(-1).to - approval.pieces.at(-1).from], ["you", 10 * MIN]);
  const asked = [ev("13:00:00", "etapa", { etapa: "grill" }), ev("13:01:00", "pergunta", { id: "q" }), ev("13:06:00", "resposta", { id: "q" })];
  const s = timeStrip({ criado: "2026-12-20T13:00:00Z", estado: "grill" }, asked, at("13:08:00"));
  assert.deepEqual(s.pieces.map((p) => [p.role, (p.to - p.from) / MIN]), [["pm", 1], ["you", 5], ["pm", 2]]);
});

test("asking for a change in the plan is the owner's time too", () => {
  const list = [ev("13:00:00", "etapa", { etapa: "produto" }), ev("13:02:00", "gasto", { etapa: "produto" }), ev("13:02:00", "concluida", { etapa: "produto" }), ev("13:12:00", "etapa", { etapa: "produto" }), ev("13:14:00", "concluida", { etapa: "produto" }), ev("13:20:00", "aprovado")];
  const s = timeStrip({ criado: "2026-12-20T13:00:00Z", estado: "na-fila" }, list, at("13:21:00"));
  assert.deepEqual(s.pieces.map((p) => p.role), ["pm", "you", "pm", "you", "idle"]);
});

test("queue, pause, limit, stop and crash are idle, and a stopped task does not keep growing", () => {
  const dev = (time) => ev(time, "etapa", { etapa: "dev" });
  const list = [dev("13:05:00"), ev("13:10:00", "parado"), ev("13:30:00", "retomado"), dev("13:31:00"), ev("13:40:00", "limite"), dev("14:00:00"), ev("14:05:00", "andamento"), ev("14:20:00", "recuperado"), dev("14:21:00"), ev("14:30:00", "travou")];
  const s = timeStrip({ criado: "2026-12-20T13:00:00Z", estado: "travou" }, list, at("19:00:00"));
  covers(s);
  assert.equal(s.running, false);
  assert.equal(s.pieces.at(-1).to, at("14:30:00"));
  assert.deepEqual(s.pieces.filter((p) => p.role === "idle").map((p) => p.what), ["queue", "paused", "queue", "limit", "crash"]);
  assert.equal(sum(s, "dev"), (5 + 9 + 5 + 9) * MIN);
});

test("old cards with only stage events still draw; with no stage at all there is nothing", () => {
  const s = timeStrip({ estado: "pr-pronta" }, [ev("13:00:00", "etapa", { etapa: "grill" }), ev("13:05:00", "etapa", { etapa: "dev" }), ev("13:30:00", "etapa", { etapa: "qa" }), ev("13:40:00", "pr")], at("15:00:00"));
  covers(s);
  assert.deepEqual(s.pieces.map((p) => [p.role, p.what]), [["pm", "grill"], ["dev", "code"], ["qa", "qa-ok"]]);
  assert.equal(timeStrip({ criado: "2026-12-20T13:00:00Z", estado: "na-fila" }, [], at("14:00:00")), null);
  assert.equal(timeStrip({}, [], at("14:00:00")), null);
});

const wait = (time, motivo = "vez") => ev(time, ESPEROU, { motivo }), over = (time, chegou = true) => ev(time, SAIU, { chegou });
const says = (s) => s.pieces.map((p) => `${p.role}:${p.what}:${(p.to - p.from) / MIN}${p.writing == null ? "" : `:${p.writing / MIN}`}`);
const DEV = [ev("13:00:00", "etapa", { etapa: "dev" })], C = { criado: "2026-12-20T13:00:00Z", estado: "fazendo" };

test("waiting for the heavy turn is idle, before the check, before QA and inside the Dev, and the pieces still add up", () => {
  const list = [...DEV, wait("13:05:00"), wait("13:07:00", "folga"), over("13:10:00"), ev("13:20:00", "gasto", { etapa: "dev" }), wait("13:20:00"), over("13:30:00"), ev("13:34:00", "checagem", { ok: true }), ev("13:34:00", "entregas", { de: 0, ate: 1, total: 1 }),
    ev("13:34:00", "etapa", { etapa: "qa" }), wait("13:34:01"), over("13:40:01"), ev("13:48:00", "gasto", { etapa: "qa" }), ev("13:48:00", "pr")];
  const s = timeStrip({ ...C, estado: "pr-pronta" }, list, at("15:00:00"));
  covers(s);
  assert.equal(s.total, 48 * MIN);
  assert.deepEqual(s.pieces.map((p) => `${p.role}:${p.what}`), ["dev:code", "idle:turn", "dev:code", "idle:turn", "dev:code", "idle:turn", "qa:qa-ok"]);
  assert.deepEqual(s.pieces.map((p) => Math.round((p.to - p.from) / MIN)), [5, 5, 10, 10, 4, 6, 8]);
  // Writing and testing split where they were: the last Dev piece is only the check.
  assert.deepEqual(s.pieces.filter((p) => p.role === "dev").map((p) => p.writing ?? null), [null, null, 0]);
});

test("a wait still open is the running piece; one closed by a crash, Stop, cancel or new stage ends there; a short one is not drawn", () => {
  const open = timeStrip(C, [...DEV, wait("13:05:00")], at("13:12:00"));
  assert.equal(open.running, true);
  assert.deepEqual(says(open), ["dev:code:5", "idle:turn:7"]);
  const crash = timeStrip(C, [...DEV, wait("13:05:00"), ev("13:15:00", "recuperado"), ev("13:16:00", "etapa", { etapa: "dev" })], at("13:20:00"));
  covers(crash);
  assert.deepEqual(crash.pieces.filter((p) => p.what === "turn").map((p) => [p.from, p.to]), [[at("13:05:00"), at("13:15:00")]]);
  const stopped = timeStrip({ ...C, estado: "travou" }, [...DEV, wait("13:05:00"), ev("13:15:00", "parado")], at("19:00:00"));
  covers(stopped);
  assert.deepEqual(says(stopped), ["dev:code:5", "idle:turn:10"]);
  const next = timeStrip(C, [...DEV, wait("13:05:00"), ev("13:10:00", "etapa", { etapa: "review" })], at("13:12:00"));
  covers(next);
  assert.deepEqual(next.pieces.map((p) => p.role), ["dev", "idle", "reviewer"]);
  const without = timeStrip(C, [...DEV, ev("13:08:00", "andamento")], at("13:12:00"));
  assert.deepEqual(timeStrip(C, [...DEV, wait("13:05:00"), over("13:05:20"), ev("13:08:00", "andamento")], at("13:12:00")), without);
});
