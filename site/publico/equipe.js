// Team screen: Revy on top, others in a list, one line each (GET /api/agentes, owner only), and what waits for "yes" (GET /api/aprovacoes/pendentes).
import { tx, txDado, txHtml } from './idioma.mjs';
import { avatarHtml, ajustarAvatares, FAZ_REVY, PERSONAGENS } from '/personagens.mjs';
import { decidirPedido, urlDaConversa, tituloDoPedido, quemDecide, linhasDoPedido } from '/decidir-aprovacao.mjs';
import { eAlerta, eventosDoPedido, rotulosDoPedido } from '/pedido-rotulos.mjs';
import { abrirReview, temReview } from '/review-popup.mjs';
import { linkDaPR } from '/link-pr.mjs';
import { esperarTela, ocupar } from '/espera.mjs';
import { organizar, resumo } from '/equipe-lista.mjs';
import { linkSeguro } from '/sino-itens.mjs';
import { pegarRapido, csrfDaRede } from '/pegar-rapido.mjs';
import { lerJunto } from '/leitura-junta.mjs';
import { trabalhandoPorAgente } from '/barra-lista.mjs';
import { caughtUpScene } from '/caught-up.mjs';
import { cardId, teamKey, teamVersion } from '/team-dismiss.mjs';
import { enviar } from '/agente-api.mjs';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const SO_REVY = [{ id: 'revy', nome: tx('Revy'), personagem: 'revy', faz: tx(FAZ_REVY), contas: [] }];

const ENGRENAGEM = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2Z"/><circle cx="12" cy="12" r="3"/></svg>';

const CROSS = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';

const SETA = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14m-6-6 6 6-6 6"/></svg>';
const MAIS = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
const cor = (a) => `cor-${PERSONAGENS.includes(a.personagem) ? a.personagem : 'revy'}`;

// One line per agent (Revy, bigger, on top): face, name and role, last message, state and time (Revy, without role or time). The conversation
// link and the gear link are siblings, never one inside another. A waiting request beats "Working" (pintarTrabalho only toggles the class).
function linha(a, n, { destaque = false, configurar = true, agora }) {
  const r = resumo(a, agora);
  const papel = !destaque && typeof a.papel === 'string' && a.papel ? `<span class="eq-papel">${esc(a.papel)}</span>` : '';
  const estado = n
    ? txHtml`<span class="eq-cracha"><span class="eq-conta" aria-hidden="true">${n}</span><span class="so-leitor">${n} ${n === 1 ? tx('pedido esperando') : tx('pedidos esperando')} você</span></span><span class="eq-diz" aria-hidden="true">${tx('Esperando você')}</span>`
    : `<span class="eq-trabalha"><span class="eq-diz">${tx('Trabalhando')}</span></span>`;
  const hora = r.hora && !destaque ? `<time class="eq-hora" datetime="${esc(r.quando)}">${esc(r.hora)}</time>` : '';
  const engrenagem = configurar ? txHtml`<a class="eq-config" href="/agente?id=${encodeURIComponent(a.id)}" aria-label="Configurar ${esc(a.nome)}" title="Configurar">${ENGRENAGEM}</a>` : '';
  const dentro = `<a class="eq-link" href="/conversa?agente=${encodeURIComponent(a.id)}">${avatarHtml(a, destaque ? 80 : 46, 'deco')}<span class="eq-nome"><b>${esc(a.nome)}</b>${papel}</span><span class="eq-previa">${esc(r.texto)}</span><span class="eq-estado">${estado}</span>${hora}</a>${engrenagem}`;
  return destaque ? `<div class="eq-item eq-revy ${cor(a)}" data-id="${esc(a.id)}">${dentro}</div>` : `<li class="eq-item ${cor(a)}" data-id="${esc(a.id)}">${dentro}</li>`;
}

// Without any agent besides Revy, the list invites to create the first (only the owner creates).
const CONVITE = txHtml`<a class="eq-criar" href="/agentes/novo"><span class="eq-criar-ico">${MAIS}</span><b>Criar um agente</b></a>`;
const ERRO = txHtml('<div class="eq-erro" role="alert"><p>Não deu para carregar a equipe.</p><button type="button" class="acao pri" id="eq-de-novo">Tentar de novo</button></div>');

