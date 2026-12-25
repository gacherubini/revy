import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import {
  CONJUNTO_LOCAL, dentroDeServico, ehDoServico, estado, instalar, listarProcessos, montarTarefas, parar, pausar, registros, reiniciar, remover, retomar, rodar, tirarTravaDoGit, unitDoServico,
} from "./service.mjs";

const NODE = "C:\\Runtimes\\node24\\node.exe";
const AMBIENTE = { SystemRoot: "C:\\Windows", ProgramFiles: "C:\\Program Files" };

// Local installation workspace: git (service log in git-dir) and template cliente.json.
function workspaceLocal(cliente = { local: true, perfil: "revy", prefixoUnits: "revy-" }) {
  const ws = mkdtempSync(join(tmpdir(), "servico-local-"));
  execFileSync("git", ["init", "-q", ws]);
  mkdirSync(join(ws, "config"));
  writeFileSync(join(ws, "config", "cliente.json"), JSON.stringify(cliente));
  return ws;
}

const SID = "S-1-5-21-1111111111-222222222-3333333333-1001";

// Fake scheduler and PowerShell: keeps calls; PowerShell returns `processos` in ConvertTo-Json format.
function sistema(processos = []) {
  const chamadas = [];
  const executar = (comando, args) => {
    chamadas.push([comando, ...args]);
    if (comando === "whoami") return { status: 0, stdout: args.length ? `"maquina\\jo\ufffdo","${SID}"\r\n` : "maquina\\dono\r\n", stderr: "" };
    if (comando === "powershell") return { status: 0, stdout: JSON.stringify(processos), stderr: "" };
    return { status: 0, stdout: "", stderr: "" };
  };
  return { chamadas, executar };
}

const linhaDoServico = (nome, raiz) => `"C:\\WINDOWS\\System32\\conhost.exe" --headless "${NODE}" "C:\\motor\\ops\\operations\\service.mjs" rodar ${nome} --raiz "${raiz}"`;

test("local montarTarefas: only gateway, dashboard, timer, slow timer, watchdog and personal WhatsApp", () => {
  assert.deepEqual(montarTarefas({ local: true, tunel: true }).map((t) => t.nome), ["gateway", "painel", "timer", "timer-lento", "vigia", "whatsapp-pessoal"]);
  assert.deepEqual([...CONJUNTO_LOCAL], ["gateway", "painel", "timer", "timer-lento", "vigia", "whatsapp-pessoal"]);
  assert.ok(Object.isFrozen(CONJUNTO_LOCAL));
});

test("install on Windows, local: registers six with client prefix and starts gateway and dashboard, even with cloudflared", () => {
  const ws = workspaceLocal();
  const s = sistema();
  // existe() says yes to everything, including cloudflared and ~/.cloudflared/config.yml.
  instalar({ raiz: ws, node: NODE, ambiente: AMBIENTE, plataforma: "win32", existe: () => true, executar: s.executar, pastaDosXml: mkdtempSync(join(tmpdir(), "servico-xml-")), casa: "C:\\Users\\amigo" });
  const criadas = s.chamadas.filter((c) => c[0] === "schtasks" && c[1] === "/Create").map((c) => c[3]);
  const disparadas = s.chamadas.filter((c) => c[0] === "schtasks" && c[1] === "/Run").map((c) => c[3]);
  assert.deepEqual(criadas, ["revy-gateway", "revy-painel", "revy-timer", "revy-timer-lento", "revy-vigia", "revy-whatsapp-pessoal"]);
  assert.deepEqual(disparadas, ["revy-gateway", "revy-painel"]);
});

test("install on Windows: local uses SID in task, no accent to spoil; outside local mode, whoami name", () => {
  const xmls = (ws, s) => instalar({ raiz: ws, node: NODE, ambiente: AMBIENTE, plataforma: "win32", existe: () => false, executar: s.executar, pastaDosXml: mkdtempSync(join(tmpdir(), "servico-xml-")), casa: "C:\\Users\\amigo" }).xmls;
  const usuarios = (xml) => [...xml.matchAll(/<UserId>([^<]*)<\/UserId>/g)].map((m) => m[1]);
  const local = sistema();
  assert.deepEqual(usuarios(xmls(workspaceLocal(), local).gateway), [SID, SID]);
  assert.deepEqual(local.chamadas.filter((c) => c[0] === "whoami"), [["whoami", "/user", "/fo", "csv", "/nh"]]);
  const outro = sistema();
  assert.deepEqual(usuarios(xmls(workspaceLocal({}), outro).gateway), ["maquina\\dono", "maquina\\dono"]);
  assert.deepEqual(outro.chamadas.filter((c) => c[0] === "whoami"), [["whoami"]]);
  const semSid = (comando, args) => (comando === "whoami" ? { status: 0, stdout: "nada", stderr: "" } : local.executar(comando, args));
  assert.throws(() => xmls(workspaceLocal(), { executar: semSid }), /não descobri o usuário/);
});

test("rodar, local: exports BRAIN_PERFIL from cliente.json and puts node folder first in PATH", () => {
  const ws = workspaceLocal();
  const bash = "C:\\Program Files\\Git\\bin\\bash.exe";
  const motor = join(ws, "motor");
  let env;
  const executar = (comando, args, opcoes) => ((env = opcoes.env), { status: 0 });
  const opcoes = { raiz: ws, motor, node: NODE, bash, executar };
  rodar("gateway", { ...opcoes, ambiente: { Path: "C:\\Windows\\System32" } });
  assert.equal(env.BRAIN_PERFIL, "revy");
  // The service node before Git Bash: gateway.sh and openclaw find same node by PATH. Compares whole
  // line: outside Windows delimiter is ":", also in "C:" of sample paths.
  assert.equal(env.Path, [dirname(NODE), dirname(bash), resolve(dirname(bash), "..", "usr", "bin"), "C:\\Windows\\System32"].join(delimiter));
  // Profile is cliente.json's: shell with another brain's BRAIN_PERFIL does not swap it.
  rodar("gateway", { ...opcoes, ambiente: { BRAIN_PERFIL: "outro", Path: "x" } });
  assert.equal(env.BRAIN_PERFIL, "revy");
  rodar("painel", { ...opcoes, ambiente: { Path: "x" } });
  assert.equal(env.BRAIN_PERFIL, "revy");
});

