// Going to main: the send rule (PR, commit, findings, conflict, tests), the watcher's reading and the conflict that Dev solves alone.
import test from "node:test";
import assert from "node:assert/strict";
import { bancoDeTeste, semBanco } from "../tests/database-fixture.mjs";
import { evento, eventos, lerCard, mudar } from "./cards.mjs";
import { situacaoDaPR } from "./pipeline.mjs";
import { PASSOU, REVIEW, cardEm, linhas, mandar, montar, naPR, relata, rodada, tipos, verde } from "../tests/whole-pipeline.mjs";

const MIN = 60_000;
const LIMPO = { estado: "limpo", main: "m1", arquivos: [] }, CONFLITO = (main = "m1", ...arquivos) => ({ estado: "conflito", main, arquivos: arquivos.length ? arquivos : ["src/a.mjs"] }), NAO_SEI = { estado: "nao-sei", main: null, arquivos: [] };
const com = (nome, fn) => test(nome, { skip: semBanco }, async (t) => fn(t, await bancoDeTeste(t, { migrado: true })));
const pedidosDoDev = (m) => m.chamadas.filter((c) => c.etapa === "dev").map((c) => c.texto);
const naTela = async (banco, numero) => { const s = situacaoDaPR(await lerCard(banco, numero), await eventos(banco, numero)); return [s.conflito, s.testes?.estado, s.testes?.pode]; };
const freios = ({ volta, semProgresso, falhas }) => ({ volta, semProgresso, falhas });
// `j.agora`: what the conflict check says now. `enviados`: the pushes to main.
function comMain(t, banco, { gh = verde(), agora = LIMPO, ciclo = {}, ...extra } = {}) {
  const j = { agora, pedidos: [] }, enviados = [];
  const m = montar(t, banco, { github: gh, ciclo: { estadoDaPR: async () => "aberta", conflitoComPadrao: async (o) => { j.pedidos.push(o.commit); return typeof j.agora === "function" ? j.agora(o) : j.agora; }, mandarNaPadrao: async (o) => { enviados.push(o); return { main: "main", commit: "abc1234" }; }, ...ciclo }, ...extra });
  return { m, gh, j, enviados };
}

com("send to main: each state of the PR tests, read at the tap; refused ones send nothing and say why", async (t, banco) => {
  const { m, gh, enviados } = comMain(t, banco), c = await naPR(m, banco);
  await m.esteira.vigiarPRs(Date.now());
  assert.deepEqual(await naTela(banco, c.numero), ["limpo", "verdes", true]);
  const casos = [
    [[{ ...PASSOU, status: "in_progress", conclusao: null }], /ainda estão rodando/],
    [[{ ...PASSOU, conclusao: "failure" }], /falharam/],
    [[{ ...PASSOU, conclusao: "cancelled" }], /foram cancelados/],
    [[{ ...PASSOU, conclusao: "action_required" }], /esperam aprovação/],
    [null, /Não consegui ler os testes/],
  ];
  for (const [runs, frase] of casos) {
    gh.s.runs = runs;
    await assert.rejects(mandar(m, banco, c.numero), (e) => e.status === 409 && frase.test(e.message), String(frase));
    assert.equal((await naTela(banco, c.numero))[2], false, "a tela aprende com o toque");
  }
  assert.equal(enviados.length, 0);
  assert.equal((await lerCard(banco, c.numero)).estado, "pr-pronta");
  gh.s.runs = [PASSOU];
  assert.equal((await mandar(m, banco, c.numero)).estado, "feito");
  assert.equal(enviados.length, 1);
});

