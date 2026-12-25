import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { connect, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { alertar, canalDoAlerta, configDoAlerta, enviarEmail, montarMensagem } from "./alerta.mjs";
import { lerAvisos } from "./avisos.mjs";

const AMBIENTE = { ALERTA_PARA: "gustavo@exemplo.invalid", ALERTA_SMTP_HOST: "smtp.exemplo.invalid", ALERTA_SMTP_USUARIO: "brain@exemplo.invalid", ALERTA_SMTP_SENHA: "senha-ficticia" };
const DIA = 24 * 60 * 60 * 1000;

function raiz() {
  const r = mkdtempSync(join(tmpdir(), "alerta-"));
  execFileSync("git", ["init", "-q", r]);
  return r;
}

// A fake SMTP server, without TLS: answers in order and keeps what it got.
// `recusar` swaps a command's reply (e.g. password) with an error.
async function servidorFalso({ recusar } = {}) {
  const recebido = [];
  const server = createServer((socket) => {
    socket.setEncoding("utf8");
    let buffer = "";
    let emDados = false;
    let autenticando = 0;
    socket.write("220 falso pronto\r\n");
    socket.on("data", (d) => {
      buffer += d;
      let i;
      while ((i = buffer.indexOf("\r\n")) >= 0) {
        const linha = buffer.slice(0, i);
        buffer = buffer.slice(i + 2);
        recebido.push(linha);
        if (emDados) {
          if (linha === ".") {
            emDados = false;
            socket.write("250 aceito\r\n");
          }
        } else if (autenticando) {
          autenticando -= 1;
          if (autenticando) socket.write("334 UGFzc3dvcmQ6\r\n");
          else socket.write(recusar === "senha" ? "535 credencial recusada senha-ficticia\r\n" : "235 ok\r\n");
        } else if (linha.startsWith("EHLO")) socket.write("250-falso\r\n250-SIZE 1000\r\n250 AUTH LOGIN\r\n");
        else if (linha === "AUTH LOGIN") {
          autenticando = 2;
          socket.write("334 VXNlcm5hbWU6\r\n");
        } else if (linha === "DATA") {
          emDados = true;
          socket.write("354 manda\r\n");
        } else if (linha === "QUIT") socket.end("221 tchau\r\n");
        else socket.write("250 ok\r\n");
      }
    });
    socket.on("error", () => {});
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  return { recebido, porta: server.address().port, fechar: () => server.close() };
}

test("config only exists with valid recipient, server, user and password", () => {
  assert.equal(configDoAlerta({}), null);
  assert.equal(configDoAlerta({ ...AMBIENTE, ALERTA_SMTP_SENHA: " " }), null);
  assert.equal(configDoAlerta({ ...AMBIENTE, ALERTA_PARA: "sem-arroba" }), null);
  assert.equal(configDoAlerta({ ...AMBIENTE, ALERTA_PARA: "a@b.invalid>\r\nRCPT TO:<x@y.invalid" }), null);
  assert.deepEqual(configDoAlerta(AMBIENTE), { para: "gustavo@exemplo.invalid", host: "smtp.exemplo.invalid", usuario: "brain@exemplo.invalid", senha: "senha-ficticia", porta: 465, de: "brain@exemplo.invalid" });
});

test("message does not let subject open new header and carries body in base64", () => {
  const m = montarMensagem(configDoAlerta(AMBIENTE), { assunto: "gateway caiu\r\nBcc: outro@exemplo.invalid", texto: ".\r\nQUIT\r\nação", agora: 0 });
  const [cabecalho, corpo] = m.split("\r\n\r\n");
  assert.doesNotMatch(cabecalho, /^Bcc:/m);
  assert.equal(Buffer.from(corpo.replace(/\r\n/g, ""), "base64").toString("utf8"), ".\r\nQUIT\r\nação");
  for (const linha of m.split("\r\n")) assert.ok(linha.length <= 78, linha);
});

test("whole SMTP conversation: authenticates and delivers", async () => {
  const s = await servidorFalso();
  const cfg = configDoAlerta(AMBIENTE);
  await enviarEmail(cfg, { assunto: "teste", texto: "linha um" }, { conectar: () => connect(s.porta, "127.0.0.1") });
  s.fechar();
  assert.ok(s.recebido.includes("AUTH LOGIN"));
  assert.ok(s.recebido.includes(Buffer.from("senha-ficticia").toString("base64")));
  assert.ok(s.recebido.includes("MAIL FROM:<brain@exemplo.invalid>"));
  assert.ok(s.recebido.includes("RCPT TO:<gustavo@exemplo.invalid>"));
  assert.ok(s.recebido.includes("To: gustavo@exemplo.invalid"));
  assert.ok(s.recebido.includes(Buffer.from("linha um").toString("base64")));
  assert.ok(s.recebido.includes("."));
});

test("refused password becomes error with step and code, without password or server answer", async () => {
  const s = await servidorFalso({ recusar: "senha" });
  await assert.rejects(
    enviarEmail(configDoAlerta(AMBIENTE), { assunto: "teste", texto: "x" }, { conectar: () => connect(s.porta, "127.0.0.1") }),
    (err) => err.message === "smtp senha: servidor respondeu 535",
  );
  s.fechar();
  assert.ok(!s.recebido.some((l) => l.startsWith("MAIL FROM")));
});

test("server down becomes error, does not hang", async () => {
  const s = await servidorFalso();
  s.fechar();
  await assert.rejects(enviarEmail(configDoAlerta(AMBIENTE), { assunto: "t", texto: "x" }, { conectar: () => connect(s.porta, "127.0.0.1") }), /^Error: smtp conexão: /);
});

test("alertar sends once per key per day and sends again next day", async () => {
  const r = raiz();
  const enviados = [];
  const enviar = async (m) => enviados.push(m);
  const agora = Date.parse("2026-10-10T15:00:00Z");
  const pedido = { chave: "vigia:gateway", assunto: "gateway não respondeu", linhas: ["gateway não respondeu"], enviar };
  assert.equal(await alertar(r, { ...pedido, agora }), "enviado");
  assert.equal(await alertar(r, { ...pedido, agora: agora + 60_000 }), "repetido");
  assert.equal(await alertar(r, { ...pedido, chave: "vigia:timer", agora }), "enviado");
  assert.equal(await alertar(r, { ...pedido, agora: agora + DIA }), "enviado");
  assert.equal(enviados.length, 3);
  assert.equal(enviados[0].assunto, "[brain] gateway não respondeu");
});

test("without config sends nothing and tells caller", async () => {
  assert.equal(await alertar(raiz(), { chave: "x", assunto: "a", linhas: ["a"], ambiente: {} }), "sem-canal");
});

test("failing send does not mark key: next round retries", async () => {
  const r = raiz();
  const pedido = { chave: "x", assunto: "a", linhas: ["a"], agora: Date.parse("2026-10-10T15:00:00Z") };
  const erro = console.error;
  console.error = () => {};
  try {
    assert.equal(await alertar(r, { ...pedido, enviar: async () => { throw new Error("smtp conexão: ECONNREFUSED"); } }), "falhou");
  } finally {
    console.error = erro;
  }
  assert.equal(await alertar(r, { ...pedido, enviar: async () => {} }), "enviado");
});

test("secret-looking line does not go to email", async () => {
  const enviados = [];
  await alertar(raiz(), { chave: "x", assunto: "passo falhou", linhas: ["sync: token=abc123def456ghi789"], enviar: async (m) => enviados.push(m) });
  assert.doesNotMatch(enviados[0].texto, /abc123/);
});

// Root with owner on Telegram: group and topics in config/pessoas.json.
function raizComTelegram(topicos = { rotinas: 11, alertas: 22 }) {
  const r = raiz();
  mkdirSync(join(r, "config"));
  writeFileSync(join(r, "config", "pessoas.json"), JSON.stringify({ gustavo: { dono: true, telegram: { id: 7, grupo: -100, topicos } } }));
  return r;
}
const TELEGRAM = { TELEGRAM_BOT_TOKEN: "123:ficticio" };

test("with Telegram alert goes to alertas topic, with [brain] text", async () => {
  const chamadas = [];
  const buscar = async (url, init) => {
    chamadas.push(JSON.parse(init.body));
    return { ok: true, json: async () => ({ result: { message_id: 1 } }) };
  };
  const r = await alertar(raizComTelegram(), { chave: "k", assunto: "gateway caiu", linhas: ["a", "b"], ambiente: { ...TELEGRAM, ...AMBIENTE }, buscar });
  assert.equal(r, "enviado");
  assert.equal(chamadas.length, 1);
  assert.equal(chamadas[0].chat_id, -100);
  assert.equal(chamadas[0].message_thread_id, 22);
  assert.equal(chamadas[0].text, "[brain] gateway caiu\na\nb");
});

test("Telegram refusing (429) returns falhou, does not fall to email and does not mark key", async () => {
  const r = raizComTelegram();
  const pedido = { chave: "k", assunto: "a", linhas: ["b"], ambiente: { ...TELEGRAM, ...AMBIENTE } };
  const recusa = async () => ({ ok: false, status: 429, json: async () => ({ description: "Too Many Requests" }) });
  const erro = console.error;
  console.error = () => {};
  try {
    assert.equal(await alertar(r, { ...pedido, buscar: recusa }), "falhou");
  } finally {
    console.error = erro;
  }
  const ok = async () => ({ ok: true, json: async () => ({ result: { message_id: 1 } }) });
  assert.equal(await alertar(r, { ...pedido, buscar: ok }), "enviado");
});

test("Telegram without alertas topic does not serve: without email, sem-canal; with email, channel is email", () => {
  const r = raizComTelegram({ rotinas: 11 });
  assert.equal(canalDoAlerta(r, TELEGRAM), null);
  assert.equal(canalDoAlerta(r, { ...TELEGRAM, ...AMBIENTE }).tipo, "email");
  assert.equal(canalDoAlerta(raizComTelegram(), { ...TELEGRAM, ...AMBIENTE }).tipo, "telegram");
});

test("without Telegram and email: sem-canal", async () => {
  assert.equal(await alertar(raizComTelegram(), { chave: "k", assunto: "a", linhas: ["b"], ambiente: {} }), "sem-canal");
});

test("sent alertar also becomes bell notice; repeated and failure no", async () => {
  const r = raiz();
  const agora = Date.parse("2026-10-10T15:00:00Z");
  const pedido = { chave: "vigia:gateway", assunto: "gateway não respondeu", linhas: ["gateway não respondeu"], enviar: async () => {} };
  await alertar(r, { ...pedido, agora });
  await alertar(r, { ...pedido, agora: agora + 60_000 });
  await alertar(r, { ...pedido, chave: "outra", agora, enviar: async () => { throw new Error("canal fora"); } });
  const { avisos } = lerAvisos(r);
  assert.equal(avisos.length, 1);
  assert.equal(avisos[0].tipo, "alerta");
});
