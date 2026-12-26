// Message owner tied to task on screen ("Change" in chat): reaches model with number, owner text stays as
// written, and tying approves nothing. And what chat screen reads extra on /api/esteira/conversa.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { criarCard, evento, mudar } from "../../ops/pipeline/cards.mjs";
import { pastaDeTrabalho } from "../../ops/pipeline/folder.mjs";
import { S, comBanco } from "../../ops/tests/pipeline-fixture.mjs";
import { painelDoChat } from "../../ops/tests/chat-dashboard.mjs";

const CHAT = S(1);
const comPlano = async (banco, titulo = "Arruma o login", { pessoa = "ana", conversa = randomUUID() } = {}) => {
  const c = await criarCard(banco, { agente: "dev", pessoa, repo: "acme/x", projeto: "x", titulo, pedido: titulo, conversa, origem: CHAT });
  return mudar(banco, c.numero, { estado: "spec-para-aprovar", etapa: "aprovacao", despacho: randomUUID(), tipo: "feature", tamanho: "medio", tela: false });
};

comBanco("message linked to task: model receives number, conversation keeps owner text and number", async (t, banco) => {
  const p = await painelDoChat(t, banco), c = await comPlano(banco);
  const r = await p.dizer("deixa o botão maior", CHAT, async () => "Certo.", { tarefa: c.numero });
  assert.equal(r.status, 200, r.erro);
  assert.match(p.turnos[0].texto, new RegExp(`\\[Painel: o dono ligou esta mensagem à tarefa #${c.numero} "Arruma o login"[^\\]]*\\]`));
  const [pergunta] = (await p.get("/api/conversas?agente=dev")).conversas.find((x) => x.id === CHAT).mensagens;
  assert.deepEqual([pergunta.texto, pergunta.tarefa], ["deixa o botão maior", c.numero]);
  // Without tie, nothing changes.
  await p.dizer("e aí?", CHAT, async () => "Andando.");
  assert.doesNotMatch(p.turnos[1].texto, /ligou esta mensagem/);
});

comBanco("linking is no shortcut: 'aprova' without number does not approve, nor order for another task", async (t, banco) => {
  const p = await painelDoChat(t, banco), a = await comPlano(banco), b = await comPlano(banco, "Troca a cor");
  const tenta = (numero) => async (_, usar) => { const r = await usar("aprovar_plano", { numero }); assert.match(r.texto, /Ainda não fiz/); return "Falta você confirmar."; };
  await p.dizer("aprova", CHAT, tenta(a.numero), { tarefa: a.numero });
  await p.dizer(`aprova a ${b.numero}`, CHAT, tenta(b.numero), { tarefa: a.numero });
  assert.deepEqual([(await p.ler(a)).estado, (await p.ler(b)).estado], ["spec-para-aprovar", "spec-para-aprovar"]);
});

comBanco("crooked, nonexistent or another person's number refused before turn; with chat off counts nothing", async (t, banco) => {
  const p = await painelDoChat(t, banco), alheio = await comPlano(banco, "Dela", { pessoa: "bia" });
  for (const [tarefa, status] of [["1", 400], [-1, 400], [1.5, 400], [999999, 404], [alheio.numero, 404]]) assert.equal((await p.dizer("oi", CHAT, async () => "oi", { tarefa })).status, status, String(tarefa));
  assert.equal(p.turnos.length, 0);
  const off = await painelDoChat(t, banco, { chat: false });
  assert.equal((await off.dizer("oi", S(2), async () => "oi", { tarefa: 999999 })).status, 200);
  assert.doesNotMatch(off.turnos[0].texto, /ligou esta mensagem/);
  assert.equal((await off.get("/api/conversas?agente=dev")).conversas.find((x) => x.id === S(2)).mensagens[0].tarefa, undefined);
});

comBanco("conversation brings plan waiting owner (parts and version popup shows) and says when it is a card's", async (t, banco) => {
  const p = await painelDoChat(t, banco), c = await comPlano(banco), dela = randomUUID();
  writeFileSync(join(pastaDeTrabalho(p.raiz, c.numero), "spec.md"), "# Spec\n\n## Entregas\n\n1. Guardar no navegador\n2. Juntar com a conta\n");
  const ler = (id) => p.get(`/api/esteira/conversa?conversa=${id}`);
  const { tarefas: [um], deCard } = await ler(CHAT);
  const doPopup = async () => (await p.get(`/api/esteira/card?numero=${c.numero}`)).plano, antes = await doPopup();
  assert.deepEqual([um.plano, deCard], [{ partes: ["Guardar no navegador", "Juntar com a conta"], versao: antes.versao }, undefined]);
  writeFileSync(join(pastaDeTrabalho(p.raiz, c.numero), "decisoes.md"), "Outra coisa.\n");
  const plano = await doPopup();
  assert.notEqual(plano.versao, antes.versao);
  // Approve sends version shown: old does not count, nor being without it; current one approves.
  const aprovar = async (mais) => (await p.post("/api/esteira/aprovar", { numero: c.numero, ...mais })).status;
  assert.deepEqual([await aprovar({ versao: antes.versao }), await aprovar({}), await aprovar({ versao: plano.versao })], [409, 409, 200]);
  assert.equal((await ler(CHAT)).tarefas[0].plano, undefined);
  await comPlano(banco, "Outra", { conversa: dela });
  assert.equal((await ler(dela)).deCard, true);
  assert.equal((await p.get(`/api/conversas?id=${dela}`)).conversa?.deCard, undefined, "sem conversa gravada não há o que abrir");
  await evento(banco, c.numero, "aprovado", {});
});
