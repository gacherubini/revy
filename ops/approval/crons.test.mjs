import { idiomaDeTeste } from "../tests/language-fixture.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { lerErros } from "../common/errors.mjs";
import { PREAMBULO, casa, descreverHorario, devidos, eDeUmaVez, execucoesDoDia, lerCrons, removerCron, rodarDevidos, rotinaLigada, ultimasExecucoes, validarCron, validarDestino, validarHorario } from "./crons.mjs";
import { arquivoCrons, arquivoCronsLog, arquivoPessoas } from "../common/paths.mjs";
import { lerAvisos } from "../operations/notices.mjs";
import { raizDoWorkspace } from "../common/roots.mjs";
import { turnosEmMemoria, usarTurnos } from "../observability/turns.mjs";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "crons.mjs");
const ERRO = /horário inválido: use os 5 campos do cron, por exemplo "0 8 \* \* 1-5"/;
const MIN = 60 * 1000;
const SIM = () => true;

// An empty git repository: the round state lives in its git-dir.
function repo() {
  const r = mkdtempSync(join(tmpdir(), "crons-"));
  execFileSync("git", ["init", "-q", r]);
  return r;
}

function gravar(r, lista) {
  mkdirSync(dirname(arquivoPessoas(r)), { recursive: true });
  writeFileSync(arquivoCrons(r), JSON.stringify(lista));
}

const cron = (extra = {}) => ({ id: "c1", pessoa: "ana", horario: "0 8 * * *", pedido: "resumir as horas", enviaPara: [], ...extra });
const log = (r) => readFileSync(arquivoCronsLog(r), "utf8").trim().split("\n").map((l) => JSON.parse(l));

test("validarHorario normalizes and accepts list, range and step", () => {
  assert.equal(validarHorario("  0   8 * *  1-5 "), "0 8 * * 1-5");
  assert.doesNotThrow(() => validarHorario("*/15 8,12 1-7 * 1"));
  assert.doesNotThrow(() => validarHorario("1-10/2 0 31 12 7"));
});

test("validarHorario refuses out of range, step 0, inverted range and junk", () => {
  for (const h of ["60 8 * * *", "0 24 * * *", "0 8 0 * *", "0 8 32 * *", "0 8 * 13 *", "0 8 * * 8", "*/0 8 * * *", "5-1 8 * * *", "0 8 * *", "a 8 * * *", "1,,2 8 * * *", "5/2 8 * * *", "", undefined, "99 99 99 99 99"]) {
    assert.throws(() => validarHorario(h), ERRO, String(h));
  }
});

test("casa evaluates in São Paulo time zone", () => {
  const segunda8 = new Date("2026-10-12T11:00:00Z");
  assert.equal(casa("0 8 * * 1", segunda8), true);
  assert.equal(casa("0 11 * * 1", segunda8), false);
  assert.equal(casa("1 8 * * 1", segunda8), false);
});

test("casa: list, range and step", () => {
  const d = new Date("2026-10-12T11:30:00Z"); // 08:30
  assert.equal(casa("0,30 8 * * *", d), true);
  assert.equal(casa("25-35 8 * * *", d), true);
  assert.equal(casa("*/15 8 * * *", d), true);
  assert.equal(casa("*/20 8 * * *", d), false);
  assert.equal(casa("10-40/20 8 * * *", d), true); // 10 and 30
});

test("casa: Sunday is 0 and 7", () => {
  const domingo = new Date("2026-10-11T11:00:00Z");
  assert.equal(casa("0 8 * * 0", domingo), true);
  assert.equal(casa("0 8 * * 7", domingo), true);
  assert.equal(casa("0 8 * * 1-6", domingo), false);
});

test("casa: day of month and weekday restricted, one is enough", () => {
  const segunda12 = new Date("2026-10-12T11:00:00Z");
  assert.equal(casa("0 8 12 * 3", segunda12), true); // day matches, week does not
  assert.equal(casa("0 8 5 * 1", segunda12), true); // week matches, day does not
  assert.equal(casa("0 8 5 * 3", segunda12), false);
  assert.equal(casa("0 8 12 * *", segunda12), true);
  assert.equal(casa("0 8 5 * *", segunda12), false);
});

test("devidos: inside and outside window, each cron once only", () => {
  const a = cron({ id: "a", horario: "0 8 * * *" });
  const b = cron({ id: "b", horario: "* * * * *" });
  const desde = Date.parse("2026-10-12T10:58:00Z");
  const ate = Date.parse("2026-10-12T11:02:00Z");
  assert.deepEqual(devidos([a, b], desde, ate).map((c) => c.id), ["a", "b"]);
  // (since, until]: since minute does not count, until does
  assert.deepEqual(devidos([a], Date.parse("2026-10-12T11:00:00Z"), ate), []);
  assert.deepEqual(devidos([a], desde, Date.parse("2026-10-12T11:00:00Z")).map((c) => c.id), ["a"]);
  assert.deepEqual(devidos([a], Date.parse("2026-10-12T11:00:30Z"), ate), []);
});

test("devidos: only last 60 minutes count", () => {
  const a = cron({ horario: "0 8 * * *" });
  const ate = Date.parse("2026-10-12T12:30:00Z"); // 09:30; 08:00 was 90 min ago
  assert.deepEqual(devidos([a], ate - 3 * 60 * MIN, ate), []);
  const b = cron({ horario: "45 8 * * *" }); // 11:45Z, within 60 min
  assert.equal(devidos([b], ate - 3 * 60 * MIN, ate).length, 1);
});

test("lerCrons: missing is empty list, corrupted throws", () => {
  const r = repo();
  assert.deepEqual(lerCrons(r), []);
  mkdirSync(dirname(arquivoPessoas(r)), { recursive: true });
  writeFileSync(arquivoCrons(r), "{ quebrado");
  assert.throws(() => lerCrons(r), /config\/crons\.json corrompido/);
  writeFileSync(arquivoCrons(r), '{"a":1}');
  assert.throws(() => lerCrons(r), /config\/crons\.json corrompido/);
});

test("removerCron takes item and throws if missing", () => {
  const r = repo();
  gravar(r, [cron({ id: "a" }), cron({ id: "b" })]);
  removerCron(r, "a");
  assert.deepEqual(lerCrons(r).map((c) => c.id), ["b"]);
  assert.throws(() => removerCron(r, "a"), /não existe/);
});

const T0 = Date.parse("2026-10-12T10:30:00Z");
const T1 = Date.parse("2026-10-12T11:00:00Z"); // 08:00 in São Paulo

test("rodarDevidos: first round only writes instant", async () => {
  const r = repo();
  gravar(r, [cron()]);
  let chamadas = 0;
  const res = await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T1, perguntar: async () => { chamadas++; return "x"; } });
  assert.equal(chamadas, 0);
  assert.deepEqual(res, { rodados: [], falhas: [], adiados: 0 });
  const estado = join(r, ".git/brain-crons-estado.json");
  assert.equal(JSON.parse(readFileSync(estado, "utf8")).ultimaRodada, T1);
});

