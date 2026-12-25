// The event routine command (`gh` and `git`) in the three themes. Unlike other tools, here the list is of what passes:
// `gh api` reaches everything the GitHub login reaches, and neither the name nor the words say what it does. Outside the list, ask.
//
// What it reads and what leaves the machine (gist, release, `--body-file`, pipe, `git commit -F`) only passes when it is a file of the
// work folder (arquivo-do-trabalho.mjs). Without knowing which folder, ask.
import { acharSegredos } from "../empresa/git-sync.mjs";
import { apiEscreve, caminhosDaLeitura, destinoDoGhPermitido, ehGraphql, endpoint, lerApi, lerShell, lidosPorEle, posicionais } from "../claude-code/rotina-gh.mjs";
import { arquivoComToken, leitorDoTrabalho, levaParaFora, temLinkParaFora, temSegredo, temToken } from "./arquivo-do-trabalho.mjs";
import { ACESSO, APAGAR, DUVIDA, dnsOuNota, palavras, temaDe } from "./tres-casos-palavras.mjs";

const MAIOR = 20_000; // a command longer than this is not read, and asks

// ---- gh api ----
const CAMPO_LIVRE = /^(title|body|state|state_reason|labels|assignees|milestone|base|event|commit_id|path|line|side|start_line|start_side|comments|in_reply_to|subject_type|maintainer_can_modify)$/;
const REPO = String.raw`repos/(?!\.+/)[\w.{}-]+/(?!\.+/)[\w.{}-]+`;
const API_LIVRE = {
  POST: new RegExp(`^${REPO}/(issues|issues/\\d+/comments|pulls/\\d+/comments|pulls/\\d+/comments/\\d+/replies|pulls/\\d+/reviews|pulls/\\d+/reviews/\\d+/events)$`),
  PATCH: new RegExp(`^${REPO}/(issues/\\d+|pulls/\\d+|issues/comments/\\d+|pulls/comments/\\d+)$`),
  PUT: new RegExp(`^${REPO}/pulls/\\d+/reviews/\\d+$`),
};
function daApi(args) {
  const a = lerApi(args);
  if (a.erro || a.input.length) return DUVIDA; // an option that cannot be read, or a body that is not in the command
  if (a.hostname.length) return ACESSO; // the GitHub login would go to another server
  if (a.header.some((h) => !/^(accept|x-github-api-version):/i.test(h))) return DUVIDA; // a header swaps the method
  if (a.field.some((f) => f.slice(f.indexOf("=") + 1).startsWith("@"))) return DUVIDA; // a field that comes from a file
  const campos = [...a.raw, ...a.field].map((f) => [f.slice(0, Math.max(0, f.indexOf("="))), f.slice(f.indexOf("=") + 1)]), metodo = (a.method.at(-1) ?? "POST").toUpperCase();
  if (ehGraphql(a)) return apiEscreve(a) || campos.some(([, v]) => /mutation|\\u/i.test(v)) ? temaDe(campos.flatMap(([, v]) => palavras(v))) ?? DUVIDA : null;
  if (!apiEscreve(a) || metodo === "HEAD") return null;
  if (metodo === "DELETE") return APAGAR;
  const ep = endpoint(a) ?? "", chave = (k) => k.split("[").filter((x) => x && x !== "]").map((x) => x.replace(/\]$/, ""));
  if (Object.hasOwn(API_LIVRE, metodo) && API_LIVRE[metodo].test(ep)) {
    if (metodo !== "POST" && campos.some(([k, v]) => /^(body|title)$/.test(k) && /^\s*(null)?\s*$/.test(v))) return APAGAR; // emptying is deleting too
    return campos.every(([k, v]) => k && chave(k).every((x) => CAMPO_LIVRE.test(x)) && (k !== "event" || /^(APPROVE|REQUEST_CHANGES|COMMENT)$/.test(v))) ? null : DUVIDA;
  }
  if (/\/(git\/refs|contents)(\/|$)/.test(ep)) return APAGAR; // touches history or writes over
  return temaDe([...palavras(ep), ...campos.flatMap(([k]) => palavras(k))]) ?? DUVIDA;
}

