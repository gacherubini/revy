// The GitHub client of the open source agent. It only reads: every request is a GET, inside one repository, to a fixed host.
// The token stays here: it goes in the header and never in an error, a log or what the model receives.
// What comes back was written by strangers: it is data, cut to size, and what was cut is said (`truncated`).
import { repoValido } from "../pipeline/config.mjs";
import { escapar } from "../common/util.mjs";
import { temInvisivel } from "../common/invisible.mjs";
import { markOf, unsign } from "./writer.mjs";

const API = "https://api.github.com", PER_PAGE = 100, TIMEOUT_MS = 30_000;
/** How many open pull requests one check looks at closely (4 requests each). The cache has to hold them all, or nothing in it is ever used. */
export const PULLS_PER_CHECK = 30;
const MAX_JSON = 20 * 1024 * 1024, MAX_LOG = 40 * 1024 * 1024, MAX_CACHE = 4 * PULLS_PER_CHECK + 80, MAX_CACHED = 512 * 1024;
// The token is the server's: this much of its hourly limit is left for the rest of the engine.
const RESERVE = 1_000;
const MAX_PAGES = 10, MAX_FILE_PAGES = 30;
const MAX_BODY = 8_000, MAX_THREAD = 80_000, MAX_DIFF = 250_000, MAX_PATCH = 60_000, MAX_FILE = 100_000, MAX_LOG_TAIL = 20_000, MAX_ENTRIES = 500, MAX_LOGS = 3;
const SHA = /^[0-9a-f]{40}$/i;
// Where GitHub keeps the logs of Actions. Anywhere else isn't followed.
const LOG_HOST = /(?:^|\.)(?:blob\.core\.windows\.net|actions\.githubusercontent\.com)$/;

const fail = (message, extra = {}) => Object.assign(new Error(message), extra);
const time = (v) => { const t = Date.parse(v); return Number.isFinite(t) ? t : 0; };
const login = (user) => (typeof user?.login === "string" ? user.login : "ghost");
export const isBot = (user) => user?.type === "Bot" || /\[bot\]$/i.test(user?.login ?? "");
const cut = (text, max) => { const t = String(text ?? ""); return t.length > max ? { text: t.slice(0, max), truncated: true } : { text: t, truncated: false }; };

function exactNumber(n) { if (!Number.isSafeInteger(n) || n < 1) throw fail("invalid issue or pull request number", { status: 400 }); return n; }
function exactSha(s) { if (typeof s !== "string" || !SHA.test(s)) throw fail("invalid commit", { status: 400 }); return s; }

