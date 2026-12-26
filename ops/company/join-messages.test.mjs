// Saving from screen never erases a message it did not know (join-messages.mjs), with real database.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { bancoDeTeste, semBanco } from "../tests/database-fixture.mjs";
import { listar, registrar, salvar } from "./conversations.mjs";

const u = (texto, dados = {}) => ({ role: "user", texto, ...dados }), a = (texto, dados = {}) => ({ role: "assistant", texto, ...dados });
async function preparar(t) {
  const banco = await bancoDeTeste(t, { migrado: true }), id = randomUUID();
  const linhas = async () => (await banco.consultar("select ordem, papel, texto, dados from mensagens where conversa = $1 order by ordem", [id])).rows;
  return {
    banco, id, linhas,
    servidor: (...mensagens) => registrar(banco, "ana", { id, mensagens }),
    tela: (mensagens, extra = {}) => salvar(banco, "ana", { id, titulo: "x", mensagens, ...extra }),
    lida: async () => (await listar(banco, "ana"))[0].mensagens,
    textos: async () => (await linhas()).map((m) => m.texto),
  };
}
const caso = (nome, fazer) => test(nome, { skip: semBanco }, async (t) => fazer(await preparar(t), t));

caso("770-message conversation: screen save, having only last 100, erases none and is fast", async (c, t) => {
  for (let i = 0; i < 385; i += 50) await c.servidor(...Array.from({ length: Math.min(50, 385 - i) }, (_, k) => [u(k % 3 ? `pergunta ${i + k}` : "ok"), a(k % 5 ? `resposta ${i + k} ${"x".repeat(3000)}` : "Feito.", { modelo: "m/x" })]).flat());
  const antes = await c.linhas(); assert.equal(antes.length, 770);
  const daTela = await c.lida(); assert.equal(daTela.length, 100);
  daTela[99] = { ...daTela[99], passos: [{ rotulo: "leu", ok: true }] };
  const t0 = performance.now(); await c.tela(daTela); const ms = performance.now() - t0;
  t.diagnostic(`salvar com 770 mensagens: ${Math.round(ms)} ms`);
  const depois = await c.linhas();
  assert.deepEqual(depois.slice(0, 769), antes.slice(0, 769));
  assert.equal(depois.length, 770); assert.equal(depois[769].dados.passos.length, 1);
  assert.ok(ms < 1000, `${ms} ms`);
});

caso("old tab: exchange another tab, Telegram or routine wrote stays, in its place", async (c) => {
  await c.servidor(u("p1"), a("r1"));
  const velha = await c.lida();
  await c.servidor(u("p2"), a("r2"));
  await c.tela(velha);
  assert.deepEqual(await c.textos(), ["p1", "r1", "p2", "r2"]);
  // And it goes on: the server records its turn, and its save has no p2 yet.
  await c.servidor(u("p3"), a("r3", { custo: 0.1 }));
  await c.tela([...velha, u("p3"), a("r3", { passos: [{ rotulo: "x" }] })]);
  assert.deepEqual(await c.textos(), ["p1", "r1", "p2", "r2", "p3", "r3"]);
  assert.deepEqual((await c.lida())[5], a("r3", { custo: 0.1, passos: [{ rotulo: "x" }] }));
});

caso("two tabs saving at once: all from both stays, without repeating", async (c) => {
  await c.servidor(u("oi"), a("olá"));
  const base = await c.lida();
  await c.servidor(u("da aba 1"), a("resposta 1")); await c.servidor(u("da aba 2"), a("resposta 2"));
  await Promise.all([c.tela([...base, u("da aba 1"), a("resposta 1", { duracao: 10 })]), c.tela([...base, u("da aba 2"), a("resposta 2", { duracao: 20 })])]);
  assert.deepEqual(await c.textos(), ["oi", "olá", "da aba 1", "resposta 1", "da aba 2", "resposta 2"]);
  assert.deepEqual((await c.lida()).map((m) => m.duracao), [undefined, undefined, undefined, 10, undefined, 20]);
});

