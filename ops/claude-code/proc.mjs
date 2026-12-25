// Runs a command and returns { status, stdout, stderr }. Does not throw for a non-zero status (only for failing to start).
// Modules receive this `executar` as a parameter: tests swap in a fake or use real git in a temporary folder.
import { spawn } from "node:child_process";
import { lideraGrupo, matarArvore } from "../comum/arvore.mjs";

// `ambiente` replaces process.env entirely (allowlist); `env` only adds on top of it.
// stdout keeps the first 4 MB and comes back with `cortado: true` if it went past that. With `fim`, keeps only the last `fim`
// characters (a long log, of which only the end is useful). `sinal` (the owner's Stop): the child is born leader of its own group and abort kills the
// whole tree (`node --test` opens a process per file); comes back with `abortado: true`.
export function executar(cmd, args, { cwd, env, ambiente, tempo = 120_000, entrada, fim, sinal } = {}) {
  return new Promise((ok, falha) => {
    let filho, stdout = "", stderr = "", venceu = false, cortado = false, abortado = false;
    if (sinal?.aborted) return ok({ status: null, stdout, stderr, abortado: true });
    try { filho = spawn(cmd, args, { cwd, env: ambiente ? { ...ambiente, ...env } : env ? { ...process.env, ...env } : process.env, stdio: [entrada === undefined ? "ignore" : "pipe", "pipe", "pipe"], windowsHide: true, ...(sinal && { detached: lideraGrupo() }) }); } catch (e) { return falha(e); }
    const aoAbortar = () => { abortado = true; matarArvore(filho); };
    sinal?.addEventListener("abort", aoAbortar, { once: true });
    const relogio = setTimeout(() => { venceu = true; if (sinal) matarArvore(filho); else filho.kill(); }, tempo);
    filho.stdout.on("data", (p) => {
      if (fim) stdout = (stdout + p).slice(-fim);
      else if (stdout.length < 4_000_000) stdout += p;
      else cortado = true;
    });
    filho.stderr.on("data", (p) => { stderr = (stderr + p).slice(-8000); });
    filho.on("error", (e) => { clearTimeout(relogio); sinal?.removeEventListener("abort", aoAbortar); falha(e); });
    filho.on("close", (status) => { clearTimeout(relogio); sinal?.removeEventListener("abort", aoAbortar); ok({ status: venceu || abortado ? null : status, stdout, stderr, ...(venceu && { timeout: true }), ...(abortado && { abortado: true }), ...(cortado && { cortado: true }) }); });
    if (entrada !== undefined) filho.stdin.end(entrada);
  });
}