// Two parts: Revy on top and others in the list (loose first, without title, then groups). `medidas` says how many
// lines, parts and titles there are: CSS divides the window height by them (equipe.css, --lh).
function listaHtml(agentes, contagem, agora, { configurar, falhou }) {
  const { revy, soltos, grupos } = organizar(agentes);
  const l = (a, extra) => linha(a, contagem[a.id] || 0, { configurar, agora, ...extra });
  const lista = (soltos.length ? `<ul class="eq-lista">${soltos.map((a) => l(a)).join('')}</ul>` : '')
    + grupos.map((g, i) => `<section class="eq-grupo" aria-labelledby="eq-g${i}"><h2 id="eq-g${i}">${esc(g.nome)}</h2><ul class="eq-lista">${g.agentes.map((a) => l(a)).join('')}</ul></section>`).join('');
  return {
    revy: revy ? l(revy, { destaque: true }) : '', time: falhou ? ERRO : lista || (configurar ? CONVITE : ''),
    medidas: { linhas: Math.max(1, agentes.length - 1), partes: grupos.length + (soltos.length ? 1 : 0), titulos: grupos.length },
  };
}

// The three reads open from the stored copy (pegar-rapido.mjs) and, if the network brings something else, `aoAtualizar` gets the new.
// `ler(response)` becomes the screen value; network failure is `falha`.
async function leitura(url, ler, falha, aoAtualizar) {
  try { return await ler(await pegarRapido(url, (r) => ler(r).catch(() => falha).then(aoAtualizar))); } catch {}
  return falha;
}
// 403 is the collaborator (sees only Revy); another failure is read error, which the list shows with "Try again".
const agentes = (aoAtualizar = () => {}) => leitura('/api/agentes', async (r) => {
  if (r.ok) return { lista: (await r.json()).agentes, falhou: false };
  return { lista: SO_REVY, falhou: r.status !== 403 };
}, { lista: SO_REVY, falhou: true }, aoAtualizar);

const pendentes = (aoAtualizar) => leitura('/api/aprovacoes/pendentes', async (r) => {
  if (r.ok) return (await r.json()).aprovacoes.filter((p) => p.expira > Date.now());
  return [];
}, [], aoAtualizar);

// Developer cards waiting for the owner. Module off (404), collaborator (403) or network down: nothing to show.
const esperandoCards = (aoAtualizar) => leitura('/api/esteira/esperando', async (r) => (r.ok ? (await r.json()).itens ?? [] : []), [], aoAtualizar);
const FRASE_CARD = { aprovar: tx('Aprovar spec'), pergunta: tx('Responder pergunta'), travou: tx('Travou'), conferir: tx('Conferir no ar'), comentario: tx('Comentário na PR') };

function quando(ms) {
  const m = Math.max(0, Math.round((Date.now() - ms) / 60000));
  return m < 1 ? tx('agora') : m < 60 ? tx`há ${m} min` : tx`há ${Math.round(m / 60)} h`;
}

// The csrf never comes from the stored copy: it is the network's (pegar-rapido.mjs).
const pegarCsrf = csrfDaRede;

// Without a connected model the team opens the same, but the panel says what is missing instead of failing on the first conversation.
{
  const avisar = async (r) => {
    try {
      const dados = await r.json();
      const aviso = document.getElementById('sem-modelo'), texto = dados.agente?.aviso;
      if (!aviso) return;
      aviso.textContent = texto ?? ''; aviso.hidden = !texto;
      // As in chat: the button opens the wizard at the step that solves (only the owner gets avisoPasso).
      const passo = dados.agente?.avisoPasso;
      if (texto && ['claude', 'deepseek'].includes(passo)) { const a = document.createElement('a'); a.className = 'aviso-acao'; a.href = `/configuracoes?passo=${passo}`; a.textContent = tx('Conectar'); aviso.append(' ', a); }
    } catch {}
  };
  pegarRapido('/api/agente', avisar).then(avisar).catch(() => {});
}

