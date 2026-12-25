import test from "node:test";
import assert from "node:assert/strict";
import { avaliarVolta, assinaturaDaEtapa } from "./freios.mjs";

const F = { voltas: 5, semProgresso: 2, mesmaFalha: 3, processos: 2 };
const falha = (a = "x", mudou = true) => ({ ok: false, mudou, assinatura: a });

test("ok with diff passes and zeroes semProgresso", () => {
  const r = avaliarVolta({ volta: 1, semProgresso: 1 }, { ok: true, mudou: true, assinatura: "" }, F);
  assert.equal(r.estado, "passou");
  assert.equal(r.campos.semProgresso, 0);
});
test("ok without diff with semProgresso 1 blocks; without contarProgresso passes", () => {
  const r = avaliarVolta({ volta: 1, semProgresso: 1 }, { ok: true, mudou: false }, F);
  assert.equal(r.estado, "travou");
  assert.match(r.motivo, /2 voltas sem mudar nada/);
  assert.equal(avaliarVolta({ volta: 1, semProgresso: 1 }, { ok: true, mudou: false, contarProgresso: false }, F).estado, "passou");
});
test("qa with same signature 3 times blocks and does not touch semProgresso", () => {
  let card = { volta: 0, semProgresso: 1, falhas: {} };
  let r;
  for (let i = 0; i < 3; i++) { r = avaliarVolta(card, { ok: false, origem: "qa", assinatura: "qa:1" }, F); card = r.campos; }
  assert.equal(r.estado, "travou");
  assert.match(r.motivo, /a mesma falha 3 vezes/);
  assert.equal(r.campos.semProgresso, 1);
});
test("round 4 plus review failure blocks at 5 rounds in review", () => {
  const r = avaliarVolta({ volta: 4, falhas: {} }, { ok: false, origem: "review", assinatura: "r" }, F);
  assert.match(r.motivo, /5 voltas sem passar no review/);
});
test("5 rounds adding check, QA and review block", () => {
  let card = { volta: 0, semProgresso: 0, falhas: {} };
  const seq = [["checagem", "c1"], ["qa", "qa:1"], ["review", "r1"], ["checagem", "c2"], ["qa", "qa:2"]];
  let r;
  for (const [origem, assinatura] of seq) { r = avaliarVolta(card, { ok: false, mudou: true, origem, assinatura }, F); card = r.campos; }
  assert.equal(r.estado, "travou");
  assert.match(r.motivo, /5 voltas sem passar no QA/);
});
test("Review and Security same round: counts one round only, and each failure its own; third of any blocks", () => {
  let card = { volta: 0, semProgresso: 0, falhas: {} }, r;
  const seg = assinaturaDaEtapa("seguranca", [{ local: "a.mjs:1" }]), rev = assinaturaDaEtapa("review", [{ local: "a.mjs:1" }]);
  assert.notEqual(seg, rev, "o mesmo arquivo nos dois relatórios não é a mesma falha");
  for (const as of [[rev, seg], [seg], [seg]]) { r = avaliarVolta(card, { ok: false, origem: "review", assinatura: as }, F); card = r.campos; }
  assert.equal(card.volta, 3);
  assert.deepEqual(card.falhas, { [rev]: 1, [seg]: 3 });
  assert.equal(r.estado, "travou");
  assert.match(r.motivo, /a mesma falha 3 vezes/);
});
test("assinaturaDaEtapa", () => {
  assert.equal(assinaturaDaEtapa("qa", [{ numero: 3 }, { numero: 1 }]), "qa:1,3");
  assert.equal(assinaturaDaEtapa("review", [{ local: "a.mjs:10" }]), assinaturaDaEtapa("review", [{ local: "a.mjs:99" }]));
  assert.match(assinaturaDaEtapa("review", [{ local: "a.mjs:10" }]), /^[0-9a-f]{12}$/);
  // Findings order and repeated file do not change the signature.
  assert.equal(assinaturaDaEtapa("review", [{ local: "b.mjs:1" }, { local: "a.mjs:2" }, { local: "a.mjs:7" }]), assinaturaDaEtapa("review", [{ local: "a.mjs:5" }, { local: "b.mjs:9" }]));
  assert.notEqual(assinaturaDaEtapa("review", [{ local: "a.mjs:1" }]), assinaturaDaEtapa("review", [{ local: "a.mjs:1" }, { local: "b.mjs:1" }]));
});
test("failure with diff goes on in dev and zeroes semProgresso", () => {
  const r = avaliarVolta({ volta: 1, semProgresso: 1, falhas: {} }, falha("a"), F);
  assert.equal(r.estado, "dev");
  assert.deepEqual(r.campos, { volta: 2, semProgresso: 0, falhas: { a: 1 } });
});
test("3 falhas iguais travam", () => {
  const r = avaliarVolta({ volta: 2, falhas: { a: 2 } }, falha("a"), F);
  assert.equal(r.estado, "travou");
  assert.match(r.motivo, /a mesma falha 3 vezes/);
});
test("2 rounds without change block", () => {
  const r = avaliarVolta({ volta: 1, semProgresso: 1, falhas: {} }, falha("b", false), F);
  assert.equal(r.estado, "travou");
  assert.match(r.motivo, /2 voltas sem mudar nada/);
});
test("round 4 plus a failure blocks at 5 rounds", () => {
  const r = avaliarVolta({ volta: 4, semProgresso: 0, falhas: {} }, falha("n"), F);
  assert.equal(r.estado, "travou");
  assert.match(r.motivo, /5 voltas/);
});
test("same failure beats no progress", () => {
  const r = avaliarVolta({ volta: 2, semProgresso: 1, falhas: { a: 2 } }, falha("a", false), F);
  assert.match(r.motivo, /a mesma falha 3 vezes/);
});
test("reason number comes from brakes", () => {
  const r = avaliarVolta({ volta: 6, semProgresso: 0, falhas: {} }, falha("nova"), { voltas: 7, semProgresso: 2, mesmaFalha: 3, processos: 2 });
  assert.equal(r.estado, "travou");
  assert.match(r.motivo, /7 voltas/);
});
test("ci with same log, only numbers changing, 3 times blocks on same failure", () => {
  let card = { volta: 0, falhas: {} };
  let r;
  for (let i = 1; i <= 3; i++) {
    const assinatura = assinaturaDaEtapa("ci", [`teste falhou em ${i}2ms\nexpected ${i} got 0`]);
    r = avaliarVolta(card, { ok: false, origem: "ci", assinatura }, F);
    card = r.campos;
  }
  assert.equal(r.estado, "travou");
  assert.match(r.motivo, /a mesma falha 3 vezes/);
});
test("ci and comment block at 5 rounds with each origin message", () => {
  assert.match(avaliarVolta({ volta: 4, falhas: {} }, { ok: false, origem: "ci", assinatura: "c" }, F).motivo, /5 voltas sem passar no CI/);
  assert.match(avaliarVolta({ volta: 4, falhas: {} }, { ok: false, origem: "comentario", assinatura: "k" }, F).motivo, /5 voltas com comentários na PR/);
});
test("comment signature joins ids in order", () => {
  assert.equal(assinaturaDaEtapa("comentario", [11, 12]), "comentario:11,12");
});
