import { test } from "node:test";
import assert from "node:assert/strict";
import { lerFree, somarChecagem, somarClaude, somarNavegador, lerEscopos, lerTmp, pico, montarAmostra } from "./measure-memory.mjs";

// `ps -eo pid=,ppid=,rss=,args=`: here nobody is the parent of anybody.
const semPais = (texto) => texto.split("\n").map((l, i) => (l.trim() ? `${100 + i} 1 ${l.trim()}` : l)).join("\n");

const FREE = `               total        used        free      shared  buff/cache   available
Mem:            7751        2100        3000          50        2650        5120
Swap:           2047           0        2047
`;

const DF = `Filesystem     1M-blocks  Used Available Use% Mounted on
tmpfs               3875   120      3755   4% /tmp
`;

const PS = semPais(`1024000 /home/brain/.local/bin/claude --print --output-format stream-json
 512000 claude --resume abc
 900000 systemd-run --user --scope -p MemoryMax=2G /home/brain/.local/bin/claude --print
  80000 node server.mjs
`);

const PS_FINO = semPais(`100000 claude
200000 /home/gustavo/.local/bin/claude -p oi
300000 node /x/node_modules/@anthropic-ai/claude-code/cli.js -p
 50000 node --test ops/claude-code/execution.test.mjs
 60000 node /home/gustavo/motor/site/server/server.mjs
 70000 tail /var/log/claude/x
`);

const PS_NAV = semPais(`700000 /usr/lib/chromium/chromium --headless --remote-debugging-port=9222
300000 /usr/lib/chromium/chromium --type=renderer
1024000 /home/brain/.local/bin/claude --print
`);

test("lerFree reads total, available and used swap", () => {
  assert.deepEqual(lerFree(FREE), { totalMb: 7751, disponivelMb: 5120, swapUsadoMb: 0 });
});

test("somarClaude counts only claude ones and ignores systemd-run, choom and env", () => {
  assert.deepEqual(somarClaude(PS), { processos: 2, rssMb: 1500 });
  const extra = PS + "900 1 100 choom -n 500 -- /home/x/claude\n901 1 100 env FOO=1 claude --print\n";
  assert.deepEqual(somarClaude(extra), { processos: 2, rssMb: 1500 });
});

test("somarNavegador counts chrome and chromium by first token", () => {
  assert.deepEqual(somarNavegador(PS_NAV), { processos: 2, rssMb: Math.round(1000000 / 1024) });
  assert.deepEqual(somarNavegador(PS), { processos: 0, rssMb: 0 });
});

test("lerTmp reads used from df -m /tmp", () => {
  assert.deepEqual(lerTmp(DF), { usadoMb: 120 });
});

test("peak: lowest available and highest of other fields", () => {
  const a = (disponivelMb, swapUsadoMb, claude, proc, nav, tmp) => ({ disponivelMb, swapUsadoMb, claudeMb: claude, processos: proc, navegadorMb: nav, tmpMb: tmp });
  assert.deepEqual(
    pico([a(5000, 0, 1000, 2, 0, 100), a(3000, 50, 2500, 4, 700, 300), a(4000, 10, 1800, 3, 200, 200)]),
    { menorDisponivelMb: 3000, maiorSwapMb: 50, maiorClaudeMb: 2500, maxProcessos: 4, maiorNavegadorMb: 700, maiorTmpMb: 300, maiorChecagemMb: 0, maxProcessosDaChecagem: 0, picoDoEscopoClaudeMb: null, picoDoEscopoDaChecagemMb: null },
  );
});

test("somarClaude: only claude binary or node with claude-code/cli.js", () => {
  assert.deepEqual(somarClaude(PS_FINO), { processos: 3, rssMb: Math.round(600000 / 1024) });
});

test("lerFree and lerTmp return null with garbage", () => {
  assert.equal(lerFree("free: command not found"), null);
  assert.equal(lerFree(""), null);
  assert.equal(lerTmp(""), null);
  assert.equal(lerTmp("df: erro\nlixo"), null);
});

