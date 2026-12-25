// Publishing the end of a round, once. The text was already checked (check.mjs); here the engine looks at GitHub again, right before:
// the commit is still the one reviewed, the owner didn't answer meanwhile, the issue is still free. Then it writes down that it is
// about to publish, publishes, and writes down that it did. What dies in the middle is looked for on GitHub, never sent again.
import { sign } from "./writer.mjs";

/** Messages a day in one thread: past that, it is a conversation for the owner. */
export const MESSAGES_A_DAY = 5;
const FAILED = "GitHub didn't take the message";

/** What an unfinished publication left on GitHub: { found: when it went out, or null }. Closes the ones that didn't. */
export async function settle({ store, gh, a, number, isPull }) {
  const unsure = await store.unsurePublications({ agent: a.agent, repo: a.repo, number });
  if (!unsure.length) return { found: null };
  const mine = new Map((await gh.messages(number, isPull)).filter((m) => m.round).map((m) => [m.round, m]));
  let found = null;
  for (const { round } of unsure) {
    const m = mine.get(round);
    if (!m) { await store.notPublished(round); continue; }
    await store.published(round, m.url);
    found = Math.max(found ?? 0, m.createdAt);
  }
  return { found };
}

/**
 * Publishes `result` of `round`. Returns { url } when it went out, or { held } with the reason when it isn't the case any more:
 * `new-commit`, `closed`, `owner-answered`, `taken`. Throws when GitHub fails; then the round is tried again later.
 */
export async function publish({ store, gh, writer, a, round, isPull, result, owner, since }) {
  const { number } = round, now = await gh.about(number);
  if (result.action === "review" && !now.open) return { held: "closed" };
  if (result.action === "review" && now.headSha !== result.commit) return { held: "new-commit" };
  const said = await gh.messages(number, isPull);
  if (said.some((m) => !m.round && m.author.toLowerCase() === owner.toLowerCase() && m.createdAt > since)) return { held: "owner-answered" };
  if (result.reserve) {
    // Who asked comes from what was read on GitHub, never from the model. Two people at once: the owner decides.
    const people = [...new Set(round.events.filter((e) => ["issue", "comment"].includes(e.kind)).map((e) => e.author))];
    if (people.length !== 1 || !await gh.isFree(number, people[0]) || !await writer.assign(number, people[0])) return { held: "taken" };
  }
  if (!await store.publishing({ agent: a.agent, repo: a.repo, number, round: round.id, kind: result.action })) throw new Error("this round already published");
  const body = sign(result.text, round.id);
  const send = (comments, text = body) => (result.action === "review" ? writer.review(number, { commit: result.commit, body: text, comments }) : writer.comment(number, body));
  const lines = (result.comments ?? []).map((c) => ({ path: c.path, line: c.line, body: `${c.text}\n\n<!-- revy-round:${round.id} -->` }));
  try {
    let out;
    try { out = await send(lines); } catch (e) {
      // GitHub refuses the whole review for one line it doesn't take: the comments go in the body.
      if (e?.status !== 422 || !lines.length) throw e;
      out = await send([], sign(`${result.text}\n\n${result.comments.map((c) => `- \`${c.path.replaceAll("`", "'")}\`, line ${c.line}: ${c.text}`).join("\n")}`, round.id));
    }
    await store.published(round.id, out.url);
    return { url: out.url };
  } catch (e) {
    if (e?.unsure) {
      const m = (await gh.messages(number, isPull).catch(() => [])).find((x) => x.round === round.id);
      if (m) { await store.published(round.id, m.url); return { url: m.url }; }
      // Not there yet: the next round looks again before writing anything.
    } else await store.notPublished(round.id);
    throw Object.assign(new Error(FAILED), { status: e?.status, badKey: e?.badKey, rateLimitedUntil: e?.rateLimitedUntil });
  }
}
