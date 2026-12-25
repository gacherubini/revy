import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { conferir, decidir, registroNoBanco } from "../../approval/approval.mjs";
import { lerErros } from "../../common/errors.mjs";
import { bancoDeTeste, semBanco } from "../../tests/database-fixture.mjs";
import { chamarServico, lerServico, lerSituacoes } from "./common.mjs";
import { guardaDe } from "./guard.mjs";
import { criarServico } from "./service.mjs";

const ANA = "5511988881234@s.whatsapp.net";
const queda = (statusCode) => ({ connection: "close", lastDisconnect: { error: { output: { statusCode } } } });
const esperar = (ms = 20) => new Promise((r) => setTimeout(r, ms));

function workspace() {
  const raiz = mkdtempSync(join(tmpdir(), "wpp-servico-"));
  mkdirSync(join(raiz, "config"));
  writeFileSync(join(raiz, "config", "pessoas.json"), JSON.stringify({ caio: { nome: "Caio", dono: true }, dora: { nome: "Dora" } }));
  writeFileSync(join(raiz, "config", "cliente.json"), JSON.stringify({ modulos: { whatsappPessoal: true } }));
  writeFileSync(join(raiz, "config", "agentes.json"), JSON.stringify({ agentes: { recados: { nome: "Recados", personagem: "agenda", faz: "", instrucoes: "", contas: ["whatsapp"] } } }));
  return raiz;
}

async function montar(t, opcoes = {}) {
  const banco = await bancoDeTeste(t, { migrado: true }), raiz = workspace(), pasta = join(raiz, "fora-do-workspace");
  const sockets = [], proibidas = [];
  // Reading never touches phone: no read, receipt or presence.
  const proibido = (nome) => async () => { proibidas.push(nome); };
  const abrirSocket = async (dir) => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "creds.json"), "{}");
    const s = { ev: new EventEmitter(), user: { id: "5511900000001:3@s.whatsapp.net" }, mandou: [], end() {}, async logout() {}, async sendMessage(...a) { s.mandou.push(a); return { key: { id: "E1" } }; },
      readMessages: proibido("readMessages"), sendReceipt: proibido("sendReceipt"), sendReceipts: proibido("sendReceipts"), sendPresenceUpdate: proibido("sendPresenceUpdate") };
    sockets.push(s);
    return s;
  };
  let encerrou = 0;
  const servico = criarServico({ raiz, pasta, abrirBanco: async () => banco, abrirSocket, ociosoMs: 50, aoEncerrar: () => encerrou++, ...opcoes });
  await servico.iniciar();
  t.after(() => servico.encerrar());
  const pedir = (rota, dados) => chamarServico(pasta, rota, dados, { prazoMs: 5000 });
  const ligar = async () => {
    await pedir("/conectar", { pessoa: "caio" });
    sockets.at(-1).ev.emit("connection.update", { qr: "QR-1" });
    await esperar();
    assert.equal((await pedir("/estado", { pessoa: "caio" })).qr, "QR-1");
    sockets.at(-1).ev.emit("connection.update", { connection: "open" });
    await esperar();
  };
  return { banco, raiz, pasta, sockets, proibidas, servico, pedir, ligar, encerrou: () => encerrou };
}

test("only with token, only owner, and QR does not go to non-person", { skip: semBanco }, async (t) => {
  const { pasta, pedir } = await montar(t);
  const s = lerServico(pasta);
  const semToken = await fetch(`http://127.0.0.1:${s.porta}/estado`, { method: "POST", body: "{}" });
  assert.equal(semToken.status, 401);
  const errado = await fetch(`http://127.0.0.1:${s.porta}/estado`, { method: "POST", headers: { authorization: `Bearer ${"0".repeat(64)}` }, body: "{}" });
  assert.equal(errado.status, 401);
  await assert.rejects(pedir("/conectar", { pessoa: "dora" }), { status: 403 });
  await assert.rejects(pedir("/estado", { pessoa: "../caio" }), { status: 403 });
  if (process.platform !== "win32") assert.equal(statSync(join(pasta, "servico.json")).mode & 0o777, 0o600);
});

test("connect: QR, linked with number ending, and status stays in workspace without whole number", { skip: semBanco }, async (t) => {
  const { raiz, pedir, ligar } = await montar(t);
  await ligar();
  assert.deepEqual(await pedir("/estado", { pessoa: "caio" }), { estado: "ligada", qr: null, final: "0001" });
  assert.equal(lerSituacoes(raiz).caio.final, "0001");
  assert.equal(readFileSync(join(raiz, "estado", "whatsapp-pessoal.json"), "utf8").includes("5511900000001"), false);
});

