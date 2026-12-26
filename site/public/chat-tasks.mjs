// The Developer tasks inside the conversation (esteira.chat on): the created task card, one open request at a time, the line of what is
// running, the task tied to the field and the Board button. The conversation stays every agent's chat; conversation.js only calls the slots.
//
// Everything comes from `tarefas`, `avisos` and `confirmacoes` (GET /api/esteira/conversa, and already ready in /api/conversas?id=). Rereading is safe: each
// part keeps the signature of what it shows and only changes when the data changes. Model, card, file or attachment text goes in by textContent.
import { comMarcas, tx, txPergunta } from './language.mjs';
import { esperaDaVez, esperaDoCard, fraseDasSobras, NIVEIS_TELA, respostasEmOrdem } from './pipeline-conversation.mjs';
import { ajustarAvatares, avatarHtml } from './characters.mjs';
import { FECHADAS, nomesDosPapeis, papeisDaTarefa, quemEntregou } from './task-shape.mjs';
import { classeDoPapel, rostoDoPapel } from './dev-team.mjs';
import { criarAppsNoChat } from './open-app.mjs';
import { avisarEspera } from './turn-wait.mjs';
import { esperaDoEnvio, linhaDaRecomendacao, linhasDoEnvio, listaDeAchados, oQueTrava, recomendacao } from './review-findings.mjs';

const ANDANDO = ['grill', 'produto', 'fazendo'];
// What blocks the task comes before what only waits for them to look.
const BLOQUEIA = ['responder', 'aprovar', 'retomar', 'conta', 'decidir', 'comentario'];
const RELER_NO_TURNO = 2500, RELER_PARADO = 5000, TROCOU_SOZINHO = 450, VALE_CONFIRMAR = 5000, ACABOU_AGORA = 10 * 60_000;

// ---------- what to show (pure functions) ----------

export const chatLigadoNa = (ficha) => Boolean(ficha?.esteira) && ficha.esteira.chat !== false;
/** Who the task shows: { ids, nome }, the same as the board and popup (task-shape.mjs). With nobody (queue, ready) or paused, the name is the situation. */
export function quemEsta(t) {
  const ids = papeisDaTarefa(t);
  return { ids, nome: t.acao?.parado ? tx('Pausada') : ids.length ? nomesDosPapeis(ids) : t.estado === 'cancelado' ? tx('Cancelada') : t.estado === 'feito' ? tx('Pronto') : tx('Fila') };
}

// Such a confirmation is already the answer to what the task asks: showing both would make the owner answer the same thing twice.
const DECIDE_A_TAREFA = ['aprovar', 'cancelar', 'responder', 'criar-repo', 'desfazer', 'mudar', 'retomar'];
/** What waits for the owner, in order: confirmations, what blocks a task, what is ready for them to see. One entry per subject. */
export function pedidosAbertos({ tarefas = [], confirmacoes = [] } = {}) {
  const porNumero = new Map(tarefas.map((t) => [t.numero, t]));
  const decididas = new Set(confirmacoes.filter((c) => DECIDE_A_TAREFA.includes(c.tipo)).map((c) => c.numero));
  // Stopped in the queue by limit or login has no action on the board; here it asks for an account switch, and vanishes when it moves again.
  const dasTarefas = tarefas.map((t) => (!t.acao && t.contaParada && t.podeTrocarConta ? { ...t, acao: { tipo: 'conta' } } : t)).filter((t) => t.acao && !t.acao.parado && !decididas.has(t.numero))
    .sort((a, b) => Number(!BLOQUEIA.includes(a.acao.tipo)) - Number(!BLOQUEIA.includes(b.acao.tipo)) || String(a.atualizado ?? '').localeCompare(String(b.atualizado ?? '')) || a.numero - b.numero);
  return [
    ...confirmacoes.map((c) => ({ chave: `conf-${c.id}`, tipo: 'confirmar', numero: c.numero ?? null, confirmacao: c, tarefa: porNumero.get(c.numero) ?? null })),
    ...dasTarefas.map((t) => ({ chave: `${t.acao.tipo}-${t.numero}-${t.acao.pergunta?.id ?? ''}`, tipo: t.acao.tipo, numero: t.numero, confirmacao: null, tarefa: t })),
  ];
}
/** Those someone on the team is doing now; the Dev first. */
export const emAndamento = (tarefas = []) => tarefas.filter((t) => !t.acao && ANDANDO.includes(t.estado) && quemEsta(t).ids.length)
  .sort((a, b) => Number(quemEsta(b).ids.includes('dev')) - Number(quemEsta(a).ids.includes('dev')) || a.numero - b.numero);
/** Worth rereading: something waits or runs, or just closed (the merge and deploy are written a bit after the state). */
export const temAberta = ({ tarefas = [], confirmacoes = [] } = {}, agora = Date.now()) => confirmacoes.length > 0 || tarefas.some((t) => !FECHADAS.includes(t.estado) || agora - Date.parse(t.atualizado) < ACABOU_AGORA);

/** What goes mid-conversation, in the order it happened: the created task, the answered question, the approved plan, the one merged into main. `papel`: whose face. */
export function marcosDaConversa(avisos = []) {
  const lista = [];
  for (const a of avisos) {
    if (a.tipo === 'criada') lista.push({ id: a.id, numero: a.numero, titulo: a.titulo, tipo: 'criada', quando: Date.parse(a.quando) });
    if (a.tipo === 'duvida' && a.fechado) lista.push({ id: `${a.id}-fim`, numero: a.numero, titulo: a.titulo, tipo: 'nota', papel: a.papel?.id ?? 'pm', quando: Date.parse(a.fechado), texto: tx`você escolheu ${Object.values(a.respostas ?? {}).map((r) => `"${txPergunta(r)}"`).join(', ')}` });
    if (a.tipo === 'plano' && a.aprovado) lista.push({ id: `${a.id}-fim`, numero: a.numero, titulo: a.titulo, tipo: 'nota', papel: 'pm', quando: Date.parse(a.fechado), texto: tx('plano aprovado') });
    if (a.tipo === 'resolver') lista.push({ id: a.id, numero: a.numero, titulo: a.titulo, tipo: 'nota', papel: 'reviewer', quando: Date.parse(a.quando), texto: tx('você pediu para resolver o que a revisão deixou') });
    if (a.tipo === 'na-main') lista.push({ id: a.id, numero: a.numero, titulo: a.titulo, tipo: 'na-main', quando: Date.parse(a.quando), pr: a.pr ?? null, noAr: a.noAr === true });
  }
  return lista.sort((a, b) => a.quando - b.quando);
}
/**
 * After which speech what happened goes: `falas` are { quando, minha } in screen order, and the running turn is the agent's last.
 * Goes after the last earlier speech; if it is the owner's, after its reply (the one that created the task, or the thinking), so nothing sits between
 * question and reply. -1: no place yet (goes to the end). null: its speech is not on screen (`cortada`: the conversation is long and the
 * start was left out).
 */
