#!/usr/bin/env node
// The personal WhatsApp service: holds each person's session and is the only one that sends. Starts when someone connects through the
// dashboard and exits on its own when nobody is connected or connecting. Listens only on 127.0.0.1, free port, with a new
// token on every start (servico.json, 0600, in the service folder). Callers are the dashboard and MCP (common.mjs, chamarServico).
//
// The response and process output never carry conversation text, name or number: only the route and a fixed reason.
// Transcribing an audio downloads only that one, when the agent asks, in memory, and sends it to Groq (transcription.mjs). The
// media address and key, the Groq key and what was said never go to the log or the error sentence.
//
// Usage: node ops/connections/personal-whatsapp/service.mjs   (systemd, launchd or the Windows task run this)
import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { agenteDaEntrada, pessoaDaEntrada } from "../../agent/agents.mjs";
import { bancoPreguicoso } from "../../common/database.mjs";
import { moduloLigado } from "../../common/client.mjs";
import { registrarErro } from "../../common/errors.mjs";
import { raizDoWorkspace } from "../../common/roots.mjs";
import { erro } from "../../common/util.mjs";
import { lerPessoas } from "../../people/person.mjs";
import { conexoesDaEntrada, lerConexoes } from "../entry-connections.mjs";
import { apagarSessao, chamarServico, criarPastaPrivada, gravarPrivado, gravarSituacao, lerServico, lerSituacoes, MODULO, donoDoWhatsapp, pastaDaSessao, pastaDoServico, pessoaValida, temSessao } from "./common.mjs";
import { autorizarEnvio, marcarEnviada } from "./send.mjs";
import { guardaDe } from "./guard.mjs";
import { criarSessao } from "./session.mjs";
import { chaveDoGroq, comPrazo, SEM_CHAVE, transcreverAudio } from "./transcription.mjs";

const OCIOSO_MS = 30_000, MAX_CORPO = 64 * 1024, PRAZO_DO_ENVIO_MS = 30_000;
// 15 s download + 35 s transcription stay below the 55 s the MCP waits (the gateway cuts the tool at 60 s).
const PRAZO_DO_DOWNLOAD_MS = 15_000, MAX_SEGUNDOS = 300, MAX_BYTES = 5 * 1024 * 1024;
const GRANDE = "Esse áudio é grande demais para transcrever (até 5 minutos e 5 MB). Peça à pessoa para ouvir no celular.";
const VIVAS = new Set(["conectando", "qr", "ligada", "esperando"]);
const AVISOS = {
  deslogada: "WhatsApp pessoal: o aparelho foi desconectado no celular. Reconecte em Conexões.",
  recusada: "WhatsApp pessoal: o WhatsApp recusou a conexão deste número. Veja em Conexões.",
  substituida: "WhatsApp pessoal: a mesma sessão abriu em outro lugar e esta parou. Veja em Conexões.",
};
const SEM_CONFIRMACAO = "O WhatsApp não confirmou o envio. Não mande de novo antes de a pessoa conferir no celular se a mensagem saiu.";

