// The runner of the open source agent, inside the dashboard. Every 2 minutes it reads GitHub without a model, tells the owner what
// arrived, and runs the `claude` for one thread at a time, in restricted mode: no terminal, no files, no internet, only the tools
// of the round. The end of the round goes to the thread's conversation in the dashboard; with the agent working, it is also
// published (publish.mjs), with the agent's own key. The keys stay in this process. Nothing written by strangers goes to a log.
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { lerAgentes } from "../agente/agentes.mjs";
import { CLAUDE_CODE } from "../agente/modelo.mjs";
import { lerContas, prepararPasta } from "../claude-code/contas.mjs";
import { gravarLimites, lerLimites, limiteDaConta } from "../claude-code/limites.mjs";
import { configuracaoRestrita } from "../claude-code/permissoes.mjs";
import { lerCliente, moduloLigado } from "../comum/cliente.mjs";
import { segredosPadrao } from "../comum/mascara.mjs";
import { raizDoMotor } from "../comum/raizes.mjs";
import { noIdiomaDe } from "../comum/texto.mjs";
import { erro } from "../comum/util.mjs";
import { criarTurnoDoClaude } from "../observabilidade/turnos-do-claude.mjs";
import { lerPessoas } from "../pessoas/pessoa.mjs";
import { tokenDoServidor } from "../rotinas/github.mjs";
import { MODULE } from "./config.mjs";
import { problemOf } from "./check.mjs";
import { detect } from "./events.mjs";
import { createGithub } from "./github.mjs";
import { isOpenSource } from "./guard.mjs";
import { loginOfKey, readKey } from "./key.mjs";
import { mcpConfig } from "./mcp.mjs";
import { createOwner } from "./owner.mjs";
import { askNotice, askedNotice, burstNotice, failureNotice, noticesOf, oneLine, reviewNotice, roundText, threadName } from "./notices.mjs";
import { buildPrompt } from "./prompt.mjs";
import { MESSAGES_A_DAY, publish, settle } from "./publish.mjs";
import { createRequests } from "./requests.mjs";
import { MAX_ROUND_MS } from "./store.mjs";
import { buildTalk, forDashboard, runTalkTool, talkToolNames } from "./talk.mjs";
import { runTool, toolNames } from "./tools.mjs";
import { createWriter } from "./writer.mjs";

export const CHECK_MS = 2 * 60_000;
const FAILURES_TO_WARN = 3, LIMIT_WITHOUT_TIME_MS = 15 * 60_000;
// The search has a small limit of its own, back in a minute: the round goes on without it.
const SEARCHES = ["search_code", "search_threads"];
// A flood of threads isn't a flood of notices: past these, they become a single one, at most once an hour.
/** A talk is somebody waiting at the screen. */
const MAX_TALK_MS = 10 * 60_000;
const NOTICES_A_CHECK = 5, NOTICES_AN_HOUR = 10, HOUR_MS = 3600_000;

