// Permissions of a Claude Code session (go in --settings). Without a terminal nobody answers a permission prompt
// (--permission-prompts none, --permission-mode dontAsk): what is not in `allow` is denied and Claude says what it would need.
// `deny` beats `allow`. Commit and push belong to the server (cycle.mjs): Claude only edits, so no session
// commits or pushes in restricted mode. Every released conversation (read-only repo included) runs without a sandbox, with a free shell
// (owner's decision, 01 Dec 2026; released read-only repo too): without deny or hook; the server still commits at the end (cycle.mjs).
import { dirname, join } from "node:path";
import { argumentoDoHook, listaSoLeitura, nomeDaPasta } from "./read-only.mjs";
import { TIMEOUT_DO_HOOK_S } from "./approval-wait.mjs";
import { TEMPO_DO_GANCHO_S } from "./heavy-folder.mjs";

// Released conversation (any repo, read-only included): any Bash, without deny or hook (no sandbox, owner's decision, 01 Dec 2026).
const LIVRE = ["Read", "Glob", "Grep", "Edit", "Write", "Bash"];
// Read-only repo: only the read tools (the session does not even have Bash: execution.mjs). git log/show/diff accept --output, so they do not go in.
const SOMENTE_LEITURA = ["Read", "Glob", "Grep"];
// Never read the process environment or the gh/claude config.
const SEM_SEGREDO = ["Bash(*/proc/*)", "Read(//proc/**)", "Bash(*.config/gh*)", "Read(//**/.config/gh/**)",
  // The personal WhatsApp session (ops/connections/personal-whatsapp/common.mjs): whoever has these files has the person's WhatsApp.
  "Bash(*whatsapp-pessoal*sessoes*)", "Bash(*whatsapp-pessoal*servico.json*)", "Read(//**/whatsapp-pessoal/*/sessoes/**)", "Read(//**/whatsapp-pessoal/*/servico.json)"];

// git flags that write a file or run an external program, in any subcommand. git only: `jest --outputFile` passes.
const GIT_ESCREVE = ["Bash(git *--output*)", "Bash(git *--ext-diff*)", "Bash(git *--textconv*)", "Bash(git * -o *)", "Bash(git -o *)"];
// The commit belongs to the server, like the owner (restricted mode only: read-only conversation).
const NUNCA_COMMIT = ["Bash(git add*)", "Bash(git commit*)", "Bash(git * add*)", "Bash(git * commit*)"];
const NUNCA_PUSH = ["Bash(git push:*)", "Bash(git push*)", "Bash(git * push*)", "Bash(gh pr merge:*)", "Bash(gh repo delete:*)", "Bash(gh repo archive:*)"];
// Inside a read-only repo: no gh, no push in any form (including wrapped), nothing touching the remote.
const DO_SO_LEITURA = ["Bash(*git*push*)", "Bash(gh:*)", "Bash(*gh *)", "Bash(*api.github.com*)", "Bash(git remote:*)", "Bash(git config:*)", "Bash(git * remote*)", "Bash(git * config*)"];

// `escrita`: the conversation was released by the owner (default: no, read only). Released = free shell in any repo
// (LIVRE, without deny or hook). The read-only repo keeps its deny and the hook.
// `soLeitura`: the client list (repos.soLeitura). Each of its folders is left without Edit, and the list goes to the hook through the command.
// Playwright MCP tools that run Node or read a local file: --caps only adds, so the cut is here.
// run_code_unsafe runs JS in the MCP process; file_upload and drop (paths) send any VPS file to a page.
export const NAVEGADOR_NEGADO = ["mcp__navegador__browser_run_code_unsafe", "mcp__navegador__browser_file_upload", "mcp__navegador__browser_drop"];

// One pattern per account server (composio and direct logins): Task 1.5 wires the approval hook on all of them.
export const padroesDeConexao = (conexoes) => (Array.isArray(conexoes) ? conexoes : []).map((n) => `mcp__${n}__*`);

const escaparRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const aspas = (s) => `"${s}"`;

