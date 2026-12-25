// Sending through the Telegram Bot API (routines, alerts and the owner's approval questions)
// and messages to each person's private chat (piece 4).
// Pure: no network of its own, `buscar` (fetch) comes in by injection. The token never appears in an error.
import { randomBytes } from "node:crypto";

const API = "https://api.telegram.org";
export const LIMITE_TELEGRAM = 4096;

// The first owner in registry order (the bot owner), with slug and profile; undefined if there is none.
export function donoDoTelegram(pessoas) {
  return Object.entries(pessoas ?? {}).find(([, p]) => p?.dono);
}

// Owner config (the person with `dono: true` in config/pessoas.json). null if the token or `telegram` is missing.
// `grupo` and `topicos` are optional: without them, only "dono" sends.
export function configDoTelegram(ambiente = process.env, pessoas = {}) {
  const token = ambiente.TELEGRAM_BOT_TOKEN;
  if (!token) return null;
  const [, dono] = donoDoTelegram(pessoas) ?? [];
  const tg = dono?.telegram;
  if (!tg) return null;
  return { token, dono: tg.id, grupo: tg.grupo, topicos: { ...tg.topicos } };
}

// Splits the text at the last space/line break before the limit; a word longer than the limit is cut by force.
export function partirTexto(texto, max = LIMITE_TELEGRAM) {
  if (texto.length <= max) return texto ? [texto] : [];
  const partes = [];
  let resto = texto.trimStart();
  while (resto.length > max) {
    const janela = resto.slice(0, max + 1);
    const espaco = janela.search(/\s\S*$/);
    let corte = espaco > 0 ? espaco : max;
    if (espaco <= 0 && /[\ud800-\udbff]/.test(resto[corte - 1])) corte -= 1; // does not split a surrogate pair
    partes.push(resto.slice(0, corte).trimEnd());
    resto = resto.slice(corte).trimStart();
  }
  if (resto) partes.push(resto);
  return partes;
}

// The agent writes Markdown (the direct conversation goes through OpenClaw, which already converts). Here, in cron delivery,
// only the piece routines use: **bold**, [text](https://…) and `code`. Everything else is escaped.
const PECA_MD = /(\*\*[^*\n]+\*\*|\[[^\]\n]+\]\(https?:\/\/[^\s)]+\)|`[^`\n]+`)/;
const escapar = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export function markdownParaHtml(texto) {
  return texto.split(new RegExp(PECA_MD.source, "g")).map((p, i) => {
    if (i % 2 === 0) return escapar(p);
    if (p.startsWith("**")) return `<b>${escapar(p.slice(2, -2))}</b>`;
    if (p.startsWith("`")) return `<code>${escapar(p.slice(1, -1))}</code>`;
    const [, rotulo, url] = /^\[([^\]]+)\]\((.+)\)$/.exec(p);
    return `<a href="${escapar(url)}">${escapar(rotulo)}</a>`;
  }).join("");
}
// Splits with slack when going as HTML: tags add characters after the cut.
const LIMITE_MD = 3500;

function destino(cfg, para, chat) {
  if (para === "dono") return { chat_id: cfg.dono };
  if (para === "pessoa") {
    if (!Number.isSafeInteger(chat) || chat <= 0) throw new Error("destino do Telegram sem chat válido");
    return { chat_id: chat };
  }
  if (para !== "rotinas" && para !== "alertas") throw new Error(`destino do Telegram desconhecido: ${para}`);
  const thread = cfg.topicos?.[para];
  if (cfg.grupo == null || thread == null) throw new Error("grupo do Telegram não configurado");
  return { chat_id: cfg.grupo, message_thread_id: thread };
}

// Sends in sequence; returns the message_ids. The error carries only the HTTP code and Telegram's description.
// Each part has `tempoMs` to answer: a hung api.telegram.org does not hold the alert or the delivery.
// `cru`: third-party text (event routine) always goes as plain text and without link preview: nothing in it becomes a link or bold.
export async function enviarTelegram(cfg, { para, chat, texto, cru = false, botoes = null }, { buscar = fetch, tempoMs = 20_000 } = {}) {
  const base = { ...destino(cfg, para, chat), ...(cru && { link_preview_options: { is_disabled: true } }) };
  const ids = [];
  const comMarkdown = !cru && PECA_MD.test(texto);
  const mandar = async (corpoDoPedido) => {
    let resposta;
    try {
      resposta = await buscar(`${API}/bot${cfg.token}/sendMessage`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(corpoDoPedido),
        signal: AbortSignal.timeout(tempoMs),
      });
    } catch (err) {
      throw new Error(err?.name === "TimeoutError" || err?.name === "AbortError" ? "Telegram: tempo esgotado" : "Telegram: falha de rede");
    }
    return { resposta, corpo: await resposta.json().catch(() => ({})) };
  };
  // `botoes`: [{ texto, dado }] or [{ texto, url }], in one row, under the last piece. A tap on `dado` comes back through the gateway as a message from whoever tapped; `url` opens in their browser.
  const pedacos = partirTexto(texto, comMarkdown ? LIMITE_MD : LIMITE_TELEGRAM);
  for (const [i, parte] of pedacos.entries()) {
    if (botoes?.length && i === pedacos.length - 1) base.reply_markup = { inline_keyboard: [botoes.map((b) => ({ text: b.texto, ...(b.url ? { url: b.url } : { callback_data: b.dado }) }))] };
    let { resposta, corpo } = comMarkdown
      ? await mandar({ ...base, text: markdownParaHtml(parte), parse_mode: "HTML", link_preview_options: { is_disabled: true } })
      : await mandar({ ...base, text: parte });
    // HTML refused (an entity Telegram does not understand): the message goes raw, but it goes.
    if (comMarkdown && resposta.status === 400) ({ resposta, corpo } = await mandar({ ...base, text: parte }));
    if (!resposta.ok) throw new Error(`Telegram ${resposta.status}: ${corpo.description ?? "sem descrição"}`);
    const id = corpo.result?.message_id;
    if (id == null) throw new Error("Telegram: resposta inesperada");
    ids.push(id);
  }
  return { ids };
}

