// Stage of a chat card before the owner approves the plan: no terminal, and only writes inside the card folder. The rule lives here and applies in
// two places: in the hook (folder-only-hook.mjs, which catches the helpers) and in the dashboard's answer to the permission request (execution.mjs).
import { lstatSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import { PASTA_DOS_ANEXOS } from "../pipeline/plan.mjs";

const GRAVA = ["Write", "Edit"];
const LE = ["Read", "Glob", "Grep", "Skill", "ToolSearch", "Agent", "Task"];
// The plugin the engine loads in the stage: whoever rewrites it changes the instructions of the next one.
const DO_MOTOR = /^(?:skills-do-motor|\..*)$/iu;
// The Dev prompt calls what is there "Owner's attachments": the stage that wrote in that folder would speak for the owner. `u`: a case-insensitive disk joins ſ and s.
const ANEXOS = new RegExp(`^${PASTA_DOS_ANEXOS}$`, "iu");

/** Is the file really in the card folder (a shortcut does not count), and not the engine's or hidden? */
export function podeGravar(pasta, caminho) {
  if (typeof pasta !== "string" || !isAbsolute(pasta) || typeof caminho !== "string" || !isAbsolute(caminho) || /\p{Cc}/u.test(caminho)) return false;
  // Windows: "file:stream" is another file, hidden in the first, and "name." or "name " is "name".
  if (caminho.replace(/^(?:\\\\\?\\)?[A-Za-z]:/, "").includes(":")) return false;
  try {
    const base = realpathSync.native(pasta), faltam = [];
    let existe = caminho;
    // Goes up to what already exists; what has to be created comes later. lstat: a broken shortcut also exists.
    for (;;) {
      try { lstatSync(existe); break; } catch (e) { if (e.code !== "ENOENT") return false; }
      if (dirname(existe) === existe) return false;
      faltam.unshift(basename(existe));
      existe = dirname(existe);
    }
    const rel = relative(base, join(realpathSync.native(existe), ...faltam)), partes = rel.split(sep);
    return rel !== "" && !isAbsolute(rel) && partes[0] !== ".." && !ANEXOS.test(partes[0]) && !partes.some((p) => DO_MOTOR.test(p) || /[. ]$/.test(p));
  } catch { return false; }
}

/** Why this tool cannot run, or null. */
export function porQueNao(pasta, ferramenta, entrada) {
  if (GRAVA.includes(ferramenta)) return podeGravar(pasta, entrada?.file_path) ? null : `Antes de o dono aprovar o plano, só se grava dentro de ${pasta}, menos em ${PASTA_DOS_ANEXOS}/, que é do dono.`;
  return LE.includes(ferramenta) ? null : "Antes de o dono aprovar o plano, esta etapa não tem terminal nem rede.";
}
