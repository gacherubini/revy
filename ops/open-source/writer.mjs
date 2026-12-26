// The only code of this agent that writes to GitHub, with the agent's own key (key.mjs): a comment, a review that is always just a
// comment, and who an issue belongs to. There is no merge, approval, edit or delete here, and the key can't do them either.
import { repoValido } from "../pipeline/config.mjs";

const TIMEOUT_MS = 30_000, MAX_JSON = 2 * 1024 * 1024;
const fail = (message, extra = {}) => Object.assign(new Error(message), extra);

/** Marks what this agent wrote, since the account is the owner's. GitHub doesn't show it. */
const MARK = /\s*<!-- revy-round:(\d{1,15}) -->\s*$/;
export const markOf = (body) => { const m = MARK.exec(String(body ?? "")); return m ? Number(m[1]) : null; };
const SIGNATURES = { en: "_Written by this project's AI assistant. A maintainer follows the thread too._", pt: "_Escrito pelo assistente de IA do projeto. Um mantenedor também acompanha a conversa._" };
const inPortuguese = (text) => (text.match(/(?<!\p{L})(?:não|você|está|também|obrigad[oa]|já|só)(?!\p{L})|(?:ção|ções)(?!\p{L})/giu)?.length ?? 0) >= 2;
export const sign = (text, round) => `${text.trimEnd()}\n\n${SIGNATURES[inPortuguese(text) ? "pt" : "en"]}\n\n<!-- revy-round:${round} -->`;
/** The text as the agent wrote it. */
export const unsign = (body) => { let t = String(body).replace(MARK, ""); for (const s of Object.values(SIGNATURES)) if (t.endsWith(s)) t = t.slice(0, -s.length); return t.trimEnd(); };

export function createWriter({ repo, token, fetchImpl = fetch }) {
  const slug = repoValido(repo);
  if (!slug) throw fail("invalid repository", { status: 400 });
  const number = (n) => { if (!Number.isSafeInteger(n) || n < 1) throw fail("invalid number", { status: 400 }); return n; };

  /** `unsure`: GitHub may have taken it. Whoever called has to look before trying again. */
  async function post(path, body) {
    let r;
    // The network error may quote the request: a fixed one goes out, without `cause`.
    try {
      r = await fetchImpl(`https://api.github.com/repos/${slug}${path}`, { method: "POST", redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: "application/vnd.github+json", "content-type": "application/json", "x-github-api-version": "2022-11-28", "user-agent": "revy-agents", authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
    } catch { throw fail("GitHub didn't answer", { status: 503, unsure: true }); }
    if (r.status >= 200 && r.status < 300) {
      try { const text = await r.text(); if (text.length > MAX_JSON) throw 0; return JSON.parse(text); } catch { throw fail("GitHub's answer was cut", { status: 502, unsure: true }); }
    }
    await r.body?.cancel().catch(() => {});
    const after = Number(r.headers.get("retry-after")), reset = Number(r.headers.get("x-ratelimit-reset"));
    if (r.status === 429 || (r.status === 403 && (after > 0 || r.headers.get("x-ratelimit-remaining") === "0"))) throw fail("GitHub's limit", { status: 429, rateLimitedUntil: after > 0 ? Date.now() + after * 1000 : reset > 0 ? reset * 1000 : Date.now() + 60_000 });
    throw fail(`GitHub answered ${r.status}`, { status: r.status, unsure: r.status >= 500, badKey: r.status === 401 || r.status === 403 });
  }
  const sent = (r) => ({ id: Number(r?.id) || null, url: typeof r?.html_url === "string" && r.html_url.startsWith(`https://github.com/${slug}/`) && !/\s/.test(r.html_url) ? r.html_url : null });

  return {
    comment: async (n, body) => sent(await post(`/issues/${number(n)}/comments`, { body })),
    review: async (n, { commit, body, comments = [] }) => {
      if (!/^[0-9a-f]{40}$/i.test(commit)) throw fail("invalid commit", { status: 400 });
      return sent(await post(`/pulls/${number(n)}/reviews`, { commit_id: commit, event: "COMMENT", body, comments: comments.map((c) => ({ path: c.path, line: c.line, side: "RIGHT", body: c.body })) }));
    },
    /** Whether the issue is `person`'s after asking. */
    assign: async (n, person) => {
      if (typeof person !== "string" || !/^[a-z\d][a-z\d-]{0,38}$/i.test(person)) throw fail("invalid person", { status: 400 });
      const r = await post(`/issues/${number(n)}/assignees`, { assignees: [person] });
      return (r?.assignees ?? []).some((a) => String(a?.login).toLowerCase() === person.toLowerCase());
    },
  };
}