test("rodar: only app dashboard keeps standard input, where tickets arrive", () => {
  const ws = workspaceLocal({ local: true }), entrada = (nome, supervisor) => {
    let stdio;
    rodar(nome, { raiz: ws, motor: join(ws, "motor"), node: NODE, bash: "bash", ambiente: { Path: "x", ...(supervisor && { BRAIN_SUPERVISOR: supervisor }) }, executar: (comando, args, opcoes) => ((stdio = opcoes.stdio), { status: 0 }) });
    return stdio[0];
  };
  assert.equal(entrada("painel", "desktop"), 0);
  assert.deepEqual([entrada("gateway", "desktop"), entrada("timer", "desktop"), entrada("painel", "docker"), entrada("painel")], ["ignore", "ignore", "ignore", "ignore"]);
});

test("rodar, local without profile: outside BRAIN_PERFIL does not reach child", () => {
  const ws = workspaceLocal({ local: true });
  let env;
  rodar("painel", { raiz: ws, motor: join(ws, "motor"), node: NODE, bash: "bash", ambiente: { Path: "x", BRAIN_PERFIL: "outro" }, executar: (comando, args, opcoes) => ((env = opcoes.env), { status: 0 }) });
  assert.equal("BRAIN_PERFIL" in env, false);
});

test("rodar outside local mode: cliente.json profile goes to child, but PATH gets no node folder", () => {
  const ws = workspaceLocal({ perfil: "revy" });
  const bash = "C:\\Program Files\\Git\\bin\\bash.exe";
  let env;
  const executar = (comando, args, opcoes) => ((env = opcoes.env), { status: 0 });
  rodar("gateway", { raiz: ws, motor: join(ws, "motor"), node: NODE, bash, ambiente: { Path: "C:\\Windows\\System32" }, executar });
  assert.equal(env.BRAIN_PERFIL, "revy");
  assert.equal(env.Path.split(delimiter)[0], dirname(bash));
  // Without profile anywhere, variable does not even appear.
  const semPerfil = workspaceLocal({});
  rodar("gateway", { raiz: semPerfil, motor: join(semPerfil, "motor"), node: NODE, bash, ambiente: { Path: "x" }, executar });
  assert.equal("BRAIN_PERFIL" in env, false);
});

// Windows user or shell variable that is another installation's.
const DE_FORA = {
  ANTHROPIC_API_KEY: "de-fora", DEEPSEEK_API_KEY: "de-fora", OPENCLAW_STATE_DIR: "C:\\outro", OPENCLAW_CONFIG_PATH: "C:\\outro\\openclaw.json",
  OPENCLAW_HOME: "C:\\outro", COMPOSE_PROJECT_NAME: "outro",
};

test("rodar, local: outside model key and OPENCLAW_* do not reach service; workspace .env ones do", () => {
  const ws = workspaceLocal();
  writeFileSync(join(ws, ".env"), "DEEPSEEK_API_KEY=do-workspace\nOPENCLAW_GATEWAY_TOKEN=abc\nBRAIN_PERFIL=do-env\nTZ=UTC\n");
  const motor = join(ws, "motor");
  const ambiente = { ...DE_FORA, Path: "x", TZ: "America/Sao_Paulo", BRAIN_WORKSPACE: "C:\\outro", BRAIN_RAIZ: "C:\\outro" };
  for (const nome of ["gateway", "painel"]) {
    let env;
    rodar(nome, { raiz: ws, motor, node: NODE, bash: "bash", ambiente, executar: (comando, args, opcoes) => ((env = opcoes.env), { status: 0 }) });
    delete env.BRAIN_SERVICO_LOG;
    assert.deepEqual(env, {
      DEEPSEEK_API_KEY: "do-workspace", OPENCLAW_GATEWAY_TOKEN: "abc", BRAIN_PERFIL: "revy", TZ: "America/Sao_Paulo",
      Path: [dirname(NODE), "x"].join(delimiter), BRAIN_MOTOR: motor, BRAIN_WORKSPACE: ws, BRAIN_RAIZ: ws,
    });
  }
});

test("rodar outside local mode: child environment as usual, with outside values and without .env", () => {
  const ws = workspaceLocal({ perfil: "revy" });
  writeFileSync(join(ws, ".env"), "DEEPSEEK_API_KEY=do-workspace\n");
  const motor = join(ws, "motor");
  const bash = "C:\\Program Files\\Git\\bin\\bash.exe";
  const base = { ...DE_FORA, TZ: "America/Sao_Paulo" };
  const envDe = (nome, extra) => {
    let env;
    rodar(nome, { raiz: ws, motor, node: NODE, executar: (comando, args, opcoes) => ((env = opcoes.env), { status: 0 }), ...extra });
    return env;
  };
  // Linux: PATH bash, nothing changes in PATH.
  assert.deepEqual(envDe("painel", { bash: "bash", ambiente: { ...base, PATH: "/usr/bin" } }), {
    ...base, PATH: "/usr/bin", BRAIN_PERFIL: "revy", BRAIN_MOTOR: motor, BRAIN_WORKSPACE: ws,
  });
  // Windows: Git Bash first, one key only.
  assert.deepEqual(envDe("gateway", { bash, ambiente: { ...base, PATH: "velho", Path: "atual", BRAIN_PERFIL: "outro", BRAIN_RAIZ: "C:\\outro" } }), {
    ...base, Path: [dirname(bash), resolve(dirname(bash), "..", "usr", "bin"), "atual"].join(delimiter),
    BRAIN_PERFIL: "outro", BRAIN_MOTOR: motor, BRAIN_WORKSPACE: ws, BRAIN_RAIZ: ws, BRAIN_SERVICO_LOG: join(ws, ".git", "brain-servico-gateway.log"),
  });
});

