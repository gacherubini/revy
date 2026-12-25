import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { binarioExiste, comandosDoCard, detectarComandos, testesDaMudanca } from "./comandos.mjs";

const pasta = (arquivos) => {
  const p = mkdtempSync(join(tmpdir(), "cmd-"));
  for (const [n, c] of Object.entries(arquivos)) { mkdirSync(dirname(join(p, n)), { recursive: true }); writeFileSync(join(p, n), c); }
  return p;
};
const PKG = JSON.stringify({ scripts: { test: "node --test" } });
const sim = () => true;

test("npm with lockfile: npm test and npm ci", () => {
  const r = detectarComandos(pasta({ "package.json": PKG, "package-lock.json": "{}" }), { tem: sim });
  assert.deepEqual(r, { checagem: "npm test", preparo: "npm ci", origem: "package.json" });
});

test("pnpm: uses lockfile; without binary nothing runs and notice says what is missing", () => {
  const p = pasta({ "package.json": PKG, "pnpm-lock.yaml": "" });
  assert.deepEqual(detectarComandos(p, { tem: sim }), { checagem: "pnpm test", preparo: "pnpm install --frozen-lockfile", origem: "package.json" });
  assert.deepEqual(detectarComandos(p, { tem: (b) => b !== "pnpm" }), { semFerramenta: true, preparo: "", origem: "linguagens", avisos: [{ lingua: "JavaScript", ferramenta: "pnpm" }] });
});

test("yarn without binary returns notice; with it, frozen install", () => {
  const p = pasta({ "package.json": PKG, "yarn.lock": "" });
  assert.equal(detectarComandos(p, { tem: sim }).preparo, "yarn install --frozen-lockfile");
  assert.deepEqual(detectarComandos(p, { tem: () => false }).avisos, [{ lingua: "JavaScript", ferramenta: "yarn" }]);
});

test("without lockfile: npm install only with dependencies", () => {
  const com = JSON.stringify({ scripts: { test: "x" }, devDependencies: { a: "1" } });
  assert.equal(detectarComandos(pasta({ "package.json": com }), { tem: sim }).preparo, "npm install --no-package-lock", "não cria lockfile que entraria no commit do card");
  assert.equal(detectarComandos(pasta({ "package.json": PKG }), { tem: sim }).preparo, "");
});

test("default npm init test and empty folder give semTestes", () => {
  const padrao = JSON.stringify({ scripts: { test: 'echo "Error: no test specified" && exit 1' } });
  assert.deepEqual(detectarComandos(pasta({ "package.json": padrao }), { tem: sim }), { semTestes: true });
  assert.deepEqual(detectarComandos(pasta({}), { tem: sim }), { semTestes: true });
});

test("Makefile with test target; broken package.json falls to it", () => {
  const mk = "test:\n\tgo test ./...\n";
  assert.deepEqual(detectarComandos(pasta({ Makefile: mk }), { tem: sim }), { checagem: "make test", preparo: "", origem: "Makefile" });
  assert.equal(detectarComandos(pasta({ "package.json": "{quebrado", Makefile: mk }), { tem: sim }).checagem, "make test");
});

test("comandosDoCard: project wins; brain gives null; without worktree gives null", () => {
  const raiz = mkdtempSync(join(tmpdir(), "raiz-"));
  mkdirSync(join(raiz, "Projects", "loja"), { recursive: true });
  writeFileSync(join(raiz, "Projects", "loja", "INSTRUCOES.md"), "Checagem: `make check`\nPreparo: `make deps`\n");
  const detectar = () => ({ checagem: "npm test", preparo: "", origem: "package.json" });
  const base = { raiz, worktree: "/x", detectar, brain: "o/brain" };
  assert.deepEqual(comandosDoCard({ ...base, card: { repo: "o/loja", projeto: "loja" } }), { checagem: "make check", preparo: "make deps", origem: "projeto" });
  assert.equal(comandosDoCard({ ...base, card: { repo: "o/brain", projeto: "loja" } }), null);
  assert.equal(comandosDoCard({ ...base, card: { repo: "o/x", projeto: null }, worktree: undefined }), null);
  assert.equal(comandosDoCard({ ...base, card: { repo: "o/x", projeto: null } }).checagem, "npm test");
});