com("send to main: repo without tests goes; configured one waits 10 minutes; failed read never counts as without tests", async (t, banco) => {
  const agora = Date.now();
  const gh = verde("s1", { runs: [], configurado: true }), { m, enviados } = comMain(t, banco, { gh });
  const c = await naPR(m, banco);
  await assert.rejects(mandar(m, banco, c.numero), { status: 409, message: /ainda estão rodando/ });
  gh.s.configurado = null;
  await assert.rejects(mandar(m, banco, c.numero), { status: 409, message: /Não consegui ler os testes/ });
  assert.equal(enviados.length, 0);
  gh.s.configurado = false;
  assert.equal((await mandar(m, banco, c.numero)).estado, "feito");
  // The watcher, with the clock it receives: 9 and 11 minutes.
  gh.s.configurado = true;
  const d = await naPR(m, banco);
  await m.esteira.vigiarPRs(agora + 9 * MIN);
  assert.deepEqual(await naTela(banco, d.numero), ["limpo", "rodando", false]);
  await m.esteira.vigiarPRs(agora + 15 * MIN);
  assert.deepEqual(await naTela(banco, d.numero), ["limpo", "sem-testes", true]);
});

com("send to main: another commit, moved or closed PR and open relevant finding are refused", async (t, banco) => {
  const { m, gh, enviados } = comMain(t, banco, { etapas: { review: true } }), c = await naPR(m, banco);
  const PR_MUDOU = { status: 409, message: "A PR mudou desde que você viu. Confira de novo." };
  for (const commit of ["velho", undefined, null]) await assert.rejects(m.esteira.mandarNaMain({ numero: c.numero, commit }), PR_MUDOU);
  gh.s.pr = { ...gh.s.pr, sha: "s2" };
  await assert.rejects(mandar(m, banco, c.numero), PR_MUDOU, "alguém empurrou para a PR");
  gh.s.pr = { ...gh.s.pr, sha: "s1", estado: "MERGED" };
  await assert.rejects(mandar(m, banco, c.numero), { status: 409, message: /não está mais aberta/ });
  gh.s.pr = { ...gh.s.pr, estado: "OPEN" };
  const R1 = (bloqueante) => ({ id: "R1", bloqueante, local: "src/a.mjs:1", texto: "quebra" });
  await evento(banco, c.numero, "reprovou", { etapa: "review", commit: "s1", achados: [R1(true)], itens: [R1(true)] });
  await assert.rejects(mandar(m, banco, c.numero), { status: 409, message: /achado da revisão que precisa ser corrigido/ });
  assert.equal(enviados.length, 0);
  await evento(banco, c.numero, "review", { commit: "s1", achados: [R1(false)] });
  assert.equal((await mandar(m, banco, c.numero)).estado, "feito", "só não relevante aberto: passa");
});

com("send to main: unable to check conflict is refused; conflict at the tap returns the card and tells the owner, even with no test started", async (t, banco) => {
  const { m, j, gh, enviados } = comMain(t, banco, { agora: NAO_SEI }), c = await naPR(m, banco);
  await assert.rejects(mandar(m, banco, c.numero), { status: 409, message: /Não consegui conferir se há conflito/ });
  assert.deepEqual(j.pedidos, ["s1"], "o commit da PR, não o que está na pasta");
  j.agora = CONFLITO(); gh.s.runs = [];
  const lido = gh.de("runsDoCommit").length;
  assert.equal((await mandar(m, banco, c.numero)).estado, "na-fila");
  assert.equal(gh.de("runsDoCommit").length, lido, "o conflito vem antes dos testes");
  assert.equal(enviados.length, 0);
  assert.match(m.regs.at(-1)[1].mensagens[0].texto, /deu conflito\. Vou arrumar/);
  assert.deepEqual((await tipos(banco, c.numero, "volta")).map((e) => e.dados), [{ origem: "conflito", itens: ["src/a.mjs"], main: "m1", novo: true }]);
});

com("send to main: a green outside check seconds after the push does not stand for the Actions tests that have not started", async (t, banco) => {
  const { m, gh, enviados } = comMain(t, banco), c = await naPR(m, banco);
  gh.s.runs = [{ id: "status-1", nome: "license/cla", status: "completed", conclusao: "success", tentativa: 1, fora: "" }];
  await assert.rejects(mandar(m, banco, c.numero), { status: 409 });
  assert.equal(enviados.length, 0);
  gh.s.configurado = false; // no workflow in the repo: the outside check is all there is
  assert.equal((await mandar(m, banco, c.numero)).estado, "feito");
});

