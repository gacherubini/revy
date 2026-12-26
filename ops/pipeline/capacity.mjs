// What this computer takes at once, wired for the dashboard: ONE heavy turn (heavy-turn.mjs) and ONE set of `claude` slots (slots.mjs), both
// reading the same measure through machine-limits.mjs. Until the first measure comes, the smallest computer's limits.
import { criarVagas, maximoDeProcessos } from "../claude-code/slots.mjs";
import { evento } from "./cards.mjs";
import { criarDiarioDaVez, criarVezPesada } from "./heavy-turn.mjs";
import { limitesDaMaquina } from "./machine-limits.mjs";
import { medirRecursos } from "./resources.mjs";

// A first measure that failed is tried again after this: only the size matters here, and it does not change.
const TENTAR_DE_NOVO_MS = 60_000;

// `banco`: { consultar }, for the cards' diary. `pronta` resolves after the first try to measure.
export function criarCapacidade({ banco, env = process.env, medir = () => medirRecursos({ cpu: true }) }) {
  let maquina = null;
  const medirAgora = async () => { const m = await medir(); maquina = m ?? maquina; return m; };
  const conhecer = async () => {
    try { await medirAgora(); } catch { /* tries again below */ }
    if (!maquina) setTimeout(conhecer, TENTAR_DE_NOVO_MS).unref();
  };
  return {
    vez: criarVezPesada({ limite: () => limitesDaMaquina(maquina).pesadas, medir: medirAgora, aoMudar: criarDiarioDaVez((numero, tipo, dados) => evento(banco, numero, tipo, dados)) }),
    vagas: criarVagas({ maximo: () => maximoDeProcessos(env, maquina) }),
    pronta: conhecer(),
  };
}
