// Conversation of a Developer pipeline card: questions with buttons (AskUserQuestion).
// Everything from the model goes through `escapar`; nothing here builds HTML with raw text.
import { locale, tx, txHtml, txPergunta } from './language.mjs';
import { nomeDoLogin } from './claude-code.mjs';
import { abreviado } from './numbers.mjs';
import { escapar } from './characters.mjs';
import { ICONE_SETA, tempoEmPalavras } from './steps-rail.mjs';
import { FUSO } from './timezone.mjs';

// Each stage's name for the owner, in common words; the id (grill, produto, dev, pr...) stays only in code.
export const ROTULO_ETAPA = Object.freeze({
  grill: tx('Entender'), produto: tx('Plano'), design: tx('Tela'), aprovacao: tx('Aprovação'), dev: tx('Fazer'), qa: tx('Testar'), review: tx('Conferir'), seguranca: tx('Segurança'), pr: tx('Revisar'),
  // The short turn answering the owner with the card stopped or queued (pipeline.mjs, turnoDeResposta): not a trail stage.
  resposta: tx('Responder'),
});
const ESTADOS = ['feita', 'agora', 'falta'];
// Where the card works, for the owner: the project or repo name in words ("owner/loja-nova" becomes "Loja nova").
// The whole slug (owner/repo) only goes in the tip: it is not screen text.
const emPalavras = (slug) => { const t = String(slug).replace(/[-_]+/g, ' ').trim(); return t ? t[0].toUpperCase() + t.slice(1) : String(slug); };
export function ondeDoCard({ repo, projeto } = {}) {
  if (!repo) return { texto: null, dica: '' };
  return { texto: emPalavras(projeto || repo.split('/').pop()), dica: `${repo}${projeto ? tx` · projeto ${projeto}` : ''}` };
}
// What the conversation shows when the card moves with nothing on screen: between Approve and the stage, between two stages, or for hours when
// the account limit ends. `trabalhando` uses the work card; `volta` is a speech with the time (the device's); `vez` is the wait for its turn to test,
// with the time since `desde`. Plain text.
const DEMOROU = 90_000; // the queue moves every minute: past that, another card is ahead
/** The card's wait for its turn to test, { frase, tipo: 'vez' | 'folga', desde }, or null. The wait of a card in the queue brings no `tipo`. */
export const esperaDaVez = (card) => (card?.espera?.tipo && card.espera.frase ? card.espera : null);
/** The sentence of a wait in two: up to the colon, which the screen makes stand out, and the rest. */
export function partesDaEspera(frase) { const i = String(frase).indexOf(':') + 1; return [String(frase).slice(0, i), String(frase).slice(i)]; }
export function esperaDoCard({ estado, retomarEm, motivo, atualizado, esperandoCard, espera, contaParada, conta } = {}, agora = new Date()) {
  const vez = esperaDaVez({ espera });
  if (vez) return { tipo: 'vez', texto: vez.frase, desde: vez.desde };
  if (estado === 'fazendo') return { tipo: 'trabalhando', texto: tx('Começando…') };
  if (estado !== 'na-fila') return null;
  // An account with expired login has no time to return: the speech says what happened, in place of "Starting…".
  if (contaParada === 'login') return { tipo: 'volta', texto: tx`O login da conta ${nomeDoLogin(conta ?? 'pessoal')} expirou.` };
  const volta = retomarEm ? new Date(retomarEm) : null;
  if ((!volta || !(volta > agora)) && esperandoCard) return { tipo: 'trabalhando', texto: tx`Esperando o card ${esperandoCard} terminar: os dois mexem nos mesmos arquivos.` };
  if ((!volta || !(volta > agora)) && espera?.frase) return { tipo: 'trabalhando', texto: espera.frase };
  if (!volta || !(volta > agora)) return { tipo: 'trabalhando', texto: agora - new Date(atualizado ?? agora) > DEMOROU ? tx('Esperando a vez…') : tx('Começando…') };
  const hora = volta.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  const quando = volta.toDateString() === agora.toDateString() ? tx`às ${hora}` : tx`em ${volta.toLocaleDateString(locale, { day: '2-digit', month: '2-digit' })}, às ${hora}`;
  return { tipo: 'volta', texto: tx`${String(motivo ?? '').startsWith('limite') ? tx('O limite de uso acabou. ') : ''}Continuo sozinho ${quando}.` };
}
// The conversation list dot: who has the card now. Finished takes none.
export const BOLINHA = Object.freeze({ trabalhando: tx('Trabalhando'), voce: tx('Esperando você'), fila: tx('Na fila') });
export function bolinhaDoCard({ estado, esperandoVoce } = {}) {
  if (esperandoVoce === true || ['spec-para-aprovar', 'travou', 'pr-pronta', 'conferir'].includes(estado)) return 'voce';
  if (['grill', 'produto', 'fazendo'].includes(estado)) return 'trabalhando';
  return estado === 'na-fila' ? 'fila' : null;
}
// What tests and check found, on the done card, in human words (before "QA: nothing blocked"); a stage that
// never closed stays out.
const BARREIRA = { qa: [tx('Testes'), tx('pediram ajuste'), tx('passaram de primeira')], review: [tx('Conferência'), tx('pediu ajuste'), tx('sem pedido de ajuste')], seguranca: [tx('Segurança'), tx('pediu ajuste'), tx('sem pedido de ajuste')] };
export function linhaDeBarreira(barrou) {
  const partes = Object.entries(BARREIRA).filter(([k]) => typeof barrou?.[k] === 'boolean').map(([k, [nome, sim, nao]]) => `${nome}: ${barrou[k] ? sim : nao}`);
  return partes.join(' · ');
}
export const rotuloDaEtapa = (etapa) => ROTULO_ETAPA[etapa] ?? String(etapa);

