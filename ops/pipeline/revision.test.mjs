// Card review: Review and Security together, read only, each in own process, with one's result safe from the other.
import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { evento, eventos } from "./cards.mjs";
import { achadosQueTravam, corpoDaPR } from "./pipeline.mjs";
import { pastaDeTrabalho } from "./folder.mjs";
import { criarVagas } from "../claude-code/slots.mjs";
import { GB, NADA, S, achado, ate, comBanco, fala, montar, nunca, portao } from "../tests/pipeline-fixture.mjs";

comBanco("new agent default: Dev, then Review and Security at once same commit, then QA and PR; server writes reports", async (t, banco) => {
  const p = portao(), abertas = new Set();
  const espera = (txt) => async (o) => { abertas.add(o.etapa); if (abertas.size === 2) p.abrir(); await p.p; return fala(txt); };
  const m = montar(t, banco, { rodar: { review: espera(`Pronto.\n\n${NADA}`), seguranca: espera(NADA) } });
  const c = await m.card();
  await m.rodada();
  assert.equal((await m.ler(c)).estado, "pr-pronta");
  assert.equal(m.juntos(), 2);
  assert.deepEqual([m.etapas()[0], m.etapas().slice(1, 3).sort(), m.etapas()[3]], ["dev", ["review", "seguranca"], "qa"]);
  const [rev, seg] = ["review", "seguranca"].map((e) => m.chamadas.find((x) => x.etapa === e));
  assert.notEqual(rev.sessao, seg.sessao);
  assert.match(rev.texto, /A segurança é conferida à parte/);
  assert.match(m.arquivo(c, "review.md"), /^## Findings\nNone\.\n$/);
  assert.match(m.arquivo(c, "seguranca.md"), /^## Findings\nNone\.\n$/);
  assert.deepEqual((await m.tipos(c, "etapa")).slice(1, 3).map((e) => e.commit), ["a000001", "a000001"]);
  assert.equal((await m.tipos(c, "seguranca"))[0].commit, "a000001");
  assert.equal(m.entregas[0].cabeca, "a000001");
  assert.match(m.entregas[0].corpo, /## Security review\n\nNo findings\.\n/);
  assert.ok(!m.conversa.some((x) => /## Findings/.test(x.texto)), "o relatório não vira fala");
  assert.ok(m.conversa.some((x) => x.texto === "Pronto."));
});

comBanco("both fail: wait each other and Dev gets one round only, with both findings; second time, each rereads what changed", async (t, banco) => {
  const m = montar(t, banco, { rodar: { review: (o, n) => fala(n === 1 ? achado("R1") : NADA), seguranca: (o, n) => fala(n === 1 ? achado("S1", "src/b.mjs:9", "comando montado com a entrada") : NADA) } });
  const c = await m.card();
  await m.rodada();
  const v = await m.ler(c);
  assert.deepEqual([v.estado, v.etapa, v.volta], ["na-fila", "dev", 1]);
  assert.equal(v.motivo, "Review e Segurança: achados R1 e S1 bloqueantes");
  assert.equal(Object.keys(v.falhas).length, 2);
  assert.deepEqual((await m.tipos(c, "volta")).map((x) => [x.origem, x.conferentes, x.itens.map((i) => i.id)]), [["review", ["review", "seguranca"], ["R1", "S1"]]]);
  assert.ok(!m.etapas().includes("qa"), "o QA só roda com os dois passando");
  await m.rodada();
  assert.match(m.chamadas.filter((x) => x.etapa === "dev")[1].texto, /O Review e a Segurança acharam estes bloqueantes[^\n]*:\n- R1 [^\n]*\n- S1 \[blocking\] src\/b\.mjs:9 — comando montado/);
  assert.equal((await m.ler(c)).estado, "pr-pronta");
  assert.deepEqual(m.diffs.filter((d) => d.desde).map((d) => [basename(d.arquivo), d.desde]).sort(), [["diff-novo-review.patch", "a000001"], ["diff-novo-seguranca.patch", "a000001"]]);
  assert.equal(m.etapas().filter((e) => e === "qa").length, 1);
});

const LEVE = (id, local = "src/c.mjs:7", texto = "busca não acha com hífen") => `- ${id} [non-blocking] ${local} — ${texto}`;
const doDev = (m) => m.chamadas.filter((x) => x.etapa === "dev").map((x) => x.texto);

comBanco("a serious one returns to Dev with minor ones of both sides; minor do not weigh on reason or brakes", async (t, banco) => {
  const m = montar(t, banco, { rodar: {
    review: (o, n) => fala(n === 1 ? `${achado("R1")}\n${LEVE("R2")}` : NADA),
    seguranca: (o, n) => fala(n === 1 ? `## Findings\n${LEVE("S1", "src/d.mjs:3", "sessão antiga volta a valer")}` : NADA),
  } });
  const c = await m.card();
  await m.rodada();
  const v = await m.ler(c);
  assert.deepEqual([v.estado, v.etapa, v.volta, v.motivo], ["na-fila", "dev", 1, "Review: achado R1 bloqueante"]);
  assert.equal(Object.keys(v.falhas).length, 1);
  await m.rodada();
  assert.match(doDev(m)[1], /acharam estes bloqueantes[^\n]*:\n- R1 [^\n]*\n\nNa mesma volta, estes pontos menores\.[^\n]*:\n- R2 \[non-blocking\] src\/c\.mjs:7 — busca não acha com hífen\n- S1 \[non-blocking\]/);
  assert.equal((await m.ler(c)).estado, "pr-pronta");
});

comBanco("minor only on the first review: no automatic round, card goes to QA and PR and the finding waits for the owner", async (t, banco) => {
  const m = montar(t, banco, { rodar: { review: () => fala(`## Findings\n${LEVE("R1", "src/c.mjs:1", "ponto 1")}`) } });
  const c = await m.card();
  await m.rodada();
  assert.equal((await m.ler(c)).estado, "pr-pronta");
  assert.deepEqual(m.etapas().filter((e) => e !== "seguranca"), ["dev", "review", "qa"]);
  assert.equal((await m.tipos(c, "volta")).length, 0);
  assert.deepEqual(await m.sobras(c), ["R1"]);
  assert.match(m.entregas[0].corpo, /## Review\n\n- R1 src\/c\.mjs:1 — ponto 1\n/, "o que sobrou aparece na PR");
});

comBanco("relevant twice in a row: two rounds with the open minor ones along, no question to the owner, and PR in the end", async (t, banco) => {
  const m = montar(t, banco, { etapas: { seguranca: false }, rodar: { review: (o, n) => fala(n < 3 ? `${achado("R1", `src/a.mjs:${n}`, `quebra ${n}`)}\n${LEVE("R2")}` : `## Findings\n${LEVE("R2")}`) } });
  const c = await m.card();
  for (let i = 0; i < 3; i++) await m.rodada();
  assert.equal((await m.ler(c)).estado, "pr-pronta");
  assert.deepEqual((await m.tipos(c, "volta")).map((v) => v.itens.map((i) => i.id)), [["R1", "R2"], ["R1", "R2"]]);
  assert.equal((await m.tipos(c, "pergunta")).length, 0);
  const releituras = m.chamadas.filter((x) => x.etapa === "review").slice(1);
  assert.equal(releituras.length, 2);
  for (const { texto } of releituras) assert.match(texto, /diff-novo-review\.patch[\s\S]*sem subagentes/);
  assert.deepEqual(await m.sobras(c), ["R2"]);
});

comBanco("Security's open minor finding is reread by Review when Security does not return: repeated or unmentioned stays, solved leaves", async (t, banco) => {
  const S1 = LEVE("S1", "src/d.mjs:3", "sessão antiga volta a valer");
  for (const [nome, secao, sobra] of [["repetido", `\n## Security findings\n${S1}`, ["S1"]], ["resolvido", "\n## Security findings\nNone.", []], ["sem a seção", "", ["S1"]]]) {
    const m = montar(t, banco, { rodar: { review: (o, n) => fala(n === 1 ? achado("R1") : `## Findings\nNone.\n${secao}`), seguranca: () => fala(`## Findings\n${S1}`) } });
    const c = await m.card();
    await m.rodada(); await m.rodada();
    assert.equal((await m.ler(c)).estado, "pr-pronta", nome);
    assert.equal(m.etapas().filter((e) => e === "seguranca").length, 1, nome);
    assert.match(m.chamadas.filter((x) => x.etapa === "review")[1].texto, /- S1 \[non-blocking\] src\/d\.mjs:3 — sessão antiga volta a valer/, nome);
    assert.deepEqual(await m.sobras(c), sobra, nome);
    assert.doesNotMatch(m.entregas[0].corpo, /sessão antiga/, nome);
    assert.match(m.entregas[0].corpo, sobra.length ? /1 finding is recorded on the card/ : /## Security review\n\nNo findings\./, nome);
  }
});

comBanco("Review rereading for Security finds a serious failure: back to Dev as Security's, and its text stays out of the PR", async (t, banco) => {
  const m = montar(t, banco, { rodar: { review: (o, n) => fala(n === 1 ? achado("R1") : `## Findings\nNone.\n\n## Security findings\n${n === 2 ? "- S1 [blocking] src/e.mjs:5 — comando montado com a entrada" : "None."}`) } });
  const c = await m.card();
  await m.rodada(); await m.rodada();
  const v = await m.ler(c);
  assert.deepEqual([v.estado, v.etapa, v.motivo], ["na-fila", "dev", "Review: achado S1 bloqueante"]);
  await m.rodada();
  assert.match(doDev(m)[2], /- S1 \[blocking\] src\/e\.mjs:5 — comando montado/);
  assert.match(m.chamadas.filter((x) => x.etapa === "review")[2].texto, /- S1 \[blocking\] src\/e\.mjs:5/);
  assert.equal((await m.ler(c)).estado, "pr-pronta");
  assert.deepEqual(await m.sobras(c), []);
});

comBanco("line for the owner: saved apart from the finding, and out of the PR and of the Dev request", async (t, banco) => {
  const m = montar(t, banco, { rodar: { review: () => fala(`## Findings\n${LEVE("R1")}\n  For the owner [skip]: O nome ficou confuso. | Ninguém\u200b percebe no uso.`) } });
  const c = await m.card();
  await m.rodada();
  const [{ achados }] = await m.tipos(c, "review");
  assert.deepEqual(achados.map((a) => [a.texto, a.dono]), [["busca não acha com hífen", { texto: "O nome ficou confuso.", vale: false, motivo: "Ninguém percebe no uso." }]]);
  assert.doesNotMatch(m.entregas[0].corpo, /confuso|Ninguém|For the owner/);
});

comBanco("what Security left: on public repo PR says only how many; on owner private repo, which", async (t, banco) => {
  const m = montar(t, banco, { rodar: { seguranca: () => fala(`## Findings\n${LEVE("S1", "src/d.mjs:3", "sessão antiga volta a valer")}`) } });
  await m.card();
  await m.rodada();
  await m.rodada();
  assert.match(m.entregas[0].corpo, /## Security review\n\nNo open blocking findings\. 1 finding is recorded on the card\.\n/);
  assert.doesNotMatch(m.entregas[0].corpo, /sessão antiga/);
  const seguranca = `## Findings\n${LEVE("S1", "src/d.mjs:3", "sessão antiga volta a valer")}\n`;
  assert.match(corpoDaPR({}, { seguranca, privado: true }), /No open blocking findings\.\n\n- S1 src\/d\.mjs:3 — sessão antiga volta a valer\n/);
});

comBanco("minor only and Dev changes nothing, disagreeing: card goes to PR, without blocking", async (t, banco) => {
  let n = 0;
  const m = montar(t, banco, { rodar: { dev: () => { if (++n === 2) { m.git.mudou = false; return fala("Deixei como está.\nDiscordo de R1: é gosto"); } return fala("feito"); }, review: () => fala(`## Findings\n${LEVE("R1")}`) } });
  const c = await m.card();
  await m.rodada();
  await m.esteira.arrumarSobras({ numero: c.numero, commit: (await m.tipos(c, "pr")).at(-1).commit });
  await m.rodada();
  assert.equal(n, 2);
  assert.equal((await m.ler(c)).estado, "pr-pronta");
  assert.equal((await m.tipos(c, "discordancia")).length, 0);
  assert.equal((await m.ler(c)).semProgresso ?? 0, 0);
});

comBanco("only Security fails and fix is style only: it and Review check; with Review on new commit always seen", async (t, banco) => {
  const m = montar(t, banco, { rodar: { seguranca: (o, n) => fala(n === 1 ? achado("S1") : NADA) } });
  m.git.entre = ["a.css"];
  const c = await m.card();
  await m.rodada();
  assert.equal((await m.ler(c)).motivo, "Segurança: achado S1 bloqueante");
  assert.ok((await m.tipos(c, "andamento")).some((x) => x.chave === "seguranca-devolveu"));
  await m.rodada();
  assert.equal((await m.ler(c)).estado, "pr-pronta");
  assert.deepEqual([m.etapas().filter((e) => e === "review").length, m.etapas().filter((e) => e === "seguranca").length], [2, 2]);
});

comBanco("without memory, slot or process slack: one after other, same result", async (t, banco) => {
  for (const [nome, extra] of [["memória", { recursos: async () => ({ livre: 2 * GB, total: 8 * GB }) }], ["sem medida", { recursos: async () => null }], ["vaga", { vagas: criarVagas({ maximo: 1 }) }], ["freio", { freios: { processos: 1 } }]]) {
    const m = montar(t, banco, { ...extra, rodar: { review: () => fala(achado("R1")), seguranca: () => fala(achado("S1")) } });
    const c = await m.card();
    await m.rodada();
    assert.equal(m.juntos(), 1, nome);
    assert.deepEqual(m.etapas(), ["dev", "review", "seguranca"], nome);
    assert.deepEqual((await m.tipos(c, "volta"))[0].conferentes, ["review", "seguranca"], nome);
    await m.esteira.cancelar(c.numero);
  }
});

comBanco("one side falls and other finishes: card blocks by fallen and Resume runs only it", async (t, banco) => {
  const m = montar(t, banco, { rodar: { review: (o, n) => { if (n === 1) throw new Error("ficou 30 minutos sem responder"); return fala(NADA); } } });
  const c = await m.card();
  await m.rodada();
  const v = await m.ler(c);
  assert.deepEqual([v.estado, v.etapa], ["travou", "review"]);
  assert.match(v.motivo, /30 minutos/);
  assert.equal((await m.tipos(c, "seguranca")).length, 1, "o resultado da Segurança ficou");
  assert.equal(m.esteira.vivo(c.numero), false);
  await m.esteira.retomar({ numero: c.numero });
  await m.rodada();
  assert.equal((await m.ler(c)).estado, "pr-pronta");
  assert.deepEqual(m.etapas().filter((e) => e !== "dev" && e !== "qa").sort(), ["review", "review", "seguranca"]);
});

comBanco("account limit on one side after other failed: returns to queue, resumes only it same session, and round carries both findings", async (t, banco) => {
  const voltaEm = Date.now() + 3_600_000;
  const m = montar(t, banco, { rodar: { review: () => fala(achado("R1")), seguranca: (o, n) => (n === 1 ? { limite: { voltaEm }, texto: "", textos: [] } : fala(achado("S1"))) } });
  const c = await m.card();
  await m.rodada();
  const v = await m.ler(c);
  assert.deepEqual([v.estado, v.retomarEm.getTime()], ["na-fila", voltaEm]);
  assert.equal((await m.tipos(c, "volta")).length, 0, "espera a Segurança");
  await m.rodada(voltaEm + 1000);
  const segs = m.chamadas.filter((x) => x.etapa === "seguranca");
  assert.deepEqual([segs.length, segs[1].primeira, segs[1].sessao], [2, false, segs[0].sessao]);
  assert.equal(m.etapas().filter((e) => e === "review").length, 1);
  assert.deepEqual((await m.tipos(c, "volta")).map((x) => x.itens.map((i) => i.id)), [["R1", "S1"]]);
});

comBanco("Stop midway: cuts two processes, keeps what one found and Resume only runs other, in its session", async (t, banco) => {
  let vez = 0;
  const m = montar(t, banco, { rodar: { seguranca: async () => { if (++vez === 1) await nunca(); return fala(NADA); } } });
  const c = await m.card();
  await m.esteira.tique();
  await ate(async () => (await m.tipos(c, "review")).length === 1);
  await m.esteira.parar(c.numero);
  await m.esteira.ocioso();
  const v = await m.ler(c);
  assert.deepEqual([v.estado, v.motivo, m.esteira.vivo(c.numero)], ["travou", "Você parou o card.", false]);
  assert.equal(m.chamadas.filter((x) => x.etapa === "seguranca")[0].sinal.aborted, true);
  await m.esteira.retomar({ numero: c.numero });
  await m.rodada();
  assert.equal((await m.ler(c)).estado, "pr-pronta");
  const segs = m.chamadas.filter((x) => x.etapa === "seguranca");
  assert.deepEqual([segs.length, segs[1].sessao, segs[1].primeira], [2, segs[0].sessao, false]);
  assert.equal(m.etapas().filter((e) => e === "review").length, 1);
});

comBanco("Stop with both running: two signals abort and nothing runs alone after", async (t, banco) => {
  const m = montar(t, banco, { rodar: { review: nunca, seguranca: nunca } });
  const c = await m.card();
  await m.esteira.tique();
  await ate(() => m.chamadas.length === 3);
  await m.esteira.parar(c.numero);
  await m.esteira.ocioso();
  assert.ok(m.chamadas.slice(1).every((x) => x.sinal.aborted));
  await m.rodada();
  assert.equal(m.chamadas.length, 3);
});

comBanco("server restart midway: kills two leftover processes and only unclosed side returns", async (t, banco) => {
  const velho = montar(t, banco, { rodar: { review: async (o) => { o.aoProcesso({ pid: 111 }); return fala(NADA); }, seguranca: async (o) => { o.aoProcesso({ pid: 222 }); await nunca(); } } });
  const c = await velho.card();
  await velho.esteira.tique();
  await ate(async () => (await velho.tipos(c, "review")).length === 1 && (await velho.tipos(c, "processo")).length === 2);
  const mortos = [];
  const novo = montar(t, banco, { raiz: velho.raiz, matarOrfao: async (o) => { mortos.push(o); return "morreu"; } });
  novo.git.cabeca = velho.git.cabeca;
  await novo.esteira.recuperar();
  const sessao = (e) => velho.chamadas.find((x) => x.etapa === e).sessao;
  assert.deepEqual(mortos.map((x) => [x.pid, x.marca]).sort(), [[111, sessao("review")], [222, sessao("seguranca")]]);
  await novo.rodada();
  assert.deepEqual(novo.etapas(), ["seguranca", "qa"]);
  assert.deepEqual([novo.chamadas[0].sessao, novo.chamadas[0].primeira], [sessao("seguranca"), false]);
  assert.equal((await novo.ler(c)).estado, "pr-pronta");
});

comBanco("process not dying after restart blocks card instead of opening another on top", async (t, banco) => {
  const m = montar(t, banco, { matarOrfao: async ({ pid }) => (pid === 222 ? "nao-morreu" : "morreu") });
  const c = await m.card({ estado: "fazendo", etapa: "review", despacho: "d1", sessao: S(1) });
  await evento(banco, c.numero, "processo", { etapa: "review", pid: 111, sessao: S(1), despacho: "d1" });
  await evento(banco, c.numero, "processo", { etapa: "seguranca", pid: 222, sessao: S(2), despacho: "d1" });
  await m.esteira.recuperar();
  assert.match((await m.ler(c)).motivo, /O processo 222 deste card sobreviveu/);
});

comBanco("unreadable report: reopens only that side, twice at most, same session", async (t, banco) => {
  const m = montar(t, banco, { rodar: { seguranca: (o, n) => fala(n === 1 ? "terminei, tudo certo" : NADA) } });
  const c = await m.card();
  await m.rodada();
  assert.equal((await m.ler(c)).estado, "pr-pronta");
  const segs = m.chamadas.filter((x) => x.etapa === "seguranca");
  assert.deepEqual([segs.length, segs[1].primeira, segs[1].sessao], [2, false, segs[0].sessao]);
  const nunca2 = montar(t, banco, { rodar: { seguranca: () => fala("nada") } });
  const d = await nunca2.card();
  await nunca2.rodada();
  const v = await nunca2.ler(d);
  assert.deepEqual([v.estado, v.etapa], ["travou", "seguranca"]);
  assert.match(v.motivo, /não fechou duas vezes/);
});

comBanco("session Claude Code cannot find: second side restarts from zero without touching first", async (t, banco) => {
  const m = montar(t, banco, { rodar: { seguranca: (o) => (o.primeira ? fala(NADA) : { erro: "No conversation found with session ID" }) } });
  const c = await m.card({ etapa: "review", retomar: true, sessao: S(3) });
  await evento(banco, c.numero, "checagem", { ok: true, cabeca: "a000001" });
  await evento(banco, c.numero, "etapa", { etapa: "review", nova: true, sessao: S(3), commit: "a000001", foto: [] });
  await evento(banco, c.numero, "etapa", { etapa: "seguranca", nova: true, sessao: S(4), commit: "a000001", foto: [] });
  await m.rodada();
  assert.equal((await m.ler(c)).estado, "pr-pronta");
  assert.equal(m.chamadas.find((x) => x.etapa === "review").sessao, S(3));
  assert.deepEqual(m.chamadas.filter((x) => x.etapa === "seguranca").map((x) => x.primeira), [false, true]);
});

comBanco("card midway at deploy time: old order QA or Review go to PR, with Security on the way", async (t, banco) => {
  const antigos = async (m, campos, mais = []) => {
    const c = await m.card(campos);
    await evento(banco, c.numero, "etapa", { etapa: "dev", nova: true });
    await evento(banco, c.numero, "checagem", { ok: true, cabeca: "a000001" });
    for (const [tipo, dados] of mais) await evento(banco, c.numero, tipo, dados);
    return c;
  };
  const qa = ["etapa", { etapa: "qa", nova: true, foto: [] }], passou = ["qa", { criterios: [] }], review = ["etapa", { etapa: "review", nova: true, foto: [] }];
  for (const [nome, campos, mais, esperado] of [
    ["QA na fila", { etapa: "qa" }, [], ["qa", "review", "seguranca"]],
    ["QA no meio", { etapa: "qa", retomar: true, sessao: S(5) }, [qa], ["qa", "review", "seguranca"]],
    ["Review no meio, QA já verde", { etapa: "review", retomar: true, sessao: S(6) }, [qa, passou, review], ["review", "seguranca"]],
  ]) {
    const m = montar(t, banco);
    const c = await antigos(m, campos, mais);
    await m.rodada(); await m.rodada();
    assert.equal((await m.ler(c)).estado, "pr-pronta", nome);
    assert.deepEqual(m.etapas().sort(), esperado, nome);
    if (campos.sessao) assert.ok(m.chamadas.some((x) => x.sessao === campos.sessao && !x.primeira), nome);
  }
});

comBanco("Dev disagrees with a Security finding: owner discards and it does not return", async (t, banco) => {
  const m = montar(t, banco, { rodar: { dev: (o, n) => fala(n === 2 ? "Discordo de S1: já é validado antes" : "feito"), seguranca: () => fala(achado("S1", "src/a.mjs:4", "entrada sem conferir")) } });
  const c = await m.card();
  await m.rodada(); await m.rodada();
  assert.equal((await m.ler(c)).motivo, "O Dev discorda do achado S1. Decida no card.");
  await m.esteira.decidirAchado({ numero: c.numero, achado: "s1", decisao: "descartar", texto: "ok assim" });
  await m.rodada();
  assert.equal((await m.ler(c)).estado, "pr-pronta");
  assert.match(m.chamadas.filter((x) => x.etapa === "seguranca").at(-1).texto, /O dono já descartou estes achados; não repita: S1/);
  assert.doesNotMatch(m.entregas[0].corpo, /S1|ok assim/, "nada do achado de segurança na PR");
});

comBanco("same security failure three times blocks, with three rounds counted", async (t, banco) => {
  const m = montar(t, banco, { rodar: { review: (o, n) => fala(n === 1 ? achado("R1") : NADA), seguranca: () => fala(achado("S1")) } });
  const c = await m.card();
  for (let i = 0; i < 3; i++) await m.rodada();
  const v = await m.ler(c);
  assert.deepEqual([v.estado, v.motivo, v.volta], ["travou", "a mesma falha 3 vezes", 3]);
});

comBanco("owner message with both running goes to one; if it ended, to other", async (t, banco) => {
  const recebidas = [], fim = portao(), revAcaba = portao();
  const ouvir = (etapa, espera) => async (o) => { o.aoControle({ enviar: (txt, id, dono) => { recebidas.push([etapa, dono]); return true; }, interromper() {} }); await espera; return fala(NADA); };
  const m = montar(t, banco, { rodar: { review: ouvir("review", revAcaba.p), seguranca: ouvir("seguranca", fim.p) } });
  const c = await m.card();
  await m.esteira.tique();
  await ate(() => m.chamadas.length === 3);
  await m.esteira.mensagem({ numero: c.numero, texto: "um" });
  revAcaba.abrir();
  await ate(async () => (await m.tipos(c, "review")).length === 1);
  await new Promise((r) => setTimeout(r, 50));
  await m.esteira.mensagem({ numero: c.numero, texto: "dois" });
  fim.abrir();
  await m.esteira.ocioso();
  assert.deepEqual(recebidas, [["review", "um"], ["seguranca", "dois"]]);
});

comBanco("diff not coming out: card blocks with reason, without opening review process", async (t, banco) => {
  const m = montar(t, banco, { ciclo: { diffDoCard: async () => ({ erro: "git diff falhou" }) } });
  const c = await m.card();
  await m.rodada();
  const v = await m.ler(c);
  assert.deepEqual([v.estado, v.etapa], ["travou", "review"]);
  assert.match(v.motivo, /diff do card/);
  assert.deepEqual(m.etapas(), ["dev"]);
  assert.equal(existsSync(join(pastaDeTrabalho(m.raiz, c.numero), "review.md")), false);
});

comBanco("language not running here: notice goes to owner, read-only review and QA receive it, nothing returns to Dev and PR repeats", async (t, banco) => {
  const m = montar(t, banco, { detectar: () => ({ semFerramenta: true, avisos: [{ lingua: "Go", ferramenta: "Go" }] }), ciclo: { estadoDe: () => ({ worktree: "/wt", faltas: [{ texto: "Não consegui baixar os submódulos deste repo: o que depende deles não foi conferido.", ingles: "Submodules missing." }] }) } });
  const c = await m.card();
  writeFileSync(join(m.raiz, "Projects", "x", "INSTRUCOES.md"), "# x\n\nRepo: acme/x\n");
  await m.rodada();
  assert.equal((await m.ler(c)).estado, "pr-pronta");
  assert.equal((await m.tipos(c, "volta")).length, 0);
  const frase = "Não consegui rodar os testes de Go: Go não está instalado aqui.";
  for (const etapa of ["review", "seguranca", "qa"]) {
    const { texto } = m.chamadas.find((x) => x.etapa === etapa);
    assert.ok(texto.includes(`- ${frase}`) && texto.includes("- Não consegui baixar os submódulos"), etapa);
    assert.match(texto, /não trate isso como achado/, etapa);
  }
  assert.doesNotMatch(m.chamadas.find((x) => x.etapa === "dev").texto, /Nem todos os testes rodaram/);
  assert.ok((await m.tipos(c, "aviso")).some((a) => a.texto === frase));
  assert.match(m.entregas[0].corpo, /The Go tests were not run: Go is not installed on this machine\./);
  assert.match(m.entregas[0].corpo, /## Security review/);
});

comBanco("Security off: normal does not run it, cuidadosa does; rapid never, even on", async (t, banco) => {
  for (const [nivel, etapas, esperado] of [
    ["normal", { seguranca: false }, ["dev", "review", "qa"]],
    ["cuidadosa", { seguranca: false }, ["dev", "review", "seguranca", "qa"]],
    ["rapida", { seguranca: true }, ["dev", "review"]],
  ]) {
    const m = montar(t, banco, { etapas });
    const c = await m.card({ nivel });
    await m.rodada();
    assert.equal((await m.ler(c)).estado, "pr-pronta", nivel);
    assert.deepEqual(m.etapas().sort(), esperado.sort(), nivel);
  }
});

comBanco("fix before: leftover findings return to Dev once, without weighing on brakes, review rereads and same PR updated", async (t, banco) => {
  let n = 0;
  const m = montar(t, banco, { rodar: { review: () => fala(`## Findings\n${LEVE(`R${++n}`, `src/c.mjs:${n}`, `ponto ${n}`)}`) } });
  const c = await m.card();
  await m.rodada();
  const pronta = await m.ler(c);
  assert.equal(pronta.estado, "pr-pronta");
  const visto = (await m.tipos(c, "pr")).at(-1).commit;
  assert.ok(visto);
  await assert.rejects(m.esteira.arrumarSobras({ numero: c.numero, commit: "outro" }), { status: 409, message: "A PR mudou desde que você viu. Confira de novo." });
  await assert.rejects(m.esteira.arrumarSobras({ numero: c.numero }), { status: 409 });
  assert.equal((await m.ler(c)).estado, "pr-pronta");
  // Double click, or two tabs: only one passes.
  const dois = await Promise.allSettled([1, 2].map(() => m.esteira.arrumarSobras({ numero: c.numero, commit: visto })));
  assert.deepEqual(dois.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
  assert.equal(dois.find((r) => r.status === "rejected").reason.status, 409);
  await assert.rejects(m.esteira.arrumarSobras({ numero: c.numero, commit: visto }), { status: 409 });
  const naFila = await m.ler(c);
  assert.deepEqual([naFila.estado, naFila.etapa, naFila.volta, naFila.semProgresso], ["na-fila", "dev", 0, 0]);
  const voltas = await m.tipos(c, "volta");
  assert.equal(voltas.length, 1);
  assert.deepEqual([voltas[0].soLeves, voltas[0].contarProgresso, voltas[0].itens.map((i) => i.id)], [true, false, ["R1"]]);
  await m.rodada();
  assert.match(doDev(m)[1], /pontos menores[^\n]*:\n- R1 \[non-blocking\]/);
  // What is left again waits for owner: nothing returns by itself.
  const depois = await m.ler(c);
  assert.deepEqual([depois.estado, depois.volta], ["pr-pronta", 0]);
  assert.equal(doDev(m).length, 2);
  assert.deepEqual(await m.sobras(c), ["R2"]);
  assert.equal(m.entregas.length, 2);
  assert.notEqual((await m.tipos(c, "pr")).at(-1).commit, visto);
  await assert.rejects(m.esteira.arrumarSobras({ numero: c.numero, commit: visto }), { status: 409 }, "a tela velha não vale");
  assert.equal((await m.tipos(c, "volta")).length, 1);
});

comBanco("fix before with nothing open is refused", async (t, banco) => {
  const m = montar(t, banco, { rodar: { review: () => fala(NADA) } });
  const c = await m.card();
  await m.rodada();
  await assert.rejects(m.esteira.arrumarSobras({ numero: c.numero, commit: (await m.tipos(c, "pr")).at(-1).commit }), { status: 409, message: "Não há mais achados em aberto." });
});

const travam = async (m, banco, c) => achadosQueTravam(await m.ler(c), await eventos(banco, c.numero));
const PARA_O_DONO = "\n  For the owner [fix]: O total sai errado quando há devolução. | Quem confere o caixa se perde.";
comBanco("relevant finding that never closes: card stops with the finding in the owner's words, and Resume clears it", async (t, banco) => {
  const m = montar(t, banco, { etapas: { seguranca: false }, rodar: { review: () => fala(`${achado("R1").trim()}${PARA_O_DONO}\n${LEVE("R2")}`) } });
  const c = await m.card();
  await m.rodada();
  assert.equal(await travam(m, banco, c), null, "corrigindo sozinho, nada trava");
  await m.rodada(); await m.rodada();
  assert.deepEqual([(await m.ler(c)).estado, (await m.ler(c)).motivo], ["travou", "a mesma falha 3 vezes"]);
  const r = await travam(m, banco, c);
  assert.deepEqual([r.discorda, r.itens.map((i) => [i.id, i.dono.texto])], [false, [["R1", "O total sai errado quando há devolução."]]], "só o relevante");
  await m.esteira.retomar({ numero: c.numero });
  assert.equal(await travam(m, banco, c), null);
});

comBanco("Dev disagrees with the review: the finding in the owner's words and the Dev's reason", async (t, banco) => {
  const m = montar(t, banco, { etapas: { seguranca: false }, rodar: { dev: (o, n) => fala(n === 2 ? "Discordo de R1: o pedido inclui a devolução" : "feito"), review: () => fala(`${achado("R1").trim()}${PARA_O_DONO}`) } });
  const c = await m.card();
  await m.rodada(); await m.rodada();
  assert.match(m.chamadas.filter((x) => x.etapa === "dev")[1].texto, /Discordo de <número[^\n]*o motivo vai na língua do dono/);
  const r = await travam(m, banco, c);
  assert.deepEqual([r.discorda, r.itens.map((i) => [i.dono.texto, i.porque])], [true, [["O total sai errado quando há devolução.", "o pedido inclui a devolução"]]]);
});
