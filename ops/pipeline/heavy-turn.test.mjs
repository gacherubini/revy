import { test } from "node:test";
import assert from "node:assert/strict";
import { ESPEROU, REMEDIR_MS, PRAZO_DA_MEDIDA_MS, RECENTE_MS, SAIU, criarDiarioDaVez, criarVezPesada, esperaAberta } from "./heavy-turn.mjs";
import { GB } from "./resources.mjs";

const FOLGA = { livre: 40 * GB, cpu: 0.1 }, APERTO = { livre: 1 * GB, cpu: 0.1 };
const assentar = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

function montar(t, { limite = 1, medida = FOLGA } = {}) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  const m = { limite, medida, medidas: 0, mudancas: [], chegou: [] };
  const vez = criarVezPesada({
    limite: () => m.limite, agora: () => Date.now(),
    medir: async () => { m.medidas++; if (m.medida instanceof Error) throw m.medida; return m.medida === "presa" ? new Promise(() => {}) : m.medida; },
    aoMudar: (n, s) => m.mudancas.push([n, s && (s.com ? "com" : s.espera)]),
  });
  // Asks and notes who got it, in order.
  const pedir = (n, opcoes) => { const p = vez.pedir(n, opcoes).then((soltar) => { m.chegou.push(n); return soltar; }); p.catch(() => {}); return p; };
  const passar = async (ms) => { t.mock.timers.tick(ms); await assentar(); };
  return { vez, m, pedir, passar };
}

test("arrival order, one at a time, and each change is told", async (t) => {
  const { vez, m, pedir } = montar(t);
  const um = await pedir(1);
  pedir(2); pedir(3);
  await assentar();
  assert.deepEqual(m.chegou, [1]);
  assert.deepEqual(vez.situacao(1), { com: true });
  assert.deepEqual(vez.situacao(2), { espera: "vez", desde: 1_000_000 });
  assert.equal(vez.situacao(9), null);
  um(); await assentar();
  assert.deepEqual(m.chegou, [1, 2]);
  assert.equal(vez.situacao(1), null);
  vez.largar(2); await assentar();
  assert.deepEqual(m.chegou, [1, 2, 3]);
  assert.deepEqual(m.mudancas, [[1, "com"], [2, "vez"], [3, "vez"], [1, null], [2, "com"], [2, null], [3, "com"]]);
  assert.equal(m.medidas, 0, "a primeira vez nunca mede");
});

test("design photo goes ahead of who waits, behind an earlier photo", async (t) => {
  const { vez, m, pedir } = montar(t);
  await pedir(1);
  pedir(2); pedir(3); pedir(4, { frente: true }); pedir(5, { frente: true });
  for (const n of [1, 4, 5, 2, 3]) { await assentar(); assert.equal(m.chegou.at(-1), n); vez.largar(n); }
  await assentar();
  assert.deepEqual(m.chegou, [1, 4, 5, 2, 3]);
});

test("first turn goes out with low memory; the second waits for room and gets it when there is", async (t) => {
  const { vez, m, pedir, passar } = montar(t, { limite: 3, medida: APERTO });
  await pedir(1);
  pedir(2); await assentar();
  assert.equal(vez.situacao(2).espera, "folga");
  await passar(REMEDIR_MS);
  assert.deepEqual(m.chegou, [1]);
  m.medida = { livre: 40 * GB, cpu: 0.95 };
  await passar(REMEDIR_MS);
  assert.deepEqual(m.chegou, [1], "CPU alta também segura a segunda");
  m.medida = FOLGA;
  await passar(REMEDIR_MS);
  assert.deepEqual(m.chegou, [1, 2]);
});

test("low memory never stops the queue: the last one out lets the next in without measuring", async (t) => {
  const { vez, m, pedir } = montar(t, { limite: 2, medida: APERTO });
  await pedir(1);
  pedir(2); await assentar();
  vez.largar(1); await assentar();
  assert.deepEqual(m.chegou, [1, 2]);
});

test("a turn that just left still counts: its memory is not in the measure yet", async (t) => {
  // Room for one more by the raw number (5 GB free), not for two.
  const { m, pedir, passar } = montar(t, { limite: 3, medida: { livre: 5 * GB, cpu: 0.1 } });
  await pedir(1);
  pedir(2); await assentar();
  assert.deepEqual(m.chegou, [1]);
  await passar(RECENTE_MS + REMEDIR_MS);
  assert.deepEqual(m.chegou, [1, 2]);
});