// Connection approval hook (Task 1.5): matches every account server (composio and direct logins), in both modes.
// Without `aprovacao`, any connection throws: writing is never left without the "yes". The arguments go in the command, not in the hook input.
// `navegador`: the chat one also goes through the hook, which only asks when the agent acts alone. The card stage's own (QA), with nobody's login, stays out.
function hookDeAprovacao({ conexoes, navegador, aprovacao, node }) {
  if (!conexoes.length && !(navegador && aprovacao)) return null;
  if (!aprovacao?.script || !Array.isArray(aprovacao.args)) throw new Error("composio sem hook de aprovação");
  const args = [...aprovacao.args, "--conexoes", conexoes.join(",")];
  const matcher = `mcp__(?:${[...conexoes, ...(navegador ? ["navegador"] : [])].map(escaparRegex).join("|")})__.*`, cmd = `${aspas(node)} ${aspas(aprovacao.script)} ${args.map(aspas).join(" ")}`;
  return {
    PreToolUse: { matcher, hooks: [{ type: "command", command: `${cmd} || exit 2`, timeout: TIMEOUT_DO_HOOK_S }] },
    PostToolUseFailure: { matcher, hooks: [{ type: "command", command: cmd }] }, // fixes the usage log
  };
}

// Helpers (`subagentes` module): `helpers-hook.mjs` counts the open `Agent` per conversation, before and after each.
// In `init` the tool shows as `Task` and in `tool_use` as `Agent` (card 4 probe): the matcher catches both.
// `ajudantes.limite` (card stage only): goes to the hook as `--limite`; without it the hook uses the chat LIMITE.
function hooksDosAjudantes({ ajudantes, node }) {
  if (!ajudantes) return {};
  const cmd = [node, ajudantes.script, "--pasta", ajudantes.pasta, ...(ajudantes.limite ? ["--limite", String(ajudantes.limite)] : [])].map(aspas).join(" ");
  const h = (command) => [{ matcher: "Agent|Task", hooks: [{ type: "command", command }] }];
  return { PreToolUse: h(`${cmd} || exit 2`), PostToolUse: h(cmd), PostToolUseFailure: h(cmd) };
}

// Heavy turn (card Dev and QA): `heavy-hook.mjs` waits for the turn before a test or the browser, and returns it after. `onFailure` (Claude Code 2.1.295
// or later) also refuses when the hook overruns `timeout`, which `|| exit 2` cannot do: before it, an overrun lets the command through.
// The folder the hook and the server talk through is closed by name to the file tools. The free shell still reaches it, like the rest of the computer.
function hooksDaVez({ vez, node }) {
  if (!vez) return {};
  const cmd = [node, vez.script, "--pasta", vez.pasta].map(aspas).join(" ");
  const h = (command, extra) => [{ matcher: "Bash|PowerShell|Monitor|mcp__.*__browser_.*", hooks: [{ type: "command", command, ...extra }] }];
  return { PreToolUse: h(`${cmd} || exit 2`, { timeout: TEMPO_DO_GANCHO_S, onFailure: "block" }), PostToolUse: h(cmd), PostToolUseFailure: h(cmd) };
}
const semAPastaDaVez = (vez) => (vez ? ["Read", "Edit"].map((t) => `${t}(${dentroDe(dirname(vez.pasta))}/**)`) : []);

