#!/usr/bin/env node
// Handover: services registered before the folders got English names still call this address. It moves them to
// ops/operations/service.mjs and forwards everything there. Removed in a later change, together with ops/operations/handover.mjs.
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { raizDoMotor, raizDoWorkspace } from "../common/roots.mjs";
import { passarServicos, trazerArquivosAntigos } from "../operations/handover.mjs";
import { gerarUnits as gerarUnitsNovas, principal } from "../operations/service.mjs";

// Old code still running imports this file by this address.
export * from "../operations/service.mjs";

// The deploy that was already in memory calls this right after bringing the new code, before knowing whether the dashboard is busy.
// Until the restart, what runs is the old code, and it still reads its files from disk.
export function gerarUnits(opcoes) {
  try { trazerArquivosAntigos(opcoes.motor); } catch (e) { console.error(`passagem: ${e.message}`); }
  return gerarUnitsNovas(opcoes);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  process.env.BRAIN_PASSAGEM = "1";
  let passagem;
  if (args[0] === "rodar" && args[1] === "timer") {
    const i = args.indexOf("--raiz");
    try { passagem = passarServicos({ raiz: resolve(i >= 0 ? args[i + 1] : raizDoWorkspace()), motor: raizDoMotor() }); } catch (e) { console.error(`passagem: ${e.message}`); }
  }
  // On macOS the timer itself is about to be loaded again: the run is left to the next minute.
  if (passagem !== "solta") principal(args);
}
