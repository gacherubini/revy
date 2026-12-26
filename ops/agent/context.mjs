// What OpenClaw does not inject by itself. It only puts in the prompt the files with a recognized
// name (AGENTS, SOUL, IDENTITY, USER, MEMORY); RULES, WORKSPACE and SKILLS
// were left out, and the model rarely opened them (measured on 21 Oct 2026: without the skills
// table, the cases failed with "opened no skill"). TOOLS.md too: in 2026.9.9
// it is legacy (the doctor wants to move it to "## Tools" in AGENTS.md) and no longer goes in.
// Without it the model did not see the exact ids of the MCP tools and looked each one up with
// tool_search before calling (systemPromptReport of 25 Oct 2026).
// The brain-tetos plugin adds this text to the system prompt on every turn,
// reading the copies in the agent's folder (privado/<pessoa>).
import { semAsSkills } from "../skills/who-uses.mjs";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { cidadeDoFuso, fuso } from "../common/timezone.mjs";

export const ARQUIVOS_DO_CONTEXTO = ["RULES.md", "WORKSPACE.md", "TOOLS.md", "SKILLS.md"];
const MAX_POR_ARQUIVO = 8000;

// OpenClaw's Temporal Context only carries "Current date: YYYY-MM-DD"; without the weekday the model
// guessed "Saturday" on a Monday (9 Nov 2026). The day changes once a day, which only then rebuilds the prompt cache.
// `agora` is a Date or an instant in ms.
export function linhaDeData(agora = new Date()) {
  return new Intl.DateTimeFormat("pt-BR", { timeZone: fuso(), weekday: "long", day: "numeric", month: "long", year: "numeric" })
    .format(agora).replace(/^(\S+), (\d+) de/, "$1, $2 de");
}

export function contextoExtra(pasta, { maxPorArquivo = MAX_POR_ARQUIVO, agora = new Date(), semSkills = [] } = {}) {
  if (!pasta) return "";
  const partes = [];
  for (const nome of ARQUIVOS_DO_CONTEXTO) {
    const arq = join(pasta, nome);
    if (!existsSync(arq)) continue;
    let texto = readFileSync(arq, "utf8").trim();
    // Lines of the skills the owner did not give this agent (ops/skills/who-uses.mjs) do not go into the prompt.
    if (nome === "SKILLS.md") texto = semAsSkills(texto, semSkills);
    if (texto.length > maxPorArquivo) texto = `${texto.slice(0, maxPorArquivo)}\n(cortado: leia ${nome} inteiro)`;
    partes.push(`## ${nome}\n${texto}`);
  }
  if (!partes.length) return "";
  return [
    `Hoje é ${linhaDeData(agora)} (horário de ${cidadeDoFuso()}). Dia da semana e data relativa ("amanhã", "essa semana") saem daqui, nunca de cálculo meu.`,
    "Estes arquivos que o AGENTS.md manda ler já estão carregados abaixo.",
    "A cada pedido, confiro a tabela do SKILLS.md: quando o pedido casa com uma skill, abro Skills/<nome>/SKILL.md com brain__ler e sigo os passos dela antes de responder.",
    "Para dizer o que sei fazer ou listar as skills, a tabela do SKILLS.md já basta: não abro SKILL.md nenhum. Abro só o da skill que vou usar agora, uma de cada vez.",
    "",
    ...partes,
  ].join("\n\n");
}

// The profile's allow/deny, read from <estado>/openclaw.json (agents.entries[entrada].tools), cached by modification
// date: the plugin asks on every turn. Without a file or entry: empty lists, the turn goes on.
const lidos = new Map();
function configDoOpenclaw(estado) {
  const arquivo = join(estado, "openclaw.json");
  const m = statSync(arquivo).mtimeMs;
  let c = lidos.get(arquivo);
  if (c?.m !== m) { c = { m, v: JSON.parse(readFileSync(arquivo, "utf8")) }; lidos.set(arquivo, c); }
  return c.v;
}
export function permissoesDoPerfil(estado, entrada) {
  try {
    const t = configDoOpenclaw(estado)?.agents?.entries?.[entrada]?.tools;
    return { allow: Array.isArray(t?.allow) ? t.allow : [], deny: Array.isArray(t?.deny) ? t.deny : [] };
  } catch { return { allow: [], deny: [] }; }
}

// The config's MCP servers, in declared order: the name OpenClaw gives each one comes from it (openclaw-names.mjs).
export function servidoresDoOpenclaw(estado) {
  try {
    const s = configDoOpenclaw(estado)?.mcp?.servers;
    return s && typeof s === "object" && !Array.isArray(s) ? Object.keys(s) : [];
  } catch { return []; }
}

// Integration that went down (ops/connections/outages.mjs) and that this profile uses: a sentence at the end of the prompt.
// "Uses" = some allow tool starts with the server name (composio, composio_ana, linear...).
export function avisoDeQueda(fora, allow) {
  const usa = (q) => allow.some((a) => new RegExp(`^${q.nome}(_[a-z0-9-]+)?__`, "i").test(a));
  const apps = [...new Set(fora.filter(usa).flatMap((q) => q.apps))];
  return apps.length ? `Fora do ar agora: ${apps.join(", ")}. Se o pedido depender disso, tento uma vez; se falhar, digo em uma frase a quem pediu que não consegui acessar a integração.` : "";
}