// `tarefas`: the tasks chat with the free terminal (esteira.terminal). The read-only one is configuracaoDoChatDeTarefas.
// `ajudantes` ({ script, pasta, limite? }) or null: with it, `Agent` goes into allow and the helper hook goes into both modes.
// `vez` ({ script, pasta }) or null: the heavy turn of a card's Dev and QA. No other session passes it.
export function configuracaoDaSessao({ repoTravado = false, soLeitura = [], escrita = false, navegador = false, vigiaNavegador = false, prospeccao = false, aprende = false, rotina = false, equipe = false, pesquisa = false, tarefas = false, conexoes = [], aprovacao = null, ajudantes = null, vez = null, node, script, reposDir }) {
  const lista = Array.isArray(conexoes) ? conexoes : [];
  const extras = [...(navegador ? ["mcp__navegador__*"] : []), ...(prospeccao ? ["mcp__prospeccao__*"] : []), ...(aprende ? ["mcp__memoria__aprender"] : []), ...(rotina ? ["mcp__rotina__propor_cron", "mcp__rotina__crons"] : []), ...(equipe ? ["mcp__equipe__perguntar_ao_agente"] : []), ...(pesquisa ? ["mcp__pesquisa__web_search", "mcp__pesquisa__web_fetch"] : []), ...(tarefas ? ["mcp__tarefas__*"] : []), ...(ajudantes ? ["Agent"] : []), ...padroesDeConexao(lista)];
  const hookConexao = hookDeAprovacao({ conexoes: lista, navegador: navegador && vigiaNavegador, aprovacao, node });
  const aj = hooksDosAjudantes({ ajudantes, node }), pesada = hooksDaVez({ vez, node });
  const juntos = (ev) => [...(hookConexao?.[ev] ? [hookConexao[ev]] : []), ...(aj[ev] ?? []), ...(pesada[ev] ?? [])];
  const pre = juntos("PreToolUse"), passou = juntos("PostToolUse"), falha = juntos("PostToolUseFailure");
  const depois = { ...aj, ...pesada, ...(passou.length && { PostToolUse: passou }), ...(falha.length && { PostToolUseFailure: falha }) };
  if (escrita) return { permissions: { allow: [...LIVRE, ...extras], deny: [...(navegador ? NAVEGADOR_NEGADO : []), ...semAPastaDaVez(vez)] }, ...(pre.length && { hooks: { ...depois, PreToolUse: pre } }) };
  const listaSL = listaSoLeitura(soLeitura);
  const semEdit = listaSL.map((s) => {
    const ub = join(reposDir, nomeDaPasta(s)).replace(/\\/g, "/");
    return `Edit(${ub.startsWith("/") ? `/${ub}` : ub}/**)`; // `//` = absolute in Claude Code rule syntax
  });
  const doUB = repoTravado ? DO_SO_LEITURA : [];
  const deny = [...NUNCA_PUSH, ...NUNCA_COMMIT, ...GIT_ESCREVE, ...SEM_SEGREDO, ...semEdit, ...doUB, "Edit", "Write", "Bash", ...(navegador ? NAVEGADOR_NEGADO : []), ...semAPastaDaVez(vez)];
  return {
    permissions: { allow: [...SOMENTE_LEITURA, ...extras], deny },
    hooks: { ...depois, PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: `"${node}" "${script}"${argumentoDoHook(listaSL)} || exit 2` }] }, ...pre] },
  };
}

// Check-only stage (card Review and Security): second lock on TOOLS_CONFERENCIA (execution.mjs), which already removes from the session every tool
// that writes or runs a command. `deny` beats `allow` and the pipeline's automatic yes, and applies to helpers too.
// `mcp__*`: --strict-mcp-config does not hold back the tools an account plugin registers (seen with the real claude, 23 Dec 2026).
export function configuracaoDaConferencia({ ajudantes = null, node }) {
  const aj = hooksDosAjudantes({ ajudantes, node });
  return {
    permissions: { allow: ["Read", "Glob", "Grep", ...(ajudantes ? ["Agent"] : [])], deny: ["Bash", "PowerShell", "Edit", "Write", "NotebookEdit", "WebFetch", "WebSearch", "mcp__*", ...SEM_SEGREDO.filter((r) => r.startsWith("Read("))] },
    ...(ajudantes && { hooks: aj }),
  };
}

// Where the engine and the account keep tokens, in any folder of the server. The account skills (~/.claude/skills) stay readable.
const SEM_TOKEN_DO_MOTOR = ["Read(//**/.env)", "Read(//**/.env.*)", "Read(//**/.credentials.json)", "Read(//**/.claude.json)", "Read(~/.claude.json)", "Read(~/.claude/projects/**/*.jsonl)", "Read(//**/.ssh/**)", "Read(~/.ssh/**)",
  "Read(//**/.git-credentials)", "Read(//**/.netrc)", "Read(//**/_netrc)", "Read(//**/GitHub CLI/**)", "Read(//**/.openclaw/**)", "Read(//**/brain-mcp-*/**)", "Read(//**/canal-interno.json)", "Read(//dev/fd/**)"];

// The Developer chat that looks after tasks, with the terminal off: only reads, and changes go to the team through the tarefa_* tools. `deny` beats `allow` and
// applies to helpers too. Connections keep the approval hook the session already had. The allow `Read` opens the whole server:
// `estado/` and `config/` of `raiz` belong to the system (PASTAS_INTERNAS, ops/common/paths.mjs) and hold the engine tokens.
export function configuracaoDoChatDeTarefas({ raiz, ...sessao }) {
  const base = configuracaoDaSessao({ ...sessao, escrita: false }), daRaiz = ["estado/**", "config/**", ".env"].map((p) => `Read(${dentroDe(raiz)}/${p})`);
  return { ...base, permissions: { allow: [...base.permissions.allow, "mcp__tarefas__*"], deny: [...new Set([...base.permissions.deny, "PowerShell", "NotebookEdit", ...SEM_TOKEN_DO_MOTOR, ...daRaiz])] } };
}

