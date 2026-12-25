// What the owner reads: the notice of what arrived, the rehearsal and the failures. Titles and names were written by strangers:
// one line, no hidden characters, and in the dashboard no Markdown of theirs works.
import { SUJEIRA } from "../comum/invisivel.mjs";
import { tx } from "../comum/texto.mjs";

const oneLine = (text, max) => {
  const t = String(text ?? "").replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, " ").replace(SUJEIRA, "").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};
/** For the dashboard, which reads Markdown: every sign that could mean something is escaped. */
const plain = (text) => text.replace(/[\\`*_{}[\]()<>#+\-.!|~:&@]/g, "\\$&");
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
    return { number: n, ids: list.map((e) => e.id), isPull: pull, title: line, url: last.url, telegram: `${line}\n${last.url}`, conversation: `${said(plain(who), plain(title))}\n\n[${tx("Abrir no GitHub")}](${last.url})` };
  });
}

/** Text to be shown as it is: inside a fence longer than any run of `~` it has. Nothing in it is drawn, loaded or clickable. */
export function inFence(text) {
  const longest = Math.max(2, ...[...String(text).matchAll(/~+/g)].map((m) => m[0].length)), fence = "~".repeat(longest + 1);
  return `${fence}\n${text}\n${fence}`;
}

/** What the agent would do, for the thread's conversation. */
export function rehearsalText({ result, url }) {
  const parts = [`**${tx("Ensaio: nada foi publicado.")}**`];
  if (result.action === "reply") parts.push(tx("Ele responderia:"), inFence(result.text));
  else if (result.action === "ask") parts.push(tx("Ele perguntaria a você:"), inFence(result.text));
  else if (result.action === "nothing") parts.push(tx("Ele não responderia. Motivo:"), inFence(result.text));
  else {
    parts.push(result.verdict === "ready" ? tx("Ele faria este review: pronta.") : tx("Ele faria este review: precisa de mudança."), inFence(result.text));
    if (result.comments.length) parts.push(tx("Comentários nas linhas:"), inFence(result.comments.map((c) => `${c.path}:${c.line}\n${c.text}`).join("\n\n")));
  }
  return [...parts, `[${tx("Abrir no GitHub")}](${url})`].join("\n\n");
}

export function failureNotice(reason, { number = null } = {}) {
  if (reason === "github") return tx("Não estou conseguindo ler o GitHub. Sigo tentando.");
  if (reason === "limit") return tx("A conta do Claude chegou ao limite. Continuo quando ela renovar.");
  if (reason === "gap") return tx("Chegou muita coisa no GitHub enquanto eu estava parado. Recomecei de agora: confira as conversas antigas.");
  return tx`Não consegui cuidar da conversa #${number}. Parei de tentar.`;
}
