import { test } from "node:test";
import assert from "node:assert/strict";
import { conferirRequisitos } from "./install-requirements.mjs";

const AVISO_LOGIN = "confira que o Docker abre no login; senão o banco não volta depois de reiniciar o computador";

function base(extra = {}) {
  const chamadas = [];
  const executar = (cmd, args, opcoes) => {
    chamadas.push({ cmd, args, opcoes });
    if (cmd === "loginctl") return { status: 0, stdout: "Linger=yes\n" };
    return { status: 0, stdout: "ok" };
  };
  return { chamadas, opcoes: { plataforma: "linux", versaoNode: "24.16.0", executar, ambiente: { PATH: "/usr/bin:/opt/claude", USER: "ana" }, existe: () => true, node: "/usr/bin/node", ...extra } };
}

test("all present: no missing, only Docker login notice", () => {
  const { opcoes } = base();
  assert.deepEqual(conferirRequisitos(opcoes), { faltas: [], avisos: [AVISO_LOGIN] });
});

test("Node 24.14.1 and Node 25 missing; 24.16.0 and 24.22.2 work", () => {
  for (const [v, falta] of [["24.14.1", true], ["25.0.0", true], ["24.16.0", false], ["24.22.2", false]]) {
    const { opcoes } = base({ versaoNode: v });
    const f = conferirRequisitos(opcoes).faltas.find((x) => x.item === "node");
    assert.equal(Boolean(f), falta, v);
    if (f) assert.equal(f.como, "Node 24 (>= 24.16): instale pelo nodejs.org ou pelo nvm (o motor tem .nvmrc)");
  }
});

test("without npm beside Node and without git: both missing", () => {
  const { opcoes } = base({
    existe: (p) => !String(p).includes("npm-cli.js"),
    executar: (cmd) => (cmd === "git" ? { status: 1 } : { status: 0, stdout: "Linger=yes" }),
  });
  const faltas = conferirRequisitos(opcoes).faltas;
  assert.deepEqual(faltas.find((f) => f.item === "npm").como, "o npm que vem com o Node: reinstale o Node pelo nodejs.org");
  assert.deepEqual(faltas.find((f) => f.item === "git").como, "Git: git-scm.com");
});

test("Windows without Git Bash and Docker stopped: both missing, with how", () => {
  const chamadas = [];
  const { opcoes } = base({
    plataforma: "win32",
    ambiente: { Path: "C:\\Users\\ana\\bin", ProgramFiles: "C:\\Program Files" },
    node: "C:\\nodejs\\node.exe",
    existe: (p) => String(p).includes("npm-cli.js") || /claude\.cmd$/.test(String(p)),
    executar: (cmd) => { chamadas.push(cmd); return cmd === "docker" ? { status: 1 } : { status: 0, stdout: "ok" }; },
  });
  const r = conferirRequisitos(opcoes);
  const por = Object.fromEntries(r.faltas.map((f) => [f.item, f.como]));
  assert.equal(por["git-bash"], "Git Bash: vem no Git for Windows (git-scm.com)");
  assert.equal(por.docker, "Docker rodando: Docker Desktop no Windows e no macOS, Docker Engine no Linux");
  assert.equal(r.faltas.length, 2);
  assert.ok(!chamadas.includes("loginctl"));
});

test("Windows: claude.cmd in PATH with ';' avoids notice", () => {
  const { opcoes } = base({
    plataforma: "win32",
    ambiente: { Path: "C:\\a;C:\\Users\\ana\\npm", ProgramFiles: "C:\\Program Files" },
    node: "C:\\nodejs\\node.exe",
    existe: (p) => String(p) === "C:\\Users\\ana\\npm\\claude.cmd" || String(p).includes("npm-cli.js") || String(p).endsWith("bash.exe"),
  });
  assert.deepEqual(conferirRequisitos(opcoes).avisos, [AVISO_LOGIN]);
});

test("Linux without linger: missing with command; macOS does not ask linger", () => {
  const sem = base({ executar: (cmd) => (cmd === "loginctl" ? { status: 0, stdout: "Linger=no\n" } : { status: 0, stdout: "ok" }) });
  const f = conferirRequisitos(sem.opcoes).faltas;
  assert.deepEqual(f, [{ item: "linger", como: "rode loginctl enable-linger $USER (pode pedir sua senha)" }]);

  const mac = base({ plataforma: "darwin" });
  conferirRequisitos(mac.opcoes);
  assert.ok(!mac.chamadas.some((c) => c.cmd === "loginctl"));
});

test("without claude in PATH: notice, not missing", () => {
  const { opcoes } = base({ existe: (p) => !/claude/.test(String(p)) });
  const r = conferirRequisitos(opcoes);
  assert.deepEqual(r.faltas, []);
  assert.deepEqual(r.avisos, ["sem o Claude Code (claude), o Claude no Chat do painel não aparece", AVISO_LOGIN]);
});

test("every real call takes timeout", () => {
  const { opcoes, chamadas } = base();
  conferirRequisitos(opcoes);
  assert.ok(chamadas.length >= 3);
  for (const c of chamadas) assert.ok(c.opcoes.timeout > 0, c.cmd);
});
