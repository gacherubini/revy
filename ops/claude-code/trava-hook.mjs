#!/usr/bin/env node
// Claude Code PreToolUse hook for Bash: refuses push, writing gh and the read-only repos (ops/claude-code/trava.mjs).
// Fail-closed: denying is exiting with 2 and the reason on stderr; any exception, unreadable input or doubt also denies.
// The hook command still ends in "|| exit 2" (permissoes.mjs), so a broken node also denies.
import { analisar, remotoDe } from "./trava.mjs";
import { lerArgumentoDoHook } from "./so-leitura.mjs";

const negar = (motivo) => { process.stderr.write(`${motivo}\n`); process.exit(2); };
process.on("uncaughtException", (e) => negar(`trava: erro inesperado (${e?.message ?? e}).`));

let bruto = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (p) => { bruto += p; });
process.stdin.on("end", () => {
  try {
    let e;
    try { e = JSON.parse(bruto); } catch { return negar("trava: entrada do hook ilegível."); }
    if (e?.tool_name !== "Bash") return;
    const comando = e?.tool_input?.command;
    if (typeof comando !== "string") return negar("trava: comando ilegível.");
    // The mark and the read-only list come from the hook command (permissoes.mjs), never from the input: the PreToolUse JSON does not decide.
    const r = analisar(comando, { cwd: e.cwd ?? "", remoto: remotoDe(e.cwd), escrita: process.argv.includes("--escrita"), soLeitura: lerArgumentoDoHook(process.argv) });
    if (r.bloqueado) negar(r.motivo);
  } catch (erro) { negar(`trava: erro ao analisar (${erro?.message ?? erro}).`); }
});
