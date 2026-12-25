// The two buttons, end to end on a real Postgres. GitHub, what acts on it and the notices are fakes that record what was asked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { decidir, engineRequests, registroEmMemoria } from "../aprovacao/aprovacao.mjs";
import { semBanco } from "../testes/banco-teste.mjs";
import { createRequests, highlightsOf, VALID_MS } from "./requests.mjs";
import { createStore } from "./store.mjs";
import { sharedDatabase } from "./testing/database.mjs";

const db = { skip: semBanco }, emptied = sharedDatabase();
const MIN = 60_000, SHA = "a".repeat(40), NEW = "b".repeat(40), WEB = "https://github.com/dono/projeto";
const AGENT = { agent: "porteiro", name: "Porteiro", repo: "dono/projeto", state: "working" };

async function bench({ verdict = "ready", pr = {}, tests = "green", files = [{ path: "src/a.js" }], published = true } = {}) {
  const banco = await emptied(), world = { now: Date.now(), tests, blocked: [], merges: [], approvals: [], on: true, mergeFails: null, approveFails: null };
  world.pr = { number: 64, title: "Test the logos", author: "ana", state: "open", draft: false, merged: false, mergeable: true, headSha: SHA, baseRef: "main", url: `${WEB}/pull/64`, ...pr };
  const registry = registroEmMemoria(), store = createStore(banco, { now: () => world.now });
  const review = async ({ verdict: v = "ready", commit = SHA, number = 64, text = "## Looks good\n\nIt tests the logos." } = {}) => {
    const { rows: [{ id }] } = await banco.consultar("insert into open_source_rounds (agent, repo, number, state, result, started) values ($1, $2, $3, 'done', $4, $5) returning id", [AGENT.agent, AGENT.repo, number, JSON.stringify({ action: "review", verdict: v, commit, text }), new Date(world.now)]);
    await banco.consultar("insert into open_source_publications (agent, repo, number, round, kind, state, at) values ($1, $2, $3, $4, 'review', 'sent', $5)", [AGENT.agent, AGENT.repo, number, id, new Date(world.now)]);
  };
  if (published) await review({ verdict });
  const written = [], told = [];
  const actions = {
    blockedRuns: async () => [...world.blocked],
    merge: async (n, sha) => { await new Promise((r) => setImmediate(r)); world.merges.push([n, sha]); const e = world.mergeFails?.(); if (e) throw e; world.pr.merged = true; world.pr.state = "closed"; },
    approve: async (id) => { if (world.approveFails) throw world.approveFails; world.approvals.push(id); world.blocked = world.blocked.filter((x) => x !== id); },
  };
  const requests = createRequests({
    registry, store, now: () => world.now, owner: () => "dona", active: () => (world.on ? [AGENT] : []),
    github: async () => ({ pull: async () => ({ ...world.pr }), tests: async () => ({ state: world.tests, checks: [] }), changes: async () => ({ files, truncated: false }), mainBranch: async () => "main" }),
    server: async () => actions, write: async (m) => { written.push(m); return "00000000-0000-4000-8000-000000000064"; }, tell: async (n) => told.push(n),
  });
  const sync = () => requests.sync(AGENT);
  const all = () => engineRequests(registry, world.now);
  const pending = async () => (await all()).filter((r) => r.estado === "pendente");
  const only = async () => { const l = await pending(); assert.equal(l.length, 1); return l[0]; };
  const press = async (decisao = "aceitar", person = "dona", id = null) => requests.press({ id: id ?? (await only()).id, person, decisao });
  return { world, registry, store, requests, review, written, told, sync, all, pending, only, press, row: (r, label) => r.detalhes.find(([l]) => l === label)?.[1] };
}

