import test from "node:test";
import assert from "node:assert/strict";
import { alcanca, faltaAlgo, marcaDoSpec, oQueFalta } from "./verification.mjs";
import { sobrasDaPR } from "./pipeline.mjs";

const TODAS = { qa: true, review: true, seguranca: true };
const SPEC = "## Acceptance criteria\n1. x\n";
const S = marcaDoSpec(SPEC);
const ev = (tipo, dados = {}) => ({ tipo, dados });
const verde = (cabeca) => ev("checagem", { ok: true, cabeca });
const passou = (etapa, commit, spec = S) => ev(etapa, { commit, spec, achados: [] });
const reprovou = (etapa, commit) => ev("reprovou", { etapa, commit, spec: S, itens: [{ id: "x" }], achados: [] });
const falta = async (lidos, { cabeca = "b", entre = ["src/a.mjs"], card = { nivel: "normal" }, ligadas = TODAS, spec = SPEC } = {}) => {
  const f = await oQueFalta({ card, lidos, ligadas, cabeca, spec, arquivosEntre: async () => entre });
  return { revisao: f.revisao, reprovados: f.reprovados.map((r) => r.etapa), qa: f.qa };
};
const NADA = { revisao: [], reprovados: [], qa: false };

test("new card: whole review and QA; what passed this commit does not repeat", async () => {
  assert.deepEqual(await falta([verde("b")]), { revisao: ["review", "seguranca"], reprovados: [], qa: true });
  assert.deepEqual(await falta([verde("b"), passou("review", "b")]), { revisao: ["seguranca"], reprovados: [], qa: true });
  assert.deepEqual(await falta([verde("b"), passou("review", "b"), passou("seguranca", "b")]), { ...NADA, qa: true });
  assert.deepEqual(await falta([verde("b"), passou("review", "b"), passou("seguranca", "b"), passou("qa", "b")]), NADA);
});

test("failed this commit without round yet: waits other side and goes same round; with round done, checks again", async () => {
  const lidos = [verde("b"), reprovou("review", "b")];
  assert.deepEqual(await falta(lidos), { revisao: ["seguranca"], reprovados: ["review"], qa: true });
  assert.deepEqual(await falta([...lidos, reprovou("seguranca", "b")]), { revisao: [], reprovados: ["review", "seguranca"], qa: true });
  assert.deepEqual((await falta([...lidos, passou("seguranca", "b"), ev("volta", { origem: "review", conferentes: ["review"] })])).revisao, ["review"], "a Segurança já viu este commit");
});

test("round with new code: repeats who failed and who diff reaches; in doubt, repeats", async () => {
  const lidos = [passou("review", "a"), passou("seguranca", "a"), passou("qa", "a"), ev("volta", { origem: "dono" }), verde("b")];
  assert.deepEqual(await falta(lidos), { revisao: ["review", "seguranca"], reprovados: [], qa: true });
  assert.deepEqual(await falta(lidos, { entre: ["site/estilo.css"] }), { revisao: ["review"], reprovados: [], qa: true }, "só aparência: a Segurança não repete");
  assert.deepEqual(await falta(lidos, { entre: ["src/a.test.mjs", "docs/uso.md"] }), { revisao: ["review", "seguranca"], reprovados: [], qa: false }, "só teste e documento: o QA não repete");
  assert.deepEqual(await falta(lidos, { entre: null }), { revisao: ["review", "seguranca"], reprovados: [], qa: true }, "sem a lista, tudo");
  const segFalhou = [passou("review", "a"), reprovou("seguranca", "a"), ev("volta", { origem: "review", conferentes: ["seguranca"] }), verde("b")];
  assert.deepEqual((await falta(segFalhou, { entre: ["site/estilo.css"] })).revisao, ["review", "seguranca"], "quem reprovou repete sempre");
});

