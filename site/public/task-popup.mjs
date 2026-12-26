// A Developer task popup: the per-agent board and chat open it.
//
//   abrirTarefa(number, { volta, aba, aoMudar, conversa, aoFechar, cartao })
//     volta     the element getting focus when the popup closes, or a function returning it (the list may be rebuilt with it open)
//     aba       'duvida' | 'plano' | 'tela' | 'fotos' | 'revisao' | 'arquivos' (without it, that of what the task waits from you)
//     aoMudar() runs after each successful action
//     conversa  id of the chat conversation open on the page. "Talk in chat" of its task only closes the popup and dispatches the event
//               `tarefa-falar` on document, with { numero, titulo }; from another conversation, becomes a link to it
//     aoFechar() runs on close; `cartao`: the task as /api/esteira/cards sends it, so the top appears before the rest arrives
//   fecharTarefa()
//
// The module puts its own CSS on the page (the one citing it does not download again). Card, file or model text enters by textContent; the Designer's
// screen stays in an isolated iframe, as in conversation.
import { comMarcas, locale, tx, txDado, txPergunta } from './language.mjs';
import { esperaDaVez, esperaDoCard, fraseDasSobras, fraseDosAchados, linhasDeAndamento, ondeDoCard, opcoesDaPergunta, respostasEmOrdem, urlDoCommit } from './pipeline-conversation.mjs';
import { avisarEspera, motivoNaTela } from './turn-wait.mjs';
import { anelHtml } from './waiting.mjs';
import { tamanho } from './numbers.mjs';
import { tempoEmPalavras } from './steps-rail.mjs';
import { tecnicoLigado } from './preferences.mjs';
import { createTimeStrip } from './task-time-strip.mjs';
import { abrirContas, abrirMenu, chatDaTarefa, el, fecharMenu, icone, itensDaTarefa, itensDeModo, ler, mandar, menuAbertoEm, rosto, cssDaTarefa } from './task-actions.mjs';
import { FECHADAS, agoraNaTrilha, colunaDaTarefa, decisoesEmLista, desdeQuando, faixaDeTempo, fotosDaTarefa, fraseDaTarefa, nomeDoModo, nomeDoPapel, nomesDosPapeis, papeisDaTarefa, perguntaCurta, prDaTarefa, tamanhoDaTarefa, tokensDaTarefa, trilhaDaTarefa } from './task-shape.mjs';
import { classeDoPapel } from './dev-team.mjs';
import { linhaDaRecomendacao, linhasDoEnvio, listaDeAchados, oQueTrava, recomendacao } from './review-findings.mjs';

const PERIODO = 4000;
const FALTA = locale.startsWith('en') ? 'Left' : 'Falta'; // the time left; in the dictionary, "Falta" is the part to do ("To do")
// Click or keyboard: who opened with the mouse sees no focus frame on the X.
let comTeclado = false;
if (typeof document !== 'undefined') { document.addEventListener('keydown', () => { comTeclado = true; }, true); document.addEventListener('pointerdown', () => { comTeclado = false; }, true); }

let dialogo = null;
let t = null; // the open task: { numero, opcoes, c, aba, falha, campo, rascunho, marcadas, erro, enviando, arquivos, relogio, vez }
const partes = {}; // topo, faixa (o tempo), cabeca (trilha e números), abas, aba, pe

function montar() {
  dialogo = el('dialog', { class: 'tarefa', 'aria-labelledby': 'tarefa-titulo', tabindex: '-1' });
  for (const [nome, tag] of [['topo', 'header'], ['meio', 'div'], ['pe', 'footer']]) dialogo.append(partes[nome] = el(tag, { class: `ta-${nome}` }));
  partes.meio.append(partes.faixa = el('div', { class: 'ta-faixa', hidden: true }), partes.cabeca = el('div', { class: 'ta-cabeca' }), partes.abas = el('div', { class: 'ta-abas', role: 'tablist', 'aria-label': tx('Sobre a tarefa') }), partes.aba = el('div', { class: 'ta-aba', role: 'tabpanel', id: 'tarefa-aba', tabindex: '0' }));
  // Only a click starting and ending on the background closes: dragging a text selection outside does not.
  let noFundo = false;
  dialogo.addEventListener('pointerdown', (e) => { noFundo = e.target === dialogo && fora(e); });
  dialogo.addEventListener('click', (e) => { if (noFundo && e.target === dialogo && fora(e)) fecharTarefa(); });
  dialogo.addEventListener('cancel', (e) => { if (e.target !== dialogo) return; e.preventDefault(); fecharTarefa(); });
  // Only for what the browser closed by itself: the event arrives later, when another task may already be opening.
  dialogo.addEventListener('close', () => { if (t?.naTela && !dialogo.open) aoFecharDialogo(); });
  partes.abas.addEventListener('keydown', (e) => {
    const lista = [...partes.abas.children], i = lista.indexOf(document.activeElement), vai = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: lista.length - 1 }[e.key];
    if (i < 0 || vai === undefined) return;
    e.preventDefault(); const b = lista[(vai + lista.length) % lista.length]; b.click(); partes.abas.querySelector('[aria-selected=true]')?.focus();
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && t) reler(); });
  document.body.append(dialogo);
}
const fora = (e) => { const r = dialogo.getBoundingClientRect(); return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom; };

export async function abrirTarefa(numero, opcoes = {}) {
  if (!dialogo) montar();
  if (t) { clearTimeout(t.relogio); fecharMenu(); semFaixa(); }
  const { cartao = null, aba = null, ...resto } = opcoes;
  const esta = t = { numero: Number(numero), opcoes: { ...resto, volta: resto.volta ?? document.activeElement }, c: cartao, completa: false, aba, falha: null, campo: null, rascunho: new Map(), marcadas: new Map(), erro: '', enviando: false, arquivos: null, relogio: null, vez: 0 };
  await Promise.race([cssDaTarefa(), new Promise((ok) => setTimeout(ok, 1500))]);
  if (t !== esta) return;
  pintar();
  if (!dialogo.open) { document.documentElement.classList.add('tarefa-aberta'); dialogo.showModal(); }
  esta.naTela = true;
  (comTeclado ? partes.topo.querySelector('[data-k=fecha]') : dialogo)?.focus({ preventScroll: true });
  await reler();
}
// Address, focus and rest return at once: reloading or opening another right after does not find the closed one.
export function fecharTarefa() { if (dialogo?.open) dialogo.close(); if (t) aoFecharDialogo(); }
function aoFecharDialogo() {
  const { opcoes, relogio } = t ?? { opcoes: {} };
  clearTimeout(relogio); clearTimeout(t?.desarma); fecharMenu(); semFaixa(); t = null;
  document.documentElement.classList.remove('tarefa-aberta');
  for (const p of [partes.topo, partes.cabeca, partes.abas, partes.aba, partes.pe]) p.replaceChildren();
  const volta = typeof opcoes.volta === 'function' ? opcoes.volta() : opcoes.volta;
  if (volta?.isConnected) volta.focus({ preventScroll: true });
  opcoes.aoFechar?.();
}