// Stage of a chat card before the owner approves the plan: the request may have come from a text the chat read, and nobody confirmed it. No
// terminal, network or MCP (a connection may have a remote terminal); writing is not in allow: folder-only.mjs decides, in the hook and the dashboard.
// `disableSkillShellExecution`: a skill's text may carry a command to run on open. The card folder is in estado/, so here the
// token files are denied one by one.
export function configuracaoDoPlano({ ajudantes = null, node, hook, pasta, raiz }) {
  const aj = hooksDosAjudantes({ ajudantes, node }), daRaiz = ["estado/*.json", "estado/*.log", "estado/conexoes/**", "estado/delegacoes/**", "estado/backups/**", "estado/claude-code/**", "estado/turnos-do-chat/**", "config/**", ".env"];
  const trava = { matcher: "Write|Edit|MultiEdit|NotebookEdit|Bash|PowerShell|Monitor|WebFetch|WebSearch|mcp__.*", hooks: [{ type: "command", command: `${[node, hook, "--pasta", pasta].map(aspas).join(" ")} || exit 2` }] };
  return {
    permissions: {
      allow: ["Read", "Glob", "Grep", ...(ajudantes ? ["Agent"] : [])],
      deny: ["Bash", "PowerShell", "NotebookEdit", "WebFetch", "WebSearch", "mcp__*", ...SEM_SEGREDO.filter((r) => r.startsWith("Read(")), ...SEM_TOKEN_DO_MOTOR, ...daRaiz.map((p) => `Read(${dentroDe(raiz)}/${p})`)],
    },
    hooks: { ...aj, PreToolUse: [trava, ...(aj.PreToolUse ?? [])] },
    disableSkillShellExecution: true,
  };
}

// `claude` session of an event routine (PR review with nobody watching; Task 2.3). Only reading and Bash, and Bash goes
// through `routine-hook.mjs` (classificar): reading passes, the rest asks for the owner's "yes" or denies. `deny` beats `allow`.
// Read/Glob/Grep do not go into `allow`: reading in cwd and the --add-dir folders already applies, and a loose `Read` would open the whole server.
// `args` is an object with the hook arguments; the function quotes each value (the hook's `sh -c` can read nothing from them).
// `args.raiz` is the workspace: its `config/` is denied.
// The routine's claude has GH_TOKEN in the environment. Read/Glob/Grep do not go through the hook: --restricted already keeps them to cwd and the
// --add-dirs (15 Dec probe, Claude Code 2.1.347: outside them it denies even with allow). These rules are the second layer, for a
// --too wide add-dir: in both forms (`//` absolute with `**`, and `~`), which the probe saw work for Read, Glob and Grep.
const SEM_SEGREDO_DA_ROTINA = ["Read(//**/.env)", "Read(//**/.env.*)", "Read(//**/.claude/**)", "Read(//**/.claude-contas/**)", "Read(//**/.ssh/**)",
  "Read(~/.claude/**)", "Read(~/.claude-contas/**)", "Read(~/.ssh/**)", "Read(~/.config/gh/**)", "Read(//**/GitHub CLI/**)", "Read(//dev/fd/**)",
  "Read(~/.git-credentials)", "Read(//**/.git-credentials)", "Read(~/.netrc)", "Read(//**/.netrc)",
  "Bash(*/.env)", "Bash(*/.env *)", "Bash(* .env)", "Bash(* .env *)", "Bash(.env*)", "Bash(*.claude/*)", "Bash(*.claude-contas*)", "Bash(*.ssh/*)",
  "Bash(*.git-credentials*)", "Bash(*.netrc*)", "Bash(*/dev/fd/*)"];
const SEM_REDE_E_AJUDANTE = ["WebFetch", "WebSearch", "Agent", "Task", "NotebookEdit"];
const SEM_TOKEN = ["Bash(gh auth*)", "Bash(*GH_TOKEN*)", "Bash(*GITHUB_TOKEN*)", "Bash(printenv*)", "Bash(env)"];

