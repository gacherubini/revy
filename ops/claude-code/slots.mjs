// Global cap of live `claude` processes in this dashboard, split between the chat, the pipeline and the prospecting runs.
// Synchronous: whoever tries and wins already holds the slot, without an await in between. Each slot releases only once.
import os from "node:os";

// On a 32 GB computer the pipeline runs up to three cards: the cap goes up so there is still a slot left for the chat.
const padraoDe = (memoria) => (memoria >= 24 * 1024 ** 3 ? 5 : 3);

export function maximoDeProcessos(env = process.env, memoria = os.totalmem()) {
  const n = Number(env?.CLAUDE_PROCESSOS_MAX);
  return Number.isInteger(n) && n >= 1 && n <= 10 ? n : padraoDe(memoria);
}

export function criarVagas({ maximo }) {
  let ocupadas = 0;
  let reservadas = 0;
  const livres = () => Math.max(0, maximo - ocupadas - reservadas);
  // `prioritaria` ignores the reserve of those waiting (it is the one waiting).
  function tentar({ prioritaria = false } = {}) {
    if ((prioritaria ? maximo - ocupadas : livres()) < 1) return null;
    ocupadas += 1;
    let solta = false;
    return () => { if (solta) return; solta = true; ocupadas -= 1; };
  }
  // Sets (does not add) how many slots are held for the waiting priority one: esperar(0) undoes.
  function esperar(n) { reservadas = Number.isInteger(n) && n > 0 ? n : 0; }
  return { tentar, livres, esperar };
}

// Tries every `passo` until it gets one; an aborted signal rejects with `cancelado`, without leaving a slot taken.
export function esperarVaga(vagas, sinal, { passo = 1000 } = {}) {
  return new Promise((resolver, rejeitar) => {
    const cancelar = () => rejeitar(Object.assign(new Error("cancelado"), { cancelado: true }));
    if (sinal?.aborted) return cancelar();
    let relogio = null;
    const tique = () => {
      relogio = null;
      const soltar = vagas.tentar();
      if (!soltar) { relogio = setTimeout(tique, passo); return; }
      sinal?.removeEventListener("abort", aoAbortar);
      resolver(soltar);
    };
    function aoAbortar() { if (relogio) clearTimeout(relogio); cancelar(); }
    sinal?.addEventListener("abort", aoAbortar, { once: true });
    tique();
  });
}