// Two installations on same PC: this workspace's gateway, another's (similar name), orphans.
function processosDeDoisWorkspaces(ws) {
  return [
    { ProcessId: 20, CommandLine: linhaDoServico("gateway", ws) },
    { ProcessId: 21, CommandLine: linhaDoServico("gateway", "C:\\outro") },
    { ProcessId: 22, CommandLine: `"${NODE}" C:\\motor\\node_modules\\openclaw\\openclaw.mjs --profile revy gateway` },
    { ProcessId: 23, CommandLine: `"${NODE}" C:\\motor\\node_modules\\openclaw\\openclaw.mjs gateway` },
    { ProcessId: 24, CommandLine: linhaDoServico("gateway", `${ws}-teste`) },
    { ProcessId: 25, CommandLine: `"${NODE}" C:\\motor\\node_modules\\openclaw\\openclaw.mjs --profile revy-teste gateway` },
    { ProcessId: 30, CommandLine: linhaDoServico("painel", ws) },
  ];
}

test("restart on Windows, local: kills only this workspace gateway and cliente.json profile orphan", () => {
  const ws = workspaceLocal();
  const s = sistema(processosDeDoisWorkspaces(ws));
  const r = reiniciar(["gateway"], { raiz: ws, plataforma: "win32", ambiente: {}, executar: s.executar, pidProprio: 1 });
  assert.deepEqual(r, [{ nome: "gateway", mortos: [20, 22], subiu: true }]);
  assert.deepEqual(s.chamadas.filter((c) => c[0] === "taskkill").map((c) => c[2]), ["20", "22"]);
  assert.deepEqual(s.chamadas.filter((c) => c[0] === "schtasks"), [["schtasks", "/Run", "/TN", "revy-gateway"]]);
});

test("parar kills same tree and does not fire task", () => {
  const ws = workspaceLocal();
  const s = sistema(processosDeDoisWorkspaces(ws));
  const r = parar(["gateway"], { raiz: ws, plataforma: "win32", ambiente: {}, executar: s.executar, pidProprio: 1 });
  assert.deepEqual(r, [{ nome: "gateway", mortos: [20, 22] }]);
  assert.ok(!s.chamadas.some((c) => c[0] === "schtasks" && c[1] === "/Run"));
  assert.deepEqual(parar(["painel"], { raiz: ws, plataforma: "win32", ambiente: {}, executar: sistema(processosDeDoisWorkspaces(ws)).executar, pidProprio: 1 })[0].mortos, [30]);
  assert.throws(() => parar(["gateway"], { raiz: ws, plataforma: "linux", executar: s.executar }), /só o Windows/);
  assert.throws(() => parar(["nada"], { raiz: ws, plataforma: "win32", executar: s.executar }), /serviço desconhecido: nada/);
});

test("restart without root (watchdog, inside task): environment BRAIN_WORKSPACE counts, only this workspace's dies", () => {
  const ws = workspaceLocal();
  const s = sistema(processosDeDoisWorkspaces(ws));
  const r = reiniciar(["gateway"], { plataforma: "win32", ambiente: { BRAIN_WORKSPACE: ws }, executar: s.executar, pidProprio: 1 });
  assert.deepEqual(r, [{ nome: "gateway", mortos: [20, 22], subiu: true }]);
  assert.deepEqual(s.chamadas.filter((c) => c[0] === "schtasks"), [["schtasks", "/Run", "/TN", "revy-gateway"]]);
});

test("local without profile: never kills OpenClaw default profile gateway", () => {
  const ws = workspaceLocal({ local: true, prefixoUnits: "revy-" });
  const s = sistema(processosDeDoisWorkspaces(ws));
  assert.deepEqual(parar(["gateway"], { raiz: ws, plataforma: "win32", ambiente: {}, executar: s.executar, pidProprio: 1 })[0].mortos, [20]);
});

test("another brain's BRAIN_PERFIL in shell: stop and restart, local, leave its gateway alive; outside local, shell counts", () => {
  const orfao = (ProcessId, perfil) => ({ ProcessId, CommandLine: `"${NODE}" C:\\motor\\openclaw.mjs --profile ${perfil} gateway` });
  const processos = [orfao(40, "revy"), orfao(41, "outro")];
  const opcoes = (raiz) => ({ raiz, plataforma: "win32", ambiente: { BRAIN_PERFIL: "outro" }, executar: sistema(processos).executar, pidProprio: 1 });
  const ws = workspaceLocal();
  assert.deepEqual(parar(["gateway"], opcoes(ws))[0].mortos, [40]);
  assert.deepEqual(reiniciar(["gateway"], opcoes(ws))[0].mortos, [40]);
  assert.deepEqual(parar(["gateway"], opcoes(workspaceLocal({ local: true })))[0].mortos, []);
  assert.deepEqual(reiniciar(["gateway"], opcoes(workspaceLocal({ perfil: "revy" })))[0].mortos, [41]);
});

test("process list: local asks PowerShell for UTF-8; outside local mode, command as usual", () => {
  const scriptDe = (cliente) => {
    const s = sistema([]);
    parar(["gateway"], { raiz: workspaceLocal(cliente), plataforma: "win32", ambiente: {}, executar: s.executar });
    const [[, ...args]] = s.chamadas;
    assert.deepEqual(args.slice(0, -1), ["-NoProfile", "-NonInteractive", "-Command"]);
    return args.at(-1);
  };
  assert.match(scriptDe(undefined), /^\[Console\]::OutputEncoding=\[Text\.Encoding\]::UTF8; Get-CimInstance Win32_Process /);
  assert.equal(scriptDe({}), "Get-CimInstance Win32_Process | Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress");
});

