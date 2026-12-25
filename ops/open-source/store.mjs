// The tables of the open source agent (migration 044): readings, events, conversations and rounds.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const MAX_FAILURES = 3;
/** The `claude` of a round is cut at 30 min; its token lives one more. */
export const MAX_ROUND_MS = 30 * 60_000;
/** Rounds of the claude in 24 h, for each agent. A stranger can open as many threads as they like; the subscription is the owner's. */
export const ROUNDS_A_DAY = 40, ROUNDS_A_DAY_PER_PERSON = 10;
const DAY_MS = 24 * 3600_000;
const TOKEN_MS = MAX_ROUND_MS + 60_000, RETRY_MS = 5 * 60_000, MAX_NOTICE_FAILURES = 3, SAME_REQUEST_MS = 10 * 60_000;
// New commits and tests give work to the agent, and don't bother the owner.
const WITH_NOTICE = ["issue", "pull", "comment"];

/** Conversations (alias `c`) with text written by strangers. For whoever reads `conversas` to feed another agent. */
export const FROM_STRANGERS = "(exists (select 1 from open_source_threads o where o.conversation = c.id) or exists (select 1 from open_source_talks o where o.conversation = c.id))";

/**
 * Whether event `e` fits in the limits of the day. $1: since when; $2 and $3: the two limits. What the owner chose by hand always fits.
 * What doesn't fit waits in the queue.
 */
const today = "select count(*) from open_source_rounds r where r.agent = e.agent and r.ran and r.started > $1";
const FITS = `(e.key like 'manual:%' or ((${today}) < $2 and (${today} and e.author = any(r.authors)) < $3))`;

const hash = (token) => createHash("sha256").update(token).digest("hex");
const when = (ms) => new Date(ms);
const eventOf = (e) => ({ id: Number(e.id), key: e.key, kind: e.kind, number: e.number, author: e.author, title: e.title, url: e.url, at: e.at.getTime(), repo: e.repo, note: e.note ?? null });