// The card steps for the steps piece (steps-rail.mjs). A skipped stage does not enter. A done stage that left a file
// (`arquivos`) takes the link opening it; `ms` is the stage time, when the server sends it.
const ARQUIVO_DA_ETAPA = { grill: ['decisoes', tx('Ver as decisões')], produto: ['spec', tx('Ver o plano')] };
export function passosDoCard(etapas, arquivos = null) {
  return (Array.isArray(etapas) ? etapas : []).filter((e) => e && ESTADOS.includes(e.estado)).map((e) => {
    const [chave, texto] = (e.estado === 'feita' && Object.hasOwn(ARQUIVO_DA_ETAPA, e.etapa) && ARQUIVO_DA_ETAPA[e.etapa]) || [];
    return { id: e.etapa, nome: rotuloDaEtapa(e.etapa), estado: e.estado, ...(Number.isFinite(e.ms) && e.ms >= 0 && { ms: e.ms }), ...(chave && arquivos?.[chave] && { link: { chave, texto } }) };
  });
}
// Who has the card, for the piece color and text: stuck, waiting for the owner (approve plan, answer, review PR),
// ready, or working. Cancelled and queued do not breathe: null situation, only the text.
export function situacaoDoCard({ card, perguntaAberta } = {}) {
  const estado = card?.estado;
  if (estado === 'cancelado') return { situacao: null, rotulo: tx('Cancelado') };
  if (estado === 'feito') return { situacao: 'pronto', rotulo: tx('Pronto') };
  // Stopped by the owner's Stop: waits for you (the next message goes on), not an error. Stuck with an open question (the undo one,
  // when QA wants to undo what the owner asked): waits for their answer, also not an error.
  if (estado === 'travou') return card?.parado === true ? { situacao: 'voce', rotulo: tx('Parado') } : perguntaAberta?.id ? { situacao: 'voce', rotulo: tx('Esperando você') } : { situacao: 'travou', rotulo: tx('Travou') };
  // Waiting for its turn to test, nobody works on it: the point does not breathe.
  if (esperaDaVez(card)) return { situacao: null, rotulo: tx('Esperando a vez') };
  if (card?.esperandoVoce === true || Boolean(perguntaAberta?.id) || ['spec-para-aprovar', 'pr-pronta'].includes(estado)) return { situacao: 'voce', rotulo: tx('Esperando você') };
  if (estado === 'na-fila') return { situacao: null, rotulo: tx('Na fila') };
  // The card with a ready PR returned only to answer the owner (`respondendo`, from server): stages stay all done and the trail
  // end says what it does, not "Do".
  if (card?.respondendo === true) return { situacao: 'trabalhando', rotulo: tx('Respondendo') };
  return { situacao: 'trabalhando', rotulo: tx('Trabalhando') };
}

