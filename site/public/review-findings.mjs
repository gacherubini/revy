// What the review left and what still holds "Send to main", for the chat card (chat-tasks.mjs), the task popup (task-popup.mjs) and the task's own
// conversation: the same data, order and words. Style in review-findings.css. Finding text enters only by textContent.
import { tx } from './language.mjs';
import { tempoEmPalavras } from './steps-rail.mjs';

const el = (tag, classe, ...filhos) => { const n = document.createElement(tag); if (classe) n.className = classe; n.append(...filhos.filter((f) => f != null && f !== '')); return n; };

/** 'resolver' if one finding is worth it, 'mandar' if none is, null if the review wrote no recommendation. */
export const recomendacao = (itens = []) => (itens.some((i) => i.vale === true) ? 'resolver' : itens.some((i) => i.vale === false) ? 'mandar' : null);
/** The recommendation in words: [the advice, why], or null. */
export function fraseDaRecomendacao(itens = []) {
  const qual = recomendacao(itens), n = itens.length, valem = itens.filter((i) => i.vale === true).length;
  if (qual === 'resolver') return [tx('Recomendo resolver antes.'), n === 1 ? tx('Vale a pena.') : valem === 1 ? tx('1 deles vale a pena.') : tx`${valem} deles valem a pena.`];
  if (qual !== 'mandar') return null;
  // One without the review's advice cannot be said not to matter.
  return [tx('Recomendo mandar assim.'), itens.some((i) => i.vale === null) ? '' : n === 1 ? tx('Não atrapalha quem usa.') : tx('Nenhum atrapalha quem usa.')];
}
export function linhaDaRecomendacao(itens) {
  const r = fraseDaRecomendacao(itens);
  return r && el('span', '', el('b', '', r[0]), r[1] && ` ${r[1]}`);
}

/** `itens`: [{ texto, vale, motivo }], in the order the server sent. Scrolls inside, also by keyboard; the fade says there is more. */
export function listaDeAchados(itens) {
  const ul = el('ul', '', ...itens.map((i) => el('li', '', el('b', '', i.texto),
    i.motivo ? el('span', '', el('em', '', i.vale ? tx('Vale a pena:') : tx('Não precisa:')), ` ${i.motivo}`) : null)));
  ul.tabIndex = 0; ul.dataset.k = 'achados'; ul.setAttribute('role', 'list'); ul.setAttribute('aria-label', tx('Achados da revisão'));
  const caixa = el('div', 'rf-achados', ul), ve = () => caixa.classList.toggle('tem-mais', ul.scrollTop + ul.clientHeight < ul.scrollHeight - 4);
  ul.addEventListener('scroll', ve, { passive: true }); new ResizeObserver(ve).observe(ul);
  return caixa;
}

/** How the PR tests stand, in words. `main`: the repo takes a direct push. */
export function fraseDosTestes(testes, { main = true, agora = Date.now() } = {}) {
  const ha = Date.parse(testes?.desde);
  switch (testes?.estado) {
    case 'verdes': return tx('Os testes passaram.');
    case 'sem-testes': return tx('Este repo não tem testes no GitHub.');
    case 'rodando': return [Number.isFinite(ha) ? tx`Testes rodando há ${tempoEmPalavras(Math.max(0, agora - ha))}.` : tx('Testes rodando.'), main && tx('Dá para mandar na main quando passarem.')].filter(Boolean).join(' ');
    case 'vermelhos': return tx('Os testes falharam. Estou rodando de novo e, se falharem outra vez, o Dev corrige.');
    case 'parados': return tx('Um teste foi cancelado ou espera aprovação no GitHub, e não terminou. Veja na PR.');
    default: return tx('Não consegui ler os testes no GitHub. Tento de novo sozinho em até 5 min.');
  }
}
/** What the PR waits for before main: [[state, sentence]]. The conflict comes first, because with one the tests do not start. */
export function esperaDoEnvio(t, agora = Date.now()) {
  if (!t.testes) return [];
  if (t.mudou) return [['nao-sei', tx('A PR mudou no GitHub, fora daqui. Não dá para mandar na main por aqui: confira pela PR.')]];
  if (t.conflito === 'conflito') return [['vermelhos', tx('A main mudou no mesmo lugar. O Dev vai juntar as duas partes sozinho.')]];
  if (t.lida === false) return [['nao-sei', tx('Ainda não conferi os testes e a main. Confiro sozinho em até 5 min.')]];
  return [[t.testes.estado, fraseDosTestes(t.testes, { main: t.aceitaMain !== false, agora })],
    ...(t.conflito === 'nao-sei' ? [['nao-sei', tx('Não consegui conferir se há conflito com a main. Tento de novo sozinho em até 5 min.')]] : [])];
}
export const linhasDoEnvio = (t) => esperaDoEnvio(t).map(([estado, frase]) => { const p = el('p', `rf-testes ${estado}`, frase); p.setAttribute('role', 'status'); return p; });

/** `travando`: { discorda, texto, falta }. The problem and what is missing to go on. */
export function oQueTrava(travando) {
  return el('dl', 'rf-trava', el('dt', '', tx('O problema')), el('dd', '', el('b', '', travando.texto)),
    el('dt', '', travando.discorda ? tx('Por que o Dev discorda') : tx('O que falta')),
    el('dd', '', travando.falta ?? tx('O Dev tentou e não conseguiu fechar. Diga como isso deve funcionar, ou retome para ele tentar de novo.')));
}
