// Developer board: cards from /api/esteira/cards in three equal lanes (plus the finished ones, on request) (who acts now), the "Also running" line and the reread every 10 s.
// States and stages with owner names (Plan to approve, Do...); pipeline ids stay only in code.
import { locale, tx } from './language.mjs';
import { ondeDoCard, rotuloDaEtapa } from './pipeline-conversation.mjs';
import { pegarRapido } from './quick-fetch.mjs';
// Title, repo, account and reason (which may have command output) are outside text: always enter by textContent, never innerHTML.
const COLUNAS = [
  { id: 'voce', nome: tx('Com você'), vazio: tx('Nada esperando você.') },
  { id: 'trabalhando', nome: tx('Trabalhando'), vazio: tx('Ninguém trabalhando agora.') },
  { id: 'fila', nome: tx('Na fila'), vazio: tx('Fila vazia.') },
];
const COM_VOCE = ['spec-para-aprovar', 'travou', 'pr-pronta', 'conferir'];
const TRABALHANDO = ['grill', 'produto', 'fazendo'];
const FIM = ['feito', 'cancelado'];
const COLUNA_FIM = { id: 'feito', nome: tx('Terminados'), vazio: '' };
const ESTADO_FIM = { feito: tx('Feito'), cancelado: tx('Cancelado') };
const PERIODO = 10_000;

const $ = (id) => document.getElementById(id);
const el = (tag, classe, texto) => { const e = document.createElement(tag); if (classe) e.className = classe; if (texto !== undefined) e.textContent = texto; return e; };
const agente = new URLSearchParams(location.search).get('agente') || '';

function desde(valor) {
  const t = typeof valor === 'number' ? valor : Date.parse(valor);
  if (!Number.isFinite(t)) return '';
  const m = Math.max(0, Math.round((Date.now() - t) / 60000));
  return m < 1 ? tx('agora') : m < 60 ? tx`há ${m} min` : m < 1440 ? tx`há ${Math.round(m / 60)} h` : tx`há ${Math.round(m / 1440)} d`;
}

// Each unfinished card falls in exactly one column; unknown state goes to queue.
function colunaDoCard(c) {
  if (FIM.includes(c.estado)) return null;
  if (c.esperandoVoce === true || COM_VOCE.includes(c.estado)) return 'voce';
  if (TRABALHANDO.includes(c.estado)) return 'trabalhando';
  return 'fila';
}

// State line: { texto, tom, onda }
function estadoDoCard(c, coluna) {
  if (coluna === 'feito') return { texto: ESTADO_FIM[c.estado] ?? tx('Terminado'), tom: '' };
  if (coluna === 'voce') {
    if (c.estado === 'travou') return c.parado === true ? { texto: tx('Parado'), tom: 'aviso' } : { texto: tx('Travou'), tom: 'erro' };
    if (c.estado === 'pr-pronta') return { texto: tx('Pronto para revisar'), tom: 'ok' };
    if (c.estado === 'conferir') return { texto: tx('Conferir no ar'), tom: 'aviso' };
    if (c.estado === 'spec-para-aprovar') return { texto: tx('Plano para aprovar'), tom: 'aviso' };
    return { texto: tx('Fez uma pergunta'), tom: 'aviso' };
  }
  if (coluna === 'trabalhando') return { texto: c.etapa ? rotuloDaEtapa(c.etapa) : tx('Trabalhando'), tom: '', onda: true };
  const volta = c.retomarEm ? Date.parse(c.retomarEm) : NaN;
  if (Number.isFinite(volta) && volta > Date.now()) return { texto: tx`Volta às ${new Date(volta).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}`, tom: '' };
  return { texto: tx('Esperando a vez'), tom: '' };
}

let maxVoltas = 5;
const hrefDe = (c) => c.conversa ? `/conversa?${agente ? `agente=${encodeURIComponent(agente)}&` : ''}abrir=${encodeURIComponent(c.conversa)}` : '/conversa';
function quandoEl(c) { const q = el('span', 'quando', desde(c.atualizado)); q.dataset.t = String(c.atualizado ?? ''); return q; }

