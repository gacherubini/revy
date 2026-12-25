// The tables of the open source agent (migration 044): readings, events, conversations and rounds.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const MAX_FAILURES = 3;
/** The `claude` of a round is cut at 30 min; its token lives one more. */
export const MAX_ROUND_MS = 30 * 60_000;
const TOKEN_MS = MAX_ROUND_MS + 60_000, RETRY_MS = 5 * 60_000, MAX_NOTICE_FAILURES = 3;
// New commits and tests give work to the agent, and don't bother the owner.
const WITH_NOTICE = ["issue", "pull", "comment"];

/** Conversations (alias `c`) with text written by strangers. For whoever reads `conversas` to feed another agent. */
export const FROM_STRANGERS = "exists (select 1 from open_source_threads o where o.conversation = c.id)";

const hash = (token) => createHash("sha256").update(token).digest("hex");
const when = (ms) => new Date(ms);
const eventOf = (e) => ({ id: Number(e.id), key: e.key, kind: e.kind, number: e.number, author: e.author, title: e.title, url: e.url, at: e.at.getTime(), repo: e.repo });

export function createStore(banco) {
  const one = async (sql, values) => (await banco.consultar(sql, values)).rows[0];

  /** Puts the events of an ended round back in the queue. With `failed`, counts it and waits longer each time. */
  async function release(q, round, failed) {
    const { rows } = await q(
      `update open_source_events set round = null, failures = failures + $2, retry_at = now() + $2 * (failures + 1) * $3 * interval '1 millisecond',
         state = case when failures + $2 >= $4 then 'failed' else 'queued' end where round = $1 and state = 'running' returning state`,
      [round, failed ? 1 : 0, RETRY_MS, MAX_FAILURES]);
    return rows.some((r) => r.state === "failed");
  }

  return {
    async reading(agent, repo) {
      const r = await one("select baseline, cursor, heads from open_source_reads where agent = $1 and repo = $2", [agent, repo]);
      return r ? { baseline: r.baseline.getTime(), cursor: r.cursor.getTime(), heads: r.heads } : null;
    },

    /** The reading, its events and what the owner already answered, all or nothing. */
    saveReading: ({ agent, repo, next, events, answered }) => banco.transacao(async (q) => {
      await q(
        `insert into open_source_reads (agent, repo, baseline, cursor, heads) values ($1, $2, $3, $4, $5)
         on conflict (agent) do update set repo = excluded.repo, baseline = excluded.baseline, cursor = excluded.cursor, heads = excluded.heads`,
        [agent, repo, when(next.baseline), when(next.cursor), JSON.stringify(next.heads)]);
      for (const e of events) await q(
        `insert into open_source_events (agent, repo, key, kind, number, author, title, url, at, notice) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) on conflict do nothing`,
        [agent, repo, e.key, e.kind, e.number, e.author, e.title, e.url, when(e.at), WITH_NOTICE.includes(e.kind) ? "pending" : "none"]);
      for (const [number, at] of Object.entries(answered)) await q(
        "update open_source_events set state = 'dropped', notice = 'none' where agent = $1 and repo = $2 and number = $3 and state = 'queued' and at <= $4",
        [agent, repo, Number(number), when(at)]);
    }),

    /** A thread chosen by hand (enqueue.mjs): enters the queue without a notice. */
    enqueue: ({ agent, repo, event: e }) => banco.consultar(
      "insert into open_source_events (agent, repo, key, kind, number, author, title, url, at) values ($1, $2, 'manual:' || gen_random_uuid(), $3, $4, $5, $6, $7, $8)",
      [agent, repo, e.kind, e.number, e.author, e.title, e.url, when(e.at)]),

    async pendingNotices(agent) {
      return (await banco.consultar("select * from open_source_events where agent = $1 and notice = 'pending' order by at, id", [agent])).rows.map(eventOf);
    },
    noticed: (ids) => banco.consultar("update open_source_events set notice = 'sent' where id = any($1::bigint[])", [ids]),
    noticeFailed: (ids) => banco.consultar(
      "update open_source_events set notice_failures = notice_failures + 1, notice = case when notice_failures + 1 >= $2 then 'none' else notice end where id = any($1::bigint[])", [ids, MAX_NOTICE_FAILURES]),

    /** The oldest thread with work, with everything that waits on it, or null. One round at a time in the whole installation. */
    takeRound: (agents, { now = Date.now() } = {}) => banco.transacao(async (q) => {
      // Past the life of its token, a round is over: its end couldn't be written (database down at that moment).
      const { rows: old } = await q("update open_source_rounds set state = 'interrupted', token_hash = null, ended = now() where state = 'running' and started <= now() - $1 * interval '1 millisecond' returning id", [TOKEN_MS]);
      for (const { id } of old) await release(q, id, true);
      const { rows: [busy] } = await q("select 1 from open_source_rounds where state = 'running'");
      if (busy) return null;
      const { rows: [first] } = await q("select agent, repo, number from open_source_events where state = 'queued' and agent = any($1::text[]) and retry_at <= $2 order by at, id limit 1 for update skip locked", [agents, when(now)]);
      if (!first) return null;
      const token = randomBytes(32).toString("base64url");
      const { rows: [{ id }] } = await q("insert into open_source_rounds (agent, repo, number, token_hash) values ($1, $2, $3, $4) returning id", [first.agent, first.repo, first.number, hash(token)]);
      const { rows } = await q("update open_source_events set state = 'running', round = $1 where state = 'queued' and agent = $2 and repo = $3 and number = $4 returning *", [id, first.agent, first.repo, first.number]);
      return { id: Number(id), ...first, token, events: rows.map(eventOf).sort((a, b) => a.at - b.at || a.id - b.id) };
    }),

    async roundOfToken(id, token) {
      if (typeof token !== "string" || token === "" || token.length > 200 || !/^\d{1,15}$/.test(String(id))) return null;
      const r = await one("select id, agent, repo, number, notes, result, token_hash from open_source_rounds where id = $1 and state = 'running' and token_hash is not null and started > now() - $2 * interval '1 millisecond'", [Number(id), TOKEN_MS]);
      if (!r || !timingSafeEqual(Buffer.from(r.token_hash, "hex"), Buffer.from(hash(token), "hex"))) return null;
      return { id: Number(r.id), agent: r.agent, repo: r.repo, number: r.number, notes: r.notes, result: r.result };
    },
    noteRound: (id, notes) => banco.consultar("update open_source_rounds set notes = notes || $2 where id = $1 and state = 'running'", [id, JSON.stringify(notes)]),
    /** How the round ends, written once. False: there was already an end. */
    setResult: async (id, result) => (await banco.consultar("update open_source_rounds set result = $2 where id = $1 and state = 'running' and result is null", [id, JSON.stringify(result)])).rowCount > 0,
    round: (id) => one("select state, notes, result, reason from open_source_rounds where id = $1", [id]),

    /** `state`: done | failed | interrupted. `gaveUp`: the work failed too many times and left the queue. */
    finishRound: (id, state, { reason = null } = {}) => banco.transacao(async (q) => {
      const { rowCount } = await q("update open_source_rounds set state = $2, reason = $3, token_hash = null, ended = now() where id = $1 and state = 'running'", [id, state, reason]);
      if (!rowCount) return { gaveUp: false };
      if (state !== "done") return { gaveUp: await release(q, id, state === "failed") };
      await q("update open_source_events set state = 'done' where round = $1 and state = 'running'", [id]);
      return { gaveUp: false };
    }),

    /** When the dashboard starts: a round still running died with it. It counts as a failure, since the round may be what killed it. */
    recover: () => banco.transacao(async (q) => {
      const { rows } = await q("update open_source_rounds set state = 'interrupted', token_hash = null, ended = now() where state = 'running' returning id");
      for (const { id } of rows) await release(q, id, true);
    }),

    /** Who isn't active forgets where it was: turned on again, it starts from that moment. `active`: [{ agent, repo }]. */
    keepOnly: (active) => banco.transacao(async (q) => {
      const values = [active.map((a) => a.agent), active.map((a) => a.repo)];
      const gone = (alias) => `not exists (select 1 from unnest($1::text[], $2::text[]) as a(agent, repo) where a.agent = ${alias}.agent and a.repo = ${alias}.repo)`;
      await q(`delete from open_source_reads r where ${gone("r")}`, values);
      await q(`update open_source_events e set state = 'dropped' where state = 'queued' and ${gone("e")}`, values);
      await q(`update open_source_events e set notice = 'none' where notice = 'pending' and ${gone("e")}`, values);
    }),

    async conversationOf({ agent, repo, number }) {
      await banco.consultar("insert into open_source_threads (agent, repo, number) values ($1, $2, $3) on conflict do nothing", [agent, repo, number]);
      return (await one("select conversation from open_source_threads where agent = $1 and repo = $2 and number = $3", [agent, repo, number])).conversation;
    },
  };
}
