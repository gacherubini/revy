#!/usr/bin/env node
// Claude Code PreToolUse hook for connection tools (composio and direct logins): asks for the "yes" through the same registry as
// OpenClaw and waits. Usage: node approval-hook.mjs --raiz <dir> --estado <dir> --entrada <e> --sessao <uuid> --conexoes a,b
// A routine turn also carries --rotina <id> --rotina-versao <version>: what the person approved in it passes without another "yes".
// `--so-le`: the turn is of the task chat (with its terminal or without) or of a routine born in it. "Acts alone" and "Always allow" do not apply, and acting on the page asks.
// In the others, the browser only comes in for the agent that acts alone; with it off, passes as it always did.
// The arguments come from the hook command (permissions.mjs), never from the input JSON.
// On PostToolUseFailure, only fixes the usage log: the call that passed errored.
// Fail-closed: denying is exiting with 2 and the reason on stderr; exception, unreadable input, database down or a missing argument also deny.
import { ESPERA_MS, ehNavegador, esperarAprovacao, nomeDoPedido, servidorDaTool } from "./approval-wait.mjs";
import { registroNoBanco, simDoTema } from "../approval/approval.mjs";
import { lerCrons } from "../approval/crons.mjs";
import { bancoPreguicoso } from "../common/database.mjs";
import { registrarPasso } from "../agent/steps.mjs";
import { autonomiaDe } from "../approval/autonomy.mjs";
import { naTabela } from "../approval/autonomy-database.mjs";
import { destinoDaAcao } from "../approval/card-recipients.mjs";
import { quemEspera, turnoSoLe } from "../agent/delegation.mjs";
import { registrarUso, usoFalhou } from "../operations/usage-log.mjs";
import { lerPessoas } from "../people/person.mjs";
import { agenteDaEntrada, lerAgentes, pessoaDaEntrada } from "../agent/agents.mjs";

const negar = (motivo) => { process.stderr.write(`${motivo}\n`); process.exit(2); };
process.on("uncaughtException", (e) => negar(`aprovação: erro inesperado (${e?.message ?? e}).`));
process.on("unhandledRejection", (e) => negar(`aprovação: erro inesperado (${e?.message ?? e}).`));

const arg = (nome) => { const i = process.argv.indexOf(`--${nome}`); return i > 0 ? process.argv[i + 1] : undefined; };

// Hard limit inside the process: if the database or disk hangs, deny here, before Claude Code kills the hook (900 s).
setTimeout(() => negar("aprovação: sem resposta a tempo. Não fiz."), ESPERA_MS + 60_000);

let bruto = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (p) => { bruto += p; });
process.stdin.on("end", async () => {
  try {
    let e;
    try { e = JSON.parse(bruto); } catch { return negar("aprovação: entrada do hook ilegível."); }
    const tool = e?.tool_name;
    if (typeof tool !== "string") return negar("aprovação: tool ilegível.");
    if (!tool.startsWith("mcp__")) return process.exit(0); // not even MCP: other hooks handle it
    const conexoes = (arg("conexoes") ?? "").split(",").filter(Boolean), navegador = ehNavegador(tool);
    if (!conexoes.length && !navegador) return negar("aprovação: faltam as conexões do hook.");
    if (!navegador && !servidorDaTool(tool, conexoes)) return process.exit(0); // MCP that is not an account (prospecting)
    const raiz = arg("raiz"), estado = arg("estado"), entrada = arg("entrada"), sessao = arg("sessao");
    if (!raiz || !estado || !entrada || !sessao) return negar("aprovação: faltam argumentos do hook.");
    process.env.BRAIN_RAIZ = raiz; // the owner's language and timezone (text.mjs, timezone.mjs) come from the workspace, which is not in claude's environment
    if (e.hook_event_name === "PostToolUseFailure") { await usoFalhou(raiz, e.tool_use_id).catch((x) => { if (!navegador) throw x; }); return process.exit(0); }
    const banco = bancoPreguicoso({ raiz }), doAgente = autonomiaDe({ raiz, banco: naTabela(banco) });
    const soLe = turnoSoLe(raiz, entrada, sessao, { travado: process.argv.includes("--so-le") }), autonomia = soLe ? doAgente.soLendo() : doAgente;
    // Only the agent that acts alone asks for what today passes without a "yes": the browser and the card-less tool, in the three cases.
    const sim = await simDoTema({ entrada, raiz, quemEspera, autonomia, toolName: nomeDoPedido(tool, entrada, conexoes), params: e.tool_input ?? {}, sessao, navegadorSemCartao: navegador }).catch((x) => { if (soLe) throw x; return null; });
    if (navegador && !sim) return process.exit(0);
    const r = await esperarAprovacao({
      registro: registroNoBanco(banco), autonomia, quemEspera, sim,
      // The gateway logs every tool (ops/operations/usage-log.mjs); here, the action with an effect that passed, and how it passed.
      aoPassar: ({ toolName, params, passou, conta }) => registrarUso(raiz, { pessoa: pessoaDaEntrada(entrada), agente: agenteDaEntrada(entrada), tipo: "tool", alvo: toolName, modo: "escrita", resultado: "ok", args: params, passou, conta, destino: destinoDaAcao(toolName, params), chamada: e.tool_use_id }),
      entrada, sessao, tool, params: e.tool_input ?? {},
      pessoas: lerPessoas(raiz), lerAgentes: () => lerAgentes(raiz), raiz, conexoes,
      rotina: { id: arg("rotina"), versao: arg("rotina-versao") }, lerCrons: () => lerCrons(raiz),
      // `pedido` is publica(): its `tipo` (the request's) comes first, so the event's counts (approval.mjs eventoDaAprovacao).
      // `passo`: the call the request holds, so the dashboard shows "waiting for your yes" on it (and "refused" if so).
      aoPedido: (pedido) => registrarPasso(estado, sessao, { ...pedido, tipo: "aprovacao", ...(typeof e.tool_use_id === "string" && e.tool_use_id && { passo: e.tool_use_id.slice(0, 120) }) }),
    });
    if (!r.passa) return negar(r.motivo);
    process.exit(0);
  } catch (erro) { negar(`aprovação: erro ao pedir o sim (${erro?.message ?? erro}).`); }
});
