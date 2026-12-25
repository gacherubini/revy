import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registrarTempo, resumirTempos, tempoDoTurno } from "./timings.mjs";

test("rise goes from send to first turn sign", () => {
  const t = tempoDoTurno({ saiu: 1000, voltou: 9000, eventos: [{ tipo: "inicio", t: 3500 }] });
  assert.deepEqual([t.subidaMs, t.turnoMs], [2500, 8000]);
  assert.equal(tempoDoTurno({ saiu: 1000, voltou: 9000, eventos: [] }).subidaMs, null);
});

test("counts calls and searches of turn steps", () => {
  const t = tempoDoTurno({ saiu: 0, voltou: 10, eventos: [{ tipo: "passo", fase: "fim", tool: "tool_search", t: 1, ok: true }, { tipo: "passo", fase: "fim", tool: "GMAIL_FETCH_EMAILS", t: 2, ok: true }] });
  assert.deepEqual([t.chamadas, t.procuras], [2, 1]);
});

test("written line has only numbers and date", () => {
  const raiz = mkdtempSync(join(tmpdir(), "tempos-"));
  registrarTempo(raiz, { subidaMs: 1, turnoMs: 2, chamadas: 3, procuras: 0, pessoa: "ana", texto: "segredo" }, { agora: Date.parse("2026-12-11T12:00:00Z") });
  const linha = JSON.parse(readFileSync(join(raiz, "estado", "tempos-2026-12.log"), "utf8"));
  assert.deepEqual(Object.keys(linha), ["quando", "subidaMs", "turnoMs", "chamadas", "procuras"]);
  assert.doesNotMatch(JSON.stringify(linha), /ana|segredo/);
});

test("summary: median, p90 and count", () => {
  const r = resumirTempos([1, 2, 3, 4, 10].map((n) => ({ subidaMs: n * 100, turnoMs: n * 1000, chamadas: n, procuras: 0 })));
  assert.equal(r.turnos, 5);
  assert.deepEqual(r.turnoMs, { mediana: 3000, p90: 10000 });
});