test("accented folder: real PowerShell returns right process line", { skip: process.platform !== "win32" && "só no Windows" }, async (t) => {
  const raiz = "C:\\Users\\João Conceição\\brain";
  // A stopped node looking like service. Only it is ended, by the child this test opened.
  const filho = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)", "service.mjs", "rodar", "gateway", "--raiz", raiz], { stdio: "ignore", windowsHide: true });
  t.after(() => filho.kill());
  await once(filho, "spawn");
  const achado = listarProcessos({ local: true }).find((p) => p.pid === filho.pid);
  assert.ok(achado?.linha.endsWith(`--raiz "${raiz}"`), achado?.linha);
  assert.equal(ehDoServico("gateway", achado.linha, raiz), true);
  assert.equal(achado.pai, process.pid);
});

test("pausar disables five tasks before killing, since all fire alone; retomar enables again", () => {
  const ws = workspaceLocal();
  const s = sistema([...processosDeDoisWorkspaces(ws), { ProcessId: 50, CommandLine: linhaDoServico("vigia", ws) }, { ProcessId: 51, CommandLine: linhaDoServico("vigia", "C:\\outro") }]);
  const opcoes = { raiz: ws, plataforma: "win32", ambiente: { BRAIN_PERFIL: "outro" }, executar: s.executar, pidProprio: 1 };
  pausar(opcoes);
  const resumo = s.chamadas.map((c) => (c[0] === "schtasks" ? `${c[3]} ${c[4]}` : c[0] === "taskkill" ? `mata ${c[2]}` : c[0]));
  assert.deepEqual(resumo, [...CONJUNTO_LOCAL.map((n) => `revy-${n} /DISABLE`), "powershell", "mata 20", "mata 22", "mata 30", "mata 50"]);
  s.chamadas.length = 0;
  assert.deepEqual(retomar(opcoes), []);
  assert.deepEqual(s.chamadas, CONJUNTO_LOCAL.map((n) => ["schtasks", "/Change", "/TN", `revy-${n}`, "/ENABLE"]));
});

test("pausar and retomar: missing task passes; existing or uncheckable one is said, and pausar kills nothing", () => {
  const ws = workspaceLocal();
  // `lista`: what scheduler answers when asked which tasks exist.
  const que = (lista) => {
    const s = sistema([]);
    const executar = (comando, args) => {
      const r = s.executar(comando, args);
      if (comando === "powershell" && args.at(-1).includes("Get-ScheduledTask")) return lista;
      return comando === "schtasks" && args[2] === "revy-vigia" ? { ...r, status: 1 } : r;
    };
    return { s, opcoes: { raiz: ws, plataforma: "win32", ambiente: {}, executar, pidProprio: 1 } };
  };
  const semTarefa = que({ status: 0, stdout: JSON.stringify([{ nome: "revy-gateway", linha: "x" }]), stderr: "" });
  pausar(semTarefa.opcoes);
  assert.deepEqual(retomar(semTarefa.opcoes), []);
  // Ctrl-C also takes these children down: unanswered question is not nonexistent task.
  for (const lista of [{ status: 0, stdout: JSON.stringify({ nome: "revy-vigia", linha: "x" }), stderr: "" }, { status: 1, stdout: "", stderr: "" }]) {
    const recusa = que(lista);
    assert.throws(() => pausar(recusa.opcoes), /não desliguei a tarefa revy-vigia/);
    assert.ok(!recusa.s.chamadas.some((c) => c[0] === "taskkill" || c.at(-1).includes("Win32_Process")));
    assert.deepEqual(retomar(recusa.opcoes), ["vigia"]);
  }
});

test("dentroDeServico: finds service above this process, only if this workspace's", () => {
  const ws = workspaceLocal();
  const processos = (raiz) => [
    { ProcessId: 10, ParentProcessId: 2, CommandLine: linhaDoServico("painel", raiz) },
    { ProcessId: 11, ParentProcessId: 10, CommandLine: "node server.mjs" },
    { ProcessId: 12, ParentProcessId: 11, CommandLine: "claude" },
    { ProcessId: 13, ParentProcessId: 12, CommandLine: "node ops/operations/install.mjs --atualizar" },
    { ProcessId: 20, ParentProcessId: 21, CommandLine: "um laço: o pai morreu e o número dele foi reusado" },
    { ProcessId: 21, ParentProcessId: 20, CommandLine: "outro" },
  ];
  const em = (raiz, pidProprio) => dentroDeServico({ raiz: ws, plataforma: "win32", executar: sistema(processos(raiz)).executar, pidProprio });
  assert.equal(em(ws, 13), "painel");
  assert.equal(em("C:\\outro", 13), null);
  assert.equal(em(ws, 20), null);
  assert.equal(em(ws, 99), null);
});

test("git lock left by dead service: leaves only on local install, without its process and no git running", () => {
  const ws = workspaceLocal(CLIENTE_MAC);
  const trava = join(ws, ".git", "index.lock");
  const porPs = (linhas) => ({ status: 0, stdout: linhas.map((l, i) => `${i + 10} 1 ${l}`).join("\n"), stderr: "" });
  const porPowerShell = (linhas) => ({ status: 0, stdout: JSON.stringify(linhas.map((CommandLine, i) => ({ ProcessId: i + 10, ParentProcessId: 1, CommandLine }))), stderr: "" });
  const unix = (raiz, nome) => `/usr/bin/node --env-file=${raiz.split("\\").join("/")}/.env /opt/motor/ops/operations/service.mjs rodar ${nome}`;
  for (const [plataforma, resposta, servico] of [["win32", porPowerShell, (raiz, nome) => linhaDoServico(nome, raiz)], ["linux", porPs, unix], ["darwin", porPs, (raiz, nome) => unix(raiz, nome).replace(raiz.split("\\").join("/") + "/.env", join(raiz, ".env"))]]) {
    const com = (linhas, raiz = ws) => tirarTravaDoGit({ raiz, plataforma, executar: () => (linhas ? resposta(linhas) : { status: 1, stdout: "", stderr: "" }) });
    assert.equal(tirarTravaDoGit({ raiz: ws, plataforma, executar: () => assert.fail("sem trava não há o que olhar") }), false);
    writeFileSync(trava, "");
    for (const vivos of [[servico(ws, "timer")], ["node openclaw.mjs --profile revy gateway"], ['"C:\\Program Files\\Git\\cmd\\git.exe" commit'], ["git status"], ["/usr/bin/git commit"], null]) {
      assert.equal(com(vivos), false, `${plataforma}: ${vivos}`);
      assert.equal(existsSync(trava), true);
    }
    assert.equal(com([servico("/outro", "timer"), "node openclaw.mjs --profile outro gateway", "node digit.js", "/opt/git/editor"]), true, plataforma);
    assert.equal(existsSync(trava), false);
    const naoLocal = workspaceLocal({ perfil: "revy" });
    writeFileSync(join(naoLocal, ".git", "index.lock"), "");
    assert.equal(com([], naoLocal), false);
    assert.equal(existsSync(join(naoLocal, ".git", "index.lock")), true);
  }
});

