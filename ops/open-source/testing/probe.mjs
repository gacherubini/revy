// Asks the installed `claude` which tools it has in a round of the open source agent, and stops it before any turn of the model:
// an empty config folder (no login) and no key. Exits with 0 only if the list is exactly the tools of the round.
// Usage: node ops/open-source/testing/probe.mjs [path of the claude]
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ambienteRestrito } from "../../claude-code/environment.mjs";
import { argumentosRestritos } from "../../claude-code/execution.mjs";
import { configuracaoRestrita } from "../../claude-code/permissions.mjs";
import { lideraGrupo, matarArvore } from "../../common/tree.mjs";
import { aCadaLinha } from "../../common/lines.mjs";
import { mcpConfig } from "../mcp.mjs";
import { toolNames } from "../tools.mjs";

const folder = mkdtempSync(join(tmpdir(), "open-source-probe-")), config = join(folder, "config"), cwd = join(folder, "round"), tools = toolNames();
mkdirSync(join(cwd, "tmp"), { recursive: true }); mkdirSync(config);
const args = argumentosRestritos({ sessao: randomUUID(), tools, settings: configuracaoRestrita(tools), mcpConfig: { mcpServers: mcpConfig({ round: 1, token: "probe", port: 9 }) } });
const child = spawn(process.argv[2] ?? "claude", args, { cwd, env: ambienteRestrito(process.env, { pasta: cwd, configDir: config }), stdio: ["pipe", "pipe", "ignore"], detached: lideraGrupo() });
const clock = setTimeout(() => matarArvore(child), 60_000);
let init = null;
child.on("error", (e) => { console.error(e.message); });
child.stdin.on("error", () => {});
aCadaLinha(child.stdout, (line) => { let m; try { m = JSON.parse(line); } catch { return; } if (m.type === "system" && m.subtype === "init" && !init) { init = m; matarArvore(child); } });
child.stdin.end("hi");
child.on("close", () => {
  clearTimeout(clock); rmSync(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  const same = JSON.stringify([...(init?.tools ?? [])].sort()) === JSON.stringify([...tools].sort());
  console.log(JSON.stringify({ same, tools: init?.tools ?? null, mcp: init?.mcp_servers, permissionMode: init?.permissionMode, memory: init?.memory_paths, skills: init?.skills }, null, 1));
  process.exit(same ? 0 : 1);
});
