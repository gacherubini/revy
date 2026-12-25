import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { SERVICOS_DO_APP, criarSupervisor, esperaParaVoltar } from "./supervisor.mjs";

// Fake clock: avançar(ms) fires, in order, what is due.
function relogio() {
  let agora = 0, seq = 0;
  const fila = new Map();
  return {
    agora: () => agora,
    setTimeout: (fn, ms) => { const id = ++seq; fila.set(id, { fn, quando: agora + ms }); return id; },
    clearTimeout: (id) => fila.delete(id),
    async avancar(ms) {
      const fim = agora + ms;
      for (;;) {
        const proximo = [...fila.entries()].sort((a, b) => a[1].quando - b[1].quando)[0];
        if (!proximo || proximo[1].quando > fim) break;
        fila.delete(proximo[0]);
        agora = proximo[1].quando;
        proximo[1].fn();
        await new Promise((r) => setImmediate(r));
      }
      agora = fim;
    },
  };
}

function processos() {
  const abertos = [];
  let pid = 100;
  const iniciar = (nome) => { const p = Object.assign(new EventEmitter(), { pid: ++pid, nome, exitCode: null }); abertos.push(p); return p; };
  const sair = (p, codigo = 0) => { p.exitCode = codigo; p.emit("exit", codigo); };
  const matar = async (p) => { p.morto = true; sair(p, 1); };
  const vivos = (nome) => abertos.filter((p) => p.nome === nome && p.exitCode === null);
  return { abertos, iniciar, sair, matar, vivos };
}

test("app services: dashboard and gateway always up; timer, slow timer and watchdog periodically; personal WhatsApp on demand", () => {
  assert.deepEqual(SERVICOS_DO_APP.map((s) => s.nome), ["painel", "gateway", "timer", "timer-lento", "vigia", "whatsapp-pessoal"]);
  const porNome = Object.fromEntries(SERVICOS_DO_APP.map((s) => [s.nome, s]));
  assert.equal(porNome.painel.sempre, true);
  assert.equal(porNome.gateway.sempre, true);
  assert.equal(porNome.timer.aCadaMs, 60_000);
  assert.equal(porNome["timer-lento"].aCadaMs, 15 * 60_000);
  assert.equal(porNome.vigia.aCadaMs, 5 * 60_000);
});

test("esperaParaVoltar doubles each consecutive fall, up to 1 minute", () => {
  assert.deepEqual([0, 1, 2, 3, 6, 10].map(esperaParaVoltar), [1000, 2000, 4000, 8000, 60_000, 60_000]);
});

test("always-up returns after fall, growing wait, count resets after 1 minute up", async () => {
  const r = relogio(), p = processos();
  const s = criarSupervisor({ servicos: [{ nome: "painel", sempre: true }], iniciar: p.iniciar, matar: p.matar, relogio: r });
  s.ligar();
  assert.equal(p.vivos("painel").length, 1);
  p.sair(p.vivos("painel")[0], 1);
  await r.avancar(999);
  assert.equal(p.vivos("painel").length, 0);
  await r.avancar(1);
  assert.equal(p.vivos("painel").length, 1);
  p.sair(p.vivos("painel")[0], 1);
  await r.avancar(1999);
  assert.equal(p.vivos("painel").length, 0);
  await r.avancar(1);
  assert.equal(p.vivos("painel").length, 1);
  await r.avancar(61_000);
  p.sair(p.vivos("painel")[0], 1);
  await r.avancar(1000);
  assert.equal(p.vivos("painel").length, 1, "de pé por mais de 1 min: a espera volta a 1 s");
});

test("periodic round: starts after delay, does not overlap previous, killed past limit", async () => {
  const r = relogio(), p = processos();
  const s = criarSupervisor({ servicos: [{ nome: "timer", aCadaMs: 60_000, atrasoMs: 30_000, limiteMs: 150_000 }], iniciar: p.iniciar, matar: p.matar, relogio: r });
  s.ligar();
  assert.equal(p.abertos.length, 0);
  await r.avancar(30_000);
  assert.equal(p.abertos.length, 1);
  await r.avancar(120_000); // at 90 and 150 s first still runs: no other starts
  assert.equal(p.abertos.length, 1);
  await r.avancar(30_000); // 150 s of round (at 180 s): killed
  assert.equal(p.abertos[0].morto, true);
  await r.avancar(30_000); // 210 s: next schedule round
  assert.equal(p.abertos.length, 2);
  p.sair(p.abertos[1], 0);
  await r.avancar(60_000);
  assert.equal(p.abertos.length, 3);
});

test("shutdown: stops schedule, kills running, waits exit and starts nothing", async () => {
  const r = relogio(), p = processos();
  const s = criarSupervisor({ servicos: [{ nome: "painel", sempre: true }, { nome: "gateway", sempre: true }, { nome: "timer", aCadaMs: 60_000, atrasoMs: 0 }], iniciar: p.iniciar, matar: p.matar, relogio: r });
  s.ligar();
  await r.avancar(0);
  assert.equal(p.abertos.length, 3);
  await s.desligar();
  assert.ok(p.abertos.every((x) => x.morto));
  await r.avancar(120_000);
  assert.equal(p.abertos.length, 3);
  assert.deepEqual(Object.values(s.estado()).map((e) => e.rodando), [false, false, false]);
});

