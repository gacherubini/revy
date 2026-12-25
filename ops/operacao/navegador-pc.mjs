#!/usr/bin/env node
// Connects the PC's Chrome to the VPS Claude Code: starts Playwright MCP in --extension mode
// (drives the real Chrome through the "Playwright MCP Bridge" extension) on 127.0.0.1:<port>
// and opens `ssh -R` so the VPS loopback port reaches it.
//
// Usage: npm run navegador:pc   (reads PLAYWRIGHT_MCP_EXTENSION_TOKEN from the PC's .env)
import { spawn } from "node:child_process";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { argsDaTrava, portaDoPc } from "../claude-code/navegadores.mjs";
import { raizDoMotor } from "../comum/raizes.mjs";
import { lerCliente } from "../comum/cliente.mjs";

const MOTOR = raizDoMotor();

export function comandos({ env = process.env, node = process.execPath, motor = MOTOR, cliente = lerCliente() } = {}) {
  const porta = portaDoPc(env);
  return {
    mcp: [node, [join(motor, "node_modules", "@playwright", "mcp", "cli.js"), "--extension", "--port", String(porta), "--host", "127.0.0.1", ...argsDaTrava(env, motor)]],
    tunel: ["ssh", ["-N", "-o", "ExitOnForwardFailure=yes", "-o", "ServerAliveInterval=30", "-R", `${porta}:127.0.0.1:${porta}`, env.NAVEGADOR_PC_SSH ?? cliente.usuarioSsh]],
  };
}

const SEM_TOKEN = `falta PLAYWRIGHT_MCP_EXTENSION_TOKEN no ambiente.
Como pegar: instale a extensão "Playwright MCP Bridge" no Chrome, copie o token que ela mostra
e ponha no .env deste PC: PLAYWRIGHT_MCP_EXTENSION_TOKEN=...`;

const AVISO = `ATENCAO: a porta loopback da VPS agora chega no Chrome deste PC. Qualquer processo da VPS
(inclusive o Bash de outra conversa do Claude Code) alcança este Chrome enquanto o túnel estiver aberto.
Ctrl+C fecha.`;

// Starts both children and coordinates notice and exit code. Everything touching the world comes in by
// parameter (spawnFn, proc, erro, sair) so it can be tested without opening a real tunnel.
// "Tunnel up" signal: ssh already has ExitOnForwardFailure=yes, so if -R fails it
// dies on its own. Hence, ssh still alive `esperaMs` after spawn counts as an open tunnel.
export function iniciar({ mcp, tunel, spawnFn = spawn, proc = process, aviso = AVISO, esperaMs = 2000, erro = console.error, sair = process.exit }) {
  const filhos = [spawnFn(mcp[0], mcp[1], { stdio: "inherit" }), spawnFn(tunel[0], tunel[1], { stdio: "inherit" })];
  let codigo = null;
  let interrompido = false;
  const encerrar = (c) => {
    if (codigo === null) codigo = c;
    for (const f of filhos) if (f.exitCode === null && !f.killed) f.kill();
  };
  // After Ctrl+C/SIGTERM the children die with code != 0 (or signal): that is expected, exits 0.
  const interromper = () => { interrompido = true; encerrar(0); };
  filhos.forEach((f, i) => {
    f.on("error", (err) => { erro(`${i ? "ssh" : "playwright-mcp"}: ${err.message}`); encerrar(1); });
    f.on("exit", (c, sinal) => encerrar(c ?? (sinal ? 1 : 0)));
  });
  filhos[1].on("spawn", () => {
    const t = setTimeout(() => { if (filhos[1].exitCode === null && !filhos[1].killed && !interrompido) erro(aviso); }, esperaMs);
    t.unref?.();
  });
  proc.on("SIGINT", interromper);
  proc.on("SIGTERM", interromper);
  let aguardando = filhos.length;
  filhos.forEach((f) => f.on("close", () => { if (--aguardando === 0) sair(interrompido ? 0 : (codigo ?? 0)); }));
  return filhos;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (!process.env.PLAYWRIGHT_MCP_EXTENSION_TOKEN) {
    console.error(SEM_TOKEN);
    process.exit(1);
  }
  const { mcp, tunel } = comandos();
  iniciar({ mcp, tunel });
}
