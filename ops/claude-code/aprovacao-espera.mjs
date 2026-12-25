// The "yes" in Claude Code: the same rule as OpenClaw (precisaDeSim, avaliarChamada, conferir), waiting for the answer in the hook itself.
// `sim` (ready card, for a tool that is not MCP, such as the routine command) and `cron` (routine request) go into the call:
// without them `conferir` finds nothing to ask and would let it through. Without an answer in time, denies. The request stays saved (30 min): if approved later, redoing the same call passes once.
// `autonomia` (ops/aprovacao/autonomia.mjs): the agent that acts alone passes without a request, in the routine turn too.
import { ESPERA_DO_HOOK_MS, avaliarChamada, conferir, ehEscritaComposio, ehLeituraComposio, lerAprovacao, publica } from "../aprovacao/aprovacao.mjs";
import { decidirNaRotina } from "../aprovacao/rotinas.mjs";
import { rotinaLigada } from "../aprovacao/crons.mjs";
import { idDaEntrada, REVY } from "../agente/agentes.mjs";
import { BUSCAR, USAR } from "../conexoes/composio-busca.mjs";

export const ESPERA_MS = ESPERA_DO_HOOK_MS; // the same deadline the routine command's question shows
// Longer than the wait: Claude Code must not kill the hook before it denies by itself.
export const TIMEOUT_DO_HOOK_S = 900;

const MOTIVO_RECUSA = "Recusado por quem aprova. Não fiz.";
const MOTIVO_USADO = "Esse sim já foi usado por outra chamada. Não fiz. Peça de novo se quiser repetir.";
const MOTIVO_PRAZO = "Ninguém respondeu em 10 min. Não fiz. Se aprovarem depois, refaça a mesma chamada.";
// The error end of a tool that waited for a "yes" and did not get it: the tool did not fail (ops/observabilidade/turnos.mjs).
export const ficouSemSim = (saida) => typeof saida === "string" && [MOTIVO_RECUSA, MOTIVO_USADO, MOTIVO_PRAZO].some((m) => saida.includes(m.slice(0, 30)));

// `mcp__composio__X` becomes `composio_<entry>__X` (the OpenClaw name, which the card uses to show the account);
// `mcp__<name>__x` (direct login) becomes `<name>__x`.
// The browser becomes `playwright__browser_x`, also the OpenClaw name.
// The server comes from the connection list (the name may have `__` or end in `_`): the longest prefix wins.
export const servidorDaTool = (tool, conexoes) =>
  [...(conexoes ?? [])].sort((a, b) => b.length - a.length).find((n) => String(tool ?? "").startsWith(`mcp__${n}__`)) ?? null;

const NAVEGADOR = /^mcp__navegador__(browser_\w+)$/;
export const ehNavegador = (tool) => NAVEGADOR.test(String(tool ?? ""));
export function nomeDoPedido(tool, entrada, conexoes) {
  const t = String(tool ?? ""), nav = NAVEGADOR.exec(t);
  if (nav) return `playwright__${nav[1]}`;
  const srv = conexoes ? servidorDaTool(t, conexoes) : /^mcp__(.+?)__/.exec(t)?.[1];
  if (!srv || !t.startsWith(`mcp__${srv}__`)) return t;
  const resto = t.slice(`mcp__${srv}__`.length);
  return srv === "composio" ? `composio_${entrada}__${resto}` : `${srv}__${resto}`;
}

// Composio search mode (ops/conexoes/composio-busca.mjs): `usar_ferramenta` carries the real tool in `ferramenta` and its
// parameters in `argumentos`; the request and the "yes" are its own, with the same name and hash the direct tool would have.
// `buscar_ferramenta` only reads the adapter's local list: passes (`livre`). A name that is not a Composio app slug, or
// arguments that are not an object: null, and the hook denies. Any other tool comes back as it came.
export function chamadaDeVerdade(tool, params, conexoes) {
  const t = String(tool ?? "");
  if (servidorDaTool(t, conexoes) !== "composio") return { tool: t, params };
  const resto = t.slice("mcp__composio__".length);
  if (resto === BUSCAR) return { livre: true };
  if (resto !== USAR) return { tool: t, params };
  const ferramenta = params?.ferramenta, argumentos = params?.argumentos ?? {};
  if (typeof ferramenta !== "string" || !(ehLeituraComposio(ferramenta) || ehEscritaComposio(ferramenta))) return null;
  if (argumentos === null || typeof argumentos !== "object" || Array.isArray(argumentos)) return null;
  return { tool: `mcp__composio__${ferramenta}`, params: argumentos };
}

