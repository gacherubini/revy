import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { destinoDaRotina, destinoEhDaPessoa, entradaDoBotDaChave, enviarForaDaConversa } from "./outside-conversation.mjs";

const temporarias = [];
after(() => { for (const r of temporarias) rmSync(r, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }); });

function raiz({ modulos, pessoas }) {
  const r = mkdtempSync(join(tmpdir(), "fora-da-conversa-"));
  temporarias.push(r);
  mkdirSync(join(r, "config"), { recursive: true });
  mkdirSync(join(r, "estado"), { recursive: true });
  writeFileSync(join(r, "config", "cliente.json"), JSON.stringify({ modulos: modulos ?? {} }));
  writeFileSync(join(r, "config", "pessoas.json"), JSON.stringify(pessoas));
  return r;
}

const P = {
  dona: { dono: true, telegram: { id: 990000000001, grupo: -1009900000001, topicos: { rotinas: 2, alertas: 3 } } },
  jo: { dono: true, telegram: { id: 990000000003 } },
  lu: { telegram: { id: 990000000002 } },
  bia: { numero: "+5551900000005" },
};

const envios = () => { const l = []; return { l, enviarAoDono: async (t) => l.push(["dono", t]), enviarPeloZap: async (d, t) => l.push(["zap", d.chat, t]), enviarAPessoa: async (a, t) => l.push(["pessoa", a.pessoa, a.chat, t]) }; };

test("destinoDaRotina off: owner with Telegram as today; bia by WhatsApp only with channel; lu nothing (fixed)", () => {
  const est = mkdtempSync(join(tmpdir(), "est-"));
  temporarias.push(est);
  const r = raiz({ modulos: { whatsapp: true }, pessoas: P });
  assert.deepEqual(destinoDaRotina(r, "dona", { estado: est }), { canal: "telegram", destino: { chat: "990000000001" } });
  assert.deepEqual(destinoDaRotina(r, "jo", { estado: est }), { canal: "telegram", destino: { chat: "990000000003" } });
  assert.deepEqual(destinoDaRotina(r, "bia", { estado: est }), { canal: "whatsapp", destino: { chat: "+5551900000005" } });
  assert.deepEqual(destinoDaRotina(r, "lu", { estado: est }), { canal: null, destino: null });
});

test("destinoDaRotina on: lu in own Telegram chat, before WhatsApp", () => {
  const est = mkdtempSync(join(tmpdir(), "est-"));
  temporarias.push(est);
  const r = raiz({ modulos: { telegramMultipessoa: true, whatsapp: true }, pessoas: { ...P, lu: { ...P.lu, numero: "+5551900000002" } } });
  assert.deepEqual(destinoDaRotina(r, "lu", { estado: est }), { canal: "telegram", destino: { chat: "990000000002" } });
});

test("enviarForaDaConversa off: Telegram always to owner, as today (fixed)", async () => {
  const e = envios();
  await enviarForaDaConversa(raiz({ modulos: {}, pessoas: P }), { canal: "telegram", pessoa: "lu", destino: { chat: "990000000002" } }, "Não fiz: x.", e);
  assert.deepEqual(e.l, [["dono", "Não fiz: x."]]);
});

test("enviarForaDaConversa on: lu in her chat, owner by today's path, swapped chat does not send", async () => {
  const r = raiz({ modulos: { telegramMultipessoa: true }, pessoas: P }), e = envios();
  await enviarForaDaConversa(r, { canal: "telegram", pessoa: "lu", destino: { chat: "990000000002" } }, "a", e);
  await enviarForaDaConversa(r, { canal: "telegram", pessoa: "dona", destino: { chat: "990000000001" } }, "b", e);
  await assert.rejects(enviarForaDaConversa(r, { canal: "telegram", pessoa: "lu", destino: { chat: "990000000003" } }, "c", e), /fora do cadastro/);
  assert.deepEqual(e.l, [["pessoa", "lu", 990000000002, "a"], ["dono", "b"]]);
});

test("enviarForaDaConversa on: owner 'Não fiz' arrives with chat in any form (digits only or telegram:<id>)", async () => {
  const r = raiz({ modulos: { telegramMultipessoa: true }, pessoas: P }), e = envios();
  await enviarForaDaConversa(r, { canal: "telegram", pessoa: "dona", destino: { chat: "telegram:990000000001" } }, "a", e);
  await enviarForaDaConversa(r, { canal: "telegram", pessoa: "dona", destino: { chat: "990000000001" } }, "b", e);
  assert.deepEqual(e.l, [["dono", "a"], ["dono", "b"]]);
});

