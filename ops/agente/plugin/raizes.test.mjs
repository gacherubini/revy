// The plugin runs inside the gateway and imports engine code. With workspace in another folder (without ops/),
// it must find consumption, context, steps and approval modules in the engine; if not found, the
// ceilings and approval guard vanish without visible error (only a line in gateway log).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { raizDoMotor } from "../../comum/raizes.mjs";

const PLUGIN = pathToFileURL(join(raizDoMotor(), "ops", "agente", "plugin", "index.js")).href;

test("plugin loads engine consumption, context and steps with workspace without ops/", (t) => {
  const ws = mkdtempSync(join(tmpdir(), "plugin-ws-"));
  t.after(() => rmSync(ws, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
  // Registers with a fake api and waits for the plugin import() to resolve or fail.
  const script = `
    const erros = [];
    const api = { on() {}, logger: { error: (m) => erros.push(m), warn() {} } };
    const { default: plugin } = await import(${JSON.stringify(PLUGIN)});
    plugin.register(api);
    await new Promise((r) => setTimeout(r, 3000));
    console.log(JSON.stringify(erros));
    process.exit(0);`;
  const env = { ...process.env, BRAIN_MOTOR: raizDoMotor(), BRAIN_WORKSPACE: ws, OPENCLAW_STATE_DIR: ws };
  delete env.BRAIN_RAIZ;
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", script], { env, encoding: "utf8", timeout: 30000 });
  assert.equal(r.status, 0, r.stderr);
  const erros = JSON.parse(r.stdout.trim().split("\n").pop());
  assert.deepEqual(erros.filter((e) => /não carregou/.test(e)), []);
});
