// Pipeline skills shipped with the engine (vendor/pipeline; origin and licenses in its ORIGIN.md). A new installation, without a
// plugin or skill in the account folder, runs the pipeline with them. Only those the person does not have get in: the stage receives a plugin
// built on the spot with these, and the account skill (or one of its plugin) still wins first, without a repeated name.
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const PASTA_SKILLS_DO_MOTOR = fileURLToPath(new URL("../../vendor/pipeline", import.meta.url));
export const NOME_DO_PLUGIN = "skills-da-esteira";

export const temNoMotor = (nome, motor = PASTA_SKILLS_DO_MOTOR) => Boolean(motor) && existsSync(join(motor, "skills", nome, "SKILL.md"));

// The Claude Code plugin with only `nomes`, copied from the engine to `destino` (remade every stage). Without names: deletes and returns null.
export function montarPluginDoMotor(nomes, destino, motor = PASTA_SKILLS_DO_MOTOR) {
  rmSync(destino, { recursive: true, force: true });
  if (!nomes?.length) return null;
  mkdirSync(join(destino, ".claude-plugin"), { recursive: true });
  writeFileSync(join(destino, ".claude-plugin", "plugin.json"), JSON.stringify({ name: NOME_DO_PLUGIN, description: "Skills da esteira que vêm com o motor.", version: "1.0.0" }, null, 2));
  for (const n of nomes) cpSync(join(motor, "skills", n), join(destino, "skills", n), { recursive: true });
  return destino;
}