test("cuidadosa: every check is of commit going to PR, and Security runs even off", async () => {
  const card = { nivel: "cuidadosa" }, lidos = [passou("review", "a"), passou("seguranca", "a"), passou("qa", "a"), ev("volta", { origem: "dono" }), verde("b")];
  assert.deepEqual(await falta(lidos, { card, entre: ["a.css"] }), { revisao: ["review", "seguranca"], reprovados: [], qa: true });
  assert.deepEqual((await falta([verde("b")], { card, ligadas: { ...TODAS, seguranca: false } })).revisao, ["review", "seguranca"]);
  assert.deepEqual((await falta([verde("b")], { ligadas: { ...TODAS, seguranca: false } })).revisao, ["review"]);
});

test("correction only: Security comes back for a sensitive file, or if it failed; the owner's request brings it back whole", async () => {
  const volta = (origem) => ev("volta", { origem }), revisao = async (depois, o = {}) => (await falta([passou("review", "a"), passou("seguranca", "a"), ...depois, verde("b")], { ligadas: { ...TODAS, qa: false }, ...o })).revisao;
  for (const card of [{ nivel: "normal" }, { nivel: "cuidadosa" }]) {
    for (const origem of ["review", "qa", "checagem"]) assert.deepEqual(await revisao([volta(origem)], { card }), ["review"], `${card.nivel} ${origem}`);
    assert.deepEqual(await revisao([volta("review")], { card, entre: ["src/a.mjs", "src/login.mjs"] }), ["review", "seguranca"], "arquivo sensível");
    assert.deepEqual(await revisao([volta("review")], { card, entre: null }), ["review", "seguranca"], "sem a lista, na dúvida repete");
    for (const origem of ["dono", "decisao", "ci", "comentario", "conflito"]) assert.deepEqual(await revisao([volta("review"), volta(origem)], { card }), ["review", "seguranca"], `${card.nivel} ${origem}`);
    assert.deepEqual(await revisao([ev("subcard")], { card }), ["review", "seguranca"], "ticket novo é trabalho novo");
  }
  const f = await oQueFalta({ card: { nivel: "normal" }, lidos: [passou("review", "a"), passou("seguranca", "a"), volta("review"), verde("b")], ligadas: { ...TODAS, qa: false }, cabeca: "b", spec: SPEC, arquivosEntre: async () => ["pagamento/x.mjs"], sensitive: ["pagamento/"] });
  assert.deepEqual(f.revisao, ["review", "seguranca"], "o que o projeto marcou como sensível também conta");
});

test("correction only with Review off: Security comes back to reread its open findings", async () => {
  const lidos = [ev("seguranca", { commit: "a", spec: S, achados: [{ id: "S1", bloqueante: false }] }), ev("volta", { origem: "review" }), verde("b")];
  const ligadas = { review: false, qa: true, seguranca: true };
  assert.deepEqual((await falta(lidos, { ligadas })).revisao, ["seguranca"]);
  assert.deepEqual((await falta([passou("seguranca", "a"), ...lidos.slice(1)], { ligadas })).revisao, [], "sem achado aberto, não volta");
});

test("became cuidadosa with check running or after: checks again", async () => {
  const card = { nivel: "cuidadosa" }, ligadas = { review: true, qa: false, seguranca: false };
  const nivel = ev("nivel", { de: "normal", para: "cuidadosa" }), comeco = ev("etapa", { etapa: "review", nova: true });
  const seg = passou("seguranca", "b");
  assert.deepEqual((await falta([verde("b"), comeco, nivel, passou("review", "b"), seg], { card, ligadas })).revisao, ["review"]);
  assert.deepEqual((await falta([verde("b"), nivel, comeco, passou("review", "b"), seg], { card, ligadas })).revisao, []);
});

test("spec changed same commit: Review and QA check again; Security does not depend on it", async () => {
  const lidos = [verde("b"), passou("review", "b"), passou("seguranca", "b"), passou("qa", "b")];
  assert.deepEqual(await falta(lidos, { spec: "outro" }), { revisao: ["review"], reprovados: [], qa: true });
});