com("two taps at once: one send only", async (t, banco) => {
  const { m, enviados } = comMain(t, banco), c = await naPR(m, banco);
  const r = await Promise.allSettled([1, 2].map(() => mandar(m, banco, c.numero)));
  assert.deepEqual(r.map((x) => x.status).sort(), ["fulfilled", "rejected"]); assert.equal(enviados.length, 1);
});

com("watcher: keeps each reading once, and one of another commit does not count for the current PR", async (t, banco) => {
  const { m, j } = comMain(t, banco), c = await naPR(m, banco), t0 = Date.now();
  assert.deepEqual(await naTela(banco, c.numero), ["nao-sei", "nao-sei", false], "sem leitura");
  await m.esteira.vigiarPRs(t0); await m.esteira.vigiarPRs(t0 + 6 * MIN);
  assert.equal((await tipos(banco, c.numero, "leitura-pr")).length, 1);
  j.agora = NAO_SEI; await m.esteira.vigiarPRs(t0 + 12 * MIN);
  assert.deepEqual(await naTela(banco, c.numero), ["nao-sei", "verdes", true]);
  await evento(banco, c.numero, "pr", { commit: "s2" });
  assert.deepEqual(await naTela(banco, c.numero), ["nao-sei", "nao-sei", false]);
});

// Dev whose commit joins the two sides: after it, that main version is in the branch and no longer conflicts.
const juntando = (m, j) => { m.git.historia.push(j.agora.main); j.agora = LIMPO; };

com("conflict before the first PR: one return with the files, no question, and the PR opens already clean", async (t, banco) => {
  const x = comMain(t, banco, { agora: CONFLITO("m1"), gh: verde("c0ffee"), ciclo: { trazerPadrao: async () => ({ conflitos: x.j.agora.arquivos ?? [] }) }, rodar: { dev: (o, n) => { if (n > 1) juntando(x.m, x.j); } } }), { m } = x;
  const c = await cardEm(m, banco);
  await rodada(m);
  const v = await lerCard(banco, c.numero);
  assert.deepEqual([v.estado, v.etapa, v.motivo, m.entregas.length], ["na-fila", "dev", "a main mudou no mesmo lugar", 0]);
  await rodada(m);
  assert.match(pedidosDoDev(m)[1], /resolva só esse conflito[\s\S]*O servidor já começou a junção[\s\S]*- src\/a\.mjs/);
  assert.match(pedidosDoDev(m)[1], /pergunte ao dono/);
  assert.equal((await lerCard(banco, c.numero)).estado, "pr-pronta");
  assert.equal(m.entregas.length, 1);
  assert.equal((await tipos(banco, c.numero, "volta")).length, 1);
  assert.equal((await tipos(banco, c.numero, "pergunta")).length, 0);
  assert.ok((await linhas(banco, c.numero)).includes("A main mudou no mesmo lugar. Estou juntando os dois lados."));
});

com("unable to check before the PR: it opens anyway, and the owner cannot send until the watcher checks", async (t, banco) => {
  const { m, j } = comMain(t, banco, { agora: NAO_SEI, gh: verde("c0ffee") }), c = await cardEm(m, banco);
  await rodada(m);
  assert.equal((await lerCard(banco, c.numero)).estado, "pr-pronta");
  assert.equal((await naTela(banco, c.numero))[0], "nao-sei");
  j.agora = LIMPO; await m.esteira.vigiarPRs(Date.now());
  assert.deepEqual(await naTela(banco, c.numero), ["limpo", "verdes", true]);
});

