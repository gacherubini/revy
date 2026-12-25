// The brain worktree of an agent that does not see all projects (ops/empresa/projetos-do-agente.mjs): what appears in it and what
// the server accepts to commit from it. The rest of the brain it reads and proposes through the brain tools, which have the same rule.
import { spawnSync } from "node:child_process";
import { lstatSync, mkdirSync, readdirSync, realpathSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { join, sep } from "node:path";
import { agenteVe, projetosDoAgente } from "../empresa/projetos-do-agente.mjs";
import { podeVer } from "../empresa/projetos.mjs";
import { TRAVAS_GIT, ambienteGit } from "./git-seguro.mjs";
import { remotoDe } from "./trava.mjs";

const NOME = /^[a-z0-9][a-z0-9-]*$/;

/** Puts an empty repository in place of the worktree `.git`, and whatever is there goes without being opened or followed. The real pointer
 *  leads to the brain git, which has all projects, and Claude Code runs git outside the box: the subjects of the last commits went into the
 *  context. Without a valid repository it finds the brain's by walking up folders and puts the pointer back (measured on Linux, 2.1.354). */
export function porGitVazio(ponteiro) {
  rmSync(ponteiro, { recursive: true, force: true });
  for (const d of ["", "objects", "refs"]) mkdirSync(join(ponteiro, d));
  writeFileSync(join(ponteiro, "HEAD"), "ref: refs/heads/main\n");
  writeFileSync(join(ponteiro, "config"), "[core]\n\trepositoryformatversion = 0\n\tbare = false\n");
}

/** null: the agent sees all projects. Otherwise, { pessoa, agente, slugs }: what goes into its worktree. */
export function recorteDe(raiz, { pessoa, agente }) {
  const lista = projetosDoAgente(raiz, agente);
  if (lista === null) return null;
  if (!NOME.test(pessoa) || !NOME.test(agente)) throw new Error("recorte: pessoa ou agente inválido");
  return { pessoa, agente, slugs: lista.filter((s) => NOME.test(s) && podeVer(raiz, pessoa, `Projects/${s}`)).sort() };
}

/** The sparse-checkout patterns (the last matching line wins). `config/` has system accounts and rules; `privado/`, the person's
 *  notes and the other agents' folders (its own the turn receives separately). */
export const padroesDoRecorte = ({ slugs }) => ["/*", "!/config/", "!/privado/", "!/Resources/claude-projects/",
  "!/Projects/*", ...slugs.map((s) => `/Projects/${s}/`), "!/Archives/projetos/*", ...slugs.map((s) => `/Archives/projetos/${s}/`), ""].join("\n");

/** A cut can only grow in the same worktree: what left the list has already been read, and the conversation does not go on (projeto-perdido.mjs). */
export const cabeNo = (antes, agora) => Boolean(antes) && antes.pessoa === agora.pessoa && antes.agente === agora.agente && antes.slugs.every((s) => agora.slugs.includes(s));

/** Does the server commit this worktree path? The rule is read now, not that of the start of the turn. */
export function podeGravar(raiz, { pessoa, agente }, caminho) {
  const segs = String(caminho).split("/");
  if (segs.length < 2 || segs.some((s) => !s || s === ".." || (s.startsWith(".") && s !== ".gitkeep"))) return false;
  const [a, b, c, d] = segs, resto = segs.length;
  const onde = a === "Projects" ? resto > 2 && NOME.test(b) && !(resto === 3 && c === "projeto.json")
    : a === "Archives" ? b === "projetos" && resto > 3 && NOME.test(c) && !(resto === 4 && d === "projeto.json")
    : a === "Resources" || a === "Spaces";
  return onde && agenteVe(raiz, agente, caminho) && podeVer(raiz, pessoa, caminho);
}

/** Do the agent and the person see this brain file? */
export const veDoRecorte = (raiz, { pessoa, agente }, caminho) => agenteVe(raiz, agente, caminho) && podeVer(raiz, pessoa, caminho);

/** Its terminal writes in its own folder: a link from there to outside would be followed later by whoever reads the folder without a box. */
export function tirarLinksParaFora(pasta) {
  let base;
  try { base = realpathSync(pasta); } catch { return; }
  const olhar = (dir) => {
    for (const i of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, i.name);
      if (i.isDirectory()) { olhar(p); continue; }
      if (!lstatSync(p).isSymbolicLink()) continue;
      let alvo = "";
      try { alvo = realpathSync(p); } catch { /* broken: goes too */ }
      if (!alvo.startsWith(base + sep)) unlinkSync(p);
    }
  };
  olhar(base);
}

// Only the owner and the name: the host may be an ssh alias (git@github-x:owner/name.git).
const donoENome = (url) => /[:/]([^/\s:]+\/[^/\s]+?)(?:\.git)?\/?$/.exec(`/${url}`)?.[1].toLowerCase() ?? null;
/** Is the clone the brain's, which has all projects? By the remote or by the first commit: a renamed copy and a fork have the same history. */
export function ehCloneDoBrain(raiz, clone, slug = null) {
  const brain = donoENome(remotoDe(raiz));
  if (brain && [remotoDe(clone), slug ?? ""].some((x) => donoENome(x) === brain)) return true;
  const git = (dir, ...args) => spawnSync("git", ["-C", dir, ...TRAVAS_GIT, ...args], { encoding: "utf8", timeout: 10_000, env: ambienteGit() });
  const inicio = git(raiz, "rev-list", "--max-parents=0", "HEAD");
  if (inicio.error) return true;
  return String(inicio.stdout).split("\n").filter(Boolean).some((c) => { const r = git(clone, "cat-file", "-e", `${c}^{commit}`); return Boolean(r.error) || r.status === 0; });
}
