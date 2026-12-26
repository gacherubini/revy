// Where to find task born in chat: its own conversation is not item of conversation list, and notice (bell, system and
// Telegram) opens chat with popup. Chat deleted: returns to list and notice opens board. Off, or without `origem`: as usual.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { criarConversas } from "../../ops/company/conversations.mjs";
import { criarAvisos } from "../../ops/pipeline/notices.mjs";
import { caminhoDaTarefa } from "../../ops/pipeline/path.mjs";
import { criarCard, mudar } from "../../ops/pipeline/cards.mjs";
import { S, comBanco } from "../../ops/tests/pipeline-fixture.mjs";
import { painelDoChat } from "../../ops/tests/chat-dashboard.mjs";
import { lugarDoMarco, marcosDaConversa } from "../public/chat-tasks.mjs";

const CHAT = S(1);
/** Dashboard with one chat, one task born in it and one card created on screen, each with stored conversation. */
async function cenario(t, banco, opcoes) {
  const p = await painelDoChat(t, banco, opcoes), conversas = criarConversas(async () => banco);
  const grava = (id, texto, pessoa = "ana") => conversas.registrar(pessoa, { id, agente: "dev", mensagens: [{ role: "user", texto, quando: Date.now() }] });
  const nova = async (titulo, origem) => {
    const c = await criarCard(banco, { agente: "dev", pessoa: "ana", repo: "acme/x", projeto: "x", titulo, pedido: titulo, conversa: randomUUID(), origem });
    await grava(c.conversa, titulo);
    return mudar(banco, c.numero, { estado: "travou", etapa: "dev", motivo: "parou" });
  };
  await grava(CHAT, "oi");
  return { p, conversas, grava, nova, doChat: await nova("Nasceu no chat", CHAT), daTela: await nova("Criado na tela", null),
    lista: async (mais = "") => (await p.get(`/api/conversas?agente=dev${mais}`)).conversas,
    links: async () => new Map((await p.get("/api/esteira/esperando")).itens.map((i) => [i.numero, i.link])) };
}
const ids = (l) => l.map((c) => c.id).sort();

comBanco("task conversation leaves list while chat exists; opened, comes with its chat; chat deleted, returns", async (t, banco) => {
  const { p, conversas, grava, nova, doChat, daTela, lista } = await cenario(t, banco);
  assert.deepEqual(ids(await lista()), [CHAT, daTela.conversa].sort());
  const aberta = await lista(`&com=${doChat.conversa}`);
  assert.deepEqual(aberta.map((c) => [c.id, c.doChat]).filter(([, x]) => x), [[doChat.conversa, CHAT]]);
  assert.equal(aberta.find((c) => c.id === doChat.conversa).mensagens[0].texto, "Nasceu no chat");
  // Twenty tasks do not push chats out; `com` does not open another person's.
  for (let i = 0; i < 21; i++) await nova(`T${i}`, CHAT);
  assert.deepEqual(ids(await lista()), [CHAT, daTela.conversa].sort());
  const alheia = randomUUID(); await grava(alheia, "dela", "bia");
  for (const com of [alheia, "x'--"]) assert.equal((await lista(`&com=${encodeURIComponent(com)}`)).length, 2);
  assert.equal((await p.get(`/api/conversas?id=${doChat.conversa}`)).conversa.id, doChat.conversa);
  await conversas.ocultar("ana", [CHAT]);
  const depois = await lista(); assert.equal(depois.length, 20); assert.ok(depois.every((c) => !c.doChat && c.id !== CHAT));
});