const time = document.getElementById('equipe'), paginaRevy = document.getElementById('revy'), espera = document.getElementById('espera');
const ladoEspera = espera.closest('aside'), ossoTime = time.querySelector('.osso-tela').cloneNode(true);
// What arrives from the network after the stored copy enters here and the screen redraws. The network may arrive before the other
// reads: then the new value stays (`ja`) and drawing waits for the screen to be ready.
let lista, falhou, abertas, doQuadro, pronto = false;
const ja = {};
const novo = (k, f) => (v) => { ja[k] = true; f(v); if (pronto) { receber(); desenhar(); } };
const [primeira, todas, cards] = await esperarTela(() => Promise.all([
  agentes(novo('agentes', (v) => { ({ lista, falhou } = v); })),
  pendentes(novo('pendentes', (v) => { abertas = v; })),
  esperandoCards(novo('cards', (v) => { doQuadro = v; })),
]));
if (!ja.agentes) ({ lista, falhou } = primeira);
if (!ja.pendentes) abertas = todas;
if (!ja.cards) doQuadro = cards;
let porId, soColaborador, caughtUp;
// Cards taken out here, before the server's mark arrives with a new reading.
const hidden = new Set();
// Only the owner creates agent (and configures). With none besides Revy, the list invitation is the button, and the top one vanishes.
function receber() {
  porId = Object.fromEntries(lista.map((a) => [a.id, a]));
  soColaborador = lista === SO_REVY;
  document.getElementById('novo-agente').hidden = soColaborador || lista.length < 2;
}
receber();
const dono = (p) => p.agente || 'revy';
// Board cards belong to the pipeline agent (the Developer): count in its badge and take its face.
const daEsteira = () => lista.find((a) => a.esteira !== undefined);

// Who has a running turn: the same read as the sidebar, without redrawing the list (focus stays where it is).
let trabalhando = new Set();
function pintarTrabalho() { for (const e of document.querySelectorAll('.eq-item')) e.classList.toggle('trabalhando', trabalhando.has(e.dataset.id)); }
async function lerTrabalho() {
  if (document.hidden) return;
  try { const r = await lerJunto('/api/agente/andamento'); if (r.ok) { trabalhando = trabalhandoPorAgente((await r.json()).andamento); pintarTrabalho(); } } catch { /* no network: stays as it was */ }
}

