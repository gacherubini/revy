import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { anotarNumero, CONTA_PADRAO, contaDoZap, contaDoZapDaEntrada, contasDeAgente, enviarWhatsapp, formasDoNumero, numeroParaEnvio, whatsappAtivo, whatsappDoAgente, whatsappLigado, zapNaFicha } from "./whatsapp.mjs";

const temporarias = [];
after(() => { for (const r of temporarias) rmSync(r, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }); });

function raiz({ modulos, pessoas, pessoasTexto } = {}) {
  const r = mkdtempSync(join(tmpdir(), "whatsapp-"));
  temporarias.push(r);
  mkdirSync(join(r, "config"), { recursive: true });
  writeFileSync(join(r, "config", "cliente.json"), JSON.stringify({ modulos: modulos ?? {} }));
  if (pessoasTexto !== undefined) writeFileSync(join(r, "config", "pessoas.json"), pessoasTexto);
  else if (pessoas !== undefined) writeFileSync(join(r, "config", "pessoas.json"), JSON.stringify(pessoas));
  return r;
}

const lerLinhas = (arquivo) => readFileSync(arquivo, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));

const pessoas = { ana: { numero: "+5551900000001" }, bia: { numero: "+5551900000002" } };
const pasta = (t) => { const d = mkdtempSync(join(tmpdir(), "numero-")); t.after(() => rmSync(d, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 })); return d; };

test("without note, send goes to registry number", (t) => {
  assert.equal(numeroParaEnvio(pasta(t), "+5551900000001"), "+5551900000001");
});

test("old account arrives without ninth digit: arrived form becomes send one", (t) => {
  const estado = pasta(t);
  assert.equal(anotarNumero(estado, pessoas, "+555100000001"), true);
  assert.equal(numeroParaEnvio(estado, "+5551900000001"), "+555100000001");
  assert.equal(anotarNumero(estado, pessoas, "+555100000001"), false);
});

test("registry form also counts and undoes old note", (t) => {
  const estado = pasta(t);
  anotarNumero(estado, pessoas, "+555100000001");
  assert.equal(anotarNumero(estado, pessoas, "+5551900000001"), true);
  assert.equal(numeroParaEnvio(estado, "+5551900000001"), "+5551900000001");
});

test("sender outside registry, empty or other format notes nothing", (t) => {
  const estado = pasta(t);
  for (const r of ["+555100000003", "", null, "555100000001@s.whatsapp.net"]) assert.equal(anotarNumero(estado, pessoas, r), false);
  assert.equal(numeroParaEnvio(estado, "+5551900000001"), "+5551900000001");
});

test("formasDoNumero: mobile with 9 gives two forms; landline and other country, one", () => {
  assert.deepEqual(formasDoNumero("+5551900000001"), ["+5551900000001", "+555100000001"]);
  assert.deepEqual(formasDoNumero("+555130000001"), ["+555130000001"]);
});

test("whatsappAtivo: off with number, on without number, unreadable registry: false", () => {
  assert.equal(whatsappAtivo(raiz({ modulos: {}, pessoas: { ana: { numero: "+5551900000002" } } })), false);
  assert.equal(whatsappAtivo(raiz({ modulos: { whatsapp: true }, pessoas: { ana: { dono: true, telegram: { id: 1 } } } })), false);
  assert.equal(whatsappAtivo(raiz({ modulos: { whatsapp: true }, pessoasTexto: "{nao" })), false);
});

test("whatsappAtivo: on and a person with number; reads each call", () => {
  const r = raiz({ modulos: { whatsapp: true }, pessoas: { ana: { numero: "+5551900000002" } } });
  assert.equal(whatsappAtivo(r), true);
  writeFileSync(join(r, "config", "cliente.json"), JSON.stringify({ modulos: {} }));
  assert.equal(whatsappAtivo(r), false);
});

test("enviarWhatsapp with fake output in estado/: writes line and does not call gateway", async () => {
  const r = raiz({}), chamadas = [];
  await enviarWhatsapp({ chat: "+5551900000002" }, "oi", { raiz: r, env: { BRAIN_WHATSAPP_SAIDA: join(r, "estado", "zap.jsonl") }, executar: (...a) => chamadas.push(a) });
  assert.equal(chamadas.length, 0);
  assert.deepEqual(lerLinhas(join(r, "estado", "zap.jsonl")).map(({ chat, texto }) => ({ chat, texto })), [{ chat: "+5551900000002", texto: "oi" }]);
});

test("enviarWhatsapp with output outside estado/: throws and does not call gateway", async () => {
  const r = raiz({}), chamadas = [];
  await assert.rejects(enviarWhatsapp({ chat: "+5551900000002" }, "oi", { raiz: r, env: { BRAIN_WHATSAPP_SAIDA: join(r, "zap.jsonl") }, executar: (...a) => chamadas.push(a) }), /fora de estado/);
  assert.equal(chamadas.length, 0);
});

