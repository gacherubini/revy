// Pipeline notices: one Telegram line when a card ENTERS pr-pronta or travou, the question, the plan and the reply; with
// `avisarAgente`, the same event also goes to push and the bell (ops/operations/agent-notice.mjs).
import { mascarar, segredosPadrao } from "../common/mask.mjs";
import { ROTULO_DO_EVENTO } from "../operations/agent-notice.mjs";
import { tx, txMotivo, txPergunta } from "../common/text.mjs";
import { nasceuNoChat } from "./cards.mjs";

const LIMITE_MOTIVO = 200;
export const uma = (t) => String(t ?? "").replace(/\s+/g, " ").trim();

// https://<domain>/conversa?abrir=<conversation>, with PAINEL_DOMINIO without spaces and lowercased, as the dashboard reads it. Without a domain: null.
export const linkDoCard = (conversa, env = process.env) => (conversa ? linkDoPainel(`/conversa?abrir=${encodeURIComponent(conversa)}`, env) : null);
export function linkDoPainel(caminho, env = process.env) {
  const dominio = String(env?.PAINEL_DOMINIO ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/+$/, "");
  return dominio && caminho ? `https://${dominio}${caminho}` : null;
}

// A single line: spaces and breaks joined, reason cut at 200 characters. Another state: null.
export function textoDoAviso(card, { link = null, segredos = segredosPadrao() } = {}) {
  const base = `${uma(card?.titulo)} (${uma(card?.repo)})`;
  let texto;
  if (card?.estado === "pr-pronta") texto = tx`PR pronta: ${base}`;
  else if (card?.estado === "travou") {
    // Masks the whole reason before joining and cutting: a secret at the 200 limit leaves no loose prefix.
    let motivo = uma(txMotivo(uma(mascarar(card.motivo, segredos))));
    if (motivo.length > LIMITE_MOTIVO) motivo = `${motivo.slice(0, LIMITE_MOTIVO)}…`;
    texto = tx`Travou: ${base}: ${motivo}`;
  } else return null;
  return link ? `${texto} ${link}` : texto;
}

// The options without the "(Recommended)" mark Claude puts on the preferred one; the preferred one gets "(recomendada)".
const RECOMENDADA = /\s*\((?:recommended|recomendad[oa])\)/gi;
const opcaoDoAviso = (label) => { const t = uma(label); const limpa = uma(t.replace(RECOMENDADA, "")), dita = txPergunta(limpa); return limpa === t ? dita : tx`${dita} (recomendada)`; };

// The card question for the Telegram conversation with the agent's bot: the card, each question with numbered options and how to
// answer. Goes through the agent's bot, where the owner replies directly (site/server/telegram-dashboard.mjs reads the number or the text).
export function textoDaPergunta(card, lista, { link = null } = {}) {
  const perguntas = (Array.isArray(lista) ? lista : []).filter((p) => typeof p?.question === "string" && p.question.trim());
  const varias = perguntas.length > 1;
  const blocos = perguntas.map((p, i) => {
    const opcoes = (Array.isArray(p.options) ? p.options : []).filter((o) => typeof o?.label === "string" && o.label.trim());
    return [`${varias ? `${i + 1}) ` : ""}${txPergunta(uma(p.question))}`, ...opcoes.map((o, k) => `${k + 1}. ${opcaoDoAviso(o.label)}`)].join("\n");
  });
  const algumaOpcao = perguntas.some((p) => Array.isArray(p.options) && p.options.length);
  const como = !algumaOpcao ? tx("Responda aqui.") : varias ? tx("Responda com um número por pergunta (por exemplo: 1, 2) ou escreva.") : tx("Responda com o número ou escreva.");
  return [`Card #${card?.numero}: ${uma(card?.titulo)}`, ...blocos, como, ...(link ? [link] : [])].join("\n\n");
}

/**
 * `depois(antes, depois)` receives the state from before (text) and the card after. Never throws: returns { enviado } or { erro }.
 * With `enviarPeloAgente(card, texto, { foco })` (true if it went through the card agent's bot), a card notice goes through the agent's
 * bot, where the owner answers the card (site/server/telegram-dashboard.mjs); without a bot, or if it fails, it goes through the main bot,
 * as always. `foco: true` only on the plan, question, PR ready or stuck notice: it is what puts the card in focus in the Telegram
 * conversation. The card's speech and the loose line go out with `foco: false` and do not take focus from another card waiting for the owner.
 * `cardDe(conversa)` finds the card of a `dizer`. `ligado(numero)`: the owner's last message to the card came from Telegram
 * (ops/channel/telegram-cards.mjs); only then do the question with the owner watching and the speech answering them go to Telegram.
 * `avisarAgente` (the `avisar` of ops/operations/agent-notice.mjs): after Telegram, which stays the same, the same event goes to
 * push and to the card owner's bell, like that of any agent (see `alemDoTelegram`).
 */
