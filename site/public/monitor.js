// Monitor (/monitor, owner only): tab and filters live in the address (?aba=erros&periodo=30&agente=revy&dia=…). Overview
// reads /api/monitor, Errors reads /api/monitor/erros, and Consumption, Health and Activity read /api/estado. Changing a filter leaves the
// previous numbers on screen, dimmed, until the new arrive.
import { lerJunto } from './joined-reading.mjs';
import { ler } from '/settings-parts.mjs';
import { tx } from './language.mjs';
import { criarGeral } from '/monitor-overview.mjs';
import { criarErros, FONTE_VALIDA } from '/monitor-errors.mjs';
import { criarEstado } from '/monitor-state.mjs';
import { criarPassos } from '/monitor-steps.mjs';
import { esconderDica } from '/monitor-chart.mjs';
import { h } from '/monitor-parts.mjs';

const $ = (id) => document.getElementById(id);
const ABAS = ['geral', 'erros', 'consumo', 'saude', 'atividade'], PERIODOS = [1, 7, 30], DO_ESTADO = new Set(['consumo', 'saude', 'atividade']);
const FOLHAS = ['mo-ossos', 'mo-falha', 'mo-geral', 'mo-erros', 'mo-estado'];

function doEndereco() {
  const q = new URLSearchParams(location.search), periodo = Number(q.get('periodo')), dia = q.get('dia'), certo = PERIODOS.includes(periodo) ? periodo : 7;
  return {
    aba: ABAS.includes(q.get('aba')) ? q.get('aba') : 'geral', periodo: certo, agente: q.get('agente') || null, medida: q.get('medida') || 'n', tabela: q.get('ver') === 'tabela',
    dia: certo !== 1 && /^\d{4}-\d{2}-\d{2}$/.test(dia ?? '') ? dia : null, fonte: FONTE_VALIDA.has(q.get('fonte')) ? q.get('fonte') : null,
  };
}
function noEndereco(s) {
  const q = new URLSearchParams();
  if (s.aba !== 'geral') q.set('aba', s.aba);
  if (s.periodo !== 7) q.set('periodo', s.periodo);
  if (s.agente) q.set('agente', s.agente);
  if (s.aba === 'geral') { if (s.dia) q.set('dia', s.dia); if (s.medida !== 'n') q.set('medida', s.medida); if (s.tabela) q.set('ver', 'tabela'); }
  if (s.aba === 'erros' && s.fonte) q.set('fonte', s.fonte);
  return `/monitor${q.size ? `?${q}` : ''}`;
}
const daRota = (campos) => { const q = new URLSearchParams(); for (const [k, v] of Object.entries(campos)) if (v) q.set(k, v); return q; };
const rotaDe = (s) => (s.aba === 'geral' ? `/api/monitor?${daRota({ periodo: s.periodo, agente: s.agente, dia: s.dia })}` : `/api/monitor/erros?${daRota({ periodo: s.periodo, agente: s.agente, fonte: s.fonte })}`);

let S = doEndereco(), vez = 0;
const guardado = {}; // per tab: { rota, dados }

// ---- the agents, with face and name from /api/agentes ----
let agentes = new Map();
const lendoAgentes = lerJunto('/api/agentes').then((r) => r.json()).then((d) => { agentes = new Map((d.agentes ?? []).map((a) => [a.id, a])); return agentes; }).catch(() => agentes);
const agenteDe = (id) => agentes.get(id) ?? (id === 'revy' ? { id, nome: 'Revy', personagem: 'revy' } : { id, nome: String(id), apagado: true });
function pintarAgentes() {
  // Who has a record and was already deleted also enters the list, at the end.
  const ids = [...new Set([...agentes.keys(), ...(guardado.geral?.dados.agentes ?? []).map((a) => a.id), ...(S.agente ? [S.agente] : [])])];
  $('mo-agente').replaceChildren(h('option', { value: '' }, tx('Todos os agentes')), ...ids.map((id) => h('option', { value: id }, agenteDe(id).nome)));
  $('mo-agente').value = S.agente ?? '';
}

const abrirPassos = criarPassos({ agenteDe });
const partes = { geral: criarGeral($('mo-geral'), { mudar, abrirPassos, agenteDe }), erros: criarErros($('mo-erros'), { mudar, abrirPassos, agenteDe, tentar: () => carregar({ denovo: true }) }) };
const estado = criarEstado($('mo-estado'), { lerAgentes: () => lendoAgentes });

