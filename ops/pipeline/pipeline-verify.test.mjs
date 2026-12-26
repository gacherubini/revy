// QA, Review and Security: rounds, brakes, disagreements, card level and what each check looks at.
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { bancoDeTeste, semBanco } from "../tests/database-fixture.mjs";
import { cardDaConversa, evento, lerCard, mudar } from "./cards.mjs";
import { cardLigado, marcarFoco } from "../channel/telegram-cards.mjs";
import { criarRotasEsteira } from "../../site/server/pipeline.mjs";
import { criarTelegramNoPainel } from "../../site/server/telegram-dashboard.mjs";
import { criarAvisos } from "./notices.mjs";
import { DESFAZER, MANTER, PERGUNTA_DESFAZER, PERGUNTA_EXPIROU } from "./pipeline.mjs";
import { pastaDeTrabalho } from "./folder.mjs";
import { qaBarrado } from "./config.mjs";
import { SKILLS, PEDIDO, DO_DONO, nunca, pasta, ate, QA, REVIEW, PADRAO, PR, montar, cardEm, vermelha, rodada, tipos, TUDO, SPEC2, etapasDe, emOrdem, escrever, DUAS_RODADAS, ATE_O_FIM, fim, travado } from "../tests/whole-pipeline.mjs";

// Only QA: the tests of it and its rounds, without review before.
const SO_QA = { qa: true };
const UB = "AcmeLabs/caixa-de-ferramentas";
const MOTIVO_UB = qaBarrado(UB, { qaBarrado: [UB] });

test("all on: a tick runs Dev, Review and QA, in this order, and card becomes pr-pronta with QA criteria and No findings.", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const m = montar(t, banco, { etapas: TUDO, alcanca: DO_DONO, env: { PAINEL_DOMINIO: "painel.exemplo.com" } });
  const card = await cardEm(m, banco);
  await rodada(m);
  assert.deepEqual(etapasDe(m), ["dev", "review", "qa"]);
  const c = await lerCard(banco, card.numero);
  assert.equal(c.estado, "pr-pronta");
  assert.equal(c.volta, 0);
  assert.match(m.chamadas[2].texto, /^\/verification-before-completion\n/);
  assert.match(m.chamadas[1].texto, /O diff do card inteiro, contra origin\/main, já está pronto em \S*diff-completo\.patch: leia-o uma vez/);
  assert.deepEqual(m.diffs.map((d) => d.desde ?? null), [null]);
  assert.equal("navegador" in m.chamadas[2], false, "card sem tela: o QA vai sem navegador");
  const { corpo } = m.entregas[0];
  assert.match(corpo, /^## Summary\n\nAdds the CSV export\.\n/);
  assert.match(corpo, /## Acceptance criteria\n\n- \[x\] C1 Critério 1 — visto no teste 1\n/);
  assert.match(corpo, /## Review\n\nNo findings\.\n/);
  assert.match(corpo, /## Checks\n\n`npm test` passed/);
  assert.doesNotMatch(corpo, /QA comes in a later delivery|QA was not run|Review was not run/);
  assert.ok(corpo.includes(`Card: https://painel.exemplo.com/conversa?abrir=${card.conversa}`));
  assert.equal((await tipos(banco, card.numero, "qa")).length, 1);
  assert.equal((await tipos(banco, card.numero, "review")).length, 1);
  assert.deepEqual(m.descartes.map((d) => [d.conversa, d.rotulo, d.manter]), [
    [card.conversa, `esteira ${card.numero} review volta 0`, []], [card.conversa, `esteira ${card.numero} qa volta 0`, []]]);
  assert.deepEqual((await tipos(banco, card.numero, "etapa")).filter((e) => e.dados.etapa !== "dev").map((e) => [e.dados.etapa, e.dados.foto]), [["review", []], ["qa", []]]);
  assert.equal(m.entregas[0].cabeca, "c0ffee", "a PR sai com o commit que as conferências viram");
  assert.equal(m.esteira.vivo(card.numero), false);
});

test("QA with C2 fail: returns to queue at dev stage with round 1 and event volta; next Dev gets C2 line; green check does not zero, PR does", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  let qa = 0;
  const voltasNoQa = [];
  const m = montar(t, banco, { etapas: SO_QA, rodar: { qa: async (o) => {
    voltasNoQa.push((await lerCard(banco, o.card.numero)).volta);
    escrever(o, "qa.md", QA(++qa === 1 ? { 1: "pass", 2: "fail" } : { 1: "pass", 2: "pass" }));
  } } });
  const card = await cardEm(m, banco, {}, { spec: SPEC2 });
  await rodada(m);
  const c = await lerCard(banco, card.numero);
  assert.equal(c.estado, "na-fila");
  assert.equal(c.etapa, "dev");
  assert.equal(c.volta, 1);
  assert.equal(c.motivo, "QA: critério C2 falhou");
  assert.deepEqual(c.falhas, { "qa:2": 1 });
  const voltas = await tipos(banco, card.numero, "volta");
  assert.equal(voltas.length, 1);
  assert.equal(voltas[0].dados.origem, "qa");
  assert.deepEqual(voltas[0].dados.itens.map((i) => i.numero), [2]);
  assert.deepEqual(etapasDe(m), ["dev", "qa"]);
  await rodada(m);
  assert.deepEqual(etapasDe(m), ["dev", "qa", "dev", "qa"]);
  assert.match(m.chamadas[2].texto, /O QA reprovou estes critérios[^\n]*:\n- C2 \[fail\] Critério 2 — evidence: visto no teste 2$/);
  assert.equal(m.chamadas[2].primeira, true);
  assert.deepEqual(voltasNoQa, [0, 1], "a checagem verde segue com a volta do QA");
  const fim = await lerCard(banco, card.numero);
  assert.equal(fim.estado, "pr-pronta");
  assert.equal(fim.volta, 0);
  assert.deepEqual(fim.falhas, {});
});

// Card 10 (19 Dec): Grill closed "only the plan, outside repo" and spec got criterion "does not change repo files". Then the
// owner asked cleanup; QA barred by the old criterion and Dev undid its own work. The owner's later word wins.
const SPEC_C10 = "# Spec\n\nFaxina no motor.\n\n## Critérios de aceite\n\n1. Existe o plano de faxina.\n   Como verificar: abrir o plano.\n2. Este pedido não altera nenhum arquivo do repo.\n   Como verificar: `git diff main` vazio.\n";
const QA_C10_BARRA = "## Summary\nThe cleanup changed 138 files.\n## Criteria\n- C1 [pass] Plan exists — evidence: plano.md has six sections\n- C2 [fail] Request must not change repo files — evidence: git diff --shortstat shows 138 files changed\n";
const QA_C10_SUPERADO = "## Summary\nThe cleanup changed 138 files.\n## Criteria\n- C1 [pass] Plan exists — evidence: plano.md has six sections\n- C2 [pass] Request must not change repo files — evidence: superseded by the owner: \"faz a limpeza\"\n";
async function cardDoC10(m, banco, { fala = true } = {}) {
  const card = await cardEm(m, banco, {}, { spec: SPEC_C10 });
  await evento(banco, card.numero, "concluida", { etapa: "grill" });
  if (fala) {
    await evento(banco, card.numero, "mensagem", { id: "m-limpeza", texto: "faz a limpeza, eu te pedi pra fazer" });
    await evento(banco, card.numero, "respondida", { ids: ["m-limpeza"] });
  }
  return card;
}

test("card 10: spec says no repo change, owner asks cleanup after plan; Dev told to update spec and QA, with talk, does not bar", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const m = montar(t, banco, { etapas: TUDO, rodar: {
    // The fake QA follows the request: with the owner's word and the rule, criterion 2 goes superseded; without them, bars as on card 10.
    qa: (o) => escrever(o, "qa.md", /faz a limpeza, eu te pedi pra fazer/.test(o.texto) && /superseded by the owner/.test(o.texto) ? QA_C10_SUPERADO : QA_C10_BARRA),
  } });
  const card = await cardDoC10(m, banco);
  await rodada(m);
  assert.deepEqual(etapasDe(m), ["dev", "review", "qa"]);
  const [dev, review, qa] = m.chamadas;
  assert.match(dev.texto, /Se o dono mudou o que é para fazer depois do plano[^\n]*atualize \S*spec\.md antes de implementar/);
  assert.match(dev.texto, /O dono falou isto depois que o plano fechou[^\n]*\n- \[\d{4}-\d\d-\d\d \d\d:\d\d UTC\] faz a limpeza, eu te pedi pra fazer/);
  assert.match(qa.texto, /Uma decisão posterior do dono vale mais que um critério antigo do spec/);
  assert.match(review.texto, /faz a limpeza, eu te pedi pra fazer[\s\S]*não é achado bloqueante/);
  const fim = await lerCard(banco, card.numero);
  assert.equal(fim.estado, "pr-pronta");
  assert.equal((await tipos(banco, card.numero, "volta")).length, 0, "o QA não devolveu nada ao Dev");
  assert.match(m.entregas[0].corpo, /C2 Request must not change repo files — superseded by the owner/);
});

test("card 10 without owner talk after plan: spec criterion counts as before and QA returns to Dev, asking nothing", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const m = montar(t, banco, { etapas: SO_QA, rodar: { qa: (o) => escrever(o, "qa.md", QA_C10_BARRA) } });
  const card = await cardDoC10(m, banco, { fala: false });
  await rodada(m);
  assert.deepEqual(etapasDe(m), ["dev", "qa"]);
  assert.doesNotMatch(m.chamadas[1].texto, /O dono falou isto depois/);
  const c = await lerCard(banco, card.numero);
  assert.equal(c.estado, "na-fila");
  assert.equal(c.etapa, "dev");
  assert.equal(c.motivo, "QA: critério C2 falhou");
  assert.deepEqual((await tipos(banco, card.numero, "volta")).map((e) => e.dados.origem), ["qa"]);
  assert.equal((await tipos(banco, card.numero, "pergunta")).length, 0);
});

