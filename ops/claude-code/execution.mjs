// Runs the official `claude` without a terminal (`-p`), with streaming output (stream-json), and hands each event to the caller.
// Only the official binary, logged in with the owner's subscription. No Agent SDK or Anthropic API key (its terms).
// The exception is `provedor` (Claude Code with OpenCode Go's DeepSeek): the key is OpenCode's and only goes to its base.
import { spawn, spawnSync } from "node:child_process";
import { contextoECache, criarFluxo, usoDoTranscript } from "./stream.mjs";
import { homedir, tmpdir } from "node:os";
import { closeSync, existsSync, fstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { lideraGrupo, matarArvore } from "../common/tree.mjs";
import { COMPACTACAO, ambienteDoFilho, ambienteLivre, ambienteRestrito } from "./environment.mjs";
import { JANELA_DE_COMPACTACAO, modeloDoClaudeCode } from "../agent/model.mjs";
import { ambienteDoAjudante } from "../agent/helpers.mjs";
import { TEMPO_MAX_DO_TURNO_MS } from "./turn-time.mjs";
import { porQueNao } from "./folder-only.mjs";

// API keys in the environment would make Claude Code charge the API instead of using the subscription.
export const SEM_CHAVE = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN_API_KEY"];

// --restricted: ignores user/project/local settings, confines the file tools to the working folders and only lets
// a person approve writes to settings/git/tool config (with no terminal, nobody: denied). --strict-mcp-config: no MCP.
// Our rules come in only through --settings. Read-only conversation (without the owner's release): no Bash or writing.
// Skill: the skills of the `pluginDirs` plugins (superpowers, vendor/superpowers). It only loads text; what the skill
// says to do is still bound by the other tools and the session permissions.
// ToolSearch: without it in the list, Claude Code does not defer the MCP tools and sends the schema of all of them on every call. With the Developer's
// accounts that was 457 tools, about 385 thousand tokens per call (13 Dec 2026); with it, the schema only comes in when the tool is used.
// It only loads schema: what authorizes the call is still the permission and the approval hook.
export const TOOLS = "Bash,Read,Edit,Write,Glob,Grep,Skill,ToolSearch";
export const TOOLS_LEITURA = "Read,Glob,Grep,Skill,ToolSearch";
// Chat without a shell (desktop app with `terminal: false` and `claudeSemTerminal`): the TOOLS minus Bash. --restricted keeps
// Read/Edit/Write to the conversation worktree and the agent folder; web and connections come through the entry's MCPs. `null` = the usual computation (arguments).
export const TOOLS_SEM_SHELL = TOOLS.split(",").filter((t) => t !== "Bash").join(",");
export const toolsDoChat = ({ semShell = false, leitura = false, ajudantes = false } = {}) =>
  semShell ? `${leitura ? TOOLS_LEITURA : TOOLS_SEM_SHELL}${ajudantes ? ",Agent" : ""}` : null;
// Pipeline (Developer) stages: one `claude` per stage, stdin open, questions through the control protocol.
// Values from the Task 4 probe (PC, 2.1.341); the VPS column is pending: if it changes, change it here, on one line.
// `manual`: AskUserQuestion arrives as a control_request and the rest comes from the --settings rules.
export const MODO_DA_ESTEIRA = "manual";
// `interrupt` ends the turn with a `result` (error_during_execution, is_error): it counts as the interrupted message's.
export const INTERRUPT_GERA_RESULT = true;
// Probe Q3 (PC and VPS): a `user` sent while the turn is running enters that same turn (a single `result`, higher num_turns).
// Only the initial request and the first message after an `interrupt` get their own `result`. The `result` carries
// `queued_turn_count`: in an ordinary `result` it rules (it is what claude still has queued); without the field, the count applies.
export const TOOLS_ESTEIRA = `${TOOLS},AskUserQuestion,Agent`;
// Card Review and Security: read only, with helpers (which inherit the list). Without Bash, Edit, Write or MCP, the process has nothing to
// change the repo with; the server is who writes the report (site/server/claude-code.mjs, rodarEtapa).
export const TOOLS_CONFERENCIA = `${TOOLS_LEITURA},Agent`;
// The check after a correction (ops/pipeline/small-fix.mjs): one reader, with everything it needs already in the request. Without `Skill`, the
// skill list does not even go.
export const TOOLS_ALONE = "Read,Glob,Grep";
// Chat card stage before the approved plan: reads the repo and writes the card files, without a terminal (folder-only.mjs).
export const TOOLS_DO_PLANO = "Read,Write,Edit,Glob,Grep,Skill,ToolSearch,AskUserQuestion,Agent";
// Event routine (PR review with nobody watching): Bash (which goes through the routine hook) and reading, without Edit or Write.
// Read/Glob/Grep do not go through a hook: what keeps them to cwd and the --add-dir folders is --restricted (15 Dec probe, 2.1.347).
export const TOOLS_ROTINA = "Bash,Read,Glob,Grep,Skill,ToolSearch";
// Automatic compaction of every dashboard session: near 400 thousand tokens Claude Code summarizes the conversation and goes on. Without this it would only
// come near the model's 1M, and every call rereads the whole context. A model with a smaller window uses its own. Goes twice: in
// --settings (autoCompactWindow, whoever passes their own value wins) and in the environment (CLAUDE_CODE_AUTO_COMPACT_WINDOW, environment.mjs).
export const COMPACTAR_EM = JANELA_DE_COMPACTACAO;
// `ajudantes` (`subagentes` module): the chat gets `Agent`, both when writing and in read only; the pipeline already has it.
// `ferramentas`: the --tools list given by the caller (the routine), instead of the per-mode computation.
// `parciais` (dashboard chat only): the reply arrives in pieces (`stream_event`), which the stream joins into `parcial` events.
// `entradaAberta` (the dashboard chat): input in stream-json, as in the pipeline, so a message written mid-turn enters
// at the next pause; the rest (--restricted, dontAsk, tools) follows the chat's. `--replay-user-messages`: every `user` claude reads
// comes back on stdout (isReplay). Probe of 20 Dec 2026 (PC, 2.1.353): the mid-turn one comes back only when it reads it, after the
// tool_result of the current step, and not when it reached stdin. The pipeline also asks for the echo: the card stage cuts the
// block and answers the mid-turn message by the same reading as the chat (site/server/midturn.mjs).
export function argumentos({ sessao, primeira, settings, esforco, extraDirs = [], leitura = false, mcpConfig = null, pluginDirs = [], modelo = null, sistema = null, esteira = false, entradaAberta = false, ajudantes = false, ferramentas = null, parciais = false, soNaPasta = null }) {
  return [
    "-p", ...(esteira || entradaAberta ? ["--input-format", "stream-json"] : []), "--output-format", "stream-json", "--verbose", ...(esteira || entradaAberta ? ["--replay-user-messages"] : []), ...(parciais ? ["--include-partial-messages"] : []),
    ...(esteira ? [] : ["--restricted"]), "--strict-mcp-config", ...(mcpConfig ? ["--mcp-config", typeof mcpConfig === "string" ? mcpConfig : JSON.stringify(mcpConfig)] : []),
    // The repo is not the engine's: a hook or permission written in its settings would apply here. Only the account's get in.
    ...(soNaPasta ? ["--setting-sources", "user"] : []),
    "--tools", ferramentas ?? (esteira ? TOOLS_ESTEIRA : `${leitura ? TOOLS_LEITURA : TOOLS}${ajudantes ? ",Agent" : ""}`),
    ...pluginDirs.flatMap((d) => ["--plugin-dir", d]),
    ...(modelo ? ["--model", modelo] : []),
    ...(sistema ? ["--append-system-prompt", sistema] : []),
    ...(esteira ? ["--permission-prompts", "host", "--permission-prompt-tool", "stdio", "--permission-mode", MODO_DA_ESTEIRA] : ["--permission-mode", "dontAsk", "--permission-prompts", "none"]),
    "--settings", JSON.stringify({ autoCompactWindow: COMPACTAR_EM, ...settings }),
    ...(primeira ? ["--session-id", sessao] : ["--resume", sessao]),
    ...(esforco ? ["--effort", esforco] : []),
    ...extraDirs.flatMap((d) => ["--add-dir", d]),
  ];
}

// Restricted mode (prospecting runs, which read third-party data): no built-in tool (`--tools ""`), only the run's MCP
// (`--strict-mcp-config`) and only its tools (`--allowedTools`, and the deny of INTERNAS in --settings). Without --add-dir,
// --plugin-dir or --resume: each run is a new session, with stdin closed.
// Task 9 probe (fixtures/restricted-probe.mjs), PC 2.1.341 and VPS 2.1.332: init lists only `mcp__rodada__eco`, mode dontAsk;
// hook, skill and .mcp.json of the folder and of CLAUDE_CONFIG_DIR stay out (on the PC, --debug-file also shows no search
// for CLAUDE.md). New claude version: run the probe again.
export function argumentosRestritos({ sessao, tools, mcpConfig, settings, sistema = null, esforco = null, modelo = null }) {
  return [
    "-p", "--output-format", "stream-json", "--verbose", "--restricted", "--strict-mcp-config", "--mcp-config", typeof mcpConfig === "string" ? mcpConfig : JSON.stringify(mcpConfig),
    // No slash command: a lead text that starts with `/` does not trigger a built-in command.
    "--disable-slash-commands", "--tools", "", "--allowedTools", tools.join(","), "--permission-mode", "dontAsk", "--permission-prompts", "none",
    "--settings", JSON.stringify(settings), "--session-id", sessao,
    ...(modelo ? ["--model", modelo] : []),
    ...(sistema ? ["--append-system-prompt", sistema] : []),
    ...(esforco ? ["--effort", esforco] : []),
  ];
}

const TEM_SYSTEMD_RUN = existsSync("/usr/bin/systemd-run") || existsSync("/bin/systemd-run");

// On the VPS each `claude` runs in a systemd user scope: past MemoryMax, it dies and not the gateway; with
// oom_score_adj 1000 it is the first victim if the whole machine runs short (same pattern as skills-quality.mjs).
// `systemd-run --user` only finds systemd with XDG_RUNTIME_DIR, so the systemd-run env carries the dashboard's two variables.
// The scope inherits this environment: if the child's did not have XDG_RUNTIME_DIR, `env -u` removes it again before claude.
// `teto` "0" or empty turns it off. Outside linux, without systemd-run or without XDG_RUNTIME_DIR in the dashboard environment it runs directly:
// without that variable `systemd-run --user` fails, and a conversation without a cap is better than all of them failing.
// A single probe per dashboard process: if systemd-run refuses the cap (memory controller delegation, MemorySwapMax, bus),
// every turn would fail before exec. It failed: warns once and then runs directly, without a cap.
// Without this, a scope process killed for memory (the test or the Chrome claude opened) makes systemd stop the whole scope,
// with claude along (code 143, card 24). This way only what overflowed dies, and claude sees the command fail.
const OOM_SO_O_CULPADO = ["-p", "OOMPolicy=continue"];
let sondaSystemd = null;
export function reiniciarSondaSystemd() { sondaSystemd = null; }
export function sondarSystemdReal({ teto, envPainel }) {
  try {
    const r = spawnSync("systemd-run", ["--user", "--scope", "--quiet", "--collect", "-p", `MemoryMax=${teto}`, "-p", "MemorySwapMax=1G", ...OOM_SO_O_CULPADO, "--", "true"], { env: envPainel, encoding: "utf8", timeout: 10_000 });
    if (r && r.status === 0 && !r.error) return { ok: true };
    const motivo = (r?.error?.message || String(r?.stderr ?? "").trim().split("\n")[0] || `status ${r?.status}`);
    return { ok: false, motivo };
  } catch (e) { return { ok: false, motivo: e.message }; }
}
export function comandoDoClaude({ bin, binArgs = [], args = [], ambiente, teto, unidade, plataforma = process.platform, temSystemdRun = TEM_SYSTEMD_RUN, envPainel = process.env, sondar = sondarSystemdReal }) {
  const direto = { comando: bin, args: [...binArgs, ...args], env: ambiente };
  if (plataforma !== "linux" || !temSystemdRun || !teto || teto === "0" || !envPainel.XDG_RUNTIME_DIR) return direto;
  if (sondaSystemd === null) {
    const s = sondar({ teto, envPainel });
    const ok = s === true || s?.ok === true;
    sondaSystemd = ok;
    if (!ok) console.warn(`Claude Code: o systemd-run recusou o teto de memória (${s?.motivo ?? "sem detalhe"}); os claude rodam sem teto até reiniciar o painel.`);
  }
  if (!sondaSystemd) return direto;
  const tinhaSystemd = "XDG_RUNTIME_DIR" in ambiente;
  const env = { ...ambiente };
  for (const k of ["XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS"]) if (envPainel[k] !== undefined) env[k] = envPainel[k];
  return {
    comando: "systemd-run",
    args: ["--user", "--scope", "--quiet", "--collect", `--unit=${unidade}`, "--description=claude", "-p", `MemoryMax=${teto}`, "-p", "MemorySwapMax=1G", ...OOM_SO_O_CULPADO, "choom", "-n", "1000", "--",
      ...(tinhaSystemd ? [] : ["env", "-u", "XDG_RUNTIME_DIR", "-u", "DBUS_SESSION_BUS_ADDRESS"]), bin, ...binArgs, ...args],
    env,
  };
}

// fixed `--description`: without it the unit description is the whole command line, which carries --mcp-config with a secret, and the journal records it.
// systemd scope: `systemctl --user stop` brings down everything in the cgroup. Outside it, the process tree.
// The name takes `.scope`: without a suffix systemctl looks for a `.service` that does not exist.
export function matarArvoreDoClaude({ filho, unidade, escopo, env, executar = spawnSync }) {
  if (escopo) { try { executar("systemctl", ["--user", "stop", `${unidade}.scope`], { env, timeout: 5_000, stdio: "ignore" }); } catch { /* the child goes below */ } }
  matarArvore(filho);
}

// End of a pipeline stage: what `claude` left alive (MCP, QA's Chromium, dev server) goes down with it.
// Asynchronous (`close` runs in the dashboard loop): `systemctl --user stop` with spawn and a 5 s cap. Outside a scope, on POSIX,
// the signal goes to the group the child led; on Windows there is no group or systemd, and the synchronous taskkill does not run here.
// Never rejects: returns when systemctl exits, fails or hits the cap.
export function pararArvoreDoClaude({ filho, unidade, escopo, env, executar = spawn, plataforma = process.platform }) {
  if (escopo) {
    return new Promise((pronto) => {
      let p;
      try { p = executar("systemctl", ["--user", "stop", `${unidade}.scope`], { env, timeout: 5_000, stdio: "ignore", windowsHide: true }); } catch { return pronto(); }
      p.once("error", () => pronto());
      p.once("close", () => pronto());
    });
  }
  if (lideraGrupo(plataforma) && filho?.pid) { try { process.kill(-filho.pid, "SIGKILL"); } catch { /* the group is already over */ } }
  return Promise.resolve();
}

// The session transcript: <config>/projects/<cwd with everything that is not a letter or number replaced by "-">/<session>.jsonl (the name
// Claude Code gives the folder); a path that is too long gets another name, and then looks for the session in the projects/ folders.
// Reads only the end (MAX_FIM_DO_TRANSCRIPT): the last call is there. Any failure returns null: the meter stays without a number.
const MAX_FIM_DO_TRANSCRIPT = 4 * 1024 * 1024;
function fimDoTranscript({ configDir, cwd, sessao }) {
  try {
    const projetos = join(configDir, "projects");
    const arquivo = `${sessao}.jsonl`;
    let caminho = join(projetos, String(cwd).replace(/[^a-zA-Z0-9]/g, "-"), arquivo);
    if (!existsSync(caminho)) caminho = readdirSync(projetos).map((d) => join(projetos, d, arquivo)).find((c) => existsSync(c));
    if (!caminho) return null;
    const fd = openSync(caminho, "r");
    try {
      const tamanho = fstatSync(fd).size, n = Math.min(tamanho, MAX_FIM_DO_TRANSCRIPT), buf = Buffer.alloc(n);
      readSync(fd, buf, 0, n, tamanho - n);
      return buf.toString("utf8");
    } finally { closeSync(fd); }
  } catch { return null; }
}
export function contextoDoTranscript(onde) {
  try { const fim = fimDoTranscript(onde), u = fim ? usoDoTranscript(fim) : null; return u ? contextoECache(u) : null; } catch { return null; }
}

// What the session had already spent when it stopped: claude writes its running total to the transcript (`cost-state`) and goes on from it in a
// --resume. Read before the process starts; null on a new session, on an older claude or on any failure (the total then counts whole).
export function usageBefore({ configDir, cwd, sessao }) {
  for (const l of (fimDoTranscript({ configDir, cwd, sessao }) ?? "").split("\n").reverse()) {
    if (!l.includes('"cost-state"')) continue;
    try { const o = JSON.parse(l); if (o?.type === "cost-state" && o.modelUsage && typeof o.modelUsage === "object") return o.modelUsage; } catch { /* a line cut in half */ }
  }
  return null;
}

// Where a session's transcript is, for the log when --resume does not find it: the expected path (cwd folder) and, if it is not
// there, another projects/ folder that has `<session>.jsonl`. Diagnostics only: no turn decision depends on this.
export function ondeEstaASessao({ configDir, cwd, sessao }) {
  const projetos = join(configDir, "projects"), arquivo = `${sessao}.jsonl`;
  const esperado = join(projetos, String(cwd).replace(/[^a-zA-Z0-9]/g, "-"), arquivo);
  try {
    if (existsSync(esperado)) return `o transcript existe em ${esperado}`;
    if (!existsSync(projetos)) return `não há ${projetos}`;
    const achado = readdirSync(projetos).map((d) => join(projetos, d, arquivo)).find((c) => existsSync(c));
    return achado ? `o transcript está em ${achado}, não em ${esperado}` : `nenhum ${arquivo} em ${projetos} (esperado em ${esperado})`;
  } catch (e) { return `não consegui procurar o transcript (${e?.message ?? e})`; }
}

// Killed from outside (SIGKILL or SIGTERM the dashboard did not send): in practice, out of memory. The code alone tells the owner nothing.
export const motivoDaSaida = (codigo) => (codigo === 137 || codigo === 143 || codigo === null
  ? "O computador encerrou o Claude no meio do trabalho, provavelmente por falta de memória. Tente de novo."
  : `o claude saiu com código ${codigo}`);

const cancelado = () => Object.assign(new Error("cancelado"), { cancelado: true });

// `binArgs` goes before the arguments (tests use `node fake-claude.mjs`). The prompt goes through stdin: the list
// flags (--allowedTools <tools...>) would swallow a positional prompt.
// `modelo`: card alias (--model); without it, `modeloDoClaudeCode()` (the newest Opus); with `provedor` both are ignored.
// `provedor` ({ baseUrl, chave, modelo }): Claude Code talks to another API in Anthropic's format (OpenCode Go). The key
// goes in after the SEM_CHAVE cleanup and the dashboard's OAuth token goes out, so nothing falls on the subscription by mistake.
// `esteira`: the prompt goes as a `user` line and stdin stays open until the last `result` (count above in rodar). `aoControle({ enviar, interromper })`
// receives the two commands right after spawn. `silencioMax`: without a line on stdout for that long, the child dies; the clock
// stays stopped while a question waits for an answer (`aoPergunta({ id, perguntas })` returns `{ answers }` or null).
// `esperando()`: true while the session only waits in a queue (the heavy turn). The silence clock stops there, and starts whole when the wait ends.
// In the pipeline, `close` calls `parar` once and only resolves or rejects after it: the caller gets the stage with the scope
// already stopped. `matar` (synchronous) remains for cutting and cancelling.
// `restrito` + `tools`: argumentosRestritos and ambienteRestrito (cwd = run folder, with `tmp/`); `tempoMax` applies.
// `soNaPasta` (the pipeline, chat card before the approved plan): the card folder, the only one written to; terminal and network are denied.
// `entradaAberta` (the dashboard chat): the same open stdin and the same `aoControle({ enviar, interromper })` as the pipeline, with the
// chat's clock, permissions and closing. `enviar(texto, id)`: when claude reads that message, `aoLida(id)`.
// A permission question (`can_use_tool`) does not come in the chat's dontAsk; if it does, it is denied: only the pipeline answers them.
// Turn answered (pipeline or open input: the last `result` arrived and stdin closed) with the process still alive: claude
// is waiting for a background task nobody will read. After `esperaDoFechamento` the tree stops and the reply goes; a
// `tempoMax` or silence that catches this process also delivers. A cut mid-turn still fails.
export function rodar({ bin, binArgs = [], cwd, texto, sessao, primeira, settings, esforco, extraDirs, leitura = false, livre = false, mcpConfig = null, pluginDirs = [], provedor = null, modelo = null, sistema = null, ajudantes = false, ferramentas = null, parciais = false, soNaPasta = null, sinal, aoEvento = () => {}, aoSessao = () => {}, env = {}, esteira = false, entradaAberta = false, aoLida = () => {}, aoPergunta = null, aoControle = () => {}, aoProcesso = () => {}, silencioMax = 30 * 60_000, esperando = null, tempoMax = TEMPO_MAX_DO_TURNO_MS, matar = matarArvoreDoClaude, parar = pararArvoreDoClaude, esperaDoFechamento = 10_000, teto = process.env.CLAUDE_MEMORIA_MAX ?? "2500M", temSystemdRun = TEM_SYSTEMD_RUN, restrito = false, tools = [] }) {
  return new Promise((ok, falha) => {
    if (sinal?.aborted) return falha(cancelado());
    if (restrito && (esteira || entradaAberta)) return falha(new Error("o modo restrito não roda como esteira"));
    // stdin in stream-json, with the control and the echo of read messages: the pipeline and the open-input chat.
    const emFluxo = esteira || entradaAberta, comEco = emFluxo;
    // TMPDIR/TEMP of the restricted environment point to <folder>/tmp: the folder must exist before claude starts.
    if (restrito) { try { mkdirSync(join(cwd, "tmp"), { recursive: true }); } catch (e) { return falha(e); } }
    // Allowlisted environment (environment.mjs): nothing from .env, no GH_TOKEN. `env` is only the caller's explicit extras.
    // `livre` (released conversation, no sandbox): the dashboard's whole environment and the home as an extra working folder.
    // `restrito` (prospecting runs): the minimal ambienteRestrito environment; from `env` only the account folder counts, and
    // `livre`, `extraDirs`, `pluginDirs` and the home do not get in.
    const ambiente = restrito
      ? ambienteRestrito(process.env, { pasta: cwd, provedor, configDir: env?.CLAUDE_CONFIG_DIR })
      : { ...(livre ? ambienteLivre(process.env) : ambienteDoFilho(process.env)), ...env };
    if (!restrito) {
      for (const k of SEM_CHAVE) delete ambiente[k];
      // The card starts copies of the app to test, and the dashboard's own inherited the real database (card 25). Whoever needs it (brain MCP and
      // hook) reads it from the workspace .env.
      // The dashboard workspace neither: the card repo's tests would read it instead of their own and fail for nothing (cards 29 and 30).
      if (esteira) for (const k of ["BRAIN_DB_URL", "BRAIN_WORKSPACE", "BRAIN_RAIZ"]) delete ambiente[k];
      // With an account folder, the login is its own: a dashboard OAuth token would beat the folder and run everything on a single account.
      if (env?.CLAUDE_CONFIG_DIR) delete ambiente.CLAUDE_CODE_OAUTH_TOKEN;
      if (provedor) {
        delete ambiente.CLAUDE_CODE_OAUTH_TOKEN;
        ambiente.ANTHROPIC_BASE_URL = provedor.baseUrl;
        ambiente.ANTHROPIC_API_KEY = provedor.chave;
        // Claude Code does not know the model id and would assume 1M: the real window goes through the variable from the docs (model-config).
        if (provedor.janela) ambiente.CLAUDE_CODE_MAX_CONTEXT_TOKENS = String(provedor.janela);
        Object.assign(ambiente, ambienteDoAjudante(provedor));
      }
    }
    // After the caller's extras: no `env` removes the 400 thousand compaction.
    Object.assign(ambiente, COMPACTACAO);
    let filho;
    const unidade = `brain-claude-${randomUUID()}`;
    // --mcp-config carries the Composio token: in argv any process on the machine reads it with `ps`. It goes in a
    // 0600 file inside its own 0700 folder, which disappears when claude exits (or never gets born).
    let pastaMcp = null;
    const limparMcp = () => { if (pastaMcp) { try { rmSync(pastaMcp, { recursive: true, force: true }); } catch { /* tmp cleans up */ } pastaMcp = null; } };
    let mcpArquivo = null;
    if (mcpConfig) {
      try {
        pastaMcp = mkdtempSync(join(tmpdir(), "brain-mcp-"));
        mcpArquivo = join(pastaMcp, "mcp.json");
        writeFileSync(mcpArquivo, JSON.stringify(mcpConfig), { mode: 0o600 });
      } catch (e) { limparMcp(); return falha(e); }
    }
    // Without a provider and without a requested model, the newest Opus (modeloDoClaudeCode); with a provider, only its model.
    const modeloDoTurno = provedor ? (provedor.modelo ?? null) : (modelo ?? modeloDoClaudeCode());
    const configDir = ambiente.CLAUDE_CONFIG_DIR || join(ambiente.HOME || homedir(), ".claude");
    const before = primeira || restrito ? null : usageBefore({ configDir, cwd, sessao });
    const comando = comandoDoClaude({
      bin, binArgs, teto, unidade, temSystemdRun, ambiente,
      args: restrito
        ? argumentosRestritos({ sessao, tools, mcpConfig: mcpArquivo, settings, sistema, esforco, modelo: modeloDoTurno })
        : argumentos({ sessao, primeira, settings, esforco, extraDirs: livre ? [...(extraDirs ?? []), homedir()] : extraDirs, leitura, esteira, entradaAberta, mcpConfig: mcpArquivo, pluginDirs, modelo: modeloDoTurno, sistema, ajudantes, ferramentas, parciais, soNaPasta }),
    });
    try { filho = spawn(comando.comando, comando.args, { cwd, env: comando.env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true, detached: lideraGrupo() && comando.comando !== "systemd-run" }); } catch (e) { limparMcp(); return falha(e); }
    // Without a scope (desktop): the pid goes to whoever needs to find this claude if the dashboard crashes (resume-chat.mjs). In a scope the dashboard
    // startup already stops them all (pararEscoposOrfaos).
    if (comando.comando !== "systemd-run" && filho?.pid) { try { aoProcesso({ pid: filho.pid }); } catch { /* it just is not recorded */ } }
    const fluxo = criarFluxo({ cwd, turnos: esteira, modeloDoAjudante: provedor?.modelo ?? null, trace: true, parciais, before });
    let cortado = null, entradaFechada = false, resto = "", erros = "", terminou = false, abortado = false, respondido = false, folga = null;
    const fim = (f) => { if (terminou) return; terminou = true; limparMcp(); clearTimeout(relogio); clearInterval(vigia); clearTimeout(total); clearTimeout(folga); sinal?.removeEventListener("abort", aoAbortar); f(); };
    // Only rejects when the child is already dead: the next message does not start with the previous one still touching the worktree.
    const matarTudo = () => matar({ filho, unidade, escopo: comando.comando === "systemd-run", env: comando.env });
    const aoAbortar = () => { abortado = true; matarTudo(); };
    // The clock ran out: kills the tree and only rejects after `close` (the next message does not start with the child
    // still touching the worktree); if `close` never comes, rejects after `esperaDoFechamento`. A turn already answered
    // does not reject: it delivers the result (decidir).
    const cortar = (msg) => {
      if (terminou || cortado) return;
      cortado = msg;
      matarTudo();
      setTimeout(() => fim(() => { if (!respondido) return falha(new Error(msg)); try { decidir(null); } catch (e) { falha(e); } }), esperaDoFechamento).unref();
    };
    // `pendentes`: how many `result` are still coming. `interrompendo`: sent `interrupt` and its result has not arrived yet.
    let relogio = null, perguntasAbertas = 0, pendentes = emFluxo ? 1 : 0, interrompendo = false, contouDepois = false;
    // With echo: the `user` messages sent and not yet read, in order ({ id, texto }; the request goes without an id). The echo is matched by text, and
    // not just by order: an echo belonging to none of them (the history of a --resume, for example) does not mark the wrong one.
    const aLer = [{ id: null, texto }];
    // Those waiting at the end of the turn open the next one glued into a single `user`, with \n between them, and the echo is one for all (2.1.358,
    // measured on 24 Dec 2026; with a tool running there is one echo per message). Without this none counted as read, and the dashboard
    // sent them again.
    const lidasNoEco = (c) => {
      for (let i = 0; i < aLer.length; i++) for (let j = i + 1; j <= aLer.length; j++) {
        if (aLer.slice(i, j).map((m) => m.texto).join("\n") === c) return aLer.splice(i, j - i);
      }
      return [];
    };
    // With echo: the owner's messages read after the last turn `result` (the interrupt's does not count: the one sent along opens the next
    // turn), which are in a turn still without a `result`. A process that dies before it did not answer them: they come back in
    // `semResposta`, for the dashboard to treat them as unread.
    let lidasSemResult = [];
    // Pipeline: only silence (no clock cap). Other uses: clock cap as always, no silence limit.
    const armar = () => {
      if (!esteira || cortado) return;
      clearTimeout(relogio);
      if (terminou || perguntasAbertas > 0) return;
      relogio = setTimeout(() => cortar("o Claude Code ficou 30 min sem responder"), silencioMax);
    };
    // While it waits, the clock starts over at each look: it never runs out, and after the last one it has the whole time.
    const vigia = esteira && esperando ? setInterval(() => { if (esperando()) armar(); }, Math.min(1000, silencioMax / 4)) : null;
    const total = esteira ? null : setTimeout(() => cortar("o Claude Code passou do tempo máximo"), tempoMax);
    sinal?.addEventListener("abort", aoAbortar, { once: true });
    let avisouSessao = false;
    const escrever = (o) => { if (!filho.stdin.destroyed && filho.stdin.writable) filho.stdin.write(JSON.stringify(o) + "\n"); };
    const usuario = (t) => escrever({ type: "user", message: { role: "user", content: t } });
    const responder = (id, resposta) => escrever({ type: "control_response", response: { subtype: "success", request_id: id, response: resposta } });
    const aoPedido = async (o) => {
      const id = o.request_id, r = o.request ?? {}, input = r.input ?? {};
      if (r.tool_name !== "AskUserQuestion") {
        const motivo = soNaPasta ? porQueNao(soNaPasta, r.tool_name, input) : null;
        return responder(id, motivo ? { behavior: "deny", message: motivo } : { behavior: "allow", updatedInput: input });
      }
      perguntasAbertas++; armar();
      let resp = null;
      try { resp = aoPergunta ? await aoPergunta({ id, perguntas: input.questions }) : null; } catch { resp = null; }
      perguntasAbertas--; armar();
      // Aborted (preemption, deadline, cancel): nothing goes to the stdin of a dying process.
      if (terminou || abortado || sinal?.aborted) return;
      responder(id, resp?.answers ? { behavior: "allow", updatedInput: { ...input, answers: resp.answers } } : { behavior: "deny", message: "o dono não respondeu" });
    };
    // Only the pipeline and the open-input chat have control: the line is read once to find `control_request`, the echo and `result`.
    const controle = (l) => {
      if (!emFluxo || !l) return;
      let o; try { o = JSON.parse(l); } catch { return; }
      if (o?.type === "control_request" && o.request?.subtype === "can_use_tool") {
        if (esteira) aoPedido(o); else responder(o.request_id, { behavior: "deny", message: "sem perguntas de permissão nesta sessão" });
      } else if (comEco && o?.type === "user" && o.isReplay === true) {
        for (const { id } of lidasNoEco(o.message?.content)) {
          if (id === null) continue; // the request
          lidasSemResult.push(id);
          try { aoLida(id); } catch { /* the caller does not bring down the turn */ }
        }
      } else if (o?.type === "result") {
        const fila = typeof o.queued_turn_count === "number" ? o.queued_turn_count : null;
        const doInterrupt = interrompendo && INTERRUPT_GERA_RESULT;
        interrompendo = false; contouDepois = false;
        if (!doInterrupt) lidasSemResult = [];
        pendentes--;
        // Ordinary result with the field: claude says what is left. Interrupt result: the message sent along may not
        // have been read yet, so the field can only hold stdin open, never close before the count.
        if (fila !== null) pendentes = doInterrupt ? Math.max(pendentes, fila) : fila;
        if (pendentes <= 0 && !entradaFechada) {
          entradaFechada = true; respondido = true; filho.stdin.end();
          folga = setTimeout(() => cortar("o Claude Code respondeu e não saiu"), esperaDoFechamento);
        }
      }
    };
    // --resume of a session with a background task that died with the previous process: before reading the request, claude opens an
    // empty turn for its notice and gives a `result` just for it (`origin.kind: "task-notification"`). It is not the reply to the request: it neither
    // counts nor goes to the stream. Closing there cut the real turn at `esperaDoFechamento`.
    const avisoDeTarefa = (l) => {
      if (!emFluxo || !aLer.some((m) => m.id === null) || !l.includes('"task-notification"')) return false;
      try { const o = JSON.parse(l); return o?.type === "result" && o.origin?.kind === "task-notification"; } catch { return false; }
    };
    const emitir = (l) => { if (avisoDeTarefa(l)) return; controle(l); const eventos = fluxo.linha(l); if (!avisouSessao && fluxo.sessao()) { avisouSessao = true; try { aoSessao(fluxo.sessao()); } catch { /* same here */ } } for (const e of eventos) { try { aoEvento(e); } catch { /* the dashboard does not bring down the turn */ } } };
    filho.stdout.setEncoding("utf8");
    filho.stdout.on("data", (p) => { armar(); resto += p; let i; while ((i = resto.indexOf("\n")) >= 0) { emitir(resto.slice(0, i)); resto = resto.slice(i + 1); } });
    filho.stderr.on("data", (p) => { erros = (erros + p).slice(-2000); });
    filho.on("error", (e) => fim(() => falha(e)));
    // Stopped after a `result` (previous turn): what the process already spent goes in the error, and the pipeline counts the process.
    const comGasto = (e) => { const g = fluxo.resultado().gasto; return g ? Object.assign(e, { gasto: g }) : e; };
    const decidir = (codigo) => {
      if (abortado) return falha(comGasto(cancelado()));
      if (cortado && !respondido) return falha(comGasto(new Error(cortado)));
      emitir(resto);
      const r = fluxo.resultado();
      // Without `result`, but with the subscription limit refused in the stream: the error carries the limit so the dashboard can say when it comes back.
      const comLimite = (e) => (r.limite ? Object.assign(e, { limite: r.limite, ...(r.janelas && { janelas: r.janelas }) }) : e);
      if (!r.completo && codigo !== 0) return falha(comLimite(new Error(erros.trim().split("\n").pop() || motivoDaSaida(codigo))));
      if (!r.completo) return falha(comLimite(new Error("o fluxo do Claude Code acabou sem resultado")));
      // Provider without per-call usage in the stream (DeepSeek): the last call's context comes from the transcript, already closed.
      if (r.uso && r.uso.contexto === null) {
        const doTranscript = contextoDoTranscript({ configDir, cwd, sessao: r.sessao ?? sessao });
        if (doTranscript?.contexto) r.uso = { ...r.uso, ...doTranscript };
      }
      // Turn opened by an owner message after a `result` and cut before its own (the process died): the `result` the
      // stream keeps is the previous one, and the reply would be the earlier one, silent about the message. It comes back as unanswered.
      if (comEco && lidasSemResult.length) r.semResposta = [...lidasSemResult];
      ok(r);
    };
    filho.on("close", (codigo) => fim(() => {
      if (!esteira) return decidir(codigo);
      let parado;
      try { parado = Promise.resolve(parar({ filho, unidade, escopo: comando.comando === "systemd-run", env: comando.env })); } catch { parado = Promise.resolve(); }
      parado.catch(() => {}).then(() => { try { decidir(codigo); } catch (e) { falha(e); } });
    }));
    filho.stdin.on("error", () => {});
    if (!emFluxo) filho.stdin.end(texto);
    else {
      usuario(texto);
      try {
        aoControle({
          // With the turn running the message enters it and does not count; after `interrupt` the first one opens its own turn.
          enviar: (t, id = null) => {
            if (entradaFechada || terminou) return false;
            if (interrompendo && !contouDepois) { pendentes++; contouDepois = true; }
            usuario(t); if (comEco) aLer.push({ id, texto: t }); return true;
          },
          interromper: () => {
            if (entradaFechada || terminou) return;
            if (!INTERRUPT_GERA_RESULT) pendentes--;
            interrompendo = true; contouDepois = false;
            escrever({ type: "control_request", request_id: `interromper-${randomUUID()}`, request: { subtype: "interrupt" } });
          },
        });
      } catch { /* the caller does not bring down the child */ }
    }
    armar();
  });
}