const mostrar = (id) => { for (const f of FOLHAS) $(f).hidden = f !== id; };
const instalacaoNova = (d) => !d.inicio && !d.total.n;
function semNada() {
  return h('div', { class: 'mo-recado' }, h('img', { src: '/characters/revy.png', alt: '', width: 200, height: 200 }), h('h2', null, tx('Ainda não há nada para mostrar')),
    h('p', null, tx('Converse com um agente, e as respostas dele aparecem aqui.')), h('a', { class: 'mo-bt cheio', href: '/conversa?nova=1' }, tx('Conversar')));
}
// The read failed. No database is not a screen defect: it says why there are no numbers and where to go; otherwise, tries again.
function pintarFalha(e) {
  const denovo = () => h('button', { type: 'button', class: 'mo-bt cheio', onclick: () => carregar({ denovo: true }) }, tx('Tentar de novo'));
  const rosto = e.banco && h('img', { src: '/characters/revy.png', alt: '', width: 200, height: 200 });
  $('mo-falha').replaceChildren(h('div', { class: 'mo-recado' }, rosto,
    h('h2', null, e.banco === 'sem' ? tx('Ainda não há números aqui') : e.banco ? tx('Os números estão fora do ar') : tx('Não consegui ler o Monitor agora.')), h('p', null, e.message),
    e.banco === 'sem' ? h('a', { class: 'mo-bt cheio', href: '/monitor?aba=erros', 'data-ir': '' }, tx('Ver os erros')) : denovo()));
  if (e.banco) $('mo-filtros').hidden = true; // nothing to filter
  mostrar('mo-falha');
}
function pintarBarra() {
  for (const b of $('mo-abas').children) { const sim = b.dataset.aba === S.aba; b.setAttribute('aria-selected', String(sim)); b.tabIndex = sim ? 0 : -1; if (sim && $('mo-abas').scrollWidth > $('mo-abas').clientWidth) b.scrollIntoView({ block: 'nearest', inline: 'center' }); }
  for (const b of $('mo-periodo').children) b.setAttribute('aria-pressed', String(Number(b.dataset.periodo) === S.periodo));
  $('mo-filtros').hidden = DO_ESTADO.has(S.aba) || (S.aba === 'geral' && Boolean(guardado.geral) && instalacaoNova(guardado.geral.dados) && !S.agente);
  pintarAgentes();
  $('mo-estado').setAttribute('aria-labelledby', `aba-${DO_ESTADO.has(S.aba) ? S.aba : 'consumo'}`);
}
function pintarParte(aba) {
  const { dados } = guardado[aba], lugar = $(`mo-${aba}`);
  mostrar(`mo-${aba}`); // before painting: the chart measures its own size
  if (aba === 'geral' && instalacaoNova(dados)) lugar.replaceChildren(semNada()); else partes[aba].pintar(dados, S);
  lugar.removeAttribute('aria-busy');
}

async function carregar({ denovo = false } = {}) {
  const minha = ++vez, { aba } = S;
  esconderDica(); pintarBarra();
  if (DO_ESTADO.has(aba)) { mostrar('mo-estado'); return estado.abrir(aba); }
  const rota = rotaDe(S), antes = guardado[aba];
  // The same read (only the measure or table changed): repaints without going to network.
  if (antes?.rota === rota && !denovo) return pintarParte(aba);
  if (antes) { mostrar(`mo-${aba}`); $(`mo-${aba}`).setAttribute('aria-busy', 'true'); } else mostrar('mo-ossos');
  try {
    const [dados] = await Promise.all([ler(rota), lendoAgentes]);
    if (minha !== vez) return;
    guardado[aba] = { rota, dados };
    pintarBarra(); pintarParte(aba);
  } catch (e) {
    if (minha !== vez) return;
    delete guardado[aba]; $(`mo-${aba}`).removeAttribute('aria-busy');
    pintarFalha(e);
  }
}
// A new tab enters history (Back works); a filter only swaps the address.
function mudar(novo) {
  const aba = novo.aba && novo.aba !== S.aba;
  S = { ...S, ...novo };
  if ('periodo' in novo) S.dia = null;
  history[aba ? 'pushState' : 'replaceState'](null, '', noEndereco(S));
  if (aba) { document.querySelector('.aj').scrollTop = 0; scrollTo(0, 0); } // on a phone the page is what scrolls
  return carregar({ denovo: Boolean(aba) });
}

$('mo-abas').addEventListener('click', (ev) => { const b = ev.target.closest('[role=tab]'); if (b && b.dataset.aba !== S.aba) mudar({ aba: b.dataset.aba }); });
$('mo-abas').addEventListener('keydown', (ev) => {
  const i = ABAS.indexOf(S.aba), vai = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: ABAS.length - 1 }[ev.key];
  if (vai === undefined) return;
  ev.preventDefault();
  mudar({ aba: ABAS[(vai + ABAS.length) % ABAS.length] });
  $(`aba-${S.aba}`).focus();
});
$('mo-periodo').addEventListener('click', (ev) => { const b = ev.target.closest('[data-periodo]'); if (b && Number(b.dataset.periodo) !== S.periodo) mudar({ periodo: Number(b.dataset.periodo) }); });
$('mo-agente').addEventListener('change', (ev) => mudar({ agente: ev.target.value || null }));
// A solving button that lives right here ("See consumption") switches tabs without reloading the page.
document.addEventListener('click', (ev) => {
  const a = ev.target.closest('a[data-ir]');
  if (!a || ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.button) return;
  ev.preventDefault(); mudar({ aba: new URL(a.href).searchParams.get('aba') ?? 'geral' }).then(() => $(`aba-${S.aba}`).focus());
});
addEventListener('popstate', () => { S = doEndereco(); carregar(); });
document.addEventListener('scroll', esconderDica, { capture: true, passive: true });
carregar();
