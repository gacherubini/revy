// Runs gateway.sh for real (Git Bash) with HOME and USERPROFILE in a temporary folder: this machine's ~/.openclaw
// never enters. The fake `openclaw` only echoes the arguments.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { raizDoMotor } from "../common/roots.mjs";
import { ambienteDoPerfil, argumentosDoGateway, prepararPerfilDoCaso } from "../skills/skills-quality.mjs";
import { acharBash } from "../operations/service.mjs";

const BASH = acharBash();
const [maior, menor] = process.versions.node.split(".").map(Number);
const PULAR = !BASH ? "sem Git Bash" : maior < 24 || (maior === 24 && menor < 16) ? `o gateway.sh precisa de Node >= 24.16 (este é ${process.versions.node})` : false;

const pastaTemp = (t, prefixo) => {
  const dir = mkdtempSync(join(tmpdir(), prefixo));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
  return dir;
};

// Environment with nothing of brain, OpenClaw or model key: the test says what enters.
function ambienteLimpo({ casa, caminhos }) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (/^(BRAIN_|OPENCLAW_)/.test(k) || /^(ANTHROPIC|CLAUDE|OPENCODE|DEEPSEEK|GROQ|GEMINI)_/.test(k) || k.toUpperCase() === "PATH") continue;
    env[k] = v;
  }
  const chavePath = Object.keys(process.env).find((k) => k.toUpperCase() === "PATH");
  return { ...env, PATH: [...caminhos, process.env[chavePath] ?? ""].join(delimiter), HOME: casa, USERPROFILE: casa };
}

function montarWorkspace(t, { cliente, modelo, env = "", pessoas = { ana: { dono: true } } }) {
  const ws = pastaTemp(t, "ws-");
  mkdirSync(join(ws, "config"));
  writeFileSync(join(ws, "config", "pessoas.json"), JSON.stringify(pessoas));
  if (cliente) writeFileSync(join(ws, "config", "cliente.json"), JSON.stringify(cliente));
  if (modelo) writeFileSync(join(ws, "config", "modelo.json"), JSON.stringify(modelo));
  writeFileSync(join(ws, ".env"), `OPENCLAW_GATEWAY_TOKEN=abc\n${env ? env + "\n" : ""}`);
  return ws;
}

function rodarGateway(t, { cliente, modelo, env, pessoas, ambienteExtra = {}, args = [], openclawFalso = false, motor = raizDoMotor(), comWorkspace = true, naCasa = () => {} }) {
  const casa = pastaTemp(t, "casa-");
  naCasa(casa);
  const ws = montarWorkspace(t, { cliente, modelo, env, pessoas });
  const caminhos = [dirname(process.execPath)];
  if (openclawFalso) {
    const bin = pastaTemp(t, "bin-");
    // "pacote": the binary sits inside an openclaw package, as npm leaves it, and openclaw.mjs tells how node was called.
    if (openclawFalso === "pacote") {
      writeFileSync(join(bin, "package.json"), JSON.stringify({ name: "openclaw", version: "2026.9.6" }));
      writeFileSync(join(bin, "openclaw.mjs"), 'console.log("NO NODE", ...process.execArgv, ...process.argv.slice(2))');
    }
    writeFileSync(join(bin, "openclaw"), '#!/usr/bin/env bash\necho "OPENCLAW-FALSO $*"\necho "memoria: cache=${NODE_DISABLE_COMPILE_CACHE-ligado} pasta=${NODE_COMPILE_CACHE-} arenas=${MALLOC_ARENA_MAX-}"\n');
    chmodSync(join(bin, "openclaw"), 0o755);
    caminhos.unshift(bin);
  }
  const ambiente = { ...ambienteLimpo({ casa, caminhos }), ...ambienteExtra };
  if (comWorkspace) ambiente.BRAIN_WORKSPACE = ws;
  const script = join(motor, "ops", "agent", "gateway.sh").replaceAll("\\", "/");
  const r = spawnSync(BASH, [script, ...args], { env: ambiente, cwd: motor, encoding: "utf8", timeout: 60_000 });
  return { ...r, casa, ws };
}

test("local without profile: refuses and does not create ~/.openclaw", { skip: PULAR }, (t) => {
  const r = rodarGateway(t, { cliente: { local: true }, args: ["config", "validate"] });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /recuso o perfil padrão/);
  assert.equal(existsSync(join(r.casa, ".openclaw")), false);
});

