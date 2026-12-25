// Decide an approval request, from the bell and the Team screen. The request path rules: on the dashboard the conversation decides
// (the browser sends "Approved: …" to the agent), so go to it; on Telegram and WhatsApp the server decides and resumes the agent.
import { tx } from './idioma.mjs';
import { semJson } from './resposta.mjs';
export const urlDaConversa = (a) => a.sessao ? `/conversa?abrir=${encodeURIComponent(a.sessao)}` : '/conversa';

export const maiuscula = (t) => { const x = String(t ?? ''); return x.charAt(0).toUpperCase() + x.slice(1); };
// Plain text (whoever shows it escapes): a collaborator request says who asked and through which agent; the rest keeps the title.
// The server sends pessoaNome/aprovadorNome (nomeDe); without them, the capitalized id.
export const tituloDoPedido = (p, nomeAgente) => p.aprovador ? tx`${p.pessoaNome || maiuscula(p.pessoa)} pediu pelo ${nomeAgente}: ${p.titulo || ''}` : (p.titulo || '');
export const quemDecide = (p) => p.aprovadorNome || maiuscula(p.aprovador);
// The card lines (To, Message...) for whoever decides outside the conversation: without them, the yes would be given blind (the
// personal WhatsApp send puts the recipient and whole text only here). Plain text; up to 6 lines.
export const linhasDoPedido = (p) => (Array.isArray(p.detalhes) ? p.detalhes : []).filter((d) => Array.isArray(d) && d.length === 2 && d.every((x) => typeof x === 'string')).slice(0, 6)
  .map(([r, v]) => [r.slice(0, 40), v.slice(0, r === 'Mensagem' ? 2000 : 200)]);

export function urlDaDecisao(a, decisao) {
  return `/conversa?abrir=${encodeURIComponent(a.sessao ?? '')}&aprov=${encodeURIComponent(a.id)}&decisao=${decisao}`;
}

// The click is noted in the tab, once only, and the conversation only decides with it. The address alone (a link that arrived in a message)
// opens the conversation with the card, without giving the "yes".
const CLIQUE = 'revy-decisao';
const anotarClique = (id, decisao) => { try { sessionStorage.setItem(CLIQUE, `${id} ${decisao}`); } catch { /* without storage: the person decides on the card */ } };
export function usarClique(id, decisao) {
  try { const v = sessionStorage.getItem(CLIQUE); sessionStorage.removeItem(CLIQUE); return v === `${id} ${decisao}`; } catch { return false; }
}

// A collaborator request (approver) always goes by POST: the owner does not open their conversation.
// Dashboard: navigates and returns { navegou: true }. Other paths: POST and returns { ok, erro }.
// `evento`: only for an accepted review (APPROVE or REQUEST_CHANGES); without it the submission is a comment.
// The dashboard restarted (deploy) and csrf changed: the 403 `codigo: 'csrf'` takes the new one (`pegarCsrf({ renovar: true })`) and
// sends again, once, like the conversation's `pedir`.
export async function decidirPedido(a, decisao, pegarCsrf, evento) {
  if (a.caminho === 'painel' && !a.aprovador) { anotarClique(a.id, decisao); location.href = urlDaDecisao(a, decisao); return { navegou: true }; }
  const corpo = JSON.stringify({ id: a.id, decisao, ...(evento && a.tipo === 'review' && decisao === 'aceitar' ? { evento } : {}) });
  const mandar = async (csrf) => { const r = await fetch('/api/aprovacoes/decidir', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Painel-CSRF': csrf }, body: corpo }); return { r, d: await r.json().catch(() => ({ erro: semJson(r.status) })) }; };
  let { r, d } = await mandar(await pegarCsrf());
  if (r.status === 403 && d.codigo === 'csrf') ({ r, d } = await mandar(await pegarCsrf({ renovar: true })));
  return { ok: r.ok, erro: d.erro };
}
