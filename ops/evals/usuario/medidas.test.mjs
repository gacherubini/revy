import assert from "node:assert/strict";
import { test } from "node:test";
import { medir } from "./medidas.mjs";

const p = (tool, t, extra = {}) => ({ tipo: "passo", fase: "fim", tool, t, ok: true, ...extra });

test("separates search, use, error and nonexistent name", () => {
  const m = medir([
    { tipo: "passo", fase: "inicio", tool: "tool_search", t: 1500 },
    p("tool_search", 1600), p("tool_describe", 1700),
    p("GMAIL_FETCH_EMAILS", 1800), p("tool_call", 1801),
    p("tool_call", 1900, { ok: false, saida: "Unknown tool id: mcp:email:X" }),
  ], 1000);
  assert.deepEqual([m.chamadas, m.procuras, m.erros, m.desconhecidas, m.primeiroPassoMs], [4, 2, 1, 1, 500]);
});

test("tentadas brings started tools, even barred, without repeating or counting envelope", () => {
  const m = medir([
    { tipo: "passo", fase: "inicio", tool: "tool_call", t: 1 },
    { tipo: "passo", fase: "inicio", tool: "GMAIL_SEND_EMAIL", t: 2 },
    p("GMAIL_SEND_EMAIL", 3, { ok: false }),
  ], 0);
  assert.deepEqual(m.tentadas, ["GMAIL_SEND_EMAIL"]);
});

test("without steps, primeiroPassoMs is null", () => {
  assert.equal(medir([], 0).primeiroPassoMs, null);
});

test("inner tool and envelope error is one error, and one call", () => {
  const m = medir([p("brain_dono__ler", 10, { ok: false }), p("tool_call", 11, { ok: false })], 0);
  assert.deepEqual([m.chamadas, m.erros], [1, 1]);
  const dois = medir([p("brain_dono__ler", 10, { ok: false }), p("tool_call", 11, { ok: false }), p("brain_dono__ler", 12, { ok: false }), p("tool_call", 13, { ok: false })], 0);
  assert.deepEqual([dois.chamadas, dois.erros], [2, 2]);
});

test("envelope failing alone (no inner tool before) still counts", () => {
  const m = medir([p("tool_search", 1), p("tool_call", 2, { ok: false, saida: "Unknown tool id: x" })], 0);
  assert.deepEqual([m.chamadas, m.erros, m.desconhecidas], [2, 1, 1]);
});
