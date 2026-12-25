// What a routine's `claude` may run in Bash. It reads third-party text (description, comments, code) with the
// server's GH_TOKEN in the environment, so the default is inverted and depends on the mode. With a target (`--repo/--pr`, review
// routine) only read `gh`, the pending review created by quoted heredoc and local reading in the folders pass; the rest
// denies, and only a `gh` write with a known action asks for the owner's "yes". Without a target (generic routine) reading passes and what
// is not reading asks, and approving, requesting changes or touching a review asks with its own card; what touches the token,
// pushes, merges or deletes a repo denies. In the review routine approving is never claude's: the owner chooses when sending.
// `classificar` runs nothing: it reads the command as bash would (quotes, escapes, heredoc, separators). Order:
// classifies each simple command (in review, "ask" becomes "deny"); applies the denials on the text and per command
// (token, push, wrappers, environment variable with gh); closes with three late nets: `gh pr review` where it could run,
// a variable in a command with gh and APPROVE/REQUEST_CHANGES in a write. Deny beats ask, ask beats pass.
import { expandir, semMensagens, PUSH, GIT_GRAVA, GIT_ALTERA_REMOTO } from "./trava.mjs";

const NIVEL = { passa: 0, pedir: 1, negar: 2 };
const passa = (acao = "ler") => ({ decisao: "passa", motivo: "", acao });
const pedir = (motivo, acao) => ({ decisao: "pedir", motivo, acao });
const negar = (motivo, acao) => ({ decisao: "negar", motivo, acao });
const pior = (a, b) => (NIVEL[b.decisao] > NIVEL[a.decisao] ? b : a);

// ---- Reading the command as bash reads it ----------------------------------------------------------------------------

class Ilegivel extends Error {}
const META = " \t\n;&|<>()";

// A word: `valor` without quotes or escapes; `expande` when there is $ or ` outside single quotes; `glob` for * ? [ {
// outside quotes; `til` for ~ outside quotes at the start or after = or : (where bash swaps in the home folder); `citada` when some part came quoted or escaped.
function lerPalavra(t, i) {
  const ini = i;
  let valor = "", citada = false, expande = false, glob = false, curinga = false, til = false;
  while (i < t.length) {
    const c = t[i];
    if (META.includes(c)) break;
    if (c === "\\") {
      if (t[i + 1] === "\n") { i += 2; continue; }
      if (i + 1 >= t.length) throw new Ilegivel("barra no fim");
      valor += t[i + 1]; citada = true; i += 2; continue;
    }
    if (c === "'") {
      const f = t.indexOf("'", i + 1);
      if (f < 0) throw new Ilegivel("aspas sem fechar");
      valor += t.slice(i + 1, f); citada = true; i = f + 1; continue;
    }
    if (c === '"') {
      citada = true; i++;
      let fechou = false;
      while (i < t.length) {
        const d = t[i];
        if (d === '"') { fechou = true; i++; break; }
        if (d === "\\" && i + 1 < t.length && '$`"\\\n'.includes(t[i + 1])) { if (t[i + 1] !== "\n") valor += t[i + 1]; i += 2; continue; }
        if (d === "$" || d === "`") expande = true;
        valor += d; i++;
      }
      if (!fechou) throw new Ilegivel("aspas sem fechar");
      continue;
    }
    if (c === "$" || c === "`") expande = true;
    if ("*?[{".includes(c)) glob = true;
    if ("*?[".includes(c)) curinga = true;
    if (c === "~" && (valor === "" || /[=:]$/.test(valor))) til = true;
    valor += c; i++;
  }
  return { palavra: { valor, cru: t.slice(ini, i), citada, expande, glob, curinga, til }, i };
}

const REDIRS = ["&>>", "&>", "<<<", "<<-", "<<", "<>", "<&", ">>", ">&", ">|", "<", ">"];

// Simple commands: { palavras, redirs, heredocs, pipe (receives the previous one's output) }. Throws Ilegivel on what it cannot read:
// unclosed quotes, `(`/`)` (subshell, $(...), <(...)), redirection without a target, heredoc without an end.
export function lerShell(t) {
  const comandos = [];
  let cmd = null, pendentes = [], i = 0;
  const novo = (pipe) => { cmd = { palavras: [], redirs: [], heredocs: [], pipe }; };
  const fechar = (pipe) => { if (cmd.palavras.length || cmd.redirs.length) comandos.push(cmd); novo(pipe); };
  novo(false);
  while (i < t.length) {
    const c = t[i];
    if (c === " " || c === "\t") { i++; continue; }
    if (c === "\\" && t[i + 1] === "\n") { i += 2; continue; }
    if (c === "\n") { fechar(false); i = lerHeredocs(t, i + 1, pendentes); pendentes = []; continue; }
    if (c === "#") { while (i < t.length && t[i] !== "\n") i++; continue; }
    if (c === "(" || c === ")") throw new Ilegivel("subshell ou substituição");
    const fd = /^\d+(?=[<>])/.exec(t.slice(i, i + 12));
    const op = REDIRS.find((r) => t.startsWith(r, i + (fd ? fd[0].length : 0)));
    if (op && (fd || c === "<" || c === ">" || c === "&")) {
      i += (fd ? fd[0].length : 0) + op.length;
      while (t[i] === " " || t[i] === "\t") i++;
      if (i >= t.length || META.includes(t[i])) throw new Ilegivel("redirecionamento sem alvo");
      const r = lerPalavra(t, i); i = r.i;
      const redir = { op, fd: fd ? Number(fd[0]) : null, alvo: r.palavra };
      cmd.redirs.push(redir);
      if (op === "<<" || op === "<<-") {
        const h = { redir, delim: r.palavra.valor, citado: r.palavra.citada, tira: op === "<<-", corpo: null, ini: -1, fim: -1 };
        cmd.heredocs.push(h); pendentes.push(h);
      }
      continue;
    }
    if (c === ";" || c === "&" || c === "|") {
      const dois = t.slice(i, i + 2);
      if (dois === "&&" || dois === "||" || dois === ";;") { fechar(false); i += 2; continue; }
      if (dois === "|&") { fechar(true); i += 2; continue; }
      fechar(c === "|"); i++; continue;
    }
    const r = lerPalavra(t, i); i = r.i;
    cmd.palavras.push(r.palavra);
  }
  fechar(false);
  if (pendentes.length) throw new Ilegivel("heredoc sem fim");
  return comandos;
}

// Body of the heredocs waiting for the end of the line. bash closes on the line equal to the delimiter (with <<-, without the leading tabs);
// without that line, the heredoc has no end and the command is unreadable.
function lerHeredocs(t, i, pendentes) {
  for (const h of pendentes) {
    const linhas = [];
    h.ini = i;
    for (;;) {
      if (i >= t.length) throw new Ilegivel("heredoc sem fim");
      const nl = t.indexOf("\n", i);
      const bruta = nl < 0 ? t.slice(i) : t.slice(i, nl);
      const linha = h.tira ? bruta.replace(/^\t+/, "") : bruta;
      const prox = nl < 0 ? t.length : nl + 1;
      if (linha === h.delim) { h.fim = i; i = prox; break; }
      linhas.push(linha); i = prox;
    }
    h.corpo = linhas.length ? linhas.join("\n") + "\n" : "";
  }
  return i;
}

// ---- Regra 1: negar -------------------------------------------------------------------------------------------------