// The agent question becomes a conversation speech, one at a time (conversation.js draws). `valor` is the label as the agent sent, and
// it returns in the answer; `rotulo` goes without the "(Recommended)" mark, which becomes `recomendada`, and in the screen language when the option is the dashboard's.
const RECOMENDADA = /\s*\((?:recommended|recomendad[oa])\)/i;
export function opcoesDaPergunta(p) {
  return (Array.isArray(p?.options) ? p.options : []).filter((o) => typeof o?.label === 'string' && o.label.trim())
    .map((o) => ({ valor: o.label, rotulo: txPergunta(o.label.replace(RECOMENDADA, '').trim()), descricao: typeof o.description === 'string' ? txPergunta(o.description) : '', recomendada: RECOMENDADA.test(o.label) }));
}
export const semMarca = (texto) => String(texto ?? '').replace(new RegExp(RECOMENDADA.source, 'gi'), '');
// The answers given in order, in AskUserQuestion format: { [question]: text }.
export const respostasEmOrdem = (perguntas, textos) => Object.fromEntries((perguntas ?? []).map((p, i) => [p.question, textos[i]]).filter(([, v]) => typeof v === 'string' && v));

// ---- QA, Review and findings in disagreement. All text from a card file enters escaped. ----
// QA and Review are one line each, collapsed: the signal (color only there), the sentence, and a details chevron. What failed (or is severe)
// opens by itself; `aberto` (the person's choice) and `todos` ("See all") come from conversation.js, which keeps them per card, stage and round.
const plural = (n, um, varios) => (n === 1 ? um : varios);
const linha = (ok, frase) => `<summary><span class="es-sinal ${ok ? 'ok' : 'falha'}" aria-hidden="true">${ok ? '✓' : '✗'}</span><span class="es-frase">${escapar(frase)}</span></summary>`;
const verTodos = (n) => txHtml`<button type="button" class="es-ver-todos" data-ver-todos>Ver todos (${n})</button>`;

// `criterios`: [{ numero, passou, titulo, evidencia }]. `prints`: the names in prints/, only to count on the screenshots page link.
export function qaHtml({ criterios, prints, numero, aberto, todos = false } = {}) {
  const lista = (Array.isArray(criterios) ? criterios : []).filter(Boolean), imagens = Array.isArray(prints) ? prints : [];
  if (!lista.length && !imagens.length) return '';
  const falhas = lista.filter((c) => !c.passou), mostrados = falhas.length && !todos ? falhas : lista;
  const frase = falhas.length ? tx`Testes: ${falhas.length} de ${lista.length} ${plural(falhas.length, tx('falhou'), tx('falharam'))}` : tx`Testes: ${lista.length} de ${lista.length} ${plural(lista.length, tx('passou'), tx('passaram'))}`;
  const itens = mostrados.map((c) => `<li class="es-criterio ${c.passou ? 'passou' : 'falhou'}"><span class="es-marca-q" aria-label="${c.passou ? tx('Passou') : tx('Falhou')}">${c.passou ? '✓' : '✗'}</span><div class="es-criterio-txt"><strong>C${escapar(c.numero ?? '')} ${escapar(c.titulo ?? '')}</strong>${c.evidencia ? `<span class="es-evidencia">${escapar(c.evidencia)}</span>` : ''}${c.pendente ? txHtml('<span class="es-evidencia">conferir no ar</span>') : ''}</div></li>`).join('');
  const corpo = `${itens ? `<ul class="es-criterios">${itens}</ul>` : ''}${falhas.length && !todos && lista.length > falhas.length ? verTodos(lista.length) : ''}`;
  // New round still without criterion (the previous qa.md was kept): only the link of existing screenshots.
  const link = imagens.length ? txHtml`<a class="es-link-prints" href="/card/${encodeURIComponent(numero)}/prints" target="_blank" rel="noopener noreferrer">Ver prints (${imagens.length})</a>` : '';
  if (!lista.length) return txHtml`<div class="es-recolhe es-qa"><p class="es-simples"><span class="es-frase">Prints do teste</span></p>${link}</div>`;
  return `<div class="es-recolhe es-qa${link ? ' com-link' : ''}"><details${aberto ?? falhas.length > 0 ? ' open' : ''}>${linha(!falhas.length, frase)}${corpo}</details>${link}</div>`;
}