// `caminhoDe(card)`: where the task born in chat opens (path.mjs), or null for the card conversation, which also applies if it fails.
export function criarAvisos({ enviarAoDono, enviarPeloAgente = null, cardDe = null, ligado = () => false, env = process.env, segredos = segredosPadrao, avisarAgente = null, caminhoDe = null } = {}) {
  const caminho = async (card) => { try { return card ? (await caminhoDe?.(card)) ?? null : null; } catch { return null; } };
  const metodos = soTelegram({ enviarAoDono, enviarPeloAgente, cardDe, ligado, env, segredos, caminho, comCaminho: caminhoDe !== null });
  return avisarAgente ? alemDoTelegram(metodos, { avisarAgente, cardDe, segredos, caminho }) : metodos;
}

// The short title of each card event on push and the bell (Telegram has its own, above). Without the conversation text.
const TITULO_DO_EVENTO = {
  "pr-pronta": (c) => tx`PR pronta: ${c.titulo}`,
  travou: (c) => tx`Travou: ${c.titulo}`,
  plano: (c) => tx`Plano pronto para aprovar: ${c.titulo}`,
  pergunta: (c) => tx`Tem uma pergunta: ${c.titulo}`,
  resposta: (c) => tx`Respondeu no card: ${c.titulo}`,
  conferir: (c) => tx`Conferir no ar: ${c.titulo}`,
};

// The push title (locked screen): the event and the card number. The card title only goes in if it is short and is not the start of the
// request (the quick card has the request as its title). Telegram and the bell keep the usual title.
export const TITULO_CURTO_NO_PUSH = 40;
export function tituloDoPushDoCard(card, evento) {
  const rotulo = tx(ROTULO_DO_EVENTO[evento] ?? "Aviso");
  const numero = Number.isSafeInteger(card?.numero) ? ` · card #${card.numero}` : " · card";
  const titulo = uma(card?.titulo), pedido = uma(card?.pedido).toLowerCase();
  const mostra = titulo.length > 0 && titulo.length <= TITULO_CURTO_NO_PUSH && pedido.length > 0 && !pedido.startsWith(titulo.toLowerCase());
  return `${rotulo}${numero}${mostra ? `: ${titulo}` : ""}`;
}

// The card notices also on push and the bell. Telegram goes out first and returns the usual; the rest never changes the result or
// throws. `dizer` only goes beyond Telegram with `{ evento }` (conferir, no-ar); without it, it is a loose line, only on Telegram.
// The agent notice decides the bell: question, plan, PR ready and stuck the bell reads from the card (GET /api/esteira/esperando), the rest goes to For your information.
function alemDoTelegram(metodos, { avisarAgente, cardDe, segredos, caminho }) {
  const limpo = (t) => uma(mascarar(t, segredos()));
  const avisar = async (card, evento, titulo, { noSino = true } = {}) => {
    try {
      if (!card?.conversa) return;
      const link = await caminho(card);
      await avisarAgente({ pessoa: card.pessoa ?? null, agente: card.agente ?? null, evento, titulo: limpo(titulo ?? TITULO_DO_EVENTO[evento]({ titulo: uma(card.titulo) })), tituloDoPush: limpo(tituloDoPushDoCard(card, evento)), conversa: card.conversa, noSino, ...(link && { link, ...(card.origem && { origem: card.origem }) }) });
    } catch { /* courtesy: Telegram already went out */ }
  };
  return {
    ...metodos,
    dizer: async (texto, conversa, { evento = null } = {}) => {
      const r = await metodos.dizer(texto, conversa);
      if (evento && cardDe) { let card = null; try { card = await cardDe(conversa); } catch { card = null; } await avisar(card ? { ...card, conversa: card.conversa ?? conversa } : null, evento, evento === "conferir" ? null : texto); }
      return r;
    },
    depois: async (antes, depois) => {
      const r = await metodos.depois(antes, depois);
      const estadoAntes = typeof antes === "string" ? antes : antes?.estado;
      if (depois?.estado !== estadoAntes && TITULO_DO_EVENTO[depois?.estado] && (depois.estado === "pr-pronta" || depois.estado === "travou")) await avisar(depois, depois.estado);
      return r;
    },
    pergunta: async (card, lista, opcoes = {}) => { const r = await metodos.pergunta(card, lista, opcoes); await avisar(card, "pergunta"); return r; },
    plano: async (card) => { const r = await metodos.plano(card); await avisar(card, "plano"); return r; },
    resposta: async (card, fala) => {
      const r = await metodos.resposta(card, fala);
      if (typeof fala === "string" && fala.trim()) await avisar(card, "resposta", null, { noSino: false });
      return r;
    },
  };
}

