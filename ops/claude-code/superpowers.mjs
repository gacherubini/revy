// Superpowers (github.com/obra/superpowers, MIT): the programming skills plugin, copied into vendor/superpowers at a
// fixed version (vendor/superpowers/ORIGEM.md). The dashboard's Claude Code loads the plugin in every conversation (--plugin-dir)
// and OpenClaw reads the same folders as skills of the owner's agent (ops/agente/config.mjs).
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const PASTA_SUPERPOWERS = fileURLToPath(new URL("../../vendor/superpowers", import.meta.url));
export const pastaDasSkills = (pasta = PASTA_SUPERPOWERS) => join(pasta, "skills");

// Skill names (the SKILL.md `name` equals the folder name in all of them). Without the folder, none.
export function skillsDoSuperpowers(pasta = PASTA_SUPERPOWERS) {
  const skills = pastaDasSkills(pasta);
  if (!existsSync(skills)) return [];
  return readdirSync(skills, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(skills, d.name, "SKILL.md")))
    .map((d) => d.name)
    .sort();
}

// In OpenClaw the owner's agent is the general assistant (Telegram): these two require a skill before ANY reply and
// brainstorming before any plan, "in software or out of it". There they are left out; the others only fire with code.
export const FORA_DO_OPENCLAW = Object.freeze(["using-superpowers", "brainstorming"]);
export const skillsDoOpenClaw = (pasta = PASTA_SUPERPOWERS) => skillsDoSuperpowers(pasta).filter((n) => !FORA_DO_OPENCLAW.includes(n));
