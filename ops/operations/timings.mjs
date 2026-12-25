#!/usr/bin/env node
// How long each dashboard turn takes: only numbers, never person, question, answer or conversation id.
//   node ops/operations/timings.mjs [--mes YYYY-MM]     median and p90 of each measure
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { medir } from "../evals/user/metrics.mjs";
import { raizDoWorkspace } from "../common/roots.mjs";

const CAMPOS = ["subidaMs", "turnoMs", "chamadas", "procuras"];
const mesDe = (agora) => new Date(agora).toISOString().slice(0, 7);
const arquivoDe = (raiz, mes) => join(raiz, "estado", `tempos-${mes}.log`);

// `saiu`/`voltou`: when the dashboard sent and received. `subidaMs` goes from sending to the `inicio` step; without it, null.
export function tempoDoTurno({ saiu, voltou, eventos }) {
  const inicio = eventos.find((e) => e?.tipo === "inicio");
  const m = medir(eventos, saiu);
  return { subidaMs: Number.isFinite(inicio?.t) ? inicio.t - saiu : null, turnoMs: voltou - saiu, chamadas: m.chamadas, procuras: m.procuras };
}

export function registrarTempo(raiz, tempo, { agora = Date.now() } = {}) {
  const linha = { quando: new Date(agora).toISOString() };
  for (const c of CAMPOS) linha[c] = Number.isFinite(tempo?.[c]) ? tempo[c] : null;
  const arquivo = arquivoDe(raiz, mesDe(agora));
  mkdirSync(dirname(arquivo), { recursive: true });
  appendFileSync(arquivo, JSON.stringify(linha) + "\n");
}

const percentil = (v, p) => (v.length ? v[Math.min(v.length - 1, Math.ceil((p / 100) * v.length) - 1)] : null);
export function resumirTempos(linhas) {
  const r = { turnos: linhas.length };
  for (const c of CAMPOS) {
    const v = linhas.map((l) => l[c]).filter(Number.isFinite).sort((a, b) => a - b);
    r[c] = { mediana: percentil(v, 50), p90: percentil(v, 90) };
  }
  return r;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const i = process.argv.indexOf("--mes");
  const mes = i > 0 ? process.argv[i + 1] : mesDe(Date.now());
  let linhas = [];
  try { linhas = readFileSync(arquivoDe(raizDoWorkspace(), mes), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)); } catch { /* month without records */ }
  const r = resumirTempos(linhas);
  console.log(`${mes}: ${r.turnos} turno(s)`);
  for (const c of CAMPOS) console.log(`${c.padEnd(10)} mediana ${r[c].mediana ?? "-"}  p90 ${r[c].p90 ?? "-"}`);
}
