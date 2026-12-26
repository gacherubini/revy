// Several cards at once: how many fit on this computer, who waits for touching the same file, and queue order.
import assert from "node:assert/strict";
import { eventos } from "./cards.mjs";
import { ENTRE_PARTIDAS, ESPERA } from "./place.mjs";
import { progressoDoCard } from "./progress.mjs";
import { criarVagas, maximoDeProcessos } from "../claude-code/slots.mjs";
import { GB, NADA, SPEC, ate, comBanco, fala, montar, portao } from "../tests/pipeline-fixture.mjs";

const FOLGA = { livre: 20 * GB, total: 32 * GB, nucleos: 16, cpu: 0.1 };
const T0 = Date.parse("2026-12-10T12:00:00Z"), MIN = 60_000;
const planoCom = (...arquivos) => `${SPEC}\n## Entregas\n\n1. Mudar ${arquivos.map((a) => `\`${a}\``).join(" e ")}.\n`;
// A pipeline where each card's Dev only ends when the test says; other sides pass straight.
function comDevPreso(t, banco, extra = {}) {
  const presos = new Map(), acabados = new Set();
  const m = montar(t, banco, {
    etapas: extra.etapas ?? { qa: false, review: false, seguranca: false }, recursos: async () => FOLGA, ciclo: { arquivosMudados: async () => [], ...extra.ciclo },
    rodar: { dev: async (o) => { const p = portao(); presos.set(o.card.numero, p); if (!acabados.has(o.card.numero)) await p.p; return fala("feito\nCommit: Add x"); }, ...extra.rodar },
    ...Object.fromEntries(Object.entries(extra).filter(([k]) => k !== "ciclo" && k !== "rodar")),
  });
  m.acabar = async (c) => { acabados.add(c.numero); presos.get(c.numero)?.abrir(); await ate(async () => (await m.ler(c)).estado === "pr-pronta" && !m.esteira.vivo(c.numero)); };
  m.fimDoDev = async (c) => { acabados.add(c.numero); presos.get(c.numero).abrir(); };
  m.minuto = async (n) => { await m.esteira.tique(T0 + n * MIN); };
  m.andam = async (...cs) => { await ate(() => cs.every((c) => presos.has(c.numero))); return cs.map((c) => c.numero); };
  m.vivos = (...cs) => cs.map((c) => m.esteira.vivo(c.numero));
  m.fim = async (...cs) => { for (const c of cs) { acabados.add(c.numero); presos.get(c.numero)?.abrir(); } await m.esteira.ocioso(); };
  return m;
}

comBanco("32 GB with slack: ten cards write code together, one more per minute; the eleventh waits for a place", async (t, banco) => {
  const m = comDevPreso(t, banco, { vagas: criarVagas({ maximo: maximoDeProcessos({}, FOLGA) }) });
  const cs = []; for (let i = 0; i < 11; i++) cs.push(await m.card({}, { spec: planoCom(`src/${i}.mjs`) }));
  await m.minuto(0);
  assert.deepEqual(m.vivos(...cs).filter(Boolean).length, 1, "quem acabou de partir ainda não usa a memória que vai usar");
  for (let i = 1; i < 12; i++) { await m.minuto(i); await m.andam(...cs.slice(0, Math.min(i + 1, 10))); }
  assert.deepEqual(m.vivos(...cs), [...Array(10).fill(true), false]);
  assert.equal((await m.ler(cs[10])).motivo, ESPERA.lugar);
  await m.acabar(cs[1]);
  await m.minuto(12);
  assert.deepEqual(m.vivos(cs[1], cs[10]), [false, true]);
  await m.andam(cs[10]);
  await m.fim(...cs);
});

comBanco("with every card of the computer running, the chat and the stage with the owner still have a slot", async (t, banco) => {
  for (const [gb, cabem] of [[8, 1], [16, 4], [32, 10]]) {
    const medida = { ...FOLGA, total: gb * GB }, vagas = criarVagas({ maximo: maximoDeProcessos({}, medida) });
    const m = comDevPreso(t, banco, { vagas, recursos: async () => medida, rodar: { grill: () => new Promise(() => {}) } });
    const cs = []; for (let i = 0; i <= cabem; i++) cs.push(await m.card({}, { spec: planoCom(`src/${i}.mjs`) }));
    for (let i = 0; i <= cabem; i++) { await m.minuto(i); await m.andam(...cs.slice(0, Math.min(i + 1, cabem))); }
    assert.equal(m.vivos(...cs).filter(Boolean).length, cabem, `${gb} GB`);
    assert.equal(vagas.livres(), 2, `${gb} GB`);
    const g = await m.card({ etapa: "grill" });
    await m.minuto(cabem + 1);
    await ate(() => vagas.livres() === 1);
    assert.deepEqual([m.esteira.vivo(g.numero), Boolean(vagas.tentar())], [true, true], `${gb} GB`);
    await m.esteira.cancelar(g.numero);
    for (const c of cs) await m.esteira.cancelar(c.numero);
    await m.esteira.ocioso();
  }
});

comBanco("busy CPU alone does not hold another card from writing code", async (t, banco) => {
  const m = comDevPreso(t, banco, { recursos: async () => ({ ...FOLGA, cpu: 0.95 }) });
  const a = await m.card({}, { spec: planoCom("src/a.mjs") }), b = await m.card({}, { spec: planoCom("src/b.mjs") });
  await m.minuto(0); await m.minuto(1);
  assert.deepEqual(m.vivos(a, b), [true, true]);
  await m.andam(a, b); await m.fim(a, b);
});

comBanco("the cap written by hand counts cards: 2 holds the third; the old saved 3 is no choice", async (t, banco) => {
  for (const [processos, esperado] of [[2, [true, true, false, false]], [3, [true, true, true, true]]]) {
    const m = comDevPreso(t, banco, { freios: { processos } });
    const cs = []; for (const a of "abcd") cs.push(await m.card({}, { spec: planoCom(`src/${a}.mjs`) }));
    for (let i = 0; i < 4; i++) await m.minuto(i);
    assert.deepEqual(m.vivos(...cs), esperado, String(processos));
    for (const c of cs) await m.esteira.cancelar(c.numero);
    await m.esteira.ocioso();
  }
});

comBanco("without slack, one card only: 8 GB VPS, little free memory, no or half a measure, last chat slot or brake at 1", async (t, banco) => {
  for (const [nome, extra, porque = ESPERA.lugar] of [
    ["8 GB", { recursos: async () => ({ livre: 7 * GB, total: 7.6 * GB, nucleos: 4, cpu: 0 }) }],
    ["memória", { recursos: async () => ({ ...FOLGA, livre: 2.9 * GB }) }, ESPERA.folga],
    ["sem os núcleos", { recursos: async () => ({ livre: 20 * GB, total: 32 * GB, cpu: 0.1 }) }],
    ["sem medida", { recursos: async () => { throw new Error("x"); } }],
    ["vaga", { vagas: criarVagas({ maximo: 1 }) }],
    ["freio", { freios: { processos: 1 } }],
  ]) {
    const m = comDevPreso(t, banco, extra);
    const a = await m.card({}, { spec: planoCom("src/a.mjs") }), b = await m.card({}, { spec: planoCom("src/b.mjs") });
    await m.minuto(0); await m.minuto(1); await m.minuto(2);
    assert.deepEqual(m.vivos(a, b), [true, false], nome);
    assert.equal((await m.ler(b)).motivo, porque, nome);
    assert.equal(progressoDoCard({ card: await m.ler(b), eventos: await eventos(banco, b.numero) }).frase, porque);
    await m.acabar(a);
    await m.minuto(3);
    assert.deepEqual(m.vivos(a, b), [false, true], nome);
    assert.equal((await m.ler(b)).motivo, null, nome);
    await m.andam(b);
    await m.fim(b);
  }
});

comBanco("two ready cards together: second says it is coming and leaves when start interval ends, without waiting clock", async (t, banco) => {
  let agora = T0;
  const timers = [], m = comDevPreso(t, banco, { agora: () => agora, temporizador: { definir: (fn, ms) => { const x = { fn, ms }; timers.push(x); return x; }, limpar: () => {} } });
  const a = await m.card({}, { spec: planoCom("src/a.mjs") }), b = await m.card({}, { spec: planoCom("src/b.mjs") });
  m.esteira.naHora(() => true);
  await m.andam(a);
  await ate(async () => (await m.ler(b)).motivo === ESPERA.partida);
  const deles = () => timers.filter((x) => x.ms > 0 && x.ms <= ENTRE_PARTIDAS);
  await ate(() => deles().length > 0);
  await m.minuto(0);
  assert.equal(deles().length, 1, "um despertador só");
  assert.equal(m.esteira.vivo(b.numero), false);
  agora += ENTRE_PARTIDAS;
  deles()[0].fn();
  await m.andam(b);
  assert.equal((await m.ler(b)).motivo, null);
  await m.fim(a, b);
});

comBanco("expired login and limit not replaced by queue reason", async (t, banco) => {
  const m = comDevPreso(t, banco, { freios: { processos: 1 } });
  const a = await m.card({}, { spec: planoCom("src/a.mjs") }), b = await m.card({ motivo: "login da conta x expirado" }, { spec: planoCom("src/b.mjs") });
  await m.minuto(0); await m.minuto(1);
  assert.equal((await m.ler(b)).motivo, "login da conta x expirado");
  await m.fim(a, b);
});

comBanco("two cards same repo same files: second waits with reason, third passes, second returns alone", async (t, banco) => {
  const m = comDevPreso(t, banco);
  const a = await m.card({}, { spec: planoCom("src/tela/a.mjs") }), b = await m.card({}, { spec: planoCom("tela/a.mjs", "src/b.mjs") }), c = await m.card({}, { spec: planoCom("src/c.mjs") });
  await m.minuto(0); await m.minuto(1);
  assert.deepEqual(m.vivos(a, b, c), [true, false, true]);
  assert.deepEqual([(await m.ler(b)).estado, (await m.ler(b)).motivo], ["na-fila", `Esperando o card ${a.numero} terminar: os dois mexem nos mesmos arquivos.`]);
  assert.equal(progressoDoCard({ card: await m.ler(b), eventos: await eventos(banco, b.numero) }).frase, `Esperando o card ${a.numero} terminar: os dois mexem nos mesmos arquivos.`);
  await m.andam(a, c);
  await m.acabar(a);
  await m.minuto(2);
  assert.deepEqual([m.esteira.vivo(b.numero), (await m.ler(b)).motivo], [true, null]);
  await m.andam(b);
  await m.fim(b, c);
});

comBanco("what branch already changed also counts, and same path in other repo does not", async (t, banco) => {
  const mudados = new Map();
  const m = comDevPreso(t, banco, { ciclo: { arquivosMudados: async ({ conversa }) => mudados.get(conversa) ?? null } });
  const a = await m.card(), b = await m.card(), c = await m.card({}, { repo: "acme/y" });
  for (const x of [a, b, c]) mudados.set(x.conversa, ["src/a.mjs"]);
  await m.minuto(0); await m.minuto(1);
  assert.deepEqual(m.vivos(a, b, c), [true, false, true]);
  assert.match((await m.ler(b)).motivo, /^Esperando o card/);
  await m.andam(a, c);
  await m.fim(a, b, c);
});

comBanco("no starvation: nobody jumps ahead of who waits slack, nor touches file the waiting one will", async (t, banco) => {
  let agora = { ...FOLGA, livre: 2 * GB };
  const m = comDevPreso(t, banco, { recursos: async () => agora, freios: { processos: 2 } });
  const a = await m.card({}, { spec: planoCom("src/a.mjs") }), b = await m.card({}, { spec: planoCom("src/b.mjs") }), c = await m.card({}, { spec: planoCom("src/c.mjs") });
  await m.minuto(0); await m.minuto(1);
  assert.deepEqual(m.vivos(a, b, c), [true, false, false]);
  agora = FOLGA;
  await m.minuto(2); await m.minuto(3);
  assert.deepEqual(m.vivos(a, b, c), [true, true, false], "a vez é do b, que chegou antes");
  await m.andam(a, b);
  await m.fim(a, b, c);
  await m.minuto(4); await m.esteira.ocioso();
  assert.equal((await m.ler(c)).estado, "pr-pronta");

  // and waits for d; f touches e and will touch: passing now would make e wait again.
  const n = comDevPreso(t, banco);
  const d = await n.card({}, { spec: planoCom("src/d.mjs") }), e = await n.card({}, { spec: planoCom("src/d.mjs", "src/e.mjs") }), f = await n.card({}, { spec: planoCom("src/e.mjs") });
  await n.minuto(10); await n.minuto(11);
  assert.deepEqual(n.vivos(d, e, f), [true, false, false]);
  assert.match((await n.ler(f)).motivo, new RegExp(`^Esperando o card ${e.numero} `));
  await n.andam(d);
  await n.fim(d, e, f);
});

comBanco("two dispatches at once start one extra card, never two", async (t, banco) => {
  const m = comDevPreso(t, banco, { agora: () => T0 + MIN });
  const cs = []; for (const a of "abc") cs.push(await m.card({}, { spec: planoCom(`src/${a}.mjs`) }));
  await m.minuto(0); await m.andam(cs[0]);
  m.esteira.naHora(() => true); // calls despachar right away: its round runs along with the tick's
  await Promise.all([m.minuto(1), m.minuto(1)]);
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(m.vivos(...cs).filter(Boolean).length, 2);
  m.esteira.naHora(null);
  await m.fim(...cs);
});

comBanco("a review with both sides together is one card for the cap, and holds one more slot: a new card waits for one of the sides", async (t, banco) => {
  const p = portao(), vagas = criarVagas({ maximo: 4 });
  const preso = async (o) => { if (o.card.numero === a.numero) await p.p; return fala(NADA); };
  const m = comDevPreso(t, banco, { etapas: { qa: false }, freios: { processos: 2 }, vagas, rodar: { review: preso, seguranca: preso } });
  const a = await m.card({}, { spec: planoCom("src/a.mjs") });
  await m.minuto(0); await m.andam(a);
  await m.fimDoDev(a);
  await ate(() => m.etapas().filter((e) => e === "review" || e === "seguranca").length === 2);
  const b = await m.card({}, { spec: planoCom("src/b.mjs") });
  await m.minuto(1);
  assert.deepEqual([m.vivos(a, b), (await m.ler(b)).motivo, vagas.livres()], [[true, false], ESPERA.lugar, 2]);
  p.abrir();
  await ate(() => !m.esteira.vivo(a.numero));
  await m.minuto(2);
  assert.equal(m.esteira.vivo(b.numero), true);
  await m.andam(b);
  await m.fim(a, b);
});

comBanco("with another card running, the two sides of a review run together only if the chat and the owner keep their slots", async (t, banco) => {
  for (const [maximo, juntos] of [[4, false], [5, true]]) {
    const p = portao(), vagas = criarVagas({ maximo });
    const preso = async () => { await p.p; return fala(NADA); };
    const m = comDevPreso(t, banco, { etapas: { qa: false }, vagas, rodar: { review: preso, seguranca: preso } });
    const a = await m.card({}, { spec: planoCom("src/a.mjs") }), b = await m.card({}, { spec: planoCom("src/b.mjs") });
    await m.minuto(0); await m.minuto(1); await m.andam(a, b);
    await m.fimDoDev(a);
    const lados = () => m.etapas().filter((e) => e === "review" || e === "seguranca").length;
    await ate(() => lados() >= (juntos ? 2 : 1));
    await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual([lados(), vagas.livres()], [juntos ? 2 : 1, 2], String(maximo));
    p.abrir();
    await m.fim(a, b);
  }
});

comBanco("owner card enters with two in background, and background does not take its turn", async (t, banco) => {
  const m = comDevPreso(t, banco, { freios: { processos: 2 }, rodar: { grill: () => new Promise(() => {}) } });
  const a = await m.card({}, { spec: planoCom("src/a.mjs") }), b = await m.card({}, { spec: planoCom("src/b.mjs") });
  await m.minuto(0); await m.minuto(1);
  await m.andam(a, b);
  const g = await m.card({ etapa: "grill" });
  await m.minuto(2);
  assert.deepEqual(m.vivos(a, b, g), [true, true, true]);
  await m.esteira.cancelar(g.numero);
  await m.fim(a, b);
});