test("card 10, server net: QA still says undo what owner asked; card stops and asks owner. Keep: Dev does not undo and QA runs again", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  let qas = 0;
  const m = montar(t, banco, { etapas: SO_QA, rodar: { qa: (o) => escrever(o, "qa.md", ++qas === 1 ? QA_C10_BARRA : QA_C10_SUPERADO) } });
  const card = await cardDoC10(m, banco);
  await rodada(m);
  assert.deepEqual(etapasDe(m), ["dev", "qa"]);
  const parado = await lerCard(banco, card.numero);
  assert.equal(parado.estado, "travou");
  assert.equal(parado.etapa, "dev");
  assert.match(parado.motivo, /quer desfazer o que você pediu/);
  assert.equal(parado.volta, 0, "não conta nos freios");
  const [p] = await tipos(banco, card.numero, "pergunta");
  assert.match(p.dados.id, /^desfazer-/);
  assert.equal(p.dados.painel, true);
  assert.equal(p.dados.perguntas[0].question, PERGUNTA_DESFAZER);
  assert.deepEqual(p.dados.perguntas[0].options.map((o) => o.label), [MANTER, DESFAZER]);
  assert.deepEqual((await tipos(banco, card.numero, "volta")).map((e) => e.dados.origem), ["qa"]);
  // An answer arriving with the card already going does not count; a stopped card's reopens Dev.
  const r = await m.esteira.responder({ numero: card.numero, id: p.dados.id, respostas: { [PERGUNTA_DESFAZER]: MANTER } });
  assert.deepEqual(r, { entregue: true, reaberta: true });
  await assert.rejects(m.esteira.responder({ numero: card.numero, id: p.dados.id, respostas: { [PERGUNTA_DESFAZER]: DESFAZER } }), (e) => e.status === 409);
  await rodada(m);
  assert.deepEqual(etapasDe(m), ["dev", "qa", "dev", "qa"]);
  const dev = m.chamadas[2].texto;
  assert.match(dev, /O dono decidiu sobre os achados:\n- \[Painel: o QA reprovou C2 \(Request must not change repo files\) pedindo para desfazer o trabalho, e o dono escolheu "Manter o que fiz"\.\] Não desfaça nada\./);
  assert.match(dev, /Sobre "O conferente quer desfazer[^"]*": Manter o que fiz/);
  assert.match(m.chamadas[3].texto, /Sobre "O conferente quer desfazer[^"]*": Manter o que fiz/, "o QA de novo sabe da decisão");
  assert.equal((await lerCard(banco, card.numero)).estado, "pr-pronta");
});

test("card 10, server net: Undo takes QA round to Dev, as before question", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  let qas = 0;
  const m = montar(t, banco, { etapas: SO_QA, rodar: { qa: (o) => escrever(o, "qa.md", ++qas === 1 ? QA_C10_BARRA : QA_C10_SUPERADO) } });
  const card = await cardDoC10(m, banco);
  await rodada(m);
  const [p] = await tipos(banco, card.numero, "pergunta");
  await m.esteira.responder({ numero: card.numero, id: p.dados.id, respostas: { [PERGUNTA_DESFAZER]: DESFAZER } });
  await rodada(m);
  assert.deepEqual(etapasDe(m).slice(0, 3), ["dev", "qa", "dev"]);
  assert.match(m.chamadas[2].texto, /Sobre "O conferente quer desfazer[^"]*": Desfazer[\s\S]*O QA reprovou estes critérios[^\n]*:\n- C2 \[fail\] Request must not change repo files/);
  assert.doesNotMatch(m.chamadas[2].texto, /Não desfaça nada/);
});

// 20 Dec final review: the undo question stuck the card, but the dashboard route only gave open question in grill and
// fazendo. The screen showed only "Stuck", without buttons, and Telegram did not find the question: all went by Undo.
const COM_O_PAINEL = { terminal: true, modulos: { desenvolvedor: true } };
async function c10NaPergunta(t, banco, extra = {}) {
  let qas = 0;
  const m = montar(t, banco, { etapas: SO_QA, cliente: COM_O_PAINEL, rodar: { qa: (o) => escrever(o, "qa.md", ++qas === 1 ? QA_C10_BARRA : QA_C10_SUPERADO) }, ...extra });
  const card = await cardDoC10(m, banco);
  await rodada(m);
  const rotas = criarRotasEsteira({ raiz: m.raiz, banco, esteira: m.esteira, claudeCode: { andamento: () => [] }, env: {} });
  const ler = () => rotas.ler("/api/esteira/card", new URLSearchParams({ conversa: card.conversa }), { dono: "gustavo" });
  const escreverNa = (caminho, d) => rotas.escrever(caminho, { numero: card.numero, ...d }, { dono: "gustavo" });
  return { m, card, rotas, ler, escreverNa };
}

test("card 10 by dashboard route: undo question is open question of blocked card, two options; Keep by route reopens Dev without undoing", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const { m, card, rotas, ler, escreverNa } = await c10NaPergunta(t, banco);
  const lido = await ler();
  assert.equal(lido.card.estado, "travou");
  assert.equal(lido.card.esperandoVoce, true);
  assert.match(lido.perguntaAberta?.id ?? "", /^desfazer-/);
  assert.equal(lido.perguntaAberta.perguntas[0].question, PERGUNTA_DESFAZER);
  assert.deepEqual(lido.perguntaAberta.perguntas[0].options.map((o) => o.label), [MANTER, DESFAZER]);
  assert.equal(lido.perguntaAberta.perguntas[0].multiSelect, false);
  // The bell keeps counting the card as stuck (it is what it waits), only once.
  assert.deepEqual((await rotas.ler("/api/esteira/esperando", new URLSearchParams(), { dono: "gustavo" })).itens.map((i) => [i.numero, i.tipo]), [[card.numero, "travou"]]);
  const r = await escreverNa("/api/esteira/responder", { id: lido.perguntaAberta.id, respostas: { [PERGUNTA_DESFAZER]: MANTER } });
  assert.deepEqual(r, { entregue: true, reaberta: true });
  assert.equal((await ler()).perguntaAberta, null, "respondida, a pergunta sai da tela");
  await assert.rejects(escreverNa("/api/esteira/responder", { id: lido.perguntaAberta.id, respostas: { [PERGUNTA_DESFAZER]: DESFAZER } }), (e) => e.status === 409);
  await m.esteira.ocioso();
  await rodada(m);
  assert.deepEqual(etapasDe(m), ["dev", "qa", "dev", "qa"]);
  assert.match(m.chamadas[2].texto, /e o dono escolheu "Manter o que fiz"\.\] Não desfaça nada\./);
  assert.match(m.chamadas[2].texto, /Sobre "O conferente quer desfazer[^"]*": Manter o que fiz/);
  const fim = await ler();
  assert.equal(fim.card.estado, "pr-pronta");
  assert.equal(fim.perguntaAberta, null);
});

test("card 10 by dashboard route: Undo by route takes QA round to Dev; Resume without answer too, and question leaves screen", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const a = await c10NaPergunta(t, banco);
  const { id } = (await a.ler()).perguntaAberta;
  assert.deepEqual(await a.escreverNa("/api/esteira/responder", { id, respostas: { [PERGUNTA_DESFAZER]: DESFAZER } }), { entregue: true, reaberta: true });
  assert.equal((await a.ler()).perguntaAberta, null);
  await a.m.esteira.ocioso();
  await rodada(a.m);
  assert.deepEqual(etapasDe(a.m).slice(0, 3), ["dev", "qa", "dev"]);
  assert.match(a.m.chamadas[2].texto, /Sobre "O conferente quer desfazer[^"]*": Desfazer[\s\S]*O QA reprovou estes critérios[^\n]*:\n- C2 \[fail\] Request must not change repo files/);
  assert.doesNotMatch(a.m.chamadas[2].texto, /Não desfaça nada/);

  const b = await c10NaPergunta(t, banco);
  assert.ok((await b.ler()).perguntaAberta, "antes do Retomar, a pergunta está aberta");
  await b.escreverNa("/api/esteira/retomar", {});
  assert.equal((await b.ler()).perguntaAberta, null, "o Retomar decidiu: a pergunta já não vale");
  await b.m.esteira.ocioso();
  await rodada(b.m);
  assert.match(b.m.chamadas[2].texto, /O QA reprovou estes critérios[^\n]*:\n- C2 \[fail\]/);
  assert.doesNotMatch(b.m.chamadas[2].texto, /Não desfaça nada/);
});

test("card 10 by Telegram: undo question arrives with two options (not Travou line); \"manter\" answers it and Dev does not undo", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const tg = [], principal = [], focos = [];
  let m = null;
  // The agent bot marks the focused card (telegram-cards.mjs); the root only exists after montar, so focus waits for it.
  const avisos = criarAvisos({
    enviarAoDono: async (x) => { principal.push(x); }, env: {}, segredos: () => [],
    enviarPeloAgente: async (card, texto) => { tg.push(texto); focos.push(card); return true; },
    cardDe: (conversa) => cardDaConversa(banco, conversa), ligado: (n) => (m ? cardLigado(m.raiz, n) : false),
  });
  const x = await c10NaPergunta(t, banco, { avisos });
  m = x.m;
  writeFileSync(join(m.raiz, "config", "pessoas.json"), JSON.stringify({ gustavo: { dono: true, telegram: { id: 111 } } }));
  await m.esteira.ocioso();
  for (const c of focos) marcarFoco(m.raiz, c.agente, c.numero);
  assert.equal(tg.length, 1, tg.join(" | "));
  assert.match(tg[0], new RegExp(`^Card #${x.card.numero}: Botão de exportar`));
  assert.match(tg[0], /O conferente quer desfazer o que você pediu[^\n]*\n1\. Manter o que fiz\n2\. Desfazer\n\nResponda com o número ou escreva\./);
  assert.deepEqual(principal, [], "nada pelo bot principal");
  assert.ok(![...tg, ...principal].some((l) => /^Travou:/.test(l)), "a pergunta é o aviso, sem a linha de Travou");
  const telegram = criarTelegramNoPainel({ raiz: m.raiz, banco, rotasEsteira: x.rotas, enviarPeloAgente: async () => {}, env: {} });
  const r = await telegram.receber({ entrada: "gustavo--dev", texto: "manter", proposta: null });
  assert.equal(r.resposta, `Respondi no card #${x.card.numero}.`);
  await m.esteira.ocioso();
  await rodada(m);
  assert.match(m.chamadas[2].texto, /e o dono escolheu "Manter o que fiz"\.\] Não desfaça nada\./);
});

