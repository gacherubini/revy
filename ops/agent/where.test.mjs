import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { RECUSA_PERFIL_PADRAO, ondeRodar } from "./where.mjs";
import { scriptDoMotor } from "../common/roots.mjs";

const pastaTemp = (t, prefixo) => {
  const dir = mkdtempSync(join(tmpdir(), prefixo));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
  return dir;
};
const workspace = (t, cliente) => {
  const ws = pastaTemp(t, "ws-");
  if (cliente) { mkdirSync(join(ws, "config")); writeFileSync(join(ws, "config", "cliente.json"), JSON.stringify(cliente)); }
  return ws;
};
const motor = (t, instalacao) => {
  const m = pastaTemp(t, "motor-");
  if (instalacao) { mkdirSync(join(m, "estado")); writeFileSync(join(m, "estado", "instalacao.json"), JSON.stringify(instalacao)); }
  return m;
};

test("outside local mode: BRAIN_PERFIL wins; without it, cliente.json profile", (t) => {
  const ws = workspace(t, { perfil: "revy" });
  const m = motor(t);
  assert.equal(ondeRodar({ env: { BRAIN_WORKSPACE: ws, BRAIN_PERFIL: "x" }, motor: m }).perfil, "x");
  assert.deepEqual(ondeRodar({ env: { BRAIN_WORKSPACE: ws }, motor: m }), { workspace: ws, perfil: "revy", local: false });
});

test("local: BRAIN_PERFIL alone, which may be another shell brain's, does not count; cliente.json's counts", (t) => {
  const ws = workspace(t, { local: true, perfil: "revy" });
  assert.deepEqual(ondeRodar({ env: { BRAIN_WORKSPACE: ws, BRAIN_PERFIL: "outro" }, motor: motor(t) }), { workspace: ws, perfil: "revy", local: true });
});

test("local: BRAIN_PERFIL with BRAIN_CONFIG is caller disposable profile (skills gate, evals) and counts", (t) => {
  const ws = workspace(t, { local: true, perfil: "revy" });
  const env = { BRAIN_WORKSPACE: ws, BRAIN_PERFIL: "skills-dono-1a2b", BRAIN_CONFIG: "privado/evals/skills-skills-dono-1a2b.json5" };
  assert.deepEqual(ondeRodar({ env, motor: motor(t) }), { workspace: ws, perfil: "skills-dono-1a2b", local: true });
  // Without BRAIN_PERFIL, the ready config would go to the cliente.json profile, as always.
  assert.equal(ondeRodar({ env: { ...env, BRAIN_PERFIL: "" }, motor: motor(t) }).perfil, "revy");
});

test("workspace comes from instalacao.json when BRAIN_WORKSPACE missing (R1)", (t) => {
  const ws = workspace(t, { local: true, perfil: "revy" });
  const m = motor(t, { workspace: ws, dono: "ana" });
  assert.deepEqual(ondeRodar({ env: {}, motor: m }), { workspace: ws, perfil: "revy", local: true });
});

test("local without profile: refuses default profile", (t) => {
  const wsLocalSemPerfil = workspace(t, { local: true });
  const motorVazio = motor(t);
  assert.throws(() => ondeRodar({ env: { BRAIN_WORKSPACE: wsLocalSemPerfil }, motor: motorVazio }), { message: RECUSA_PERFIL_PADRAO });
  // The shell's does not serve in its place.
  assert.throws(() => ondeRodar({ env: { BRAIN_WORKSPACE: wsLocalSemPerfil, BRAIN_PERFIL: "x" }, motor: motorVazio }), { message: RECUSA_PERFIL_PADRAO });
});

test("with instalacao.json and no profile: refuses even without local (R1)", (t) => {
  const ws = workspace(t);
  const m = motor(t, { workspace: ws, dono: "ana" });
  assert.throws(() => ondeRodar({ env: {}, motor: m }), { message: RECUSA_PERFIL_PADRAO });
  // The installation counts even when the workspace comes from the variable.
  assert.throws(() => ondeRodar({ env: { BRAIN_WORKSPACE: ws }, motor: m }), { message: RECUSA_PERFIL_PADRAO });
});

test("usual engine (no install, no local): empty profile counts, as today", (t) => {
  const m = motor(t);
  assert.deepEqual(ondeRodar({ env: {}, motor: m }), { workspace: m, perfil: "", local: false });
  const ws = workspace(t, { nome: "Escritório" });
  assert.deepEqual(ondeRodar({ env: { BRAIN_WORKSPACE: ws }, motor: m }), { workspace: ws, perfil: "", local: false });
});

test("CLI prints three lines with forward slash; refusal exits 3", (t) => {
  const cli = scriptDoMotor("ops/agent/where.mjs");
  const semRaizes = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("BRAIN_")));
  const ws = workspace(t, { local: true, perfil: "revy" });
  const r = spawnSync(process.execPath, [cli], { env: { ...semRaizes, BRAIN_WORKSPACE: ws }, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, `${ws.replaceAll("\\", "/")}\nrevy\n1\n`);

  const recusa = spawnSync(process.execPath, [cli], { env: { ...semRaizes, BRAIN_WORKSPACE: workspace(t, { local: true }) }, encoding: "utf8" });
  assert.equal(recusa.status, 3);
  assert.equal(recusa.stdout, "");
  assert.equal(recusa.stderr.trim(), RECUSA_PERFIL_PADRAO);
});
