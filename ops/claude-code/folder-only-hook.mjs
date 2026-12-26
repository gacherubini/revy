#!/usr/bin/env node
// Claude Code hook for the stages of a card still waiting for the approved plan: applies to the stage and its helpers.
// Denying is exiting with 2 and the reason on stderr. When in doubt, deny.
import { porQueNao } from "./folder-only.mjs";

const negar = (motivo) => { process.stderr.write(`${motivo}\n`); process.exit(2); };
process.on("uncaughtException", (e) => negar(`trava do plano: erro inesperado (${e?.message ?? e}).`));

const i = process.argv.indexOf("--pasta"), pasta = i > 0 ? process.argv[i + 1] : null;
let bruto = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (p) => { bruto += p; });
process.stdin.on("end", () => {
  let e;
  try { e = JSON.parse(bruto); } catch { return negar("trava do plano: entrada do hook ilegível."); }
  const motivo = porQueNao(pasta, e?.tool_name, e?.tool_input);
  if (motivo) negar(motivo);
});
