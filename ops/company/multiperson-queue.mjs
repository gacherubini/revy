// Approver queue (Propostas menu, readable card, pop-up): only with the fila module and more than one person; read on every call because the dashboard does not restart on deploy.
import { moduloLigado } from "../common/client.mjs";
import { lerPessoas } from "../people/person.mjs";

export function filaMultipessoa(raiz) {
  try {
    return moduloLigado("fila", raiz) && Object.keys(lerPessoas(raiz)).length >= 2;
  } catch {
    return false;
  }
}
