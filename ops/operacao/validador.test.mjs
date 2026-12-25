// The dashboard open validator, with fake validator in place of `gateway.sh --validador`, and dashboard regenerate
// (gerarConfigPeloGatewayAssincrono) with fake gateway.sh and validator.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { criarValidador } from "./validador.mjs";
import { gerarConfigPeloGatewayAssincrono } from "./timer.mjs";

const pastaTemp = (t, prefixo) => { const d = mkdtempSync(join(tmpdir(), prefixo)); t.after(() => rmSync(d, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 })); return d; };

// Speaks ops/agente/validador-config.mjs protocol; mode says what answers.
const FALSO = `
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
const [modo, caminho, arquivoEnv] = process.argv.slice(2);
const hash = (f) => { let t = ""; try { t = readFileSync(f, "utf8"); } catch {} return createHash("sha256").update(t).digest("hex"); };
const env = hash(arquivoEnv);
if (modo === "morre") { console.error("não achei o openclaw"); process.exit(1); }
process.stdout.write("linha do OpenClaw que não é resposta\\n");
createInterface({ input: process.stdin }).on("line", (l) => {
  const { id } = JSON.parse(l);
  if (modo === "mudo") return;
  const r = modo === "recusa" ? { ok: false, erro: "OpenClaw config is invalid: x\\nagents.entries: errado" }
    : modo === "velho" ? { velho: true }
    : { ok: true, caminho, config: hash(caminho), env, arquivoEnv };
  setTimeout(() => process.stdout.write("@@validador " + JSON.stringify({ id, ...r }) + "\\n"), 20);
  if (modo === "velho") setTimeout(() => process.exit(0), 40);
}).on("close", () => process.exit(0));
`;

function montar(t, modo, opcoes = {}) {
  const dir = pastaTemp(t, "validador-painel-");
  const script = join(dir, "falso.mjs"), caminho = join(dir, "openclaw.json"), arquivoEnv = join(dir, ".env");
  writeFileSync(script, FALSO);
  writeFileSync(caminho, '{"a":1}');
  writeFileSync(arquivoEnv, "A=1\n");
  const abertos = [];
  const v = criarValidador({ ...opcoes, abrir: () => { const f = spawn(process.execPath, [script, typeof modo === "function" ? modo() : modo, caminho, arquivoEnv]); abertos.push(f); return f; } });
  t.after(() => v.parar());
  return { v, caminho, arquivoEnv, abertos };
}

test("accepted validation: jaValidada while config and .env are same", async (t) => {
  const { v, caminho, arquivoEnv, abertos } = montar(t, "ok");
  assert.equal(v.jaValidada(), false);
  const r = await v.validar();
  assert.equal(r.ok, true);
  assert.equal(v.jaValidada(), true);
  writeFileSync(caminho, '{"a":2}');
  assert.equal(v.jaValidada(), false);
  writeFileSync(caminho, '{"a":1}');
  assert.equal(v.jaValidada(), true);
  writeFileSync(arquivoEnv, "A=2\n");
  assert.equal(v.jaValidada(), false);
  assert.equal(abertos.length, 1);
});

test("simultaneous requests go one at a time, in same process", async (t) => {
  const { v, abertos } = montar(t, "ok");
  const rs = await Promise.all([v.validar(), v.validar(), v.validar()]);
  assert.ok(rs.every((r) => r.ok === true));
  assert.equal(abertos.length, 1);
});

test("refused config: rejects with recusada and reason, and forgets last accepted", async (t) => {
  let modo = "ok";
  const { v } = montar(t, () => modo);
  await v.validar();
  v.parar(); modo = "recusa";
  await assert.rejects(v.validar(), (e) => e.recusada === true && /agents.entries: errado/.test(e.message));
  assert.equal(v.jaValidada(), false);
});

test("stale (.env or OpenClaw changed): unavailable, closes, and next request opens another process", async (t) => {
  let modo = "velho";
  const { v, abertos } = montar(t, () => modo);
  await assert.rejects(v.validar(), (e) => e.indisponivel === true);
  assert.equal(v.aberto, false);
  modo = "ok";
  assert.equal((await v.validar()).ok, true);
  assert.equal(abertos.length, 2);
});

test("validator not starting: unavailable with last stderr line", async (t) => {
  const { v } = montar(t, "morre");
  await assert.rejects(v.validar(), (e) => e.indisponivel === true && /não achei o openclaw/.test(e.message));
  assert.equal(v.aberto, false);
});

test("mute validator: unavailable at deadline, and closes", async (t) => {
  const { v } = montar(t, "mudo", { prazoMs: 200 });
  await assert.rejects(v.validar(), (e) => e.indisponivel === true && /prazo/.test(e.message));
  assert.equal(v.aberto, false);
});