// Design's proposed screen: the screen's own thumbnail, and the link opening it whole in another tab (covers the whole thumbnail). The iframe is only
// for viewing: `inert` removes focus and click, the sandbox is only allow-scripts (never allow-same-origin) and the route still sends its sandbox CSP,
// so the page runs without reading the dashboard, cookies or API. `versao` (arquivos.designVersao) enters as `&v=`, which the route ignores: the
// address changes when Design rewrites the screen.
const urlDoDesign = (numero, versao) => `/api/esteira/design?numero=${encodeURIComponent(numero)}${versao != null ? `&v=${encodeURIComponent(versao)}` : ''}`;
export function designHtml(numero, versao) {
  const url = escapar(urlDoDesign(numero, versao));
  return txHtml`<div class="es-mini"><div class="es-mini-tela"><iframe sandbox="allow-scripts" src="${url}" title="Miniatura da tela" referrerpolicy="no-referrer" tabindex="-1" aria-hidden="true" inert></iframe></div><a class="es-tela" href="${url}" target="_blank" rel="noopener noreferrer" aria-label="Abrir a tela (abre em outra aba)"><span>Abrir a tela</span><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 12 12 4M5.5 4H12v6.5"/></svg></a></div>`;
}

// The small findings left on the ready PR: the popup strip and chat card.
export const fraseDasSobras = (n) => (n === 1 ? tx('Sobrou 1 achado pequeno da revisão') : tx`Sobraram ${n} achados pequenos da revisão`);
// The summary of the Review or Security report (`etapa`), with `graves` blockers and `leves` observations.
export function fraseDosAchados(etapa, graves = 0, leves = 0) {
  const seg = etapa === 'seguranca';
  if (graves) { const nome = plural(graves, tx('problema'), tx('problemas')); return seg ? tx`Segurança: ${graves} ${nome} para corrigir` : tx`Conferência: ${graves} ${nome} para corrigir`; }
  if (leves) { const nome = plural(leves, tx('observação'), tx('observações')); return seg ? tx`Segurança: nada grave, ${leves} ${nome}` : tx`Conferência: nada grave, ${leves} ${nome}`; }
  return seg ? tx('Segurança: nada a corrigir') : tx('Conferência: nada a corrigir');
}