comBanco("task notice opens chat with popup, or board if chat vanished; screen card opens its conversation", async (t, banco) => {
  const { p, conversas, doChat, daTela, links } = await cenario(t, banco), onde = { raiz: p.raiz, banco };
  const noChat = `/conversa?agente=dev&abrir=${CHAT}&popup=${doChat.numero}`, noQuadro = `/quadro?agente=dev&tarefa=${doChat.numero}`;
  const disse = [], empurrou = [], origens = [];
  const avisos = criarAvisos({ enviarAoDono: async (x) => { disse.push(x); }, env: { PAINEL_DOMINIO: "p.com" }, segredos: () => [], avisarAgente: async (a) => { empurrou.push(a.link); origens.push(a.origem); },
    cardDe: async (id) => [doChat, daTela].find((c) => c.conversa === id) ?? null, caminhoDe: (c) => caminhoDaTarefa(onde, c) });
  const tudo = async (c) => { disse.length = empurrou.length = 0; await avisos.depois("fazendo", c); await avisos.dizer("No ar", c.conversa, { evento: "no-ar" }); return [disse.map((x) => x.split("https://p.com")[1]), [...empurrou]]; };
  assert.deepEqual([...await links()], [[doChat.numero, noChat], [daTela.numero, undefined]]);
  assert.deepEqual(await tudo(doChat), [[noChat, noChat], [noChat, noChat]]);
  assert.deepEqual(await tudo(daTela), [Array(2).fill(`/conversa?abrir=${daTela.conversa}`), [undefined, undefined]]);
  assert.deepEqual(origens, [CHAT, CHAT, undefined, undefined], "quem está com o chat aberto não recebe o push");
  await conversas.ocultar("ana", [CHAT]);
  assert.equal((await links()).get(doChat.numero), noQuadro);
  assert.deepEqual(await tudo(doChat), [[noQuadro, noQuadro], [noQuadro, noQuadro]]);
});

comBanco("chat off: list and notices as usual, also for task having origin", async (t, banco) => {
  const { p, doChat, daTela, lista, links } = await cenario(t, banco, { chat: false });
  const l = await lista(`&com=${doChat.conversa}`);
  assert.deepEqual(ids(l), [CHAT, doChat.conversa, daTela.conversa].sort()); assert.ok(l.every((c) => !("doChat" in c)));
  assert.deepEqual([...await links()], [[doChat.numero, undefined], [daTela.numero, undefined]]);
  assert.equal(await caminhoDaTarefa({ raiz: p.raiz, banco }, doChat), null);
});

// Reopened, conversation only has what is stored: without talk times, card and notes all went to end.
comBanco("reopened page shows task right after answer creating it, not at conversation end", async (t, banco) => {
  const p = await painelDoChat(t, banco);
  await p.dizer("o que o site faz?", CHAT, async () => "Um mural.");
  await p.dizer("põe um botão de limpar", CHAT, async (_, usar) => { await usar("criar", { pedido: "Botão de limpar" }); return "Criei a tarefa."; });
  await p.dizer("e aí?", CHAT, async () => "Andando.");
  const [c] = await p.get("/api/conversas?agente=dev").then((r) => r.conversas), falas = c.mensagens.map((m) => ({ texto: m.texto, quando: m.quando, minha: m.role === "user" }));
  assert.ok(falas.every((f, i) => Number.isFinite(f.quando) && f.quando >= (falas[i - 1]?.quando ?? 0)), JSON.stringify(falas));
  const [criada] = marcosDaConversa((await p.get(`/api/esteira/conversa?conversa=${CHAT}`)).avisos);
  assert.equal(falas[lugarDoMarco(criada, falas)]?.texto, "Criei a tarefa.");
  // What waits for owner, or work going, too: conversation stays below.
  const { agora, tarefas: [t1] } = await p.get(`/api/esteira/conversa?conversa=${CHAT}`);
  assert.ok(Math.abs(Date.parse(agora) - Date.now()) < 5000);
  assert.equal(falas[lugarDoMarco({ tipo: "ponta", quando: Date.parse(t1.desde) }, falas)]?.texto, "Criei a tarefa.", JSON.stringify([t1.estado, t1.desde, falas]));
});

comBanco("chat off: exchange written as always, without time", async (t, banco) => {
  const p = await painelDoChat(t, banco, { chat: false });
  await p.dizer("oi", CHAT, async () => "Oi.");
  const { rows } = await banco.consultar("select dados from mensagens where conversa = $1", [CHAT]);
  assert.equal(rows.length, 2); assert.ok(rows.every((r) => !("quando" in r.dados)));
});
