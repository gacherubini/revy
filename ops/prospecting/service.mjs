#!/usr/bin/env node
// The prospecting service: one WhatsApp session per connected agent, the arrival of lead messages, the send queue
// dispatch and the clocks. Starts when someone connects through the dashboard and exits by itself when there is no live session. Listens only on
// 127.0.0.1, free port, with a new token on each start (servico.json, 0600). Callers are the dashboard and the timer
// (service-common.mjs, chamarServico). Model: ops/connections/personal-whatsapp/service.mjs.
//
// The response and process output never carry message text, name or phone: only the route and a fixed reason.
//
// Usage: node ops/prospecting/service.mjs   (systemd, launchd or the Windows task run this)
import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { rmSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { lerAgentes } from "../agent/agents.mjs";
import { bancoPreguicoso } from "../common/database.mjs";
import { lerCliente, moduloLigado } from "../common/client.mjs";
import { raizDoWorkspace } from "../common/roots.mjs";
import { erro } from "../common/util.mjs";
import { criarSessao } from "../connections/personal-whatsapp/session.mjs";
import { donoDe as donoDaInstalacao, lerPessoas } from "../people/person.mjs";
import { avisar, avisarDoAgente, textoDoAviso } from "./notices.mjs";
import { criarChegada, nomeSeguro } from "./arrival.mjs";
import { pastaDaProspeccao } from "./config.mjs";
import { criarDespacho } from "./dispatch.mjs";
import { lerLead } from "./leads.mjs";
import { lerListas } from "./niches.mjs";
import { criarPrints } from "./screenshots.mjs";
import { criarRespostas } from "./replies.mjs";
import { dataLocal, horasUteis } from "./rules.mjs";
import { agenteValido, apagarSessao, chamarServico, criarPastaPrivada, gravarPrivado, gravarSituacao, lerServico, lerSituacoes, MODULO, pastaDaSessao, pastaDoServico, temSessao } from "./service-common.mjs";
import { guardaDaProspeccao } from "./whatsapp/guard.mjs";

const OCIOSO_MS = 30_000, MAX_CORPO = 64 * 1024, TIQUE_MS = 15_000, MINUTO_MS = 60_000;
const HORAS_REAVISO = 2;
const VIVAS = new Set(["conectando", "qr", "ligada", "esperando"]);
const CAIDAS = new Set(["deslogada", "recusada", "substituida"]);

export function criarServico({
  raiz, casa = homedir(), pasta = pastaDoServico(raiz, { casa }), abrirBanco, abrirSocket, agora = Date.now, ociosoMs = OCIOSO_MS,
  tiqueMs = TIQUE_MS, minutoMs = MINUTO_MS, silencioMs, esperaAckMs, liberado, agendar, gerarPrint, base = "", dizer = () => {}, aoEncerrar = () => {},
  telegram = (aviso) => avisarDoAgente({ raiz, ...aviso }),
  donoDe = () => donoDaInstalacao(lerPessoas(raiz)),
}) {
  const token = randomBytes(32).toString("hex"), sessoes = new Map(), guardas = new Map(), ocupados = new Set(), reconferir = new Set(), esperandoBanco = new Set();
  let servidor = null, paradoDesde = null, relogios = [], nucleoPronto = null, nucleoPromessa = null, emCurso = 0;

  const exigirAgente = (agente) => {
    if (!moduloLigado(MODULO, raiz)) throw erro(403, "A prospecção está desligada nesta instalação.");
    let bloco = null;
    try { if (agenteValido(agente)) bloco = lerAgentes(raiz)[agente]?.prospeccao ?? null; } catch { /* broken file: nobody passes */ }
    if (!bloco) throw erro(403, "Esse agente não faz prospecção.");
  };
  const agentesDeProspeccao = () => { try { return Object.entries(lerAgentes(raiz)).filter(([, a]) => a?.prospeccao).map(([id]) => id); } catch { return []; } };
  const link = (agente, lead) => `${base}/prospeccao?agente=${encodeURIComponent(agente)}${lead ? `&lead=${lead}` : ""}`;
  const pastaDePrints = (agente) => join(pastaDaProspeccao(lerCliente(raiz), casa, agente), "prints");

  // Database, arrival and dispatch are born together the first time someone needs them (and `recuperar` runs then, once).
  function nucleo() {
    nucleoPromessa ??= (async () => {
      const banco = await abrirBanco();
      let despacho = null, respostas = null;
      const chegada = criarChegada({
        banco, raiz, agora, base, telegram, donoDe, ocupados, reconferir, fase: "2b",
        acordar: (agente) => { despacho?.acordar(agente).catch(() => {}); },
        acordarRespostas: (agente) => { respostas?.acordar(agente); },
      });
      respostas = criarRespostas({ banco, raiz, agora, base, dizer, telegram, donoDe, ...(silencioMs === undefined ? {} : { silencioMs }), configDe: (agente) => lerAgentes(raiz)[agente]?.prospeccao });
      despacho = criarDespacho({
        despertar: (agente) => { respostas?.acordar(agente); },
        banco, raiz, base, telegram, donoDe, ocupados, reconferir, conferirDe: (a) => chegada.aoChegar(a), agora, pastaDePrints, sessaoDe: (agente) => sessoes.get(agente) ?? null, guardaDe: (agente) => guardas.get(agente) ?? null,
        ...(esperaAckMs === undefined ? {} : { esperaAckMs }), ...(liberado === undefined ? {} : { liberado }),
      });
      const prints = criarPrints({ banco, raiz, casa, agora, pastaDePrints, ...(gerarPrint ? { gerarPrint } : {}) });
      await despacho.recuperar();
      nucleoPronto = { banco, chegada, despacho, respostas, prints };
      return nucleoPronto;
    })().catch((e) => { nucleoPromessa = null; throw e; });
    return nucleoPromessa;
  }

  async function avisarDesconexao(agente) {
    const { banco } = await nucleo();
    const { novo } = await avisar(banco, { agente, tipo: "desconectado", agora: new Date(agora()) });
    const dono = novo ? donoDe(agente) : null;
    if (dono) await telegram({ agente, dono, texto: textoDoAviso("desconectado"), link: link(agente) });
  }

  // What the dashboard and timer read with the service stopped. A network drop does not change the situation: the agent stays connected.
  async function anotar({ pessoa: agente, estado, numero }) {
    try {
      const antes = lerSituacoes(pasta)[agente];
      if (estado === "ligada") {
        const final = numero.slice(-4);
        gravarSituacao(pasta, agente, { final, desde: antes?.situacao === "ligada" && antes.final === final ? antes.desde : agora(), situacao: "ligada" });
      } else if (CAIDAS.has(estado) && antes && antes.situacao !== estado) {
        gravarSituacao(pasta, agente, { ...antes, situacao: estado });
        await avisarDesconexao(agente);
      } else if (estado === "parada") gravarSituacao(pasta, agente, null);
    } catch { dizer("falha: situacao"); }
  }

  async function sessaoDe(agente) {
    if (!sessoes.has(agente)) {
      const { banco, chegada, despacho } = await nucleo();
      if (!sessoes.has(agente)) {
        const guarda = guardaDaProspeccao({
          banco, agente, agora,
          aoChegar: (a) => chegada.aoChegar({ agente, ...a }),
          aoMeu: (a) => chegada.aoMeu({ agente, ...a }),
        });
        guardas.set(agente, guarda);
        sessoes.set(agente, criarSessao({
          pessoa: agente, guarda, agora, agendar,
          abrirSocket: () => abrirSocket(pastaDaSessao(raiz, agente, { casa })),
          apagarSessao: async () => apagarSessao(raiz, agente, { casa }),
          aoMudar: anotar,
          aoAck: (a) => despacho.aoAck(a),
          aoFalhar: (onde) => dizer(`falha: ${onde}`),
        }));
      }
    }
    return sessoes.get(agente);
  }

  const publico = (agente) => {
    const s = sessoes.get(agente)?.estado();
    return { estado: s?.estado ?? "parada", qr: s?.qr ?? null, final: s?.numero ? s.numero.slice(-4) : null };
  };

  const rotas = {
    "/estado": async ({ agente }) => { exigirAgente(agente); return publico(agente); },
    "/conectar": async ({ agente }) => {
      exigirAgente(agente);
      const s = await sessaoDe(agente);
      if (VIVAS.has(s.estado().estado)) return publico(agente);
      // A session the dashboard already had as on (or that opened elsewhere) comes back without QR.
      if (["ligada", "substituida"].includes(lerSituacoes(pasta)[agente]?.situacao) && temSessao(raiz, agente, { casa })) await s.ligar();
      else await s.parear();
      return publico(agente);
    },
    "/desconectar": async ({ agente }) => {
      exigirAgente(agente);
      const r = await (await sessaoDe(agente)).desconectar();
      sessoes.delete(agente);
      guardas.delete(agente);
      return r;
    },
    // The dashboard notifies when the owner approves or queues something: the send goes now, without waiting for the clock.
    "/acordar": async ({ agente }) => {
      exigirAgente(agente);
      const { despacho, respostas } = await nucleo();
      despacho.acordar(agente).catch(() => {});
      respostas.acordar(agente);
      return { ok: true };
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
    // The caller wants the service: the idle clock restarts, and it does not exit mid-request.
    emCurso++;
    paradoDesde = null;
    try {
      if (!autorizado(req)) return responder(401, { erro: "Sem acesso." });
      if (req.method !== "POST" || !Object.hasOwn(rotas, rota)) return responder(404, { erro: "Não existe." });
      responder(200, await rotas[rota](await corpo(req)));
    } catch (e) {
      const status = Number.isInteger(e?.status) ? e.status : 500;
      dizer(`${Object.hasOwn(rotas, rota) ? rota : "rota"}: ${status}`);
      if (!res.headersSent) responder(status, { erro: Number.isInteger(e?.status) ? e.message : "Não deu certo. Tente de novo." });
    } finally {
      emCurso--;
    }
  }

  // ---------- clocks ----------
  // Module off with the service up: exits. The session situation stays, for the timer to start it again when the module returns.
  function desligadoPeloModulo() {
    if (moduloLigado(MODULO, raiz)) return false;
    encerrar();
    return true;
  }

  /** Every 15 s: a dispatch tick and a replies round step for each agent with a session on. */
  async function tique() {
    if (desligadoPeloModulo()) return;
    if (!nucleoPronto) return;
    const ligadas = [...sessoes].filter(([, s]) => s.estado().estado === "ligada").map(([agente]) => agente);
    await Promise.allSettled(ligadas.flatMap((agente) => [nucleoPronto.despacho.tique(agente), nucleoPronto.respostas.rodada(agente)]));
  }

  // D12: the previous day's rehearsal (SP time) expires, and its send stops waiting for the yes.
  async function vencerEnsaios(banco) {
    await banco.consultar(
      `with vencidas as (
         update prospeccao_pendencias set estado = 'recusada', decidida = now(), decidida_por = 'sistema'
         where tipo = 'envio' and estado = 'aberta' and (criada at time zone 'America/Sao_Paulo')::date < $1::date returning id)
       update prospeccao_envios set estado = 'recusado', motivo = 'o ensaio venceu'
       where estado = 'ensaio' and pendencia in (select id from vencidas)`, [dataLocal(new Date(agora()))]);
  }

  // The lead waiting for the owner: after they saw the notice, 2 business hours without resolving, notify again (once at a time).
  async function reavisar(banco, agente) {
    const { rows: esperando } = await banco.consultar(
      "select id from prospeccao_leads where agente = $1 and aguardando_dono is not null and jsonb_typeof(aguardando_dono) = 'object' and etapa <> 'perdido' and not assumida", [agente]);
    for (const { id } of esperando) {
      const { rows: [ultimo] } = await banco.consultar("select visto from prospeccao_avisos where lead = $1 and tipo = 'esperando' order by id desc limit 1", [id]);
      if (!ultimo?.visto || horasUteis(ultimo.visto, new Date(agora())) < HORAS_REAVISO) continue;
      const { novo } = await avisar(banco, { agente, lead: Number(id), tipo: "esperando", agora: new Date(agora()) });
      const dono = novo ? donoDe(agente) : null;
      if (!dono) continue;
      const lead = await lerLead(banco, Number(id));
      if (!lead) continue;
      await telegram({ agente, dono, texto: textoDoAviso("esperando", { nomeExibicao: nomeSeguro(lead, await lerListas(banco, agente)) }), link: link(agente, Number(id)) });
    }
  }

  /** Every 60 s: rehearsal expiry and the re-notice. */
  async function minuto() {
    if (desligadoPeloModulo()) return;
    const { banco } = await nucleo();
    await vencerEnsaios(banco);
    for (const agente of agentesDeProspeccao()) await reavisar(banco, agente);
  }

  /** Every 60 s: the screenshot of a new lead (one at a time in the installation), for those with a "print" preview in the niche. */
  async function previas() {
    if (desligadoPeloModulo()) return;
    const { prints } = await nucleo();
    await prints.rodada(agentesDeProspeccao());
  }

  const rodar = (fazer, nome) => () => { fazer().catch(() => dizer(`falha: ${nome}`)); };

  function conferirOcio() {
    const viva = [...sessoes.values()].some((s) => VIVAS.has(s.estado().estado));
    if (viva) { paradoDesde = null; return; }
    // A request in progress (a /conectar that has not yet left the session alive) is not idleness: exiting now would kill it midway.
    if (emCurso) return;
    // Wall clock, not the injected `agora`: idleness belongs to the process.
    paradoDesde ??= Date.now();
    if (Date.now() - paradoDesde >= ociosoMs) encerrar();
  }

  async function iniciar() {
    criarPastaPrivada(pasta);
    servidor = createServer((req, res) => { atender(req, res); });
    await new Promise((ok, nao) => { servidor.once("error", nao); servidor.listen(0, "127.0.0.1", ok); });
    gravarPrivado(join(pasta, "servico.json"), JSON.stringify({ porta: servidor.address().port, token, pid: process.pid }));
    if (moduloLigado(MODULO, raiz)) {
      // Database still starting (the machine just turned on): tries again until it answers.
      const religar = (agente) => {
        const ligar = () => sessaoDe(agente)
          .then((s) => (temSessao(raiz, agente, { casa }) ? s.ligar() : anotar({ pessoa: agente, estado: "deslogada" })))
          .then(() => esperandoBanco.delete(agente), () => { dizer("falha: banco"); if (servidor) setTimeout(ligar, 10_000).unref(); });
        esperandoBanco.add(agente);
        ligar();
      };
      const agentes = new Set(agentesDeProspeccao());
      // Situation of an agent that lost the block (or was deleted): without this the timer would start the service every minute for nothing.
      for (const agente of Object.keys(lerSituacoes(pasta))) if (!agentes.has(agente)) gravarSituacao(pasta, agente, null);
      let ligadas = 0;
      for (const [agente, s] of Object.entries(lerSituacoes(pasta))) {
        if (s.situacao !== "ligada" || !agentes.has(agente)) continue;
        ligadas++;
        religar(agente);
      }
      // With nobody to reconnect, `recuperar` (a half-done send) runs anyway.
      if (!ligadas) {
        const aquecer = () => nucleo().then(() => esperandoBanco.delete("nucleo"), () => { dizer("falha: banco"); if (servidor) setTimeout(aquecer, 10_000).unref(); });
        esperandoBanco.add("nucleo");
        aquecer();
      }
    }
    relogios = [
      setInterval(rodar(tique, "tique"), tiqueMs),
      setInterval(rodar(minuto, "relogio"), minutoMs),
      setInterval(rodar(previas, "previas"), minutoMs),
      setInterval(() => { if (!esperandoBanco.size) conferirOcio(); }, Math.min(ociosoMs, 10_000)),
    ];
    return servidor.address().port;
  }

  async function encerrar() {
    if (!servidor) return;
    const s = servidor;
    servidor = null;
    for (const r of relogios) clearInterval(r);
    // Dispatch first: the send in progress and its ack need the session up for the record to be complete.
    nucleoPronto?.respostas.parar();
    await nucleoPronto?.despacho.parar().catch(() => {});
    for (const sessao of sessoes.values()) sessao.fechar();
    await Promise.race([Promise.all([...sessoes.values()].map((x) => x.assentar())), new Promise((ok) => setTimeout(ok, 5000).unref())]);
    if (lerServico(pasta)?.token === token) rmSync(join(pasta, "servico.json"), { force: true });
    s.closeAllConnections?.();
    await new Promise((ok) => s.close(ok));
    aoEncerrar();
  }

  return { iniciar, encerrar, conferirOcio, sessaoDe, tique, minuto, previas };
}

async function principal() {
  const dizer = (t) => process.stdout.write(`prospeccao: ${t}\n`);
  // A library writing to the console could take conversation content to the system log.
  for (const m of ["log", "info", "warn", "error", "debug", "trace", "dir"]) console[m] = () => {};
  // Everything this process creates belongs only to the system user (session credentials included).
  process.umask(0o077);
  const raiz = raizDoWorkspace(), pasta = pastaDoServico(raiz);
  if (!moduloLigado(MODULO, raiz)) { dizer("módulo desligado"); return; }
  // One is already up: two equal sessions knock each other down. 403 is also an answer from a live service.
  if (lerServico(pasta)) {
    const vivo = await chamarServico(pasta, "/estado", { agente: "" }, { prazoMs: 3000 }).then(() => true, (e) => e.status === 403);
    if (vivo) { dizer("já está de pé"); return; }
  }
  const { abrirSocketDeVerdade } = await import("../connections/personal-whatsapp/baileys.mjs");
  // Absolute link on Telegram (only becomes clickable with https://); without domain, the relative one.
  const dominio = String(process.env.PAINEL_DOMINIO ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/+$/, "");
  const servico = criarServico({ raiz, base: dominio ? `https://${dominio}` : "", abrirBanco: bancoPreguicoso({ raiz }), abrirSocket: abrirSocketDeVerdade, dizer, aoEncerrar: () => process.exit(0) });
  process.on("unhandledRejection", () => dizer("falha: interna"));
  process.on("uncaughtException", () => { dizer("parou: erro interno"); process.exit(1); });
  for (const sinal of ["SIGTERM", "SIGINT"]) process.on(sinal, () => { servico.encerrar(); });
  await servico.iniciar();
  dizer("de pé");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await principal();
