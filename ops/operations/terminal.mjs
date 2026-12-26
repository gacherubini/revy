#!/usr/bin/env node
// Turns the terminal of an installation on or off (`terminal` in config/cliente.json) and restarts what reads it. With it on, Revy and the
// Developer run commands and read and change files on this computer. Only a person decides that: the dashboard shows this command and never runs it.
// Docker and the desktop app have their own switch (`revy terminal`, "Full access" on the icon), so here they are refused with the way there.
//
// Usage:
//   node ops/operations/terminal.mjs ligar|desligar (or on|off) [--raiz <dir>]
//       raiz: this engine's installation, otherwise the workspace of the environment
//
// Exit: 0 done; 1 nothing changed; 2 wrong usage; 3 changed, but a service did not restart (the message has the command).
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { lerInstalacao, raizDoMotor, raizDoWorkspace } from "../common/roots.mjs";
import { gravarAtomico } from "../common/util.mjs";
import { idiomaDoInstalador, noIdioma } from "./install-language.mjs";
import { reiniciar } from "./service.mjs";

const USO = "uso: node ops/operations/terminal.mjs <ligar | desligar | on | off> [--raiz <pasta>]";
const PEDIDOS = { ligar: true, on: true, desligar: false, off: false };
const LEEM_O_TERMINAL = ["gateway", "painel"];

/** How this installation turns the terminal on, for the screens to show: { onde: "app" | "docker" | "terminal", comando }. In the app there is no command. */
export function comoLigarOTerminal({ raiz, env = process.env, motor = raizDoMotor() } = {}) {
  if (env.BRAIN_SUPERVISOR === "desktop") return { onde: "app", comando: null };
  // `;` and not `&&`: the PowerShell that comes with Windows does not have the second.
  if (env.BRAIN_SUPERVISOR === "docker") return { onde: "docker", comando: "docker compose exec revy revy terminal ligar; docker compose restart revy" };
  const daqui = lerInstalacao({ motor })?.workspace, outra = daqui && resolve(daqui) === resolve(raiz) ? "" : ` --raiz "${raiz}"`;
  return { onde: "terminal", comando: `node "${join(motor, "ops", "operations", "terminal.mjs")}"${outra} ligar` };
}

/** Writes `terminal` keeping the rest of the file. A broken or missing file throws, and nothing is written. */
export function gravarTerminal(ws, ligado, mais = {}) {
  const arquivo = join(ws, "config", "cliente.json");
  let cliente;
  try { cliente = JSON.parse(readFileSync(arquivo, "utf8")); } catch { /* the sentence below covers missing and broken */ }
  if (!cliente || typeof cliente !== "object" || Array.isArray(cliente)) throw new Error(`não consegui ler ${arquivo}. Não mudei nada`);
  gravarAtomico(arquivo, JSON.stringify({ ...cliente, ...mais, terminal: ligado }, null, 2) + "\n");
}

export function mudarTerminal(ligado, { ws, ambiente = process.env, reiniciarServicos = reiniciar, log = console.log, erro = console.error } = {}) {
  if (ambiente.BRAIN_SUPERVISOR === "docker") { erro(`no Docker, rode fora do container: docker compose exec revy revy terminal ${ligado ? "ligar" : "desligar"}`); return 1; }
  if (ambiente.BRAIN_SUPERVISOR === "desktop") { erro("no app, use o Acesso completo, no ícone do Revy Agents perto do relógio"); return 1; }
  try { gravarTerminal(ws, ligado); } catch (e) { erro(e.message); return 1; }
  log(ligado ? "terminal ligado: a Revy e o Desenvolvedor rodam comandos e leem e mudam arquivos neste computador" : "terminal desligado: a Revy não roda comandos e o Desenvolvedor para");
  let parados;
  try { parados = reiniciarServicos(LEEM_O_TERMINAL, { raiz: ws, ambiente }).filter((r) => !r.subiu).map((r) => r.nome); } catch { parados = LEEM_O_TERMINAL; }
  if (parados.length) {
    erro(`falta reiniciar para valer. Rode: node ops/operations/service.mjs reiniciar ${parados.join(" ")} --raiz "${ws}"`);
    return 3;
  }
  log("gateway e painel reiniciados; leva até 1 minuto para valer");
  return 0;
}

export function principal(argv, dep = {}) {
  let lido = null;
  try { lido = parseArgs({ args: argv, allowPositionals: true, options: { raiz: { type: "string" } } }); } catch { /* USO below */ }
  const ws = resolve(lido?.values.raiz || lerInstalacao({ motor: dep.motor ?? raizDoMotor() })?.workspace || raizDoWorkspace());
  const t = (texto) => noIdioma(idiomaDoInstalador(ws), texto), saida = { log: (l) => (dep.log ?? console.log)(t(l)), erro: (l) => (dep.erro ?? console.error)(t(l)) };
  if (lido?.positionals.length !== 1 || !Object.hasOwn(PEDIDOS, lido.positionals[0]) || lido.values.raiz === "") { saida.erro(USO); return 2; }
  return mudarTerminal(PEDIDOS[lido.positionals[0]], { ...dep, ...saida, ws });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) process.exitCode = principal(process.argv.slice(2));