test("enviarForaDaConversa on WhatsApp: by conversation destination (fixed)", async () => {
  const e = envios();
  await enviarForaDaConversa(raiz({ modulos: {}, pessoas: P }), { canal: "whatsapp", pessoa: "bia", destino: { chat: "+5551900000005" } }, "a", e);
  assert.deepEqual(e.l, [["zap", "+5551900000005", "a"]]);
});

// ---- Agents in channels: conversation with an agent's bot ----

// The bot account follows the config: lu uses the agent and the token is in .env.
function raizComBot({ modulos = { telegramAgentes: true } } = {}) {
  const r = raiz({ modulos, pessoas: { ...P, lu: { ...P.lu, agentes: ["financas"] } } });
  writeFileSync(join(r, "config", "agentes.json"), JSON.stringify({ agentes: { financas: { nome: "Finanças", personagem: "revy", faz: "x", instrucoes: "", modelo: "openclaw", contas: "todas", telegram: { usuario: "financas_bot", id: 7000000001 } } } }));
  writeFileSync(join(r, ".env"), "TELEGRAM_BOT_TOKEN_FINANCAS=123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA\n");
  return r;
}
const comBot = () => { const e = envios(); return { ...e, enviarPeloBot: async (a, t) => e.l.push(["bot", a.entrada, a.chat, t]) }; };

test("enviarForaDaConversa with agent entry: goes by its bot, for collaborator and owner, without telegramMultipessoa", async () => {
  const r = raizComBot(), e = comBot();
  await enviarForaDaConversa(r, { canal: "telegram", pessoa: "lu", entrada: "lu--financas", destino: { chat: "990000000002" } }, "a", e);
  await enviarForaDaConversa(r, { canal: "telegram", pessoa: "dona", entrada: "dona--financas", destino: { chat: "990000000001" } }, "b", e);
  assert.deepEqual(e.l, [["bot", "lu--financas", "990000000002", "a"], ["bot", "dona--financas", "990000000001", "b"]]);
});

test("enviarForaDaConversa: another person entry refuses; no entry, or Revy entry, goes today's path", async () => {
  const r = raizComBot(), e = comBot();
  await assert.rejects(enviarForaDaConversa(r, { canal: "telegram", pessoa: "lu", entrada: "dona--financas", destino: { chat: "990000000002" } }, "x", e), /fora do cadastro/);
  await enviarForaDaConversa(r, { canal: "telegram", pessoa: "dona", entrada: "dona", destino: { chat: "990000000001" } }, "y", e);
  await enviarForaDaConversa(r, { canal: "telegram", pessoa: "dona", destino: { chat: "990000000001" } }, "z", e);
  assert.deepEqual(e.l, [["dono", "y"], ["dono", "z"]]);
});

test("destinoEhDaPessoa with agent entry: only person's registered chat with bot on", () => {
  const r = raizComBot();
  const conversa = (pessoa, entrada, destino) => destinoEhDaPessoa(r, pessoa, { canal: "telegram", destino, entrada });
  assert.equal(conversa("lu", "lu--financas", "990000000002"), true);
  assert.equal(conversa("dona", "dona--financas", "990000000001"), true);
  assert.equal(conversa("lu", "lu--financas", "990000000001"), false);
  assert.equal(conversa("lu", "dona--financas", "990000000002"), false);
  assert.equal(conversa("lu", "lu--vendas", "990000000002"), false);
  assert.equal(destinoEhDaPessoa(raizComBot({ modulos: {} }), "lu", { canal: "telegram", destino: "990000000002", entrada: "lu--financas" }), false);
});

// ---- Plugin "I did not do it" in a conversation with the agent's bot (ops/agent/plugin/index.js) ----

const TOKEN_FINANCAS = "123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

test("entradaDoBotDaChave: only conversation key with agent bot on Telegram", () => {
  assert.equal(entradaDoBotDaChave("agent:lu--financas:telegram:direct:990000000002"), "lu--financas");
  assert.equal(entradaDoBotDaChave("agent:lu:telegram:direct:990000000002"), undefined);
  assert.equal(entradaDoBotDaChave("agent:lu--financas:whatsapp:direct:+5551900000002"), undefined);
  assert.equal(entradaDoBotDaChave("agent:lu--financas:main"), undefined);
  assert.equal(entradaDoBotDaChave(undefined), undefined);
});