caso("repeated texts: each \"ok\" and \"Feito.\" keeps its data", async (c) => {
  await c.servidor(u("ok"), a("Feito.")); await c.tela([u("ok"), a("Feito.", { duracao: 1, passos: [{ rotulo: "um" }] })]);
  const velha = await c.lida();
  await c.servidor(u("ok"), a("Feito.")); await c.tela([...velha, u("ok"), a("Feito.", { duracao: 2, passos: [{ rotulo: "dois" }] })]);
  const certo = await c.linhas();
  await c.tela(velha); // the old tab only has the first pair
  assert.deepEqual(await c.linhas(), certo);
  assert.deepEqual(certo.map((m) => m.dados.passos?.[0].rotulo), [undefined, "um", undefined, "dois"]);
  await c.servidor(u("ok"), a("Feito."));
  await c.tela([...velha, u("ok"), a("Feito.", { duracao: 3, passos: [{ rotulo: "tres" }] })]);
  assert.deepEqual((await c.linhas()).map((m) => m.dados.passos?.[0].rotulo), [undefined, "um", undefined, "dois", undefined, "tres"]);
});

caso("middle message: parts and message not repeated when screen put them in other order or half text", async (c) => {
  const parte = "Comecei olhando os arquivos do projeto e achei três pontos para mudar.";
  await c.servidor(u("faça"), a(parte), u("e o teste?", { quando: 5 }), a("Pronto, com o teste."));
  await c.tela([u("faça"), a(parte.slice(0, 50), { passos: [{ rotulo: "leu" }] }), u("e o teste?", { quando: 5 }), a("Pronto, com o teste.", { duracao: 9 })]);
  assert.deepEqual(await c.textos(), ["faça", parte, "e o teste?", "Pronto, com o teste."]);
  assert.equal((await c.lida())[1].passos.length, 1);
  await c.tela([u("faça"), u("e o teste?", { quando: 5 }), a(parte), a("Pronto, com o teste.")]);
  assert.deepEqual(await c.textos(), ["faça", parte, "e o teste?", "Pronto, com o teste."]);
});

caso("unread middle one: leaves database when screen says it queued it, and only it", async (c) => {
  await c.servidor(u("p"), a("r"), u("ok", { naoLida: true }));
  await c.tela([u("p"), a("r")]);
  assert.deepEqual(await c.textos(), ["p", "r", "ok"], "sem dizer, a tela velha não apaga");
  await c.tela([u("p"), a("r")], { tirar: ["ok", "p", "r"] });
  assert.deepEqual(await c.textos(), ["p", "r"], "`tirar` só vale para mensagem não lida");
});

caso("stopped: text it had written stays, whether screen comes before or after server", async (c) => {
  const daTela = [u("ok"), a("Estava no meio\n\n_Parado a pedido._", { parado: true, passos: [{ rotulo: "x" }] })];
  await c.servidor(u("ok"), a("_Parado a pedido._", { custo: 0.2 })); await c.tela(daTela);
  const certo = [u("ok"), a("Estava no meio\n\n_Parado a pedido._", { parado: true, passos: [{ rotulo: "x" }], custo: 0.2 })];
  assert.deepEqual(await c.lida(), certo);
  // The screen does not wait for server answer on stop: saves first.
  await c.tela([...certo, ...daTela]); await c.servidor(u("ok"), a("_Parado a pedido._", { custo: 0.2 }));
  assert.deepEqual(await c.lida(), [...certo, ...certo]);
  // An equal question later does not vanish inside the stopped one.
  await c.servidor(u("ok"), a("Agora sim."));
  assert.deepEqual((await c.textos()).slice(4), ["ok", "Agora sim."]);
});

caso("stopped when whole answer already in database: it stays whole", async (c) => {
  await c.servidor(u("p"), a("Resposta completa do agente."));
  await c.tela([u("p"), a("Resposta comp\n\n_Parado a pedido._", { parado: true })]);
  assert.deepEqual(await c.lida(), [u("p"), a("Resposta completa do agente.")]);
});

