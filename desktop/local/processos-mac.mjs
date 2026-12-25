// Mac processes: list, find who holds a port and kill a tree. On Windows this is PowerShell and taskkill
// (modo-local.mjs). Output readings are pure, tested on any system.
import { execFile } from "node:child_process";
import { basename } from "node:path";

const rodar = (cmd, args) => new Promise((ok) => execFile(cmd, args, { encoding: "utf8", maxBuffer: 32 * 1024 * 1024, timeout: 20_000 }, (_e, saida) => ok(saida ?? "")));
const PS = ["-xww", "-o", "pid=,ppid=,command="]; // -x: the person's, with or without terminal

// Same fields as Win32_Process, for logica-local.mjs rules to apply on both.
export function lerPs(texto) {
  return String(texto).split("\n").map((l) => /^\s*(\d+)\s+(\d+)\s+(.+)$/.exec(l)).filter(Boolean)
    .map(([, pid, pai, linha]) => ({ ProcessId: Number(pid), ParentProcessId: Number(pai), CommandLine: linha.trim() }));
}

// `lsof -d txt -Fpn`: "p<pid>" then an "n<file>" per open code file; the first is the executable.
export function lerExecutaveis(texto) {
  const achados = new Map();
  let pid = null;
  for (const l of String(texto).split("\n")) {
    if (l[0] === "p") pid = Number(l.slice(1));
    else if (l[0] === "n" && pid && !achados.has(pid)) achados.set(pid, l.slice(1));
  }
  return achados;
}

export function descendentes(lista, pid) {
  const filhos = new Map();
  for (const p of lista) filhos.set(p.ParentProcessId, [...(filhos.get(p.ParentProcessId) ?? []), p.ProcessId]);
  const todos = [], fila = [pid], vistos = new Set([pid]);
  while (fila.length) for (const f of filhos.get(fila.shift()) ?? []) if (!vistos.has(f)) { vistos.add(f); todos.push(f); fila.push(f); }
  return todos;
}

// The executable comes from lsof not command line: OpenClaw and Claude Code change own title, and ps then
// shows only that. System ones stay out of the question: they are hundreds and never the app's.
export async function listarProcessosDoMac() {
  const lista = lerPs(await rodar("/bin/ps", PS)).filter((p) => p.ProcessId !== process.pid && !/^\/(System|usr\/libexec|Library\/Apple)\//.test(p.CommandLine));
  if (!lista.length) return [];
  const exes = lerExecutaveis(await rodar("/usr/sbin/lsof", ["-nPw", "-a", "-p", lista.map((p) => p.ProcessId).join(","), "-d", "txt", "-Fpn"]));
  return lista.map((p) => ({ ...p, ExecutablePath: exes.get(p.ProcessId) ?? null }));
}

export async function quemEscutaNoMac(porta) {
  const pid = Number((await rodar("/usr/sbin/lsof", ["-nPw", `-iTCP:${Number(porta)}`, "-sTCP:LISTEN", "-t"])).split("\n")[0]) || null;
  if (!pid) return null;
  const p = (await listarProcessosDoMac()).find((x) => x.ProcessId === pid) ?? { ProcessId: pid };
  return { ...p, ...(p.ExecutablePath && { Name: basename(p.ExecutablePath) }) };
}

const vivo = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const sinal = (pid, s) => { try { process.kill(pid, s); } catch { /* already gone */ } };

// Asks the tree to leave and, after deadline, kills who stayed. List goes before first signal: with parent dead, children
// move to launchd and would be lost.
export async function matarArvoreNoMac(pid, { prazoMs = 5000 } = {}) {
  const todos = [pid, ...descendentes(lerPs(await rodar("/bin/ps", PS)), pid)];
  for (const p of todos) sinal(p, "SIGTERM");
  const fim = Date.now() + prazoMs;
  while (Date.now() < fim && todos.some(vivo)) await new Promise((r) => setTimeout(r, 100));
  for (const p of todos.filter(vivo)) sinal(p, "SIGKILL");
}