test("dentroDeServico on Linux: this process cgroup tells unit, even detached from parent; only this workspace's counts", () => {
  const ws = workspaceLocal(CLIENTE_MAC);
  const executar = () => assert.fail("basta ler o cgroup");
  const em = (cgroup) => dentroDeServico({ raiz: ws, plataforma: "linux", executar, cgroup: () => cgroup });
  const unit = (nome) => `0::/user.slice/user-1000.slice/user@1000.service/app.slice/${nome}\n`;
  assert.equal(em(unit("revy-painel.service")), "painel");
  assert.equal(em(unit("revy-timer-lento.service")), "timer-lento");
  for (const fora of [unit("brain-painel.service"), unit("outro-revy-painel.service"), unit("org.gnome.Terminal.slice/vte-spawn-1.scope"), ""]) assert.equal(em(fora), null, fora);
  assert.equal(dentroDeServico({ raiz: ws, plataforma: "linux", executar, cgroup: () => { throw new Error("ENOENT"); } }), null);
});

test("dentroDeServico on macOS: by name launchd puts in environment or by service above, only this workspace's", () => {
  const ws = workspaceLocal(CLIENTE_MAC);
  const servico = (nome, raiz) => `/usr/local/bin/node --env-file=${join(raiz, ".env")} /opt/motor/ops/operations/service.mjs rodar ${nome}`;
  const ps = (raiz) => `    1     0 /sbin/launchd\n   10     1 ${servico("painel", raiz)}\n   11    10 node server.mjs\n   12    11 claude\n   13    12 node ops/operations/install.mjs --atualizar\n   30     1 openclaw --profile revy gateway\n   31    30 node install.mjs\n   40     1 -zsh\n`;
  const em = (raiz, pidProprio, ambiente = {}) => dentroDeServico({
    raiz: ws, plataforma: "darwin", pidProprio, ambiente,
    executar: (comando, args) => { assert.deepEqual([comando, ...args], ["ps", "-axo", "pid=,ppid=,command="]); return { status: 0, stdout: ps(raiz), stderr: "" }; },
  });
  assert.equal(em(ws, 13), "painel");
  assert.equal(em("/outro", 13), null);
  assert.equal(em(ws, 31), "gateway");
  assert.equal(em(ws, 40), null);
  assert.equal(em(ws, 40, { XPC_SERVICE_NAME: "dev.revy.gateway" }), "gateway");
  assert.equal(em(ws, 40, { XPC_SERVICE_NAME: "dev.outro.gateway" }), null);
  assert.throws(() => dentroDeServico({ raiz: ws, plataforma: "darwin", pidProprio: 1, ambiente: {}, executar: () => ({ status: 1, stdout: "", stderr: "negado" }) }), /não consegui listar os processos: negado/);
});

test("local restart without name: only gateway and dashboard (no tunnel task)", () => {
  const ws = workspaceLocal();
  const s = sistema([]);
  assert.deepEqual(reiniciar([], { raiz: ws, plataforma: "win32", ambiente: {}, executar: s.executar, pidProprio: 1 }).map((x) => x.nome), ["gateway", "painel"]);
});

test("ehDoServico with root: --raiz equal ignoring case, with \\ or /, quoted or not; similar name no match", () => {
  const raiz = "C:\\Users\\Amigo\\brain";
  const linha = (r) => `node C:\\motor\\ops\\operations\\service.mjs rodar gateway --raiz ${r}`;
  assert.equal(ehDoServico("gateway", linha('"C:\\Users\\Amigo\\brain"'), raiz), true);
  assert.equal(ehDoServico("gateway", linha("c:/users/amigo/brain"), raiz), true);
  assert.equal(ehDoServico("gateway", linha("C:\\Users\\Amigo\\brain"), "c:/users/amigo/brain"), true);
  assert.equal(ehDoServico("gateway", linha('"C:\\Users\\Amigo\\brain-teste"'), raiz), false);
  assert.equal(ehDoServico("gateway", linha("C:\\Users\\Amigo\\brain-teste"), raiz), false);
  assert.equal(ehDoServico("gateway", linha('"C:\\Users\\Amigo"'), raiz), false);
  assert.equal(ehDoServico("gateway", "node C:\\motor\\ops\\operations\\service.mjs rodar gateway", raiz), false);
  assert.equal(ehDoServico("painel", linha(raiz), raiz), false);
  // Without root, as before: any workspace.
  assert.equal(ehDoServico("gateway", linha('"C:\\outro"')), true);
});

// ---- macOS and Linux, local mode ----
const CLIENTE_MAC = { local: true, perfil: "revy", prefixoUnits: "revy-", rotuloMac: "dev.revy." };
const MOTOR = "/opt/motor";
// fake `executar`: keeps [command, ...args]; `respostas` swaps a call's answer by its line.
function falso(respostas = {}) {
  const chamadas = [];
  const executar = (comando, args) => {
    chamadas.push([comando, ...args]);
    return respostas[[comando, ...args].join(" ")] ?? { status: 0, stdout: "", stderr: "" };
  };
  return { chamadas, executar, linhas: () => chamadas.map((c) => c.join(" ")) };
}
const casaTemporaria = () => mkdtempSync(join(tmpdir(), "servico-casa-"));
const agentes = (casa) => join(casa, "Library", "LaunchAgents");