test("rodarDevidos: due cron runs as person and delivers to them by default", async () => {
  const r = repo();
  gravar(r, [cron({ pessoa: "bia" })]);
  await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T0, perguntar: async () => "" });
  const perguntas = [];
  const envios = [];
  const res = await rodarDevidos({
    raiz: r,
    cadastrada: SIM,
    agora: T1,
    perguntar: async (pessoa, pedido) => { perguntas.push([pessoa, pedido.replace(PREAMBULO, "")]); assert.ok(pedido.startsWith(PREAMBULO)); return "  42 horas  "; },
    enviar: async (destino, texto) => { envios.push([destino, texto]); },
  });
  assert.deepEqual(perguntas, [["bia", "resumir as horas"]]);
  assert.deepEqual(envios, [["bia", "  42 horas  "]]);
  assert.equal(res.rodados.length, 1);
  assert.equal(JSON.parse(readFileSync(join(r, ".git/brain-crons-estado.json"), "utf8")).ultimaRodada, T1);
  // without repeating on the next round
  await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T1 + MIN, perguntar: async () => { throw new Error("repetiu"); }, enviar: async () => {} });
});

test("rodarDevidos: enviaPara replaces default destination", async () => {
  const r = repo();
  gravar(r, [cron({ enviaPara: ["carla", "grupo Financeiro"] })]);
  await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T0, perguntar: async () => "" });
  const envios = [];
  await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T1, perguntar: async () => "oi", enviar: async (d) => { envios.push(d); } });
  assert.deepEqual(envios, ["carla", "grupo Financeiro"]);
});

test("rodarDevidos: NADA A ENVIAR does not deliver", async () => {
  const r = repo();
  gravar(r, [cron()]);
  await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T0, perguntar: async () => "" });
  const envios = [];
  const res = await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T1, perguntar: async () => "  NADA A ENVIAR \n", enviar: async (d) => { envios.push(d); } });
  assert.deepEqual(envios, []);
  assert.equal(res.rodados.length, 1);
  assert.equal(log(r).some((l) => l.entregue === true), false);
});

test("rodarDevidos: without enviar records not delivered and log lacks text", async () => {
  const r = repo();
  gravar(r, [cron()]);
  await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T0, perguntar: async () => "" });
  await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T1, perguntar: async () => "salário de Fulano: 9999" });
  const [linha] = log(r);
  assert.equal(linha.id, "c1");
  assert.equal(linha.pessoa, "ana");
  assert.equal(linha.destino, "ana");
  assert.equal(linha.entregue, false);
  assert.equal(linha.motivo, "sem canal de entrega");
  assert.ok(linha.quando);
  assert.doesNotMatch(readFileSync(arquivoCronsLog(r), "utf8"), /9999/);
});

test("rodarDevidos: throwing cron does not block others and goes to log", async () => {
  const r = repo(), turnos = turnosEmMemoria();
  usarTurnos(r, turnos);
  gravar(r, [cron({ id: "ruim" }), cron({ id: "bom", pessoa: "bia" })]);
  await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T0, perguntar: async () => "" });
  const envios = [];
  const res = await rodarDevidos({
    raiz: r,
    cadastrada: SIM,
    agora: T1,
    perguntar: async (pessoa) => { if (pessoa === "ana") throw new Error("gateway caiu"); return "ok"; },
    enviar: async (d) => { envios.push(d); },
  });
  assert.deepEqual(envios, ["bia"]);
  assert.deepEqual(res.rodados.map((x) => x.id), ["bom"]);
  assert.equal(res.falhas.length, 1);
  assert.equal(res.falhas[0].id, "ruim");
  assert.match(res.falhas[0].erro, /gateway caiu/);
  assert.ok(log(r).some((l) => l.id === "ruim" && /consulta ao gateway falhou/.test(l.erro)));
  // The plugin saw nothing: the Monitor screen line comes from here.
  assert.deepEqual(turnos.linhas.map((l) => [l.canal, l.rotina, l.pessoa, l.resultado]), [["rotina", "ruim", "ana", "falhou"]]);
});

test("rodarDevidos: throwing enviar becomes failure and line with error", async () => {
  const r = repo();
  gravar(r, [cron({ enviaPara: ["x", "y"] })]);
  await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T0, perguntar: async () => "" });
  const res = await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T1, perguntar: async () => "oi", enviar: async (d) => { if (d === "x") throw new Error("sem chip"); } });
  assert.equal(res.falhas.length, 1);
  const linhas = log(r);
  assert.ok(linhas.some((l) => l.destino === "x" && /entrega falhou/.test(l.erro)));
  assert.ok(linhas.some((l) => l.destino === "y" && l.entregue === true));
});

test("rodarDevidos: cron with invalid time goes to failures and log, others run", async () => {
  const r = repo();
  gravar(r, [cron({ id: "quebrado", horario: "99 x" }), cron({ id: "bom" })]);
  await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T0, perguntar: async () => "" });
  const envios = [];
  const res = await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T1, perguntar: async () => "oi", enviar: async (d) => { envios.push(d); } });
  assert.deepEqual(envios, ["ana"]);
  assert.deepEqual(res.rodados.map((x) => x.id), ["bom"]);
  assert.equal(res.falhas.length, 1);
  assert.equal(res.falhas[0].id, "quebrado");
  assert.match(res.falhas[0].erro, /horário inválido/);
  assert.ok(log(r).some((l) => l.id === "quebrado" && /horário inválido/.test(l.erro)));
});

test("CLI: list, log and remove", () => {
  const r = repo();
  gravar(r, [cron({ id: "a", enviaPara: ["bia"] })]);
  const rodar = (...args) => spawnSync("node", [SCRIPT, ...args, "--raiz", r], { encoding: "utf8" });
  const l = rodar("listar");
  assert.equal(l.status, 0, l.stderr);
  assert.match(l.stdout, /a\s+0 8 \* \* \*\s+ana\s+bia\s+resumir as horas/);
  assert.equal(rodar("log").stdout, "");
  assert.equal(rodar("remover", "a").status, 0);
  assert.equal(rodar("remover", "a").status, 1);
  assert.equal(existsSync(arquivoCronsLog(r)), false);
});

test("rodarDevidos: unregistered person does not run, goes to log and failures; registered runs", async () => {
  const r = repo();
  gravar(r, [cron({ id: "fora", pessoa: "ex" }), cron({ id: "dentro", pessoa: "bia" })]);
  await rodarDevidos({ raiz: r, agora: T0, cadastrada: (p) => p === "bia", perguntar: async () => "" });
  const perguntas = [];
  const res = await rodarDevidos({ raiz: r, agora: T1, cadastrada: (p) => p === "bia", perguntar: async (p) => { perguntas.push(p); return "NADA A ENVIAR"; } });
  assert.deepEqual(perguntas, ["bia"]);
  assert.deepEqual(res.rodados.map((x) => x.id), ["dentro"]);
  assert.deepEqual(res.falhas, [{ id: "fora", erro: "pessoa não cadastrada", causa: "pessoa removida" }]);
  assert.ok(log(r).some((l) => l.id === "fora" && l.erro === "pessoa não cadastrada"));
});

test("rodarDevidos: truncated state counts as first round", async () => {
  const r = repo();
  gravar(r, [cron()]);
  const estado = join(r, ".git/brain-crons-estado.json");
  writeFileSync(estado, '{"ultimaRod');
  const res = await rodarDevidos({ raiz: r, agora: T1, cadastrada: SIM, perguntar: async () => { throw new Error("não devia"); } });
  assert.deepEqual(res, { rodados: [], falhas: [], adiados: 0 });
  assert.equal(JSON.parse(readFileSync(estado, "utf8")).ultimaRodada, T1);
  assert.equal(readdirSync(dirname(estado)).some((n) => n.endsWith(".tmp")), false);
});

