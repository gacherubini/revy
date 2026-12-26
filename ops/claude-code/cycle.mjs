// Cycle of a Claude Code conversation: one branch and one worktree per conversation.
//  - brain: worktree in <raiz>/.claude/worktrees/<id> (ignored by git, so git-sync does not pick up half-done work).
//    At the end of each message that changed something: lint + skills:teste; if it passes, commits and merges into the branch the brain
//    checkout is on now (read at that moment, never a fixed `main`); if it fails, the commit stays only in the conversation branch, the cause comes back once
//    (not-signed-in.mjs) and every following message tries again. In lint only the error the conversation brought blocks: what main already had
//    goes to the log, and the line missing in an _indice.md is written by the server.
//  - other repos: worktree in <reposDir>/.worktrees/<name>/<id>; a private repo of a `repos.donos` account (without the list: of
//    the server's gh account), except read-only ones and without a fixed PR: the server pushes to the default branch; on conflict or a
//    refused push, falls back to a draft PR. Fixed PR and read-only repo only get the draft PR. Never merge. Claude itself never
//    pushes (permissions.mjs).
//  - read-only repo (`repos.soLeitura`, config/cliente.json): worktree like the others; the server pushes only to the repo's explicit
//    URL (the clone keeps an invalid pushurl).
//  - agent that does not see all projects: the brain worktree only has its own (project-subset.mjs), its `.git` does not point to the brain's
//    git, and the server only commits what it may write.
//  - full access always (owner's decision, 19 Dec 2026): every conversation writes and the server commits and pushes; there is
//    no more read-only mode or "Unlock writing" switch. Approval of external systems remains in the hooks.
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, unlinkSync, rmdirSync, writeFileSync, appendFileSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { TRAVAS_GIT, ambienteGit } from "./safe-git.mjs";
import { cabeNo, padroesDoRecorte, podeGravar, porGitVazio, veDoRecorte } from "./project-subset.mjs";
import { causasDoQueNaoEntrou, fraseDoQueNaoEntrou, notaDoQueNaoEntrou, tecnicoDoQueNaoEntrou, textoDoErro } from "./not-signed-in.mjs";
import { errosDo, errosNovos } from "../skills/lint.mjs";
import { indexar } from "../company/indexes.mjs";
import { DA_CAIXA, tirarSobrasDaCaixa } from "./sandbox.mjs";
import { ambienteDeAutor, identidadeDe } from "../common/identity.mjs";
import { mensagemDeCommit } from "./commit.mjs";
import { conferirPR as conferirPRPadrao } from "./existing-pr.mjs";
import { navegadorDaConversa, navegadoresDoLugar } from "./browsers.mjs";
import { citaSoLeitura, listaSoLeitura, nomeDaPasta, pastaSoLeitura, slugSoLeitura, urlSoLeitura } from "./read-only.mjs";
import { executar as executarPadrao } from "./proc.mjs";
import { ambienteDoFilho } from "./environment.mjs";
import { criarTemporaria } from "../common/temporary.mjs";
import { FALTOU_MEMORIA, comandoNoEscopo } from "./scopes.mjs";
import { ehSoLeitura } from "./lock.mjs";
import { pastaClaudeCode } from "../common/paths.mjs";
import { gravarAtomico } from "../common/util.mjs";
import { pegarTrava } from "../company/git-sync.mjs";
import { raizDoMotor } from "../common/roots.mjs";
import { lerCliente } from "../common/client.mjs";
import { podeMandarNaMain, repoRecebePush, repoValido } from "../pipeline/config.mjs";
import { acharPadrao, criarRepoPrivado, estaVazio, ignorarInstalacao, semear, subirLfs, trazerOQueFalta } from "./any-repo.mjs";

const DIA = 86_400_000;
// Big repo: fetching, pushing and building the worktree take more than `executar`'s 2 min.
const TEMPO_DE_REPO_GRANDE = 15 * 60_000;
// Commit message of a request stopped midway (`guardar`).
const PARADO = "Save work in progress";
export const DIAS_PARADA = 7;
const SEM_GH = "O GitHub CLI (gh) não está instalado neste computador. Instale de https://cli.github.com e rode `gh auth login`.";
const GH_SEM_LOGIN = "O GitHub CLI (gh) deste computador está sem login. Rode `gh auth login` nele.";
// How many new untracked files descartarMudancas lists for the card event.
const MAX_NOVOS = 20;
// Never push to these (case-insensitive), nor to the repo default, nor to what GitHub marks as protected.
const PROTEGIDAS = ["main", "master", "develop", "trunk"];
// Local branch of a conversation: the old claude/<8 hex> or <client's prefixoBranch>/<subject>-<8 hex>.
const LOCAL = /^(?:claude\/[0-9a-f]{8}|[a-z0-9][a-z0-9-]*\/[a-z0-9]+(?:-[a-z0-9]+)*)$/;
// Acceptable remote branch name: no ":" (refspec), no "..", no space, not starting with "-" or "refs/".
const REMOTA = /^(?!-)(?!refs\/)(?!.*\.\.)(?!.*\/$)(?!.*\.lock$)[A-Za-z0-9._/-]+$/;