// ---- gh ----
const GH_LIVRE = {
  pr: /^(comment|create|edit|close|reopen|ready|review|merge|list|view|diff|checks|status|checkout|update-branch)$/, issue: /^(comment|create|edit|close|reopen|list|view|status|develop|pin|unpin)$/,
  run: /^(list|view|rerun|watch|download|cancel)$/, workflow: /^(list|view|run)$/, repo: /^(list|view|create|edit|sync|fork)$/, release: /^(list|view|create|upload|download|edit)$/, label: /^(list|create|edit)$/, gist: /^(list|view|create)$/, search: /./, status: /^$/, browse: /./,
};
// The options that take a file. In release and gist, what is left after the action is an attachment: `pula` are the words before them (the tag)
// and `valor`, the options that take something else.
const DE_ARQUIVO = { "--body-file": "arquivo", "--notes-file": "arquivo", "-F": "arquivo", "--recover": "arquivo" };
const DE_ARQUIVO_EM = { pr: { "-T": "arquivo", "--template": "arquivo" }, repo: { "-s": "pasta", "--source": "pasta" } };
const ANEXA = { "release create": { pula: 1, valor: /^(-[tnR]|--(title|notes|target|notes-start-tag|discussion-category|repo))$/ }, "release upload": { pula: 1, valor: /^(-R|--repo)$/ }, "gist create": { pula: 0, valor: /^(-[df]|--(desc|filename))$/ } };
function arquivosDoGh(sub, acao, args, depois) {
  const opcoes = { ...DE_ARQUIVO, ...(Object.hasOwn(DE_ARQUIVO_EM, sub ?? "") && DE_ARQUIVO_EM[sub]) }, saida = [], tipo = (x) => (Object.hasOwn(opcoes, x) ? opcoes[x] : null);
  args.forEach((x, i) => {
    const eq = x.indexOf("=");
    if (tipo(x)) saida.push({ i: i + 1, valor: args[i + 1] ?? "", tipo: tipo(x) });
    else if (eq > 0 && tipo(x.slice(0, eq))) saida.push({ i: -1, valor: x.slice(eq + 1), tipo: tipo(x.slice(0, eq)) });
  });
  const anexa = Object.hasOwn(ANEXA, `${sub} ${acao}`) ? ANEXA[`${sub} ${acao}`] : null, soltas = [];
  if (anexa) for (let i = depois + 1; i < args.length; i++) {
    if (anexa.valor.test(args[i]) || tipo(args[i])) i++;
    else if (args[i] === "-" || !args[i].startsWith("-")) soltas.push({ i, valor: sub === "release" ? args[i].split("#")[0] : args[i], tipo: "arquivo" }); // in release, `file#label`
  }
  return [...saida, ...soltas.slice(anexa?.pula ?? 0)];
}
const DE_TEXTO = /^(--(body|title|notes|message|description|comment|subject)|-[btmn])$/, TEXTO_JUNTO = /^--(body|title|notes|message|description|comment|subject)=/;
const LETRA_COM_TEXTO = /[btFRBHlq]/; // in the group of letters (`-sd`), what comes after these is their value
function apagaABranch(w) {
  if (/^--delete-branch(=|$)/.test(w)) return true;
  const m = /^-([A-Za-z]+)(=|$)/.exec(w);
  if (!m) return false;
  for (const l of m[1]) { if (l === "d") return true; if (LETRA_COM_TEXTO.test(l)) return false; }
  return false;
}
function doGh(w, ehDoTrabalho) {
  const args = w.slice(1), [sub, acao, , iAcao] = posicionais(args), arquivos = arquivosDoGh(sub, acao, args, iAcao);
  const semTexto = args.filter((x, i) => !arquivos.some((a) => a.i === i) && !DE_TEXTO.test(args[i - 1] ?? "") && !TEXTO_JUNTO.test(x)), opcoes = args.filter((x) => /^--?[A-Za-z]/.test(x) && !TEXTO_JUNTO.test(x));
  if (sub === "api") return args[0] === "api" ? daApi(args.slice(1)) : DUVIDA;
  const rascunho = sub === "pr" && acao === "create"; // there `-d` is --draft
  if (opcoes.some((x) => !(rascunho && x === "-d") && apagaABranch(x)) || opcoes.some((x) => /^--(force|clobber)(=|$)/.test(x))) return APAGAR;
  const nomes = opcoes.filter((x) => !/^--remove-(label|assignee|reviewer|milestone|project)(=|$)/.test(x)).map((x) => x.split("=")[0]).flatMap(palavras), tema = temaDe(nomes);
  if (tema || nomes.includes("public")) return tema ?? ACESSO;
  if (/^(extension|alias)$/.test(sub ?? "")) return DUVIDA;
  if (!destinoDoGhPermitido(semTexto)) return ACESSO; // the GitHub login would go to another server
  if (!Object.hasOwn(GH_LIVRE, sub ?? "") || !GH_LIVRE[sub].test(acao ?? "")) return temaDe(palavras(`${sub} ${acao}`)) ?? DUVIDA;
  if (sub === "repo" && opcoes.some((x) => /^(--clone(=(?!false$)|$)|-[A-Za-z]*c)/.test(x))) return DUVIDA; // cloning brings a third party's file
  if (acao === "create" && sub === "repo" && !opcoes.some((x) => /^--(private|internal)$/.test(x))) return ACESSO; // without this, it is born public
  if (sub === "workflow" && acao === "run") {
    // The workflow file says in its name what it does.
    const nome = args.slice(iAcao + 1).filter((x, i, l) => !x.startsWith("-") && !/^(-[RrfF]|--(repo|ref|field|raw-field))$/.test(l[i - 1] ?? "")), novo = dnsOuNota(palavras(nome.join(" ")));
    if (novo) return novo;
  }
  if (acao === "edit" && args.some((x, i) => (/^(--(body|title|notes)|-[btn])$/.test(x) && !(args[i + 1] ?? "").trim()) || /^--(body|title|notes)=\s*$/.test(x))) return APAGAR;
  if (args.includes("--")) return DUVIDA; // after it, a name starting with `-` is also a file
  return arquivos.every((a) => (a.valor === "-" && a.tipo === "arquivo") || ehDoTrabalho(a.valor) === a.tipo) ? null : DUVIDA; // an outside file would go to GitHub
}

