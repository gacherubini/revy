#!/usr/bin/env node
// The alert that reaches the owner. Callers are the timer (run alert) and the watchdog
// (gateway or timer stopped, daily summary).
//
// Channel: the "Alertas" topic of the Telegram group (TELEGRAM_BOT_TOKEN in .env and a group with the
// `alertas` topic in config/pessoas.json); without that, email over SMTP, with no dependency. Without either
// nothing is sent and the caller finds out ("sem-canal"). A failing Telegram does not fall back to
// email on the same call: returns "falhou" and the next run tries again.
//
// Email config from the environment (.env, outside git):
//   ALERTA_PARA           who receives
//   ALERTA_SMTP_HOST      server, with direct TLS (port 465; STARTTLS on 587 is not supported)
//   ALERTA_SMTP_USUARIO   login; on Gmail, the address
//   ALERTA_SMTP_SENHA     password; on Gmail, an app password
//   ALERTA_SMTP_PORTA     optional, default 465
//   ALERTA_DE             optional, default the user
//
// Usage:
//   node --env-file=.env ops/operations/alert.mjs teste     sends a test alert through the active channel
import { idiomaDoDono } from "../common/text.mjs";
import { alertaNoIdioma } from "./alert-language.mjs";
import { existsSync, readFileSync } from "node:fs";
import { hostname } from "node:os";
import { join, resolve } from "node:path";
import { connect as conectarTls } from "node:tls";
import { pathToFileURL } from "node:url";
import { pastaDeEstado } from "../approval/crons.mjs";
import { gravarAtomico } from "../common/util.mjs";
import { diaDe, limparFrase } from "../common/errors.mjs";
import { configDoTelegram, enviarTelegram } from "../channel/telegram.mjs";
import { lerPessoas } from "../people/person.mjs";
import { registrarAviso } from "./notices.mjs";
import { raizDoWorkspace } from "../common/roots.mjs";

const ENDERECO = /^[^\s<>@]+@[^\s<>@]+$/;
const TEMPO_MS = 20_000;

export function configDoAlerta(ambiente = process.env) {
  const v = (nome) => ambiente[nome]?.trim() || undefined;
  const cfg = { para: v("ALERTA_PARA"), host: v("ALERTA_SMTP_HOST"), usuario: v("ALERTA_SMTP_USUARIO"), senha: v("ALERTA_SMTP_SENHA") };
  if (!cfg.para || !cfg.host || !cfg.usuario || !cfg.senha) return null;
  cfg.porta = Number(v("ALERTA_SMTP_PORTA") ?? 465);
  cfg.de = v("ALERTA_DE") ?? cfg.usuario;
  if (!ENDERECO.test(cfg.para) || !ENDERECO.test(cfg.de) || !Number.isInteger(cfg.porta) || /\s/.test(cfg.host)) return null;
  return cfg;
}

const b64 = (texto) => Buffer.from(texto, "utf8").toString("base64");

// Subject in encoded words of up to 45 bytes: fits RFC 2047's limit of 75 with accents.
function codificarAssunto(assunto) {
  const partes = [];
  let atual = "";
  for (const letra of assunto) {
    if (Buffer.byteLength(atual + letra) > 45) {
      partes.push(atual);
      atual = "";
    }
    atual += letra;
  }
  partes.push(atual);
  return partes.map((p) => `=?UTF-8?B?${b64(p)}?=`).join("\r\n ");
}

export function montarMensagem(cfg, { assunto, texto, agora = Date.now() }) {
  const umaLinha = String(assunto).replace(/[\r\n]+/g, " ").trim().slice(0, 120);
  return [
    `From: ${cfg.de}`,
    `To: ${cfg.para}`,
    `Subject: ${codificarAssunto(umaLinha)}`,
    `Date: ${new Date(agora).toUTCString().replace("GMT", "+0000")}`,
    `Message-ID: <${agora}.${Math.random().toString(36).slice(2)}@brain>`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: base64",
    "",
    // Body in base64: no line starts with a dot and nothing of the text becomes a command.
    ...(b64(String(texto)).match(/.{1,76}/g) ?? [""]),
  ].join("\r\n");
}

