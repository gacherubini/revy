// What the timer does for the prospecting service: every minute, if some agent is connected and the service is not up
// (the machine restarted, the process fell), starts the service. With nobody connected, nothing starts.
import { moduloLigado } from "../comum/cliente.mjs";
import { servicoVivo } from "../conexoes/whatsapp-pessoal/manter.mjs";
import { subir as subirDeVerdade } from "../operacao/servico.mjs";
import { lerSituacoes, MODULO, pastaDoServico, SERVICO } from "./servico-comum.mjs";

// The dashboard uses the same "service up" test as the timer.
export { servicoVivo };

export function manterServico(raiz, { pasta = pastaDoServico(raiz), vivo = servicoVivo, subir = subirDeVerdade } = {}) {
  if (!moduloLigado(MODULO, raiz)) return "desligado";
  if (!Object.values(lerSituacoes(pasta)).some((s) => s?.situacao === "ligada")) return "ninguem";
  if (vivo(pasta)) return "de-pe";
  return subir(SERVICO, { raiz }) ? "subiu" : "nao-subiu";
}