test("engine with instalacao.json, no variable at all: refuses and does not create ~/.openclaw (R1)", { skip: PULAR }, (t) => {
  // Disposable engine copy (only ops/): instalacao.json in the real engine would change its workspace.
  const motor = pastaTemp(t, "motor-");
  cpSync(join(raizDoMotor(), "ops"), join(motor, "ops"), { recursive: true });
  cpSync(join(raizDoMotor(), "site"), join(motor, "site"), { recursive: true });
  const ws = montarWorkspace(t, {});
  mkdirSync(join(motor, "estado"));
  writeFileSync(join(motor, "estado", "instalacao.json"), JSON.stringify({ workspace: ws, dono: "ana" }));
  const r = rodarGateway(t, { args: ["config", "validate"], openclawFalso: true, motor, comWorkspace: false });
  assert.equal(r.status, 3, r.stderr);
  assert.match(r.stderr, /recuso o perfil padrão/);
  assert.equal(r.stdout.includes("OPENCLAW-FALSO"), false);
  assert.equal(existsSync(join(r.casa, ".openclaw")), false);
});

test("local with profile and no runtime in engine: stops, without falling to PATH openclaw and without creating state", { skip: PULAR || (existsSync(join(raizDoMotor(), "runtime", "node_modules", ".bin", "openclaw")) && "este motor tem runtime") }, (t) => {
  const r = rodarGateway(t, { cliente: { local: true, perfil: "teste-x" }, args: ["config", "validate"], openclawFalso: true });
  assert.match(r.stderr, /falta o OpenClaw da instalação/);
  assert.equal(r.stdout.includes("OPENCLAW-FALSO"), false);
  for (const d of [".openclaw", ".openclaw-teste-x"]) assert.equal(existsSync(join(r.casa, d)), false);
});

test("cliente.json profile reaches openclaw; without connected model, warns and goes on", { skip: PULAR }, (t) => {
  const r = rodarGateway(t, { cliente: { perfil: "teste-x" }, args: ["config", "validate"], openclawFalso: true });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /OPENCLAW-FALSO --profile teste-x config validate/);
  assert.match(r.stderr, /nenhum modelo conectado/);
  assert.equal(existsSync(join(r.casa, ".openclaw")), false);
  assert.equal(existsSync(join(r.casa, ".openclaw-teste-x", "openclaw.json")), true);
});

test("--so-config: generates profile config and exits without calling openclaw (dashboard chat turn goes over WebSocket)", { skip: PULAR }, (t) => {
  const r = rodarGateway(t, { cliente: { perfil: "teste-x" }, args: ["--so-config"], openclawFalso: true });
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout, /OPENCLAW-FALSO/);
  assert.equal(existsSync(join(r.casa, ".openclaw-teste-x", "openclaw.json")), true);
});

test("--so-config without chosen model key: stops with missing variable, as CLI turn", { skip: PULAR }, (t) => {
  const r = rodarGateway(t, { cliente: { perfil: "teste-x" }, modelo: { primary: "anthropic/claude-sonnet-5-5", fallbacks: [] }, env: "OPENCODE_API_KEY=x", args: ["--so-config"], openclawFalso: true });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /falta ANTHROPIC_API_KEY para o modelo escolhido/);
});

test("chosen model without its key: stops with missing variable", { skip: PULAR }, (t) => {
  const r = rodarGateway(t, { cliente: { perfil: "teste-x" }, modelo: { primary: "anthropic/claude-sonnet-5-5", fallbacks: [] }, env: "OPENCODE_API_KEY=x", args: ["config", "validate"], openclawFalso: true });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /falta ANTHROPIC_API_KEY para o modelo escolhido/);
});

