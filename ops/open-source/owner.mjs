// What only the owner can ask for, by pressing a button (requests.mjs): merging a reviewed commit and letting the stopped tests of a
// commit run. It uses the server's own GitHub login, never the agent's key, and no round or tool can reach it.
import { repoValido } from "../pipeline/config.mjs";

const TIMEOUT_MS = 30_000, MAX_JSON = 5 * 1024 * 1024, MAX_PAGES = 5;
const fail = (message, extra = {}) => Object.assign(new Error(message), extra);
const exact = (ok, value, what) => { if (!ok) throw fail(`invalid ${what}`, { status: 400 }); return value; };
const number = (n) => exact(Number.isSafeInteger(n) && n > 0, n, "number");
const commit = (s) => exact(typeof s === "string" && /^[0-9a-f]{40}$/i.test(s), s, "commit");

export function createOwner({ repo, token, fetchImpl = fetch }) {
  const slug = repoValido(repo);
  if (!slug) throw fail("invalid repository", { status: 400 });

  /** `unsure`: GitHub may have done it. The fixed messages never quote the request, which carries the login. */
  async function send(method, path, body) {
    let r;
    try {
      r = await fetchImpl(`https://api.github.com/repos/${slug}${path}`, { method, redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: "application/vnd.github+json", "content-type": "application/json", "x-github-api-version": "2022-11-28", "user-agent": "revy-agents", authorization: `Bearer ${token}` }, ...(body && { body: JSON.stringify(body) }) });
    } catch { throw fail("GitHub didn't answer", { status: 503, unsure: true }); }
    if (r.status < 200 || r.status >= 300) {
      await r.body?.cancel().catch(() => {});
      throw fail(`GitHub answered ${r.status}`, { status: r.status, unsure: r.status >= 500 });
    }
    try { const text = await r.text(); if (text.length > MAX_JSON) throw 0; return text ? JSON.parse(text) : {}; } catch { throw fail("GitHub's answer was cut", { status: 502, unsure: true }); }
  }

  return {
    async merge(n, sha) {
      const r = await send("PUT", `/pulls/${number(n)}/merge`, { sha: commit(sha), merge_method: "merge" });
      if (r.merged !== true) throw fail("GitHub didn't say it merged", { status: 502, unsure: true });
    },
    /** The ids of the workflow runs of `sha` that wait for someone to approve them. */
    async blockedRuns(sha) {
      commit(sha);
      const found = [];
      for (let page = 1; page <= MAX_PAGES; page++) {
        const list = (await send("GET", `/actions/runs?head_sha=${sha}&per_page=100&page=${page}`)).workflow_runs ?? [];
        found.push(...list.filter((w) => w.conclusion === "action_required" && w.head_sha === sha && String(w.repository?.full_name).toLowerCase() === slug.toLowerCase()).map((w) => w.id));
        if (list.length < 100) break;
      }
      return found;
    },
    approve: async (id) => { await send("POST", `/actions/runs/${number(id)}/approve`); },
  };
}