test("binarioExiste asks once per binary and keeps answer while process lives", () => {
  const chamadas = [];
  const rodar = (nome) => { chamadas.push(nome); return { status: nome === "cmd-cache-tem" ? 0 : 1 }; };
  assert.equal(binarioExiste("cmd-cache-tem", { rodar }), true);
  assert.equal(binarioExiste("cmd-cache-tem", { rodar }), true);
  assert.equal(binarioExiste("cmd-cache-falta", { rodar }), false);
  assert.equal(binarioExiste("cmd-cache-falta", { rodar }), false);
  assert.deepEqual(chamadas, ["cmd-cache-tem", "cmd-cache-falta"]);
  // The owner read the notice and installed: a minute later the question is asked again; what was there is not asked again.
  const depois = () => Date.now() + 61_000;
  assert.equal(binarioExiste("cmd-cache-falta", { rodar: () => ({ status: 0 }), agora: depois }), true);
  binarioExiste("cmd-cache-tem", { rodar, agora: depois });
  assert.equal(chamadas.length, 2);
});

test("go and java: version question is theirs (go --version errors)", () => {
  const vistos = {};
  for (const b of ["go", "java"]) binarioExiste(b, { rodar: (nome, args) => { vistos[nome] = args; return { status: 0 }; } });
  assert.deepEqual(vistos, { go: ["version"], java: ["-version"] });
});

test("node --test: check runs only tests linked to branch change; without change, nothing runs", () => {
  const p = pasta({
    "package.json": JSON.stringify({ scripts: { test: "node --test" } }),
    "a/espera.mjs": "1", "a/espera.test.mjs": "", "a/equipe.css": "1", "s/equipe-layout.test.mjs": "", "s/usa.test.mjs": 'import x from "../a/espera.mjs";',
    "s/outro.test.mjs": 'import "../a/nada-espera.mjs.bak"', "a/nada.mjs": "1",
  });
  const g = (...a) => { const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: p, encoding: "utf8" }); assert.equal(r.status, 0, r.stderr); };
  g("init", "-q", "-b", "main"); g("add", "-A"); g("commit", "-q", "-m", "a"); g("update-ref", "refs/remotes/origin/main", "HEAD"); g("checkout", "-q", "-b", "card");
  assert.deepEqual(testesDaMudanca(p), []);
  assert.deepEqual(detectarComandos(p, { tem: sim }), { nadaLigado: true, preparo: "", origem: "package.json" }, "nada mudou: nada roda, nunca a suíte inteira");
  writeFileSync(join(p, "a/espera.mjs"), "2"); writeFileSync(join(p, "a/equipe.css"), "2"); g("commit", "-q", "-am", "b");
  assert.deepEqual(testesDaMudanca(p), ["a/espera.test.mjs", "s/equipe-layout.test.mjs", "s/usa.test.mjs"]);
  assert.equal(detectarComandos(p, { tem: sim }).checagem, "node --test --test-concurrency=2 a/espera.test.mjs s/equipe-layout.test.mjs s/usa.test.mjs");
});
test("ESTEIRA_TESTES_JUNTOS: how many test files check runs together; empty or invalid means 2", () => {
  const p = pasta({ "package.json": PKG });
  const ligados = () => ["a.test.mjs", "b.test.mjs"];
  const checagem = (env) => detectarComandos(p, { tem: sim, ligados, env }).checagem;
  assert.equal(checagem({}), "node --test --test-concurrency=2 a.test.mjs b.test.mjs");
  assert.equal(checagem({ ESTEIRA_TESTES_JUNTOS: "4" }), "node --test --test-concurrency=4 a.test.mjs b.test.mjs");
  assert.equal(checagem({ ESTEIRA_TESTES_JUNTOS: " 1 " }), "node --test --test-concurrency=1 a.test.mjs b.test.mjs");
  for (const ruim of ["", "0", "-3", "2.5", "quatro", "4; rm -rf /", "99"]) assert.equal(checagem({ ESTEIRA_TESTES_JUNTOS: ruim }), "node --test --test-concurrency=2 a.test.mjs b.test.mjs", ruim);
});
test("other test command in package.json goes as is", () => {
  assert.equal(detectarComandos(pasta({ "package.json": JSON.stringify({ scripts: { test: "vitest run" } }) }), { tem: sim, ligados: () => ["x.test.js"] }).checagem, "npm test");
});