// An engine copy with a runtime whose `openclaw` only echoes: local mode only accepts the engine's.
function motorComRuntimeFalso(t) {
  const motor = pastaTemp(t, "motor-");
  cpSync(join(raizDoMotor(), "ops"), join(motor, "ops"), { recursive: true });
  cpSync(join(raizDoMotor(), "site"), join(motor, "site"), { recursive: true });
  cpSync(join(raizDoMotor(), "package.json"), join(motor, "package.json"));
  mkdirSync(join(motor, "node_modules", "pg"), { recursive: true }); // config.mjs imports pg without opening database
  writeFileSync(join(motor, "node_modules", "pg", "index.js"), "module.exports = {};\n");
  const bin = join(motor, "runtime", "node_modules", ".bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "openclaw"), '#!/usr/bin/env bash\necho "OPENCLAW-FALSO $*"\n');
  chmodSync(join(bin, "openclaw"), 0o755);
  return motor;
}

test("skills gate on local install: disposable profile gets config, and brain ~/.openclaw-<profile> stays as was", { skip: PULAR }, (t) => {
  const motor = motorComRuntimeFalso(t);
  const casa = pastaTemp(t, "casa-");
  const ws = montarWorkspace(t, { cliente: { local: true, perfil: "revy" } });
  const vivo = join(casa, ".openclaw-revy", "openclaw.json");
  mkdirSync(dirname(vivo));
  writeFileSync(vivo, '{"vivo": true}');
  const staging = pastaTemp(t, "staging-");
  mkdirSync(join(staging, "config"));
  writeFileSync(join(staging, "config", "pessoas.json"), JSON.stringify({ ana: { dono: true } }));
  // The skills-qualidade --todas path: the case profile, its config and environment with which it calls gateway.sh.
  const alvo = prepararPerfilDoCaso({ raiz: ws, staging, caso: { perfil: "cliente", pedido: "oi" } });
  const [, ...args] = argumentosDoGateway({ perfil: alvo.perfil, sessao: "s1", pedido: "oi" });
  const script = join(motor, "ops", "agent", "gateway.sh").replaceAll("\\", "/");
  const rodar = (env) => spawnSync(BASH, [script, ...args], { env, cwd: ws, encoding: "utf8", timeout: 60_000 });
  const limpo = ambienteLimpo({ casa, caminhos: [dirname(process.execPath)] });

  const r = rodar(ambienteDoPerfil(ws, alvo, limpo));
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, new RegExp(`OPENCLAW-FALSO --profile ${alvo.perfil} agent`));
  assert.equal(readFileSync(vivo, "utf8"), '{"vivo": true}');
  assert.equal(readFileSync(join(casa, `.openclaw-${alvo.perfil}`, "openclaw.json"), "utf8"), readFileSync(alvo.arquivo, "utf8"));

  // BRAIN_PERFIL alone, from another brain in the shell, leads nowhere beyond the workspace profile.
  const soPerfil = rodar({ ...limpo, BRAIN_WORKSPACE: ws, BRAIN_PERFIL: "outro-brain" });
  assert.equal(soPerfil.status, 0, soPerfil.stderr);
  assert.match(soPerfil.stdout, /OPENCLAW-FALSO --profile revy agent/);
  assert.equal(existsSync(join(casa, ".openclaw-outro-brain")), false);
});

// The dashboard keeps the launch environment and children inherit it: the Telegram token it had cannot beat .env,
// else swapping or removing the bot from the screen does not count until restarting the dashboard.
test("old Telegram token in environment does not beat .env: without line, config comes out without channel and reference", { skip: PULAR }, (t) => {
  const pessoas = { ana: { dono: true, telegram: { id: 1000000001 } } };
  const velho = "111111111:VELHOVELHOVELHOVELHOVELHOVELHOVELHO";
  const r = rodarGateway(t, { cliente: { perfil: "teste-x" }, pessoas, ambienteExtra: { TELEGRAM_BOT_TOKEN: velho, TELEGRAM_BOT_TOKEN_FINANCAS: velho }, args: ["config", "validate"], openclawFalso: true });
  assert.equal(r.status, 0, r.stderr);
  const config = readFileSync(join(r.casa, ".openclaw-teste-x", "openclaw.json"), "utf8");
  assert.ok(!config.includes("TELEGRAM_BOT_TOKEN"), "o token velho do ambiente vazou para a config");
  assert.ok(!config.includes(velho));
  // With the line in .env the reference returns.
  const com = rodarGateway(t, { cliente: { perfil: "teste-x" }, pessoas, env: "TELEGRAM_BOT_TOKEN=222222222:NOVONOVONOVONOVONOVONOVONOVONOVONOVO", ambienteExtra: { TELEGRAM_BOT_TOKEN: velho }, args: ["config", "validate"], openclawFalso: true });
  assert.equal(com.status, 0, com.stderr);
  assert.match(readFileSync(join(com.casa, ".openclaw-teste-x", "openclaw.json"), "utf8"), /\$\{TELEGRAM_BOT_TOKEN\}/);
});

