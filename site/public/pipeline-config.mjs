// Developer Settings: the pipeline stages ("How it works", in a window). Each switch writes at once. Brakes stay on the
// default or what is stored; repo, model and account are per card, chosen in the conversation's "New request".
// `montarEsteira` draws the section and returns what to write.
import { tx, txHtml } from './language.mjs';
import { escapar } from './characters.mjs';
import { rotuloDaEtapa } from './pipeline-conversation.mjs';

// Each stage with the board name and what it does, in the owner's words. Each one's skills (ids) are in "Details".
const ETAPAS = [
  ['grill', tx('Faz perguntas até entender o pedido.')], ['produto', tx('Escreve o plano para você aprovar.')], ['design', tx('Desenha a tela antes de fazer.')],
  ['dev', tx('Escreve o código e roda os testes.')], ['qa', tx('Testa o que foi feito.')], ['review', tx('Revisa o código antes de entregar.')], ['seguranca', tx('Procura falhas de segurança.')],
].map(([id, faz]) => [id, rotuloDaEtapa(id), faz]);
// Without `opcoes.etapasNoAr` (old server), the previous list counts: design, QA, Review and Security come later.
const NO_AR_ANTES = ['grill', 'produto', 'dev'];

export function montarEsteira({ raiz, esteira, opcoes, aoMudar }) {
  const padrao = opcoes.esteiraPadrao ?? {};
  const etapas = { ...padrao.etapas, ...esteira?.etapas };
  // Still without ready skill (outside etapasNoAr): show off and locked.
  const noAr = new Set(Array.isArray(opcoes.etapasNoAr) ? opcoes.etapasNoAr : NO_AR_ANTES);
  const DEPOIS = new Set(ETAPAS.map(([id]) => id).filter((id) => !noAr.has(id)));
  for (const e of DEPOIS) etapas[e] = false;

  raiz.classList.add('esteira-config');
  const etapaHtml = ([id, nome, faz]) => {
    const travada = DEPOIS.has(id);
    return `<li><div class="linha fixa"><span class="txt"><strong>${nome}</strong><small>${faz}</small></span>`
      + `${travada ? txHtml('<span class="es-tag">chega depois</span>') : ''}<button type="button" class="troca" role="switch" data-etapa="${id}" aria-checked="${etapas[id] === true}" aria-label="${nome}"${travada ? ' disabled' : ''}></button></div></li>`;
  };
  const comSkills = ETAPAS.filter(([id]) => opcoes.skills?.[id]?.length);
  const detalhes = comSkills.length ? txHtml`<details class="es-detalhes"><summary>Detalhes</summary><dl>${comSkills.map(([id, nome]) => `<dt>${nome}</dt><dd class="es-skills-lista">${escapar(opcoes.skills[id].join(', '))}</dd>`).join('')}</dl></details>` : '';
  raiz.innerHTML = txHtml`<p class="es-nota">Ele pode rodar qualquer comando no servidor, sem trava. Ligue só as etapas que você quer.</p><ul class="linhas">${ETAPAS.map(etapaHtml).join('')}</ul>${detalhes}`;

  raiz.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-etapa]'); if (!b || b.disabled) return;
    etapas[b.dataset.etapa] = b.getAttribute('aria-checked') !== 'true'; b.setAttribute('aria-checked', String(etapas[b.dataset.etapa]));
    aoMudar?.();
  });

  return {
    // Goes on the agent save. Without `freios` (the server keeps the stored) and without `repos` (the old list vanishes on this save).
    estado: () => ({ esteira: { etapas: { ...etapas } } }),
    // What was stored: the switch the server refused flips back.
    receber(novo) {
      Object.assign(etapas, novo?.etapas);
      for (const e of DEPOIS) etapas[e] = false;
      for (const b of raiz.querySelectorAll('button[data-etapa]')) b.setAttribute('aria-checked', String(etapas[b.dataset.etapa] === true));
    },
  };
}