/** `now`: the only clock here. The database's own may be some milliseconds away, and mixing them would hold the queue. */
export function createStore(banco, { now = Date.now } = {}) {
  const limits = () => [when(now() - DAY_MS), ROUNDS_A_DAY, ROUNDS_A_DAY_PER_PERSON];
  const one = async (sql, values) => (await banco.consultar(sql, values)).rows[0];

  /** Puts the events of an ended round back in the queue. With `failed`, counts it and waits longer each time. */
  async function release(q, round, failed) {
    const { rows } = await q(
      `update open_source_events set round = null, failures = failures + $2, retry_at = $5::timestamptz + $2 * (failures + 1) * $3 * interval '1 millisecond',
         state = case when failures + $2 >= $4 then 'failed' else 'queued' end where round = $1 and state = 'running' returning state`,
      [round, failed ? 1 : 0, RETRY_MS, MAX_FAILURES, when(now())]);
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
        `insert into open_source_events (agent, repo, key, kind, number, author, title, url, at, notice, retry_at) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) on conflict do nothing`,
        [agent, repo, e.key, e.kind, e.number, e.author, e.title, e.url, when(e.at), WITH_NOTICE.includes(e.kind) ? "pending" : "none", when(now())]);
      for (const [number, at] of Object.entries(answered)) await q(
        "update open_source_events set state = 'dropped', notice = 'none' where agent = $1 and repo = $2 and number = $3 and state = 'queued' and at <= $4",
        [agent, repo, Number(number), when(at)]);
    }),

    /**
     * A thread chosen by hand (enqueue.mjs) or in the chat (talk.mjs, with the owner's words in `note`): enters the queue without a
     * notice. The same words twice in a few minutes are a turn that started over, not another request.
     */
    enqueue: ({ agent, repo, event: e, note = null }) => banco.consultar(
      `insert into open_source_events (agent, repo, key, kind, number, author, title, url, at, retry_at, note) select $1, $2, 'manual:' || gen_random_uuid(), $3, $4, $5, $6, $7, $8, $9, $10::text
        where $10::text is null or not exists (select 1 from open_source_events where agent = $1 and repo = $2 and number = $4 and note = $10 and at > $11)`,
      [agent, repo, e.kind, e.number, e.author, e.title, e.url, when(e.at), when(now()), note, when(now() - SAME_REQUEST_MS)]),

    /** For the chat: what arrived since `since` and how each round ended. Titles and names were written by strangers. */
    async activity({ agent, repo, since, limit }) {
      const values = [agent, repo, when(since), limit];
      const { rows: arrived } = await banco.consultar("select number, kind, author, left(title, 200) as title, url, at, state from open_source_events where agent = $1 and repo = $2 and at > $3 and key not like 'manual:%' order by at desc, id desc limit $4", values);
      const { rows: rounds } = await banco.consultar(
        `select r.number, r.started as at, r.state, r.reason, r.result->>'action' as action, r.result->>'verdict' as verdict, left(r.result->>'text', 400) as said, coalesce(p.state = 'sent', false) as published
          from open_source_rounds r left join open_source_publications p on p.round = r.id where r.agent = $1 and r.repo = $2 and r.started > $3 order by r.id desc limit $4`, values);
      return { arrived, rounds };
    },
    /** Marks a conversation of the chat, before anything of GitHub enters it. */
    talked: ({ agent, conversation }) => banco.consultar("insert into open_source_talks (conversation, agent, at) values ($1, $2, $3) on conflict do nothing", [conversation, agent, when(now())]),
    /** The issue or pull request a conversation is about, or null. */
    threadOf: async ({ agent, repo, conversation }) => (await one("select number from open_source_threads where agent = $1 and repo = $2 and conversation = $3", [agent, repo, conversation]))?.number ?? null,

    async pendingNotices(agent) {
      return (await banco.consultar("select * from open_source_events where agent = $1 and notice = 'pending' order by at, id", [agent])).rows.map(eventOf);
    },
    noticed: (ids) => banco.consultar("update open_source_events set notice = 'sent' where id = any($1::bigint[])", [ids]),
    noticeFailed: (ids) => banco.consultar(
      "update open_source_events set notice_failures = notice_failures + 1, notice = case when notice_failures + 1 >= $2 then 'none' else notice end where id = any($1::bigint[])", [ids, MAX_NOTICE_FAILURES]),

    /** The oldest thread with work that fits in the day, with everything that waits on it, or null. One round at a time in the whole installation. */
    takeRound: (agents) => banco.transacao(async (q) => {
      // Past the life of its token, a round is over: its end couldn't be written (database down at that moment).
      const { rows: old } = await q("update open_source_rounds set state = 'interrupted', token_hash = null, ended = $2 where state = 'running' and started <= $1 returning id", [when(now() - TOKEN_MS), when(now())]);
      for (const { id } of old) await release(q, id, true);
      const { rows: [busy] } = await q("select 1 from open_source_rounds where state = 'running'");
      if (busy) return null;
      const { rows: [first] } = await q(`select agent, repo, number from open_source_events e where state = 'queued' and agent = any($4::text[]) and retry_at <= $5 and ${FITS} order by at, id limit 1 for update skip locked`, [...limits(), agents, when(now())]);
      if (!first) return null;
      const token = randomBytes(32).toString("base64url");
      const { rows: [{ id }] } = await q("insert into open_source_rounds (agent, repo, number, token_hash, started) values ($1, $2, $3, $4, $5) returning id", [first.agent, first.repo, first.number, hash(token), when(now())]);
      const { rows } = await q("update open_source_events set state = 'running', round = $1 where state = 'queued' and agent = $2 and repo = $3 and number = $4 returning *", [id, first.agent, first.repo, first.number]);
      // What the owner chose by hand isn't on the account of who wrote the thread.
      const authors = [...new Set(rows.filter((e) => !e.key.startsWith("manual:")).map((e) => e.author))];
      await q("update open_source_rounds set authors = $2 where id = $1", [id, authors]);
      return { id: Number(id), ...first, token, events: rows.map(eventOf).sort((a, b) => a.at - b.at || a.id - b.id) };
    }),

    /** Whether the owner has to hear that the limit of the day was reached: something waits because of it, and they weren't told in 24 h. */
    limitNews: async (agent) => (await banco.consultar(
      `update open_source_reads set limit_told = $5 where agent = $4 and (limit_told is null or limit_told <= $1)
         and exists (select 1 from open_source_events e where e.agent = $4 and e.state = 'queued' and e.retry_at <= $5 and not ${FITS})`, [...limits(), agent, when(now())])).rowCount > 0,

    async roundOfToken(id, token) {
      if (typeof token !== "string" || token === "" || token.length > 200 || !/^\d{1,15}$/.test(String(id))) return null;
      const r = await one("select id, agent, repo, number, notes, result, token_hash from open_source_rounds where id = $1 and state = 'running' and token_hash is not null and started > $2", [Number(id), when(now() - TOKEN_MS)]);
      if (!r || !timingSafeEqual(Buffer.from(r.token_hash, "hex"), Buffer.from(hash(token), "hex"))) return null;
      return { id: Number(r.id), agent: r.agent, repo: r.repo, number: r.number, notes: r.notes, result: r.result };
    },
    /** Right before the claude starts: from here on, the round counts in the limits of the day. */
    beginRound: (id, notes) => banco.consultar("update open_source_rounds set notes = notes || $2, ran = true where id = $1 and state = 'running'", [id, JSON.stringify(notes)]),
    noteRound: (id, notes) => banco.consultar("update open_source_rounds set notes = notes || $2 where id = $1 and state = 'running'", [id, JSON.stringify(notes)]),
    /** How the round ends, written once. False: there was already an end. */
    setResult: async (id, result) => (await banco.consultar("update open_source_rounds set result = $2 where id = $1 and state = 'running' and result is null", [id, JSON.stringify(result)])).rowCount > 0,
    round: (id) => one("select state, notes, result, reason from open_source_rounds where id = $1", [id]),

    /** `state`: done | failed | interrupted. `gaveUp`: the work failed too many times and left the queue. */
    finishRound: (id, state, { reason = null } = {}) => banco.transacao(async (q) => {
      const { rowCount } = await q("update open_source_rounds set state = $2, reason = $3, token_hash = null, ended = $4 where id = $1 and state = 'running'", [id, state, reason, when(now())]);
      if (!rowCount) return { gaveUp: false };
      if (state !== "done") return { gaveUp: await release(q, id, state === "failed") };
      await q("update open_source_events set state = 'done' where round = $1 and state = 'running'", [id]);
      return { gaveUp: false };
    }),

    /** Written before a message goes out. A round publishes at most once. */
    publishing: async ({ agent, repo, number, round, kind }) => (await banco.consultar(
      "insert into open_source_publications (agent, repo, number, round, kind, at) values ($1, $2, $3, $4, $5, $6) on conflict do nothing", [agent, repo, number, round, kind, when(now())])).rowCount > 0,
    published: (round, url = null) => banco.transacao(async (q) => {
      await q("update open_source_publications set state = 'sent', url = $2 where round = $1", [round, url]);
      // The work is done from here on: what fails after this can't put it back in the queue.
      await q("update open_source_events set state = 'done' where round = $1 and state = 'running'", [round]);
    }),
    notPublished: (round) => banco.consultar("update open_source_publications set state = 'failed' where round = $1 and state = 'sending'", [round]),
    /** Messages of a thread that may or may not have gone out: the process died, or GitHub didn't answer. */
    unsurePublications: async ({ agent, repo, number }) => (await banco.consultar("select p.round, r.started as at from open_source_publications p join open_source_rounds r on r.id = p.round where p.agent = $1 and p.repo = $2 and p.number = $3 and p.state = 'sending' order by p.id", [agent, repo, number])).rows.map((r) => ({ round: Number(r.round), at: r.at.getTime() })),
    publishedToday: async ({ agent, repo, number }) => Number((await one("select count(*) as n from open_source_publications where agent = $1 and repo = $2 and number = $3 and state <> 'failed' and at > $4", [agent, repo, number, when(now() - DAY_MS)])).n),
    /** Whether a round of this thread already ended for `reason` in 24 h: the owner hears it once. */
    endedFor: async ({ agent, repo, number }, reason) => (await banco.consultar("select 1 from open_source_rounds where agent = $1 and repo = $2 and number = $3 and reason = $4 and ended > $5 limit 1", [agent, repo, number, reason, when(now() - DAY_MS)])).rowCount > 0,

    /** The latest review this agent published on each pull request since `since`: what a merge or a test release can be asked on. */
    publishedReviews: async ({ agent, repo, since }) => (await banco.consultar(
      `select distinct on (p.number) p.number, r.result from open_source_publications p join open_source_rounds r on r.id = p.round
        where p.agent = $1 and p.repo = $2 and p.kind = 'review' and p.state = 'sent' and p.at > $3 order by p.number, p.id desc`,
      [agent, repo, when(since)])).rows.map((r) => ({ number: r.number, verdict: r.result?.verdict, commit: r.result?.commit, text: r.result?.text ?? "" })),

    /** When the dashboard starts: a round still running died with it. It counts as a failure, since the round may be what killed it. */
    recover: () => banco.transacao(async (q) => {
      const { rows } = await q("update open_source_rounds set state = 'interrupted', token_hash = null, ended = $1 where state = 'running' returning id", [when(now())]);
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