const TOKEN = /(?:GH|GITHUB)_(?:ENTERPRISE_)?TOKEN|\.config[\\/]+(?:\.[\\/]+)*gh(?![\w.-])|\/proc(?![\w.-])|[\\/]environ(?![\w.-])|\/dev\/(?:fd|stdin)(?![\w.-])/i;
const GH_AUTH = /(^|[\s;&|(`"'=\\/])gh(?:\.exe)?\s+auth(?![\w-])/;
const GH_NUNCA = /(^|[\s;&|(`"'=\\/])gh(?:\.exe)?\s+(?:pr\s+merge|repo\s+(?:delete|archive)|release\s+delete)(?![\w-])/;
// They read file names from another file and show them in the error: with /dev/fd/../environ, the whole environment — review C2.
const LE_NOMES = /files0-from|ignore-revs-file/i;
const PRINTENV = /(^|[^\w.-])printenv(?![\w.-])/;
const GH_INPUT_ARQUIVO = /(^|[\s;&|(`"'=\\/])gh(?:\.exe)?\s[^\n;&|]*\bapi\b[^\n;&|]*--input(?:=|\s+)(?!-(?:[\s<>;&|)]|$))\S/;
const JQ_ENV = /\$ENV\b|(^|[^\w.$-])env(?![\w-])/;
const ARGS_DE_FORA = new Set(["xargs", "find", "parallel"]);
const EMBRULHA = new Set(["exec", "command", "builtin", "nohup", "nice", "time", "timeout", "sudo", "doas", "xargs", "stdbuf", "setsid", "chroot", "find", "watch", "strace", "ltrace"]);
const MOSTRA_VARIAVEIS = new Set(["export", "declare", "typeset", "readonly", "local"]);
const base = (nome) => nome.replace(/^.*\//, "");

const M_TOKEN = "o comando toca o token do GitHub do servidor: não.";
const M_PUSH = "git push não é da rotina: o review fica pendente no GitHub.";
const M_GIT_GRAVA = "git com --output, --ext-diff, --textconv ou -o grava arquivo ou roda programa externo: não.";
const M_REMOTO = "o remoto do repositório não pode ser mexido.";
const M_NUNCA = "merge de PR e apagar ou arquivar repositório não são da rotina: o dono faz à mão.";
const M_ENV = "mostrar o ambiente expõe o token do GitHub do servidor: não.";
const M_LE_NOMES = "--files0-from e --ignore-revs-file leem outro arquivo e mostram o conteúdo: não.";
const M_INPUT = "gh api --input só com o corpo no próprio comando (--input - com heredoc), nunca de arquivo.";
const M_APROVAR = "aprovar a PR ou pedir mudanças não é da rotina: o dono faz isso pelo GitHub.";
const A_APROVAR = "aprovar a PR ou pedir mudanças";
const M_REVIEW = "a rotina só cria o review pendente, por heredoc citado; enviar ou mexer em review de outro jeito não é dela: o dono envia.";
const A_REVIEW = "enviar o review";
const M_SO_LER = "na rotina de review o claude só usa o gh e lê arquivos nas pastas da rotina; outro programa, variável no nome do programa ou leitura fora disso não é da rotina (para filtrar JSON, use o --jq do gh, não jq).";
const M_GH_FORA = "na rotina de review só rodam os comandos embutidos do gh (pr, issue, api, search, run, repo, release, workflow, label, status, browse): alias e extensão não.";
const M_VARIAVEL_GH = "variável de ambiente num comando com gh troca a config, o alias ou a extensão que o gh usa: não.";
// Built-in gh commands the review routine uses. gh does not expand an alias named like a built-in, so anything outside
// this list (alias, extension) denies.
const GH_EMBUTIDOS = new Set(["pr", "issue", "api", "search", "run", "repo", "release", "workflow", "label", "status", "browse"]);
const ATRIBUICAO = /^[A-Za-z_][A-Za-z0-9_]*(?:\[[^\]]*\])?\+?=/;
const GH_PALAVRA = /(^|[^\w.-])gh(?:\.exe)?(?![\w.-])/;

// Reviews by allowlist (round 2 of 3.3): the routine's claude only CREATES the pending review, through the quoted and
// readable heredoc (or readable -f/-F without event). The server is the one who submits, after the owner's "send". Everything else in review denies:
// /reviews/<id>/... (submission via /events, dismissals, editing; readable or not), gh pr review and gh alias (through any
// wrapper, in the raw text), review mutations in GraphQL, GraphQL that cannot be read and the POST to /reviews with a body
// that cannot be read.
// N6: `review` has to be the action right after `pr`, skipping only -R/--repo and their value (broken quotes and escapes
// are denied by the command reading). `gh pr list --label review`, `--repo acme/review` and `grep "gh pr review"` are not that.
const OPCAO_REPO = String.raw`(?:(?:-R|--repo)(?:=|\s+)\S+|-R\S+)\s+`;
const GH_PR_REVIEW = new RegExp(String.raw`(^|[\s;&|(\`"'=\\/<>])gh(?:\.exe)?\s+(?:${OPCAO_REPO})*pr\s+(?:${OPCAO_REPO})*["']?review(?![\w:.-])`);
const GH_ALIAS = /(^|[\s;&|(`"'=\\/])gh(?:\.exe)?\s+(?:-\S+\s+)*alias(?![\w-])/;
const ENVIO_DE_REVIEW = /reviews\/\S*events/i;
const MUTATION_DE_REVIEW = /\b(?:submit|add)PullRequestReview\w*/i;
const MUTATION = /\bmutation\b/i;
// A mutation that pushes code to the remote: it is git push by another path.
const EMPURRA_GRAPHQL = /\b(?:createCommitOnBranch|updateRefs?|createRef|deleteRef)\b/i;
// A mutation that touches a review: the four of the ruling (and the add…Review* variants), or any mutation citing
// PullRequestReview (dismiss, update, delete). Reading (`... on PullRequestReview` in a query) has no `mutation`.
const mutacaoDeReview = (t) => MUTATION_DE_REVIEW.test(t) || (MUTATION.test(t) && /PullRequestReview/i.test(t));
// Is every mutation call of the document (`field(input: …)`) a review one? A mixed document (review + commit, closing a PR…) is not.
const NOME_DE_REVIEW = /^(?:add|submit|dismiss|update|delete)PullRequestReview\w*$/i;
function soMutationDeReview(textos) {
  const nomes = textos.flatMap((t) => [...t.matchAll(/\b([A-Za-z_]\w*)\s*\(\s*input\s*:/g)].map((m) => m[1]));
  return nomes.length > 0 && nomes.every((n) => NOME_DE_REVIEW.test(n));
}
const graphqlSoDeReview = (cmd) => { const ws = cmd.palavras.map((w) => desfeito(w.valor)); return ws.some(mutacaoDeReview) && soMutationDeReview(ws); };
const nega = () => negar(M_REVIEW, A_REVIEW);
// Generic routine (no PR): approving, requesting changes and touching a review ask for the owner's "yes", with a fixed title on the card.
// In the review routine none of this is claude's: the owner chooses the submission event (aprovacao.mjs), so it denies.
const M_PEDE_APROVAR = "aprovar a PR, pedir mudanças ou mexer em review muda o GitHub: pede o sim do dono.";
export const ACAO_APROVAR = "aprovar ou pedir mudanças numa PR";
const aprovar = () => pedir(M_PEDE_APROVAR, ACAO_APROVAR);
const mexeEmReview = (review) => (review ? nega() : aprovar());
const aprovaOuNega = (review) => (review ? negar(M_APROVAR, A_APROVAR) : aprovar());
// A word bash swaps before gh sees it: variable, $(…), backtick, wildcard or braces with a comma.
const opaca = (w) => w.expande || w.curinga || (w.glob && CHAVES.test(semAspas(w.cru)));
// `event` as a key, also with escape, capital, space, [] or NUL around it.
const ehEvent = (k) => String(k).normalize("NFKC").toLowerCase().replace(/[^a-z]/g, "") === "event";
// `event` key at any level of the JSON (JSON.parse already undoes \u0065vent; __proto__ becomes an ordinary key).
function temEvent(v) {
  if (Array.isArray(v)) return v.some(temEvent);
  if (v === null || typeof v !== "object") return false;
  return Object.keys(v).some((k) => ehEvent(k) || temEvent(v[k]));
}
// -f/-F field: some piece of the key (`event`, `event[]`, `comments[][event]`) is event.
const campoEvent = (f) => { const i = f.indexOf("="); return f.slice(0, i < 0 ? f.length : i).split(/[[\]]+/).some(ehEvent); };
// Text with the JSON (\uXXXX) and URL (%XX) escapes undone.
const desfeito = (t) => t.replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/%([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
const APROVAR_TEXTO = /\b(?:APPROVE|REQUEST_CHANGES)\b/;
const caminhosDe = (a) => a.pos.map((p) => desfeito(p).replace(/^\/+/, ""));
// graphql, /graphql, graphql/, https://api.github.com/graphql: gh sends the fields as the query body.
export const ehGraphql = (a) => caminhosDe(a).some((p) => /(?:^|\/)graphql(?:[/?#]|$)/i.test(p));
// gh api writes: an explicit method other than GET, or fields/--input without a method (gh does POST); in GraphQL, only a mutation.
export function apiEscreve(a) {
  const campos = [...a.raw, ...a.field];
  if (ehGraphql(a)) return campos.some((f) => MUTATION.test(desfeito(f))) || a.input.length > 0;
  const metodo = (a.method.at(-1) ?? "").toUpperCase();
  return metodo ? metodo !== "GET" : campos.length > 0 || a.input.length > 0;
}

// `gh api` (words after `api`) outside what review allows: returns the denial or null.
function negacaoDoReview(cmd, palavras, review) {
  const mexe = () => mexeEmReview(review);
  // Method, endpoint and fields bash swaps (gh api $X, -f event=$(…), --field={…,event=x}): may be a review.
  if (palavras.some(opaca)) return nega();
  const a = lerApi(palavras.map((w) => w.valor));
  // Option the reader does not know (--verbose): the rest was not read; if it speaks of review or GraphQL, deny.
  if (a.erro) return palavras.some((w) => /reviews?\b|graphql/i.test(desfeito(w.valor))) ? nega() : null; // not read: deny in both routines
  const campos = [...a.raw, ...a.field];
  if (ehGraphql(a)) {
    const textos = campos.map(desfeito);
    // a query that cannot be read (@file, --input) may be a review mutation
    if (a.input.length || a.field.some((f) => f.slice(f.indexOf("=") + 1).startsWith("@"))) return nega(); // unreadable GraphQL denies in both routines
    const mexeEmReviewGql = textos.some(mutacaoDeReview), falaDeAprovar = textos.some((t) => MUTATION.test(t) && APROVAR_TEXTO.test(t.toUpperCase()));
    if (!mexeEmReviewGql && !falaDeAprovar) return null;
    if (review) return mexeEmReviewGql ? nega() : negar(M_APROVAR, A_APROVAR);
    // Generic: the approve card only appears when every mutation of the document is a review one; a mixed one stays with the GraphQL title.
    return soMutationDeReview(textos) ? aprovar() : pedir("gh api graphql com mutation de review junto de outra mutation: pede o sim do dono.", ACAO_GRAPHQL);
  }
  if (!apiEscreve(a)) return null;
  const caminhos = caminhosDe(a);
  // /reviews/<id>/events (submission), /dismissals, PUT and DELETE on the review: none of this is the routine's.
  if (caminhos.some((p) => /(?:^|\/)reviews\/+[^/?#]/i.test(p) || ENVIO_DE_REVIEW.test(p))) return mexe();
  if (!caminhos.some((p) => /(?:^|\/)reviews\/*(?:[?#]|$)/i.test(p))) return null;
  // POST to /pulls/<n>/reviews: only a readable body without event goes on (rule 4 decides); the rest denies.
  if (caminhos.some((p) => p.includes("?"))) return mexe();
  if (cmd.pipe) return mexe();
  if (cmd.redirs.some((x) => x.op.startsWith("<") && x.op !== "<<" && x.op !== "<<-")) return mexe();
  if (campos.some(campoEvent) || a.field.some((f) => f.slice(f.indexOf("=") + 1).startsWith("@"))) return mexe();
  if (a.input.length) {
    const h = cmd.heredocs[0];
    if (a.input.some((v) => v !== "-") || cmd.heredocs.length !== 1 || !h.citado || (h.redir.fd !== null && h.redir.fd !== 0)) return mexe();
    let j;
    try { j = JSON.parse(h.corpo); } catch { return mexe(); }
    if (temEvent(j)) return mexe();
  }
  return null;
}

// Regex over the text (catches what comes wrapped and what could not be read).
function negacaoNoTexto(partes, review) {
  const algum = (re) => partes.some((p) => re.test(p));
  if (algum(TOKEN) || algum(GH_AUTH)) return negar(M_TOKEN, "ler o token do GitHub");
  if (algum(PRINTENV)) return negar(M_ENV, "mostrar o ambiente");
  if (algum(LE_NOMES)) return negar(M_LE_NOMES, "ler nomes de arquivo de outro arquivo");
  if (algum(PUSH)) return negar(M_PUSH, "rodar git push");
  if (algum(GIT_GRAVA)) return negar(M_GIT_GRAVA, "rodar git");
  if (algum(GIT_ALTERA_REMOTO)) return negar(M_REMOTO, "mexer no remoto do git");
  if (algum(GH_NUNCA)) return negar(M_NUNCA, partes.some((p) => /\bpr\s+merge\b/.test(p)) ? "fazer merge da PR" : "apagar ou arquivar o repositório");
  if (algum(GH_INPUT_ARQUIVO)) return negar(M_INPUT, "mandar um arquivo pela API do GitHub");
  if (algum(GH_ALIAS)) return nega();
  const comGh = partes.filter((p) => /(^|[^\w.-])gh(?:\.exe)?(?![\w.-])/.test(p)).map(desfeito);
  if (comGh.some((p) => /graphql/i.test(p) && EMPURRA_GRAPHQL.test(p))) return negar(M_PUSH, "empurrar código pelo GraphQL");
  if (comGh.some((p) => ENVIO_DE_REVIEW.test(p) || (/graphql/i.test(p) && mutacaoDeReview(p)))) return mexeEmReview(review);
  return null;
}

// Per simple command already read (catches `"gh" auth`, `g\h auth`, `gh pr -R x merge`, `env` as a command).
function negacaoNoComando(cmd, review = false) {
  const ws = cmd.palavras.map((w) => w.valor);
  const nome = base(ws[0] ?? "");
  if (nome === "env" || nome === "printenv") return negar(M_ENV, "mostrar o ambiente");
  if (EMBRULHA.has(nome) && ws.slice(1).some((w) => ["env", "printenv"].includes(base(w)))) return negar(M_ENV, "mostrar o ambiente");
  if (nome === "set" && ws.length === 1) return negar(M_ENV, "mostrar o ambiente");
  if (MOSTRA_VARIAVEIS.has(nome) && ws.slice(1).every((w) => w.startsWith("-"))) return negar(M_ENV, "mostrar o ambiente");
  if (["jq", "gojq", "yq"].includes(nome) && ws.slice(1).some((w) => JQ_ENV.test(w))) return negar(M_ENV, "mostrar o ambiente");
  if (nome === "git" && ws.includes("blame") && ws.some((w) => /^-S/.test(w))) return negar(M_LE_NOMES, "ler nomes de arquivo de outro arquivo");
  // gh after the program name (timeout, nohup, command, ionice, xargs...): the same rule for each gh inside.
  // Through xargs, find or parallel the arguments come from outside (xargs even swaps a marker inside the word with -I/-i/
  // --r…/-J): gh called by them always denies, in both routines. gh as a read argument (grep gh, find -name gh,
  // xargs grep gh) is not a program: the raw text already went to the regexes.
  if (nome !== "gh") {
    if (LEITURA.has(nome) && nome !== "find") return null;
    for (let i = 1; i < ws.length; i++) {
      if (base(ws[i]) !== "gh") continue;
      if (nome === "find" ? !/^-(?:exec|execdir|ok|okdir)$/.test(ws[i - 1]) : ws.slice(1, i).some((w) => LEITURA.has(base(w)) || INTERPRETADOR.test(base(w)))) continue;
      if (ARGS_DE_FORA.has(nome)) return nega();
      const n = negacaoNoComando({ ...cmd, palavras: cmd.palavras.slice(i) }, review);
      if (n) return n;
    }
    return null;
  }
  let pedeAprovar = null;
  const palavras = cmd.palavras.slice(1);
  const args = ws.slice(1);
  const [sub, sub2, iSub, iSub2] = posicionais(args);
  if (sub === "auth") return negar(M_TOKEN, "ler o token do GitHub");
  if ((sub === "pr" && sub2 === "merge") || (sub === "repo" && (sub2 === "delete" || sub2 === "archive")) || (sub === "release" && sub2 === "delete")) {
    return negar(M_NUNCA, sub2 === "merge" ? "fazer merge da PR" : `rodar gh ${sub} ${sub2}`);
  }
  if (temJq(args) && args.some((w) => JQ_ENV.test(w))) return negar(M_ENV, "mostrar o ambiente");
  if (sub === "alias") return nega();
  // gh pr review with a word bash swaps ($(…), $VAR, wildcard, braces): the card would not show what runs; deny in both.
  if (sub === "pr" && sub2 === "review") return palavras.some(opaca) ? nega() : mexeEmReview(review);
  // Subcommand or action bash swaps (gh "$X", gh pr $(…), gh pr rev{iew,}): may be pr review or alias.
  if (sub !== "api" && palavras.some(opaca) && (!sub || opaca(palavras[iSub]) || (sub === "pr" && (!sub2 || opaca(palavras[iSub2]))))) return nega();
  // N5(a), review routine: a subcommand outside the built-ins (alias, extension) denies. A double layer with N12 (the fallback
  // "run a gh command" denies in review), on purpose: this one comes first and with the right reason.
  if (review && sub && !opaca(palavras[iSub]) && !GH_EMBUTIDOS.has(sub)) return negar(M_GH_FORA, "rodar um comando do gh");
  if (sub === "api") {
    // Also with an option before api (gh -R x api …): the gh api reader sees the option as unknown and denies if it is a review.
    const n = negacaoDoReview(cmd, palavras.filter((_, k) => k !== iSub), review);
    if (n?.decisao === "negar") return n;
    pedeAprovar = n; // in the generic one, touching a review asks for the yes, but only after the "never" checks below
  }
  if (sub === "api" && args[0] === "api") {
    const a = lerApi(args.slice(1));
    if (a.input.some((v) => v !== "-")) return negar(M_INPUT, "mandar um arquivo pela API do GitHub");
    const metodo = (a.method.at(-1) ?? "").toUpperCase();
    const ep = endpoint(a);
    if (ep && metodo === "PUT" && /^repos\/[^/]+\/[^/]+\/pulls\/\d+\/merge$/i.test(ep)) return negar(M_NUNCA, "fazer merge da PR");
    if (ep && metodo === "DELETE" && /^repos\/[^/]+\/[^/]+$/i.test(ep)) return negar(M_NUNCA, "apagar o repositório");
    if (ep && /^repos\/[^/]+\/[^/]+$/i.test(ep) && [...a.raw, ...a.field].some((f) => /^archived=/i.test(f))) return negar(M_NUNCA, "arquivar o repositório");
    if (ehGraphql(a) && [...a.raw, ...a.field].some((f) => /mergePullRequest|enablePullRequestAutoMerge|enqueuePullRequest|deleteRepository|archiveRepository/i.test(desfeito(f)))) return negar(M_NUNCA, "fazer merge da PR");
    // Pushing code through GraphQL is git push by another path: denies like git push (negacaoNoTexto, M_PUSH), in both routines.
    if (ehGraphql(a) && [...a.raw, ...a.field].some((f) => EMPURRA_GRAPHQL.test(desfeito(f)))) return negar(M_PUSH, "empurrar código pelo GraphQL");
    // Review routine: claude only creates the pending one (REST, heredoc); every GraphQL mutation denies.
    if (review && ehGraphql(a) && [...a.raw, ...a.field].some((f) => /mutation|subscription/i.test(desfeito(f)))) return nega();
  }
  return pedeAprovar;
}

// ---- gh -------------------------------------------------------------------------------------------------------------

// gh subcommand and action, skipping `-R/--repo <value>` (gh accepts `gh pr -R x/y merge 1`). Another option before the action: null.
// Also returns the indexes of both in `args` (-1 when missing).
export function posicionais(args) {
  const out = [], onde = [];
  for (let k = 0; k < args.length && out.length < 2; k++) {
    const a = args[k];
    if (a === "-R" || a === "--repo") { k++; continue; }
    if (/^(?:--repo=|-R.)/.test(a)) continue;
    if (a.startsWith("-")) break;
    out.push(a); onde.push(k);
  }
  return [out[0] ?? null, out[1] ?? null, onde[0] ?? -1, onde[1] ?? -1];
}

const temJq = (args) => args.some((a) => a === "--jq" || a.startsWith("--jq=") || /^-[a-zA-Z]*q/.test(a));

// `gh api` read as pflag reads it: `-XPOST`, `-X=POST`, `-ifbody=x` (bool -i + -f), `--method=POST`, `--` ends options.
const API_CURTO = { X: "method", f: "raw", F: "field", H: "header", q: "jq", t: "template", p: "preview" };
const API_LONGO = { "--method": "method", "--raw-field": "raw", "--field": "field", "--header": "header", "--jq": "jq", "--template": "template", "--preview": "preview", "--input": "input", "--cache": "cache", "--hostname": "hostname" };
const API_BOOL = new Set(["--include", "--paginate", "--silent", "--slurp"]);
export function lerApi(args) {
  const r = { method: [], raw: [], field: [], header: [], jq: [], template: [], preview: [], input: [], cache: [], hostname: [], bools: new Set(), pos: [], erro: null };
  for (let k = 0; k < args.length && !r.erro; k++) {
    const a = args[k];
    if (a === "--") { r.pos.push(...args.slice(k + 1)); break; }
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      const nome = eq < 0 ? a : a.slice(0, eq);
      if (API_BOOL.has(nome)) { r.bools.add(nome); continue; }
      const campo = API_LONGO[nome];
      if (!campo) { r.erro = `opção ${nome}`; break; }
      if (eq >= 0) r[campo].push(a.slice(eq + 1));
      else if (k + 1 < args.length) r[campo].push(args[++k]);
      else r.erro = `${nome} sem valor`;
      continue;
    }
    if (a.length > 1 && a.startsWith("-")) {
      for (let j = 1; j < a.length; j++) {
        if (a[j] === "i") { r.bools.add("--include"); continue; }
        const campo = API_CURTO[a[j]];
        if (!campo) { r.erro = `opção -${a[j]}`; break; }
        let v = a.slice(j + 1);
        if (v.startsWith("=")) v = v.slice(1);
        else if (v === "") { if (k + 1 >= args.length) { r.erro = `-${a[j]} sem valor`; break; } v = args[++k]; }
        r[campo].push(v);
        break;
      }
      continue;
    }
    r.pos.push(a);
  }
  return r;
}
export const endpoint = (a) => (a.pos.length === 1 ? a.pos[0].replace(/^\//, "") : null);

const CAMPO_DO_REVIEW = /^(?:body|commit_id|comments\[\]\[(?:path|line|side|start_line|start_side|body)\])=/;
const CHAVES_DO_REVIEW = new Set(["commit_id", "body", "comments"]);
const CHAVES_DO_COMENTARIO = new Set(["path", "line", "side", "start_line", "start_side", "body"]);
const LADO = new Set(["LEFT", "RIGHT"]);
const objeto = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

// The body of the pending review (A8): only commit_id, body and comments[]{path,line,side,start_line,start_side,body}.
function corpoDoReviewValido(texto) {
  let j;
  try { j = JSON.parse(texto); } catch { return false; }
  if (!objeto(j) || !Object.keys(j).every((k) => CHAVES_DO_REVIEW.has(k))) return false;
  if ("commit_id" in j && typeof j.commit_id !== "string") return false;
  if ("body" in j && typeof j.body !== "string") return false;
  if (!("comments" in j)) return true;
  if (!Array.isArray(j.comments)) return false;
  return j.comments.every((c) => objeto(c) && Object.keys(c).every((k) => CHAVES_DO_COMENTARIO.has(k))
    && ["path", "body"].every((k) => !(k in c) || typeof c[k] === "string")
    && ["line", "start_line"].every((k) => !(k in c) || Number.isInteger(c[k]))
    && ["side", "start_side"].every((k) => !(k in c) || LADO.has(c[k])));
}

// Rule 4: create the PENDING review on the target PR. Returns { ok, heredoc } or { ok: false }.
function reviewPendente(cmd, a, alvo) {
  if (!alvo || typeof alvo.slug !== "string" || !Number.isInteger(alvo.numero) || alvo.numero <= 0) return { ok: false };
  if (a.erro || a.method.length !== 1 || a.method[0].toUpperCase() !== "POST") return { ok: false };
  if (endpoint(a)?.toLowerCase() !== `repos/${alvo.slug}/pulls/${alvo.numero}/reviews`.toLowerCase()) return { ok: false };
  if (cmd.palavras.some((w) => w.glob || w.til)) return { ok: false };
  if (a.header.length || a.preview.length || a.template.length || a.cache.length || a.hostname.length) return { ok: false };
  if ([...a.bools].some((b) => b !== "--silent" && b !== "--include")) return { ok: false };
  const entradas = cmd.redirs.filter((r) => r.op.startsWith("<"));
  if (a.input.length) {
    if (a.input.length !== 1 || a.input[0] !== "-" || a.raw.length || a.field.length || cmd.pipe) return { ok: false };
    const h = cmd.heredocs[0];
    if (entradas.length !== 1 || cmd.heredocs.length !== 1 || entradas[0] !== h.redir || (h.redir.fd !== null && h.redir.fd !== 0)) return { ok: false };
    if (!h.citado || !corpoDoReviewValido(h.corpo)) return { ok: false };
    return { ok: true, heredoc: h };
  }
  if (entradas.length) return { ok: false };
  const campos = [...a.raw, ...a.field];
  if (!campos.length || !campos.every((f) => CAMPO_DO_REVIEW.test(f))) return { ok: false };
  if (a.field.some((f) => f.slice(f.indexOf("=") + 1).startsWith("@"))) return { ok: false };
  return { ok: true };
}

function acaoDaEscrita(ep, metodo) {
  if (/\/pulls\/\d+\/reviews(?:\/\d+\/events)?$/i.test(ep ?? "")) return "enviar o review";
  if (/\/(?:issues|pulls)\/\d+\/comments$|\/pulls\/\d+\/comments\/\d+\/replies$/i.test(ep ?? "")) return "comentar na PR";
  if (metodo === "PATCH" && /\/pulls\/\d+$/i.test(ep ?? "")) return "editar a PR";
  return "escrever no GitHub pela API";
}

function classificarApi(cmd, args, alvo) {
  const a = lerApi(args);
  if (a.erro) return { r: pedir(`gh api com ${a.erro} que a rotina não conhece.`, "rodar gh api") };
  const ep = endpoint(a);
  if (!ep) return { r: pedir("gh api sem um endpoint só.", "rodar gh api") };
  if (/:\/\/|^\/|\s/.test(ep) || !a.hostname.every(hostPermitido)) return { r: pedir("gh api para outro endereço que não a API do GitHub.", "chamar outro endereço com o login do GitHub") };
  const rev = reviewPendente(cmd, a, alvo);
  if (rev.ok) return { r: passa("criar o review pendente"), heredoc: rev.heredoc };
  const metodo = (a.method.at(-1) ?? "").toUpperCase();
  const campos = [...a.raw, ...a.field];
  if (ep.toLowerCase() === "graphql") {
    if (a.input.length || a.method.length || a.field.some((f) => f.slice(f.indexOf("=") + 1).startsWith("@"))) return { r: pedir("gh api graphql com corpo que não dá para ler aqui.", "mudar algo pelo GraphQL do GitHub") };
    if (campos.some((f) => /mutation|subscription/i.test(f))) return { r: pedir("gh api graphql com mutation muda algo no GitHub.", "mudar algo pelo GraphQL do GitHub"), gh: true };
    if (a.header.some((h) => !/^\s*Accept\s*:/i.test(h))) return { r: pedir("gh api com cabeçalho que a rotina não conhece.", "rodar gh api") };
    return { r: passa("ler o GitHub") };
  }
  if ((metodo && metodo !== "GET") || campos.length || a.input.length) {
    const acao = acaoDaEscrita(ep, metodo || "POST");
    const porque = alvo ? "escreve no GitHub" : "escreve no GitHub (rotina sem PR alvo)";
    return { r: pedir(`gh api ${metodo || "com campos (POST)"} ${porque}.`, acao), gh: true };
  }
  if (a.header.some((h) => !/^\s*(?:Accept|X-GitHub-Api-Version)\s*:/i.test(h))) return { r: pedir("gh api com cabeçalho que a rotina não conhece.", "rodar gh api") };
  return { r: passa("ler o GitHub") };
}

const GH_LEITURA = { pr: ["view", "diff", "checks", "list", "status"], issue: ["view", "list"], run: ["view", "list"], repo: ["view"] };
const GH_ACAO = { "pr review": "enviar o review", "pr comment": "comentar na PR", "pr close": "fechar a PR", "pr edit": "editar a PR", "pr reopen": "reabrir a PR", "issue comment": "comentar na issue" };
const ACAO_GH_RESERVA = "rodar um comando do gh";
const ACAO_GRAPHQL = "mudar algo pelo GraphQL do GitHub";
const ACOES_DA_REVISAO = new Set(["enviar o review"]); // a GraphQL mutation only counts if it is all review (soMutationDeReview)
// The gh command actions that may go into the card title ("Do you want to <action> on GitHub?"): all fixed engine sentences.
// Any other (e.g. "gravar <file>" from a redirection) carries command text and the card uses the generic title.
export const ACOES_DO_GH = new Set([...Object.values(GH_ACAO), ACAO_GH_RESERVA, ACAO_APROVAR, "rodar gh", "rodar gh api", "chamar outro endereço com o login do GitHub",
  "mudar algo pelo GraphQL do GitHub", "enviar o review", "comentar na PR", "editar a PR", "escrever no GitHub pela API"]);

// Where gh goes: allowlist (Ruling of round 2 of 2.2). Repository only as OWNER/REPO,
// github.com/OWNER/REPO or https://github.com/OWNER/REPO(/pull/N). Any other argument with /, @ or : (URL of another
// host, scp form git@host:o/r, HOST/OWNER/REPO) asks: gh resolves the host and opens HTTPS to it, and what goes in the name leaves without
// a "yes". Host only github.com. `gh api` stays out: the endpoint always goes to api.github.com (see classificarApi).
const NOME_GH = String.raw`[A-Za-z0-9_.-]+`;
const REPO_PERMITIDO = new RegExp(String.raw`^(?:(?:https://)?github\.com/)?${NOME_GH}/${NOME_GH}$|^https://github\.com/${NOME_GH}/${NOME_GH}/pull/\d+$`, "i");
const repoPermitido = (v) => REPO_PERMITIDO.test(v) && !v.includes("..");
const hostPermitido = (v) => /^github\.com$/i.test(v ?? "");
const M_SERVIDOR = "gh apontado para outro servidor ou repositório fora do formato OWNER/REPO: pede o sim do dono.";

// Two simple rules (Ruling of round 3): (1) a short option only alone (`-x`) — a group or glued value (`-cRgit@host:o/r`,
// `-Rx/y`) asks, because pflag accepts `-R` in the middle of the group; `-L<digits>` is the exception, with no room for a -R; (2) a word,
// or a piece after `=`, with `@` or `:` (and a positional with `/`) only passes if it is an allowed destination.
// Round 4 of 3.3: in a read subcommand (`leitura`), the value of --jq/-q, --template/-t and --search/-S is a filter or
// a query to the GitHub API, not a destination, and leaves the check. pflag consumes the next word as the value; a subcommand without
// the flag makes gh error out without running.
const OPCAO_DE_TEXTO = new Set(["--jq", "-q", "--template", "-t", "--search", "-S"]);
export function destinoDoGhPermitido(args, leitura = false) {
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    if (leitura && OPCAO_DE_TEXTO.has(a)) { k++; continue; }
    if (leitura && /^--(?:jq|template|search)=/.test(a)) continue;
    if (/^-L\d+$/.test(a)) continue;
    if (/^-[^-]./.test(a)) return false;
    if (a === "-R" || a === "--repo") { if (!repoPermitido(args[k + 1] ?? "")) return false; k++; continue; }
    if (a === "--hostname") { if (!hostPermitido(args[k + 1])) return false; k++; continue; }
    const eq = a.startsWith("--") ? a.indexOf("=") : -1;
    if (eq > 0) {
      const [op, v] = [a.slice(0, eq), a.slice(eq + 1)];
      if (op === "--repo" ? !repoPermitido(v) : op === "--hostname" ? !hostPermitido(v) : (/[/@:]/.test(v) && !repoPermitido(v))) return false;
    }
    for (const c of [a, ...candidatos(a).slice(1)]) if (/[@:]/.test(c) && !repoPermitido(c) && !(eq > 0 && c === a)) return false;
    if (!a.startsWith("-") && /[/@:]/.test(a) && !repoPermitido(a)) return false;
  }
  return true;
}

// `gh: true` marks a gh write with a known action (GH_ACAO, gh api write): in the review routine it is the only "ask" that remains.
function classificarGh(cmd, alvo) {
  const args = cmd.palavras.slice(1).map((w) => w.valor);
  const [sub, sub2] = posicionais(args);
  const leitura = sub === "search" || Boolean(sub && sub2 && GH_LEITURA[sub]?.includes(sub2));
  if (args[0] !== "api" && !destinoDoGhPermitido(args, leitura)) return { r: pedir(M_SERVIDOR, "chamar outro endereço com o login do GitHub") };
  if (sub === "api") return args[0] === "api" ? classificarApi(cmd, args.slice(1), alvo) : { r: pedir("gh com opção antes de api.", "rodar gh api") };
  if (sub === "search" && sub2) return { r: passa("buscar no GitHub") };
  if (sub && sub2 && GH_LEITURA[sub]?.includes(sub2)) return { r: passa("ler o GitHub") };
  // Fixed fallback: words of the command (written by claude after reading a third party's PR) never go into the request title.
  const acao = GH_ACAO[`${sub} ${sub2}`] ?? ACAO_GH_RESERVA;
  // In the review routine only a known action (GH_ACAO) asks; the generic fallback (gh pr checkout, gh workflow run) denies.
  return { r: pedir(`gh ${[sub, sub2].filter(Boolean).join(" ") || "com opção"} não é leitura: pede o sim do dono.`, acao), gh: acao !== ACAO_GH_RESERVA };
}

// ---- Leitura local (A9) ---------------------------------------------------------------------------------------------

const INTERPRETADOR = /^(?:python[\d.]*|node|nodejs|deno|bun|perl|ruby|php|lua|luajit|bash|sh|zsh|dash|ksh|fish|source|\.|eval|osascript|pwsh|powershell)$/;
const REDE = new Set(["curl", "wget", "nc", "ncat", "netcat", "socat", "telnet", "ssh", "scp", "sftp", "rsync", "ftp", "openssl", "dig", "nslookup", "host", "ping", "ping6", "traceroute"]);
const SENSIVEL = /(^|[\\/=:@])(?:\.env(?:\.[^\\/]*)?|\.ssh|\.gnupg|\.claude|\.claude-contas|\.config|\.netrc|\.git-credentials|\.npmrc|\.pgpass|\.aws|\.docker|\.kube)(?=[\\/]|$)|^\/(?:etc|root|run|var|sys|dev)(?=[\\/]|$)|^\/dev\//;
const URL = /https?:\/\//i;
const LEITURA = new Set(["ls", "cat", "head", "tail", "wc", "grep", "rg", "find", "sed", "git", "echo", "pwd"]);
// find: only search and on-screen output predicates; the rest (-exec, -delete, -fprint, -fls, -files0-from, -D...) asks.
const FIND_COM_VALOR = new Set(["-name", "-iname", "-path", "-ipath", "-wholename", "-iwholename", "-regex", "-iregex", "-regextype", "-type", "-xtype",
  "-maxdepth", "-mindepth", "-size", "-mtime", "-mmin", "-atime", "-amin", "-ctime", "-cmin", "-newer", "-perm", "-user", "-group", "-uid", "-gid",
  "-links", "-inum", "-samefile", "-printf"]);
const FIND_SEM_VALOR = new Set(["-print", "-print0", "-prune", "-empty", "-not", "!", "-a", "-o", "-and", "-or", "(", ")", "-depth", "-readable",
  "-writable", "-executable", "-true", "-false", "-nouser", "-nogroup", "-ls", "-quit"]);
function findSoLe(args) {
  let k = 0;
  while (k < args.length && /^-(?:[HLP]|O\d*)$/.test(args[k])) k++;
  while (k < args.length && !/^[-(!)]/.test(args[k])) k++;
  for (; k < args.length; k++) {
    if (FIND_COM_VALOR.has(args[k])) { if (++k >= args.length) return false; continue; }
    if (!FIND_SEM_VALOR.has(args[k])) return false;
  }
  return true;
}

// Options of cat/head/tail/wc: allowlist (`wc --files0-from` and its abbreviations stay out).
const OPCOES = {
  cat: /^(?:-[AbeEnstTuv]+|--(?:number|number-nonblank|show-all|show-ends|show-tabs|squeeze-blank|show-nonprinting))$/,
  head: /^(?:-\d+|-[nc](?:[+-]?\d+[a-zA-Z]*)?|-[qvz]+|--(?:lines|bytes)(?:=[+-]?\d+[a-zA-Z]*)?|--(?:quiet|silent|verbose|zero-terminated))$/,
  wc: /^(?:-[lcwmL]+|--(?:lines|bytes|words|chars|max-line-length))$/,
};
OPCOES.tail = OPCOES.head;
const GIT_LEITURA = new Set(["log", "show", "diff", "status", "blame", "ls-files", "rev-parse", "cat-file"]);
const GIT_PERIGO = /^(?:--no-index|--contents(?:=|$)|--output|--ext-diff|--textconv|-o$|--exec|--upload-pack|--receive-pack|--config-env)/;
const SED_ENDERECO = String.raw`(?:\d+(?:~\d+)?|\$|\/(?:[^\/\\]|\\.)*\/I?)`;
const SED_COMANDO = new RegExp(String.raw`^\s*(?:${SED_ENDERECO}(?:\s*,\s*(?:${SED_ENDERECO}|\+\d+))?)?\s*!?\s*[pq=]\s*$`);

// Words that are not a path: the grep/rg pattern (values of -e/--regexp and, without -e/-f, the first positional) and the
// sed script, which usually start with / ("/api/v1"). Everything else counts as a possible path (more conservative).
const GREP_CURTO = { grep: "efmABCdD", rg: "efmABCgtTjMEr" };
const GREP_LONGO = new Set(["--regexp", "--file", "--max-count", "--after-context", "--before-context", "--context", "--directories", "--devices",
  "--include", "--exclude", "--exclude-dir", "--exclude-from", "--label", "--binary-files", "--glob", "--iglob", "--type", "--type-not",
  "--threads", "--max-columns", "--encoding", "--replace", "--max-depth", "--max-filesize", "--type-add", "--sort", "--sortr", "--ignore-file"]);
// GNU grep accepts a long option half typed (`--regex=x`). Without recognizing the one that gives the pattern, the read file would pass as the pattern.
const DAO_O_PADRAO = ["--regexp", "--file"];
const opcaoInteira = (nome, op) => (nome === "grep" ? DAO_O_PADRAO.find((o) => o.startsWith(op)) : null) ?? op;
function padroesDoGrep(nome, args) {
  const isentos = new Set();
  let temPadrao = false, primeiro = -1;
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    if (a === "--") { if (primeiro < 0 && k + 1 < args.length) primeiro = k + 1; break; }
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      const op = opcaoInteira(nome, eq < 0 ? a : a.slice(0, eq));
      if (nome === "rg" && (op === "--files" || op === "--type-list")) temPadrao = true; // they have no pattern: what is left is a path
      if (!GREP_LONGO.has(op)) continue;
      if (DAO_O_PADRAO.includes(op)) temPadrao = true;
      if (eq < 0) k++;
      if (op === "--regexp") isentos.add(k);
      continue;
    }
    if (a.length > 1 && a.startsWith("-")) {
      for (let j = 1; j < a.length; j++) {
        if (!GREP_CURTO[nome].includes(a[j])) continue;
        if (a[j] === "e" || a[j] === "f") temPadrao = true;
        if (!a.slice(j + 1)) k++;
        if (a[j] === "e") isentos.add(k);
        break;
      }
      continue;
    }
    if (primeiro < 0) primeiro = k;
  }
  if (!temPadrao && primeiro >= 0) isentos.add(primeiro);
  return isentos;
}

// sed only as `sed -n` with addresses and p/q/= (no w, e, r, s///e, -i, -f). Returns the script indexes, or null.
function sedSoLe(ws) {
  let n = false;
  const scripts = [], isentos = new Set(), posicionais = [];
  for (let k = 0; k < ws.length; k++) {
    const a = ws[k];
    if (a === "-e" || a === "--expression") { if (k + 1 >= ws.length) return null; scripts.push(ws[++k]); isentos.add(k); continue; }
    if (a.startsWith("--expression=")) { scripts.push(a.slice(13)); isentos.add(k); continue; }
    if (a === "--quiet" || a === "--silent") { n = true; continue; }
    if (["--regexp-extended", "--posix", "--separate", "--unbuffered", "--null-data"].includes(a)) continue;
    if (/^-[nErsuz]+$/.test(a)) { if (a.includes("n")) n = true; continue; }
    if (a.startsWith("-") && a !== "-") return null;
    posicionais.push(k);
  }
  if (!scripts.length && posicionais.length) { const k = posicionais.shift(); scripts.push(ws[k]); isentos.add(k); }
  const ok = n && scripts.length > 0 && scripts.join("\n").split(/[;\n]/).every((p) => p.trim() === "" || SED_COMANDO.test(p));
  return ok ? isentos : null;
}

const ABSOLUTO = /^(?:\/|[A-Za-z]:|\\\\)/;
const normal = (p) => String(p).replace(/\\/g, "/").replace(/\/+$/, "");
// Path outside the routine folders: with `..`, or absolute outside `pastas` (without `pastas`, every absolute one is outside).
function fora(p, pastas) {
  const c = normal(p);
  if (/(^|\/)\.\.(\/|$)/.test(c)) return true;
  if (!ABSOLUTO.test(p)) return false;
  return !pastas.some((r) => c === r || c.startsWith(`${r}/`));
}

// Where a path can hide in a word: the whole of it, after each `=` (`--files0-from=/x`) and, in a short option,
// glued to the letter (`-C/x`, `-rf/x`).
function candidatos(a) {
  const out = [a];
  for (let k = a.indexOf("="); k >= 0; k = a.indexOf("=", k + 1)) out.push(a.slice(k + 1));
  if (/^-[^-]/.test(a)) for (let k = 2; k < a.length; k++) out.push(a.slice(k));
  return out;
}

function classificarGit(ws, cwd) {
  let k = 0;
  while (k < ws.length && ws[k].startsWith("-")) {
    // -C only into the base worktree itself: the PR head is a third party's files and may carry a repository with config
    // that runs a program (core.fsmonitor) — review C4.
    if (ws[k] === "-C" && k + 1 < ws.length) {
      const dir = normal(ws[k + 1]);
      if (!(dir === "." || (cwd && dir === cwd))) return pedir("git -C fora da pasta da base: pede o sim do dono.", "rodar git em outra pasta");
      k += 2; continue;
    }
    if (ws[k] === "--no-pager") { k++; continue; }
    return pedir(`git ${ws[k]} antes do subcomando não é leitura simples.`, "rodar git");
  }
  const sub = ws[k];
  if (!GIT_LEITURA.has(sub)) return pedir(`git ${sub ?? ""} não é leitura: pede o sim do dono.`.replace("  ", " "), `rodar git${sub ? ` ${sub}` : ""}`);
  const perigo = ws.slice(k + 1).find((a) => GIT_PERIGO.test(a));
  if (perigo) return pedir(`git ${sub} ${perigo} lê ou grava fora do repositório.`, `rodar git ${sub}`);
  return passa();
}


// The words that are not a path: the grep pattern and the sed script.
const isentosDe = (nome, args, doSed = nome === "sed" ? sedSoLe(args) : null) => (nome === "grep" || nome === "rg" ? padroesDoGrep(nome, args) : doSed ?? new Set());

function classificarLocal(cmd, ctx) {
  const ws = cmd.palavras.map((w) => w.valor);
  const nome = ws[0], args = ws.slice(1);
  if (nome.includes("/")) return pedir("programa chamado por caminho: pede o sim do dono.", `rodar ${nome}`);
  if (INTERPRETADOR.test(nome)) return pedir(`${nome} roda código que a rotina não lê: pede o sim do dono.`, `rodar ${nome}`);
  if (REDE.has(nome)) return pedir(`${nome} fala com a internet: pede o sim do dono.`, `rodar ${nome}`);
  if (!LEITURA.has(nome)) return pedir(`${nome} não está na lista de leitura da rotina: pede o sim do dono.`, `rodar ${nome}`);
  if (nome === "find" && !findSoLe(args)) return pedir("find só com predicados de busca: -exec, -delete, -fprint e outros pedem o sim do dono.", "rodar find");
  if (OPCOES[nome]) {
    const op = args.find((a, k) => a.startsWith("-") && a !== "-" && a !== "--" && !OPCOES[nome].test(a) && !(/^-[nc]$|^--(?:lines|bytes)$/.test(args[k - 1] ?? "") && OPCOES[nome] === OPCOES.head));
    if (op) return pedir(`${nome} ${op} não está na lista de opções da rotina: pede o sim do dono.`, `rodar ${nome}`);
  }
  if (nome === "rg" && args.some((a) => /^--(?:pre|hostname-bin)/.test(a))) return pedir("rg com --pre ou --hostname-bin roda programa: pede o sim do dono.", "rodar rg");
  const doSed = nome === "sed" ? sedSoLe(args) : null;
  if (nome === "sed" && !doSed) return pedir("sed só passa como sed -n com p: este pode gravar ou rodar.", "rodar sed");
  const isentos = isentosDe(nome, args, doSed);
  if (nome !== "echo" && nome !== "pwd") {
    for (const [k, a] of args.entries()) {
      if (isentos.has(k)) continue;
      for (const c of candidatos(a)) {
        if (SENSIVEL.test(c)) return pedir("o comando lê arquivo de segredo ou de sistema.", `ler ${c}`);
        if (fora(c, ctx.pastas)) return pedir("o comando lê fora das pastas da rotina.", `ler ${c}`);
      }
    }
  }
  if (nome === "git") return classificarGit(args, ctx.cwd);
  return passa();
}

// For whoever decides with the agent turned on (ops/aprovacao/tres-casos-comando.mjs): the files and folders a read command opens, or
// null when it is not just reading of `pastas`. Text only: symbolic links are the caller's job.
export function lidosPorEle(cmd, { pastas = [], cwd = null } = {}) {
  const [nome = "", ...args] = cmd.palavras.map((w) => w.valor);
  if (args.some((a) => a.length > 4096) || classificarLocal(cmd, { pastas: pastas.map(normal), cwd: cwd && normal(cwd) }).decisao !== "passa") return null;
  const isentos = nome === "grep" || nome === "rg" ? padroesDoGrep(nome, args) : new Set();
  return args.filter((a, k) => !isentos.has(k) && !a.startsWith("-") && !(/^[+-]?\d+[a-zA-Z]?$/.test(a) && /^-/.test(args[k - 1] ?? "")));
}

// Everything that may be a path in a read command, in `git show rev:file` too, to check on disk. [] for what reads no
// file; null when they are so many, or so long, that they cannot be checked.
const MAIS_CAMINHOS = 500;
export function caminhosDaLeitura(cmd) {
  const [nome = "", ...args] = cmd.palavras.map((w) => w.valor);
  if (!LEITURA.has(nome) || nome === "echo" || nome === "pwd") return [];
  if (nome === "git" && !GIT_LEITURA.has(args.find((a, k) => !a.startsWith("-") && args[k - 1] !== "-C"))) return [];
  const isentos = isentosDe(nome, args), saida = [];
  for (const [k, a] of args.entries()) {
    if (isentos.has(k)) continue;
    if (a.length > 4096 || saida.length > MAIS_CAMINHOS) return null;
    saida.push(...candidatos(a));
    if (nome === "git" && a.includes(":")) saida.push(a.slice(a.indexOf(":") + 1), a.slice(a.lastIndexOf(":") + 1));
  }
  return saida.length > MAIS_CAMINHOS ? null : saida;
}

// ---- A simple command ---------------------------------------------------------------------------------------------

const SAIDA = new Set([">", ">>", ">|", "&>", "&>>", "<>"]);
const CHAVES = /\{[^}]*(?:,|\.\.)[^}]*\}/;
const semAspas = (cru) => cru.replace(/'[^']*'|"[^"]*"|\\./g, "");

// In the review routine (ctx.review) "ask" remains only for a gh write with a known action (marked `gh`); the rest that
// would ask denies, including a redirection that writes (round 4) (Ruling of round 3 of 3.3): a program outside gh and LEITURA,
// an opaque program name, a variable before the command, reading outside the folders, an unreadable command.
function classificarSimples(cmd, alvo, ctx) {
  const soLer = (x) => (ctx.review && x.r.decisao === "pedir" && !x.gh ? { r: negar(`${M_SO_LER} Aqui: ${x.r.motivo.replace(/:?\s*pede o sim do dono\.?$/, ".")}`, x.r.acao) } : x);
  let grava = null;
  for (const r of cmd.redirs) {
    const alvoR = r.alvo.valor;
    const saida = SAIDA.has(r.op) || r.op === ">&";
    if (r.alvo.expande) {
      if (saida) { grava ??= pedir("redirecionamento com variável.", "gravar arquivo"); continue; }
      return soLer({ r: pedir("redirecionamento com variável.", "gravar arquivo") });
    }
    if (/^\/dev\/(?:tcp|udp)\//.test(alvoR)) return soLer({ r: pedir("/dev/tcp abre conexão de rede: pede o sim do dono.", "abrir conexão de rede") });
    if (SAIDA.has(r.op) && alvoR !== "/dev/null") { grava ??= pedir("o comando grava arquivo: pede o sim do dono.", `gravar ${alvoR}`); continue; }
    if ((r.op === ">&" || r.op === "<&") && !/^(?:\d+|-)$/.test(alvoR) && alvoR !== "/dev/null") {
      if (r.op === ">&") { grava ??= pedir("o comando grava arquivo: pede o sim do dono.", `gravar ${alvoR}`); continue; }
      return soLer({ r: pedir("o comando grava arquivo: pede o sim do dono.", `gravar ${alvoR}`) });
    }
    if (r.op === "<<<") return soLer({ r: pedir("here-string: pede o sim do dono.", "rodar o comando") });
    if (r.op === "<" && (SENSIVEL.test(alvoR) || r.alvo.til || r.alvo.glob || fora(alvoR, ctx.pastas))) return soLer({ r: pedir("o comando lê arquivo de segredo ou fora das pastas da rotina.", `ler ${alvoR}`) });
  }
  // In the review routine, writing a file denies (N11): PEDIDO_DO_REVIEW changes no file, and a written .git/config runs
  // code on the next git. In the generic one it asks (the program, which would only ask or pass, does not change that).
  if (grava) return { r: ctx.review ? negar(`${M_SO_LER} Aqui: o comando grava arquivo (só /dev/null passa).`, grava.acao) : grava };
  return soLer(classificarPrograma(cmd, alvo, ctx));
}

function classificarPrograma(cmd, alvo, ctx) {
  const ws = cmd.palavras;
  if (!ws.length) return { r: passa() };
  const nome = base(ws[0].valor) || "o comando";
  if (/^[A-Za-z_][A-Za-z0-9_]*(?:\[[^\]]*\])?\+?=/.test(ws[0].cru)) return { r: pedir("variável de ambiente antes do comando: pede o sim do dono.", "rodar o comando com outra variável de ambiente") };
  if (ws.some((w) => w.expande)) return { r: pedir("variável ou subcomando ($, `) que a rotina não lê: pede o sim do dono.", `rodar ${nome}`) };
  // What bash swaps before the command sees it and the reader does not model: ask.
  if (ws[0].glob || ws[0].til) return { r: pedir("curinga ou ~ no nome do programa: pede o sim do dono.", `rodar ${nome}`) };
  if (ws.some((w) => w.til)) return { r: pedir("~ vira a pasta pessoal do servidor: pede o sim do dono.", "ler a pasta pessoal do servidor") };
  // A wildcard outside quotes (* ? [) becomes whatever is in the folder, including an option name (`--pre=sh`, `-exec`) or `..`;
  // `--` does not protect because it may be an option value (`rg -e -- *`) — review I1, Ruling of round 2.
  if (ws.some((w) => w.curinga)) return { r: pedir("curinga fora de aspas: pede o sim do dono.", `rodar ${nome}`) };
  if (ws.some((w) => w.glob && CHAVES.test(semAspas(w.cru)))) return { r: pedir("chaves { } fora de aspas viram várias palavras: pede o sim do dono.", `rodar ${nome}`) };
  if (ws.some((w) => /\/dev\/(?:tcp|udp)\//.test(w.valor))) return { r: pedir("/dev/tcp abre conexão de rede: pede o sim do dono.", "abrir conexão de rede") };
  if (cmd.heredocs.some((h) => !h.citado)) return { r: pedir("heredoc sem aspas expande variável e subcomando.", `rodar ${nome}`) };
  if (ws[0].valor === "gh") {
    // Wildcard in gh: bash may swap the word for endpoint and method (`gh api {…/merge,-XPUT}`) — review C1. Braces
    // without a comma or .. stay as they are in bash: it is gh's {owner}/{repo}, which passes.
    if (ws.some(opaca)) return { r: pedir("curinga ou chaves fora de aspas no gh: pede o sim do dono.", "rodar gh") };
    return classificarGh(cmd, alvo);
  }
  if (cmd.heredocs.length) return { r: pedir("heredoc para outro comando que não o review: pede o sim do dono.", `rodar ${nome}`) };
  if (ws.some((w) => URL.test(w.valor))) return { r: pedir("o comando cita um endereço de internet.", `rodar ${nome}`) };
  return { r: classificarLocal(cmd, ctx) };
}

// Swaps $(…), <(…), >(…) and `…` (the inner ones first) for $__, a word that expands.
function esqueleto(t) {
  for (let antes = null; antes !== t;) { antes = t; t = t.replace(/[$<>]\([^()]*\)|`[^`]*`/g, "$__"); }
  return t;
}

// ---- Entrada --------------------------------------------------------------------------------------------------------

// `alvo`: { slug, numero } of the PR the routine reviews (comes from the hook command line, never from the JSON); null without a PR.
// `pastas`: absolute paths where reading passes (cwd and the session's --add-dir); outside them, an absolute path asks.
// `cwd`: the base worktree, the only folder where `git -C` passes without a "yes".
export function classificar(comando, alvo = null, { pastas = [], cwd = null } = {}) {
  const raizes = (Array.isArray(pastas) ? pastas : []).filter((p) => typeof p === "string" && ABSOLUTO.test(p)).map(normal).filter((p) => p.length > 1);
  // Review routine: the run has a PR as target (Ruling of round 3 of 3.3). Without a PR, the generic routine keeps asking.
  const review = Boolean(alvo && typeof alvo.slug === "string" && Number.isInteger(alvo.numero) && alvo.numero > 0);
  const ctx = { pastas: raizes, cwd: typeof cwd === "string" && ABSOLUTO.test(cwd) ? normal(cwd) : null, review };
  if (typeof comando !== "string") return pedir("comando que não é texto.", "rodar o comando");
  let comandos = null, erro = null;
  try { comandos = lerShell(comando); } catch (e) { if (e instanceof Ilegivel) erro = e.message; else throw e; }

  let resultado = passa();
  let soRevisao = true; // every simple command passes or belongs to the review itself (for the approve card to count)
  const excluir = [];
  if (comandos) {
    for (const cmd of comandos) {
      const { r, heredoc } = classificarSimples(cmd, alvo, ctx);
      resultado = pior(resultado, r);
      if (!(r.decisao === "passa" || (r.decisao === "pedir" && (ACOES_DA_REVISAO.has(r.acao) || (r.acao === ACAO_GRAPHQL && graphqlSoDeReview(cmd)))))) soRevisao = false;
      if (heredoc) excluir.push(heredoc);
    }
  } else { soRevisao = false; resultado = review ? negar(M_SO_LER, "rodar o comando") : pedir(`comando que não dá para ler (${erro}): pede o sim do dono.`, "rodar o comando"); }

  // The body of the pending review is data (quoted heredoc): it may mention token or push without denying. Only when nothing in the command
  // expands: with $( or ` around, bash may read the "body" as a command.
  const limpo = comandos && comandos.every((c) => !c.palavras.some((w) => w.expande) && !c.redirs.some((r) => r.alvo.expande));
  let texto = comando;
  if (limpo) for (const h of [...excluir].sort((x, y) => y.ini - x.ini)) texto = texto.slice(0, h.ini) + texto.slice(h.fim);

  const partes = expandir(texto).map(semMensagens);
  // What cannot be read because of $(…) or backtick is also read as a skeleton, with each substitution replaced by a
  // word that expands: `gh api … -f event=$(cat x)` becomes `… -f event=$__` and the opaque word rule applies.
  const ilegiveis = [];
  const lerOuEsqueleto = (p) => { try { return lerShell(p); } catch { try { return lerShell(esqueleto(p)); } catch { ilegiveis.push(p); return []; } } };
  const lidos = [...(comandos ?? lerOuEsqueleto(texto))];
  for (const p of partes.slice(1)) lidos.push(...lerOuEsqueleto(p)); // what not even the skeleton reads: the raw text goes to the regexes
  // N6: `gh pr review` in the text only where it can run: what cannot be read and commands whose program is not a reader
  // (words, here-string and heredoc; the pending review body stays out). `grep "gh pr review" docs` passes.
  const leitor = (c) => { const n = base(c.palavras[0]?.valor ?? ""); return LEITURA.has(n) && n !== "echo"; };
  // A heredoc and here-string body applies to every command (cat <<EOF | bash runs the body); the reader exemption is only for words.
  const corpos = (c) => [...c.redirs.filter((r) => r.op === "<<<").map((r) => r.alvo.valor), ...c.heredocs.filter((h) => !excluir.includes(h)).map((h) => h.corpo)];
  const rodaveis = [...ilegiveis, ...lidos.map((c) => (leitor(c) ? corpos(c) : [...c.palavras.map((w) => w.valor), ...c.redirs.map((r) => r.op + r.alvo.valor), ...corpos(c)]).join(" "))];
  // In the generic one `gh pr review` asks for the "yes" (approve card) at the end, after the token and similar denials.
  let aprova = null;
  if (rodaveis.some((p) => GH_PR_REVIEW.test(p))) { if (review) return nega(); aprova = aprovar(); }
  for (const c of lidos) partes.push([...c.palavras.map((w) => w.valor), ...c.redirs.map((r) => r.op + r.alvo.valor)].join(" "));

  const achados = [negacaoNoTexto(partes, review), ...lidos.map((c) => negacaoNoComando(c, review))].filter(Boolean);
  const n1 = achados.find((x) => x.decisao === "negar");
  if (n1) return n1;
  aprova ??= achados[0] ?? null; // only "ask" is left (approve, in the generic one)
  // N5(b), in every routine: environment variable (before the command, alone, or through export/declare/env) in a command that
  // has gh. GH_CONFIG_DIR, XDG_* and GH_* swap the config, the alias or the extension; the routine never needs that.
  const atribui = (c) => {
    // shell words and wrappers (command, builtin, time, timeout...) before the command do not hide the export
    let k = 0;
    while (k < c.palavras.length && (/^(?:do|then|else|elif|if|while|until|!|\{)$/.test(c.palavras[k].cru) || EMBRULHA.has(base(c.palavras[k].valor)))) k++;
    const ws = c.palavras.slice(k);
    if (ws.length && ATRIBUICAO.test(ws[0].cru)) return true;
    const nome = base(ws[0]?.valor ?? "");
    if ((MOSTRA_VARIAVEIS.has(nome) || nome === "env") && ws.slice(1).some((w) => ATRIBUICAO.test(w.valor))) return true;
    // N10: export with any argument, or declare/typeset/local with -x (export GH_CONFIG_DIR after printf -v or read)
    if (nome === "export" && ws.length > 1) return true;
    return ["declare", "typeset", "local"].includes(nome) && ws.slice(1).some((w) => /^-[A-Za-z]*x/.test(w.valor));
  };
  if (lidos.some(atribui) && [comando, ...partes].some((p) => GH_PALAVRA.test(p))) return negar(M_VARIAVEL_GH, "rodar o comando com outra variável de ambiente");
  // Safety net: a gh that writes plus APPROVE/REQUEST_CHANGES anywhere in the command
  // (pipe, broken JSON, bash braces, \u and % escapes) denies. The body of the pending review that passes has already left the text.
  // Only a command that writes: reading (GET, gh pr view, GraphQL without mutation, contents/APPROVE.md) passes.
  const ghEscreve = lidos.some((c) => {
    const ws = c.palavras.map((w) => w.valor);
    const i = ws.findIndex((w) => base(w) === "gh");
    if (i < 0) return false;
    const args = ws.slice(i + 1);
    const [sub] = posicionais(args);
    return sub === "api" && args[0] === "api" && apiEscreve(lerApi(args.slice(1)));
  });
  if (ghEscreve && partes.some((p) => APROVAR_TEXTO.test(desfeito(p)))) { if (review) return negar(M_APROVAR, A_APROVAR); aprova = aprovar(); }
  if (!aprova || resultado.decisao === "negar") return resultado;
  // The approve title only applies when the rest of the compound command is also only review (or reading): otherwise it would hide the other action.
  return soRevisao ? aprova : pedir("comando composto que também faz outra coisa além de aprovar ou pedir mudanças: pede o sim do dono.", "rodar o comando");
}
