// The command that turns an installation's terminal on and off: what it writes, what it restarts on each system, and where it refuses.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { lerCliente } from "../common/client.mjs";
import { raizDoMotor } from "../common/roots.mjs";
import { reiniciar } from "./service.mjs";
import { mudarTerminal, principal } from "./terminal.mjs";

const CLIENTE = { nome: "Ana", idioma: "pt", local: true, prefixoUnits: "ana-", rotuloMac: "dev.ana.", terminal: false, ocultar: ["tela"], modulos: { desenvolvedor: true } };
function workspace(t, cliente = CLIENTE) {
  const ws = mkdtempSync(join(tmpdir(), "terminal-")); t.after(() => rmSync(ws, { recursive: true, force: true }));
  mkdirSync(join(ws, "config")); if (cliente) writeFileSync(join(ws, "config", "cliente.json"), typeof cliente === "string" ? cliente : JSON.stringify(cliente));
  return ws;
}
const ler = (ws) => JSON.parse(readFileSync(join(ws, "config", "cliente.json"), "utf8"));
function rodar(argv, dep = {}) {
  const linhas = [], pedidos = [];
  const codigo = principal(argv, { ambiente: {}, log: (l) => linhas.push(l), erro: (l) => linhas.push(l), reiniciarServicos: (nomes, o) => { pedidos.push([nomes, o.raiz]); return nomes.map((nome) => ({ nome, subiu: true })); }, ...dep });
  return { codigo, linhas, pedidos };
}

test("ligar and desligar: only `terminal` changes, and gateway and dashboard restart; in the installation's language", (t) => {
  const ws = workspace(t);
  const l = rodar(["ligar", "--raiz", ws]);
  assert.equal(l.codigo, 0); assert.deepEqual(ler(ws), { ...CLIENTE, terminal: true }); assert.equal(lerCliente(ws).terminal, true);
  assert.deepEqual(l.pedidos, [[["gateway", "painel"], ws]]); assert.match(l.linhas[0], /rodam comandos e leem e mudam arquivos neste computador/);
  assert.deepEqual(readdirSync(join(ws, "config")), ["cliente.json"], "no temporary file left");
  writeFileSync(join(ws, "config", "cliente.json"), JSON.stringify({ ...CLIENTE, idioma: "en", terminal: true }));
  const d = rodar(["off", "--raiz", ws]);
  assert.equal(d.codigo, 0); assert.equal(ler(ws).terminal, false); assert.match(d.linhas[0], /^terminal off: Revy runs no commands/);
});

test("without --raiz it is this engine's installation, not the BRAIN_* of the shell", (t) => {
  const ws = workspace(t), motor = mkdtempSync(join(tmpdir(), "terminal-motor-")); t.after(() => rmSync(motor, { recursive: true, force: true }));
  mkdirSync(join(motor, "estado")); writeFileSync(join(motor, "estado", "instalacao.json"), JSON.stringify({ workspace: ws, dono: "ana" }));
  assert.equal(rodar(["on"], { motor }).codigo, 0); assert.equal(ler(ws).terminal, true);
});

test("wrong use, broken or missing file: nothing written, nothing restarted", (t) => {
  const ws = workspace(t);
  for (const argv of [[], ["talvez"], ["ligar", "x"], ["ligar", "--sim"], ["constructor"]]) { const r = rodar([...argv, "--raiz", ws]); assert.equal(r.codigo, 2, argv.join(" ")); assert.deepEqual(r.pedidos, []); }
  assert.deepEqual(ler(ws), CLIENTE);
  for (const conteudo of ["{ quebrado", "[]", null]) {
    const w = workspace(t, conteudo), r = mudarTerminal(true, { ws: w, ambiente: {}, log() {}, erro() {}, reiniciarServicos: () => assert.fail("restarted") });
    assert.equal(r, 1); assert.equal(existsSync(join(w, "config", "cliente.json")), conteudo !== null); if (conteudo) assert.equal(readFileSync(join(w, "config", "cliente.json"), "utf8"), conteudo);
  }
});

test("Docker and the app have their own switch: refused, with the way there", (t) => {
  for (const [supervisor, diz] of [["docker", /docker compose exec revy revy terminal ligar/], ["desktop", /Acesso completo/]]) {
    const ws = workspace(t), r = rodar(["ligar", "--raiz", ws], { ambiente: { BRAIN_SUPERVISOR: supervisor } });
    assert.equal(r.codigo, 1); assert.match(r.linhas[0], diz); assert.deepEqual([ler(ws), r.pedidos], [CLIENTE, []]);
  }
});

test("a service that does not restart: the setting stays, and the message has the command", (t) => {
  for (const reiniciarServicos of [() => [{ nome: "gateway", subiu: true }, { nome: "painel", subiu: false }], () => { throw new Error("x"); }]) {
    const ws = workspace(t), r = rodar(["ligar", "--raiz", ws], { reiniciarServicos });
    assert.equal(r.codigo, 3); assert.equal(ler(ws).terminal, true); assert.match(r.linhas.at(-1), /service\.mjs reiniciar (gateway )?painel --raiz "/);
  }
});

test("macOS, Linux and Windows: the restart reaches each system's own service manager", (t) => {
  for (const [plataforma, esperado] of [
    ["darwin", [["launchctl", "kickstart -k gui/501/dev.ana.gateway"], ["launchctl", "kickstart -k gui/501/dev.ana.painel"]]],
    ["linux", [["systemctl", "--user restart ana-gateway.service"], ["systemctl", "--user restart ana-painel.service"]]],
    ["win32", [["schtasks", "/Run /TN ana-gateway"], ["schtasks", "/Run /TN ana-painel"]]],
  ]) {
    const ws = workspace(t), feitos = [];
    const executar = (comando, args) => { feitos.push([comando, args.join(" ")]); return { status: 0, stdout: "", stderr: "" }; };
    const r = rodar(["ligar", "--raiz", ws], { reiniciarServicos: (nomes, o) => reiniciar(nomes, { ...o, plataforma, executar, uid: 501, matar() {}, dormir() {} }) });
    assert.equal(r.codigo, 0, plataforma); assert.equal(ler(ws).terminal, true);
    assert.deepEqual(feitos.filter(([c]) => c === esperado[0][0] && !/\/End|\/Query/.test(c)), esperado, plataforma);
  }
});

test("the command line itself: usage and exit code, without touching anything", (t) => {
  const ws = workspace(t), r = spawnSync(process.execPath, [join(raizDoMotor(), "ops", "operations", "terminal.mjs"), "talvez", "--raiz", ws], { encoding: "utf8" });
  assert.equal(r.status, 2); assert.match(r.stderr, /uso: node ops\/operations\/terminal\.mjs/); assert.deepEqual(ler(ws), CLIENTE);
});