test("no PR ever goes with commit no check saw", async () => {
  const lidos = [passou("qa", "a"), verde("b")];
  assert.deepEqual(await falta(lidos, { ligadas: { qa: true, review: false, seguranca: false }, entre: ["README.md"] }), { ...NADA, qa: true });
  assert.deepEqual(await falta([passou("seguranca", "a"), verde("b")], { ligadas: { qa: false, review: false, seguranca: true }, entre: ["a.css"] }), { ...NADA, revisao: ["seguranca"] });
  assert.deepEqual(await falta(lidos, { ligadas: { qa: false, review: false, seguranca: false } }), NADA, "tudo desligado: sem conferência, como sempre");
});

test("earlier events (no commit or spec, order QA then Review): passed QA counts, review missing", async () => {
  const antigos = [verde("b"), ev("etapa", { etapa: "qa", nova: true }), ev("qa", { criterios: [] }), ev("etapa", { etapa: "review", nova: true })];
  assert.deepEqual(await falta(antigos), { revisao: ["review", "seguranca"], reprovados: [], qa: false });
  const voltou = [verde("a"), ev("qa", { criterios: [] }), ev("volta", { origem: "review", itens: [{ id: "R1" }] }), verde("b")];
  assert.deepEqual(await falta(voltou, { entre: ["a.test.mjs"] }), { revisao: ["review", "seguranca"], reprovados: [], qa: true }, "sem saber que spec o QA leu, repete");
});

test("rapid: only Review", async () => {
  assert.deepEqual(await falta([verde("b")], { card: { nivel: "rapida" } }), { revisao: ["review"], reprovados: [], qa: false });
});

test("alcanca: SVG and script count for Security; document cited in spec counts for QA", () => {
  assert.equal(alcanca("seguranca", ["a.css", "logo.svg"]), true);
  assert.equal(alcanca("seguranca", ["a.css", "logo.png"]), false);
  assert.equal(alcanca("qa", ["README.md"], { spec: "1. README.md explica X" }), true);
  assert.equal(alcanca("qa", ["README.md"], { spec: "1. x" }), false);
  assert.equal(alcanca("review", ["a.css"]), true);
  assert.equal(faltaAlgo(NADA), false);
});

test("PR leftovers: only small ones of its commit, from review and security, without discarded; outside pr-pronta, none", () => {
  const leve = (id, texto = id) => ({ id, bloqueante: false, local: "a.js:1", texto });
  const fecho = (etapa, commit, achados) => ev(etapa, { commit, achados });
  const pronta = { estado: "pr-pronta", nivel: "normal" };
  const conta = (lidos, card = pronta) => sobrasDaPR(card, lidos, TODAS)?.total ?? 0;
  const lidos = [fecho("review", "b", [leve("R1"), leve("R2"), { id: "R3", bloqueante: true, local: "a.js:1", texto: "grave" }]), fecho("seguranca", "b", [leve("S1")]), ev("pr", { pr: "x", commit: "b" })];
  assert.equal(conta(lidos), 3);
  assert.equal(sobrasDaPR(pronta, lidos, TODAS).commit, "b");
  assert.equal(conta([...lidos, ev("decisao", { achado: "R2", decisao: "descartar", local: "a.js:1", descricao: "R2" })]), 2);
  assert.equal(conta([...lidos, verde("c"), ev("pr", { pr: "x", commit: "c" })]), 1, "só o da Segurança, que ninguém deu como resolvido; o do Review vem de quem leu o commit novo");
  assert.equal(conta([...lidos.slice(0, 2), verde("b"), ev("pr", { pr: "x" })]), 3, "PR de antes de o commit ser gravado: o da checagem verde");
  for (const estado of ["na-fila", "fazendo", "travou", "feito", "conferir"]) assert.equal(conta(lidos, { ...pronta, estado }), 0, estado);
  assert.equal(conta([ev("pr", { pr: "x" })]), 0);
});
