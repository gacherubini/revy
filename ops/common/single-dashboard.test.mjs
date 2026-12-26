import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { quandoForOPainel } from "./single-dashboard.mjs";
import { semBanco } from "../tests/database-fixture.mjs";

const env = { BRAIN_DB_URL: "postgres://x" };
const calado = () => {};
// A fake database: the lock is the first asking client's and releases on end().
function bancoFalso() {
  const b = { dono: null, fora: false, clientes: [] };
  b.cliente = () => {
    const c = Object.assign(new EventEmitter(), {
      connect: async () => { if (b.fora) throw new Error("ECONNREFUSED"); },
      query: async () => { if (!b.dono) b.dono = c; return { rows: [{ minha: b.dono === c }] }; },
      end: async () => { if (b.dono === c) b.dono = null; },
    });
    b.clientes.push(c);
    return c;
  };
  return b;
}
const ate = async (cond) => { for (let i = 0; i < 200 && !cond(); i++) await new Promise((ok) => setTimeout(ok, 5)); assert.ok(cond()); };

test("without database configured background starts at once", () => {
  let n = 0;
  quandoForOPainel(() => n++, { env: {} });
  assert.equal(n, 1);
});

test("second dashboard copy on same database does not start background; when first leaves, other takes over", async () => {
  const b = bancoFalso(), comecou = [];
  const soltarA = quandoForOPainel(() => comecou.push("a"), { env, cliente: b.cliente, intervalo: 5, avisar: calado });
  await ate(() => comecou.length === 1);
  const avisos = [];
  const soltarB = quandoForOPainel(() => comecou.push("b"), { env, cliente: b.cliente, intervalo: 5, avisar: (m) => avisos.push(m) });
  await new Promise((ok) => setTimeout(ok, 40));
  assert.deepEqual(comecou, ["a"]);
  assert.equal(avisos.length, 1, "avisa uma vez só");
  soltarA();
  await ate(() => comecou.length === 2);
  assert.deepEqual(comecou, ["a", "b"]);
  soltarB();
});

test("database down at startup: waits and starts when it returns", async () => {
  const b = bancoFalso(); b.fora = true;
  let n = 0;
  const soltar = quandoForOPainel(() => n++, { env, cliente: b.cliente, intervalo: 5, avisar: calado });
  await new Promise((ok) => setTimeout(ok, 30));
  assert.equal(n, 0);
  b.fora = false;
  await ate(() => n === 1);
  soltar();
});

test("connection dropping later: takes lock again and does not start background twice", async () => {
  const b = bancoFalso();
  let n = 0;
  const soltar = quandoForOPainel(() => n++, { env, cliente: b.cliente, intervalo: 5, avisar: calado });
  await ate(() => n === 1);
  b.clientes[0].emit("error", new Error("terminating connection"));
  await ate(() => b.dono && b.dono !== b.clientes[0]);
  assert.equal(n, 1);
  soltar();
});

test("on real Postgres: lock is one per database and returns when owner releases", { skip: semBanco }, async () => {
  const real = { BRAIN_DB_URL: process.env.BRAIN_DB_URL_TESTE, BRAIN_DB_ESQUEMA: `t_painel_${process.pid}` }, comecou = [];
  const soltarA = quandoForOPainel(() => comecou.push("a"), { env: real, intervalo: 30, avisar: calado });
  await ate(() => comecou.length === 1);
  const soltarB = quandoForOPainel(() => comecou.push("b"), { env: real, intervalo: 30, avisar: calado });
  await new Promise((ok) => setTimeout(ok, 150));
  assert.deepEqual(comecou, ["a"]);
  soltarA();
  await ate(() => comecou.length === 2);
  soltarB();
});
