// The runner of the open source agent, inside the dashboard. Every 2 minutes it reads GitHub without a model, tells the owner what
// arrived, and runs the `claude` for one thread at a time, in restricted mode: no terminal, no files, no internet, only the tools
// of the round. For now it only rehearses: the end of the round goes to the thread's conversation in the dashboard, and there is no
// code here that writes to GitHub. The key of GitHub stays in this process. Nothing written by strangers goes to a log.
import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { lerAgentes } from "../agente/agentes.mjs";
import { CLAUDE_CODE } from "../agente/modelo.mjs";
import { lerContas, prepararPasta } from "../claude-code/contas.mjs";
import { gravarLimites, lerLimites, limiteDaConta } from "../claude-code/limites.mjs";
import { configuracaoRestrita } from "../claude-code/permissoes.mjs";
import { lerCliente, moduloLigado } from "../comum/cliente.mjs";
import { noIdiomaDe } from "../comum/texto.mjs";
import { erro } from "../comum/util.mjs";
import { criarTurnoDoClaude } from "../observabilidade/turnos-do-claude.mjs";
import { lerPessoas } from "../pessoas/pessoa.mjs";
import { tokenDoServidor } from "../rotinas/github.mjs";
import { MODULE } from "./config.mjs";
import { detect } from "./events.mjs";
import { createGithub } from "./github.mjs";
import { isOpenSource } from "./guard.mjs";
import { mcpConfig } from "./mcp.mjs";
import { failureNotice, noticesOf, oneLine, rehearsalText, threadName } from "./notices.mjs";
import { buildPrompt } from "./prompt.mjs";
import { MAX_ROUND_MS } from "./store.mjs";
import { runTool, toolNames } from "./tools.mjs";

export const CHECK_MS = 2 * 60_000;
const FAILURES_TO_WARN = 3, LIMIT_WITHOUT_TIME_MS = 15 * 60_000;

