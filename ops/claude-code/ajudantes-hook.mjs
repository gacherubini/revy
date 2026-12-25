#!/usr/bin/env node
// Claude Code hook for `Agent` (`subagentes` module): up to LIMITE open helpers per conversation, a helper does not open
// another (`claude` 2.1.332 gives `Agent` to the helper; card 4 probe) and nothing in the background (the reply waits for all). The `fork` type
// always runs in the background, even without `run_in_background`: the stage ends before it and the work is lost.
// Each open helper is a file `<folder>/<session_id>/<tool_use_id>`: PreToolUse creates and counts, PostToolUse(Failure) deletes.
// A process that dies does not run Post: the dashboard deletes the session folder when the next process starts (ajudantes-pasta.mjs).
// Create before counting: two PreToolUse at the same time may both deny, never both go past the limit.
// Fail-closed on PreToolUse, like trava-hook: denying is exiting with 2 and the reason on stderr.
// `--limite N` swaps the chat LIMITE (the card stage passes its own, permissoes.mjs); unreadable denies every helper.
import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { LIMITE } from "../agente/ajudantes.mjs";
import { TEMPO_MAX_DO_TURNO_MS } from "./tempo-do-turno.mjs";

// No chat turn goes past the cap (tempoMax in execucao.mjs): an older file belongs to a claude that died.
const VELHO_MS = TEMPO_MAX_DO_TURNO_MS;
const ID = /^[\w-]{1,200}$/;

const negar = (motivo) => { process.stderr.write(`${motivo}\n`); process.exit(2); };
process.on("uncaughtException", (e) => negar(`ajudantes: erro inesperado (${e?.message ?? e}).`));

const i = process.argv.indexOf("--pasta");
const base = i > 0 ? process.argv[i + 1] : null;
const l = process.argv.indexOf("--limite");
const limite = l < 0 ? LIMITE : /^\d{1,2}$/.test(process.argv[l + 1] ?? "") && Number(process.argv[l + 1]) >= 1 ? Number(process.argv[l + 1]) : null;

let bruto = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (p) => { bruto += p; });
process.stdin.on("end", () => {
  let e;
  try { e = JSON.parse(bruto); } catch { return negar("ajudantes: entrada do hook ilegível."); }
  if (e?.tool_name !== "Agent" && e?.tool_name !== "Task") return;
  const inicio = e.hook_event_name === "PreToolUse";
  if (!base || !ID.test(String(e.session_id)) || !ID.test(String(e.tool_use_id))) return inicio ? negar("ajudantes: conversa ou chamada ilegível.") : undefined;
  const dir = join(base, e.session_id), meu = join(dir, e.tool_use_id);
  if (!inicio) return rmSync(meu, { force: true });
  if (limite === null) return negar("ajudantes: limite ilegível.");
  if (e.agent_id) return negar("Ajudante não abre outro ajudante.");
  if (e.tool_input?.run_in_background === true) return negar("Abra o ajudante sem run_in_background: a resposta espera todos os ajudantes.");
  if (e.tool_input?.subagent_type === "fork") return negar("O ajudante fork roda em segundo plano, e a resposta espera todos os ajudantes. Abra um de outro tipo (general-purpose) e escreva no pedido o que ele precisa saber.");
  mkdirSync(dir, { recursive: true });
  writeFileSync(meu, "");
  let abertos = 0;
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    let idade;
    try { idade = Date.now() - statSync(p).mtimeMs; } catch { continue; } // another hook deleted it just now
    if (idade > VELHO_MS) rmSync(p, { force: true }); else abertos++;
  }
  if (abertos > limite) { rmSync(meu, { force: true }); negar(`Já há ${limite} ajudantes rodando nesta conversa. Espere um terminar.`); }
});
