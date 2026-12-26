// Which agents use each skill (Settings screen). config/skills-agentes.json: { "<skill>": ["agent-id", ...] }.
// A skill outside the file applies to all, and that is how a new agent is born with it; a restricted skill applies only to those on
// the list (empty: nobody). The cut applies on both engines: on the gateway through the plugin (removes the SKILLS.md line from the prompt and
// bars reading) and in Claude Code through the `deny` rules and a note in the prompt. No import with side effects: the plugin loads it.
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { gravarAtomico, ehObjeto } from "../common/util.mjs";

export const ARQUIVO_QUEM_USA = "config/skills-agentes.json";
const SLUG = /^[a-z][a-z0-9-]{0,63}$/;

// A broken file throws: whoever bars treats it as "don't know" and does not release.
export function lerQuemUsa(raiz) {
  const arquivo = join(raiz, ARQUIVO_QUEM_USA);
  if (!existsSync(arquivo)) return {};
  const dados = JSON.parse(readFileSync(arquivo, "utf8"));
  if (!ehObjeto(dados)) throw new Error(`${ARQUIVO_QUEM_USA} deve ser um objeto.`);
  return Object.fromEntries(Object.entries(dados).filter(([s, v]) => SLUG.test(s) && Array.isArray(v)).map(([s, v]) => [s, v.filter((x) => typeof x === "string")]));
}

// null `agentes` goes back to applying to all (removes the entry). Returns the relative path, for the commit.
export function definirQuemUsa(raiz, skill, agentes) {
  if (typeof skill !== "string" || !SLUG.test(skill)) throw Object.assign(new Error("Skill inválida."), { status: 400 });
  const todos = lerQuemUsa(raiz);
  if (agentes === null) delete todos[skill]; else todos[skill] = [...new Set(agentes)].sort();
  const arquivo = join(raiz, ARQUIVO_QUEM_USA);
  mkdirSync(dirname(arquivo), { recursive: true });
  gravarAtomico(arquivo, `${JSON.stringify(todos, null, 2)}\n`);
  return ARQUIVO_QUEM_USA;
}

export function skillsForaDoAgente(raiz, agente) {
  return Object.entries(lerQuemUsa(raiz)).filter(([, ids]) => !ids.includes(agente)).map(([s]) => s);
}

// Removes from the SKILLS.md table the lines of skills that are not this agent's.
export function semAsSkills(texto, fora) {
  if (!fora.length) return texto;
  const nomes = new Set(fora);
  return String(texto).split("\n").filter((l) => !nomes.has(/^\|\s*`([a-z][a-z0-9-]*)`\s*\|/.exec(l)?.[1])).join("\n");
}

// The skill whose folder the path touches ("Skills/x/SKILL.md", absolute or looping through ".."). Without one, null.
export function skillDoCaminho(caminho) {
  const limpo = posix.normalize(String(caminho ?? "").replace(/\\/g, "/"));
  return /(?:^|\/)skills\/([^/]+)/i.exec(limpo)?.[1]?.toLowerCase() ?? null;
}

const LEITORES = /^(?:read|brain_[a-z0-9-]+__(?:ler|ler_documento|rodar))$/;
// The plugin hook before each tool: reading or running a skill that is not the agent's comes back barred, with the reason.
export function barrarSkill(raiz, agente, toolName, params = {}) {
  if (!LEITORES.test(String(toolName ?? ""))) return undefined;
  const skill = String(toolName).endsWith("__rodar") ? String(params.skill ?? "").toLowerCase() : skillDoCaminho(params.caminho ?? params.path ?? params.file_path);
  if (!skill) return undefined;
  if (!skillsForaDoAgente(raiz, agente).includes(skill)) return undefined;
  return { block: true, blockReason: `A skill ${skill} não é deste agente. O dono escolhe quem a usa em Ajustes, Skills.` };
}