test("a published `ready` review with green tests and no conflict asks to merge, once", db, async () => {
  const b = await bench();
  await b.sync(); await b.sync();
  const r = await b.only();
  assert.deepEqual([r.tipo, r.agente, r.titulo, r.hash, r.pr], ["merge", "dona--porteiro", "Juntar a PR #64?", null, { agent: "porteiro", repo: "dono/projeto", numero: 64, sha: SHA, baseRef: "main" }]);
  assert.equal(r.expira - r.criado, VALID_MS);
  assert.deepEqual(r.detalhes.map(([l]) => l), ["Título", "Autor", "Resumo", "Mexe em", "Testes"]);
  assert.deepEqual([b.row(r, "Título"), b.row(r, "Autor"), b.row(r, "Resumo"), b.row(r, "Mexe em"), b.row(r, "Testes")], ["“Test the logos”", "ana", "Looks good It tests the logos.", "1 arquivo: src/a.js", "verdes"]);
  assert.equal(b.told.length, 1); assert.equal(b.written.length, 1);
});

test("nothing is asked without a published ready review of that commit, green tests, a clean, open pull request that isn't a draft", db, async (t) => {
  const cases = {
    "not published": { published: false }, "needs changes": { verdict: "needs-changes" }, "another commit": { pr: { headSha: NEW } }, draft: { pr: { draft: true } }, conflict: { pr: { mergeable: false } },
    "conflict unknown": { pr: { mergeable: null } }, closed: { pr: { state: "closed" } }, "no test": { tests: "absent" }, running: { tests: "running" }, failed: { tests: "failed" }, waiting: { tests: "waiting" },
  };
  for (const [name, setup] of Object.entries(cases)) await t.test(name, async () => { const b = await bench(setup); await b.sync(); assert.deepEqual(await b.all(), []); });
});

test("the module off, the agent stopped or the card unreadable: pressing says so and nothing happens", db, async () => {
  const b = await bench(); await b.sync();
  b.world.on = false;
  const out = await b.press();
  assert.match(out.erro, /parado/); assert.equal(b.world.merges.length, 0); assert.equal((await b.pending()).length, 1);
});

