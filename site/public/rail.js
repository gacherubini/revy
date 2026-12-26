// Sidebar (rail.html): the person at foot (photo or initial, name, role, theme button) and the menu with screens outside the bar;
// collapse and reopen the bar (PC), the drawer (phone), New conversation and Ctrl K; the Agents group, with the open one's conversations.
import { tx } from './language.mjs';
import { agentesDaBarra, esperandoPorAgente, trabalhandoPorAgente } from '/list-bar.mjs';
import { cardId } from '/team-dismiss.mjs';
import { PERSONAGENS } from '/characters.mjs';
import { pegarRapido, registrarServiceWorker } from '/quick-fetch.mjs';
import { guardarTrilho } from '/stored-rail.mjs';
import { esquecer, lerJunto } from '/joined-reading.mjs';
import { ligarPilula } from '/update-pill.mjs';
import { definirTecnico } from '/preferences.mjs';
import { isMac, shortcut } from '/shortcut.mjs';
const botao = document.getElementById('eu-botao'), menu = document.getElementById('eu-menu');
const PAPEL = { dono: tx('Dono'), colaborador: tx('Colaborador') };

export function pintarAvatar(perfil, versao = '') {
  for (const av of document.querySelectorAll('.eu-av')) {
    // The ring in the color of the character the person chose on My profile (.tom-<personagem> in shell.css).
    av.classList.remove(...PERSONAGENS.map(p => 'tom-' + p));
    av.classList.add('tom-' + (PERSONAGENS.includes(perfil.companheiro) ? perfil.companheiro : 'revy'));
    if (perfil.foto) {
      const img = document.createElement('img');
      img.src = `/api/perfil/foto?pessoa=${encodeURIComponent(perfil.id)}${versao ? '&v=' + versao : ''}`; img.alt = '';
      av.replaceChildren(img);
    } else av.replaceChildren(document.createTextNode([...perfil.nome][0]?.toUpperCase() ?? '?'));
  }
  document.getElementById('eu-nome').textContent = perfil.nome.split(' ')[0];
  const papel = PAPEL[perfil.papel] ?? '';
  document.getElementById('eu-papel').textContent = papel;
  botao.setAttribute('aria-label', tx`${perfil.nome}: abrir menu`);
  guardarTrilho({ avatar: document.querySelector('.eu-av')?.innerHTML ?? '', tom: PERSONAGENS.includes(perfil.companheiro) ? perfil.companheiro : 'revy', nome: document.getElementById('eu-nome').textContent, papel });
}

function abrir(aberto, foco) {
  menu.hidden = !aberto; botao.setAttribute('aria-expanded', String(aberto));
  if (aberto && foco) menu.querySelector('[role=menuitem]')?.focus();
  if (!aberto && foco) botao.focus();
}
if (botao && menu) {
  // Items with a visibility attribute (data-dono...) stay on one HTML line, which the server edits; the role enters here.
  for (const el of menu.querySelectorAll('a:not([role]),button:not([role])')) el.setAttribute('role', 'menuitem');
  menu.addEventListener('click', e => { if (e.target.closest('a')) abrir(false, false); });
  botao.addEventListener('click', () => abrir(menu.hidden, false));
  botao.addEventListener('keydown', e => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); abrir(true, true); } });
  menu.addEventListener('keydown', e => {
    const itens = [...menu.querySelectorAll('[role=menuitem]')], i = itens.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); itens[(i + (e.key === 'ArrowDown' ? 1 : -1) + itens.length) % itens.length].focus(); }
    else if (e.key === 'Tab') abrir(false, false);
  });
  document.addEventListener('click', e => { if (!menu.hidden && !menu.contains(e.target) && !botao.contains(e.target)) abrir(false, false); });
  // Esc closes the menu from wherever focus is (on the button, after opening with mouse, or inside menu) and returns it to the button.
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !menu.hidden) { e.preventDefault(); abrir(false, true); } });
  // From the stored copy, avatar (and photo, which depends on id) comes at once; the new profile repaints if changed.
  const pintar = r => (r.ok ? r.json() : null).then(p => { if (p) { pintarAvatar(p); if (typeof p.tecnico === 'boolean') definirTecnico(p.tecnico); } }).catch(() => {});
  pegarRapido('/api/perfil', pintar).then(pintar).catch(() => {});
}

