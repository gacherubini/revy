// The handoff to the owner also notifies through the agent bot, in the owner's private chat. Without an agent bot, without token or without the owner's chat
// on Telegram, does nothing. The message carries no phone or lead text: agent name and the Board link.
import { botDoAgente, lerAgentes, variavelDoBot } from "../agente/agentes.mjs";
import { lerVariaveis } from "../comum/env-arquivo.mjs";
import { enviarTelegram } from "../canal/telegram.mjs";
import { lerPessoas } from "../pessoas/pessoa.mjs";
import { avisoDoAmbiente } from "../operacao/aviso-de-agente.mjs";

/** @returns {Promise<boolean>} whether it sent. Never throws. */
export async function avisarNoTelegram({ raiz, agente, dono, link, texto = null }, { enviar = enviarTelegram, variaveis = () => lerVariaveis(raiz) } = {}) {
  try {
    const registro = lerAgentes(raiz)[agente];
    if (!registro || !botDoAgente(registro)) return false;
    const token = variaveis()[variavelDoBot(agente)]?.trim();
    const chat = lerPessoas(raiz)[dono]?.telegram?.id;
    if (!token || !Number.isSafeInteger(chat) || chat <= 0) return false;
    await enviar({ token, dono: chat }, { para: "dono", texto: `${texto ?? `${registro.nome} está esperando você: um lead quer fechar.`}\n${link}`, cru: true });
    return true;
  } catch {
    return false;
  }
}

// Only the dashboard path ("/prospeccao?agente=…"): the Telegram link comes absolute when there is a domain.
const caminhoDoLink = (link) => { try { const u = new URL(String(link ?? ""), "http://painel.invalid"); return `${u.pathname}${u.search}`; } catch { return null; } };
// The link's lead ("&lead=7"), so one lead's push does not replace another's on the locked screen.
const leadDoLink = (link) => { try { const n = new URL(String(link ?? ""), "http://painel.invalid").searchParams.get("lead"); return /^\d{1,15}$/.test(n ?? "") ? `lead-${n}` : null; } catch { return null; } };
// The lead notices that only inform (the lead replied): in grouping, what asks the owner (wants to close, waiting for you,
// could not answer) comes before them and is not replaced by them on the locked screen.
export const AVISOS_INFORMATIVOS = Object.freeze(["respondeu"]);

/**
 * The Prospecting notice to the sender, like any agent's (ops/operacao/aviso-de-agente.mjs): the usual Telegram,
 * through the agent bot, and the push with the agent name and Board link. The Prospecting bell is already the prospeccao_avisos table.
 * `tipo` (optional, that of prospeccao_avisos): those of AVISOS_INFORMATIVOS do not ask the owner; without it, the notice asks.
 * Without database (tests): only Telegram. @returns {Promise<boolean>} whether Telegram sent, like avisarNoTelegram. Never throws.
 */
export async function avisarDoAgente(aviso, { avisar = avisoDoAmbiente(aviso?.raiz), ...deps } = {}) {
  const telegram = () => avisarNoTelegram(aviso, deps);
  if (!avisar) return telegram();
  try {
    const s = await avisar({ pessoa: aviso.dono ?? null, agente: aviso.agente, evento: "lead", titulo: aviso.texto ?? "Um lead quer fechar.", link: caminhoDoLink(aviso.link),
      pedeODono: !AVISOS_INFORMATIVOS.includes(aviso.tipo), assunto: leadDoLink(aviso.link), telegram });
    return s.telegram === true;
  } catch { return false; }
}
