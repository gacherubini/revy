// What each engine has not yet seen of a conversation. The gateway and Claude Code each keep their own session: with both
// existing, what the person talks in one does not reach the other, and whoever returns answers from what was before. Here, per conversation,
// is the list of what was said on the other engine since this one last answered; it goes before the next request and vanishes.
// On disk (estado/visto-por-motor/<conversa>.json), to survive restart. Does not come from the database because the browser rewrites the
// conversation messages and they do not say on which engine they ran. A session not existing on the engine does not pass here: the
// whole history counts (historico-da-conversa.mjs).
import { join } from 'node:path';
import { mascarar } from '../../ops/comum/mascara.mjs';
import { gravarAtomico, lerJson } from '../../ops/comum/util.mjs';
import { MAX_POR_MENSAGEM, MAX_TOTAL, notaDoHistorico } from './historico-da-conversa.mjs';

const MOTORES = ['gateway', 'claude'];
const CONVERSA = /^[0-9a-f-]{36}$/;
const ABERTURA = '[Painel: parte desta conversa foi com outro modelo, fora do seu contexto. O que foi dito lá está abaixo, da mais antiga para a mais nova (só o texto): use como contexto e siga dali. Onde contradisser o que você sabia, vale o que está abaixo. Se algo já estiver no seu contexto, ignore a repetição. A mensagem nova vem depois.]';

export function criarVisto({ raiz }) {
  const caminho = (conversa) => { const id = String(conversa).toLowerCase(); return CONVERSA.test(id) ? join(raiz, 'estado', 'visto-por-motor', `${id}.json`) : null; };
  const ler = (arquivo) => { const g = lerJson(arquivo); return Object.fromEntries(MOTORES.map((m) => [m, Array.isArray(g?.[m]) ? g[m] : []])); };
  // Storing never brings down the turn: without disk, the other engine just does not get the note.
  const mudar = (conversa, fn) => {
    const arquivo = caminho(conversa);
    if (!arquivo) return;
    try { const g = ler(arquivo); fn(g); gravarAtomico(arquivo, JSON.stringify(g)); } catch (e) { console.error(`Painel: não guardei o que falta ao outro modelo: ${e?.message ?? e}`); }
  };
  // The newest, up to the note cap: what would not fit in it need not stay on disk.
  const caber = (lista) => {
    let total = 0, i = lista.length;
    while (i > 0 && (total += lista[i - 1].texto.length) <= MAX_TOTAL) i--;
    return lista.slice(i);
  };
  return {
    /** The note of what this engine has not seen, or null. Stays stored until `leu` or `respondeu`. */
    nota(motor, conversa, segredos = []) {
      const arquivo = caminho(conversa);
      return arquivo ? notaDoHistorico(ler(arquivo)[motor], { segredos, abertura: ABERTURA })?.nota ?? null : null;
    },
    /** The model did get to read the note (worked on it), even if the turn failed later. */
    leu(motor, conversa) { if (this.nota(motor, conversa)) mudar(conversa, (g) => { g[motor] = []; }); },
    /** Turn answered (or stopped) on this engine: it is up to date (`emDia: false`: stopped before reading), and the exchange is missing for the other. */
    respondeu(motor, conversa, troca, segredos = [], { emDia = true } = {}) {
      const novas = troca.filter((m) => typeof m?.texto === 'string' && m.texto.trim()).map((m) => ({ papel: m.papel, texto: mascarar(m.texto, segredos).slice(0, MAX_POR_MENSAGEM + 1) }));
      mudar(conversa, (g) => { for (const m of MOTORES) g[m] = m !== motor ? caber([...g[m], ...novas]) : emDia ? [] : g[m]; });
    },
  };
}

/** The model already worked on the turn: with this, it read what came in the request. */
export const ehTrabalho = (e) => ['passo', 'texto', 'pensamento', 'parcial'].includes(e?.tipo);

/** The exchange of a turn, from what both engines' `enviar` returns: the request, the midway ones it read and the replies. */
export const trocaDe = (texto, r) => [
  { papel: 'user', texto }, ...(r?.noMeio ?? []).map((m) => ({ papel: 'user', texto: m.texto })),
  { papel: 'assistant', texto: r?.mensagem }, ...(r?.respostaAoMeio ? [{ papel: 'assistant', texto: r.respostaAoMeio.texto }] : []),
];