// POSIX single quote: nothing inside it is read by the shell ($(...), backtick, ;, ", \). Refuses empty and control characters.
const aspaSimples = (v, nome) => {
  if (typeof v !== "string" || v === "" || /\p{Cc}/u.test(v)) throw new Error(`configuracaoDaRotina: ${nome} vazio, sem texto ou com caractere de controle`);
  return `'${v.replaceAll("'", "'\\''")}'`;
};
const ARGS_DA_ROTINA = ["raiz", "entrada", "sessao", "cron", "cwd", "cabeca", "repo", "pr"];
const ARGS_OPCIONAIS = new Set(["cabeca", "repo", "pr"]);

// Fixed start of the hook command: without the token in the environment (the hook only classifies and opens the request; it does not use the GH_TOKEN the
// routine's claude inherited), node, the script and the root. `rodarRotina` checks the settings against it.
export const prefixoDoHookDaRotina = ({ node, hook, raiz }) => `env -u GH_TOKEN -u GITHUB_TOKEN ${aspaSimples(node, "node")} ${aspaSimples(hook, "hook")} --raiz ${aspaSimples(raiz, "raiz")}`;

// `args`: object { raiz, entrada, sessao, cron, cwd, cabeca?, repo?, pr? }; the function builds `--k 'v'` in a fixed order.
export function configuracaoDaRotina({ node, hook, args }) {
  if (!args || typeof args !== "object") throw new Error("configuracaoDaRotina: args é um objeto");
  const fora = Object.keys(args).find((k) => !ARGS_DA_ROTINA.includes(k));
  if (fora) throw new Error(`configuracaoDaRotina: argumento desconhecido ${fora}`);
  const linha = ARGS_DA_ROTINA.filter((k) => k !== "raiz").filter((k) => !(ARGS_OPCIONAIS.has(k) && (args[k] === undefined || args[k] === null))).map((k) => `--${k} ${aspaSimples(String(args[k] ?? ""), k)}`).join(" ");
  const raiz = args.raiz;
  const dir = typeof raiz === "string" && raiz ? raiz.replace(/\\/g, "/").replace(/\/+$/, "") : null;
  const comandoDoHook = `${prefixoDoHookDaRotina({ node, hook, raiz: String(args.raiz ?? "") })} ${linha}`;
  const doConfig = dir ? [`Read(${dir.startsWith("/") ? `/${dir}` : dir}/config/**)`, `Bash(*${dir}/config*)`] : []; // `//` = absoluto
  return {
    permissions: {
      allow: ["Bash"],
      deny: ["Edit", "Write", ...SEM_REDE_E_AJUDANTE, ...NUNCA_PUSH, ...NUNCA_COMMIT, ...GIT_ESCREVE, ...SEM_SEGREDO, ...SEM_SEGREDO_DA_ROTINA, ...doConfig, ...SEM_TOKEN],
    },
    hooks: {
      PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: `${comandoDoHook} || exit 2`, timeout: TIMEOUT_DO_HOOK_S }] }],
      PostToolUseFailure: [{ matcher: "Bash", hooks: [{ type: "command", command: comandoDoHook }] }], // fixes the usage log
    },
  };
}

