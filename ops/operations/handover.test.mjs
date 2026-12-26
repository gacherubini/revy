import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { raizDoMotor } from "../common/roots.mjs";
import { arquivoDoMarcador } from "./busy.mjs";
import { guardarMexido } from "./deploy.mjs";
import { PRAZO_MS, limparArquivosAntigos, passarServicos, trazerArquivosAntigos } from "./handover.mjs";
import { donoDoBancoNoDocker, donoDoPerfil } from "./install-owners.mjs";
import { ehDoServico, plistDoServico, registros, unitDoServico, xmlDaTarefa } from "./service.mjs";

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const escrever = (raiz, rel, texto) => { mkdirSync(dirname(join(raiz, rel)), { recursive: true }); writeFileSync(join(raiz, rel), texto); };
function pastaTemporaria(t) {
  const p = realpathSync(mkdtempSync(join(tmpdir(), "passagem-")));
  t.after(() => rmSync(p, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
  return p;
}
function repo(pasta) {
  mkdirSync(pasta, { recursive: true });
  git(pasta, "init", "-q", "-b", "main");
  for (const [k, v] of [["user.email", "g@x.invalid"], ["user.name", "g"], ["commit.gpgsign", "false"]]) git(pasta, "config", k, v);
  return pasta;
}
const commitar = (raiz, mensagem) => { git(raiz, "add", "-A"); git(raiz, "commit", "-q", "-m", mensagem); return git(raiz, "rev-parse", "HEAD"); };

// ---- old files while old processes live ----
function motorTrocado(t) {
  const m = repo(join(pastaTemporaria(t), "motor"));
  escrever(m, "site/servidor/server.mjs", "velho\n"); escrever(m, "ops/comum/u [1].mjs", "u velho\n"); escrever(m, "ops/comum/u.test.mjs", "teste\n"); escrever(m, "ops/operacao/servico.mjs", "velho\n");
  commitar(m, "old");
  for (const p of ["site", "ops"]) rmSync(join(m, p), { recursive: true });
  escrever(m, "site/server/server.mjs", "novo\n"); escrever(m, "ops/common/u.mjs", "u novo\n"); escrever(m, "ops/operacao/servico.mjs", "passagem\n");
  commitar(m, "new");
  return m;
}
const ler = (m, rel) => (existsSync(join(m, rel)) ? readFileSync(join(m, rel), "utf8") : null);

test("the running code finds its old files, and the deploy does not take them for a local change", (t) => {
  const m = motorTrocado(t);
  assert.equal(trazerArquivosAntigos(m), 2);
  assert.deepEqual([ler(m, "site/servidor/server.mjs"), ler(m, "ops/comum/u [1].mjs"), ler(m, "ops/comum/u.test.mjs"), ler(m, "ops/operacao/servico.mjs")], ["velho\n", "u velho\n", null, "passagem\n"]);
  const comGit = (args) => { const r = spawnSync("git", args, { cwd: m, encoding: "utf8" }); return { status: r.status, stdout: r.stdout, stderr: r.stderr }; };
  assert.equal(guardarMexido({ git: comGit, pastaPatches: join(m, "..", "patches") }), null);
  assert.equal(ler(m, "site/servidor/server.mjs"), "velho\n");
});

test("a day later the old files leave, with their folders and the ignore block; what git tracks stays", (t) => {
  const m = motorTrocado(t), exclude = join(m, ".git", "info", "exclude"), antes = readFileSync(exclude, "utf8");
  trazerArquivosAntigos(m, { agora: 1000 }); trazerArquivosAntigos(m, { agora: 1000 });
  assert.equal(limparArquivosAntigos(m, { agora: 999 + PRAZO_MS }), false);
  assert.ok(existsSync(join(m, "site/servidor")));
  assert.equal(limparArquivosAntigos(m, { agora: 1000 + PRAZO_MS }), true);
  assert.deepEqual([existsSync(join(m, "site/servidor")), existsSync(join(m, "ops/comum")), ler(m, "ops/operacao/servico.mjs"), readFileSync(exclude, "utf8"), git(m, "status", "--porcelain")], [false, false, "passagem\n", antes, ""]);
  assert.equal(limparArquivosAntigos(m, { agora: 9e15 }), false);
});

test("back to the old commit, or installed after the change: nothing to bring", (t) => {
  const m = motorTrocado(t);
  git(m, "reset", "-q", "--hard", "HEAD~1");
  assert.equal(trazerArquivosAntigos(m), 0);
  const novo = repo(join(pastaTemporaria(t), "novo"));
  escrever(novo, "site/server/server.mjs", "novo\n"); commitar(novo, "new");
  assert.equal(trazerArquivosAntigos(novo), 0);
});

// ---- registered services ----
const paraOVelho = (texto) => texto.replace(/ops([\\/])operations\1service\.mjs/g, "ops$1operacao$1servico.mjs");
function workspace(t, extra = {}) {
  const casa = pastaTemporaria(t), raiz = repo(join(casa, "brain"));
  escrever(raiz, "config/cliente.json", JSON.stringify({ nome: "X", local: true, perfil: "revy", prefixoUnits: "revy-", rotuloMac: "dev.revy.", ...extra }));
  return { casa, raiz };
}
function falso(resposta = () => ({})) {
  const chamadas = [];
  return { chamadas, executar: (c, a) => { chamadas.push([c, ...a].join(" ")); return { status: 0, stdout: "", stderr: "", ...resposta(c, a) }; } };
}

test("Linux: old units end up with the new address, without restarting the dashboard; the second time there is nothing to do", (t) => {
  const { casa, raiz } = workspace(t), pasta = join(casa, ".config", "systemd", "user");
  const nomes = ["gateway", "painel", "timer", "timer-lento", "vigia", "whatsapp-pessoal"];
  const novas = Object.fromEntries(nomes.map((n) => [n, unitDoServico(n, { motor: "/opt/motor", workspace: raiz, node: "/usr/bin/node", casa }).service]));
  for (const n of nomes) escrever(pasta, `revy-${n}.service`, paraOVelho(novas[n]));
  escrever(pasta, "outro.service", paraOVelho(novas.painel));
  const s = falso((c, a) => (a.includes("is-active") ? { status: 3 } : {}));
  const passar = () => passarServicos({ raiz, plataforma: "linux", casa, executar: s.executar, ambiente: {} });
  assert.equal(passar(), "passou");
  for (const n of nomes) assert.equal(readFileSync(join(pasta, `revy-${n}.service`), "utf8"), novas[n], n);
  assert.match(readFileSync(join(pasta, "outro.service"), "utf8"), /operacao/);
  assert.deepEqual(s.chamadas.slice(1), ["systemctl --user daemon-reload", "systemctl --user try-restart revy-whatsapp-pessoal.service", "systemctl --user try-restart revy-prospeccao.service"]);
  assert.equal(passar(), "nada");
});

test("Linux with the automatic deploy on, the desktop app and an update in progress: hands off", (t) => {
  const { casa, raiz } = workspace(t), arquivo = join(casa, ".config", "systemd", "user", "revy-painel.service");
  escrever(dirname(arquivo), "revy-painel.service", "ExecStart=/m/ops/operacao/servico.mjs rodar painel\n");
  const motor = join(casa, "motor"), base = { raiz, plataforma: "linux", casa, executar: falso().executar, ambiente: {} };
  assert.equal(passarServicos(base), "deploy");
  assert.equal(passarServicos({ ...base, ambiente: { BRAIN_SUPERVISOR: "desktop" } }), "nada");
  escrever(motor, "estado/instalacao.json", JSON.stringify({ workspace: raiz, atualizando: true }));
  assert.equal(passarServicos({ ...base, motor }), "nada");
  assert.match(readFileSync(arquivo, "utf8"), /operacao/);
});

test("Windows: each old task is registered again with the same text and the new address, the timer last", (t) => {
  const { raiz } = workspace(t);
  const xml = (nome, extra) => xmlDaTarefa({ nome, descricao: "É a tarefa.", ...extra }, { raiz: "C:\\Users\\João\\brain", motor: "C:\\motor", node: "C:\\node.exe", conhost: "C:\\conhost.exe", usuario: "S-1-5-21-1" }).replaceAll("C:\\motor/", "C:\\motor\\").replaceAll("ops/operations/service.mjs", "ops\\operations\\service.mjs");
  const novas = { "revy-timer": xml("timer", { aCadaMin: 1 }), "revy-backup": xml("backup", { diarioAs: "04:15" }), "revy-painel": xml("painel", { noLogon: true }) };
  const gravadas = [];
  const s = falso((c, a) => {
    if (c === "powershell") return { stdout: JSON.stringify([...Object.entries(novas).map(([nome, x]) => ({ nome, xml: paraOVelho(x) })), { nome: "revy-meu", xml: paraOVelho(novas["revy-timer"]) }]) };
    gravadas.push([a[2], readFileSync(a[4], "utf16le").replace(/^\ufeff/, "")]);
    return {};
  });
  assert.equal(passarServicos({ raiz, plataforma: "win32", executar: s.executar, ambiente: {} }), "passou");
  assert.deepEqual(gravadas.map(([n]) => n), ["revy-painel", "revy-backup", "revy-timer"]);
  for (const [n, x] of gravadas) { assert.equal(x, novas[n]); assert.ok(!x.includes("operacao")); }
});

test("macOS: old plists are loaded again with the new address; the timer goes last, from another process", (t) => {
  const { casa, raiz } = workspace(t), pasta = join(casa, "Library", "LaunchAgents");
  const nomes = ["gateway", "painel", "timer", "vigia"];
  const nova = (n) => plistDoServico(n, { raiz, motor: "/opt/motor", node: "/usr/bin/node" });
  for (const n of nomes) escrever(pasta, `dev.revy.${n}.plist`, paraOVelho(nova(n)));
  const noDisco = (n) => readFileSync(join(pasta, `dev.revy.${n}.plist`), "utf8") === nova(n);
  let rodando = "vigia";
  const s = falso((c, a) => (a[0] === "print" && a[1].endsWith(rodando) ? { stdout: "\tstate = running\n" } : {})), soltos = [];
  const passar = (extra) => passarServicos({ raiz, plataforma: "darwin", casa, uid: 501, executar: s.executar, dormir: () => {}, ambiente: {}, soltar: (r) => soltos.push(r), ...extra });

  const marcador = arquivoDoMarcador(join(raiz, ".git"));
  writeFileSync(marcador, JSON.stringify({ pid: process.pid, desde: "x" }));
  assert.equal(passar(), "falta");
  assert.deepEqual(nomes.map(noDisco), [false, false, false, false], "conversa em andamento e rodada no meio esperam");
  rmSync(marcador);
  assert.equal(passar(), "falta");
  assert.deepEqual(nomes.map(noDisco), [true, true, false, false]);
  rodando = "nenhum";
  assert.equal(passar(), "solta");
  assert.deepEqual([nomes.map(noDisco), soltos], [[true, true, false, true], [raiz]]);
  assert.equal(passar({ solto: true }), "passou");
  assert.ok(noDisco("timer"));
  assert.deepEqual(s.chamadas.slice(-2), ["launchctl bootout gui/501/dev.revy.timer", `launchctl bootstrap gui/501 ${join(pasta, "dev.revy.timer.plist")}`]);
  assert.equal(passar(), "nada");
});

test("macOS: refused by launchd, the plist goes back and the next minute tries again", (t) => {
  const { casa, raiz } = workspace(t), pasta = join(casa, "Library", "LaunchAgents");
  const velho = paraOVelho(plistDoServico("painel", { raiz, motor: "/opt/motor", node: "/usr/bin/node" }));
  escrever(pasta, "dev.revy.painel.plist", velho);
  const s = falso((c, a) => (a[0] === "bootstrap" ? { status: 5 } : {}));
  assert.equal(passarServicos({ raiz, plataforma: "darwin", casa, uid: 501, executar: s.executar, dormir: () => {}, ambiente: {} }), "falta");
  assert.equal(readFileSync(join(pasta, "dev.revy.painel.plist"), "utf8"), velho);
});

test("a process and a task from the old address are still recognized as this installation's", (t) => {
  assert.ok(ehDoServico("painel", 'node "C:\\motor\\ops\\operacao\\servico.mjs" rodar painel --raiz "C:\\b"', "C:\\b"));
  const { raiz } = workspace(t);
  const executar = () => ({ status: 0, stderr: "", stdout: JSON.stringify({ nome: "revy-painel", linha: '--headless "C:\\n.exe" "C:\\motor\\ops\\operacao\\servico.mjs" rodar painel --raiz "C:\\b"' }) });
  assert.deepEqual(registros({ raiz, plataforma: "win32", executar }), [{ rotulo: "revy-painel", motor: "C:\\motor", workspace: "C:\\b" }]);
});

test("the profile and the database from before the change are still recognized as this installation's", (t) => {
  const { casa, raiz } = workspace(t), motor = join(casa, "motor"), perfil = join(casa, ".openclaw-revy");
  escrever(perfil, "openclaw.json", JSON.stringify({ plugins: { load: { paths: [`${motor}/ops/agente/plugin`] } } }));
  assert.equal(donoDoPerfil(perfil, { motor }).dono, "daqui");
  const rotulos = { "com.docker.compose.project.environment_file": join(raiz, ".env"), "com.docker.compose.project.config_files": join(motor, "ops", "comum", "banco", "compose.yml") };
  assert.deepEqual(donoDoBancoNoDocker("revy-banco", { executar: () => ({ status: 0, stdout: JSON.stringify(rotulos), stderr: "" }) }), { motor, workspace: raiz });
});

// ---- the addresses that stay ----
test("old service address forwards the whole command line", (t) => {
  const { raiz } = workspace(t);
  const roda = (rel) => { const r = spawnSync(process.execPath, [join(raizDoMotor(), rel), "rodar", "nao-existe", "--raiz", raiz], { encoding: "utf8" }); return [r.status, r.stdout, r.stderr]; };
  const velho = roda("ops/operacao/servico.mjs");
  assert.match(velho[2], /serviço desconhecido: nao-existe/);
  assert.deepEqual(velho, roda("ops/operations/service.mjs"));
});

test("old Docker update address runs the new one with the same options", { skip: process.platform === "win32" }, (t) => {
  const p = pastaTemporaria(t);
  cpSync(join(raizDoMotor(), "ops/docker/atualizar.sh"), join(p, "atualizar.sh"));
  writeFileSync(join(p, "update.sh"), 'echo "novo $1"; exit 7\n');
  const r = spawnSync("sh", [join(p, "atualizar.sh"), "a b"], { encoding: "utf8" });
  assert.deepEqual([r.status, r.stdout], [7, "novo a b\n"]);
});

// ---- the deploy from before the change, real, bringing this code (needs the history: testes.yml brings it) ----
const ANTES = "83612ed4c36bb41d06e4288bf835a311d5d1ec56";
const temAntes = spawnSync("git", ["cat-file", "-e", `${ANTES}^{commit}`], { cwd: raizDoMotor() }).status === 0;
function instalacaoVelha(t, cliente) {
  const tmp = pastaTemporaria(t), aqui = raizDoMotor(), fonte = repo(join(tmp, "fonte")), motor = join(tmp, "motor"), ws = repo(join(tmp, "ws")), units = join(tmp, "units");
  git(fonte, "fetch", "-q", "--no-tags", aqui, ANTES); git(fonte, "reset", "-q", "--hard", "FETCH_HEAD");
  git(tmp, "clone", "-q", fonte, motor);
  symlinkSync(join(aqui, "node_modules"), join(motor, "node_modules"));
  escrever(motor, ".git/info/exclude", "/node_modules\n");
  escrever(ws, "config/cliente.json", JSON.stringify({ nome: "X", canalMotor: "main", ...cliente })); escrever(ws, "config/pessoas.json", "{}\n"); commitar(ws, "ws");
  const velhas = `import("${pathToFileURL(join(motor, "ops/operacao/servico.mjs")).href}").then((m) => m.gerarUnits(${JSON.stringify({ motor, workspace: ws, saida: units })}))`;
  execFileSync(process.execPath, ["-e", velhas]);
  // The new commit: this checkout, as it is on disk.
  for (const a of git(fonte, "ls-files").split("\n")) rmSync(join(fonte, a), { force: true });
  for (const a of git(aqui, "-c", "core.quotepath=off", "ls-files", "-co", "--exclude-standard").split("\n").filter((a) => existsSync(join(aqui, a)))) { mkdirSync(dirname(join(fonte, a)), { recursive: true }); cpSync(join(aqui, a), join(fonte, a)); }
  return { tmp, fonte, motor, ws, units };
}
const textos = (units) => readdirSync(units).filter((a) => a.endsWith(".service")).map((a) => readFileSync(join(units, a), "utf8")).filter((x) => x.includes("rodar "));

// git and node are real; the check of each of the hundreds of changed files is not repeated here.
const deVerdade = (cmd, args, o = {}) => {
  if (args[0] === "--check" || (cmd !== "git" && cmd !== process.execPath)) return { status: 0, stdout: "", stderr: "" };
  const r = spawnSync(cmd, args, { cwd: o.cwd, env: o.env, encoding: "utf8", maxBuffer: 1e8 });
  return { status: r.status ?? 1, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
};

for (const esperarTestes of [false, true]) test(`the deploy already in memory brings the new names and restarts everything${esperarTestes ? ", at once, with the tests green" : ", after the conversation in progress"}`, { skip: !temAntes && "without the history" }, async (t) => {
  const c = instalacaoVelha(t, { esperarTestes });
  const { rodarDeploy } = await import(pathToFileURL(join(c.motor, "ops/operacao/deploy.mjs")).href);
  const chamadas = [], alertas = [];
  let ocupado = !esperarTestes, sha;
  const executar = (cmd, args, o = {}) => {
    if (cmd === "git" || cmd === process.execPath) return deVerdade(cmd, args, o);
    if (cmd === "gh") return { status: 0, stderr: "", stdout: JSON.stringify([{ databaseId: 1, status: "completed", conclusion: "success", url: "u", headSha: sha, createdAt: "2026-01-01" }]) };
    chamadas.push([cmd, ...args].join(" "));
    return { status: 0, stdout: "", stderr: "" };
  };
  const o = { raiz: c.motor, workspace: c.ws, mesma: false, pastaPatches: join(c.tmp, "patches"), executar, alertar: async (a) => { alertas.push(a); return "enviado"; }, destinoUnits: c.units, ocupado: () => ({ ocupado }), buscasAbertas: async () => [], esperarMs: 0 };
  assert.equal((await rodarDeploy(o)).status, "inicio");
  sha = commitar(c.fonte, "English names");

  let r = await rodarDeploy(o);
  // What still runs finds its files, and what it starts from them loads.
  assert.ok(existsSync(join(c.motor, "site/server/server.mjs")));
  execFileSync(process.execPath, ["-e", `import(${JSON.stringify(pathToFileURL(join(c.motor, "site/servidor/server.mjs")).href)}).then(() => process.exit(0), (e) => { console.error(e.message); process.exit(1); })`]);
  const novo = await import(pathToFileURL(join(c.motor, "ops/operations/deploy.mjs")).href);
  if (!esperarTestes) {
    assert.equal(r.status, "esperando");
    assert.deepEqual([chamadas, textos(c.units).every((x) => x.includes("ops/operacao/servico.mjs"))], [[], true]);
    // A minute later the deploy is already the new one: the old unit calls the old address, which forwards.
    ocupado = false;
    r = await novo.rodarDeploy(o);
  }
  assert.deepEqual([r.status, r.motivo], ["ok", undefined]);
  assert.ok(textos(c.units).length > 8 && textos(c.units).every((x) => x.includes("ops/operations/service.mjs") && !x.includes("operacao")));
  for (const n of ["gateway", "navegador", "novnc", "painel"]) assert.ok(chamadas.includes(`systemctl --user restart brain-${n}.service`), n);
  for (const n of ["whatsapp-pessoal", "prospeccao"]) assert.ok(chamadas.includes(`systemctl --user try-restart brain-${n}.service`), n);
  assert.deepEqual(alertas, []);
  assert.equal((await novo.rodarDeploy(o)).status, "em-dia");
});

test("a dashboard that does not come up takes the installation back to the old names", { skip: !temAntes && "without the history" }, async (t) => {
  const c = instalacaoVelha(t, { voltarSozinho: true });
  const novo = await import(pathToFileURL(join(raizDoMotor(), "ops/operations/deploy.mjs")).href);
  let respostas = 0;
  const o = { raiz: c.motor, workspace: c.ws, mesma: false, pastaPatches: join(c.tmp, "patches"), executar: deVerdade, alertar: async () => "enviado", destinoUnits: c.units, ocupado: () => ({ ocupado: false }), buscasAbertas: async () => [], esperarMs: 0, painelResponde: async () => respostas++ > 0 };
  await novo.rodarDeploy(o);
  commitar(c.fonte, "English names");
  const r = await novo.rodarDeploy(o);
  assert.deepEqual([r.status, r.motivo], ["voltou", undefined]);
  assert.ok(textos(c.units).every((x) => x.includes("ops/operacao/servico.mjs")));
  assert.ok(existsSync(join(c.motor, "site/servidor/server.mjs")) && !existsSync(join(c.motor, "site/server/server.mjs")));
});