test("rodarDevidos: rounds without crons keep state; cron approved later runs and pre-approval minute one does not fire", async () => {
  const r = repo();
  const nunca = async () => { throw new Error("não devia"); };
  await rodarDevidos({ raiz: r, agora: T0, perguntar: nunca });
  await rodarDevidos({ raiz: r, agora: T0 + 20 * MIN, perguntar: nunca });
  // approved at 08:10 local (11:10Z): "5 8" is before approval, "15 8" after
  gravar(r, [cron({ id: "antes", horario: "5 8 * * *", aprovadoEm: "2026-10-12T11:10:00.000Z" }), cron({ id: "depois", horario: "15 8 * * *", aprovadoEm: "2026-10-12T11:10:00.000Z" })]);
  const res = await rodarDevidos({ raiz: r, agora: Date.parse("2026-10-12T11:20:00Z"), cadastrada: SIM, perguntar: async () => "NADA A ENVIAR" });
  assert.deepEqual(res.rodados.map((x) => x.id), ["depois"]);
});

for (const [nome, resposta] of [["ponto final", "NADA A ENVIAR."], ["crase", "`NADA A ENVIAR`"], ["minúsculas", "nada a enviar"], ["asteriscos e aspas", '**"Nada a enviar"**']]) {
  test(`rodarDevidos: tolerant sentinel (${nome}) does not deliver`, async () => {
    const r = repo();
    gravar(r, [cron()]);
    await rodarDevidos({ raiz: r, agora: T0, cadastrada: SIM, perguntar: async () => "" });
    const envios = [];
    await rodarDevidos({ raiz: r, agora: T1, cadastrada: SIM, perguntar: async () => resposta, enviar: async (d) => { envios.push(d); } });
    assert.deepEqual(envios, []);
    assert.equal(log(r)[0].motivo, "nada a enviar");
  });
}

test("rodarDevidos: reminder with empty answer or NADA A ENVIAR still delivers reminder text", async () => {
  const r = repo();
  gravar(r, [cron({ pedido: "Lembrete: ligar pro dentista" })]);
  await rodarDevidos({ raiz: r, agora: T0, cadastrada: SIM, perguntar: async () => "" });
  const envios = [];
  const enviar = async (d, t) => { envios.push([d, t]); };
  await rodarDevidos({ raiz: r, agora: T1, cadastrada: SIM, perguntar: async () => " \n ", enviar });
  await rodarDevidos({ raiz: r, agora: T1 + 24 * 60 * MIN, cadastrada: SIM, perguntar: async () => "NADA A ENVIAR", enviar });
  assert.deepEqual(envios, [["ana", "Lembrete: ligar pro dentista"], ["ana", "Lembrete: ligar pro dentista"]]);
  assert.equal(log(r)[0].entregue, true);
});

test("rodarDevidos: fixed day and month reminder leaves list after delivered; recurring and failed stay", async () => {
  // 12/10 at 08:00 in São Paulo (T1). Before, the reminder stayed and would fire again next year (VPS, 03/12/2026).
  const r = repo();
  const unico = cron({ id: "u1", horario: "0 8 12 10 *", pedido: "Lembrete: ligar pro dentista" });
  const semanal = cron({ id: "s1", horario: "0 8 * * 1", pedido: "Lembrete: regar as plantas" });
  const rotinaDeData = cron({ id: "r1", horario: "0 8 12 10 *", pedido: "resumir o mês" });
  gravar(r, [unico, semanal, rotinaDeData]);
  await rodarDevidos({ raiz: r, agora: T0, cadastrada: SIM, perguntar: async () => "" });
  await rodarDevidos({ raiz: r, agora: T1, cadastrada: SIM, perguntar: async () => "ok", enviar: async () => {} });
  assert.deepEqual(lerCrons(r).map((c) => c.id), ["s1", "r1"]);

  const r2 = repo();
  gravar(r2, [unico]);
  await rodarDevidos({ raiz: r2, agora: T0, cadastrada: SIM, perguntar: async () => "" });
  await rodarDevidos({ raiz: r2, agora: T1, cadastrada: SIM, perguntar: async () => { throw new Error("gateway caiu"); }, enviar: async () => {} });
  assert.deepEqual(lerCrons(r2).map((c) => c.id), ["u1"]);
});

test("rodarDevidos: model wrote reminder, its text counts", async () => {
  const r = repo();
  gravar(r, [cron({ pedido: "Lembrete: ligar pro dentista" })]);
  await rodarDevidos({ raiz: r, agora: T0, cadastrada: SIM, perguntar: async () => "" });
  const envios = [];
  await rodarDevidos({ raiz: r, agora: T1, cadastrada: SIM, perguntar: async () => "Hora de ligar pro dentista!", enviar: async (d, t) => { envios.push(t); } });
  assert.deepEqual(envios, ["Hora de ligar pro dentista!"]);
});

test("PREAMBULO: request to send or remind is the message; NADA A ENVIAR only for checking", () => {
  assert.match(PREAMBULO, /aprovada pelo dono/);
  assert.match(PREAMBULO, /mandar, lembrar ou perguntar algo a alguém, a sua resposta é essa mensagem.*nunca NADA A ENVIAR/);
  assert.match(PREAMBULO, /Só quando o pedido é conferir algo e não há nada a avisar, responda exatamente NADA A ENVIAR/);
});

test("ultimasExecucoes: last line of each cron in crons.log, in words", () => {
  const r = repo();
  mkdirSync(dirname(arquivoCronsLog(r)), { recursive: true });
  const linhas = [
    { quando: "2026-11-11T12:00:00.000Z", id: "a", entregue: false, motivo: "nada a enviar" },
    { quando: "2026-11-11T12:33:00.000Z", id: "a", entregue: true },
    { quando: "2026-11-11T12:33:00.000Z", id: "b", entregue: false, motivo: "nada a enviar" },
    { quando: "2026-11-11T12:34:00.000Z", id: "c", erro: "entrega falhou" },
    { quando: "2026-11-11T12:35:00.000Z", id: "d", entregue: false, motivo: "resposta vazia" },
    { quando: "2026-11-11T12:35:00.000Z", adiados: ["e"] },
  ];
  writeFileSync(arquivoCronsLog(r), linhas.map((l) => JSON.stringify(l)).join("\n") + "\nlixo\n");
  const u = ultimasExecucoes(r);
  assert.equal(u.a, "11/11, 09:33, mensagem entregue");
  assert.match(u.b, /09:33, rodou, mas não mandou nada/);
  assert.match(u.c, /09:34, falhou \(entrega falhou\)/);
  assert.match(u.d, /nada entregue \(resposta vazia\)/);
  assert.equal(u.e, undefined);
  assert.deepEqual(ultimasExecucoes(repo()), {});
});

