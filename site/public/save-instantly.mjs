// What Settings writes by itself, without Save: switches, accounts, character, model. The screen changes on click and each thing has its
// queue: one write at a time, always with the last asked value. If the server refuses, the screen returns to what it has.
// So two consecutive writes of the same key never arrive out of order, and one's late response does not undo the other.
const igual = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// `enviar(chave, valor)` writes and throws with the error sentence; `aoMudar(chave)` redraws; `aoGravar()` runs when everything asked
// for that key is written; `aoFalhar(erro, chave)` after the screen reverts.
export function criarGravador({ enviar, aoMudar = () => {}, aoGravar = () => {}, aoFalhar = () => {} }) {
  const itens = new Map();
  const item = (chave) => { if (!itens.has(chave)) itens.set(chave, { gravado: undefined, quer: undefined, indo: undefined, ocupado: false }); return itens.get(chave); };
  async function andar(chave, i) {
    i.ocupado = true;
    let falha = null, gravou = false;
    while (!igual(i.quer, i.gravado)) {
      const vai = i.indo = i.quer;
      try { await enviar(chave, vai); i.gravado = vai; gravou = true; falha = null; } catch (e) {
        falha = e;
        // The person already asked something else while this failed: tries the new one.
        if (igual(i.quer, vai)) i.quer = i.gravado;
      }
    }
    i.ocupado = false;
    aoMudar(chave);
    if (falha) aoFalhar(falha, chave); else if (gravou) aoGravar(chave);
  }
  return {
    valor: (chave) => itens.get(chave)?.quer,
    // What the server said is stored. Midway through a write it does not count: the response may be from before it.
    receber(chave, valor) { const i = item(chave); if (!i.ocupado) i.gravado = i.quer = valor; },
    mudar(chave, valor) {
      const i = item(chave);
      i.quer = valor; aoMudar(chave);
      if (!i.ocupado && !igual(i.quer, i.gravado)) return andar(chave, i);
      return undefined;
    },
    ocupado: (chave) => itens.get(chave)?.ocupado === true,
    // Something not yet out of the browser: leaving the page now would lose it.
    pendente: () => [...itens.values()].some((i) => i.ocupado && !igual(i.quer, i.indo)),
    gravando: () => [...itens.values()].some((i) => i.ocupado),
  };
}