// The owner's chat with the Prospecting agent: reads the brain, writes only in the agent folder, has no terminal. Starts from the
// released session (the connection approval hook and the helper one come from it) and swaps allow: no `Bash`, with `Edit`/`Write`
// only in `<agentFolder>/**` (`//` = absolute). `deny` beats `allow`: a loose Edit does NOT go into deny, or it would deny the folder.
// `webNativa: false` (the model is not Claude): Claude Code's search comes back empty as if it had worked; only the `pesquisa` MCP stays.
// `mcp` (module on): adds the `prospeccao_agente` MCP tools. Secrets, config/ and .env stay denied for reading and writing.
// `//` = absolute. On Windows `C:/x` becomes `//c/x` (the form Claude Code expects for the drive letter).
const dentroDe = (p) => {
  const d = String(p).replace(/\\/g, "/").replace(/\/+$/, "");
  const unidade = /^([A-Za-z]):(\/.*)?$/.exec(d);
  if (unidade) return `//${unidade[1].toLowerCase()}${unidade[2] ?? ""}`;
  return d.startsWith("/") ? `/${d}` : d;
};
const WEB_NATIVA = ["WebFetch", "WebSearch"];
export function configuracaoDoAgenteProspeccao({ pastaDoAgente, raiz, mcp = false, webNativa = true, ...sessao }) {
  if (typeof pastaDoAgente !== "string" || !pastaDoAgente || typeof raiz !== "string" || !raiz) throw new Error("configuracaoDoAgenteProspeccao: falta pastaDoAgente e raiz");
  const base = configuracaoDaSessao({ ...sessao, escrita: true });
  const pasta = dentroDe(pastaDoAgente), cfg = dentroDe(raiz);
  const allow = [...base.permissions.allow.filter((r) => !["Bash", "Edit", "Write"].includes(r)), `Edit(${pasta}/**)`, `Write(${pasta}/**)`, ...(webNativa ? WEB_NATIVA : []), ...(mcp ? ["mcp__prospeccao_agente__*"] : [])];
  // AGENTE.md becomes the system of the next turn: the agent does not rewrite it (deny beats the folder's allow).
  const proibido = ["Edit", "Write"].flatMap((t) => [`${t}(${pasta}/AGENTE.md)`, `${t}(${cfg}/config/**)`, `${t}(//**/.env)`, `${t}(//**/.env.*)`, `${t}(//**/.claude/**)`]);
  const deny = [...new Set([...base.permissions.deny, "Bash", "NotebookEdit", ...(webNativa ? [] : WEB_NATIVA), ...SEM_SEGREDO, ...SEM_SEGREDO_DA_ROTINA, `Read(${cfg}/config/**)`, "Read(./config/**)", "Read(./.env)", "Read(./.env.*)", ...proibido])];
  return { ...base, permissions: { allow, deny } };
}

// AGENTE.md becomes the system of the next turn: the agent writes in its folder, except that file (deny beats allow).
// Only applies to Edit and Write; whoever has Bash still reaches the file, and the sync rewrites it from the registry.
export function semReescreverOAgente(settings, pasta) {
  const regras = ["Edit", "Write"].map((t) => `${t}(${dentroDe(pasta)}/AGENTE.md)`);
  return { ...settings, permissions: { ...settings.permissions, deny: [...new Set([...(settings.permissions?.deny ?? []), ...regras])] } };
}

// Agent that does not see all projects (ops/company/agent-projects.mjs), on top of the session it would already have: files only in the cut
// worktree (`cwd`), in its folder and in the conversation's temporary one, and Bash only inside the Claude Code box. The profile of one who sees all
// does not come through here.
// `caixa: false` (machine without bubblewrap): no Bash at all. `gitDoClone`: the git of the conversation repo when it is not the brain, which
// Bash reads and does not write. `lidas`: the folders of the chosen skill and project. `extras`: what Bash needs to read from home (its node).
// - In the box the home, the workspace, the clones and temporaries vanish, and the conversation folders come back one by one. The brain `.git`, the
//   Claude sessions, .env and the keys stay behind that. In a worktree Claude Code opens the clone's git by itself: so it and the
//   brain's are closed by name too.
// - `/run` has the Docker and user systemd sockets, which would run commands outside the box.
// - The network goes out through the Claude Code proxy, which does not reach this computer (dashboard, gateway, database).
// - Without a box at command time it does not run (`failIfUnavailable`), nor outside it (`allowUnsandboxedCommands`).
const SO_DE_FORA = ["localhost", "*.localhost", "127.0.0.1", "0.0.0.0", "[::1]", "169.254.169.254", "host.docker.internal"];
const DO_PROVEDOR = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN", "GH_TOKEN", "GITHUB_TOKEN"];
export function configuracaoDoRestrito(settings, { cwd, pasta, tmp, raiz, reposDir, caixa, lidas = [], gitDoClone = null, extras = [] }) {
  for (const [nome, v] of Object.entries({ cwd, pasta, raiz, reposDir, ...(caixa && { tmp }) })) if (typeof v !== "string" || !v) throw new Error(`configuracaoDoRestrito: falta ${nome}`);
  const barra = (p) => String(p).replace(/\\/g, "/").replace(/\/+$/, ""), limpas = (ps) => [...new Set(ps.filter(Boolean).map(barra))];
  const { allow = [], deny = [] } = settings.permissions ?? {}, dele = [cwd, pasta, tmp].filter(Boolean), dentro = (tools, ps) => ps.flatMap((p) => tools.map((t) => `${t}(${dentroDe(p)}/**)`));
  const gits = limpas([`${barra(cwd)}/.git`, `${barra(raiz)}/.git`, gitDoClone]);
  const daRaiz = [".git/**", ".env", ".env.*", "estado/**", "config/**"].map((p) => `Read(${dentroDe(raiz)}/${p})`);
  return {
    ...settings,
    permissions: {
      ...settings.permissions,
      allow: [...allow.filter((r) => !["Read", "Glob", "Grep", "Edit", "Write", "Bash"].includes(r)), ...dentro(["Edit", "Write"], dele), ...(caixa ? ["Bash"] : [])],
      deny: [...new Set([...deny, "NotebookEdit", "PowerShell", "Monitor", ...(caixa ? [] : ["Bash"]), ...daRaiz, ...["Edit", "Write"].flatMap((t) => [`${t}(${dentroDe(cwd)}/.git)`, `${t}(${dentroDe(cwd)}/.git/**)`])])],
      blockReadsOutsideWorkingDirectories: true, blockWritesOutsideWorkingDirectories: true,
    },
    disableSkillShellExecution: true, // the skill text would run a command on open
    ...(caixa && { sandbox: {
      enabled: true, failIfUnavailable: true, allowUnsandboxedCommands: false, autoAllowBashIfSandboxed: false, excludedCommands: [],
      filesystem: {
        denyRead: limpas(["~", raiz, reposDir, "/tmp", "/var/tmp", "/run", "/var/log", `${barra(raiz)}/.git`]),
        allowRead: limpas([...dele, ...lidas, ...extras, gitDoClone]),
        allowWrite: limpas(dele),
        denyWrite: gits,
      },
      credentials: { envVars: DO_PROVEDOR.map((name) => ({ name, mode: "deny" })) },
      network: { allowedDomains: ["*"], deniedDomains: SO_DE_FORA },
    } }),
  };
}