export function lugarDoMarco(marco, falas, { cortada = false } = {}) {
  if (!Number.isFinite(marco.quando)) return -1;
  if (cortada && falas.length && marco.quando < falas[0].quando) return null;
  const i = falas.findLastIndex((f) => f.quando <= marco.quando);
  if (i < 0) return falas.length && marco.tipo !== 'criada' ? null : falas.findIndex((f) => !f.minha);
  return falas[i].minha && falas[i + 1]?.minha === false ? i + 1 : i;
}

const minuscula = (s) => (s ? s[0].toLowerCase() + s.slice(1) : '');
export const prDe = (url) => { const m = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)\/?$/.exec(String(url ?? '')); return m ? { url: m[0], repo: m[1], numero: m[2] } : null; };
const O_QUE_ESCREVER = { responder: tx('Sua resposta'), retomar: tx('Sua resposta'), aprovar: tx('O que mudar no plano?'), pr: tx('O que ajustar?'), conferir: tx('O que ajustar?') };
export const dicaDaLigada = (t) => O_QUE_ESCREVER[t?.acao?.tipo] ?? tx('Mensagem sobre esta tarefa');

// ---------- the screen ----------

const el = (tag, classe, ...filhos) => { const n = document.createElement(tag); if (classe) n.className = classe; n.append(...filhos.filter((f) => f != null && f !== '')); return n; };
const deHtml = (html) => { const t = document.createElement('template'); t.innerHTML = html; return t.content.firstElementChild; };
const rosto = (id, tamanho) => { const r = deHtml(rostoDoPapel(id, tamanho)); ajustarAvatares(el('i', '', r)); return r; };
// The thinking face, the same drawing as rostoVivo (conversation.js); the style is that one (.bt-av). Waiting for its turn to test, it stays still.
const rostoPensando = (id, parado = false) => (parado ? el('span', 'bt-av', rosto(id, 30)) : el('span', 'bt-av vivo', rosto(id, 30), deHtml('<span class="bt-pontos" aria-hidden="true"><i></i><i></i><i></i></span>')));
const TRACOS = {
  dir: 'm9 5 7 7-7 7', x: 'm6 6 12 12M18 6 6 18', quero: 'M12 5v14M5 12h14', fala: 'M4 5.5h16v11H11l-4.5 3.5v-3.5H4Z', sobe: 'm6 14.5 6-6 6 6',
  conserta: 'M14.5 6.500a4 4 0 0 1 5-1.3l-2.7 2.7 1.5 1.8 2.5-2.600a4 4 0 0 1-5.6 4.7L8 19.500a2 2 0 0 1-3-3l7.2-7a4 4 0 0 1 2.3-3Z',
};
const icone = (nome) => deHtml(`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${TRACOS[nome]}"/></svg>`);
const botao = (texto, k, fazer, classe = '') => { const b = el('button', `ch-bt ${classe}`.trim(), texto); b.type = 'button'; b.dataset.k = k; b.addEventListener('click', () => fazer(b)); return b; };
const linha = (texto, classe = '') => el('p', classe, texto);

export const EXEMPLOS = [['conserta', tx('Conserta um erro que eu achei')], ['quero', tx('Quero uma função nova')], ['fala', tx('Como estão as tarefas?')], ['sobe', tx('Passa uma tarefa na frente')]];

/**
 * `d` are conversation.js's slots: $ (by id), pedir(url, dados), agente() (the sheet), conversa() (the id), turno() (this conversation's turn or
 * null), vivo() (the live bubble), cortada(), lendoNoLugar(fazer), tocar, jaVisto, avisar(texto), aoLer(tarefas, abriu), aoLigar(), focar(),
 * mandar(texto, tarefa) (the message to the agent a card button writes for the owner).
 */
