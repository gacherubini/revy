// Status card of each agent reply: state, sentence of the moment and summary, from the turn steps
// (steps.mjs). No `document` here: conversation.js draws. Spec: docs/superpowers/specs/2026-12-02-chat-legivel-design.md.
import { tx } from './language.mjs';
import { decisaoDoPasso, situacaoDaAprovacao } from './steps.mjs';

export const PILULA = { trabalhando: tx('Trabalhando'), esperando: tx('Esperando você'), pronto: tx('Pronto'), erro: tx('Deu erro'), parado: tx('Parado') };

// Step sentence (the same as the servers': ops/agent/steps.mjs and ops/claude-code/stream.mjs) -> source in the summary.
const FONTES = {
  'Olhando a agenda': tx('agenda'), 'Mexendo na agenda': tx('agenda'),
  'Lendo o e-mail': tx('e-mail'), 'Mandando o e-mail': tx('e-mail'),
  'Olhando o GitHub': 'GitHub', 'Mexendo no GitHub': 'GitHub',
  'Olhando o Linear': tx('Linear'),
  'Olhando o LinkedIn': 'LinkedIn',
  // Personal WhatsApp (ops/connections/personal-whatsapp/trail.mjs): without being here, the line became "Working" with the label in monospace.
  'Olhando o seu WhatsApp': 'WhatsApp', 'Mandando a mensagem no WhatsApp': 'WhatsApp',
  'Olhando o Drive': tx('Drive'),
  'Lendo as anotações': tx('anotações'), 'Anotando': tx('anotações'), 'Anotando uma preferência': tx('anotações'),
  'Olhando os lembretes': tx('lembretes'),
  'Propondo uma skill': 'skills',
  'Lendo arquivos': tx('arquivos'), 'Editando arquivos': tx('arquivos'), 'Procurando nos arquivos': tx('arquivos'), 'Gerando o arquivo': tx('arquivos'),
  'Rodando um comando': tx('comandos'), 'Lendo a saída de um comando': tx('comandos'), 'Acompanhando um comando': tx('comandos'), 'Parando um comando': tx('comandos'),
  'Seguindo um procedimento': 'skills', 'Montando o plano': null, 'Perguntando a você': null,
  'Pesquisando na web': 'web', 'Lendo uma página': 'web',
  'Usando o navegador': tx('navegador'),
  'Pedindo à prospecção': tx('prospecção'), 'Olhando a prospecção': tx('prospecção'), 'Buscando lojas no Maps': tx('prospecção'), 'Escrevendo um rascunho': tx('prospecção'), 'Pesquisando o nicho': tx('prospecção'),
  'Chamada ao modelo': null, 'Perguntando a um agente': null, 'Trabalhando': null, 'Procurando a ferramenta': null, 'Delegando uma parte': null, 'Esperando as partes': null, 'Organizando as tarefas': null,
};
// Labels stored before 2 Dec 2026 (database history).
const LEGADO = {
  'Lendo documentos': 'Lendo as anotações', 'Propondo uma alteração': 'Anotando', 'Mexendo nos arquivos': 'Editando arquivos',
  'Lendo uma página da web': 'Lendo uma página', 'Consultando o e-mail': 'Lendo o e-mail', 'Consultando o Drive': 'Olhando o Drive',
  'Consultando a agenda': 'Olhando a agenda', 'Consultando a prospecção': 'Olhando a prospecção',
};
// Old label with the argument glued ("Rodando: git status", "Lendo a/b.md").
const PREFIXOS = [['Rodando: ', 'Rodando um comando'], ['Lendo ', 'Lendo arquivos'], ['Editando ', 'Editando arquivos'], ['Abrindo ', 'Lendo uma página'], ['Pesquisando ', 'Pesquisando na web'], ['Procurando ', 'Procurando nos arquivos']];

export function fraseDoPasso(rotulo) {
  const r = typeof rotulo === 'string' ? rotulo : '';
  if (Object.hasOwn(FONTES, r)) return r;
  if (r.startsWith('Usando a skill ') || r.startsWith('Perguntei ao ')) return r;
  if (Object.hasOwn(LEGADO, r)) return LEGADO[r];
  return PREFIXOS.find(([p]) => r.startsWith(p))?.[1] ?? 'Trabalhando';
}

