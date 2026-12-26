#!/usr/bin/env node
// The real Linux update, with real systemd services: installs the last version with the Portuguese folder names, creates data, updates to
// this checkout by the path a real installation uses, checks, restarts everything and checks again.
// Only for a disposable Linux (.github/workflows/linux-update-test.yml): uses the home, the services and the Docker of the account running.
//   node linux-update.mjs computer   the installation on a person's computer, updated by `instalar.mjs --atualizar`
//   node linux-update.mjs server     the server with the automatic deploy, which notices the new main by itself
//   node linux-update.mjs logs       what the services wrote, for when one of the above fails
// It goes away together with ops/operations/handover.mjs.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseEnv } from "node:util";
import { raizDoMotor } from "../common/roots.mjs";

// The last main before the English names. Fixed: the rehearsal stays valid after the merge.
export const OLD = "e1b78ee9";
const OLD_ADDRESS = "ops/operacao/servico.mjs", NEW_ADDRESS = "ops/operations/service.mjs";
const PREFIX = "revy-", OWNER = "ensaio", PHRASE = "Guarde esta frase";

// What each installation has. `always` stays up, `timers` run on a schedule, `onDemand` only with someone connected.
export const SERVICES = {
  computer: { always: ["gateway", "painel"], timers: ["timer", "timer-lento", "vigia"], onDemand: ["whatsapp-pessoal"] },
  server: { always: ["gateway", "painel", "xvfb", "novnc", "navegador"], timers: ["timer", "timer-lento", "vigia", "resumo", "backup", "deploy"], onDemand: ["whatsapp-pessoal", "prospeccao"] },
};

// Who may still be under the old address that forwards, from the update to the first full restart. On the server, only the virtual screen:
// the automatic deploy points it to the new address but does not restart it, because the browser runs on it.
export const FORWARDER = { computer: Object.values(SERVICES.computer).flat(), server: ["xvfb"] };

// ---- what counts as "came back" (pure, tested in linux-update.test.mjs) ----

// `systemctl show`: KEY=value lines.
export const parseShow = (text) => Object.fromEntries(text.split("\n").filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));