function cartao(c, coluna) {
  const a = el('a', 'card');
  a.dataset.estado = c.estado; a.dataset.numero = String(c.numero);
  a.href = hrefDe(c);
  const est = estadoDoCard(c, coluna);
  const linha = el('span', `estado${est.tom ? ` ${est.tom}` : ''}`);
  if (est.onda) linha.append(el('span', 'rec'));
  linha.append(el('span', 'estado-t', est.texto));
  a.append(linha, el('span', 'titulo', c.titulo ?? ''));
  if (c.estado === 'travou' && c.motivo) a.append(el('p', 'motivo', c.motivo));
  // A card without repo waits for the answer to the repo question, in its conversation. The owner/repo slug only in the tip.
  const onde = ondeDoCard(c), repo = el('span', onde.texto ? 'repo' : 'repo sem-repo', onde.texto ?? tx('Onde: a escolher'));
  if (onde.dica) repo.title = onde.dica;
  const rodape = el('span', 'rodape'), esq = el('span', 'esq');
  esq.append(repo);
  if (Number.isFinite(c.volta) && c.volta > 0) esq.append(el('span', 'volta', tx`volta ${c.volta} de ${maxVoltas}`));
  // DeepSeek uses no account: the card says the model, never the personal account.
  esq.append(el('span', 'conta', /^claude-code-/.test(c.modelo ?? '') ? c.modeloNome || 'DeepSeek' : c.conta || 'pessoal'));
  rodape.append(esq);
  if (desde(c.atualizado)) rodape.append(quandoEl(c));
  a.append(rodape);
  return a;
}

let cards = null; // the last good board: a failing reread does not erase it
let outros = null; // what runs outside the cards: { itens } or { falhou: true }
let assinatura = '';
let terminadosAberto = false; // closed on each visit

function desenhar() {
  const alvo = $('colunas');
  $('quadro-osso').hidden = true;
  $('quadro-vazio').hidden = !(cards && cards.length === 0);
  const lista = cards ?? [];
  const fim = lista.filter((c) => FIM.includes(c.estado));
  const botao = $('terminados-botao');
  botao.hidden = fim.length === 0; $('terminados-n').textContent = fim.length ? String(fim.length) : '';
  const ver = terminadosAberto && fim.length > 0;
  botao.setAttribute('aria-expanded', String(ver));
  const nova = JSON.stringify([lista, ver, maxVoltas]);
  // Same data: does not rebuild the tree (focus and scroll stay); only "3 min ago" advances.
  if (nova === assinatura) { for (const q of document.querySelectorAll('.quando[data-t]')) q.textContent = desde(Number.isNaN(Number(q.dataset.t)) ? q.dataset.t : Number(q.dataset.t)); return; }
  assinatura = nova;
  const foco = document.activeElement?.closest?.('#colunas a.card'), chaveFoco = foco?.dataset.numero ?? null;
  const rolagem = new Map([...alvo.querySelectorAll('.coluna')].map((s) => [s.dataset.coluna, s.scrollTop]));
  alvo.replaceChildren();
  alvo.hidden = lista.length === 0;
  if (lista.length) {
    const porColuna = Object.fromEntries([...COLUNAS, COLUNA_FIM].map((c) => [c.id, []]));
    for (const c of lista) { const k = colunaDoCard(c) ?? 'feito'; porColuna[k].push(c); }
    const tudoVazio = COLUNAS.every((c) => porColuna[c.id].length === 0);
    alvo.dataset.tudoVazio = String(tudoVazio);
    alvo.dataset.quatro = String(ver);
    for (const col of ver ? [...COLUNAS, COLUNA_FIM] : COLUNAS) {
      const itens = porColuna[col.id];
      const sec = el('section', 'coluna'); sec.dataset.coluna = col.id; sec.setAttribute('aria-label', col.nome);
      if (!itens.length) sec.dataset.vazia = 'true';
      const h = el('h2'); h.append(el('span', '', col.nome)); if (itens.length) h.append(el('span', 'n', String(itens.length)));
      sec.append(h);
      if (itens.length) for (const c of itens) sec.append(cartao(c, col.id)); else sec.append(el('p', 'vazio', col.vazio));
      alvo.append(sec);
    }
    for (const sec of alvo.querySelectorAll('.coluna')) sec.scrollTop = rolagem.get(sec.dataset.coluna) ?? 0;
  }
  if (chaveFoco) document.querySelector(`#colunas a.card[data-numero="${CSS.escape(chaveFoco)}"]`)?.focus({ preventScroll: true });
}

