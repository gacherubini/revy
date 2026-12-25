import { test } from "node:test";
import assert from "node:assert/strict";
import { criarNarrador, INTERVALO_MS, MAXIMO, narracaoDe, NOTA_NARRACAO, notaDaNarracao } from "./whatsapp-progress.mjs";

const comTool = (texto) => ({ content: [{ type: "text", text: texto }, { type: "toolCall", name: "dispatch_action" }] });

test("narration is text written with a tool; final answer is not", () => {
  assert.equal(narracaoDe(comTool("Vou listar os projetos no timesheet.")), "Vou listar os projetos no timesheet.");
  assert.equal(narracaoDe({ content: [{ type: "text", text: "14 projetos ativos." }] }), null);
  assert.equal(narracaoDe({ content: [{ type: "thinking", thinking: "x" }, { type: "toolCall" }] }), null);
  assert.equal(narracaoDe(comTool("Pronto.\nMEDIA:C:/x/a.pdf")), "Pronto.");
  assert.equal(narracaoDe(comTool("a".repeat(400))).length, 300);
  assert.equal(narracaoDe(undefined), null);
});

test("sends at once, spaces 10 s, does not repeat and stops at 5", async () => {
  let t = 0;
  const enviados = [];
  const n = criarNarrador({ enviar: async (d, x) => enviados.push([d.chat, x]), agora: () => t });
  n.comecar("k", { chat: "+5551" });
  assert.equal(await n.narrar("k", "Vou puxar os projetos."), true);
  t += 3000;
  assert.equal(await n.narrar("k", "Agora as horas."), false); // too fast
  t += INTERVALO_MS;
  assert.equal(await n.narrar("k", "Agora as horas."), true);
  t += INTERVALO_MS;
  assert.equal(await n.narrar("k", "Agora as horas."), false); // equal to previous
  for (let i = 0; i < 10; i++) { t += INTERVALO_MS; await n.narrar("k", `etapa ${i}`); }
  assert.equal(enviados.length, MAXIMO);
  assert.deepEqual(enviados[0], ["+5551", "Vou puxar os projetos."]);
});

test("without started turn or destination, nothing goes out; end cleans", async () => {
  const enviados = [];
  const n = criarNarrador({ enviar: async (d, x) => enviados.push(x) });
  assert.equal(await n.narrar("k", "oi"), false);
  n.comecar("k", {});
  assert.equal(n.ativo("k"), false);
  n.comecar("k", { chat: "+5551" });
  n.fim("k");
  assert.equal(await n.narrar("k", "oi"), false);
  assert.equal(enviados.length, 0);
});

test("send failure does not take down", async () => {
  const n = criarNarrador({ enviar: async () => { throw new Error("fora"); } });
  n.comecar("k", { chat: "+5551" });
  assert.equal(await n.narrar("k", "Vou começar."), false);
});

test("step narration note asks person language", () => {
  assert.equal(notaDaNarracao("pt"), NOTA_NARRACAO);
  assert.match(notaDaNarracao("pt"), /em português simples/);
  const en = notaDaNarracao("en");
  assert.match(en, /em inglês simples \("I'll pull the hours for November\."/); assert.doesNotMatch(en, /português|Vou puxar/);
});