test("collaborator 'Não fiz' on agent bot, without telegramMultipessoa: goes by agent account to her chat, never owner private", async (t) => {
  const r = raizComBot();
  writeFileSync(join(r, ".env"), `TELEGRAM_BOT_TOKEN_FINANCAS=${TOKEN_FINANCAS}\n`);
  const chave = "agent:lu--financas:telegram:direct:990000000002";
  const pedidos = [], aoDono = [];
  const fetchAntes = globalThis.fetch, saidaAntes = process.env.BRAIN_TELEGRAM_SAIDA;
  delete process.env.BRAIN_TELEGRAM_SAIDA;
  globalThis.fetch = async (url, init) => { pedidos.push({ url, corpo: JSON.parse(init.body) }); return { ok: true, json: async () => ({ result: { message_id: 1 } }) }; };
  t.after(() => { globalThis.fetch = fetchAntes; if (saidaAntes !== undefined) process.env.BRAIN_TELEGRAM_SAIDA = saidaAntes; });
  // The plugin call: the same arguments and only the sends it passes (without enviarAPessoa or enviarPeloBot).
  const enviarAoDono = async (texto) => aoDono.push(texto);
  await enviarForaDaConversa(r, { canal: "telegram", pessoa: "lu", destino: { chat: "990000000002" }, entrada: entradaDoBotDaChave(chave) }, "Não fiz: x.", { enviarAoDono, enviarPeloZap: async () => {} });
  assert.deepEqual(aoDono, []);
  assert.equal(pedidos.length, 1);
  assert.ok(pedidos[0].url.includes(`/bot${TOKEN_FINANCAS}/`));
  assert.equal(pedidos[0].corpo.chat_id, 990000000002);
  assert.notEqual(pedidos[0].corpo.chat_id, 990000000001);
  // Without the entry (the plugin before this fix), the same notice went to the owner's private chat.
  await enviarForaDaConversa(r, { canal: "telegram", pessoa: "lu", destino: { chat: "990000000002" } }, "Não fiz: x.", { enviarAoDono, enviarPeloZap: async () => {} });
  assert.deepEqual(aoDono, ["Não fiz: x."]);
});

test("plugin passes conversation bot entry on 'Não fiz' and does not fall to owner private when module fails to load", () => {
  const plugin = readFileSync(new URL("../agent/plugin/index.js", import.meta.url), "utf8");
  const bloco = plugin.slice(plugin.indexOf("const aviso = await modulo(\"common/text.mjs\")"), plugin.indexOf("\"Não fiz\" não saiu"));
  // The notice conversation is that of avisoDoNaoFiz: the chain origin's on a called agent request, else the call's.
  assert.match(plugin, /const aviso30 = a\.avisoDoNaoFiz\(r\.aprovacao, \{ chave: ctx\.sessionKey, canal, destino \}\);/);
  assert.match(bloco, /enviarForaDaConversa\(WORKSPACE, \{ canal: aviso30\.canal, pessoa: a\.pessoaDe\(ctx\), destino: aviso30\.destino, entrada: f\.entradaDoBotDaChave\(aviso30\.chave\) \}/);
  assert.match(bloco, /catch \{ envio = doBotDoAgente \? Promise\.reject/);
});

test("WhatsApp in conversation with agent number: only with its account in destination; without it, throws and does not send", async () => {
  const e = envios(), r = raiz({ modulos: {}, pessoas: { dono: { dono: true, numero: "+5551900000001" } } });
  await enviarForaDaConversa(r, { canal: "whatsapp", pessoa: "dono", destino: { chat: "+5551900000001", conta: "agente-zq-teste" }, entrada: "dono--zq-teste" }, "a", e);
  await assert.rejects(enviarForaDaConversa(r, { canal: "whatsapp", pessoa: "dono", destino: { chat: "+5551900000001" }, entrada: "dono--zq-teste" }, "b", e), /sem a conta dele/);
  // Revy stays without account, as always
  await enviarForaDaConversa(r, { canal: "whatsapp", pessoa: "dono", destino: { chat: "+5551900000001" } }, "c", e);
  assert.deepEqual(e.l, [["zap", "+5551900000001", "a"], ["zap", "+5551900000001", "c"]]);
});