// The desktop app (mode B) keeps OpenClaw in its data folder and passes the Windows path (C:/...) in BRAIN_RUNTIME.
test("local with BRAIN_RUNTIME: uses that folder OpenClaw, even with engine without runtime/", { skip: PULAR }, (t) => {
  const motor = motorComRuntimeFalso(t);
  const fora = join(pastaTemp(t, "dados-app-"), "openclaw");
  cpSync(join(motor, "runtime"), fora, { recursive: true });
  rmSync(join(motor, "runtime"), { recursive: true, force: true, maxRetries: 9, retryDelay: 50 });
  const r = rodarGateway(t, { cliente: { local: true, perfil: "teste-x" }, args: ["config", "validate"], motor, ambienteExtra: { BRAIN_RUNTIME: fora.replaceAll("\\", "/") } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /OPENCLAW-FALSO --profile teste-x config validate/);
});

// The dashboard validator (ops/agent/config-validator.mjs) starts via gateway.sh with the `config validate` environment: the
// runtime's OpenClaw (the desktop app's, via BRAIN_RUNTIME), and the config --so-config wrote in the profile. The fake
// package only has what the validator uses.
function runtimeComOpenclawFalso(t) {
  const runtime = pastaTemp(t, "runtime-");
  const bin = join(runtime, "node_modules", ".bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "openclaw"), '#!/usr/bin/env bash\necho "OPENCLAW-FALSO $*"\n');
  chmodSync(join(bin, "openclaw"), 0o755);
  const dist = join(runtime, "node_modules", "openclaw", "dist");
  mkdirSync(join(dist, "config"), { recursive: true });
  writeFileSync(join(dist, "..", "package.json"), JSON.stringify({ name: "openclaw", version: "1.0.0" }));
  writeFileSync(join(dist, "config", "config.js"), `import { readFileSync } from "node:fs";
export async function readConfigFileSnapshotWithPluginMetadata() {
  const path = process.env.OPENCLAW_CONFIG_PATH, raw = readFileSync(path, "utf8");
  const valid = !JSON.parse(raw).invalido && process.env.OPENCLAW_PROFILE === "teste-x";
  return { snapshot: { path, exists: true, valid, raw, issues: valid ? [] : [{ path: "invalido", message: "Unrecognized key" }] }, strictIssues: [] };
}
`);
  writeFileSync(join(dist, "dotenv-Aaaa.mjs"), "export function loadCliDotEnv() {}\n");
  writeFileSync(join(dist, "config-cli-validation-Bbbb.mjs"), "export async function finishConfigValidationForCli(read) { return read.snapshot; }\n");
  return runtime;
}

test("--validador: validates config --so-config wrote in profile, by runtime OpenClaw, without regenerating", { skip: PULAR }, (t) => {
  const runtime = runtimeComOpenclawFalso(t), motor = raizDoMotor();
  const casa = pastaTemp(t, "casa-");
  const ws = montarWorkspace(t, { cliente: { local: true, perfil: "teste-x" } });
  const ambiente = { ...ambienteLimpo({ casa, caminhos: [dirname(process.execPath)] }), BRAIN_WORKSPACE: ws, BRAIN_RUNTIME: runtime.replaceAll("\\", "/") };
  const script = join(motor, "ops", "agent", "gateway.sh").replaceAll("\\", "/");
  const rodar = (args, input) => spawnSync(BASH, [script, ...args], { env: ambiente, cwd: motor, encoding: "utf8", timeout: 60_000, input });
  const gerou = rodar(["--so-config"]);
  assert.equal(gerou.status, 0, gerou.stderr);
  const config = join(casa, ".openclaw-teste-x", "openclaw.json");
  const resposta = (r) => JSON.parse(r.stdout.split("\n").find((l) => l.startsWith("@@validador ")).slice("@@validador ".length));
  const ok = rodar(["--validador"], '{"id":1}\n');
  assert.equal(ok.status, 0, ok.stderr);
  const r = resposta(ok);
  assert.equal(r.ok, true, r.erro);
  assert.equal(resolve(r.caminho), resolve(config));
  assert.equal(resolve(r.arquivoEnv), resolve(ws, ".env"));
  writeFileSync(config, '{"invalido":true}');
  const recusa = resposta(rodar(["--validador"], '{"id":2}\n'));
  assert.equal(recusa.ok, false);
  assert.match(recusa.erro, /invalido: Unrecognized key/);
  // The validator does not generate the config: the invalid one stays there.
  assert.equal(readFileSync(config, "utf8"), '{"invalido":true}');
});

test("gateway.sh: a subida solta a trava de plugins de um gateway que morreu, antes de chamar o openclaw", { skip: PULAR }, (t) => {
  const banco = (casa) => join(casa, ".openclaw-teste-x", "state", "openclaw.sqlite");
  const naCasa = (casa) => {
    mkdirSync(dirname(banco(casa)), { recursive: true });
    const db = new DatabaseSync(banco(casa));
    db.exec("create table state_leases (scope text, lease_key text, owner text, expires_at integer, payload_json text, created_at integer)");
    db.prepare("insert into state_leases values ('core:plugin-lifecycle', 'global', 'morto', ?, null, 1000)").run(Date.now() + 300_000);
    db.close();
  };
  const r = rodarGateway(t, { cliente: { perfil: "teste-x" }, openclawFalso: true, naCasa });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /OPENCLAW-FALSO --profile teste-x gateway/);
  assert.match(r.stderr, /a trava de um gateway .* foi solta/);
  const db = new DatabaseSync(banco(r.casa), { readOnly: true });
  try { assert.equal(db.prepare("select count(*) as n from state_leases").get().n, 0); } finally { db.close(); }
});

test("gateway.sh: com o banco de estado ilegível, avisa e chama o openclaw assim mesmo", { skip: PULAR }, (t) => {
  const naCasa = (casa) => { mkdirSync(join(casa, ".openclaw-teste-x", "state"), { recursive: true }); writeFileSync(join(casa, ".openclaw-teste-x", "state", "openclaw.sqlite"), "isto não é um banco".repeat(400)); };
  const r = rodarGateway(t, { cliente: { perfil: "teste-x" }, openclawFalso: true, naCasa });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /aviso: não conferi o banco de estado/);
  assert.match(r.stdout, /OPENCLAW-FALSO --profile teste-x gateway/);
});