// Final review, FI1: a red check mid QA and Review phase does not erase what QA sent back.
test("QA with C2 fail and Dev round leaves check red: next Dev gets C2 and check output", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  let qa = 0;
  const m = montar(t, banco, { etapas: SO_QA, checar: [{ ok: true, saida: "ok", assinatura: "" }, vermelha("FAIL x.test")], rodar: {
    qa: (o) => escrever(o, "qa.md", QA(++qa === 1 ? { 1: "pass", 2: "fail" } : { 1: "pass", 2: "pass" })),
  } });
  const card = await cardEm(m, banco, {}, { spec: SPEC2 });
  await rodada(m);
  await rodada(m);
  assert.deepEqual(etapasDe(m), ["dev", "qa", "dev"]);
  assert.equal((await lerCard(banco, card.numero)).estado, "na-fila");
  await rodada(m);
  assert.deepEqual(etapasDe(m), ["dev", "qa", "dev", "dev", "qa"]);
  // The round after the red one resumes the Dev session that answered QA and gets only what is new: the still-open C2 and output.
  const depoisDaVermelha = m.chamadas[3];
  assert.equal(depoisDaVermelha.primeira, false);
  assert.equal(depoisDaVermelha.sessao, m.chamadas[2].sessao);
  assert.match(depoisDaVermelha.texto, /^\[Painel: depois da sua última volta o servidor commitou e rodou a checagem, que falhou/);
  assert.match(depoisDaVermelha.texto, /O QA reprovou estes critérios[^\n]*:\n- C2 \[fail\] Critério 2 — evidence: visto no teste 2\n\nA checagem anterior falhou\. Saída:\nFAIL x\.test\n/);
  assert.doesNotMatch(depoisDaVermelha.texto, /Pedido do card/);
  assert.match(m.chamadas[2].texto, /corrija o que voltou, em qualquer ticket do spec/);
  assert.equal((await lerCard(banco, card.numero)).estado, "pr-pronta");
});

test("Review with blocking R1 and Dev round leaves check red: next Dev can still disagree with R1", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  let dev = 0;
  const R1 = "- R1 [blocking] src/a.mjs:12 — falta tratar o arquivo vazio";
  const m = montar(t, banco, { etapas: TUDO, checar: [{ ok: true, saida: "ok", assinatura: "" }, vermelha("FAIL x.test")], rodar: {
    dev: () => (++dev === 3 ? { texto: "olhei", textos: ["Consertei o teste.\nDiscordo de R1: o vazio nunca chega aqui"], erro: null } : PADRAO.dev()),
    review: (o) => escrever(o, "review.md", REVIEW(R1)),
  } });
  const card = await cardEm(m, banco);
  for (let i = 0; i < 3; i++) await rodada(m);
  assert.deepEqual(etapasDe(m), ["dev", "review", "dev", "dev"]);
  assert.match(m.chamadas[3].texto, /O Review achou estes bloqueantes[^\n]*:\n- R1 \[blocking\] src\/a\.mjs:12 — falta tratar o arquivo vazio\n\nA checagem anterior falhou\. Saída:\nFAIL x\.test\n/);
  assert.equal(m.chamadas[3].sessao, m.chamadas[2].sessao, "a volta da vermelha segue na mesma sessão");
  const c = await lerCard(banco, card.numero);
  assert.equal(c.estado, "travou");
  assert.equal(c.motivo, "O Dev discorda do achado R1. Decida no card.");
  const [disc] = await tipos(banco, card.numero, "discordancia");
  assert.deepEqual(disc.dados.achados, [{ achado: "R1", motivo: "o vazio nunca chega aqui", local: "src/a.mjs:12", texto: "falta tratar o arquivo vazio" }]);
});

// Final review, FI3: spec with repeated criterion reaches QA (card from before the rule, spec edited after Product).
test("spec with repeated criterion in QA: card blocks at qa stage without reopening QA", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const m = montar(t, banco, { etapas: SO_QA });
  const card = await cardEm(m, banco, {}, { spec: "## Critérios de aceite\n\n1. CSV. Como verificar: a\n1. PDF. Como verificar: b\n" });
  await rodada(m);
  assert.deepEqual(etapasDe(m), ["dev", "qa"]);
  const c = await lerCard(banco, card.numero);
  assert.equal(c.estado, "travou");
  assert.equal(c.etapa, "qa");
  assert.equal(c.motivo, "A etapa qa não fechou: critério 1 repetido no spec.md; numere os critérios em sequência (1, 2, 3) e clique em Retomar.");
});

// Final review, FI2: expired question in a background stage does not leave the card in fazendo without a run.
test("expiring QA question: card blocks with notice and frees slot; late answer does not deliver; Resume reopens QA", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const enviados = [];
  const avisos = criarAvisos({ enviarAoDono: async (x) => { enviados.push(x); }, env: {} });
  let qa = 0;
  const m = montar(t, banco, { etapas: SO_QA, avisos, rodar: {
    qa: async (o) => {
      if (++qa === 1) { await o.aoPergunta({ id: "q1", perguntas: [{ question: "Qual usuário de teste?" }] }); await nunca(); }
      escrever(o, "qa.md", QA());
    },
  } });
  const card = await cardEm(m, banco);
  await m.esteira.tique();
  await ate(() => m.esteira.perguntaAberta(card.numero).length === 1);
  assert.equal((await lerCard(banco, card.numero)).estado, "fazendo");
  m.timers[0].fn();
  assert.equal(m.esteira.vivo(card.numero), false, "a vaga sai na hora");
  await m.esteira.ocioso();
  const travado = await lerCard(banco, card.numero);
  assert.equal(travado.estado, "travou");
  assert.equal(travado.etapa, "qa");
  assert.equal(travado.motivo, PERGUNTA_EXPIROU);
  assert.equal(travado.motivo, "A pergunta expirou sem resposta. Clique em Retomar para reabrir a etapa.");
  assert.deepEqual((await tipos(banco, card.numero, "pergunta-expirou")).map((e) => e.dados), [{ id: "q1" }]);
  assert.deepEqual(enviados, ["Pergunta: Botão de exportar: Qual usuário de teste?", `Travou: Botão de exportar (gustavocardoso/x): ${PERGUNTA_EXPIROU}`]);
  assert.deepEqual(await m.esteira.responder({ numero: card.numero, id: "q1", respostas: { "Qual usuário de teste?": "admin" } }), { entregue: false });
  assert.equal((await lerCard(banco, card.numero)).estado, "travou");

  const r = await m.esteira.retomar({ numero: card.numero });
  assert.equal(r.estado, "na-fila");
  assert.equal(r.etapa, "qa");
  await rodada(m);
  assert.deepEqual(etapasDe(m), ["dev", "qa", "qa"]);
  assert.equal(m.chamadas[2].primeira, true);
  assert.equal((await lerCard(banco, card.numero)).estado, "pr-pronta");
});

test("Review with R1 [blocking] three times same file: blocks with 'a mesma falha 3 vezes'", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  let n = 0;
  const m = montar(t, banco, { etapas: TUDO, rodar: { review: (o) => escrever(o, "review.md", REVIEW(`- R1 [blocking] src/a.mjs:${10 + n++} — quebra o critério 1`)) } });
  const card = await cardEm(m, banco);
  await rodada(m);
  const um = await lerCard(banco, card.numero);
  assert.equal(um.estado, "na-fila");
  assert.equal(um.motivo, "Review: achado R1 bloqueante");
  await rodada(m);
  assert.match(m.chamadas[2].texto, /O Review achou estes bloqueantes; use a skill receiving-code-review[^\n]*:\n- R1 \[blocking\] src\/a\.mjs:10 — quebra o critério 1$/);
  await rodada(m);
  const c = await lerCard(banco, card.numero);
  assert.equal(c.estado, "travou");
  assert.equal(c.motivo, "a mesma falha 3 vezes");
  assert.equal(c.volta, 3);
  assert.equal(c.etapa, "dev");
  assert.equal((await tipos(banco, card.numero, "freio")).length, 1);
  assert.equal(etapasDe(m).filter((e) => e === "review").length, 3);
  assert.equal(m.entregas.length, 0);
});

test("red QA on same criterion three times blocks with 'a mesma falha 3 vezes'; 5 rounds adding check, QA and Review block", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const sempre = montar(t, banco, { etapas: SO_QA, rodar: { qa: (o) => escrever(o, "qa.md", QA({ 1: "fail" })) } });
  const a = await cardEm(sempre, banco);
  for (let i = 0; i < 3; i++) await rodada(sempre);
  const ca = await lerCard(banco, a.numero);
  assert.equal(ca.estado, "travou");
  assert.equal(ca.motivo, "a mesma falha 3 vezes");

  // Round 1 check, 2 QA (C1), 3 Review, 4 check, 5 QA (C2): each a different failure, the fifth sticks.
  let qa = 0, reviews = 0;
  const resultados = [{ 1: "fail", 2: "pass" }, { 1: "pass", 2: "fail" }];
  const m = montar(t, banco, {
    etapas: TUDO, checar: [vermelha("quebrou 1", "f1"), { ok: true, saida: "ok", assinatura: "" }, { ok: true, saida: "ok", assinatura: "" }, vermelha("quebrou 2", "f2")],
    rodar: { qa: (o) => escrever(o, "qa.md", QA(resultados[qa++])), review: (o) => escrever(o, "review.md", ++reviews === 2 ? REVIEW("- R1 [blocking] src/a.mjs:1 — quebra") : REVIEW()) },
  });
  const b = await cardEm(m, banco, {}, { spec: SPEC2 });
  for (let i = 0; i < 4; i++) {
    await rodada(m);
    assert.equal((await lerCard(banco, b.numero)).volta, i + 1);
  }
  await rodada(m);
  const cb = await lerCard(banco, b.numero);
  assert.equal(cb.estado, "travou");
  assert.equal(cb.motivo, "5 voltas sem passar no QA");
  assert.deepEqual((await tipos(banco, b.numero, "volta")).map((e) => e.dados.origem), ["checagem", "qa", "review", "checagem", "qa"]);
});

