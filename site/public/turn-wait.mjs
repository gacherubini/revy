// A Developer task waiting for its turn to test (ops/pipeline/heavy-turn.mjs), on the board, popup and chat: the reason, drawn, and its announcement
// to a screen reader. The style (`na-vez`, `tf-motivo`) is in dev-team.css.
import { esperaDaVez, partesDaEspera } from './pipeline-conversation.mjs';

/** The reason, whole, with what comes before the colon standing out. */
export function motivoNaTela(frase) {
  const [antes, depois] = partesDaEspera(frase), no = document.createElement('span'), forte = document.createElement('b');
  no.className = 'tf-motivo'; forte.textContent = antes; no.append(forte, depois);
  return no;
}

const ditas = new Map(); // task number → the wait last seen on it, or null
let regiao = null, relogio = 0, porDizer = [];
/**
 * Says a task's wait when it starts, changes reason or ends, once, whichever screen saw it first: rereading the same says nothing, nor does the
 * first read, which the person is already reading (`quieto`: the opening read, from what the browser kept and then the network). An open popup makes the rest of the page inert, so the text goes in it.
 */
export function avisarEspera(tarefas, { quieto = false } = {}) {
  for (const c of tarefas) {
    const agora = esperaDaVez(c)?.frase ?? null, antes = ditas.get(c.numero);
    ditas.set(c.numero, agora);
    if (quieto || antes === undefined || antes === agora) continue;
    porDizer.push([c.titulo, agora ?? c.progresso?.frase].filter(Boolean).join(': '));
  }
  if (!porDizer.length) return;
  const onde = document.querySelector('dialog[open]') ?? document.body;
  if (!regiao) { regiao = document.createElement('p'); regiao.className = 'tf-aviso'; regiao.setAttribute('role', 'status'); }
  if (regiao.parentNode !== onde) { regiao.textContent = ''; onde.append(regiao); }
  // The region has to be on the page before its text changes, otherwise it is not read.
  clearTimeout(relogio); relogio = setTimeout(() => { regiao.textContent = porDizer.join(' '); porDizer = []; }, 150);
}