// `baixar(midia, { signal })` returns the audio pieces (async iterable); `buscar` is Groq's fetch.
export function criarServico({ raiz, pasta, abrirBanco, abrirSocket, baixar, buscar = fetch, ambiente = process.env, agora = Date.now, ociosoMs = OCIOSO_MS, prazoMs = PRAZO_DO_ENVIO_MS,
  prazoBaixarMs = PRAZO_DO_DOWNLOAD_MS, prazoGroqMs, agendar, dizer = () => {}, aoEncerrar = () => {} }) {
  const token = randomBytes(32).toString("hex"), sessoes = new Map(), esperandoBanco = new Set();
  let servidor = null, paradoDesde = null, relogio = null;

  const ehDono = (p) => { try { return donoDoWhatsapp(lerPessoas(raiz), p); } catch { return false; } };
  const podeUsar = (entrada) => { try { return conexoesDaEntrada({ ...lerConexoes(raiz), p: pessoaDaEntrada(entrada), a: agenteDaEntrada(entrada) }).whatsapp === true; } catch { return false; } };
  const exigirDono = (p) => { if (!pessoaValida(p) || !ehDono(p)) throw erro(403, "Só o dono conecta o WhatsApp dele."); };
  const exigirModulo = () => { if (!moduloLigado(MODULO, raiz)) throw erro(403, "A conexão com o WhatsApp está desligada nesta instalação."); };

  // What the screen and config read with the service stopped. A network drop does not change the status: the agent keeps the account.
  function anotar({ pessoa, estado, numero }) {
    const antes = lerSituacoes(raiz)[pessoa];
    if (estado === "ligada") {
      const final = numero.slice(-4);
      gravarSituacao(raiz, pessoa, { final, desde: antes?.situacao === "ligada" && antes.final === final ? antes.desde : agora(), situacao: "ligada" });
    } else if (AVISOS[estado] && antes && antes.situacao !== estado) {
      gravarSituacao(raiz, pessoa, { ...antes, situacao: estado });
      registrarErro(raiz, { pessoa, origem: "mcps", tipo: "whatsapp-pessoal", frase: AVISOS[estado], agora: agora(), unico: true });
    } else if (estado === "parada") gravarSituacao(raiz, pessoa, null);
  }

  async function sessaoDe(pessoa) {
    if (!sessoes.has(pessoa)) {
      const banco = await abrirBanco();
      sessoes.set(pessoa, sessoes.get(pessoa) ?? criarSessao({
        pessoa, guarda: guardaDe(banco, pessoa, { agora }), agora, agendar,
        abrirSocket: () => abrirSocket(pastaDaSessao(pasta, pessoa)),
        apagarSessao: async () => apagarSessao(pasta, pessoa),
        aoMudar: anotar,
        aoFalhar: (onde) => dizer(`falha: ${onde}`),
      }));
    }
    return sessoes.get(pessoa);
  }

  // The whole audio in memory, counting bytes: past the cap, stops midway. An inner error (which may quote the media
  // address) becomes a fixed sentence.
  const baixarAudio = (midia) => comPrazo(prazoBaixarMs, erro(504, "O download do áudio demorou demais. Tente de novo daqui a pouco."), async (signal) => {
    const partes = [], teto = erro(413, GRANDE);
    let total = 0;
    try {
      for await (const p of await baixar(midia, { signal })) {
        total += p.length;
        if (total > MAX_BYTES) throw teto;
        partes.push(p);
      }
    } catch (e) { throw e === teto ? e : erro(502, "Não consegui baixar esse áudio. Ele pode ter expirado; peça à pessoa para ouvir no celular."); }
    return Buffer.concat(partes);
  });

  const publico = (pessoa) => {
    const s = sessoes.get(pessoa)?.estado();
    return { estado: s?.estado ?? "parada", qr: s?.qr ?? null, final: s?.numero ? s.numero.slice(-4) : null };
  };

  const rotas = {
    "/estado": async ({ pessoa }) => { exigirDono(pessoa); return publico(pessoa); },
    "/conectar": async ({ pessoa }) => {
      exigirModulo(); exigirDono(pessoa);
      const s = await sessaoDe(pessoa);
      if (VIVAS.has(s.estado().estado)) return publico(pessoa);
      // A session that opened elsewhere is still valid: comes back without QR.
      if (lerSituacoes(raiz)[pessoa]?.situacao === "substituida" && temSessao(pasta, pessoa)) await s.ligar();
      else await s.parear();
      return publico(pessoa);
    },
    "/desconectar": async ({ pessoa }) => {
      exigirDono(pessoa);
      const r = await (await sessaoDe(pessoa)).desconectar();
      sessoes.delete(pessoa);
      return r;
    },
    "/enviar": async ({ pessoa, conversa, texto }) => {
      exigirModulo(); exigirDono(pessoa);
      const s = sessoes.get(pessoa);
      if (s?.estado().estado !== "ligada") throw erro(503, "O WhatsApp está sem conexão agora. Não mandei.");
      const banco = await abrirBanco();
      const pedido = await autorizarEnvio({ banco, pessoa, conversa, texto, podeUsar }, agora());
      // The number of the yes is this session's: a session swapped midway does not send through the new account.
      if (pedido.conta !== s.estado().numero) throw erro(409, "O WhatsApp conectado mudou. Não mandei.");
      let relogioDoEnvio;
      try {
        await Promise.race([
          s.enviar({ conversa: pedido.conversa.id, texto: pedido.texto, temporaria: pedido.conversa.temporaria }),
          new Promise((_, nao) => { relogioDoEnvio = setTimeout(() => nao(new Error("prazo")), prazoMs); }),
        ]);
      } catch { throw erro(504, SEM_CONFIRMACAO); } finally { clearTimeout(relogioDoEnvio); }
      await marcarEnviada(banco, pedido.aprovacao).catch(() => {});
      return { enviada: true };
    },
    // Only downloads the media: no read mark, receipt or presence on the phone.
    "/transcrever": async ({ pessoa, conversa, id }) => {
      exigirModulo(); exigirDono(pessoa);
      if (sessoes.get(pessoa)?.estado().estado !== "ligada") throw erro(503, "O WhatsApp está sem conexão agora. Tente de novo daqui a pouco.");
      if (typeof conversa !== "string" || typeof id !== "string" || !id || id.length > 200) throw erro(400, "Pedido inválido.");
      const guarda = guardaDe(await abrirBanco(), pessoa, { agora });
      const m = await guarda.lerAudio(conversa, id);
      if (!m) throw erro(404, "Não achei essa mensagem nesta conversa. Confira o id em ler_conversa.");
      if (m.tipo !== "áudio") throw erro(400, "Essa mensagem não é um áudio.");
      if (m.texto) return { texto: m.texto, cache: true };
      if (!m.midia) throw erro(410, "Esse áudio chegou antes de a transcrição existir e não dá para baixá-lo por aqui. Peça à pessoa para ouvir no celular.");
      if (!(m.midia.segundos <= MAX_SEGUNDOS) || !(m.midia.bytes <= MAX_BYTES)) throw erro(413, GRANDE);
      if (!chaveDoGroq(ambiente)) throw erro(503, SEM_CHAVE);
      const texto = await transcreverAudio(await baixarAudio(m.midia), m.midia.mimetype, { ambiente, buscar, prazoMs: prazoGroqMs });
      await guarda.gravarTranscricao(conversa, id, texto);
      return { texto, cache: false };
    },
  };

  const digest = (v) => { const b = Buffer.alloc(80); b.write(String(v ?? "")); return b; };
  const autorizado = (req) => { const v = String(req.headers.authorization ?? ""); return v.length === 71 && timingSafeEqual(digest(v), digest(`Bearer ${token}`)); };
  async function corpo(req) {
    const partes = []; let total = 0;
    for await (const p of req) { total += p.length; if (total > MAX_CORPO) throw erro(413, "Pedido grande demais."); partes.push(p); }
    let dado;
    try { dado = JSON.parse(Buffer.concat(partes).toString("utf8")); } catch { throw erro(400, "Pedido inválido."); }
    if (!dado || typeof dado !== "object" || Array.isArray(dado)) throw erro(400, "Pedido inválido.");
    return dado;
  }
  async function atender(req, res) {
    const responder = (status, dado) => { res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }); res.end(JSON.stringify(dado)); };
    const rota = req.url;
    try {
      if (!autorizado(req)) return responder(401, { erro: "Sem acesso." });
      if (req.method !== "POST" || !Object.hasOwn(rotas, rota)) return responder(404, { erro: "Não existe." });
      responder(200, await rotas[rota](await corpo(req)));
    } catch (e) {
      const status = Number.isInteger(e?.status) ? e.status : 500;
      dizer(`${Object.hasOwn(rotas, rota) ? rota : "rota"}: ${status}`);
      if (!res.headersSent) responder(status, { erro: Number.isInteger(e?.status) ? e.message : "Não deu certo. Tente de novo." });
    }
  }

  function conferirOcio() {
    const viva = [...sessoes.values()].some((s) => VIVAS.has(s.estado().estado));
    if (viva) { paradoDesde = null; return; }
    paradoDesde ??= agora();
    if (agora() - paradoDesde >= ociosoMs) encerrar();
  }

  async function iniciar() {
    criarPastaPrivada(pasta);
    servidor = createServer((req, res) => { atender(req, res); });
    await new Promise((ok, nao) => { servidor.once("error", nao); servidor.listen(0, "127.0.0.1", ok); });
    gravarPrivado(join(pasta, "servico.json"), JSON.stringify({ porta: servidor.address().port, token, pid: process.pid }));
    for (const pessoa of Object.keys(lerSituacoes(raiz))) {
      if (!moduloLigado(MODULO, raiz) || !ehDono(pessoa) || lerSituacoes(raiz)[pessoa].situacao !== "ligada") continue;
      // Database still starting (the machine just turned on): tries again until it answers.
      const ligar = () => sessaoDe(pessoa).then((s) => (temSessao(pasta, pessoa) ? s.ligar() : anotar({ pessoa, estado: "deslogada" })))
        .then(() => esperandoBanco.delete(pessoa), () => { dizer("falha: banco"); if (servidor) setTimeout(ligar, 10_000).unref(); });
      esperandoBanco.add(pessoa);
      ligar();
    }
    relogio = setInterval(() => { if (!esperandoBanco.size) conferirOcio(); }, Math.min(ociosoMs, 10_000));
    return servidor.address().port;
  }

  async function encerrar() {
    if (!servidor) return;
    const s = servidor;
    servidor = null;
    clearInterval(relogio);
    for (const sessao of sessoes.values()) sessao.fechar();
    await Promise.race([Promise.all([...sessoes.values()].map((x) => x.assentar())), new Promise((ok) => setTimeout(ok, 5000).unref())]);
    if (lerServico(pasta)?.token === token) rmSync(join(pasta, "servico.json"), { force: true });
    s.closeAllConnections?.();
    await new Promise((ok) => s.close(ok));
    aoEncerrar();
  }

  return { iniciar, encerrar, conferirOcio, sessaoDe };
}

