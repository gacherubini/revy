#!/usr/bin/env node
// What runs periodically on the brain PC: remakes the copies of each profile's entry
// files (sincronizar), regenerates the gateway config when a permission exception
// expired or changed (permissoes), copies Telegram conversations to the database
// (historico), cleans the conversation idle for 2 h and compacts the one over 150 thousand tokens
// (sessoes), expires proposals unanswered for 72 h
// (expirar), runs the tasks the workspace declares in config/tarefas.json (tarefas),
// commits and pushes what is pending (git-sync) and runs the approved crons
// that became due (crons). In this order, so the commit already takes what
// the first two steps touched.
//
// Usage:
//   node ops/operations/timer.mjs [--raiz <dir>] [--parte rapida|lenta]   one run (without --parte, both)
//   node ops/operations/timer.mjs --a-cada <seconds>  keeps running (minimum 30)
//
// Installing this as a service (systemd, launchd or Scheduled Task) belongs to the installation,
// not to this file. The alert goes to stderr, the run exits with 2 and, with ALERTA_* in the
// environment (node --env-file=.env ops/operations/timer.mjs), goes by email to the owner, once
// a day per alert (ops/operations/alert.mjs). ops/operations/watchdog.mjs notices a stopped timer.
import { execFile, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { agentesComBot, agentesParaConfig, montarConfig, pessoasComTokenDoTimesheet } from "../agent/config.mjs";
import { lerVariaveis } from "../common/env-file.mjs";
import { lerCliente, moduloLigado } from "../common/client.mjs";
import { limpar as limparEsteira } from "../pipeline/folder.mjs";
import { lerMcpsDoWorkspace } from "../agent/mcps-workspace.mjs";
import { lerIntegracoesComCatalogo } from "../connections/integrations.mjs";
import { lerModelo } from "../agent/model.mjs";
import { liberacoesVencidas } from "../approval/permissions.mjs";
import { pathToFileURL } from "node:url";
import { alertar } from "./alert.mjs";
import { backupLocal } from "./backup.mjs";
import { rodarTarefas } from "./tasks.mjs";
import { abrir, bancoPreguicoso, migrar, urlDoBanco } from "../common/database.mjs";
import { estadoDoOpenClaw } from "./spending.mjs";
import { configDoTelegram, enviarTelegram } from "../channel/telegram.mjs";
import { copiarHistorico as copiarConversas } from "../channel/history.mjs";
import { alvoDaConversa, alvoDaPessoa, enviarAPessoaNoTelegram, enviarPeloBotDoAgente, telegramMultipessoaLigado } from "../channel/telegram-people.mjs";
import { REVY, idDaEntrada, pessoaDaEntrada } from "../agent/agents.mjs";
import { cuidarDasSessoes } from "../channel/sessions.mjs";
import { noIdiomaDe, tx, txFrase } from "../common/text.mjs";
import { registrarAviso } from "./notices.mjs";
import { contaDoZapDaEntrada, enviarWhatsapp, numeroParaEnvio, pessoasComWhatsapp, whatsappAtivo, whatsappLigado } from "../channel/whatsapp.mjs";
import { atualizarIndice } from "../company/search.mjs";
import { acaoDoTitulo, registroNoBanco } from "../approval/approval.mjs";
import { avisarVencidos } from "../approval/resume-request.mjs";
import { varrerTodos } from "../agent/delegation.mjs";
import { pedidoDeLiberar, perguntaDeLiberar, vinculosNoBanco } from "../approval/routines.mjs";
import { avisoDaPropostaPara, criarPush } from "./push.mjs";
import { coletaDevida, devidos, diaDe, guardarColheita, lerFeitos, marcarFeito, primeiroDono, promocaoLigada, promoverMemorias, refletir } from "../company/learning.mjs";
import { disparar as dispararSkillsSemanal } from "../skills/skills.mjs";
import { colherTudo, formatar } from "../company/harvest.mjs";
import { filaDe, pendentes, proporConfirmacoes, proporLimpeza } from "../company/brain.mjs";
import { sinaisNoBanco } from "../company/signals.mjs";
import { expirar, temFila } from "../company/brain.mjs";
import { DESTINOS_DE_TOPICO, agenteDaRotina, exigirSemTelefone, lerCrons, marcarLenta, rodarDevidos, validarDestino } from "../approval/crons.mjs";
import { registrarErro } from "../common/errors.mjs";
import { usoNoBanco } from "./usage-log.mjs";
import { turnosNoBanco } from "../observability/turns.mjs";
import { sync } from "../company/git-sync.mjs";
import { chamarComposio } from "../connections/composio.mjs";
import { rotinasEventoDoTimer } from "../routines/run.mjs";
import { filaNoBanco } from "../routines/queue.mjs";
import { chatDasRotinas } from "../routines/in-chat.mjs";
import { criarConversas } from "../company/conversations.mjs";
import { criarGitHub } from "../routines/github.mjs";
import { enviarAceitos, vigiarAbertos } from "../routines/review.mjs";
import { contasDaEmpresa } from "../connections/composio-owners.mjs";
import { FONTES, adaptadorDe, contaDaColeta, lerChaves } from "../connections/collection-sources.mjs";
import { coletarFontes } from "../company/source-collection.mjs";
import { coletaFontesLigada } from "../company/project-memory.mjs";
import { chamarRevisor } from "../skills/scripts-check.mjs";
import { lerPessoas, sincronizar, textoDaResposta } from "../people/person.mjs";
import { raizDoWorkspace, raizDoMotor, ambienteComRaizes, scriptDoMotor } from "../common/roots.mjs";
import { limparArquivosAntigos } from "./handover.mjs";
import { pessoasComConta } from "../connections/personal-whatsapp/common.mjs";
import { limparDoTimer, manterServico } from "../connections/personal-whatsapp/keep-alive.mjs";
import { manterServico as manterProspeccao } from "../prospecting/keep-alive.mjs";
import { olharSuiteNoturna } from "./nightly-suite.mjs";

const INTERVALO_MINIMO_S = 30;
// gateway.sh is the engine's; runs with cwd in the workspace and both roots in the environment.
const GATEWAY = () => scriptDoMotor("ops/agent/gateway.sh", { barra: true });

// Runs the request on the person's profile, through the gateway. Costs money: tests inject a fake.
// With `agente` (routine of an owner's agent) the entry is person--agent; without it, the person's Revy.
// A routine may read an email box, touch a repo and write the summary: the gateway default of 10 min cut the
// recruiting one at the end (15 Dec). The routine gets 15 min through --timeout (which only applies on this call); the process, 1 min more.
// Cap of a routine on the gateway (owner's request, 17 Dec 2026: 15 min cut the Work routine; 30 min).
export const TEMPO_DA_ROTINA_S = 1800;
export function perguntarAoGateway(raiz, { executar = spawnSync } = {}) {
  return async (pessoa, pedido, sessao = randomUUID(), agente = REVY) => {
    const r = executar("bash", [GATEWAY(), "agent", "--agent", idDaEntrada(pessoa, agente), "--session-id", sessao, "--message", pedido, "--timeout", String(TEMPO_DA_ROTINA_S), "--json"], { cwd: raiz, env: ambienteComRaizes(raiz), encoding: "utf8", timeout: (TEMPO_DA_ROTINA_S + 60) * 1000, maxBuffer: 16 * 1024 * 1024 });
    if (r.status !== 0) {
      // The last stderr line is just "Help: ..."; the cause comes on the "Reason:" line.
      const linhas = (r.stderr || "").trim().split("\n");
      // The gateway announces the cut on stderr or stdout ("Request timed out before a response was generated", 17 Dec 2026).
      if (r.error?.code === "ETIMEDOUT" || /timed out/i.test(`${r.stderr || ""}\n${r.stdout || ""}`)) throw new Error(`passou do tempo: a rotina não terminou em ${TEMPO_DA_ROTINA_S / 60} min`);
      throw new Error("o gateway não respondeu: " + (linhas.find((l) => l.includes("Reason:")) ?? linhas.pop()));
    }
    return textoDaResposta(JSON.parse(r.stdout.slice(r.stdout.indexOf("{"))));
  };
}

// Telegram delivery (ops/channel/telegram.mjs): "rotinas" and "alertas" go to the group topics, "dono" to the private chat.
// Only turns on with `telegram` in BRAIN_ENTREGA in the timer environment (see entregaDoAmbiente): without it, as before, delivery is
// recorded as not done. So no routine starts sending real messages without the owner turning it on.
// Without token or without `telegram` on the owner, each delivery throws "Telegram não configurado" and the cron records the failure.
export function entregarPeloTelegram(raiz, { ambiente = process.env, buscar } = {}) {
  return async (destino, texto) => {
    const pessoas = lerPessoas(raiz);
    const para = validarDestino(destino, pessoas);
    const cfg = configDoTelegram(ambiente, pessoas);
    if (!cfg) throw new Error("Telegram não configurado");
    await enviarTelegram(cfg, { para, texto }, buscar ? { buscar } : undefined);
  };
}

// BRAIN_ENTREGA turns on delivery per channel (telegram, whatsapp or both). Without it no routine sends a message.
// A person without the owner's Telegram receives over WhatsApp, only with the channel on (ops/channel/whatsapp.mjs).
export function entregaDoAmbiente(raiz, { ambiente = process.env, buscar, enviarZap = enviarWhatsapp, estado = estadoDoOpenClaw() } = {}) {
  const canais = String(ambiente.BRAIN_ENTREGA ?? "").split(",").map((c) => c.trim());
  if (!canais.includes("telegram") && !canais.includes("whatsapp")) return undefined;
  return async (destino, texto) => {
    exigirSemTelefone(destino);
    const pessoas = lerPessoas(raiz);
    const d = String(destino ?? "").trim().toLowerCase();
    const slug = d === "dono" ? primeiroDono(raiz) : d;
    const pessoa = slug ? pessoas[slug] : undefined;
    // With telegramMultipessoa (piece 4), whoever has a Telegram id receives in their own private chat, before WhatsApp; the bot owner and topics (even with a person of the same name) go on as usual.
    if (canais.includes("telegram") && slug && d !== "dono" && !DESTINOS_DE_TOPICO.includes(d)) {
      const alvo = alvoDaPessoa(raiz, slug);
      if (alvo?.chat) return enviarAPessoaNoTelegram(raiz, alvo, texto, { ambiente, buscar });
    }
    if (pessoa && !pessoa.dono && canais.includes("whatsapp") && whatsappAtivo(raiz) && pessoasComWhatsapp({ [slug]: pessoa }).length) {
      return enviarZap({ chat: numeroParaEnvio(estado, pessoa.numero) }, texto, { raiz });
    }
    if (canais.includes("telegram")) return entregarPeloTelegram(raiz, { ambiente, buscar })(destino, texto);
    throw new Error(`destino "${String(destino ?? "").trim()}" sem canal de entrega`);
  };
}

// The notice belongs to the conversation itself, so it does not depend on BRAIN_ENTREGA. With telegramMultipessoa it goes to the private chat of who was talking, checked against the registry.
// Conversation with an agent's bot (`entrada`): goes out through the same bot, to the registered chat of the entry's person; without the account on the gateway, throws.
export function enviarAvisoDaSessao(raiz, { ambiente = process.env, buscar, enviarZap = enviarWhatsapp, estado = estadoDoOpenClaw() } = {}) {
  return async ({ canal, numero, pessoa, entrada, chat, para, texto }) => {
    if (canal === "whatsapp" && entrada !== undefined) {
      // Conversation with an agent's number: through its account; without it on the gateway, throws (never through Revy's number).
      const conta = pessoaDaEntrada(String(entrada)) === pessoa ? contaDoZapDaEntrada(raiz, String(entrada)) : null;
      if (!conta) throw new Error("conversa do WhatsApp de um agente fora do gateway");
      return enviarZap({ chat: numeroParaEnvio(estado, numero), conta }, texto, { raiz });
    }
    if (canal === "whatsapp") return enviarZap({ chat: numeroParaEnvio(estado, numero) }, texto, { raiz });
    if (canal === "telegram" && entrada !== undefined) {
      if (pessoaDaEntrada(String(entrada)) !== pessoa) throw new Error("conversa do Telegram fora do cadastro");
      return enviarPeloBotDoAgente(raiz, { entrada, chat }, texto, { ambiente, buscar });
    }
    if (canal === "telegram") {
      const alvo = alvoDaConversa(raiz, pessoa, chat);
      if (alvo?.chat) return enviarAPessoaNoTelegram(raiz, alvo, texto, { ambiente, buscar });
      if (alvo) return entregarPeloTelegram(raiz, { ambiente, buscar })("dono", texto);
      throw new Error("conversa do Telegram fora do cadastro");
    }
    return entregarPeloTelegram(raiz, { ambiente, buscar })(para, texto);
  };
}

// A conversation idle for 2 h is cleared at once (with notice) and a conversation over 150 thousand tokens compacts
// (ops/channel/sessions.mjs). The notice belongs to the conversation itself, so it does not depend on BRAIN_ENTREGA: goes straight through its channel.
// `so`, `chamar` and `registro`: the dashboard, which restarts the conversations of whoever lost a project without blocking its process.
export function cuidarDasSessoesPeloGateway(raiz, { ambiente = process.env, buscar, so = null, chamar = null, registro } = {}) {
  return async (agora) => {
    const sqlite = await import("node:sqlite");
    const zlib = await import("node:zlib");
    const gateway = (...args) => {
      const r = spawnSync("bash", [GATEWAY(), ...args], { cwd: raiz, env: ambienteComRaizes(raiz), encoding: "utf8", timeout: 180_000 });
      if (r.status !== 0) throw new Error(`gateway ${args[0]} ${args[1]} falhou${r.signal ? ` (${r.signal}, tempo esgotado)` : ""}`);
    };
    const r = await cuidarDasSessoes({
      raiz, agora, pessoas: Object.keys(lerPessoas(raiz)), estado: estadoDoOpenClaw(),
      abrir: (a) => new sqlite.DatabaseSync(a, { readOnly: true }), descomprimir: zlib.zstdDecompressSync,
      so, chamar: chamar ?? (async (metodo, params) => gateway("gateway", "call", metodo, "--params", JSON.stringify(params), "--json")),
      canais: canaisDoHistorico(raiz),
      enviar: enviarAvisoDaSessao(raiz, { ambiente, buscar }),
      telegramPorPessoa: telegramMultipessoaLigado(raiz),
      registro: registro === undefined ? registroNoBanco(bancoPreguicoso({ raiz })) : registro,
    });
    // What worked is already done; the failure becomes a step alert (once a day), otherwise it vanishes in the return.
    if (r.falhas.length) throw new Error(`${r.falhas.length} falha(s): ${r.falhas.map((f) => f.causa).join("; ").slice(0, 200)}`);
    return r;
  };
}

// Channels whose conversations go to history: Telegram always, WhatsApp only with the channel on. Read on every pass.
export const canaisDoHistorico = (raiz) => (whatsappLigado(raiz) ? ["telegram", "whatsapp"] : ["telegram"]);

// Telegram conversations (and WhatsApp ones, with the channel on) to the database. Without BRAIN_DB_URL the step does not run (diagnostics points out the lack);
// with it and the database down, throws and becomes an alert.
export function copiarHistorico(raiz) {
  return async () => {
    const url = urlDoBanco({ raiz });
    if (!url) return null;
    const banco = abrir(url);
    try {
      await migrar(banco);
      return await copiarConversas({ banco, estado: estadoDoOpenClaw(), pessoas: Object.keys(lerPessoas(raiz)), sinais: sinaisNoBanco(async () => banco), canais: canaisDoHistorico(raiz) });
    } finally {
      await banco.fechar().catch(() => {});
    }
  };
}

// Search index of the folder and files (ops/company/search.mjs): only sweeps when the git HEAD changed since the
// last time. Runs after git-sync, so the run commit is already in HEAD. Without BRAIN_DB_URL does not run.
export function indexarBusca(raiz) {
  return async () => {
    const url = urlDoBanco({ raiz });
    if (!url) return null;
    const banco = abrir(url);
    try {
      await migrar(banco);
      return await atualizarIndice({ raiz, banco });
    } finally {
      await banco.fechar().catch(() => {});
    }
  };
}

// An owner's agent routine becomes a conversation on the dashboard (ops/routines/in-chat.mjs): the conversations and the routine queue in the database.
export function chatDoTimer(raiz, { abrirBanco = bancoPreguicoso({ raiz }) } = {}) {
  return chatDasRotinas({ raiz, conversas: criarConversas(abrirBanco), fila: filaNoBanco(abrirBanco) });
}

const SIM_VELHO_MS = 24 * 3600_000, INSISTIR_MS = 3600_000;
// The timer side of routines that do not block (ops/approval/routines.mjs). Without a configured database there is no link:
// the routine runs as before and the hook bars every action with effect.
export function rotinasDoTimer(raiz, { enviar, abrirBanco = bancoPreguicoso({ raiz }) } = {}) {
  const vinculos = vinculosNoBanco(abrirBanco), registro = registroNoBanco(abrirBanco), push = criarPush({ raiz, abrirBanco });
  return {
    marcar: (sessao, c) => vinculos.marcar(sessao, c),
    // What was skipped becomes a "want to release?" request per tool (dashboard bell) and a Telegram message.
    async encerrar(sessao, c) {
      const v = await vinculos.encerrar(sessao);
      const puladas = Array.isArray(v?.puladas) ? v.puladas : [];
      if (!puladas.length) return;
      const abertos = (await registro.listar(0)).filter((r) => r.tipo === "liberar" && r.cron === c.id && r.estado === "pendente").map((r) => r.tool);
      for (const tool of puladas) if (!abertos.includes(tool)) await registro.gravar(pedidoDeLiberar(c, tool));
      if (enviar) await enviar(c.pessoa, perguntaDeLiberar(c, puladas)).catch(() => {});
      await push.avisar(c.pessoa, { titulo: noIdiomaDe(c.pessoa, () => tx("Rotina pulou uma ação")), corpo: perguntaDeLiberar(c, puladas), url: "/conversa", tag: `liberar-${c.id}` }).catch(() => {});
    },
    // A routine that stopped waiting for the "yes" of a risky action: accepted, the timer sends the "go ahead" in the
    // same session; refused or expired, the routine stays that way.
    // The link only goes after the gateway answers: with it down, the next run tries again, for up to an hour.
    async retomar(perguntar, agora = Date.now()) {
      const retomadas = [];
      let falhou = null;
      for (const v of await vinculos.esperando()) {
        const a = await registro.ler(v.aguardando);
        if (a?.estado === "pendente") continue;
        if (a?.estado !== "aceito") { await vinculos.apagar(v.sessao); continue; }
        // The session lives in the routine agent's entry: resuming has to return to it.
        let cron; try { cron = lerCrons(raiz).find((c) => c.id === v.cron); } catch { /* without the list, goes back to Revy */ }
        const desde = a.retomadoDesde ?? agora;
        if (agora - a.decidido > SIM_VELHO_MS || agora - desde > INSISTIR_MS) {
          await vinculos.apagar(v.sessao);
          registrarAviso(raiz, { tipo: "alerta", titulo: cron?.nome || acaoDoTitulo(a.titulo), texto: tx`Você aprovou "${acaoDoTitulo(a.titulo)}", mas a rotina não conseguiu continuar a tempo. Não foi feito.`, agora });
          continue;
        }
        // Resuming runs on the gateway, with a terminal: the read-only routine does not go there.
        if (cron?.soLe === true) { await vinculos.apagar(v.sessao); continue; }
        // Another process used or expired the request just now: the next run sees the new state.
        if (!(await registro.trocar({ ...a, retomado: agora, retomadoDesde: desde }, "aceito"))) continue;
        const { agente } = agenteDaRotina(raiz, cron ?? { pessoa: v.pessoa });
        try { await perguntar(v.pessoa, `Aprovado: ${acaoDoTitulo(a.titulo)}. Pode fazer e terminar a rotina.`, v.sessao, agente); }
        catch (e) {
          falhou ??= e;
          // One cut by time already worked half an hour: does not repeat.
          if (!/^passou do tempo/.test(e?.message ?? "")) continue;
        }
        // The routine may have stopped again, waiting for another "yes": that link stays.
        if ((await vinculos.daSessao(v.sessao))?.aguardando === v.aguardando) await vinculos.apagar(v.sessao);
        retomadas.push(v.cron);
      }
      if (falhou) throw falhou;
      return retomadas;
    },
  };
}

// Nightly reflection, weekly harvest and monthly promotion (ops/company/learning.mjs). Each loop is marked
// before running: if the model fails, it does not repeat every minute, it returns next period.
export async function lacosDeAprendizado({ raiz, agora = Date.now(), perguntar, enviar, abrirBanco = bancoPreguicoso({ raiz }), skillsSemanal = dispararSkillsSemanal }) {
  const quais = devidos(lerFeitos(raiz), agora, { promocao: promocaoLigada(raiz) }), feitos = [];
  const sinais = sinaisNoBanco(abrirBanco);
  if (quais.reflexao) {
    marcarFeito(raiz, "reflexao", agora);
    await refletir({ raiz, banco: await abrirBanco(), sinais, perguntar, agora });
    feitos.push("reflexao");
  }
  if (quais.skillsSemanal) {
    marcarFeito(raiz, "skillsSemanal", agora);
    skillsSemanal(raiz, { agora });
    feitos.push("skillsSemanal");
  }
  if (quais.colheita) {
    marcarFeito(raiz, "colheita", agora);
    await proporConfirmacoes(raiz, { agora }); // MEMORY.md facts over 60 days without confirmation
    await proporLimpeza(raiz, { agora }).catch(() => {}); // repeated lines and files idle for 90 days (only proposes)
    const c = await colherTudo(raiz, { agora, sinais, pendentes: () => pendentes(raiz) });
    guardarColheita(raiz, c.candidatos, agora);
    const dono = primeiroDono(raiz);
    if (enviar && dono && c.candidatos.length) await enviar(dono, `${formatar(c)}\n\n${tx("Para aprovar propostas, responda com os números, por exemplo: 1, 3")}`);
    feitos.push("colheita");
  }
  if (quais.promocao) {
    marcarFeito(raiz, "promocao", agora);
    await promoverMemorias({ raiz, perguntar });
    feitos.push("promocao");
  }
  return feitos;
}

// Per-person permissions (ops/approval/permissions.mjs): the gateway config is generated by ops/agent/gateway.sh on every
// command, and the gateway rereads openclaw.json by itself when the file changes (reload "hybrid", the default).
// This step compares each profile's tools in the config in use with those that would come out now; if they differ
// (an exception expired, or the dashboard changed role or exception), runs `gateway.sh config validate`, which generates
// again and validates, without starting another gateway. The browser stays out of the comparison: it depends on a token
// from .env the timer may not have loaded. Without a generated config (gateway never started), nothing to do.
// The plugin hook already bars the expired exception before this; here it is the config that catches up.
const semNavegador = (lista = []) => lista.filter((t) => !/^playwright/i.test(t));
const toolsDosPerfis = (config) => JSON.stringify(Object.entries(config?.agents?.entries ?? {}).sort(([a], [b]) => (a < b ? -1 : 1)).map(([p, e]) => [p, semNavegador(e.tools?.allow), semNavegador(e.tools?.deny)]));

// Arguments, environment and deadline of `gateway.sh config validate`, the same for the synchronous (timer) and asynchronous (dashboard) variants.
function validarConfigDoGateway(raiz) {
  return { args: [GATEWAY(), "config", "validate"], opcoes: { cwd: raiz, env: ambienteComRaizes(raiz), encoding: "utf8", timeout: 120_000 } };
}
const falhaDaConfig = (saida) => new Error("a config nova do gateway não passou: " + ((saida || "").trim().split("\n").pop() ?? ""));

export function gerarConfigPeloGateway(raiz) {
  return async () => {
    const { args, opcoes } = validarConfigDoGateway(raiz);
    const r = spawnSync("bash", args, opcoes);
    if (r.status !== 0) throw falhaDaConfig(r.stderr || r.stdout);
  };
}

// Same thing without blocking the process: the dashboard serves other requests while the gateway validates (up to 120 s).
// With `validador` (ops/operations/validator.mjs), the dashboard generates the config as `config validate` generates it (`gateway.sh
// --so-config`: the same file, swapped at the same moment) and validates through the open validator, without starting the CLI: some 8 s become
// less than 2 (VPS, 21 Dec 2026). Config and .env equal to the last accepted validation: does not validate again. Validator
// unavailable, or the config changed between validating and checking: validate through the CLI, as before. `rodar` runs gateway.sh (tests).
const rodarGateway = (raiz) => (args) => new Promise((resolve, reject) => {
  const { opcoes } = validarConfigDoGateway(raiz);
  execFile("bash", [GATEWAY(), ...args], opcoes, (erro, stdout, stderr) => erro ? reject(falhaDaConfig(stderr || stdout || erro.message)) : resolve());
});
export function gerarConfigPeloGatewayAssincrono(raiz, { validador = null, rodar = rodarGateway(raiz) } = {}) {
  const pelaCli = () => rodar(["config", "validate"]);
  if (!validador) return pelaCli;
  return async () => {
    await rodar(["--so-config"]);
    if (validador.jaValidada()) return;
    try { await validador.validar(); }
    catch (e) {
      if (e.recusada) throw falhaDaConfig(e.message);
      console.warn(`Painel: validando a config pelo CLI (${e.message})`);
      return pelaCli();
    }
    if (!validador.jaValidada()) return pelaCli();
  };
}

// The token comes from the .env file (the process keeps the .env from startup); the URL falls back to the environment if the file does not have it.
function comTokenNoArquivo(raiz, pessoas) {
  const arquivo = lerVariaveis(raiz);
  return pessoasComTokenDoTimesheet(pessoas, arquivo, arquivo.TS_MCP_URL ?? process.env.TS_MCP_URL);
}

export function conferirPermissoes(raiz, { estado = estadoDoOpenClaw(), regenerar = gerarConfigPeloGateway(raiz) } = {}) {
  return async (agora = Date.now()) => {
    const pessoas = lerPessoas(raiz);
    const vencidas = liberacoesVencidas(pessoas, agora);
    const arquivo = join(estado, "openclaw.json");
    if (!existsSync(arquivo)) return { regenerada: false, vencidas };
    const atual = JSON.parse(readFileSync(arquivo, "utf8"));
    const agentes = agentesParaConfig(raiz, (err, onde) => registrarErro(raiz, { origem: "timer", tipo: `config-${onde}`, frase: `config gerada sem ${onde}: ${err.message}`, agora, unico: true }));
    // The agent bot token also comes from the .env file, like the timesheet one.
    const comBot = agentesComBot(agentes, lerVariaveis(raiz), (frase) => registrarErro(raiz, { origem: "timer", tipo: "config-bot-repetido", frase, agora, unico: true }));
    const nova = montarConfig(pessoas, lerIntegracoesComCatalogo(raiz), lerModelo(raiz), {}, agora, false, lerMcpsDoWorkspace(raiz), [], lerCliente(raiz).modulos, undefined, lerCliente(raiz).terminal, agentes, comTokenNoArquivo(raiz, pessoas), comBot, { comWhatsapp: pessoasComConta(raiz) });
    if (toolsDosPerfis(atual) === toolsDosPerfis(nova)) return { regenerada: false, vencidas };
    await regenerar();
    return { regenerada: true, vencidas };
  };
}

// A new proposal notifies the owner once, even with the dashboard closed.
function avisarPropostas(raiz) {
  return async () => {
    if (!urlDoBanco({ raiz })) return { avisadas: 0 };
    const fila = filaDe(raiz);
    const lista = (await fila.pendentes()).filter((p) => !p.avisadaEm);
    if (!lista.length) return { avisadas: 0 };
    const donos = Object.entries(lerPessoas(raiz)).filter(([, p]) => p?.dono === true).map(([nome]) => nome);
    if (!donos.length) return { avisadas: 0 };
    const push = criarPush({ raiz, abrirBanco: bancoPreguicoso({ raiz }) });
    let avisadas = 0;
    for (const p of lista) {
      for (const dono of donos) {
        await push.avisar(dono, avisoDaPropostaPara(raiz, p)).catch(() => {});
      }
      await fila.marcarAvisada(p.id);
      avisadas++;
    }
    return { avisadas };
  };
}

// Fact collection from connected sources (email etc.), once a day from 3 a.m. Only marks the day when
// the queue did not fill midway (restam and filaCheia false); with no source with a chosen account does not even create the Composio client.
// Collection writes to shared memory: reads only the account chosen for the source in coleta-fontes.json, and only if it
// is still the company's and the app's. Without a chosen account, reads nothing.
// A key with account and client out of reading throws and becomes an alert; a source without adapter is skipped.
// The run recreates the step every 15 minutes, so the day the account was refused stays here, per root, source and account.
const CONTA_RECUSADA = new Map();
export function coletaDeFontesDoTimer(raiz, deps = {}) {
  const { chamarComposio: criarCliente = chamarComposio, contasDaEmpresa: contasEmpresa = contasDaEmpresa, adaptadorDe: criarAdaptador = adaptadorDe, coletarFontes: coletar = coletarFontes, chamarModelo = chamarRevisor } = deps;
  return async (agora) => {
    if (!coletaDevida(lerFeitos(raiz), agora)) return null;
    const chaves = lerChaves(raiz);
    const ligadas = Object.keys(FONTES).filter((id) => chaves[id]?.ligada && typeof chaves[id]?.conta === "string");
    if (!ligadas.length) return null;
    const chamar = criarCliente({ raiz });
    if (!chamar) throw new Error("Composio não está em modo leitura");
    const adaptadores = {};
    for (const id of ligadas) {
      const marca = `${raiz}|${id}|${chaves[id].conta}`;
      if (CONTA_RECUSADA.get(marca) === diaDe(agora)) continue;
      const conta = contaDaColeta(id, chaves[id], await contasEmpresa(raiz, FONTES[id].toolkit, { chamar }));
      if (!conta) {
        CONTA_RECUSADA.set(marca, diaDe(agora));
        console.log(`coleta-fontes: parada em ${id}, a conta escolhida não é uma conta da empresa desse app; escolha outra no painel`);
        continue;
      }
      const a = criarAdaptador(id, { chamar, conta });
      if (a) adaptadores[id] = a;
    }
    if (!Object.keys(adaptadores).length) return null;
    const r = await coletar({ raiz, hoje: diaDe(agora), adaptadores, chamarModelo, agora });
    if (r.filaCheia) console.log("coleta-fontes: fila cheia (10 propostas da coleta esperando), fonte não lida");
    if (!r.restam && !r.filaCheia) marcarFeito(raiz, "coletaFontes", agora);
    if (r.mexidos.length) sync({ raiz, agora, mensagem: "Add facts from connected sources", apenas: r.mexidos });
    return r;
  };
}

// Deletes the folders of cards finished more than 7 days ago. The run's sync, right after, takes the removals into the commit.
export function esteiraLimpezaDoTimer(raiz) {
  const abrirBanco = bancoPreguicoso({ raiz });
  return async (agora) => limparEsteira(raiz, await abrirBanco(), new Date(agora), { sincronizar: () => ({ status: "limpo" }) });
}

// Only where the engine auto deploy runs (the VPS): olharSuiteNoturna itself checks and skips elsewhere.
export function suiteNoturnaDoTimer(raiz, motor) {
  const abrirBanco = bancoPreguicoso({ raiz });
  return async () => {
    const r = await olharSuiteNoturna({ raiz, motor, abrirBanco });
    if (r.card) console.log(`suite-noturna: card ${r.card} aberto para o run ${r.run}`);
    return r;
  };
}

// Each step has its own try/catch: one that throws becomes an alert and does not stop the next.
// `parte` splits the run in two (decision of 24 Oct 2026): "rapida", every minute, only what someone
// waits for (scheduled routine, routine resumed after the "yes", new proposal notice) and the copy of
// Telegram conversations to the dashboard (decision of 24 Oct 2026, at night: show up within 1 min) and their care
// (clear the one idle for 2 h, compact the big one); "lenta",
// every 15 minutes, the rest. "tudo" does both, in the usual order.
// A workspace task failure (config/tarefas.json) becomes an alert with the client name; the day key is per task.
export const alertasDasTarefas = (raiz, r) => (r?.falhas ?? []).map((f) => ({ tipo: "erro", detalhe: `tarefa ${f.tarefa} (${lerCliente(raiz).nome}): ${f.causa}`, novo: true }));
export const PARTES = ["tudo", "rapida", "lenta"];
// The event routine review steps use the same request registry and the server gh; the test injects others.
function reviewsDoTimer(raiz, enviar, acao) {
  const registro = registroNoBanco(bancoPreguicoso({ raiz }));
  const github = criarGitHub();
  return (agora) => acao({ registro, github, enviar, agora });
}
// The gateway only starts with the workspace .env and the engine gateway.sh. Without both (test folder), the run touches
// neither sessions nor gateway permissions.
const temGateway = (motor, workspace) => existsSync(join(workspace, ".env")) && existsSync(join(motor, "ops", "agent", "gateway.sh"));
// The usage log (90 days) and the response log (400 days), each with its retention: one failing does not hold the other.
export async function limparRegistros(abrirBanco) {
  const falha = (await Promise.allSettled([usoNoBanco(abrirBanco), turnosNoBanco(abrirBanco)].map((r) => r.limparAntigos()))).find((r) => r.status === "rejected");
  if (falha) throw falha.reason;
}

export async function rodada({ raiz, motor = raiz, agora = Date.now(), parte = "tudo", perguntar = perguntarAoGateway(raiz), enviar = entregaDoAmbiente(raiz), orcamentoCronsMs, relogio, historico = copiarHistorico(raiz), sessoes = temGateway(motor, raiz) && urlDoBanco({ raiz }) ? cuidarDasSessoesPeloGateway(raiz) : undefined, busca = indexarBusca(raiz), backup = lerCliente(raiz).local === true ? (agora) => backupLocal({ raiz, agora }) : undefined, limpeza = urlDoBanco({ raiz }) ? () => limparRegistros(bancoPreguicoso({ raiz })) : undefined, rotinas = urlDoBanco({ raiz }) ? rotinasDoTimer(raiz, { enviar }) : undefined, vencidos = urlDoBanco({ raiz }) ? (quando) => avisarVencidos({ registro: registroNoBanco(bancoPreguicoso({ raiz })), raiz, agora: quando }) : undefined, delegacoes = () => varrerTodos(raiz), permissoes = temGateway(motor, raiz) ? conferirPermissoes(raiz) : undefined, coletaFontes = coletaDeFontesDoTimer(raiz), tarefas = (agora) => rodarTarefas(raiz, { agora }), esteiraLimpeza = urlDoBanco({ raiz }) ? esteiraLimpezaDoTimer(raiz) : undefined, whatsappPessoal = urlDoBanco({ raiz }) ? { manter: () => manterServico(raiz), limpar: limparDoTimer(bancoPreguicoso({ raiz })) } : undefined, prospeccao = urlDoBanco({ raiz }) ? { manter: () => manterProspeccao(raiz) } : undefined, chat = urlDoBanco({ raiz }) ? chatDoTimer(raiz) : undefined, rotinasEvento = urlDoBanco({ raiz }) ? rotinasEventoDoTimer(raiz, { enviar, perguntar, rotinas, cadastrada: (pessoa) => Boolean(lerPessoas(raiz)[pessoa]), chat }) : undefined, reviewsEnviar = urlDoBanco({ raiz }) ? reviewsDoTimer(raiz, enviar, enviarAceitos) : undefined, reviewsVigia = urlDoBanco({ raiz }) ? reviewsDoTimer(raiz, enviar, vigiarAbertos) : undefined, suiteNoturna = urlDoBanco({ raiz }) ? suiteNoturnaDoTimer(raiz, motor) : undefined }) {
  const erros = [];
  const passo = async (nome, fn, valorSeFalhar) => {
    try {
      return await fn();
    } catch (err) {
      erros.push({ tipo: "erro", detalhe: `${nome}: ${err.message}`, novo: true });
      registrarErro(raiz, { origem: "timer", tipo: nome, frase: "passo timer falhou", agora, unico: true });
      return valorSeFalhar;
    }
  };
  const lenta = parte !== "rapida", rapida = parte !== "lenta";
  if (lenta) await passo("sincronizar", () => sincronizar(raiz));
  const perm = lenta && permissoes ? await passo("permissoes", () => permissoes(agora), null) : null;
  if (rapida) await passo("historico", historico);
  // After the copy, so the dashboard already has the conversation before the gateway clears it.
  if (rapida && sessoes) await passo("sessoes", () => sessoes(agora));
  const expiradas = lenta && temFila(raiz) ? await passo("expirar", () => expirar(raiz, { agora }), []) : [];
  // Whoever proposed needs to know; the old proposal already carries the reason (without cases).
  for (const p of expiradas) {
    if (!enviar) break;
    const aviso = noIdiomaDe(p.pessoa, () => (p.motivo ? tx`Sua proposta ${p.id} expirou: ${txFrase(p.motivo)}` : tx`Sua proposta ${p.id} expirou sem resposta do dono.`));
    await enviar(p.pessoa, aviso).catch(() => {});
  }
  if (rapida && temFila(raiz)) {
    await passo("avisar-propostas", avisarPropostas(raiz), null);
  }
  // Workspace tasks before sync, so the run commit takes what they touched.
  const deTarefas = lenta && tarefas ? await passo("tarefas", () => tarefas(agora), null) : null;
  erros.push(...alertasDasTarefas(raiz, deTarefas));
  // Before sync: the cleanup removals go into the run commit.
  if (lenta && esteiraLimpeza && moduloLigado("desenvolvedor", raiz)) await passo("esteira-limpeza", () => esteiraLimpeza(agora));
  const resultado = lenta ? await passo("sync", () => sync({ raiz, agora }), { status: "erro" }) : { status: "limpo", commits: [], retidos: [], alertas: [] };
  if (lenta) await passo("busca", busca);
  // The engine nightly suite turned red on GitHub Actions: a card for the Developer (ops/operations/nightly-suite.mjs).
  if (lenta && suiteNoturna && moduloLigado("desenvolvedor", raiz)) await passo("suite-noturna", () => suiteNoturna(agora));
  if (rapida && whatsappPessoal) await passo("whatsapp-pessoal", () => whatsappPessoal.manter());
  if (lenta && whatsappPessoal) await passo("whatsapp-pessoal-limpar", () => whatsappPessoal.limpar(agora));
  if (rapida && prospeccao) await passo("prospeccao", () => prospeccao.manter());
  if (lenta && limpeza) await passo("limpeza", limpeza);
  // Local installation: the day's backup, on the first run after 2:30 with the computer on. A failure becomes a run alert.
  const copia = lenta && backup ? await passo("backup", () => backup(agora), null) : null;
  if (copia?.status === "falhou") erros.push({ tipo: "erro", detalhe: `backup: ${copia.causa}`, novo: true });
  if (rapida && rotinas) await passo("retomar", () => rotinas.retomar(perguntar));
  // A collaborator request the owner let expire: the person gets the notice once (ops/approval/resume-request.mjs).
  if (rapida && vencidos) await passo("vencidos", () => vencidos(agora));
  // A delegation to an agent that got stuck (the gateway restarted, the process died): marks the request as failed and tells the person, without waiting for them to delegate again.
  if (rapida && delegacoes) await passo("delegacoes", () => delegacoes(agora));
  // Before learning, so the night harvest already sees the proposals.
  if (lenta && coletaFontes && coletaFontesLigada(raiz)) await passo("coleta-fontes", () => coletaFontes(agora));
  if (lenta && rotinas) await passo("aprendizado", () => lacosDeAprendizado({ raiz, agora, perguntar, enviar }));
  if (lenta) marcarLenta(raiz, agora);
  const crons = rapida ? await passo("crons", () => rodarDevidos({ raiz, agora, perguntar, enviar, cadastrada: (pessoa) => Boolean(lerPessoas(raiz)[pessoa]), orcamentoMs: orcamentoCronsMs, relogio, rotinas, chat }), { rodados: [], falhas: [], adiados: 0 }) : { rodados: [], falhas: [], adiados: 0 };
  // Event routines: querying the sources (every ~5 min per routine) runs in the fast run, behind the module.
  if (rapida && rotinasEvento && moduloLigado("rotinasEvento", raiz)) await passo("rotinas-evento", () => rotinasEvento(agora));
  // Event routine review: sends what the owner accepted in the fast run and watches the open drafts in the slow one, behind the module.
  if (rapida && reviewsEnviar && moduloLigado("rotinasEvento", raiz)) await passo("reviews-enviar", () => reviewsEnviar(agora));
  if (lenta && reviewsVigia && moduloLigado("rotinasEvento", raiz)) await passo("reviews-vigia", () => reviewsVigia(agora));
  // A failed cron is also an alert: only the id and cause (fixed text). The error message stays only in `crons.falhas`, in the run JSON.
  // The error log already received the failure from the executor itself (origin cron).
  for (const f of crons.falhas) {
    const id = /^[\w-]{1,40}$/.test(f.id) ? f.id : "?";
    erros.push({ tipo: "erro", detalhe: `cron ${id}: ${f.causa}`, novo: true });
  }
  // The alert repeats on every run while it lasts: the log keeps it once a day.
  for (const a of resultado.alertas ?? []) registrarErro(raiz, { origem: "timer", tipo: a.tipo, frase: ({ segredo: "git segredo", conflito: "git conflito", "sem-push": "git sem-push" })[a.tipo] ?? "git falhou", agora, unico: true });
  return { expiradas, sync: resultado, crons, ...(perm ? { permissoes: perm } : {}), ...(deTarefas ? { tarefas: deTarefas } : {}), alertas: [...(resultado.alertas ?? []), ...erros] };
}

function avisar(r) {
  for (const a of r.alertas) if (a.novo) console.error(`ALERTA ${a.tipo}: ${a.detalhe}`);
}

// A step and cron error repeats each run with the exception message, which may vary:
// the day key is only what comes before it. A git alert has a stable detail and goes whole.
export async function avisarPorEmail(raiz, r, { agora = Date.now(), enviar, ambiente } = {}) {
  const resultados = [];
  for (const a of r.alertas) {
    const chave = `timer:${a.tipo}:${a.tipo === "erro" ? a.detalhe.split(": ")[0] : a.detalhe}`;
    resultados.push(await alertar(raiz, { chave, assunto: `${a.tipo}: ${a.detalhe}`, linhas: [`${a.tipo}: ${a.detalhe}`, "Um aviso por dia enquanto durar. Detalhe: node ops/common/errors.mjs listar"], agora, enviar, ambiente }));
  }
  return resultados;
}

const esperar = (ms) => new Promise((ok) => setTimeout(ok, ms));

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const arg = (nome) => {
    const i = process.argv.indexOf(nome);
    return i > 0 ? process.argv[i + 1] : undefined;
  };
  const raiz = resolve(arg("--raiz") ?? raizDoWorkspace());

  if (process.argv.includes("--a-cada")) {
    const segundos = Number(arg("--a-cada"));
    if (!Number.isFinite(segundos) || segundos < INTERVALO_MINIMO_S) {
      console.error(`uso: timer.mjs --a-cada <segundos> (mínimo ${INTERVALO_MINIMO_S})`);
      process.exit(1);
    }
    // The wait only starts after the run ends: two never overlap.
    for (;;) {
      try {
        const r = await rodada({ raiz, motor: raizDoMotor() });
        avisar(r);
        await avisarPorEmail(raiz, r);
        if (r.sync.status !== "limpo" || r.alertas.length || r.expiradas.length || r.permissoes?.regenerada) console.log(JSON.stringify(r));
      } catch (err) {
        console.error(`ALERTA erro: rodada: ${err.message}`);
      }
      await esperar(segundos * 1000);
    }
  } else {
    const parte = arg("--parte") ?? "tudo";
    if (!PARTES.includes(parte)) { console.error(`uso: timer.mjs --parte ${PARTES.join("|")}`); process.exit(1); }
    // Leftovers of the change to English names; while the services still come from the old address, they stay.
    if (parte !== "rapida" && !process.env.BRAIN_PASSAGEM) try { limparArquivosAntigos(raizDoMotor()); } catch (e) { console.error(`passagem: ${e.message}`); }
    const r = await rodada({ raiz, motor: raizDoMotor(), parte });
    console.log(JSON.stringify(r));
    avisar(r);
    await avisarPorEmail(raiz, r);
    process.exit(r.alertas.length ? 2 : 0);
  }
}