test("never more than the limit, however many arrive together", async (t) => {
  const { vez, m, pedir, passar } = montar(t, { limite: 2 });
  for (const n of [1, 2, 3, 4, 5]) pedir(n);
  await passar(REMEDIR_MS * 3);
  assert.deepEqual(m.chegou, [1, 2]);
  assert.equal(vez.situacao(3).espera, "vez");
  vez.largar(2); await passar(REMEDIR_MS);
  assert.deepEqual(m.chegou, [1, 2, 3]);
});

test("who has the turn gets it again at once, and it only leaves when all is returned", async (t) => {
  const { vez, m, pedir } = montar(t);
  const fora = await pedir(1);
  pedir(2);
  const dentro = await pedir(1);
  dentro(); dentro(); await assentar();
  assert.deepEqual(vez.situacao(1), { com: true }, "soltar duas vezes vale uma");
  assert.deepEqual(m.chegou, [1, 1]);
  fora(); await assentar();
  assert.deepEqual(m.chegou, [1, 1, 2]);
  fora(); dentro(); await assentar();
  assert.deepEqual(vez.situacao(2), { com: true }, "soltura velha não tira a vez de ninguém");
});

test("an old release does not touch the turn the same card took later", async (t) => {
  const { vez, pedir } = montar(t);
  const velha = await pedir(1);
  vez.largar(1);
  await pedir(1);
  velha(); await assentar();
  assert.deepEqual(vez.situacao(1), { com: true });
});

test("same card asking twice while waiting: one place, both get it", async (t) => {
  const { vez, m, pedir } = montar(t);
  await pedir(1);
  const a = pedir(2), b = pedir(2);
  pedir(3);
  vez.largar(1);
  const [sa, sb] = [await a, await b];
  sa(); await assentar();
  assert.deepEqual(vez.situacao(2), { com: true });
  sb(); await assentar();
  assert.deepEqual(m.chegou, [1, 2, 2, 3]);
});

test("aborted signal leaves the queue and rejects with cancelado; the other keeps its place", async (t) => {
  const { vez, m, pedir } = montar(t);
  await pedir(1);
  const c = new AbortController(), d = new AbortController();
  const dois = pedir(2, { sinal: c.signal }), outroDoDois = pedir(2), tres = pedir(3, { sinal: d.signal });
  c.abort(); d.abort();
  await assert.rejects(dois, (e) => e.cancelado === true && e.message === "cancelado");
  await assert.rejects(tres, { cancelado: true });
  assert.equal(vez.situacao(3), null);
  assert.equal(vez.situacao(2).espera, "vez", "ainda há quem espere pelo card 2");
  vez.largar(1);
  (await outroDoDois)();
  await assentar();
  assert.deepEqual(m.chegou, [1, 2]);
  await assert.rejects(vez.pedir(4, { sinal: AbortSignal.abort() }), { cancelado: true });
  assert.equal(vez.situacao(4), null);
});

test("largar takes a waiting card out of the queue, and again does nothing", async (t) => {
  const { vez, m, pedir } = montar(t);
  await pedir(1);
  const dois = pedir(2);
  vez.largar(2); vez.largar(2); vez.largar(77);
  await assert.rejects(dois, { cancelado: true });
  vez.largar(1); vez.largar(1); await assentar();
  assert.equal(vez.situacao(2), null);
  assert.deepEqual(m.mudancas, [[1, "com"], [2, "vez"], [2, null], [1, null]]);
});

test("failed, empty or stuck measure: waits, measures again and nothing hangs", async (t) => {
  const { vez, m, pedir, passar } = montar(t, { limite: 2, medida: new Error("sem /proc") });
  await pedir(1);
  pedir(2); await assentar();
  assert.equal(vez.situacao(2).espera, "folga");
  m.medida = null; await passar(REMEDIR_MS);
  m.medida = "presa"; await passar(REMEDIR_MS);
  await passar(PRAZO_DA_MEDIDA_MS);
  assert.deepEqual(m.chegou, [1]);
  m.medida = FOLGA; await passar(REMEDIR_MS);
  assert.deepEqual(m.chegou, [1, 2]);
});

