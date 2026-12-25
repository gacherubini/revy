import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { spawnSync } from "node:child_process";
import { ehOBrain } from "./config.mjs";
import { comandosDasLinguagens, pytestSolto, temAlvoTest } from "./programming-languages.mjs";
import { lerComandos } from "./folder.mjs";

// Repo where `npm test` is just `node --test`: the check runs the tests linked to what the branch changed, not the suite. In the engine
// there are 250 files: it overran the 20 min and has already taken the VPS down for memory. Linked = the test that changed, the one that imports or cites the
// changed file and the one with the same name start (team.css -> team-layout.test.mjs). Without a linked test, or unable to
// compare with the default branch, `npm test` applies.
const EH_TESTE = /\.test\.[cm]?js$/;
// What `node --test` without files also runs: the test/ folder and the other test names, and TypeScript.
const OUTRO_TESTE = /(?:^|\/)(?:test\/.*|test-[^/]*|(?:[^/]*[._-])?test)\.[cm]?[jt]s$/;
const CAMINHO_SEGURO = /^[\w@./-]+$/;
export const MAX_TESTES = 25;
// A file cited by more tests than this is the center of the repo (the server): only the same-name tests count for it.
const MAX_CITADO = 12;
const semFinal = (f) => basename(f).replace(/\.[^.]+$/, "");
const doGit = (cwd, args) => { const r = spawnSync("git", args, { cwd, encoding: "utf8", timeout: 20_000, windowsHide: true }); return r.status === 0 ? r.stdout.split(args.includes("-z") ? "\0" : /\r?\n/).filter(Boolean) : null; };
// `desde`: the commit of the card's last green check. With it, only what changed after it; outside HEAD's history (or without it),
// since the default branch. null: git could not compare, or the test at play does not fit on the command line (name with space or accent) or
// is not `*.test.js`: `npm test` applies. []: compared and nothing links to a test. `-z` brings the names without quotes or escapes.
// `apagados`: also what the card removed (to know which language it touched).
export function arquivosDaMudanca(cwd, { git = doGit, desde = null, apagados = false } = {}) {
  const valeODesde = typeof desde === "string" && /^[0-9a-f]{7,64}$/i.test(desde) && git(cwd, ["merge-base", "--is-ancestor", desde, "HEAD"]) !== null;
  let base = valeODesde ? desde : null;
  if (!base) {
    const padrao = git(cwd, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"])?.[0] ?? "origin/main";
    base = git(cwd, ["merge-base", "HEAD", padrao])?.[0];
  }
  return base ? git(cwd, ["diff", "-z", "--name-only", ...(apagados ? ["--no-renames"] : ["--diff-filter=d"]), base]) : null;
}
export function testesDaMudanca(cwd, { git = doGit, desde = null } = {}) {
  const mudados = arquivosDaMudanca(cwd, { git, desde });
  const arquivos = git(cwd, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"]);
  if (!mudados || !arquivos) return null;
  const naLinha = (f) => EH_TESTE.test(f) && CAMINHO_SEGURO.test(f) && !f.startsWith("-");
  const testes = arquivos.filter(naLinha);
  const fora = new Set(arquivos.filter((f) => !naLinha(f) && (EH_TESTE.test(f) || OUTRO_TESTE.test(f))));
  if (!mudados.length) return [];
  if (mudados.some((f) => fora.has(f))) return null;
  if (!testes.length) return fora.size ? null : [];
  const mudou = new Set(mudados), codigo = mudados.filter((f) => !EH_TESTE.test(f) && /\.(?:[cm]?js|css|html|json)$/.test(f));
  const textos = new Map(testes.map((t) => { try { return [t, readFileSync(join(cwd, t), "utf8")]; } catch { return [t, ""]; } }));
  const cita = (t, f) => ["\"", "'", "`"].some((aspa) => textos.get(t).includes(`/${basename(f)}${aspa}`));
  const citados = codigo.filter((f) => testes.filter((t) => cita(t, f)).length <= MAX_CITADO);
  // Score: 0 the test that changed, 1 the same-name one, 2 the one that only imports or cites. The cap cuts the higher scores.
  const nota = (t) => {
    if (mudou.has(t)) return 0;
    const nome = basename(t).replace(EH_TESTE, "");
    if (codigo.some((f) => nome === semFinal(f) || nome.startsWith(`${semFinal(f)}-`))) return 1;
    return citados.some((f) => cita(t, f)) ? 2 : 9;
  };
  const ligados = testes.map((t) => ({ t, n: nota(t) })).filter((x) => x.n < 9).sort((a, b) => a.n - b.n || a.t.localeCompare(b.t)).slice(0, MAX_TESTES).map((x) => x.t);
  return !ligados.length && fora.size ? null : ligados;
}

// The answer is cached per binary while the process lives: spawnSync blocks the event loop (up to 10 s) and the check
// asks on every Dev loop. The "not there" holds for 1 min: the owner reads the notice, installs and the next loop finds it, without restarting anything.
const binarios = new Map();
const VALE_O_NAO_MS = 60_000;
const COMO_PERGUNTAR = { go: ["version"], java: ["-version"] };
export function binarioExiste(nome, { rodar = spawnSync, agora = Date.now } = {}) {
  const lido = binarios.get(nome);
  if (lido && (lido.tem || agora() < lido.ate)) return lido.tem;
  let tem = false;
  try {
    const r = rodar(nome, COMO_PERGUNTAR[nome] ?? ["--version"], { stdio: "ignore", timeout: 10000, shell: process.platform === "win32" });
    tem = !r.error && r.status === 0;
  } catch { /* without the binary */ }
  binarios.set(nome, { tem, ate: agora() + VALE_O_NAO_MS });
  return tem;
}

// Shell or pytest test, when the repo has no `test` in package.json or Makefile. Only a file of the repo itself gets in:
// safe name, known test folder, ordinary file (a symbolic link stays out, because it may point outside the repo).
const EH_SH = /^(?:test[\w.-]*|[\w.-]*[_-]test)\.sh$/i;
const arquivoComum = (caminho) => { try { return lstatSync(caminho).isFile(); } catch { return false; } };
export function testesShell(pasta) {
  const achados = [];
  for (const dir of ["", "tests", "test"]) {
    let nomes = [];
    try { nomes = readdirSync(join(pasta, dir)).sort(); } catch { continue; }
    for (const n of nomes) {
      const rel = dir ? `${dir}/${n}` : n;
      const ok = dir ? /\.sh$/i.test(n) : EH_SH.test(n);
      if (ok && CAMINHO_SEGURO.test(rel) && !rel.startsWith("-") && arquivoComum(join(pasta, rel))) achados.push(rel);
    }
  }
  return achados.slice(0, MAX_TESTES);
}
function temPytest(pasta) {
  const le = (f) => { try { return readFileSync(join(pasta, f), "utf8"); } catch { return ""; } };
  if (existsSync(join(pasta, "pytest.ini")) || /\[tool\.pytest/.test(le("pyproject.toml")) || /\[tool:pytest\]|\[pytest\]/.test(le("setup.cfg")) || /\[pytest\]/.test(le("tox.ini"))) return true;
  for (const dir of ["", "tests", "test"]) {
    try { if (readdirSync(join(pasta, dir)).some((n) => /^(?:test_.*|.*_test)\.py$/.test(n) || n === "conftest.py")) return true; } catch { /* without the folder */ }
  }
  return false;
}

// The test command the card spec indicates (line "Testes: `...`", "Como testar: `...`"). The spec is text Dev writes from the
// card, so only a command from a short list counts, running a file of the repo itself: bash/sh on an existing .sh, pytest,
// `make test` and `node --test` with files. Nothing with ;, &&, |, $, backtick, redirection, absolute path or "..".
// Outside that returns null and the check falls back to repo detection.
const LINHA_DO_SPEC = /^\s*[-*]?\s*(?:testes?|como testar|rodar os testes|comando de teste|test command|how to test)\s*:\s*`([^`\n]+)`/im;
const ARQ_SEGURO = (a) => CAMINHO_SEGURO.test(a) && !a.startsWith("-") && !a.startsWith("/") && !a.split("/").includes("..");
export function comandoDoSpec(spec, pasta) {
  const cmd = String(spec ?? "").match(LINHA_DO_SPEC)?.[1]?.trim().replace(/\s+/g, " ");
  if (!cmd) return null;
  const partes = cmd.split(" ");
  const existe = (a) => ARQ_SEGURO(a) && arquivoComum(join(pasta, a));
  if (cmd === "make test") return temMakeTest(pasta) ? { cmd, bin: "make" } : null;
  if (/^(?:bash|sh)$/.test(partes[0]) && partes.length >= 2 && partes.length <= MAX_TESTES + 1 && partes.slice(1).every((a) => /\.sh$/i.test(a) && existe(a))) return { cmd, bin: partes[0] };
  if (partes[0] === "node" && partes[1] === "--test" && partes.length >= 3 && partes.slice(2).every((a) => EH_TESTE.test(a) && existe(a))) return { cmd, bin: "node" };
  const m = cmd.match(/^(pytest|python3?) ?(?:-m pytest)? ?(.*)$/);
  if (m && (m[1] === "pytest" || /^python3? -m pytest/.test(cmd))) {
    const args = m[2].split(" ").filter(Boolean);
    if (args.every((a) => /^-[qvx]+$/.test(a) || (ARQ_SEGURO(a) && existsSync(join(pasta, a.split("::")[0]))))) return { cmd, bin: m[1] };
  }
  return null;
}

const temMakeTest = (pasta) => {
  try { return temAlvoTest(readFileSync(join(pasta, "Makefile"), "utf8")); } catch { return false; }
};

// How many test files the check runs together: screen ones open a Chrome each. `ESTEIRA_TESTES_JUNTOS` in the dashboard .env
// (integer from 1 to 8) changes the default of 2, which fits the 8 GB VPS; empty or outside that, the default applies.
export const TESTES_JUNTOS = 2;
const MAX_TESTES_JUNTOS = 8;
export function testesJuntos(env = process.env) {
  const v = String(env?.ESTEIRA_TESTES_JUNTOS ?? "").trim();
  const n = /^\d+$/.test(v) ? Number(v) : NaN;
  return n >= 1 && n <= MAX_TESTES_JUNTOS ? n : TESTES_JUNTOS;
}

// What was missing on the machine is never a test failure nor goes back to Dev: `semFerramenta` (nothing ran) or `avisos` along with what ran,
// [{ lingua, ferramenta }]. toolchains.mjs is who tells the owner and the PR.
const falta = (lingua, ferramenta, origem) => ({ semFerramenta: true, preparo: "", origem, avisos: [{ lingua, ferramenta }] });

// In order: the spec command, the repo languages (programming-languages.mjs), the root Makefile, shell test and loose pytest.
// In a `node --test`, only the tests linked to what changed against main (with `desde`, after the last green check).
// Compared and nothing links to a test: `nadaLigado`, and nothing runs.
export function detectarComandos(pasta, { tem = binarioExiste, ligados = testesDaMudanca, mudados = arquivosDaMudanca, desde = null, env = process.env, spec = "", win = process.platform === "win32" } = {}) {
  const doSpec = comandoDoSpec(spec, pasta);
  if (doSpec) return tem(doSpec.bin) ? { checagem: doSpec.cmd, preparo: "", origem: "spec" } : falta(null, doSpec.bin, "spec");
  // The whole `node --test` suite never runs on the VPS: it goes past the time cap and has already taken the machine down for memory.
  // Only without git to compare (a folder that is not a repo) is it what remains.
  const area = () => {
    const testes = ligados(pasta, desde ? { desde } : {});
    if (testes?.length) return { checagem: `node --test --test-concurrency=${testesJuntos(env)} ${testes.join(" ")}` };
    return Array.isArray(testes) ? { nadaLigado: true } : null;
  };
  const dasLinguagens = comandosDasLinguagens(pasta, { tem, win, area, mudados: () => mudados(pasta, { desde, apagados: true }) });
  if (dasLinguagens) return dasLinguagens;
  if (temMakeTest(pasta)) return tem("make") ? { checagem: "make test", preparo: "", origem: "Makefile" } : falta(null, "make", "Makefile");
  const shells = testesShell(pasta);
  if (shells.length) return tem("bash") ? { checagem: shells.map((f) => `bash ${f}`).join(" && "), preparo: "", origem: "shell" } : falta("shell", "bash", "shell");
  if (temPytest(pasta)) { const py = pytestSolto({ tem, win }); return py ? { ...py, origem: "pytest" } : falta("Python", "Python", "pytest"); }
  return { semTestes: true };
}

// `desde`: the commit of the last green check, for checking a ticket that is not the last (detectarComandos).
export function comandosDoCard({ raiz, card, worktree, detectar = detectarComandos, brain, desde = null, spec = "", instrucoes = undefined }) {
  if (ehOBrain(card?.repo, brain === undefined ? {} : { brain })) return null;
  const cmds = lerComandos(raiz, card?.projeto, instrucoes);
  if (cmds.checagem) return { checagem: cmds.checagem, preparo: cmds.preparo, origem: "projeto" };
  if (!worktree) return null;
  const extra = { ...(desde && { desde }), ...(spec && LINHA_DO_SPEC.test(spec) && { spec }) };
  return Object.keys(extra).length ? detectar(worktree, extra) : detectar(worktree);
}