test("since last green check: only tests of what changed after it; nothing linked runs nothing; invalid since means branch", () => {
  const p = pasta({
    "package.json": JSON.stringify({ scripts: { test: "node --test" } }),
    "a/espera.mjs": "1", "a/espera.test.mjs": "", "a/equipe.css": "1", "s/equipe-layout.test.mjs": "", "a/nada.mjs": "1", "LEIA.md": "1",
  });
  const g = (...a) => { const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: p, encoding: "utf8" }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  g("init", "-q", "-b", "main"); g("add", "-A"); g("commit", "-q", "-m", "a"); g("update-ref", "refs/remotes/origin/main", "HEAD"); g("checkout", "-q", "-b", "card");
  writeFileSync(join(p, "a/equipe.css"), "2"); g("commit", "-q", "-am", "ticket 1");
  const verde = g("rev-parse", "HEAD");
  writeFileSync(join(p, "LEIA.md"), "2"); g("commit", "-q", "-am", "ticket 2");
  assert.deepEqual(testesDaMudanca(p, { desde: verde }), []);
  assert.deepEqual(detectarComandos(p, { tem: sim, desde: verde }), { nadaLigado: true, preparo: "", origem: "package.json" });
  // Without desde (last ticket, QA), the whole card: ticket 1's test returns.
  assert.equal(detectarComandos(p, { tem: sim }).checagem, "node --test --test-concurrency=2 s/equipe-layout.test.mjs");
  writeFileSync(join(p, "a/espera.mjs"), "2");
  assert.deepEqual(testesDaMudanca(p, { desde: verde }), ["a/espera.test.mjs"]);
  assert.equal(detectarComandos(p, { tem: sim, desde: verde }).checagem, "node --test --test-concurrency=2 a/espera.test.mjs");
  // A commit outside HEAD history, or not even a sha: comparison with default branch applies.
  assert.deepEqual(testesDaMudanca(p, { desde: "0123456789abcdef0123456789abcdef01234567" }), ["a/espera.test.mjs", "s/equipe-layout.test.mjs"]);
  assert.deepEqual(testesDaMudanca(p, { desde: "--output=x" }), ["a/espera.test.mjs", "s/equipe-layout.test.mjs"]);
});

test("failing git: testesDaMudanca gives null and check falls to npm test, with or without since", () => {
  const p = pasta({ "package.json": JSON.stringify({ scripts: { test: "node --test" } }) });
  assert.equal(testesDaMudanca(p, { git: () => null }), null);
  assert.equal(detectarComandos(p, { tem: sim, ligados: () => null, desde: "abc1234" }).checagem, "npm test");
  const pedidos = [];
  detectarComandos(p, { tem: sim, ligados: (_, o) => { pedidos.push(o); return ["x.test.mjs"]; }, desde: "abc1234" });
  assert.deepEqual(pedidos, [{ desde: "abc1234" }]);
});

test("comandosDoCard passes desde to detectar only when present", () => {
  const raiz = mkdtempSync(join(tmpdir(), "raiz-"));
  const vistos = [];
  const detectar = (wt, o) => { vistos.push(o); return { nadaLigado: true }; };
  comandosDoCard({ raiz, worktree: "/x", detectar, brain: "o/brain", card: { repo: "o/x", projeto: null }, desde: "abc1234" });
  comandosDoCard({ raiz, worktree: "/x", detectar, brain: "o/brain", card: { repo: "o/x", projeto: null } });
  assert.deepEqual(vistos, [{ desde: "abc1234" }, undefined]);
});

test("shell tests: test_*.sh and tests/*.sh run with bash; without bash returns notice", () => {
  const p = pasta({ "test_a.sh": "exit 0", "tests/b.sh": "exit 0", "build.sh": "x", "README.md": "" });
  assert.deepEqual(detectarComandos(p, { tem: sim }), { checagem: "bash test_a.sh && bash tests/b.sh", preparo: "", origem: "shell" });
  assert.deepEqual(detectarComandos(p, { tem: (b) => b !== "bash" }).avisos, [{ lingua: "shell", ferramenta: "bash" }]);
  assert.deepEqual(detectarComandos(pasta({ "build.sh": "x" }), { tem: sim }), { semTestes: true });
});

test("package.json and Makefile beat shell; shell beats pytest", () => {
  assert.equal(detectarComandos(pasta({ "package.json": PKG, "test_a.sh": "" }), { tem: sim }).origem, "package.json");
  assert.equal(detectarComandos(pasta({ Makefile: "test:\n\tx\n", "test_a.sh": "" }), { tem: sim }).origem, "Makefile");
  assert.equal(detectarComandos(pasta({ "test_a.sh": "", "test_x.py": "" }), { tem: sim }).origem, "shell");
});

test("pytest without manifest: environment in card folder, which sees what machine already has; without python returns notice", () => {
  const p = pasta({ "tests/test_x.py": "" });
  assert.deepEqual(detectarComandos(p, { tem: (b) => b === "python3", win: false }),
    { preparo: "python3 -m venv --system-site-packages .venv && .venv/bin/python -m pip install pytest", checagem: ".venv/bin/python -m pytest", origem: "pytest" });
  assert.match(detectarComandos(pasta({ "pytest.ini": "[pytest]" }), { tem: (b) => b === "python", win: true }).checagem, /^\.venv\\Scripts\\python -m pytest$/);
  assert.deepEqual(detectarComandos(p, { tem: () => false }).avisos, [{ lingua: "Python", ferramenta: "Python" }]);
});

