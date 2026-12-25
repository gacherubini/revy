import test from "node:test";
import assert from "node:assert/strict";
import { timeStrip } from "./time-strip.mjs";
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
