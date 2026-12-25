// Skills the engine brings to every client (<motor>/Skills/). The sem-vanusa and sem-gustavo guards only look at ops/ and site/.
import { test } from "node:test";
import assert from "node:assert/strict";
import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { raizDoMotor } from "../comum/raizes.mjs";
import { SKILLS_DO_MOTOR, SO_DO_WORKSPACE } from "./skills-do-motor.mjs";
import { problemasDaSkill } from "./skills.mjs";

const PASTA = join(raizDoMotor(), "Skills");
const PROIBIDO = /vanusa|gustavo|timesheet|\bVOID\b|pasta da empresa|revyagent|plaud|\bobras?\b|escrit[oó]rio|valor-hora|sal[aá]rio/i;
// Skills only existing in some workspace: engine one cannot tell to open them.
const SO_EM_WORKSPACE = /`(github-write|resumo-repos|ensino|fechamento-mes|quem-nao-apontou|financeiro|rotina-trabalho)`/;

test("Skills/ do motor tem exatamente as pastas de SKILLS_DO_MOTOR, sem link nem arquivo solto", () => {
  const itens = readdirSync(PASTA).sort();
  assert.deepEqual(itens, Object.keys(SKILLS_DO_MOTOR).sort());
  for (const n of itens) assert.ok(lstatSync(join(PASTA, n)).isDirectory() && !lstatSync(join(PASTA, n)).isSymbolicLink(), n);
});

for (const nome of Object.keys(SKILLS_DO_MOTOR)) {
  // Extra file only with name here, and same text rules.
  const extras = { "gerar-arquivo": ["apresentacao.md"] }[nome] ?? [];
  test(`${nome}: contrato, só SKILL.md e casos.json, LF, sem nome de cliente`, () => {
    const arquivos = readdirSync(join(PASTA, nome)).sort();
    assert.deepEqual(arquivos, ["SKILL.md", "casos.json", ...extras].sort());
    for (const a of SO_DO_WORKSPACE) assert.ok(!arquivos.includes(a));
    const texto = readFileSync(join(PASTA, nome, "SKILL.md"), "utf8");
    const casos = readFileSync(join(PASTA, nome, "casos.json"), "utf8");
    const r = problemasDaSkill({ nome, conteudo: texto, casos: JSON.parse(casos) });
    assert.deepEqual(r.erros, []);
    for (const [arq, t] of [["SKILL.md", texto], ["casos.json", casos], ...extras.map((a) => [a, readFileSync(join(PASTA, nome, a), "utf8")])]) {
      assert.ok(!t.includes("\r"), `${nome}/${arq} com CRLF`);
      t.split("\n").forEach((l, i) => assert.ok(!PROIBIDO.test(l), `${nome}/${arq}:${i + 1}: ${l}`));
    }
    assert.ok(!SO_EM_WORKSPACE.test(texto), `${nome} cita skill que só existe num workspace`);
    assert.ok(!/`(promover|entrevista)`/.test(texto) || nome === "entrevista" || nome === "promover", `${nome} cita skill que pode estar desligada`);
  });
}

test("entrevista: convite por lembrete de uma vez para a pessoa, sem tool whatsapp", () => {
  const t = readFileSync(join(PASTA, "entrevista", "SKILL.md"), "utf8");
  const tools = /^tools:\s*(.+)$/m.exec(t)[1].split(",").map((s) => s.trim());
  assert.deepEqual(tools.sort(), ["area-privada", "brain"]);
  assert.match(t, /brain__propor_cron/);
  assert.match(t, /enviaPara/);
  assert.match(t, /Lembrete:/);
  assert.match(t, /brain__propor_skill/);
});
