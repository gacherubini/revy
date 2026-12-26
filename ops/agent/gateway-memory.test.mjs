import { test } from "node:test";
import assert from "node:assert/strict";
import { memoriaDaMaquina, semiEspaco } from "./gateway-memory.mjs";

const GB = 1024 ** 3;

test("the size follows the computer, from 4 MB up to Node's own", () => {
  const de = (gb) => semiEspaco({ env: {}, memoria: gb * GB });
  assert.deepEqual([2, 3.8, 7.6, 15.6, 31, 63].map(de), [4, 4, 4, 8, 16, 32]);
  assert.equal(de(126), null);
  assert.equal(de(512), null);
});

test("the variable beats the computer; 0 leaves Node's; something else warns and is ignored", (t) => {
  const com = (v) => semiEspaco({ env: { BRAIN_GATEWAY_SEMI_ESPACO_MB: v }, memoria: 8 * GB });
  assert.equal(com("16"), 16);
  assert.equal(com("0"), null);
  assert.equal(com(""), 4);
  const aviso = t.mock.method(console, "error", () => {});
  assert.equal(com("16MB"), 4);
  assert.equal(aviso.mock.callCount(), 1);
});

test("a container's memory limit counts as the computer", () => {
  assert.equal(memoriaDaMaquina({ total: 64 * GB, limite: 4 * GB }), 4 * GB);
  assert.equal(memoriaDaMaquina({ total: 64 * GB, limite: 0 }), 64 * GB);
  assert.equal(memoriaDaMaquina({ total: 64 * GB, limite: 2 ** 63 }), 64 * GB);
});
