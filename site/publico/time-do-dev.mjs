// Who works on each Developer task, as the owner sees: a project character and a color per role. Ids are those of PAPEIS
// (ops/esteira/conversa-do-chat.mjs). Security is the Reviewer's second look: same column, same character, own name.
// Colors are in time-do-dev.css, by class `td-<id>`; CSP does not allow style in HTML.
import { avatarHtml } from './personagens.mjs';

export const TIME = Object.freeze({
  pm: { nome: 'PM', personagem: 'carreira', coluna: 'pm' },
  designer: { nome: 'Designer', personagem: 'ideias', coluna: 'designer' },
  dev: { nome: 'Dev', personagem: 'trabalho', coluna: 'dev' },
  reviewer: { nome: 'Reviewer', personagem: 'prospeccao', coluna: 'reviewer' },
  seguranca: { nome: 'Segurança', personagem: 'prospeccao', coluna: 'reviewer' },
  qa: { nome: 'QA', personagem: 'vendas', coluna: 'qa' },
});
export const COLUNAS_DO_TIME = Object.freeze(['pm', 'designer', 'dev', 'reviewer', 'qa']);

const doTime = (id) => (Object.hasOwn(TIME, id ?? '') ? TIME[id] : null);
/** The role color class. A role this screen does not know has no color. */
export const classeDoPapel = (id) => (doTime(id) ? `td-${id}` : '');
/** The role face, decorative: the name is written beside. Call ajustarAvatares after putting in HTML. */
export const rostoDoPapel = (id, tamanho = 28) => (doTime(id) ? avatarHtml(TIME[id], tamanho, 'deco') : '');