test("local macOS: six plists in ~/Library/LaunchAgents, with TZ, loaded by bootstrap; never ai.openclaw.gateway", () => {
  const ws = workspaceLocal(CLIENTE_MAC);
  const casa = casaTemporaria();
  const { chamadas, executar } = falso();
  const r = instalar({ raiz: ws, motor: MOTOR, node: "/usr/local/bin/node", plataforma: "darwin", executar, casa, uid: 501 });
  for (const n of CONJUNTO_LOCAL) {
    const plist = readFileSync(join(agentes(casa), `dev.revy.${n}.plist`), "utf8");
    assert.match(plist, /<key>TZ<\/key>\s*<string>America\/Sao_Paulo<\/string>/);
  }
  assert.ok(chamadas.some((c) => c.join(" ") === `launchctl bootstrap gui/501 ${join(agentes(casa), "dev.revy.gateway.plist")}`));
  assert.ok(chamadas.some((c) => c.join(" ") === "launchctl bootout gui/501/dev.revy.gateway"));
  assert.ok(!chamadas.some((c) => c.join(" ").includes("ai.openclaw.gateway")));
  assert.equal(existsSync(join(agentes(casa), "dev.revy.backup.plist")), false);
  assert.equal(readdirSync(agentes(casa)).length, 6);
  assert.deepEqual(r.avisos, []);
  assert.equal(r.passos.length, 12);
  assert.ok(r.passos.every((p) => typeof p.linha === "string" && p.linha.startsWith("launchctl ")));
});

test("local macOS: bootstrap retries while bootout has not finished", () => {
  const ws = workspaceLocal(CLIENTE_MAC);
  const casa = casaTemporaria();
  const alvo = `launchctl bootstrap gui/501 ${join(agentes(casa), "dev.revy.gateway.plist")}`;
  const { executar, linhas } = falso();
  let recusas = 2;
  const teimoso = (comando, args) => {
    const r = executar(comando, args);
    return [comando, ...args].join(" ") === alvo && recusas-- > 0 ? { status: 5, stdout: "", stderr: "Input/output error\n" } : r;
  };
  const esperas = [];
  const r = instalar({ raiz: ws, motor: MOTOR, node: "/usr/local/bin/node", plataforma: "darwin", executar: teimoso, casa, uid: 501, dormir: (ms) => esperas.push(ms) });
  assert.equal(linhas().filter((l) => l === alvo).length, 3);
  assert.deepEqual(esperas, [1000, 1000]);
  assert.equal(linhas().filter((l) => l.startsWith("launchctl bootstrap")).length, CONJUNTO_LOCAL.length + 2);
  assert.equal(r.passos.length, 12);
});

test("local macOS: bootstrap refused five times stops and says which", () => {
  const ws = workspaceLocal(CLIENTE_MAC);
  const casa = casaTemporaria();
  const plist = join(agentes(casa), "dev.revy.gateway.plist");
  const esperas = [];
  const { chamadas, executar } = falso({ [`launchctl bootstrap gui/501 ${plist}`]: { status: 5, stdout: "", stderr: "Input/output error\n" } });
  assert.throws(() => instalar({ raiz: ws, motor: MOTOR, node: "/usr/local/bin/node", plataforma: "darwin", executar, casa, uid: 501, dormir: (ms) => esperas.push(ms) }), /launchctl recusou dev\.revy\.gateway \(código 5\): Input\/output error/);
  assert.equal(chamadas.filter((c) => c[1] === "bootstrap").length, 5);
  assert.deepEqual(esperas, [1000, 1000, 1000, 1000]);
  assert.ok(!chamadas.some((c) => c.join(" ").includes("dev.revy.painel")));
});

test("local macOS: remove unloads and deletes; restart uses kickstart -k; status reads launchctl print", () => {
  const ws = workspaceLocal(CLIENTE_MAC);
  const casa = casaTemporaria();
  instalar({ raiz: ws, motor: MOTOR, node: "/usr/local/bin/node", plataforma: "darwin", executar: falso().executar, casa, uid: 501 });
  const rem = falso();
  remover({ raiz: ws, plataforma: "darwin", executar: rem.executar, casa, uid: 501 });
  assert.deepEqual(rem.linhas(), CONJUNTO_LOCAL.map((n) => `launchctl bootout gui/501/dev.revy.${n}`));
  assert.deepEqual(readdirSync(agentes(casa)), []);
  const rei = falso();
  assert.deepEqual(reiniciar(["gateway"], { raiz: ws, plataforma: "darwin", executar: rei.executar, uid: 501 }), [{ nome: "gateway", mortos: [], subiu: true }]);
  assert.deepEqual(rei.linhas(), ["launchctl kickstart -k gui/501/dev.revy.gateway"]);
  const est = falso({
    "launchctl print gui/501/dev.revy.gateway": { status: 0, stdout: "dev.revy.gateway = {\n\tstate = running\n}", stderr: "" },
    "launchctl print gui/501/dev.revy.painel": { status: 113, stdout: "", stderr: "Could not find service" },
  });
  const linhas = estado({ raiz: ws, plataforma: "darwin", executar: est.executar, uid: 501 });
  assert.deepEqual(linhas.map((l) => l.nome), [...CONJUNTO_LOCAL]);
  assert.deepEqual(linhas[0], { nome: "gateway", rotulo: "dev.revy.gateway", instalada: true, proxima: "", situacao: "running" });
  assert.deepEqual(linhas[1], { nome: "painel", rotulo: "dev.revy.painel", instalada: false });
});