com("main moves with the PR ready: review, QA and tests again on the new commit; only the conflict goes to Dev, and the minor finding comes back", async (t, banco) => {
  const LEVE = "- R1 [non-blocking] src/a.mjs:7 — nome ruim", gh = verde("c0ffee");
  const x = comMain(t, banco, { gh, etapas: { review: true, qa: true }, ciclo: { trazerPadrao: async () => ({ conflitos: x.j.agora.arquivos ?? [] }) },
    rodar: { review: () => relata(REVIEW(LEVE)), dev: (o, n) => { if (x.j.agora.estado === "conflito") juntando(x.m, x.j); } } }), { m, j } = x;
  const c = await cardEm(m, banco), t0 = Date.now();
  await rodada(m); await m.esteira.vigiarPRs(t0);
  assert.deepEqual(await naTela(banco, c.numero), ["limpo", "verdes", true]);
  j.agora = CONFLITO("m2"); m.git.entre = ["README.md"];
  await m.esteira.vigiarPRs(t0 + 6 * MIN);
  assert.equal((await lerCard(banco, c.numero)).estado, "na-fila");
  const antes = m.chamadas.length;
  for (let i = 0; i < 3 && (await lerCard(banco, c.numero)).estado !== "pr-pronta"; i++) await rodada(m);
  const depois = m.chamadas.slice(antes);
  assert.deepEqual(depois.map((o) => o.etapa), ["dev", "review", "qa"]);
  assert.doesNotMatch(depois[0].texto, /nome ruim/);
  assert.match(depois[1].texto, /o card se juntou com o que mudou na main\. O diff do card inteiro[\s\S]*Repita no novo relatório/);
  assert.doesNotMatch(depois[1].texto, /diff-novo/);
  assert.equal(m.diffs.filter((d) => d.desde).length, 0, "o diff desde a última revisão traria o que é da main");
  assert.equal((await lerCard(banco, c.numero)).estado, "pr-pronta");
  assert.equal((await tipos(banco, c.numero, "pergunta")).length, 0);
  assert.equal((await tipos(banco, c.numero, "review")).at(-1).dados.achados[0].id, "R1");
  // The green of the old commit does not release the new one.
  assert.deepEqual(await naTela(banco, c.numero), ["nao-sei", "nao-sei", false]);
  await assert.rejects(mandar(m, banco, c.numero), { status: 409, message: /A PR mudou/ });
  gh.s.pr = { ...gh.s.pr, sha: m.git.cabeca };
  assert.equal((await mandar(m, banco, c.numero)).estado, "feito");
});

com("main conflicts in more versions than the round limit, all solved: does not get stuck and the brakes stay as they were", async (t, banco) => {
  let n = 0;
  const x = comMain(t, banco, { gh: verde("c0ffee"), ciclo: { trazerPadrao: async () => ({ conflitos: x.j.agora.arquivos ?? [] }) },
    // Each Dev joins the version that was there, and main moves again right after it, seven times.
    rodar: { dev: () => { if (x.j.agora.estado === "conflito") juntando(x.m, x.j); if (n < 7) x.j.agora = CONFLITO(`v${++n}`); } } }), { m, j } = x;
  const ANTES = { volta: 2, semProgresso: 0, falhas: { outra: 1 } }, c = await cardEm(m, banco, ANTES);
  for (let i = 1; i <= 7; i++) {
    await rodada(m);
    const v = await lerCard(banco, c.numero);
    assert.equal(v.estado, "na-fila", `versão ${i}`); assert.deepEqual(freios(v), ANTES);
  }
  await rodada(m);
  assert.equal((await lerCard(banco, c.numero)).estado, "pr-pronta");
  // The same with the PR ready, through the watcher.
  await mudar(banco, c.numero, ANTES);
  for (let i = 1; i <= 6; i++) {
    j.agora = CONFLITO(`w${i}`); await m.esteira.vigiarPRs(Date.now() + i * 6 * MIN);
    const v = await lerCard(banco, c.numero);
    assert.equal(v.estado, "na-fila", `versão ${i} com a PR`); assert.deepEqual(freios(v), ANTES);
    await rodada(m);
    assert.equal((await lerCard(banco, c.numero)).estado, "pr-pronta");
  }
  assert.equal((await tipos(banco, c.numero, "freio")).length, 0);
});