test("montarAmostra discards failure, timeout and unreadable output; peak ignores discarded", () => {
  const ok = (stdout) => ({ status: 0, stdout, stderr: "" });
  const boa = montarAmostra(ok(FREE), ok(PS), ok(DF));
  assert.equal(boa.disponivelMb, 5120);
  assert.equal(montarAmostra({ status: 1, stdout: "", stderr: "x" }, ok(PS), ok(DF)), null);
  assert.equal(montarAmostra(ok(FREE), { status: null, stdout: "", stderr: "", timeout: true }, ok(DF)), null);
  assert.equal(montarAmostra(ok(FREE), ok(PS), ok("lixo")), null);
  const amostras = [boa, montarAmostra(ok("lixo"), ok(PS), ok(DF))].filter(Boolean);
  assert.equal(pico(amostras).menorDisponivelMb, 5120);
});

const PS_CHECAGEM = `10 1 90000 node /home/x/motor/site/server/server.mjs
20 10 300000 /home/x/.local/bin/claude --print --append-system-prompt rode npm test antes
21 20 3000 /bin/bash -c npm test
22 21 60000 npm test
23 22 50000 node --test ops/a.test.mjs
24 23 200000 /usr/bin/node ops/a.test.mjs
25 24 40000 node servidor-do-teste.mjs
26 24 500000 /usr/lib/chromium/chromium --headless
27 24 7000 /tmp/x/claude --print
30 10 2000 systemd-run --user --scope -p MemoryMax=2500M /bin/sh -c pytest -q
31 1 80000 /home/x/.venv/bin/python -m pytest -q
40 20 70000 node /x/node_modules/@playwright/mcp/cli.js --cdp-endpoint http://127.0.0.1:9222
41 1 5000 tail -f npm-test.log
`;

test("somarChecagem adds the tests and what they opened, without claude, browser or wrappers", () => {
  assert.deepEqual(somarChecagem(PS_CHECAGEM), { processos: 6, rssMb: Math.round((3000 + 60000 + 50000 + 200000 + 40000 + 80000) / 1024) });
  assert.deepEqual(somarChecagem(PS_NAV), { processos: 0, rssMb: 0 });
  assert.deepEqual(somarChecagem("lixo\n1 1 10 node --test\n5 6 10 node --test\n6 5 10 x\n"), { processos: 3, rssMb: 0 }, "pai e filho em roda não prendem a conta");
});

const SHOW = `Id=brain-claude-aaa.scope
ControlGroup=/user.slice/user@1000.service/app.slice/brain-claude-aaa.scope

ControlGroup=/user.slice/brain-claude-checagem-bbb.scope
Id=brain-claude-checagem-bbb.scope

Id=brain-claude-morto.scope
ControlGroup=

Id=brain-painel.service
ControlGroup=/user.slice/brain-painel.service
`;
test("lerEscopos reads each scope's own peak, claude apart from the check", async () => {
  const lidos = [];
  const ler = async (p) => { lidos.push(p); return { "/sys/fs/cgroup/user.slice/user@1000.service/app.slice/brain-claude-aaa.scope/memory.peak": `${273 * 1048576}\n`, "/sys/fs/cgroup/user.slice/brain-claude-checagem-bbb.scope/memory.peak": `${900 * 1048576}\n` }[p] ?? null; };
  assert.deepEqual(await lerEscopos(SHOW, ler), { escopoClaudeMb: 273, escopoDaChecagemMb: 900 });
  assert.equal(lidos.length, 2);
  // An old kernel (without memory.peak) or no scope: null, which is not zero.
  assert.deepEqual(await lerEscopos(SHOW, async () => null), { escopoClaudeMb: null, escopoDaChecagemMb: null });
  assert.deepEqual(await lerEscopos("", ler), { escopoClaudeMb: null, escopoDaChecagemMb: null });
});

test("sample carries tests and scopes to the peak; without systemd the sample still counts", () => {
  const ok = (stdout) => ({ status: 0, stdout, stderr: "" });
  const com = montarAmostra(ok(FREE), ok(PS_CHECAGEM), ok(DF), { escopoClaudeMb: 273, escopoDaChecagemMb: null });
  const sem = montarAmostra(ok(FREE), ok(PS), ok(DF));
  assert.equal(com.checagemMb, 423);
  const p = pico([com, sem]);
  assert.deepEqual([p.maiorChecagemMb, p.maxProcessosDaChecagem, p.picoDoEscopoClaudeMb, p.picoDoEscopoDaChecagemMb], [423, 6, 273, null]);
});
