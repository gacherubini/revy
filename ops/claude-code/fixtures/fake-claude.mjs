// Fake `claude` binary for tests: never talks to Anthropic. Prints recorded stream-json.
// Control by FALSO_CLAUDE (JSON): { linhas?: string[], arquivo?: .jsonl path, escrever?: { "rel": "text" },
//   dormir?: ms, codigo?: n, stderr?: text, login?: `auth status` object, registro?: path to record argv/stdin/env,
//   roteiro?: steps { escrever: line } | { esperarStdin: "user"|"control_response"|"control_request" } | { dormir: ms } | { neto: file } (starts a sleeping grandchild and writes pid to file)
//   | { sair: code } (dies there, without waiting stdin close: the process crashing mid turn), sessoes?: true (writes and looks up the
//   session in projects/ like real claude: --resume without the file gives "No conversation found") }.
// With `roteiro` stdin is read line by line; after the steps waits for stdin close and exits. `esperarStdin` that
// finds stdin already closed exits with code 3 (that is how a test sees a too early close).
// `sonda: "nome"` builds the script from the excerpt recorded by the real probe (fixtures/stream-input.jsonl, or `arquivo`):
// each stdout line becomes `escrever` and each `sonda_stdin` becomes `esperarStdin` of the same type. So the fake gives
// the same `result`s real claude gave (e.g. a `user` mid turn gets no own result).
// `--replay-user-messages` (chat with open input): each `user` read comes back on stdout with `isReplay`, like real
// claude; in the script, when `esperarStdin: "user"` consumes it. Without script and with `--input-format stream-json`, the fake reads the
// first `user` (the record's `entrada` is its text), prints the lines and, if they carry a `result`, waits for stdin close.
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync, appendFileSync, statSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// `--falso <file.json>` before arguments replaces FALSO_CLAUDE (restricted mode lets no environment extra reach
// the child); the pair leaves `args`. `ambiente: true` records the child's whole environment in the record.
const argv = process.argv.slice(2);
const viaArquivo = argv[0] === "--falso";
const cfg = JSON.parse(viaArquivo ? readFileSync(argv[1], "utf8") : (process.env.FALSO_CLAUDE || "{}"));
if (cfg.sonda) cfg.roteiro = roteiroDaSonda(cfg.sonda, cfg.arquivo ?? fileURLToPath(new URL("./stream-input.jsonl", import.meta.url)));
function roteiroDaSonda(nome, arquivo) {
  const passos = [];
  let dentro = false;
  for (const l of readFileSync(arquivo, "utf8").split("\n")) {
    if (!l.trim()) continue;
    let o = null; try { o = JSON.parse(l); } catch { /* a loose line goes as is */ }
    if (o?.sonda) { if (dentro) break; dentro = o.sonda === nome; continue; }
    // `fechou_stdin` (probe mark) is not a stdin line: the script already waits for stdin close at end.
    if (!dentro || o?.sonda_stderr || (o?.sonda_stdin && !o.sonda_stdin.type)) continue;
    if (o?.sonda_stdin) passos.push({ esperarStdin: o.sonda_stdin.type === "control_request" ? `control_request/${o.sonda_stdin.request?.subtype}` : o.sonda_stdin.type });
    else passos.push({ escrever: l });
  }
  if (!dentro && !passos.length) throw new Error(`sonda sem trecho gravado: ${nome}`);
  // The first `user` is the initial request: the script starts waiting for it, like hand-written scripts.
  return passos;
}
const args = viaArquivo ? argv.slice(2) : argv;
const eco = args.includes("--replay-user-messages");
const emFluxo = args.includes("--input-format") && args[args.indexOf("--input-format") + 1] === "stream-json";
const replay = (l) => { let o = null; try { o = JSON.parse(l); } catch { return; } process.stdout.write(JSON.stringify({ type: "user", message: o.message, session_id: "sess-falsa", isReplay: true }) + "\n"); };
const textoDa = (l) => { try { const c = JSON.parse(l).message?.content; return typeof c === "string" ? c : JSON.stringify(c); } catch { return l; } };
// --mcp-config arrives as a file path (which the dashboard deletes at end): the record keeps what was in it.
const iMcp = args.indexOf("--mcp-config"), mcpArg = iMcp >= 0 ? args[iMcp + 1] : null;
let mcpLido = null; try { if (mcpArg && !mcpArg.startsWith("{")) mcpLido = { caminho: mcpArg, texto: readFileSync(mcpArg, "utf8"), modo: statSync(mcpArg).mode & 0o777 }; } catch { /* without file */ }
if (args[0] === "auth") {
  if (cfg.semBinario) process.exit(127);
  process.stdout.write(JSON.stringify(cfg.login ?? { loggedIn: true }));
  process.exit(0);
}
if (cfg.roteiro) {
  const recebidas = [];
  const fila = [];
  let fechado = false, acordar = null;
  let resto = "";
  const avisar = () => { const a = acordar; acordar = null; a?.(); };
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (p) => { resto += p; let i; while ((i = resto.indexOf("\n")) >= 0) { const l = resto.slice(0, i); resto = resto.slice(i + 1); if (l) { recebidas.push(l); fila.push(l); } } avisar(); });
  process.stdin.on("end", () => { fechado = true; avisar(); });
  const proxima = async (tipo) => {
    for (;;) {
      while (fila.length) { const l = fila.shift(); let o = {}; try { o = JSON.parse(l); } catch { /* loose line */ } const t = o.type === "control_request" ? `control_request/${o.request?.subtype}` : o.type; if (t === tipo || t.startsWith(`${tipo}/`)) return l; }
      if (fechado) return null;
      await new Promise((r) => { acordar = r; });
    }
  };
  const gravar = () => { if (cfg.registro) appendFileSync(cfg.registro, JSON.stringify({ args, mcpLido, entrada: recebidas.map((l) => l + "\n").join(""), linhas: recebidas, fechou: fechado, cwd: process.cwd(), ...(cfg.ambiente && { ambiente: process.env }) }) + "\n"); };
  (async () => {
    for (const passo of cfg.roteiro) {
      if (passo.escrever !== undefined) process.stdout.write(passo.escrever + "\n");
      else if (passo.neto) { const n = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore", windowsHide: true }); writeFileSync(passo.neto, String(n.pid)); }
      else if (passo.dormir) await new Promise((r) => setTimeout(r, passo.dormir));
      else if (passo.sair !== undefined) { gravar(); process.exit(passo.sair); }
      else if (passo.esperarStdin) { const l = await proxima(passo.esperarStdin); if (l === null) { gravar(); process.stderr.write(`stdin fechou esperando ${passo.esperarStdin}`); process.exit(3); } if (eco && passo.esperarStdin === "user") replay(l); }
    }
    while (!fechado) await new Promise((r) => { acordar = r; });
    gravar();
    // `segurar: ms`: stdin closed and the process does not exit, like claude waiting for a background task.
    if (cfg.segurar) await new Promise((r) => setTimeout(r, cfg.segurar));
    process.exit(cfg.codigo ?? 0);
  })();
} else {
let entrada = "", bruta = "", comecou = false;
process.stdin.setEncoding("utf8");
// In stream-json the turn starts at the first `user` line, with stdin still open; its text is the record's `entrada`.
process.stdin.on("data", (p) => {
  if (!emFluxo) { entrada += p; return; }
  bruta += p;
  const i = bruta.indexOf("\n");
  if (comecou || i < 0) return;
  comecou = true;
  const l = bruta.slice(0, i);
  entrada = textoDa(l);
  if (eco) replay(l);
  turno();
});
process.stdin.on("end", () => { if (!emFluxo) turno(); else if (!comecou) process.exit(cfg.codigo ?? 0); });
async function turno() {
  if (cfg.registro) appendFileSync(cfg.registro, JSON.stringify({ args, entrada, mcpLido, cwd: process.cwd(), temOauth: Boolean(process.env.CLAUDE_CODE_OAUTH_TOKEN), temChaveApi: Boolean(process.env.ANTHROPIC_API_KEY || process.env.CLAUDE_API_KEY), temGh: Boolean(process.env.GH_TOKEN || process.env.GITHUB_TOKEN), ghToken: process.env.GH_TOKEN ?? null, gitConfig: Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith("GIT_CONFIG_"))), configDir: process.env.CLAUDE_CONFIG_DIR ?? null, temSegredo: Boolean(process.env.SEGREDO_TESTE), ghConfig: process.env.GH_CONFIG_DIR ?? null, base: process.env.ANTHROPIC_BASE_URL ?? null, chave: process.env.ANTHROPIC_API_KEY ?? null, janela: process.env.CLAUDE_CODE_MAX_CONTEXT_TOKENS ?? null, ajudante: Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith("CLAUDE_CODE_SUBAGENT_"))), ...(cfg.ambiente && { ambiente: { ...process.env } }) }) + "\n");
  for (const [rel, texto] of Object.entries(cfg.escrever ?? {})) { mkdirSync(dirname(rel) === "." ? "." : dirname(rel), { recursive: true }); writeFileSync(rel, texto); }
  let linhas = cfg.linhas ?? readFileSync(cfg.arquivo ?? fileURLToPath(new URL("./stream-recorded.jsonl", import.meta.url)), "utf8").split("\n").filter(Boolean);
  // `sessoes: true`: keeps the session like real claude, in <CLAUDE_CONFIG_DIR or ~/.claude>/projects/<cwd>/<session>.jsonl.
  // --session-id writes; --resume of a session not there returns claude's "No conversation found", nothing else.
  if (cfg.sessoes) {
    const iNova = args.indexOf("--session-id"), iVolta = args.indexOf("--resume");
    const sessao = iNova >= 0 ? args[iNova + 1] : iVolta >= 0 ? args[iVolta + 1] : null;
    const pastaDoCwd = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "projects", process.cwd().replace(/[^a-zA-Z0-9]/g, "-"));
    const arquivo = join(pastaDoCwd, `${sessao}.jsonl`);
    if (iVolta >= 0 && !existsSync(arquivo)) linhas = [JSON.stringify({ type: "result", subtype: "error_during_execution", is_error: true, errors: [`No conversation found with session ID: ${sessao}`], session_id: sessao })];
    else if (sessao) { mkdirSync(pastaDoCwd, { recursive: true }); appendFileSync(arquivo, JSON.stringify({ type: "user", sessionId: sessao, cwd: process.cwd(), message: { role: "user", content: entrada } }) + "\n"); }
  }
  for (const l of linhas) { process.stdout.write(l + "\n"); if (cfg.dormir) await new Promise((r) => setTimeout(r, cfg.dormir)); }
  if (cfg.stderr) process.stderr.write(cfg.stderr);
  // With `result` real claude waits for stdin close (the caller closes after the last); without it, it crashed and exits now.
  if (emFluxo && linhas.some((l) => { try { return JSON.parse(l).type === "result"; } catch { return false; } }) && !process.stdin.readableEnded) await new Promise((r) => process.stdin.once("end", r));
  process.exit(cfg.codigo ?? 0);
}
}
