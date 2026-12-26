// A container service is a process group: service.mjs → bash → gateway → MCP servers. The supervisor
// (desktop/local/supervisor.mjs) starts the next as soon as it receives "exit"; here that notice only goes out when the whole group
// exited. Notifying on the death of the first would make the new gateway find the port still taken by the old one.
import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";

const PASSO_MS = 100;
export const PRAZO_PARA_SAIR_MS = 10_000;

// Signal 0 only asks whether there is someone in the group.
function sinalizar(pid, sinal) {
  try { process.kill(-pid, sinal); return true; } catch { return false; }
}

async function esvaziar(pid, prazoMs) {
  const fim = Date.now() + prazoMs;
  while (sinalizar(pid, 0)) {
    if (Date.now() >= fim) sinalizar(pid, "SIGKILL");
    await new Promise((ok) => setTimeout(ok, PASSO_MS));
  }
}

// Opens `cmd` as a group leader. Returns { pid, exitCode } with the "exit"(code) event; -1 is "did not open" or "killed by signal".
export function abrirGrupo(cmd, args, opcoes = {}) {
  const filho = spawn(cmd, args, { stdio: "ignore", ...opcoes, detached: true });
  const grupo = Object.assign(new EventEmitter(), { pid: filho.pid, exitCode: null, prazoMs: PRAZO_PARA_SAIR_MS });
  const sair = (codigo) => {
    if (grupo.exitCode !== null) return;
    grupo.exitCode = codigo ?? -1;
    grupo.emit("exit", grupo.exitCode);
  };
  filho.once("error", () => sair(-1));
  filho.once("exit", async (codigo) => {
    sinalizar(filho.pid, "SIGTERM"); // what was left of a leader that fell on its own
    await esvaziar(filho.pid, grupo.prazoMs);
    sair(codigo);
  });
  return grupo;
}

// Asks to exit and, past the deadline, kills. Resolves with the group empty.
export function matarGrupo(grupo, { prazoMs = PRAZO_PARA_SAIR_MS } = {}) {
  if (grupo.exitCode !== null) return Promise.resolve();
  return new Promise((ok) => {
    grupo.prazoMs = prazoMs;
    const relogio = setTimeout(() => sinalizar(grupo.pid, "SIGKILL"), prazoMs);
    grupo.once("exit", () => { clearTimeout(relogio); ok(); });
    sinalizar(grupo.pid, "SIGTERM");
  });
}