test("spec with 2 tickets and 2 criteria, with QA: ticket 1 closes on green check; QA only runs at end, and its round goes to Dev without loose ticket", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  let qa = 0;
  const voltasNoQa = [];
  const verde = { ok: true, saida: "ok", assinatura: "" };
  const m = montar(t, banco, { etapas: SO_QA, checar: [verde, verde, vermelha("quebrou")], rodar: { qa: async (o) => {
    voltasNoQa.push((await lerCard(banco, o.card.numero)).volta);
    escrever(o, "qa.md", QA(++qa === 1 ? { 1: "fail", 2: "pass" } : { 1: "pass", 2: "pass" }));
  } } });
  const card = await cardEm(m, banco, { volta: 2, semProgresso: 1, falhas: { f1: 1 } }, { spec: `${SPEC2}\n## Tickets\n\n1. CSV.\n2. PDF.\n` });
  await rodada(m);
  const um = await lerCard(banco, card.numero);
  assert.deepEqual(etapasDe(m), ["dev"], "o ticket 1 não passa pelo QA");
  assert.equal(um.estado, "na-fila");
  assert.equal(um.subcard, 1);
  assert.equal(um.volta, 0, "a troca de ticket zera os freios");
  assert.equal(um.semProgresso, 0);
  assert.deepEqual(um.falhas, {});
  await rodada(m);
  assert.deepEqual(etapasDe(m), ["dev", "dev", "qa"]);
  assert.match(m.chamadas[1].texto, /trabalhe só no ticket 2/);
  const voltou = await lerCard(banco, card.numero);
  assert.equal(voltou.volta, 1);
  assert.equal(voltou.motivo, "QA: critério C1 falhou");
  await rodada(m);
  assert.equal((await lerCard(banco, card.numero)).volta, 2, "checagem vermelha na fase do QA");
  await rodada(m);
  assert.deepEqual(etapasDe(m), ["dev", "dev", "qa", "dev", "dev", "qa"]);
  for (const i of [3, 4]) assert.doesNotMatch(m.chamadas[i].texto, /trabalhe só no ticket/, `Dev ${i}`);
  assert.match(m.chamadas[3].texto, /corrija o que voltou, em qualquer ticket do spec/);
  // The round after red resumes the previous round's session, with only the output (and the still-open C1).
  assert.equal(m.chamadas[4].sessao, m.chamadas[3].sessao);
  assert.match(m.chamadas[4].texto, /A checagem anterior falhou\. Saída:\nquebrou\n/);
  assert.deepEqual(voltasNoQa, [0, 2], "depois que o QA começa, a checagem verde não zera");
  const fim = await lerCard(banco, card.numero);
  assert.equal(fim.estado, "pr-pronta");
  assert.equal(fim.volta, 0);
  assert.equal(m.entregas.length, 1);
  assert.match(m.entregas[0].corpo, /- \[x\] C1 Critério 1[^\n]*\n- \[x\] C2 Critério 2/);
});

test("QA touching worktree: tracked goes to stash and every untracked it created leaves (what was there stays); card goes to PR", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  let m;
  m = montar(t, banco, { etapas: TUDO, rodar: { qa: (o) => { m.git.sujo = true; m.git.novos.push("notas.txt", "docs/fundo/x.png"); PADRAO.qa(o); } } });
  m.git.novos = ["antes.txt"];
  const card = await cardEm(m, banco);
  await rodada(m);
  assert.deepEqual(etapasDe(m), ["dev", "review", "qa"]);
  assert.equal((await lerCard(banco, card.numero)).estado, "pr-pronta");
  assert.deepEqual(m.git.novos, ["antes.txt"], "nada do que já estava foi apagado");
  assert.deepEqual(m.descartes.map((d) => d.manter), [["antes.txt"], ["antes.txt"]]);
  const avisos = (await tipos(banco, card.numero, "aviso")).map((e) => e.dados.texto);
  assert.ok(avisos.includes("O QA mexeu no código; guardei num stash e segui com o código que passou na checagem."));
  assert.ok(avisos.some((a) => /^Já havia arquivos novos no worktree antes do QA;.*antes\.txt/.test(a)));
  assert.ok(avisos.some((a) => /^Já havia arquivos novos no worktree antes do Review;.*antes\.txt/.test(a)), "o aviso nomeia a etapa certa");
  const [apagados] = await tipos(banco, card.numero, "apagados");
  assert.equal(apagados.dados.etapa, "qa");
  assert.deepEqual(apagados.dados.arquivos, ["notas.txt", "docs/fundo/x.png"]);
  assert.match(apagados.dados.texto, /^Apaguei do worktree os arquivos novos que o QA criou: notas\.txt, docs\/fundo\/x\.png\.$/);
  assert.equal(m.descartes[1].rotulo, `esteira ${card.numero} qa volta 0`);
});

test("blocks instead of going on: Dev commit with error, QA that commits, failing cleanup, unreadable HEAD and failing photo", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const casos = [
    { nome: "commit", ciclo: { commitarCard: async () => ({ mudou: false, erro: "index.lock existe" }) }, motivo: /^O commit da volta falhou: index\.lock existe$/, etapas: ["dev"] },
    { nome: "QA commita", qa: (m) => { m.git.cabeca = "outro-head"; }, motivo: /^O QA fez commit no worktree do card;.*git reset --hard c0ffee e clique em Retomar\.$/, etapas: ["dev", "qa"] },
    { nome: "limpeza", antes: (m) => { m.git.descartar = () => ({ descartou: false, novos: [], erro: "git stash falhou" }); }, motivo: /^Não consegui limpar o que o QA deixou no worktree: git stash falhou$/, etapas: ["dev", "qa"] },
    { nome: "HEAD", antes: (m) => { m.git.cabeca = null; }, motivo: /^Não consegui ler o commit do worktree do card para conferir o código\.$/, etapas: ["dev"] },
    { nome: "foto", antes: (m) => { m.git.foto = null; }, motivo: /^Não consegui listar os arquivos do worktree antes do QA\.$/, etapas: ["dev"] },
  ];
  for (const caso of casos) {
    let m;
    m = montar(t, banco, { etapas: SO_QA, ciclo: caso.ciclo ?? {}, rodar: { qa: (o) => { caso.qa?.(m); PADRAO.qa(o); } } });
    caso.antes?.(m);
    const card = await cardEm(m, banco);
    await rodada(m);
    const c = await lerCard(banco, card.numero);
    assert.equal(c.estado, "travou", caso.nome);
    assert.match(c.motivo, caso.motivo, caso.nome);
    assert.deepEqual(etapasDe(m), caso.etapas, caso.nome);
    if (caso.nome === "commit") assert.equal(m.checagens.length, 0, "commit com erro não roda a checagem");
    if (caso.nome === "foto") assert.equal(c.etapa, "qa");
  }
});

test("QA creating file and ending in error: after Resume, new QA uses failed session photo and file does not reach PR", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  let m, qa = 0;
  const entregues = [];
  m = montar(t, banco, { etapas: SO_QA,
    ciclo: { entregarCard: async (o) => { entregues.push([...m.git.novos]); return { pr: PR }; } },
    rodar: { qa: (o) => {
      if (++qa === 1) { m.git.novos.push("servidor.log"); return { texto: "", textos: [], erro: "o processo caiu" }; }
      PADRAO.qa(o);
    } } });
  const card = await cardEm(m, banco);
  await rodada(m);
  const c = await lerCard(banco, card.numero);
  assert.equal(c.estado, "travou");
  assert.equal(c.etapa, "qa");
  assert.deepEqual(m.git.novos, ["servidor.log"], "o erro travou sem limpar");
  await m.esteira.retomar({ numero: card.numero });
  await rodada(m);
  assert.deepEqual(etapasDe(m), ["dev", "qa", "qa"]);
  assert.equal((await lerCard(banco, card.numero)).estado, "pr-pronta");
  const fotos = (await tipos(banco, card.numero, "etapa")).filter((e) => e.dados.etapa === "qa" && e.dados.nova).map((e) => e.dados.foto);
  assert.deepEqual(fotos, [[], []], "o começo novo depois do erro reusa a foto da sessão que falhou");
  assert.deepEqual(m.git.novos, []);
  assert.deepEqual(entregues, [[]], "nada do QA que falhou chega ao entregarCard");
  assert.deepEqual((await tipos(banco, card.numero, "apagados"))[0].dados.arquivos, ["servidor.log"]);
});

test("old qa.md does not pass: new QA start keeps previous as qa-volta-<n>.md; reopening pronta does not keep again", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  let qa = 0;
  const m = montar(t, banco, { etapas: SO_QA, rodar: {
    qa: (o) => { if (++qa === 1) escrever(o, "qa.md", QA({ 1: "fail" })); },
  } });
  const card = await cardEm(m, banco);
  await rodada(m);
  assert.equal((await lerCard(banco, card.numero)).volta, 1);
  await rodada(m);
  const c = await lerCard(banco, card.numero);
  assert.equal(c.estado, "travou");
  assert.equal(c.motivo, "A etapa qa não fechou duas vezes: falta o qa.md.");
  assert.deepEqual(etapasDe(m), ["dev", "qa", "dev", "qa", "qa"]);
  assert.equal(m.chamadas[4].primeira, false, "o reabrir retoma a sessão");
  const pasta = pastaDeTrabalho(m.raiz, card.numero);
  assert.equal(existsSync(join(pasta, "qa.md")), false);
  assert.match(readFileSync(join(pasta, "qa-volta-1.md"), "utf8"), /C1 \[fail\]/);
  assert.equal(existsSync(join(pasta, "qa-volta-1-2.md")), false);
  assert.equal(m.entregas.length, 0);
});

test("proceeding without slot for QA (409): card waits in queue at qa stage, and next tick starts it", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  let soltarDev;
  const devPreso = new Promise((r) => { soltarDev = r; });
  const m = montar(t, banco, { etapas: SO_QA, rodar: { dev: async () => { await devPreso; return PADRAO.dev(); }, grill: nunca } });
  const a = await cardEm(m, banco);
  await m.esteira.tique();
  await ate(() => m.chamadas.length === 1);
  const b = await m.esteira.criarCard(PEDIDO);
  // With the owner slot busy by B's grill, a single process: A's QA does not fit.
  const arquivo = join(m.raiz, "config", "agentes.json");
  const cfg = JSON.parse(readFileSync(arquivo, "utf8"));
  cfg.agentes.dev.esteira.freios = { processos: 1 };
  writeFileSync(arquivo, JSON.stringify(cfg));
  soltarDev();
  await ate(async () => (await lerCard(banco, a.numero)).estado === "na-fila");
  const c = await lerCard(banco, a.numero);
  assert.equal(c.etapa, "qa");
  assert.equal(c.motivo, null);
  assert.deepEqual(etapasDe(m), ["dev", "grill"]);
  await m.esteira.cancelar(b.numero);
  await m.esteira.ocioso();
  await rodada(m);
  assert.deepEqual(etapasDe(m), ["dev", "grill", "qa"]);
  assert.equal((await lerCard(banco, a.numero)).estado, "pr-pronta");
});