test("a stuck measure does not hold who can leave without it", async (t) => {
  const { vez, m, pedir } = montar(t, { limite: 2, medida: "presa" });
  await pedir(1);
  pedir(2); await assentar();
  vez.largar(1); await assentar();
  assert.deepEqual(m.chegou, [1, 2]);
});

test("the card that left while the measure ran does not get the turn; the next one does", async (t) => {
  const { vez, m, pedir } = montar(t, { limite: 2 });
  await pedir(1);
  const dois = pedir(2); pedir(3);
  vez.largar(2);
  await assert.rejects(dois, { cancelado: true });
  await assentar();
  assert.deepEqual(m.chegou, [1, 3]);
});

test("an unreadable limit is 1, and a notice that throws does not stop the queue", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const limite of [() => NaN, () => 0, () => { throw new Error("x"); }]) {
    const vez = criarVezPesada({ limite, medir: async () => FOLGA, agora: () => 0, aoMudar: () => { throw new Error("diário fora"); } });
    const soltar = await vez.pedir(1);
    const dois = vez.pedir(2);
    await assentar();
    assert.equal(vez.situacao(2).espera, "vez");
    soltar();
    await dois;
  }
  const vez = criarVezPesada({ limite: () => 1, medir: async () => FOLGA, agora: () => 0, aoMudar: async () => { throw new Error("diário fora"); } });
  (await vez.pedir(1))();
  await assentar();
});

test("a request aborted inside the notice does not keep the turn", async () => {
  const c = new AbortController();
  const vez = criarVezPesada({ limite: () => 1, medir: async () => FOLGA, agora: () => 0, aoMudar: (n, s) => { if (n === 2 && s?.com) c.abort(); } });
  const um = await vez.pedir(1), abortado = vez.pedir(2, { sinal: c.signal }), outro = vez.pedir(2), tres = vez.pedir(3);
  um();
  await assert.rejects(abortado, { cancelado: true });
  (await outro)();
  await tres;
});

test("with room, the second turn comes without telling a wait; only a measure that says no tells it", async (t) => {
  const { vez, m, pedir, passar } = montar(t, { limite: 2 });
  await pedir(1);
  pedir(2);
  assert.equal(vez.situacao(2).espera, "folga", "ainda na fila: o card é de alguém");
  await assentar();
  assert.deepEqual(m.mudancas, [[1, "com"], [2, "com"]]);
  vez.largar(2); m.medida = APERTO;
  pedir(3); await assentar();
  assert.deepEqual(m.mudancas.at(-1), [3, "folga"]);
  m.medida = FOLGA; await passar(REMEDIR_MS);
  assert.deepEqual(m.mudancas.at(-1), [3, "com"]);
});

test("diary: a wait opens and closes, in order per card even with a slow or failing write; a turn given at once writes nothing", async () => {
  const escritas = [], portoes = [];
  const aoMudar = criarDiarioDaVez(async (numero, tipo, dados) => {
    if (dados.motivo === "vez") await new Promise((ok) => portoes.push(ok));
    if (dados.motivo === "folga") throw new Error("banco fora");
    escritas.push([numero, tipo, dados]);
  });
  aoMudar(1, { com: true }); aoMudar(1, null);
  aoMudar(2, { espera: "vez", desde: 0 }); aoMudar(2, { espera: "folga", desde: 0 }); aoMudar(2, { com: true }); aoMudar(2, null);
  aoMudar(3, { espera: "vez", desde: 0 });
  const fim = aoMudar(3, null);
  await assentar();
  assert.deepEqual(escritas, [], "o fim espera o começo gravar");
  portoes.forEach((abrir) => abrir()); await fim; await assentar();
  assert.deepEqual(escritas.filter(([n]) => n === 2), [[2, ESPEROU, { motivo: "vez" }], [2, SAIU, { chegou: true }]]);
  assert.deepEqual(escritas.filter(([n]) => n === 3), [[3, ESPEROU, { motivo: "vez" }], [3, SAIU, { chegou: false }]]);
  assert.equal(escritas.length, 4);
  const lidos = (...tipos) => tipos.map((tipo) => ({ tipo }));
  assert.deepEqual([lidos(), lidos(ESPEROU, "gasto"), lidos(ESPEROU, SAIU), lidos(ESPEROU, SAIU, ESPEROU)].map(esperaAberta), [false, true, false, true]);
});