test("aquecer opens and validates in-use config; unused for ociosoMs, closes", async (t) => {
  const { v, abertos } = montar(t, "ok", { ociosoMs: 300 });
  v.aquecer();
  assert.equal(v.aberto, true);
  for (let i = 0; i < 50 && !v.jaValidada(); i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(v.jaValidada(), true);
  v.aquecer();
  assert.equal(abertos.length, 1);
  await new Promise((r) => setTimeout(r, 600));
  assert.equal(v.aberto, false);
  // Closed by idleness, last accepted keeps counting while config and .env same.
  assert.equal(v.jaValidada(), true);
});

// Dashboard regenerate: fake gateway.sh and validator record what was asked.
function regenerar({ ja = [false], validar = async () => ({ ok: true }), falhaSoConfig = false } = {}) {
  const chamadas = [];
  let vez = 0;
  const validador = { jaValidada: () => { chamadas.push("jaValidada"); return ja[Math.min(vez++, ja.length - 1)]; }, validar: async () => { chamadas.push("validar"); return validar(); } };
  const rodar = async (args) => { chamadas.push(args.join(" ")); if (falhaSoConfig && args[0] === "--so-config") throw new Error("a config nova do gateway não passou: falta OPENCODE_API_KEY"); };
  return { chamadas, fn: gerarConfigPeloGatewayAssincrono("/raiz", { validador, rodar }) };
}

test("regenerate without validator: the usual gateway.sh config validate", async () => {
  const chamadas = [];
  await gerarConfigPeloGatewayAssincrono("/raiz", { rodar: async (args) => { chamadas.push(args.join(" ")); } })();
  assert.deepEqual(chamadas, ["config validate"]);
});

test("regenerate with validator: generates by --so-config and validates in validator, without CLI", async () => {
  const { chamadas, fn } = regenerar({ ja: [false, true] });
  await fn();
  assert.deepEqual(chamadas, ["--so-config", "jaValidada", "validar", "jaValidada"]);
});

test("regenerate with config and .env of last accepted validation: only generates", async () => {
  const { chamadas, fn } = regenerar({ ja: [true] });
  await fn();
  assert.deepEqual(chamadas, ["--so-config", "jaValidada"]);
});

test("regenerate with refused config: fails as CLI failed, without calling CLI", async () => {
  const { chamadas, fn } = regenerar({ validar: async () => { throw Object.assign(new Error("OpenClaw config is invalid: x\nagents.entries: errado"), { recusada: true }); } });
  await assert.rejects(fn(), /a config nova do gateway não passou: agents.entries: errado/);
  assert.equal(chamadas.includes("config validate"), false);
});

test("regenerate with unavailable validator: validates by CLI", async (t) => {
  t.mock.method(console, "warn", () => {});
  const { chamadas, fn } = regenerar({ validar: async () => { throw Object.assign(new Error("validador indisponível: saiu"), { indisponivel: true }); } });
  await fn();
  assert.deepEqual(chamadas, ["--so-config", "jaValidada", "validar", "config validate"]);
});

test("regenerate with config swapped between validate and check: validates by CLI", async () => {
  const { chamadas, fn } = regenerar({ ja: [false, false] });
  await fn();
  assert.deepEqual(chamadas, ["--so-config", "jaValidada", "validar", "jaValidada", "config validate"]);
});

test("regenerate with failing --so-config: fails without validating", async () => {
  const { chamadas, fn } = regenerar({ falhaSoConfig: true });
  await assert.rejects(fn(), /falta OPENCODE_API_KEY/);
  assert.deepEqual(chamadas, ["--so-config"]);
});

test("waiting request holds process: validator and pipes do not, but answer arrives", async (t) => {
  const dir = pastaTemp(t, "validador-ref-");
  const script = join(dir, "falso.mjs"), caminho = join(dir, "openclaw.json"), arquivoEnv = join(dir, ".env"), so = join(dir, "so.mjs");
  writeFileSync(script, FALSO); writeFileSync(caminho, "{}"); writeFileSync(arquivoEnv, "");
  // Without anything else in event loop: without ref'd deadline, node would exit before answer (code 13).
  writeFileSync(so, `import { spawn } from "node:child_process";
import { criarValidador } from ${JSON.stringify(new URL("./validador.mjs", import.meta.url).href)};
const v = criarValidador({ abrir: () => spawn(process.execPath, [${JSON.stringify(script)}, "ok", ${JSON.stringify(caminho)}, ${JSON.stringify(arquivoEnv)}]) });
console.log((await v.validar()).ok ? "VALIDOU" : "RECUSOU");
v.parar();
`);
  const r = await new Promise((resolve) => { const f = spawn(process.execPath, [so]); let saida = ""; f.stdout.on("data", (d) => { saida += d; }); f.on("exit", (codigo) => resolve({ codigo, saida })); });
  assert.equal(r.codigo, 0);
  assert.match(r.saida, /VALIDOU/);
});