test("restarting always-up service: kills and returns at once, not counted as fall", async () => {
  const r = relogio(), p = processos();
  const s = criarSupervisor({ servicos: [{ nome: "gateway", sempre: true }], iniciar: p.iniciar, matar: p.matar, relogio: r });
  s.ligar();
  await s.reiniciar("gateway");
  await r.avancar(0);
  assert.equal(p.vivos("gateway").length, 1);
  assert.equal(p.abertos.length, 2);
});

test("throwing iniciar becomes fall, supervisor stays", async () => {
  const r = relogio();
  let vezes = 0;
  const erros = [];
  const s = criarSupervisor({ servicos: [{ nome: "painel", sempre: true }], iniciar: () => { vezes++; throw new Error("ENOENT"); }, matar: async () => {}, relogio: r, log: (l) => erros.push(l) });
  s.ligar();
  await r.avancar(1000);
  assert.equal(vezes, 2);
  assert.match(erros.join("\n"), /painel: não subiu: ENOENT/);
});

test("on demand: not started at boot; subir starts once; returns only if fell with error; shutdown kills", async () => {
  const r = relogio(), p = processos();
  const s = criarSupervisor({ servicos: [{ nome: "zap", sobDemanda: true }], iniciar: p.iniciar, matar: p.matar, relogio: r });
  assert.equal(s.subir("zap"), false); // off: nothing
  s.ligar();
  await r.avancar(10 * 60_000);
  assert.equal(p.vivos("zap").length, 0);
  assert.equal(s.subir("zap"), true);
  assert.equal(s.subir("zap"), true); // already up: opens no other
  assert.equal(p.abertos.length, 1);
  p.sair(p.vivos("zap")[0], 1);
  await r.avancar(1000);
  assert.equal(p.vivos("zap").length, 1); // crashed with error: restarts
  p.sair(p.vivos("zap")[0], 0);
  await r.avancar(10 * 60_000);
  assert.equal(p.vivos("zap").length, 0); // exited on own: stays stopped until next request
  assert.equal(s.subir("outro"), false);
  s.subir("zap");
  await s.desligar({ prazoMs: 100 });
  assert.equal(p.vivos("zap").length, 0);
});

// Owner PC case (19 Dec): database off, dashboard and gateway falling and returning every 60 s. Once stopped,
// neither scheduled return nor late exit of one ignoring death starts anything.
test("stopped does not restart: neither scheduled return of falling service nor child exiting late", async () => {
  const r = relogio(), p = processos();
  const teimoso = async () => {}; // asks death and process does not exit
  const s = criarSupervisor({ servicos: [{ nome: "painel", sempre: true }, { nome: "gateway", sempre: true }], iniciar: p.iniciar, matar: teimoso, relogio: r });
  s.ligar();
  await r.avancar(0);
  const [painel, gateway] = p.abertos;
  p.sair(painel, 1); // crashed: returns on schedule
  assert.equal(p.abertos.length, 2);
  await s.desligar({ prazoMs: 10 });
  p.sair(gateway, 1); // exited only after deadline
  await r.avancar(10 * 60_000);
  assert.equal(p.abertos.length, 2, "nada subiu depois de parado");
  assert.deepEqual(Object.values(s.estado()).map((e) => e.rodando), [false, false]);
  assert.equal(s.subir("painel"), false);
});

test("stopped does not restart: restart and on-demand requests after shutdown start nothing", async () => {
  const r = relogio(), p = processos();
  const s = criarSupervisor({ servicos: [{ nome: "painel", sempre: true }, { nome: "whatsapp-pessoal", sobDemanda: true }], iniciar: p.iniciar, matar: p.matar, relogio: r });
  s.ligar();
  await r.avancar(0);
  await s.desligar();
  await s.reiniciar("painel");
  assert.equal(s.subir("whatsapp-pessoal"), false);
  await r.avancar(10 * 60_000);
  assert.equal(p.abertos.length, 1);
});

test("conditional periodic: round opens only when condition says yes, error counts as no", async () => {
  const r = relogio(), p = processos();
  let resposta = () => false;
  const s = criarSupervisor({ servicos: [{ nome: "backup", aCadaMs: 1000, atrasoMs: 1000, se: () => resposta() }], iniciar: p.iniciar, matar: p.matar, relogio: r });
  s.ligar();
  await r.avancar(2000);
  resposta = () => { throw new Error("pasta sumiu"); };
  await r.avancar(1000);
  assert.equal(p.abertos.length, 0);
  resposta = () => true;
  await r.avancar(1000);
  assert.equal(p.abertos.length, 1);
});

test("enviar: line goes to current process; nobody up, says not sent", async () => {
  const p = processos(), r = relogio(), linhas = [];
  const iniciar = (nome) => Object.assign(p.iniciar(nome), { stdin: { writable: true, write: (l) => linhas.push([p.abertos.length, l]) } });
  const s = criarSupervisor({ servicos: [{ nome: "painel", sempre: true }], iniciar, matar: p.matar, relogio: r });
  assert.equal(s.enviar("painel", "a"), false); assert.equal(s.enviar("outro", "a"), false);
  s.ligar(); assert.equal(s.enviar("painel", "b"), true);
  p.sair(p.abertos[0], 1); assert.equal(s.enviar("painel", "c"), false);
  await r.avancar(1000); assert.equal(s.enviar("painel", "d"), true);
  assert.deepEqual(linhas, [[1, "b\n"], [2, "d\n"]]);
});
