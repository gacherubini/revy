// Global cap of live `claude` processes in this dashboard, split between the chat, the pipeline and the prospecting runs.
// Synchronous: whoever tries and wins already holds the slot, without an await in between. Each slot releases only once.
import { MAX_PROCESSOS, limitesDaMaquina } from "../pipeline/machine-limits.mjs";

// CLAUDE_PROCESSOS_MAX written by hand wins; otherwise what this computer takes: the cards, one slot for the chat and one for the stage with
// the owner. `medida`: { total, nucleos } (resources.mjs); without it, the smallest computer's.
export function maximoDeProcessos(env = process.env, medida = null) {
  const n = Number(env?.CLAUDE_PROCESSOS_MAX);
  return Number.isInteger(n) && n >= 1 && n <= MAX_PROCESSOS ? n : limitesDaMaquina(medida).processos;
}

// `maximo`: a number, or a function when it is only known later (the reading of the computer takes a second).
export function criarVagas({ maximo: dado }) {
  let ocupadas = 0;
  let reservadas = 0;
  const maximo = typeof dado === "function" ? dado : () => dado;
  const livres = () => Math.max(0, maximo() - ocupadas - reservadas);
  // `prioritaria` ignores the reserve of those waiting (it is the one waiting).
  function tentar({ prioritaria = false } = {}) {
    if ((prioritaria ? maximo() - ocupadas : livres()) < 1) return null;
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