test("local Linux: units in ~/.config/systemd/user, daemon-reload and enable --now of timer or service; local set only", () => {
  const ws = workspaceLocal(CLIENTE_MAC);
  const casa = casaTemporaria();
  const { executar, linhas } = falso();
  instalar({ raiz: ws, motor: MOTOR, node: "/usr/bin/node", plataforma: "linux", executar, casa });
  const pasta = join(casa, ".config", "systemd", "user");
  assert.deepEqual(readdirSync(pasta).sort(), ["revy-gateway.service", "revy-painel.service", "revy-timer-lento.service", "revy-timer-lento.timer", "revy-timer.service", "revy-timer.timer", "revy-vigia.service", "revy-vigia.timer", "revy-whatsapp-pessoal.service"]);
  // Personal WhatsApp only installed: dashboard or timer turns it on.
  assert.deepEqual(linhas(), ["systemctl --user daemon-reload", ...["revy-gateway.service", "revy-painel.service", "revy-timer.timer", "revy-timer-lento.timer", "revy-vigia.timer"].map((u) => `systemctl --user enable --now ${u}`)]);
  assert.match(readFileSync(join(pasta, "revy-gateway.service"), "utf8"), /Environment=TZ=America\/Sao_Paulo/);
});

test("local Linux: refused systemctl stops and says which", () => {
  const ws = workspaceLocal(CLIENTE_MAC);
  const { executar } = falso({ "systemctl --user enable --now revy-painel.service": { status: 1, stdout: "", stderr: "Failed\n" } });
  assert.throws(() => instalar({ raiz: ws, motor: MOTOR, node: "/usr/bin/node", plataforma: "linux", executar, casa: casaTemporaria() }), /systemctl --user recusou revy-painel\.service \(código 1\): Failed/);
});

test("local Linux: remove disables, deletes and reloads; status looks at local set only", () => {
  const ws = workspaceLocal(CLIENTE_MAC);
  const casa = casaTemporaria();
  instalar({ raiz: ws, motor: MOTOR, node: "/usr/bin/node", plataforma: "linux", executar: falso().executar, casa });
  const { executar, linhas } = falso();
  remover({ raiz: ws, plataforma: "linux", executar, casa });
  assert.deepEqual(linhas(), [...["revy-gateway.service", "revy-painel.service", "revy-timer.timer", "revy-timer-lento.timer", "revy-vigia.timer"].map((u) => `systemctl --user disable --now ${u}`), "systemctl --user stop revy-whatsapp-pessoal.service", "systemctl --user daemon-reload"]);
  assert.deepEqual(readdirSync(join(casa, ".config", "systemd", "user")).filter((f) => f.startsWith("revy-")), []);
  const lista = estado({ raiz: ws, plataforma: "linux", executar: () => ({ status: 0, stdout: "", stderr: "" }) });
  assert.deepEqual(lista.map((l) => l.nome), [...CONJUNTO_LOCAL]);
});

test("registros: engine and workspace each registered service points to, read from task, plist or unit", () => {
  const ws = workspaceLocal(CLIENTE_MAC);
  const motor = "C:\\Users\\João\\meu motor";
  const raiz = "C:\\Users\\João\\brain";
  const lidas = [
    { nome: "revy-gateway", linha: `--headless "${NODE}" "${motor}\\ops\\operations\\service.mjs" rodar gateway --raiz "${raiz}"` },
    { nome: "revy-painel", linha: "notepad.exe" },
    { nome: "revy-teste-gateway", linha: "de outro prefixo" },
  ];
  const s = sistema(lidas);
  assert.deepEqual(registros({ raiz: ws, plataforma: "win32", executar: s.executar }), [
    { rotulo: "revy-gateway", motor, workspace: raiz },
    { rotulo: "revy-painel", motor: null, workspace: null, alheio: true },
  ]);
  assert.match(s.chamadas[0].at(-1), /OutputEncoding=.*UTF8; Get-ScheduledTask .*-like 'revy-\*'/);
  assert.deepEqual(registros({ raiz: ws, plataforma: "win32", executar: () => ({ status: 0, stdout: "", stderr: "" }) }), []);
  assert.throws(() => registros({ raiz: ws, plataforma: "win32", executar: () => ({ status: 1, stdout: "", stderr: "negado" }) }), /não li as tarefas agendadas: negado/);

  const proibido = () => assert.fail("no macOS e no Linux basta ler os arquivos");
  for (const [plataforma, prefixo] of [["darwin", "dev.revy."], ["linux", "revy-"]]) {
    const casa = casaTemporaria();
    assert.deepEqual(registros({ raiz: ws, plataforma, casa, executar: proibido }), []);
    const dono = { motor: '/opt/joão & cia/100% "meu"', workspace: ws };
    instalar({ raiz: ws, motor: dono.motor, node: "/usr/bin/node", plataforma, executar: falso().executar, casa, uid: 501 });
    const normal = (p) => (plataforma === "linux" ? p.split("\\").join("/") : p);
    assert.deepEqual(registros({ raiz: ws, plataforma, casa, executar: proibido }), CONJUNTO_LOCAL.map((n) => ({ rotulo: prefixo + n, motor: dono.motor, workspace: normal(ws) })));
  }
});

test("registros: empty, cut or unreadable plist or unit is nobody's and names file; whole without roots is other program", () => {
  const ws = workspaceLocal(CLIENTE_MAC);
  for (const [plataforma, rotulo, pasta, nome, inteiro] of [
    ["darwin", "dev.revy.gateway", agentes, "dev.revy.gateway.plist", "<plist version=\"1.0\"><dict><key>Label</key><string>x</string></dict></plist>"],
    ["linux", "revy-gateway", (casa) => join(casa, ".config", "systemd", "user"), "revy-gateway.service", "[Service]\nExecStart=/bin/true\n"],
  ]) {
    const casa = casaTemporaria();
    const ler = () => registros({ raiz: ws, plataforma, casa }).filter((r) => r.rotulo === rotulo);
    instalar({ raiz: ws, motor: MOTOR, node: "/usr/bin/node", plataforma, executar: falso().executar, casa, uid: 501 });
    const arquivo = join(pasta(casa), nome);
    const bom = readFileSync(arquivo, "utf8");
    const noCaminho = bom.indexOf(MOTOR.split("\\").join(plataforma === "linux" ? "/" : "\\"), bom.indexOf("BRAIN_MOTOR")) + 2; // "C:" or "/x": half a path is not the path
    for (const texto of ["", bom.slice(0, 60), bom.slice(0, noCaminho)]) {
      writeFileSync(arquivo, texto);
      assert.deepEqual(ler(), [{ rotulo, motor: null, workspace: null, arquivo }], JSON.stringify(texto));
    }
    writeFileSync(arquivo, inteiro);
    assert.deepEqual(ler(), [{ rotulo, motor: null, workspace: null, alheio: true }]);
    rmSync(arquivo);
    mkdirSync(arquivo); // exists and readFileSync does not read
    assert.deepEqual(ler(), [{ rotulo, motor: null, workspace: null, arquivo }]);
  }
});