test("rodarDevidos: empty answer does not deliver and sentence containing sentinel delivers", async () => {
  const r = repo();
  gravar(r, [cron()]);
  await rodarDevidos({ raiz: r, agora: T0, cadastrada: SIM, perguntar: async () => "" });
  const envios = [];
  await rodarDevidos({ raiz: r, agora: T1, cadastrada: SIM, perguntar: async () => " \n ", enviar: async (d) => { envios.push(d); } });
  assert.deepEqual(envios, []);
  assert.equal(log(r)[0].entregue, false);
  assert.equal(log(r)[0].motivo, "resposta vazia");
  await rodarDevidos({ raiz: r, agora: T1 + 24 * 60 * MIN, cadastrada: SIM, perguntar: async () => "Não há NADA A ENVIAR hoje, mas veja isto", enviar: async (d) => { envios.push(d); } });
  assert.deepEqual(envios, ["ana"]);
});

test("lerCrons ignores non-object entry", () => {
  const r = repo();
  gravar(r, [null, 3, cron({ id: "a" })]);
  assert.deepEqual(lerCrons(r).map((c) => c.id), ["a"]);
});

// A minimal project on disk, as ops/company/projects.mjs expects to find in Projects/<slug>/.
function projeto(r, extra = {}) {
  mkdirSync(join(r, "Projects/obra-alfa"), { recursive: true });
  writeFileSync(join(r, "Projects/obra-alfa/projeto.json"), JSON.stringify({ nome: "Obra Alfa", obra: null, colaboradores: [], skills: [], ...extra }));
}

test("rodarDevidos: project cron prefixes project note to request", async () => {
  const r = repo();
  gravar(r, [cron({ projeto: "obra-alfa" })]);
  projeto(r, { skills: ["resumo-obra"] });
  await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T0, perguntar: async () => "" });
  const pedidos = [];
  await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T1, perguntar: async (_, pedido) => { pedidos.push(pedido); return "NADA A ENVIAR"; } });
  assert.equal(pedidos.length, 1);
  assert.equal(pedidos[0].slice(PREAMBULO.length), `[Rotina do projeto "Obra Alfa" (Projects/obra-alfa/). Leia Projects/obra-alfa/INSTRUCOES.md e use os arquivos em Projects/obra-alfa/arquivos/. Skills do projeto: \`resumo-obra\`. Quando o pedido tocar nelas, abra Skills/<nome>/SKILL.md na pasta do brain. Fatos novos vão por brain__propor para Projects/obra-alfa/MEMORY.md.]\nresumir as horas`);
});

test("rodarDevidos: project cron without obra or skills does not invent those parts", async () => {
  const r = repo();
  gravar(r, [cron({ projeto: "obra-alfa" })]);
  projeto(r);
  await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T0, perguntar: async () => "" });
  const pedidos = [];
  await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T1, perguntar: async (_, pedido) => { pedidos.push(pedido); return "NADA A ENVIAR"; } });
  assert.equal(pedidos[0].slice(PREAMBULO.length), `[Rotina do projeto "Obra Alfa" (Projects/obra-alfa/). Leia Projects/obra-alfa/INSTRUCOES.md e use os arquivos em Projects/obra-alfa/arquivos/. Fatos novos vão por brain__propor para Projects/obra-alfa/MEMORY.md.]\nresumir as horas`);
});

test("rodarDevidos: vanished project becomes fixed-cause failure and cron does not run", async () => {
  const r = repo();
  gravar(r, [cron({ projeto: "sumiu" })]);
  await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T0, perguntar: async () => "" });
  let chamou = false;
  const res = await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T1, perguntar: async () => { chamou = true; return "oi"; } });
  assert.equal(chamou, false);
  assert.deepEqual(res.falhas, [{ id: "c1", erro: "projeto não encontrado", causa: "projeto não encontrado" }]);
  assert.ok(log(r).some((l) => l.id === "c1" && l.erro === "projeto não encontrado"));
  assert.deepEqual(lerErros(r, { mes: "2026-10" }).map((e) => e.frase), ["projeto não encontrado"]);
});

test("removerCron leaves no temporary behind", () => {
  const r = repo();
  gravar(r, [cron({ id: "a" })]);
  removerCron(r, "a");
  assert.equal(readdirSync(dirname(arquivoCrons(r))).some((n) => n.endsWith(".tmp")), false);
});

test("rodarDevidos: each failure becomes error log line; nothing to send and no channel no", async () => {
  const r = repo();
  gravar(r, [cron({ id: "lanca" }), cron({ id: "fora", pessoa: "ex" }), cron({ id: "quebrado", horario: "99 x", pessoa: "bia" }), cron({ id: "nada", pessoa: "cai" }), cron({ id: "semcanal", pessoa: "dai" })]);
  const cadastrada = (p) => p !== "ex";
  await rodarDevidos({ raiz: r, cadastrada, agora: T0, perguntar: async () => "" });
  await rodarDevidos({ raiz: r, cadastrada, agora: T1, perguntar: async (p) => { if (p === "ana") throw new Error("gateway caiu"); return p === "cai" ? "NADA A ENVIAR" : "oi"; } });
  const erros = lerErros(r, { mes: "2026-10" });
  assert.deepEqual(erros.map((e) => [e.pessoa, e.origem, e.tipo, e.frase]).sort(), [
    ["ana", "cron", "cron", "consulta ao gateway falhou"],
    ["bia", "cron", "cron", "horário inválido"],
    ["ex", "cron", "cron", "pessoa removida"],
  ].sort());
});

 test("cron copies no arbitrary answer or error to any log", async () => {
  const r = repo(); gravar(r, [cron()]);
  await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T0, perguntar: async () => "" });
  await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T1, perguntar: async () => "resposta privada salário 987654", enviar: async (_, texto) => { throw new Error(texto); } });
  assert.doesNotMatch(readFileSync(arquivoCronsLog(r), "utf8"), /987654|resposta privada/);
  assert.deepEqual(lerErros(r, { mes: "2026-10" }).map(e => e.frase), ["entrega falhou"]);
 });

test("gateway query writes no arbitrary exception message", async () => {
  const r = repo(); gravar(r, [cron()]);
  await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T0, perguntar: async () => "" });
  const resultado = await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T1, perguntar: async () => { throw new Error("salário fictício 987654 resposta privada"); } });
  assert.match(resultado.falhas[0].erro, /987654/);
  assert.doesNotMatch(readFileSync(arquivoCronsLog(r), "utf8"), /987654|resposta privada/);
  assert.deepEqual(lerErros(r, { mes: "2026-10" }).map(e => e.frase), ["consulta ao gateway falhou"]);
});

test("rodarDevidos with routines: marks session before asking, passes same session and closes after", async () => {
  const raiz = mkdtempSync(join(tmpdir(), "crons-rotinas-"));
  execFileSync("git", ["init", "-q", raiz]);
  mkdirSync(dirname(arquivoPessoas(raiz)), { recursive: true });
  writeFileSync(arquivoCrons(raiz), JSON.stringify([{ id: "c1", pessoa: "gustavo", horario: "* * * * *", pedido: "oi", enviaPara: [], aprovadoEm: "2026-01-01T00:00:00Z" }]));
  const ordem = [];
  const rotinas = { marcar: async (s, c) => ordem.push(["marcar", s, c.id]), encerrar: async (s, c) => ordem.push(["encerrar", s, c.id]) };
  const perguntar = async (p, texto, s) => { ordem.push(["perguntar", s]); return "NADA A ENVIAR"; };
  const agora = Date.parse("2026-10-19T12:00:00Z");
  await rodarDevidos({ raiz, agora: agora - 60_000, perguntar, cadastrada: () => true, rotinas });
  await rodarDevidos({ raiz, agora, perguntar, cadastrada: () => true, rotinas });
  assert.deepEqual(ordem.map((o) => o[0]), ["marcar", "perguntar", "encerrar"]);
  assert.ok(ordem.every((o) => o[1] === ordem[0][1]));
});