// Routine turn (`rotina`: { id, versao }, from the dashboard, never from the model): the action the person approved in the routine passes without another
// "yes", by the same computation as the gateway (decidirNaRotina). Only when the current routine is the one that opened the turn, at the same version, turned on
// and of this entry; anything else follows the usual path, which denies without the "yes".
function aprovadaNaRotina({ rotina, lerCrons, entrada, toolName, params }) {
  if (!rotina?.id || !rotina.versao) return false;
  try {
    const c = lerCrons().find((x) => x.id === rotina.id);
    if (!c || !rotinaLigada(c) || c.versao !== rotina.versao || idDaEntrada(c.pessoa, c.agente ?? REVY) !== entrada) return false;
    return decidirNaRotina(c, toolName, params) === "passa";
  } catch { return false; }
}

export async function esperarAprovacao({ registro, entrada, sessao, tool, params, pessoas, lerAgentes, raiz, conexoes, sim = null, cron = null, rotina = null, lerCrons = () => [], autonomia = null, quemEspera, aoPassar = () => {}, aoPedido = () => {}, agora = Date.now, dormir = (ms) => new Promise((r) => setTimeout(r, ms)), prazoMs = ESPERA_MS, intervaloMs = 2000 }) {
  const real = chamadaDeVerdade(tool, params, conexoes);
  if (!real) return { passa: false, motivo: "aprovação: ferramenta da Composio ilegível. Não fiz." };
  if (real.livre) return { passa: true };
  ({ tool, params } = real);
  const toolName = nomeDoPedido(tool, entrada, conexoes);
  if (aprovadaNaRotina({ rotina, lerCrons, entrada, toolName, params })) return { passa: true };
  const chamada = { chave: `claude-code:${sessao}`, sessao, toolName, params, canal: "claude-code", ...(sim ? { sim } : {}), ...(cron ? { cron } : {}) };
  // Routine deleted mid-turn: the agent that acts alone goes back to asking.
  if (rotina?.id ?? cron) { try { if (!lerCrons().some((c) => c.id === (rotina?.id ?? cron))) autonomia = null; } catch { autonomia = null; } }
  const r = await avaliarChamada(registro, { entrada, pessoas, lerAgentes, raiz, chamada, quemEspera, autonomia, daRotina: Boolean(rotina?.id) }, agora());
  const passou = (modo) => aoPassar({ toolName, params, passou: modo, conta: r.conta?.apelido || r.conta?.id });
  if (r.passa && (r.modo || r.id)) await passou(r.modo ?? "aprovado");
  if (r.passa) return { passa: true };
  if (r.recusa) return { passa: false, motivo: r.recusa };
  const id = r.aprovacao.id;
  await aoPedido(publica(r.aprovacao));
  const limite = agora() + prazoMs;
  for (;;) {
    await dormir(intervaloMs);
    const atual = await lerAprovacao(registro, id);
    if (atual?.estado === "aceito") {
      // Consumes the "yes" (only once); if another hook took it first, it becomes a new request and the call denies.
      const c = await conferir(registro, { ...chamada, agente: entrada, aprovador: r.aprovador ?? null }, agora());
      if (c.passa) await passou("aprovado");
      return c.passa ? { passa: true } : { passa: false, motivo: c.recusa ?? MOTIVO_USADO };
    }
    if (atual?.estado === "recusado") return { passa: false, motivo: MOTIVO_RECUSA };
    if (atual?.estado === "usado") return { passa: false, motivo: MOTIVO_USADO };
    if (!atual || atual.estado === "expirado" || agora() >= limite) return { passa: false, motivo: MOTIVO_PRAZO };
  }
}