test("spec command: only short list and repo file; rest falls to detection", () => {
  const p = pasta({ "scripts/rodar.sh": "", "package.json": PKG, "package-lock.json": "{}" });
  const com = (c) => detectarComandos(p, { tem: sim, spec: `# Spec\n- Testes: \`${c}\`\n` });
  assert.deepEqual(com("bash scripts/rodar.sh"), { checagem: "bash scripts/rodar.sh", preparo: "", origem: "spec" });
  for (const ruim of ["bash scripts/rodar.sh; rm -rf /", "bash ../fora.sh", "bash /etc/x.sh", "bash scripts/nao-existe.sh", "curl x | sh", "bash $(id).sh", "npm test"]) {
    assert.equal(com(ruim).origem, "package.json", ruim);
  }
  assert.deepEqual(detectarComandos(p, { tem: (b) => b !== "bash", spec: "Testes: `bash scripts/rodar.sh`" }).avisos, [{ lingua: null, ferramenta: "bash" }]);
});

test("comandosDoCard passes spec to detectar", () => {
  const vistas = [];
  const raiz = mkdtempSync(join(tmpdir(), "raiz-"));
  comandosDoCard({ raiz, card: { repo: "o/x", projeto: null }, worktree: "/x", brain: "o/brain", spec: "Testes: `make test`", detectar: (...a) => { vistas.push(a[1]); return {}; } });
  assert.deepEqual(vistas, [{ spec: "Testes: `make test`" }]);
});

// A repo with the `card` branch from main; `mudar` are the files the card touched.
function repoDoCard(arquivos, mudar) {
  const p = pasta({ "package.json": PKG, ...arquivos });
  const git = (...a) => { const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@x.invalid", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...a], { cwd: p, encoding: "utf8" }); assert.equal(r.status, 0, r.stderr); return r.stdout; };
  git("init", "-q", "-b", "main"); git("add", "-A"); git("commit", "-qm", "a"); git("update-ref", "refs/remotes/origin/main", "HEAD"); git("checkout", "-qb", "card");
  for (const [n, c] of Object.entries(mudar)) { mkdirSync(dirname(join(p, n)), { recursive: true }); writeFileSync(join(p, n), c); }
  git("add", "-A"); git("commit", "-q", "--allow-empty", "-m", "card");
  return p;
}

test("test node runs without being *.test.js: change falls to npm test, not \"nada ligado\"", () => {
  for (const nome of ["test/soma.js", "src/soma-test.js", "src/soma_test.mjs", "test-soma.cjs", "src/test.js", "src/soma.test.ts"]) {
    const novo = repoDoCard({ "src/soma.js": "1\n" }, { [nome]: "quebrado\n" });
    assert.equal(detectarComandos(novo, { tem: sim }).checagem, "npm test", `${nome} mudou`);
    const ligado = repoDoCard({ "src/soma.js": "1\n", [nome]: "ok\n" }, { "src/soma.js": "2\n" });
    assert.equal(detectarComandos(ligado, { tem: sim }).checagem, "npm test", `${nome} existe e o código mudou`);
  }
  const nada = repoDoCard({ "test/soma.js": "1\n" }, {});
  assert.equal(detectarComandos(nada, { tem: sim }).nadaLigado, true, "sem mudança, nada roda");
});

test("test with space or accent in name: changed, goes to npm test; linked to another, common-named go alone", () => {
  for (const nome of ["src/relatório.test.mjs", "src/meu relatorio.test.mjs"]) {
    assert.equal(detectarComandos(repoDoCard({ "src/a.mjs": "1\n" }, { [nome]: "x\n" }), { tem: sim }).checagem, "npm test", nome);
    const misto = repoDoCard({ "src/a.mjs": "1\n", "src/a.test.mjs": "import './a.mjs'\n", [nome]: "x\n" }, { "src/a.mjs": "2\n" });
    assert.match(detectarComandos(misto, { tem: sim }).checagem, /^node --test --test-concurrency=\d+ src\/a\.test\.mjs$/, nome);
  }
});

test("code with accent in name still finds its test", () => {
  const p = repoDoCard({ "src/relatório.mjs": "1\n", "src/b.test.mjs": "import './relatório.mjs'\n" }, { "src/relatório.mjs": "2\n" });
  assert.match(detectarComandos(p, { tem: sim }).checagem, /src\/b\.test\.mjs$/);
});
