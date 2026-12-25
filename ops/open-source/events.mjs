// What arrived since the last reading. Reads GitHub through the client and decides; saving is up to the store.
import { PULLS_PER_CHECK } from "./github.mjs";

const OVERLAP_MS = 10 * 60_000;

const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

/**
 * `saved`: { baseline, cursor, heads } or null (first reading, which only takes note of what is there).
 * Returns { events, answered, next }: `answered` is { thread: when the owner last replied there }.
 * Reviews and tests cost requests for each pull request: only the ones that moved last are looked at. The others keep what was
 * known, with `tests: null` when they were never looked at; their commits and comments come in the lists and are never missed.
 * Throws if any read fails; then nothing is saved and the next check reads it all again.
 */
export async function detect({ gh, saved, owner, now }) {
  const watched = (x) => !x.bot && !same(x.author, owner);
  const pulls = await gh.openPulls(), theirs = pulls.filter(watched);
  const near = new Set([...pulls].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)).slice(0, PULLS_PER_CHECK));
  const testsOf = async (p, before = null) => (near.has(p) ? (await gh.tests(p.headSha)).state : before?.sha === p.headSha ? before.tests : null);

  if (!saved) {
    const heads = {};
    for (const p of theirs) if (!p.draft) heads[p.number] = { sha: p.headSha, tests: await testsOf(p) };
    return { events: [], answered: {}, next: { baseline: now, cursor: now, heads } };
  }

  // GitHub may show an item late, and its clock isn't ours. What repeats has the same key and enters once.
  const since = Math.max(saved.baseline, saved.cursor - OVERLAP_MS);
  const [issues, comments, lines] = [await gh.issues({ since }), await gh.comments({ since }), await gh.lineComments({ since })];
  const reviews = [];
  for (const p of near) reviews.push(...(await gh.reviews(p.number)).filter((r) => r.createdAt >= since));

  const events = [], heads = {};
  const add = (key, kind, x, at = x.createdAt) => events.push({ key, kind, number: x.number, author: x.author, title: x.title ?? "", url: x.url, at });
  for (const i of issues) if (!i.isPull && watched(i)) add(`issue:${i.number}`, "issue", i);
  for (const c of comments) if (watched(c)) add(`comment:${c.id}`, "comment", c);
  for (const c of lines) if (watched(c)) add(`line:${c.id}`, "comment", c);
  // A comment on a line arrives inside a review with no text: that one says nothing by itself.
  for (const r of reviews) if (watched(r) && !(r.empty && r.state === "COMMENTED")) add(`review:${r.id}`, "comment", r);
  for (const p of theirs) {
    const before = saved.heads[p.number];
    if (p.draft) { if (before) heads[p.number] = before; continue; }
    const tests = await testsOf(p, before), fresh = before?.sha !== p.headSha;
    heads[p.number] = { sha: p.headSha, tests };
    if (fresh) add(`pr:${p.number}@${p.headSha}`, before ? "commits" : "pull", p, !before && p.createdAt >= saved.baseline ? p.createdAt : now);
    if (tests === "failed" && (fresh || ![null, "failed"].includes(before.tests))) add(`tests:${p.number}@${p.headSha}:failed`, "tests", p, now);
  }

  const answered = {};
  for (const c of [...comments, ...lines, ...reviews]) if (same(c.author, owner) && !c.round) answered[c.number] = Math.max(answered[c.number] ?? 0, c.createdAt);
  return { events, answered, next: { baseline: saved.baseline, cursor: now, heads } };
}
