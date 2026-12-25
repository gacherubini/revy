// Per-project memory and source collection (piece 5 of phase 2). Both predicates are read on every request, every tools/list and every run: a workspace deploy restarts neither the dashboard nor the timer.
import { moduloLigado } from "../comum/cliente.mjs";

export function memoriaProjetosLigada(raiz) {
  try {
    return moduloLigado("memoriaProjetos", raiz);
  } catch {
    return false;
  }
}

export function coletaFontesLigada(raiz) {
  try {
    return moduloLigado("coletaFontes", raiz) && moduloLigado("memoriaProjetos", raiz) && moduloLigado("pessoas", raiz);
  } catch {
    return false;
  }
}