// The engine files a command line runs, relative to the engine. runtime/ and node_modules/ are not ours.
export const engineFiles = (engine, line) => line.split(/[\s"'\0]+/).filter((w) => w.startsWith(`${engine}/ops/`) || w.startsWith(`${engine}/site/`)).map((w) => w.slice(engine.length + 1)).filter((f) => /\.(mjs|js|sh)$/.test(f));

// Two looks some seconds apart: a service that keeps falling is "active" in between, but changes process.
export function serviceProblems(services, before, after) {
  const problems = [];
  for (const name of services.always) {
    const a = before[`${name}.service`], b = after[`${name}.service`];
    if (b?.ActiveState !== "active" || b.SubState !== "running") problems.push(`${name}: not running (${b?.ActiveState}/${b?.SubState})`);
    else if (a?.MainPID !== b.MainPID || a.NRestarts !== b.NRestarts) problems.push(`${name}: keeps restarting`);
  }
  for (const name of services.timers) if (after[`${name}.timer`]?.ActiveState !== "active") problems.push(`${name}: its schedule is off (${after[`${name}.timer`]?.ActiveState})`);
  for (const name of services.onDemand) {
    const s = after[`${name}.service`];
    if (s?.LoadState !== "loaded" || s.ActiveState === "failed") problems.push(`${name}: ${s?.LoadState}/${s?.ActiveState}`);
  }
  return problems;
}

// Every service registered at `address`, on disk and in what systemd loaded.
export function addressProblems(services, units, address) {
  return [...services.always, ...services.timers, ...services.onDemand].flatMap((name) => {
    const u = units[`${name}.service`];
    return [["file", u?.file], ["loaded unit", u?.ExecStart]].filter(([, text]) => !text?.includes(`/${address} `)).map(([where]) => `${name}: its ${where} does not point to ${address}`);
  });
}

// The processes alive may only run files the new version has. `forwarder`: the services that may still be under the old address (FORWARDER).
export function processProblems(units, { engine, tracked, forwarder }) {
  return Object.entries(units).flatMap(([unit, { processes = [] }]) => [...new Set(processes.flatMap((line) => engineFiles(engine, line)))]
    .filter((f) => !tracked.has(f) || (f === OLD_ADDRESS && !forwarder.some((name) => unit === `${name}.service`))).map((f) => `${unit}: still runs ${f}`));
}

// ---- the disposable machine ----
const HOME = homedir(), WORK = join(HOME, "linux-update"), ORIGIN = join(WORK, "origin.git"), ENGINE = join(HOME, "revy-agents"), WS = join(HOME, "brain");
const UNITS = join(HOME, ".config", "systemd", "user");
const start = Date.now();
const say = (t) => console.log(`[${((Date.now() - start) / 1000).toFixed(0).padStart(5)} s] ${t}`);
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

// Shows the command and what it says; without `ok`, only 0 passes.
function run(cmd, args, { cwd = ENGINE, ok = [0], env, timeout = 15 * 60_000 } = {}) {
  say(`$ ${[cmd, ...args].join(" ")}`);
  const r = spawnSync(cmd, args, { cwd, stdio: ["ignore", "inherit", "inherit"], timeout, env: { ...process.env, ...env } });
  if (!ok.includes(r.status)) throw new Error(`${cmd} ${args.join(" ")}: exit ${r.status ?? r.signal ?? r.error?.code}`);
  return r.status;
}
function read(cmd, args, { cwd = ENGINE, quiet = false } = {}) {
  const r = spawnSync(cmd, args, { cwd, encoding: "utf8", timeout: 60_000, maxBuffer: 64e6 });
  if (r.status !== 0 && !quiet) throw new Error(`${cmd} ${args.join(" ")}: exit ${r.status ?? r.error?.code}: ${r.stderr}`);
  return (r.stdout ?? "").trim();
}
async function until(what, check, limitS, stepMs = 3000) {
  const end = Date.now() + limitS * 1000;
  let last;
  while (Date.now() < end) {
    try { const v = await check(); if (v) return v; } catch (e) { if (e.fatal) throw e; last = e; }
    await sleep(stepMs);
  }
  throw new Error(`${what}: did not happen in ${limitS} s${last ? ` (${last.message})` : ""}`);
}
const userctl = (...args) => read("systemctl", ["--user", ...args]);
// The message names each problem: it is what shows at the end of a red run.
const none = (problems, what) => { if (problems.length) throw new Error(`${what}: ${problems.join("; ")}`); };
const env = () => parseEnv(readFileSync(join(WS, ".env"), "utf8"));

function processesOf(unit) {
  const group = userctl("show", unit, "-p", "ControlGroup", "--value");
  if (!group) return [];
  let pids;
  try { pids = readFileSync(join("/sys/fs/cgroup", group, "cgroup.procs"), "utf8").split("\n").filter(Boolean); } catch { return []; }
  return pids.map((p) => { try { return readFileSync(`/proc/${p}/cmdline`, "utf8"); } catch { return ""; } }).filter(Boolean);
}
function look(services) {
  const of = (unit) => parseShow(userctl("show", PREFIX + unit, "-p", "LoadState,ActiveState,SubState,MainPID,NRestarts,ExecMainStatus,ExecStart"));
  const seen = {};
  for (const name of [...services.always, ...services.timers, ...services.onDemand]) {
    const unit = `${name}.service`, file = join(UNITS, PREFIX + unit);
    seen[unit] = { ...of(unit), file: existsSync(file) ? readFileSync(file, "utf8") : "", processes: processesOf(PREFIX + unit) };
  }
  for (const name of services.timers) seen[`${name}.timer`] = of(`${name}.timer`);
  return seen;
}

// ---- the dashboard, as a browser ----
const base = () => `http://127.0.0.1:${env().PAINEL_PORT}`;
async function signIn(password) {
  const r = await fetch(`${base()}/entrar`, { method: "POST", redirect: "manual", body: new URLSearchParams({ usuario: OWNER, senha: password }) });
  assert.equal(r.status, 303, "the password from before does not sign in");
  const cookie = r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const get = (path) => fetch(base() + path, { headers: { cookie }, redirect: "manual" });
  const api = async (path, body) => {
    const headers = { cookie };
    if (body) Object.assign(headers, { "Content-Type": "application/json", "X-Painel-CSRF": (await (await get("/api/agentes")).json()).csrf });
    const a = await fetch(base() + path, { headers, ...(body && { method: "POST", body: JSON.stringify(body) }) });
    const text = await a.text();
    assert.equal(a.status, 200, `${path}: ${a.status} ${text.slice(0, 300)}`);
    return JSON.parse(text);
  };
  return { get, api };
}
async function ready() {
  await until("the dashboard and the gateway answering", async () => {
    const ask = (url) => fetch(url, { signal: AbortSignal.timeout(5000) }).then((r) => r.json());
    return (await ask(`${base()}/saude`)).painel === "ok" && (await ask(`http://127.0.0.1:${env().BRAIN_GATEWAY_PORTA}/readyz`)).ready === true;
  }, 300);
}
function query(sql) {
  const { projetoBanco } = JSON.parse(readFileSync(join(WS, "config", "cliente.json"), "utf8"));
  return read("docker", ["exec", `${projetoBanco}-banco-1`, "psql", "-U", "brain", "-d", "brain", "-tAc", sql]);
}
const migrations = () => query("select nome from migracoes order by nome").split("\n");

async function createData(password) {
  const { api } = await signIn(password);
  const made = await api("/api/agentes/criar", { dados: { nome: "Agente do Ensaio", personagem: "trabalho", faz: "Testa", instrucoes: "Responda curto.", contas: [] } });
  const data = { password, agent: made.id, chat: randomUUID(), note: join(WS, "Projects", "ensaio.md"), migrations: migrations() };
  await api("/api/conversas/salvar", { id: data.chat, titulo: "Ensaio", agente: data.agent, mensagens: [{ role: "user", texto: PHRASE }, { role: "assistant", texto: "Guardada" }] });
  writeFileSync(data.note, `${PHRASE}\n`);
  return data;
}
async function checkData(data) {
  const { get, api } = await signIn(data.password);
  const page = await get("/conversa");
  assert.equal(page.status, 200, "the dashboard does not open");
  assert.match(await page.text(), /<html/i);
  assert.ok((await api("/api/agentes")).agentes.some((a) => a.id === data.agent), "the agent is gone");
  assert.ok(JSON.stringify(await api(`/api/conversas?agente=${data.agent}`)).includes(PHRASE), "the chat is gone from the dashboard");
  assert.equal(query(`select count(*) from mensagens where conversa = '${data.chat}'`), "2", "the chat messages are gone from the database");
  assert.equal(readFileSync(data.note, "utf8"), `${PHRASE}\n`, "the file is gone");
  const now = new Set(migrations());
  none(data.migrations.filter((m) => !now.has(m)), "the database lost migrations");
  return get;
}

// ---- the checks ----

// Runs each scheduled job now instead of waiting for its time, and returns the exit codes. 2 is a job's own alert (no channel here).
async function runJobs(services, baseline) {
  const codes = {};
  for (const name of services.timers) {
    for (let attempt = 1; ; attempt++) {
      const r = spawnSync("systemctl", ["--user", "start", `${PREFIX}${name}.service`], { stdio: "ignore", timeout: 15 * 60_000 });
      // The schedule may start the next run before the code is read: then it is only known that this one failed.
      const code = userctl("show", `${PREFIX}${name}.service`, "-p", "ExecMainStatus", "--value");
      codes[name] = r.status === 0 ? "0" : code === "0" ? "failed" : code;
      // Right after a restart a job may see something still starting.
      if (!baseline || codes[name] === "0" || codes[name] === baseline[name] || attempt === 3) break;
      await sleep(30_000);
    }
  }
  say(`scheduled jobs: ${JSON.stringify(codes)}`);
  if (baseline) for (const [name, code] of Object.entries(codes)) assert.ok(code === "0" || code === baseline[name], `${name}: exits with ${code}; before the update, ${baseline[name]}`);
  return codes;
}
async function servicesUp(services) {
  const before = look(services);
  await sleep(25_000); // longer than RestartSec
  const after = look(services);
  none(serviceProblems(services, before, after), "a service did not come back");
  return after;
}
async function checkAll(when, { services, data, baseline, target, forwarder }) {
  say(`checking: ${when}`);
  await ready();
  await runJobs(services, baseline);
  const units = await servicesUp(services);
  assert.equal(read("git", ["rev-parse", "HEAD"]), target);
  none(addressProblems(services, units, NEW_ADDRESS), "a service still points to the old address");
  none(processProblems(units, { engine: ENGINE, tracked: new Set(read("git", ["ls-files"]).split("\n")), forwarder }), "a process still runs an old file");
  const files = units["painel.service"].processes.flatMap((l) => engineFiles(ENGINE, l));
  assert.ok(files.includes("site/server/server.mjs"), `the dashboard runs ${files}`);
  const get = await checkData(data);
  for (const path of ["/theme.js", "/tema.js"]) assert.equal((await get(path)).status, 200, path);
  say(`ok: ${when}: ${services.always.join(", ")} running; ${services.timers.join(", ")} scheduled; dashboard and data in place`);
}

// ---- the installation of before ----

// The password is only asked in a terminal: `script` gives one, and each question is answered as it appears.
export function answerInTerminal(command, answer, { cwd, limitMs = 60_000 } = {}) {
  return new Promise((ok, fail) => {
    const p = spawn("script", ["-qec", command, "/dev/null"], { cwd, stdio: ["pipe", "pipe", "inherit"] });
    const clock = setTimeout(() => { p.kill("SIGKILL"); fail(new Error(`${command}: no answer in ${limitMs / 1000} s`)); }, limitMs);
    let shown = "";
    p.stdout.setEncoding("utf8");
    p.stdout.on("data", (t) => {
      shown += t;
      if (shown.endsWith(": ")) { shown += "\n"; setTimeout(() => p.stdin.write(`${answer}\r`), 300); }
    });
    p.on("error", (e) => { clearTimeout(clock); fail(e); });
    p.on("close", (code) => { clearTimeout(clock); p.stdin.destroy(); if (code === 0) ok(shown); else fail(new Error(`${command}: exit ${code}: ${shown}`)); });
  });
}

function publish(sha) {
  // main is what a server follows; the `estavel` tag, a person's computer.
  run("git", ["push", "-q", "--force", ORIGIN, `${sha}:refs/heads/main`, `${sha}:refs/tags/estavel`], { cwd: raizDoMotor() });
}

async function installOld(old) {
  mkdirSync(WORK, { recursive: true });
  run("git", ["init", "-q", "--bare", "-b", "main", ORIGIN], { cwd: WORK });
  publish(old);
  // From here on, the steps of the old INSTALAR.md.
  run("git", ["clone", "-q", ORIGIN, ENGINE], { cwd: HOME });
  run("git", ["checkout", "-q", "--detach", "estavel"]);
  run("npm", ["ci", "--no-audit", "--no-fund"]);
  const install = (ok) => run("node", ["ops/operacao/instalar.mjs", "--workspace", WS, "--dono", OWNER], { ok });
  install([11]); // stops at the password, as the guide says
  const password = randomBytes(12).toString("hex");
  await answerInTerminal("node ops/operacao/instalar.mjs senha", password, { cwd: ENGINE });
  if (install([0, 13]) === 13) { await sleep(60_000); install([0]); } // slow start: the guide says to run it again
  return password;
}

// From the computer's installation to the server's: engine on main, not local, every unit and the automatic deploy.
async function becomeServer() {
  const { brain } = JSON.parse(readFileSync(join(ENGINE, "package.json"), "utf8"));
  run("node", ["ops/operacao/servico.mjs", "remover", "--raiz", WS]);
  // The two plugins a server's gateway needs (ops/agent/gateway.sh).
  for (const p of ["groq-provider", "parallel-plugin"]) run("bash", ["ops/agente/gateway.sh", "plugins", "install", `@openclaw/${p}@${brain.openclaw}`], { env: { BRAIN_CONFIG_GERAR: "0" } });
  renameSync(join(ENGINE, "runtime"), join(HOME, `.openclaw-${PREFIX.slice(0, -1)}`, "runtime"));
  rmSync(join(ENGINE, "estado", "instalacao.json"));
  run("git", ["checkout", "-q", "main"]);
  const file = join(WS, "config", "cliente.json");
  writeFileSync(file, `${JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), local: false, canalMotor: "main" }, null, 2)}\n`);
  mkdirSync(join(WORK, "backups"));
  appendFileSync(join(WS, ".env"), `\nBACKUP_DESTINO=${join(WORK, "backups")}\nBACKUP_CHAVE=${randomBytes(32).toString("base64")}\n`);
  run("npx", ["playwright", "install", "--no-shell", "chromium"]);
  // The commands it prints are the ones a person runs, up to "# parar tudo:". The linger one needs sudo here: the workflow did it.
  const printed = read("node", ["ops/operacao/servico.mjs", "units", "--raiz", WS]);
  const commands = printed.split("\n").filter((l) => /^(mkdir|cp|systemctl) /.test(l));
  for (const c of commands.slice(0, commands.findIndex((l) => l.includes(" disable ")))) run("bash", ["-c", c]);
}

// ---- the update ----
async function updateComputer(services) {
  run("node", ["ops/operacao/instalar.mjs", "--atualizar"], { timeout: 20 * 60_000 });
  say("updated; now the services have to move by themselves");
  await until("the services moving to the new address", () => addressProblems(services, look(services), NEW_ADDRESS).length === 0, 300);
}
async function updateServer(target) {
  say("the new version is on main; from here on nobody touches the server (it waits 10 minutes before applying)");
  const file = join(ENGINE, ".git", "brain-deploy.json");
  let last = "";
  await until("the automatic deploy", () => {
    const d = JSON.parse(readFileSync(file, "utf8"));
    const now = ["segurando", "esperando", "aplicando", "falhou", "voltou", "caidos"].filter((k) => d[k]).join(", ");
    if (now !== last) say(`deploy: ${(last = now) || "nothing pending"}`);
    if (d.falhou || d.voltou || d.caidos) throw Object.assign(new Error(`the deploy failed: ${JSON.stringify(d)}`), { fatal: true });
    return d.motor === target;
  }, 30 * 60, 5000);
}

// Everything the account runs stops, and only what is enabled comes back, without anyone signed in: what a reboot does to the services.
async function restartAll() {
  const unit = `user@${process.getuid()}.service`;
  run("sudo", ["systemctl", "restart", unit], { cwd: HOME, timeout: 5 * 60_000 });
  await until("the user's systemd answering", () => userctl("list-units", "--no-legend"), 60);
}

// The check itself has to fail when a service is down: without this, a green rehearsal proves nothing.
async function proveItFails(services) {
  for (const name of services.always.filter((n) => n === "painel" || n === "gateway")) {
    run("systemctl", ["--user", "stop", `${PREFIX}${name}.service`]);
    await assert.rejects(servicesUp(services), (e) => e.message.includes(`did not come back: ${name}: not running`));
    run("systemctl", ["--user", "start", `${PREFIX}${name}.service`]);
    say(`ok: with ${name} stopped on purpose, the check fails`);
  }
}

async function rehearse(mode) {
  const services = SERVICES[mode], repo = raizDoMotor();
  const old = read("git", ["rev-parse", `${OLD}^{commit}`], { cwd: repo }), target = read("git", ["rev-parse", "HEAD"], { cwd: repo });
  assert.notEqual(old, target);
  say(`${mode}: from ${old} to ${target}`);
  const password = await installOld(old);
  if (mode === "server") await becomeServer();

  await ready();
  const baseline = await runJobs(services), units = await servicesUp(services);
  none(addressProblems(services, units, OLD_ADDRESS), "the installation does not start from the old names");
  const data = await createData(password);
  await checkData(data);
  say("ok: the version of before is up, with the old names and data");

  if (mode === "server") await until("the deploy noting where it starts", () => JSON.parse(readFileSync(join(ENGINE, ".git", "brain-deploy.json"), "utf8")).motor === old, 180);
  publish(target);
  await (mode === "server" ? updateServer(target) : updateComputer(services));
  const rest = { services, data, baseline, target };
  await checkAll("after the update", { ...rest, forwarder: FORWARDER[mode] });
  await restartAll();
  await checkAll("after restarting everything", { ...rest, forwarder: [] });
  await proveItFails(services);
  say("PASSED");
}

// ---- the record of the services ----
function logs() {
  let secrets = [];
  try { secrets = Object.values(env()).filter((v) => v.length >= 12 && !v.startsWith("/")); } catch { /* it stopped before the .env */ }
  const hide = (t) => secrets.reduce((s, v) => s.replaceAll(v, "***"), t);
  const show = (title, text) => console.log(`::group::${title}\n${hide(text).trimEnd() || "(empty)"}\n::endgroup::`);
  const tail = (file, lines) => { try { return readFileSync(file, "utf8").split("\n").slice(-lines).join("\n"); } catch (e) { return e.message; } };
  const from = (cmd, args) => { const r = spawnSync(cmd, args, { encoding: "utf8", timeout: 60_000, maxBuffer: 64e6 }); return `${r.stdout ?? ""}${r.stderr ?? ""}`; };
  show("services", from("systemctl", ["--user", "list-units", `${PREFIX}*`, "--all", "--no-pager"]));
  for (const file of existsSync(UNITS) ? readdirSync(UNITS).filter((f) => f.startsWith(PREFIX) && f.endsWith(".service")).sort() : []) {
    show(`${file}: state and journal`, `${from("systemctl", ["--user", "status", file, "--no-pager", "--full", "--lines=0"])}\n${tail(join(UNITS, file), 40)}\n${from("sudo", ["journalctl", "--no-pager", "-n", "100", `_SYSTEMD_USER_UNIT=${file}`, "+", `USER_UNIT=${file}`])}`);
  }
  const git = join(WS, ".git");
  for (const file of existsSync(git) ? readdirSync(git).filter((f) => /^brain-servico-.*\.log$/.test(f)).sort() : []) show(file, tail(join(git, file), 150));
  show("deploy", tail(join(ENGINE, ".git", "brain-deploy.json"), 100));
  show("database", from("docker", ["ps", "-a"]));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const mode = process.argv[2];
  if (process.platform !== "linux" || process.env.GITHUB_ACTIONS !== "true") throw new Error("only on a disposable GitHub Actions Linux: it installs services and restarts everything of this account");
  process.env.XDG_RUNTIME_DIR = `/run/user/${process.getuid()}`; // the runner has no session of its own
  if (mode === "logs") logs();
  else if (SERVICES[mode]) {
    if (existsSync(ENGINE) || existsSync(WS)) throw new Error(`${basename(ENGINE)} or ${basename(WS)} already exists in ${dirname(ENGINE)}: not a clean machine`);
    await rehearse(mode);
    process.exit(0);
  } else throw new Error("usage: linux-update.mjs computer|server|logs");
}