test("card with screen: QA gets browser with screenshots and profile in card folder; Dev and Review no; PR carries screenshots page link", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const m = montar(t, banco, { etapas: TUDO, alcanca: DO_DONO, env: { PAINEL_DOMINIO: "painel.exemplo.com" }, rodar: { qa: (o) => {
    mkdirSync(o.navegador.saida, { recursive: true });
    writeFileSync(join(o.navegador.saida, "c1-lista.png"), "png");
    escrever(o, "qa.md", QA({ 1: "pass" }, { 1: "c1-lista.png" }));
  } } });
  const card = await cardEm(m, banco, { tela: true });
  await rodada(m);
  const base = pastaDeTrabalho(m.raiz, card.numero);
  const qa = m.chamadas.find((c) => c.etapa === "qa");
  assert.deepEqual(qa.navegador, { saida: join(base, "prints"), perfil: join(base, "navegador-perfil") });
  for (const c of m.chamadas.filter((x) => x.etapa !== "qa")) assert.equal("navegador" in c, false, c.etapa);
  assert.equal((await lerCard(banco, card.numero)).estado, "pr-pronta");
  assert.ok(m.entregas[0].corpo.includes(`## Screenshots\n\n- [All screenshots (1)](https://painel.exemplo.com/card/${card.numero}/prints)`));
});

test("rapid Dev with screen: own browser, and leftover profile leaves; without screen, or only answering owner, no", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const m = montar(t, banco, { etapas: TUDO, rodar: { dev: nunca } });
  const card = await cardEm(m, banco, { tela: true, nivel: "rapida" });
  await m.esteira.tique();
  await ate(() => m.chamadas.length === 1);
  const base = pastaDeTrabalho(m.raiz, card.numero);
  assert.deepEqual(m.chamadas[0].navegador, { saida: join(base, "prints"), perfil: join(base, "navegador-perfil") });
  assert.match(m.chamadas[0].texto, /É uma tarefa rápida/);
  await m.esteira.cancelar(card.numero);
  await m.esteira.ocioso();
  for (const campos of [{ tela: false }, { estado: "pr-pronta", etapa: "review", pr: PR }]) {
    const n = montar(t, banco, { etapas: TUDO });
    const outro = await cardEm(n, banco, { tela: true, nivel: "rapida", ...campos });
    if (campos.pr) await n.esteira.mensagem({ numero: outro.numero, texto: "já está no ar?" });
    await rodada(n);
    assert.equal(n.chamadas[0].etapa, "dev");
    assert.equal("navegador" in n.chamadas[0], false, JSON.stringify(campos));
    await n.esteira.cancelar(outro.numero).catch(() => {});
  }
});

test("effort: normal QA runs medium and rest at card's; cuidadosa, all at card's", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  for (const [nivel, esperado] of [["normal", ["max", "max", "medium"]], [null, ["max", "max", "medium"]], ["cuidadosa", ["max", "max", "max"]]]) {
    const m = montar(t, banco, { etapas: TUDO });
    const c = await cardEm(m, banco, { nivel });
    await banco.consultar("update esteira_cards set esforco = 'max' where numero = $1", [c.numero]);
    await rodada(m);
    assert.deepEqual(m.chamadas.filter((x) => x.etapa !== "seguranca").map((x) => [x.etapa, x.card.esforco]), [["dev", esperado[0]], ["review", esperado[1]], ["qa", esperado[2]]], String(nivel));
    assert.equal((await lerCard(banco, c.numero)).esforco, "max", "o card não muda");
  }
});

test("model per stage: grill, QA, review and security go on Sonnet; dev and other-model card stay", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const m = montar(t, banco, { etapas: { ...TUDO, seguranca: true } });
  const c = await cardEm(m, banco, {});
  await banco.consultar("update esteira_cards set modelo = 'claude-code' where numero = $1", [c.numero]);
  await rodada(m);
  const porEtapa = Object.fromEntries(m.chamadas.map((x) => [x.etapa, x.card.modelo]));
  assert.equal(porEtapa.qa, "sonnet");
  assert.equal(porEtapa.review, "sonnet");
  assert.equal(porEtapa.seguranca, "sonnet");
  assert.equal(porEtapa.dev, "claude-code");
  assert.equal((await lerCard(banco, c.numero)).modelo, "claude-code", "o card não muda");
  const d = montar(t, banco, { etapas: TUDO });
  const outro = await cardEm(d, banco, {});
  await banco.consultar("update esteira_cards set modelo = 'claude-code-deepseek' where numero = $1", [outro.numero]);
  await rodada(d);
  assert.deepEqual(d.chamadas.map((x) => x.card.modelo), d.chamadas.map(() => "claude-code-deepseek"));
});

test("skill level does not use does not block: without implement rapid runs, without code-review only cuidadosa blocks", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const skills = SKILLS.filter((s) => s !== "implement" && s !== "code-review");
  const rapida = montar(t, banco, { etapas: TUDO, skills });
  const a = await cardEm(rapida, banco, { nivel: "rapida" });
  await rodada(rapida);
  assert.equal((await lerCard(banco, a.numero)).estado, "pr-pronta");
  assert.equal((await tipos(banco, a.numero, "aviso")).length, 0, "nem avisa da skill que não usa");
  for (const [nivel, estado] of [["normal", "pr-pronta"], ["cuidadosa", "travou"]]) {
    const m = montar(t, banco, { etapas: TUDO, skills: SKILLS.filter((s) => s !== "code-review") });
    const c = await cardEm(m, banco, { nivel });
    await rodada(m);
    const fim = await lerCard(banco, c.numero);
    assert.equal(fim.estado, estado, nivel);
    if (estado === "travou") assert.match(fim.motivo, /Falta a skill code-review/);
  }
});

test("second round: QA and Review get previous report and commit and only check what changed", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const m = montar(t, banco, { etapas: TUDO, rodar: DUAS_RODADAS() });
  const card = await cardEm(m, banco, {}, { spec: SPEC2 });
  await ATE_O_FIM(m);
  assert.equal((await lerCard(banco, card.numero)).estado, "pr-pronta");
  assert.deepEqual(m.chamadas.map((x) => x.etapa), ["dev", "review", "dev", "review", "qa", "dev", "review", "qa"]);
  const [qa1, qa2] = m.chamadas.filter((x) => x.etapa === "qa").map((x) => x.texto);
  const [rev1, rev2, rev3] = m.chamadas.filter((x) => x.etapa === "review").map((x) => x.texto);
  const pasta = pastaDeTrabalho(m.raiz, card.numero);
  assert.match(qa1, /Verifique cada critério/);
  assert.doesNotMatch(qa1, /git diff|from round/);
  const guardado = (texto, etapa) => texto.match(new RegExp(`${etapa}-volta-[\\d-]+\\.md`))?.[0];
  assert.doesNotMatch(qa2, /Verifique cada critério/);
  assert.ok(qa2.includes("`git diff c0ffee2..HEAD`"));
  assert.ok(qa2.includes("evidence: from round 1, not affected:"));
  assert.match(qa2, /só C2, que falhou, e os critérios que esse diff pode afetar/);
  assert.match(readFileSync(join(pasta, guardado(qa2, "qa")), "utf8"), /C2 \[fail\]/);
  assert.doesNotMatch(rev1, /diff-novo/);
  for (const texto of [rev2, rev3]) assert.match(texto, /O que mudou desde ele está em \S*diff-novo-review\.patch/);
  assert.deepEqual(m.diffs.map((d) => [basename(d.arquivo), d.desde ?? null]), [
    ["diff-completo.patch", null], ["diff-completo.patch", null], ["diff-novo-review.patch", "c0ffee"], ["diff-completo.patch", null], ["diff-novo-review.patch", "c0ffee2"]]);
  assert.match(readFileSync(join(pasta, guardado(rev2, "review")), "utf8"), /R1 \[blocking\]/);
});