test("time in Portuguese for dashboard; what does not fit a sentence becomes \"Horário personalizado\"", () => {
  const casos = {
    "0 3 1 1 *": "Dia 1º de janeiro, às 03:00",
    "0 8 * * 1-5": "De segunda a sexta, às 08:00",
    "30 9 * * 1": "Toda segunda, às 09:30",
    "0 10 * * 6": "Todo sábado, às 10:00",
    "0 7 * * 7": "Todo domingo, às 07:00",
    "0 8,12,18 * * *": "Todo dia, às 08:00, 12:00 e 18:00",
    "*/1 * * * *": "Todo dia, a cada minuto", "*/15 * * * *": "Todo dia, a cada 15 minutos",
    "0 * * * *": "Todo dia, de hora em hora", "0 */1 * * *": "Todo dia, de hora em hora",
    "0 9 1,15 * *": "Dias 1º e 15 de todo mês, às 09:00",
    "0 9 * * 1,3,5": "Segunda, quarta e sexta, às 09:00",
    "0 9 1 * 1": "Dia 1º de todo mês e toda segunda, às 09:00",
    "*/30 9-18 * * 1-5": "De segunda a sexta, a cada 30 minutos, das 09:00 às 18:30",
    "*/15 8-12 * * *": "Todo dia, a cada 15 minutos, das 08:00 às 12:45",
    "0 9-18 * * 1-5": "De segunda a sexta, de hora em hora, das 09:00 às 18:00",
    "30 8-17 * * *": "Todo dia, de hora em hora, das 08:30 às 17:30",
    "0 */2 * * *": "Todo dia, a cada 2 horas",
    "15 */3 * * *": "Todo dia, a cada 3 horas, aos 15 minutos",
    "0 8-18/2 * * 1-5": "De segunda a sexta, a cada 2 horas, das 08:00 às 18:00",
    "0 8 */2 * *": "Horário personalizado",
    "5,35 9,14 * * *": "Horário personalizado",
    "nunca": "Horário inválido",
  };
  for (const [horario, texto] of Object.entries(casos)) assert.equal(descreverHorario(horario), texto, horario);
});

test("validarDestino: accepts rotinas, alertas, owner and person slug; owner becomes \"dono\"", () => {
  const pessoas = { gustavo: { dono: true }, ana: {} };
  assert.equal(validarDestino("rotinas", pessoas), "rotinas");
  assert.equal(validarDestino(" Alertas ", pessoas), "alertas");
  assert.equal(validarDestino("dono", pessoas), "dono");
  assert.equal(validarDestino("gustavo", pessoas), "dono");
  assert.equal(validarDestino("GUSTAVO", pessoas), "dono");
});

test("validarDestino: group JID and phone number refused with clear message", () => {
  const pessoas = { gustavo: { dono: true } };
  for (const ruim of ["120363000000000001@g.us", "5551999990000-1600000000@g.us", " 120363000000000001@g.us ", "+5551999990000", "5551999990000", "(51) 99999-0000"]) {
    assert.throws(() => validarDestino(ruim, pessoas), /número de telefone.*rotinas/, ruim);
  }
});

test("validarDestino: unknown person, person not owner and free text refused", () => {
  const pessoas = { gustavo: { dono: true }, ana: {} };
  assert.throws(() => validarDestino("ana", pessoas), /só entrega ao dono/);
  for (const ruim of ["bia", "grupo Brain", "", null, undefined]) assert.throws(() => validarDestino(ruim, pessoas), /destino .* desconhecido/, String(ruim));
});

const donos = (r, pessoas) => writeFileSync(arquivoPessoas(r), JSON.stringify(pessoas));

test("rodarDevidos: delivery becomes bell notice, reminder as reminder; no delivery no notice", async () => {
  const r = repo();
  gravar(r, [cron({ pessoa: "bia", id: "a1", pedido: "resumir as horas" }), cron({ pessoa: "bia", id: "a2", pedido: "Lembrete: dentista" })]);
  donos(r, { bia: { dono: true } });
  await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T0, perguntar: async () => "" });
  await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T1, perguntar: async () => "42 horas", enviar: async () => {} });
  const { avisos } = lerAvisos(r);
  assert.deepEqual(avisos.map((a) => a.tipo).sort(), ["lembrete", "rotina"]);
  const r2 = repo();
  gravar(r2, [cron({ pessoa: "bia" })]);
  donos(r2, { bia: { dono: true } });
  await rodarDevidos({ raiz: r2, cadastrada: SIM, agora: T0, perguntar: async () => "" });
  await rodarDevidos({ raiz: r2, cadastrada: SIM, agora: T1, perguntar: async () => "NADA A ENVIAR", enviar: async () => {} });
  assert.equal(lerAvisos(r2).avisos.length, 0);
});

test("rodarDevidos: non-owner routine delivers, but does not go to owner bell", async () => {
  const r = repo();
  gravar(r, [cron({ pessoa: "ana", id: "da-ana", pedido: "resumir meu e-mail" })]);
  donos(r, { gustavo: { dono: true }, ana: {} });
  const envios = [];
  await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T0, perguntar: async () => "" });
  await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T1, perguntar: async () => "SEGREDO_DA_ANA", enviar: async (d, t) => envios.push([d, t]) });
  assert.deepEqual(envios, [["ana", "SEGREDO_DA_ANA"]]);
  assert.equal(lerAvisos(r).avisos.length, 0);
});

// First client routine: skipped on other workspaces.
test("config/crons.json: rotina-trabalho at 9h Monday to Friday only, in Rotinas topic", { skip: !lerCrons(raizDoWorkspace()).some((x) => x.id === "rotina-trabalho") && "rotina de outro cliente" }, () => {
  const raiz = raizDoWorkspace();
  const c = lerCrons(raiz).find((x) => x.id === "rotina-trabalho");
  assert.ok(c, "rotina-trabalho não está em config/crons.json");
  assert.equal(c.horario, "0 9 * * 1-5");
  assert.equal(validarHorario(c.horario), "0 9 * * 1-5");
  assert.deepEqual(c.enviaPara, ["rotinas"]);
  assert.match(c.pedido, /Skills\/rotina-trabalho\/SKILL\.md/);
  assert.equal(casa(c.horario, new Date("2026-12-01T12:00:00Z")), true); // Tue 09:00 SP
  assert.equal(casa(c.horario, new Date("2026-12-05T12:00:00Z")), false); // Sat 09:00 SP
});

