// Learning signals (database spec, section 8): what usage shows without asking the person anything.
// A refused "yes", a refusal in the queue (with reason), registrar_falha, a cut turn, a question rephrased
// right after and the nightly reflection itself. Readers: the nightly reflection and the weekly harvest.
//
// Writing is best effort: a database down or not configured must not disturb whoever generated the signal.
import { resolve } from "node:path";
import { bancoPreguicoso, urlDoBanco } from "../common/database.mjs";

export const TIPOS = ["recusa_sim", "recusa_fila", "falha", "cortado", "reformulada", "reflexao"];
// Rephrased question: similar to the previous one of the same person, within 5 min.
export const JANELA_REFORMULADA_MS = 5 * 60 * 1000;
export const LIMIAR_PARECIDA = 0.5;

export function sinaisNoBanco(abrirBanco) {
  const q = async (sql, valores) => (await abrirBanco()).consultar(sql, valores);
  return {
    async registrar({ pessoa, tipo, conversa = null, detalhe = {} }) {
      if (!TIPOS.includes(tipo) || typeof pessoa !== "string") return;
      await q("insert into sinais (pessoa, tipo, conversa, detalhe) values ($1, $2, $3, $4)", [pessoa, tipo, conversa, JSON.stringify(detalhe)]);
    },
    async desde(ms, ate = Date.now()) {
      const { rows } = await q("select pessoa, tipo, conversa, detalhe, criada from sinais where criada >= $1 and criada < $2 order by criada", [new Date(ms), new Date(ate)]);
      return rows.map((r) => ({ ...r, criada: r.criada.toISOString() }));
    },
  };
}

// One recorder per root, opened on the first signal. Without BRAIN_DB_URL it does not write (tests, machine without database).
const porRaiz = new Map();
export function sinaisDe(raiz) {
  const chave = resolve(raiz);
  if (!porRaiz.has(chave)) porRaiz.set(chave, urlDoBanco({ raiz }) ? sinaisNoBanco(bancoPreguicoso({ raiz })) : null);
  return porRaiz.get(chave);
}
export function usarSinais(raiz, sinais) { porRaiz.set(resolve(raiz), sinais); }

export async function registrarSinal(raiz, sinal) {
  try { await sinaisDe(raiz)?.registrar(sinal); return true; } catch { return false; }
}

// Trigram similarity (pg_trgm, done here so as not to depend on the extension in every test schema).
function trigramas(texto) {
  const t = ` ${String(texto).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim()} `;
  const s = new Set();
  for (let i = 0; i < t.length - 2; i++) s.add(t.slice(i, i + 3));
  return s;
}
export function semelhanca(a, b) {
  const x = trigramas(a), y = trigramas(b);
  if (!x.size || !y.size) return 0;
  let comuns = 0;
  for (const g of x) if (y.has(g)) comuns++;
  return comuns / (x.size + y.size - comuns);
}

// Is the new question the previous one (`{ texto, quando }`) redone? Same rule on the dashboard and Telegram.
export function refeita(antes, texto, agora) {
  if (!antes || agora < antes.quando || agora - antes.quando > JANELA_REFORMULADA_MS || !texto.trim()) return null;
  const s = semelhanca(antes.texto, texto);
  return s >= LIMIAR_PARECIDA ? { anterior: antes.texto.slice(0, 300), semelhanca: Math.round(s * 100) / 100 } : null;
}

// Remembers each person's last question in this process. `ver` says whether the new one is the same question redone.
export function detectorDeReformulacao() {
  const ultima = new Map();
  return (pessoa, texto, agora = Date.now()) => {
    const antes = ultima.get(pessoa);
    ultima.set(pessoa, { texto, quando: agora });
    return refeita(antes, texto, agora);
  };
}