/** A path inside the repository, encoded piece by piece. Nothing that climbs, hides characters or opens a query. */
function encodePath(path) {
  const bad = () => fail("invalid path: use a path inside the repository, like src/index.js", { status: 400 });
  if (typeof path !== "string" || path === "" || path.length > 500 || path.includes("\\") || /[\n\t?#]/.test(path) || temInvisivel(path)) throw bad();
  const parts = path.split("/");
  if (parts.some((p) => p === "" || p === "." || p === "..")) throw bad();
  return parts.map(encodeURIComponent).join("/");
}

/** The search text as one phrase: no quote or backslash of its own, so it can't close the phrase and add `repo:`. */
function phrase(text) {
  const t = typeof text === "string" ? text.replace(/["\\]/g, " ").replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim() : "";
  if (!t || t.length > 200) throw fail("search for a text of 1 to 200 characters", { status: 400 });
  return `"${t}"`;
}

/** The body as bytes, up to `max`. With `tail`, reads on and keeps the end. */
async function readBytes(response, max, { tail = 0 } = {}) {
  const parts = []; let kept = 0, total = 0;
  for await (const chunk of response.body ?? []) {
    total += chunk.length; kept += chunk.length; parts.push(chunk);
    if (total > max) { if (!tail) throw fail("GitHub sent more than the engine reads", { status: 502 }); break; }
    while (tail && parts.length > 1 && kept - parts[0].length >= tail) kept -= parts.shift().length;
  }
  return { bytes: Buffer.concat(parts), total };
}

/** `budget`: what is left of the token's limit, { remaining, reset }. Whoever uses the same token shares the same object. */
export function createGithub({ repo, token, fetchImpl = fetch, cache = new Map(), budget = {} }) {
  const slug = repoValido(repo);
  if (!slug) throw fail("invalid repository", { status: 400 });
  const base = `/repos/${slug}`, web = `https://github.com/${slug}`;

  async function send(path, query, headers) {
    // The search has a small limit of its own.
    if (!path.startsWith("/search/") && budget.remaining < RESERVE && budget.reset > Date.now()) throw fail("GitHub's limit is almost over: the rest is for the other parts of the server", { status: 429, rateLimitedUntil: budget.reset });
    const url = new URL(API + path);
    for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
    let r;
    // The network error may quote the request: a fixed one goes out, without `cause`.
    try {
      r = await fetchImpl(url.href, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "revy-agents", authorization: `Bearer ${token}`, ...headers } });
    } catch { throw fail("GitHub didn't answer", { status: 503 }); }
    const remaining = r.headers.get("x-ratelimit-remaining"), reset = Number(r.headers.get("x-ratelimit-reset"));
    if (r.headers.get("x-ratelimit-resource") === "core" && remaining !== null && reset > 0) Object.assign(budget, { remaining: Number(remaining), reset: reset * 1000 });
    return r;
  }
  function refuse(r) {
    const reset = Number(r.headers.get("x-ratelimit-reset")), after = Number(r.headers.get("retry-after"));
    const limited = (r.status === 403 || r.status === 429) && (r.headers.get("x-ratelimit-remaining") === "0" || after > 0 || r.status === 429);
    const until = after > 0 ? Date.now() + after * 1000 : reset > 0 ? reset * 1000 : Date.now() + 60_000;
    return fail(`GitHub answered ${r.status}`, { status: r.status, ...(limited && { rateLimitedUntil: until }) });
  }
  // A page that didn't change answers 304, which doesn't count against the rate limit.
  async function get(path, query = {}) {
    const key = `${path}?${new URLSearchParams(query)}`, known = cache.get(key);
    const r = await send(path, query, known ? { "if-none-match": known.etag } : {});
    if (r.status === 304 && known) { cache.delete(key); cache.set(key, known); return known.data; }
    if (r.status !== 200) { await r.body?.cancel().catch(() => {}); throw refuse(r); }
    let data, size;
    try { const { bytes, total } = await readBytes(r, MAX_JSON); size = total; data = JSON.parse(bytes.toString("utf8")); } catch (e) { throw e?.status ? e : fail("GitHub sent something that isn't JSON", { status: 502 }); }
    const etag = r.headers.get("etag");
    if (etag && size <= MAX_CACHED) { cache.set(key, { etag, data }); if (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value); }
    return data;
  }
  /** Every item, page by page. `until(item)`: the first item that is already known ends the reading (list in descending order). */
  async function all(path, query = {}, { until = null, maxPages = MAX_PAGES, partial = false } = {}) {
    const items = [];
    for (let page = 1; page <= maxPages; page++) {
      const list = await get(path, { ...query, per_page: String(PER_PAGE), page: String(page) });
      if (!Array.isArray(list)) throw fail("GitHub sent an unexpected list", { status: 502 });
      const stop = until ? list.findIndex(until) : -1;
      items.push(...(stop < 0 ? list : list.slice(0, stop)));
      if (stop >= 0 || list.length < PER_PAGE) return { items, more: false };
    }
    if (!partial) throw fail("too many items since the last reading", { status: 502, tooMany: true });
    return { items, more: true };
  }
  // The agent writes with the owner's account: its messages carry a mark, which only counts in what that account wrote.
  let me = null;
  const roundOf = (x) => (me !== null && login(x.user).toLowerCase() === me ? markOf(x.body) : null);
  const link = (v, fallback) => (typeof v === "string" && v.startsWith(`${web}/`) && !/\s/.test(v) ? v : fallback);
  const numberIn = (url) => { const n = Number(/\/(\d{1,12})$/.exec(String(url ?? ""))?.[1]); return Number.isSafeInteger(n) && n > 0 ? n : null; };
  const author = (x) => ({ author: login(x.user), bot: isBot(x.user) });

  const issueOf = (i) => ({ number: i.number, title: String(i.title ?? ""), ...author(i), createdAt: time(i.created_at), isPull: Boolean(i.pull_request), url: link(i.html_url, `${web}/issues/${i.number}`) });
  const commentOf = (c, url) => { const number = numberIn(url); return { id: c.id, number, ...author(c), round: roundOf(c), createdAt: time(c.created_at), url: link(c.html_url, `${web}/issues/${number}`) }; };
  const pullOf = (p) => ({ number: p.number, title: String(p.title ?? ""), ...author(p), createdAt: time(p.created_at), updatedAt: time(p.updated_at), state: p.state, draft: p.draft === true, merged: p.merged === true, mergeable: typeof p.mergeable === "boolean" ? p.mergeable : null, headSha: exactSha(p.head?.sha), baseSha: exactSha(p.base?.sha), baseRef: String(p.base?.ref ?? ""), url: link(p.html_url, `${web}/pull/${p.number}`) });

  const pull = async (n) => pullOf(await get(`${base}/pulls/${exactNumber(n)}`));

  async function jobLog(id) {
    const r = await send(`${base}/actions/jobs/${exactNumber(id)}/logs`, {}, {});
    await r.body?.cancel().catch(() => {});
    let to = null;
    try { to = new URL(r.headers.get("location")); } catch { /* no place to go */ }
    if (r.status !== 302 || to?.protocol !== "https:" || !LOG_HOST.test(to.hostname)) return null;
    // The signed address goes without the token, and doesn't redirect again.
    const log = await fetchImpl(to.href, { method: "GET", redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (log.status !== 200) { await log.body?.cancel().catch(() => {}); return null; }
    const { bytes, total } = await readBytes(log, MAX_LOG, { tail: MAX_LOG_TAIL });
    return { log: bytes.toString("utf8").slice(-MAX_LOG_TAIL), logTruncated: total > MAX_LOG_TAIL };
  }

  return {
    viewer: async () => { const u = await get("/user"); if (typeof u?.login !== "string") throw fail("GitHub didn't say who the token belongs to", { status: 502 }); me = u.login.toLowerCase(); return u.login; },

    // What arrived, for the check. `since`: ms; the item's creation decides, not its last edit.
    async issues({ since }) {
      const { items } = await all(`${base}/issues`, { state: "all", sort: "created", direction: "desc" }, { until: (i) => time(i.created_at) < since });
      return items.map(issueOf);
    },
    async comments({ since }) {
      const { items } = await all(`${base}/issues/comments`, { sort: "created", direction: "desc", since: new Date(since).toISOString() }, { until: (c) => time(c.created_at) < since });
      return items.map((c) => commentOf(c, c.issue_url)).filter((c) => c.number);
    },
    async lineComments({ since }) {
      const { items } = await all(`${base}/pulls/comments`, { sort: "created", direction: "desc", since: new Date(since).toISOString() }, { until: (c) => time(c.created_at) < since });
      return items.map((c) => commentOf(c, c.pull_request_url)).filter((c) => c.number);
    },
    async reviews(n) {
      const { items } = await all(`${base}/pulls/${exactNumber(n)}/reviews`);
      return items.filter((r) => r.state !== "PENDING").map((r) => ({ ...commentOf(r, r.pull_request_url), number: n, createdAt: time(r.submitted_at), state: r.state, empty: !String(r.body ?? "").trim() }));
    },
    async openIssues() {
      const { items } = await all(`${base}/issues`, { state: "open", sort: "created", direction: "desc" }, { partial: true });
      return items.map(issueOf).filter((i) => !i.isPull);
    },
    async openPulls() {
      const { items } = await all(`${base}/pulls`, { state: "open", sort: "created", direction: "desc" });
      return items.map(pullOf);
    },
    pull,
    mainBranch: async () => String((await get(base))?.default_branch ?? ""),
    /** The newest commit of the main branch. */
    mainSha: async () => exactSha((await get(`${base}/commits/HEAD`))?.sha),

    /** Everyone's messages in a thread, oldest first: { author, round, createdAt, url }. `round`: the one that wrote it, when it was this agent. */
    async messages(n, isPull) {
      const items = async (path) => (await all(`${base}/${path}`, {}, { partial: true })).items;
      const [comments, reviews, lines] = await Promise.all([items(`issues/${exactNumber(n)}/comments`), isPull ? items(`pulls/${n}/reviews`) : [], isPull ? items(`pulls/${n}/comments`) : []]);
      return [...comments.map((c) => commentOf(c, c.issue_url)), ...reviews.filter((r) => r.state !== "PENDING").map((r) => ({ ...commentOf(r, r.pull_request_url), createdAt: time(r.submitted_at) })), ...lines.map((c) => commentOf(c, c.pull_request_url))]
        .sort((a, b) => a.createdAt - b.createdAt);
    },
    /** Who can be mentioned in a thread: who opened it, who it belongs to and who wrote in it. */
    async people(n, isPull) {
      const [i, said] = await Promise.all([get(`${base}/issues/${exactNumber(n)}`), this.messages(n, isPull)]);
      return [...new Set([login(i.user), ...(i.assignees ?? []).map(login), ...said.map((m) => m.author)])];
    },
    /** Whether an issue can be given to someone: open, with no one on it but `person` and no pull request of others that closes it. */
    async isFree(n, person) {
      const i = await get(`${base}/issues/${exactNumber(n)}`), theirs = (x) => login(x.user ?? x).toLowerCase() !== person.toLowerCase();
      if (i.pull_request || i.state !== "open" || (i.assignees ?? []).some((a) => theirs({ user: a }))) return false;
      const { items } = await all(`${base}/pulls`, { state: "open", sort: "created", direction: "desc" }), closes = new RegExp(`\\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\\s+(?:${escapar(slug)})?#${n}\\b`, "i");
      return !items.some((p) => theirs(p) && closes.test(String(p.body ?? "")));
    },

    /** What a round needs before it starts. `baseSha`: the code as it is without the pull request; in an issue, the main branch now. */
    async about(n) {
      const i = await get(`${base}/issues/${exactNumber(n)}`), p = i.pull_request ? await pull(n) : null;
      const baseSha = p ? p.baseSha : await this.mainSha();
      return { number: n, title: p?.title ?? String(i.title ?? ""), isPull: Boolean(p), open: (p ?? i).state === "open", headSha: p?.headSha ?? null, baseSha };
    },

    /** The conversation of an issue or PR, oldest first, cut to what fits in a prompt. */
    async thread(n) {
      const i = await get(`${base}/issues/${exactNumber(n)}`);
      const isPull = Boolean(i.pull_request);
      const [comments, p, reviews, lines] = await Promise.all([
        all(`${base}/issues/${n}/comments`, {}, { partial: true }),
        isPull ? pull(n) : null,
        isPull ? all(`${base}/pulls/${n}/reviews`, {}, { partial: true }) : { items: [], more: false },
        isPull ? all(`${base}/pulls/${n}/comments`, {}, { partial: true }) : { items: [], more: false },
      ]);
      let left = MAX_THREAD, truncated = comments.more || reviews.more || lines.more;
      const text = (v) => { const c = cut(v, Math.min(MAX_BODY, left)); left -= c.text.length; truncated ||= c.truncated; return c.text; };
      const said = (c, at = c.created_at) => ({ ...author(c), at: String(at ?? ""), ...(roundOf(c) === null ? { text: text(c.body) } : { you: true, text: text(unsign(c.body)) }) });
      const body = text(i.body);
      // When it doesn't fit, the newest matter more: the space is spent from the end.
      const newestFirst = (items, map) => [...items].reverse().map(map).reverse();
      const out = { number: n, isPull, title: cut(i.title, 300).text, state: String(i.state), ...author(i), createdAt: String(i.created_at ?? ""), text: body,
        labels: (i.labels ?? []).map((l) => String(l?.name ?? l)).slice(0, 30), assignees: (i.assignees ?? []).map(login).slice(0, 30),
        comments: newestFirst(comments.items, (c) => said(c)),
        ...(p && { draft: p.draft, merged: p.merged, headSha: p.headSha, baseSha: p.baseSha, baseRef: p.baseRef,
          reviews: newestFirst(reviews.items.filter((r) => r.state !== "PENDING"), (r) => ({ ...said(r, r.submitted_at), state: r.state, commit: r.commit_id })),
          lineComments: newestFirst(lines.items, (c) => ({ ...said(c), path: String(c.path ?? ""), line: c.line ?? c.original_line ?? null })) }) };
      return { ...out, truncated };
    },

    /** The changed files of PR `n` at commit `sha`. A commit that arrives in the middle is an error with `newCommit`. */
    async changes(n, sha) {
      exactSha(sha);
      const same = async () => { if ((await pull(n)).headSha !== sha) throw fail("the pull request has a new commit: this review is out of date", { status: 409, newCommit: true }); };
      await same();
      const { items, more } = await all(`${base}/pulls/${n}/files`, {}, { maxPages: MAX_FILE_PAGES, partial: true });
      await same();
      let left = MAX_DIFF, truncated = more;
      const files = items.map((f) => {
        const row = { path: String(f.filename), status: String(f.status), additions: f.additions ?? 0, deletions: f.deletions ?? 0, ...(f.previous_filename && { previousPath: String(f.previous_filename) }) };
        // GitHub leaves the patch out of big files: with changed lines and no patch, somebody has to look at it.
        if (typeof f.patch !== "string") { if (row.additions + row.deletions > 0) { truncated = true; return { ...row, cut: true }; } return row; }
        const c = cut(f.patch, Math.max(0, Math.min(MAX_PATCH, left)));
        left -= c.text.length; truncated ||= c.truncated;
        return { ...row, patch: c.text, ...(c.truncated && { cut: true }) };
      });
      return { files, truncated };
    },

    async file(path, sha) {
      const safe = encodePath(path);
      const f = await get(`${base}/contents/${safe}`, { ref: exactSha(sha) });
      if (Array.isArray(f)) return { path, entries: f.slice(0, MAX_ENTRIES).map((e) => ({ path: String(e.path), type: String(e.type), size: e.size ?? 0 })), truncated: f.length > MAX_ENTRIES };
      if (f?.type !== "file") throw fail(`this path is a ${f?.type === "symlink" ? "link" : "submodule"}, not a file`, { status: 400 });
      if (f.encoding !== "base64") throw fail("this file is too big to read", { status: 400 });
      const bytes = Buffer.from(String(f.content ?? ""), "base64");
      if (bytes.includes(0)) throw fail("this file is binary", { status: 400 });
      return { path, ...cut(bytes.toString("utf8"), MAX_FILE) };
    },

    /**
     * The tests of a commit: green | failed | running | waiting (for the owner to let them run) | absent.
     * No test, or all of them skipped, is `absent`: it is never green.
     */
    async tests(sha, { logs = false } = {}) {
      exactSha(sha);
      const [runs, status, workflows] = await Promise.all([
        get(`${base}/commits/${sha}/check-runs`, { per_page: String(PER_PAGE) }), get(`${base}/commits/${sha}/status`, { per_page: String(PER_PAGE) }), get(`${base}/actions/runs`, { head_sha: sha, per_page: String(PER_PAGE) }),
      ]);
      const ofCheck = (c) => (c.status !== "completed" ? (c.status === "waiting" ? "waiting" : "running") : c.conclusion === "success" ? "green" : ["skipped", "neutral"].includes(c.conclusion) ? "skipped" : c.conclusion === "action_required" ? "waiting" : "failed");
      const checks = [
        ...(runs.check_runs ?? []).map((c) => ({ id: c.app?.slug === "github-actions" ? c.id : null, name: cut(c.name, 200).text, state: ofCheck(c) })),
        ...(status.statuses ?? []).map((s) => ({ id: null, name: cut(s.context, 200).text, state: s.state === "success" ? "green" : s.state === "pending" ? "running" : "failed" })),
        // The workflow run appears before its checks, and is the one that waits for the owner's approval.
        ...(workflows.workflow_runs ?? []).filter((w) => w.status !== "completed" || w.conclusion === "action_required").map((w) => ({ id: null, name: cut(w.name, 200).text, state: ofCheck(w) })),
      ];
      const missing = (runs.total_count ?? 0) > (runs.check_runs ?? []).length;
      const has = (s) => checks.some((c) => c.state === s);
      const state = has("failed") ? "failed" : has("waiting") ? "waiting" : has("running") || missing ? "running" : has("green") ? "green" : "absent";
      const seen = [];
      let read = 0;
      for (const { id, ...c } of checks) {
        if (!logs || c.state !== "failed" || id === null || read >= MAX_LOGS) { seen.push(c); continue; }
        read++;
        seen.push({ ...c, log: null, ...(await jobLog(id).catch(() => null)) });
      }
      return { state, checks: seen };
    },

    async searchCode(text) {
      const r = await get("/search/code", { q: `${phrase(text)} repo:${slug}`, per_page: "30" });
      return { results: (r.items ?? []).filter((x) => String(x.repository?.full_name).toLowerCase() === slug.toLowerCase()).map((x) => ({ path: String(x.path) })) };
    },
    async searchThreads(text, kind) {
      if (!["issues", "pulls"].includes(kind)) throw fail("kind is issues or pulls", { status: 400 });
      const r = await get("/search/issues", { q: `${phrase(text)} repo:${slug} is:${kind === "pulls" ? "pr" : "issue"}`, per_page: "30" });
      return { results: (r.items ?? []).filter((x) => String(x.repository_url).toLowerCase() === `${API}${base}`.toLowerCase()).map((x) => ({ number: x.number, title: cut(x.title, 300).text, state: String(x.state), author: login(x.user) })) };
    },
  };
}