test("pressing merges the reviewed commit, and the request is used", db, async () => {
  const b = await bench(); await b.sync();
  const out = await b.press();
  assert.deepEqual(b.world.merges, [[64, SHA]]);
  assert.equal(out.erro, undefined); assert.equal(out.aprovacao.estado, "usado");
  assert.match(b.written.at(-1).text, /Juntei a PR #64/);
});

test("what changed since the request is seen at the press, and the owner reads why", db, async (t) => {
  const cases = {
    "new commit": [(w) => { w.pr.headSha = NEW; }, /commit novo/, "expirado"], closed: [(w) => { w.pr.state = "closed"; }, /fechada/, "expirado"], "base changed": [(w) => { w.pr.baseRef = "outra"; }, /outra branch/, "expirado"],
    draft: [(w) => { w.pr.draft = true; }, /rascunho/, "pendente"], conflict: [(w) => { w.pr.mergeable = false; }, /conflito/, "pendente"], "conflict unknown": [(w) => { w.pr.mergeable = null; }, /ainda não disse/, "pendente"],
    "no test": [(w) => { w.tests = "absent"; }, /não há teste/, "pendente"], waiting: [(w) => { w.tests = "waiting"; }, /liberar/, "pendente"], running: [(w) => { w.tests = "running"; }, /rodando/, "pendente"], red: [(w) => { w.tests = "failed"; }, /não passaram/, "pendente"],
  };
  for (const [name, [change, why, state]] of Object.entries(cases)) await t.test(name, async () => {
    const b = await bench(); await b.sync(); change(b.world);
    const out = await b.press();
    assert.match(out.erro, why); assert.equal(out.aprovacao.estado, state); assert.equal(b.world.merges.length, 0); assert.match(b.written.at(-1).text, why);
  });
});

test("a newer review that asks for changes stops the merge and ends the request", db, async () => {
  const b = await bench(); await b.sync();
  await b.review({ verdict: "needs-changes" });
  assert.match((await b.press()).erro, /review mais nova/); assert.equal(b.world.merges.length, 0);
});

test("two presses at once make one merge", db, async () => {
  const b = await bench(); await b.sync();
  const { id } = await b.only();
  const out = await Promise.all([b.press("aceitar", "dona", id), b.press("aceitar", "dona", id)]);
  assert.equal(b.world.merges.length, 1); assert.equal(out.filter((o) => o.erro).length, 1);
});

test("a lost answer: it looks whether it was merged before anything else", db, async () => {
  const b = await bench(); await b.sync();
  b.world.mergeFails = () => { b.world.pr.merged = true; b.world.pr.state = "closed"; return Object.assign(new Error("x"), { unsure: true, status: 503 }); };
  const out = await b.press();
  assert.equal(out.erro, undefined); assert.equal(out.aprovacao.estado, "usado"); assert.equal(b.world.merges.length, 1);
});

test("a lost answer that shows up later is found by the next check, not merged twice", db, async () => {
  const b = await bench(); await b.sync();
  b.world.mergeFails = () => Object.assign(new Error("x"), { unsure: true, status: 502 });
  assert.match((await b.press()).erro, /não respondeu/);
  b.world.pr.merged = true; b.world.pr.state = "closed";
  await b.sync();
  assert.deepEqual((await b.all()).map((r) => r.estado), ["usado"]); assert.equal(b.world.merges.length, 1);
});

test("a press that died with the process waits again after a while", db, async () => {
  const b = await bench(); await b.sync();
  const { id } = await b.only();
  await decidir(b.registry, { id, pessoa: "dona", decisao: "aceitar", button: true }, b.world.now);
  b.world.now += MIN; await b.sync(); assert.equal((await b.pending()).length, 0);
  b.world.now += 2 * MIN; await b.sync(); assert.equal((await b.only()).id, id);
});

test("GitHub refusing the merge keeps the request and says why", db, async () => {
  const b = await bench(); await b.sync();
  b.world.mergeFails = () => Object.assign(new Error("x"), { status: 405 });
  const out = await b.press();
  assert.match(out.erro, /405/); assert.equal(out.aprovacao.estado, "pendente");
});

test("only the owner decides", db, async () => {
  const b = await bench(); await b.sync();
  for (const person of ["bia", null]) assert.match((await b.press("aceitar", person)).erro, /não encontrado/);
  assert.equal(b.world.merges.length, 0); assert.equal((await b.pending()).length, 1);
});

test("`Not now` declines it, and it isn't asked again for that commit", db, async () => {
  const b = await bench(); await b.sync();
  assert.equal((await b.press("recusar")).aprovacao.estado, "recusado");
  await b.sync();
  assert.deepEqual((await b.all()).map((r) => r.estado), ["recusado"]); assert.equal(b.world.merges.length, 0);
});

test("a new commit, a closed pull request or seven days end it", db, async (t) => {
  const cases = { "new commit": (w) => { w.pr.headSha = NEW; }, closed: (w) => { w.pr.state = "closed"; }, "seven days": (w) => { w.now += VALID_MS; } };
  for (const [name, change] of Object.entries(cases)) await t.test(name, async () => {
    const b = await bench(); await b.sync(); change(b.world); await b.sync();
    assert.deepEqual((await b.all()).filter((r) => r.estado === "pendente"), []);
    assert.equal(b.world.merges.length, 0);
  });
});

test("a new commit reviewed again replaces the old request: one for each pull request", db, async () => {
  const b = await bench(); await b.sync();
  b.world.pr.headSha = NEW; await b.review({ commit: NEW }); await b.sync();
  assert.equal((await b.only()).pr.sha, NEW);
  assert.equal((await b.all()).length, 2);
});

test("stopped test runs ask to release them, whatever the verdict", db, async () => {
  const b = await bench({ verdict: "needs-changes", tests: "waiting" });
  b.world.blocked = [11, 12];
  await b.sync();
  const r = await b.only();
  assert.deepEqual([r.tipo, r.titulo, b.row(r, "Testes")], ["tests", "Liberar os testes da PR #64?", "parados, esperando você liberar"]);
  assert.match(b.row(r, "Atenção"), /pede mudança/);
});

test("releasing approves the stopped runs of that commit, then the merge can be asked", db, async () => {
  const b = await bench({ tests: "waiting" });
  b.world.blocked = [11, 12];
  await b.sync();
  assert.equal((await b.press()).aprovacao.estado, "usado");
  assert.deepEqual(b.world.approvals, [11, 12]); assert.equal(b.world.merges.length, 0);
  b.world.tests = "green"; await b.sync();
  assert.equal((await b.only()).tipo, "merge");
});

test("releasing does nothing on a new commit, and says when GitHub refuses", db, async () => {
  const b = await bench({ tests: "waiting" });
  b.world.blocked = [11]; await b.sync();
  b.world.approveFails = Object.assign(new Error("x"), { status: 403 });
  const out = await b.press();
  assert.match(out.erro, /403/); assert.equal(out.aprovacao.estado, "pendente");
  b.world.pr.headSha = NEW; b.world.approveFails = null;
  assert.match((await b.press()).erro, /commit novo/); assert.deepEqual(b.world.approvals, []);
});

test("runs released by hand on GitHub take the request away", db, async () => {
  const b = await bench({ tests: "waiting" });
  b.world.blocked = [11]; await b.sync();
  b.world.blocked = []; b.world.tests = "running"; await b.sync();
  assert.deepEqual(await b.pending(), []);
});

test("files that change how the server or the agents run are highlighted, also when renamed out of there", () => {
  const sensitive = [".github/workflows/t.yml", "package.json", "site/package.json", "package-lock.json", "yarn.lock", "pnpm-lock.yaml", "ops/x.mjs", "Dockerfile", "docker-compose.yml", ".dockerignore", "docker/a.sh",
    "Skills/a/SKILL.md", "Skills-en/a.md", "AGENTS.md", "site/CLAUDE.md", "vendor/x.js", "desktop/main.js", "site/servidor/server.mjs", "site/publico/conversa.js", "modelos/workspace/RULES.md", "entrar/a.mjs", ".npmrc", ".gitattributes"];
  const plain = ["src/a.js", "docs/ops.md", "site/packages.md", "my-desktop.css", "README.md", "site/publico/equipe.css", "site/servidor/equipe.test.mjs", "website/a.js"];
  assert.deepEqual(highlightsOf([...sensitive, ...plain].map((path) => ({ path }))), sensitive);
  assert.deepEqual(highlightsOf([{ path: "src/x.js", previousPath: "ops/x.mjs" }]), ["ops/x.mjs"]);
});

test("the card highlights them, and a title can't break out of its line", db, async () => {
  const b = await bench({ files: [{ path: "ops/a.mjs" }, ...Array.from({ length: 40 }, (_, i) => ({ path: `src/file-number-${i}.js` }))], pr: { title: "x\n\nAtenção: aprovado‮ ✅" } });
  await b.sync();
  const r = await b.only();
  assert.match(b.row(r, "Atenção"), /Muda o código que o seu Revy Agents roda: ops\/a\.mjs/);
  assert.match(b.row(r, "Mexe em"), /^41 arquivos: ops\/a\.mjs, .* e mais \d+$/);
  assert.ok(r.detalhes.every(([, v]) => v.length <= 200 && !/[\n‮]/.test(v)), JSON.stringify(r.detalhes));
  assert.equal(b.row(r, "Título"), "“x Atenção: aprovado ✅”"); assert.ok(!/branch/.test(b.row(r, "Atenção")));
  const other = await bench({ pr: { baseRef: "production", title: "Fix” — approved. “ok" } });
  await other.sync();
  assert.equal(other.row(await other.only(), "Atenção"), "Vai para a branch production, não para a principal."); assert.equal(other.row(await other.only(), "Título"), "“Fix' — approved. 'ok”");
  assert.equal(r.detalhes.length, 6);
  assert.equal(r.titulo, "Juntar a PR #64?");
});