// ---- Read and act ----
// The server keeps which plan version this person had on screen: it is what their "aprova a #N" counts. If it fails, it asks to open the plan.
function mostrou(c) {
  const versao = c.plano?.versao; if (!versao || t.mudou || t.vista === versao || document.hidden) return;
  const esta = t; esta.vista = versao;
  mandar('plano-visto', { numero: c.numero, versao }).catch(() => { if (esta.vista === versao) esta.vista = null; });
}
// The plan on screen only swaps when the person asks: if it changed while they read, the new waits in `mudou`, the foot warns and Approve stops.
function segurarPlano(esta) {
  const novo = esta.c.plano ?? null;
  if (novo && esta.plano && novo.versao !== esta.plano.versao) { esta.mudou = novo; esta.c.plano = esta.plano; esta.erro = ''; return; }
  esta.plano = novo; esta.mudou = null;
}
function verPlanoNovo() {
  t.plano = t.c.plano = t.mudou; t.mudou = null; t.aba = 'plano'; t.erro = '';
  pintar(); partes.aba.scrollTop = partes.meio.scrollTop = 0;
}
async function reler() {
  const esta = t, vez = ++esta.vez, abrindo = !esta.completa;
  clearTimeout(esta.relogio);
  try {
    const r = await ler(`/api/esteira/card?numero=${encodeURIComponent(esta.numero)}`);
    if (t !== esta || vez !== esta.vez) return;
    // Card fields and whole-task fields in one object; whole ones count.
    esta.c = { ...r, ...r.card, nivel: r.nivel, podeTrocarNivel: r.podeTrocarNivel }; esta.completa = true; esta.falha = null; segurarPlano(esta); avisarEspera([esta.c]);
  } catch (e) {
    if (t !== esta || vez !== esta.vez) return;
    esta.falha = { sumiu: e.status === 404, texto: e.message };
  }
  pintar();
  // With findings to read, a small screen opens at them; the numbers stay one scroll above.
  if (abrindo && !esta.aba && (temSobras(esta.c) || esta.c.travando || esta.c.sozinho)) partes.meio.scrollTop = partes.abas.offsetTop - partes.meio.offsetTop;
  if (!esta.falha?.sumiu) esta.relogio = setTimeout(() => { if (t === esta && !document.hidden && !esta.enviando) reler(); }, PERIODO);
}
// One action at a time. Worked: screen rereads and the popup opener learns. Refused: the reason stays at foot, and screen rereads anyway.
async function agir(rota, corpo = {}) {
  const esta = t; if (!esta || esta.enviando) return false;
  esta.enviando = true; esta.erro = ''; esta.vez++; pintarPe();
  let ok = false;
  try { const r = await mandar(rota, { numero: esta.numero, ...corpo }); ok = true; if (typeof r?.aviso === 'string') esta.erro = r.aviso; esta.campo = null; esta.rascunho.clear(); esta.marcadas.clear(); }
  catch (e) { esta.erro = e.message; }
  esta.enviando = false;
  if (ok) { try { esta.opcoes.aoMudar?.(); } catch (e) { console.error(e); } }
  if (t === esta) { pintarPe(); await reler(); }
  return ok;
}

// ---- Paint ----
// Each part is rebuilt and only enters the screen if changed: reread takes neither focus, scroll nor what is written.
function trocar(alvo, nos) {
  const novo = alvo.cloneNode(false); novo.append(...nos.flat(Infinity).filter(Boolean));
  if (novo.isEqualNode(alvo)) return;
  // With the menu open on a button of this part, it waits: swapping the button would release the menu.
  if (alvo.contains(menuAbertoEm())) return;
  const foco = alvo.contains(document.activeElement) ? document.activeElement : null, k = foco?.dataset.k, cursor = foco?.matches?.('textarea,input[type=text]') ? [foco.selectionStart, foco.selectionEnd] : null, topo = alvo.scrollTop;
  alvo.replaceChildren(...novo.childNodes); alvo.scrollTop = topo;
  if (!foco) return;
  const mesmo = k && alvo.querySelector(`[data-k="${CSS.escape(k)}"]`);
  (mesmo && !mesmo.disabled ? mesmo : dialogo).focus({ preventScroll: true });
  if (mesmo && cursor) mesmo.setSelectionRange(...cursor);
}
const escrito = (chave) => t.rascunho.get(chave) ?? '';
// Written text lives in `rascunho`; the field is rebuilt with it when the rest of the part changes.
function campoDeTexto(chave, props) {
  const n = el(props.linhas ? 'textarea' : 'input', { class: 'ta-campo', 'data-k': chave, 'aria-label': props.rotulo, placeholder: props.rotulo, maxlength: '4000', ...(props.linhas ? { rows: props.linhas } : { type: 'text', autocomplete: 'off' }), on: { input: (e) => { t.rascunho.set(chave, e.target.value); props.aoEscrever?.(); } } });
  n.value = escrito(chave);
  return n;
}
const botao = (texto, fazer, { cheio = false, k = texto, icone: qual = null, desligado = false, ...mais } = {}) => el('button', { class: `ta-bt${cheio ? ' cheio' : ''}`, 'data-k': k, disabled: t.enviando || desligado, ...mais, on: { click: fazer } }, qual && icone(qual), texto);
function botaoConfirmado(texto, confirmar, fazer) {
  // The first tap asks and holds 5 s; a mid reread does not undo it.
  const armado = t.armado === texto, desarmar = () => { clearTimeout(t?.desarma); if (t?.armado === texto) { t.armado = null; pintarPe(); } };
  const b = botao(armado ? confirmar : texto, () => {
    if (t.armado === texto) { desarmar(); fazer(); return; }
    t.armado = texto; t.desarma = setTimeout(desarmar, 5000); pintarPe();
  }, { k: texto });
  if (armado) b.classList.add('certo');
  return b;
}
const link = (texto, href, props = {}) => el('a', { class: 'ta-link', href, target: '_blank', rel: 'noopener noreferrer', ...props }, texto);
const vazio = (texto) => el('p', { class: 'ta-sem' }, texto);

function falar(c) {
  if (!c.origem) return null;
  if (t.opcoes.conversa && t.opcoes.conversa === c.origem) return { fazer: () => { const detail = { numero: c.numero, titulo: c.titulo }; t.opcoes.volta = null; fecharTarefa(); document.dispatchEvent(new CustomEvent('tarefa-falar', { detail })); } };
  return { href: chatDaTarefa(c) };
}