// `achados`: [{ id, bloqueante, local, texto }]; blockers first. `existe`: the report was written. `etapa`: whose it is.
export function achadosHtml(achados, { existe = false, aberto, todos = false, etapa = 'review' } = {}) {
  const classe = etapa === 'seguranca' ? 'es-review es-seguranca' : 'es-review';
  const lista = (Array.isArray(achados) ? achados : []).filter(Boolean);
  if (!lista.length) return existe ? `<div class="es-recolhe ${classe}"><p class="es-simples"><span class="es-sinal ok" aria-hidden="true">✓</span><span class="es-frase">${escapar(fraseDosAchados(etapa))}</span></p></div>` : '';
  const graves = lista.filter((a) => a.bloqueante), leves = lista.filter((a) => !a.bloqueante);
  const ordenados = [...graves, ...leves], mostrados = graves.length && !todos ? graves : ordenados;
  const frase = fraseDosAchados(etapa, graves.length, leves.length);
  const itens = mostrados.map((a) => `<li class="es-achado ${a.bloqueante ? 'bloqueante' : 'leve'}"><span class="es-etiqueta">${a.bloqueante ? tx('Bloqueante') : tx('Leve')}</span><div class="es-achado-txt"><strong>${escapar(a.id ?? '')} <code>${escapar(a.local ?? '')}</code></strong><span>${escapar(a.texto ?? '')}</span></div></li>`).join('');
  return `<div class="es-recolhe ${classe}"><details${aberto ?? graves.length > 0 ? ' open' : ''}>${linha(!graves.length, frase)}<ul class="es-achados">${itens}</ul>${graves.length && !todos && leves.length ? verTodos(lista.length) : ''}</details></div>`;
}

// A finding the Dev disagrees with: its reason and the owner's two decisions, with an optional "Why".
export function discordanciaHtml({ achado, motivo, local = '', texto = '' }) {
  const id = escapar(achado ?? '');
  return txHtml`<form class="es-discorda" data-achado="${id}" novalidate><p class="es-discorda-q"><strong>${id}</strong>${local ? ` <code>${escapar(local)}</code>` : ''}${texto ? ` ${escapar(texto)}` : ''}</p><p class="es-discorda-motivo"><span class="es-etiqueta">O Dev discorda</span> ${escapar(motivo ?? '')}</p><label class="es-outro"><span>Por quê</span><input type="text" name="porque-${id}" maxlength="4000" autocomplete="off" placeholder="Opcional"></label><div class="es-acoes"><button type="button" class="es-secundario" data-decisao="manter">Manter achado</button><button type="button" class="es-secundario" data-decisao="descartar">Descartar achado</button></div></form>`;
}

// [Resume] of a stopped or stuck card without pending disagreement. To change something, the person types in the conversation field.
export function retomarHtml() {
  return txHtml('<div class="es-retomar"><button type="button" class="es-secundario">Retomar</button><span>ou escreva abaixo o que mudar</span></div>');
}

// Third-party comment on the PR (the watcher writes it; the owner decides). All escaped; the link only counts for https://github.com/.
// `decidido`: 'atendido' | 'ignorado' swaps the buttons for the result.
export function comentarioHtml({ id, autor, texto, url, local } = {}, { decidido = null } = {}) {
  const link = typeof url === 'string' && url.startsWith('https://github.com/') ? txHtml`<a class="es-link" href="${escapar(url)}" target="_blank" rel="noopener noreferrer">ver no GitHub</a>` : '';
  const fim = decidido === 'atendido' ? txHtml('<span class="es-etiqueta es-decidido">Atendido</span>') : decidido === 'ignorado' ? txHtml('<span class="es-etiqueta es-decidido">Ignorado</span>')
    : txHtml`<button type="button" class="primary-button" data-acao="atender" data-id="${escapar(id ?? '')}">Atender</button><button type="button" class="es-secundario" data-acao="ignorar" data-id="${escapar(id ?? '')}">Ignorar</button>`;
  return txHtml`<article class="es-comentario" data-id="${escapar(id ?? '')}"><p class="es-comentario-quem"><strong>Comentário de ${escapar(autor ?? '')}</strong>${local ? ` <code>${escapar(local)}</code>` : ''}</p><p class="es-comentario-texto">${escapar(texto ?? '')}</p><div class="es-acoes">${fim}${link}</div></article>`;
}

