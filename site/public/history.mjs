// Dashboard conversation list, newest on top (the server sorts by `atualizada`). conversation.js draws.
const conversaveis = (mensagens, max) => (mensagens ?? []).filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.texto === 'string').slice(-max);
// Model stays out: opening a conversation without stored model picks the default, and that is not its change.
const assinatura = (e, max) => JSON.stringify([e.projeto ?? null, conversaveis(e.mensagens, max).map(m => [m.role, m.texto])]);

// Archives the open conversation. Just opening and leaving changes nothing: without this the time became "now" and the
// server moved it to the top, while the list here left it in place. When it changes, goes to the top.
// `forcar`: the person switched model, effort or account by hand. That is its change, even with the same messages.
export function arquivar(itens, entrada, { maxItens, maxMsgs, forcar = false }) {
  const i = itens.findIndex(e => e.id === entrada.id);
  if (!forcar && i >= 0 && assinatura(itens[i], maxMsgs) === assinatura(entrada, maxMsgs)) return { itens, mudou: false };
  return { itens: [entrada, ...itens.filter(e => e.id !== entrada.id)].slice(0, maxItens), mudou: true };
}

// Conversation choices (model, effort, Claude account, project) the reloaded page must restore. The same
// formats the server accepts in ops/company/conversations.mjs: what does not match stays out and the default counts.
const MODELO = /^[a-z0-9.:/-]{1,80}$/i, CONTA = /^[a-z0-9][a-z0-9-]{0,30}$/, PROJETO = /^[a-z0-9][a-z0-9-]{0,40}$/;
function escolhasValidas({ modelo, esforco, conta, projeto } = {}) {
  return {
    ...(typeof modelo === 'string' && MODELO.test(modelo) && { modelo }),
    ...(typeof esforco === 'string' && MODELO.test(esforco) && { esforco }),
    ...(typeof conta === 'string' && CONTA.test(conta) && { contaClaude: conta }),
    ...(typeof projeto === 'string' && PROJETO.test(projeto) && { projeto }),
  };
}

// Turn going on on the server after F5: the adopted conversation returns with that turn's choices.
export const escolhasDoAndamento = (t) => escolhasValidas(t ?? {});

// Choice made in this tab and not yet written to the database (conversation without message, or first turn running). Counts only
// for the same conversation and if newer than the database's last write (`quando`); without `quando`, it is not even there.
export function escolhasGuardadas(guardadas, id, quando) {
  if (!guardadas || guardadas.id !== id || !Number.isFinite(guardadas.em)) return {};
  const doBanco = quando ? Date.parse(quando) : NaN;
  if (Number.isFinite(doBanco) && doBanco >= guardadas.em) return {};
  return escolhasValidas(guardadas);
}