com("same conflict that stays after the correction counts, and at the limit the card stops saying what holds it", async (t, banco) => {
  const { m } = comMain(t, banco, { agora: CONFLITO("m1", "site/tela.css"), ciclo: { trazerPadrao: async () => ({ conflitos: [], erro: "falhou" }) } }), c = await cardEm(m, banco);
  for (let i = 0; i < 6 && (await lerCard(banco, c.numero)).estado !== "travou"; i++) await rodada(m);
  const v = await lerCard(banco, c.numero);
  assert.deepEqual([v.estado, v.motivo], ["travou", "não consegui resolver o conflito com a main em site/tela.css"]);
  assert.deepEqual((await tipos(banco, c.numero, "volta")).map((e) => Boolean(e.dados.novo)), [true, false, false, false]);
  assert.equal(m.entregas.length, 0);
  assert.equal((await m.esteira.retomar({ numero: c.numero })).estado, "na-fila");
});

com("PR merged on GitHub while the conflict was read: nothing goes back to Dev", async (t, banco) => {
  const { m } = comMain(t, banco, { agora: CONFLITO(), ciclo: { estadoDaPR: async () => "mergeada" } }), c = await naPR(m, banco);
  await m.esteira.vigiarPRs(Date.now());
  assert.equal((await lerCard(banco, c.numero)).estado, "pr-pronta");
  assert.equal((await tipos(banco, c.numero, "volta")).length, 0);
});

com("watcher: unreadable comments, login or PR still leave a reading, so the screen is not stuck on 'not checked yet'", async (t, banco) => {
  for (const quebra of [(gh) => { gh.comentarios = async () => ({ erro: "demais" }); }, (gh) => { gh.comentarios = async () => null; }, (gh) => { gh.quemSouEu = async () => null; }]) {
    const gh = verde(); quebra(gh);
    const { m } = comMain(t, banco, { gh }), c = await naPR(m, banco);
    await m.esteira.vigiarPRs(Date.now());
    assert.deepEqual(await naTela(banco, c.numero), ["limpo", "verdes", true]);
  }
  const gh = verde(); gh.lerPR = async () => null;
  const { m } = comMain(t, banco, { gh }), c = await naPR(m, banco);
  await m.esteira.vigiarPRs(Date.now());
  const s = situacaoDaPR(await lerCard(banco, c.numero), await eventos(banco, c.numero));
  assert.deepEqual([s.lida, s.testes.estado], [true, "nao-sei"]);
});

com("watcher: a PR head moved outside is told as such, and nothing can be sent", async (t, banco) => {
  const { m, gh } = comMain(t, banco), c = await naPR(m, banco);
  gh.s.pr = { ...gh.s.pr, sha: "s2" };
  await m.esteira.vigiarPRs(Date.now());
  const s = situacaoDaPR(await lerCard(banco, c.numero), await eventos(banco, c.numero));
  assert.deepEqual([s.lida, s.mudou, s.conflito, s.testes.pode], [true, true, "nao-sei", false]);
});

com("watcher: a failed outside check returns the card with its name and address, without asking Actions for a log", async (t, banco) => {
  const gh = verde("s1", { runs: [{ id: "status-9", nome: "vercel", status: "completed", conclusao: "failure", tentativa: 1, fora: "https://v/9" }] });
  const { m } = comMain(t, banco, { gh }), c = await naPR(m, banco);
  await m.esteira.vigiarPRs(Date.now());
  assert.equal(gh.de("logDaFalha").length + gh.de("rodarDeNovo").length, 0);
  assert.match((await tipos(banco, c.numero, "volta"))[0].dados.itens[0], /vercel[\s\S]*https:\/\/v\/9/);
});

com("send to main: work in the card folder that is not in the PR is refused", async (t, banco) => {
  let dentro = false;
  const { m, enviados } = comMain(t, banco, { ciclo: { soOCommit: async () => dentro } }), c = await naPR(m, banco);
  await assert.rejects(mandar(m, banco, c.numero), { status: 409, message: /não estão na PR/ });
  assert.equal(enviados.length, 0);
  dentro = true;
  assert.equal((await mandar(m, banco, c.numero)).estado, "feito");
});