test("send only with yes, by person session, and same yes does not send again", { skip: semBanco }, async (t) => {
  const { banco, pedir, ligar, sockets } = await montar(t);
  await ligar();
  const g = guardaDe(banco, "caio");
  await g.guardarMensagens("5511900000001", [{ conversa: { id: ANA, lid: null }, grupo: false, id: "M", deMim: false, autor: { id: ANA, lid: null }, apelido: "Ana", quando: Date.now() - 1000, tipo: "texto", texto: "oi" }]);
  await assert.rejects(pedir("/enviar", { pessoa: "caio", conversa: ANA, texto: "chego já" }), { status: 403 });
  const registro = registroNoBanco(async () => banco);
  const chamada = { agente: "caio--recados", chave: "k", toolName: "whatsapp_caio__acao_enviar_mensagem", params: { conversa: ANA, texto: "chego já" } };
  const { aprovacao } = await conferir(registro, chamada);
  await decidir(registro, { id: aprovacao.id, pessoa: "caio", decisao: "aceitar" });
  assert.equal((await conferir(registro, chamada)).passa, true);
  assert.deepEqual(await pedir("/enviar", { pessoa: "caio", conversa: ANA, texto: "chego já" }), { enviada: true });
  assert.deepEqual(sockets.at(-1).mandou, [[ANA, { text: "chego já", linkPreview: null }, {}]]);
  await assert.rejects(pedir("/enviar", { pessoa: "caio", conversa: ANA, texto: "chego já" }), { status: 403 });
  assert.equal((await banco.consultar("select enviada from whatsapp_pessoal_envios")).rows[0].enviada, true);
});

test("logged out on phone: stops, deletes session, warns on dashboard and account stays logged out", { skip: semBanco }, async (t) => {
  const { raiz, pasta, pedir, ligar, sockets } = await montar(t);
  await ligar();
  sockets.at(-1).ev.emit("connection.update", queda(401));
  for (let i = 0; i < 500 && lerSituacoes(raiz).caio?.situacao !== "deslogada"; i++) await esperar();
  assert.equal((await pedir("/estado", { pessoa: "caio" })).estado, "deslogada");
  assert.equal(lerSituacoes(raiz).caio.situacao, "deslogada");
  assert.equal(existsSync(join(pasta, "sessoes", "caio")), false);
  assert.match(lerErros(raiz).map((e) => e.frase).join(), /desconectado no celular/);
  assert.equal(sockets.length, 1);
});

test("disconnecting removes account; with nobody connected service exits alone taking servico.json", { skip: semBanco }, async (t) => {
  const { raiz, pasta, pedir, ligar, servico, encerrou } = await montar(t);
  await ligar();
  await pedir("/desconectar", { pessoa: "caio" });
  assert.deepEqual(lerSituacoes(raiz), {});
  servico.conferirOcio();
  await esperar(80);
  servico.conferirOcio();
  await esperar(50);
  assert.equal(encerrou(), 1);
  assert.equal(existsSync(join(pasta, "servico.json")), false);
});

// --- transcribe audio ---
const MIDIA = { url: "https://mmg.whatsapp.net/v/url-secreta", directPath: "/v/t62/caminho-secreto", mediaKey: "Y2hhdmUtc2VjcmV0YQ==", fileSha256: "aGFzaA==", fileEncSha256: "aGFzaDI=", segundos: 12, bytes: 20_000, mimetype: "audio/ogg; codecs=opus" };
const FALA = "palavra-falada-no-audio";
const SEGREDOS = [MIDIA.url, MIDIA.directPath, MIDIA.mediaKey, "chave-groq-secreta", FALA, "ana fala"];
const audioDe = (id, extra = {}) => ({ conversa: { id: ANA, lid: null }, grupo: false, id, deMim: false, autor: { id: ANA, lid: null }, apelido: "Ana", quando: Date.now() - 1000, tipo: "áudio", texto: null, midia: MIDIA, ...extra });
const pedaco = (n) => Buffer.alloc(n, 1);

// Service with fake `baixar` and Groq counting calls, and all it logged.
async function montarAudio(t, { baixar = async function* () { yield pedaco(1000); yield pedaco(1000); }, groq = async () => ({ ok: true, json: async () => ({ text: ` ${FALA} ` }) }), ambiente = { GROQ_API_KEY: "chave-groq-secreta" }, ...resto } = {}) {
  const contas = { baixar: 0, groq: 0 }, log = [], pedidosGroq = [];
  const m = await montar(t, {
    baixar: (midia, opcoes) => { contas.baixar++; return baixar(midia, opcoes); },
    buscar: (url, opcoes) => { contas.groq++; pedidosGroq.push(opcoes); return groq(url, opcoes); },
    ambiente, dizer: (x) => log.push(x), ...resto,
  });
  await m.ligar();
  const g = guardaDe(m.banco, "caio");
  await g.guardarMensagens("5511900000001", [
    audioDe("A1"), audioDe("VELHO", { midia: undefined }), audioDe("LONGO", { midia: { ...MIDIA, segundos: 301 } }), audioDe("PESADO", { midia: { ...MIDIA, bytes: 5 * 1024 * 1024 + 1 } }),
    { ...audioDe("T1"), tipo: "texto", texto: "ana fala", midia: undefined },
  ]);
  const transcrever = (id, pessoa = "caio") => m.pedir("/transcrever", { pessoa, conversa: ANA, id });
  const texto = async (id) => (await m.banco.consultar("select tipo, texto from whatsapp_pessoal_mensagens where id = $1", [id])).rows[0];
  return { ...m, g, contas, log, pedidosGroq, transcrever, texto };
}