test("enviarWhatsapp without fake output: message send by gateway.sh, without regenerating config", async () => {
  let args, opcoes;
  await enviarWhatsapp({ chat: "+5551900000002", conta: "default" }, "oi", { raiz: raiz({}), env: {}, executar: (_c, a, o, cb) => { args = a; opcoes = o; cb(null); } });
  assert.deepEqual(args.slice(1), ["message", "send", "--channel", "whatsapp", "--target", "+5551900000002", "--message", "oi", "--account", "default"]);
  assert.equal(opcoes.env.BRAIN_CONFIG_GERAR, "0");
});

// ---- One number per agent: account agente-<id>, with agent of invented id ----
const AG = "zq-teste";
const ficha = (extra = {}) => ({ nome: "Zq Teste", personagem: "ideias", faz: "", instrucoes: "", contas: [], whatsapp: true, ...extra });
function raizComAgentes({ modulos = {}, pessoas, agentes }) {
  const r = raiz({ modulos, pessoas });
  writeFileSync(join(r, "config", "agentes.json"), JSON.stringify({ agentes }));
  return r;
}

test("contaDoZap: Revy stays on usual default account; another agent gets agente-<id>", () => {
  assert.equal(contaDoZap("revy"), CONTA_PADRAO);
  assert.equal(CONTA_PADRAO, "default");
  assert.equal(contaDoZap(AG), `agente-${AG}`);
});

test("zapNaFicha: only whatsapp === true, and never on pipeline or prospecting agent", () => {
  assert.equal(zapNaFicha(ficha()), true);
  for (const f of [ficha({ whatsapp: false }), ficha({ whatsapp: "sim" }), ficha({ whatsapp: undefined }), ficha({ esteira: {} }), ficha({ prospeccao: {} }), null]) assert.equal(zapNaFicha(f), false, JSON.stringify(f));
});

test("contasDeAgente: owner first and who uses agent with number; without owner or number, nothing", () => {
  const pessoas = { ana: { numero: "+5511900000002", agentes: [AG] }, beto: { numero: "+5521900000003" }, dono: { dono: true, numero: "+5551900000001" } };
  assert.deepEqual(contasDeAgente(pessoas, { revy: {}, [AG]: ficha(), outro: ficha({ whatsapp: false }), __donas: {} }), [{ agente: AG, conta: `agente-${AG}`, usam: ["dono", "ana"] }]);
  assert.deepEqual(contasDeAgente({ ana: { numero: "+5511900000002", agentes: "todos" } }, { [AG]: ficha() }), []);
  assert.deepEqual(contasDeAgente({ dono: { dono: true } }, { [AG]: ficha() }), []);
  // Revy sheet with hand-written whatsapp does not become agent account
  assert.deepEqual(contasDeAgente(pessoas, { revy: ficha() }), []);
});

test("whatsappDoAgente and whatsappLigado: Revy by module, agent by record; one does not turn on other", () => {
  const pessoas = { dono: { dono: true, numero: "+5551900000001" } };
  const soAgente = raizComAgentes({ pessoas, agentes: { [AG]: ficha() } });
  assert.equal(whatsappDoAgente(soAgente, AG), true);
  assert.equal(whatsappDoAgente(soAgente, "revy"), false);
  assert.equal(whatsappAtivo(soAgente), false);
  assert.equal(whatsappLigado(soAgente), true);
  const soRevy = raizComAgentes({ modulos: { whatsapp: true }, pessoas, agentes: { [AG]: ficha({ whatsapp: undefined }) } });
  assert.equal(whatsappDoAgente(soRevy, "revy"), true);
  assert.equal(whatsappDoAgente(soRevy, AG), false);
  assert.equal(whatsappLigado(soRevy), true);
  const nada = raizComAgentes({ pessoas, agentes: { [AG]: ficha({ esteira: {} }) } });
  assert.equal(whatsappLigado(nada), false);
  assert.equal(whatsappDoAgente(nada, AG), false);
});

test("contaDoZapDaEntrada: only person--agent with account in gateway that person uses; Revy and rest, null", () => {
  const pessoas = { dono: { dono: true, numero: "+5551900000001" }, ana: { numero: "+5511900000002" } };
  const r = raizComAgentes({ modulos: { whatsapp: true }, pessoas, agentes: { [AG]: ficha() } });
  assert.equal(contaDoZapDaEntrada(r, `dono--${AG}`), `agente-${AG}`);
  for (const e of ["dono", `ana--${AG}`, "dono--sumido", "", undefined, `dono--revy`]) assert.equal(contaDoZapDaEntrada(r, e), null, String(e));
  writeFileSync(join(r, "config", "agentes.json"), "{quebrado");
  assert.equal(contaDoZapDaEntrada(r, `dono--${AG}`), null);
});

test("enviarWhatsapp with agent account: --account goes along", async () => {
  let args;
  await enviarWhatsapp({ chat: "+5551900000002", conta: `agente-${AG}` }, "oi", { raiz: raiz({}), env: {}, executar: (_c, a, _o, cb) => { args = a; cb(null); } });
  assert.deepEqual(args.slice(-2), ["--account", `agente-${AG}`]);
});