// Folders the chat only reads (the --add-dir of the chosen skill and project: site/server/conversation-context.mjs). Edit and Write
// in them go to `deny`, which beats the released session's `allow`. Without folders, the settings come back as they came.
export function soLeituraEm(settings, pastas = []) {
  if (!pastas.length) return settings;
  const regras = pastas.flatMap((p) => ["Edit", "Write"].map((t) => `${t}(${dentroDe(p)}/**)`));
  return { ...settings, permissions: { ...settings.permissions, deny: [...new Set([...(settings.permissions?.deny ?? []), ...regras])] } };
}

// Matching model of `Bash(...)`: `prefix:*` matches a command starting with it; `*` anywhere else is a wildcard.
// A compound command (&&, ||, ;, |) is evaluated piece by piece, and also whole (so wide wildcards catch `bash -c "..."`).
// It is only a coverage proof for our tests; Claude Code is what really applies it.
const trechos = (c) => c.split(/&&|\|\||;|\||\n/).map((t) => t.trim()).filter(Boolean);
const escapar = (s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
function casa(especificacao, trecho) {
  if (especificacao.endsWith(":*")) { const p = especificacao.slice(0, -2); return trecho === p || trecho.startsWith(p + " "); }
  if (!especificacao.includes("*")) return trecho === especificacao;
  return new RegExp(`^${especificacao.split("*").map(escapar).join(".*")}$`, "s").test(trecho);
}
const bash = (regras) => regras.map((r) => /^Bash\((.*)\)$/s.exec(r)?.[1]).filter((r) => r !== undefined);
// `Bash` without parentheses is the whole tool: matches any command.
export const regraNega = (deny, comando) => { if (deny.includes("Bash")) return true; const es = bash(deny); return [comando, ...trechos(comando)].some((t) => es.some((e) => casa(e, t))); };
export const regraPermite = (allow, comando) => { const es = bash(allow); const ts = trechos(comando); return ts.length > 0 && (allow.includes("Bash") || ts.every((t) => es.some((e) => casa(e, t)))); };

// Restricted mode (prospecting runs): only the run's MCP tools. `--tools ""` already removes the built-ins; deny is the second lock.
export const INTERNAS = ["Bash", "Read", "Edit", "Write", "Glob", "Grep", "WebFetch", "WebSearch", "Skill", "Agent", "Task", "NotebookEdit", "TodoWrite"];
export function configuracaoRestrita(tools) {
  return { permissions: { allow: tools, deny: INTERNAS } };
}