// ---- Server progress and phase lines (the card sends them; the old server sends nothing, and the screen stays as before) ----
const SO_CAMINHO = /^\/(?![/\\])[^\s\u0000-\u001f]*$/;
// Only a dashboard path or GitHub https address becomes a link; anything else has no link. `link` is text or { texto, url }.
export function linkDoAndamento(link) {
  const url = typeof link === 'string' ? link : typeof link?.url === 'string' ? link.url : null;
  if (!url) return null;
  const texto = typeof link?.texto === 'string' && link.texto.trim() ? link.texto.trim() : /\/pull\/\d+$/.test(url) ? tx('Ver as mudanças') : tx('Abrir');
  if (SO_CAMINHO.test(url)) return { texto, href: url };
  try { const u = new URL(url); return u.protocol === 'https:' && u.hostname === 'github.com' ? { texto, href: u.href } : null; } catch { return null; }
}
const horaNoFuso = (ms) => new Intl.DateTimeFormat(locale, { timeZone: FUSO, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(ms);
// The server's live phase: { nome, texto, desde } or null; `desde` comes in ms. Without text or start time, there is nothing to show.
export function faseViva(fase) {
  const desde = typeof fase?.desde === 'number' ? fase.desde : Date.parse(fase?.desde);
  if (typeof fase?.texto !== 'string' || !fase.texto.trim() || !Number.isFinite(desde)) return null;
  return { nome: typeof fase.nome === 'string' ? fase.nome : '', texto: fase.texto.trim(), desde };
}
// The lines ready for screen, in received order (the server's: oldest first). While the phase is live, the line
// starting with its text ("Running tests" and "Running tests of what changed.") stays out: only the card shows, and the line enters when the phase ends.
export function linhasDeAndamento(andamento, fase = null) {
  const viva = faseViva(fase);
  const linhas = (Array.isArray(andamento) ? andamento : []).filter((e) => e && typeof e.texto === 'string' && e.texto.trim() && Number.isFinite(Date.parse(e.quando)))
    .slice(-60).map((e, i) => {
      const ms = Date.parse(e.quando), texto = e.texto.trim();
      return { id: String(e.id ?? `${i}:${ms}`), texto, ms, hora: horaNoFuso(ms), link: linkDoAndamento(e.link), noAr: /^Está no ar\b/.test(texto), etapa: e.etapa === true };
    });
  if (viva) {
    const i = linhas.findLastIndex((l) => l.texto.startsWith(viva.texto) && l.ms >= viva.desde - 30_000);
    if (i >= 0) linhas.splice(i, 1);
  }
  return linhas;
}

// ---- Card level and what the stage spent (the old server sends none of this, and the screen stays as before) ----
export const NIVEIS_TELA = Object.freeze([
  { valor: 'rapida', rotulo: tx('Rápida'), frase: tx('Faço e reviso.') },
  { valor: 'normal', rotulo: tx('Normal'), frase: tx('Faço, testo o que mudou e reviso.') },
  { valor: 'cuidadosa', rotulo: tx('Cuidadosa'), frase: tx('Faço, testo tudo e reviso com atenção à segurança.') },
]);
// An unknown (or absent) `valor` shows nothing; `pode` only counts with `podeTrocarNivel === true`.
export function nivelDoCard(c) {
  const n = typeof c?.nivel === 'string' ? NIVEIS_TELA.find((x) => x.valor === c.nivel) : null;
  return n ? { valor: n.valor, rotulo: n.rotulo, pode: c.podeTrocarNivel === true } : null;
}
// `emLinha`: without being able to switch, the level goes inside the step list, like the "Level: Normal" line.
export function nivelHtml(n, { aberto = false, enviando = false, emLinha = false } = {}) {
  if (!n) return '';
  const nome = `<span class="es-nivel-nome">${escapar(n.rotulo)}</span>`;
  const dentro = n.pode ? txHtml`<button type="button" class="es-nivel-trocar" aria-expanded="${aberto}" aria-haspopup="true" aria-label="Nível: ${escapar(n.rotulo)}. Trocar"${enviando ? ' disabled' : ''}>${nome}${ICONE_SETA}</button>` : nome;
  if (emLinha && !n.pode) return txHtml`<span class="es-nivel es-nivel-linha">Nível: ${nome}</span>`;
  return txHtml`<span class="es-nivel" role="group" aria-label="Nível da tarefa">${dentro}</span>`;
}
// Three options of a radio group: Tab reaches each, and arrows (conversation.js) move between them.
export function opcoesDeNivelHtml(atual, { enviando = false } = {}) {
  const itens = NIVEIS_TELA.map((n) => `<button type="button" role="radio" class="es-opcao es-nivel-opcao" data-nivel="${n.valor}" aria-checked="${n.valor === atual}"${enviando ? ' disabled' : ''}><span class="es-opcao-rotulo">${n.rotulo}</span><span class="es-opcao-desc">${n.frase}</span></button>`).join('');
  return txHtml`<div class="es-nivel-opcoes" role="radiogroup" aria-label="Nível da tarefa">${itens}</div>`;
}
const finito = (x) => Number.isFinite(x) && x >= 0;
// "820 thousand tokens", "1.3 mi tokens": compact, for the card's technical line.
const tokensCompactos = (n) => `${abreviado(n)} ${n === 1 ? 'token' : 'tokens'}`;
// "Took 24 min of work." With technical details on (person preference): "Took 24 min of work · 1.3 mi
// tokens · 85% cache." The sum of the four fields; without data, nothing. Without technical mode there is no token on screen.
export function linhaDeGasto(g, { tecnico = false } = {}) {
  if (!g || typeof g !== 'object') return null;
  const campos = [g.entrada, g.cacheLido, g.cacheEscrito, g.saida];
  const tokens = campos.every(finito) ? Math.round(campos.reduce((a, b) => a + b, 0)) : null;
  const ms = finito(g.ms) ? g.ms : null;
  if (!ms && !tokens) return null;
  const partes = [ms ? tx`Levou ${tempoEmPalavras(ms)} de trabalho` : tx('Levou pouco tempo')];
  if (tecnico && tokens) {
    partes.push(tokensCompactos(tokens));
    if (g.cacheLido > 0) partes.push(tx`${Math.round(g.cacheLido / tokens * 100)}% cache`);
  } else if (!ms) return null;
  return `${partes.join(' · ')}.`;
}

// ---- The card top: the line below the trail and the "Plan deliveries" panel (the API sends `entregas`; old card, null) ----
// "C1–C5", "C6, C8–C9": a delivery's criteria in ranges. Without criterion, ''.
export function faixaDeCriterios(nums) {
  const l = [...new Set((Array.isArray(nums) ? nums : []).filter((n) => Number.isInteger(n) && n > 0))].sort((a, b) => a - b);
  const partes = [];
  for (let i = 0; i < l.length; i++) {
    let j = i; while (j + 1 < l.length && l[j + 1] === l[j] + 1) j++;
    partes.push(j > i ? `C${l[i]}–C${l[j]}` : `C${l[i]}`); i = j;
  }
  return partes.join(', ');
}
// The commit address on GitHub: only with `owner/name` repo and a real sha. Otherwise null (the commit goes without link).
export function urlDoCommit(repo, sha) {
  if (typeof repo !== 'string' || !/^[\w-][\w.-]*\/[\w-][\w.-]*$/.test(repo) || typeof sha !== 'string' || !/^[0-9a-f]{7,40}$/i.test(sha)) return null;
  return `https://github.com/${repo}/commit/${sha}`;
}
const ESTADOS_ENTREGA = ['feita', 'fazendo', 'falta'];
const CHIP = { feita: tx('Feita'), fazendo: tx('Fazendo'), falta: tx('Falta') };
// The list the screen uses: only items with title and known state. null when there is no list.
export function entregasDaApi(e) {
  const itens = (Array.isArray(e?.itens) ? e.itens : []).filter((i) => i && typeof i.titulo === 'string' && i.titulo.trim() && ESTADOS_ENTREGA.includes(i.estado));
  return itens.length ? itens : null;
}
// Below the trail: "Doing delivery 3 of 5 · Stage 5 of 8". `passos`: those of passosDoCard (without skipped).
export function linhaDoTopo(passos, entregas) {
  const lista = (Array.isArray(passos) ? passos : []).filter((p) => p && ESTADOS.includes(p.estado));
  const i = lista.findIndex((p) => p.estado === 'agora');
  const etapa = i >= 0 ? tx`Etapa ${i + 1} de ${lista.length}` : '';
  const itens = entregasDaApi(entregas), partes = [];
  if (itens) {
    const fazendo = itens.map((x, k) => (x.estado === 'fazendo' ? k + 1 : 0)).filter(Boolean), feitas = itens.filter((x) => x.estado === 'feita').length;
    if (fazendo.length === 1) partes.push(tx`Fazendo a entrega ${fazendo[0]} de ${itens.length}`);
    else if (fazendo.length > 1) partes.push(tx`Fazendo as entregas ${fazendo.slice(0, -1).join(', ')} e ${fazendo.at(-1)} de ${itens.length}`);
    else if (feitas === itens.length) partes.push(tx`${feitas} de ${itens.length} entregas feitas`);
  }
  if (etapa) partes.push(etapa);
  return partes.join(' · ');
}
// The panel: header (open/close button, "2 of 5", the little bar and the changes link slot) and one card per delivery.
// All from the spec enters escaped; the commit only becomes a link through urlDoCommit.
export function entregasHtml(entregas, { aberto = true, repo = null } = {}) {
  const itens = entregasDaApi(entregas);
  if (!itens) return '';
  const feitas = itens.filter((x) => x.estado === 'feita').length;
  const barra = itens.map((x) => `<i class="${x.estado}"></i>`).join('');
  const cartoes = itens.map((x, k) => {
    const n = String(Number.isInteger(x.numero) ? x.numero : k + 1).padStart(2, '0'), crit = faixaDeCriterios(x.criterios);
    const sha = typeof x.commit === 'string' && /^[0-9a-f]{7,40}$/i.test(x.commit) ? x.commit : null, url = sha && urlDoCommit(repo, sha);
    const commit = sha ? (url ? txHtml`<a class="en-commit" href="${escapar(url)}" target="_blank" rel="noopener noreferrer" title="Ver o commit">${escapar(sha.slice(0, 7))}</a>` : `<span class="en-commit">${escapar(sha.slice(0, 7))}</span>`) : '';
    return `<li class="en-item ${x.estado}"${x.estado === 'fazendo' ? ' aria-current="step"' : ''}><div class="en-item-topo"><span class="en-num">${n}</span><span class="en-chip">${CHIP[x.estado]}</span></div>`
      + `<p class="en-titulo">${escapar(x.titulo)}</p>${crit || commit ? `<div class="en-pe">${crit ? txHtml`<span class="en-crit" title="Critérios de aceite">${crit}</span>` : ''}${commit}</div>` : ''}</li>`;
  }).join('');
  const seta = '<svg class="en-seta" viewBox="0 0 12 12" aria-hidden="true" focusable="false"><path d="m2.5 4.5 3.5 3.5 3.5-3.5"/></svg>';
  return txHtml`<div class="en-cab"><button type="button" class="en-abre" aria-expanded="${aberto}" aria-controls="entregas-lista"><span class="en-nome">Entregas do plano</span>`
    + txHtml`<span class="en-conta">${feitas} de ${itens.length}</span><span class="en-barra" aria-hidden="true">${barra}</span>${seta}</button><span class="en-lado" data-encaixe="entregas-lado"></span></div>`
    + `<ol class="en-lista" id="entregas-lista"${aberto ? '' : ' hidden'}>${cartoes}</ol>`;
}