function desenhar() {
  const contagem = {}, dev = daEsteira();
  for (const p of abertas) contagem[dono(p)] = (contagem[dono(p)] || 0) + 1;
  const cards = doQuadro.filter((i) => i && FRASE_CARD[i.tipo] && !i.dismissed && !hidden.has(cardId(i)));
  if (dev && cards.length) contagem[dev.id] = (contagem[dev.id] || 0) + cards.length;
  const html = listaHtml(lista, contagem, new Date(), { configurar: !soColaborador, falhou });
  paginaRevy.innerHTML = html.revy; time.innerHTML = html.time;
  for (const [k, v] of Object.entries(html.medidas)) time.style.setProperty(`--${k}`, v);
  pintarTrabalho();
  const cardsEsperando = cards.map((i) => {
    const a = document.createElement('a');
    a.className = `aviso card-esperando${dev ? ` ${cor(dev)}` : ' sem-rosto'}`; const link = linkSeguro(i.link); a.href = link ?? `/conversa?abrir=${encodeURIComponent(i.conversa ?? '')}`;
    const q = document.createElement('div'); q.className = 'q';
    if (dev) {
      a.insertAdjacentHTML('beforeend', avatarHtml(dev, 44, 'deco'));
      const quem = document.createElement('div'), nome = document.createElement('strong');
      quem.className = 'quem'; nome.textContent = dev.nome; quem.append(nome); q.append(quem);
    }
    const frase = i.tipo === 'aprovar' && i.comTela === true ? tx('Aprovar spec e tela') : FRASE_CARD[i.tipo];
    const p = document.createElement('p'); p.textContent = `${frase}: ${i.titulo ?? ''}`;
    const ir = document.createElement('span'); ir.className = 'ir'; ir.innerHTML = link ? tx`Abrir a tarefa${SETA}` : tx`Abrir conversa${SETA}`;
    q.append(p, ir); a.append(q);
    // The × is a sibling of the link, never inside it.
    const item = document.createElement('div'), off = document.createElement('button');
    item.className = 'card-item'; item.dataset.card = cardId(i);
    off.type = 'button'; off.className = 'card-off'; off.dataset.dismiss = cardId(i); off.setAttribute('aria-label', tx`Tirar daqui: ${i.titulo ?? ''}`);
    off.innerHTML = CROSS;
    item.append(a, off); return item;
  });
  const pedidosHtml = abertas.length ? abertas.map((p) => {
    const a = porId[dono(p)] ?? { id: 'revy', nome: tx('Agente apagado'), personagem: 'revy' };
    const alheio = Boolean(p.aprovador); // a collaborator request: the owner decides, and they do not open the other's conversation (the delegated agent one, `delegado`, also has no open conversation here)
    const aguarda = alheio && soColaborador; // the collaborator sees their own request; deciding would give 403
    const titulo = tituloDoPedido(p, a.nome);
    const { sim, nao } = rotulosDoPedido(p);
    const acoes = aguarda ? txHtml`<small>Esperando ${esc(quemDecide(p))} decidir</small>` : `<button type="button" class="acao pri" data-id="${esc(p.id)}" data-d="aceitar">${esc(sim)}</button>${eventosDoPedido(p).map((e) => `<button type="button" class="acao" data-id="${esc(p.id)}" data-d="aceitar" data-e="${esc(e.evento)}">${esc(e.rotulo)}</button>`).join('')}<button type="button" class="acao" data-id="${esc(p.id)}" data-d="recusar">${esc(nao)}</button>`;
    const conversa = aguarda || alheio || p.caminho === 'delegado' ? '' : txHtml`<a class="acao fantasma" href="${esc(urlDaConversa(p))}">Abrir conversa</a>`;
    // Review: the card says only which PR; text and decisions are in the popup (buttons stay on the line, hidden,
    // and the popup footer clicks them). Without "Open conversation": the routine has no conversation explaining the review.
    if (temReview(p) && !aguarda) {
      const linhas = new Map(linhasDoPedido(p));
      const n = Number(linhas.get('Comentários'));
      const resumo = [linhas.get('PR'), Number.isInteger(n) && n > 0 ? tx`${n} ${n === 1 ? tx('comentário') : tx('comentários')} no código` : null].filter(Boolean).join(', ');
      const ocultos = acoes.replace(/<button /g, '<button hidden ');
      // The PR link only from the stored repository and number (link-pr.mjs), as text beside "See review".
      const pr = linkDaPR(p.review?.slug, p.review?.numero);
      const github = pr ? txHtml`<a class="acao fantasma" href="${esc(pr)}" target="_blank" rel="noopener noreferrer">Abrir no GitHub</a>` : '';
      return txHtml`<section class="aviso ${cor(a)}" aria-label="Pedido de ${esc(a.nome)}">${avatarHtml(a, 44)}<div class="q"><div class="quem"><strong>${esc(a.nome)}</strong><small>${quando(p.criado)}</small></div><p>${esc(titulo)}</p>${resumo ? `<small class="pedido-resumo">${esc(resumo)}</small>` : ''}${typeof p.review?.explicacao === 'string' && p.review.explicacao.trim() ? `<p class="pedido-explica">${esc(p.review.explicacao)}</p>` : ''}<div class="acoes"><button type="button" class="acao pri" data-ver="${esc(p.id)}">Ver review</button>${github}${ocultos}</div></div></section>`;
    }
    // Merge and test release: the row that warns stands out, and the pull request opens on GitHub.
    // Here only what decides: the chat and the bell show the rest.
    const linhas = linhasDoPedido(p).filter(([r]) => !p.pr || ['Autor', 'Resumo', 'Testes', 'Atenção'].includes(r));
    const marca = (r) => (eAlerta(p, r) ? ' class="alerta"' : ''), pr = p.pr ? linkDaPR(p.pr.slug, p.pr.numero) : null;
    const noGitHub = pr ? txHtml`<a class="acao fantasma" href="${esc(pr)}" target="_blank" rel="noopener noreferrer">Abrir no GitHub</a>` : '';
    return txHtml`<section class="aviso ${cor(a)}" aria-label="Pedido de ${esc(a.nome)}">${avatarHtml(a, 44)}<div class="q"><div class="quem"><strong>${esc(a.nome)}</strong><small>${quando(p.criado)}</small></div><p>${esc(p.pr ? txDado(titulo) : titulo)}</p>${linhas.length ? `<dl class="pedido-linhas">${linhas.map(([r, v]) => `<dt${marca(r)}>${esc(p.pr ? txDado(r) : r)}</dt><dd${marca(r)}>${esc(v)}</dd>`).join('')}</dl>` : ''}${temReview(p) && !aguarda ? txHtml`<button type="button" class="ver-review" data-ver="${esc(p.id)}">Ver review</button>` : ''}<div class="acoes">${acoes}${noGitHub}${conversa}</div></div></section>`;
  }).join('') : '';
  const total = abertas.length + cardsEsperando.length, n = document.getElementById('espera-n');
  if (total) { espera.innerHTML = pedidosHtml; espera.append(...cardsEsperando); }
  // Nothing to decide: the picture stays in place across redraws, so it is not built or animated again.
  else { caughtUp ??= caughtUpScene(); if (caughtUp.element.parentNode !== espera) espera.replaceChildren(caughtUp.element); }
  // A scene that left before arriving does not replay its entrance later.
  if (total) caughtUp?.element.classList.remove('rise');
  n.hidden = !total; n.textContent = total; n.setAttribute('aria-label', `${total} ${total === 1 ? tx('pedido') : tx('pedidos')}`);
  ladoEspera.classList.toggle('quieto', !total);
  ajustarAvatares();
}
desenhar();
pronto = true;
lerTrabalho();
setInterval(lerTrabalho, 20_000);
document.addEventListener('visibilitychange', lerTrabalho);