export const fonteDoPasso = rotulo => FONTES[fraseDoPasso(rotulo)] ?? null;

// Helper step: the server puts the model in front of the task ("Haiku: Read folder A"); the list highlights the model.
// Only the names the server generates (ops/agent/helpers.mjs, nomeDoModelo): a task with a colon does not become a model.
export function modeloDoPasso(p) {
  const m = p?.rotulo === 'Delegando uma parte' && /^(Haiku|Sonnet|Opus|DeepSeek|Ember): (.*)$/s.exec(p.detalhe ?? '');
  return m ? { modelo: m[1], tarefa: m[2] } : null;
}

// A step as it appears inside "See steps": the friendly sentence as name and, if the old label said more than the
// sentence ("Using GITHUB_LIST_PULL_REQUESTS") and there was no detail, that label becomes the detail (nothing is lost).
export function passoNaLista(p) {
  if (!p || p.texto) return p;
  const frase = fraseDoPasso(p.rotulo);
  if (frase === p.rotulo) return p;
  const r = typeof p.rotulo === 'string' ? p.rotulo : '';
  const prefixo = PREFIXOS.find(([x]) => r.startsWith(x))?.[0];
  const antigo = Object.hasOwn(LEGADO, r) ? '' : prefixo ? r.slice(prefixo.length) : r.replace(/^Usando /, '');
  return { ...p, rotulo: frase, ...(!p.detalhe && antigo && { detalhe: antigo }) };
}

// Turn stopped by the owner: the new field, or the text both agents write when stopping ("_Parado a pedido._" from the
// agent; "_Parado a pedido. O que já…_" and "_Parado a pedido. Não consegui…_" from Claude Code).
export const paradoDe = m => m?.parado === true || (typeof m?.texto === 'string' && /^_Parado a pedido[._ ]/.test(m.texto));

// "Noted: ..." the `aprender` tool returned (the server takes it from the tool data, not from what the model wrote). Stays in the
// message, once each. If the reply text already brings an "Anotei:" or "Noted:" line (channel without steps, or the model obeyed), does not repeat.
const LINHA_ANOTEI = /^[\s*_>-]*(?:Anotei|Noted):/im;
export function anoteiDoTurno(m) {
  if (typeof m?.texto === 'string' && LINHA_ANOTEI.test(m.texto)) return [];
  const textos = (Array.isArray(m?.passos) ? m.passos : []).filter(p => p && p.ok !== false && typeof p.anotei === 'string' && p.anotei.trim()).map(p => p.anotei.trim().slice(0, 300));
  return [...new Set(textos)];
}

// A text step (the model writing between steps) and a pipeline stage divider never count.
const daTool = passos => (Array.isArray(passos) ? passos : []).filter(p => p && !p.texto && !p.divisor && !p.comentario && !p.reinicio);

export function fontesDoResumo(passos) {
  const feitos = daTool(passos);
  const fontes = [...new Set(feitos.map(p => fonteDoPasso(p.rotulo)).filter(Boolean))];
  if (!fontes.length) return feitos.length === 1 ? tx('1 passo') : tx`${feitos.length} passos`;
  if (fontes.length === 1) return fontes[0];
  if (fontes.length <= 3) return tx`${fontes.slice(0, -1).join(', ')} e ${fontes.at(-1)}`;
  return tx`${fontes.slice(0, 2).join(', ')} e mais ${fontes.length - 2}`;
}

export function estadoDoCartao({ passos, fim, parado, aprovacoes, pergunta, agora }) {
  const feitos = daTool(passos);
  if (!feitos.length) return null;
  if ((aprovacoes ?? []).some(a => a && situacaoDaAprovacao(a, agora).pendente)) return 'esperando';
  if (!fim && pergunta) return 'esperando';
  if (!fim) return 'trabalhando';
  if (parado) return 'parado';
  // The last step held by the approval request (waiting, accepted, refused) is not an error.
  const ultimo = feitos.at(-1);
  return ultimo.ok === false && !(ultimo.decisao ?? decisaoDoPasso(ultimo, aprovacoes, agora)) ? 'erro' : 'pronto';
}

export function tempoDoTurno(ms) {
  if (!Number.isFinite(ms)) return '';
  return ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))} s` : `${Math.round(ms / 60_000)} min`;
}