// ---- git ----
const NOME = /^(?!-)[\w][\w./-]*(:[\w][\w./-]*)?$/; // branch, remote or `origin:destination`; address and `+forced` are left out
const so = (opcoes) => (r) => r.every((x) => opcoes.test(x) || (NOME.test(x) && !/(^|\/)\.\.(\/|$)/.test(x))); // with `../`, diff reads an outside file
const GIT_LIVRE = {
  status: () => true, log: so(/^--?(oneline|stat|n\d*|\d+|p|graph|all)$/), show: so(/^--?(stat|oneline|name-only)$/), diff: so(/^--?(stat|cached|staged|name-only)$/), add: () => true, commit: () => true,
  fetch: so(/^(-q|--(all|tags|quiet))$/), pull: so(/^(-q|--(rebase|ff-only|quiet))$/), push: so(/^(-[uqv]+|--(set-upstream|quiet|verbose|tags|follow-tags|porcelain|dry-run))$/),
  branch: so(/^(-[arv]+|--(all|remotes|list|show-current))$/), checkout: (r) => r[0] === "-b" && r.slice(1).every((x) => NOME.test(x)), switch: so(/^(-c|--create)$/), merge: so(/^--(ff-only|no-ff|no-edit|squash)$/),
};
// A message that comes from a file (`-F`, `-t`) goes along in the push. git accepts the abbreviated long option and the short one mid-group.
function arquivosDoCommit(r) {
  const saida = [];
  for (let i = 0; i < r.length; i++) {
    const x = r[i], eq = x.indexOf("=");
    if (x === "--") break;
    if (/^--(fil|te|pathspec-f)/.test(x)) saida.push(eq > 0 ? x.slice(eq + 1) : r[++i] ?? "");
    else if (/^--(message|author|date|cleanup|trailer|fixup|squash|reuse-message|reedit-message)$/.test(x)) i++;
    else if (/^-[A-Za-z]/.test(x)) for (let j = 1; j < x.length; j++) {
      if (!/[mFtcC]/.test(x[j])) continue;
      const valor = x.slice(j + 1) || (r[++i] ?? "");
      if (/[Ft]/.test(x[j])) saida.push(valor);
      break;
    }
  }
  return saida;
}
function doGit(w, ehDoTrabalho, c) {
  const [sub = "", ...r] = w.slice(1);
  if (/^(add|commit)$/.test(sub) && c.palavras.some((x) => x.til || (x.glob && !x.curinga))) return DUVIDA;
  if (sub === "add" && r.some((x) => /^(-[A-Za-z]*f|--(f|pathspec-f))/.test(x) || temSegredo(x) || /(^|\/)\.[^/]*[*?[]/.test(x))) return DUVIDA; // a file the repository leaves out would go in the push
  if (sub === "commit" && !arquivosDoCommit(r).every((x) => x === "-" || ehDoTrabalho(x) === "arquivo")) return DUVIDA;
  if (Object.hasOwn(GIT_LIVRE, sub) && GIT_LIVRE[sub](r)) return null;
  if (/^(push|reset|clean|restore|rebase|checkout|switch|stash|branch|tag|reflog|gc|filter-branch|update-ref|rm)$/.test(sub)) return APAGAR; // forces, deletes or discards
  return /^(remote|config|credential)$/.test(sub) ? ACESSO : temaDe(palavras(sub)) ?? DUVIDA;
}

// `$X` and backticks: what will run is not written here. Between quotes and in text being published, `$5` is just text.
const SUBSTITUI = /\$[A-Za-z_{(]|`/, semEscape = (t) => t.replace(/\\./gs, "");
function troca(p, i, todas) {
  if (!p.expande) return false;
  if (SUBSTITUI.test(semEscape(p.cru))) return true;
  const texto = DE_TEXTO.test(todas[i - 1]?.valor ?? "") || /^(--)?(body|title|notes|message)=/.test(p.valor);
  return !(texto && /^[\w=-]*"[^"]*"$/.test(p.cru));
}

// ---- leitura ----
const LE = /^(ls|cat|head|tail|wc|grep|rg|echo|pwd)$/;
const VIRA_OUTRA = (x) => x.til || x.curinga || (x.glob && /[{][^}]*(,|\.\.)/.test(x.cru)); // `~`, `*` and `{a,b}`: bash swaps them before running
// Follows a link outside, or opens the whole folder without saying which.
const SEGUE_LINK = { grep: /^(-[A-Za-z]*R|--deref)/, rg: /^(-[A-Za-z]*L|--follow)/, ls: /^(-[A-Za-z]*L|--deref)/, find: /^-L$/ }, PASTA_TODA = /^(-[A-Za-z]*r|--recursive|--directories|-[A-Za-z]*d)/;
/** What the read command can do: { tema } when it asks; otherwise { publica }, whether what it shows may leave the machine. */
function daLeitura(c, w, ehDoTrabalho, publicavel, trabalho, entradaLimpa) {
  if (c.palavras.some(VIRA_OUTRA)) return { tema: DUVIDA };
  if (w[0] === "echo" || w[0] === "pwd") return { publica: w[0] === "echo" };
  const lidos = lidosPorEle(c, trabalho ?? {});
  if (!lidos || lidos.length > 200) return { tema: DUVIDA };
  const abertos = lidos.filter((x) => x !== "-").map(ehDoTrabalho), todaAPasta = w.slice(1).some((x) => PASTA_TODA.test(x));
  if (abertos.includes(null) || w.slice(1).some((x) => SEGUE_LINK[w[0]]?.test(x))) return { tema: DUVIDA };
  if (!abertos.length && (w[0] === "ls" || w[0] === "rg" || todaAPasta) && ehDoTrabalho(".") !== "pasta") return { tema: DUVIDA };
  const daEntrada = w[0] !== "rg" && !(w[0] === "grep" && todaAPasta) && (c.pipe || c.redirs.some((r) => r.op.startsWith("<")));
  return { publica: w[0] !== "ls" && entradaLimpa && (abertos.length ? abertos.every((x) => x === "arquivo") && lidos.every((x) => x === "-" || publicavel(x)) : daEntrada) };
}
const MUDA_A_PASTA = (w) => (w[0] === "git" ? /^(pull|merge|checkout|switch)$/.test(w[1]) : w[0] === "gh" && /^(checkout|clone|sync|download)$/.test(posicionais(w.slice(1))[1] ?? ""));

/**
 * Should the command that passes for being read only ask? When it opens, through a link, a file outside the work, or a secret
 * inside it, or when the `gh` query carries a token. `trabalho` as in doComando. `soLink`: only a link leaving the folder counts, for
 * when there is no way to know whether the agent is on.
 */
export function perguntaALer(comando, trabalho, { soLink = false } = {}) {
  if (trabalho?.deFora && !soLink) return true;
  let lista;
  try { lista = lerShell(comando); } catch { return !soLink; }
  if (soLink) return lePorFora(lista, trabalho, true);
  return lista.some((c) => c.palavras[0]?.valor === "gh") && comToken(comando, lista) ? true : lePorFora(lista, trabalho);
}
function lePorFora(lista, trabalho, soLink = false) {
  if (!trabalho?.cwd) return false;
  const leitor = leitorDoTrabalho(trabalho, { soLink }), fora = (x) => levaParaFora(x, trabalho, leitor);
  return lista.some((c) => {
    const w = c.palavras.map((x) => x.valor), caminhos = caminhosDaLeitura(c);
    if ((!caminhos && !soLink) || caminhos?.some(fora) || c.redirs.some((r) => r.op === "<" && r.alvo.cru !== "/dev/null" && fora(r.alvo.valor))) return true;
    if (!w.slice(1).some((x) => SEGUE_LINK[w[0]]?.test(x))) return false;
    const pastas = w.slice(1).filter((x) => leitor(x) === "pasta");
    return (pastas.length ? pastas : ["."]).some((p) => temLinkParaFora(p, trabalho, leitor, !soLink));
  });
}
const comToken = (comando, lista) => [comando, ...lista.flatMap((c) => [...c.palavras.map((x) => x.valor), ...c.redirs.map((r) => r.alvo.valor)])].some((x) => temToken(x) || acharSegredos(x).length > 0);

/** null: passes. Otherwise the theme, or DUVIDA. `trabalho`: { pastas, cwd, raiz, deFora } of the routine; without it, no file passes.
 * `deFora`: the terminal is standing outside `pastas`, and then nothing it runs can be checked. */
export function doComando(comando, trabalho = null) {
  if (comando.length > MAIOR || trabalho?.deFora) return DUVIDA;
  let lista;
  try { lista = lerShell(comando); } catch { return DUVIDA; }
  if (comToken(comando, lista) || lePorFora(lista, trabalho)) return DUVIDA;
  const noDisco = leitorDoTrabalho(trabalho ?? {});
  let mudou = false, publica = true; // `publica`: what comes through the pipe may leave the machine
  const ehDoTrabalho = (x) => (mudou ? null : noDisco(x)), publicavel = (x) => { const tipo = ehDoTrabalho(x); return tipo === "arquivo" && arquivoComToken(x, trabalho.cwd) ? null : tipo; }; // after swapping the files, what was looked at here no longer holds
  for (const c of lista) {
    if (c.palavras.some(troca) || c.heredocs.some((h) => !h.citado && SUBSTITUI.test(semEscape(h.corpo ?? "")))) return DUVIDA;
    if (c.redirs.some((r) => r.op.includes(">") && !/^(\/dev\/null|\d)$/.test(r.alvo.valor))) return DUVIDA; // writes to a file
    if (c.redirs.some((r) => (r.op === "<<<" && r.alvo.expande) || (r.op === "<&" && !/^[\d-]$/.test(r.alvo.valor)) || (r.op === "<" && r.alvo.cru !== "/dev/null" && (r.alvo.expande || VIRA_OUTRA(r.alvo) || publicavel(r.alvo.valor) !== "arquivo")))) return DUVIDA;
    const w = c.palavras.map((x) => String(x.valor ?? "")), entradaLimpa = !c.pipe || publica;
    if (LE.test(w[0])) {
      const l = daLeitura(c, w, ehDoTrabalho, publicavel, trabalho, entradaLimpa);
      if (l.tema) return l.tema;
      publica = l.publica;
      continue;
    }
    const tema = w[0] === "gh" ? doGh(w, publicavel) : w[0] === "git" ? doGit(w, publicavel, c) : DUVIDA; // loose program: the name does not say what it does
    if (tema) return tema;
    if (!entradaLimpa || (w[0] === "gh" && c.palavras.some(VIRA_OUTRA))) return DUVIDA; // it would publish what does not belong to the work
    mudou ||= MUDA_A_PASTA(w); publica = w[0] !== "git"; // history and diff bring what nobody checked
  }
  return null;
}