// New conversation branch in the owner's pattern (spec of 30 Nov 2026): <prefixoBranch>/<subject>-<8 hex of the id>. With 4,
// two conversations with the same subject and same id start would share the branch (the gate test caught it).
export function nomeDaBranch(titulo, conversa, prefixo = "claude") {
  const assunto = String(titulo ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "") || "update";
  return `${prefixo}/${assunto}-${String(conversa).toLowerCase().slice(0, 8)}`;
}
const UUID_CONVERSA = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IMAGEM_DE_CAPTURA = /\.(png|jpe?g|webp)$/i;
const idCurto = (conversa) => String(conversa).toLowerCase().slice(0, 8);
const SEM_PROMPT = { GIT_TERMINAL_PROMPT: "0" };
// Server gh: allowlisted environment (without GITHUB_TOKEN/GH_TOKEN from .env, which would beat the gh login and do not reach third parties'
// org) and outside the model's folder; --repo always explicit (final review, I5).
const GH = ambienteGit(SEM_PROMPT);
// Repo hooks and fsmonitor never run through the server (the model may have written one): TRAVAS_GIT (safe-git.mjs).
// Where the server may push: the fetch and push remotes must be the SAME github.com/<owner>/<name> repo, with
// <owner> in `donos` when the list exists (and the expected one, if the conversation knows it). A remote citing a `soLeitura` repo
// never passes: closes the path "write the read-only repo's remote into .git/config".
// Anchored at the start: only https, ssh and scp-like of github.com itself (without an anchor, ".../github.com/<owner>/x" in any URL passed).
// `qualquerDono` (pipeline cards): any owner, but `esperado` (the slug saved on the card) is required and fetch and push
// must be it; whether the server may push is decided by the gh permission (destinoPermitido).
const GITHUB = /^(?:https:\/\/github\.com\/|ssh:\/\/git@github\.com\/|git@github\.com:)([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i;
export function destinoDoRemoto(urlFetch, urlPush, esperado = null, { qualquerDono = false, soLeitura = [], donos = [] } = {}) {
  const ler = (u) => { const m = GITHUB.exec(String(u ?? "").trim()); return m ? { dono: m[1].toLowerCase(), nome: m[2].toLowerCase() } : null; };
  const f = ler(urlFetch), p = ler(urlPush);
  if (citaSoLeitura(urlFetch, soLeitura) || citaSoLeitura(urlPush, soLeitura)) return { ok: false, motivo: "é um repo só leitura" };
  if (!f || !p) return { ok: false, motivo: "o remoto não é um repo do GitHub" };
  if (qualquerDono) {
    const alvo = repoValido(esperado);
    if (!alvo) return { ok: false, motivo: "a conversa não sabe qual repo esperar" };
    const baixo = alvo.toLowerCase();
    if (`${f.dono}/${f.nome}` !== baixo || `${p.dono}/${p.nome}` !== baixo) return { ok: false, motivo: "o remoto não é o repo esperado desta conversa" };
    return { ok: true, slug: alvo };
  }
  const aceitos = (donos ?? []).map((d) => String(d).toLowerCase());
  if (aceitos.length && (!aceitos.includes(f.dono) || !aceitos.includes(p.dono))) return { ok: false, motivo: "o dono do remoto não está em repos.donos" };
  if (f.dono !== p.dono || f.nome !== p.nome) return { ok: false, motivo: "o remoto de push é outro repo" };
  if (esperado && String(esperado).toLowerCase() !== `${f.dono}/${f.nome}`) return { ok: false, motivo: "o remoto não é o repo esperado desta conversa" };
  return { ok: true, slug: `${f.dono}/${f.nome}` };
}
// Push of the conversation branch, never anything else: explicit local:remote refspec (ignores a remote.origin.push the model
// may have written). `remota` is the conversation branch itself or the head of an existing PR of the owner. Never --force.
// `destino`: origin, or the read-only repo's explicit URL.
export function argumentosDoPush({ local, remota, padrao, protegidas = [], destino = "origin" }) {
  if (!LOCAL.test(String(local))) throw new Error(`branch local inválida: ${local}`);
  if (!REMOTA.test(String(remota))) throw new Error(`branch remota inválida: ${remota}`);
  const baixa = String(remota).toLowerCase();
  if (PROTEGIDAS.includes(baixa) || baixa === String(padrao ?? "").toLowerCase() || protegidas.some((p) => String(p).toLowerCase() === baixa)) throw new Error(`branch protegida: ${remota}`);
  return ["push", "--no-verify", "-u", destino, `refs/heads/${local}:refs/heads/${remota}`];
}
// Push of the conversation branch straight to the default branch of a personal repo: explicit refspec, never --force.
export function argumentosDoPushNaPadrao({ local, padrao, destino = "origin" }) {
  if (!LOCAL.test(String(local))) throw new Error(`branch local inválida: ${local}`);
  if (!REMOTA.test(String(padrao))) throw new Error(`branch remota inválida: ${padrao}`);
  return ["push", "--no-verify", destino, `refs/heads/${local}:refs/heads/${padrao}`];
}
const fim = (s, n = 1500) => String(s ?? "").trim().slice(-n);
const caminhosDoGit = (saida) => saida.split("\0").filter(Boolean);

// Brain gate: the same as `npm run skills:lint`, `npm run skills:teste` and `npm test`, called directly by node (npm.cmd does not run without a shell
// on Windows). The server is the one who runs it, when the conversation merges the workspace worktree into the brain's main; no agent runs it by
// hand, nor in a code repo: in chat and pipeline only the area's test counts (FIM_DO_TURNO in ops/agent/speech-format.mjs).
// The worktree has no node_modules: links to the root's when package-lock.json is the same, otherwise `npm ci` in it.
// The two tests that open Chrome are left for a manual `npm test`.
const SEM_PORTAO = ["site/server/notifications-layout.test.mjs", "site/server/files.test.mjs"];
// What deploy (ops/operations/deploy.mjs) applies and restarts; the rest the brain reads from disk.
const APLICADO_NO_DEPLOY = /^(?:ops\/|site\/|config\/|mcps\/|package(?:-lock)?\.json$)/;
function testesDoPortao(cwd) {
  const achar = (dir) => {
    let itens = []; try { itens = readdirSync(join(cwd, dir), { withFileTypes: true }); } catch { return []; }
    return itens.flatMap((i) => {
      const rel = `${dir}/${i.name}`;
      if (i.isDirectory()) return i.name === "node_modules" || i.name.startsWith(".") ? [] : achar(rel);
      return i.name.endsWith(".test.mjs") && !SEM_PORTAO.includes(rel) ? [rel] : [];
    });
  };
  return ["ops", "site", "Skills", "mcps", "tarefas"].flatMap(achar);
}
// `sinal` (the owner's Stop in chat): kills the lint or tests in progress and returns `{ ok: false, parado: true }`; nothing is merged.
// `soLint`: the conversation of someone who does not see all projects. Its commit carries no code, and a workspace test would run outside its box.
// `naBase(fn)`: runs `fn(folder)` on a copy of main from before the conversation; with it, a lint error that was already there does not block (returns in
// `velhos`). Only called when lint fails. `consertar(novos)`: the server tries to write what is missing; true asks for another lint.
export async function portaoPadrao({ cwd, raiz, motor = raizDoMotor(), executar = executarPadrao, sinal, escopo = {}, soLint = false, naBase = null, consertar = null }) {
  // Allowlisted environment: the lint/test may be code the model wrote; it sees neither .env nor GH_TOKEN.
  // Lint and skills come from the engine (the workspace worktree has no ops/) and read the worktree through BRAIN_WORKSPACE.
  const temporaria = criarTemporaria();
  const ambiente = (onde) => ({ ...ambienteDoFilho(process.env), ...temporaria.env, BRAIN_MOTOR: motor, BRAIN_WORKSPACE: onde });
  // Each command in its own scope (scopes.mjs). The signal always goes: on timeout the group dies, not just the scope shell.
  const noEscopo = async (bin, args, { tempo, onde = cwd }) => {
    const c = comandoNoEscopo({ bin, args, ambiente: ambiente(onde), ...escopo });
    if (!c.escopo) return executar(bin, args, { cwd: onde, tempo, ambiente: c.env, ...(sinal && { sinal }) });
    const corte = AbortSignal.any([...(sinal ? [sinal] : []), AbortSignal.timeout(tempo)]);
    corte.addEventListener("abort", c.parar, { once: true });
    try {
      const r = await executar(c.comando, c.args, { cwd: onde, tempo, ambiente: c.env, sinal: sinal ?? new AbortController().signal });
      const { semMemoria, saida } = c.lerFim({ codigo: r.status, saida: r.stderr });
      return { ...r, stderr: saida, semMemoria: semMemoria && !r.timeout && !sinal?.aborted };
    } finally { corte.removeEventListener("abort", c.parar); await c.parar(); }
  };
  const cortado = (r) => (sinal?.aborted ? { ok: false, parado: true, erro: "parado pelo dono" } : r?.semMemoria ? { ok: false, semMemoria: true, etapa: "out of memory", erro: FALTOU_MEMORIA } : null);
  async function passarNoLint() {
    const lintar = (onde) => noEscopo(process.execPath, [join(motor, "ops", "skills", "lint.mjs"), "--json"], { tempo: 300_000, onde });
    // A broken lint is an error like the others: if it breaks the same on main, the conversation did not do it.
    const errosDe = (r) => { try { return errosDo(JSON.parse(r.stdout)); } catch { return [{ regra: "lint", chave: "lint|quebrou", mensagem: fim(r.stderr || r.stdout) || "não terminou" }]; } };
    let r = await lintar(cwd);
    if (cortado(r)) return cortado(r);
    if (r.status === 0) return { ok: true, velhos: [] };
    const antes = naBase ? await naBase(lintar) : null;
    if (cortado(antes)) return cortado(antes);
    // Without the main run (no base, timeout), every error counts as new.
    const velhos = antes && antes.status !== null ? errosDe(antes) : [];
    let novos = errosNovos(errosDe(r), velhos);
    if (novos.length && consertar && await consertar(novos)) {
      r = await lintar(cwd);
      if (cortado(r)) return cortado(r);
      novos = errosNovos(errosDe(r), velhos);
    }
    if (novos.length) return { ok: false, etapa: "lint", novos, erro: `lint falhou:\n${novos.map(textoDoErro).join("\n").slice(0, 4000)}` };
    return { ok: true, velhos };
  }
  const link = join(cwd, "node_modules");
  let criouLink = false;
  try {
    if (!soLint && raiz && !existsSync(link) && existsSync(join(raiz, "node_modules"))) {
      const lock = (d) => { try { return readFileSync(join(d, "package-lock.json"), "utf8"); } catch { return null; } };
      if (lock(cwd) !== null && lock(cwd) === lock(raiz)) {
        try { symlinkSync(join(raiz, "node_modules"), link, "junction"); criouLink = true; } catch (x) { return { ok: false, etapa: "node_modules", erro: `ligar node_modules falhou: ${x.message}` }; }
      } else {
        const r = await noEscopo(process.platform === "win32" ? "npm.cmd" : "npm", ["ci", "--no-audit", "--no-fund"], { tempo: 300_000 });
        if (cortado(r)) return cortado(r);
        if (r.status !== 0) return { ok: false, etapa: "npm ci", erro: `npm ci falhou:
${fim(r.stdout || r.stderr)}` };
      }
    }
    if (cortado()) return cortado();
    const l = await passarNoLint();
    if (!l.ok) return l;
    const etapas = soLint ? [] : [
      ["skills:teste", [join(motor, "ops", "skills", "skills-quality.mjs"), "--estatico"], 300_000],
      ["npm test", ["--test", ...testesDoPortao(cwd)], 600_000],
    ];
    for (const [nome, args, tempo] of etapas) {
      if (cortado()) return cortado();
      const r = await noEscopo(process.execPath, args, { tempo });
      if (cortado(r)) return cortado(r);
      if (r.status !== 0) return { ok: false, etapa: nome, erro: `${nome} falhou:
${fim(r.stdout || r.stderr)}` };
    }
    return { ok: true, ...(l.velhos.length && { velhos: l.velhos }) };
  } finally {
    await temporaria.apagar();
    // The link belongs to the gate only: without this, the conversation's next "git add -A" would commit a "node_modules" symlink to main.
    if (criouLink) { try { unlinkSync(link); } catch { try { rmdirSync(link); } catch { /* already gone */ } } }
  }
}

// `urlRepoTravado` and `conferirPR` are swapped in tests (push to a local repository; PR closed between messages): with
// `urlRepoTravado`, every read-only repo pushes to it; without, to https://github.com/<slug>.git.
export function criarCiclo({ raiz, reposDir, executar = executarPadrao, agora = () => Date.now(), portao = portaoPadrao, tentativasTrava = 5, pausaTrava = 1000, verificarDestino, urlRepoTravado = null, conferirPR: conferir = conferirPRPadrao, env = process.env }) {
  // Read on every use: cliente.json may change without restarting the dashboard.
  const reposDoCliente = () => lerCliente(raiz).repos ?? { soLeitura: [], donos: [] };
  const soLeitura = () => listaSoLeitura(reposDoCliente().soLeitura);
  const pastaEstado = pastaClaudeCode(raiz);
  const arquivo = (conversa) => join(pastaEstado, `${String(conversa).toLowerCase()}.json`);
  const ler = (conversa) => { try { return JSON.parse(readFileSync(arquivo(conversa), "utf8")); } catch { return null; } };
  // `navegador`/`parado` belong to whoever chooses them: whoever writes after awaits (preparar, fechar) rereads these fields from disk,
  // otherwise a choice made in the middle of a message would be undone by the old copy (final review, I2).
  const gravar = (e, { liberacao = false } = {}) => {
    if (!liberacao) {
      const d = ler(e.conversa);
      for (const k of ["navegador", "parado"]) { if (d && k in d) e[k] = d[k]; else delete e[k]; }
    }
    gravarAtomico(arquivo(e.conversa), JSON.stringify(e, null, 2)); // half a file would lose the conversation branch
  };
  // `rede`: push/fetch need a credential; the rest runs without a credential helper.
  // Every server git: hooks and fsmonitor off, and allowlisted environment (nothing from .env).
  // GIT_LFS_SKIP_SMUDGE: without a credential, the LFS filter would break `worktree add` and merge; files come later (trazerOQueFalta).
  const git = (cwd, args, env = {}, { rede = false, demora = rede, entrada } = {}) => executar("git", [...TRAVAS_GIT, ...(rede ? [] : ["-c", "credential.helper="]), ...args],
    { cwd, ambiente: ambienteGit({ ...SEM_PROMPT, GIT_LFS_SKIP_SMUDGE: "1", ...env }), ...(demora && { tempo: TEMPO_DE_REPO_GRANDE }), ...(entrada !== undefined && { entrada }) });
  // The server's gh. Without it installed spawn throws: returns as an ordinary failure, with what to do.
  const gh = async (args, o) => {
    try { return await executar("gh", args, o); }
    catch (e) { if (e?.code === "ENOENT" && existsSync(o.cwd)) return { status: 127, stdout: "", stderr: SEM_GH }; throw e; }
  };
  async function exigir(cwd, args, env, opcoes) {
    const r = await git(cwd, args, env, opcoes);
    if (r.status !== 0) throw new Error(`git ${args[0]} falhou: ${fim(r.stderr || r.stdout, 400)}`);
    return r.stdout.trim();
  }

  // A worktree's .git is a FILE inside the working folder, where the model writes (final sandbox review, C1).
  // The server never follows it: the gitdir comes from the main clone, and every git in the worktree goes with GIT_DIR/GIT_WORK_TREE.
  const barra = (x) => String(x).replace(/\\/g, "/").replace(/\/+$/, "");
  async function gitdirDa(principal, wt) {
    const comum = resolve(principal, await exigir(principal, ["rev-parse", "--git-common-dir"]));
    const dir = join(comum, "worktrees", basename(wt));
    let aponta = "";
    try { aponta = readFileSync(join(dir, "gitdir"), "utf8").trim(); } catch { /* it is not a worktree of this clone */ }
    if (!aponta || barra(resolve(aponta)) !== barra(resolve(join(wt, ".git")))) throw new Error(`a worktree ${wt} não é do clone ${principal}`);
    return barra(dir);
  }
  const ponteiro = (e) => join(e.worktree, ".git");
  // Restricted agent conversation: .git is what the server put there, and not what the turn left (the Claude Code box may swap it, and the
  // turn may have been cut midway). Whatever is in place goes without being read.
  function reporPonteiro(e, { recorte = e.recorte } = {}) {
    if (recorte) return porGitVazio(ponteiro(e));
    rmSync(ponteiro(e), { recursive: true, force: true });
    writeFileSync(ponteiro(e), `gitdir: ${e.gitdir}\n`, { flag: "wx" });
  }
  function conferirPonteiro(e) {
    if (e.restrito) reporPonteiro(e);
    if (e.recorte) return;
    let atual = "";
    // lstat first: a FIFO would freeze the whole dashboard on open, and a link to /dev/zero would fill memory (final review, I7).
    try { const f = ponteiro(e), s = lstatSync(f); if (s.isFile() && s.size < 4096) atual = readFileSync(f, "utf8").trim(); } catch { /* gone */ }
    const m = /^gitdir:\s*(.+)$/.exec(atual);
    if (!m || barra(resolve(e.worktree, m[1])) !== barra(e.gitdir)) throw new Error("o .git da worktree foi alterado: nada foi commitado nem empurrado.");
  }
  const naWorktree = (e) => ({ GIT_DIR: e.gitdir, GIT_WORK_TREE: e.worktree });
  // Restricted agent conversation: the server's git does not enter a repo it created in the worktree (its config would run a command
  // outside the box), and every command respects the cut.
  const doRestrito = (e) => [...(e.restrito ? ["-c", "diff.ignoreSubmodules=all", "-c", "submodule.recurse=false"] : []), ...(e.recorte ? ["-c", "core.sparseCheckout=true", "-c", "core.sparseCheckoutCone=false"] : [])];
  const gitWt = (e, args, env = {}, opcoes) => git(e.worktree, [...doRestrito(e), ...args], { ...env, ...naWorktree(e) }, opcoes);
  async function exigirWt(e, args, env = {}, opcoes) {
    const r = await gitWt(e, args, env, opcoes);
    if (r.status !== 0) throw new Error(`git ${args[0]} falhou: ${fim(r.stderr || r.stdout, 400)}`);
    return r.stdout.trim();
  }

  // Leaves in the worktree only what the cut shows. null: the agent sees everyone again, and it becomes an ordinary worktree again.
  async function recortar(e, recorte, { nova = false } = {}) {
    const padroes = join(e.gitdir, "info", "sparse-checkout");
    if (!recorte) {
      if (!e.recorte) return;
      writeFileSync(padroes, "/*\n");
      await exigirWt(e, ["read-tree", "-mu", "HEAD"]);
      rmSync(padroes, { force: true });
      delete e.recorte;
      reporPonteiro(e);
      return;
    }
    // The conversation from before the loss is already refused in the route (lost-project.mjs): here is the second lock.
    if (!nova && !cabeNo(e.recorte, recorte)) throw new Error("esta conversa já teve projetos que o agente não vê mais; abra uma nova.");
    e.recorte = recorte;
    mkdirSync(dirname(padroes), { recursive: true });
    writeFileSync(padroes, padroesDoRecorte(recorte));
    reporPonteiro(e);
    await exigirWt(e, ["read-tree", "-mu", "HEAD"]);
  }
  // What the Claude Code box left in the worktree root, in this turn or in one that was cut.
  async function limparCaixa(e) {
    tirarSobrasDaCaixa(e.worktree, (await exigirWt(e, ["ls-files", "-z", "--", ...DA_CAIXA])).split("\0"));
  }
  // What changed in the cut worktree: what the server commits and what the agent may not write (stays in it, outside the commit).
  // Links and repos inside folders do not go in.
  async function mudancasDoRecorte(e) {
    const st = await gitWt(e, ["status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"]);
    if (st.status !== 0) throw new Error(`git status falhou: ${fim(st.stderr || st.stdout, 400)}`);
    const comum = (f) => { try { return lstatSync(join(e.worktree, f)).isFile(); } catch (x) { return x.code === "ENOENT"; } };
    const podem = [], recusados = [];
    for (const f of st.stdout.split("\0").filter((l) => l.length > 3).map((l) => l.slice(3))) (podeGravar(raiz, e.recorte, f) && comum(f) ? podem : recusados).push(f);
    return { podem, recusados };
  }
  // Only the allowed paths go to the index; what is in it is checked again before the commit. The `--` after HEAD: without it, a
  // file named HEAD in the worktree makes git refuse the command, and nothing would be committed.
  async function commitarRecorte(e, mensagem) {
    const { podem, recusados } = await mudancasDoRecorte(e);
    if (podem.length) await exigirWt(e, ["--literal-pathspecs", "add", "-A", "--sparse", "--pathspec-from-file=-", "--pathspec-file-nul"], {}, { entrada: podem.join("\0") });
    const partes = (await exigirWt(e, ["diff", "--cached", "--raw", "--no-renames", "--no-abbrev", "-z", "HEAD", "--"])).split("\0").filter(Boolean);
    for (let i = 0; i < partes.length; i += 2) {
      const modo = partes[i].split(" ")[1];
      if (["100644", "100755", "000000"].includes(modo) && podeGravar(raiz, e.recorte, partes[i + 1])) continue;
      await exigirWt(e, ["read-tree", "HEAD"]);
      throw new Error(`o commit tinha um caminho que este agente não pode gravar (${partes[i + 1]}): nada foi commitado.`);
    }
    if (partes.length) await exigirWt(e, ["commit", "--no-verify", "-m", mensagem], ambienteDeAutor(identidadeDe(raiz, null)));
    return { sujo: partes.length > 0, recusados };
  }

  // No link to node_modules: lint and skills:teste only use node, and a worktree that could see the root node_modules
  // would let the model write code that the dashboard and timers load. (Old worktrees still have the link: soltarLinks.)
  function soltarLinks(wt) {
    for (const nome of ["node_modules", "estado"]) { // "estado" only as inheritance from old worktrees
      const link = join(wt, nome);
      try { unlinkSync(link); } catch { try { rmdirSync(link); } catch { /* it was not a link */ } }
    }
  }

  async function ramoAtualDaRaiz() { return exigir(raiz, ["rev-parse", "--abbrev-ref", "HEAD"]); }

  // Repo with no commit at all: the server creates the first one on the default branch, with the same destination check as every push.
  async function comecarRepo(e, principal, branch) {
    if (!REMOTA.test(e.padrao)) throw new Error(`branch padrão inválida: ${e.padrao}`);
    const alvo = { ...e, principal, branch };
    const dest = await (verificarDestino ?? ((x) => destinoPermitido(x, true, { noClone: true })))(alvo);
    if (!dest.ok) throw new Error(`O repo está vazio e não posso criar o primeiro commit nele. ${dest.erro}`);
    const slug = dest.slug ?? e.slug;
    await semear(git, principal, { padrao: e.padrao, nome: String(slug ?? e.nome).split("/").pop(), autor: ambienteDeAutor(identidadeDe(raiz, slug)) });
  }

  // repo: null (brain) or { nome, repoTravado?, slug? } (`repoTravado`: read-only repo). Returns where Claude runs.
  // `pr`: { numero, head, url } already checked (existing-pr.mjs) when the owner cites a PR of theirs in the released conversation.
  // `card`: pipeline card number (rodarEtapa). It is saved: the ordinary route refuses the conversation from then on.
  // `etapa`: that of the card about to run; tells limparParadas what to do with what is left loose in the worktree.
  // `slug`: the expected repo when `repo` is null (brain card); the card push checks the remote against it.
  // `restrito`: the cut for someone who does not see all projects (project-subset.mjs), or null. Only applies to the brain worktree; another repo's is ordinary.
  // `terminal`: this turn is of the tasks chat with the free shell. `terminalMudou` tells the caller that the session already started in the other way.
  // `soPR` (the agent with the tasks chat): what changes in a repo goes to a draft PR, never straight to main. It stays in the conversation, so work
  // still pending does not go to main when the chat is turned off.
  async function preparar({ conversa, repo = null, titulo = "", pr = null, card = null, slug = null, etapa = null, restrito = null, terminal = false, soPR = false }) {
    const id = idCurto(conversa);
    let e = ler(conversa) ?? { conversa: String(conversa).toLowerCase(), sessao: String(conversa).toLowerCase(), iniciada: false, criada: agora(), titulo: String(titulo).replace(/\s+/g, " ").trim().slice(0, 70) };
    if (e.nome !== undefined && repo && e.nome !== repo.nome) repo = { nome: e.nome, repoTravado: e.repoTravado }; // the repo stays fixed in the conversation
    if (e.nome !== undefined && !repo) repo = e.nome === null ? null : { nome: e.nome, repoTravado: e.repoTravado };
    e.nome = repo?.nome ?? null; e.repoTravado = Boolean(repo?.repoTravado);
    const esperado = repo?.slug ?? slug;
    if (esperado && !e.slug) e.slug = esperado;
    if (card != null) e.card = card;
    if (etapa) e.etapa = etapa;
    if (!e.titulo) e.titulo = String(titulo).replace(/\s+/g, " ").trim().slice(0, 70);
    if (typeof e.pr === "string") { e.prAberta = e.pr; delete e.pr; } // old state: e.pr was the draft PR link
    e.ultima = agora();
    const eraRestrito = e.restrito === true;
    if (restrito) e.restrito = true; else delete e.restrito;
    const recorte = repo ? null : restrito;

    // Every conversation has a worktree, including the read-only repo one. Writing always on; an old `modoVisto` "leitura" makes the note
    // come back once, so the resumed session knows it now edits.
    const escrita = true, modo = "escrita";
    delete e.escrita; delete e.escritaEm;
    const nota = !e.iniciada || e.modoVisto !== modo;
    e.modoVisto = modo;
    const terminalMudou = e.iniciada === true && (e.terminal === true) !== terminal;
    if (terminal) e.terminal = true; else delete e.terminal;
    if (soPR) e.soPR = true;
    const principal = repo ? join(reposDir, repo.nome) : raiz;
    const wt = (repo ? join(reposDir, ".worktrees", repo.nome, id) : join(raiz, ".claude", "worktrees", id)).replace(/\\/g, "/");
    const branch = e.branch ?? nomeDaBranch(e.titulo, conversa, lerCliente(raiz).prefixoBranch);
    const nova = !existsSync(wt);
    if (nova) {
      mkdirSync(dirname(wt), { recursive: true });
      let base;
      // The read-only repo is fetched by the server first (atualizarSoLeitura, with the clone config checked).
      if (repo) { if (!e.repoTravado) await git(principal, ["fetch", "origin"], {}, { rede: true }); e.padrao = await acharPadrao(git, principal, { rede: !e.repoTravado }); if (!e.repoTravado && await estaVazio(git, principal)) await comecarRepo(e, principal, branch); base = `origin/${e.padrao}`; const t = await git(principal, ["rev-parse", "--verify", base]); if (t.status !== 0) base = e.padrao; }
      else { const atual = await ramoAtualDaRaiz(); base = atual === "HEAD" ? await exigir(principal, ["rev-parse", "HEAD"]) : atual; e.padrao = atual; }
      const existe = (await git(principal, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`])).status === 0;
      const semArquivos = recorte ? ["--no-checkout"] : []; // the files come in already cut
      await exigir(principal, ["worktree", "add", ...semArquivos, ...(existe ? [wt, branch] : ["-b", branch, wt, base])], {}, { demora: true });
      delete e.recorte;
      e.base = base;
    }
    e.cwd = wt; e.worktree = wt; e.branch = branch; e.principal = principal.replace(/\\/g, "/");
    e.gitdir = await gitdirDa(principal, wt);
    if (!repo) await recortar(e, recorte, { nova });
    else if (restrito || eraRestrito) reporPonteiro(e);
    if (!nova && (restrito || eraRestrito)) await limparCaixa(e);
    if (pr && !e.pr) await fixarPR(e, pr);
    const avanco = nova || pr ? { avancou: null } : await avancar(e);
    if (repo && !e.repoTravado) {
      // Submodule and LFS: in the new worktree, in the one that moved and in the one left without them last time.
      if (nova || pr || avanco.avancou || e.faltas?.length) { e.faltas = await trazerOQueFalta(git, gitWt, e); if (!e.faltas.length) delete e.faltas; }
      await ignorarInstalacao(git, gitWt, e);
    }
    gravar(e);
    return { cwd: wt, ub: e.repoTravado, branch, primeira: !e.iniciada, escrita, nota, terminalMudou, soPR: e.soPR === true, avancou: avanco.avancou, aviso: avanco.aviso ?? e.fora?.nota ?? null, estado: e };
  }

  // The worktree moves to the PR branch (origin/<head>), keeping the conversation's local name. Only without local work: what
  // was already done on another branch is not carried into anyone's PR.
  async function fixarPR(e, pr) {
    if (e.nome === null) throw new Error("PR existente só vale para repo, não para o brain.");
    if (!e.repoTravado) await git(e.principal, ["fetch", "origin"], {}, { rede: true });
    const alvo = `origin/${pr.head}`;
    const local = Number((await gitWt(e, ["rev-list", "--count", `${e.base}..HEAD`])).stdout.trim()) || 0;
    const sujo = (await exigirWt(e, ["status", "--porcelain"])).length > 0;
    if (local || sujo) throw new Error(`esta conversa já tem trabalho na branch ${e.branch}: para trabalhar na PR #${pr.numero}, abra uma conversa nova.`);
    await exigirWt(e, ["checkout", "-q", "-B", e.branch, alvo]);
    e.pr = { numero: pr.numero, head: pr.head, url: pr.url };
    e.branchRemota = pr.head;
    e.base = alvo;
  }

  // Before each message: without a local commit or pending change, the worktree advances to the target (brain: the root's current
  // branch; repos: origin/<default>, or the fixed PR branch). With local work, it does not touch it and Claude is told.
  async function avancar(e) {
    let alvo;
    if (e.nome === null) {
      const atual = await ramoAtualDaRaiz();
      if (atual === "HEAD") return { avancou: false };
      alvo = atual;
    } else {
      if (!e.repoTravado) await git(e.principal, ["fetch", "origin"], {}, { rede: true });
      alvo = `origin/${e.branchRemota ?? e.padrao}`;
    }
    const conta = async (faixa) => Number((await gitWt(e, ["rev-list", "--count", faixa])).stdout.trim()) || 0;
    if (!(await conta(`HEAD..${alvo}`))) return { avancou: false };
    const local = await conta(`${alvo}..HEAD`);
    const sujo = e.recorte ? (await mudancasDoRecorte(e)).podem.length > 0 : (await exigirWt(e, ["status", "--porcelain"])).length > 0;
    // With local work the worktree does not advance. Claude cannot integrate (.git is outside the box), so no
    // rebase is asked (final review, I3): on the default branch nothing to say (the conversation's pushes all the same); on the PR one, inform.
    if (local || sujo) return { avancou: false, aviso: e.branchRemota ? `${alvo} andou no GitHub e esta conversa tem trabalho local. Você não consegue integrar (o .git é do servidor): siga no pedido e avise o dono que a branch da PR andou.` : null };
    const m = await gitWt(e, ["merge", "--ff-only", alvo]);
    return m.status === 0 ? { avancou: true } : { avancou: false, aviso: `não consegui avançar até ${alvo}: ${fim(m.stderr || m.stdout, 200)}` };
  }

  function iniciou(conversa) { const e = ler(conversa); if (e) { e.iniciada = true; e.ultima = agora(); gravar(e); } }

  // Commit as the owner (repo identity in config/identidade-git.json), with the summary Claude gave in English; nothing
  // citing Claude, agent or dashboard (spec of 30 Nov 2026).
  // Read-only repo: the slug from the list whose folder is the conversation's (old state has no e.slug); outside the list, none.
  const slugSoLeituraDe = (e) => slugSoLeitura(e.slug, soLeitura()) ?? pastaSoLeitura(e.principal ?? join(reposDir, String(e.nome ?? "")), soLeitura())
    ?? soLeitura().find((s) => nomeDaPasta(s).toLowerCase() === String(e.nome ?? "").toLowerCase()) ?? null;
  const slugDe = (e) => (e.repoTravado ? slugSoLeituraDe(e) : e.slug ?? null);
  // With a browser in the conversation, the MCP saves an explicitly named capture at the client root (the worktree: Claude Code
  // sends the worktree as root and it beats the process cwd). Only at the root: a new asset in a subfolder (public/og.png) is work.
  const capturaSolta = (e, arquivo) => navegador(e.conversa) !== "nenhum" && IMAGEM_DE_CAPTURA.test(arquivo) && !arquivo.includes("/");
  async function commitar(e, resumo, reserva = "") {
    conferirPonteiro(e);
    if (e.restrito) await limparCaixa(e);
    if (e.nome !== null && !e.repoTravado) await ignorarInstalacao(git, gitWt, e);
    if (e.recorte) {
      const r = await commitarRecorte(e, mensagemDeCommit(resumo, reserva));
      return { ...r, adiante: Number((await gitWt(e, ["rev-list", "--count", `${e.base}..HEAD`])).stdout.trim()) > 0, foraDoCommit: [] };
    }
    let sujo = (await exigirWt(e, ["status", "--porcelain"])).length > 0;
    let foraDoCommit = [];
    if (sujo) {
      await exigirWt(e, ["add", "-A"]);
      // A new capture stays out of the commit, loose in the worktree.
      const novas = (await exigirWt(e, ["diff", "--cached", "--name-only", "--diff-filter=A", "-z"])).split("\0").filter((f) => f && capturaSolta(e, f));
      // `:(literal)`: the capture name is not a glob (a*.png).
      if (novas.length) { await exigirWt(e, ["reset", "-q", "--", ...novas.map((n) => `:(literal)${n}`)]); foraDoCommit = novas; }
      // Only new images: nothing stayed in the index, there is nothing to commit.
      sujo = (await exigirWt(e, ["diff", "--cached", "--name-only"])).length > 0;
      // Open merge (trazerPadrao) resolved exactly as the branch already was: nothing in the index, and its commit is still missing.
      if (sujo || (await juntando(e))) await exigirWt(e, ["commit", "--no-verify", "-m", mensagemDeCommit(resumo, reserva)], ambienteDeAutor(identidadeDe(raiz, slugDe(e))));
    } else if (await juntando(e)) {
      await exigirWt(e, ["commit", "--no-verify", "-m", mensagemDeCommit(resumo, reserva)], ambienteDeAutor(identidadeDe(raiz, slugDe(e))));
    }
    const base = e.base;
    const n = (await gitWt(e, ["rev-list", "--count", `${base}..HEAD`])).stdout.trim();
    return { sujo, adiante: Number(n) > 0, foraDoCommit };
  }

  const juntando = async (e) => (await gitWt(e, ["rev-parse", "--verify", "--quiet", "MERGE_HEAD"])).status === 0;
  const emConflito = async (e) => (await exigirWt(e, ["diff", "--name-only", "--diff-filter=U", "-z"])).split("\0").filter(Boolean);
  // Of the conflicted files, those that still have a git marker or vanished without a decision.
  const comMarcador = (e, arquivos) => arquivos.filter((f) => {
    try { return /^(<{7}|>{7})( |$)/m.test(readFileSync(join(e.worktree, f), "utf8")); } catch { return false; }
  });

  // Card with PR: if origin's default moved and conflicts with it, leaves the merge open in the worktree, for Dev to resolve the
  // files and the server to commit (Claude does not commit). Without conflict, touches nothing. `{ conflitos: [files] }`.
  async function trazerPadrao({ conversa }) {
    let e = ler(conversa);
    if (!e?.branch || e.repoTravado) return { conflitos: [] };
    try {
      if (!e.worktree || !existsSync(e.worktree)) { await preparar({ conversa }); e = ler(conversa); }
      conferirPonteiro(e);
      if (await juntando(e)) return { conflitos: await emConflito(e) };
      if (!e.padrao) return { conflitos: [] };
      const alvo = `origin/${e.padrao}`;
      await git(e.principal, ["fetch", "origin"], {}, { rede: true });
      // Only asks whether it conflicts: 0 merges clean, 1 conflicts.
      if ((await gitWt(e, ["merge-tree", "--write-tree", "HEAD", alvo])).status !== 1) return { conflitos: [] };
      const m = await gitWt(e, ["merge", "--no-verify", "--no-edit", alvo], ambienteDeAutor(identidadeDe(raiz, slugDe(e))));
      const conflitos = m.status === 0 ? [] : await emConflito(e);
      if (m.status !== 0 && !conflitos.length) { await gitWt(e, ["merge", "--abort"]); return { conflitos, erro: fim(m.stderr || m.stdout, 300) }; }
      return { conflitos };
    } catch (erro) { return { conflitos: [], erro: String(erro?.message ?? erro) }; }
  }

  // Would `commit` merge clean with GitHub's default branch as it is now? { estado: "limpo" | "conflito" | "nao-sei", main, arquivos }. `main`: the commit
  // compared. Only asks: changes no file, index or branch. Any git or network failure is "nao-sei", never "limpo".
  async function conflitoComPadrao({ conversa, commit }) {
    const naoSei = { estado: "nao-sei", main: null, arquivos: [] };
    const e = ler(conversa);
    if (!e?.branch || !e.padrao || e.repoTravado || !/^[0-9a-f]{7,64}$/.test(commit ?? "")) return naoSei;
    try {
      if ((await git(e.principal, ["fetch", "origin"], {}, { rede: true })).status !== 0) return naoSei;
      // In the worktree the repo's own .gitattributes count, as in the real merge; cleaned after 7 days, the clone answers.
      const comWt = Boolean(e.worktree) && existsSync(e.worktree);
      if (comWt) conferirPonteiro(e);
      const rodar = (args) => (comWt ? gitWt(e, args) : git(e.principal, args));
      const m = await rodar(["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${e.padrao}^{commit}`]);
      if (m.status !== 0) return naoSei;
      const main = m.stdout.trim();
      const r = await rodar(["merge-tree", "--write-tree", "--name-only", "--no-messages", "-z", commit, main]);
      const [arvore, ...arquivos] = r.stdout.split("\0").filter(Boolean);
      // 0 merges clean, 1 conflicts; without the tree in the output it was another failure.
      if (![0, 1].includes(r.status) || !/^[0-9a-f]{40,64}$/.test((arvore ?? "").trim())) return naoSei;
      return { estado: r.status ? "conflito" : "limpo", main, arquivos };
    } catch { return naoSei; }
  }

  // Merge of the root's current branch into the conversation worktree. `base`: the root commit it now has. Conflict: aborts and returns the
  // error (nothing is merged).
  async function trazerDaRaiz(e) {
    const alvo = await ramoAtualDaRaiz();
    // Detached HEAD: juntarNoBrain explains.
    const m = alvo === "HEAD" ? { status: 0 } : await gitWt(e, ["merge", "--no-verify", "--no-edit", alvo], ambienteDeAutor(identidadeDe(raiz, null)));
    if (m.status === 0) return { ok: true, base: await exigirWt(e, ["merge-base", "HEAD", await exigir(raiz, ["rev-parse", "HEAD"])]) };
    const arquivos = await emConflito(e);
    await gitWt(e, ["merge", "--abort"]);
    return { ok: false, etapa: "merge", arquivos, erro: `conflito com ${alvo}: ${fim(m.stderr || m.stdout, 400)}` };
  }

  // A whole copy of the brain at a commit, made by the server, which goes right after: lint looks at everything (the cut worktree does not have it),
  // and in the copy there is no link or loose file the agent left.
  async function naCopia(e, nome, ref, fn) {
    const wt = join(raiz, ".claude", "worktrees", `${nome}-${idCurto(e.conversa)}`);
    const tirar = async () => { await git(raiz, ["worktree", "remove", "--force", wt]); rmSync(wt, { recursive: true, force: true }); await git(raiz, ["worktree", "prune"]); };
    await tirar();
    try { await exigir(raiz, ["worktree", "add", "--detach", wt, ref], {}, { demora: true }); return await fn(wt); } finally { await tirar(); }
  }

  // Are the new errors only an index line missing for a file the conversation created? The server writes what is missing, in a commit on its
  // branch. false: there is another error, or the agent may not write to that index. An index main had and the conversation deleted is not reborn: the
  // people's lines would vanish. `cwd`: the copy the gate runs in, in the cut conversation.
  async function consertarIndices(e, novos, base, cwd) {
    const postos = caminhosDoGit(await exigirWt(e, ["diff", "--name-only", "--diff-filter=A", "--no-renames", "-z", base, "HEAD"]));
    const criados = new Set();
    for (const n of novos) {
      const item = n.foraDoIndice ?? n.semIndice, dele = item ? postos.filter((f) => f === item || f.startsWith(`${item}/`)) : [];
      if (!dele.length || (n.semIndice && (await git(raiz, ["cat-file", "-e", `${base}:${item}/_indice.md`])).status === 0)) return false;
      for (const f of dele) criados.add(f);
    }
    const gravar = async (copia) => {
      const mexidos = indexar(copia, [...criados], { pode: (f) => !e.recorte || podeGravar(raiz, e.recorte, f) });
      if (!mexidos.length) return false;
      await exigir(copia, ["--literal-pathspecs", "add", "--", ...mexidos]);
      await exigir(copia, ["commit", "--no-verify", "-m", "Add missing index lines"], ambienteDeAutor(identidadeDe(raiz, null)));
      return (await gitWt(e, ["merge", "--no-verify", "--ff-only", await exigir(copia, ["rev-parse", "HEAD"])])).status === 0;
    };
    return e.recorte ? gravar(cwd) : naCopia(e, "indice", e.branch, gravar);
  }

  // From the conversation commit to the brain main. { juntou: true, ... }, { parado } or { etapa, erro, ... } (not-signed-in.mjs).
  async function entrarNoBrain(e, sinal) {
    // The gate looks at the result of the merge, not just the branch: first brings into the worktree what entered the root branch.
    const t = await trazerDaRaiz(e);
    if (!t.ok) return t;
    const conferir = (cwd, extra = {}) => portao({ cwd, raiz, executar, ...(sinal && { sinal }), ...extra,
      naBase: (fn) => naCopia(e, "base", t.base, fn), consertar: (novos) => consertarIndices(e, novos, t.base, cwd) });
    const p = e.recorte ? await naCopia(e, "portao", e.branch, (cwd) => conferir(cwd, { soLint: true })) : await conferir(e.worktree);
    if (p.velhos?.length) console.error(`Claude Code: o brain já tinha ${p.velhos.length} erro(s) de lint, que não barraram a conversa ${e.conversa}:\n${p.velhos.slice(0, 20).map(textoDoErro).join("\n")}`);
    return p.ok ? juntarNoBrain(e) : p;
  }

  // What did not go in stays on the branch, and the `fechar` of every following message tries again. The person hears each cause once.
  function naoEntrou(e, p) {
    const causas = causasDoQueNaoEntrou(p), ditas = e.fora?.causas ?? [];
    const vistos = (p.novos ?? []).filter((n) => !e.recorte || !n.arquivo || veDoRecorte(raiz, e.recorte, n.arquivo));
    e.fora = { causas, nota: notaDoQueNaoEntrou({ ...p, novos: vistos }, (p.novos?.length ?? 0) - vistos.length) };
    gravar(e);
    return { juntou: false, detalhe: `${p.erro} (branch ${e.branch})`, ...(causas.some((c) => !ditas.includes(c)) && { erro: fraseDoQueNaoEntrou(p), tecnico: tecnicoDoQueNaoEntrou({ ...p, novos: vistos }, e.branch) }) };
  }
  const entrou = (e) => { if (e.fora) { delete e.fora; gravar(e); } };

  async function juntarNoBrain(e) {
    const alvo = await ramoAtualDaRaiz();
    if (alvo === "HEAD") return { etapa: "detached HEAD", erro: "o checkout do brain está sem branch (HEAD solto)" };
    const gitDir = resolve(raiz, await exigir(raiz, ["rev-parse", "--git-dir"]));
    const trava = join(gitDir, "brain-sync.lock");
    let pegou = false;
    for (let i = 0; i < tentativasTrava && !(pegou = pegarTrava(trava, agora())); i++) await new Promise((ok) => setTimeout(ok, pausaTrava));
    if (!pegou) return { etapa: "git lock", erro: "o git do brain está ocupado (sincronização em andamento)" };
    try {
      const antes = String(await exigir(raiz, ["rev-parse", "HEAD"])).trim();
      const m = await git(raiz, ["merge", "--no-verify", "--no-edit", e.branch], ambienteDeAutor(identidadeDe(raiz, null)));
      if (m.status !== 0) {
        await git(raiz, ["merge", "--abort"]);
        return { etapa: "merge", erro: `não juntou em ${alvo}: ${fim(m.stderr || m.stdout, 400)}` };
      }
      // "Goes up to the VPS" only when the merge touches what deploy applies: code (single repo) or config/ and mcps/ of the workspace.
      // Skill, project and memory are read from disk and already apply.
      const mudados = (await git(raiz, ["diff", "--name-only", antes, "HEAD"])).stdout.split("\n").filter(Boolean);
      return { juntou: true, em: alvo, deploy: mudados.some((f) => APLICADO_NO_DEPLOY.test(f)) };
    } finally { rmSync(trava, { force: true }); }
  }

  // Before any push: the real remote (fetch and push) and what the server's gh says about the repo. The result stays in the
  // conversation (e.visto); the remote is checked on every push, because .git/config may have changed.
  //  - ordinary conversation: PRIVATE repo of a `repos.donos` account (without the list: of the server's gh account);
  //  - pipeline card (e.card): the remote must be the card's repo (e.slug), of any owner, and the server's gh must
  //    be able to write to it (ADMIN, MAINTAIN or WRITE) with it not archived. Public or private.
  // `fresco`: ignores the e.visto cache (the push to default checks every time; a repo may become public or lose access midway).
  // The remote is read in the same context as the push (gitWt: the worktree's GIT_DIR and GIT_WORK_TREE, after checking .git) and
  // with --all: git resolves the push destination by the same path, with the worktree config, the branch includeIf,
  // insteadOf/pushInsteadOf and all url and pushurl. Every line must point to the same repo (Task 6 review, I1).
  // Pushing to the explicit URL would not close that: pushInsteadOf rewrites the explicit URL too.
  // Login of the server gh account (only when `repos.donos` is empty): the "owner" is whoever installed. gh error: "" (refuse).
  let conta = null;
  async function contaDoGh() {
    if (conta) return conta;
    const g = await gh(["api", "user", "--jq", ".login"], { cwd: raiz, ambiente: GH });
    const login = g.status === 0 ? String(g.stdout).trim().toLowerCase() : "";
    if (login) conta = login;
    return login;
  }
  // `noClone`: the push leaves from the clone, without a worktree yet (the first commit of an empty repo); the remote is read there.
  async function destinoPermitido(e, fresco = false, { noClone = false } = {}) {
    const card = e.card != null;
    const recusa = (motivo) => ({ ok: false, erro: `Remoto não confere (${motivo}): commit ficou local em ${e.branch}.` });
    if (!noClone) try { conferirPonteiro(e); } catch (x) { return { ok: false, erro: x.message }; }
    const linhas = async (args) => { const r = await (noClone ? git(e.principal, args) : gitWt(e, args)); return r.status === 0 ? r.stdout.split("\n").map((l) => l.trim()).filter(Boolean) : []; };
    const fetches = await linhas(["remote", "get-url", "--all", "origin"]);
    const pushes = await linhas(["remote", "get-url", "--push", "--all", "origin"]);
    if (!fetches.length || !pushes.length) return recusa("o remoto não é um repo do GitHub");
    let d = null;
    for (const f of fetches) for (const p of pushes) {
      const x = destinoDoRemoto(f, p, e.slug, { qualquerDono: card, soLeitura: soLeitura(), donos: reposDoCliente().donos });
      if (!x.ok) return recusa(x.motivo);
      if (d && x.slug.toLowerCase() !== d.slug.toLowerCase()) return recusa("o remoto aponta para mais de um repo");
      d = x;
    }
    if (card && (fresco || e.visto !== d.slug)) {
      const g = await gh(["repo", "view", d.slug, "--json", "viewerPermission,isArchived"], { cwd: e.principal, ambiente: GH });
      let j = null; try { j = JSON.parse(g.stdout); } catch { /* no answer: treat as no permission */ }
      const alcance = { ok: g.status === 0 && j !== null && typeof j === "object", permissao: typeof j?.viewerPermission === "string" ? j.viewerPermission : null, arquivado: j?.isArchived === true };
      if (!repoRecebePush(alcance)) {
        if (alcance.ok && alcance.arquivado) return { ok: false, erro: `O repo ${d.slug} está arquivado no GitHub: commit ficou local em ${e.branch}.` };
        return { ok: false, erro: `O GitHub do servidor não pode empurrar para ${d.slug} (permissão: ${alcance.permissao || "desconhecida"}): commit ficou local em ${e.branch}.` };
      }
      e.visto = d.slug; if (!noClone) gravar(e);
    } else if (!card && (fresco || e.visto !== d.slug)) {
      const g = await gh(["repo", "view", d.slug, "--json", "isPrivate,owner"], { cwd: e.principal, ambiente: GH });
      let j = null; try { j = JSON.parse(g.stdout); } catch { /* no answer: treat as not allowed */ }
      const dono = String(j?.owner?.login ?? "").toLowerCase();
      const donos = (reposDoCliente().donos ?? []).map((x) => String(x).toLowerCase());
      const daConta = dono !== "" && (donos.length ? donos.includes(dono) : dono === await contaDoGh());
      if (g.status !== 0 || j?.isPrivate !== true || !daConta) return { ok: false, erro: `Repo público ou de terceiros: commit ficou local em ${e.branch}.` };
      e.visto = d.slug; if (!noClone) gravar(e);
    }
    return { ok: true, slug: d.slug };
  }

  // `entrega` (pipeline cards): PR ready for review (without --draft), with the card title and body; a PR already open for the head is
  // reused and only has its body updated. Without `entrega`, the usual draft PR.
  async function abrirOuAtualizarPR(wt, e, resumo, entrega = null) {
    // Read-only repo: only to the explicit URL; the clone stays without push.
    const ub = e.repoTravado === true;
    if (!ub && (ehSoLeitura(wt, soLeitura()) || ehSoLeitura(e.principal, soLeitura()))) return { erro: "repo só leitura fora do fluxo liberado: não empurrei." };
    let repo;
    if (ub) {
      repo = slugSoLeituraDe(e);
      if (!repo) return { erro: "este repo saiu da lista só leitura (repos.soLeitura): não empurrei." };
    } else {
      const dest = await (verificarDestino ?? destinoPermitido)(e);
      if (!dest.ok) return { erro: dest.erro };
      // --repo with the checked slug: without it gh picks the repo by the remotes (and prefers `upstream` over `origin`).
      repo = dest.slug ?? e.slug;
    }
    // Existing PR: checked again on every push (may have been closed or merged since the last message).
    if (e.pr) {
      const c = await conferir({ slug: repo, numero: e.pr.numero, executar });
      if (!c.ok) return { erro: `Não empurrei: ${c.motivo}.` };
    }
    const remota = e.branchRemota ?? e.branch;
    let args;
    try { args = argumentosDoPush({ local: e.branch, remota, padrao: e.padrao, destino: ub ? (urlRepoTravado ?? urlSoLeitura(repo)) : "origin" }); } catch (x) { return { erro: `Não empurrei (${x.message}).` }; }
    conferirPonteiro(e);
    const lfs = ub ? null : await subirLfs(gitWt, e);
    if (lfs) return { erro: lfs };
    const p = await gitWt(e, args, {}, { rede: true });
    if (p.status !== 0) {
      if (/rejected|non-fast-forward|fetch first/i.test(p.stderr)) return { erro: `A branch ${remota} andou no GitHub e tem commits que esta conversa não tem. Nada foi forçado: o trabalho ficou na branch local ${e.branch}. Integre à mão (git pull na branch) ou abra uma conversa nova a partir da PR.` };
      return { erro: `Não consegui empurrar a branch: ${fim(p.stderr, 300)}` };
    }
    const atualizar = async (url) => {
      if (!entrega) return { pr: url };
      const u = await gh(["pr", "edit", url, "--repo", repo, "--body", entrega.corpo], { cwd: e.principal, ambiente: GH });
      return u.status === 0 ? { pr: url } : { erro: `A branch foi empurrada, mas não consegui atualizar a PR ${url}: ${fim(u.stderr || u.stdout, 300)}` };
    };
    if (e.pr?.url) return atualizar(e.pr.url); // the owner's existing PR, fixed in the conversation
    if (e.prAberta && (entrega || e.soPR)) {
      // Card or tasks chat: the saved PR may have been merged or closed since the last delivery; in that case another is opened.
      const estado = await estadoDaPR(e.prAberta);
      if (estado === "mergeada" || estado === "fechada") { delete e.prAberta; gravar(e); }
    }
    if (e.prAberta) return atualizar(e.prAberta);
    if (!repo) return { erro: `A branch foi empurrada, mas não sei em que repo abrir o PR: ${remota}.` };
    const lista = await gh(["pr", "list", "--repo", repo, "--head", remota, "--json", "url", "--jq", ".[0].url"], { cwd: e.principal, ambiente: GH });
    if (lista.status === 0 && lista.stdout.trim()) return atualizar(lista.stdout.trim());
    const titulo = entrega ? entrega.titulo : mensagemDeCommit(resumo);
    const c = await gh(["pr", "create", "--repo", repo, ...(entrega ? [] : ["--draft"]), "--base", e.padrao, "--head", remota, "--title", titulo, "--body", entrega ? entrega.corpo : ""], { cwd: e.principal, ambiente: GH });
    const url = c.stdout.trim().split("\n").pop();
    if (c.status !== 0 || (entrega && !/^https:\/\/\S+$/.test(url))) return { erro: `A branch foi empurrada, mas ${entrega ? "a PR" : "o PR rascunho"} falhou: ${fim(c.stderr || c.stdout, 300)}` };
    return { pr: url };
  }

  // Personal repo without a fixed PR: the conversation commit goes straight to origin's default (rebase if it moved, never force).
  // Any obstacle falls back to a draft PR, with a notice.
  async function enviarNaPadrao(e, resumo, { semPR = false } = {}) {
    const dest = await (verificarDestino ?? ((x) => destinoPermitido(x, true)))(e);
    if (!dest.ok) return { erro: dest.erro };
    const volta = async (motivo, conflito = false) => {
      if (semPR) return { erro: `Não enviei para a ${e.padrao}: ${motivo}.`, ...(conflito && { conflito }) };
      const r = await abrirOuAtualizarPR(e.worktree, e, resumo);
      return r.pr ? { ...r, aviso: `Não enviei para a ${e.padrao}: ${motivo}. Abri o PR rascunho.` } : r;
    };
    if (!e.padrao) return volta("não sei qual é a branch padrão deste repo");
    const alvo = `origin/${e.padrao}`;
    await git(e.principal, ["fetch", "origin"], {}, { rede: true });
    if ((await git(e.principal, ["rev-parse", "--verify", "--quiet", alvo])).status !== 0) return volta(`não achei a branch padrão ${e.padrao} no GitHub`);
    const atras = Number((await gitWt(e, ["rev-list", "--count", `HEAD..${alvo}`])).stdout.trim()) || 0;
    if (atras > 0) {
      const rb = await gitWt(e, ["rebase", alvo], ambienteDeAutor(identidadeDe(raiz, slugDe(e))));
      if (rb.status !== 0) {
        const conflito = /CONFLICT/.test(rb.stdout + rb.stderr) || (await gitWt(e, ["diff", "--name-only", "--diff-filter=U"])).stdout.trim() !== "";
        const ab = await gitWt(e, ["rebase", "--abort"]);
        if (ab.status !== 0) return { erro: `Não consegui desfazer o rebase da conversa: ${fim(ab.stderr || ab.stdout, 200)}. Nada foi enviado.` };
        if (!conflito) return volta(`o rebase sobre a ${e.padrao} falhou: ${fim(rb.stderr || rb.stdout, 200)}`);
        // Conflict already resolved in a merge (trazerPadrao): the rebase undoes it and trips again; the ordinary merge passes.
        const m = semPR ? await gitWt(e, ["merge", "--no-verify", "--no-edit", alvo], ambienteDeAutor(identidadeDe(raiz, slugDe(e)))) : { status: 1 };
        if (m.status !== 0) {
          if (semPR) await gitWt(e, ["merge", "--abort"]);
          return volta(`a ${e.padrao} andou no GitHub com mudança que conflita com esta conversa`, true);
        }
      }
    }
    let args;
    try { args = argumentosDoPushNaPadrao({ local: e.branch, padrao: e.padrao }); } catch (x) { return { erro: `Não empurrei (${x.message}).` }; }
    conferirPonteiro(e);
    const lfs = await subirLfs(gitWt, e);
    if (lfs) return { erro: lfs };
    const p = await gitWt(e, args, {}, { rede: true });
    if (p.status !== 0) return volta(`o GitHub recusou o push na ${e.padrao}: ${fim(p.stderr, 200)}`);
    await git(e.principal, ["fetch", "origin"], {}, { rede: true });
    e.base = alvo; gravar(e);
    const commit = (await exigirWt(e, ["rev-parse", "--short=7", "HEAD"])).trim();
    return { main: e.padrao, commit };
  }

  // Pipeline cards (Developer). Claude never pushes: the server is the one who pushes and opens the PR.
  // Commit of what is left in the card worktree; never pushes. `mudou` says whether the loop produced a commit.
  async function commitarCard({ conversa, resumo = "", titulo = "" }) {
    const e = ler(conversa);
    if (!e?.worktree) return { mudou: false };
    try {
      const antes = (await gitWt(e, ["rev-parse", "HEAD"])).stdout.trim();
      // A merge with leftover markers does not become a commit: the caller returns the files to Dev.
      const conflitos = (await juntando(e)) ? comMarcador(e, await emConflito(e)) : [];
      if (conflitos.length) return { mudou: false, conflitos };
      await commitar(e, resumo, titulo);
      const depois = (await exigirWt(e, ["rev-parse", "HEAD"])).trim();
      // What cleanup saved (guardarAntesDeTirar) never went through the check: counts once as a change of this loop.
      const guardado = e.guardado === true;
      if (guardado) { delete e.guardado; gravar(e); }
      if (depois === antes && !guardado) return { mudou: false };
      return { mudou: true, commit: (await exigirWt(e, ["rev-parse", "--short=7", "HEAD"])).trim() };
    } catch (erro) { return { mudou: false, erro: String(erro?.message ?? erro) }; }
  }

  // Dev run that stops midway (account limit): what is left in the worktree becomes a "WIP: <title>" commit, local only, so
  // the next loop starts from a clean worktree with the work already committed.
  async function salvarWip({ conversa, titulo = "" }) {
    const e = ler(conversa);
    if (!e?.worktree) return { mudou: false };
    try {
      const antes = (await gitWt(e, ["rev-parse", "HEAD"])).stdout.trim();
      if ((await juntando(e)) && comMarcador(e, await emConflito(e)).length) return { mudou: false };
      await commitar(e, `WIP: ${titulo}`, "WIP: work in progress");
      const depois = (await exigirWt(e, ["rev-parse", "HEAD"])).trim();
      if (depois === antes) return { mudou: false };
      return { mudou: true, commit: (await exigirWt(e, ["rev-parse", "--short=7", "HEAD"])).trim() };
    } catch (erro) { return { mudou: false, erro: String(erro?.message ?? erro) }; }
  }

  // A card stopped for 7 days loses the worktree in limparParadas; the branch stays, so preparar recreates it.
  async function comWorktree(e) {
    if (e.worktree && existsSync(e.worktree)) return e;
    try { await preparar({ conversa: e.conversa }); } catch (x) { throw new Error(`Não consegui recriar a worktree deste card: ${String(x?.message ?? x)}`); }
    return ler(e.conversa);
  }

  // Pushes the card branch and opens the PR ready (or reuses the existing one). Never merge, never enviarNaPadrao; in the brain
  // goes through the brain origin, without gate or juntarNoBrain. Without a PR URL returns { erro }: the card does not become pr-pronta.
  // `cabeca`: the commit the checks saw. With it, only it goes to the PR: whatever is loose in the worktree is not committed, and a
  // different HEAD comes back as an error.
  async function entregarCard({ conversa, titulo, corpo, cabeca = null }) {
    let e = ler(conversa);
    if (!e?.branch) return { erro: "Não achei a worktree deste card." };
    try {
      e = await comWorktree(e);
      if (cabeca) {
        conferirPonteiro(e);
        const atual = await exigirWt(e, ["rev-parse", "HEAD"]);
        if (atual !== cabeca) return { erro: `O código do card mudou depois da última conferência (${cabeca.slice(0, 7)} virou ${atual.slice(0, 7)}): não abri a PR. Clique em Retomar para conferir de novo.` };
      } else await commitar(e, titulo);
      // Delivery outside the repo (card folder): without a commit beyond the base there is no PR to open (GitHub refuses it). Without reading the
      // base (ref gone), goes on to the PR as before: the gh error is better than a "no change" nobody checked.
      const n = await gitWt(e, ["rev-list", "--count", `${e.base}..HEAD`]);
      if (n.status === 0 && n.stdout.trim() === "0") return { semMudanca: true };
      const r = await abrirOuAtualizarPR(e.worktree, e, titulo, { titulo: String(titulo), corpo: String(corpo ?? "") });
      if (!r.pr) return { erro: r.erro ?? "A PR não foi aberta." };
      if (r.pr !== e.prAberta) { e.prAberta = r.pr; gravar(e); }
      return { pr: r.pr };
    } catch (erro) { return { erro: String(erro?.message ?? erro) }; }
  }

  // QA and Review do not change code (Review Focus 1 of delivery 2): what they leave in a tracked file goes to a stash with the
  // `rotulo`, and the card goes on with the code that passed the check. A new untracked file stays where it is: returns only the
  // list (up to 20 names) for the card event. `descartou` = some tracked file had changed.
  // `manter` (the naoRastreados snapshot at the start of the stage): every untracked file that was not in it is deleted from the
  // worktree and returned in `apagados`; what was already there stays. So nothing QA or Review creates reaches the `git add -A` of the
  // next commit or the PR. A file that does not go becomes `erro` (the caller locks the card).
  async function descartarMudancas({ conversa, rotulo, manter = null }) {
    const e = ler(conversa);
    if (!e?.worktree) return { descartou: false, novos: [] };
    try {
      if (typeof rotulo !== "string" || !rotulo.trim()) throw new Error("rótulo do stash vazio");
      conferirPonteiro(e);
      const { rastreados, novos: antes } = await statusDaWorktree(e);
      if (rastreados) await exigirWt(e, ["stash", "push", "-m", rotulo.trim()], ambienteDeAutor(identidadeDe(raiz, slugDe(e))));
      // Reread after the stash: a tracked file QA removed from the index (git rm --cached) shows as new before the
      // stash and is tracked again after it; only what stays untracked can go.
      const novos = rastreados ? (await statusDaWorktree(e)).novos : antes;
      const apagados = [];
      if (Array.isArray(manter)) {
        const ficam = new Set(manter);
        const base = resolve(e.worktree);
        const falharam = [];
        for (const nome of novos) {
          if (ficam.has(nome)) continue;
          const alvo = resolve(base, nome);
          if (!alvo.startsWith(base + sep)) { falharam.push(nome); continue; }
          // A folder (a nested git repo shows whole as "dir/") is not deleted: it fails and the card locks.
          try {
            const s = lstatSync(alvo);
            if (s.isFile() || s.isSymbolicLink()) { unlinkSync(alvo); apagados.push(nome); } else falharam.push(nome);
          } catch (x) { if (x?.code === "ENOENT") apagados.push(nome); else falharam.push(nome); }
        }
        if (falharam.length) throw new Error(`não consegui apagar do worktree: ${falharam.slice(0, 5).join(", ")}`);
      }
      const restam = novos.filter((n) => !apagados.includes(n));
      return { descartou: rastreados > 0, novos: restam.slice(0, MAX_NOVOS), ...(restam.length > MAX_NOVOS && { maisNovos: restam.length - MAX_NOVOS }), ...(apagados.length && { apagados }) };
    } catch (erro) { return { descartou: false, novos: [], erro: String(erro?.message ?? erro) }; }
  }

  // Changed tracked files (how many) and untracked ones (all paths, relative to the worktree).
  async function statusDaWorktree(e) {
    const st = await gitWt(e, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]);
    if (st.status !== 0) throw new Error(`git status falhou: ${fim(st.stderr || st.stdout, 400)}`);
    const partes = st.stdout.split("\0");
    let rastreados = 0;
    const novos = [];
    for (let i = 0; i < partes.length; i++) {
      const linha = partes[i];
      if (linha.length < 4) continue;
      const xy = linha.slice(0, 2);
      if (xy === "??") novos.push(linha.slice(3));
      else rastreados++;
      if (xy[0] === "R" || xy[0] === "C") i++; // -z puts the rename origin in the following entry
    }
    return { rastreados, novos };
  }

  // The snapshot of untracked files of the card worktree, taken at the start of QA and Review (descartarMudancas receives it in
  // `manter`). null without a worktree or if git fails: the caller does not start the stage.
  async function naoRastreados({ conversa }) {
    const e = ler(conversa);
    if (!e?.worktree) return null;
    try { conferirPonteiro(e); return (await statusDaWorktree(e)).novos; } catch { return null; }
  }

  // The HEAD of the card worktree (null without a worktree or if git fails): the pipeline compares before and after of QA and
  // Review to know whether they committed.
  async function cabecaDoCard({ conversa }) {
    const e = ler(conversa);
    if (!e?.worktree) return null;
    try { conferirPonteiro(e); return (await exigirWt(e, ["rev-parse", "HEAD"])).trim() || null; } catch { return null; }
  }

  // The files the card changed, from where it left the default branch to HEAD. null without a worktree or if git fails.
  // Without rename detection: the old name counts too, otherwise moving a file would take it off the list.
  async function arquivosMudados({ conversa }) {
    const e = ler(conversa);
    if (!e?.worktree) return null;
    try {
      conferirPonteiro(e);
      const base = await exigirWt(e, ["merge-base", "HEAD", e.base ?? `origin/${e.padrao ?? "main"}`]);
      return (await exigirWt(e, ["diff", "--name-only", "--no-renames", "-z", base, "HEAD"])).split("\0").filter(Boolean);
    } catch { return null; }
  }

  // The same files with added and removed lines, for the screen: [{ nome, mais, menos }] (null in both for binary files), or null.
  async function linhasMudadas({ conversa }) {
    const e = ler(conversa);
    if (!e?.worktree) return null;
    try {
      conferirPonteiro(e);
      const base = await exigirWt(e, ["merge-base", "HEAD", e.base ?? `origin/${e.padrao ?? "main"}`]);
      const saida = await exigirWt(e, ["diff", "--numstat", "--no-renames", "--no-ext-diff", "--no-textconv", "-z", base, "HEAD"]);
      return saida.split("\0").filter(Boolean).map((l) => { const [, mais, menos, nome] = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(l); return { nome, mais: mais === "-" ? null : Number(mais), menos: menos === "-" ? null : Number(menos) }; });
    } catch { return null; }
  }

  // The files that changed from commit `desde` to the card HEAD. null if it could not be known (no worktree, a commit that no longer
  // exists, git failed): the caller treats it as "everything changed".
  async function arquivosEntre({ conversa, desde }) {
    const e = ler(conversa);
    if (!e?.worktree || !/^[0-9a-f]{7,64}$/.test(desde ?? "")) return null;
    try {
      conferirPonteiro(e);
      return (await exigirWt(e, ["diff", "--name-only", "--no-renames", "--no-ext-diff", "-z", desde, "HEAD"])).split("\0").filter(Boolean);
    } catch { return null; }
  }

  // The card diff written to `arquivo`, for whoever reviews without a terminal: the per-file summary and the patch, from commit `desde` (or from where
  // the card left the default branch) to HEAD. No external diff or textconv: both run a program the repo chooses.
  async function diffDoCard({ conversa, desde = null, arquivo }) {
    const e = ler(conversa);
    if (!e?.worktree) return { erro: "não achei a worktree deste card" };
    try {
      if (desde !== null && !/^[0-9a-f]{7,64}$/.test(desde)) throw new Error("commit inválido");
      conferirPonteiro(e);
      const de = desde ?? await exigirWt(e, ["merge-base", "HEAD", e.base ?? `origin/${e.padrao ?? "main"}`]);
      rmSync(arquivo, { force: true });
      await exigirWt(e, ["diff", "--no-ext-diff", "--no-textconv", "--no-color", "--patch-with-stat", `--output=${arquivo}`, de, "HEAD"]);
      if (!existsSync(arquivo)) throw new Error("o git não gravou o diff");
      return { ok: true };
    } catch (erro) { rmSync(arquivo, { force: true }); return { erro: String(erro?.message ?? erro) }; }
  }

  // Is the commit still part of what is in the card worktree? false without a worktree or if git fails.
  async function naBranch({ conversa, commit }) {
    const e = ler(conversa);
    if (!e?.worktree || !/^[0-9a-f]{7,64}$/.test(commit ?? "")) return false;
    try { conferirPonteiro(e); return (await gitWt(e, ["merge-base", "--is-ancestor", commit, "HEAD"])).status === 0; } catch { return false; }
  }

  // Is there nothing on the card beyond `commit`? No uncommitted or new file and no later commit; without the worktree, the branch. false
  // when it could not be known.
  async function soOCommit({ conversa, commit }) {
    const e = ler(conversa);
    if (!e?.branch || !/^[0-9a-f]{7,64}$/.test(commit ?? "")) return false;
    try {
      const comWt = Boolean(e.worktree) && existsSync(e.worktree);
      if (comWt) {
        conferirPonteiro(e);
        // The captures the commit leaves out are not missing from the PR: they never go.
        const sujo = e.recorte ? (await mudancasDoRecorte(e)).podem.length > 0
          : (await exigirWt(e, ["status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"])).split("\0").some((l) => l && !(l.startsWith("?? ") && capturaSolta(e, l.slice(3))));
        if (sujo) return false;
      }
      const rodar = (args) => (comWt ? gitWt(e, args) : git(e.principal, args));
      return (await rodar(["merge-base", "--is-ancestor", comWt ? "HEAD" : `refs/heads/${e.branch}`, commit])).status === 0;
    } catch { return false; }
  }

  // The push that did not go out had already joined main into the card branch: it goes back to the commit of the PR, or no other send would match it.
  // Outside the card branch (a rebase that could not be undone), nothing is touched.
  async function voltarAoCommit(e, commit) {
    if ((await gitWt(e, ["symbolic-ref", "--short", "-q", "HEAD"])).stdout.trim() !== e.branch) return;
    if ((await gitWt(e, ["rev-parse", "HEAD"])).stdout.trim() === commit) return;
    const r = await gitWt(e, ["reset", "-q", "--hard", commit]);
    if (r.status !== 0) console.error(`Claude Code: a branch ${e.branch} não voltou ao commit ${commit} depois do envio recusado: ${fim(r.stderr, 200)}`);
  }

  // The card's "Send to main": only a released owner's repo (cliente.esteira) and never a read-only repo. No fallback to draft PR:
  // any obstacle comes back as { erro }. Once pushed, the card PR is closed with a comment.
  async function mandarNaPadrao({ conversa, cliente, resumo = "" }) {
    const RECUSA = { erro: "Este repo não aceita envio direto na main." };
    let e = ler(conversa);
    if (!e?.branch) return { erro: "Não achei a worktree deste card." };
    try { e = await comWorktree(e); } catch (x) { return { erro: x.message }; }
    if (e.repoTravado || ehSoLeitura(e.principal, soLeitura()) || ehSoLeitura(e.worktree, soLeitura())) return RECUSA;
    try {
      const dest = await (verificarDestino ?? ((x) => destinoPermitido(x, true)))(e);
      if (!dest.ok) return { erro: dest.erro };
      const slug = dest.slug ?? e.slug;
      if (!slug || !podeMandarNaMain(slug, cliente?.esteira)) return RECUSA;
      await commitar(e, resumo);
      const antes = (await exigirWt(e, ["rev-parse", "HEAD"])).trim();
      let enviado;
      try { enviado = await enviarNaPadrao(e, resumo, { semPR: true }); }
      catch (x) { enviado = { erro: String(x?.message ?? x) }; }
      if (enviado.erro) { await voltarAoCommit(e, antes); return enviado; }
      // The whole commit (40 characters) is what the deploy watchdog compares with what the VPS has already pulled.
      const r = { ...enviado, commitInteiro: (await exigirWt(e, ["rev-parse", "HEAD"])).trim() };
      let pr = e.pr?.url ?? e.prAberta;
      if (!pr) {
        const l = await gh(["pr", "list", "--repo", slug, "--head", e.branchRemota ?? e.branch, "--json", "url", "--jq", ".[0].url"], { cwd: e.principal, ambiente: GH });
        if (l.status === 0 && l.stdout.trim()) pr = l.stdout.trim();
      }
      if (pr) {
        const f = await gh(["pr", "close", pr, "--repo", slug, "--comment", `Merged by push to ${e.padrao}.`], { cwd: e.principal, ambiente: GH });
        // With its commits on main, GitHub has already marked it merged, and close refuses. It is only a failure if it stayed open.
        if (f.status !== 0 && !["mergeada", "fechada"].includes(await estadoDaPR(pr))) return { ...r, aviso: `Enviei para a ${e.padrao}, mas não consegui fechar a PR: ${fim(f.stderr || f.stdout, 200)}` };
      }
      return r;
    } catch (erro) { return { erro: String(erro?.message ?? erro) }; }
  }

  // PR state on GitHub. A gh error gives null: the caller tries again later.
  async function estadoDaPR(pr) {
    const g = await gh(["pr", "view", String(pr), "--json", "state"], { cwd: raiz, ambiente: GH });
    if (g.status !== 0) return null;
    try { return { OPEN: "aberta", MERGED: "mergeada", CLOSED: "fechada" }[JSON.parse(g.stdout).state] ?? null; } catch { return null; }
  }

  // Is what the card has on its branch already in GitHub's default? { commit, main } or null. It is how one knows the Send to main push went out
  // when the dashboard died before saving. Unable to ask origin, throws.
  async function entrouNaPadrao({ conversa }) {
    const e = ler(conversa);
    if (!e?.branch || !e.padrao) return null;
    const f = await git(e.principal, ["fetch", "origin"], {}, { rede: true });
    if (f.status !== 0) throw new Error(`git fetch falhou: ${fim(f.stderr, 200)}`);
    const h = await git(e.principal, ["rev-parse", "--verify", "--quiet", `refs/heads/${e.branch}`]);
    if (h.status !== 0) return null;
    const commit = h.stdout.trim();
    const dentro = await git(e.principal, ["merge-base", "--is-ancestor", commit, `origin/${e.padrao}`]);
    return dentro.status === 0 ? { commit, main: e.padrao } : null;
  }

  // Commit the PR left on default (merge, squash or rebase, whichever). Without a merge or with gh down: null.
  async function mergeDaPR(pr) {
    const g = await gh(["pr", "view", String(pr), "--json", "state,mergeCommit"], { cwd: raiz, ambiente: GH });
    if (g.status !== 0) return null;
    try {
      const oid = JSON.parse(g.stdout).mergeCommit?.oid;
      return typeof oid === "string" && /^[0-9a-f]{40}$/i.test(oid) ? { commit: oid } : null;
    } catch { return null; }
  }

  // Can the VPS gh see the repo? (a read-only repo of another org, in general, no)
  // Reaches and says what the card's destinoPermitido will look at (permission and archived), plus private and owner. `slug` is GitHub's
  // nameWithOwner (their spelling): it is what the card saves and what the clone folder comes from. A slug that does not pass
  // `repoValido` does not reach gh. `dica`: gh is missing or not logged in; it is what the owner needs to read.
  async function alcancaRepo(slug) {
    const pedido = repoValido(slug);
    if (!pedido) return { erro: "repo inválido" };
    const g = await gh(["repo", "view", pedido, "--json", "isPrivate,owner,viewerPermission,isArchived,nameWithOwner"], { cwd: raiz, ambiente: GH });
    if (g.status !== 0) {
      const motivo = fim(g.stderr || g.stdout, 300);
      const dica = motivo === SEM_GH ? SEM_GH : /gh auth login/.test(motivo) ? GH_SEM_LOGIN : null;
      return { erro: motivo || "o gh não alcança o repo", ...(dica && { dica }) };
    }
    let j = null; try { j = JSON.parse(g.stdout); } catch { /* strange answer: falls into the error below */ }
    const nome = repoValido(j?.nameWithOwner);
    if (!nome) return { erro: "o gh não devolveu o nome do repo" };
    return { ok: true, privado: j.isPrivate === true, dono: typeof j.owner?.login === "string" ? j.owner.login : null, permissao: typeof j.viewerPermission === "string" && j.viewerPermission ? j.viewerPermission : null, arquivado: j.isArchived === true, slug: nome };
  }

  // The repos the gh account may push to, from the most recent push to the oldest (owner/name). Used as options in the repo
  // question and to find a repo by name alone. Never throws: without gh, empty list.
  async function reposRecentes() {
    try {
      const g = await gh(["api", "user/repos?sort=pushed&per_page=100"], { cwd: raiz, ambiente: GH });
      if (g.status !== 0) return [];
      const lista = JSON.parse(g.stdout);
      return (Array.isArray(lista) ? lista : []).filter((r) => r?.permissions?.push === true && r.archived !== true).map((r) => repoValido(r.full_name)).filter(Boolean);
    } catch { return []; }
  }

  // New repo, always private and in the server gh account. Only the pipeline calls it, after the owner's yes with the name in view
  // (ops/pipeline/new-repo.mjs). { ok, slug }, { existe } or { erro }.
  const contaDoGitHub = () => contaDoGh().catch(() => "");
  // `conta`: that of the name they approved; if gh switched accounts since then, nothing is born.
  async function criarRepo({ nome, conta = null }) {
    try {
      const daqui = await contaDoGh();
      if (conta && String(daqui ?? "").toLowerCase() !== conta.toLowerCase()) return { erro: `O GitHub deste servidor agora é da conta ${daqui || "desconhecida"}, não ${conta}. Nenhum repo foi criado.` };
      return await criarRepoPrivado((args) => gh(args, { cwd: raiz, ambiente: GH }), { conta: daqui, nome });
    }
    catch (erro) { return { erro: String(erro?.message ?? erro) }; }
  }

  // After each message. Never throws: the error comes back in the result for Claude/dashboard to tell.
  // `resumo`: the "Commit: ..." line Claude gave (commit.mjs); it becomes the commit message and draft PR title.
  // `sinal` (the owner's Stop with the turn closing): cuts the brain gate, which may take minutes. The commit stays on the conversation
  // branch and nothing is merged (`parado`); the push and PR of the other repos are a single step and finish.
  async function fechar({ conversa, resumo = "", sinal }) {
    const e = ler(conversa);
    if (!e || !e.worktree) return { mudou: false };
    try {
      const { sujo, adiante, foraDoCommit, recusados = [] } = await commitar(e, resumo);
      // Tell the owner: the image stays loose in the worktree and disappears in the 7-day cleanup, like what the agent may not write.
      const aviso = { ...(foraDoCommit.length && { foraDoCommit }), ...(recusados.length && { recusados }) };
      if (!sujo && !adiante) { entrou(e); return { mudou: false, ...aviso }; }
      let r;
      if (e.nome === null) {
        r = await entrarNoBrain(e, sinal);
        if (r.parado) return { mudou: true, ...aviso, parado: true, branch: e.branch };
        if (r.juntou) entrou(e); else r = naoEntrou(e, r);
      } else {
        // Its PR already has everything: nothing to send, and the reply does not repeat the link.
        if (e.soPR && e.prAberta && !sujo && (await gitWt(e, ["rev-list", "--count", "HEAD", "--not", "--remotes=origin"])).stdout.trim() === "0") return { mudou: false, ...aviso };
        r = e.repoTravado || e.pr || e.soPR ? await abrirOuAtualizarPR(e.worktree, e, resumo) : await enviarNaPadrao(e, resumo);
        if (r.pr && !e.pr) { e.prAberta = r.pr; gravar(e); }
      }
      return { mudou: true, ...aviso, ...r };
    } catch (erro) {
      const texto = String(erro?.message ?? erro);
      if (e.nome !== null) return { mudou: true, erro: texto };
      try { return { mudou: true, ...naoEntrou(e, { etapa: "git", erro: texto }) }; } catch { return { mudou: true, erro: fraseDoQueNaoEntrou({}), detalhe: texto }; }
    }
  }

  // Request stopped midway (Stop button): what Claude already changed becomes a commit only on the conversation branch, without merging,
  // pushing or opening a PR. So the 7-day cleanup does not take the work, and the next message merges everything through `fechar`.
  async function guardar({ conversa }) {
    const e = ler(conversa);
    if (!e || !e.worktree) return { guardou: false };
    try {
      const { sujo, foraDoCommit, recusados = [] } = await commitar(e, PARADO);
      return { guardou: sujo, branch: e.branch, foraDoCommit, ...(recusados.length && { recusados }) };
    } catch (erro) { return { guardou: false, erro: String(erro?.message ?? erro) }; }
  }

  // The worktree will be removed with `--force`: what is loose in it (Stop, `claude` that died) first becomes a commit only on the conversation branch,
  // as in `guardar`. What a card's QA or review left goes to a stash: the branch stays what passed the check.
  // Throws if it could not be saved, and then the worktree stays.
  async function guardarAntesDeTirar(e) {
    conferirPonteiro(e);
    const junta = await juntando(e);
    if (!junta && !(await exigirWt(e, ["status", "--porcelain"])).length) return;
    if (junta && comMarcador(e, await emConflito(e)).length) throw new Error("há conflito por resolver");
    if (e.card != null && ["qa", "review", "seguranca"].includes(e.etapa)) {
      await exigirWt(e, ["stash", "push", "-u", "-m", `card ${e.card} ${e.etapa} parado`], ambienteDeAutor(identidadeDe(raiz, slugDe(e))));
      return;
    }
    await commitar(e, PARADO);
    if (e.card != null) e.guardado = true;
  }

  // A conversation worktree without a message for 7 days goes; the branch stays, with what was loose saved in it.
  async function limparParadas() {
    const removidas = [];
    let nomes = []; try { nomes = readdirSync(pastaEstado).filter((n) => n.endsWith(".json")); } catch { return removidas; }
    for (const n of nomes) {
      let e; try { e = JSON.parse(readFileSync(join(pastaEstado, n), "utf8")); } catch { continue; }
      if (!e.worktree || agora() - (e.ultima ?? 0) < DIAS_PARADA * DIA) continue;
      if (existsSync(e.worktree)) {
        soltarLinks(e.worktree);
        try { await guardarAntesDeTirar(e); }
        catch (x) { console.error(`Claude Code: a worktree ${e.worktree} fica, não guardei o que há nela: ${x?.message ?? x}`); continue; }
        if (e.recorte) reporPonteiro(e, { recorte: null }); // without it git does not recognize the worktree
        const r = await git(e.principal ?? raiz, ["worktree", "remove", "--force", e.worktree]);
        if (r.status !== 0) { if (e.recorte) reporPonteiro(e); continue; }
        delete e.recorte;
      }
      await git(e.principal ?? raiz, ["worktree", "prune"]);
      removidas.push(e.worktree);
      e.worktree = null; gravar(e);
    }
    return removidas;
  }

  // Chat browser: saved separately and preserved by `gravar` (rereads from disk). Without a choice, or with one from elsewhere
  // (VPS or desktop app: `env`), the default of where the engine runs applies.
  const navegador = (conversa) => (UUID_CONVERSA.test(String(conversa)) ? navegadorDaConversa(ler(conversa)?.navegador, env) : "nenhum");
  function escolherNavegador({ conversa, id }) {
    if (!UUID_CONVERSA.test(String(conversa))) throw new Error("conversa inválida");
    if (!navegadoresDoLugar(env).some((n) => n.id === id)) throw new Error(`navegador desconhecido: ${id}`);
    const e = ler(conversa) ?? { conversa: String(conversa).toLowerCase(), sessao: String(conversa).toLowerCase(), iniciada: false, criada: agora() };
    e.navegador = id;
    gravar(e, { liberacao: true });
    return { id };
  }

  // Turn stopped by the button: the flag stays in the state until the conversation's next message reads it (and erases it).
  function parou(conversa) { const e = ler(conversa); if (e) { e.parado = true; gravar(e, { liberacao: true }); } }
  function consumirParado(conversa) { const e = ler(conversa); if (!e?.parado) return false; delete e.parado; gravar(e, { liberacao: true }); return true; }
  return { preparar, fechar, guardar, commitarCard, salvarWip, trazerPadrao, conflitoComPadrao, soOCommit, descartarMudancas, naoRastreados, cabecaDoCard, arquivosMudados, linhasMudadas, arquivosEntre, diffDoCard, naBranch, entregarCard, mandarNaPadrao, estadoDaPR, entrouNaPadrao, mergeDaPR, alcancaRepo, reposRecentes, contaDoGitHub, criarRepo, parou, consumirParado, iniciou, limparParadas, navegador, escolherNavegador, estadoDe: ler };
}
