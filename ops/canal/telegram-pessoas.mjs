// Telegram of the registry people (piece 4 of phase 2). Only applies with `telegramMultipessoaLigado(raiz)`, except an agent's bot (`enviarPeloBotDoAgente`), which depends only on the telegramAgentes module. The bot owner goes on through the usual path (`para: "dono"`). A message outside the conversation to another person goes through `enviarAPessoaNoTelegram`, which rereads the registry. `BRAIN_TELEGRAM_SAIDA` is the tests' fake transport: only inside estado/ and never in a .env.
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { agenteDaEntrada, contaDoBot, lerAgentes, pessoaDaEntrada, REVY, variavelDoBot } from "../agente/agentes.mjs";
import { agentesComBot } from "../agente/config.mjs";
import { moduloLigado } from "../comum/cliente.mjs";
import { lerVariaveis } from "../comum/env-arquivo.mjs";
import { dentroDeEstado } from "../comum/util.mjs";
import { agentesDaPessoa, lerPessoas } from "../pessoas/pessoa.mjs";
import { configDoTelegram, donoDoTelegram, enviarTelegram } from "./telegram.mjs";

const idValido = (id) => (Number.isSafeInteger(id) && id > 0 ? id : null);

// Read on every call: turning the module on applies without restarting the engine.
export function telegramMultipessoaLigado(raiz) {
  try {
    return moduloLigado("telegramMultipessoa", raiz);
  } catch {
    return false;
  }
}

// The bot owner's id: first `dono: true` in registry order, like `configDoTelegram`.
function idDoDono(pessoas) {
  const [, perfil] = donoDoTelegram(pessoas) ?? [];
  return idValido(perfil?.telegram?.id);
}

function lerRegistro(raiz) {
  try { return lerPessoas(raiz); } catch { return null; }
}

function idDoChat(chat) {
  const m = /(\d+)$/.exec(String(chat));
  return m ? idValido(Number(m[1])) : null;
}

// Who gets a message outside the conversation addressed to the person.
export function alvoDaPessoa(raiz, pessoa) {
  const pessoas = lerRegistro(raiz);
  if (!pessoas) return null;
  const perfil = pessoas[pessoa];
  if (!perfil) return null;
  const id = idValido(perfil?.telegram?.id);
  if (telegramMultipessoaLigado(raiz) && id != null && id !== idDoDono(pessoas)) return { pessoa, chat: id };
  return perfil.dono && perfil.telegram ? { para: "dono" } : null;
}

// Who gets a message outside the conversation tied to a Telegram conversation.
// The `chat` arrives as a number, digit text or text with a prefix.
export function alvoDaConversa(raiz, pessoa, chat) {
  if (!telegramMultipessoaLigado(raiz)) return { para: "dono" };
  const id = idDoChat(chat);
  if (id == null) return null;
  const pessoas = lerRegistro(raiz);
  if (!pessoas) return null;
  if (id === idDoDono(pessoas)) return { para: "dono" };
  const idPessoa = idValido(pessoas[pessoa]?.telegram?.id);
  return idPessoa != null && id === idPessoa ? { pessoa, chat: id } : null;
}

// Tests' fake transport: writes the line and returns true. Without the variable, returns false and sending goes on through the API.
function gravarNaSaida(raiz, ambiente, linha) {
  const saida = ambiente.BRAIN_TELEGRAM_SAIDA;
  if (!saida) return false;
  const caminho = resolve(saida);
  if (!dentroDeEstado(raiz, caminho)) throw new Error("BRAIN_TELEGRAM_SAIDA fora de estado/");
  mkdirSync(dirname(caminho), { recursive: true });
  appendFileSync(caminho, JSON.stringify({ quando: new Date().toISOString(), ...linha }) + "\n");
  return true;
}

// Sending to the person: rereads the registry and only sends if the module is on, their registered id is the `chat`
// and that chat is not the bot owner's. The caller never passes a free id.
export async function enviarAPessoaNoTelegram(raiz, { pessoa, chat }, texto, { ambiente = process.env, buscar } = {}) {
  const pessoas = lerRegistro(raiz);
  if (!pessoas || !telegramMultipessoaLigado(raiz)) throw new Error("destino do Telegram fora do cadastro");
  const idPessoa = idValido(pessoas[pessoa]?.telegram?.id);
  if (idPessoa == null || idPessoa !== chat || chat === idDoDono(pessoas)) throw new Error("destino do Telegram fora do cadastro");
  if (gravarNaSaida(raiz, ambiente, { pessoa, chat, texto })) return;
  const cfg = configDoTelegram(ambiente, pessoas);
  if (!cfg) throw new Error("Telegram não configurado");
  await enviarTelegram(cfg, { para: "pessoa", chat, texto }, buscar ? { buscar } : undefined);
}

// The gateway account (agente-<id>) of the bot of the entry's agent, so the out-of-turn reply goes out through the same bot of the conversation.
// Follows montarConfig (ops/agente/config.mjs): the entry's account and binding only exist with the telegramAgentes module, an owner
// with Telegram, the agent in agentesComBot (bot in the registry, token in .env, no repeated bot) and the entry's person with Telegram and
// access to the agent. Otherwise, null: never names an account the gateway does not have. Revy is also null (default account).
export function contaDaEntrada(raiz, entrada) {
  if (typeof entrada !== "string" || !entrada.includes("--")) return null;
  const agente = agenteDaEntrada(entrada), pessoa = pessoaDaEntrada(entrada);
  if (agente === REVY) return null;
  try {
    if (!moduloLigado("telegramAgentes", raiz)) return null;
    const pessoas = lerPessoas(raiz);
    const dono = Object.keys(pessoas).sort().find((p) => pessoas[p]?.dono === true);
    if (!dono || !pessoas[dono].telegram || !Object.hasOwn(pessoas, pessoa) || !pessoas[pessoa]?.telegram) return null;
    const agentes = lerAgentes(raiz);
    if (!agentesDaPessoa(pessoas[pessoa], agentes).includes(agente)) return null;
    return agentesComBot(agentes, lerVariaveis(raiz), () => {}).includes(agente) ? contaDoBot(agente) : null;
  } catch {
    return null;
  }
}

// Sending through the bot of the entry's agent (conversation with its bot). Rereads the registry and only sends to the registered id of the entry's
// person, with the bot token in .env: never through Revy's. Works with telegramMultipessoa off, because the agent's bot
// talks to whoever uses the agent without it. The owner also talks to the bot, so their chat counts for their entry.
export async function enviarPeloBotDoAgente(raiz, { entrada, chat }, texto, { ambiente = process.env, buscar, cru = false, botoes = null } = {}) {
  if (!contaDaEntrada(raiz, entrada)) throw new Error("bot do agente desligado");
  const pessoas = lerRegistro(raiz);
  const pessoa = pessoaDaEntrada(entrada);
  const idPessoa = idValido(pessoas?.[pessoa]?.telegram?.id);
  if (idPessoa == null || String(chat) !== String(idPessoa)) throw new Error("destino do Telegram fora do cadastro");
  if (gravarNaSaida(raiz, ambiente, { pessoa, entrada, chat: idPessoa, texto, ...(botoes && { botoes }) })) return;
  let token;
  try { token = lerVariaveis(raiz)[variavelDoBot(agenteDaEntrada(entrada))]?.trim(); } catch { token = undefined; }
  if (!token) throw new Error("bot do agente sem token no .env");
  await enviarTelegram({ token }, { para: "pessoa", chat: idPessoa, texto, ...(cru && { cru }), ...(botoes && { botoes }) }, buscar ? { buscar } : undefined);
}