test("gateway.sh: turns OpenClaw's compile cache off, in the gateway and in any command", { skip: PULAR }, (t) => {
  for (const args of [[], ["config", "validate"]]) {
    const r = rodarGateway(t, { cliente: { perfil: "teste-x" }, openclawFalso: true, args });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /memoria: cache=1 pasta= /);
  }
});

test("gateway.sh: NODE_COMPILE_CACHE in the .env keeps the cache, in that folder, and an empty line does not", { skip: PULAR }, (t) => {
  const com = (env) => rodarGateway(t, { cliente: { perfil: "teste-x" }, openclawFalso: true, args: ["config", "validate"], env }).stdout;
  assert.match(com("NODE_COMPILE_CACHE=/tmp/cache-do-teste"), /memoria: cache=ligado pasta=\/tmp\/cache-do-teste /);
  assert.match(com("NODE_COMPILE_CACHE="), /memoria: cache=1 /);
});

test("gateway.sh: limits glibc's memory pools only on Linux, and the .env changes the number", { skip: PULAR }, (t) => {
  const com = (env) => rodarGateway(t, { cliente: { perfil: "teste-x" }, openclawFalso: true, args: ["config", "validate"], env }).stdout;
  assert.match(com(""), process.platform === "linux" ? /arenas=2\n/ : /arenas=\r?\n/);
  assert.match(com("MALLOC_ARENA_MAX=6"), /arenas=6\r?\n/);
});

test("gateway.sh: the gateway starts with V8's new-object space sized for the computer; commands do not", { skip: PULAR }, (t) => {
  const com = (env, args = []) => rodarGateway(t, { cliente: { perfil: "teste-x" }, openclawFalso: "pacote", args, env });
  const r = com("BRAIN_GATEWAY_SEMI_ESPACO_MB=8");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /NO NODE --max-semi-space-size=8 --profile teste-x gateway/);
  assert.match(com("BRAIN_GATEWAY_SEMI_ESPACO_MB=0").stdout, /OPENCLAW-FALSO --profile teste-x gateway/);
  assert.match(com("", ["config", "validate"]).stdout, /OPENCLAW-FALSO --profile teste-x config validate/);
});
