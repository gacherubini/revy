#!/usr/bin/env node
// Registers the gateway, dashboard, tunnel, timer, watchdog, daily summary and backup in the system
// scheduler, so they start on their own and come back if they fall. The installer is Windows (Scheduled Tasks); in
// local mode (cliente.json with `local`) it also registers on macOS (launchd) and Linux (systemd
// --user). Outside local mode, on macOS and Linux `plists` and `units` generate the launchd and
// systemd files pointing to `service.mjs rodar <name>`, and the human loads them.
//
//   gateway   at logon and every minute; with it up the new run is ignored, so
//             whoever fell comes back within a minute
//   painel    like the gateway: at logon and every minute, a single instance
//   tunel     like the gateway. On Linux only goes in with cloudflared and TUNNEL_TOKEN in .env (the
//             owner's tunnel, Cloudflare dashboard token, without config.yml); on Windows, with
//             cloudflared and ~/.cloudflared/config.yml (Resources/painel-publico.md)
//   timer     fast run every minute: routines on time, resuming after the "yes", proposal notice,
//             copy of Telegram conversations to the dashboard, cleanup of the conversation idle for 2 h and compaction of the big one
//   timer-lento  slow run every 15 minutes: sync, permissions, expire, git, search
//   vigia     every 5 minutes
//   resumo    once a day (default 08:00)
//   backup    once a day (default 02:30); PC off at the time, runs when it turns on
//   deploy    Linux only (VPS), every minute: pulls main and restarts only what changed (ops/operations/deploy.mjs)
//   whatsapp-pessoal  without own schedule: the dashboard starts it when someone connects their WhatsApp and the timer restarts it
//             (`subir`) while someone is connected; with nobody, it exits by itself and costs nothing
//
// The tasks run in the session of the user who installed, without a stored password: they only exist
// with them logged in. For the PC to come back on its own after a power cut, turn on Windows
// automatic logon. Each task calls `service.mjs rodar <name>` through headless conhost
// --(no window), and that step loads .env, puts Git Bash at the front
// of PATH (System32's `bash` is WSL) and writes output to
// .git/brain-servico-<name>.log, outside git and out of the agents' reach.
//
// Usage:
//   node ops/operations/service.mjs instalar [--dry-run] [--xml] [--backup HH:MM] [--resumo HH:MM]
//   node ops/operations/service.mjs remover [--dry-run]
//   node ops/operations/service.mjs estado
//   node ops/operations/service.mjs reiniciar [name...]   kills the tree and starts again (default: gateway, painel, tunel)
//   node ops/operations/service.mjs plists [--saida <dir>]   macOS: writes the launchd plists (default estado/launchd/) and prints the launchctl commands; loads nothing
//   node ops/operations/service.mjs units [--saida <dir>]    Linux: writes the systemd --user units (default estado/systemd/) and prints the commands; loads nothing
//   node ops/operations/service.mjs rodar <name>       what each task calls; not for hand use
//   options: --raiz <dir>
import { spawnSync } from "node:child_process";
import { closeSync, existsSync, mkdtempSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, writeSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, posix, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { mkdirSync } from "node:fs";
import { escapar, gravarAtomico, dormirParado } from "../common/util.mjs";
import { pastaDeEstado } from "../approval/crons.mjs";
import { ambienteLocal, comNaFrenteDoPath } from "../common/local-environment.mjs";
import { ambienteComRaizes, raizDoMotor, raizDoWorkspace } from "../common/roots.mjs";
import { lerCliente, perfilDoOpenClaw } from "../common/client.mjs";
import { temUnitDeFora, UNIT_DE_FORA, unitDeFora } from "../prospecting/external-service.mjs";
import { fuso } from "../common/timezone.mjs";

// The OpenClaw profile of this workspace's services. On a local installation it is only cliente.json's: the shell BRAIN_PERFIL
// may belong to another brain of the same computer, and stopping or starting by it would hit the other's gateway.
const perfilDosServicos = (raiz, ambiente) => {
  const { local, perfil } = lerCliente(raiz);
  return local ? (perfil ?? "") : perfilDoOpenClaw({ env: ambiente, raiz });
};

const LOG_MAX_BYTES = 5 * 1024 * 1024;
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;

// What each service runs. The first bash and node argument is an engine script (becomes an absolute path in `rodar`;
// the cwd is the workspace). `bash: true` is a Git Bash script; `cloudflared: true`
// is the tunnel (on Windows reads config.yml, on Linux the TUNNEL_TOKEN of .env); `direto` is a program
// called as is (the Linux virtual screen, the container's Caddy); the rest is node with .env.
export const SERVICOS = {
  gateway: { bash: true, args: ["ops/agent/gateway.sh"] },
  painel: { args: ["site/server/server.mjs"] },
  tunel: { cloudflared: true, args: ["tunnel", "--no-autoupdate", "run"] },
  dominio: { direto: "caddy", args: ["run", "--config", "/etc/caddy/Caddyfile"] }, // container only: ops/docker/Caddyfile
  xvfb: { direto: "Xvfb", args: [":99", "-screen", "0", "1440x900x24"] },
  novnc: { bash: true, args: ["ops/operations/novnc.sh"] },
  navegador: { args: ["ops/operations/browser-vps.mjs"] },
  timer: { args: ["ops/operations/timer.mjs", "--parte", "rapida"] },
  "timer-lento": { args: ["ops/operations/timer.mjs", "--parte", "lenta"] },
  vigia: { args: ["ops/operations/watchdog.mjs"] },
  resumo: { args: ["ops/operations/watchdog.mjs", "resumo"] },
  backup: { args: ["ops/operations/backup.mjs"] },
  deploy: { args: ["ops/operations/deploy.mjs"] },
  "whatsapp-pessoal": { args: ["ops/connections/personal-whatsapp/service.mjs"] },
  prospeccao: { args: ["ops/prospecting/service.mjs"] },
};

// What runs on a local installation (the PC of whoever has no VPS): no tunnel and no summary. Backup goes in the timer's slow run (backupLocal).
export const CONJUNTO_LOCAL = Object.freeze(["gateway", "painel", "timer", "timer-lento", "vigia", "whatsapp-pessoal"]);
// Prospecting does not go to the local installation: it belongs to the seller's server (unit on the VPS).

// When each runs. Does not depend on the system: xmlDaTarefa translates to the scheduler.
// `limiteMin` kills the hung run, which with "ignore the new one" would hold all the following.
export function montarTarefas({ backup = "02:30", resumo = "08:00", tunel = false, comResumo = process.env.BRAIN_RESUMO !== "off", local = false } = {}) {
  for (const h of [backup, resumo]) if (!HORA.test(h)) throw new Error(`horário inválido: ${h} (use HH:MM)`);
  const tarefas = [
    { nome: "gateway", descricao: "Gateway do OpenClaw no perfil do brain. Volta em até um minuto se cair.", noLogon: true, aCadaMin: 1 },
    { nome: "painel", descricao: "Painel do brain. Volta em até um minuto se cair.", noLogon: true, aCadaMin: 1 },
    ...(tunel ? [{ nome: "tunel", descricao: "Túnel da Cloudflare até o painel. Volta em até um minuto se cair.", noLogon: true, aCadaMin: 1 }] : []),
    { nome: "timer", descricao: "Rodada rápida do timer: rotinas no horário e retomada depois do sim.", aCadaMin: 1, limiteMin: 70 },
    { nome: "timer-lento", descricao: "Rodada lenta do timer: sincronizar, expirar, git-sync, busca e permissões.", aCadaMin: 15, limiteMin: 60 },
    { nome: "vigia", descricao: "Confere o gateway, o timer e o backup; alerta no Telegram (ou por email).", aCadaMin: 5, limiteMin: 10 },
    ...(comResumo ? [{ nome: "resumo", descricao: "Resumo do dia no Telegram (ou por email).", diarioAs: resumo, limiteMin: 10 }] : []),
    { nome: "backup", descricao: "Backup noturno da pasta de estado do OpenClaw.", diarioAs: backup, limiteMin: 60 },
    // Without trigger: the dashboard or timer fires it.
    { nome: "whatsapp-pessoal", descricao: "WhatsApp pessoal: só roda com alguém conectado; o painel e o timer o ligam." },
    { nome: "prospeccao", descricao: "Prospecção: só roda com um agente conectado; o painel e o timer a ligam." },
  ];
  return local ? tarefas.filter((t) => CONJUNTO_LOCAL.includes(t.nome)) : tarefas;
}

// Where Git for Windows bash is. Never the PATH one: on Windows it is usually WSL.
// The desktop app brings its own bash (MinGit) and says where through BRAIN_BASH.
export function acharBash({ ambiente = process.env, existe = existsSync, plataforma = process.platform } = {}) {
  if (plataforma !== "win32") return "bash";
  if (ambiente.BRAIN_BASH && existe(ambiente.BRAIN_BASH)) return ambiente.BRAIN_BASH;
  const candidatos = [ambiente.ProgramFiles, ambiente["ProgramFiles(x86)"], ambiente.LOCALAPPDATA && join(ambiente.LOCALAPPDATA, "Programs")].filter(Boolean).map((p) => join(p, "Git", "bin", "bash.exe"));
  // Git installed elsewhere: the git.exe on PATH is in <Git>\cmd.
  const chave = Object.keys(ambiente).find((k) => k.toUpperCase() === "PATH");
  for (const pasta of (chave ? ambiente[chave] : "").split(";").filter(Boolean)) {
    if (existe(join(pasta, "git.exe"))) candidatos.push(resolve(pasta, "..", "bin", "bash.exe"));
  }
  return candidatos.find((c) => existe(c)) ?? null;
}

// The installer's cloudflared (winget/MSI) or the PATH one.
export function acharCloudflared({ ambiente = process.env, existe = existsSync, plataforma = process.platform } = {}) {
  const exe = plataforma === "win32" ? "cloudflared.exe" : "cloudflared";
  const separador = plataforma === "win32" ? ";" : ":";
  const chave = Object.keys(ambiente).find((k) => k.toUpperCase() === "PATH");
  const candidatos = [ambiente["ProgramFiles(x86)"], ambiente.ProgramFiles].filter(Boolean).map((p) => join(p, "cloudflared", exe));
  for (const pasta of (chave ? ambiente[chave] : "").split(separador).filter(Boolean)) candidatos.push(join(pasta, exe));
  return candidatos.find((c) => existe(c)) ?? null;
}

function abrirLog(raiz, nome) {
  const arquivo = join(pastaDeEstado(raiz), `brain-servico-${nome}.log`);
  try {
    // Only rotates when a run starts; the gateway log grows while it is up.
    if (statSync(arquivo).size > LOG_MAX_BYTES) renameSync(arquivo, arquivo + ".1");
  } catch {
    // first use
  }
  return { fd: openSync(arquivo, "a"), arquivo };
}

// Runs a service in the foreground and returns the exit code. It is what the scheduled task calls.
// `executar(command, args, options)` is spawnSync; tests pass a fake.
export function rodar(nome, { raiz, motor = raizDoMotor(), node = process.execPath, ambiente = process.env, bash = acharBash({ ambiente }), cloudflared = acharCloudflared({ ambiente }), agora = Date.now(), executar = spawnSync } = {}) {
  const servico = SERVICOS[nome];
  if (!servico) throw new Error(`serviço desconhecido: ${nome} (use ${Object.keys(SERVICOS).join(", ")})`);
  const { fd: log, arquivo } = abrirLog(raiz, nome);
  try {
    writeSync(log, `--- ${new Date(agora).toISOString()} ${nome}\n`);
    if (servico.cloudflared && !cloudflared) {
      writeSync(log, "cloudflared não encontrado: instale com winget install Cloudflare.cloudflared\n");
      return 1;
    }
    if (!bash) {
      writeSync(log, "Git Bash não encontrado: instale o Git for Windows\n");
      return 1;
    }
    // On a local installation, model key and OpenClaw path only from the workspace .env.
    const { local } = lerCliente(raiz);
    let env = ambienteComRaizes(raiz, { env: local ? ambienteLocal(raiz, { ambiente }) : ambiente, motor });
    // The child uses this installation's profile (gateway.sh, timer and dashboard talk to the same ~/.openclaw-<profile>).
    const perfil = perfilDosServicos(raiz, ambiente);
    if (perfil) env.BRAIN_PERFIL = perfil;
    else if (local) delete env.BRAIN_PERFIL;
    // ops/operations/timer.mjs calls `bash ops/agent/gateway.sh` by PATH: Git's has to come before System32's.
    // On a local installation the service node comes first: gateway.sh and openclaw find node by PATH,
    // and the system one may be another (older).
    const naFrente = [
      ...(local ? [dirname(node)] : []),
      ...(bash !== "bash" ? [dirname(bash), resolve(dirname(bash), "..", "usr", "bin")] : []),
    ];
    if (naFrente.length) env = comNaFrenteDoPath(env, naFrente);
    // Git Bash does not write to a handle node opened append-only: the output vanished and
    // gateway.sh's `set -e` exited with 1 on the first echo. bash itself opens the log with >>.
    if (servico.bash) env.BRAIN_SERVICO_LOG = arquivo;
    const [script, ...resto] = servico.args;
    // Git Bash receives the script with forward slashes (the Windows path would come with "\").
    const doMotor = [servico.bash ? barra(join(motor, ...script.split("/"))) : join(motor, ...script.split("/")), ...resto];
    const [comando, args] = servico.bash
      ? [bash, ["-c", "exec bash \"$@\" >>\"$BRAIN_SERVICO_LOG\" 2>&1", nome, ...doMotor]]
      : servico.cloudflared ? [cloudflared, servico.args]
      : servico.direto ? [servico.direto, servico.args] : [node, ["--env-file=.env", ...doMotor]];
    // Only the app's dashboard reads standard input: through it the app sends the hash of the entry tickets (site/server/ticket.mjs).
    const entrada = nome === "painel" && env.BRAIN_SUPERVISOR === "desktop" ? 0 : "ignore";
    const r = executar(comando, args, { cwd: raiz, env, stdio: [entrada, log, log], windowsHide: true });
    if (r.error) writeSync(log, `não rodou: ${r.error.code ?? "erro"}\n`);
    return r.status ?? 1;
  } finally {
    closeSync(log);
  }
}

const xml = (texto) => String(texto).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const entreAspas = (caminho) => `"${caminho}"`;

// The line the task runs: conhost --headless gives node a windowless console.
export function acaoDaTarefa(nome, { raiz, motor = raizDoMotor(), node, conhost }) {
  return { comando: conhost, argumentos: ["--headless", entreAspas(node), entreAspas(join(motor, "ops", "operations", "service.mjs")), "rodar", nome, "--raiz", entreAspas(raiz)].join(" "), pasta: raiz };
}

// The task definition in Windows Task Scheduler format (schtasks /Create /XML).
export function xmlDaTarefa(tarefa, { raiz, motor = raizDoMotor(), node, conhost, usuario }) {
  const acao = acaoDaTarefa(tarefa.nome, { raiz, motor, node, conhost });
  const gatilhos = [];
  if (tarefa.noLogon) gatilhos.push(`    <LogonTrigger>\n      <Enabled>true</Enabled>\n      <UserId>${xml(usuario)}</UserId>\n    </LogonTrigger>`);
  // Start in the past and endless repetition: applies from now on, and after each restart.
  if (tarefa.aCadaMin) gatilhos.push(`    <TimeTrigger>\n      <Repetition>\n        <Interval>PT${tarefa.aCadaMin}M</Interval>\n        <StopAtDurationEnd>false</StopAtDurationEnd>\n      </Repetition>\n      <StartBoundary>2026-01-01T00:00:00</StartBoundary>\n      <Enabled>true</Enabled>\n    </TimeTrigger>`);
  if (tarefa.diarioAs) gatilhos.push(`    <CalendarTrigger>\n      <StartBoundary>2026-01-01T${tarefa.diarioAs}:00</StartBoundary>\n      <Enabled>true</Enabled>\n      <ScheduleByDay>\n        <DaysInterval>1</DaysInterval>\n      </ScheduleByDay>\n    </CalendarTrigger>`);
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>${xml(tarefa.descricao)} Gerada por ops/operations/service.mjs.</Description>
  </RegistrationInfo>
  <Triggers>
${gatilhos.join("\n")}
  </Triggers>
  <Principals>
    <Principal id="Author">
      <UserId>${xml(usuario)}</UserId>
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>false</Hidden>
    <RunOnlyIfIdle>false</RunOnlyIfIdle>
    <WakeToRun>false</WakeToRun>
    <ExecutionTimeLimit>${tarefa.limiteMin ? `PT${tarefa.limiteMin}M` : "PT0S"}</ExecutionTimeLimit>
    <Priority>6</Priority>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>${xml(acao.comando)}</Command>
      <Arguments>${xml(acao.argumentos)}</Arguments>
      <WorkingDirectory>${xml(acao.pasta)}</WorkingDirectory>
    </Exec>
  </Actions>
</Task>
`;
}

// Always the System32 executable: in Git Bash, `whoami` is MSYS's and returns the name without the machine.
export function executarDeVerdade(comando, args) {
  if (process.platform !== "win32") {
    const r = spawnSync(comando, args, { encoding: "utf8" });
    return { status: r.status ?? 1, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
  }
  const sys32 = join(process.env.SystemRoot ?? "C:\\Windows", "System32");
  const exe = comando === "powershell" ? join(sys32, "WindowsPowerShell", "v1.0", "powershell.exe") : join(sys32, comando + ".exe");
  const r = spawnSync(exe, args, { encoding: "utf8", windowsHide: true });
  return { status: r.status ?? 1, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}

const exigirWindows = (plataforma) => {
  if (plataforma !== "win32") throw new Error("só o Windows tem instalador; em Linux use `service.mjs units` (systemd) e no macOS `service.mjs plists` (launchd)");
};
const linhaDe = (args) => ["schtasks", ...args.map((a) => (/\s/.test(a) ? entreAspas(a) : a))].join(" ");

// Registers the tasks and starts the gateway. With `seco`, only returns what it would do: writes no file and
// registers nothing (`whoami` runs, it is read-only). Returns { passos, avisos, xmls }; throws on the first failure.
export function instalar({ raiz, motor = raizDoMotor(), seco = false, horarios, node = process.execPath, ambiente = process.env, plataforma = process.platform, existe = existsSync, executar = executarDeVerdade, pastaDosXml, casa = homedir(), uid = process.getuid?.() ?? 501, dormir = dormirParado }) {
  const local = lerCliente(raiz).local;
  if (local && plataforma === "darwin") return instalarMac({ raiz, motor, node, seco, executar, casa, uid, dormir });
  if (local && plataforma === "linux") return instalarLinux({ raiz, motor, node, seco, executar, casa });
  exigirWindows(plataforma);
  const avisos = [];
  // The tunnel only goes in when assembled: without config.yml it does not know where to point. Never on a local installation:
  // the PC's cloudflared and config.yml may belong to another installation.
  const tunel = !local && Boolean(acharCloudflared({ ambiente, existe, plataforma })) && existe(join(casa, ".cloudflared", "config.yml"));
  if (!existe(join(raiz, ".env"))) avisos.push("falta o .env na raiz: as tarefas vão falhar até ele existir");
  if (!acharBash({ ambiente, existe, plataforma })) avisos.push("Git Bash não encontrado: o gateway e os crons não rodam sem o Git for Windows");
  const quem = executar("whoami", local ? ["/user", "/fo", "csv", "/nh"] : []);
  // Local: the SID, which is ASCII. The accented name would arrive broken (whoami writes in the console code page).
  const usuario = local ? (quem.stdout.match(/"(S-[\d-]+)"\s*$/)?.[1] ?? "") : quem.stdout.trim();
  if (quem.status !== 0 || !usuario) throw new Error("não descobri o usuário (whoami falhou)");
  const conhost = join(ambiente.SystemRoot ?? "C:\\Windows", "System32", "conhost.exe");
  const pasta = seco ? "<pasta temporária>" : (pastaDosXml ?? mkdtempSync(join(tmpdir(), "brain-servico-")));
  const passos = [];
  const xmls = {};
  try {
    for (const tarefa of montarTarefas({ ...horarios, tunel, local })) {
      const arquivo = join(pasta, `${tarefa.nome}.xml`);
      xmls[tarefa.nome] = xmlDaTarefa(tarefa, { raiz, motor, node, conhost, usuario });
      const args = ["/Create", "/TN", UNIT_PREFIXO(raiz) + tarefa.nome, "/XML", arquivo, "/F"];
      passos.push({ tarefa, acao: acaoDaTarefa(tarefa.nome, { raiz, motor, node, conhost }), linha: linhaDe(args) });
      if (seco) continue;
      // schtasks reads UTF-16 with BOM; in UTF-8 it refuses accents.
      writeFileSync(arquivo, "\ufeff" + xmls[tarefa.nome], "utf16le");
      const r = executar("schtasks", args);
      if (r.status !== 0) throw new Error(`schtasks recusou ${UNIT_PREFIXO(raiz) + tarefa.nome} (código ${r.status}): ${r.stderr.trim()}`);
    }
    // The others wait for their own time; the gateway and dashboard would only start at the next logon or minute.
    for (const nome of ["gateway", "painel", ...(tunel ? ["tunel"] : [])]) {
      const subir = ["/Run", "/TN", UNIT_PREFIXO(raiz) + nome];
      passos.push({ linha: linhaDe(subir) });
      if (!seco && executar("schtasks", subir).status !== 0) avisos.push(`o ${nome} não subiu agora; o agendador tenta de novo em um minuto`);
    }
  } finally {
    if (!seco && !pastaDosXml) rmSync(pasta, { recursive: true, force: true });
  }
  return { passos, avisos, xmls, usuario };
}

// Stops and deletes the tasks. A nonexistent task is not an error.
export function remover({ raiz, seco = false, plataforma = process.platform, executar = executarDeVerdade, casa = homedir(), uid = process.getuid?.() ?? 501 } = {}) {
  const local = lerCliente(raiz).local;
  if (local && plataforma === "darwin") return removerMac({ raiz, seco, executar, casa, uid });
  if (local && plataforma === "linux") return removerLinux({ raiz, seco, executar, casa });
  exigirWindows(plataforma);
  const passos = [];
  for (const { nome } of montarTarefas({ tunel: true })) {
    for (const args of [["/End", "/TN", UNIT_PREFIXO(raiz) + nome], ["/Delete", "/TN", UNIT_PREFIXO(raiz) + nome, "/F"]]) {
      const passo = { nome, linha: linhaDe(args) };
      if (!seco) passo.status = executar("schtasks", args).status;
      passos.push(passo);
    }
  }
  return { passos };
}

// One line per task, as schtasks returns (the status text comes in the Windows language).
export function estado({ raiz, plataforma = process.platform, executar = executarDeVerdade, uid = process.getuid?.() ?? 501 } = {}) {
  if (plataforma === "darwin" && lerCliente(raiz).local) return estadoMac({ raiz, executar, uid });
  if (plataforma === "linux") return estadoLinux(executar, raiz);
  exigirWindows(plataforma);
  return montarTarefas({ tunel: true }).map(({ nome }) => {
    const r = executar("schtasks", ["/Query", "/TN", UNIT_PREFIXO(raiz) + nome, "/FO", "CSV", "/NH"]);
    if (r.status !== 0) return { nome, instalada: false };
    const [, proxima = "", situacao = ""] = r.stdout.trim().split("\n")[0].split('","').map((c) => c.replace(/^"|"\s*$/g, ""));
    return { nome, instalada: true, proxima, situacao };
  });
}

// ---- macOS (launchd) ----
// Only generates the plists; the human loads them into launchd, with the commands `comandosLaunchd` returns.
// Label and prefix come from the workspace config/cliente.json (default dev.brain. and brain-).
const LABEL_MAC = (raiz) => lerCliente(raiz).rotuloMac;
// label -> `rodar` service, as launchd restarts it
const SERVICOS_MAC = {
  gateway: { rodar: "gateway", keepAlive: true },
  painel: { rodar: "painel", keepAlive: true },
  // the fast run exits when done: KeepAlive would restart it every 10 s; every minute is right
  timer: { rodar: "timer", intervalo: 60 },
  // the slow run (sync, expire, git-sync, search) every 15 minutes, as on Windows
  "timer-lento": { rodar: "timer-lento", intervalo: 900 },
  vigia: { rodar: "vigia", intervalo: 300 },
  "vigia-resumo": { rodar: "resumo", diarioAs: "21:00" },
  backup: { rodar: "backup", diarioAs: "02:30" },
  "whatsapp-pessoal": { rodar: "whatsapp-pessoal", sobDemanda: true },
  prospeccao: { rodar: "prospeccao", sobDemanda: true },
};
const ANTIGO_MAC = "ai.openclaw.gateway";

const strXml = (v) => String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function plistDoServico(nome, { raiz, motor = raizDoMotor(), node = process.execPath, pathBase = "/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin", diarioAs } = {}) {
  const def = SERVICOS_MAC[nome];
  if (!def) throw new Error(`serviço desconhecido: ${nome} (use ${Object.keys(SERVICOS_MAC).join(", ")})`);
  const hora = diarioAs ?? def.diarioAs;
  if (hora && !HORA.test(hora)) throw new Error(`horário inválido: ${hora} (use HH:MM)`);
  const log = join(raiz, "estado", "logs", `${nome}.log`);
  const envFile = `--env-file=${join(raiz, ".env")}`;
  const args = [node, envFile, join(motor, "ops", "operations", "service.mjs"), "rodar", def.rodar];
  const path = [dirname(node), ...pathBase.split(":")].filter((p, i, t) => p && t.indexOf(p) === i).join(":");
  const chave = (k, v) => `\t<key>${k}</key>\n\t${v}\n`;
  const quando = def.sobDemanda ? chave("RunAtLoad", "<false/>") : def.keepAlive ? chave("RunAtLoad", "<true/>") + chave("KeepAlive", "<true/>") + chave("ThrottleInterval", "<integer>10</integer>")
    : def.intervalo ? chave("StartInterval", `<integer>${def.intervalo}</integer>`)
    : chave("StartCalendarInterval", `<dict>\n\t\t<key>Hour</key>\n\t\t<integer>${Number(hora.slice(0, 2))}</integer>\n\t\t<key>Minute</key>\n\t\t<integer>${Number(hora.slice(3))}</integer>\n\t</dict>`);
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
${chave("Label", `<string>${LABEL_MAC(raiz)}${nome}</string>`)}${chave("ProgramArguments", `<array>\n${args.map((a) => `\t\t<string>${strXml(a)}</string>`).join("\n")}\n\t</array>`)}${chave("WorkingDirectory", `<string>${strXml(raiz)}</string>`)}${chave("EnvironmentVariables", `<dict>\n\t\t<key>PATH</key>\n\t\t<string>${strXml(path)}</string>\n\t\t<key>BRAIN_MOTOR</key>\n\t\t<string>${strXml(motor)}</string>\n\t\t<key>BRAIN_WORKSPACE</key>\n\t\t<string>${strXml(raiz)}</string>\n\t\t<key>TZ</key>\n\t\t<string>${fuso()}</string>\n\t</dict>`)}${quando}${chave("StandardOutPath", `<string>${strXml(log)}</string>`)}${chave("StandardErrorPath", `<string>${strXml(log)}</string>`)}</dict>
</plist>
`;
}

// Writes one plist per service in `saida` (default estado/launchd/). Does not touch launchd.
export function gerarPlists({ raiz, motor = raizDoMotor(), saida = join(raiz, "estado", "launchd"), node = process.execPath, pathBase } = {}) {
  mkdirSync(saida, { recursive: true });
  mkdirSync(join(raiz, "estado", "logs"), { recursive: true });
  return Object.keys(SERVICOS_MAC).map((nome) => {
    const arquivo = join(saida, `${LABEL_MAC(raiz)}${nome}.plist`);
    writeFileSync(arquivo, plistDoServico(nome, { raiz, motor, node, pathBase }));
    return { nome, label: LABEL_MAC(raiz) + nome, arquivo };
  });
}

// The commands the human runs, in order: remove the old gateway, then start the new ones.
export function comandosLaunchd(arquivos, { uid = process.getuid?.() ?? 501 } = {}) {
  const dominio = `gui/${uid}`;
  const dest = (a) => join(homedir(), "Library", "LaunchAgents", `${a.label}.plist`);
  return [
    `launchctl bootout ${dominio}/${ANTIGO_MAC}`,
    ...arquivos.map((a) => `cp "${a.arquivo}" "${dest(a)}"`),
    ...arquivos.map((a) => `launchctl bootstrap ${dominio} "${dest(a)}"`),
    "# parar tudo:",
    ...arquivos.map((a) => `launchctl bootout ${dominio}/${a.label}`),
  ];
}

// ---- Linux (systemd --user) ----
// Only generates the units; the human copies and enables them, with the commands `comandosSystemd` returns.
// `sempre` stays up and systemd restarts it; `cada` and `diarioAs` are runs a .timer fires
// (the .service is oneshot, and `limiteMin` kills the hung run, which would hold the following).
const UNIT_PREFIXO = (raiz) => lerCliente(raiz).prefixoUnits;
const UNITS = {
  gateway: { sempre: true, descricao: "Gateway do OpenClaw no perfil do brain" },
  // Without this systemd takes down the whole dashboard when the kernel kills one of its children for memory (a conversation, a check).
  painel: { sempre: true, semQueda: true, descricao: "Painel do brain" },
  tunel: { sempre: true, descricao: "Túnel da Cloudflare até o painel" },
  xvfb: { sempre: true, descricao: "Tela virtual (Xvfb :99) do navegador do brain" },
  novnc: { sempre: true, descricao: "noVNC na tela virtual, para ver o navegador do brain", depende: "xvfb" },
  navegador: { sempre: true, descricao: "Chromium do Claude Code na tela :99 (CDP em 127.0.0.1)", depende: "xvfb" },
  // 70 min: a scheduled routine (up to 30 min) and an event routine item (up to 30 min) fit in the same run.
  timer: { cada: "1min", limiteMin: 70, descricao: "Rodada rápida do timer" },
  "timer-lento": { cada: "15min", limiteMin: 60, descricao: "Rodada lenta do timer" },
  vigia: { cada: "5min", limiteMin: 10, descricao: "Vigia do gateway, do timer e do backup" },
  resumo: { diarioAs: "08:00", limiteMin: 10, descricao: "Resumo do dia" },
  backup: { diarioAs: "02:30", limiteMin: 60, descricao: "Backup noturno da pasta de estado do OpenClaw" },
  deploy: { cada: "1min", limiteMin: 25, descricao: "Deploy automático: o que entra na main sobe sozinho (ops/operations/deploy.mjs)" },
  // Up only with someone connected: without [Install], does not start at boot (the timer starts it) and only restarts by itself if it falls with an error.
  "whatsapp-pessoal": { sempre: true, sobDemanda: true, descricao: "WhatsApp pessoal (só com alguém conectado)" },
  // Same rule, with a memory cap: sessions and dispatch live in a single process (value to measure on the VPS).
  prospeccao: { sempre: true, sobDemanda: true, memoriaMax: "700M", descricao: "Prospecção: envio e conversas dos leads (só com um agente conectado)" },
};

// % and $ have their own meaning in systemd; a space requires quotes in ExecStart.
const paraUnit = (v) => String(v).replace(/%/g, "%%");
// The unit is always Linux's: forward-slash path even when generated on Windows.
const barra = (v) => String(v).split("\\").join("/");
const linhaEnv = (nome, valor) => {
  const t = paraUnit(`${nome}=${valor}`);
  return /[\s"'\\]/.test(t) ? `Environment="${t.replace(/(["\\])/g, "\\$1")}"` : `Environment=${t}`;
};
const ambienteDasRaizes = (motor, workspace) => `${linhaEnv("BRAIN_MOTOR", barra(motor))}\n${linhaEnv("BRAIN_WORKSPACE", barra(workspace))}`;
const argumentoUnit = (v) => {
  const t = paraUnit(v).replace(/\$/g, "$$$$");
  return /[\s"'\\]/.test(t) ? `"${t.replace(/(["\\])/g, "\\$1")}"` : t;
};

export function unitDoServico(nome, { motor = raizDoMotor(), workspace = raizDoWorkspace(), node = process.execPath, deFora, casa = homedir() } = {}) {
  if (nome === UNIT_DE_FORA) return unitDeFora({ motor, workspace, node, deFora, casa }, { ambienteDasRaizes, argumentoUnit, barra, paraUnit });
  const def = UNITS[nome];
  if (!def) throw new Error(`serviço desconhecido: ${nome} (use ${Object.keys(UNITS).join(", ")})`);
  const envFile = `--env-file=${posix.join(barra(workspace), ".env")}`;
  const exec = [node, envFile, posix.join(barra(motor), "ops", "operations", "service.mjs"), "rodar", nome].map(argumentoUnit).join(" ");
  // node comes from nvm: gateway.sh, openclaw (#!/usr/bin/env node) and the MCPs call it by PATH, and the unit has no login shell.
  const path = paraUnit([dirname(node), "/usr/local/bin", "/usr/bin", "/bin"].filter((p, i, t) => t.indexOf(p) === i).join(":"));
  const ambientePath = /[\s"'\\]/.test(path) ? `Environment="PATH=${path.replace(/(["\\])/g, "\\$1")}"` : `Environment=PATH=${path}`;
  const dependencia = def.depende ? `Wants=${UNIT_PREFIXO(workspace)}${def.depende}.service\nAfter=${UNIT_PREFIXO(workspace)}${def.depende}.service\n` : "";
  const service = `[Unit]
Description=${def.descricao}
${dependencia}
[Service]
Type=${def.sempre ? "simple" : "oneshot"}
Environment=TZ=${fuso()}
${ambientePath}
${ambienteDasRaizes(motor, workspace)}
WorkingDirectory=${paraUnit(barra(workspace))}
ExecStart=${exec}
${def.semQueda ? "OOMPolicy=continue\n" : ""}${def.memoriaMax ? `MemoryMax=${def.memoriaMax}\n` : ""}${def.sobDemanda ? "Restart=on-failure\nRestartSec=10" : def.sempre ? "Restart=always\nRestartSec=10\n\n[Install]\nWantedBy=default.target" : `TimeoutStartSec=${def.limiteMin}min`}
`;
  if (def.sempre) return { service, timer: null };
  const quando = def.cada ? `OnBootSec=1min\nOnUnitActiveSec=${def.cada}` : `OnCalendar=*-*-* ${def.diarioAs} ${fuso()}`;
  const timer = `[Unit]
Description=${def.descricao} (agenda)

[Timer]
${quando}
AccuracySec=1s
Persistent=true

[Install]
WantedBy=timers.target
`;
  return { service, timer };
}

// The tunnel only goes in with TUNNEL_TOKEN in .env (the value is never read outside this function).
function temTunelToken(workspace) {
  try {
    return /^TUNNEL_TOKEN=["']?[^\s"']/m.test(readFileSync(join(workspace, ".env"), "utf8"));
  } catch {
    return false;
  }
}

// Writes the units in `saida` (default estado/systemd/). Does not touch systemd.
// The outside one (ops/prospecting/external-service.mjs) only goes in with its clone in place and takes the name without prefix.
export function gerarUnits({ motor = raizDoMotor(), workspace = raizDoWorkspace(), saida = join(workspace, "estado", "systemd"), node = process.execPath, comResumo = process.env.BRAIN_RESUMO !== "off", deFora, casa = homedir() }) {
  mkdirSync(saida, { recursive: true });
  const comTunel = temTunelToken(workspace);
  const comDeFora = temUnitDeFora({ deFora, casa });
  return [...Object.keys(UNITS), ...(UNIT_DE_FORA ? [UNIT_DE_FORA] : [])].filter((nome) => (nome !== "tunel" || comTunel) && (nome !== "resumo" || comResumo) && (nome !== UNIT_DE_FORA || comDeFora)).map((nome) => {
    const u = unitDoServico(nome, { motor, workspace, node, deFora, casa });
    const arquivos = [["service", u.service], ["timer", u.timer]].filter(([, texto]) => texto).map(([tipo, texto]) => {
      const arquivo = join(saida, `${nome === UNIT_DE_FORA ? "" : UNIT_PREFIXO(workspace)}${nome}.${tipo}`);
      writeFileSync(arquivo, texto);
      return arquivo;
    });
    return { nome, arquivos };
  });
}

// The commands the human runs, in order: copy, reload, enable (the timer, when there is one), keep up without login.
export function comandosSystemd(feitos) {
  const ligadas = feitos.map((f) => basename(f.arquivos.find((a) => a.endsWith(".timer")) ?? f.arquivos[0]));
  return [
    "mkdir -p ~/.config/systemd/user",
    ...feitos.flatMap((f) => f.arquivos).map((a) => `cp "${a}" ~/.config/systemd/user/`),
    "systemctl --user daemon-reload",
    ...ligadas.map((u) => `systemctl --user enable --now ${u}`),
    "loginctl enable-linger $USER",
    "# parar tudo:",
    ...ligadas.map((u) => `systemctl --user disable --now ${u}`),
  ];
}

// One entry per service: the .timer when there is one (it says whether the schedule is alive), otherwise the .service.
function estadoLinux(executar, raiz) {
  const r = executar("systemctl", ["--user", "list-units", `${UNIT_PREFIXO(raiz)}*`, "--all", "--no-legend", "--plain"]);
  if (r.status !== 0) throw new Error(`systemctl --user falhou (código ${r.status}): ${(r.stderr ?? "").trim()}`);
  const vistas = {};
  for (const linha of (r.stdout ?? "").split("\n")) {
    const [unit, load, ativo, sub] = linha.trim().split(/\s+/);
    const m = unit?.startsWith(UNIT_PREFIXO(raiz)) && unit.slice(UNIT_PREFIXO(raiz).length).match(/^(.+)\.(service|timer)$/);
    if (m && (m[2] === "timer" || !vistas[m[1]])) vistas[m[1]] = { load, situacao: `${ativo}/${sub}`, timer: m[2] === "timer" };
  }
  const nomes = Object.keys(UNITS).filter((n) => !lerCliente(raiz).local || CONJUNTO_LOCAL.includes(n));
  return nomes.map((nome) => {
    const v = vistas[nome];
    const rotulo = UNIT_PREFIXO(raiz) + nome;
    return v && v.load !== "not-found" ? { nome, rotulo, instalada: true, proxima: "", situacao: v.situacao } : { nome, rotulo, instalada: false };
  });
}

const LONGA_DURACAO = ["gateway", "painel", "tunel"];

export const EM_UTF8 = "[Console]::OutputEncoding=[Text.Encoding]::UTF8; ";

// The processes (pid and command line) alive now. JS filters, to be testable.
// On a local installation the line is compared with the workspace folder, and outside ASCII (C:\Users\João) PowerShell only
// returns it whole in UTF-8.
export function listarProcessos({ executar = executarDeVerdade, local = false } = {}) {
  const script = `${local ? EM_UTF8 : ""}Get-CimInstance Win32_Process | Select-Object ${local ? "ProcessId,ParentProcessId" : "ProcessId"},CommandLine | ConvertTo-Json -Compress`;
  const r = executar("powershell", ["-NoProfile", "-NonInteractive", "-Command", script]);
  if (r.status !== 0) throw new Error(`não consegui listar os processos: ${(r.stderr ?? "").trim()}`);
  const texto = (r.stdout ?? "").trim();
  if (!texto) return [];
  const dados = JSON.parse(texto);
  return (Array.isArray(dados) ? dados : [dados]).filter((p) => p.ProcessId && p.CommandLine).map((p) => ({ pid: p.ProcessId, pai: p.ParentProcessId, linha: p.CommandLine }));
}

// Comparable Windows path: without case difference and with "/" instead of "\".
const caminhoComparavel = (v) => String(v).split("\\").join("/").toLowerCase();

// The process line the scheduled task runs for this service (also at the old address, ops/operacao/servico.mjs). With `raiz`, only that of its workspace:
// on the same PC there may be another installation (with another --raiz) running the same service.
export const ehDoServico = (nome, linha, raiz) => {
  if (!new RegExp(`servic[eo]\\.mjs"?\\s+rodar\\s+${escapar(nome)}(\\s|$)`).test(linha)) return false;
  if (raiz === undefined) return true;
  const alvo = escapar(caminhoComparavel(raiz));
  return new RegExp(`\\s--raiz\\s+(?:"${alvo}"|${alvo})(\\s|$)`).test(caminhoComparavel(linha));
};
// The profile's orphan OpenClaw gateway. `--profile dono` does not match `--profile dono-teste`.
// An empty profile is OpenClaw's default: the gateway with no `--profile` counts.
export const ehGatewayOrfao = (perfil, linha) => {
  if (!/openclaw/i.test(linha) || !/(^|[\s"\\/])gateway"?(\s|$)/.test(linha)) return false;
  if (!perfil) return !/--profile[\s=]/.test(linha);
  return new RegExp(`--profile[\\s=]+"?${escapar(perfil)}"?(\\s|$)`).test(linha);
};

const exigirServicos = (nomes) => {
  const invalidos = nomes.filter((n) => !SERVICOS[n]);
  if (invalidos.length) throw new Error(`serviço desconhecido: ${invalidos.join(", ")} (use ${Object.keys(SERVICOS).join(", ")})`);
};

// In the Mac app, who is what: the line ends in this workspace's --raiz (ps adds no quotes, and "/Revy" is the start of
// "/Revy 2"), and each one's tree. OpenClaw changes its own title, so the gateway comes as a child of its service; one
// that lost its parent the app sweeps by executable (desktop/local/local-mode.mjs).
function pararNoAppDoMac(nomes, { raiz, executar, pidProprio, matar, dormir }) {
  const processos = processosLocais({ plataforma: "darwin", executar });
  const perfil = perfilDosServicos(raiz, {});
  const feitos = nomes.map((nome) => {
    const raizes = processos.filter((p) => p.pid !== pidProprio && ((ehDoServico(nome, p.linha) && p.linha.endsWith(` --raiz ${raiz}`)) || (nome === "gateway" && perfil !== "" && ehGatewayOrfao(perfil, p.linha))));
    const mortos = new Set(raizes.map((p) => p.pid));
    for (const pid of mortos) for (const p of processos) if (p.pai === pid) mortos.add(p.pid); // the Set grows during the loop
    return { nome, mortos: [...mortos] };
  });
  const todos = feitos.flatMap((f) => f.mortos);
  let vivos = todos.filter((pid) => pid !== pidProprio);
  const tentar = (sinal) => { vivos = vivos.filter((pid) => { try { matar(pid, sinal); return true; } catch { return false; } }); };
  tentar("SIGTERM");
  for (let i = 0; i < 25 && vivos.length; i++) { dormir(200); tentar(0); }
  tentar("SIGKILL");
  if (todos.includes(pidProprio)) matar(pidProprio, "SIGKILL"); // the dashboard restarting itself: last, as on Windows
  return feitos;
}

// Kills each service's tree (Windows and the Mac app only): the scheduler's /End does not kill children. On a local installation only
// kills what is this workspace's (--raiz) and its profile's orphan gateway; never that of OpenClaw's default profile.
// Without `raiz` the environment workspace counts: the watchdog runs inside the task, with its BRAIN_WORKSPACE.
// Returns one line per service.
export function parar(nomes, { raiz: raizDada, plataforma = process.platform, ambiente = process.env, executar = executarDeVerdade, pidProprio = process.pid, matar = process.kill.bind(process), dormir = dormirParado } = {}) {
  const noMac = plataforma === "darwin" && doApp(ambiente);
  if (!noMac) exigirWindows(plataforma);
  const raiz = raizDada ?? raizDoWorkspace({ env: ambiente });
  exigirServicos(nomes);
  if (noMac) return pararNoAppDoMac(nomes, { raiz, executar, pidProprio, matar, dormir });
  const local = lerCliente(raiz).local;
  const perfil = perfilDosServicos(raiz, ambiente);
  const processos = listarProcessos({ executar, local }).filter((p) => p.pid !== pidProprio);
  return nomes.map((nome) => {
    const mortos = [];
    for (const p of processos) {
      const doServico = ehDoServico(nome, p.linha, local ? raiz : undefined);
      const orfao = nome === "gateway" && (perfil !== "" || !local) && ehGatewayOrfao(perfil, p.linha);
      if (!doServico && !orfao) continue;
      executar("taskkill", ["/PID", String(p.pid), "/T", "/F"]);
      mortos.push(p.pid);
    }
    return { nome, mortos };
  });
}

// Kills each service's tree and runs the task again: with "ignore the new one", /Run without killing first would do
// nothing. Without names, the long-running ones (on a local installation there is no tunnel). Returns one line per service.
export function reiniciar(nomes = [], { raiz: raizDada, plataforma = process.platform, ambiente = process.env, executar = executarDeVerdade, pidProprio = process.pid, uid = process.getuid?.() ?? 501, dormir = dormirParado, matar } = {}) {
  const raiz = raizDada ?? raizDoWorkspace({ env: ambiente });
  const local = lerCliente(raiz).local;
  if (noDocker(ambiente)) return reiniciarNoDocker(nomes.length ? nomes : ["gateway", "painel"], { raiz, dormir });
  if (plataforma !== "linux" && !(local && plataforma === "darwin")) exigirWindows(plataforma);
  const alvos = nomes.length ? nomes : LONGA_DURACAO.filter((n) => !local || CONJUNTO_LOCAL.includes(n));
  exigirServicos(alvos);
  if (plataforma === "darwin" && !doApp(ambiente)) return alvos.map((nome) => ({ nome, mortos: [], subiu: executar("launchctl", ["kickstart", "-k", `gui/${uid}/${LABEL_MAC(raiz)}${nome}`]).status === 0 }));
  // Linux: systemd itself restarts the whole tree, no process to hunt.
  if (plataforma === "linux") return alvos.map((nome) => ({ nome, mortos: [], subiu: executar("systemctl", ["--user", "restart", `${UNIT_PREFIXO(raiz)}${nome}.service`]).status === 0 }));
  // In the desktop app there is no scheduled task: the app itself restarts the dead service.
  const peloApp = doApp(ambiente);
  return parar(alvos, { raiz, plataforma, ambiente, executar, pidProprio, matar, dormir }).map(({ nome, mortos }) => ({
    nome,
    mortos,
    subiu: peloApp || executar("schtasks", ["/Run", "/TN", UNIT_PREFIXO(raiz) + nome]).status === 0,
  }));
}

// The services are children of the desktop app (mode B), not scheduler tasks.
export const doApp = (ambiente = process.env) => ambiente.BRAIN_SUPERVISOR === "desktop";
// In the container there is no systemd: the supervisor of ops/docker/entrypoint.mjs keeps services up.
export const noDocker = (ambiente = process.env) => ambiente.BRAIN_SUPERVISOR === "docker";
// Start requests to the app or container (personal WhatsApp): one empty file per service; the supervisor watches the folder, deletes and starts.
export const PEDIDOS_DO_APP = join("estado", "servicos-pedidos");
// In the container restart is also requested: <name>.reiniciar, which leaves the folder when the old tree has just died.
export const PEDIDO_DE_REINICIO = ".reiniciar";
const ESPERA_REINICIO_MS = 30_000, PASSO_REINICIO_MS = 200;

// Waits as `systemctl restart` waits. A request nobody served goes: otherwise it would restart out of nowhere later.
function reiniciarNoDocker(nomes, { raiz, dormir }) {
  exigirServicos(nomes);
  const pasta = join(raiz, PEDIDOS_DO_APP);
  mkdirSync(pasta, { recursive: true });
  const pedidos = nomes.map((nome) => ({ nome, arquivo: join(pasta, nome + PEDIDO_DE_REINICIO) }));
  for (const { arquivo } of pedidos) writeFileSync(arquivo, "");
  for (let ms = 0; ms < ESPERA_REINICIO_MS && pedidos.some((p) => existsSync(p.arquivo)); ms += PASSO_REINICIO_MS) dormir(PASSO_REINICIO_MS);
  return pedidos.map(({ nome, arquivo }) => {
    const subiu = !existsSync(arquivo);
    rmSync(arquivo, { force: true });
    return { nome, mortos: [], subiu };
  });
}

// Starts a service without killing what already runs: systemd and launchd do not start a second one, and the Windows task ignores the
// new run with one up. That is how the timer and dashboard start personal WhatsApp.
export function subir(nome, { raiz = raizDoWorkspace(), plataforma = process.platform, executar = executarDeVerdade, uid = process.getuid?.() ?? 501, ambiente = process.env } = {}) {
  exigirServicos([nome]);
  if (doApp(ambiente) || noDocker(ambiente)) {
    try {
      mkdirSync(join(raiz, PEDIDOS_DO_APP), { recursive: true });
      writeFileSync(join(raiz, PEDIDOS_DO_APP, nome), "");
      return true;
    } catch { return false; }
  }
  const [comando, args] = plataforma === "linux" ? ["systemctl", ["--user", "start", `${UNIT_PREFIXO(raiz)}${nome}.service`]]
    : plataforma === "darwin" ? ["launchctl", ["kickstart", `gui/${uid}/${LABEL_MAC(raiz)}${nome}`]]
    : ["schtasks", ["/Run", "/TN", UNIT_PREFIXO(raiz) + nome]];
  return executar(comando, args).status === 0;
}

// ---- Local installation on Windows: stop everything to swap files ----
// true if the task changed or the scheduler list says it does not exist. A list that fails (Ctrl-C takes down the children
// too) says nothing: counts as unchanged.
function mudarTarefa(raiz, nome, modo, executar) {
  const tn = UNIT_PREFIXO(raiz) + nome;
  if (executar("schtasks", ["/Change", "/TN", tn, modo]).status === 0) return true;
  try { return !tarefasRegistradas(raiz, executar).some((t) => t.rotulo === tn); } catch { return false; }
}

// Disables the tasks and kills the trees of the local set. Disabling comes first: all have their own trigger (the gateway and
// dashboard every minute) and would come back midway through the swap. If it throws, the caller still has to call `retomar`.
export function pausar({ raiz, plataforma = process.platform, ambiente = process.env, executar = executarDeVerdade, pidProprio = process.pid }) {
  exigirWindows(plataforma);
  for (const nome of CONJUNTO_LOCAL) {
    if (!mudarTarefa(raiz, nome, "/DISABLE", executar)) throw new Error(`não desliguei a tarefa ${UNIT_PREFIXO(raiz)}${nome}`);
  }
  parar(CONJUNTO_LOCAL, { raiz, plataforma, ambiente, executar, pidProprio });
}

// Re-enables the tasks `pausar` disabled. Returns the names of those that did not enable.
export function retomar({ raiz, plataforma = process.platform, executar = executarDeVerdade }) {
  exigirWindows(plataforma);
  return CONJUNTO_LOCAL.filter((nome) => !mudarTarefa(raiz, nome, "/ENABLE", executar));
}

// The live processes: from PowerShell on Windows, from ps elsewhere.
function processosLocais({ plataforma, executar }) {
  if (plataforma === "win32") return listarProcessos({ executar, local: true });
  const r = executar("ps", ["-axo", "pid=,ppid=,command="]);
  if (r.status !== 0) throw new Error(`não consegui listar os processos: ${(r.stderr ?? "").trim()}`);
  return (r.stdout ?? "").split("\n").map((l) => l.match(/^\s*(\d+)\s+(\d+)\s+(.+)$/)).filter(Boolean).map(([, pid, pai, linha]) => ({ pid: Number(pid), pai: Number(pai), linha }));
}

// Says which local service of this workspace a process line is, or undefined.
function reconhecedor(raiz, plataforma) {
  const { perfil } = lerCliente(raiz);
  // The plist and unit do not pass --raiz: in them the workspace is in --env-file.
  const envFile = `--env-file=${plataforma === "linux" ? posix.join(barra(raiz), ".env") : join(raiz, ".env")} `;
  const doServico = (n, linha) => (plataforma === "win32" ? ehDoServico(n, linha, raiz) : ehDoServico(n, linha) && linha.includes(envFile));
  return (linha) => CONJUNTO_LOCAL.find((n) => doServico(n, linha)) ?? (perfil && ehGatewayOrfao(perfil, linha) ? "gateway" : undefined);
}

// The program is git, with or without folder and quotes in front.
const EH_GIT = /^(?:"[^"]*[\\/]git(?:\.exe)?"|(?:\S*[\\/])?git(?:\.exe)?)(?:\s|$)/i;

// A service killed midway through a commit leaves .git/index.lock, and from then on every workspace commit fails. Deletes the lock
// left over after stopping the services, only on a local installation and only if there is no live process of it nor any git running, which
// may be the person's. Returns whether it deleted; never throws.
export function tirarTravaDoGit({ raiz, plataforma = process.platform, executar = executarDeVerdade }) {
  const trava = join(raiz, ".git", "index.lock");
  if (!lerCliente(raiz).local || !existsSync(trava)) return false;
  try {
    const daqui = reconhecedor(raiz, plataforma);
    if (processosLocais({ plataforma, executar }).some(({ linha }) => daqui(linha) || EH_GIT.test(linha))) return false;
    rmSync(trava);
    return true;
  } catch {
    return false;
  }
}

// The service of this workspace from inside which this process runs (the dashboard chat, an agent command), or null. Whoever
// is going to stop the services would fall with it: on Windows stopping kills the service tree, on Linux systemd kills the unit's
// whole cgroup and on macOS launchd kills the process group.
export function dentroDeServico({ raiz, plataforma = process.platform, executar = executarDeVerdade, pidProprio = process.pid, ambiente = process.env, cgroup = () => readFileSync("/proc/self/cgroup", "utf8") }) {
  if (plataforma === "linux") {
    let texto = "";
    try { texto = cgroup(); } catch { /* system without cgroup: not a systemd unit */ }
    return CONJUNTO_LOCAL.find((n) => texto.split(/[/\n]/).includes(`${UNIT_PREFIXO(raiz)}${n}.service`)) ?? null;
  }
  const peloNome = plataforma === "darwin" && CONJUNTO_LOCAL.find((n) => ambiente.XPC_SERVICE_NAME === LABEL_MAC(raiz) + n);
  if (peloNome) return peloNome;
  const daqui = reconhecedor(raiz, plataforma);
  const porPid = new Map(processosLocais({ plataforma, executar }).map((p) => [p.pid, p]));
  const vistos = new Set();
  for (let p = porPid.get(pidProprio); p && !vistos.has(p.pid); p = porPid.get(p.pai)) {
    vistos.add(p.pid);
    const nome = daqui(p.linha);
    if (nome) return nome;
  }
  return null;
}

// ---- Whose each registered service is ----
const desfazerXml = (v) => v.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

// The tasks with this workspace's prefix and each one's arguments.
function tarefasRegistradas(raiz, executar) {
  const prefixo = UNIT_PREFIXO(raiz);
  const script = `${EM_UTF8}Get-ScheduledTask | Where-Object { $_.TaskPath -eq '\\' -and $_.TaskName -like '${prefixo}*' } | ForEach-Object { [pscustomobject]@{ nome = $_.TaskName; linha = [string](($_.Actions | ForEach-Object { $_.Arguments }) -join ' ') } } | ConvertTo-Json -Compress`;
  const r = executar("powershell", ["-NoProfile", "-NonInteractive", "-Command", script]);
  if (r.status !== 0) throw new Error(`não li as tarefas agendadas: ${(r.stderr ?? "").trim()}`);
  const texto = (r.stdout ?? "").trim();
  const nomes = montarTarefas({ tunel: true, comResumo: true }).map((t) => prefixo + t.nome);
  return (texto ? [JSON.parse(texto)].flat() : []).filter((t) => nomes.includes(t.nome)).map(({ nome, linha }) => {
    const m = String(linha ?? "").match(/"([^"]+)[\\/]ops[\\/](?:operations[\\/]service|operacao[\\/]servico)\.mjs"\s+rodar\s+\S+\s+--raiz\s+"([^"]+)"/);
    return m ? { rotulo: nome, motor: m[1], workspace: m[2] } : { rotulo: nome, motor: null, workspace: null, alheio: true };
  });
}

// One entry per plist or unit that exists on disk, with the BRAIN_MOTOR and BRAIN_WORKSPACE inside it. Without either,
// the whole file belongs to another program (`alheio`); an empty, cut or unreadable one does not say whose it is, and goes with the `arquivo`.
function arquivosRegistrados(prefixo, { pasta, extensao, variavel, inteiro }) {
  return CONJUNTO_LOCAL.flatMap((nome) => {
    const arquivo = join(pasta, `${prefixo}${nome}.${extensao}`);
    if (!existsSync(arquivo)) return [];
    let texto = "";
    try { texto = readFileSync(arquivo, "utf8"); } catch { /* unreadable: stays without owner */ }
    const dono = { rotulo: prefixo + nome, motor: variavel(texto, "BRAIN_MOTOR"), workspace: variavel(texto, "BRAIN_WORKSPACE") };
    if (dono.motor || dono.workspace) return [dono];
    return [inteiro.test(texto) ? { ...dono, alheio: true } : { ...dono, arquivo }];
  });
}

const variavelDoPlist = (texto, nome) => {
  const m = texto.match(new RegExp(`<key>${nome}</key>\\s*<string>([^<]+)</string>`));
  return m ? desfazerXml(m[1]) : null;
};
// The inverse of linhaEnv.
const variavelDaUnit = (texto, nome) => {
  const m = texto.match(new RegExp(`^Environment=(?:"${nome}=(.+)"|${nome}=(.+))\\r?\\n`, "m"));
  if (!m) return null;
  return (m[1] === undefined ? m[2] : m[1].replace(/\\(["\\])/g, "$1")).replace(/%%/g, "%");
};

// The services already registered with the names of `raiz`, with each one's engine and workspace (null in what cannot be read). Used
// by the local installation to see whether the names belong to another; read only.
export function registros({ raiz, plataforma = process.platform, executar = executarDeVerdade, casa = homedir() } = {}) {
  if (plataforma === "win32") return tarefasRegistradas(raiz, executar);
  if (plataforma === "darwin") return arquivosRegistrados(LABEL_MAC(raiz), { pasta: pastaAgentes(casa), extensao: "plist", variavel: variavelDoPlist, inteiro: /<\/plist>/ });
  return arquivosRegistrados(UNIT_PREFIXO(raiz), { pasta: pastaUnits(casa), extensao: "service", variavel: variavelDaUnit, inteiro: /^ExecStart=/m });
}

// ---- Local mode: macOS (launchd) and Linux (systemd --user) ----
// Only with `local` in cliente.json; the set is CONJUNTO_LOCAL. Never touches ai.openclaw.gateway.
const linhaCmd = (comando, args) => [comando, ...args].join(" ");
const pastaAgentes = (casa) => join(casa, "Library", "LaunchAgents");
const pastaUnits = (casa) => join(casa, ".config", "systemd", "user");

// bootout returns before launchd lets go of the service, and until then bootstrap is refused.
const TENTATIVAS_BOOTSTRAP = 5;
const ENTRE_TENTATIVAS_MS = 1_000;
export function bootstrapTeimoso(args, { executar, dormir }) {
  for (let tentativa = 1; ; tentativa++) {
    const r = executar("launchctl", args);
    if (r.status === 0 || tentativa === TENTATIVAS_BOOTSTRAP) return r;
    dormir(ENTRE_TENTATIVAS_MS);
  }
}

function instalarMac({ raiz, motor, node, seco, executar, casa, uid, dormir }) {
  const passos = [];
  if (!seco) {
    mkdirSync(pastaAgentes(casa), { recursive: true });
    mkdirSync(join(raiz, "estado", "logs"), { recursive: true });
  }
  for (const nome of CONJUNTO_LOCAL) {
    const rotulo = LABEL_MAC(raiz) + nome;
    const plist = join(pastaAgentes(casa), `${rotulo}.plist`);
    const sai = ["bootout", `gui/${uid}/${rotulo}`];
    const entra = ["bootstrap", `gui/${uid}`, plist];
    passos.push({ linha: linhaCmd("launchctl", sai) }, { linha: linhaCmd("launchctl", entra) });
    if (seco) continue;
    gravarAtomico(plist, plistDoServico(nome, { raiz, motor, node }));
    executar("launchctl", sai);
    const r = bootstrapTeimoso(entra, { executar, dormir });
    if (r.status !== 0) throw new Error(`launchctl recusou ${rotulo} (código ${r.status}): ${(r.stderr ?? "").trim()}`);
  }
  return { passos, avisos: [] };
}

function removerMac({ raiz, seco, executar, casa, uid }) {
  const passos = [];
  for (const nome of CONJUNTO_LOCAL) {
    const rotulo = LABEL_MAC(raiz) + nome;
    const args = ["bootout", `gui/${uid}/${rotulo}`];
    const passo = { nome, linha: linhaCmd("launchctl", args) };
    if (!seco) {
      passo.status = executar("launchctl", args).status;
      rmSync(join(pastaAgentes(casa), `${rotulo}.plist`), { force: true });
    }
    passos.push(passo);
  }
  return { passos };
}

function estadoMac({ raiz, executar, uid }) {
  return CONJUNTO_LOCAL.map((nome) => {
    const rotulo = LABEL_MAC(raiz) + nome;
    const r = executar("launchctl", ["print", `gui/${uid}/${rotulo}`]);
    if (r.status !== 0) return { nome, rotulo, instalada: false };
    return { nome, rotulo, instalada: true, proxima: "", situacao: (r.stdout ?? "").match(/\bstate = (\S+)/)?.[1] ?? "" };
  });
}

// The unit that enables each service: the .timer when there is one, otherwise the .service.
const unidadeLigada = (raiz, nome, u) => `${UNIT_PREFIXO(raiz)}${nome}.${u.timer ? "timer" : "service"}`;

function instalarLinux({ raiz, motor, node, seco, executar, casa }) {
  const passos = [];
  const pasta = pastaUnits(casa);
  if (!seco) mkdirSync(pasta, { recursive: true });
  const ligar = [];
  for (const nome of CONJUNTO_LOCAL) {
    const u = unitDoServico(nome, { motor, workspace: raiz, node, casa });
    if (!seco) {
      gravarAtomico(join(pasta, `${UNIT_PREFIXO(raiz)}${nome}.service`), u.service);
      if (u.timer) gravarAtomico(join(pasta, `${UNIT_PREFIXO(raiz)}${nome}.timer`), u.timer);
    }
    // The on-demand one is not enabled: the dashboard and timer start it when someone connects.
    if (!UNITS[nome].sobDemanda) ligar.push(unidadeLigada(raiz, nome, u));
  }
  const comandos = [["--user", "daemon-reload"], ...ligar.map((u) => ["--user", "enable", "--now", u])];
  for (const args of comandos) {
    passos.push({ linha: linhaCmd("systemctl", args) });
    if (seco) continue;
    const r = executar("systemctl", args);
    if (r.status !== 0) throw new Error(`systemctl --user recusou ${args.at(-1)} (código ${r.status}): ${(r.stderr ?? "").trim()}`);
  }
  return { passos, avisos: [] };
}

function removerLinux({ raiz, seco, executar, casa }) {
  const passos = [];
  const pasta = pastaUnits(casa);
  const unidades = CONJUNTO_LOCAL.map((nome) => ({ nome, ...unitDoServico(nome, { workspace: raiz }) }));
  for (const u of unidades) {
    const args = UNITS[u.nome].sobDemanda ? ["--user", "stop", unidadeLigada(raiz, u.nome, u)] : ["--user", "disable", "--now", unidadeLigada(raiz, u.nome, u)];
    const passo = { nome: u.nome, linha: linhaCmd("systemctl", args) };
    if (!seco) passo.status = executar("systemctl", args).status;
    passos.push(passo);
  }
  if (!seco) for (const u of unidades) for (const tipo of ["service", "timer"]) rmSync(join(pasta, `${UNIT_PREFIXO(raiz)}${u.nome}.${tipo}`), { force: true });
  const recarga = ["--user", "daemon-reload"];
  passos.push({ linha: linhaCmd("systemctl", recarga) });
  if (!seco) executar("systemctl", recarga);
  return { passos };
}

// The command line. Exported because the old address (ops/operacao/servico.mjs) forwards to it.
export function principal(args) {
  const arg = (nome) => {
    const i = args.indexOf(nome);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const raiz = resolve(arg("--raiz") ?? raizDoWorkspace());
  const seco = args.includes("--dry-run");
  try {
    if (args[0] === "rodar") process.exit(rodar(args[1], { raiz }));
    else if (args[0] === "plists") {
      const feitos = gerarPlists({ raiz, saida: arg("--saida") && resolve(arg("--saida")) });
      for (const f of feitos) console.log(`escrito ${f.arquivo}`);
      console.log("\nNada foi carregado. Para virar o gateway e subir os serviços, rode você mesmo:\n");
      for (const c of comandosLaunchd(feitos)) console.log(c);
    } else if (args[0] === "units") {
      const feitos = gerarUnits({ motor: raizDoMotor(), workspace: raiz, saida: arg("--saida") && resolve(arg("--saida")) });
      for (const f of feitos) for (const a of f.arquivos) console.log(`escrito ${a}`);
      console.log("\nNada foi carregado. Para subir os serviços, rode você mesmo:\n");
      for (const c of comandosSystemd(feitos)) console.log(c);
    } else if (args[0] === "instalar") {
      const r = instalar({ raiz, seco, horarios: { backup: arg("--backup"), resumo: arg("--resumo") } });
      console.log(seco ? `Simulação: nada foi registrado.${r.usuario ? ` Usuário das tarefas: ${r.usuario}` : ""}` : r.usuario ? `Tarefas registradas para ${r.usuario}.` : "Serviços registrados.");
      for (const p of r.passos) {
        if (p.tarefa) {
          const t = p.tarefa;
          const quando = [t.noLogon && "no logon", t.aCadaMin && `a cada ${t.aCadaMin} min`, t.diarioAs && `todo dia às ${t.diarioAs}`].filter(Boolean).join(" e ");
          console.log(`\n${UNIT_PREFIXO(raiz)}${t.nome}: ${quando}${t.limiteMin ? `, limite de ${t.limiteMin} min` : ""}\n  roda: ${p.acao.comando} ${p.acao.argumentos}`);
          if (args.includes("--xml")) console.log(r.xmls[t.nome]);
        } else console.log("");
        console.log(`  ${p.linha}`);
      }
      for (const a of r.avisos) console.error(`aviso: ${a}`);
      if (!seco) console.log("\nConfira com: node ops/operations/service.mjs estado");
    } else if (args[0] === "remover") {
      for (const p of remover({ raiz, seco }).passos) console.log(seco ? p.linha : `${p.linha}  ->  ${p.status === 0 ? "ok" : "não existia ou já parada"}`);
    } else if (args[0] === "reiniciar") {
      const nomes = args.slice(1).filter((a, i, todos) => !a.startsWith("--") && todos[i - 1] !== "--raiz");
      for (const r of reiniciar(nomes, { raiz })) {
        if (!r.subiu) process.exitCode = 3;
        if (process.platform !== "win32") console.log(`${r.nome}: ${r.subiu ? "reiniciado" : "não reiniciou (o serviço está instalado e ligado?)"}`);
        else console.log(`${UNIT_PREFIXO(raiz)}${r.nome}: ${r.mortos.length ? `parou ${r.mortos.length} processo(s) (${r.mortos.join(", ")})` : "nada rodando"}; ${r.subiu ? "tarefa disparada" : "a tarefa não subiu agora (o agendador tenta em um minuto)"}`);
      }
    } else if (args[0] === "estado") {
      for (const t of estado({ raiz })) {
        const rotulo = t.rotulo ?? UNIT_PREFIXO(raiz) + t.nome;
        console.log(t.instalada ? `${rotulo}: ${t.situacao}${t.proxima ? ` (próxima: ${t.proxima})` : ""}` : `${rotulo}: não instalada`);
      }
    } else {
      console.error("uso: node ops/operations/service.mjs instalar|remover|estado|reiniciar|plists|units [--saida <dir>] [--dry-run] [--xml] [--backup HH:MM] [--resumo HH:MM]");
      process.exit(1);
    }
  } catch (err) {
    console.error(err.message);
    process.exit(2);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) principal(process.argv.slice(2));
