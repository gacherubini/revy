// The heavy turn: tests and browser of every card wait here, in one queue per installation. The owner of the turn is the card (its number).
// Knows no database, process or screen: `aoMudar(numero, situacao)` tells each start and end, and the caller writes the diary.
//   limite() -> how many turns at once (machine-limits.mjs)      medir() -> medirRecursos({ cpu: true }), or null
//   pedir(numero, { frente, sinal }) -> soltar      the turn is the card's; `soltar` counts once. Who already has it gets it at once
//   situacao(numero) -> null | { com: true } | { espera: "vez" | "folga", desde }
//   largar(numero)      any end: leaves the queue and returns the turn, whatever is still open in it
// The first turn always goes out, even with low memory: so the queue never stops. The next ones need room at that moment.
// Whoever got the turn returns it: an abort after that does not.
import { cabeOutraPesada } from "./machine-limits.mjs";

// Without room, measures again after this.
export const REMEDIR_MS = 5000;
// A measure that takes longer than this counts as failed.
export const PRAZO_DA_MEDIDA_MS = 15_000;
// The tests of a turn that just left have not used their memory yet: until then it is discounted from what is free.
export const RECENTE_MS = 45_000;

// What the screens say to who waits, by the reason in `situacao`.
export const FRASE_DA_ESPERA = Object.freeze({
  vez: "Esperando a vez de testar: outra tarefa está testando agora.",
  folga: "Esperando folga para testar: o computador está com pouca memória livre ou muito ocupado.",
});
// The card's diary. ESPEROU opens a wait, { motivo: "vez" | "folga" }, and comes again if the reason changes; SAIU closes it, { chegou }: true when
// the turn came, false when the card left the queue without it. Who gets the turn at once writes neither.
export const ESPEROU = "espera-da-vez", SAIU = "fim-da-espera";
// The `aoMudar` that writes this diary through `gravar(numero, tipo, dados)`. One write at a time per card, in the order things happened.
export function criarDiarioDaVez(gravar) {
  const esperando = new Set(), escritas = new Map(); // numero -> the last write
  const escrever = (numero, tipo, dados) => {
    const esta = (escritas.get(numero) ?? Promise.resolve()).then(() => gravar(numero, tipo, dados))
      .catch((e) => console.error(`esteira: a espera do card ${numero} não foi para o diário: ${e?.message ?? e}`))
      .then(() => { if (escritas.get(numero) === esta) escritas.delete(numero); });
    escritas.set(numero, esta);
    return esta;
  };
  return (numero, s) => {
    if (s?.espera) { esperando.add(numero); return escrever(numero, ESPEROU, { motivo: s.espera }); }
    return esperando.delete(numero) ? escrever(numero, SAIU, { chegou: s?.com === true }) : undefined;
  };
}
// The diary has a wait nobody closed: the dashboard died with the card in the queue.
export const esperaAberta = (lidos) => lidos.findLast((e) => e.tipo === ESPEROU || e.tipo === SAIU)?.tipo === ESPEROU;

const cancelado = () => Object.assign(new Error("cancelado"), { cancelado: true });

export function criarVezPesada({ limite, medir, agora = Date.now, aoMudar = () => {} }) {
  const donos = new Map(); // numero -> { usos: Set, desde }
  const fila = []; // { numero, frente, desde, espera, pedidos: Set of { entregar, recusar } }
  let medindo = null, relogio = null;

  const avisar = (numero, s) => { try { Promise.resolve(aoMudar(numero, s)).catch(() => {}); } catch { /* the queue does not stop for a notice */ } };
  const maximo = () => { try { const n = Math.floor(limite()); return n >= 1 ? n : 1; } catch { return 1; } };
  const naFila = (numero) => fila.find((v) => v.numero === numero);

  // One more use of a turn the card has. It only goes back when all the uses return it.
  function usar(numero) {
    const dono = donos.get(numero), uso = {};
    dono.usos.add(uso);
    return () => { if (dono.usos.delete(uso) && !dono.usos.size && donos.get(numero) === dono) largar(numero); };
  }
  function entregar(v) {
    fila.splice(fila.indexOf(v), 1);
    donos.set(v.numero, { usos: new Set(), desde: agora() });
    const soltar = [...v.pedidos].map((p) => [p, usar(v.numero)]);
    avisar(v.numero, { com: true });
    for (const [p, s] of soltar) if (v.pedidos.has(p)) p.entregar(s); else s(); // aborted inside the notice
  }
  // Tells why the queue waits, only to those whose reason changed. With a place left and the measure not back yet there is nothing to tell:
  // the turn may come right now.
  function explicar() {
    const espera = donos.size >= maximo() ? "vez" : relogio ? "folga" : null;
    if (!espera) return;
    for (const v of [...fila]) if (v.espera !== espera) { v.espera = espera; avisar(v.numero, { espera, desde: v.desde }); }
  }
  function andar() {
    while (fila.length && !donos.size) entregar(fila[0]);
    explicar();
    if (!fila.length) { clearTimeout(relogio); relogio = null; return; }
    if (donos.size < maximo() && !medindo && !relogio) verFolga();
  }
  async function verFolga() {
    const esta = medindo = {};
    let prazo, medida = null;
    try { medida = await Promise.race([medir(), new Promise((ok) => { prazo = setTimeout(ok, PRAZO_DA_MEDIDA_MS, null); })]); } catch { /* without a measure there is no room */ }
    clearTimeout(prazo);
    if (medindo === esta) medindo = null;
    // The queue may have changed during the measure: what counts is who is first now.
    const recentes = [...donos.values()].filter((d) => agora() - d.desde < RECENTE_MS).length;
    if (fila.length && donos.size < maximo()) {
      if (!donos.size || cabeOutraPesada(medida, { recentes })) entregar(fila[0]);
      else relogio = setTimeout(() => { relogio = null; andar(); }, REMEDIR_MS);
    }
    andar();
  }

  function pedir(numero, { frente = false, sinal } = {}) {
    if (sinal?.aborted) return Promise.reject(cancelado());
    if (donos.has(numero)) return Promise.resolve(usar(numero));
    return new Promise((resolver, rejeitar) => {
      let v = naFila(numero);
      const novo = !v;
      v ??= { numero, frente: false, desde: agora(), espera: null, pedidos: new Set() };
      const fim = (acabar, valor) => { sinal?.removeEventListener("abort", aoAbortar); v.pedidos.delete(p); acabar(valor); };
      const p = { entregar: (soltar) => fim(resolver, soltar), recusar: () => fim(rejeitar, cancelado()) };
      const aoAbortar = () => { p.recusar(); if (!v.pedidos.size) largar(numero); };
      v.pedidos.add(p);
      sinal?.addEventListener("abort", aoAbortar, { once: true });
      if (novo || (frente && !v.frente)) {
        if (!novo) fila.splice(fila.indexOf(v), 1);
        v.frente = frente;
        const i = frente ? fila.findIndex((x) => !x.frente) : -1;
        fila.splice(i < 0 ? fila.length : i, 0, v);
      }
      andar();
    });
  }
  function largar(numero) {
    const v = naFila(numero);
    if (v) { fila.splice(fila.indexOf(v), 1); for (const p of [...v.pedidos]) p.recusar(); }
    if (!donos.delete(numero) && !v) return;
    avisar(numero, null);
    andar();
  }
  function situacao(numero) {
    if (donos.has(numero)) return { com: true };
    const v = naFila(numero);
    return v ? { espera: v.espera ?? "folga", desde: v.desde } : null;
  }
  return { pedir, situacao, largar };
}
