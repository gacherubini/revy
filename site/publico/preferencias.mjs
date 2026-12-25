// Person preferences the screen reads: "Show technical details" (default off) and the last model and effort
// used with each agent. The server keeps them in config/perfis/ (/api/perfil and /api/agente bring them); the browser keeps the
// last read only so the first paint is already right.
import { acharModelo } from './claude-code.mjs';
import { fraseDoPasso } from './cartao.mjs';

const CHAVE = 'vb:tecnico';

export function tecnicoLigado() {
  try { return globalThis.localStorage?.getItem(CHAVE) === '1'; } catch { return false; }
}
// Called when the server answers (and when the person flips the switch): keeps and marks the page.
export function definirTecnico(ligado) {
  const v = ligado === true, antes = tecnicoLigado();
  try { globalThis.localStorage?.setItem(CHAVE, v ? '1' : '0'); } catch { /* without storage: holds until reload */ }
  if (globalThis.document?.documentElement) globalThis.document.documentElement.dataset.tecnico = v ? '1' : '0';
  // Whoever already painted something with the old value (the limits card) repaints.
  if (antes !== v) globalThis.document?.dispatchEvent(new CustomEvent('vb-tecnico', { detail: v }));
  return v;
}
definirTecnico(tecnicoLigado());

// What opens the new conversation: that agent's last model and effort, if the model is still in the list running now.
// Without remembered choice, or with the model down (account without login, left the list), null: the agent default counts.
// The remembered effort only counts if the model still offers it.
export function escolhaLembrada(escolhas, agente, disponiveis) {
  const e = escolhas?.[agente];
  const m = e && Array.isArray(disponiveis) ? acharModelo(disponiveis, e.modelo) : null;
  if (!m) return null;
  return { modelo: e.modelo, esforco: e.esforco && m.esforcos?.includes(e.esforco) ? e.esforco : null };
}

// Without technical details the screen shows no raw tool name ("brain_gustavo__ler") nor server path
// ("/home/deploy/motor/..."). Only what the screen shows: the text the model writes does not go through here.
const NOME_CRU = /\b[a-z0-9]+(?:_[a-z0-9]+)*__[a-z0-9_]+\b/i;
export const ehNomeCru = (t) => NOME_CRU.test(String(t ?? ''));
export const semCaminhoDoServidor = (t) => String(t ?? '').replace(/(?:\/home\/[^\s/]+|\/root)\//g, '');

// A step's detail as the person sees it, in the live block, list and Trace; '' when only technical things. A tool the
// dashboard does not know arrives as "Working" with its name before the detail (ops/agente/passos.mjs, ops/claude-code/fluxo.mjs),
// and a tool search brings the name it searched: the rule goes by form, for any tool, without name list.
const SO_O_NOME = /^[\w.:-]+$/;
export function detalheVisivel(p, tecnico = tecnicoLigado()) {
  const detalhe = typeof p?.detalhe === 'string' ? p.detalhe : '';
  if (tecnico || !detalhe) return detalhe;
  const frase = fraseDoPasso(p.rotulo), nomeNaFrente = p.rotulo === 'Trabalhando' && SO_O_NOME.test(detalhe.split(' · ')[0]);
  return nomeNaFrente || frase === 'Procurando a ferramenta' || ehNomeCru(detalhe) ? '' : semCaminhoDoServidor(detalhe);
}
// A label stored before 2 Dec 2026 could be the name itself ("Using GITHUB_LIST_PULL_REQUESTS"): becomes "Working".
export const rotuloVisivel = (rotulo, tecnico = tecnicoLigado()) => (!tecnico && (/^Usando \S+$/.test(rotulo) || (ehNomeCru(rotulo) && !/\s/.test(rotulo))) ? 'Trabalhando' : rotulo);

// "Fonte: a · b · c" lines (partesDaFonte, markdown.mjs) without technical pieces; a line left with nothing vanishes.
export function fontesVisiveis(fontes, tecnico) {
  if (tecnico) return fontes;
  const saida = [];
  for (const partes of fontes) {
    const [prefixo, ...resto] = partes, itens = resto.filter((p) => p.texto.trim() !== '·' && !ehNomeCru(p.texto) && !/\/home\/|^\s*\/root\//.test(p.texto));
    if (!itens.length) continue;
    saida.push([prefixo, ...itens.flatMap((p, i) => (i ? [{ texto: ' · ' }, p] : [p]))]);
  }
  return saida;
}
