// Per-person permissions (Projects/2026-10-19-spec-agente-da-empresa.md, section 6): the rule.
// The registry format (desenvolvedor, liberado) and validation are in ops/people/person.mjs.
//
// Applied at two points:
//   ops/agent/config.mjs            the generated config only gives the profile the tools the person has (toolsLiberadas)
//   ops/agent/plugin          the before_tool_call hook blocks whatever passes without a grant (decidirPermissao),
//                             including the exception that expired before the config was generated again
//
// Role is the base: the owner uses every integration and the browser; a team member, only the brain folder and
// OpenClaw's tools. An exception adds an integration tool to the team member.
// A granted write still asks for the "yes" of an action with an effect (ops/approval/approval.mjs).
import { precisaDeSim } from "./approval.mjs";
import { destinoDaAcao } from "./card-recipients.mjs";
import { deveRegistrar } from "../operations/usage-log.mjs";
import { noFuso } from "../common/timezone.mjs";

const DIA = noFuso("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" });
export const hojeEmSaoPaulo = (agora = Date.now()) => DIA.format(new Date(agora));

// `ate` is the last day it applies, in São Paulo time.
export const vigente = (liberacao, agora = Date.now()) => !liberacao?.ate || liberacao.ate >= hojeEmSaoPaulo(agora);

const PROPRIA = /^brain(_[a-z0-9-]+)?__/i;
const NAVEGADOR = /^playwright(_[a-z0-9-]+)?__/i;
const ESCRITA_DO_BRAIN = /__(propor|registrar_falha|anotar_log)/i;

// Read or write, for the exception and for the usage log. The write rule for integrations and the
// browser is the same as for the "yes" (precisaDeSim); the brain folder writes only through the queue (propor).
export function modoDaTool(toolName, params = {}) {
  const nome = String(toolName ?? "");
  if (["write", "edit", "apply_patch"].includes(nome)) return "escrita";
  if (PROPRIA.test(nome)) return ESCRITA_DO_BRAIN.test(nome) ? "escrita" : "leitura";
  return precisaDeSim(nome, params) ? "escrita" : "leitura";
}

const daPropriaPessoa = (nome, pessoa) => {
  const servidor = nome.slice(0, nome.indexOf("__")).toLowerCase(), p = String(pessoa).toLowerCase();
  return servidor === `timesheet_${p}` || (servidor.startsWith(`composio_${p}--`) && servidor.length > `composio_${p}--`.length);
};
const formatarData = (ate) => ate.split("-").reverse().join("/");
const daTool = (perfil, nome) => (perfil?.liberado ?? []).find((l) => l.tool.toLowerCase() === nome.toLowerCase());

// { passa, modo, motivo? }. The reason is the sentence the agent gets in place of the tool result.
export function decidirPermissao({ pessoas, agente, toolName, params = {}, agora = Date.now() }) {
  const nome = String(toolName ?? "");
  const modo = modoDaTool(nome, params);
  const perfil = pessoas?.[agente];
  // Outside the registry (the reflection profile) or owner: the config is what limits.
  if (!perfil || perfil.dono === true) return { passa: true, modo };
  if (!nome.includes("__") || PROPRIA.test(nome)) return { passa: true, modo };
  // The person's own server: their agent's adapter (composio_<person>--<agent>, generated in the config only with the accounts the owner gave that agent) and their
  // timesheet (timesheet_<person>, which only exists with their login and token). Then the config rules; writing still asks for the owner's "yes".
  if (daPropriaPessoa(nome, agente)) return { passa: true, modo };
  if (NAVEGADOR.test(nome)) return { passa: false, modo, motivo: "O navegador é só do dono. Diga à pessoa que isso não está liberado para ela." };
  const l = daTool(perfil, nome);
  if (!l) return { passa: false, modo, motivo: `@${agente} não tem liberação para ${nome}. Diga à pessoa que precisa pedir ao dono, e não tente outro caminho.` };
  if (!vigente(l, agora)) return { passa: false, modo, motivo: `A liberação de @${agente} para ${nome} venceu em ${formatarData(l.ate)}. Diga à pessoa que precisa pedir ao dono para renovar.` };
  if (modo === "escrita" && l.modo !== "escrita") return { passa: false, modo, motivo: `A liberação de @${agente} para ${nome} é só de leitura. Diga à pessoa que escrever ali precisa de liberação do dono.` };
  return { passa: true, modo };
}

// The tools the config gives the profile by exception: current ones with a mode that covers the tool.
export function toolsLiberadas(perfil, agora = Date.now()) {
  return (perfil?.liberado ?? []).filter((l) => vigente(l, agora) && (l.modo === "escrita" || modoDaTool(l.tool) === "leitura")).map((l) => l.tool);
}

// The hook side (ops/agent/plugin): decides before the tool and logs the usage (ops/operations/usage-log.mjs).
//   pessoas: () => registry    read on every call, so an edited exception applies without restarting the gateway
//   uso: { registrar }         a failed write does not change the decision
//   barrados: Set              chaveDaChamada marks from the approval hook; after_tool_call records
//                              "barrado" instead of "erro" when the tool just did not pass
//   passadas: Map              the same marks -> { passou, conta }: how the action with an effect went through (PASSOU, ops/operations/usage-log.mjs)
// Unreadable people registry: fail closed for integration and browser, the rest passes.
// One mark per call: two sends of the same tool in the same turn do not swap results. Without the call id, the turn and the tool apply.
export const chaveDaChamada = ({ toolCallId, runId, toolName }) => (toolCallId ? `id:${toolCallId}` : runId ? `${runId}:${toolName ?? ""}` : null);
export function criarPorteiro({ pessoas, uso, barrados = null, passadas = null, agora = () => Date.now() }) {
  const anotar = async (agente, toolName, params, modo, resultado, passagem, doAgente) => {
    if (!agente || !deveRegistrar(toolName)) return;
    try { await uso?.registrar({ pessoa: agente, tipo: "tool", alvo: String(toolName), modo, resultado, args: params ?? {}, ...(modo === "escrita" && { destino: destinoDaAcao(toolName, params) }), ...passagem, ...(doAgente && { agente: doAgente }) }); } catch { /* no log: the decision holds anyway */ }
  };
  return {
    async antes({ agente, toolName, params, doAgente }) {
      let registro;
      try { registro = pessoas(); } catch {
        const nome = String(toolName ?? "");
        return nome.includes("__") && !PROPRIA.test(nome) ? { block: true, blockReason: "Não consegui conferir as permissões desta pessoa, então a ação não foi feita." } : undefined;
      }
      const d = decidirPermissao({ pessoas: registro, agente, toolName, params, agora: agora() });
      if (d.passa) return undefined;
      await anotar(agente, toolName, params, d.modo, "barrado", undefined, doAgente);
      return { block: true, blockReason: d.motivo };
    },
    async depois({ agente, toolName, params, error, runId, toolCallId, doAgente }) {
      const chave = chaveDaChamada({ toolCallId, runId, toolName });
      const barrado = chave ? barrados?.delete(chave) === true : false, passagem = chave ? passadas?.get(chave) : undefined;
      if (chave) passadas?.delete(chave);
      await anotar(agente, toolName, params, modoDaTool(toolName, params), barrado ? "barrado" : error ? "erro" : "ok", passagem, doAgente);
    },
  };
}

export function liberacoesVencidas(pessoas, agora = Date.now()) {
  return Object.entries(pessoas ?? {}).flatMap(([pessoa, perfil]) => (perfil?.liberado ?? []).filter((l) => !vigente(l, agora)).map(({ tool, ate }) => ({ pessoa, tool, ate })));
}
