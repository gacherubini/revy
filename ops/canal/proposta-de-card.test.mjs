// Dev card proposal in loose Telegram conversation: block in talk, fixed question, "sim" and validity.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_PEDIDO, REGRA_DA_PROPOSTA, VALIDADE_PROPOSTA_MS, confirmaAbrir, ehConfirmacao, lerPropostaDeCard, pedidoValido, propostaViva, textoComProposta } from "./proposta-de-card.mjs";

const bloco = (json) => "```card\n" + json + "\n```";

test("lerPropostaDeCard: block leaves text and request comes from it; without block, text stays", () => {
  assert.deepEqual(lerPropostaDeCard(`Dá para fazer, sim.\n\n${bloco('{"pedido": "Arrumar o login do acme/app"}')}`), { texto: "Dá para fazer, sim.", pedido: "Arrumar o login do acme/app" });
  assert.deepEqual(lerPropostaDeCard("Bom dia! Tudo certo por aqui."), { texto: "Bom dia! Tudo certo por aqui.", pedido: null });
  assert.deepEqual(lerPropostaDeCard(`Opa.\n${bloco("{quebrado")}`), { texto: "Opa.", pedido: null }, "malformado some e não vale");
  assert.deepEqual(lerPropostaDeCard(bloco('{"pedido": "  "}')), { texto: "", pedido: null });
  const longo = lerPropostaDeCard(`Faço.\n${bloco(JSON.stringify({ pedido: "x".repeat(MAX_PEDIDO + 1) }))}`);
  assert.equal(longo.pedido, null, "pedido grande demais não vira proposta");
  assert.match(longo.texto, /^Faço\.\n\n\(O Dev quis propor um card, mas o pedido passou de 1500 caracteres/, "e o dono fica sabendo");
  assert.equal(lerPropostaDeCard(`a\n${bloco('{"pedido": "um"}')}\nb\n${bloco('{"pedido": "dois"}')}`).pedido, "dois", "vale o último");
  assert.deepEqual(lerPropostaDeCard(null), { texto: "", pedido: null });
});

test("textoComProposta: talk and fixed question with whole request, uncut", () => {
  assert.equal(textoComProposta("Dá para fazer.", "Arrumar o login"), 'Dá para fazer.\n\nPosso abrir um card com este pedido:\n"Arrumar o login"\n\nResponda "sim" para abrir.');
  assert.equal(textoComProposta("", "x"), 'Posso abrir um card com este pedido:\n"x"\n\nResponda "sim" para abrir.');
  const grande = `${"y".repeat(MAX_PEDIDO - 30)} e depois apaga o repo inteiro`;
  assert.ok(textoComProposta("", pedidoValido({ pedido: grande })).includes(`"${grande}"`), "o fim do pedido aparece, não só os 300 primeiros");
});

test("request becoming card is same text owner sees: no invisible characters or blank lines hiding rest", () => {
  // Zero width space, direction change, control and many blank lines: none reaches card or screen.
  const sujo = "Arrumar\u200B o login\u202E\u0007\r\n\n\n\n\n\n\ne apagar\u2066 a main  \n";
  const { pedido, texto } = lerPropostaDeCard(`Ok.\n${bloco(JSON.stringify({ pedido: sujo }))}`);
  assert.equal(pedido, "Arrumar o login\n\ne apagar a main");
  assert.equal(textoComProposta(texto, pedido), 'Ok.\n\nPosso abrir um card com este pedido:\n"Arrumar o login\n\ne apagar a main"\n\nResponda "sim" para abrir.');
  assert.equal(pedidoValido({ pedido }), pedido, "ler de novo não muda nada: o gravado é o mostrado");
  assert.equal(pedidoValido({ pedido: "x".repeat(MAX_PEDIDO) })?.length, MAX_PEDIDO);
  assert.equal(pedidoValido({ pedido: "x".repeat(MAX_PEDIDO + 1) }), null);
  assert.equal(pedidoValido({ pedido: "\u200B\u200B" }), null, "só invisível é vazio");
});

test("ehConfirmacao: only whole explicit yes confirms; loose conversation word no", () => {
  for (const sim of ["sim", "Sim!", "pode", "Pode abrir.", "abre", "abre o card", "s", "Sim, pode", "sim, abre", "Sim, pode abrir!"]) assert.equal(ehConfirmacao(sim), true, sim);
  for (const nao of ["ok", "okay", "isso", "beleza", "claro", "fechado", "manda", "manda ver", "bora", "não", "sim mas espera", "simples", "pode esperar", "abre depois", "", null]) assert.equal(ehConfirmacao(nao), false, String(nao));
});

test("confirmaAbrir: only yes talking of opening card; loose 'sim' could answer something else", () => {
  for (const abrir of ["abre o card", "Pode abrir.", "sim, abre", "abre", "cria o card"]) assert.equal(confirmaAbrir(abrir), true, abrir);
  for (const solto of ["sim", "s", "pode", "Sim, pode", "yes", "ok"]) assert.equal(confirmaAbrir(solto), false, solto);
});

test("propostaViva: lasts 30 min and only with request", () => {
  const agora = 10_000_000;
  assert.equal(propostaViva({ pedido: "a", em: agora - VALIDADE_PROPOSTA_MS + 1 }, agora), true);
  assert.equal(propostaViva({ pedido: "a", em: agora - VALIDADE_PROPOSTA_MS }, agora), false, "expirou");
  assert.equal(propostaViva({ pedido: "", em: agora }, agora), false);
  assert.equal(propostaViva(undefined, agora), false);
  assert.equal(pedidoValido({ pedido: " a " }), "a");
});

test("prompt rule asks block and forbids asking or touching repo on own", () => {
  assert.match(REGRA_DA_PROPOSTA, /```card\n\{"pedido": "\.\.\."\}\n```/);
  assert.match(REGRA_DA_PROPOSTA, /só se o dono disser sim/);
  assert.match(REGRA_DA_PROPOSTA, /não mexe no repo/);
});