test("rotinaLigada: only ligada false turns off; eDeUmaVez: fixed date reminder", () => {
  assert.equal(rotinaLigada(cron()), true);
  assert.equal(rotinaLigada(cron({ ligada: true })), true);
  assert.equal(rotinaLigada(cron({ ligada: "false" })), true);
  assert.equal(rotinaLigada(cron({ ligada: false })), false);
  assert.equal(eDeUmaVez({ pedido: "Lembrete: pagar a conta", horario: "30 14 12 12 *" }), true);
  assert.equal(eDeUmaVez({ pedido: "resumir", horario: "30 14 12 12 *" }), false);
  assert.equal(eDeUmaVez({ pedido: "Lembrete: pagar a conta", horario: "0 9 * * 1-5" }), false);
});

test("rodarDevidos: routine with ligada false does not run or write log; without field runs as always", async () => {
  const r = repo();
  gravar(r, [cron({ id: "c1", ligada: false }), cron({ id: "c2" })]);
  await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T0, perguntar: async () => "" });
  const res = await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T1, perguntar: async () => "oi", enviar: async () => {} });
  assert.deepEqual(res.rodados.map((x) => x.id), ["c2"]);
  assert.deepEqual(res.falhas, []);
  assert.ok(log(r).every((l) => l.id !== "c1"));
});

test("rodarDevidos: turned back on runs at next time, rereading file, without recovering lost", async () => {
  const r = repo();
  gravar(r, [cron({ ligada: false })]);
  await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T0, perguntar: async () => "" });
  await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T1, perguntar: async () => assert.fail("rodou desligada") });
  gravar(r, [cron()]);
  await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T1 + 30 * MIN, perguntar: async () => assert.fail("recuperou o das 08:00") });
  let rodou = 0;
  await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T1 + 24 * 60 * MIN, perguntar: async () => { rodou++; return "oi"; }, enviar: async () => {} });
  assert.equal(rodou, 1);
});

test("rodarDevidos: deferred from previous round that was turned off does not run", async () => {
  const r = repo();
  gravar(r, [cron({ id: "c1" }), cron({ id: "c2" })]);
  await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T0, perguntar: async () => "" });
  let t = 0;
  const res = await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T1, perguntar: async () => "oi", enviar: async () => {}, orcamentoMs: 15 * MIN, relogio: () => (t += 10 * MIN) });
  assert.equal(res.adiados, 1);
  gravar(r, [cron({ id: "c1" }), cron({ id: "c2", ligada: false })]);
  const depois = await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T1 + MIN, perguntar: async () => assert.fail("rodou a adiada desligada") });
  assert.deepEqual(depois.rodados, []);
});

test("execucoesDoDia: each São Paulo day minute where time matches, equal to casa()", () => {
  const agora = Date.parse("2026-12-07T15:00:00Z"); // Monday, 12:00 in São Paulo
  const inicio = Date.parse("2026-12-07T03:00:00Z"); // 00:00 in São Paulo
  for (const h of ["0 9 * * 1-5", "0 18 * * *", "*/30 * * * *", "15 8,12 * * 1", "0 9 * * 6", "59 23 7 12 *", "0 0 * * *", "0 9 * * 0,7"]) {
    const esperado = [];
    for (let i = 0; i < 1440; i++) { const t = inicio + i * MIN; if (casa(h, new Date(t))) esperado.push(new Date(t).toISOString()); }
    assert.deepEqual(execucoesDoDia(h, agora), esperado, h);
  }
  assert.deepEqual(execucoesDoDia("0 9 * * 1-5", Date.parse("2026-12-05T15:00:00Z")), []); // Saturday
  // 23:30 Monday in São Paulo is already Tuesday in UTC: the day is Monday.
  assert.deepEqual(execucoesDoDia("0 0 * * *", Date.parse("2026-12-08T02:30:00Z")), ["2026-12-07T03:00:00.000Z"]);
  assert.deepEqual(execucoesDoDia("0 9 * * 0,7", Date.parse("2026-12-06T15:00:00Z")), ["2026-12-06T12:00:00.000Z"]); // Sunday as 0 and 7, once only
  // One-time reminder: only on its day; "every N" has no own rule.
  assert.deepEqual(execucoesDoDia("30 14 7 12 *", Date.parse("2026-12-08T15:00:00Z")), []);
  assert.equal(execucoesDoDia("*/30 * * * *", agora).length, 48);
  // Day of month and week restricted: one suffices (day 1 or Friday).
  assert.deepEqual(execucoesDoDia("0 9 1 * 5", Date.parse("2026-12-04T15:00:00Z")), ["2026-12-04T12:00:00.000Z"]); // Friday, 4 Dec
  assert.deepEqual(execucoesDoDia("0 9 1 * 5", Date.parse("2026-12-01T15:00:00Z")), ["2026-12-01T12:00:00.000Z"]); // Tuesday, day 1
  assert.deepEqual(execucoesDoDia("0 9 1 * 5", agora), []); // Monday, 7 Dec
  assert.throws(() => execucoesDoDia("lixo", agora), ERRO);
});

test("CLI listar: off routine gets desligada column; on one comes as before", () => {
  const r = repo();
  gravar(r, [cron({ id: "a" }), cron({ id: "b", ligada: false })]);
  const l = spawnSync("node", [SCRIPT, "listar", "--raiz", r], { encoding: "utf8" });
  assert.equal(l.status, 0, l.stderr);
  const [a, b] = l.stdout.trimEnd().split("\n");
  assert.equal(a, ["a", "0 8 * * *", "ana", "ana", "resumir as horas"].join("\t"));
  assert.equal(b, ["b", "0 8 * * *", "ana", "ana", "resumir as horas", "desligada"].join("\t"));
});

// ---- routine per agent ----
function comAgentes(r, agentes = { financas: {} }, pessoas = { gustavo: { dono: true }, ana: {} }) {
  mkdirSync(dirname(arquivoPessoas(r)), { recursive: true });
  writeFileSync(arquivoPessoas(r), JSON.stringify(pessoas));
  const completo = (a) => ({ nome: "Financas", personagem: "financas", faz: "", instrucoes: "", modelo: "openclaw", contas: [], ...a });
  writeFileSync(join(r, "config", "agentes.json"), JSON.stringify({ agentes: Object.fromEntries(Object.entries(agentes).map(([k, v]) => [k, completo(v)])) }));
}

test("validarCron: registry agent (or revy, or none) passes; missing throws 400 on creation", () => {
  const r = repo();
  comAgentes(r);
  const base = cron({ pessoa: "gustavo" });
  assert.equal(validarCron(r, { ...base, agente: "financas" }).agente, "financas");
  assert.equal(validarCron(r, base).agente, undefined);
  assert.equal(validarCron(r, { ...base, agente: "revy" }).agente, undefined);
  assert.throws(() => validarCron(r, { ...base, agente: "sumiu" }), (e) => e.status === 400 && /sumiu/.test(e.message));
  assert.throws(() => validarCron(r, { ...base, agente: 7 }), (e) => e.status === 400);
  assert.throws(() => validarCron(r, { ...cron({ pessoa: "ana" }), agente: "financas" }), (e) => e.status === 400, "só o dono tem agentes");
});

test("validarCron: broken agents registry refuses agent (fail closed)", () => {
  const r = repo();
  comAgentes(r);
  writeFileSync(join(r, "config", "agentes.json"), "{ quebrado");
  assert.throws(() => validarCron(r, { ...cron({ pessoa: "gustavo" }), agente: "financas" }), (e) => e.status === 400);
});