// A whole SMTP conversation. The error carries only the step and the server code, never the password or the response.
export async function enviarEmail(cfg, mensagem, { conectar = (c) => conectarTls({ host: c.host, port: c.porta, servername: c.host }) } = {}) {
  const socket = conectar(cfg);
  socket.setEncoding("utf8");
  socket.setTimeout(TEMPO_MS, () => socket.destroy(new Error("tempo esgotado")));
  let buffer = "";
  const respostas = [];
  let falhou = null;
  let espera = null;
  const entregar = () => {
    if (!espera || !(respostas.length || falhou)) return;
    const { ok, falha } = espera;
    espera = null;
    if (respostas.length) ok(respostas.shift());
    else falha(falhou);
  };
  socket.on("data", (pedaco) => {
    buffer += pedaco;
    for (;;) {
      // Multi-line response: repeated "250-..." and the last one with a space after the code.
      const m = /^(?:\d{3}-[^\n]*\n)*\d{3}(?: [^\n]*)?\r?\n/.exec(buffer);
      if (!m) break;
      buffer = buffer.slice(m[0].length);
      respostas.push(m[0]);
    }
    entregar();
  });
  const parar = (err) => {
    falhou ??= new Error(err?.code ?? err?.message ?? "conexão fechada");
    entregar();
  };
  socket.on("error", parar);
  socket.on("close", () => parar());

  const esperar = async (passo, codigo) => {
    let r;
    try {
      r = await new Promise((ok, falha) => {
        espera = { ok, falha };
        entregar();
      });
    } catch (err) {
      throw new Error(`smtp ${passo}: ${err.message}`);
    }
    if (!r.startsWith(codigo)) throw new Error(`smtp ${passo}: servidor respondeu ${r.slice(0, 3)}`);
  };
  const mandar = (passo, linha, codigo) => {
    socket.write(linha + "\r\n");
    return esperar(passo, codigo);
  };
  try {
    await esperar("conexão", "220");
    await mandar("ehlo", `EHLO ${hostname().replace(/[^A-Za-z0-9.-]/g, "") || "localhost"}`, "250");
    await mandar("auth", "AUTH LOGIN", "334");
    await mandar("usuário", b64(cfg.usuario), "334");
    await mandar("senha", b64(cfg.senha), "235");
    await mandar("remetente", `MAIL FROM:<${cfg.de}>`, "250");
    await mandar("destinatário", `RCPT TO:<${cfg.para}>`, "25");
    await mandar("data", "DATA", "354");
    await mandar("corpo", montarMensagem(cfg, mensagem) + "\r\n.", "250");
    socket.end("QUIT\r\n");
  } catch (err) {
    socket.destroy();
    throw err;
  }
}

const arquivoDeEstado = (raiz) => join(pastaDeEstado(raiz), "brain-alertas-estado.json");

// Active channel: Telegram (needs a group with the alertas topic), otherwise email, otherwise null.
export function canalDoAlerta(raiz, ambiente = process.env) {
  let pessoas = {};
  try {
    pessoas = lerPessoas(raiz);
  } catch {
    // unreadable pessoas.json: no Telegram, falls back to email
  }
  const telegram = configDoTelegram(ambiente, pessoas);
  if (telegram && telegram.grupo != null && telegram.topicos?.alertas != null) return { tipo: "telegram", cfg: telegram };
  const email = configDoAlerta(ambiente);
  return email ? { tipo: "email", cfg: email } : null;
}

const enviarPeloCanal = (canal, mensagem, buscar) =>
  canal.tipo === "telegram"
    ? enviarTelegram(canal.cfg, { para: "alertas", texto: `${mensagem.assunto}\n${mensagem.texto}`.trimEnd() }, { buscar })
    : enviarEmail(canal.cfg, mensagem);

// Sends at most one alert per key per day (São Paulo day). Returns "enviado",
// "repetido", "sem-canal" or "falhou"; never throws. Only marks the key when sending worked,
// so the next run tries again. The text goes through the same filter as the error log.
// `enviar` (test) swaps the channel; `buscar` swaps Telegram's fetch.
export async function alertar(raiz, { chave, assunto: assuntoPt, linhas: linhasPt, agora = Date.now(), ambiente = process.env, enviar, buscar }) {
  try {
    const canal = enviar ? {} : canalDoAlerta(raiz, ambiente);
    if (!canal) return "sem-canal";
    const hoje = diaDe(agora);
    const arquivo = arquivoDeEstado(raiz);
    let enviados = {};
    try {
      if (existsSync(arquivo)) enviados = JSON.parse(readFileSync(arquivo, "utf8"));
    } catch {
      // truncated: counts as empty, at worst one repeated alert
    }
    if (enviados[chave] === hoje) return "repetido";
    const idioma = idiomaDoDono(), assunto = alertaNoIdioma(idioma, assuntoPt), linhas = linhasPt.map((l) => alertaNoIdioma(idioma, l));
    const mensagem = { assunto: `[brain] ${limparFrase(assunto)}`, texto: linhas.map(limparFrase).join("\n") + "\n", agora };
    await (enviar ?? ((m) => enviarPeloCanal(canal, m, buscar)))(mensagem);
    // Only today's keys stay: the file does not grow.
    const deHoje = Object.fromEntries(Object.entries(enviados).filter(([, dia]) => dia === hoje));
    gravarAtomico(arquivo, JSON.stringify({ ...deHoje, [chave]: hoje }));
    registrarAviso(raiz, { tipo: "alerta", titulo: limparFrase(assunto), texto: linhas.map(limparFrase).join(String.fromCharCode(10)), agora });
    return "enviado";
  } catch (err) {
    console.error(`ALERTA erro: alerta não saiu: ${limparFrase(err.message)}`);
    return "falhou";
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (process.argv[2] !== "teste") {
    console.error("uso: node --env-file=.env ops/operations/alert.mjs teste");
    process.exit(1);
  }
  const raiz = raizDoWorkspace();
  const canal = canalDoAlerta(raiz);
  if (!canal) {
    console.error("alerta não configurado: TELEGRAM_BOT_TOKEN com grupo e tópico alertas em config/pessoas.json, ou ALERTA_PARA, ALERTA_SMTP_HOST, ALERTA_SMTP_USUARIO e ALERTA_SMTP_SENHA no .env");
    process.exit(2);
  }
  try {
    await enviarPeloCanal(canal, { assunto: "[brain] teste de alerta", texto: `Teste enviado de ${raiz}.\nSe chegou, o alerta do brain está ligado.\n` });
    console.log(`enviado (${canal.tipo})`);
  } catch (err) {
    console.error(err.message);
    process.exit(2);
  }
}