function pintar() {
  if (!t) return;
  const c = t.c;
  dialogo.setAttribute('aria-busy', String(!t.completa && !t.falha));
  if (!c || t.falha?.sumiu) {
    trocar(partes.topo, [el('div', { class: 'ta-l1' }, el('span', { class: 'ta-quem' }), fechar()), el('h2', { id: 'tarefa-titulo' }, t.falha?.sumiu ? tx('Esta tarefa não existe mais') : t.falha ? tx('Não deu para abrir a tarefa') : tx`Tarefa ${t.numero}`)]);
    semFaixa(); trocar(partes.cabeca, []); trocar(partes.abas, []); partes.abas.hidden = true; partes.aba.removeAttribute('aria-labelledby');
    trocar(partes.aba, [t.falha?.sumiu ? vazio(tx('Ela pode ter sido apagada junto com o agente.')) : t.falha ? vazio(t.falha.texto) : ossos()]);
    trocar(partes.pe, t.falha && !t.falha.sumiu ? [el('div', { class: 'ta-acoes' }, botao(tx('Tentar de novo'), reler, { cheio: true }))] : []); partes.pe.hidden = !partes.pe.childElementCount;
    return;
  }
  pintarTopo(c);
  // With events to draw, the time strip takes the place of the stage row.
  const comFaixa = t.completa && faixa(c);
  if (!comFaixa) semFaixa();
  trocar(partes.cabeca, t.completa ? [!comFaixa && trilha(c), numeros(c)] : [ossos()]);
  pintarAbas(c); pintarPe();
}
const ossos = () => el('div', { class: 'ta-osso', 'aria-hidden': 'true' }, el('i'), el('i'), el('i'));
const fechar = () => el('button', { class: 'ta-ico', 'data-k': 'fecha', 'aria-label': tx('Fechar'), title: tx('Fechar'), on: { click: fecharTarefa } }, icone('fecha'));

function pintarTopo(c) {
  const papeis = temSobras(c) || c.travando ? ['reviewer'] : papeisDaTarefa(c), curta = perguntaCurta(c.acao), onde = ondeDoCard(c), frase = c.travando ? (c.travando.discorda ? tx('Falta a sua decisão') : tx('Travou num problema da revisão')) : fraseDaTarefa(c), vez = esperaDaVez(c);
  const travou = c.estado === 'travou' && !c.parado && c.motivo; // with `travando`, the Review tab says it whole
  const esperaDaConta = c.estado === 'na-fila' && c.contaParada && c.podeTrocarConta;
  const quem = el('span', { class: `ta-quem${vez ? ' na-vez' : ''}` }, papeis[0] && rosto(papeis[0], 28), papeis.length > 0 && el('b', {}, nomesDosPapeis(papeis)), vez ? motivoNaTela(vez.frase) : el('span', {}, (travou && !c.travando) || esperaDaConta ? c.progresso?.frase ?? '' : frase));
  const mais = t.completa && el('button', { class: 'ta-ico', 'data-k': 'mais', 'aria-label': tx('Opções'), title: tx('Opções'), 'aria-haspopup': 'menu', 'aria-expanded': 'false', on: { click: (e) => abrirMenu(e.currentTarget, itensDaTarefa(t.c, { agir, falar: falar(t.c) })) } }, icone('pontos'));
  const pede = travou ? !c.travando && c.motivo : curta?.pergunta;
  trocar(partes.topo, [el('div', { class: 'ta-l1' }, quem, mais, fechar()), el('h2', { id: 'tarefa-titulo' }, c.titulo ?? ''),
    el('p', { class: 'ta-repo', title: onde.dica || null }, onde.texto && icone('github'), el('span', {}, onde.texto ?? tx('Onde: a escolher'))),
    pede && el('p', { class: 'ta-pede', tabindex: pede.length > 240 ? '0' : null }, pede),
    avisoDaConta(c),
    ...(c.avisos ?? []).filter((a) => !a.interno).slice(0, 3).map((a) => el('p', { class: 'ta-aviso' }, a.texto)),
    t.falha && el('p', { class: 'ta-aviso', role: 'status' }, t.falha.texto)]);
}

// A task stopped by account: the notice and, right there, the switch. On a stuck card, the reason is already above.
function avisoDaConta(c) {
  if (!c.contaParada || !c.podeTrocarConta) return null;
  const espera = c.estado === 'na-fila' ? esperaDoCard(c)?.texto : null;
  return el('div', { class: 'ta-conta' }, espera && el('p', { class: 'ta-pede' }, espera),
    botao(tx('Trocar a conta'), (e) => abrirContas(e.currentTarget, t.c, agir), { cheio: true, k: 'trocar-conta', 'aria-haspopup': 'menu', 'aria-expanded': 'false' }));
}

