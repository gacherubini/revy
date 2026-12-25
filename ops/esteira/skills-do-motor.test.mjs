import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EMBUTIDAS, SKILLS_DA_ETAPA } from "./etapas.mjs";
import { procurarSkills, skillExiste, skillsQueFaltam } from "./esteira.mjs";
import { NOME_DO_PLUGIN, PASTA_SKILLS_DO_MOTOR, montarPluginDoMotor, temNoMotor } from "./skills-do-motor.mjs";
import { skillsDoSuperpowers } from "../claude-code/superpowers.mjs";

function pasta(t) {
  const p = mkdtempSync(join(tmpdir(), "skills-motor-"));
  t.after(() => rmSync(p, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  return p;
}
const ETAPAS = Object.keys(SKILLS_DA_ETAPA);

test("engine brings every pipeline skill not built-in nor superpowers, with name equal to folder", () => {
  const superpowers = skillsDoSuperpowers();
  for (const etapa of ETAPAS) {
    for (const n of SKILLS_DA_ETAPA[etapa]) {
      if (EMBUTIDAS.includes(n) || superpowers.includes(n)) continue;
      assert.ok(temNoMotor(n), `${etapa}: ${n}`);
      assert.match(readFileSync(join(PASTA_SKILLS_DO_MOTOR, "skills", n, "SKILL.md"), "utf8"), new RegExp(`^name: ${n}$`, "m"), n);
    }
  }
  assert.ok(existsSync(join(PASTA_SKILLS_DO_MOTOR, "ORIGEM.md")));
});

test("third-party skill carries license", () => {
  for (const n of readdirSync(join(PASTA_SKILLS_DO_MOTOR, "skills"))) {
    if (n === "research-skills-matt") continue;
    const dir = join(PASTA_SKILLS_DO_MOTOR, "skills", n);
    assert.ok(existsSync(join(dir, "LICENSE")) || existsSync(join(dir, "LICENSE.txt")), n);
  }
});

test("new install (no account, kit or plugin): nothing missing, what is not superpowers comes from engine", (t) => {
  const home = pasta(t);
  for (const etapa of ETAPAS) {
    const { faltam, doMotor } = procurarSkills(etapa, { conta: "pessoal", home });
    assert.deepEqual(faltam, [], etapa);
    assert.ok(doMotor.every((n) => temNoMotor(n)), etapa);
    assert.deepEqual(skillsQueFaltam(etapa, { conta: "pessoal", home }), [], etapa);
  }
  assert.deepEqual(procurarSkills("grill", { conta: "pessoal", home }).doMotor, ["grilling", "research-skills-matt", "domain-modeling"]);
  assert.equal(skillExiste("grilling", { home }), true);
  assert.equal(skillExiste("grilling", { home, motor: null }), false, "motor: null olha só os lugares da pessoa");
});

test("account skill beats engine one: does not come from engine", (t) => {
  const home = pasta(t);
  mkdirSync(join(home, ".claude", "skills", "grilling"), { recursive: true });
  writeFileSync(join(home, ".claude", "skills", "grilling", "SKILL.md"), "# grilling\n");
  assert.deepEqual(procurarSkills("grill", { conta: "pessoal", home }).doMotor, ["research-skills-matt", "domain-modeling"]);
});

test("engine without skill (wrong folder): missing, as before", (t) => {
  const home = pasta(t);
  const { faltam, doMotor } = procurarSkills("grill", { conta: "pessoal", home, motor: join(home, "nada") });
  assert.deepEqual(faltam, ["grilling", "research-skills-matt", "domain-modeling"]);
  assert.deepEqual(doMotor, []);
});

test("montarPluginDoMotor: plugin with requested only; empty list deletes and returns null", (t) => {
  const destino = join(pasta(t), "skills-do-motor");
  assert.equal(montarPluginDoMotor(["grilling", "ponytail"], destino), destino);
  assert.equal(JSON.parse(readFileSync(join(destino, ".claude-plugin", "plugin.json"), "utf8")).name, NOME_DO_PLUGIN);
  assert.deepEqual(readdirSync(join(destino, "skills")).sort(), ["grilling", "ponytail"]);
  assert.ok(existsSync(join(destino, "skills", "grilling", "LICENSE")));
  // Redone on next stage: the one out of list vanishes.
  montarPluginDoMotor(["to-spec"], destino);
  assert.deepEqual(readdirSync(join(destino, "skills")), ["to-spec"]);
  assert.equal(montarPluginDoMotor([], destino), null);
  assert.equal(existsSync(destino), false);
});
