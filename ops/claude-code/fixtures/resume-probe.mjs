#!/usr/bin/env node
// Probe of chat --resume: opens the REAL `claude` (spends a bit of subscription, haiku model) twice on the same session,
// with arguments and environment the dashboard uses (execution.mjs, rodar), in every combination of:
//   - free (Full access: whole environment and home as --add-dir) or without terminal (desktop app default: environment
//     by allowlist, no Bash, no home);
//   - open input (stream-json on stdin, chat since 20 Dec 2026) or prompt by closed stdin.
// For each tells whether the second turn (--resume) found the first's session (--session-id) and where the transcript went.
// Written to find why, in the Windows desktop app, every turn said "O Claude não achou a conversa anterior".
//
// Usage (in engine folder):
//   node ops/claude-code/fixtures/resume-probe.mjs
//   CLAUDE_BIN="%APPDATA%\Revy\claude-code\node_modules\@anthropic-ai\claude-code\bin\claude.exe" node ops/claude-code/fixtures/resume-probe.mjs
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { ondeEstaASessao, rodar, toolsDoChat } from "../execution.mjs";

const bin = process.env.CLAUDE_BIN || "claude";
const configDir = process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");
const pasta = mkdtempSync(join(tmpdir(), "sonda-retomar-"));
const casos = [
  { nome: "sem terminal, entrada aberta (o app de desktop)", livre: false, entradaAberta: true },
  { nome: "sem terminal, stdin fechado", livre: false, entradaAberta: false },
  { nome: "livre, entrada aberta (a VPS)", livre: true, entradaAberta: true },
  { nome: "livre, stdin fechado", livre: true, entradaAberta: false },
];

const turno = (caso, sessao, primeira, texto) => rodar({
  bin, cwd: pasta, texto, sessao, primeira, settings: { permissions: { allow: [] } }, livre: caso.livre, leitura: false, mcpConfig: null,
  modelo: "haiku", parciais: true, temSystemdRun: false, entradaAberta: caso.entradaAberta, aoControle: () => {}, aoLida: () => {},
  ...(!caso.livre && { ferramentas: toolsDoChat({ semShell: true }) }),
}).catch((e) => ({ erro: e?.message ?? String(e) }));

try {
  for (const caso of casos) {
    const sessao = randomUUID();
    const a = await turno(caso, sessao, true, "Responda só com a palavra: um");
    const depoisDoPrimeiro = ondeEstaASessao({ configDir, cwd: pasta, sessao });
    const b = await turno(caso, sessao, false, "Responda só com a palavra que você disse antes");
    const achou = !b.erro;
    console.log(`\n# ${caso.nome}`);
    console.log(`  1º turno (--session-id): ${a.erro ? `erro: ${a.erro}` : `ok: ${String(a.texto).trim().slice(0, 40)}`}`);
    console.log(`  depois do 1º: ${depoisDoPrimeiro}`);
    console.log(`  2º turno (--resume): ${achou ? `ok: ${String(b.texto).trim().slice(0, 40)}` : `erro: ${b.erro}`}`);
    console.log(`  => ${achou ? "o --resume achou a sessão" : "O --RESUME NÃO ACHOU A SESSÃO"}`);
  }
} finally {
  rmSync(pasta, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 });
}