test("second round: without report, commit outside branch, or card that became cuidadosa, request is whole; in always cuidadosa, only what changed", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  for (const caso of ["sumido", "fora", "cuidadosa", "virou"]) {
    const rodar = DUAS_RODADAS();
    const m = montar(t, banco, { etapas: TUDO, rodar: { ...rodar, dev: (o) => {
      const pasta = o.extraDirs[0];
      if (caso === "sumido") for (const f of ["qa.md", "review.md", "seguranca.md"]) rmSync(join(pasta, f), { force: true });
      if (caso === "virou" && m.chamadas.length > 3) m.git.mudados = ["src/login.mjs"];
    } } });
    if (caso === "fora") m.git.naBranch = false;
    await cardEm(m, banco, { nivel: caso === "cuidadosa" ? "cuidadosa" : "normal" }, { spec: SPEC2 });
    await ATE_O_FIM(m);
    const textos = (etapa) => m.chamadas.filter((x) => x.etapa === etapa).map((x) => x.texto);
    const qa2 = textos("qa")[1], rev2 = textos("review")[caso === "virou" ? 2 : 1];
    if (caso === "cuidadosa") { assert.match(qa2, /git diff c0ffee/); assert.match(rev2, /^Você está na etapa Review[\s\S]*diff-novo-review\.patch[\s\S]*sem subagentes/); }
    else { assert.match(qa2, /Verifique cada critério/, caso); assert.doesNotMatch(qa2, /from round/, caso); }
    if (caso !== "cuidadosa") assert.doesNotMatch(rev2, /diff-novo|ponto fixo: `c0ffee/, caso);
  }
});

test("after a small correction: Dev on Sonnet, one reviewer without helpers, and Security only if the correction is sensitive", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  for (const [arquivo, segurancas] of [["src/tela.mjs", 1], ["src/login.mjs", 2]]) {
    let vez = 0;
    const m = montar(t, banco, { etapas: { ...TUDO, qa: false }, rodar: { review: (o) => escrever(o, "review.md", ++vez === 1 ? "## Findings\n- R1 [blocking] src/tela.mjs:3 — conta errada\n" : "## Findings\nNone.\n") } });
    m.git.entre = [arquivo];
    const card = await cardEm(m, banco, { nivel: "cuidadosa" }, { spec: SPEC2 });
    await ATE_O_FIM(m);
    assert.equal((await lerCard(banco, card.numero)).estado, "pr-pronta", arquivo);
    const de = (etapa) => m.chamadas.filter((x) => x.etapa === etapa);
    assert.deepEqual(de("dev").map((x) => x.card.modelo ?? null), [de("dev")[0].card.modelo ?? null, "sonnet"], "a primeira escrita fica no modelo do card");
    assert.notEqual(de("dev")[0].card.modelo, "sonnet");
    assert.deepEqual(de("review").map((x) => x.alone === true), [false, true]);
    assert.match(de("review")[0].texto, /^\/code-review/);
    assert.equal(de("seguranca").length, segurancas, arquivo);
    const [, segundo] = de("review").map((x) => x.texto);
    if (segurancas === 1) assert.match(segundo, /A segurança não volta nesta rodada/); else assert.match(segundo, /A segurança é conferida à parte/);
  }
});

test("interrupted second QA round: retomar gets same request, with closed round report", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  let vez = 0;
  const m = montar(t, banco, { etapas: { ...TUDO, review: false }, rodar: { qa: (o) => {
    if (++vez === 2) { escrever(o, "qa.md", "pela metade"); throw new Error("caiu"); }
    escrever(o, "qa.md", QA({ 1: "pass", 2: vez === 1 ? "fail" : "pass" }));
  } } });
  const card = await cardEm(m, banco, {}, { spec: SPEC2 });
  await rodada(m); await rodada(m);
  assert.equal((await lerCard(banco, card.numero)).estado, "travou");
  await m.esteira.retomar({ numero: card.numero });
  await rodada(m);
  const [, qa2, qa3] = m.chamadas.filter((x) => x.etapa === "qa").map((x) => x.texto.match(/qa-volta-[\d-]+\.md/)?.[0]);
  assert.ok(qa2);
  assert.equal(qa3, qa2);
  assert.equal((await lerCard(banco, card.numero)).estado, "pr-pronta");
});

// ---------- Level: sensitive file lock and owner's change ----------

const MAIS_CUIDADO = "Isto mexe em login e senha. Vou conferir com mais cuidado.";
const niveis = async (banco, numero) => (await tipos(banco, numero, "nivel")).map((e) => e.dados);
const andamentos = async (banco, numero) => (await tipos(banco, numero, "andamento")).map((e) => e.dados.texto);

test("lock: rapid touching login rises to cuidadosa and gets whole review and QA, with one line only", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const m = montar(t, banco, { etapas: TUDO });
  m.git.mudados = ["site/server/login.mjs", "src/a.mjs"];
  const card = await cardEm(m, banco, { nivel: "rapida" });
  await rodada(m);
  const c = await lerCard(banco, card.numero);
  assert.deepEqual([c.estado, c.nivel, c.nivelMinimo], ["pr-pronta", "cuidadosa", "cuidadosa"]);
  assert.deepEqual(emOrdem(m.chamadas).map((x) => x.etapa), ["dev", "review", "seguranca", "qa"]);
  assert.match(emOrdem(m.chamadas)[1].texto, /^\/code-review/);
  assert.deepEqual(await niveis(banco, card.numero), [{ de: "rapida", para: "cuidadosa", por: "sensivel", arquivos: ["site/server/login.mjs"] }]);
  assert.equal((await andamentos(banco, card.numero)).filter((x) => x === MAIS_CUIDADO).length, 1);
});

test("lock: CSS, image and screen only do not rise; project prefixes rise; already cuidadosa card locks without saying", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  for (const [nivel, mudados, sensivel, final, minimo, falas] of [
    ["rapida", ["site/public/revy-tokens.css", "img/login.png"], undefined, "rapida", null, 0],
    ["rapida", ["src/pagamento/card.mjs"], ["src/pagamento"], "cuidadosa", "cuidadosa", 1],
    [null, ["src/auth.mjs"], undefined, "cuidadosa", "cuidadosa", 1],
    ["cuidadosa", ["src/auth.mjs"], undefined, "cuidadosa", "cuidadosa", 0],
  ]) {
    const m = montar(t, banco, { etapas: TUDO, ...(sensivel && { cliente: { esteira: { donosMain: [], orgsBarradas: [], sensivel } } }) });
    m.git.mudados = mudados;
    const card = await cardEm(m, banco, { nivel });
    await rodada(m);
    const c = await lerCard(banco, card.numero);
    assert.deepEqual([c.estado, c.nivel, c.nivelMinimo], ["pr-pronta", final, minimo], mudados[0]);
    assert.equal((await andamentos(banco, card.numero)).filter((x) => /mais cuidado/.test(x)).length, falas, mudados[0]);
    assert.equal((await niveis(banco, card.numero)).length, minimo ? 1 : 0);
  }
});

test("lock: git down does not take down round; rapid becomes normal and does not return, cuidadosa stays", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  for (const [nivel, final, falas] of [["rapida", "normal", 1], [null, null, 0], ["cuidadosa", "cuidadosa", 0]]) {
    const m = montar(t, banco, { etapas: TUDO, rodar: { qa: nunca } });
    m.git.mudados = null;
    const card = await cardEm(m, banco, { nivel });
    await m.esteira.tique();
    await ate(() => m.chamadas.some((x) => x.etapa === "qa"));
    const c = await lerCard(banco, card.numero);
    assert.deepEqual([c.estado, c.nivel, c.nivelMinimo], ["fazendo", final, "normal"], String(nivel));
    assert.equal((await andamentos(banco, card.numero)).filter((x) => /Não consegui ver tudo/.test(x)).length, falas);
    await assert.rejects(m.esteira.trocarNivel({ numero: card.numero, nivel: "rapida" }), (e) => e.status === 409 && /conferência normal/.test(e.message));
    await m.esteira.cancelar(card.numero);
    await m.esteira.ocioso();
  }
});

test("lock: counts in round opened by message with PR ready, and does not descend when file leaves change", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const m = montar(t, banco, { etapas: TUDO });
  const card = await cardEm(m, banco, { nivel: "rapida", estado: "pr-pronta", etapa: "review", pr: PR });
  m.git.mudados = ["src/password.mjs"];
  await m.esteira.mensagem({ numero: card.numero, texto: "muda a senha também" });
  await rodada(m); await rodada(m);
  assert.deepEqual(emOrdem(m.chamadas).map((x) => x.etapa), ["dev", "review", "seguranca", "qa"]);
  assert.doesNotMatch(m.chamadas[0].texto, /tarefa rápida|\/implement/, "o pedido segue o de quem só responde");
  assert.match(emOrdem(m.chamadas)[1].texto, /^\/code-review/);
  m.git.mudados = ["src/a.mjs"];
  await m.esteira.mensagem({ numero: card.numero, texto: "desfaz a senha" });
  await rodada(m); await rodada(m);
  const c = await lerCard(banco, card.numero);
  assert.deepEqual([c.estado, c.nivel, c.nivelMinimo], ["pr-pronta", "cuidadosa", "cuidadosa"]);
  assert.deepEqual(emOrdem(m.chamadas.slice(4)).map((x) => x.etapa), ["dev", "review", "seguranca", "qa"]);
  assert.equal((await niveis(banco, card.numero)).length, 1);
});

test("lock with card cancelled midway: writes no level, event or line", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  let numero;
  const m = montar(t, banco, { etapas: TUDO, ciclo: { arquivosMudados: async () => { await mudar(banco, numero, { estado: "cancelado", despacho: null }); return ["src/login.mjs"]; } } });
  numero = (await cardEm(m, banco, { nivel: "rapida" })).numero;
  await rodada(m);
  const c = await lerCard(banco, numero);
  assert.deepEqual([c.estado, c.nivel, c.nivelMinimo], ["cancelado", "rapida", null]);
  assert.deepEqual(await niveis(banco, numero), []);
  assert.equal(m.checagens.length, 0);
});

test("owner changes level while lock writes: lock wins, in both orders", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  for (const [de, para] of [["rapida", "normal"], ["cuidadosa", "rapida"], ["normal", "cuidadosa"]]) {
    let m, numero, trocou = null;
    // The change enters between the run reading the card and the lock writing.
    m = montar(t, banco, { etapas: { ...TUDO, review: false }, rodar: { qa: nunca }, ciclo: { arquivosMudados: async () => { trocou ??= await m.esteira.trocarNivel({ numero, nivel: para }); return ["src/login.mjs"]; } } });
    numero = (await cardEm(m, banco, { nivel: de })).numero;
    await m.esteira.tique();
    await ate(() => m.chamadas.some((x) => x.etapa === "qa"));
    assert.equal(trocou.nivel, para);
    const c = await lerCard(banco, numero);
    assert.deepEqual([c.nivel, c.nivelMinimo], ["cuidadosa", "cuidadosa"], `${de} -> ${para}`);
    assert.equal((await niveis(banco, numero)).at(-1).de, para, "o evento diz de onde ele subiu de verdade");
    // After the lock, the owner cannot lower it.
    await assert.rejects(m.esteira.trocarNivel({ numero, nivel: "normal" }), (e) => e.status === 409 && e.message === "Este card mexe em login e senha. Ele precisa da conferência completa.");
    await m.esteira.cancelar(numero);
    await m.esteira.ocioso();
  }
});

test("trocarNivel: writes and counts once; equal does not repeat; invalid 400, missing 404, closed 409", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const m = montar(t, banco);
  const { numero, despacho } = await cardEm(m, banco, { nivel: null });
  assert.equal((await m.esteira.trocarNivel({ numero, nivel: "normal" })).nivel, "normal");
  assert.deepEqual(await niveis(banco, numero), [], "já valia normal");
  const [a, b, c] = await Promise.all(["rapida", "cuidadosa", "cuidadosa"].map((nivel) => m.esteira.trocarNivel({ numero, nivel })));
  assert.deepEqual([a.nivel, b.nivel, c.nivel], ["rapida", "cuidadosa", "cuidadosa"], "uma por vez, na ordem dos cliques");
  assert.deepEqual(await niveis(banco, numero), [{ de: "normal", para: "rapida", por: "dono" }, { de: "rapida", para: "cuidadosa", por: "dono" }]);
  assert.equal((await lerCard(banco, numero)).despacho, despacho, "a troca não tira o card de quem está com ele");
  for (const nivel of ["", "urgente", null, undefined, 3]) assert.throws(() => m.esteira.trocarNivel({ numero, nivel }), (e) => e.status === 400);
  await assert.rejects(m.esteira.trocarNivel({ numero: 999, nivel: "normal" }), (e) => e.status === 404);
  for (const campos of [{ pr: PR }, { estado: "pr-pronta", pr: PR }, { estado: "feito" }]) {
    await mudar(banco, numero, campos);
    await assert.rejects(m.esteira.trocarNivel({ numero, nivel: "rapida" }), (e) => e.status === 409 && e.message === "A mudança já está pronta. O nível não muda mais.");
  }
  await mudar(banco, numero, { estado: "cancelado", pr: null });
  await assert.rejects(m.esteira.trocarNivel({ numero, nivel: "rapida" }), (e) => e.status === 409);
});

test("rapid becoming normal with review running: skipped QA runs before PR", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  for (const [etapas, esperado] of [[TUDO, ["dev", "review", "qa"]], [{ ...TUDO, qa: false }, ["dev", "review"]]]) {
    let trocou = false;
    const m = montar(t, banco, { etapas, rodar: { review: async (o) => {
      if (!trocou) { trocou = true; await m.esteira.trocarNivel({ numero: o.card.numero, nivel: "normal" }); }
      escrever(o, "review.md", REVIEW());
    } } });
    const card = await cardEm(m, banco, { nivel: "rapida" });
    await rodada(m); await rodada(m);
    assert.deepEqual(m.chamadas.map((x) => x.etapa), esperado);
    assert.equal((await lerCard(banco, card.numero)).estado, "pr-pronta");
    assert.equal(m.entregas.length, 1);
  }
});

test("PR opening: running swap finishes first, and new one refused", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  let soltar, recusa = null;
  const presa = new Promise((r) => { soltar = r; });
  const m = montar(t, banco, { ciclo: { entregarCard: async () => { await presa; return { pr: PR }; } } });
  const { numero } = await cardEm(m, banco, { nivel: "rapida" });
  await m.esteira.tique();
  await ate(() => m.esteira.fase(numero)?.nome === "pr");
  try { m.esteira.trocarNivel({ numero, nivel: "cuidadosa" }); } catch (e) { recusa = e; }
  assert.deepEqual([recusa?.status, recusa?.message], [409, "A mudança já está pronta. O nível não muda mais."]);
  soltar();
  await m.esteira.ocioso();
  const c = await lerCard(banco, numero);
  assert.deepEqual([c.estado, c.nivel], ["pr-pronta", "rapida"]);
});

test("normal becoming rapid with QA queued: QA does not run and PR does not carry old report", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const m = montar(t, banco, { etapas: TUDO });
  const card = await cardEm(m, banco, { nivel: "normal", etapa: "qa" });
  writeFileSync(join(pastaDeTrabalho(m.raiz, card.numero), "qa.md"), QA({ 1: "pass" }));
  await evento(banco, card.numero, "checagem", { ok: true, cabeca: m.git.cabeca });
  await m.esteira.trocarNivel({ numero: card.numero, nivel: "rapida" });
  await rodada(m); await rodada(m);
  assert.deepEqual(m.chamadas.map((x) => x.etapa), ["review"]);
  assert.equal((await lerCard(banco, card.numero)).estado, "pr-pronta");
  assert.match(m.entregas[0].corpo, /QA was not run/);
});

test("PR on owner public repo or another org private: body has no dashboard domain, Card: line or screenshots link", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  for (const alcanca of [{ ...DO_DONO, privado: false }, { ...DO_DONO, dono: "acme-org" }, { erro: "HTTP 502" }]) {
    const m = montar(t, banco, { etapas: TUDO, alcanca, env: { PAINEL_DOMINIO: "painel.exemplo.com" }, rodar: { qa: (o) => {
      mkdirSync(o.navegador.saida, { recursive: true });
      writeFileSync(join(o.navegador.saida, "c1-lista.png"), "png");
      escrever(o, "qa.md", QA({ 1: "pass" }, { 1: "c1-lista.png" }));
    } } });
    const card = await cardEm(m, banco, { tela: true });
    await rodada(m);
    assert.equal((await lerCard(banco, card.numero)).estado, "pr-pronta", JSON.stringify(alcanca));
    const { corpo } = m.entregas[0];
    assert.doesNotMatch(corpo, /painel\.exemplo\.com/);
    assert.doesNotMatch(corpo, /Card:/);
    assert.doesNotMatch(corpo, /conversa\?abrir=|\/api\/esteira\/print/);
    assert.ok(!corpo.includes(card.conversa));
    // The rest of the body follows: QA criteria, review, check and screenshots by name.
    assert.match(corpo, /## Acceptance criteria\n\n- \[x\] C1 /);
    assert.match(corpo, /## Review\n\nNo findings\./);
    assert.match(corpo, /## Checks\n\n`npm test` passed/);
    assert.ok(corpo.includes("## Screenshots\n\n- c1-lista.png\n"));
  }
});

test("repo barred in QA: by chain card blocks at qa stage without running QA or holding slot; Resume and recover do not pass; outside list, QA runs", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const m = montar(t, banco, { etapas: TUDO });
  const ub = await cardEm(m, banco, {}, { repo: UB, projeto: "ub" });
  const b = await cardEm(m, banco);
  await rodada(m);
  const c = await lerCard(banco, ub.numero);
  assert.equal(c.estado, "travou");
  assert.equal(c.etapa, "qa");
  assert.equal(c.motivo, MOTIVO_UB);
  assert.match(c.motivo, /ponto 6/);
  assert.deepEqual(m.chamadas.map((x) => [x.card.numero, x.etapa]), [[ub.numero, "dev"], [ub.numero, "review"]]);
  assert.equal(m.esteira.vivo(ub.numero), false);
  await rodada(m);
  assert.deepEqual(m.chamadas.slice(2).map((x) => [x.card.numero, x.etapa]), [[b.numero, "dev"], [b.numero, "review"], [b.numero, "qa"]], "a vaga não ficou presa");

  // [Resume] with repo still listed: back to queue and next tick sticks again, without QA. Its worktree stays at its commit.
  m.git.cabeca = "c0ffee";
  assert.equal((await m.esteira.retomar({ numero: ub.numero })).estado, "na-fila");
  await rodada(m);
  const de = await lerCard(banco, ub.numero);
  assert.equal(de.estado, "travou");
  assert.equal(de.motivo, MOTIVO_UB);

  // Dashboard restarted with a repo card in QA: recover puts it in queue (and deletes leftover profile); tick sticks.
  const meio = await cardEm(m, banco, { estado: "fazendo", etapa: "qa", despacho: "despacho-velho", sessao: randomUUID() }, { repo: UB, projeto: "ub" });
  await evento(banco, meio.numero, "etapa", { etapa: "qa", despacho: "despacho-velho", nova: true });
  const perfil = join(pastaDeTrabalho(m.raiz, meio.numero), "navegador-perfil");
  mkdirSync(perfil, { recursive: true });
  writeFileSync(join(perfil, "Cookies"), "x");
  assert.deepEqual((await m.esteira.recuperar()).fila, [meio.numero]);
  assert.equal(existsSync(perfil), false, "o perfil da etapa interrompida sai (S21)");
  await rodada(m);
  const rec = await lerCard(banco, meio.numero);
  assert.equal(rec.estado, "travou");
  assert.equal(rec.motivo, MOTIVO_UB);
  assert.ok(!m.chamadas.some((x) => x.etapa === "qa" && [ub.numero, meio.numero].includes(x.card.numero)));

  // Outside list (cliente.json with full esteira block): Resume leads to QA.
  writeFileSync(join(m.raiz, "config", "cliente.json"), JSON.stringify({ esteira: { donosMain: ["gustavocardoso"], orgsBarradas: ["AcmeLabs"], qaBarrado: [] } }));
  await m.esteira.retomar({ numero: ub.numero });
  await rodada(m);
  assert.ok(m.chamadas.some((x) => x.etapa === "qa" && x.card.numero === ub.numero));
});

test("criarCard on repo barred in QA: card born with notice of same text; with QA off or other repo, no notice", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  // Without slug in reach, the card keeps the requested name (UB or acme/app).
  const opcoes = (etapas) => ({ etapas, alcanca: { ok: true, permissao: "ADMIN", arquivado: false }, rodar: { grill: nunca },
    cliente: { esteira: { donosMain: ["gustavocardoso", "AcmeLabs"], orgsBarradas: [], qaBarrado: [UB] } } });
  const avisos = async (numero) => (await tipos(banco, numero, "aviso")).map((e) => e.dados.texto);
  const m = montar(t, banco, opcoes(TUDO));
  const card = await m.esteira.criarCard({ ...PEDIDO, repo: UB });
  assert.equal(card.repo, UB);
  assert.deepEqual(await avisos(card.numero), [MOTIVO_UB]);
  await m.esteira.cancelar(card.numero);
  const x = await m.esteira.criarCard(PEDIDO);
  assert.deepEqual(await avisos(x.numero), []);
  await m.esteira.cancelar(x.numero);
  const sem = montar(t, banco, opcoes({ qa: false, review: true }));
  const s = await sem.esteira.criarCard({ ...PEDIDO, repo: UB });
  assert.deepEqual(await avisos(s.numero), []);
  await sem.esteira.cancelar(s.numero);
  await m.esteira.ocioso();
  await sem.esteira.ocioso();
});

test("slot: with card A in check, tick does not start B; when A becomes pr-pronta, next tick takes B", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  let soltar;
  const presa = new Promise((r) => { soltar = r; });
  let checagens = 0;
  const m = montar(t, banco, { etapas: TUDO, checagem: {
    rodarChecagem: async () => { if (checagens++ === 0) await presa; return { ok: true, saida: "ok", assinatura: "" }; },
    checagemDoBrain: async () => ({ ok: true, saida: "", assinatura: "" }),
  } });
  const a = await cardEm(m, banco);
  const b = await cardEm(m, banco);
  await m.esteira.tique();
  await ate(() => checagens === 1);
  await m.esteira.tique();
  await m.esteira.tique();
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(m.chamadas.map((c) => c.card.numero), [a.numero]);
  assert.equal(m.esteira.vivo(a.numero), true, "a vaga segue com A durante a checagem");
  assert.equal((await lerCard(banco, b.numero)).estado, "na-fila");
  soltar();
  await m.esteira.ocioso();
  assert.equal((await lerCard(banco, a.numero)).estado, "pr-pronta");
  assert.deepEqual(m.chamadas.map((c) => [c.card.numero, c.etapa]), [[a.numero, "dev"], [a.numero, "review"], [a.numero, "qa"]]);
  await rodada(m);
  assert.equal(m.chamadas[3].card.numero, b.numero);
});

test("Dev disagrees with R2: blocks without check; decidirAchado descartar writes decisoes.md, publishes and returns to Dev; R2 again does not count", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  let dev = 0;
  const R2 = "- R2 [blocking] src/a.mjs:12 — falta tratar o arquivo vazio";
  const m = montar(t, banco, { etapas: TUDO, rodar: {
    dev: () => (++dev === 2 ? { texto: "olhei", textos: ["olhei o achado", "Mantive.\nDiscordo de R2: já coberto pelo teste x"], erro: null } : PADRAO.dev()),
    review: (o) => escrever(o, "review.md", REVIEW(R2, "- R3 [non-blocking] src/b.mjs:40 — nome confuso")),
  } });
  const card = await cardEm(m, banco);
  await rodada(m);
  await rodada(m);
  const c = await lerCard(banco, card.numero);
  assert.equal(c.estado, "travou");
  assert.equal(c.motivo, "O Dev discorda do achado R2. Decida no card.");
  assert.equal(m.checagens.length, 1, "a volta da discordância não roda a checagem");
  assert.equal(m.commits.length, 2, "o que o Dev mexeu é commitado");
  const [disc] = await tipos(banco, card.numero, "discordancia");
  assert.deepEqual(disc.dados.achados, [{ achado: "R2", motivo: "já coberto pelo teste x", local: "src/a.mjs:12", texto: "falta tratar o arquivo vazio" }]);
  await assert.rejects(m.esteira.retomar({ numero: card.numero }), (e) => e.status === 409 && e.message === "Decida os achados primeiro.");

  const syncs = m.syncs.length;
  const d = await m.esteira.decidirAchado({ numero: card.numero, achado: "R2", decisao: "descartar", texto: "já coberto pelo teste x" });
  assert.equal(d.estado, "na-fila");
  assert.equal(d.etapa, "dev");
  assert.equal(d.motivo, null);
  const decisoes = readFileSync(join(pastaDeTrabalho(m.raiz, card.numero), "decisoes.md"), "utf8");
  assert.match(decisoes, /## Decisões do review\n\n- R2 \(volta 1\): descartado\. já coberto pelo teste x\n$/);
  assert.ok(m.syncs.slice(syncs).some((s) => s.apenas.some((p) => p.endsWith("/decisoes.md"))), "publicar foi chamado");
  await assert.rejects(m.esteira.decidirAchado({ numero: card.numero, achado: "R2", decisao: "descartar" }), (e) => e.status === 409 && e.message === "Não há discordância aberta sobre esse achado.");
  const voltaDecisao = (await tipos(banco, card.numero, "volta")).at(-1).dados;
  assert.equal(voltaDecisao.origem, "decisao");
  assert.equal(voltaDecisao.contarProgresso, false);

  await rodada(m);
  assert.deepEqual(etapasDe(m), ["dev", "review", "dev", "dev", "review"]);
  await rodada(m); // R3, which is light, still goes to Dev once
  assert.deepEqual(etapasDe(m).slice(5), ["dev", "review", "qa"]);
  assert.match(m.chamadas[3].texto, /O dono decidiu sobre os achados:\n- R2 \(src\/a\.mjs:12 — falta tratar o arquivo vazio\): descartado; não corrija\. já coberto pelo teste x$/);
  assert.match(m.chamadas[4].texto, /não repita: R2 \[blocking\] src\/a\.mjs:12 — falta tratar o arquivo vazio\./);
  const fim = await lerCard(banco, card.numero);
  assert.equal(fim.estado, "pr-pronta");
  assert.match(m.entregas[0].corpo, /## Review\n\n- R3 src\/b\.mjs:40 — nome confuso\n- Dismissed by the owner: R2 — já coberto pelo teste x\n/);
  assert.ok(existsSync(join(pastaDeTrabalho(m.raiz, card.numero), "review-volta-1.md")), "o review.md da rodada anterior ficou guardado");
});

test("decidirAchado: two clicks at once same finding, one counts and other gives 409; one decision and one round only", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  let dev = 0;
  const m = montar(t, banco, { etapas: TUDO, rodar: {
    dev: () => (++dev === 2 ? { texto: "x", textos: ["Discordo de R2: já coberto"], erro: null } : PADRAO.dev()),
    review: (o) => escrever(o, "review.md", REVIEW("- R2 [blocking] src/a.mjs:12 — falta tratar o vazio")),
  } });
  const card = await cardEm(m, banco);
  await rodada(m);
  await rodada(m);
  assert.equal((await lerCard(banco, card.numero)).estado, "travou");
  const r = await Promise.allSettled([1, 2].map(() => m.esteira.decidirAchado({ numero: card.numero, achado: "R2", decisao: "descartar", texto: "ok" })));
  assert.deepEqual(r.map((x) => x.status).sort(), ["fulfilled", "rejected"]);
  assert.equal(r.find((x) => x.status === "rejected").reason.status, 409);
  assert.equal((await tipos(banco, card.numero, "decisao")).length, 1);
  assert.equal((await tipos(banco, card.numero, "volta")).filter((e) => e.dados.origem === "decisao").length, 1);
  assert.equal((await lerCard(banco, card.numero)).estado, "na-fila");
  assert.equal((readFileSync(join(pastaDeTrabalho(m.raiz, card.numero), "decisoes.md"), "utf8").match(/- R2 \(volta 1\)/g) ?? []).length, 1);
});

test("two disagreements: first decision leaves card blocked; second returns to Dev with both; card without disagreement gives 409", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  let dev = 0;
  const m = montar(t, banco, { etapas: TUDO, rodar: {
    dev: () => (++dev === 2 ? { texto: "x", textos: ["Discordo de R1: não é bug\nDiscordo de R2: fora do escopo\nDiscordo de R9: nem existe"], erro: null } : PADRAO.dev()),
    review: (o) => escrever(o, "review.md", REVIEW("- R1 [blocking] src/a.mjs:1 — um", "- R2 [blocking] src/b.mjs:2 — dois")),
  } });
  const card = await cardEm(m, banco);
  await rodada(m);
  await rodada(m);
  assert.equal((await lerCard(banco, card.numero)).motivo, "O Dev discorda dos achados R1 e R2. Decida no card.");
  const um = await m.esteira.decidirAchado({ numero: card.numero, achado: "r1", decisao: "manter", texto: "é bug sim" });
  assert.equal(um.estado, "travou");
  const dois = await m.esteira.decidirAchado({ numero: card.numero, achado: "R2", decisao: "descartar", texto: "" });
  assert.equal(dois.estado, "na-fila");
  assert.deepEqual((await tipos(banco, card.numero, "volta")).at(-1).dados.itens, [
    "R1 (src/a.mjs:1 — um): mantido; corrija. é bug sim", "R2 (src/b.mjs:2 — dois): descartado; não corrija."]);
  assert.match(readFileSync(join(pastaDeTrabalho(m.raiz, card.numero), "decisoes.md"), "utf8"), /- R1 \(volta 1\): mantido\. é bug sim\n- R2 \(volta 1\): descartado\.\n$/);
  await assert.rejects(m.esteira.decidirAchado({ numero: card.numero, achado: "R1", decisao: "talvez" }), (e) => e.status === 400);
  const outro = await cardEm(m, banco, { estado: "travou", motivo: "x" });
  await assert.rejects(m.esteira.decidirAchado({ numero: outro.numero, achado: "R1", decisao: "manter" }), (e) => e.status === 409);
});

test("retomar: card blocked by 5 rounds zeroes brakes and returns to queue with message; with owner, opens at once; outside travou gives 409", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const m = montar(t, banco);
  const preso = await cardEm(m, banco, { estado: "travou", motivo: "5 voltas sem passar na checagem", volta: 5, semProgresso: 1, falhas: { f1: 2 } });
  const c = await m.esteira.retomar({ numero: preso.numero, texto: "tenta com o fixture novo" });
  assert.equal(c.estado, "na-fila");
  assert.equal(c.etapa, "dev");
  assert.equal(c.volta, 0);
  assert.equal(c.semProgresso, 0);
  assert.deepEqual(c.falhas, {});
  assert.equal(c.motivo, null);
  await rodada(m);
  assert.match(m.chamadas[0].texto, /Mensagens do dono:\n- tenta com o fixture novo/);
  assert.equal((await lerCard(banco, preso.numero)).estado, "pr-pronta");
  await assert.rejects(m.esteira.retomar({ numero: preso.numero }), (e) => e.status === 409 && e.message === "Só um card travado pode ser retomado.");

  const grill = await cardEm(m, banco, { estado: "travou", etapa: "grill", motivo: "Falta a skill grilling na VPS." });
  const g = await m.esteira.retomar({ numero: grill.numero });
  assert.equal(g.estado, "grill");
  await m.esteira.ocioso();
  assert.equal(m.chamadas[1].etapa, "grill");
});

test("retomar a card that blocked opening PR after green Review: only retries PR", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  let falhar = true;
  const tentativas = [];
  const m = montar(t, banco, { etapas: TUDO, ciclo: { entregarCard: async (o) => { tentativas.push(o); return falhar ? { erro: "push recusado" } : { pr: PR }; } } });
  const card = await cardEm(m, banco);
  await rodada(m);
  const c = await lerCard(banco, card.numero);
  assert.equal(c.estado, "travou");
  assert.equal(c.etapa, "qa");
  falhar = false;
  const r = await m.esteira.retomar({ numero: card.numero });
  assert.equal(r.estado, "pr-pronta");
  assert.equal(r.pr, PR);
  assert.deepEqual(etapasDe(m), ["dev", "review", "qa"]);
  assert.equal(tentativas.length, 2);
  assert.match(tentativas[1].corpo, /## Review\n\nNo findings\./);
});

test("retomar only PR when it throws: card blocks with reason and does not stay fazendo", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  let vez = 0;
  const m = montar(t, banco, { etapas: TUDO, ciclo: { entregarCard: async () => { if (++vez === 1) return { erro: "push recusado" }; throw new Error("gh caiu"); } } });
  const card = await cardEm(m, banco);
  await rodada(m);
  const r = await m.esteira.retomar({ numero: card.numero });
  assert.equal(r.estado, "travou");
  assert.equal(r.motivo, "Não consegui abrir a PR: gh caiu");
  assert.equal((await lerCard(banco, card.numero)).estado, "travou");
  assert.equal(vez, 2);
});

test("QA at account limit: returns to queue at qa stage with retomarEm; after it, tick resumes QA same session", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const voltaEm = Date.now() + 3_600_000;
  let qa = 0;
  const m = montar(t, banco, { etapas: SO_QA, rodar: { qa: (o) => (++qa === 1 ? { limite: { voltaEm }, texto: "", textos: [] } : PADRAO.qa(o)) } });
  const card = await cardEm(m, banco);
  await rodada(m);
  const c = await lerCard(banco, card.numero);
  assert.equal(c.estado, "na-fila");
  assert.equal(c.etapa, "qa");
  assert.equal(c.retomarEm.getTime(), voltaEm);
  await rodada(m);
  assert.deepEqual(etapasDe(m), ["dev", "qa"]);
  await m.esteira.tique(voltaEm + 1000);
  await m.esteira.ocioso();
  assert.deepEqual(etapasDe(m), ["dev", "qa", "qa"]);
  assert.equal(m.chamadas[2].primeira, false);
  assert.equal(m.chamadas[2].sessao, m.chamadas[1].sessao);
  assert.equal((await lerCard(banco, card.numero)).estado, "pr-pronta");
});
