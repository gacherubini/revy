// What the Linux update rehearsal accepts as "came back". The rehearsal itself only runs on GitHub (.github/workflows/linux-update-test.yml).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { raizDoMotor } from "../common/roots.mjs";
import { FORWARDER, SERVICES, addressProblems, answerInTerminal, engineFiles, parseShow, processProblems, serviceProblems } from "./linux-update.mjs";
import { CONJUNTO_LOCAL, unitDoServico } from "./service.mjs";

const { computer } = SERVICES, motor = raizDoMotor();
const up = (extra) => ({ LoadState: "loaded", ActiveState: "active", SubState: "running", MainPID: "10", NRestarts: "0", ...extra });
const healthy = (extra) => ({ "gateway.service": up(), "painel.service": up(), "timer.timer": up(), "timer-lento.timer": up(), "vigia.timer": up(), "whatsapp-pessoal.service": up({ ActiveState: "inactive" }), ...extra });

test("a service that did not return, keeps falling or lost its schedule is a problem", () => {
  assert.deepEqual(serviceProblems(computer, healthy(), healthy()), []);
  const bad = (extra) => serviceProblems(computer, healthy(), healthy(extra));
  assert.deepEqual(bad({ "painel.service": up({ ActiveState: "activating", SubState: "auto-restart" }) }), ["painel: not running (activating/auto-restart)"]);
  assert.deepEqual(bad({ "gateway.service": up({ MainPID: "11", NRestarts: "1" }) }), ["gateway: keeps restarting"]);
  assert.deepEqual(bad({ "vigia.timer": up({ ActiveState: "inactive" }) }), ["vigia: its schedule is off (inactive)"]);
  assert.deepEqual(bad({ "whatsapp-pessoal.service": up({ ActiveState: "failed" }) }), ["whatsapp-pessoal: loaded/failed"]);
  assert.equal(serviceProblems(computer, {}, {}).length, 6);
});

test("the address counts on disk and in what systemd loaded", () => {
  const names = [...computer.always, ...computer.timers, ...computer.onDemand], address = "ops/operations/service.mjs";
  assert.deepEqual([...names].sort(), [...CONJUNTO_LOCAL].sort());
  const units = Object.fromEntries(names.map((n) => {
    const file = unitDoServico(n, { motor: "/m", workspace: "/w", node: "/n" }).service;
    return [`${n}.service`, { file, ExecStart: `{ path=/n ; argv[]=${/^ExecStart=(.*)$/m.exec(file)[1]} ; ignore_errors=no }` }];
  }));
  assert.deepEqual(addressProblems(computer, units, address), []);
  units["painel.service"].ExecStart = units["painel.service"].ExecStart.replace(address, "ops/operacao/servico.mjs");
  assert.deepEqual(addressProblems(computer, units, address), [`painel: its loaded unit does not point to ${address}`]);
});

test("a process may only run files of the new version; the forwarder, until the first restart", () => {
  const line = (f) => `/usr/bin/node\0--env-file=.env\0/m/${f}\0rodar\0painel\0`;
  assert.deepEqual(engineFiles("/m", `${line("site/server/server.mjs")}/m/runtime/node_modules/x.mjs`), ["site/server/server.mjs"]);
  const tracked = new Set(["site/server/server.mjs", "ops/operacao/servico.mjs"]);
  const old = "ops/operacao/servico.mjs", check = (f, name, forwarder) => processProblems({ [`${name}.service`]: { processes: [line(f)] } }, { engine: "/m", tracked, forwarder });
  assert.deepEqual(check("site/server/server.mjs", "painel", []), []);
  assert.deepEqual(check("site/servidor/server.mjs", "painel", FORWARDER.computer), ["painel.service: still runs site/servidor/server.mjs"]);
  assert.deepEqual(check(old, "painel", FORWARDER.computer), []);
  // The automatic deploy restarts everything that stays up, except the virtual screen.
  assert.deepEqual(check(old, "xvfb", FORWARDER.server), []);
  assert.deepEqual(check(old, "painel", FORWARDER.server), [`painel.service: still runs ${old}`]);
  assert.deepEqual(check(old, "xvfb", []), [`xvfb.service: still runs ${old}`]);
});

test("reads systemctl show, and refuses to run outside GitHub", () => {
  assert.deepEqual(parseShow("ActiveState=active\nExecStart={ argv[]=node --env-file=.env x }\n"), { ActiveState: "active", ExecStart: "{ argv[]=node --env-file=.env x }" });
  const env = { ...process.env, GITHUB_ACTIONS: "" };
  const r = spawnSync(process.execPath, [join(motor, "ops/operations/linux-update.mjs"), "computer"], { encoding: "utf8", env });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /only on a disposable GitHub Actions Linux/);
});

test("answers the two password questions in a terminal", { skip: process.platform !== "linux" }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "linux-update-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "ask.mjs");
  writeFileSync(file, `import { lerEscondido } from ${JSON.stringify(pathToFileURL(join(motor, "ops/common/terminal.mjs")).href)};
const a = await lerEscondido("Senha nova (mínimo 10): "), b = await lerEscondido("De novo: ");
console.log(a === b && a === "abc123" ? "equal" : "different");\n`);
  const shown = await answerInTerminal(`"${process.execPath}" "${file}"`, "abc123");
  assert.match(shown, /equal/);
  assert.doesNotMatch(shown, /abc123/);
});