function soTelegram({ enviarAoDono, enviarPeloAgente, cardDe, ligado, env, segredos, caminho, comCaminho }) {
  const linkDe = async (card, conversa = card?.conversa) => linkDoPainel(await caminho(card), env) ?? linkDoCard(conversa, env);
  const peloAgente = async (card, texto, foco = false) => {
    if (!card || !enviarPeloAgente) return false;
    try { return (await enviarPeloAgente(card, texto, { foco })) === true; } catch { return false; }
  };
  const ligadoAoTelegram = (card) => { try { return Boolean(card) && ligado(card.numero) === true; } catch { return false; } };
  // Through the card agent's bot, if it has one; otherwise through the main one.
  const enviar = async (card, texto, foco = false) => { if (!(await peloAgente(card, texto, foco))) await enviarAoDono(texto); };
  const comLink = async (texto, card, conversa) => { const limpo = uma(mascarar(texto, segredos())); const link = await linkDe(card, conversa); return link ? `${limpo} ${link}` : limpo; };
  const nunca = async (fn) => { try { return await fn(); } catch (e) { return { erro: String(e?.message ?? e) }; } };
  return {
    // A loose line (it is live, it did not go up) with the card link. Never throws.
    dizer: (texto, conversa) => nunca(async () => {
      let card = null;
      if (cardDe && (enviarPeloAgente || comCaminho)) { try { card = await cardDe(conversa); } catch { card = null; } }
      await enviar(card, await comLink(texto, card, conversa));
      return { enviado: true };
    }),
    depois: (antes, depois) => nunca(async () => {
      const estadoAntes = typeof antes === "string" ? antes : antes?.estado;
      if (depois?.estado === estadoAntes) return { enviado: false };
      const texto = textoDoAviso(depois, { link: await linkDe(depois), segredos: segredos() });
      if (!texto) return { enviado: false };
      await enviar(depois, texto, true);
      return { enviado: true };
    }),
    // The card question. In the background (`emFundo`) it always goes; with the owner watching, only if they operate the card through Telegram.
    // Through the agent's bot it goes with the options; through the main one, the usual line.
    pergunta: (card, lista, { emFundo = false } = {}) => nunca(async () => {
      const noTelegram = ligadoAoTelegram(card);
      if (!emFundo && !noTelegram) return { enviado: false };
      if (await peloAgente(card, mascarar(textoDaPergunta(card, lista, { link: await linkDe(card) }), segredos()), true)) return { enviado: true };
      if (!emFundo) return { enviado: false };
      const texto = (lista ?? []).map((p) => txPergunta(p?.question)).filter(Boolean).join(" ");
      await enviarAoDono(await comLink(tx`Pergunta: ${card?.titulo}: ${texto}`, card));
      return { enviado: true };
    }),
    // The plan waiting for approval, when the owner operates the card through Telegram: they approve or ask for changes there. Only through the agent's bot.
    plano: (card) => nunca(async () => {
      if (!ligadoAoTelegram(card)) return { enviado: false };
      const link = await linkDe(card);
      const como = !nasceuNoChat(card) ? tx`Responda "#${card.numero} aprovar" para seguir, ou "#${card.numero}" e o que mudar.`
        : link ? tx`Abra o plano para ler e aprovar, ou responda "#${card.numero}" e o que mudar.` : tx`Abra o painel para ler o plano e aprovar, ou responda "#${card.numero}" e o que mudar.`;
      const texto = `${tx`Card #${card.numero}: o plano de "${uma(card.titulo)}" está pronto para você aprovar.`}${link ? ` ${link}` : ""}\n\n${como}`;
      return { enviado: await peloAgente(card, mascarar(texto, segredos()), true) };
    }),
    // The agent's speech answering the owner, when they wrote to the card through Telegram. Only through the agent's bot.
    resposta: (card, fala) => nunca(async () => {
      if (!ligadoAoTelegram(card) || typeof fala !== "string" || !fala.trim()) return { enviado: false };
      return { enviado: await peloAgente(card, mascarar(`#${card.numero}: ${fala.trim()}`, segredos())) };
    }),
  };
}
