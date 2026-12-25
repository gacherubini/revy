// Claude Code's Chromium on the VPS :99 screen, with CDP on loopback. systemd keeps it up;
// each conversation's Playwright MCP only connects (--cdp-endpoint), so the page survives between messages.
import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { pathToFileURL } from "node:url";
import { lerCliente, pastaNavegadorClaudeCode } from "../comum/cliente.mjs";

export function argumentosChromium({ home = homedir(), porta = 9222, cliente = lerCliente() } = {}) {
  return [
    "--no-sandbox", // the VPS AppArmor blocks unprivileged userns (Playwright also passes this)
    "--remote-debugging-address=127.0.0.1",
    `--remote-debugging-port=${porta}`,
    `--user-data-dir=${pastaNavegadorClaudeCode(cliente, home)}`,
    "--no-first-run", "--no-default-browser-check",
    "--window-position=0,0", "--window-size=1440,900", "--start-maximized",
    "about:blank",
  ];
}

async function principal() {
  const { chromium } = await import("playwright-core");
  const { portaCdpVps } = await import("../claude-code/navegadores.mjs");
  const filho = spawn(chromium.executablePath(), argumentosChromium({ porta: portaCdpVps(process.env) }), {
    stdio: "inherit", env: { ...process.env, DISPLAY: process.env.DISPLAY || ":99" },
  });
  for (const sinal of ["SIGTERM", "SIGINT"]) process.on(sinal, () => filho.kill(sinal));
  filho.on("error", (e) => { console.error(`navegador-vps: ${e.message}`); process.exit(1); });
  filho.on("exit", (codigo, sinal) => process.exit(codigo ?? (sinal ? 1 : 0)));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) principal();