test("rodarDevidos: routine with agent asks as that agent; without agent, as Revy", async () => {
  const r = repo();
  comAgentes(r);
  gravar(r, [cron({ id: "a", pessoa: "gustavo", agente: "financas" }), cron({ id: "b", pessoa: "gustavo" })]);
  await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T0, perguntar: async () => "" });
  const chamadas = [];
  await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T1, perguntar: async (pessoa, _p, _s, agente) => { chamadas.push([pessoa, agente]); return "NADA A ENVIAR"; } });
  assert.deepEqual(chamadas, [["gustavo", "financas"], ["gustavo", "revy"]]);
});

test("rodarDevidos: agent no longer existing runs on Revy and writes warning", async () => {
  const r = repo();
  comAgentes(r);
  gravar(r, [cron({ id: "a", pessoa: "gustavo", nome: "Fechar o mês", agente: "apagado" })]);
  await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T0, perguntar: async () => "" });
  const chamadas = [];
  const res = await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T1, perguntar: async (pessoa, _p, _s, agente) => { chamadas.push([pessoa, agente]); return "NADA A ENVIAR"; } });
  assert.deepEqual(chamadas, [["gustavo", "revy"]]);
  assert.equal(res.rodados.length, 1);
  const { avisos } = lerAvisos(r);
  assert.equal(avisos.length, 1);
  assert.equal(avisos[0].texto, 'A rotina "Fechar o mês" era do agente apagado, que não existe mais. Ela rodou com a Revy.');
});

test("rodarDevidos: broken agents registry runs on Revy and warns; non-owner agent too", async () => {
  const r = repo();
  comAgentes(r);
  gravar(r, [cron({ id: "a", pessoa: "gustavo", agente: "financas" }), cron({ id: "b", pessoa: "ana", agente: "financas" })]);
  writeFileSync(join(r, "config", "agentes.json"), "{ quebrado");
  await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T0, perguntar: async () => "" });
  const chamadas = [];
  await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T1, perguntar: async (pessoa, _p, _s, agente) => { chamadas.push([pessoa, agente]); return "NADA A ENVIAR"; } });
  assert.deepEqual(chamadas, [["gustavo", "revy"], ["ana", "revy"]]);
  assert.equal(lerAvisos(r).avisos.length, 2);
});

test("rodarDevidos with chat: gateway agent writes session conversation; dashboard one goes to queue without gateway; Revy opens conversation too", async () => {
  const r = repo();
  comAgentes(r, { financas: {}, prosp: { nome: "Prospecção" } });
  gravar(r, [cron({ id: "a", pessoa: "gustavo", nome: "Fechar o mês", agente: "financas" }), cron({ id: "p", pessoa: "gustavo", agente: "prosp" }), cron({ id: "b", pessoa: "gustavo" })]);
  await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T0, perguntar: async () => "" });
  const perguntas = [], registradas = [], enfileiradas = [], entregues = [];
  const chat = {
    rodaNoPainel: (c) => c.agente === "prosp",
    enfileirar: async (c, { agora }) => { enfileiradas.push([c.id, agora]); return "11111111-1111-4111-8111-111111111111"; },
    registrar: async (c, { conversa, texto }) => { registradas.push([c.id, conversa, texto]); return conversa; },
  };
  const res = await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T1, chat, enviar: async (destino, texto) => { entregues.push([destino, texto]); },
    perguntar: async (pessoa, _p, sessao, agente) => { perguntas.push([agente, sessao]); return `feito por ${agente}`; } });
  assert.deepEqual(perguntas.map(([a]) => a), ["financas", "revy"], "a do painel não passa pelo gateway");
  assert.deepEqual(registradas, [["a", perguntas[0][1], "feito por financas"], ["b", perguntas[1][1], "feito por revy"]], "a conversa é a sessão da execução");
  assert.deepEqual(enfileiradas, [["p", T1]]);
  assert.deepEqual(res.rodados.find((x) => x.id === "p"), { id: "p", pessoa: "gustavo", entregues: [], conversa: "11111111-1111-4111-8111-111111111111" });
  assert.deepEqual(entregues.map(([, t]) => t), ["feito por financas", "feito por revy"], "sem PAINEL_DOMINIO, a mensagem vai sem link");
  const avisos = lerAvisos(r).avisos;
  assert.equal(avisos.find((x) => x.titulo === "Fechar o mês").link, `/conversa?abrir=${perguntas[0][1]}`);
  assert.equal(avisos.find((x) => x.titulo === "resumir as horas").link, `/conversa?abrir=${perguntas[1][1]}`);
  assert.ok(log(r).some((l) => l.id === "p" && l.noPainel === true));
});

test("rodarDevidos with chat: deleted agent runs on Revy and conversation opens on Revy", async () => {
  const r = repo();
  comAgentes(r, { financas: {} });
  gravar(r, [cron({ id: "a", pessoa: "gustavo", nome: "Fechar o mês", agente: "sumiu" })]);
  await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T0, perguntar: async () => "" });
  const registradas = [];
  const chat = { rodaNoPainel: () => false, enfileirar: async () => assert.fail("não enfileira"), registrar: async (c, { conversa }) => { registradas.push([c.id, c.agente, conversa]); return conversa; } };
  await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T1, chat, enviar: async () => {}, perguntar: async () => "feito" });
  assert.equal(registradas.length, 1);
  assert.equal(registradas[0][0], "a");
  assert.equal(registradas[0][1], undefined, "a conversa abre na Revy, não no agente que sumiu");
});

test("rodarDevidos with chat: Revy conversation failing to write does not hold delivery", async () => {
  const r = repo();
  comAgentes(r);
  gravar(r, [cron({ id: "b", pessoa: "gustavo" })]);
  await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T0, perguntar: async () => "" });
  const entregues = [];
  const chat = { rodaNoPainel: () => false, enfileirar: async () => assert.fail("não enfileira"), registrar: async () => { throw new Error("banco fora"); } };
  const res = await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T1, chat, enviar: async (d, t) => { entregues.push(t); }, perguntar: async () => "feito por revy" });
  assert.deepEqual(entregues, ["feito por revy"]);
  assert.deepEqual(res.falhas, []);
  assert.equal(lerAvisos(r).avisos[0].link, undefined);
});

test("rodarDevidos with chat: dashboard queue down fails only that routine", async () => {
  const r = repo();
  comAgentes(r, { prosp: {} });
  gravar(r, [cron({ id: "p", pessoa: "gustavo", agente: "prosp" })]);
  await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T0, perguntar: async () => "" });
  const chat = { rodaNoPainel: () => true, enfileirar: async () => { throw new Error("banco fora"); }, registrar: async () => null };
  const res = await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T1, chat, perguntar: async () => assert.fail("não pergunta ao gateway") });
  assert.deepEqual(res.falhas.map((f) => f.causa), ["conversa da rotina não abriu"]);
});

test("rodarDevidos ignores trigger routine", async () => {
  const r = repo();
  gravar(r, [{ id: "ev", pessoa: "ana", pedido: "p", enviaPara: [], gatilho: { tipo: "github", alvo: "prs", consulta: "repo:a/b is:open" } }]);
  await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T0, perguntar: async () => "" });
  let chamadas = 0;
  const res = await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T1, perguntar: async () => { chamadas++; return "x"; }, enviar: async () => {} });
  assert.deepEqual(res.falhas, []);
  assert.deepEqual(res.rodados, []);
  assert.equal(chamadas, 0);
  assert.equal(existsSync(arquivoCronsLog(r)) && readFileSync(arquivoCronsLog(r), "utf8").includes("horário inválido"), false);
});