// Read error: "Try again" reads the team again, with the skeleton in place while waiting.
time.addEventListener('click', async (ev) => {
  if (!ev.target.closest('#eq-de-novo')) return;
  time.prepend(ossoTime.cloneNode(true)); time.setAttribute('aria-busy', 'true');
  ({ lista, falhou } = await esperarTela(agentes));
  receber(); desenhar();
});

// ×: only hides the card (the bell's store, a key of its own). It leaves at once and comes back if the server refuses.
function setHidden(id, on) {
  hidden[on ? 'add' : 'delete'](id);
  document.dispatchEvent(new CustomEvent('revy-waiting', { detail: { id, hidden: on } }));
  desenhar();
}
const offButtons = () => [...espera.querySelectorAll('button[data-dismiss]')];
espera.addEventListener('click', async (ev) => {
  const b = ev.target.closest('button[data-dismiss]'); if (!b) return;
  const id = b.dataset.dismiss, card = doQuadro.find((i) => cardId(i) === id), at = offButtons().indexOf(b);
  setHidden(id, true);
  const next = offButtons()[at];
  if (next) next.focus(); else { ladoEspera.tabIndex = -1; ladoEspera.focus({ preventScroll: true }); }
  if (caughtUp?.element.isConnected) caughtUp.rise();
  let error;
  try { await enviar('/api/sino/dispensar', pegarCsrf, { itens: [{ chave: teamKey(card.numero), versao: teamVersion(card.atualizado) }] }); } catch (e) { error = e.message; }
  // The copy kept for the next opening is refreshed, so the card does not flash back.
  if (!error) return void pegarRapido('/api/esteira/esperando').catch(() => {});
  setHidden(id, false);
  const item = [...espera.querySelectorAll('.card-item')].find((e) => e.dataset.card === id); if (!item) return;
  const line = document.createElement('span'); line.className = 'erro'; line.setAttribute('role', 'alert'); line.textContent = error;
  item.append(line); item.querySelector('button').focus();
});

// "See review": the popup with the whole text; the footer clicks the line buttons, which fall in the handler below.
espera.addEventListener('click', (ev) => {
  const ver = ev.target.closest('button[data-ver]'); if (!ver) return;
  const id = ver.dataset.ver, pedido = abertas.find((p) => p.id === id); if (!pedido) return;
  const daLinha = () => [...espera.querySelectorAll('.acoes button[data-id]')].filter((x) => x.dataset.id === id);
  abrirReview(pedido, { de: ver, botoes: daLinha });
});
espera.addEventListener('click', (ev) => {
  const b = ev.target.closest('button[data-id]'); if (!b) return;
  // Decided in the review popup, the line button is hidden: "See review" shows the wait.
  const visivel = b.hidden ? b.closest('.acoes').querySelector('button[data-ver]') ?? b : b;
  ocupar(visivel, tx('Enviando…'), () => decidir(b));
});
async function decidir(b) {
  const irmaos = b.closest('.acoes').querySelectorAll('button'); irmaos.forEach((x) => { x.disabled = true; });
  const q = b.closest('.q'); q.querySelector('.erro')?.remove();
  const falhou = (texto) => { irmaos.forEach((x) => { x.disabled = false; }); const e = document.createElement('span'); e.className = 'erro'; e.setAttribute('role', 'alert'); e.textContent = texto; q.append(e); };
  try {
    const pedido = abertas.find((p) => p.id === b.dataset.id);
    const r = await decidirPedido(pedido ?? { id: b.dataset.id }, b.dataset.d, pegarCsrf, b.dataset.e);
    if (r.navegou) return; // a dashboard request: the conversation decides and the agent resumes there
    if (!r.ok) return falhou(r.erro || tx('Não foi possível concluir.'));
    abertas = abertas.filter((p) => p.id !== b.dataset.id); desenhar();
    // Only the answer given here brings the sun or moon up; opening the page does not.
    if (caughtUp?.element.isConnected) caughtUp.rise();
  } catch { falhou(tx('O painel não respondeu.')); }
}