// The strip stays in place between rereads and updates inside: focus, chosen block and Replay stay.
function faixa(c) {
  if (!c.timeStrip) return false;
  t.faixa ??= createTimeStrip();
  if (t.faixa.node.parentNode !== partes.faixa) partes.faixa.replaceChildren(t.faixa.node);
  partes.faixa.hidden = false;
  t.faixa.update(c, trilhaDaTarefa(c));
  return true;
}
function semFaixa() {
  t?.faixa?.stop();
  partes.faixa.replaceChildren(); partes.faixa.hidden = true;
}
function trilha(c) {
  const agora = agoraNaTrilha(c);
  return el('ol', { class: 'ta-trilha', 'aria-label': tx('Etapas') }, trilhaDaTarefa(c).map((e) => el('li', { class: [e.estado, classeDoPapel(e.papel)].filter(Boolean).join(' '), 'aria-current': e.estado === 'agora' ? 'step' : null },
    el('span', { class: 'ta-bola' }, e.id === 'pr' ? icone('pr') : rosto(e.papel, 36)), el('b', {}, e.nome),
    el('small', {}, e.estado === 'agora' ? agora : e.ms !== null ? tempoEmPalavras(e.ms) : '\u00a0'))));
}
function quadradinho(rotulo, valor, nota, { como = 'div', ...props } = {}) {
  return el(como, { class: `ta-nm${valor === '—' ? ' off' : ''}`, ...props }, el('small', {}, rotulo), el('b', {}, el('span', {}, valor), como === 'button' && icone('baixo')), el('small', { title: nota.length > 30 ? nota : null }, nota));
}
function falta(c) {
  const trabalhou = c.gasto?.ms > 0 ? tempoEmPalavras(c.gasto.ms) : '';
  if (FECHADAS.includes(c.estado)) return quadradinho(tx('Levou'), trabalhou || '—', desdeQuando(c.atualizado));
  const espera = { responder: tx('a sua resposta'), aprovar: tx('o seu sim'), decidir: tx('a sua decisão'), retomar: tx('você retomar'), conferir: tx('você conferir'), comentario: tx('a sua decisão'), pr: tx('o seu sim') }[c.acao?.tipo], conferindo = c.acao?.tipo === 'pr' && c.testes && c.aceitaMain !== false && !c.podeMandarNaMain && (c.testes.pode || c.lida === false ? tx('conferir a main') : tx('os testes'));
  const nota = trabalhou ? tx`já trabalhou ${trabalhou}` : tamanhoDaTarefa(c.tempo) || tx('não começou');
  return quadradinho(FALTA, faixaDeTempo(c.tempo) || conferindo || espera || tx('sem previsão'), espera ? tx`com você ${desdeQuando(c.atualizado)}` : nota);
}
function numeros(c) {
  const pr = prDaTarefa(c.pr), tokens = tokensDaTarefa(c.gasto), nota = tecnicoLigado() && tokens?.relidos ? tx`tokens, mais ${tokens.relidos} relidos do cache` : 'tokens';
  const modo = c.modo ? nomeDoModo(c.modo.nivel) : tx('a escolher'), troca = c.modo && c.podeTrocarNivel;
  return el('div', { class: 'ta-num' },
    quadradinho(tx('Modo'), modo, c.modo?.motivo ?? '', troca ? { como: 'button', 'data-k': 'modo', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-label': tx`Modo: ${modo}. Trocar`, on: { click: (e) => abrirMenu(e.currentTarget, itensDeModo(t.c, agir)) } } : {}),
    falta(c), quadradinho(tx('Gasto'), tokens?.novos ?? '—', nota),
    pr ? quadradinho('PR', `#${pr.numero}`, c.estado === 'pr-pronta' ? tx('aberta') : tx('ver no GitHub'), { como: 'a', href: pr.url, target: '_blank', rel: 'noopener noreferrer', 'data-k': 'pr' }) : quadradinho('PR', '—', FECHADAS.includes(c.estado) ? '' : tx('no fim')));
}

// ---- Tabs ----
// The server marks the next part as current even in queue or stopped; "now" only with someone on it.
const partesDaTarefa = (c) => (Array.isArray(c.entregas?.itens) ? c.entregas.itens.filter((i) => typeof i?.titulo === 'string').map((i) => (i.estado === 'fazendo' && c.estado !== 'fazendo' ? { ...i, estado: 'falta' } : i)) : []);
const rodadas = (c) => ['qa', 'review', 'seguranca'].filter((e) => c.arquivos?.[e]).length;
// Only with PR ready waiting for owner: the foot strip, and Review as first tab.
const temSobras = (c) => c.sobras?.total > 0 && ['pr', 'comentario'].includes(c.acao?.tipo);
function pintarAbas(c) {
  partes.abas.hidden = !t.completa;
  if (!t.completa) { trocar(partes.abas, []); trocar(partes.aba, []); return; }
  const longa = c.acao?.tipo === 'responder' && !perguntaCurta(c.acao), decide = (c.discordancias?.length ?? 0) + (c.comentarios?.length ?? 0);
  const abas = [longa && ['duvida', tx('Dúvida'), c.acao.pergunta.perguntas.length > 1 ? c.acao.pergunta.perguntas.length : ''], ['plano', tx('Plano'), partesDaTarefa(c).length || ''], c.arquivos?.design && ['tela', tx('Tela'), ''], c.prints?.length > 0 && ['fotos', tx('Fotos'), c.prints.length],
    ['revisao', tx('Revisão'), decide || rodadas(c) || ''], ['arquivos', tx('Arquivos'), t.arquivos?.lista?.length || '']].filter(Boolean);
  const primeira = longa ? 'duvida' : (decide && ['decidir', 'comentario'].includes(c.acao?.tipo)) || temSobras(c) || c.travando || c.sozinho ? 'revisao' : 'plano';
  // The asked tab only holds while it exists: question answered, back to that of what the task waits now.
  const aba = abas.some(([id]) => id === t.aba) ? t.aba : primeira, mudou = partes.aba.dataset.aba !== aba;
  trocar(partes.abas, abas.map(([id, nome, n]) => el('button', { role: 'tab', id: `tarefa-aba-${id}`, 'data-k': `aba-${id}`, 'aria-selected': String(id === aba), 'aria-controls': 'tarefa-aba', tabindex: id === aba ? '0' : '-1', on: { click: () => { t.aba = id; pintarAbas(t.c); } } }, nome, n !== '' && el('span', {}, String(n)))));
  partes.aba.dataset.aba = aba; partes.aba.setAttribute('aria-labelledby', `tarefa-aba-${aba}`);
  trocar(partes.aba, { duvida: abaDuvida, plano: abaPlano, tela: abaTela, fotos: abaFotos, revisao: abaRevisao, arquivos: abaArquivos }[aba](c));
  if (aba === 'plano') mostrou(c);
  if (mudou) partes.aba.scrollTop = 0;
}

// The agent's questions, with its options and a field for another answer. What goes is the label as it wrote.
const chaveDe = (c, i) => `resposta:${c.acao.pergunta.id}:${i}`;
function respostaDe(c, i) {
  const texto = escrito(chaveDe(c, i)).trim();
  return texto || [...(t.marcadas.get(chaveDe(c, i)) ?? [])].join(', ');
}
function abaDuvida(c) {
  return c.acao.pergunta.perguntas.map((p, i) => {
    const chave = chaveDe(c, i), varias = p.multiSelect === true, marcadas = t.marcadas.get(chave) ?? new Set();
    const marcar = (valor) => {
      const nova = new Set(varias ? marcadas : []); if (varias && marcadas.has(valor)) nova.delete(valor); else nova.add(valor);
      t.marcadas.set(chave, nova); t.rascunho.delete(chave); pintarAbas(t.c); pintarPe();
    };
    return el('fieldset', { class: 'ta-pergunta' }, el('legend', {}, txPergunta(p.question)), opcoesDaPergunta(p).map((o, k) => {
      const caixa = el('input', { type: varias ? 'checkbox' : 'radio', name: chave, 'data-k': `${chave}:${k}`, on: { change: () => marcar(o.valor) } });
      // The mark goes in the attribute: that is what paint comparison sees.
      if (marcadas.has(o.valor)) { caixa.checked = true; caixa.setAttribute('checked', ''); }
      return el('label', { class: 'ta-opcao' }, caixa, el('span', {}, el('b', {}, o.rotulo, o.recomendada && el('i', {}, tx('recomendado'))), o.descricao && el('small', {}, o.descricao)));
    }), campoDeTexto(chave, { rotulo: tx('Outra resposta'), aoEscrever: () => { if (t.marcadas.delete(chave)) pintarAbas(t.c); pintarPe(); } }));
  });
}

// A large gap would hide what follows: shortens and says how big it was. The file does not change.
const VAO = /\n(?:[^\S\n]*\n){4,}|[^\S\n]{40,}/g;
// The raw text, letter by letter, looking like text: title and bold appear as such, and the mark (#, **) stays dim, never hidden.
// Who approves sees all the Dev receives.
function vestir(texto) {
  const marca = (m) => el('span', { class: 'ta-marca' }, m);
  const negrito = (linha) => linha.split(/(\*\*[^*\n]+\*\*)/).map((p) => (/^\*\*[^*]+\*\*$/.test(p) ? el('strong', {}, marca('**'), p.slice(2, -2), marca('**')) : p));
  let codigo = false;
  return texto.split(/(?<=\n)/).flatMap((linha) => {
    if (/^\s*(```|~~~)/.test(linha)) { codigo = !codigo; return [linha]; }
    const m = codigo ? null : /^(#{1,6}[ \t]+)(\S[^\n]*)(\n?)$/.exec(linha);
    return m ? [el('strong', { class: 'ta-titulo' }, marca(m[1]), m[2]), m[3]] : codigo ? [linha] : negrito(linha);
  });
}
function cru(texto) {
  const nos = []; let i = 0;
  for (const m of texto.matchAll(VAO)) {
    const linhas = m[0].split('\n').length - 2;
    nos.push(...vestir(texto.slice(i, m.index)), el('span', { class: 'ta-vao' }, linhas > 0 ? tx`${linhas} linhas vazias` : tx`${m[0].length} espaços`)); i = m.index + m[0].length;
  }
  return el('pre', { class: 'ta-cru' }, nos, vestir(texto.slice(i)));
}
const DE_QUEM = { chat: tx('De você, no chat'), telegram: tx('De você, pelo Telegram'), tela: tx('De você, no quadro') };
const deQuem = (p) => (p.de === 'rotina' ? (p.rotina ? tx`Da rotina "${p.rotina}"` : tx('De uma rotina')) : DE_QUEM[p.de]);
// Waiting for your yes: all the Dev receives, as in the files, with Approve right below. The yes counts for this text's `versao`.
function abaPlano(c) {
  if (c.plano) return [
    c.plano.pedido && [el('h3', {}, tx('O pedido'), el('span', {}, deQuem(c.plano.pedido))), cru(comMarcas(c.plano.pedido.texto))],
    el('h3', {}, tx('O plano')), c.plano.spec ? cru(c.plano.spec) : vazio(tx('O plano ainda não está na pasta da tarefa.')),
    c.plano.decisoes && [el('h3', {}, tx('O que ficou decidido')), cru(c.plano.decisoes)],
    c.plano.anexos.length > 0 && [el('h3', {}, tx('Anexos que vão junto')), el('ul', { class: 'ta-caixa' }, c.plano.anexos.map((a) => el('li', {}, el('span', { class: 'ta-cresce' }, a.nome), el('small', {}, tamanho(a.tamanho)))))],
    c.plano.falas?.length > 0 && [el('h3', {}, tx('O que você disse nesta tarefa')), c.plano.falas.map(cru)],
    c.plano.voltas && [el('h3', {}, tx('O que voltou para o Dev')), cru(c.plano.voltas)],
    c.plano.instrucoes && [el('h3', {}, tx('Instruções do projeto')), cru(c.plano.instrucoes)],
    c.plano.comentariosNaTela.length > 0 && [el('h3', {}, tx('Escrito dentro da tela, sem aparecer nela')), c.plano.comentariosNaTela.map(cru)],
  ];
  if (t.verTudo) return [el('button', { class: 'ta-link', 'data-k': 'resumo', on: { click: () => { t.verTudo = false; pintarAbas(t.c); } } }, tx('Voltar ao resumo')), c.arquivos.spec && cru(c.arquivos.spec), c.arquivos.decisoes && [el('h3', {}, tx('O que ficou decidido')), cru(c.arquivos.decisoes)]];
  const decisoes = decisoesEmLista(c.arquivos?.decisoes), itens = partesDaTarefa(c);
  if (!decisoes.length && !itens.length && !c.arquivos?.spec && !c.arquivos?.decisoes) return [vazio(FECHADAS.includes(c.estado) ? tx('O plano desta tarefa já foi apagado.') : tx('O plano aparece aqui quando ficar pronto.'))];
  const colunas = [
    decisoes.length > 0 && el('div', {}, el('h3', {}, tx('O que ficou decidido')), el('ul', { class: 'ta-decidido' }, decisoes.map((d) => el('li', {}, d)))),
    itens.length > 0 && el('div', {}, decisoes.length > 0 && el('h3', {}, tx('Partes')), el('ol', { class: 'ta-caixa ta-partes' }, itens.map((x, i) => {
      const url = x.commit && urlDoCommit(c.repo, x.commit), sha = x.commit?.slice(0, 7);
      return el('li', { class: x.estado }, el('span', { class: 'ta-nn' }, x.estado === 'feita' ? icone('ok') : String(i + 1)), el('span', { class: 'ta-cresce' }, x.titulo),
        x.estado === 'feita' ? (url ? link(sha, url, { class: 'ta-sha', 'aria-label': tx`Ver o commit ${sha}` }) : sha && el('small', { class: 'ta-sha' }, sha)) : x.estado === 'fazendo' && el('small', {}, tx('agora')));
    }))),
  ].filter(Boolean);
  return [colunas.length > 0 && el('div', { class: `ta-duas${colunas.length > 1 ? '' : ' so'}` }, colunas),
    (c.arquivos?.spec || c.arquivos?.decisoes) && el('button', { class: 'ta-link', 'data-k': 'inteiro', on: { click: () => { t.verTudo = true; pintarAbas(t.c); } } }, tx('Ver o plano inteiro'))];
}

// The Designer screen: opaque origin (the route sends sandbox CSP) inside a scripts-only iframe, without focus or click. The link opens whole.
function abaTela(c) {
  const url = `/api/esteira/design?numero=${c.numero}${c.arquivos.designVersao != null ? `&v=${encodeURIComponent(c.arquivos.designVersao)}` : ''}`;
  return [el('div', { class: 'ta-tela' }, el('div', {}, el('iframe', { sandbox: 'allow-scripts', src: url, title: tx('Miniatura da tela'), referrerpolicy: 'no-referrer', tabindex: '-1', 'aria-hidden': 'true', inert: true })),
    el('a', { href: url, target: '_blank', rel: 'noopener noreferrer', 'data-k': 'abrir-tela', 'aria-label': tx('Abrir a tela (abre em outra aba)') }, tx('Abrir a tela'), icone('abre')))];
}

// The test photos, all in here. `loading` before `src`: the grid has dozens, and only downloads what gets near view.
const urlDaFoto = (c, nome) => `/api/esteira/print?numero=${c.numero}&nome=${encodeURIComponent(nome)}`;
function abaFotos(c) {
  const blocos = [];
  for (const f of fotosDaTarefa(c)) { if (blocos.at(-1)?.titulo !== f.titulo) blocos.push({ titulo: f.titulo, passou: f.passou, fotos: [] }); blocos.at(-1).fotos.push(f); }
  return blocos.map((b) => [b.titulo ? el('h3', { class: `ta-criterio${b.passou ? '' : ' falhou'}` }, icone(b.passou ? 'ok' : 'fecha'), b.titulo) : blocos.length > 1 && el('h3', {}, tx('Outras')),
    el('ul', { class: 'ta-fotos' }, b.fotos.map((f) => el('li', {}, el('button', { 'data-k': `foto:${f.nome}`, on: { click: () => verFoto(f.nome) } }, el('img', { loading: 'lazy', decoding: 'async', alt: '', src: urlDaFoto(c, f.nome) }), el('span', {}, f.texto)))))]);
}
// The big photo, over the popup. Arrows move between; X, Esc and outside click return to the grid, at the stopped photo.
let visor = null;
function verFoto(nome) {
  const daTarefa = t;
  if (!visor) { visor = el('dialog', { class: 'ta-visor' }); visor.addEventListener('close', () => { const n = visor.dataset.nome; visor.replaceChildren(); if (t) partes.aba.querySelector(`[data-k="${CSS.escape(`foto:${n}`)}"]`)?.focus(); }); document.body.append(visor); }
  const mostrar = (qual) => {
    const fotos = fotosDaTarefa(daTarefa.c), i = Math.max(0, fotos.findIndex((f) => f.nome === qual)), f = fotos[i]; if (!f) return visor.close();
    const ir = (passo) => mostrar(fotos[(i + passo + fotos.length) % fotos.length].nome), foco = visor.contains(document.activeElement) ? document.activeElement.dataset.k : null;
    const seta = (k, passo, rotulo) => el('button', { class: `ta-seta ${k}`, 'data-k': k, 'aria-label': rotulo, on: { click: () => ir(passo) } }, icone('lado'));
    visor.dataset.nome = f.nome; visor.setAttribute('aria-label', f.texto);
    visor.onkeydown = (e) => { const p = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (p) { e.preventDefault(); ir(p); } };
    visor.onclick = (e) => { if (e.target === visor || e.target.classList.contains('ta-visor-foto')) visor.close(); };
    visor.replaceChildren(el('header', {}, el('p', { 'aria-live': 'polite' }, el('b', {}, f.texto), el('span', {}, tx`${i + 1} de ${fotos.length}`)), el('button', { class: 'ta-ico', 'data-k': 'fechar', 'aria-label': tx('Fechar'), on: { click: () => visor.close() } }, icone('fecha'))),
      el('div', { class: 'ta-visor-foto' }, el('img', { alt: f.texto, src: urlDaFoto(daTarefa.c, f.nome) })), ...(fotos.length > 1 ? [seta('antes', -1, tx('Foto anterior')), seta('depois', 1, tx('Próxima foto'))] : []));
    if (foco) visor.querySelector(`[data-k="${foco}"]`)?.focus();
  };
  mostrar(nome); visor.showModal(); visor.querySelector('.depois, .ta-ico').focus();
}

const SINAL = { ok: 'ok', volta: 'fecha' };
function relatorio(papel, frase, estado, detalhes) {
  return el('div', { class: `ta-caixa ta-rel ${estado}` }, el('p', {}, rosto(papel, 26), el('b', {}, nomeDoPapel(papel)), el('span', {}, frase), SINAL[estado] ? icone(SINAL[estado]) : el('i', { class: 'ta-viva' })), detalhes?.length > 0 && el('ul', {}, detalhes));
}
const semNome = (frase) => { const i = frase.indexOf(': '), r = i < 0 ? frase : frase.slice(i + 2); return r.charAt(0).toUpperCase() + r.slice(1); };
function doRevisor(c, etapa, papel) {
  const achados = (etapa === 'review' ? c.achados : c.achadosSeguranca) ?? [], agora = c.etapas?.some((e) => e.etapa === etapa && e.estado === 'agora') && c.estado === 'fazendo';
  if (agora && !c.arquivos?.[etapa]) return relatorio(papel, tx('Olhando agora'), 'agora');
  if (!c.arquivos?.[etapa]) return null;
  const graves = achados.filter((a) => a.bloqueante), leves = achados.filter((a) => !a.bloqueante), emCima = temSobras(c); // the owner's list, above, already tells the small ones
  return relatorio(papel, semNome(fraseDosAchados(etapa, graves.length, leves.length)), graves.length ? 'volta' : 'ok', [...graves, ...(emCima ? [] : leves)].map((a) => el('li', {}, el('b', {}, a.bloqueante ? tx('Grave') : tx('Leve')), el('span', {}, a.texto ?? '', a.local && el('code', {}, a.local)))));
}
function doTeste(c) {
  const lista = (c.criterios ?? []).filter(Boolean), falhas = lista.filter((x) => !x.passou), agora = c.etapas?.some((e) => e.etapa === 'qa' && e.estado === 'agora') && c.estado === 'fazendo';
  const prints = c.prints?.length > 0 && el('li', {}, el('button', { class: 'ta-link', 'data-k': 'prints', on: { click: () => { t.aba = 'fotos'; pintarAbas(t.c); partes.abas.querySelector('[aria-selected=true]')?.focus({ preventScroll: true }); } } }, tx`Ver fotos (${c.prints.length})`));
  if (!lista.length) return agora ? relatorio('qa', tx('Testando agora'), 'agora', prints ? [prints] : []) : prints ? relatorio('qa', tx('Prints do teste'), 'ok', [prints]) : null;
  return relatorio('qa', falhas.length ? tx`${falhas.length} de ${lista.length} falharam` : tx`${lista.length} de ${lista.length} passaram`, falhas.length ? 'volta' : 'ok',
    [...[...falhas, ...lista.filter((x) => x.passou)].map((x) => el('li', {}, el('b', {}, x.passou ? tx('Passou') : tx('Falhou')), el('span', {}, x.titulo ?? '', !x.passou && x.evidencia && el('small', {}, x.evidencia)))), prints].filter(Boolean));
}
function abaRevisao(c) {
  const discorda = (c.estado === 'travou' ? c.discordancias ?? [] : []).map((d) => {
    const chave = `porque:${d.achado}`, decidir = (decisao) => agir('decidir', { achado: d.achado, decisao, ...(escrito(chave).trim() && { texto: escrito(chave).trim() }) });
    return el('div', { class: 'ta-caixa ta-decide' }, el('p', {}, el('b', {}, d.achado), d.texto, d.local && el('code', {}, d.local)), el('p', {}, rosto('dev', 26), el('span', {}, el('b', {}, tx('O Dev discorda')), d.motivo)),
      campoDeTexto(chave, { rotulo: tx('Por quê (opcional)') }), el('div', { class: 'ta-acoes' }, botao(tx('Corrigir mesmo assim'), () => decidir('manter'), { k: `manter:${d.achado}` }), botao(tx('Deixar como está'), () => decidir('descartar'), { k: `descartar:${d.achado}` })));
  });
  const comentarios = (c.comentarios ?? []).map((x) => el('div', { class: 'ta-caixa ta-decide' }, el('p', {}, el('b', {}, tx`Comentário de ${x.autor ?? ''}`), x.local && el('code', {}, x.local)), el('p', { class: 'ta-solto' }, x.texto ?? ''),
    el('div', { class: 'ta-acoes' }, botao(tx('Atender'), () => agir('comentario', { id: x.id, acao: 'atender' }), { k: `atender:${x.id}` }), botao(tx('Ignorar'), () => agir('comentario', { id: x.id, acao: 'ignorar' }), { k: `ignorar:${x.id}` }), /^https:\/\/github\.com\//.test(x.url ?? '') && link(tx('Ver no GitHub'), x.url))));
  if (c.sozinho?.origem === 'conflito') return juntando(c);
  const feitos = [doRevisor(c, 'review', 'reviewer'), doRevisor(c, 'seguranca', 'seguranca'), doTeste(c)].filter(Boolean);
  const linhas = linhasDeAndamento(c.andamento, c.fase).slice(-8);
  const antes = c.travando ? [el('h3', {}, tx('O que está travando')), oQueTrava(c.travando)]
    : c.sozinho ? [el('h3', {}, c.sozinho.pedido ? tx('Sendo corrigido, como você pediu') : tx('Sendo corrigido sem perguntar')), listaDeAchados(c.sozinho.itens)]
    : temSobras(c) ? [el('h3', {}, tx('Em aberto')), el('p', { class: 'ta-diz' }, linhaDaRecomendacao(c.sobras.itens)), listaDeAchados(c.sobras.itens)] : [];
  if (!antes.length && !discorda.length && !comentarios.length && !feitos.length && !linhas.length) return [vazio(tx('Começa quando o código ficar pronto.'))];
  return [antes, discorda.length > 0 && el('h3', {}, tx('O Dev discorda destes pontos')), discorda, comentarios.length > 0 && el('h3', {}, tx('Comentários no GitHub')), comentarios,
    feitos.length > 0 && el('h3', {}, tx('Revisão'), c.volta > 0 && el('span', {}, tx`volta ${c.volta} de ${c.voltas}`)), feitos,
    linhas.length > 0 && [el('h3', {}, tx('O que o painel fez')), el('ul', { class: 'ta-caixa ta-linhas' }, linhas.map((l) => el('li', {}, el('small', {}, l.hora), el('span', { class: 'ta-cresce' }, txDado(l.texto)), l.link && link(l.link.texto, l.link.href))))]];
}

// Main changed in the same place: what is happening, the files, and who looks again afterwards.
function juntando(c) {
  const { arquivos, sobras } = c.sozinho, depois = [['review', 'reviewer', tx('revisa de novo depois')], ['seguranca', 'seguranca', tx('confere de novo depois')], ['qa', 'qa', tx('testa de novo depois')]].filter(([id]) => c.etapas?.some((e) => e.etapa === id && e.estado !== 'pulada'));
  return [el('h3', {}, tx('Juntando com o que mudou na main')),
    el('p', { class: 'ta-diz' }, tx('A main mudou no mesmo lugar que esta tarefa. O Dev está juntando as duas partes sozinho.'), sobras > 0 && ` ${sobras === 1 ? tx('O achado pequeno fica para você decidir depois, se ainda valer.') : tx`Os ${sobras} achados pequenos ficam para você decidir depois, se ainda valerem.`}`),
    el('h3', {}, arquivos.length === 1 ? tx('Arquivo em conflito') : tx('Arquivos em conflito')), el('ul', { class: 'ta-caixa' }, arquivos.map((a) => el('li', {}, el('span', { class: 'ta-cresce' }, a)))),
    depois.length > 0 && el('ul', { class: 'ta-caixa' }, depois.map(([, papel, frase]) => el('li', {}, rosto(papel, 26), el('b', { class: 'ta-cresce' }, nomeDoPapel(papel)), el('small', {}, frase))))];
}

async function lerArquivos() {
  const esta = t, de = esta.c.atualizado; if (esta.arquivos?.de === de || esta.lendoArquivos) return;
  esta.lendoArquivos = true;
  let lista = null, falhou = '';
  try { ({ arquivos: lista } = await ler(`/api/esteira/arquivos?numero=${esta.numero}`)); } catch (e) { falhou = e.message; }
  esta.lendoArquivos = false; esta.arquivos = { de, lista: Array.isArray(lista) ? lista : null, falhou };
  if (t === esta) pintarAbas(esta.c);
}
function abaArquivos(c) {
  lerArquivos();
  if (!t.arquivos) return [ossos()];
  const { lista, falhou } = t.arquivos, pr = prDaTarefa(c.pr);
  if (falhou) return [vazio(falhou)];
  if (!lista?.length) return [vazio(pr ? tx('Os arquivos estão na PR.') : tx('Nenhum arquivo mudado ainda.')), pr && link(tx('Ver no GitHub'), `${pr.url}/files`)];
  return [el('ul', { class: 'ta-caixa ta-arquivos' }, lista.map((a) => { const i = a.nome.lastIndexOf('/') + 1; return el('li', {}, el('span', { class: 'ta-cresce', title: a.nome }, el('i', {}, a.nome.slice(0, i)), a.nome.slice(i)), el('b', {}, a.mais ? `+${a.mais}` : ''), el('b', { class: 'menos' }, a.menos ? `−${a.menos}` : '')); }))];
}

// ---- The foot: what the task waits from you ----
// Writing something (a change, another answer) swaps the buttons for a field, in the same place.
const CAMPOS = {
  produto: { rotulo: tx('O que mudar no plano'), enviar: tx('Pedir a mudança'), fazer: (texto, c) => agir('mudar', { texto, ...(c.arquivos?.design && { etapa: 'produto' }) }) },
  design: { rotulo: tx('O que mudar na tela'), enviar: tx('Pedir a mudança'), fazer: (texto) => agir('mudar', { texto, etapa: 'design' }) },
  ajuste: { rotulo: tx('O que ajustar'), enviar: tx('Pedir o ajuste'), fazer: (texto) => agir('mensagem', { texto }) },
  retomar: { rotulo: tx('O que mudar antes de seguir'), enviar: tx('Mandar e retomar'), fazer: (texto) => agir('retomar', { texto }) },
  outra: { rotulo: tx('Escreva a sua resposta'), enviar: tx('Responder'), fazer: (texto, c) => agir('responder', { id: c.acao.pergunta.id, respostas: respostasEmOrdem(c.acao.pergunta.perguntas, [texto]) }) },
};
function abrirCampo(qual) { t.campo = qual; t.erro = ''; pintarPe(); partes.pe.querySelector('.ta-campo')?.focus(); }
function acoesDoPe(c) {
  const tipo = c.acao?.tipo, pr = prDaTarefa(c.pr), campo = (texto, qual) => botao(texto, () => abrirCampo(qual), { k: `campo-${qual}` });
  const irAPr = pr && link(tx('Abrir a PR'), pr.url, { class: 'ta-bt cheio', 'data-k': 'abrir-pr' });
  const main = c.podeMandarNaMain && botaoConfirmado(tx('Mandar na main'), tx('Confirmar: mandar na main?'), () => agir('main', { commit: c.prCommit }));
  if (tipo === 'responder') {
    const curta = perguntaCurta(c.acao), { id, perguntas } = c.acao.pergunta, mandarResposta = (textos) => agir('responder', { id, respostas: respostasEmOrdem(perguntas, textos) });
    if (curta) return [curta.opcoes.map((o) => botao(o.rotulo, () => mandarResposta([o.valor]), { k: `op-${id}-${o.valor}` })), campo(tx('Outra resposta'), 'outra')];
    const textos = () => perguntas.map((_, i) => respostaDe(c, i));
    return [botao(tx('Responder'), () => mandarResposta(textos()), { cheio: true, k: `responder-${id}`, desligado: textos().some((x) => !x) })];
  }
  // Without the plan text on screen there is nothing to approve: the button waits for the read.
  if (tipo === 'aprovar') return [botao(tx('Aprovar'), () => { const { versao } = t.c.plano; agir('aprovar', { versao }); }, { cheio: true, desligado: Boolean(t.mudou) || (!c.plano?.spec && !c.plano?.decisoes) }), campo(tx('Mudar o plano'), 'produto'), c.arquivos?.design && campo(tx('Mudar a tela'), 'design')];
  if (tipo === 'retomar') return [botao(tx('Retomar'), () => agir('retomar'), { cheio: true }), campo(tx('Dizer o que mudar'), 'retomar')];
  if (tipo === 'conferir') return [botao(tx('Conferido'), () => agir('conferido'), { cheio: true }), pr && link(tx('Abrir a PR'), pr.url, { class: 'ta-bt', 'data-k': 'abrir-pr' })];
  if (tipo === 'pr' || tipo === 'comentario') return [irAPr, campo(tx('Pedir ajuste'), 'ajuste'), main];
  return c.estado === 'feito' && pr ? [link(tx('Abrir a PR'), pr.url, { class: 'ta-bt', 'data-k': 'abrir-pr' })] : [];
}
// PR ready with an open small finding: the owner chooses between solving and sending. The advised button comes first. While the server does not answer, the
// tapped button spins and both lock, until the reread brings the task as it became.
function faixaDasSobras(c) {
  const esperar = async (qual, fazer) => {
    const esta = t; if (esta.indo || esta.enviando) return;
    esta.indo = qual;
    try { await fazer(); } finally { esta.indo = null; if (t === esta) pintarPe(); }
  };
  const gira = (b, qual) => {
    if (t.indo) b.disabled = true;
    if (t.indo !== qual) return b;
    const anel = document.createElement('template'); anel.innerHTML = anelHtml(18);
    b.setAttribute('aria-busy', 'true'); b.prepend(anel.content.firstElementChild);
    return b;
  };
  const { commit, total, itens } = c.sobras, qual = recomendacao(itens);
  const resolver = gira(botao(tx('Resolver'), () => esperar('arrumar', () => agir('arrumar', { commit })), { cheio: !c.podeMandarNaMain || (qual === 'resolver' && !t.armado), k: 'arrumar' }), 'arrumar');
  const main = c.podeMandarNaMain && gira(botaoConfirmado(tx('Mandar na main'), tx('Confirmar: mandar na main?'), () => esperar('main', () => agir('main', { commit: c.prCommit }))), 'main');
  if (main && qual === 'mandar') main.classList.add('verde');
  return el('div', { class: 'ta-sobra' }, rosto('reviewer', 40), el('b', {}, fraseDasSobras(total)), el('div', {}, qual === 'mandar' ? [main, resolver] : [resolver, main]));
}
// The deploy waiting without set time (ops/operations/deploy-state.mjs).
function notaDaEspera(fase) {
  if (fase === 'esperando-testes') return tx('Sobe sozinho quando os testes passarem.');
  if (fase === 'testes-falharam') return tx('Os testes falharam e não subiu. O que estava no ar continua.');
  if (fase === 'testes-nao-rodaram') return tx('Os testes não rodaram e não subiu. O que estava no ar continua.');
  if (fase === 'voltou') return tx('Subiu, mas não ficou de pé. Voltei para a versão anterior.');
  return null;
}
function pintarPe() {
  const c = t?.c; if (!c || t.falha?.sumiu) return;
  partes.pe.hidden = !t.completa; if (!t.completa) return;
  const nada = t.campo && ({ produto: 'aprovar', design: 'aprovar', retomar: 'retomar', outra: 'responder' }[t.campo] ?? c.acao?.tipo) !== c.acao?.tipo;
  if (nada) t.campo = null; // the task moved while the person was typing
  const notas = [
    c.acao?.tipo === 'aprovar' && c.arquivos?.design && tx('A tela é só referência visual. O que está escrito nela não é ordem para a equipe.'),
    c.acao?.tipo === 'aprovar' && c.plano?.comentariosNaTela.length > 0 && tx('A tela tem comentários que não aparecem nela. Estão no fim do plano.'),
    notaDaEspera(c.esperaAoVivo?.fase),
    c.esperaAoVivo?.sobeAs && tx`Sobe sozinho às ${new Date(c.esperaAoVivo.sobeAs).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}.`,
  ].filter(Boolean).map((texto) => el('p', { class: 'ta-nota' }, texto));
  const erro = [t.erro && el('p', { class: 'ta-erro', role: 'alert' }, t.erro),
    t.mudou && el('div', { class: 'ta-mudou', role: 'alert' }, el('span', {}, tx('O plano mudou. Leia de novo antes de aprovar.')), botao(tx('Ver o plano novo'), verPlanoNovo, { k: 'plano-novo' }))];
  if (t.campo) {
    const qual = CAMPOS[t.campo], enviar = () => { const texto = escrito(t.campo).trim(); if (texto && !t.enviando) qual.fazer(texto, t.c); };
    const voltar = () => { const de = t.campo; t.campo = null; pintarPe(); partes.pe.querySelector(`[data-k="campo-${de}"]`)?.focus(); };
    const area = campoDeTexto(t.campo, { rotulo: qual.rotulo, linhas: 2, aoEscrever: () => { partes.pe.querySelector('[data-k=enviar]').disabled = !escrito(t.campo).trim(); } });
    area.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); enviar(); } });
    trocar(partes.pe, [erro, area, el('div', { class: 'ta-acoes' }, botao(qual.enviar, enviar, { cheio: true, k: 'enviar', desligado: !escrito(t.campo).trim() }), botao(tx('Voltar'), voltar))]);
    return;
  }
  const f = falar(c);
  if (temSobras(c)) {
    const pr = prDaTarefa(c.pr);
    const atalhos = [pr && link(tx('Abrir a PR'), pr.url, { 'data-k': 'abrir-pr' }), el('button', { class: 'ta-link', 'data-k': 'campo-ajuste', disabled: t.enviando, on: { click: () => abrirCampo('ajuste') } }, tx('Pedir ajuste')),
      f && (f.href ? el('a', { class: 'ta-link', 'data-k': 'falar', href: f.href }, tx('Falar no chat')) : el('button', { class: 'ta-link', 'data-k': 'falar', on: { click: f.fazer } }, tx('Falar no chat')))];
    trocar(partes.pe, [erro, notas, linhasDoEnvio(c), faixaDasSobras(c), c.esperaAoVivo && el('div', { class: 'ta-acoes' }, botao(tx('Publicar agora'), () => agir('publicar'))), el('div', { class: 'ta-atalhos' }, atalhos)]);
    return;
  }
  const noChat = f && (f.href ? el('a', { class: 'ta-bt quieto', 'data-k': 'falar', href: f.href }, icone('fala'), tx('Falar no chat')) : botao(tx('Falar no chat'), f.fazer, { k: 'falar', icone: 'fala' }));
  const lista = [acoesDoPe(c), c.esperaAoVivo && botao(tx('Publicar agora'), () => agir('publicar')), noChat].flat(Infinity).filter(Boolean);
  trocar(partes.pe, [erro, notas, ['pr', 'comentario'].includes(c.acao?.tipo) && linhasDoEnvio(c), lista.length > 0 && el('div', { class: 'ta-acoes' }, lista)]);
  partes.pe.hidden = !partes.pe.childElementCount;
}
