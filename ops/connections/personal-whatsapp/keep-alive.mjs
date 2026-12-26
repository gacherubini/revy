// What the timer does for personal WhatsApp: every minute, if someone is connected and the service is not up (the
// computer rebooted, the process died), starts the service; every 15 minutes, deletes what passed 90 days.
// With nobody connected, nothing starts.
import { moduloLigado } from "../../common/client.mjs";
import { subir as subirDeVerdade } from "../../operations/service.mjs";
import { lerServico, lerSituacoes, MODULO, pastaDoServico, SERVICO } from "./common.mjs";
import { limparVelhas } from "./guard.mjs";

export function servicoVivo(pasta) {
  const pid = lerServico(pasta)?.pid;
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e?.code === "EPERM"; }
}

export function manterServico(raiz, { pasta = pastaDoServico(raiz), vivo = servicoVivo, subir = subirDeVerdade } = {}) {
  if (!moduloLigado(MODULO, raiz)) return "desligado";
  if (!Object.values(lerSituacoes(raiz)).some((s) => s?.situacao === "ligada")) return "ninguem";
  if (vivo(pasta)) return "de-pe";
  return subir(SERVICO, { raiz }) ? "subiu" : "nao-subiu";
}

// Cleanup runs even with the module off: whoever turned it off may still have stored messages.
export const limparDoTimer = (abrirBanco) => async (agora) => limparVelhas(await abrirBanco(), agora);