async function principal() {
  const dizer = (t) => process.stdout.write(`whatsapp-pessoal: ${t}\n`);
  // A library writing to the console could take conversation content to the system log.
  for (const m of ["log", "info", "warn", "error", "debug", "trace", "dir"]) console[m] = () => {};
  // Everything this process creates belongs only to the system user (session credentials included).
  process.umask(0o077);
  const raiz = raizDoWorkspace(), pasta = pastaDoServico(raiz);
  if (!moduloLigado(MODULO, raiz)) { dizer("módulo desligado"); return; }
  // One is already up: two with the same session take each other down. 403 is also an answer from a live service.
  if (lerServico(pasta)) {
    const vivo = await chamarServico(pasta, "/estado", { pessoa: "" }, { prazoMs: 3000 }).then(() => true, (e) => e.status === 403);
    if (vivo) { dizer("já está de pé"); return; }
  }
  const { abrirSocketDeVerdade, baixarAudioDeVerdade } = await import("./baileys.mjs");
  const servico = criarServico({ raiz, pasta, abrirBanco: bancoPreguicoso({ raiz }), abrirSocket: abrirSocketDeVerdade, baixar: baixarAudioDeVerdade, dizer, aoEncerrar: () => process.exit(0) });
  process.on("unhandledRejection", () => dizer("falha: interna"));
  process.on("uncaughtException", () => { dizer("parou: erro interno"); process.exit(1); });
  for (const sinal of ["SIGTERM", "SIGINT"]) process.on(sinal, () => { servico.encerrar(); });
  await servico.iniciar();
  dizer("de pé");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await principal();
