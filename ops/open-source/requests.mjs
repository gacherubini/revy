// The two things the owner decides with a button: merging a reviewed pull request and letting its stopped tests run. The engine asks,
// from a review it published and from what it reads on GitHub itself; the model has no tool for either. When the button is pressed
// everything is read again, and the engine carries it out with the server's own GitHub login (owner.mjs).
import { randomBytes } from "node:crypto";
import { idDaEntrada, pessoaDaEntrada } from "../agente/agentes.mjs";
import { decidir, engineRequests, isEngineRequest, lerAprovacao } from "../aprovacao/aprovacao.mjs";
import { tx } from "../comum/texto.mjs";
import { oneLine } from "./notices.mjs";

export const VALID_MS = 7 * 24 * 3600_000;
/** A press that the process didn't live to finish goes back to waiting; the next one looks at GitHub before anything. */
const STUCK_MS = 2 * 60_000;
const PER_CHECK = 30, MAX_VALUE = 200;

const LOCKFILES = ["package-lock.json", "npm-shrinkwrap.json", "yarn.lock", "pnpm-lock.yaml", "bun.lock", "bun.lockb"];
const SENSITIVE = [
  // The dashboard, except what only changes how it looks and its tests.
  /(^|\/)site\/(?!.*\.(css|svg|png|jpe?g|webp|gif|ico|woff2?|md|test\.mjs)$)/i,
  /(^|\/)(\.github|ops|modelos|entrar|vendor|desktop|docker|skills[^/]*)\//i,
  new RegExp(`(^|/)(package\\.json|${LOCKFILES.join("|").replaceAll(".", "\\.")}|\\.npmrc|\\.gitattributes|agents\\.md|claude\\.md)$`, "i"),
  /(^|\/)(dockerfile[^/]*|[^/]+\.dockerfile|\.dockerignore|(docker-)?compose[^/]*\.ya?ml)$/i,
];
/** The changed files that change how the server or the agents run, by the name they have or had. */
export const highlightsOf = (files) => [...new Set(files.flatMap((f) => [f.path, f.previousPath]).filter((p) => p && SENSITIVE.some((re) => re.test(p))))];

/** As many names as fit in a line of the card, and how many were left out. */
function listed(paths, room) {
  const shown = [];
  for (const p of paths.map((x) => oneLine(x, 80))) {
    if (shown.length && [...shown, p].join(", ").length > room) break;
    shown.push(p);
  }
  const list = shown.join(", "), rest = paths.length - shown.length;
  return rest ? tx`${list} e mais ${rest}` : list;
}