test("transcribe: common ptt downloads, transcribes, writes in message and second time comes from cache without downloading or calling Groq", { skip: semBanco }, async (t) => {
  const { transcrever, texto, contas, pedidosGroq, proibidas, raiz } = await montarAudio(t);
  const antes = readdirSync(raiz, { recursive: true }).sort();
  assert.deepEqual(await transcrever("A1"), { texto: FALA, cache: false });
  assert.deepEqual(await texto("A1"), { tipo: "áudio", texto: FALA });
  assert.equal(pedidosGroq[0].body.get("file").size, 2000);
  assert.equal(pedidosGroq[0].body.get("file").name, "audio.ogg");
  assert.deepEqual(await transcrever("A1"), { texto: FALA, cache: true });
  assert.deepEqual(contas, { baixar: 1, groq: 1 });
  assert.deepEqual(proibidas, []);
  // Nothing went to disk: workspace (and service folder inside) keeps the same files.
  assert.deepEqual(readdirSync(raiz, { recursive: true }).sort(), antes);
});

test("transcribe only for owner, with module on and session linked; else nothing downloaded", { skip: semBanco }, async (t) => {
  const { transcrever, raiz, contas, sockets } = await montarAudio(t);
  await assert.rejects(transcrever("A1", "dora"), { status: 403 });
  sockets.at(-1).ev.emit("connection.update", queda(500));
  await esperar();
  await assert.rejects(transcrever("A1"), { status: 503, message: /sem conexão/ });
  writeFileSync(join(raiz, "config", "cliente.json"), JSON.stringify({ modulos: { whatsappPessoal: false } }));
  await assert.rejects(transcrever("A1"), { status: 403 });
  assert.deepEqual(contas, { baixar: 0, groq: 0 });
});

test("unknown id 404, non-audio message 400 and old keyless audio 410, without downloading", { skip: semBanco }, async (t) => {
  const { transcrever, contas } = await montarAudio(t);
  await assert.rejects(transcrever("NAO-EXISTE"), { status: 404, message: /Não achei essa mensagem/ });
  await assert.rejects(transcrever("T1"), { status: 400, message: /não é um áudio/ });
  await assert.rejects(transcrever("VELHO"), { status: 410, message: /antes/ });
  assert.deepEqual(contas, { baixar: 0, groq: 0 });
});

test("too big audio: declared does not download; truly over 5 MB is cut; nothing written", { skip: semBanco }, async (t) => {
  let pedacos = 0;
  const { transcrever, texto, contas } = await montarAudio(t, { baixar: async function* () { for (;;) { pedacos++; yield pedaco(1024 * 1024); } } });
  await assert.rejects(transcrever("LONGO"), { status: 413, message: /5 minutos/ });
  await assert.rejects(transcrever("PESADO"), { status: 413 });
  assert.equal(contas.baixar, 0);
  await assert.rejects(transcrever("A1"), { status: 413 });
  assert.equal(pedacos, 6);
  assert.equal(contas.groq, 0);
  assert.equal((await texto("A1")).texto, null);
});

test("without GROQ_API_KEY: clear 503, without downloading, calling Groq or writing text", { skip: semBanco }, async (t) => {
  const { transcrever, texto, contas } = await montarAudio(t, { ambiente: {} });
  await assert.rejects(transcrever("A1"), { status: 503, message: /não está ligada/ });
  assert.deepEqual(contas, { baixar: 0, groq: 0 });
  assert.equal((await texto("A1")).texto, null);
});

test("failing download 502, stalled download 504 and stalled Groq 504; nothing written and nothing leaks", { skip: semBanco }, async (t) => {
  let modo = "falha";
  const baixar = async function* (midia, { signal }) {
    if (modo === "falha") throw new Error(`404 em ${midia.url} ${midia.directPath} ${midia.mediaKey}`);
    if (modo === "parado") { await new Promise(() => {}); }
    assert.ok(signal instanceof AbortSignal);
    yield pedaco(2000);
  };
  const groq = async () => { if (modo === "groq-parado") return new Promise(() => {}); return { ok: false, json: async () => ({ error: `chave-groq-secreta ${FALA}` }) }; };
  const { transcrever, texto, contas, log } = await montarAudio(t, { baixar, groq, prazoBaixarMs: 30, prazoGroqMs: 30 });
  const erros = [];
  const falha = async (status) => { await assert.rejects(transcrever("A1"), (e) => { erros.push(e.message); return e.status === status; }); };
  await falha(502);
  modo = "parado"; await falha(504);
  assert.equal(contas.groq, 0);
  modo = "groq-erro"; await falha(502);
  modo = "groq-parado"; await falha(504);
  assert.equal((await texto("A1")).texto, null);
  assert.deepEqual(log, ["/transcrever: 502", "/transcrever: 504", "/transcrever: 502", "/transcrever: 504"]);
  const tudo = [...erros, ...log].join("\n");
  for (const s of SEGREDOS) assert.equal(tudo.includes(s), false, `vazou ${s}`);
});