for (const nova of [true, false]) caso(`retrying (${nova ? "a tela diz o que tirou" : "aba antiga"}): unanswered question does not stay repeated`, async (c) => {
  await c.servidor(u("p1"), a("r1"));
  const base = await c.lida(), falhou = u("p2", { naoLida: true, motivo: "Caiu." });
  await c.tela([...base, falhou]);
  assert.deepEqual((await c.lida())[2], falhou);
  await c.tela(base, nova ? { tirar: ["p2"] } : {});
  assert.deepEqual(await c.textos(), nova ? ["p1", "r1"] : ["p1", "r1", "p2"]);
  await c.servidor(u("p2"), a("r2")); await c.tela([...base, u("p2"), a("r2")]);
  assert.deepEqual(await c.lida(), [...base, u("p2"), a("r2")]);
  // Another tab still shows failure: does not mark again the question already answered.
  await c.tela([...base, falhou]);
  assert.deepEqual(await c.lida(), [...base, u("p2"), a("r2")]);
});

caso("two unanswered: each gets its own", async (c) => {
  await c.servidor(u("p"), a("r"), u("m1", { naoLida: true }), u("m2", { naoLida: true }));
  await c.servidor(u("m1"), a("a1")); await c.servidor(u("m2"), a("a2"));
  assert.deepEqual(await c.lida(), [u("p"), a("r"), u("m1"), a("a1"), u("m2"), a("a2")]);
});

caso("rich database data does not become poorer version, and decided approval does not return to pending", async (c) => {
  const rica = { passos: [{ rotulo: "a", ok: true }, { rotulo: "b", ok: true }], prints: ["1.png"], uso: { entrada: 10 }, custo: 0.3, pensamento: "longo", aprovacoes: [{ id: "x", estado: "aprovada" }] };
  await c.servidor(u("p"), a("r", rica));
  await c.tela([u("p"), a("r", { passos: [{ rotulo: "a" }], pensamento: "l", aprovacoes: [{ id: "x", estado: "pendente" }] })]);
  assert.deepEqual((await c.lida())[1], a("r", rica));
});

caso("only what screen has (server did not record) enters in place, among database ones", async (c) => {
  await c.servidor(u("p1"), a("r1"), u("p2"), a("r2"));
  await c.tela([u("p1"), a("r1"), u("falada", { voz: true }), a("ouvida", { voz: true }), u("p2"), a("r2")]);
  assert.deepEqual(await c.textos(), ["p1", "r1", "falada", "ouvida", "p2", "r2"]);
  assert.deepEqual((await c.linhas()).map((m) => m.ordem), [0, 1, 2, 3, 4, 5]);
});

caso("race between server recording and screen saving: nothing vanishes or repeats", async (c) => {
  await c.servidor(u("p0"), a("r0"));
  for (let i = 1; i <= 15; i++) {
    const tem = await c.lida();
    await Promise.all([c.servidor(u(`p${i}`), a(`r${i}`)), c.tela(tem), c.tela([...tem, u(`p${i}`), a(`r${i}`, { duracao: i })])]);
  }
  assert.deepEqual(await c.textos(), Array.from({ length: 16 }, (_, i) => [`p${i}`, `r${i}`]).flat());
  assert.deepEqual((await c.lida()).filter((m) => m.role === "assistant").slice(1).map((m) => m.duracao), Array.from({ length: 15 }, (_, i) => i + 1));
});

caso("saving twice in a row changes nothing", async (c) => {
  await c.servidor(u("p1"), a("r1"), u("p2"), a("r2"), u("m", { naoLida: true }));
  const lista = [u("p1"), a("r1", { trace: { b: 1, a: [2] } }), u("nova"), a("r2 diferente"), u("p2"), a("r2\n\n_Parado a pedido._", { parado: true })];
  await c.tela(lista); const um = await c.linhas();
  await c.tela(lista); assert.deepEqual(await c.linhas(), um);
  await c.tela(await c.lida()); assert.deepEqual(await c.linhas(), um);
});
