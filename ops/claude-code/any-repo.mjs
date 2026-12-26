// What a GitHub repo may have that the ordinary clone does not handle: no commit, a default branch with another name, submodule, Git LFS and the
// folders dependency installation creates. cycle.mjs is the caller, with its `git` (locks, allowlisted environment).
// `git(cwd, args, env, { rede })` runs in the clone; `gitWt(e, args, env, { rede })`, in the conversation worktree.
import { appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join, posix, resolve } from "node:path";

const linhas = (t) => String(t ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
const curto = (t) => linhas(t).slice(-2).join(" ").slice(-300);

// origin's default branch. `set-head --auto` asks GitHub: without it, a clone made while the repo was empty has no origin/HEAD,
// and that of a repo that switched defaults keeps pointing to the old one.
export async function acharPadrao(git, dir, { rede = true } = {}) {
  if (rede) await git(dir, ["remote", "set-head", "origin", "--auto"], {}, { rede: true });
  const existe = async (b) => (await git(dir, ["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${b}`])).status === 0;
  const nome = async (ref, tirar) => { const r = await git(dir, ["symbolic-ref", "--short", ref]); return r.status === 0 ? r.stdout.trim().replace(tirar, "") : ""; };
  const doOrigin = await nome("refs/remotes/origin/HEAD", /^origin\//);
  if (doOrigin && await existe(doOrigin)) return doOrigin;
  const doClone = await nome("HEAD", /^$/);
  for (const b of [doClone, "main", "master"]) if (b && await existe(b)) return b;
  const r = await git(dir, ["for-each-ref", "--format=%(refname:lstrip=3)", "refs/remotes/origin"]);
  const todas = linhas(r.stdout).filter((b) => b !== "HEAD");
  return todas.length === 1 ? todas[0] : doOrigin || doClone || "main";
}

// Does the repo have no commit at all? Only with GitHub's answer: without network the question fails and it is not taken as empty.
export async function estaVazio(git, dir) {
  const local = await git(dir, ["for-each-ref", "--count=1", "refs/remotes/origin"]);
  if (local.status !== 0 || local.stdout.trim()) return false;
  const r = await git(dir, ["ls-remote", "--heads", "origin"], {}, { rede: true });
  return r.status === 0 && !r.stdout.trim();
}

// The first commit (a README with the repo name) on the default branch, so the card has somewhere to start and the PR a base. Never forces: if
// another commit arrived first, that one stands. The caller has already checked the destination.
export async function semear(git, dir, { padrao, nome, autor }) {
  const fazer = async (args, env, opcoes) => {
    const r = await git(dir, args, env, opcoes);
    if (r.status !== 0) throw new Error(`não consegui criar o primeiro commit: ${curto(r.stderr || r.stdout)}`);
    return r.stdout.trim();
  };
  const blob = await fazer(["hash-object", "-w", "--stdin"], {}, { entrada: `# ${nome}\n` });
  const arvore = await fazer(["mktree"], {}, { entrada: `100644 blob ${blob}\tREADME.md\n` });
  const commit = await fazer(["commit-tree", arvore, "-m", "Initial commit"], autor);
  const p = await git(dir, ["push", "--no-verify", "origin", `${commit}:refs/heads/${padrao}`], {}, { rede: true });
  await git(dir, ["fetch", "origin"], {}, { rede: true });
  if (p.status !== 0 && (await git(dir, ["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${padrao}`])).status !== 0) {
    throw new Error(`O repo está vazio e não consegui criar o primeiro commit na ${padrao}: ${curto(p.stderr)}`);
  }
  await git(dir, ["remote", "set-head", "origin", padrao]);
}

// ---- Install and build folders: out of the card's `git add -A`, even if the repo's .gitignore does not list them (new project).
const SEMPRE = ["node_modules", ".venv", "__pycache__", ".pytest_cache", ".ruff_cache", ".tox", ".nox", "*.egg-info", ".gradle", ".bundle"];
const POR_MANIFESTO = [
  [/^(?:Cargo\.toml|pom\.xml)$/, ["target"]], [/^composer\.json$/, ["vendor"]], [/^Gemfile$/, ["vendor/bundle"]], [/^mix\.exs$/, ["_build", "deps"]],
  [/^build\.gradle(?:\.kts)?$/, ["build"]], [/\.(?:cs|fs|vb)proj$/, ["bin", "obj"]], [/^\.yarnrc\.yml$/, [".yarn/install-state.gz", ".yarn/unplugged"]],
];
const SEGURO = /^[\w@+., /-]+$/;
// `rastreados` and `novos`: repo paths. A folder where the repo already keeps files (Go's vendor/, an Action's node_modules) does not get in.
export function pastasParaIgnorar(rastreados, novos = []) {
  const noNome = (nome) => { const re = new RegExp(`(?:^|/)${nome.replace(/[.+]/g, "\\$&").replace("*", "[^/]*")}/`); return rastreados.some((f) => re.test(f)); };
  const saida = SEMPRE.filter((n) => !noNome(n));
  for (const f of [...rastreados, ...novos]) {
    if (!SEGURO.test(f) || /(?:^|\/)(?:node_modules|vendor|\.venv)\//.test(f)) continue;
    const dir = posix.dirname(f) === "." ? "" : `${posix.dirname(f)}/`;
    for (const [re, pastas] of POR_MANIFESTO) if (re.test(posix.basename(f))) {
      for (const p of pastas) if (!rastreados.some((x) => x.startsWith(`${dir}${p}/`)) && !saida.includes(`/${dir}${p}`)) saida.push(`/${dir}${p}`);
    }
  }
  return saida;
}
// In the clone's info/exclude (outside the repo tree): applies to all worktrees and never goes into a commit. Only appends.
export async function ignorarInstalacao(git, gitWt, e) {
  const listar = async (args) => { const r = await gitWt(e, ["ls-files", "-z", ...args]); if (r.status !== 0) throw new Error(curto(r.stderr)); return r.stdout.split("\0").filter(Boolean); };
  try {
    const comum = resolve(e.principal, (await git(e.principal, ["rev-parse", "--git-common-dir"])).stdout.trim()), arquivo = join(comum, "info", "exclude");
    if (existsSync(arquivo) && !lstatSync(arquivo).isFile()) return;
    const antes = existsSync(arquivo) ? readFileSync(arquivo, "utf8") : "", tem = new Set(antes.split(/\r?\n/));
    const faltam = pastasParaIgnorar(await listar(["--cached"]), await listar(["--others", "--exclude-standard"])).filter((l) => !tem.has(l));
    if (!faltam.length) return;
    mkdirSync(dirname(arquivo), { recursive: true });
    appendFileSync(arquivo, `${antes && !antes.endsWith("\n") ? "\n" : ""}${faltam.join("\n")}\n`);
  } catch (x) { console.warn(`git: não atualizei o info/exclude de ${e.principal}: ${x?.message ?? x}`); }
}

// ---- Submodules and LFS: come after the worktree. What does not come does not hold the card; returns as { texto, ingles } for the owner and the PR.
const POR_HTTPS = ["-c", "url.https://github.com/.insteadOf=git@github.com:", "-c", "url.https://github.com/.insteadOf=ssh://git@github.com/"];
const temLfs = async (gitWt, e) => (await gitWt(e, ["grep", "-q", "filter=lfs", "--", ".gitattributes", ":(glob)**/.gitattributes"])).status === 0;

export async function trazerOQueFalta(git, gitWt, e) {
  const faltas = [];
  // git's reason (path, URL) stays in the server log.
  const faltou = (r, texto, ingles) => { console.warn(`git: ${e.principal}: ${curto(r.stderr)}`); faltas.push({ texto, ingles }); };
  if (existsSync(join(e.worktree, ".gitmodules"))) {
    const r = await gitWt(e, [...POR_HTTPS, "submodule", "update", "--init", "--recursive"], {}, { rede: true });
    if (r.status !== 0) faltou(r, "Não consegui baixar os submódulos deste repo: o que depende deles não foi conferido.", "This repo's submodules could not be downloaded; whatever depends on them was not checked.");
  }
  if (await temLfs(gitWt, e)) {
    const tem = await git(e.principal, ["lfs", "version"]);
    if (tem.status !== 0) faltas.push({ texto: "Este repo guarda arquivos grandes no Git LFS, e o git-lfs não está instalado aqui: eles ficaram só como ponteiro.", ingles: "This repo uses Git LFS and git-lfs is not installed on this machine; large files were left as pointers." });
    else {
      // The filters in the clone config: without them, the downloaded file would look changed and go whole into the commit.
      await git(e.principal, ["lfs", "install", "--local", "--skip-repo"]);
      const r = await gitWt(e, ["lfs", "pull"], {}, { rede: true });
      if (r.status !== 0) faltou(r, "Não consegui baixar os arquivos do Git LFS deste repo: eles ficaram só como ponteiro.", "This repo's Git LFS files could not be downloaded; they were left as pointers.");
    }
  }
  return faltas;
}

// LFS objects go up before the branch (which is what the pre-push hook would do, and repo hooks do not run here). Returns the error or null.
export async function subirLfs(gitWt, e) {
  if (!(await temLfs(gitWt, e)) || (await gitWt(e, ["config", "--get", "filter.lfs.clean"])).status !== 0) return null;
  const r = await gitWt(e, ["lfs", "push", "origin", e.branch], {}, { rede: true });
  return r.status === 0 ? null : `Não consegui enviar os arquivos do Git LFS: ${curto(r.stderr)}`;
}

// ---- New repo on GitHub: always private, in the server gh account. Nothing here deletes or makes public.
export const NOME_DE_REPO = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,99}$/;
const NAO_EXISTE = /Could not resolve to a Repository|HTTP 404|Not Found/i;
// `gh(args)`; returns { ok, slug }, { existe: slug } or { erro }.
export async function criarRepoPrivado(gh, { conta, nome }) {
  if (!conta) return { erro: "O gh do servidor não disse de quem é a conta do GitHub." };
  if (!NOME_DE_REPO.test(String(nome)) || String(nome).includes("..") || /\.git$/i.test(nome)) return { erro: `Nome de repo inválido: ${nome}.` };
  const slug = `${conta}/${nome}`;
  const ver = async () => {
    const r = await gh(["repo", "view", slug, "--json", "nameWithOwner,isPrivate"]);
    if (r.status !== 0) return { falta: NAO_EXISTE.test(`${r.stderr}${r.stdout}`), motivo: curto(r.stderr || r.stdout) };
    try { return JSON.parse(r.stdout); } catch { return { motivo: "resposta estranha do gh" }; }
  };
  const antes = await ver();
  if (antes.nameWithOwner) return { existe: antes.nameWithOwner };
  if (!antes.falta) return { erro: `Não consegui ver se ${slug} já existe: ${antes.motivo}` };
  const r = await gh(["repo", "create", slug, "--private"]);
  if (r.status !== 0) return /already exists/i.test(`${r.stderr}${r.stdout}`) ? { existe: slug } : { erro: `Não consegui criar o repo ${slug}: ${curto(r.stderr || r.stdout)}` };
  const depois = await ver();
  if (depois.nameWithOwner && depois.isPrivate !== true) return { erro: `O GitHub criou ${slug}, mas ele não está privado. Não vou usá-lo: confira no GitHub.` };
  return { ok: true, slug: depois.nameWithOwner ?? slug };
}