test("plist and unit enter whole: written aside and renamed, no leftover in folder", () => {
  for (const [plataforma, pasta, nome] of [["darwin", agentes, "dev.revy.gateway.plist"], ["linux", (casa) => join(casa, ".config", "systemd", "user"), "revy-gateway.service"]]) {
    const casa = casaTemporaria();
    const opcoes = { raiz: workspaceLocal(CLIENTE_MAC), motor: MOTOR, node: "/usr/bin/node", plataforma, executar: falso().executar, casa, uid: 501 };
    instalar(opcoes);
    // A second name of old file: writing over would change both; renaming leaves it as it was.
    const antigo = join(casa, "antigo");
    writeFileSync(join(pasta(casa), nome), "antigo");
    linkSync(join(pasta(casa), nome), antigo);
    instalar(opcoes);
    assert.equal(readFileSync(antigo, "utf8"), "antigo");
    assert.ok(readFileSync(join(pasta(casa), nome), "utf8").includes("BRAIN_MOTOR"));
    assert.ok(readdirSync(pasta(casa)).every((f) => /\.(plist|service|timer)$/.test(f)));
  }
});

test("outside local mode, macOS and Linux still without installer", () => {
  const wsNaoLocal = workspaceLocal({ prefixoUnits: "brain-" });
  const { chamadas, executar } = falso();
  for (const plataforma of ["darwin", "linux"]) {
    assert.throws(() => instalar({ raiz: wsNaoLocal, plataforma, executar }), /só o Windows tem instalador/);
    assert.throws(() => remover({ raiz: wsNaoLocal, plataforma, executar }), /só o Windows tem instalador/);
  }
  assert.throws(() => reiniciar(["gateway"], { raiz: wsNaoLocal, plataforma: "darwin", executar }), /só o Windows tem instalador/);
  assert.deepEqual(chamadas, []);
});

// Digest of VPS units (not local) generated BEFORE Task 8 change: VPS must stay equal. The timer one changed on
// purpose in 21b7f92 (TimeoutStartSec 30 to 70 min, routine with 30 min on gateway).
// All changed again when ops/operacao/servico.mjs became ops/operations/service.mjs: only the paths differ.
test("outside local mode, Linux units come identical to before", () => {
  const esperado = {
    gateway: "e237d48269ec41c1", painel: "854a27af92849ece", tunel: "7d3bed1e5f3d8e08", xvfb: "0f0ce098c720c43b", novnc: "f9e162d3d766beb7",
    navegador: "bde8c3e7afcea66d", timer: "cdc3f660278ee470", "timer-lento": "a44af676c877e53f", vigia: "e3f03d2e5340ddb9",
    resumo: "120cbcaefc103248", backup: "1bfd2f406e594727", deploy: "2ec874f12fb85fdf",
  };
  for (const [nome, digest] of Object.entries(esperado)) {
    const u = unitDoServico(nome, { motor: "/opt/motor", workspace: "/srv/ws-inexistente", node: "/usr/bin/node", casa: "/home/u" });
    assert.equal(createHash("sha256").update(JSON.stringify(u)).digest("hex").slice(0, 16), digest, nome);
  }
});

test("Mac app: stop and restart find service by whole root, take down tree and do not call launchd", () => {
  const ws = workspaceLocal();
  const no = "/Applications/Revy.app/Contents/MacOS/node", servico = (nome, raiz) => `${no} /m/ops/operations/service.mjs rodar ${nome} --raiz ${raiz}`;
  const ps = `   10     1 ${servico("gateway", ws)}\n   11    10 openclaw-gateway\n   12    11 ${no} mcp.mjs\n   20     1 ${servico("painel", ws)}\n   21    20 ${no} server.mjs\n   30     1 ${servico("gateway", `${ws} 2`)}\n   40     1 openclaw --profile outro gateway\n`;
  const rodar = (nomes, pidProprio, teimoso) => {
    const chamadas = [], sinais = [], vivos = new Set([10, 11, 12, 20, 21, 30, 40]);
    const matar = (pid, s) => { if (!vivos.has(pid)) throw new Error("ESRCH"); if (s === 0) return; sinais.push([pid, s]); if (pid !== teimoso || s === "SIGKILL") vivos.delete(pid); };
    const r = reiniciar(nomes, { raiz: ws, plataforma: "darwin", ambiente: { BRAIN_SUPERVISOR: "desktop" }, pidProprio, matar, dormir: () => {}, executar: (c) => { chamadas.push(c); return { status: 0, stdout: ps, stderr: "" }; } });
    return { r, sinais, chamadas };
  };
  const g = rodar(["gateway"], 21, 12);
  assert.deepEqual(g.r, [{ nome: "gateway", mortos: [10, 11, 12], subiu: true }]);
  assert.deepEqual(g.sinais, [[10, "SIGTERM"], [11, "SIGTERM"], [12, "SIGTERM"], [12, "SIGKILL"]]);
  assert.deepEqual(g.chamadas, ["ps"]);
  assert.deepEqual(rodar(["painel"], 21).sinais, [[20, "SIGTERM"], [21, "SIGKILL"]], "o painel que se reinicia sai por último");
  assert.throws(() => parar(["gateway"], { raiz: ws, plataforma: "darwin", ambiente: {}, executar: () => ({ status: 0, stdout: "" }) }), /só o Windows/);
});
