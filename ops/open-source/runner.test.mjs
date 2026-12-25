// The runner end to end on a real Postgres: GitHub, the `claude` and the notices are fakes that record what was asked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { engineRequests, registroEmMemoria } from "../approval/approval.mjs";
import { criarConversas } from "../company/conversations.mjs";
import { semBanco } from "../tests/database-fixture.mjs";
import { createRunner } from "./runner.mjs";
import { createStore, ROUNDS_A_DAY_PER_PERSON } from "./store.mjs";
import { toolNames } from "./tools.mjs";
import { sharedDatabase } from "./testing/database.mjs";
import { markOf } from "./writer.mjs";

const db = { skip: semBanco }, emptied = sharedDatabase();
const T0 = Date.now(), MIN = 60_000, SHA = "a".repeat(40), WEB = "https://github.com/dono/projeto", TOKEN = "gho_segredo";
const BLOCK = { repo: "dono/projeto", account: "conta1", state: "rehearsal" };
const issue = (number, over = {}) => ({ number, title: `Issue ${number}`, author: "ana", bot: false, createdAt: T0 + 3 * MIN, isPull: false, url: `${WEB}/issues/${number}`, ...over });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function bench(t, { wrapStore = (s) => s, block = BLOCK, modulos = { openSource: true, contasClaude: true }, answer = (tool) => tool("nothing_to_do", { reason: "ok" }), github = {}, limits = null, slots = null, extra = {} } = {}) {
  const world = { issues: [], comments: [], pulls: [], messages: [], posts: [], refuse: null, keyLogin: "Dona", down: null, now: T0, tokens: 0 };
  const banco = await emptied(), store = wrapStore(createStore(banco, { now: () => world.now }));
  const raiz = mkdtempSync(join(tmpdir(), "open-source-run-")); t.after(() => rmSync(raiz, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
  mkdirSync(join(raiz, "config"));
  const write = (name, data) => writeFileSync(join(raiz, "config", name), JSON.stringify(data));
  const card = (openSource) => write("agentes.json", { agentes: { porteiro: { nome: "Porteiro", personagem: "trabalho", faz: "", instrucoes: "Seja breve.", contas: [], openSource } } });
  write("pessoas.json", { dona: { dono: true } }); write("cliente.json", { modulos }); card(block);
  write("contas-claude.json", { padrao: "pessoal", contas: [{ nome: "pessoal" }, { nome: "conta1" }] });
  const client = {
    viewer: async () => { if (world.down) throw world.down; return "dona"; }, issues: async ({ since }) => world.issues.filter((i) => i.createdAt >= since), comments: async () => world.comments, lineComments: async () => [], openPulls: async () => world.pulls, reviews: async () => [], tests: async () => ({ state: "green", checks: [] }),
    about: async (n) => ({ number: n, title: `Issue ${n}`, isPull: false, open: true, headSha: null, baseSha: SHA }), thread: async (n) => ({ number: n, text: "oi" }),
    people: async () => ["ana", "dona"], messages: async () => world.messages, isFree: async () => true, ...github,
  };
  /** GitHub taking what the agent writes: `refuse(post)` returns the error it answers with, and `{ kept: true }` keeps the message anyway. */
  const createPublisher = ({ repo, token }) => {
    const take = (kind, n, body, extra = {}) => {
      const no = world.refuse?.({ kind, n, body, ...extra });
      if (!no || no.kept) { world.posts.push({ kind, repo, token, n, body, ...extra }); world.messages.push({ author: "dona", round: markOf(body), createdAt: world.now, url: `${WEB}/issues/${n}#${world.posts.length}` }); }
      if (no) throw Object.assign(new Error("no"), no);
      return { id: world.posts.length, url: `${WEB}/issues/${n}#${world.posts.length}` };
    };
    return { comment: async (n, body) => take("comment", n, body), review: async (n, r) => take("review", n, r.body, { commit: r.commit, comments: r.comments }), assign: async (n, person) => { world.posts.push({ kind: "assign", n, person }); return world.assigns ?? true; } };
  };
  const runs = [], notices = [], said = [], conversations = criarConversas(async () => banco);
  let free = 1;
  const options = {
    raiz, store, conversations: { registrar: (...x) => { if (world.noWrite) throw new Error("no"); return conversations.registrar(...x); } }, slots: slots ?? { tentar: (o) => { assert.deepEqual(o ?? {}, {}, "a common slot"); return free ? (free--, () => { free++; }) : null; } },
    port: () => 4321, githubToken: async () => { world.tokens++; return TOKEN; }, createClient: () => client, createPublisher, keyLogin: async () => world.keyLogin, secrets: () => [], home: join(raiz, "casa"), now: () => world.now, say: (m) => said.push(m),
    notify: async (n) => { notices.push(n); if (typeof n.telegram === "function") world.telegram = await n.telegram(); return { telegram: null, sino: true, push: "saiu" }; }, sendTelegram: async (_p, _a, text) => text,
    accountFolder: (name) => join(raiz, "contas", name), roundFolder: (id) => join(raiz, "rodadas", String(id)), readLimits: () => (limits ? { conta1: limits } : {}), saveLimits: () => {}, ...extra,
    run: async (o) => { runs.push(o); const token = o.mcpConfig.mcpServers.github.env; return (await answer((name, args = {}) => runner.tool(token.OPEN_SOURCE_ROUND, token.OPEN_SOURCE_TOKEN, { name, args }), o)) ?? { texto: "", erro: null }; },
  };
  let current = createRunner(options);
  const runner = { ...current, tool: (...a) => current.tool(...a) };
  const another = (changes) => (current = createRunner({ ...options, ...changes }));
  const turn = async (minutes = 2) => { world.now += minutes * MIN; await runner.check(); await runner.idle(); };
  const messages = async () => (await banco.consultar("select c.titulo, c.pessoa, c.agente, m.papel, m.texto from mensagens m join conversas c on c.id = m.conversa order by m.conversa, m.ordem")).rows;
  t.after(() => runner.stop());
  return { runner, another, store, banco, world, runs, notices, said, turn, card, write, messages, raiz };
}

test("a new issue: a notice, a round in restricted mode, and the draft in the thread's conversation", db, async (t) => {
  const b = await bench(t, { answer: (tool) => tool("reply", { text: "Thanks, it is yours." }) });
  await b.turn(); assert.equal(b.runs.length, 0, "the first check only takes note");
  b.world.issues = [issue(5)];
  await b.turn();
  assert.equal(b.notices.length, 1);
  assert.deepEqual([b.notices[0].pessoa, b.notices[0].agente, b.notices[0].evento, b.notices[0].noSino], ["dona", "porteiro", "github", true]);
  assert.match(b.notices[0].titulo, /ana abriu a issue #5: Issue 5/); assert.match(b.world.telegram, new RegExp(`${WEB}/issues/5$`));
  const [run] = b.runs;
  assert.equal(run.restrito, true); assert.equal(run.tempoMax, 30 * MIN); assert.equal(run.cwd, join(b.raiz, "rodadas", "1")); assert.deepEqual(run.env, { CLAUDE_CONFIG_DIR: join(b.raiz, "contas", "conta1") });
  assert.ok(run.tools.every((x) => x.startsWith("mcp__github__"))); assert.deepEqual(run.settings.permissions.allow, run.tools);
  assert.ok(!JSON.stringify(run).includes(TOKEN), "the key of GitHub never goes to the claude");
  assert.match(run.sistema, /Seja breve\./);
  const rows = await b.messages();
  assert.ok(rows.every((m) => m.agente === "porteiro" && m.pessoa === "dona"));
  assert.match(rows.at(-1).texto, /Thanks, it is yours\./); assert.match(rows[0].titulo, /#5/);
  assert.equal(b.notices[0].conversa, (await b.banco.consultar("select conversation from open_source_threads")).rows[0].conversation);
  await b.turn(); assert.equal(b.runs.length, 1); assert.equal(b.notices.length, 1);
});

test("the token of a round is refused after it, and for another round", db, async (t) => {
  let kept;
  const b = await bench(t, { answer: async (tool, o) => { kept = o.mcpConfig.mcpServers.github.env; await tool("nothing_to_do", { reason: "x" }); } });
  await b.turn(); b.world.issues = [issue(5)]; await b.turn();
  for (const [id, token] of [[kept.OPEN_SOURCE_ROUND, kept.OPEN_SOURCE_TOKEN], ["99", kept.OPEN_SOURCE_TOKEN], ["1", "x"]]) await assert.rejects(b.runner.tool(id, token, { name: "read_thread", args: {} }), (e) => e.status === 403);
});

test("stopped, module off or an invalid card: GitHub isn't even asked; back on, it starts from that moment", db, async (t) => {
  t.mock.method(console, "warn", () => {});
  const b = await bench(t);
  await b.turn();
  b.card({ ...BLOCK, state: "stopped" });
  const asked = b.world.tokens;
  b.world.issues = [issue(5, { createdAt: T0 + 3 * MIN })];
  await b.turn(); assert.equal(b.world.tokens, asked);
  b.card({ ...BLOCK, repo: "../x" }); await b.turn();
  b.card(BLOCK); b.write("cliente.json", { modulos: { contasClaude: true } }); await b.turn();
  assert.equal(b.world.tokens, asked);
  b.write("cliente.json", { modulos: { openSource: true, contasClaude: true } });
  await b.turn(); await b.turn();
  assert.equal(b.runs.length, 0); assert.equal(b.notices.length, 0);
});

test("a round that ends without a tool, or with an error, is tried again and then told once", db, async (t) => {
  const b = await bench(t, { answer: () => ({ texto: "pronto!", erro: null }) });
  await b.turn(); b.world.issues = [issue(5)];
  for (let i = 0; i < 4; i++) await b.turn(24 * 60);
  assert.equal(b.runs.length, 3);
  const warned = b.notices.filter((n) => n.evento === "github-falhou");
  assert.equal(warned.length, 1); assert.match(warned[0].titulo, /#5/);
});

test("the account at its limit waits without spending a try, and warns once", db, async (t) => {
  const limits = { uso: 1, renovaEm: T0 + 60 * MIN };
  const b = await bench(t, { limits });
  await b.turn(); b.world.issues = [issue(5)];
  await b.turn(); await b.turn();
  assert.equal(b.runs.length, 0); assert.equal(b.notices.filter((n) => /limite/.test(n.titulo)).length, 1);
  await b.turn(60); assert.equal(b.runs.length, 1);
});

test("the limit found in the middle of the round puts the work back", db, async (t) => {
  let first = true;
  const b = await bench(t, { answer: async (tool) => { if (first) { first = false; throw Object.assign(new Error("limit"), { limite: { tipo: null, voltaEm: T0 + 30 * MIN } }); } await tool("nothing_to_do", { reason: "x" }); } });
  await b.turn(); b.world.issues = [issue(5)]; await b.turn(); await b.turn();
  assert.equal(b.runs.length, 1);
  await b.turn(40); assert.equal(b.runs.length, 2);
  assert.equal((await b.banco.consultar("select failures from open_source_events")).rows[0].failures, 0);
});

test("GitHub down: warns on the third failure in a row, once, and loses nothing", db, async (t) => {
  const b = await bench(t);
  await b.turn();
  b.world.down = Object.assign(new Error(`GitHub answered 500 ${"x"}`), { status: 500 }); b.world.issues = [issue(5)];
  for (let i = 0; i < 5; i++) await b.turn();
  assert.equal(b.notices.length, 1); assert.match(b.notices[0].titulo, /GitHub/);
  b.world.down = null; await b.turn();
  assert.equal(b.runs.length, 1);
});

test("the rate limit of GitHub waits until it ends, without counting as a failure", db, async (t) => {
  const b = await bench(t);
  await b.turn();
  b.world.down = Object.assign(new Error("GitHub answered 403"), { status: 403, rateLimitedUntil: T0 + 20 * MIN });
  await b.turn(); const asked = b.world.tokens;
  await b.turn(); await b.turn(); assert.equal(b.world.tokens, asked);
  b.world.down = null; await b.turn(20); assert.ok(b.world.tokens > asked); assert.equal(b.notices.length, 0);
});

test("a closed pull request with only its own news isn't reviewed", db, async (t) => {
  const b = await bench(t, { github: { about: async (n) => ({ number: n, title: "t", isPull: true, open: false, headSha: SHA, baseSha: SHA }) } });
  await b.turn();
  b.world.pulls = [{ number: 7, title: "PR", author: "ana", bot: false, createdAt: T0 + 3 * MIN, draft: false, headSha: SHA, url: `${WEB}/pull/7` }];
  await b.turn();
  assert.equal(b.runs.length, 0); assert.equal(b.notices.length, 1);
  assert.equal((await b.banco.consultar("select state from open_source_events")).rows[0].state, "done");
});

test("stopping the dashboard cuts the round and gives the work back without counting a failure", db, async (t) => {
  const b = await bench(t, { answer: (_tool, o) => new Promise((_ok, no) => o.sinal.addEventListener("abort", () => no(Object.assign(new Error("stop"), { cancelado: true })))) });
  await b.turn(); b.world.issues = [issue(5)];
  b.world.now += 2 * MIN; await b.runner.check();
  for (let i = 0; i < 100 && !b.runs.length; i++) await wait(10);
  await b.runner.stop();
  assert.deepEqual((await b.banco.consultar("select state, failures from open_source_events")).rows, [{ state: "queued", failures: 0 }]);
  assert.equal((await b.banco.consultar("select state, token_hash from open_source_rounds")).rows[0].token_hash, null);
});

test("turning the agent off in the middle cuts the round and throws the queue away", db, async (t) => {
  const b = await bench(t, { answer: (_tool, o) => new Promise((_ok, no) => o.sinal.addEventListener("abort", () => no(Object.assign(new Error("stop"), { cancelado: true })))) });
  await b.turn(); b.world.issues = [issue(5)];
  b.world.now += 2 * MIN; await b.runner.check();
  for (let i = 0; i < 100 && !b.runs.length; i++) await wait(10);
  b.card({ ...BLOCK, state: "stopped" });
  await b.turn(); await b.turn();
  assert.equal(b.runs.length, 1);
  assert.equal((await b.banco.consultar("select state from open_source_events")).rows[0].state, "dropped");
});

test("no free slot: the work stays in the queue", db, async (t) => {
  let free = false;
  const b = await bench(t, { slots: { tentar: () => (free ? () => {} : null) } });
  await b.turn(); b.world.issues = [issue(5)]; await b.turn(); assert.equal(b.runs.length, 0);
  free = true; await b.turn(); assert.equal(b.runs.length, 1);
});

test("what goes to the log has no text from GitHub and no key", db, async (t) => {
  const b = await bench(t, { answer: () => { throw new Error(`boom ${TOKEN} Issue 5`); } });
  await b.turn(); b.world.issues = [issue(5)]; await b.turn();
  assert.ok(b.said.length > 0); assert.ok(b.said.every((m) => !m.includes(TOKEN) && !m.includes("Issue 5")));
  assert.ok(!readFileSync(join(b.raiz, "config", "agentes.json"), "utf8").includes(TOKEN));
});

test("the database down at the start: what died with the previous process is closed as soon as it answers", db, async (t) => {
  const b = await bench(t);
  await b.turn(); b.world.issues = [issue(5)]; b.write("cliente.json", { modulos: { openSource: true, contasClaude: true } });
  await b.store.saveReading({ agent: "porteiro", repo: BLOCK.repo, next: { baseline: T0, cursor: T0, heads: {} }, events: [{ key: "issue:9", kind: "issue", number: 9, author: "ana", title: "t", url: `${WEB}/issues/9`, at: T0 }], answered: {} });
  await b.store.takeRound(["porteiro"]);
  let down = true;
  const store = { ...b.store, recover: async () => { if (down) throw new Error("down"); return b.store.recover(); } };
  const again = b.another({ store });
  await again.start(); await again.idle(); assert.equal(b.runs.length, 0);
  down = false;
  // Closed in the first check, tried again after the wait of a failure.
  for (let i = 0; i < 2; i++) { b.world.now += 6 * MIN; await again.check(); await again.idle(); }
  await again.stop();
  assert.deepEqual((await b.banco.consultar("select number, state from open_source_events order by number")).rows, [{ number: 5, state: "done" }, { number: 9, state: "done" }]);
});

test("with the module off, a database that doesn't answer isn't even worth a line in the log", db, async (t) => {
  const b = await bench(t, { modulos: {} });
  const again = b.another({ store: { ...b.store, recover: async () => { throw new Error("down"); } } });
  await again.start(); await again.stop();
  assert.deepEqual(b.said, []); assert.equal(b.world.tokens, 0);
});

test("a thread's title enters the name of the conversation in one line and with nothing hidden", db, async (t) => {
  const b = await bench(t);
  await b.turn(); b.world.issues = [issue(5, { title: "a\u202eb\u200b\nc" })]; await b.turn();
  assert.match((await b.messages())[0].titulo, /#5 · ab c$/);
});

test("a round uses the light model by default, or the one of the agent's card", db, async (t) => {
  const b = await bench(t);
  await b.turn(); b.world.issues = [issue(5)]; await b.turn();
  b.card({ ...BLOCK, model: "haiku", effort: "low" }); b.world.issues = [issue(9)]; await b.turn();
  assert.deepEqual(b.runs.map((r) => [r.modelo, r.esforco]), [["sonnet", "medium"], ["haiku", "low"]]);
});

test("the folder of a round goes away with it", db, async (t) => {
  let there = false;
  const b = await bench(t, { answer: async (tool, o) => { mkdirSync(join(o.cwd, "tmp"), { recursive: true }); there = existsSync(o.cwd); await tool("nothing_to_do", { reason: "x" }); } });
  await b.turn(); b.world.issues = [issue(5)]; await b.turn();
  assert.equal(there, true); assert.equal(existsSync(b.runs[0].cwd), false);
});

test("a flood from one person: one notice, a few rounds, and one word about the limit", db, async (t) => {
  const b = await bench(t);
  await b.turn(); b.world.issues = Array.from({ length: 100 }, (_, i) => issue(i + 1));
  for (let i = 0; i < 4; i++) await b.turn();
  assert.equal(b.runs.length, ROUNDS_A_DAY_PER_PERSON);
  assert.deepEqual(b.notices.map((n) => n.evento), ["github", "github-falhou"]);
  assert.match(b.notices[0].titulo, /^100 conversas/); assert.equal(b.notices[0].conversa, null); assert.match(b.notices[0].link, /porteiro/);
  assert.match(b.notices[1].titulo, /por hoje/);
});

test("a flood in drops doesn't get around it: past some notices in an hour, one an hour", db, async (t) => {
  const b = await bench(t);
  await b.turn();
  for (let i = 0; i < 29; i++) { b.world.issues.push(...[1, 2, 3].map((k) => issue(i * 10 + k, { createdAt: b.world.now + MIN }))); await b.turn(); }
  const news = b.notices.filter((n) => n.evento === "github");
  assert.ok(news.length <= 11, `${news.length} notices in an hour`);
  await b.turn(61);
  assert.deepEqual(await b.store.pendingNotices("porteiro"), [], "nothing stays without a word");
});

test("GitHub's limit found by a tool stops the round, and nothing starts until it renews", db, async (t) => {
  const until = T0 + 30 * MIN;
  let low = true;
  const b = await bench(t, {
    github: { thread: async () => { if (low) throw Object.assign(new Error("limit"), { status: 429, rateLimitedUntil: until }); return {}; } },
    answer: async (tool, o) => { await tool("read_thread").catch(() => {}); if (o.sinal.aborted) throw Object.assign(new Error("stop"), { cancelado: true }); await tool("nothing_to_do", { reason: "x" }); },
  });
  await b.turn(); b.world.issues = [issue(5)]; await b.turn(); await b.turn();
  assert.equal(b.runs.length, 1);
  assert.deepEqual((await b.banco.consultar("select state, failures from open_source_events")).rows, [{ state: "queued", failures: 0 }]);
  low = false; await b.turn(40); assert.equal(b.runs.length, 2);
});

const KEY = `github_pat_${"k".repeat(40)}`, WORKING = { ...BLOCK, state: "working" };
const pull = (number, over = {}) => ({ number, title: `PR ${number}`, author: "ana", bot: false, createdAt: T0 + 1000, updatedAt: T0 + 1000, draft: false, headSha: SHA, url: `${WEB}/pull/${number}`, ...over });
const PULLS = { about: async (n) => ({ number: n, title: `PR ${n}`, isPull: true, open: true, headSha: SHA, baseSha: SHA }), changes: async () => ({ files: [{ path: "a.js", patch: "@@ -1 +1,2 @@\n a\n+b" }], truncated: false }) };
async function working(t, options = {}) {
  const b = await bench(t, { block: WORKING, ...options });
  mkdirSync(join(b.raiz, "estado", "conexoes"), { recursive: true });
  const key = (token) => writeFileSync(join(b.raiz, "estado/conexoes/open-source-porteiro.json"), JSON.stringify({ token }));
  key(KEY);
  await b.turn();
  return { ...b, key, last: async (number) => (await b.banco.consultar("select m.texto from mensagens m join open_source_threads t on t.conversation = m.conversa where t.number = $1 order by m.ordem desc limit 1", [number])).rows[0].texto, publications: async () => (await b.banco.consultar("select number, kind, state from open_source_publications order by id")).rows };
}
const review = (over = {}) => async (tool) => { await tool("read_changes"); await tool("review", { text: "Ship.", comments: [], verdict: "ready", ...over }); };

test("working: the answer goes out once, signed, with the agent's own key, and the conversation shows it", db, async (t) => {
  const b = await working(t, { answer: (tool) => tool("reply", { text: "Thanks for the idea." }) });
  b.world.issues = [issue(5)]; await b.turn(); await b.turn();
  assert.equal(b.world.posts.length, 1);
  const [post] = b.world.posts;
  assert.deepEqual([post.kind, post.n, post.repo, post.token], ["comment", 5, "dono/projeto", KEY]);
  assert.match(post.body, /^Thanks for the idea\.\n\n_Written by this project's AI assistant/); assert.equal(markOf(post.body), 1);
  assert.match(await b.last(5), /Respondi no GitHub/); assert.doesNotMatch(await b.last(5), /Ensaio/); assert.match(await b.last(5), /issues\/5#1/);
  assert.equal(b.notices.length, 1, "only what arrived: an answer that went out doesn't bother the owner");
  assert.deepEqual(await b.publications(), [{ number: 5, kind: "reply", state: "sent" }]);
  assert.ok(!JSON.stringify([b.runs, await b.messages(), b.said]).includes(KEY));
});

test("without the key, or put in rehearsal in the middle of the round, nothing goes out", db, async (t) => {
  let onRun = () => {};
  const b = await working(t, { answer: async (tool) => { onRun(); await tool("reply", { text: "Hi." }); } });
  b.key("ghp_x"); b.world.issues = [issue(5)]; await b.turn();
  b.key(KEY); onRun = () => b.card(BLOCK); b.world.issues = [issue(6)]; await b.turn();
  assert.equal(b.runs.length, 2); assert.equal(b.world.posts.length, 0); assert.match(await b.last(6), /Ensaio/);
});

test("a review goes out tied to the commit it read, and tells the owner only when there is something to do", db, async (t) => {
  let tests = "green", answer = review({ comments: [{ path: "a.js", line: 2, text: "[nit] x" }] });
  const b = await working(t, { answer: (tool) => answer(tool), github: { ...PULLS, tests: async () => ({ state: tests, checks: [] }) } });
  b.world.pulls = [pull(5)]; await b.turn();
  const [post] = b.world.posts;
  assert.deepEqual([post.kind, post.n, post.commit, post.comments.map((c) => [c.path, c.line])], ["review", 5, SHA, [["a.js", 2]]]);
  assert.equal(markOf(post.comments[0].body), 1, "each line also says it is the agent's");
  assert.match(b.notices.at(-1).titulo, /PR #5 está pronta para juntar/); assert.ok(b.notices.at(-1).conversa);
  tests = "waiting"; b.world.pulls = [pull(6)]; await b.turn(); assert.match(b.notices.at(-1).titulo, /liberar os testes/);
  tests = "green"; answer = review({ verdict: "needs-changes" }); b.world.pulls = [pull(7)]; await b.turn();
  assert.equal(b.world.posts.length, 3); assert.match(b.notices.at(-1).titulo, /abriu a PR #7/);
});

test("a commit that arrives during the review, or a closed pull request: nothing goes out", db, async (t) => {
  let about = { headSha: SHA, open: true };
  const b = await working(t, { answer: async (tool) => { await review()(tool); about = next; }, github: { ...PULLS, about: async (n) => ({ ...await PULLS.about(n), ...about }) } });
  let next = { headSha: "f".repeat(40), open: true };
  b.world.pulls = [pull(5)]; await b.turn(); assert.match(await b.last(5), /commit novo/);
  about = { headSha: SHA, open: true }; next = { headSha: SHA, open: false };
  b.world.pulls = [pull(6)]; await b.turn(); assert.match(await b.last(6), /já foi fechada/);
  assert.equal(b.world.posts.length, 0);
});

test("the owner answered during the round: the agent stays quiet; its own messages don't count as the owner's", db, async (t) => {
  let during = () => {};
  const b = await working(t, { answer: async (tool) => { during(); await tool("reply", { text: "Hi." }); } });
  during = () => b.world.messages.push({ author: "Dona", round: null, createdAt: b.world.now, url: "x" });
  b.world.issues = [issue(5)]; await b.turn();
  assert.equal(b.world.posts.length, 0); assert.match(await b.last(5), /você já respondeu/);
  b.world.messages = [{ author: "dona", round: 1, createdAt: b.world.now + 5 * MIN, url: "x" }]; during = () => {};
  b.world.issues = [issue(6)]; await b.turn(); assert.equal(b.world.posts.length, 1);
});

test("who asked for a free issue gets it before being told; taken, or two people at once, is the owner's call", db, async (t) => {
  let free = true;
  const b = await working(t, { answer: (tool) => tool("reply", { text: "It is yours.", reserve: true }), github: { isFree: async () => free } });
  const comment = (id, number, author) => ({ id, number, author, bot: false, round: null, createdAt: b.world.now + MIN, url: `${WEB}/issues/${number}#${id}` });
  b.world.comments = [comment(1, 5, "ana")]; await b.turn();
  assert.deepEqual(b.world.posts.map((p) => [p.kind, p.n, p.person]), [["assign", 5, "ana"], ["comment", 5, undefined]]);
  free = false; b.world.comments = [comment(2, 6, "ana")]; await b.turn();
  free = true; b.world.comments = [comment(3, 7, "ana"), comment(4, 7, "bia")]; await b.turn();
  b.world.assigns = false; b.world.comments = [comment(5, 8, "ana")]; await b.turn();
  assert.deepEqual(b.world.posts.filter((p) => p.kind === "comment").map((p) => p.n), [5], "nobody hears that it is theirs when it isn't");
  assert.match(b.notices.at(-1).titulo, /Preciso de você na issue #8/);
});

test("GitHub took the message and didn't say so: it isn't sent again", db, async (t) => {
  const b = await working(t, { answer: (tool) => tool("reply", { text: "Hi." }) });
  b.world.refuse = () => ({ status: 503, unsure: true, kept: true });
  b.world.issues = [issue(5)]; await b.turn(); await b.turn(20);
  assert.equal(b.world.posts.length, 1); assert.equal(b.runs.length, 1);
  assert.deepEqual(await b.publications(), [{ number: 5, kind: "reply", state: "sent" }]);
});

test("the process died after sending: the next round finds the message and doesn't run the claude", db, async (t) => {
  const b = await working(t, { answer: (tool) => tool("reply", { text: "Hi." }) });
  await b.banco.consultar("insert into open_source_rounds (id, agent, repo, number, started) values (77, 'porteiro', 'dono/projeto', 5, $1)", [new Date(b.world.now)]);
  await b.banco.consultar("insert into open_source_events (agent, repo, key, kind, number, author, title, url, at, state, round, retry_at) values ('porteiro', 'dono/projeto', 'issue:5', 'issue', 5, 'ana', 'x', $1, $2, 'running', 77, $2)", [`${WEB}/issues/5`, new Date(b.world.now)]);
  await b.banco.consultar("insert into open_source_publications (agent, repo, number, round, kind, at) values ('porteiro', 'dono/projeto', 5, 77, 'reply', $1)", [new Date(b.world.now)]);
  b.world.messages = [{ author: "dona", round: 77, createdAt: b.world.now + 1000, url: `${WEB}/issues/5#77` }];
  await b.runner.stop();
  const again = b.another({}); b.world.now += 20 * MIN;
  for (let i = 0; i < 3; i++) { await again.check(); await again.idle(); b.world.now += 6 * MIN; }
  await again.stop();
  assert.equal(b.runs.length, 0); assert.equal(b.world.posts.length, 0); assert.deepEqual(await b.publications(), [{ number: 5, kind: "reply", state: "sent" }]);
  assert.deepEqual((await b.banco.consultar("select state from open_source_events")).rows, [{ state: "done" }]);
});

test("GitHub refused the message: tried again later, and told after three times", db, async (t) => {
  const b = await working(t, { answer: (tool) => tool("reply", { text: "Hi." }) });
  b.world.refuse = () => ({ status: 500, unsure: true });
  b.world.issues = [issue(5)];
  for (let i = 0; i < 5; i++) await b.turn(20);
  assert.equal(b.runs.length, 3); assert.equal(b.world.posts.length, 0); assert.match(b.notices.at(-1).titulo, /#5/); assert.equal(b.notices.at(-1).evento, "github-falhou");
});

test("a line GitHub doesn't take goes in the body of the review", db, async (t) => {
  const b = await working(t, { answer: review({ verdict: "needs-changes", comments: [{ path: "a.js", line: 2, text: "[must fix] x" }] }), github: PULLS });
  b.world.refuse = ({ comments }) => (comments.length ? { status: 422 } : null);
  b.world.pulls = [pull(5)]; await b.turn();
  assert.equal(b.world.posts.length, 1); assert.match(b.world.posts[0].body, /`a\.js`, line 2:\n\n\[must fix\] x/); assert.deepEqual(b.world.posts[0].comments, []);
});

test("a key GitHub refuses: one warning, and it rehearses until the key changes", db, async (t) => {
  const b = await working(t, { answer: (tool) => tool("reply", { text: "Hi." }) });
  b.world.refuse = () => ({ status: 401, badKey: true });
  b.world.issues = [issue(5)]; await b.turn(); assert.match(await b.last(5), /recusou a chave/);
  b.world.refuse = null; b.world.issues = [issue(6)]; await b.turn();
  assert.equal(b.world.posts.length, 0); assert.match(await b.last(6), /Ensaio/);
  assert.equal(b.notices.filter((n) => n.evento === "github-falhou").length, 1);
  b.key(`github_pat_${"n".repeat(40)}`); b.world.issues = [issue(7)]; await b.turn(); assert.equal(b.world.posts.length, 1);
});

test("five messages a day in a thread: then the owner hears it once, and the claude isn't even started", db, async (t) => {
  const b = await working(t, { answer: (tool) => tool("reply", { text: "Hi." }) });
  for (let i = 1; i <= 8; i++) { b.world.comments = [{ id: i, number: 5, author: `p${i}`, bot: false, round: null, createdAt: b.world.now + MIN, url: `${WEB}/issues/5#${i}` }]; await b.turn(20); }
  assert.equal(b.world.posts.length, 5); assert.equal(b.runs.length, 5);
  assert.equal(b.notices.filter((n) => /muitas vezes/.test(n.titulo)).length, 1);
});

test("a question for the owner goes only to the owner", db, async (t) => {
  const b = await working(t, { answer: (tool) => tool("ask_owner", { question: "Can this go in?" }) });
  b.world.issues = [issue(5)]; await b.turn();
  assert.equal(b.world.posts.length, 0); assert.match(b.notices.at(-1).titulo, /Preciso de você na issue #5/); assert.match(await b.last(5), /Can this go in\?/);
});

test("a message with the server's folder or a key doesn't end the round: the claude hears why and writes it again", db, async (t) => {
  const refusals = [];
  const b = await working(t, { answer: async (tool, o) => {
    for (const text of [`See ${b.raiz}/config`, `Token ${TOKEN}`, `Key ${KEY}`, "Hey @fora", "Look: https://fora.invalid"]) await tool("reply", { text }).catch((e) => refusals.push(e.message));
    assert.ok(o); await tool("reply", { text: "Clean." });
  } });
  b.world.issues = [issue(5)]; await b.turn();
  assert.equal(refusals.length, 5); assert.ok(refusals.every((m) => !m.includes(TOKEN) && !m.includes(KEY)));
  assert.equal(b.world.posts.length, 1); assert.match(b.world.posts[0].body, /^Clean\./);
});

test("a ready review published by the agent asks the owner to merge, once; a rehearsal asks nothing", db, async (t) => {
  const approvals = registroEmMemoria(), merged = [], open = { number: 5, title: "PR 5", author: "ana", state: "open", draft: false, merged: false, mergeable: true, headSha: SHA, baseRef: "main", url: `${WEB}/pull/5` };
  const extra = { approvals, createActions: ({ token }) => ({ blockedRuns: async () => [], merge: async (n, sha) => { merged.push([n, sha, token]); }, approve: async () => {} }) };
  const b = await working(t, { extra, answer: review(), github: { ...PULLS, mainBranch: async () => "main", pull: async () => open } });
  b.world.pulls = [pull(5)]; await b.turn(); await b.turn();
  const [r, ...more] = await engineRequests(approvals, b.world.now);
  assert.equal(more.length, 0);
  assert.deepEqual([r.tipo, r.estado, r.agente, r.sessao], ["merge", "pendente", "dona--porteiro", (await b.banco.consultar("select conversation from open_source_threads where number = 5")).rows[0].conversation]);
  assert.equal(b.notices.filter((n) => /pronta para juntar/.test(n.titulo)).length, 1, "told once");
  assert.ok(!JSON.stringify([r, b.runs, await b.messages(), b.said]).includes(TOKEN));
  assert.equal((await b.runner.press({ id: r.id, person: "dona", decisao: "aceitar" })).erro, undefined);
  assert.deepEqual(merged, [[5, SHA, TOKEN]]);

  const quiet = registroEmMemoria(), rehearsal = await bench(t, { extra: { ...extra, approvals: quiet }, answer: review(), github: { ...PULLS, mainBranch: async () => "main", pull: async () => open } });
  await rehearsal.turn(); rehearsal.world.pulls = [pull(5)]; await rehearsal.turn(); await rehearsal.turn();
  assert.equal(rehearsal.runs.length, 1); assert.deepEqual(await engineRequests(quiet, rehearsal.world.now), []);
});

test("no tool of a round creates or decides a request", () => {
  assert.deepEqual(toolNames().filter((n) => /merge|approve|release|request|decide/i.test(n)), []);
});

test("what fails after the message went out doesn't send it again", db, async (t) => {
  const b = await working(t, { answer: (tool) => tool("reply", { text: "Hi." }) });
  b.world.refuse = () => { b.world.noWrite = true; return null; };
  b.world.issues = [issue(5)]; for (let i = 0; i < 4; i++) await b.turn(20);
  assert.equal(b.world.posts.length, 1); assert.equal(b.runs.length, 1);
});

test("someone who wrote during the round whose answer got lost still gets one", db, async (t) => {
  let cut = false, first = true;
  const b = await working(t, {
    github: { messages: async () => { if (cut) { cut = false; throw new Error("no answer"); } return b.world.messages; } },
    answer: async (tool) => {
      if (first) { b.world.now += MIN; b.world.comments = [{ id: 9, number: 5, author: "bia", bot: false, round: null, createdAt: b.world.now, url: `${WEB}/issues/5#9` }]; b.world.now += MIN; }
      await tool("reply", { text: "Hi." });
    },
  });
  b.world.refuse = () => { if (!first) return null; first = false; cut = true; return { status: 503, unsure: true, kept: true }; };
  b.world.issues = [issue(5)]; for (let i = 0; i < 4; i++) await b.turn(20);
  assert.equal(b.world.posts.length, 2, "one for ana, one for bia"); assert.equal(b.runs.length, 2);
});

test("a round started by hand never gives the issue to whoever opened it", db, async (t) => {
  const b = await working(t, { answer: (tool) => tool("reply", { text: "It is yours.", reserve: true }) });
  await b.banco.consultar("insert into open_source_events (agent, repo, key, kind, number, author, title, url, at, state, retry_at) values ('porteiro', 'dono/projeto', 'manual:5:1', 'issue', 5, 'ana', 'x', $1, $2, 'queued', $2)", [`${WEB}/issues/5`, new Date(b.world.now)]);
  await b.turn(); assert.equal(b.runs.length, 1); assert.equal(b.world.posts.length, 0);
});

test("stopped while the engine was looking at GitHub: nothing goes out", db, async (t) => {
  let looked = () => {};
  const b = await working(t, { answer: (tool) => tool("reply", { text: "Hi." }), github: { messages: async () => { looked(); return []; } } });
  looked = () => b.card({ ...WORKING, state: "stopped" });
  b.world.issues = [issue(5)]; await b.turn(); assert.equal(b.runs.length, 1); assert.equal(b.world.posts.length, 0);
});

test("a key of another account: nothing goes out, and the owner is told once", db, async (t) => {
  const b = await working(t, { answer: (tool) => tool("reply", { text: "Hi." }) });
  b.world.keyLogin = "outra"; b.world.issues = [issue(5)]; await b.turn(); b.world.issues = [issue(6)]; await b.turn();
  assert.equal(b.world.posts.length, 0); assert.equal(b.notices.filter((n) => n.evento === "github-falhou").length, 1);
});

test("GitHub asking to slow down doesn't run the claude all night", db, async (t) => {
  const b = await working(t, { answer: (tool) => tool("reply", { text: "Hi." }) });
  b.world.refuse = () => ({ status: 429, rateLimitedUntil: b.world.now + MIN });
  b.world.issues = [issue(5)]; for (let i = 0; i < 6; i++) await b.turn(20);
  assert.equal(b.runs.length, 3);
});

test("a file with a strange name never gets into the message", db, async (t) => {
  const path = "a\n\n@fora ![x](https://fora.invalid/x.png).js"; let said = null;
  const b = await working(t, { github: { ...PULLS, changes: async () => ({ files: [{ path, patch: "@@ -1 +1,2 @@\n a\n+b" }], truncated: false }) },
    answer: async (tool) => { await tool("read_changes"); await tool("review", { text: "Fix 1 first.", comments: [{ path, line: 2, text: "x" }], verdict: "needs-changes" }).catch((e) => { said = e.message; }); await tool("nothing_to_do", { reason: "x" }); } });
  b.world.pulls = [pull(5)]; await b.turn(); assert.match(said ?? "", /strange name/); assert.equal(b.world.posts.length, 0);
});

test("the database fails right after the message went out: it isn't sent again", db, async (t) => {
  let fail = true;
  const b = await working(t, { answer: (tool) => tool("reply", { text: "Hi." }), wrapStore: (s) => ({ ...s, published: async (...x) => { if (fail) { fail = false; throw new Error("down"); } return s.published(...x); } }) });
  b.world.issues = [issue(5)]; for (let i = 0; i < 4; i++) await b.turn(20);
  assert.equal(fail, false); assert.equal(b.world.posts.length, 1); assert.equal(b.runs.length, 1);
});

const CHAT = "7d4c1f0e-8a52-4b7e-9d3a-1c2b3a4d5e6f";
test("asked in the chat: a round does it with the owner's words, even on a closed thread, and tells them", db, async (t) => {
  let talking = true, b;
  b = await working(t, {
    github: { about: async (n) => ({ number: n, title: `Issue ${n}`, isPull: false, open: false, headSha: null, baseSha: SHA }) },
    answer: async (tool, o) => {
      if (!talking) return tool("reply", { text: "Thanks!" });
      const env = o.mcpConfig.mcpServers.github.env, ask = (token, n) => b.runner.talkTool(env.OPEN_SOURCE_ROUND, token, { name: "work_on", args: { number: n } });
      assert.equal(env.OPEN_SOURCE_KIND, "talk"); assert.equal(o.restrito, true); assert.ok(o.tools.every((x) => x.startsWith("mcp__github__")));
      await assert.rejects(ask("x".repeat(43), 5), { status: 403 }); await assert.rejects(ask(env.OPEN_SOURCE_TOKEN, 6), /didn't write/);
      await assert.rejects(b.runner.tool(env.OPEN_SOURCE_ROUND, env.OPEN_SOURCE_TOKEN, { name: "reply", args: { text: "x" } }), { status: 403 });
      assert.deepEqual((await ask(env.OPEN_SOURCE_TOKEN, 5)).result, { queued: true, goesOut: true });
      return { texto: "Na fila.\n```rotina\n{}\n```", erro: null };
    },
  });
  const r = await b.runner.talk({ agent: "porteiro", conversation: CHAT, message: "agradece na 5" });
  assert.equal(r.texto, "Na fila.\n```\n{}\n```");
  const env = b.runs[0].mcpConfig.mcpServers.github.env;
  await assert.rejects(b.runner.talkTool(env.OPEN_SOURCE_ROUND, env.OPEN_SOURCE_TOKEN, { name: "list_open", args: { kind: "pulls" } }), { status: 403 }, "over");
  talking = false; await b.turn();
  assert.match(b.runs[1].texto, /agradece na 5/); assert.equal(b.world.posts.length, 1); assert.equal(b.world.posts[0].n, 5);
  assert.ok(b.notices.some((n) => n.titulo === "Issue #5: respondi, como você pediu."));
  assert.equal((await b.banco.consultar(`select 1 from open_source_talks where conversation = '${CHAT}'`)).rowCount, 1);
});

test("a stopped agent doesn't talk, and stopping it cuts the talk", db, async (t) => {
  const off = await bench(t, { block: { ...BLOCK, state: "stopped" } });
  await assert.rejects(off.runner.talk({ agent: "porteiro", conversation: CHAT, message: "oi" }), { status: 409 }); assert.equal(off.runs.length, 0);
  const b = await working(t, { answer: (_tool, o) => new Promise((_, no) => { o.sinal.addEventListener("abort", () => no(Object.assign(new Error("cut"), { cancelado: true }))); b.card({ ...WORKING, state: "stopped" }); b.runner.check(); }) });
  await assert.rejects(b.runner.talk({ agent: "porteiro", conversation: CHAT, message: "oi" }), { cancelado: true });
});

test("the same request twice in a few minutes enters the queue once", db, async (t) => {
  const b = await working(t), event = { kind: "issue", number: 5, author: "dona", title: "x", url: `${WEB}/issues/5`, at: b.world.now };
  for (const note of ["a", "a", "b"]) await b.store.enqueue({ agent: "porteiro", repo: "dono/projeto", event, note });
  assert.equal((await b.banco.consultar("select 1 from open_source_events where note is not null")).rowCount, 2);
});