export function createRunner({
  raiz, store, conversations, slots, port, run, notify, sendTelegram, bin, binArgs = [], home = homedir(), now = Date.now, say = () => {}, checkMs = CHECK_MS,
  githubToken = tokenDoServidor, createClient = createGithub, accounts = lerContas, accountFolder = (name) => prepararPasta(name, home),
  roundFolder = (id) => join(home, lerCliente(raiz).pastaDados, "open-source", "rounds", String(id)), readLimits = () => lerLimites(raiz), saveLimits = (account, windows) => gravarLimites(raiz, account, windows),
}) {
  let stopped = false, recovered = false, checking = null, working = null, again = false, clock = null, known = null;
  const rounds = new Map(), health = new Map(), limitedUntil = new Map(), limitWarned = new Map();

  const owner = () => Object.entries(lerPessoas(raiz)).find(([, p]) => p?.dono === true)?.[0] ?? null;
  /** Who works now: { agent, name, instructions, repo, account }. Module off, stopped or an unreadable registry: nobody. */
  function active() {
    if (stopped || !moduloLigado(MODULE, raiz)) return [];
    let agents;
    try { agents = lerAgentes(raiz); } catch { return []; }
    return Object.entries(agents).filter(([, a]) => isOpenSource(a) && a.openSource.state === "rehearsal")
      .map(([agent, a]) => ({ agent, name: a.nome, instructions: a.instrucoes ?? "", repo: a.openSource.repo, account: a.openSource.account }));
  }
  const healthOf = ({ agent, repo }) => { const key = `${agent}|${repo}`; if (!health.has(key)) health.set(key, { failures: 0, waitUntil: 0, cache: new Map() }); return health.get(key); };
  const client = async (a) => createClient({ repo: a.repo, token: await githubToken(), cache: healthOf(a).cache });
  const inOwnersLanguage = (fn) => noIdiomaDe(owner(), fn);

  async function tell({ agent, event, title, telegram = title, conversation = null }) {
    const person = owner();
    return notify({ pessoa: person, agente: agent, evento: event, titulo: title, conversa: conversation, link: conversation ? null : `/conversa?agente=${encodeURIComponent(agent)}`, noSino: true, telegram: person ? () => sendTelegram(person, agent, telegram) : null });
  }
  const tellFailure = (agent, reason, extra) => tell({ agent, event: "github-falhou", title: inOwnersLanguage(() => failureNotice(reason, extra)) });

  /** Adds a message to the thread's conversation and gives back its id. */
  async function write({ agent, repo, number, isPull, title = "", text }) {
    const id = await store.conversationOf({ agent, repo, number });
    const name = inOwnersLanguage(() => threadName(number, isPull));
    await conversations.registrar(owner(), { id, agente: agent, mensagens: [{ role: "assistant", texto: text, quando: now() }] }, { titulo: title ? `${name} · ${oneLine(title, 100)}` : name });
    return id;
  }

  async function sendNotices(a) {
    const pending = await store.pendingNotices(a.agent);
    for (const n of inOwnersLanguage(() => noticesOf(pending))) {
      let out = null;
      try {
        // The conversation comes first: it is what the notice opens. Without it, the notice still goes out.
        const conversation = await write({ ...a, number: n.number, isPull: n.isPull, title: pending.find((e) => e.number === n.number && e.title)?.title, text: n.conversation }).catch(() => null);
        out = await tell({ agent: a.agent, event: "github", title: n.title, telegram: n.telegram, conversation });
      } catch { say("open source: a notice failed"); }
      const arrived = out && (out.sino || out.push === "saiu" || out.push === "outros" || (out.telegram && !out.telegram.erro));
      await (arrived ? store.noticed(n.ids) : store.noticeFailed(n.ids));
    }
  }

  async function read(a) {
    const h = healthOf(a);
    if (h.waitUntil > now()) return;
    try {
      const gh = await client(a), login = await gh.viewer(), saved = await store.reading(a.agent, a.repo), at = now();
      let found;
      try { found = await detect({ gh, saved, owner: login, now: at }); } catch (e) {
        if (!e?.tooMany) throw e;
        // More than the reading takes in: starting over is better than being stuck, and the owner has to know.
        found = await detect({ gh, saved: null, owner: login, now: at });
        await tellFailure(a.agent, "gap");
      }
      if (stopped) return;
      await store.saveReading({ agent: a.agent, repo: a.repo, ...found });
      h.failures = 0;
    } catch (e) {
      if (e?.rateLimitedUntil) { h.waitUntil = e.rateLimitedUntil; return; }
      h.failures++;
      say(`open source: reading GitHub failed (${e?.status ?? e?.code ?? "error"})`);
      if (h.failures === FAILURES_TO_WARN) await tellFailure(a.agent, "github").catch(() => {});
    }
  }

  async function checkNow() {
    // What died with the previous process is closed first, or it would hold the queue. The database may take a while to answer.
    if (!recovered) { await store.recover(); recovered = true; }
    const list = active(), key = JSON.stringify(list.map((a) => [a.agent, a.repo]));
    for (const r of rounds.values()) if (!list.some((a) => a.agent === r.agent && a.repo === r.repo)) r.control.abort();
    if (key !== known) {
      await store.keepOnly(list);
      known = key;
      for (const k of health.keys()) if (!list.some((a) => `${a.agent}|${a.repo}` === k)) health.delete(k);
    }
    for (const a of list) { if (stopped) return; await read(a); if (!stopped) await sendNotices(a); }
    work();
  }
  /** One reading at a time. The rounds it starts go on by themselves. */
  const check = () => (checking ??= checkNow().catch((e) => { if (active().length) say(`open source: the check failed (${e?.code ?? e?.status ?? "error"})`); }).finally(() => { checking = null; }));

  /** Until when the account can't work, or null. */
  function limitOf(account) {
    const until = Math.max(limiteDaConta(readLimits()[account], now()) ?? 0, limitedUntil.get(account) ?? 0);
    return until > now() ? until : null;
  }

  async function workNow() {
    while (!stopped) {
      const list = [];
      for (const a of active()) {
        const until = limitOf(a.account);
        if (!until) { list.push(a); continue; }
        if (limitWarned.get(a.account) === until) continue;
        limitWarned.set(a.account, until);
        await tellFailure(a.agent, "limit").catch(() => {});
      }
      if (!list.length) return;
      // A common slot: the owner's chat and the pipeline go first.
      const release = slots.tentar();
      if (!release) return;
      let more;
      try {
        const round = await store.takeRound(list.map((a) => a.agent), { now: now() });
        more = Boolean(round);
        if (round) await execute(list.find((a) => a.agent === round.agent), round);
      } finally { release(); }
      if (!more) return;
    }
  }
  function work() {
    if (stopped) return;
    if (working) { again = true; return; }
    working = workNow().catch((e) => { say(`open source: the queue failed (${e?.code ?? "error"})`); }).finally(() => { working = null; if (again) { again = false; work(); } });
  }

  async function execute(a, round) {
    const control = new AbortController(), session = randomUUID();
    const turn = criarTurnoDoClaude({ raiz, base: { pessoa: owner(), agente: a.agent, canal: "sistema", modelo: CLAUDE_CODE.ref, sessao: session } });
    const live = { agent: round.agent, repo: round.repo, control, gh: null };
    rounds.set(round.id, live);
    let state = "failed", reason = null, about = null;
    try {
      if (round.repo !== a.repo) { state = "done"; reason = "another repository"; return; }
      if (!accounts(raiz).contas.some((c) => c.nome === a.account)) { reason = "account"; return; }
      const gh = live.gh = await client(a), login = await gh.viewer();
      about = await gh.about(round.number);
      // Closed or merged while it waited: only a person's comment still deserves a look.
      if (!about.open && !round.events.some((e) => e.kind === "comment")) { state = "done"; reason = "closed"; return; }
      await store.noteRound(round.id, { isPull: about.isPull, headSha: about.headSha, baseSha: about.baseSha });
      const { system, text } = buildPrompt({ name: a.name, instructions: a.instructions, repo: a.repo, owner: login, number: round.number, isPull: about.isPull, headSha: about.headSha, events: round.events });
      const tools = toolNames();
      turn.abrir();
      const r = await run({
        bin, binArgs, cwd: roundFolder(round.id), texto: text, sessao: session, aoEvento: turn.evento, primeira: true, restrito: true, tools, settings: configuracaoRestrita(tools),
        mcpConfig: { mcpServers: mcpConfig({ round: round.id, token: round.token, port: port() }) }, sistema: system, provedor: null, env: { CLAUDE_CONFIG_DIR: accountFolder(a.account) }, tempoMax: MAX_ROUND_MS, sinal: control.signal,
      });
      turn.gastou(r); turn.acabou(r);
      if (r?.janelas) saveLimits(a.account, r.janelas);
      if (r?.limite) throw Object.assign(new Error("limit"), { limite: r.limite });
      // What was said without a tool doesn't count: only the tools end a round.
      const { result } = await store.round(round.id);
      if (!result) { reason = r?.erro ? "the claude ended with an error" : "the round ended without an answer"; return; }
      await write({ ...a, number: round.number, isPull: about.isPull, title: about.title, text: inOwnersLanguage(() => rehearsalText({ result, url: round.events.at(-1).url })) });
      state = "done";
    } catch (e) {
      turn.gastou(e); turn.falhou(e);
      if (e?.janelas) saveLimits(a.account, e.janelas);
      if (e?.cancelado || control.signal.aborted) { state = "interrupted"; reason = "stopped"; }
      else if (e?.limite) { state = "interrupted"; reason = "limit"; limitedUntil.set(a.account, e.limite.voltaEm > now() ? e.limite.voltaEm : now() + LIMIT_WITHOUT_TIME_MS); }
      else if (e?.rateLimitedUntil) { state = "interrupted"; reason = "GitHub limit"; healthOf(a).waitUntil = e.rateLimitedUntil; }
      else reason = "the round failed";
    } finally {
      rounds.delete(round.id);
      turn.gravar();
      try { rmSync(roundFolder(round.id), { recursive: true, force: true }); } catch { /* what is left is empty of use */ }
      if (state === "failed") say(`open source: round ${round.id} failed: ${reason}`);
      const { gaveUp } = await store.finishRound(round.id, state, { reason });
      // The work went back to the queue: if the agent was turned off in the middle, the next check throws it away.
      if (state === "interrupted") known = null;
      if (gaveUp) await tellFailure(a.agent, "round", { number: round.number }).catch(() => {});
    }
  }

  return {
    check,
    /** A tool of a running round, asked by its MCP. Wrong token, round that ended or that this process doesn't know: 403. */
    async tool(id, token, body) {
      const round = await store.roundOfToken(id, token), live = round && rounds.get(round.id);
      if (!live?.gh || live.control.signal.aborted) throw erro(403, "this round isn't running");
      return { result: await runTool({ round, name: body?.name, args: body?.args, gh: live.gh, store }) };
    },
    /** Starts even with the module off: that is what forgets the old reading, so turning it on later starts from that moment. */
    async start() {
      if (stopped) return;
      clock = setInterval(check, checkMs); clock.unref?.();
      return check();
    },
    async stop() {
      stopped = true;
      clearInterval(clock);
      for (const r of rounds.values()) r.control.abort();
      await Promise.allSettled([checking, working]);
    },
    idle: async () => { while (checking || working) await Promise.allSettled([checking, working]); },
  };
}
