// The demo story (templates/demo): demo.json with people, agents, projects, memory, routines, proposals,
// conversations and the day's usage; skills/ with each skill's folder; arquivos/ with the .md files that go over the workspace
// template. Changing the script is changing the text there. That of an English installation is templates/demo-en: the same people and the same
// structure, in a United States office (translated Brazilian tax would say nothing to anyone).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { raizDoMotor } from "../common/roots.mjs";

export const pastaDaDemo = (idioma) => join(raizDoMotor(), "templates", idioma === "en" ? "demo-en" : "demo");

// `arquivos`: { name: text }. `textos`: everything going to the screen, for the real-name guard to check.
export function lerConteudo(pasta = pastaDaDemo()) {
  const bruto = readFileSync(join(pasta, "demo.json"), "utf8");
  const base = join(pasta, "files");
  const arquivos = Object.fromEntries(readdirSync(base).sort().map((nome) => [nome, readFileSync(join(base, nome), "utf8")]));
  const demo = JSON.parse(bruto);
  const daSkill = (nome, arquivo) => readFileSync(join(pasta, "skills", nome, arquivo), "utf8");
  const skills = demo.skills.map((s) => ({ ...s, conteudo: daSkill(s.nome, "SKILL.md"), casos: JSON.parse(daSkill(s.nome, "casos.json")) }));
  return { ...demo, skills, arquivos, textos: [bruto, ...Object.values(arquivos), ...skills.flatMap((s) => [s.conteudo, JSON.stringify(s.casos)])] };
}