// Asks Telegram who the bot is (getMe): proves the token is valid and the API answers. Never throws; the token
// does not leave here in any case. `bot` is the @username without the at sign.
export async function consultarBot(token, { buscar = fetch, tempoMs = 5_000 } = {}) {
  if (!token) return { conectado: false, bot: null };
  try {
    const resposta = await buscar(`${API}/bot${token}/getMe`, { signal: AbortSignal.timeout(tempoMs) });
    const corpo = await resposta.json().catch(() => ({}));
    if (!resposta.ok || corpo.ok !== true) return { conectado: false, bot: null };
    return { conectado: true, bot: typeof corpo.result?.username === "string" ? corpo.result.username : null };
  } catch {
    return { conectado: false, bot: null };
  }
}

export const TOKEN_BOT = /^\d{5,15}:[A-Za-z0-9_-]{30,80}$/;

// Reads the bot behind the token (getMe). Never throws and never returns the token or the URL (it contains it).
// `motivo: "rede"` means it could not be checked (failing fetch, 429 or 5xx) and says nothing about the token; the rest is "recusado".
export async function lerBot(token, { buscar = fetch, tempoMs = 5_000 } = {}) {
  if (typeof token !== "string" || !TOKEN_BOT.test(token)) return { ok: false, motivo: "formato" };
  try {
    const resposta = await buscar(`${API}/bot${token}/getMe`, { signal: AbortSignal.timeout(tempoMs) });
    if (resposta.status === 429 || resposta.status >= 500) return { ok: false, motivo: "rede" };
    const corpo = await resposta.json().catch(() => ({}));
    const bot = corpo?.result;
    if (!resposta.ok || corpo?.ok !== true || bot?.is_bot !== true || String(bot.id) !== token.split(":")[0]) {
      return { ok: false, motivo: "recusado" };
    }
    return {
      ok: true,
      id: bot.id,
      usuario: typeof bot.username === "string" ? bot.username : null,
      podeCriarBots: bot.can_manage_bots === true,
    };
  } catch {
    return { ok: false, motivo: "rede" };
  }
}

// Suggests a name and @ for an agent's bot: `<id>_<4 letters/digits>_bot`, at most 32 characters, starting with a letter.
export function sugestaoDeBot({ id, nome }, aleatorio = randomBytes) {
  const alfabeto = "abcdefghijklmnopqrstuvwxyz0123456789";
  const sufixo = Array.from(aleatorio(4), (b) => alfabeto[b % alfabeto.length]).join("");
  const fim = `_${sufixo}_bot`;
  let base = String(id ?? "").toLowerCase().replace(/[^a-z0-9]/g, "_").replace(/^[^a-z]+/, "");
  if (!base) base = "agente";
  base = base.slice(0, 32 - fim.length);
  return { nome, usuario: `${base}${fim}` };
}

// Reads the bot's pending messages (getUpdates) to pair the owner's account. `offset` confirms everything before it.
// Messages only: no edit, channel or callback. Never returns the token or the URL (it contains it). Errors by `motivo`:
// "conflito" (another reader on the same bot, 409), "recusado" (token), "rede" (the rest, including the cancelled signal).
export async function lerAtualizacoes(token, { offset, esperaS = 0, buscar = fetch, sinal } = {}) {
  if (typeof token !== "string" || !TOKEN_BOT.test(token)) return { ok: false, motivo: "recusado" };
  const parametros = new URLSearchParams({ timeout: String(Math.max(0, Math.min(50, Math.trunc(esperaS)))), limit: "100", allowed_updates: JSON.stringify(["message"]) });
  if (Number.isSafeInteger(offset)) parametros.set("offset", String(offset));
  try {
    const resposta = await buscar(`${API}/bot${token}/getUpdates?${parametros}`, { signal: sinal ? AbortSignal.any([sinal, AbortSignal.timeout(esperaS * 1000 + 15_000)]) : AbortSignal.timeout(esperaS * 1000 + 15_000) });
    if (resposta.status === 409) return { ok: false, motivo: "conflito" };
    if (resposta.status === 401 || resposta.status === 404) return { ok: false, motivo: "recusado" };
    const corpo = await resposta.json().catch(() => ({}));
    if (!resposta.ok || corpo?.ok !== true || !Array.isArray(corpo.result)) return { ok: false, motivo: "rede" };
    return { ok: true, atualizacoes: corpo.result };
  } catch {
    return { ok: false, motivo: "rede" };
  }
}
