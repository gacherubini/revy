import { test } from "node:test";
import assert from "node:assert/strict";
import { lerFree, somarClaude, somarNavegador, lerTmp, pico, montarAmostra } from "./measure-memory.mjs";

const FREE = `               total        used        free      shared  buff/cache   available
Mem:            7751        2100        3000          50        2650        5120
Swap:           2047           0        2047
`;

const DF = `Filesystem     1M-blocks  Used Available Use% Mounted on
tmpfs               3875   120      3755   4% /tmp
`;

const PS = `1024000 /home/brain/.local/bin/claude --print --output-format stream-json
 512000 claude --resume abc
 900000 systemd-run --user --scope -p MemoryMax=2G /home/brain/.local/bin/claude --print
  80000 node server.mjs
`;

const PS_FINO = `100000 claude
200000 /home/gustavo/.local/bin/claude -p oi
300000 node /x/node_modules/@anthropic-ai/claude-code/cli.js -p
 50000 node --test ops/claude-code/execution.test.mjs
 60000 node /home/gustavo/motor/site/server/server.mjs
 70000 tail /var/log/claude/x
`;

const PS_NAV = `700000 /usr/lib/chromium/chromium --headless --remote-debugging-port=9222
300000 /usr/lib/chromium/chromium --type=renderer
1024000 /home/brain/.local/bin/claude --print
`;

test("lerFree reads total, available and used swap", () => {
  assert.deepEqual(lerFree(FREE), { totalMb: 7751, disponivelMb: 5120, swapUsadoMb: 0 });
});

test("somarClaude counts only claude ones and ignores systemd-run, choom and env", () => {
  assert.deepEqual(somarClaude(PS), { processos: 2, rssMb: 1500 });
  const extra = PS + "100 choom -n 500 -- /home/x/claude\n100 env FOO=1 claude --print\n";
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
    { menorDisponivelMb: 3000, maiorSwapMb: 50, maiorClaudeMb: 2500, maxProcessos: 4, maiorNavegadorMb: 700, maiorTmpMb: 300 },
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
