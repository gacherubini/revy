// What the owner reads: the notice of what arrived, how each round ended and the failures. Titles and names were written by strangers:
// one line, no hidden characters, and in the dashboard no Markdown of theirs works.
import { SUJEIRA } from "../common/invisible.mjs";
import { tx } from "../common/text.mjs";

export const oneLine = (text, max) => {
  const t = String(text ?? "").replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, " ").replace(SUJEIRA, "").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};
/** For the dashboard, which draws Markdown and has no escape sign: inside inline code nothing else is read. */
const asCode = (text) => `\`${text.replaceAll("`", "'") || " "}\``;
const isPull = (url) => /\/pull\/\d+/.test(url);
export const threadName = (number, pull) => (pull ? tx`PR #${number}` : tx`Issue #${number}`);

/** One notice for each thread with news: { number, ids, isPull, title, url, telegram, conversation }. */
export function noticesOf(events) {
  const threads = new Map();
  for (const e of events) threads.set(e.number, [...(threads.get(e.number) ?? []), e]);
  return [...threads.values()].map((list) => {
    const main = list.find((e) => e.kind !== "comment") ?? list.at(-1), last = list.at(-1), pull = isPull(main.url);
    const who = oneLine(main.author, 40), title = oneLine(main.title, 100), n = main.number;
    const said = (w, t) => {
      const what = main.kind === "comment" ? (pull ? tx`${w} comentou na PR #${n}` : tx`${w} comentou na issue #${n}`) : pull ? tx`${w} abriu a PR #${n}: ${t}` : tx`${w} abriu a issue #${n}: ${t}`;
      return list.length > 1 ? tx`${what} (e mais ${list.length - 1})` : what;
    };
    const line = said(who, title);
    return { number: n, ids: list.map((e) => e.id), isPull: pull, title: line, url: last.url, telegram: `${line}\n${last.url}`, conversation: `${said(asCode(who), asCode(title))}\n\n[${tx("Abrir no GitHub")}](${last.url})` };
  });
}

/** A single notice for a burst: how many threads have news and where to see them. */
export function burstNotice(events, repo) {
  const title = tx`${new Set(events.map((e) => e.number)).size} conversas com novidade no GitHub`;
  return { ids: events.map((e) => e.id), title, telegram: `${title}\nhttps://github.com/${repo}/issues?q=sort%3Aupdated-desc` };
}

/**
 * Text to be shown as it is, in a code block. The dashboard looks for its button and routine blocks in the whole message, and
 * closes a block at any ```: so the ones of the text become ''', and nothing in it is drawn, loaded or clickable.
 */
const inFence = (text) => `\`\`\`\n${String(text).replace(/`{3,}/g, "'''")}\n\`\`\``;

/** Why a message that was ready didn't go out (publish.mjs). */
const HELD = {
  "new-commit": () => tx("Não publiquei: entrou commit novo enquanto eu revisava. Reviso de novo."),
  closed: () => tx("Não publiquei: a PR já foi fechada."),
  "owner-answered": () => tx("Não publiquei: você já respondeu."),
  taken: () => tx("Não publiquei: não consegui reservar esta issue para uma pessoa só. Decida você."),
  stopped: () => tx("Não publiquei: você parou este agente antes."),
  key: () => tx("Não publiquei: o GitHub recusou a chave deste agente. Troque a chave em Configurar."),
};

/**
 * How a round ended, for the thread's conversation. `how`: `rehearsal` (nothing goes out), `published`, `quiet` (working, with nothing to
 * publish) or a key of HELD.
 */
export function roundText({ result, url, how = "rehearsal" }) {
  const { action } = result, ready = result.verdict === "ready", held = HELD[how]?.(), out = how === "published";
  const parts = how === "rehearsal" ? [`**${tx("Ensaio: nada foi publicado.")}**`] : held ? [`**${held}**`] : [];
  const did = how === "rehearsal" || held;
  if (action === "ask") parts.push(did ? tx("Ele perguntaria a você:") : `**${tx("Preciso de você:")}**`);
  else if (action === "nothing") parts.push(did ? tx("Ele não responderia. Motivo:") : tx("Não precisou de resposta. Motivo:"));
  else if (action === "reply") parts.push(out ? `**${tx("Respondi no GitHub:")}**` : tx("Ele responderia:"));
  else parts.push(out ? `**${ready ? tx("Revisei no GitHub: pronta.") : tx("Revisei no GitHub: precisa de mudança.")}**` : ready ? tx("Ele faria este review: pronta.") : tx("Ele faria este review: precisa de mudança."));
  parts.push(inFence(result.text));
  if (action === "review" && result.comments.length) parts.push(tx("Comentários nas linhas:"), inFence(result.comments.map((c) => `${c.path}:${c.line}\n${c.text}`).join("\n\n")));
  return [...parts, `[${tx("Abrir no GitHub")}](${url})`].join("\n\n");
}

export const askNotice = ({ number, isPull: pull }) => (pull ? tx`Preciso de você na PR #${number}` : tx`Preciso de você na issue #${number}`);
/** The owner asked for this thread in the chat. */
export function askedNotice({ number, isPull: pull, action }) {
  const thread = threadName(number, pull);
  return action === "reply" ? tx`${thread}: respondi, como você pediu.` : action === "review" ? tx`${thread}: revisei, como você pediu.` : tx`${thread}: olhei, como você pediu, e nada saiu no GitHub.`;
}
/** What only the owner can do after a review: merge, or let the tests run. Null: nothing. */
export function reviewNotice({ number, verdict, tests }) {
  if (tests === "waiting") return verdict === "ready" ? tx`PR #${number}: revisei e está boa. Falta você liberar os testes.` : tx`PR #${number}: os testes esperam você liberar.`;
  if (verdict !== "ready") return null;
  return tests === "green" ? tx`PR #${number} está pronta para juntar: revisada e com os testes verdes.` : tx`PR #${number}: revisei e está boa. Confira os testes antes de juntar.`;
}

export function failureNotice(reason, { number = null } = {}) {
  if (reason === "github") return tx("Não estou conseguindo ler o GitHub. Sigo tentando.");
  if (reason === "limit") return tx("A conta do Claude chegou ao limite. Continuo quando ela renovar.");
  if (reason === "rounds") return tx("Cheguei ao limite de conversas que cuido por hoje no GitHub. O resto fica na fila.");
  if (reason === "key") return tx("O GitHub recusou a chave do agente. Voltei a só ensaiar: troque a chave em Configurar.");
  if (reason === "thread") return tx`Já respondi muitas vezes hoje na conversa #${number}. Dê uma olhada: não respondo mais lá até amanhã.`;
  if (reason === "gap") return tx("Chegou muita coisa no GitHub enquanto eu estava parado. Recomecei de agora: confira as conversas antigas.");
  return tx`Não consegui cuidar da conversa #${number}. Parei de tentar.`;
}