// Collapse applies to all pages: stays in browser and theme.js applies it before first paint. Collapsed, on
// computer, the bar becomes the icon strip and the same top button opens it again. On phone the bar is a drawer: the
// corner button opens it, and background, X and Esc close, keeping nothing.
const raiz = document.documentElement, MOVEL = matchMedia('(max-width:760px)');
const abrirBarra = document.getElementById('sb-abrir'), recolherBarra = document.getElementById('sb-recolher');
function pintarRecolher() {
  const fechada = raiz.classList.contains('sb-fechada'), rotulo = fechada ? tx('Abrir a barra') : tx('Recolher a barra');
  recolherBarra.setAttribute('aria-expanded', String(!fechada));
  recolherBarra.setAttribute('aria-label', rotulo); recolherBarra.title = rotulo;
}
function recolher(fechada) {
  raiz.classList.toggle('sb-fechada', fechada);
  try { localStorage.setItem('revy-barra', fechada ? 'fechada' : 'aberta'); } catch { /* holds only on this page */ }
  pintarRecolher();
}
function gaveta(aberta, { foco = true } = {}) {
  if (!aberta && !raiz.classList.contains('sb-gaveta')) return;
  raiz.classList.toggle('sb-gaveta', aberta);
  abrirBarra.setAttribute('aria-expanded', String(aberta));
  if (foco) (aberta ? document.getElementById('sb-nova') : abrirBarra).focus();
}
// New conversation: the Conversation page handles the event (new conversation with the open agent); outside it, Revy chat in new conversation.
function novaConversa() {
  gaveta(false, { foco: false });
  if (!document.dispatchEvent(new Event('revy-nova', { cancelable: true }))) return;
  location.href = '/conversa?nova=1';
}
// The HTML comes with Ctrl K: on a Mac, the button, its tip and what a screen reader says change to ⌘ K.
const newChat = document.getElementById('sb-nova');
if (newChat && isMac()) {
  newChat.title = tx('Nova conversa (⌘ K)'); newChat.setAttribute('aria-keyshortcuts', 'Meta+K');
  newChat.querySelector('kbd').textContent = shortcut('K');
}
if (abrirBarra && recolherBarra) {
  abrirBarra.setAttribute('aria-expanded', 'false');
  pintarRecolher();
  recolherBarra.addEventListener('click', () => recolher(!raiz.classList.contains('sb-fechada')));
  abrirBarra.addEventListener('click', () => gaveta(true));
  document.getElementById('sb-fechar').addEventListener('click', () => gaveta(false));
  document.getElementById('sb-fundo').addEventListener('click', () => gaveta(false));
  document.getElementById('sb-nova').addEventListener('click', novaConversa);
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') { e.preventDefault(); novaConversa(); }
    else if (e.key === 'Escape' && menu?.hidden !== false) gaveta(false);
    // Only read when asked for: the list of shortcuts is not worth a file on every page. `?` outside a field; the module checks the rest.
    else if (e.key === '?') import('/shortcuts.mjs').then((m) => { if (m.opensShortcuts(e, Boolean(document.querySelector('dialog[open]')))) m.openShortcuts(); }).catch(() => {});
  });
  MOVEL.addEventListener('change', () => gaveta(false, { foco: false }));
}