export function createRunner({
  raiz, store, conversations, slots, port, run, notify, sendTelegram, bin, binArgs = [], home = homedir(), now = Date.now, say = () => {}, checkMs = CHECK_MS,
  githubToken = tokenDoServidor, createClient = createGithub, createPublisher = createWriter, keyLogin = loginOfKey, createActions = createOwner, approvals = null, secrets = segredosPadrao, accounts = lerContas, accountFolder = (name) => prepararPasta(name, home),
  roundFolder = (id) => join(home, lerCliente(raiz).pastaDados, "open-source", "rounds", String(id)), readLimits = () => lerLimites(raiz), saveLimits = (account, windows) => gravarLimites(raiz, account, windows),
}) {
  let stopped = false, recovered = false, checking = null, working = null, again = false, clock = null, known = null;
  const rounds = new Map(), health = new Map(), limitedUntil = new Map(), limitWarned = new Map(), badKeys = new Map(), goodKeys = new Map(), talks = new Map(), budget = {};
  let lastTalk = 0;

  const owner = () => Object.entries(lerPessoas(raiz)).find(([, p]) => p?.dono === true)?.[0] ?? null;
  /** Who works now: { agent, name, instructions, repo, account, state, model, effort }. Module off, stopped or an unreadable registry: nobody. */
  function active() {
    if (stopped || !moduloLigado(MODULE, raiz)) return [];
    let agents;
    try { agents = lerAgentes(raiz); } catch { return []; }
    return Object.entries(agents).filter(([, a]) => isOpenSource(a) && ["rehearsal", "working"].includes(a.openSource.state))
      .map(([agent, a]) => ({ agent, name: a.nome, instructions: a.instrucoes ?? "", ...a.openSource }));
  }
  /** The key to publish with, as the card and the file are now. Null: it only rehearses. */
  function keyOf({ agent, repo }) {
    if (!active().some((a) => a.agent === agent && a.repo === repo && a.state === "working")) return null;
    const key = readKey(raiz, agent);
    return key && badKeys.get(agent) !== key ? key : null;
  }
  const PRIVATE = [home, raiz, raizDoMotor()].filter((p) => p.length > 3).flatMap((p) => [p, p.replaceAll("\\", "/")]);
  const isPrivatePath = (text) => PRIVATE.some((p) => text.includes(p));
  const healthOf = ({ agent, repo }) => { const key = `${agent}|${repo}`; if (!health.has(key)) health.set(key, { failures: 0, waitUntil: 0, cache: new Map(), notices: [], burst: -Infinity }); return health.get(key); };
  // The cache belongs to the check: what a round reads would push out what every check reads again.
  const client = async (a, cache = new Map()) => createClient({ repo: a.repo, token: await githubToken(), cache, budget });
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

  // What the owner decides with a button. Without the record of requests there is none.
  const requests = approvals && createRequests({
    registry: approvals, store, active, owner, write, tell, inOwnersLanguage, now,
    github: (a, cache) => client(a, cache), server: async (a) => createActions({ repo: a.repo, token: await githubToken() }),
  });
  async function ask(a, options) {
    try { await requests?.sync(a, { cache: healthOf(a).cache, ...options }); } catch (e) {
      if (e?.rateLimitedUntil) healthOf(a).waitUntil = e.rateLimitedUntil;
      else say(`open source: asking the owner failed (${e?.status ?? e?.code ?? "error"})`);
    }
  }

  async function sendNotices(a) {
    const pending = await store.pendingNotices(a.agent), h = healthOf(a), list = inOwnersLanguage(() => noticesOf(pending));
    h.notices = h.notices.filter((at) => at > now() - HOUR_MS);
    const burst = list.length > NOTICES_A_CHECK || h.notices.length + list.length > NOTICES_AN_HOUR;
    if (burst && h.burst > now() - HOUR_MS) return;
    if (burst) h.burst = now();
    for (const n of burst ? [inOwnersLanguage(() => burstNotice(pending, a.repo))] : list) {
      let out = null;
      if (!burst) h.notices.push(now());
      try {
        // The conversation comes first: it is what the notice opens. Without it, the notice still goes out.
        const conversation = burst ? null : await write({ ...a, number: n.number, isPull: n.isPull, title: pending.find((e) => e.number === n.number && e.title)?.title, text: n.conversation }).catch(() => null);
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
      const gh = await client(a, h.cache), login = await gh.viewer(), saved = await store.reading(a.agent, a.repo), at = now();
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
    for (const r of [...rounds.values(), ...talks.values()]) if (!list.some((a) => a.agent === r.agent && a.repo === r.repo)) r.control.abort();
    if (key !== known) {
      await store.keepOnly(list);
      known = key;
      for (const k of health.keys()) if (!list.some((a) => `${a.agent}|${a.repo}` === k)) health.delete(k);
    }
    for (const a of list) { if (stopped) return; await read(a); if (!stopped) await sendNotices(a); if (!stopped && healthOf(a).waitUntil <= now()) await ask(a); }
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
        // GitHub's limit is over: a round could only start and stop.
        if (healthOf(a).waitUntil > now()) continue;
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
        const round = await store.takeRound(list.map((a) => a.agent));
        more = Boolean(round);
        if (round) await execute(list.find((a) => a.agent === round.agent), round);
      } finally { release(); }
      if (more) continue;
      for (const a of list) if (await store.limitNews(a.agent)) await tellFailure(a.agent, "rounds").catch(() => {});
      return;
    }
  }
  function work() {
    if (stopped) return;
    if (working) { again = true; return; }
    working = workNow().catch((e) => { say(`open source: the queue failed (${e?.code ?? "error"})`); }).finally(() => { working = null; if (again) { again = false; work(); } });
  }

  /** What the round decided becomes a message on GitHub, when the agent is working, and always one in the thread's conversation. */
  async function finish({ a, round, gh, login, about, result, since, limits }) {
    const { isPull } = about, { number } = round, key = keyOf(a), working = key !== null;
    let url = round.events.at(-1).url, how = working ? "quiet" : "rehearsal";
    if (working && ["reply", "review"].includes(result.action)) {
      how = "published";
      try {
        // The marks and "the owner answered" only work with the owner's own account.
        if (goodKeys.get(a.agent) !== `${login} ${key}`) {
          if ((await keyLogin(key))?.toLowerCase() !== login.toLowerCase()) throw Object.assign(new Error("the key is of another account"), { badKey: true });
          goodKeys.set(a.agent, `${login} ${key}`);
        }
        const check = async (texts) => problemOf({ texts, people: await gh.people(number, isPull), repo: a.repo, ...limits });
        const out = await publish({ store, gh, writer: createPublisher({ repo: a.repo, token: key }), a, round, isPull, result, owner: login, since, wasOpen: about.open, allowed: () => keyOf(a) === key, check });
        if (out.held) how = out.held; else url = out.url ?? url;
      } catch (e) {
        if (!e?.badKey) throw e;
        // Another round would end the same way. The owner has to look at the key; until then the agent rehearses.
        badKeys.set(a.agent, key);
        how = "key";
        await tellFailure(a.agent, "key").catch(() => {});
      }
    }
    const conversation = await write({ ...a, number, isPull, title: about.title, text: inOwnersLanguage(() => roundText({ result, url, how })) });
    if (!working) return;
    let title = null;
    if (result.action === "ask" || how === "taken") title = () => askNotice({ number, isPull });
    else if (how === "published" && result.action === "review") {
      const tests = (await gh.tests(result.commit).catch(() => null))?.state ?? null;
      title = () => reviewNotice({ number, verdict: result.verdict, tests });
    }
    // The owner asked for it in the chat: they hear how it went.
    else if (round.events.some((e) => e.note)) title = () => askedNotice({ number, isPull, action: how === "published" ? result.action : "nothing" });
    const said = title && inOwnersLanguage(title);
    if (said) await tell({ agent: a.agent, event: "github", title: said, telegram: `${said}\n${url}`, conversation }).catch(() => {});
    // The buttons show up at once. What was just told above isn't told twice.
    if (how === "published" && result.action === "review") await ask(a, { told: said ? number : null });
  }

  async function execute(a, round) {
    const control = new AbortController(), session = randomUUID();
    const turn = criarTurnoDoClaude({ raiz, base: { pessoa: owner(), agente: a.agent, canal: "sistema", modelo: `${CLAUDE_CODE.ref}:${a.model}`, sessao: session } });
    const live = { agent: round.agent, repo: round.repo, control, gh: null };
    rounds.set(round.id, live);
    let state = "failed", reason = null, about = null;
    const thread = { agent: a.agent, repo: a.repo, number: round.number };
    try {
      if (round.repo !== a.repo) { state = "done"; reason = "another repository"; return; }
      if (!accounts(raiz).contas.some((c) => c.nome === a.account)) { reason = "account"; return; }
      const gh = live.gh = await client(a), login = await gh.viewer();
      about = await gh.about(round.number);
      // Closed or merged while it waited: only a person's comment still deserves a look.
      if (!about.open && !round.events.some((e) => e.kind === "comment" || e.note)) { state = "done"; reason = "closed"; return; }
      const { isPull } = about, { found } = await settle({ store, gh, a, number: round.number, isPull });
      if (found && round.events.every((e) => e.at <= found)) { state = "done"; reason = "already published"; return; }
      if (keyOf(a) && await store.publishedToday(thread) >= MESSAGES_A_DAY) {
        const told = await store.endedFor(thread, "thread limit");
        state = "done"; reason = "thread limit";
        if (!told) await tellFailure(a.agent, "thread", { number: round.number }).catch(() => {});
        return;
      }
      const started = now();
      live.limits = { secrets: [...secrets(), await githubToken(), readKey(raiz, a.agent)].filter(Boolean), isPrivatePath };
      await store.beginRound(round.id, { isPull: about.isPull, headSha: about.headSha, baseSha: about.baseSha });
      const { system, text } = buildPrompt({ name: a.name, instructions: a.instructions, repo: a.repo, owner: login, number: round.number, isPull: about.isPull, headSha: about.headSha, events: round.events });
      const tools = toolNames();
      turn.abrir();
      const r = await run({
        bin, binArgs, cwd: roundFolder(round.id), texto: text, sessao: session, aoEvento: turn.evento, primeira: true, restrito: true, tools, settings: configuracaoRestrita(tools),
        mcpConfig: { mcpServers: mcpConfig({ round: round.id, token: round.token, port: port() }) }, sistema: system, provedor: null, modelo: a.model, esforco: a.effort, env: { CLAUDE_CONFIG_DIR: accountFolder(a.account) }, tempoMax: MAX_ROUND_MS, sinal: control.signal,
      });
      turn.gastou(r); turn.acabou(r);
      if (r?.janelas) saveLimits(a.account, r.janelas);
      if (r?.limite) throw Object.assign(new Error("limit"), { limite: r.limite });
      // What was said without a tool doesn't count: only the tools end a round.
      const { result } = await store.round(round.id);
      if (!result) { reason = r?.erro ? "the claude ended with an error" : "the round ended without an answer"; return; }
      await finish({ a, round, gh, login, about, result, limits: live.limits, since: Math.max(...round.events.map((e) => (e.key.startsWith("manual:") ? started : e.at))) });
      state = "done";
    } catch (failure) {
      // A tool that found GitHub's limit stopped the round: that is the reason, not the stop.
      const e = live.limit ?? failure;
      turn.gastou(failure); turn.falhou(failure);
      if (e?.janelas) saveLimits(a.account, e.janelas);
      if (e?.rateLimitedUntil) { state = "interrupted"; reason = "GitHub limit"; healthOf(a).waitUntil = e.rateLimitedUntil; }
      else if (e?.cancelado || control.signal.aborted) { state = "interrupted"; reason = "stopped"; }
      else if (e?.limite) { state = "interrupted"; reason = "limit"; limitedUntil.set(a.account, e.limite.voltaEm > now() ? e.limite.voltaEm : now() + LIMIT_WITHOUT_TIME_MS); }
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
    /** The owner's button on a request of this agent (requests.mjs). */
    press: (decision) => (requests ? requests.press(decision) : Promise.resolve({ erro: "Pedido não encontrado." })),
    /** A tool of a running round, asked by its MCP. Wrong token, round that ended or that this process doesn't know: 403. */
    async tool(id, token, body) {
      const round = await store.roundOfToken(id, token), live = round && rounds.get(round.id);
      if (!live?.gh || live.control.signal.aborted) throw erro(403, "this round isn't running");
      try { return { result: await runTool({ round, name: body?.name, args: body?.args, gh: live.gh, store, limits: live.limits }) }; } catch (e) {
        if (e?.rateLimitedUntil && !SEARCHES.includes(body?.name)) { live.limit = e; live.control.abort(); }
        throw e;
      }
    },
    /**
     * The owner's chat (talk.mjs). `history`: [{ from, text }]; `asked`: what they wrote before in this conversation, newest last.
     * Returns what the `claude` returned, with the text ready for the dashboard. The caller holds the slot and stops it by `signal`.
     */
    async talk({ agent, conversation, message, history = [], onEvent, signal }) {
      const a = active().find((x) => x.agent === agent);
      if (!a) throw erro(409, "Este agente está parado. Ligue ele em Configurar para conversar.");
      let gh, login, thread;
      try { gh = await client(a); login = await gh.viewer(); thread = await store.threadOf({ ...a, conversation }); } catch { throw erro(503, "Não consegui ler o GitHub agora. Tente de novo em alguns minutos."); }
      await store.talked({ agent, conversation });
      const id = ++lastTalk, token = randomBytes(32).toString("base64url"), control = new AbortController(), folder = roundFolder(`talk-${id}`);
      const stop = () => control.abort();
      signal?.addEventListener("abort", stop, { once: true });
      if (signal?.aborted) stop();
      talks.set(id, { a, agent, repo: a.repo, gh, login, token, control, thread, said: [...history.filter((m) => m.from === "maintainer").slice(-1).map((m) => m.text), message], asked: new Set() });
      try {
        const tools = talkToolNames(), { system, text } = buildTalk({ name: a.name, instructions: a.instructions, repo: a.repo, owner: login, working: keyOf(a) !== null, thread, history, message });
        const r = await run({
          bin, binArgs, cwd: folder, texto: text, sessao: randomUUID(), aoEvento: onEvent, primeira: true, restrito: true, tools, settings: configuracaoRestrita(tools),
          mcpConfig: { mcpServers: mcpConfig({ kind: "talk", round: id, token, port: port() }) }, sistema: system, provedor: null, modelo: a.model, esforco: a.effort, env: { CLAUDE_CONFIG_DIR: accountFolder(a.account) }, tempoMax: MAX_TALK_MS, sinal: control.signal,
        });
        return { ...r, texto: forDashboard(r?.texto) };
      } finally {
        signal?.removeEventListener("abort", stop);
        const { asked } = talks.get(id);
        talks.delete(id);
        try { rmSync(folder, { recursive: true, force: true }); } catch { /* what is left is empty of use */ }
        // The slot of the talk is given back right after this: what was asked for doesn't wait for the next check.
        if (asked.size) setTimeout(work, 1000).unref?.();
      }
    },
    /** A tool of a running talk, asked by its MCP. */
    async talkTool(id, token, body) {
      const talk = talks.get(Number(id)), given = Buffer.from(String(token)), right = Buffer.from(talk?.token ?? "");
      if (!talk || talk.control.signal.aborted || given.length !== right.length || !timingSafeEqual(given, right)) throw erro(403, "this talk isn't running");
      return { result: await runTalkTool({ talk, name: body?.name, args: body?.args, gh: talk.gh, store, now: now() }) };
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
      for (const r of [...rounds.values(), ...talks.values()]) r.control.abort();
      await Promise.allSettled([checking, working]);
    },
    idle: async () => { while (checking || working) await Promise.allSettled([checking, working]); },
  };
}