export function criarChatDeTarefas(d) {
  const $ = d.$, vazio = () => ({ id: null, tarefas: [], avisos: [], confirmacoes: [] });
  let dados = vazio(), ligado = null, vez = 0, lidoEm = 0, noTurno = false, relogio = null;
  let mostrado = null, escolhido = null, trocouEm = -Infinity, recado = '', assPedido = '', assAnda = '', vistas = null;
  let armado = null, desarma = null; // the two-tap button they already tapped once: `main-5`, `aprovar-3-<version>`
  const enviando = new Set(), resolvidas = new Set(), respostas = new Map(), ligadas = new Map(), marcos = new Map(), lugares = new Map();
  const tarefa = (n) => dados.tarefas.find((t) => t.numero === n) ?? null;
  const apps = criarAppsNoChat({ pedir: d.pedir, mandar: d.mandar, rosto, reler: () => ler() });

  // The request and the running line stay in the conversation, at the time they happened: what is written after comes below. `m.quando` never
  // goes back: answering one request does not pull the other up, and a task changing stage does not move.
  const lugarPedido = el('div', 'ch-ponta'), lugarAnda = el('div', 'ch-ponta'); lugarAnda.setAttribute('aria-live', 'off');
  const pontas = [lugarPedido, lugarAnda].map((no) => ({ no, m: { tipo: 'ponta', quando: null } })), [doPedido, doQueAnda] = pontas;
  let desvio = 0; // the server clock minus this one
  function acertarHora(x, desdes) {
    if (!x.no.childElementCount) { x.no.remove(); x.m.quando = x.fala = null; return; }
    const horas = desdes.map((d) => Date.parse(d)).filter(Number.isFinite), quando = horas.length ? Math.max(...horas) : x.m.quando ?? Date.now() + desvio;
    if (x.m.quando === null || quando > x.m.quando) Object.assign(x, { m: { id: `${x === doPedido ? 'pedido' : 'anda'}-${dados.id}-${quando}`, tipo: 'ponta', quando }, fala: null });
  }

  // Repainting removes the focused button: focus returns to the one with the same key.
  function trocarFilhos(caixa, novos) {
    const foco = caixa.contains(document.activeElement) ? document.activeElement : null, k = foco?.dataset.k, de = foco?.selectionStart, ate = foco?.selectionEnd;
    const rolou = caixa.querySelector('.rf-achados ul')?.scrollTop;
    caixa.replaceChildren(...novos);
    if (rolou) { const ul = caixa.querySelector('.rf-achados ul'); if (ul) ul.scrollTop = rolou; }
    const volta = k && [...caixa.querySelectorAll('[data-k]')].find((n) => n.dataset.k === k);
    if (volta) { volta.focus({ preventScroll: true }); if (Number.isInteger(de) && volta.setSelectionRange) volta.setSelectionRange(de, ate); }
  }

  async function abrirTarefa(numero, volta, aba) {
    try {
      const { abrirTarefa: abrir } = await import('/task-popup.mjs');
      await abrir(numero, { volta, ...(aba && { aba }), aoMudar: () => ler(), conversa: d.conversa() });
    } catch { location.href = `/quadro?agente=${encodeURIComponent(d.agente().id)}&tarefa=${numero}`; }
  }
  // The task name, which opens the popup; another conversation's is not in `tarefas`, and the popup opens it too.
  const nomeDaTarefa = (numero, titulo, k) => { const b = el('button', 'ch-alvo', titulo ?? tx`Tarefa ${numero}`); b.type = 'button'; b.dataset.k = k; b.addEventListener('click', () => abrirTarefa(numero, b)); return b; };
  // What the review left, or what holds the task, is the Reviewer speaking.
  const daRevisao = (t) => Boolean(t.travando || (t.acao?.tipo === 'pr' && t.sobras));
  function topo(item) {
    const t = item.tarefa, ids = !t ? [] : !item.confirmacao && daRevisao(t) ? ['reviewer'] : papeisDaTarefa(t), titulo = t?.titulo ?? item.confirmacao?.titulo;
    if (!ids.length && item.numero == null) return { id: null, no: null };
    return { id: ids[0] ?? null, no: el('div', 'ch-quem', ...(ids.length ? [rosto(ids[0], 28), el('b', '', nomesDosPapeis(ids))] : []), nomeDaTarefa(item.numero, titulo, 'alvo')) };
  }

  // ---------- the open request ----------

  const mais = (texto, corpo, k) => { const s = el('summary', '', el('span', '', texto), icone('dir')); s.dataset.k = k; return el('details', 'ch-mais', s, corpo); };
  const verOPlano = (numero, rotulo = tx('Ver o plano')) => botao(rotulo, 'plano', (b) => { if (!cedo()) abrirTarefa(numero, b, 'plano'); }, 'cheio');
  const partes = (t) => (t?.plano?.partes?.length ? [el('ol', '', ...t.plano.partes.map((p) => el('li', '', p)))] : []);
  const acoes = (...bs) => el('div', 'ch-acoes', ...bs);
  function corpoDaConfirmacao(c, t) {
    const doPlano = t ?? c; // a task born in another conversation is not in `tarefas`: its plan comes in the confirmation
    const diz = [c.vale === 'geral' ? tx('Vale para todos os agentes.') : c.vale === 'agente' ? tx('Vale só para este agente.') : '',
      c.parte === 'tela' ? tx('A mudança é na tela.') : c.parte === 'plano' ? tx('A mudança é no plano.') : '', c.retoma ? tx('A tarefa volta a andar.') : ''].filter(Boolean);
    return [
      el('h4', 'ch-cru', c.pergunta), ...(c.texto ? [el('div', 'ch-texto', c.texto)] : []),
      ...(c.respostas?.length ? [el('dl', 'ch-respostas', ...c.respostas.flatMap((r) => [el('dt', '', txPergunta(r.pergunta)), el('dd', '', txPergunta(r.resposta))]))] : []),
      ...(c.tarefas?.length ? [el('ul', 'ch-novas', ...c.tarefas.map((n, i) => el('li', '', el('b', '', n.titulo),
        el('small', '', [n.repo, NIVEIS_TELA.find((x) => x.valor === n.modo)?.rotulo].filter(Boolean).join(', ')),
        ...(n.pedido && n.pedido.trim() !== n.titulo.trim() ? [mais(tx('Ver o pedido inteiro'), el('div', 'ch-texto', comMarcas(n.pedido)), `pedido-${i}`)] : []))))] : []),
      ...(c.tipo === 'aprovar' ? partes(doPlano) : []),
      ...(diz.length ? [linha(diz.join(' '), 'ch-vale')] : []),
      acoes(...(c.tipo === 'aprovar' ? [botaoDeAprovar(doPlano), verOPlano(c.numero, c.sim)] : [botao(c.sim, 'sim', () => decidir(c, true), 'cheio')]), botao(c.nao, 'nao', () => decidir(c, false))),
    ];
  }
  const respostaDe = (p) => { if (!respostas.has(p.id)) respostas.set(p.id, { textos: [], marcadas: new Set(), escrita: null }); return respostas.get(p.id); };
  function corpoDaDuvida(t) {
    const p = t.acao.pergunta, r = respostaDe(p), i = Math.min(r.textos.length, p.perguntas.length - 1), q = p.perguntas[i], varias = q.multiSelect === true;
    const escolhe = (valor, escrita = false) => { r.textos[i] = valor; r.marcadas.clear(); r.escrita = null; if (r.textos.length < p.perguntas.length) return pintarPedido(true); return mandar('/api/esteira/responder', { numero: t.numero, id: p.id, respostas: respostasEmOrdem(p.perguntas, r.textos) }, () => { r.textos.length = i; if (escrita) { r.escrita = valor; pintarPedido(true); } }); };
    const opcoes = (q.options ?? []).map((o, k) => {
      const b = el('button', 'ch-opcao', el('b', '', txPergunta(o.label)), ...(o.description ? [el('small', '', txPergunta(o.description))] : [])); b.type = 'button'; b.dataset.k = `op-${k}`;
      if (varias) b.setAttribute('aria-pressed', String(r.marcadas.has(o.label)));
      b.addEventListener('click', () => { if (cedo()) return; if (!varias) return escolhe(o.label); if (!r.marcadas.delete(o.label)) r.marcadas.add(o.label); pintarPedido(true); });
      return b;
    });
    // Written here, the answer goes straight to whoever asked: without passing the chat or asking confirmation of what they just wrote.
    // The text stays in `escrita`: the reread redraws the card mid-typing.
    const campo = () => {
      const c = el('textarea', 'ch-escrita'), envia = botao(tx('Enviar'), 'envia-texto', () => { if (r.escrita?.trim()) escolhe(r.escrita.trim(), true); }, 'cheio');
      c.rows = 2; c.maxLength = 4000; c.value = r.escrita; c.dataset.k = 'escrita'; c.setAttribute('aria-label', tx('Sua resposta')); envia.disabled = !r.escrita.trim();
      c.addEventListener('input', () => { r.escrita = c.value; envia.disabled = !c.value.trim(); });
      c.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); envia.click(); }
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fechar(); }
      });
      return el('div', 'ch-escreve', c, acoes(envia, botao(tx('Cancelar'), 'fecha-texto', fechar)));
    };
    const focar = (k) => lugarPedido.querySelector(`[data-k="${k}"]`)?.focus({ preventScroll: true });
    const fechar = () => { r.escrita = null; pintarPedido(true); focar('liga'); };
    const abrir = () => { if (cedo()) return; r.escrita = ''; pintarPedido(true); focar('escrita'); };
    const enviar = varias ? botao(tx('Enviar'), 'enviar', () => escolhe((q.options ?? []).map((o) => o.label).filter((x) => r.marcadas.has(x)).join(', ')), 'cheio') : null;
    if (enviar) enviar.disabled = !r.marcadas.size;
    return [...(p.perguntas.length > 1 ? [linha(tx`${i + 1} de ${p.perguntas.length}`, 'ch-passo')] : []), el('h4', 'ch-cru', txPergunta(q.question)), el('div', 'ch-opcoes', ...opcoes),
      r.escrita === null ? acoes(enviar, botao(tx('Responder com texto'), 'liga', abrir, opcoes.length ? 'quieto' : '')) : campo()];
  }
  const TAREFA = {
    responder: corpoDaDuvida,
    aprovar: (t) => [el('h4', '', tx('Plano para aprovar')), ...partes(t),
      acoes(botaoDeAprovar(t), verOPlano(t.numero), botao(tx('Mudar'), 'liga', () => ligar(t.numero)))],
    conta: (t) => [el('h4', '', t.contaParada === 'login' ? tx('Login expirado') : tx('Parada no limite')), linha(esperaDoCard(t)?.texto ?? ''),
      acoes(botaoDaConta(t, 'cheio'), botao(tx('Ver detalhes'), 'abre', (b) => abrirTarefa(t.numero, b)))],
    retomar: (t) => t.travando ? [el('h4', '', tx('Travou num problema da revisão')), oQueTrava(t.travando),
      acoes(botao(tx('Responder'), 'liga', () => ligar(t.numero), 'cheio'), botao(tx('Retomar'), 'sim', () => mandar('/api/esteira/retomar', { numero: t.numero })))] : [el('h4', '', tx('Travou')), ...(t.motivo ? [linha(t.motivo)] : []),
      acoes(t.contaParada && t.podeTrocarConta ? botaoDaConta(t) : null, botao(tx('Retomar'), 'sim', () => mandar('/api/esteira/retomar', { numero: t.numero }), 'cheio'), botao(tx('Responder'), 'liga', () => ligar(t.numero)))],
    decidir: (t) => [el('h4', '', tx('Falta a sua decisão')), t.travando ? oQueTrava(t.travando) : linha(tx('O Dev e a revisão não concordaram num ponto.')), acoes(botao(t.travando ? tx('Ver e decidir') : tx('Ver detalhes'), 'abre', (b) => abrirTarefa(t.numero, b, 'revisao'), 'cheio'))],
    comentario: (t) => [el('h4', '', tx('Comentaram na PR')), linha(tx('Escolha o que a equipe deve atender.')), acoes(botao(tx('Ver detalhes'), 'abre', (b) => abrirTarefa(t.numero, b), 'cheio'), linkDaPr(t))],
    conferir: (t) => [el('h4', '', tx('No ar, falta você conferir')), acoes(botao(tx('Ver detalhes'), 'abre', (b) => abrirTarefa(t.numero, b), 'cheio'), botao(tx('Pedir ajuste'), 'liga', () => ligar(t.numero)))],
    pr: (t) => {
      const pr = prDe(t.acao.pr), indo = t.indoParaMain || enviando.has(mostrado), nomeDaPr = pr && tx`${pr.repo}, PR ${pr.numero}`;
      if (t.sobras && !indo) return corpoDasSobras(t, pr, nomeDaPr);
      return [el('h4', '', indo ? tx('Mandando para a main') : tx('PR pronta')), ...(pr ? [linha(nomeDaPr)] : []), ...(indo ? [] : linhasDoEnvio(t)),
        acoes(t.podeMandarNaMain && !indo ? botaoDaMain(t) : null, linkDaPr(t, 'cheio'), botao(tx('Ver detalhes'), 'abre', (b) => abrirTarefa(t.numero, b), pr ? '' : 'cheio'))];
    },
  };
  // The PR is ready with small findings open: each one, the advice, and the choice between solving and sending. The advised button comes first.
  function corpoDasSobras(t, pr, nomeDaPr) {
    const { itens, commit, total } = t.sobras, qual = recomendacao(itens), diz = el('p', 'ch-diz', linhaDaRecomendacao(itens));
    if (pr) { const a = el('a', '', nomeDaPr); a.href = pr.url; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.dataset.k = 'pr-nome'; diz.append(' ', a); }
    const main = t.podeMandarNaMain ? botaoDaMain(t, qual === 'mandar' ? 'verde' : '') : null, cheio = !main || (qual === 'resolver' && armado !== chaveDaMain(t));
    const resolver = botao(tx('Resolver'), 'resolver', () => { if (cedo()) return; desarmar(); mandar('/api/esteira/arrumar', { numero: t.numero, commit }); }, cheio ? 'cheio' : '');
    return [el('h4', '', fraseDasSobras(total)), diz, listaDeAchados(itens), ...linhasDoEnvio(t),
      acoes(...(qual === 'mandar' ? [main, resolver] : [resolver, main]), t.aceitaMain === false || t.mudou || t.testes?.estado === 'parados' ? linkDaPr(t) : null)];
  }
  function linkDaPr(t, classe = '') {
    const pr = prDe(t.acao.pr ?? t.pr); if (!pr) return null;
    const a = el('a', `ch-bt ${classe}`.trim(), tx('Abrir a PR')); a.href = pr.url; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.dataset.k = 'pr'; return a;
  }

  // The same "…" menu (task-actions.mjs), which only enters the page when asked.
  function botaoDaConta(t, classe) {
    const b = botao(tx('Trocar a conta'), 'conta', async () => {
      if (cedo()) return;
      const { abrirContas } = await import('/task-actions.mjs');
      await abrirContas(b, t, (rota, corpo) => mandar(`/api/esteira/${rota}`, { numero: t.numero, ...corpo }));
    }, classe);
    b.setAttribute('aria-haspopup', 'menu'); b.setAttribute('aria-expanded', 'false');
    return b;
  }

  // Two taps, as in the popup: the first asks and counts for 5 s, and a reread midway does not undo it. Only the second sends.
  const emDoisToques = (qual, k, texto, pergunta, fazer, classe = 'verde') => (armado === qual ? botao(pergunta, k, fazer, 'verde') : botao(texto, k, () => {
    if (cedo()) return;
    desarmar(); armado = qual; desarma = setTimeout(() => { desarmar(); pintarPedido(true); }, VALE_CONFIRMAR);
    trocouEm = performance.now(); pintarPedido(true); // the double click does not confirm
  }, classe));
  const chaveDaMain = (t) => `main-${t.numero}-${t.prCommit}`;
  const botaoDaMain = (t, classe) => emDoisToques(chaveDaMain(t), 'main', tx('Mandar na main'), tx('Confirmar: mandar na main?'), () => mandarNaMain(t.numero, t.prCommit), classe);
  // The yes counts for the version that came with this card's parts: a new plan goes back to the first tap. Without version there is no text to approve.
  function botaoDeAprovar(t) {
    const versao = t?.plano?.versao; if (!versao) return null;
    return emDoisToques(`aprovar-${t.numero}-${versao}`, 'aprovar', tx('Aprovar'), tx('Confirmar: aprovar o plano?'), async () => {
      if (cedo()) return;
      const daqui = tarefa(t.numero); desarmar();
      if (await enviarUmaVez(mostrado, '/api/esteira/aprovar', { numero: t.numero, versao }) && !daqui) d.avisar(tx('Plano aprovado.')); // the note stays in the task conversation
    });
  }
  const desarmar = () => { clearTimeout(desarma); armado = null; };
  async function mandarNaMain(numero, commit) {
    if (cedo()) return;
    desarmar();
    const envio = enviarUmaVez(mostrado, '/api/esteira/main', { numero, commit }), id = dados.id;
    pintarPedido(true); // the card already says it is going
    if ((await envio)?.card?.estado !== 'na-fila' || dados.id !== id) return;
    recado = tx('A main mudou no mesmo lugar e deu conflito. O Dev vai arrumar. Quando a PR ficar pronta de novo, toque em Mandar na main outra vez.'); pintarPedido();
  }

  // The card changed by itself under the finger: a click already coming does not count for the new one.
  const cedo = () => performance.now() - trocouEm < TROCOU_SOZINHO;
  const assinaturaDe = (item) => JSON.stringify([item.chave, item.confirmacao, item.tarefa && [item.tarefa.titulo, item.tarefa.papeis, item.tarefa.motivo, item.tarefa.acao, item.tarefa.plano, item.tarefa.podeMandarNaMain, item.tarefa.prCommit, item.tarefa.indoParaMain, item.tarefa.sobras, item.tarefa.travando, item.tarefa.aceitaMain, esperaDoEnvio(item.tarefa), item.tarefa.contaParada, item.tarefa.podeTrocarConta, item.tarefa.retomarEm, item.tarefa.conta]]);
  // An answered confirmation still hides the same task's request, until the next read says how it ended.
  const abertos = () => pedidosAbertos(dados).filter((x) => !resolvidas.has(x.chave));
  function pintarPedido(forcar = false) {
    const lista = abertos(), antes = mostrado;
    // What they chose or were already reading stays; a new confirmation takes the place, because it answers what they just asked.
    const nova = lista.find((x) => x.tipo === 'confirmar' && x.chave !== antes && !(vistas?.has(x.chave)));
    const item = (nova && antes?.startsWith('conf-') !== true ? nova : null) ?? lista.find((x) => x.chave === escolhido) ?? lista.find((x) => x.chave === antes) ?? lista[0] ?? null;
    vistas = new Set(lista.map((x) => x.chave));
    const ass = JSON.stringify([item && assinaturaDe(item), lista.length, recado]);
    if (!forcar && ass === assPedido) return;
    assPedido = ass; mostrado = item?.chave ?? null;
    if (antes && mostrado && antes !== mostrado && escolhido !== mostrado) trocouEm = performance.now();
    const partesDaTela = [];
    if (recado) { const x = el('button', 'ch-x', icone('x')); x.type = 'button'; x.dataset.k = 'recado'; x.setAttribute('aria-label', tx('Fechar o aviso')); x.addEventListener('click', () => { recado = ''; pintarPedido(); }); const r = el('div', 'ch-recado', el('span', '', recado), x); r.setAttribute('role', 'alert'); partesDaTela.push(r); }
    if (item) {
      const { id, no } = topo(item), s = el('section', `ch-pede ${classeDoPapel(id)}`.trim(), no, ...(item.confirmacao ? corpoDaConfirmacao(item.confirmacao, item.tarefa) : TAREFA[item.tipo](item.tarefa)));
      s.dataset.chave = item.chave; s.setAttribute('aria-label', tx('Esperando você')); partesDaTela.push(s);
      if (enviando.has(item.chave)) travar(s, true);
      const n = lista.length - 1;
      if (n) {
        const b = el('button', 'ch-outro', el('span', '', n === 1 ? tx('Mais 1 esperando você') : tx`Mais ${n} esperando você`), icone('dir')); b.type = 'button'; b.dataset.k = 'outro';
        b.addEventListener('click', () => { escolhido = lista[(lista.findIndex((x) => x.chave === item.chave) + 1) % lista.length].chave; recado = ''; pintarPedido(true); });
        partesDaTela.push(b);
      }
    }
    trocarFilhos(lugarPedido, partesDaTela);
    acertarHora(doPedido, lista.map((x) => x.confirmacao?.quando ?? x.tarefa?.desde)); encaixar();
  }
  const travar = (s, sim) => { s?.classList.toggle('indo', sim); s?.setAttribute('aria-busy', String(sim)); };
  const secao = (chave) => lugarPedido.querySelector(`.ch-pede[data-chave="${CSS.escape(chave)}"]`);

  // One send per card, with focus and text in place. The read already in flight is from before the click: no longer counts.
  async function enviarUmaVez(chave, rota, corpo) {
    if (cedo() || enviando.has(chave)) return null;
    enviando.add(chave); vez++; recado = ''; travar(secao(chave), true);
    try { const r = await d.pedir(rota, corpo); resolvidas.add(chave); if (escolhido === chave) escolhido = null; return r; }
    catch (e) { recado = e.message; return null; }
    finally { enviando.delete(chave); vez++; travar(secao(chave), false); d.lendoNoLugar(() => pintarPedido(true)); await ler(); }
  }
  async function decidir(c, sim) {
    const r = await enviarUmaVez(`conf-${c.id}`, '/api/esteira/confirmacao', { id: c.id, sim, conversa: d.conversa() });
    if (r?.sim && r.texto) d.avisar(r.texto);
  }
  async function mandar(rota, corpo, desfazer) { if (!(await enviarUmaVez(mostrado, rota, corpo))) desfazer?.(); }

  // ---------- what is running ----------

  function dizer(t) {
    const q = quemEsta(t), vez = esperaDaVez(t) !== null, b = el('button', `ch-anda-um${vez ? ' na-vez' : ''}`, rostoPensando(q.ids[0], vez), el('span', '', el('b', '', q.nome), ` ${minuscula(t.progresso?.frase ?? '')}`, el('em', '', t.titulo)));
    b.type = 'button'; b.title = t.titulo; b.dataset.k = `anda-${t.numero}`; b.addEventListener('click', () => abrirTarefa(t.numero, b)); return b;
  }
  function pintarAnda() { const l = emAndamento(dados.tarefas); linhaDoQueAnda(l); acertarHora(doQueAnda, l.map((t) => t.desde)); }
  function linhaDoQueAnda(l) {
    const ass = JSON.stringify(l.map((t) => [t.numero, t.titulo, t.papeis, t.progresso?.frase, esperaDaVez(t) !== null]));
    if (ass === assAnda) return;
    assAnda = ass;
    const aberta = lugarAnda.querySelector('details')?.open === true;
    if (!l.length) return lugarAnda.replaceChildren();
    if (l.length === 1) return trocarFilhos(lugarAnda, [el('div', 'ch-anda', dizer(l[0]))]);
    // The first stays on the line opening the list; open, it also leads to the task by name.
    const um = dizer(l[0]), s = el('summary', '', ...um.childNodes, el('small', '', tx`mais ${l.length - 1}`), icone('dir')), n = el('details', 'ch-anda', s, el('ul', '', ...l.slice(1).map((t) => el('li', '', dizer(t)))));
    s.dataset.k = 'anda'; s.classList.toggle('na-vez', um.classList.contains('na-vez')); n.open = aberta;
    n.addEventListener('toggle', () => { if (n.open) n.scrollIntoView({ block: 'nearest' }); }); // opened at the screen foot, the list would be hidden
    const nome = s.querySelector('em'), abre = nomeDaTarefa(l[0].numero, l[0].titulo, `anda-${l[0].numero}`);
    nome.replaceChildren(abre); abre.addEventListener('click', (e) => e.preventDefault());
    trocarFilhos(lugarAnda, [n]);
  }

  // ---------- mid-conversation ----------

  function cartaoDaCriada(m) {
    // Finished, the face of who delivered it stays. On main, what says it ended is the green card: here only its name is left.
    const t = tarefa(m.numero), q = quemEsta(t ?? {}), fechada = FECHADAS.includes(t?.estado), entrou = naMain(t), nome = el('span', 'ch-nome', t?.titulo ?? m.titulo), id = q.ids[0] ?? (fechada ? quemEntregou(t) : null), cara = id ? rosto(id, 28) : null;
    const b = el('button', `ch-ct ${classeDoPapel(q.ids[0])}`.trim(), ...(entrou ? [el('span', 'ch-quem', cara, nome)] : [el('span', 'ch-quem', cara, el('b', '', q.nome)), nome]));
    b.type = 'button'; b.dataset.k = `ct-${m.numero}`; b.classList.toggle('sem-papel', !q.ids.length); b.classList.toggle('na-vez', esperaDaVez(t) !== null); b.addEventListener('click', () => abrirTarefa(m.numero, b)); return b;
  }
  const naMain = (t) => t?.estado === 'feito' && dados.avisos.some((a) => a.tipo === 'na-main' && a.numero === t.numero);
  const notaDo = (m) => el('p', 'ch-nota', rosto(m.papel, 22), nomeDaTarefa(m.numero, tarefa(m.numero)?.titulo ?? m.titulo, `nota-${m.id}`), el('span', '', m.texto));
  // Two PRs of the same task give two cards: the app stays on the last.
  const temApp = (m) => m.tipo === 'na-main' && apps.tem(m.numero) && dados.avisos.findLast((a) => a.tipo === 'na-main' && a.numero === m.numero)?.id === m.id;
  // The agent tells that the task entered main, when it entered. Stays in the conversation.
  function cartaoDaMain(m) {
    const ficha = d.agente(), cara = deHtml(avatarHtml(ficha, 28, 'deco')), pr = prDe(m.pr), [antes, depois] = tx`Pronto, ${'\0'} entrou na main.`.split('\0');
    ajustarAvatares(el('i', '', cara));
    const s = el('section', 'ch-main', el('div', 'ch-quem', cara, el('b', '', ficha.nome)), el('p', '', antes, nomeDaTarefa(m.numero, tarefa(m.numero)?.titulo ?? m.titulo, `main-${m.id}`), depois, m.noAr ? ` ${tx('Já está no ar.')}` : ''));
    if (temApp(m)) { s.classList.add('com-app'); s.append(apps.para(m.numero, pr?.url)); }
    else if (pr) { const a = el('a', '', tx`Abrir a PR ${pr.numero}`); a.href = pr.url; a.target = '_blank'; a.rel = 'noopener noreferrer'; s.append(a); }
    return s;
  }
  function pintarMarcos() {
    const lista = marcosDaConversa(dados.avisos), vivos = new Set(lista.map((m) => m.id));
    for (const [id, x] of marcos) if (!vivos.has(id)) { x.no.remove(); marcos.delete(id); }
    for (const m of lista) {
      const t = tarefa(m.numero), ass = JSON.stringify([m.texto, m.pr, m.noAr, t?.titulo ?? m.titulo, m.tipo === 'criada' && [quemEsta(t ?? {}), t?.entregou, t?.etapa, naMain(t), esperaDaVez(t) !== null], temApp(m)]), ja = marcos.get(m.id);
      if (ja?.ass === ass) continue;
      const no = m.tipo === 'criada' ? cartaoDaCriada(m) : m.tipo === 'na-main' ? cartaoDaMain(m) : notaDo(m), foco = document.activeElement, focado = ja?.no.contains(foco);
      if (ja) { ja.no.replaceWith(no); if (focado) (no.contains(foco) ? foco : no.matches('button') ? no : no.querySelector('button')).focus({ preventScroll: true }); }
      marcos.set(m.id, { ...ja, m, no, ass });
    }
  }
  // The time of each speech, on the server clock: the stored one, or the local corrected. The running turn's is when it started.
  const horaDe = (f) => (f._salva && Number(f.dataset.quando) > 0 ? Number(f.dataset.quando) : Number(f.dataset.hora ?? f.dataset.quando ?? f.dataset.desde) + desvio);
  /** Each milestone in its place. Runs after each batch of speeches; what is already in place does not move, not even when the speech time changes. */
  function encaixar() {
    if (!ligado || dados.id !== d.conversa()) return;
    const c = $('conversa'), vivo = d.vivo(), els = [...c.querySelectorAll(':scope > .cv-msg')].filter((f) => f === vivo || !f.classList.contains('digitando')), falas = els.map((f) => ({ quando: horaDe(f), minha: f.classList.contains('user') }));
    const depois = new Map(); // the speech (null: conversation without any) -> the milestones, in order, and finally the request and what is running
    for (const x of [...[...marcos.values()].sort((a, b) => a.m.quando - b.m.quando), ...pontas.filter((x) => x.m.quando !== null)]) {
      // The running turn's and the one waiting for them to read still change place: meanwhile, the time counts.
      if (!x.fala?.isConnected || x.movel) {
        // Redrawn (the person went to another conversation and back), the speech that entered live brings no time: the previous counts, by text.
        const volta = lugares.get(x.m.id), i = lugarDoMarco(x.m, falas, { cortada: d.cortada() });
        x.fala = (volta && els.findLast((f) => f._base === volta)) || null;
        if (!x.fala && i === null) {
          if (x.m.tipo !== 'ponta') { x.no.remove(); continue; }
          // What still waits for the owner does not vanish with the conversation start: stays at its top.
          const alto = els[0].previousElementSibling?.matches('.cv-quando') ? els[0].previousElementSibling : els[0];
          if (alto.previousElementSibling !== x.no) alto.before(x.no);
          continue;
        }
        x.fala ??= els[i] ?? null; x.movel = x.fala?.matches('.digitando, .na-fila') === true;
      }
      if (x.fala?._base && !x.movel) lugares.set(x.m.id, x.fala._base);
      const onde = x.fala ?? els.at(-1) ?? null;
      depois.set(onde, [...(depois.get(onde) ?? []), x]);
    }
    const grupos = new Set();
    for (const [fala, xs] of depois) {
      // The approval request and the skill proposal belong to the speech: stay glued to it, before what came after.
      let cursor = fala;
      while (cursor?.nextElementSibling?.matches('.cv-aprov, .cv-skill')) cursor = cursor.nextElementSibling;
      for (let i = 0; i < xs.length;) {
        let j = i + 1; // as criadas seguidas dividem a mesma fileira
        while (xs[i].m.tipo === 'criada' && xs[j]?.m.tipo === 'criada') j++;
        const juntos = xs.slice(i, j);
        let no = juntos[0].no;
        if (juntos[0].m.tipo === 'criada') {
          no = juntos.map((x) => x.no.parentNode).find((p) => p?.classList?.contains('ch-criadas') && !grupos.has(p)) ?? el('div', 'ch-criadas');
          if (juntos.length !== no.children.length || juntos.some((x, k) => no.children[k] !== x.no)) no.replaceChildren(...juntos.map((x) => x.no));
          grupos.add(no);
        }
        if (cursor ? cursor.nextElementSibling !== no : no.parentNode !== c) { if (cursor) cursor.after(no); else $('esteira-ponta').before(no); }
        cursor = no; i = j;
      }
    }
    for (const g of c.querySelectorAll(':scope > .ch-criadas')) if (!grupos.has(g)) g.remove();
  }

  // ---------- ler ----------

  function receber(id, r, desde) {
    if (id !== d.conversa()) return;
    const primeira = dados.id !== id, naTela = dados.confirmacoes.find((c) => `conf-${c.id}` === mostrado);
    dados = { id, tarefas: r.tarefas ?? [], avisos: r.avisos ?? [], confirmacoes: r.confirmacoes ?? [] }; lidoEm = performance.now(); apps.receber(r.apps, desde);
    if (Number.isFinite(Date.parse(r.agora))) desvio = Date.parse(r.agora) - Date.now();
    if (!ligado) return;
    const chaves = dados.confirmacoes.filter((c) => !resolvidas.has(`conf-${c.id}`)).map((c) => `conf-${c.id}`);
    if (primeira) { d.jaVisto(chaves); vistas = null; }
    else {
      const novas = chaves.filter((k) => !vistas?.has(k));
      if (novas.length) d.tocar('aviso', { conversa: id, chaves: novas });
      // The one they were reading left without them deciding: the screen says why.
      // Approved in the popup: it is answered. Without the task here it cannot be known, and only warns who was mid two taps.
      const t = tarefa(naTela?.numero), aprovou = naTela?.tipo === 'aprovar' && (t ? t.acao?.tipo !== 'aprovar' : !armado);
      if (naTela && !aprovou && !recado && !chaves.includes(mostrado) && !resolvidas.has(mostrado)) recado = Date.parse(naTela.vence) <= Date.now() ? tx('Este pedido venceu. Peça de novo no chat.') : tx('Este pedido não vale mais: a tarefa mudou ou ele já foi respondido.');
    }
    // The confirmation id does not return. The task may ask the same again: the new read says.
    for (const k of resolvidas) if (!k.startsWith('conf-')) resolvidas.delete(k);
    d.lendoNoLugar(() => { pintarMarcos(); pintarPedido(); pintarAnda(); encaixar(); pintarLigada(); marcarFalas(); });
    avisarEspera(dados.tarefas, { quieto: primeira }); d.aoLer(dados.tarefas, primeira); ligarDoEndereco();
  }
  async function ler() {
    const id = d.conversa(); if (!ligado || !id) return;
    const minha = ++vez, desde = performance.now(); let r;
    try { r = await d.pedir(`/api/esteira/conversa?conversa=${encodeURIComponent(id)}`); } catch { return; /* what is on screen stays */ }
    if (minha === vez) receber(id, r, desde);
  }
  function tique() {
    if (!ligado || document.hidden) return;
    apps.tique(); if (enviando.size) return;
    const agora = Boolean(d.turno()), acabou = noTurno && !agora; noTurno = agora;
    if (acabou || (performance.now() - lidoEm > (agora ? RELER_NO_TURNO : RELER_PARADO) && (agora || temAberta(dados)))) { lidoEm = performance.now(); ler(); }
  }

  // ---------- the task tied to the field ----------

  const ligada = () => (ligado && ligadas.get(d.conversa())) || null;
  function ligar(numero, titulo) { ligadas.set(d.conversa(), { numero, titulo: tarefa(numero)?.titulo ?? titulo ?? tx`Tarefa ${numero}` }); pintarLigada(); d.aoLigar(); d.focar(); }
  // From the address (?tarefa=N, the "Talk in chat" of another page; ?popup=N, the notice): only counts if the task is of this conversation, which the read says.
  let doEndereco = null;
  function ligarDoEndereco() {
    if (doEndereco?.id !== d.conversa() || dados.id !== doEndereco.id) return;
    const { numero, popup } = doEndereco; doEndereco = null; if (!ligado) return;
    if (!tarefa(numero)) { recado = tx`Não achei a tarefa ${numero} nesta conversa.`; pintarPedido(true); }
    else if (popup) abrirTarefa(numero, $('pedido')); else ligar(numero);
  }
  function soltar({ foco = false } = {}) { if (!ligadas.delete(d.conversa())) return; pintarLigada(); d.aoLigar(); if (foco) d.focar(); }
  function pintarLigada() {
    const l = ligada(), form = $('chat-form'), ja = $('tarefa-ligada');
    if (!l) return ja?.remove();
    if (ja?.dataset.ass === `${l.numero}${l.titulo}`) return;
    const x = el('button', 'ch-x', icone('x')); x.type = 'button'; x.setAttribute('aria-label', tx('Soltar a tarefa')); x.title = tx('Soltar a tarefa'); x.addEventListener('click', () => soltar({ foco: true }));
    const n = el('div', 'ch-liga', el('span', '', l.titulo), x); n.id = 'tarefa-ligada'; n.dataset.ass = `${l.numero}${l.titulo}`;
    if (ja) ja.replaceWith(n); else form.prepend(n);
  }
  // The speech they sent tied: the task name above the bubble.
  function marcarFala(div, numero) {
    if (!Number.isSafeInteger(numero)) return;
    div.dataset.tarefa = String(numero); div.classList.add('com-tarefa');
    div.querySelector(':scope > .ch-de')?.remove();
    const t = tarefa(numero); if (t) div.prepend(el('span', 'ch-de', t.titulo));
  }
  function marcarFalas() { for (const f of $('conversa').querySelectorAll(':scope > .cv-msg[data-tarefa]')) if (!f.querySelector(':scope > .ch-de')) marcarFala(f, Number(f.dataset.tarefa)); }

  // ---------- the page ----------

  function pintarQuantos(n) {
    const b = $('tarefas-quadro'); if (!b) return;
    const ja = b.querySelector('em'); if ((ja?.textContent ?? '') === (n ? String(n) : '')) return;
    ja?.remove(); if (n) { const e = el('em', '', String(n)); e.setAttribute('aria-label', tx('esperando você')); b.append(e); }
  }
  /** Connects or disconnects in the open conversation: a card's keeps its screen. Off, the page is the usual. */
  function modo(sim) {
    if (sim === ligado) return;
    ligado = sim; $('painel-chat').classList.toggle('com-tarefas', sim);
    clearInterval(relogio); relogio = null;
    if (!sim) { limpar(); for (const id of ['tarefas-rosto', 'tarefas-quadro']) $(id)?.remove(); $('chat-titulo').textContent = tx('Conversa'); return pintarLigada(); }
    const ficha = d.agente(), h1 = $('chat-titulo');
    // Both may already be on the page, from the stored copy (conversation-early.js).
    const r = deHtml(avatarHtml(ficha, 36, 'deco')), a = el('a', 'ch-quadro', tx('Quadro')); a.id = 'tarefas-quadro'; a.href = `/quadro?agente=${encodeURIComponent(ficha.id)}`;
    r.id = 'tarefas-rosto'; $('tarefas-rosto')?.remove(); h1.before(r); ajustarAvatares(r.parentNode);
    $('tarefas-quadro')?.remove(); $('tamanho').before(a);
    h1.textContent = ficha.nome; pintarExemplos();
    relogio = setInterval(tique, 1000);
  }
  function pintarExemplos() {
    document.querySelector('.cv-sugestoes').replaceChildren(...EXEMPLOS.map(([ic, frase]) => { const b = el('button', '', icone(ic), el('span', '', frase)); b.type = 'button'; b.dataset.texto = frase; return b; }));
  }
  function limpar() {
    for (const x of marcos.values()) x.no.remove();
    for (const g of document.querySelectorAll('#conversa > .ch-criadas')) g.remove();
    desarmar(); marcos.clear(); apps.limpar(); dados = vazio(); mostrado = escolhido = vistas = null; recado = assPedido = assAnda = ''; vez++; noTurno = false;
    for (const x of pontas) { x.no.replaceChildren(); acertarHora(x); }
  }
  document.addEventListener('tarefa-falar', (e) => { if (ligado) ligar(e.detail.numero, e.detail.titulo); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) apps.saiu(); else if (ligado && dados.id) ler(); });

  return {
    modo, receber, ler, encaixar, ligar, soltar, ligada, marcarFala, pintarQuantos, pintarExemplos,
    ligado: () => ligado === true,
    /** What the next opening paints before the network (conversation-early.js), or null with the chat off. */
    guardar: () => (ligado ? { rosto: $('tarefas-rosto').querySelector('img').getAttribute('src'), nome: d.agente().nome, quadro: tx('Quadro'), exemplos: EXEMPLOS.map(([ic, frase]) => [TRACOS[ic], frase]) } : null),
    /** Changed conversation: what belonged to the other leaves. The tied task stays with its conversation. */
    trocar() { limpar(); pintarLigada(); },
    /** The popup the notice asked for (?popup=N). Closed, focus returns to the field. */
    abrirPopup(id, numero) { if (ligado) this.abrirCom(id, numero, true); },
    abrirCom(id, numero, popup = false) { if (Number.isSafeInteger(numero) && numero > 0) { doEndereco = { id, numero, popup }; ligarDoEndereco(); } },
    /** The field hint, or '' without a tied task and with a started conversation. */
    dica(vazia) { const l = ligada(); return l ? dicaDaLigada(tarefa(l.numero)) : ligado && vazia ? tx('Novo pedido: o que você quer que eu faça?') : ''; },
  };
}