function desenharOutros() {
  const p = $('vps-linha');
  if (!cards) return; // the line is below the lanes: enters with them or after
  if (!outros || (!outros.falhou && !outros.itens.length)) { p.hidden = true; p.textContent = ''; return; }
  p.hidden = false;
  p.textContent = outros.falhou ? tx('Não deu para ler o que está rodando.') : tx`Também rodando: ${outros.itens.map((i) => `${i.titulo}${i.desde ? ` (${i.desde})` : ''}`).join(', ')}`;
}

function lerOutros(v) {
  if (!v) return { falhou: true };
  // A card conversation already appears as card; here only what has no card.
  const itens = [...(v.conversas ?? []).filter((c) => c.card === undefined).map((c) => ({ titulo: (c.texto || tx('Conversa')).slice(0, 60), desde: desde(c.desde) })),
    ...(v.rotinas ?? []).map((r) => ({ titulo: tx`Rotina ${r.cron ?? r.sessao ?? ''}`.trim(), desde: desde(r.criada) }))];
  return { itens };
}

async function pegar(url, aoAtualizar) {
  return lerResposta(await (aoAtualizar ? pegarRapido(url, (r) => lerResposta(r).then(aoAtualizar, () => {})) : fetch(url, { cache: 'no-store' })));
}
async function lerResposta(r) {
  if (r.status === 404) throw Object.assign(new Error(tx('O Desenvolvedor está desligado neste painel.')), { desligado: true });
  if (!r.ok) throw new Error(tx`O painel respondeu ${r.status}.`);
  return r.json();
}

let lendo = false;
// `guardado`: the first read opens from what the browser kept (quick-fetch.mjs) and the network board redraws behind;
// 10 s rereads always go to network. Cards enter the screen as they arrive: "Also running" reads the machine
// processes, takes longer and enters after, on its line, without rebuilding lanes.
async function ler(guardado = false) {
  if (lendo) return; lendo = true;
  const comCards = (d) => { cards = Array.isArray(d.cards) ? d.cards : []; $('quadro-erro').hidden = true; desenhar(); desenharOutros(); $('quadro-status').textContent = ''; $('quadro').removeAttribute('aria-busy'); };
  const comOutros = (d) => { outros = lerOutros(d); desenharOutros(); };
  const lendoOutros = pegar('/api/esteira/vps', guardado && comOutros).catch(() => null).then(comOutros);
  try {
    comCards(await pegar('/api/esteira/cards' + (agente ? `?agente=${encodeURIComponent(agente)}` : ''), guardado && comCards));
  } catch (e) {
    $('quadro-osso').hidden = true;
    $('quadro-erro-texto').textContent = e?.message || tx('O painel não respondeu.');
    $('quadro-erro').hidden = false;
    $('quadro-status').textContent = tx('Não deu para ler o quadro.');
    $('quadro').removeAttribute('aria-busy');
    lendo = false; return; // Try again does not wait for the other read
  }
  await lendoOutros; lendo = false; // the next reread waits for both
}

// Reread every 10 s only with the tab in view; hidden or left, the clock stops.
let relogio = null;
function agendar() { parar(); if (!document.hidden) relogio = setTimeout(async () => { relogio = null; await ler(); agendar(); }, PERIODO); }
function parar() { if (relogio !== null) { clearTimeout(relogio); relogio = null; } }
document.addEventListener('visibilitychange', () => { if (document.hidden) parar(); else { ler().then(agendar); } });
addEventListener('pagehide', parar);
addEventListener('pageshow', (e) => { if (e.persisted && !document.hidden) { ler().then(agendar); } });

$('terminados-botao').addEventListener('click', () => { terminadosAberto = !terminadosAberto; desenhar(); });
$('quadro-tentar').addEventListener('click', () => ler());

// The agent name and cards go together (before, the board waited for the agent to only then ask for cards).
(async () => {
  const doAgente = (d) => {
    const a = d.agentes?.[0];
    if (a?.nome) document.title = tx`Quadro · ${a.nome}`;
    const v = a?.esteira?.freios?.voltas; if (Number.isInteger(v) && v > 0) maxVoltas = v;
  };
  const comNome = (d) => { doAgente(d); if (cards) desenhar(); }; // the rounds enter the drawing: redraws if the board is already on screen
  const nome = agente ? pegar(`/api/agentes?id=${encodeURIComponent(agente)}`, comNome).then(comNome).catch(() => { /* the board holds without the name and with the default 5 rounds */ }) : null;
  if (agente) $('quadro-voltar').href = `/conversa?agente=${encodeURIComponent(agente)}`;
  await Promise.all([nome, ler(true)]); agendar();
})();