/** Title and author were written by strangers: one line each, and the title between quotes, so it reads as theirs. */
function rowsOf({ kind, pr, review, files, truncated, main }) {
  const n = files.length, marked = highlightsOf(files);
  const tests = kind === "merge" ? tx("verdes") : tx("parados, esperando você liberar");
  const summary = oneLine(review.text.replace(/^\s*(#+|[-*>])\s+/gm, "").replace(/[*`]/g, ""), MAX_VALUE - 20);
  const touched = n === 1 ? tx`1 arquivo: ${listed(files.map((f) => f.path), 150)}` : tx`${n} arquivos: ${listed(files.map((f) => f.path), 150)}`;
  const warnings = [
    ...(review.verdict === "ready" ? [] : [tx("A review pede mudança.")]),
    ...(marked.length ? [tx`Muda como o servidor ou os agentes rodam: ${listed(marked, 110)}`] : []),
    ...(pr.baseRef !== main ? [tx`Vai para a branch ${oneLine(pr.baseRef, 40)}, não para a principal.`] : []),
    ...(truncated ? [tx("O diff não coube inteiro: confira no GitHub.")] : []),
  ].join(" ");
  return [["Título", `“${oneLine(pr.title, 120).replace(/[“”"]/g, "'")}”`], ["Autor", oneLine(pr.author, 40)], ["Resumo", summary], ["Mexe em", oneLine(touched, MAX_VALUE)], ["Testes", tests],
    ...(warnings ? [["Atenção", oneLine(warnings, MAX_VALUE)]] : [])];
}

/** Why a merge can't happen now, or null. */
function blockOf(pr, tests) {
  if (pr.draft) return tx("Não juntei: a PR está como rascunho.");
  if (pr.mergeable === false) return tx("Não juntei: a PR tem conflito com a branch principal.");
  if (pr.mergeable !== true) return tx("Não juntei: o GitHub ainda não disse se há conflito. Tente de novo em um minuto.");
  if (tests === "green") return null;
  if (tests === "running") return tx("Não juntei: os testes ainda estão rodando.");
  if (tests === "waiting") return tx("Não juntei: os testes esperam você liberar.");
  if (tests === "failed") return tx("Não juntei: os testes não passaram.");
  return tx("Não juntei: não há teste nenhum registrado nesse commit.");
}

/** Why a request doesn't stand for the pull request any more, or null. */
function staleOf(r, pr) {
  if (pr.state !== "open") return tx("Não fiz nada: a PR já foi fechada.");
  if (pr.headSha !== r.pr.sha) return tx("Não fiz nada: entrou commit novo depois da review.");
  if (pr.baseRef !== r.pr.baseRef) return tx("Não fiz nada: a PR agora aponta para outra branch.");
  return null;
}

/**
 * `active()`: the agents working now. `github(a, cache)` reads and `server(a)` acts, both with the server's login. `write` adds a line
 * to the thread's conversation and returns its id; `tell` notifies the owner. `inOwnersLanguage(fn)` runs `fn` in their language.
 */
export function createRequests({ registry, store, active, owner, github, server, write, tell, inOwnersLanguage = (fn) => fn(), now = Date.now }) {
  const running = new Set();
  let line = Promise.resolve();
  const put = (r, changes, from = r.estado) => registry.trocar({ ...r, ...changes }, from);
  /** `stale`: the pull request moved, so it may be asked again. What was declined, used or ran out of time isn't. */
  const end = (r, from) => put(r, { estado: "expirado", decidido: now(), motivo: "stale" }, from);
  const done = (r, from) => put(r, { estado: "usado", decidido: r.decidido ?? now(), usado: now() }, from);
  const samePull = (r, a, number) => r.pr.agent === a.agent && r.pr.repo === a.repo && r.pr.numero === number;

  async function create(a, { kind, number, pr, review, gh, quiet }) {
    const { files, truncated } = await gh.changes(number, pr.headSha), main = await gh.mainBranch();
    const person = owner();
    const news = () => (kind === "merge" ? tx`PR #${number} está pronta para juntar: revisada e com os testes verdes.` : tx`PR #${number}: os testes esperam você liberar.`);
    const conversation = await write({ ...a, number, isPull: true, title: pr.title, text: inOwnersLanguage(news) });
    // One request for each pull request: the new one takes the place of what was waiting.
    for (const old of await engineRequests(registry, now())) if (old.estado === "pendente" && old.pr.repo === a.repo && old.pr.numero === number) await end(old);
    await registry.gravar({
      id: randomBytes(8).toString("hex"), tipo: kind, agente: idDaEntrada(person, a.agent), chave: null, sessao: conversation, canal: null, hash: null,
      // The title stays in Portuguese, the panel's key; the values are written once, in the owner's language.
      titulo: kind === "merge" ? `Juntar a PR #${number}?` : `Liberar os testes da PR #${number}?`, onde: "GitHub",
      detalhes: inOwnersLanguage(() => rowsOf({ kind, pr, review, files, truncated, main })),
      pr: { agent: a.agent, repo: a.repo, numero: number, sha: pr.headSha, baseRef: pr.baseRef },
      criado: now(), expira: now() + VALID_MS, estado: "pendente", decidido: null,
    });
    if (!quiet) { const said = inOwnersLanguage(news); await tell({ agent: a.agent, event: "github", title: said, telegram: `${said}\n${pr.url}`, conversation }).catch(() => {}); }
  }

  async function look(a, number, { review, mine, gh, quiet }) {
    const waiting = mine.filter((r) => r.estado === "pendente"), stuck = mine.filter((r) => r.estado === "aceito" && !running.has(r.id) && now() - r.decidido > STUCK_MS);
    const pr = await gh.pull(number);
    for (const r of [...waiting, ...stuck]) {
      if (r.tipo === "merge" && r.tried && pr.merged && pr.headSha === r.pr.sha) await done(r);
      else if (inOwnersLanguage(() => staleOf(r, pr)) || (r.tipo === "merge" && !(review?.verdict === "ready" && review.commit === r.pr.sha))) await end(r);
      else if (r.estado === "aceito") await put(r, { estado: "pendente", decidido: null, tried: true });
    }
    if (!review || pr.state !== "open" || pr.headSha !== review.commit || mine.some((r) => r.estado === "aceito")) return;
    const tests = (await gh.tests(pr.headSha)).state;
    const blocked = tests !== "green" && tests !== "absent" && (await (await server(a)).blockedRuns(pr.headSha)).length > 0;
    if (!blocked) for (const r of await engineRequests(registry, now())) if (r.tipo === "tests" && r.estado === "pendente" && samePull(r, a, number)) await end(r);
    const kind = blocked ? "tests" : review.verdict === "ready" && inOwnersLanguage(() => blockOf(pr, tests)) === null ? "merge" : null;
    // Asked once for each commit: what the owner declined or let expire isn't asked again.
    if (kind && !mine.some((r) => r.tipo === kind && r.pr.sha === pr.headSha && r.motivo !== "stale")) await create(a, { kind, number, pr, review, gh, quiet });
  }

  async function syncNow(a, { told = null, cache } = {}) {
    if (!owner()) return;
    const reviews = new Map((await store.publishedReviews({ agent: a.agent, repo: a.repo, since: now() - VALID_MS })).map((r) => [r.number, r]));
    const all = (await engineRequests(registry, now())).filter((r) => r.pr.agent === a.agent && r.pr.repo === a.repo);
    const open = all.filter((r) => r.estado === "pendente" || r.estado === "aceito").map((r) => r.pr.numero);
    const numbers = [...new Set([...open, ...[...reviews.keys()].sort((x, y) => y - x)])].slice(0, PER_CHECK);
    if (!numbers.length) return;
    const gh = await github(a, cache);
    for (const number of numbers) {
      try { await look(a, number, { review: reviews.get(number), mine: all.filter((r) => r.pr.numero === number), gh, quiet: told === number }); } catch (e) {
        if (e?.rateLimitedUntil) throw e;
        // One pull request that can't be read doesn't hold the others: the next check tries again.
      }
    }
  }

  /** Does what was pressed: { end: why } it can't any more, { keep: why } not now, or { done: what happened }. */
  async function merge(a, r, gh, acts) {
    const { numero, sha } = r.pr, pr = await gh.pull(numero);
    if (pr.merged && pr.headSha === sha) return { done: tx`A PR #${numero} já está junta.` };
    const stale = staleOf(r, pr);
    if (stale) return { end: stale };
    const review = (await store.publishedReviews({ agent: a.agent, repo: a.repo, since: 0 })).find((x) => x.number === numero);
    if (review?.verdict !== "ready" || review.commit !== sha) return { end: tx("Não juntei: a review mais nova não diz que está pronta.") };
    const block = blockOf(pr, (await gh.tests(sha)).state);
    if (block) return { keep: block };
    try { await acts.merge(numero, sha); } catch (e) {
      // The answer may have been lost after GitHub did it: look before saying anything.
      const after = await gh.pull(numero).catch(() => null);
      if (after?.merged && after.headSha === sha) return { done: tx`Juntei a PR #${numero}.` };
      if (e?.status === 409) return { end: tx("Não fiz nada: entrou commit novo depois da review.") };
      if (e?.unsure) return { keep: tx("O GitHub não respondeu e a PR ainda não aparece junta. Confira no GitHub ou tente de novo.") };
      return { keep: tx`O GitHub não deixou juntar (resposta ${e?.status ?? "?"}). Veja as regras da branch e o acesso do login do gh no servidor.` };
    }
    return { done: tx`Juntei a PR #${numero}.` };
  }

  async function release(r, gh, acts) {
    const { numero, sha } = r.pr, stale = staleOf(r, await gh.pull(numero));
    if (stale) return { end: stale };
    const blocked = await acts.blockedRuns(sha), released = { done: tx`Liberei os testes da PR #${numero}.` };
    if (!blocked.length) return r.tried ? released : { end: tx("Não há teste parado nesse commit.") };
    let status = null;
    for (const id of blocked) { try { await acts.approve(id); } catch (e) { status = e?.status ?? "?"; } }
    if (status === null || !(await acts.blockedRuns(sha)).length) return released;
    return { keep: tx`O GitHub não deixou liberar os testes (resposta ${status}). Confira o acesso do login do gh no servidor.` };
  }

  return {
    sync(a, options) {
      const turn = line.then(() => syncNow(a, options));
      line = turn.catch(() => {});
      return turn;
    },

    /** The owner's button. Returns { aprovacao } when it was done or declined, or { erro, aprovacao? } with why not. */
    async press({ id, person, decisao }) {
      const found = await lerAprovacao(registry, id);
      if (!isEngineRequest(found) || person !== owner() || pessoaDaEntrada(found.agente) !== person) return { erro: "Pedido não encontrado." };
      const decide = (d) => decidir(registry, { id, pessoa: person, decisao: d, button: true }, now());
      if (decisao !== "aceitar") return decide(decisao);
      const a = active().find((x) => x.agent === found.pr.agent && x.repo === found.pr.repo);
      if (!a) return { erro: inOwnersLanguage(() => tx("Não fiz nada: o agente está parado, o módulo está desligado ou a ficha dele não pôde ser lida.")), aprovacao: found };
      running.add(id);
      try {
        // Taking the request is what makes two presses one: only the first finds it waiting.
        const taken = await decide("aceitar");
        if (taken.erro) return taken;
        const r = taken.aprovacao;
        const out = await inOwnersLanguage(async () => {
          try {
            const gh = await github(a), acts = await server(a);
            return r.tipo === "merge" ? await merge(a, r, gh, acts) : await release(r, gh, acts);
          } catch { return { keep: tx("Não consegui falar com o GitHub. Nada foi confirmado: tente de novo.") }; }
        });
        const why = out.end ?? out.keep;
        if (out.done) await done(r);
        else if (out.end) await end(r);
        else await put(r, { estado: "pendente", decidido: null, tried: true });
        await write({ ...a, number: r.pr.numero, isPull: true, text: out.done ?? why }).catch(() => {});
        const aprovacao = await lerAprovacao(registry, id);
        return why ? { erro: why, aprovacao } : { aprovacao };
      } finally { running.delete(id); }
    },
  };
}