test("listar shows event in place of trigger routine time", () => {
  const r = repo();
  gravar(r, [cron(), { id: "ev", pessoa: "ana", pedido: "p", enviaPara: [], gatilho: { tipo: "github", alvo: "prs", consulta: "x" } }]);
  const saida = execFileSync(process.execPath, [SCRIPT, "--raiz", r, "listar"], { encoding: "utf8" }).trim().split("\n");
  assert.equal(saida[1].split("\t")[1], "evento");
  assert.equal(saida[0].split("\t")[1], "0 8 * * *");
});

test("routine running over time records 'passou do tempo', not gateway failure", async () => {
  const r = repo();
  gravar(r, [cron({ id: "lenta" })]);
  await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T0, perguntar: async () => "" });
  const res = await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T1, perguntar: async () => { throw new Error("passou do tempo: a rotina não terminou em 15 min"); }, enviar: async () => {} });
  assert.equal(res.falhas[0].causa, "passou do tempo e foi cortada");
  assert.ok(log(r).some((l) => l.id === "lenta" && l.erro === "passou do tempo e foi cortada"));
});

// The round is killed (server restart) with the first routine live: the other two cannot vanish, and the one midway
// may have already sent a message, so does not repeat.
test("rodarDevidos: round dead midway: remaining run next and one in flight becomes failure with notice, without repeat", async () => {
  const r = repo();
  gravar(r, [cron({ id: "c1", nome: "Primeira" }), cron({ id: "c2" }), cron({ id: "c3" })]);
  await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T0, perguntar: async () => "" });
  const morta = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import { rodarDevidos } from ${JSON.stringify(pathToFileURL(SCRIPT).href)};
    await rodarDevidos({ raiz: ${JSON.stringify(r)}, cadastrada: () => true, agora: ${T1}, enviar: async () => {}, perguntar: async () => process.exit(9) });`], { encoding: "utf8" });
  assert.equal(morta.status, 9, morta.stderr);
  const rodaram = [];
  const res = await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T1 + MIN, perguntar: async () => "oi", enviar: async () => {}, rotinas: { marcar: async (_, c) => { rodaram.push(c.id); }, encerrar: async () => {} } });
  assert.deepEqual(rodaram, ["c2", "c3"]);
  assert.deepEqual(res.falhas.map((f) => [f.id, f.causa]), [["c1", "parou no meio"]]);
  assert.ok(log(r).some((l) => l.id === "c1" && l.erro === "parou no meio" && l.quando === new Date(T1).toISOString()));
  assert.match(lerAvisos(r).avisos.filter((a) => a.tipo === "alerta").map((a) => a.texto).join(), /"Primeira" parou no meio.*não rodou de novo/);
  const depois = await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T1 + 2 * MIN, perguntar: async () => assert.fail("rodou de novo") });
  assert.deepEqual(depois, { rodados: [], falhas: [], adiados: 0 });
});

test("rodarDevidos: routine whose hour passed with server stopped does not run late, but is recorded and notified once", async () => {
  const r = repo();
  gravar(r, [
    cron({ id: "c1", nome: "Resumo" }), cron({ id: "c2", nome: "Tarde", horario: "0 15 * * *" }), cron({ id: "c3", nome: "Desligada", ligada: false }),
    cron({ id: "c4", nome: "Nova", aprovadoEm: new Date(T1 + 10 * MIN).toISOString() }), cron({ id: "c5", nome: "Na janela", horario: "0 9 * * *" }),
  ]);
  await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T0, perguntar: async () => "" });
  const rodaram = [];
  const volta = T1 + 90 * MIN; // 09:30: the 08:00 one passed the one-hour window, the 09:00 one not
  const res = await rodarDevidos({ raiz: r, cadastrada: SIM, agora: volta, perguntar: async () => "oi", enviar: async () => {}, rotinas: { marcar: async (_, c) => { rodaram.push(c.id); }, encerrar: async () => {} } });
  assert.deepEqual(rodaram, ["c5"]);
  assert.deepEqual(res.falhas.map((f) => [f.id, f.causa]), [["c1", "não rodou, o servidor estava parado"]]);
  assert.deepEqual(log(r).filter((l) => l.erro).map((l) => [l.id, l.erro, l.quando]), [["c1", "não rodou, o servidor estava parado", new Date(T1).toISOString()]]);
  const avisos = () => lerAvisos(r).avisos.filter((a) => a.tipo === "alerta");
  assert.equal(avisos().length, 1);
  assert.match(avisos()[0].texto, /"Resumo" \(12\/10,? 08:00\)/);
  assert.doesNotMatch(avisos()[0].texto, /Tarde|Desligada|Nova|Na janela/);
  await rodarDevidos({ raiz: r, cadastrada: SIM, agora: volta + MIN, perguntar: async () => assert.fail("rodou atrasada") });
  assert.equal(avisos().length, 1);
});

test("routine that did not run, with owner in English: sentence and time in their format", async (t) => {
  idiomaDeTeste(t, { instalacao: "en" });
  const r = repo();
  gravar(r, [cron({ id: "c1", nome: "Resumo" })]);
  await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T0, perguntar: async () => "" });
  await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T1 + 90 * MIN, perguntar: async () => "" });
  assert.match(lerAvisos(r).avisos.find((a) => a.tipo === "alerta").texto, /"Resumo" \(10\/12,? 08:00\sAM\)/);
});

test("rodarDevidos: stopped for months looks only at last week, and each routine appears once", async () => {
  const r = repo();
  gravar(r, [cron({ nome: "Diária" }), cron({ id: "c2", nome: "Do dia 1", horario: "0 8 1 9 *" })]);
  await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T0 - 90 * 24 * 60 * MIN, perguntar: async () => "" });
  const res = await rodarDevidos({ raiz: r, cadastrada: SIM, agora: T0, perguntar: async () => assert.fail("rodou atrasada") });
  assert.deepEqual(res.falhas.map((f) => f.id), ["c1"]);
});

test("rodarDevidos: routine turned off (or deleted) mid round does not run; back on, runs next time", async () => {
  const r = repo(), pedidos = [];
  const um = cron(), dois = cron({ id: "c2", pedido: "do agente apagado" }), tres = cron({ id: "c3", pedido: "sumiu" });
  gravar(r, [um, dois, tres]);
  const rodar = (agora, noMeio) => rodarDevidos({ raiz: r, agora, cadastrada: SIM, enviar: async () => {}, perguntar: async (_p, texto) => { pedidos.push(texto.split("\n").at(-1)); noMeio?.(); return "feito"; } });
  await rodar(T0);
  await rodar(T1, () => gravar(r, [um, { ...dois, ligada: false, veioDe: "Zeca" }]));
  assert.equal(pedidos.length, 1);
  gravar(r, [{ ...dois, veioDe: "Zeca" }]);
  await rodar(T1 + 24 * 60 * MIN - 30 * MIN); await rodar(T1 + 24 * 60 * MIN);
  assert.equal(pedidos.length, 2);
  assert.match(pedidos[1], /do agente apagado/);
});