// Agents group: the Team list (only the owner reads /api/agentes; others see only Revy), with each one's signal. The Conversation
// page says which agent is open and hands over its conversation list (mostrarConversas), which lives below it.
// Outside Conversation no agent is open (the per-agent board only lights its own). First paint comes from the stored copy (rail-early.js), without open agent.
const listaAgentes = document.getElementById('sb-lista');
const SO_REVY = [{ id: 'revy', nome: tx('Revy'), personagem: 'revy' }];
const lidos = { agentes: null, esperando: {}, trabalhando: new Set() };
let aberta = null, caraDosAgentes = '';
// Clicking the open agent collapses or shows its conversations; the choice holds for other agents and is kept.
const CHAVE_RECOLHIDA = 'sb-convs-recolhida';
let recolhida = (() => { try { return localStorage.getItem(CHAVE_RECOLHIDA) === '1'; } catch { return false; } })();
function agenteNaBarra({ agente: a, sinal }) {
  const li = document.createElement('li'), link = document.createElement('a'), av = document.createElement('span'), img = document.createElement('img');
  const p = PERSONAGENS.includes(a.personagem) ? a.personagem : 'revy', nome = String(a.nome ?? a.id);
  li.className = `sb-ag cor-${p}`; li.dataset.id = a.id;
  link.className = 'sb-ag-link'; link.href = a.id === 'revy' ? '/conversa' : `/conversa?agente=${encodeURIComponent(a.id)}`;
  av.className = 'sb-av'; av.setAttribute('aria-hidden', 'true'); img.src = `/characters/${p}-face.png`; img.alt = ''; av.append(img);
  const n = document.createElement('span'); n.className = 'sb-ag-nome'; n.textContent = nome;
  link.append(av, n);
  // "Acts on its own" on: the small triangle beside the name.
  const so = a.autonomia === 'sozinho';
  if (so) {
    const t = document.createElement('span'); t.className = 'sb-so'; t.setAttribute('aria-hidden', 'true');
    t.innerHTML = '<svg viewBox="0 0 24 24"><path d="M12 3.2 2.4 20h19.2Z"/><path d="M12 10v4.6M12 17.4v.01"/></svg>';
    link.append(t);
  }
  const texto = sinal?.tipo === 'espera' ? tx`${sinal.n} ${sinal.n === 1 ? tx('pedido esperando') : tx('pedidos esperando')} o seu sim` : sinal ? 'trabalhando' : '';
  if (sinal) {
    const s = document.createElement('span'); s.className = 'sb-sinal'; s.dataset.sinal = sinal.tipo; s.setAttribute('aria-hidden', 'true');
    if (sinal.tipo === 'espera') s.textContent = String(sinal.n);
    link.append(s);
  }
  const dicas = [so && tx('age sozinho'), texto].filter(Boolean).join(', ');
  link.setAttribute('aria-label', dicas ? `${nome}, ${dicas}` : nome); link.title = dicas ? `${nome}: ${dicas}` : nome;
  li.append(link);
  return li;
}
// Puts the conversation list below the open agent. Moving a node takes its focus: who was focused there is again.
function encaixarConversas() {
  // A page of an agent not the Conversation (per-agent board): the server says which, in data-atual. Only lights.
  const atual = listaAgentes.dataset.atual;
  if (!aberta) { if (atual) [...listaAgentes.children].find((x) => x.dataset.id === atual)?.querySelector('.sb-ag-link')?.setAttribute('aria-current', 'true'); return; }
  const li = [...listaAgentes.children].find((x) => x.dataset.id === aberta.agente);
  for (const a of listaAgentes.querySelectorAll('.sb-ag-link[aria-current]')) { a.removeAttribute('aria-current'); a.removeAttribute('aria-expanded'); a.removeAttribute('aria-controls'); }
  if (!li) return;
  const link = li.querySelector('.sb-ag-link');
  link?.setAttribute('aria-current', 'true');
  link?.setAttribute('aria-expanded', String(!recolhida));
  if (aberta.caixa.id) link?.setAttribute('aria-controls', aberta.caixa.id);
  aberta.caixa.hidden = recolhida;
  if (aberta.caixa.parentElement === li) return;
  const foco = aberta.caixa.contains(document.activeElement) ? document.activeElement : null;
  li.append(aberta.caixa);
  foco?.focus({ preventScroll: true });
}
function pintarAgentes() {
  if (!listaAgentes) return;
  // Before the read, the stored stays (or only Revy); the conversation list already enters below its agent.
  const agentes = lidos.agentes ?? (listaAgentes.children.length ? null : SO_REVY);
  if (agentes) {
    const trabalhando = new Set(lidos.trabalhando);
    // The conversation page knows its turn before the server: for the open agent, what it says counts.
    if (aberta) { trabalhando.delete(aberta.agente); if (aberta.trabalhando) trabalhando.add(aberta.agente); }
    const itens = agentesDaBarra({ agentes, esperando: lidos.esperando, trabalhando });
    const cara = JSON.stringify(itens.map((x) => [x.agente.id, x.agente.nome, x.agente.personagem, x.sinal, x.agente.autonomia]));
    if (cara !== caraDosAgentes) {
      caraDosAgentes = cara;
      const foco = aberta?.caixa.contains(document.activeElement) ? document.activeElement : null;
      // A conversation list already below an agent does not leave with the old list. Without `aberta` it is from another
      // rail.js: a page stored from before a deploy cites one `?v=` and conversation.js imports another, and the browser
      // runs both. This one, not knowing the open agent, took the box along and Conversation lost the list (21 Dec 2026).
      const solta = aberta ? null : listaAgentes.querySelector(':scope > .sb-ag > .sb-convs-caixa');
      const dele = solta?.parentElement.dataset.id;
      listaAgentes.replaceChildren(...itens.map(agenteNaBarra));
      if (lidos.agentes) guardarTrilho({ agentes: listaAgentes.innerHTML });
      if (solta) [...listaAgentes.children].find((x) => x.dataset.id === dele)?.append(solta);
      encaixarConversas();
      foco?.focus({ preventScroll: true });
      return;
    }
  }
  encaixarConversas();
}
export function mostrarConversas({ agente, caixa, trabalhando = false }) { aberta = { agente, caixa, trabalhando }; pintarAgentes(); }
export function fecharBarra() { gaveta(false, { foco: false }); }
// The open agent does not reload the page: the click collapses or shows its conversations.
listaAgentes?.addEventListener('click', (e) => {
  const link = e.target.closest('.sb-ag-link');
  if (!link || !aberta || link.closest('.sb-ag')?.dataset.id !== aberta.agente || e.ctrlKey || e.metaKey || e.shiftKey) return;
  e.preventDefault();
  recolhida = !recolhida;
  try { localStorage.setItem(CHAVE_RECOLHIDA, recolhida ? '1' : '0'); } catch { /* private mode: holds only on this page */ }
  encaixarConversas();
});
// The click answers at once: the tapped item lights before the next screen arrives (from far it is hundreds of ms).
const barra = document.querySelector('.sb');
let acesos = null;
barra?.addEventListener('click', (e) => {
  const link = e.target.closest('a[href]');
  if (!link || e.defaultPrevented || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || link.target) return;
  acesos ??= [...barra.querySelectorAll('a[aria-current]')].map((a) => [a, a.getAttribute('aria-current')]);
  for (const a of barra.querySelectorAll('a[aria-current]')) a.removeAttribute('aria-current');
  link.setAttribute('aria-current', link.matches('.sb-ag-link') ? 'true' : 'page');
});
// Back returns the page as it was: the highlight returns too.
window.addEventListener('pageshow', (e) => {
  if (!e.persisted || !acesos) return;
  for (const a of barra.querySelectorAll('a[aria-current]')) a.removeAttribute('aria-current');
  for (const [a, valor] of acesos) a.setAttribute('aria-current', valor);
  acesos = null;
});
// Together with Conversation and bell: /api/agentes and /api/agente/andamento leave only once on opening (joined-reading.mjs).
const lerJson = (url) => lerJunto(url).then(async (r) => ({ status: r.status, corpo: r.ok ? await r.json() : null })).catch(() => ({ status: 0, corpo: null }));
let leitura = 0;
async function lerAgentes() {
  if (!listaAgentes || document.hidden) return;
  const vez = ++leitura;
  const [ag, pend, andamento] = await Promise.all(['/api/agentes', '/api/aprovacoes/pendentes', '/api/agente/andamento'].map(lerJson));
  if (vez !== leitura) return; // a newer read already left
  // 403 is a non-owner (only Revy); another failure leaves the last list.
  if (Array.isArray(ag.corpo?.agentes)) lidos.agentes = ag.corpo.agentes; else if (ag.status === 403) lidos.agentes = SO_REVY; else if (!lidos.agentes) return;
  // Waiting cards only exist with a pipeline agent in the list (module off removes pipeline from agents).
  const cards = lidos.agentes.some((a) => a.esteira !== undefined) ? await lerJson('/api/esteira/esperando') : { corpo: null };
  lidos.pendentes = pend.corpo?.aprovacoes; lidos.cards = cards.corpo?.itens;
  countWaiting();
  lidos.trabalhando = trabalhandoPorAgente(andamento.corpo?.andamento);
  pintarAgentes();
}
// Cards the Team page has just taken out leave the badge at once, also from a reading that started before the server knew.
const hiddenCards = new Set();
function countWaiting() {
  lidos.esperando = esperandoPorAgente({ agentes: lidos.agentes, pendentes: lidos.pendentes, cards: lidos.cards?.filter((c) => !hiddenCards.has(cardId(c))) });
}
document.addEventListener('revy-waiting', ({ detail }) => {
  hiddenCards[detail.hidden ? 'add' : 'delete'](detail.id);
  if (lidos.agentes) { countWaiting(); pintarAgentes(); }
});
lerAgentes();
setInterval(lerAgentes, 20_000);
document.addEventListener('visibilitychange', lerAgentes);
// Settings changed an agent's name or autonomy: the bar follows at once.
document.addEventListener('revy-agentes', () => { esquecer('/api/agentes'); lerAgentes(); });
registrarServiceWorker();
// The bar foot pill: app update ready, or new dashboard version (update-pill.mjs).
ligarPilula();
