// HTTP adapter -> ops/empresa/projetos-do-agente.mjs: the list of who sees each project, the same from both sides (the project
// window and the agent's). Only the owner gets here (the server checks first).
import { botDoAgente, lerAgentes, REVY } from '../../ops/agente/agentes.mjs';
import { definirAcesso, definirNoAgente, definirNoProjeto, fixoDe, projetosDoAgente } from '../../ops/empresa/projetos-do-agente.mjs';
import { listarProjetos } from '../../ops/empresa/projetos.mjs';
import { brainNoGithub } from '../../ops/empresa/git-sync.mjs';
import { temSandbox } from '../../ops/claude-code/sandbox.mjs';
import { donoDe, lerPessoas } from '../../ops/pessoas/pessoa.mjs';
import { agentesDoRegistro } from './ajustes.mjs';

// `terminal` and `semGithub` say what the restriction takes away: for whoever is in Todos, nothing changes.
export function estadoDoAcesso(raiz, { sandbox = temSandbox, noGithub = brainNoGithub } = {}) {
  const registro = lerAgentes(raiz), pessoas = lerPessoas(raiz), dono = pessoas[donoDe(pessoas)] ?? {};
  const projetos = listarProjetos(raiz).map(({ slug, nome, cor, icone }) => ({ slug, nome, cor, icone }));
  const canaisDe = (id) => id === REVY ? { telegram: Number.isSafeInteger(dono.telegram?.id), whatsapp: typeof dono.numero === 'string' } : { telegram: botDoAgente(registro[id]) !== null, whatsapp: registro[id].whatsapp === true };
  const agentes = agentesDoRegistro(raiz).map(({ id, nome, personagem }) => {
    const lista = projetosDoAgente(raiz, id), restrito = lista !== null;
    return {
      id, nome, personagem, modo: restrito ? 'escolhidos' : 'todos',
      projetos: projetos.map((p) => p.slug).filter((s) => !restrito || lista.includes(s)),
      fixo: fixoDe(id, registro[id]), canais: canaisDe(id),
      terminal: !restrito ? 'normal' : sandbox() ? 'fechado' : 'sem', semGithub: restrito && noGithub(raiz),
    };
  });
  return { agentes, projetos };
}

// One change at a time goes as a list of changes, which applies over what is stored; `projetos` swaps the agent's whole list.
export function mudarAcesso(raiz, dados, { doProjeto = false, ...opcoes } = {}) {
  const { arquivo, virouEscolhidos } = doProjeto ? definirNoProjeto(raiz, dados.projeto, dados.mudancas)
    : dados.mudancas !== undefined ? definirNoAgente(raiz, dados.agente, dados.mudancas) : definirAcesso(raiz, dados.agente, dados.projetos);
  return { ...estadoDoAcesso(raiz, opcoes), ...(virouEscolhidos && { virouEscolhidos }), arquivo };
}
