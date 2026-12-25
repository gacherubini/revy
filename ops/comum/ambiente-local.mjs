// Environment of the processes of a local installation. There the workspace .env is the only source of model credentials and of the
// OpenClaw path: on the person's PC, the shell and the Windows user variables may carry another installation's,
// and both gateway.sh and docker compose let the environment win over the .env.
import { existsSync, readFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { parseEnv } from "node:util";
import { ehCredencialDeModelo } from "../agente/modelo.mjs";

const deFora = (nome) => nome.startsWith("OPENCLAW_") || nome.startsWith("COMPOSE_") || ehCredencialDeModelo(nome);
// The service sets these on its own; the .env only provides them when they are missing.
const DO_SERVICO = ["PATH", "TZ", "BRAIN_SUPERVISOR", "REVY_BILHETE_INICIAL", "REVY_CODIGO_INICIAL"];

// Read the way `node --env-file` reads it (quotes, comment at end of line), so the value is the same in every service.
function valoresDoEnv(workspace) {
  const arquivo = join(workspace, ".env");
  return existsSync(arquivo) ? parseEnv(readFileSync(arquivo, "utf8")) : {};
}

// Copy of `ambiente` without what belongs to another installation, with the .env values on top. On Windows names are
// case-insensitive.
export function ambienteLocal(workspace, { ambiente = process.env, plataforma = process.platform } = {}) {
  const chaveDe = (nome) => (plataforma === "win32" ? nome.toUpperCase() : nome);
  const env = Object.fromEntries(Object.entries(ambiente).filter(([nome]) => !deFora(chaveDe(nome))));
  for (const [nome, valor] of Object.entries(valoresDoEnv(workspace))) {
    const iguais = Object.keys(env).filter((k) => chaveDe(k) === chaveDe(nome));
    if (iguais.length && DO_SERVICO.includes(chaveDe(nome))) continue;
    for (const k of iguais) delete env[k];
    env[nome] = valor;
  }
  return env;
}

// On Windows some hosts pass PATH and Path at the same time. spawn keeps only one of them without saying which;
// if the old one wins, Git Bash loses /usr/bin. Here a single key remains, with `pastas` in front.
export function comNaFrenteDoPath(env, pastas) {
  const chaves = Object.keys(env).filter((k) => k.toUpperCase() === "PATH");
  const atual = env.Path ?? env.PATH ?? env[chaves[0]];
  const chave = chaves.includes("Path") ? "Path" : (chaves[0] ?? "PATH");
  const novo = Object.fromEntries(Object.entries(env).filter(([k]) => !chaves.includes(k)));
  novo[chave] = [...pastas, atual].filter(Boolean).join(delimiter);
  return novo;
}
