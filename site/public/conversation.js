import { comNotas, locale, tx, txDado, txHtml, txData, txPergunta, txMotivo } from './language.mjs';
import { tecnicoLigado, definirTecnico, detalheVisivel, escolhaLembrada, fontesVisiveis, semCaminhoDoServidor } from './preferences.mjs';
import { codeLanguage, lerTabela, extrairMedia, nomeNoPainel, pedacosInline, readList, RULE, separarFontes } from './markdown.mjs';
import { MAX_PRINTS, PRINT, abertoAoVivo, ancoraDaAprovacao, aprovacaoValida, comDecisao, duracao, falhou as passoFalhou, juntar, novoPassos, passoParaGravar, situacaoDaAprovacao } from './steps.mjs';
import { PILULA, anoteiDoTurno, estadoDoCartao, fontesDoResumo, modeloDoPasso, paradoDe, passoNaLista, tempoDoTurno } from './card.mjs';
import { miolo } from './projects-common.mjs';
import { chamadasDoTrace, montarTrace, passosDoModelo, rotuloDaMemoria, traceParaGravar, traceValido } from './trace.mjs';
import { abrirTrace } from './trace-dialog.mjs';
import { contaDoGrupo, ehFala, fraseViva, iconeDoPasso, linhaDeResultado, montarBloco, passoDeGente, resultadoBom, svgDoIcone, textoDasFalhas } from './work-block.mjs';
import { chaveDosItens, distribuir, itensDoCard, linhaDeEtapa, seloDoBloco } from './server-block.mjs';
import { DIAS, horarioCron, slugDeSkill, tipoDeCriacao } from './create.mjs';
import { arquivar, escolhasDoAndamento, escolhasGuardadas } from './history.mjs';
import { caiuNoCaminho, semJson } from './reply.mjs';
import { citarPergunta, estadoDasPerguntas, juntarEscolhas, lerCitada, lerPergunta } from './question.mjs';
import { lerBlocos } from './blocks.mjs';
import { semFormatoDoPainel } from './dashboard-format.mjs';
import { inscreverPush } from './push.js';
import { atalhoDeEnvio, CLOSING_TRIES, CLOSING_WAIT_MS, criarFilas, ehConversaOcupada, ESPERA_OCUPADA_MS, jaLeu, ondeLeu, tentarDeNovo } from './send-queue.mjs';
import { itemDaFila, dicaRodarAgora } from './queue-list.mjs';
import { acharModelo, bolinha, CLAUDE_CODE, CLAUDE_CODE_DEEPSEEK, contaDaConversa, corpoDoClaudeCode, ehClaudeCode, nomeDoLogin, podeEnviar, rotaDaMensagem, rotaDeCancelar, usaConta, usoDaConta } from './claude-code.mjs';
import { avisoDeTroca, barraDeContexto, usd, usoValido } from './context.mjs';
import { tamanho } from './numbers.mjs';
import { avatarHtml, ajustarAvatares, escapar } from './characters.mjs';
import { mostrarAviso } from './toast.mjs';
import { chavesDasFalas, reconciliar, textoVisto } from './conversation-place.mjs';
import { comOQueDisse, criarEscritas, semPontaCrua, vigiarSubida } from './writing.mjs';
import { BOLINHA, bolinhaDoCard, linhaDeBarreira, comentarioHtml, esperaDoCard, faseViva, linhaDeGasto, linhasDeAndamento, nivelDoCard, passosDoCard, situacaoDoCard, nivelHtml, opcoesDeNivelHtml, ondeDoCard, linhaDoTopo, entregasHtml, opcoesDaPergunta, respostasEmOrdem, semMarca, qaHtml, achadosHtml, discordanciaHtml, retomarHtml, designHtml } from './pipeline-conversation.mjs';
import { montarPassos } from './steps-rail.mjs';
import { cartaoDaProposta, semAprovacaoNoChat, separarPropostas, textoDoAjuste } from './prospecting-proposal.mjs';
import { montarTrabalho } from './prospecting-work.mjs';
import { conversasPorDia } from './list-bar.mjs';
import { fecharBarra, mostrarConversas } from '/rail.js';
import { lerJunto } from './joined-reading.mjs';
import { guardarConversaCedo, htmlParaGuardar, lerConversaCedo } from './stored-conversation.mjs';
import { letraDaFonte, manchete, resumoDosPassos, separadorDeHora, tabelaEmCsv, tabelaEmMarkdown } from './chat-shape.mjs';
import { ligarSeletor, NOMES_DO_ESFORCO } from './model-picker.mjs';
import { ligarMenuMais } from './more-menu.mjs';
import { lidoHa } from './limits-format.mjs';
import { anelHtml } from './waiting.mjs';
import { ligarGaveta } from './settings-drawer.mjs';
import { corDoAgente } from './drawer-data.mjs';
import { casarTurnos, mensagemAoVivo, rotuloDoTurno, turnoCortado, turnoGravavel } from './turns.mjs';
import { alvoDoSim, ehSim } from './chat-approval.mjs';
import { eAlerta, rotulosDoPedido } from './request-labels.mjs';
import { linkDaPR } from './pr-link.mjs';
import { paraDesenhar } from './live-text.mjs';
import { itensDosPassos, partesDoTurno, semRespostaAoParar } from './turn-parts.mjs';
import { CIDADE } from './timezone.mjs';
import { abrirContas } from './task-actions.mjs';
import { chatLigadoNa, criarChatDeTarefas } from './chat-tasks.mjs';
import { motivoNaTela } from './turn-wait.mjs';
import { linhasDoEnvio } from './review-findings.mjs';
import { calarQuando, jaVisto, tocar } from './sounds.mjs';
import { resumoCurto } from './bell-dismiss.mjs';
import { usarClique } from './decide-approval.mjs';

const $ = id => document.getElementById(id);
// The conversation list box lives in the sidebar, and rail.js moves it. Kept here, Conversation
// finds it even when it leaves the page for a moment (getElementById would give null and break opening and sending).
const caixaHist = $('cv-hist'), listaHist = $('historico'), maisHist = $('hist-mais'), contaHist = $('hist-conta');
// The single model and effort selector and the field's "+" (model-picker.mjs, more-menu.mjs; spec of 19 Dec 2026).
const seletor = ligarSeletor({ caixa: $('modelo-escolha'), botao: $('seletor'), menu: $('menu-modelo'), selModelo: $('escolher-modelo'), selVersao: $('escolher-versao'), selEsforco: $('escolher-esforco'), selConta: $('escolher-conta'), listaModelos: $('lista-modelos'), listaVersoes: $('lista-versoes'), blocoVersoes: $('bloco-versoes'), listaEsforcos: $('lista-esforcos'), blocoEsforco: $('bloco-esforco'), listaContas: $('lista-contas'), blocoConta: $('cc-conta'), idadeConta: $('idade-contas'), nota: $('nota-modelo'), aoAbrir: () => relerUso() });
const menuMais = ligarMenuMais({ caixa: document.querySelector('.cv-mais'), botao: $('mais'), menu: $('menu-mais'), fechaCom: [() => fecharMenuProjetos()] });
let conversa = null, csrf, agente, estadoClaudeCode = null;
// The conversation on screen, for push presence (push.js): with it open and visible, its notice does not become push on any device.
const marcarVendo = () => { document.documentElement.dataset.vendo = conversa ?? ''; document.dispatchEvent(new Event('painel-vendo')); };
// Revy's sheet on the agent list (only its color matters here); another agent's is agenteFixo.
let fichaDaRevy = null;
const gaveta = ligarGaveta({ botao: $('ajustes'), raiz: $('gaveta'), seletor, csrf: () => csrf, rosto: (a) => avatarHtml(a, 56),
  agente: () => (agenteFixo ? { id: agenteId, nome: agenteFixo.nome, fixo: agenteFixo } : { id: 'revy', nome: tx('Revy'), fixo: fichaDaRevy }),
  aoCor: (cor) => { if (!agenteFixo) fichaDaRevy = { ...(fichaDaRevy ?? {}), cor }; pintarCor(); } });
let voz = null; // the voice screen, when the module is on (ligarVoz, at the end of the file)
// No sound over dictation or voice conversation.
calarQuando(() => Boolean(gravador) || Boolean(voz?.ocupada?.()));
const somDeEnvio = () => tocar('enviar', { conversa });
// New speech of a finished turn: once per text, in this tab or another.
const somDeResposta = (id, texto) => tocar('resposta', { conversa: id, chaves: [`r:${id}:${resumoCurto(texto)}`] });
// Conversations waiting for the agent: id -> {abortar, pendente, passos}. Each conversation answers one at a time (the server
// locks the same), but several go together. `pendente` is the "typing" bubble, which stays alive off screen.
const emCurso = new Map();
// Messages sent to the running Claude Code turn, per conversation (see "midway message").
const noMeio = new Map();
// A reply that arrived with the person in another conversation (dot on the list) and a send that failed there (returns to the field on opening).
const prontas = new Set(), falhas = new Map();
const ocupada = () => emCurso.has(conversa);
// The card works without a live stage on screen (server phase: tests, PR; the queue; a reply-only turn): Stop and Esc
// apply to it too (/api/esteira/parar, /api/esteira/na-frente). `parandoCard`: the conversation whose Stop waits for the server.
let parandoCard = null;
const cardParavel = () => Boolean(cardAtual?.podeParar && !emCurso.has(conversa));
// Messages written while the conversation answers: id -> [{texto, skill}]. They leave one at a time, in order, when the previous
// ends (answered or stopped). An error stops that conversation's queue until the person resumes. Stays in localStorage
// (survives reload) and each item has an owner: the tab that put it; see send-queue.mjs.
const filas = criarFilas();
// Tab beat every 20 s; the takeover picks items of a dead tab (reload) when 180 s pass.
setInterval(() => { filas.bater(); seguirFila(conversa); }, 20_000);
// A hidden tab has a throttled timer: beats on return and on leaving ('saiu' lets the id be reassumed after reload).
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { filas.bater(); seguirFila(conversa); } else filas.bater(); });
addEventListener('pagehide', () => filas.sair());
// Another tab changed this conversation's queue (put, sent, removed, edited): the drawing follows, so no action applies to an item
// no longer there. `key` null: the whole localStorage was cleared.
addEventListener('storage', (e) => { if (conversa && (e.key === null || e.key === filas.chaveDe(conversa))) { pintarFila(); controles(); } });
// Skill called with `/`: project skills, the chosen one (chip) and the highlighted item in the popover.
let skills = [], skillEscolhida = null, achadas = [], destaque = 0;
// slug -> title, for the "Using skill …" step to say the name the owner sees (the slug stays in the tip)
const titulosDasSkills = () => Object.fromEntries(skills.filter(s => s?.nome && s.titulo).map(s => [s.nome, s.titulo]));
let audioLigado = false, audioMotivo = '', gravador = null, transcrevendo = false, relogio = null;
const MAX_GRAVACAO_S = 120;
// History in the database (/api/conversas): up to 20 {id,titulo,quando,projeto,canal,mensagens}, 100 messages each.
// Only the open conversation pointer stays on the device: `vb:conversa-atual:<owner>`. The old browser list
// (`vb:conversas:<owner>`) is erased without importing. A Telegram or WhatsApp conversation opens read only.
const MAX_HIST = 20, MAX_MSGS = 100;
let atuais = [], somenteLeitura = false, canalAtual = null;
// Messengers where the agent talks outside the dashboard: the conversation opens read only.
const NOME_CANAL = { telegram: tx('Telegram'), whatsapp: 'WhatsApp' };
const canalDeZap = canal => Object.hasOwn(NOME_CANAL, canal);
const SVG_CANAL = {
  telegram: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M21 4 3 11l6 2 2 6 3-4 5 3Z"/><path d="m9 13 12-9"/></svg>',
  whatsapp: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M3 21l1.6-4.6A8.5 8.5 0 1 1 8 19.4L3 21z"/><path d="M9.2 8.6c0 3.3 2.9 6.2 6.2 6.2l1-1.5-2.1-1-.9.8c-.9-.4-1.8-1.3-2.2-2.2l.8-.9-1-2.1-1.8.7z"/></svg>',
};
// Telegram requests shown in the open conversation: memory only, the local WhatsApp copy comes from the database and keeps no card.
let aprovZap = [];
// Claude Code requests during the turn: the turn stays stopped on "yes", so the card enters live, below the status.
let aprovVivo = [];
// Writes go one at a time, in order: the last wins in the database.
let gravando = Promise.resolve();
// Attachments not yet sent: {id, nome, bytes, formato, estado: 'enviando'|'ok'|'erro', pct, salvo, previa, erro}.
let pend = [];
const MAX_ANEXOS = 10, MAX_ANEXO = 20 * 1048576;
const EXT_ANEXO = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'pdf', 'docx', 'xlsx', 'pptx', 'csv'];
const EXT_IMAGEM = ['png', 'jpg', 'jpeg', 'webp', 'gif'];
// Creation mode (/conversa?criar=rotina|skill): 'rotina', 'skill' or null. Holds until the first message is delivered.
let criando = null;
let hist = { ativa: null, itens: [] };
const ocultando = new Set(); // deleted ones waiting for the end of Undo (apagarComDesfazer)
// Open conversation project (slug or null) and the active projects {slug: {nome, icone, cor}}. An archived project leaves the map.
let projetoAtual = null, projetos = {};
// The screen Talk came from: {de, skill|pessoa, selo, chips}. Leaves on clicking the badge.
let telaAtual = null, exemplosGerais = null;
// Messages' browser: always 'meu' (the person sees in their own Chrome). The "Office PC" button left on
// 22 Oct 2026 until the dashboard moves there; through the tunnel the server swaps 'meu' for 'escritorio' and the dashboard shows screenshots.
const navegador = 'meu';
// Conversation model and effort (/api/agente brings the list with key and the default: DeepSeek at max effort).
let preferencias = { tecnico: false, escolhas: {} }, modelos = [], padraoModelo = { modelo: null, esforco: null }, modeloAtual = null, esforcoAtual = null, seletorDoServidor = false;
// The menu also shows what does not run, dimmed and with the notice of what is missing (owner decision, 20 Dec 2026); `modelos` are those that run.
let modelosNoMenu = [];
// Conversation tied to an agent (owner only): `agenteId` goes on every send and save; `agenteFixo` is its registry (null with the
// agent deleted, which opens read only). Without agent Revy counts: none of this goes in the request.
let agenteId = null, agenteFixo = null, agenteApagado = false;
let paginaPronta = false; // the opening (abrir) ended: agent, list and conversation are already this page's
// The opening broke midway: the conversation the state points to may not be the on-screen one. Sending in it would take the message to
// another conversation (or nowhere); sending stays stopped, with the text in the field, until reload.
let aberturaFalhou = false;
// An agent with a pipeline (the Developer): the selector is the conversation's, only with models that run the pipeline (the `claude` CLI).
// On New request the choice goes on card creation; in the card conversation it shows what the card stored, locked; in the agent's other
// conversations it stays hidden, on Claude Code. Other agents choose the model in the conversation, like Revy.
// With the Developer chat on (esteira.chat), a conversation that is not a card's is every agent's chat, with tasks inside
// (chat-tasks.mjs): model, attachment, queue, midway message and Stop are the usual. A card's keeps its screen.
const conversaDeCard = () => cartoes.has(conversa) || situacaoCard.get(conversa) === 'card';
const chatDeTarefas = () => chatLigadoNa(agenteFixo) && !agenteApagado && !conversaDeCard();
const comEsteira = () => Boolean(agenteFixo?.esteira) && !chatDeTarefas();
const daConversa = () => agenteId ? { agente: agenteId } : {};
// The clean address keeps the agent: reloading the page cannot drop its conversation.
const enderecoLimpo = () => location.pathname + (agenteId ? `?agente=${encodeURIComponent(agenteId)}` : '');
let contaFixa = null, contaAtual = null, avisoConta = null; // conversation Claude account (see recalcularConta)
// "DeepSeek", "Claude", "Claude Haiku": the model name as the field button shows it.
function nomeDoModelo(ref) {
  const m = acharModelo(modelos, ref), versao = m?.versoes?.find(v => v.ref === ref);
  return m ? `${m.nome}${versao ? ` ${versao.nome}` : ''}` : String(ref ?? '').split('/').pop();
}
const nomeCurtoModelo = ref => nomeDoModelo(ref).replace(/^Claude /, '');
const ESFORCOS = NOMES_DO_ESFORCO; // the same names everywhere effort is chosen (model-picker.mjs)
const movimento = () => matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';
function elemento(tag, texto, classe) {
  const n = document.createElement(tag);
  if (texto !== undefined) n.textContent = texto;
  if (classe) n.className = classe;
  return n;
}
const NOTA_FECHANDO = tx('Terminando: rodando testes e juntando na main…');
const limparFechando = () => { if ($('mensagem-status').textContent === NOTA_FECHANDO) avisar(''); };
function avisar(texto) { $('mensagem-status').textContent = texto; $('mensagem-status').hidden = !texto; }
function expirou(texto) { location.href = '/entrar'; avisar(texto); }
function ajustar() {
  const campo = $('pedido');
  // Empty, the field has the height of one line: measured with the placeholder, it would grow by the example text.
  if (!campo.value) { campo.style.height = ''; return; }
  campo.style.height = 'auto';
  campo.style.height = `${Math.min(campo.scrollHeight, 208)}px`;
}
// "Message Developer"; on a phone, just "Message" (the name does not fit beside the selector).
// On a phone the field shares the line with the model selector: the long text would be cut in the middle.
const textoOcupado = noTurno => (matchMedia('(max-width: 520px)').matches ? (noTurno ? tx('Lê entre passos') : tx('Entra na fila')) : noTurno ? tx('Escreva; ele lê entre um passo e outro…') : tx('Escreva a próxima; ela entra na fila…'));
const paraOAgente = () => (matchMedia('(max-width: 520px)').matches ? tx('Mensagem') : tx`Mensagem para ${agenteFixo?.nome ?? tx('Revy')}`);
// The open source agent (ops/open-source/talk.mjs) takes only text: no files, project or skill. Its model is the one of its card.
const soTexto = () => agenteFixo?.tipo === 'open-source';
function controles() {
  const podeEscrever = Boolean(agente?.disponivel && !somenteLeitura && !agenteApagado);
  // Talking does not open over a text turn: the two writes would compete for the same conversation.
  voz?.bloquear(!podeEscrever || ocupada() || Boolean(agenteId));
  const livre = !ocupada() && podeEscrever;
  // With a reply in progress you can keep typing: Enter puts it in the queue.
  $('pedido').disabled = !podeEscrever;
  // Claude Code working: what is written goes to it, which reads at the next pause between steps.
  const noTurno = ouveNoMeio(conversa) && !skillEscolhida && !tarefas.ligada() && !cardAtual && !soTexto();
  if (agenteApagado) $('pedido').placeholder = MOTIVO_APAGADO;
  else if (!somenteLeitura) $('pedido').placeholder = tarefas.dica(atuais.length === 0) || (ocupada() ? textoOcupado(noTurno) : paraOAgente());
  const subindo = pend.some(a => a.estado === 'enviando'), falhou = pend.some(a => a.estado === 'erro');
  // With the turn in progress, what is in the field (text, attachment or both) goes to the queue; an attachment still uploading holds the send.
  const temTexto = Boolean($('pedido').value.trim()), temAlgo = temTexto || pend.length > 0;
  $('enviar').disabled = ocupada() ? !podeEscrever || subindo || falhou || !temAlgo : !livre || subindo || falhou || !temAlgo || Boolean(criando && !criacao());
  // With the turn in progress, Enter queues (as in Claude); the queue appears in the conversation. On a phone there is no Enter: with
  // text typed, the send button returns beside Stop and queues (7 Dec 2026).
  $('enviar').hidden = ocupada() && !temAlgo;
  const rotuloEnviar = ocupada() ? (noTurno ? tx('Enviar: ele lê na próxima pausa (Enter)') : tx('Pôr na fila (Enter)')) : tx('Enviar (Enter)');
  $('enviar').title = rotuloEnviar; $('enviar').setAttribute('aria-label', ocupada() && !noTurno ? tx('Pôr mensagem na fila') : tx('Enviar mensagem'));
  // The clip stays free during the turn, on every agent: the attachment waits in the field and goes with the next send (queue or card).
  $('anexar').disabled = !podeEscrever || pend.length >= MAX_ANEXOS;
  // Card conversation or "New request" (Developer pipeline): the send goes to the pipeline, never to the queue.
  const novo = modoNovoPedido();
  pintarModeloDaEsteira();
  if (cardAtual || novo) {
    const escrito = $('pedido').value.trim();
    // A cancelled card no longer answers: the field closes and says what to do. A done one still answers and accepts more requests. With the repo question open, what is typed is the answer.
    const fim = cardAtual?.card.estado === 'cancelado' ? tx('Card cancelado. Abra uma Nova conversa.') : '';
    $('pedido').placeholder = novo ? (matchMedia('(max-width: 520px)').matches ? tx('O que eu faço?') : tx('Novo pedido: o que você quer que eu faça?')) : fim || (temPerguntaAberta(conversa) ? tx('Escolha acima ou escreva sua resposta…') : cardAtual?.card.estado === 'feito' ? tx('Pergunte ou peça mais alguma coisa…') : paraOAgente());
    if (fim) { $('pedido').disabled = true; $('anexar').disabled = true; }
    // The repo is not a prerequisite: the request may name it, and without it the card asks.
    $('enviar').disabled = !podeEscrever || !escrito || subindo || falhou || Boolean(fim);
    $('enviar').hidden = ocupada() && !escrito;
    const rotuloCard = novo ? tx('Enviar o novo pedido (Enter)') : tx('Mandar para o card (Enter)');
    $('enviar').title = rotuloCard; $('enviar').setAttribute('aria-label', novo ? tx('Enviar novo pedido') : tx('Mandar mensagem para o card'));
  }
  for (const id of ['criar-nome', 'criar-hora', 'criar-dias']) $(id).disabled = ocupada();
  $('cancelar').hidden = !ocupada() && !cardParavel();
  // Stop already asked: the button waits for the response (Claude Code saves what was done before answering).
  $('cancelar').disabled = Boolean(emCurso.get(conversa)?.cancelado) || (parandoCard !== null && parandoCard === conversa);
  $('escolher-projeto').disabled = ocupada();
  for (const b of document.querySelectorAll('.cv-sugestoes button')) b.disabled = !livre;
  $('gravar').hidden = !audioLigado;
  $('chat-form').title = !audioLigado ? audioMotivo : '';
  $('gravar').disabled = !gravador && (!podeEscrever || transcrevendo);
  $('gravar').classList.toggle('gravando', Boolean(gravador));
  const rotulo = gravador ? tx('Parar gravação') : transcrevendo ? tx('Transcrevendo áudio…') : tx('Gravar áudio');
  $('gravar').setAttribute('aria-label', rotulo); $('gravar').title = rotulo;
  if (!gravador) $('gravar').querySelector('.cv-mic-t').textContent = transcrevendo ? '…' : '';
  ajustar();
}
// `/name` chip in the composer: the skill going with the next message.
function escolher(nome) {
  skillEscolhida = nome;
  $('chip-skill').hidden = !nome;
  $('chip-skill').querySelector('span').textContent = nome ? `/${nome}` : '';
  fecharSlash(); controles(); pintarEstadoClaudeCode();
}
function fecharSlash() { achadas = []; $('slash').hidden = true; $('pedido').setAttribute('aria-expanded', 'false'); $('pedido').removeAttribute('aria-activedescendant'); }
function pintarSlash() {
  const lista = $('slash');
  lista.replaceChildren();
  achadas.forEach((sk, k) => {
    const li = elemento('li', undefined, `slash-item${k === destaque ? ' ativo' : ''}`);
    li.id = `slash-${k}`; li.setAttribute('role', 'option'); li.setAttribute('aria-selected', String(k === destaque));
    li.append(elemento('strong', `/${sk.nome}`), elemento('span', sk.descricao));
    li.addEventListener('mousedown', e => { e.preventDefault(); escolher(sk.nome); $('pedido').value = ''; controles(); $('pedido').focus(); });
    lista.append(li);
  });
  lista.hidden = !achadas.length;
  $('pedido').setAttribute('aria-expanded', String(achadas.length > 0));
  if (achadas.length) { $('pedido').setAttribute('aria-activedescendant', `slash-${destaque}`); lista.children[destaque].scrollIntoView({ block: 'nearest' }); }
}
// `/` at the start and no space: filters skills by what was typed.
function atualizarSlash() {
  const m = $('pedido').value.match(/^\/([a-z0-9-]*)$/i);
  if (!m || skillEscolhida || !agente?.disponivel || criando) return fecharSlash();
  const q = m[1].toLowerCase();
  achadas = skills.filter(sk => sk.nome.includes(q));
  destaque = 0; pintarSlash();
}
// What the creation form sends with the first message, or null if something is missing.
function criacao() {
  if (criando === 'skill') { const nome = slugDeSkill($('criar-nome').value); return nome ? { tipo: 'skill', nome } : null; }
  const nome = $('criar-nome').value.trim(), horario = horarioCron($('criar-hora').value, $('criar-dias').value);
  return nome && horario ? { tipo: 'rotina', nome, horario } : null;
}
function notaDaCriacao() {
  const nota = $('criar-nota'), dados = criacao();
  nota.classList.toggle('falta', !dados && Boolean($('criar-nome').value.trim()));
  if (criando === 'skill') nota.textContent = dados ? tx`Será salva em Skills/${dados.nome}/SKILL.md.` : tx('Use um nome com letras. Ele vira o nome da pasta da skill.');
  else nota.textContent = dados ? tx`${DIAS.find(([v]) => v === $('criar-dias').value)[1]}, às ${$('criar-hora').value}, no horário de ${CIDADE}.` : tx('Escolha um nome e um horário.');
}
// The empty screen shows the introduction or, in creation mode, the form.
function inicio() {
  const vazia = atuais.length === 0;
  $('chat-inicio').hidden = !vazia || Boolean(criando);
  $('criar').hidden = !vazia || !criando;
  $('pedido').placeholder = somenteLeitura ? tx`Conversa do ${NOME_CANAL[canalAtual]}: aqui é só leitura. Responda pelo ${NOME_CANAL[canalAtual]}.` : !criando ? tx('Escreva sua mensagem…') : criando === 'skill' ? tx('Explique quando usar a skill e o passo a passo…') : tx('Explique o que a rotina deve fazer e quem recebe o resultado…');
}
function abrirCriacao(tipo) {
  criando = tipo;
  $('criar-titulo').textContent = tipo === 'skill' ? tx('Nova skill') : tx('Nova rotina');
  $('criar-passo').textContent = tipo === 'skill'
    ? (skillsLigado ? tx('Agora explique ao agente, na conversa abaixo, quando a skill deve ser usada e como ela funciona. Ele monta a proposta e mostra aqui na conversa para você aprovar.') : tx('Agora explique ao agente, na conversa abaixo, quando a skill deve ser usada e como ela funciona. Ele monta a proposta e ela chega nas notificações (sino) do painel para você aprovar.'))
    : tx('Agora explique ao agente, na conversa abaixo, o que a rotina deve fazer. Ele monta a proposta e ela chega nas notificações (sino) do painel para você aprovar.');
  $('campo-hora').hidden = $('campo-dias').hidden = tipo === 'skill';
  $('criar-nome').maxLength = tipo === 'skill' ? 64 : 60;
  $('criar-nome').placeholder = tipo === 'skill' ? 'ata-de-reuniao' : tx('Resumo da manhã');
  $('criar-nome').value = '';
  // Coming from Preferences, Skills, New skill: the name and what it does already filled, once only.
  if (tipo === 'skill') try {
    const nova = JSON.parse(sessionStorage.getItem('revy-skill-nova'));
    sessionStorage.removeItem('revy-skill-nova');
    if (nova) { $('criar-nome').value = String(nova.nome); if (!$('pedido').value) $('pedido').value = String(nova.faz); }
  } catch { /* goes on blank */ }
  inicio(); notaDaCriacao(); controles();
  if (agente?.disponivel) $('criar-nome').focus();
}
function fecharCriacao() {
  if (!criando) return;
  criando = null;
  history.replaceState(null, '', enderecoLimpo());
  inicio();
}
function chaves() {
  const dono = agente?.dono || 'geral';
  const so = agenteId ? `${dono}:${agenteId}` : dono;
  return { antiga: `vb:conversas:${dono}`, atual: `vb:conversa-atual:${so}`, escolhas: `vb:escolhas:${so}` };
}
// Model, effort, account and project chosen by hand in the open conversation. The database only knows it after the first
// reply: until then (and midway through the first turn) it is from here that F5 restores the choices.
function guardarEscolhas() {
  try { localStorage.setItem(chaves().escolhas, JSON.stringify({ id: conversa, em: Date.now(), modelo: modeloAtual, esforco: esforcoAtual, conta: contaFixa, projeto: projetoAtual })); } catch { /* without storage: F5 goes back to the default */ }
}
function lerEscolhas(id, quando) {
  try { return escolhasGuardadas(JSON.parse(localStorage.getItem(chaves().escolhas) || 'null'), id, quando); } catch { return {}; }
}
// The active conversation pointer can only be read after `agente` arrives: the key carries the owner.
function lerAtiva() {
  try { const { antiga, atual } = chaves(); localStorage.removeItem(antiga); return localStorage.getItem(atual) || null; } catch { return null; /* without storage: opens a new conversation */ }
}
function eraDeTarefa(id) { try { return Boolean(id) && localStorage.getItem(`${chaves().atual}:tarefa`) === id; } catch { return false; } }
// The list comes from the database; database down leaves the list empty and the notice on screen.
// A task's own conversation born in a chat (`doChat`) is not a list item: it opens through the popup, and the list lights the chat. The
// server only sends it when the page says it is on it (`com`); if the chat was deleted, it goes back to being an item like others.
const chatDaConversa = new Map();
const doChatVivo = id => { const chat = chatDaConversa.get(id); return chat && !ocultando.has(chat) ? chat : null; };
async function lerHist(doAgente = agenteId, quieto = false, com = chatLigadoNa(agenteFixo) && doAgente === agenteId ? conversa : null) {
  try {
    const { conversas } = await pedir('/api/conversas' + (doAgente ? `?agente=${encodeURIComponent(doAgente)}${com ? `&com=${encodeURIComponent(com)}` : ''}` : ''));
    for (const e of conversas) if (typeof e?.doChat === 'string') chatDaConversa.set(e.id, e.doChat); else chatDaConversa.delete(e?.id);
    const itens = conversas.filter(e => e && typeof e.id === 'string' && Array.isArray(e.mensagens) && !ocultando.has(e.id)).map(e => ({ ...e, projeto: typeof e.projeto === 'string' ? e.projeto : undefined }));
    limparErroDoHist(); return { itens };
  } catch (e) { if (!quieto) { erroDoHist = e.message; avisar(e.message); } return { itens: [] }; }
}
// The history read error stays in the status line until the database answers again: a read or write that
// succeeds removes it. Only it: the line also carries other notes (NOTA_FECHANDO, opening error), which are not its.
let erroDoHist = '';
function limparErroDoHist() { if (erroDoHist && $('mensagem-status').textContent === erroDoHist) avisar(''); erroDoHist = ''; }
function gravarHist() {
  try {
    const { atual } = chaves();
    if (hist.ativa) localStorage.setItem(atual, hist.ativa);
    else localStorage.removeItem(atual);
    // Reloading on a task's conversation: the list does not bring it, and this is what says to ask for it (abrir).
    if (doChatVivo(hist.ativa)) localStorage.setItem(`${atual}:tarefa`, hist.ativa); else localStorage.removeItem(`${atual}:tarefa`);
  } catch { /* without storage: the pointer stays only in memory */ }
}
let naFila = 0;
function enfileirar(url, dados) {
  // The failure goes in the toast, the same channel as the deletion that did not save (avisarNaoSalvo).
  naFila++;
  gravando = gravando.then(() => pedir(url, dados)).then(limparErroDoHist, e => mostrarAviso(tx`Histórico não salvo: ${e.message}`, { ms: 6000 })).finally(() => { naFila--; });
  return gravando;
}
// New dashboard version up (refresh.mjs): the page only reloads by itself without a turn running here or a write queued.
window.painelOcupado = () => emCurso.size > 0 || naFila > 0;
function tituloDe(msgs) {
  const primeira = msgs.find(m => m.role === 'user');
  // Conversation opened by a routine: its name stays as title, also when the owner continues the conversation.
  if (primeira?.rotina?.titulo) return primeira.rotina.titulo;
  const dita = semFormatoDoPainel(primeira?.texto) || '', texto = (lerCitada(dita)?.resposta ?? dita).replace(/\s+/g, ' ').trim();
  return texto ? texto.slice(0, 40) + (texto.length > 40 ? '…' : '') : msgs.some(m => m.resumo) ? tx('Continuação') : tx('Conversa');
}
function quandoRelativo(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const hora = d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  const agora = new Date();
  const mesmoDia = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  if (mesmoDia(d, agora)) return tx`hoje, ${hora}`;
  const ontem = new Date(agora);
  ontem.setDate(agora.getDate() - 1);
  if (mesmoDia(d, ontem)) return tx`ontem, ${hora}`;
  return `${d.toLocaleDateString(locale, { day: '2-digit', month: '2-digit' })}, ${hora}`;
}
// Archives the current conversation in the list (only when it already has a user message, or the summary of a
// previous conversation) and saves all.
// `escolha`: the person switched model, effort, account or project by hand; writes even without new message.
function persistir({ escolha = false } = {}) {
  if (!conversa) return;
  hist.ativa = conversa;
  if (escolha) guardarEscolhas();
  // Card conversation: the server (the pipeline) writes the messages; saving from here would erase what it wrote.
  if (cardAtual || cartoes.has(conversa)) { gravarHist(); renderHist(); return; }
  if (atuais.some(m => m.role === 'user' || m.resumo)) {
    const antes = hist.itens.find(e => e.id === conversa);
    // The name the owner gave (Rename) stays; without it, the title is the start of the first question.
    const entrada = { id: conversa, titulo: antes?.tituloProprio ? antes.titulo : tituloDe(atuais), ...(antes?.tituloProprio && { tituloProprio: true }), quando: new Date().toISOString(), projeto: projetoAtual ?? undefined, modelo: modeloAtual ?? undefined, esforco: esforcoAtual ?? undefined, contaClaude: contaFixa ?? undefined, agente: agenteId ?? undefined, mensagens: atuais.slice(-MAX_MSGS) };
    const i = hist.itens.findIndex(e => e.id === conversa);
    if (i >= 0 && canalDeZap(hist.itens[i].canal)) { gravarHist(); renderHist(); return; }
    salvarEntrada(entrada, { forcar: escolha });
  }
  gravarHist(); renderHist();
}
// Unread messages this screen removed from the conversation and queued (Send, Try again, the midway ones): the database only erases what
// the save says; what is only missing from the list stays there (ops/company/join-messages.mjs).
const tiradas = new Map();
const tirarDaConversa = (id, textos) => { if (textos.length) tiradas.set(id, [...(tiradas.get(id) ?? []), ...textos].slice(-MAX_MSGS)); };
function levarTiradas(id) { const tirar = tiradas.get(id); tiradas.delete(id); return tirar ? { tirar } : {}; }
function salvarEntrada(entrada, { forcar = false } = {}) {
  if (cartoes.has(entrada.id)) return;
  const r = arquivar(hist.itens, entrada, { maxItens: MAX_HIST, maxMsgs: MAX_MSGS, forcar });
  hist.itens = r.itens;
  // The still unanswered question stays out of the database: the server writes it with the reply (conversas.registrar
  // appends at the end), and writing it earlier would duplicate it.
  const mensagens = emCurso.has(entrada.id) && entrada.mensagens.at(-1)?.role === 'user' ? entrada.mensagens.slice(0, -1) : entrada.mensagens;
  if (r.mudou && mensagens.length) enfileirar('/api/conversas/salvar', { id: entrada.id, titulo: entrada.titulo, projeto: entrada.projeto ?? null, modelo: entrada.modelo ?? null, esforco: entrada.esforco ?? null, contaClaude: entrada.contaClaude ?? null, ...daConversa(), mensagens, ...levarTiradas(entrada.id) });
}
// Reply (or summary) of a conversation not on screen: goes into its copy in the list and goes to the database.
function anexarFora(id, mensagem) {
  const e = hist.itens.find(x => x.id === id);
  if (!e) return;
  const mensagens = [...e.mensagens, mensagem].slice(-MAX_MSGS);
  salvarEntrada({ ...e, titulo: e.tituloProprio ? e.titulo : tituloDe(mensagens), quando: new Date().toISOString(), mensagens });
  prontas.add(id); renderHist();
}
// Channel icon: decorative, the accessible name stays on the item (or the top span).
function iconeZap(canal = 'telegram') {
  const i = elemento('span', undefined, 'icone-zap');
  i.innerHTML = SVG_CANAL[canal];
  return i;
}
// Top badge: vanishes on the dashboard conversation and, on messenger ones, follows the channel.
function pintarCanal() {
  const selo = $('canal-zap');
  selo.hidden = !somenteLeitura;
  if (!somenteLeitura) return;
  const nome = NOME_CANAL[canalAtual];
  selo.setAttribute('aria-label', tx`Conversa do ${nome}, só leitura`);
  selo.title = nome;
  selo.innerHTML = SVG_CANAL[canalAtual];
}
// The list lives in the sidebar, below the open agent (rail.js), grouped by day (list-bar.mjs).
// A big history keeps the newest VISIVEIS (plus the open one and the answering ones); "See more" shows all and the choice is kept.
const VISIVEIS = 8, CHAVE_TUDO = 'sb-hist-tudo';
let histTudo = (() => { try { return localStorage.getItem(CHAVE_TUDO) === '1'; } catch { return false; } })();
// Rename: { id, valor } of the conversation whose name is being edited. The list repaints itself (progress, replies): field and
// text return in place, with focus, and the blur of that swap does not count as "leaving the field".
let renomeando = null, repintandoHist = false;
// The bar list is only the view: breaking while painting it cannot stop the caller. The send paints it before sending, and a
// failure here left the message out of the field, without going to the server (21 Dec 2026). The conversation goes on; the bar warns.
function renderHist() {
  try { pintarHist(); } catch (e) {
    repintandoHist = false; console.error(e);
    avisar(tx('A lista de conversas não se atualizou. Recarregue a página para vê-la.'));
  }
}
function pintarHist() {
  const lista = listaHist;
  const comFoco = document.activeElement?.classList?.contains('hist-renomear-campo');
  repintandoHist = true;
  lista.replaceChildren();
  repintandoHist = false;
  const naLista = hist.itens.filter(e => !doChatVivo(e.id)), acesa = doChatVivo(conversa) ?? conversa;
  contaHist.textContent = naLista.length ? String(naLista.length) : '';
  const grupos = conversasPorDia(naLista);
  const ordem = grupos.flatMap(g => g.itens.map(x => x.conversa.id));
  const fica = new Set(histTudo ? ordem : ordem.filter((id, i) => i < VISIVEIS || id === acesa || emCurso.has(id)));
  const escondidas = ordem.length - fica.size, mais = maisHist;
  mais.hidden = ordem.length <= VISIVEIS;
  mais.textContent = histTudo ? tx('Ver menos') : tx`Ver mais (${escondidas})`;
  mais.setAttribute('aria-expanded', String(histTudo));
  for (const { dia, itens: todos } of grupos) {
    const itens = todos.filter(x => fica.has(x.conversa.id));
    if (!itens.length) continue;
    lista.append(elemento('li', dia, 'sb-dia'));
    for (const { conversa: e, hora } of itens) {
      const li = elemento('li', undefined, `hist-item${e.id === acesa ? ' atual' : ''}${emCurso.has(e.id) ? ' respondendo' : prontas.has(e.id) ? ' pronta' : ''}`);
      li.dataset.id = e.id;
      const abrir = elemento('button', undefined, 'hist-abrir');
      abrir.type = 'button';
      if (e.id === acesa) abrir.setAttribute('aria-current', 'true');
      const zap = canalDeZap(e.canal), meta = elemento('span', undefined, 'hist-meta');
      // The dot says the state by color; the button tip and name say it in words.
      const bola = bolinhas.has(e.id) ? bolinhas.get(e.id) : chatsEsperando.has(e.id) ? 'voce' : emCurso.has(e.id) ? 'trabalhando' : null;
      const nota = prontas.has(e.id) ? tx('resposta nova') : falhas.has(e.id) ? tx('não enviada') : '';
      if (zap) meta.append(iconeZap(e.canal));
      meta.append(elemento('span', hora, 'hist-hora'));
      abrir.append(elemento('span', e.titulo, 'hist-titulo'), meta);
      abrir.setAttribute('aria-label', [e.titulo, zap && NOME_CANAL[e.canal], bola && BOLINHA[bola], nota, quandoRelativo(e.quando)].filter(Boolean).join(', '));
      abrir.title = nota ? `${e.titulo} (${nota})` : e.titulo;
      abrir.addEventListener('click', () => retomar(e.id));
      const apagar = elemento('button', undefined, 'hist-apagar');
      apagar.type = 'button';
      apagar.title = tx('Apagar conversa');
      apagar.setAttribute('aria-label', tx`Apagar a conversa ${e.titulo}`);
      apagar.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>';
      apagar.addEventListener('click', () => apagarConversa(e.id));
      apagar.hidden = emCurso.has(e.id);
      // Rename, on every agent. A card conversation takes the card title (Board, PR, notices): it has no pencil.
      const renomear = elemento('button', undefined, 'hist-renomear');
      renomear.type = 'button';
      renomear.title = tx('Renomear conversa');
      renomear.setAttribute('aria-label', tx`Renomear a conversa ${e.titulo}`);
      renomear.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4ZM13.5 6.5l4 4"/></svg>';
      renomear.addEventListener('click', () => comecarRenomear(e.id));
      renomear.hidden = emCurso.has(e.id) || cartoes.has(e.id) || bolinhas.has(e.id);
      if (renomeando?.id === e.id) { li.classList.add('renomeando'); li.append(campoDeRenomear(e)); }
      else li.append(abrir, renomear, apagar);
      if (bola) { const b = elemento('span', undefined, 'hist-bola'); b.dataset.bola = bola; b.title = BOLINHA[bola]; b.setAttribute('aria-hidden', 'true'); li.append(b); }
      lista.append(li);
    }
  }
  if (!naLista.length) lista.append(elemento('li', tx('Nenhuma conversa ainda. Escreva no chat para começar.'), 'sb-nada'));
  // The bar (rail.js) may move the list: the blur of that change does not count either.
  repintandoHist = true;
  mostrarConversas({ agente: agenteId ?? 'revy', caixa: caixaHist, trabalhando: emCurso.size > 0 });
  repintandoHist = false;
  if (renomeando && comFoco) { const c = lista.querySelector('.hist-renomear-campo'); if (c) { c.focus({ preventScroll: true }); c.setSelectionRange(c.value.length, c.value.length); } }
  guardarCedo();
}
// What the next opening paints before the network (conversation-early.js): the list as it is now, the header and the agent face.
// Only after opening (before it the list is the stored one or the skeleton), and once per clock round.
let guardarAgendado = false;
function guardarCedo() {
  if (!paginaPronta || !agente || guardarAgendado) return;
  guardarAgendado = true;
  setTimeout(() => {
    guardarAgendado = false;
    const av = $('chat-inicio').querySelector('#inicio-av'), mais = maisHist; // the face only exists in an agent's conversation
    guardarConversaCedo(agenteId ?? 'revy', {
      dono: agente.dono || 'geral', hist: htmlParaGuardar(listaHist), mais: mais.hidden ? '' : mais.textContent,
      cabeca: agenteId ? htmlParaGuardar($('cabeca-agente')) : '', chat: tarefas.guardar(), inicioAv: agenteId && av ? htmlParaGuardar(av) : '',
      inicioNome: agenteId ? $('chat-inicio').querySelector('h2').textContent : '', nome: $('nome-agente').textContent,
      sugestoes: agenteId || telaAtual ? '' : htmlParaGuardar(document.querySelector('.cv-sugestoes')), // those of a source screen do not count for the next
      titulo: document.title, esteira: Boolean(esteiraDoAgente()), comChat: chatLigadoNa(agenteFixo),
    });
  }, 0);
}
const esteiraNaUltimaVisita = () => {
  const q = new URLSearchParams(location.search), id = q.get('agente');
  const g = id && !q.has('abrir') ? lerConversaCedo(id) : null;
  return g?.esteira === true ? (g.comChat ? ['cards'] : ['opcoes', 'cards']) : [];
};
function pintarModelo() {
  const sm = $('escolher-modelo'), sv = $('escolher-versao'), se = $('escolher-esforco'), est = comEsteira() ? seletorDaEsteira() : undefined;
  const lista = est ? est.lista : modelosNoMenu, valor = est ? est.valor : modeloAtual, marcado = acharModelo(lista, valor);
  // What does not run stays in the menu, dimmed, with the notice; cannot be chosen. The conversation's stays marked anyway.
  sm.replaceChildren(...lista.map(m => {
    const o = new Option(m.nome, m.ref, false, m === marcado), aviso = est?.fixo ? null : avisoDoModelo(m);
    if (aviso) { o.dataset.aviso = aviso; o.disabled = m !== marcado; }
    return o;
  }));
  // Versions only of the marked Claude; without choice, the factory one. An open card brings the version in the name, locked: nothing to choose.
  const versoes = marcado?.versoes ?? [], versao = versoes.some(v => v.ref === valor) ? valor : marcado?.versaoPadrao;
  sv.replaceChildren(...versoes.map(v => new Option(v.nome, v.ref, false, v.ref === versao)));
  sv.value = versao ?? '';
  const esforcos = est ? est.esforcos : acharModelo(modelos, modeloAtual)?.esforcos ?? [];
  se.replaceChildren(...esforcos.map(e => new Option(ESFORCOS[e] ?? e, e, false, e === esforcoAtual)));
  sm.parentElement.hidden = est === null || !lista.length;
  se.parentElement.hidden = sm.parentElement.hidden || Boolean(est) && !esforcos.length;
  // On an open card the model stays and effort switches (counts from the next stage); a closed card locks both.
  const fixo = Boolean(est?.fixo), livre = Boolean(est?.esforcoLivre), esforcoFixo = fixo && !livre;
  sm.disabled = fixo; se.disabled = esforcoFixo || esforcos.length < 2;
  sm.title = fixo ? tx('Fixo neste card') : est ? tx('Modelo do novo pedido') : tx('Modelo desta conversa');
  se.title = esforcoFixo ? tx('Fixo neste card') : livre ? tx('Esforço do card: vale a partir da próxima etapa') : tx('Esforço de raciocínio');
  pintarEstadoClaudeCode();
  seletor.pintar({ visivel: !sm.parentElement.hidden, fixo, esforcoFixo, notaTexto: livre ? tx('Modelo fixo neste card. O esforço vale a partir da próxima etapa.') : fixo ? tx('Fixo neste card.') : '' });
}
// Conversation Claude account (accounts on: the state brings `contas` and `padrao`). `contaFixa` is the hand choice or the
// account the conversation already used (saved in the database); without it, the chip skill and project take the selector to their default.
function contasLigadas() { return Array.isArray(estadoClaudeCode?.contas); }
function contaPara(skill) {
  return contaDaConversa({ contas: estadoClaudeCode?.contas, padrao: estadoClaudeCode?.padrao, escolhida: contaFixa,
    skill: skills.find(s => s.nome === skill)?.contaClaude, projeto: projetos[projetoAtual]?.contaClaude });
}
function recalcularConta() {
  if (!contasLigadas()) { contaAtual = null; avisoConta = null; return; }
  // Card conversation: the account was written at card creation and does not change until its end.
  if (cardAtual) { contaAtual = cardAtual.card.conta ?? null; avisoConta = null; return; }
  ({ conta: contaAtual, aviso: avisoConta } = contaPara(skillEscolhida));
  // The conversation is already fixed on an account and the chip skill asks another: stays on the conversation's, but says.
  const daSkill = skills.find(s => s.nome === skillEscolhida)?.contaClaude;
  if (!avisoConta && contaFixa && daSkill && daSkill !== contaAtual && estadoClaudeCode.contas.some(c => c.nome === daSkill)) {
    avisoConta = tx`A skill ${skillEscolhida} usa a conta ${nomeDoLogin(daSkill)}; esta conversa está na ${nomeDoLogin(contaAtual)}.`;
  }
}
// The login that counts is the chosen account's; without accounts, the usual single state.
function estadoDaConta() { return (contasLigadas() && estadoClaudeCode.contas.find(c => c.nome === contaAtual)) || estadoClaudeCode; }
function pintarConta() {
  const aviso = $('cc-conta-aviso'), usa = usaConta(modeloAtual), visivel = usa && contasLigadas();
  aviso.hidden = !visivel || !avisoConta;
  if (!visivel) { seletor.pintarContas(usa && estadoClaudeCode?.contasLigadas ? 'carregando' : null); return; }
  // On a card, the account switches when the server lets (more than one, live task): the switch goes to the card, not the conversation.
  const sel = $('escolher-conta'), fixa = Boolean(cardAtual) && !cardAtual.card?.podeTrocarConta, contas = estadoClaudeCode.contas;
  // On a card, only its account (one that left the registry still shows by name); outside it, all.
  const doCard = contaAtual ?? 'pessoal', mostradas = fixa ? [contas.find(c => c.nome === doCard) ?? { nome: doCard }] : contas;
  sel.replaceChildren(...mostradas.map(c => new Option(nomeDoLogin(c.nome), c.nome)));
  sel.value = fixa ? doCard : contaAtual; sel.disabled = fixa;
  sel.title = fixa ? tx('Fixo neste card') : tx('Conta do Claude desta conversa');
  const lidas = mostradas.map(c => c.limites?.lidoEm).filter(Number.isFinite); // with several, the oldest read counts
  seletor.pintarContas({ itens: mostradas.map(c => usoDaConta(c)), escolhida: sel.value, fixa,
    idade: lendoUso ? tx('Lendo o uso…') : lidas.length ? tx`Uso ${lidoHa(Math.min(...lidas)).toLowerCase()}` : '' });
  aviso.textContent = avisoConta ?? '';
}
// Account use has a single owner on the page: the bar's limits card (limits-card.mjs), which queries the stored one each
// minute and warns here (`limites`). A menu opening with an old read asks it to reread (`limites-reler`).
let lendoUso = false;
document.addEventListener('limites', ({ detail }) => {
  lendoUso = detail.lendo;
  if (!contasLigadas()) return;
  for (const c of estadoClaudeCode.contas) {
    const lida = detail.contas.find(x => x.conta === c.nome), janela = id => lida.janelas.find(j => j.id === id);
    if (lida?.lidoEm > (c.limites?.lidoEm ?? 0)) c.limites = { lidoEm: lida.lidoEm, janelas: { cincoHoras: janela('sessao'), seteDias: janela('semana') } };
  }
  pintarConta();
});
function relerUso() {
  if (!seletor.aberto() || !usaConta(modeloAtual) || !contasLigadas()) return;
  const contas = estadoClaudeCode.contas.filter(c => c.estado === 'logado' && (!cardAtual || cardAtual.card?.podeTrocarConta || c.nome === contaAtual)).map(c => c.nome);
  document.dispatchEvent(new CustomEvent('limites-reler', { detail: { contas } }));
}
// Claude Code dot (signed in / login expired / binary absent): only shows with it chosen.
// The opening's /api/agente brings the fast state, without the account list: a conversation reopened on Claude Code (or a page
// reloaded with it chosen) was left without the account selector. The list is missing: asks the full state once.
let contasPedidas = false;
function pintarEstadoClaudeCode() {
  const el = $('cc-estado'), ligado = ehClaudeCode(modeloAtual);
  if (ligado && !contasPedidas && estadoClaudeCode && !Array.isArray(estadoClaudeCode.contas)) { contasPedidas = true; atualizarEstadoClaudeCode(); }
  // DeepSeek has no login: the dot (and account list) is only of the subscription Claude Code.
  recalcularConta(); pintarConta();
  pintarNavegador();
  // Signed in does not show (spec of 19 Dec 2026): only the problem, inside the selector menu, with the tip of what to do.
  const b = usaConta(modeloAtual) ? bolinha(estadoDaConta()) : null;
  el.hidden = !b || b.chave === 'logado';
  $('seletor').classList.toggle('com-aviso', !el.hidden);
  if (el.hidden) return;
  el.className = `cv-cc-estado ${b.classe}`; el.title = b.dica; el.querySelector('span').textContent = tx`Claude: ${b.rotulo}. ${b.dica}`;
}
// Claude Code browser in this conversation. An option that is down vanishes from the list, except the current choice (stays disabled, with the reason).
let navegadorAtual = 'nenhum', navegadoresDisp = [];
function pintarNavegador() {
  // Selector hidden since 7 Dec 2026: every Claude Code conversation uses the server default (navegadorPadrao: VPS or app).
  const caixa = $('cc-navegador'), sel = $('escolher-navegador'), visivel = false;
  caixa.hidden = !visivel;
  if (!visivel) return;
  sel.replaceChildren(...navegadoresDisp.filter(n => n.ok || n.id === navegadorAtual).map(n => {
    const o = document.createElement('option');
    o.value = n.id; o.textContent = n.nome;
    if (!n.ok) { o.disabled = true; o.title = n.motivo ?? tx('Indisponível'); }
    return o;
  }));
  sel.value = navegadorAtual;
}
// The Claude Code conversation browser. Writing is no longer read: every conversation has full access (19 Dec 2026).
async function atualizarEscrita() {
  if (!ehClaudeCode(modeloAtual) || !conversa) { navegadoresDisp = []; pintarNavegador(); return; }
  const daConversa = conversa;
  try {
    const e = await pedir(`/api/claude-code/estado?conversa=${encodeURIComponent(daConversa)}`);
    if (conversa !== daConversa) return; // the person switched conversation: the response is the other's
    navegadorAtual = e.navegador ?? 'nenhum'; navegadoresDisp = Array.isArray(e.navegadores) ? e.navegadores : [];
  } catch { if (conversa !== daConversa) return; navegadoresDisp = []; }
  pintarNavegador();
}
let navegadorPedindo = false;
$('escolher-navegador').addEventListener('change', async (ev) => {
  const sel = ev.target, novo = sel.value, antigo = navegadorAtual, daConversa = conversa;
  navegadorPedindo = true; sel.disabled = true;
  try {
    const r = await pedir('/api/claude-code/navegador', { conversa: daConversa, navegador: novo });
    if (conversa === daConversa) navegadorAtual = r.navegador ?? novo;
  } catch (e) {
    if (conversa === daConversa) { navegadorAtual = antigo; erroDoChat(e.message); }
  } finally {
    navegadorPedindo = false; sel.disabled = false;
    if (conversa === daConversa) pintarNavegador();
  }
});
// On focus, redoes the list: the PC may have turned on or dropped since the last read. Does not touch writing or the current choice.
$('escolher-navegador').addEventListener('focus', async () => {
  if (navegadorPedindo || !ehClaudeCode(modeloAtual) || !conversa) return;
  const daConversa = conversa;
  try {
    const e = await pedir(`/api/claude-code/estado?conversa=${encodeURIComponent(daConversa)}`);
    if (conversa !== daConversa || navegadorPedindo || !Array.isArray(e.navegadores)) return;
    navegadoresDisp = e.navegadores; pintarNavegador();
  } catch { /* keeps the list already there */ }
});
async function atualizarEstadoClaudeCode() {
  try { estadoClaudeCode = await pedir('/api/claude-code/estado'); } catch { estadoClaudeCode = null; }
  pintarModelo(); // login may have changed: Claude lights or dims in the menu (pintarModelo repaints the state too)
  relerUso();
  atualizarEscrita();
}
// Why the model does not run now, or null. Without key: the server notice. The subscription Claude without any signed-in account: the
// same text as the login dot. Without login state (collaborator, dashboard without Claude), it is not dimmed.
function avisoDoModelo(m) {
  if (m?.disponivel === false) return m.aviso || tx('Não está disponível agora.');
  if (!usaConta(m?.ref) || !estadoClaudeCode) return null;
  if (contasLigadas()) return estadoClaudeCode.contas.some(c => c.estado === 'logado') ? null : tx('Nenhuma conta do Claude está logada. Entre de novo em Ajustes, Modelos.');
  const b = bolinha(estadoClaudeCode);
  return b.chave === 'logado' ? null : b.dica;
}
// Model stored on the conversation, if still offered; otherwise the default.
// A conversation written on the old "Claude Code (DeepSeek)": on an agent without a pipeline it reopens as DeepSeek, which now runs on the gateway.
const modeloGravado = ref => ref === CLAUDE_CODE_DEEPSEEK && !comEsteira() && !modelos.some(m => m.ref === ref) ? padraoModelo.modelo : ref;
// New conversation: opens with the last model and effort the person used with this agent (stored on the server, applies on all
// their devices). A model that no longer runs (no login, went down) falls to the agent default.
const chaveDaEscolha = () => agenteId || 'revy';
function lembrarEscolha() {
  if (!modeloAtual || !agente) return;
  const chave = chaveDaEscolha(), antes = preferencias.escolhas?.[chave];
  if (antes?.modelo === modeloAtual && (antes.esforco ?? null) === (esforcoAtual ?? null)) return;
  preferencias.escolhas = { ...preferencias.escolhas, [chave]: { modelo: modeloAtual, ...(esforcoAtual && { esforco: esforcoAtual }) } };
  pedir('/api/perfil/preferencias', { escolha: { agente: chave, modelo: modeloAtual, esforco: esforcoAtual ?? null } }).catch(() => {});
}
function usarModelo(modelo, esforco, { nova = false } = {}) {
  // Agent with a pipeline: the card's, the New request's or Claude Code (escolherNaEsteira). Other agents follow Revy's
  // rule: the conversation's, or the default.
  if (comEsteira()) { escolherNaEsteira(); pintarModelo(); return; }
  // The conversation returns on its model if it still runs; otherwise (and on a new conversation) the default or the first choosable.
  const livres = modelos.filter(x => !avisoDoModelo(x));
  if (nova && !modelo) { const l = escolhaLembrada(preferencias.escolhas, chaveDaEscolha(), livres); if (l) { modelo = l.modelo; esforco = l.esforco; } }
  const ref = modeloGravado(modelo), pedido = acharModelo(modelos, ref);
  const m = pedido ?? livres.find(x => x.ref === padraoModelo.modelo) ?? livres[0] ?? null;
  modeloAtual = pedido ? ref : m?.ref ?? null;
  esforcoAtual = m?.esforcos.includes(esforco) ? esforco : m?.ref === padraoModelo.modelo && m.esforcos.includes(padraoModelo.esforco) ? padraoModelo.esforco : m?.padrao ?? null;
  pintarModelo();
}
// Model switch with cached context: the warning shows on screen and the selector only changes on "Switch".
let trocaPendente = null;
// Only the version changed (Opus to Haiku): effort stays. Another model opens on its default effort, or on the version and effort
// the person used on it in this conversation before leaving (Haiku, DeepSeek, Claude: back to Haiku).
const usadoNaConversa = new Map();
function aplicarTroca(ref) {
  const antes = modeloAtual, de = acharModelo(modelos, antes), para = acharModelo(modelos, ref);
  if (de) usadoNaConversa.set(`${conversa}|${de.ref}`, { modelo: antes, esforco: esforcoAtual });
  const volta = de !== para && para?.ref === ref ? usadoNaConversa.get(`${conversa}|${ref}`) : null;
  usarModelo(volta?.modelo ?? ref, de === para ? esforcoAtual : volta?.esforco ?? null);
  avisarTrocaDeMotor(antes); persistir({ escolha: true }); lembrarEscolha();
}
function pedirTroca(ref) {
  const m = acharModelo(modelos, ref), nome = nomeDoModelo(ref);
  const texto = m && ref !== modeloAtual && tecnicoLigado() ? avisoDeTroca(atuais, { ...m, nome }) : null;
  if (!texto) { aplicarTroca(ref); return; }
  trocaPendente = ref; pintarModelo(); seletor.fechar();
  $('troca-texto').textContent = texto; $('troca-sim').textContent = tx`Trocar para ${nome}`;
  $('troca-modelo').hidden = false; $('troca-modelo').focus();
}
function fecharTroca(confirmar = false) {
  const ref = trocaPendente; trocaPendente = null; $('troca-modelo').hidden = true;
  if (confirmar && ref) aplicarTroca(ref);
  if (ref) $('seletor').focus();
}
// Context above the text box: last turn, cache and conversation cost (site/public/context.mjs).
// The number is highlighted and the rest dimmed; the screen reader gets the whole sentence.
// The context counter is a technical detail: the conversation compacts itself near 400 thousand and stays the same, so whoever has not turned on
// "Show technical details" does not see it (owner request, 22 Dec 2026).
function pintarContexto() {
  const b = tecnicoLigado() ? barraDeContexto(atuais) : null, caixa = $('contexto');
  caixa.hidden = !b;
  if (!b) return;
  caixa.dataset.nivel = b.nivel ?? '';
  caixa.title = b.texto;
  $('contexto-texto').replaceChildren(...b.partes.map(p => { const item = elemento('span', undefined, 'cv-contexto-parte'); item.dataset.tipo = p.tipo; item.append(elemento('b', p.valor), elemento('span', ` ${p.resto}`, 'cv-contexto-resto')); return item; }));
  $('contexto-texto').setAttribute('aria-label', b.texto);
  $('contexto-medidor').hidden = b.fracao === null;
  $('contexto-cheio').style.width = `${Math.min(100, Math.round((b.fracao ?? 0) * 100))}%`;
  acomodarContexto();
}
// On the same line as the pills when it fits; when flex wraps, the context goes down whole and aligns left.
function acomodarContexto() {
  const caixa = $('contexto');
  if (caixa.hidden) return;
  caixa.classList.remove('quebrou');
  const primeira = caixa.parentElement.firstElementChild;
  if (caixa.offsetTop > primeira.offsetTop + primeira.offsetHeight / 2) caixa.classList.add('quebrou');
}
// The line changes width with the window, and each pill with the model or project name.
const observarLinha = new ResizeObserver(() => requestAnimationFrame(acomodarContexto));
observarLinha.observe(document.querySelector('.cv-seletores'));
// The conversation project: the "Use a project" item of "+" says which, and its label stays in the field (the × removes).
function pintarProjeto() {
  pintarEstadoClaudeCode();
  const chip = $('chip-projeto'), p = projetoAtual ? projetos[projetoAtual] : null;
  const nome = projetoAtual ? (p ? p.nome : `${projetoAtual} (arquivado)`) : tx('nenhum');
  $('projeto-atual').textContent = nome;
  chip.hidden = !projetoAtual;
  chip.classList.toggle('arquivado', Boolean(projetoAtual) && !p);
  chip.style.removeProperty('--cor');
  if (!projetoAtual) return;
  chip.querySelector('.cv-projeto-icone').innerHTML = p ? miolo(p, null) : '·'; chip.querySelector('.cv-projeto-nome').textContent = nome;
  if (p) chip.style.setProperty('--cor', p.cor);
}
// Top "Projects" button: ties the open conversation to a project (or none). The context comes in from the next message.
function pintarMenuProjetos() {
  const ul = $('lista-projetos');
  ul.replaceChildren();
  for (const [slug, p] of [[null, { nome: tx('Sem projeto'), icone: '–' }], ...Object.entries(projetos)]) {
    const li = elemento('li', undefined, `cv-proj-item${slug === projetoAtual ? ' atual' : ''}`);
    li.setAttribute('role', 'option');
    li.setAttribute('aria-selected', String(slug === projetoAtual));
    const icone = elemento('span', slug ? undefined : p.icone, 'cv-projeto-icone');
    if (slug) icone.innerHTML = miolo(p, null);
    li.append(icone, elemento('span', p.nome, 'cv-projeto-nome'));
    if (p.cor) li.style.setProperty('--cor', p.cor);
    li.addEventListener('click', () => escolherProjeto(slug));
    ul.append(li);
  }
  if (!Object.keys(projetos).length) {
    const vazio = elemento('li', tx('Nenhum projeto ainda.'), 'cv-proj-vazio');
    vazio.setAttribute('role', 'presentation');
    ul.append(vazio);
  }
}
function abrirMenuProjetos() {
  if (ocupada()) return;
  pintarMenuProjetos();
  $('lista-projetos').hidden = false;
  $('escolher-projeto').setAttribute('aria-expanded', 'true');
}
function fecharMenuProjetos() {
  $('lista-projetos').hidden = true;
  $('escolher-projeto').setAttribute('aria-expanded', 'false');
}
function escolherProjeto(slug) {
  fecharMenuProjetos(); menuMais.fechar();
  if (ocupada() || slug === projetoAtual) return;
  projetoAtual = slug;
  pintarProjeto(); persistir({ escolha: true }); $('pedido').focus();
}
let grudado = true;
const pertoDoFim = () => { const c = $('conversa'); return c.scrollHeight - c.scrollTop - c.clientHeight < 80; };
// Whoever follows the end (stuck, no text in the field) stays at the end: content that entered in this frame is not yet caught by the
// ResizeObserver, so measuring the distance now said "far from end", the paint anchored the speech above and the scroll went down;
// the scroll event read that as the person scrolling up and released the end (opening the card with Do running stopped midway).
const segueOFim = () => !faltaPergunta() && ((grudado && !escrevendo()) || pertoDoFim());
// With something written in the focused field, the conversation does not move by itself: new text warns by the button. Empty field is whoever sent
// and waits for the reply: it scrolls until it appears.
const escrevendo = () => { const a = document.activeElement; return Boolean(a === $('pedido') || a?.matches('.cv-perg-livre input')) && a.value.trim() !== ''; };
// Answered a card and the same speech still has an open question: the conversation stays where it is, not even the reply growing below
// pulls it, so the next can be clicked without searching. The last answer, a message from the field, the end button, or scrolling to the
// end past the questions, follow the end again.
let falaComPerguntas = null;
const perguntasQueFaltam = () => (falaComPerguntas?.isConnected ? [...falaComPerguntas.querySelectorAll('.cv-perg:not(.respondida)')] : []);
const faltaPergunta = () => perguntasQueFaltam().length > 0;
function rolar(forcar = false) {
  const c = $('conversa');
  if (forcar) grudado = true;
  if (grudado && !faltaPergunta() && (forcar || !escrevendo())) {
    // Opening a conversation is a jump: animating thousands of pixels shows nothing and lets the end run while the rest draws.
    const longe = c.scrollHeight - c.scrollTop - c.clientHeight > c.clientHeight;
    c.scrollTo({ top: c.scrollHeight, behavior: longe ? 'instant' : movimento() });
  }
  else { $('rolar-fim').hidden = false; $('rolar-fim').classList.add('novo'); }
}
// Content arriving later (markdown, image, proposal card, preview, options) changes height without going through rolar():
// who is at the end stays at the end. Who scrolled up to read stays where they are. The ResizeObserver catches what grows; what enters
// the list is caught by the MutationObserver (the first ResizeObserver notice of a just-moved node does not always come).
let mudouEm = -Infinity; // when something in the conversation last changed size
const crescendo = () => escritas.escrevendo || performance.now() - mudouEm < 400;
function fixarNoFim() {
  const c = $('conversa');
  mudouEm = performance.now();
  if (manterAncora()) return;
  if (faltaPergunta()) { $('rolar-fim').hidden = pertoDoFim(); return; }
  if (!grudado || escrevendo() || c.scrollHeight - c.scrollTop - c.clientHeight < 1) return;
  c.scrollTo({ top: c.scrollHeight, behavior: 'instant' });
}
const fimVivo = new ResizeObserver(fixarNoFim);
// Opening or closing a collapsible of the conversation (the block, a group, "See error", the command, "See more"): what the person touched stays
// where it was and the content opens downward. Without it, who was at the end was pulled back to the end and what opened went up, and to
// close one had to scroll up. The anchor counts for an instant (the time for content to enter and images to measure).
let ancoraDoToque = null;
const RECOLHIVEL = 'summary:not(.ch-anda > summary), .es-andamento-mais, [data-ver-todos], .cv-ver-mais';
function segurarAncora(el) {
  ancoraDoToque = { el, topo: el.getBoundingClientRect().top, ate: performance.now() + 800 };
  grudado = false; // whoever opened something to read is not pulled back to the end by the next step; returning to the end sticks again
}
function manterAncora() {
  const a = ancoraDoToque;
  if (!a) return false;
  if (!a.el.isConnected || performance.now() > a.ate) { ancoraDoToque = null; return false; }
  const d = a.el.getBoundingClientRect().top - a.topo;
  if (Math.abs(d) >= 0.5) $('conversa').scrollTop += d;
  return true;
}
function vigiarRecolhiveis(c) {
  c.addEventListener('click', e => { const alvo = e.target.closest?.(RECOLHIVEL); if (alvo && c.contains(alvo) && !e.target.closest('a, button:not(.es-andamento-mais):not([data-ver-todos]):not(.cv-ver-mais)')) segurarAncora(alvo); }, true);
  c.addEventListener('toggle', () => { if (ancoraDoToque) requestAnimationFrame(manterAncora); }, true);
  // A mouse click does not take focus to the collapsible: with it focused, any key after (the screenshot shortcut, a Shift)
  // lit the keyboard ring around it. By Tab focus arrives as always and the ring appears.
  c.addEventListener('mousedown', e => { if (e.button === 0 && e.target.closest?.('summary') && c.contains(e.target) && !e.target.closest('a, input, textarea')) e.preventDefault(); });
  // Scrolling with the wheel or finger is the person commanding: the anchor releases at once.
  for (const tipo of ['wheel', 'touchstart']) c.addEventListener(tipo, () => { ancoraDoToque = null; }, { passive: true });
}
function vigiarAltura(c) {
  fimVivo.observe(c); // the area also changes: the deliveries frame opens above, the field grows below
  for (const n of c.children) fimVivo.observe(n);
  new MutationObserver(ms => {
    let entrou = false;
    for (const m of ms) {
      for (const n of m.removedNodes) if (n.nodeType === 1 && !n.isConnected) fimVivo.unobserve(n);
      for (const n of m.addedNodes) if (n.nodeType === 1) { fimVivo.observe(n); entrou = true; }
    }
    if (entrou) requestAnimationFrame(fixarNoFim);
  }).observe(c, { childList: true });
}
// Plain text to safe DOM: paragraphs, lists, quotes, code blocks, bold, italic, `code` and link. Never innerHTML.
function inline(pai, texto, aberto = false) { montarPedacos(pai, pedacosInline(texto, { aberto })); }
function montarPedacos(pai, pedacos) {
  for (const p of pedacos) {
    if (p.tipo === 'texto') pai.append(p.texto);
    else if (p.tipo === 'codigo') pai.append(elemento('code', p.texto));
    else if (p.tipo === 'link') { const a = elemento('a', p.texto); a.href = p.endereco; a.target = '_blank'; a.rel = 'noopener noreferrer'; pai.append(a); }
    else { const n = elemento(p.tipo === 'negrito' ? 'strong' : 'em'); montarPedacos(n, p.filhos); pai.append(n); }
  }
}
function tabela(alvo, t) {
  const caixa = elemento('div', undefined, 'cv-tabela'), tab = elemento('table'), cab = elemento('thead'), tr = elemento('tr');
  t.cab.forEach((c, k) => { const th = elemento('th'); inline(th, c); th.className = t.alinhos[k]; th.scope = 'col'; tr.append(th); });
  cab.append(tr); tab.append(cab);
  const corpo = elemento('tbody');
  for (const l of t.corpo) {
    const linha = elemento('tr');
    l.forEach((c, k) => { const td = elemento('td'); inline(td, c); td.className = t.alinhos[k]; linha.append(td); });
    corpo.append(linha);
  }
  tab.append(corpo); caixa.append(tab); alvo.append(caixa);
  // Copy as Markdown or CSV (spec of 19 Dec 2026): the text comes from the read table, not what the screen drew.
  const acoes = elemento('div', undefined, 'cv-tabela-acoes');
  for (const [rotulo, texto, aviso] of [[tx('Copiar como Markdown'), () => tabelaEmMarkdown(t), tx('Tabela copiada como Markdown')], [tx('Copiar como CSV'), () => tabelaEmCsv(t), tx('Tabela copiada como CSV')]]) {
    const b = elemento('button', undefined, 'cv-tabela-copiar'); b.type = 'button';
    b.insertAdjacentHTML('beforeend', ICONE_COPIAR); b.append(elemento('span', tx('Copiar como '), 'cv-so-largo'), rotulo.replace(tx('Copiar como '), ''));
    b.setAttribute('aria-label', rotulo);
    b.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(texto()); mostrarAviso(aviso); } catch { mostrarAviso(tx('Não consegui copiar a tabela.')); }
    });
    acoes.append(b);
  }
  alvo.append(acoes);
  const dica = () => { const m = caixa.scrollWidth - caixa.clientWidth; caixa.classList.toggle('mais-esq', caixa.scrollLeft > 2); caixa.classList.toggle('mais-dir', caixa.scrollLeft < m - 2); };
  caixa.addEventListener('scroll', dica, { passive: true });
  new ResizeObserver(dica).observe(caixa); new ResizeObserver(dica).observe(tab);
}
// "Fonte: Spaces/revy/MEMORY.md · github (...)": the path opens the file (the server checks access); the rest is text.
// A reply's sources become a single line, "N sources", which opens the list (without each one's "Fonte:").
const ICONE_FONTE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h9l4 4v14H6Z"/><path d="M14 3v5h5M9 13h7M9 17h5"/></svg>';
const ICONE_ABRE = '<svg class="cv-fontes-seta" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>';
// Each source with the initial of the site or file in a little square (spec of 19 Dec 2026): nothing is fetched outside the dashboard.
function letraDe(partes) {
  const i = elemento('span', letraDaFonte(partes.slice(1).map(p => p.caminho ?? p.texto).join(' ')), 'cv-fonte-letra');
  i.setAttribute('aria-hidden', 'true');
  return i;
}
function linhaDeFontes(fontes) {
  const d = elemento('details', undefined, 'cv-fontes'), s = elemento('summary'), ul = elemento('ul');
  s.insertAdjacentHTML('beforeend', ICONE_FONTE); // fixed markup, without third-party text
  s.append(elemento('span', fontes.length === 1 ? tx('1 fonte') : tx`${fontes.length} fontes`));
  s.insertAdjacentHTML('beforeend', ICONE_ABRE);
  for (const partes of fontes) {
    const li = elemento('li');
    li.append(letraDe(partes));
    for (const parte of partes.slice(1)) {
      if (!parte.caminho) { li.append(parte.texto); continue; }
      const a = elemento('a', parte.texto);
      a.href = `/api/empresa?caminho=${encodeURIComponent(parte.caminho)}`; a.target = '_blank'; a.rel = 'noopener noreferrer';
      li.append(a);
    }
    ul.append(li);
  }
  d.append(s, ul);
  return d;
}
// A list read by readList, with the ones inside it. The box of a task only shows the state.
function drawList(list, open) {
  const el = elemento(list.ordered ? 'ol' : 'ul');
  for (const item of list.items) {
    const li = elemento('li');
    // The written number counts: a list with a blank line between items (the card spec) does not restart at 1.
    if (item.number !== null) li.value = item.number;
    if (item.checked !== null) {
      const box = elemento('span', undefined, `cv-caixa${item.checked ? ' feita' : ''}`);
      box.setAttribute('role', 'img'); box.setAttribute('aria-label', item.checked ? tx('Feito') : tx('Não feito'));
      if (item.checked) box.insertAdjacentHTML('beforeend', '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="m2.4 6.4 2.4 2.4 4.8-5.2"/></svg>'); // fixed markup, without third-party text
      li.classList.add('cv-tarefa'); if (item.checked) li.classList.add('feita'); li.append(box);
    }
    inline(li, item.text, open); li.append(...item.lists.map((inner) => drawList(inner, open))); el.append(li);
  }
  return el;
}
// A code block, with its language and a Copy button above it. A block still arriving gets the button when it closes. The button reads
// the code from the screen: while a reply is written the nodes stay and only their text grows (writing.mjs).
function codeBlock(code, language, open) {
  const box = elemento('div', undefined, 'cv-codigo'), bar = elemento('div', undefined, 'cv-codigo-topo'), pre = elemento('pre');
  bar.append(elemento('span', language, 'cv-codigo-lingua'));
  if (!open) {
    const b = elemento('button', undefined, 'cv-tabela-copiar cv-codigo-copiar'), label = elemento('span', tx('Copiar'));
    b.type = 'button'; b.setAttribute('aria-label', tx('Copiar código'));
    b.insertAdjacentHTML('beforeend', ICONE_COPIAR); b.append(label); // fixed markup, without third-party text
    let timer;
    b.addEventListener('click', async () => {
      let said = tx('Copiado');
      try { await navigator.clipboard.writeText(b.closest('.cv-codigo').querySelector('code').textContent); } catch { said = tx('Não foi possível copiar'); }
      label.textContent = said; b.setAttribute('aria-label', said);
      clearTimeout(timer); timer = setTimeout(() => { label.textContent = tx('Copiar'); b.setAttribute('aria-label', tx('Copiar código')); }, 1600);
    });
    bar.append(b);
  }
  pre.append(elemento('code', code)); box.append(bar, pre);
  return box;
}
// `aberto`: reply still arriving (an unpaired mark does not appear loose).
function renderTexto(alvo, texto, { aberto = false } = {}) {
  const { corpo, fontes: todas } = separarFontes(texto), fontes = fontesVisiveis(todas, tecnicoLigado());
  // The capture keeps what follows each ```: text, fence, code, fence, text...
  const partes = corpo.split(/```([^\n]*)\n?/), blocos = partes.filter((_, k) => k % 2 === 0);
  blocos.forEach((bloco, k) => {
    if (k % 2) { alvo.append(codeBlock(bloco.replace(/\n$/, ''), codeLanguage(partes[2 * k - 1]), aberto && k === blocos.length - 1)); return; }
    const linhas = bloco.split('\n');
    for (let i = 0; i < linhas.length; i++) {
      const linha = linhas[i];
      const t = lerTabela(linhas, i);
      if (t) { tabela(alvo, t); i = t.proximo - 1; continue; }
      if (RULE.test(linha)) { alvo.append(elemento('hr')); continue; }
      if (/^ {0,3}>/.test(linha)) {
        const dentro = [];
        for (; i < linhas.length && /^ {0,3}>/.test(linhas[i]); i++) dentro.push(linhas[i].replace(/^ {0,3}> ?/, ''));
        i--;
        const citacao = elemento('blockquote'); renderTexto(citacao, dentro.join('\n'), { aberto }); alvo.append(citacao);
        continue;
      }
      const list = readList(linhas, i);
      if (list) { alvo.append(drawList(list, aberto)); i = list.next - 1; continue; }
      if (!linha.trim()) continue;
      const titulo = linha.match(/^(#{1,4})\s+(.*)/);
      const n = elemento(titulo ? (titulo[1].length <= 2 ? 'h3' : 'h4') : 'p'); inline(n, titulo ? titulo[2] : linha, aberto); alvo.append(n);
    }
  });
  if (fontes.length && !aberto) alvo.append(linhaDeFontes(fontes)); // still arriving: sources wait for the end
}
const ICONE_COPIAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg>';
function botaoCopiar(texto) {
  const b = elemento('button', undefined, 'cv-icone');
  b.type = 'button'; b.title = tx('Copiar'); b.setAttribute('aria-label', tx('Copiar resposta'));
  b.insertAdjacentHTML('beforeend', ICONE_COPIAR); // fixed markup, without third-party text
  b.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(texto); b.title = tx('Copiado'); b.setAttribute('aria-label', tx('Copiado')); }
    catch { b.title = tx('Não foi possível copiar'); }
    setTimeout(() => { b.title = tx('Copiar'); b.setAttribute('aria-label', tx('Copiar resposta')); }, 1600);
  });
  return b;
}
const rotaArquivo = nome => `/api/arquivos/${encodeURIComponent(nome)}`;
// Card of the file the agent generated: format badge, name, size, Download and, for PDF and image, a collapsed preview.
function cartao(caminho, rotulo) {
  const nome = nomeNoPainel(caminho), c = elemento('div', undefined, 'cv-arquivo');
  const formato = (nome || caminho).split('.').pop().toLowerCase().slice(0, 4);
  const selo = elemento('span', formato.toUpperCase(), 'cv-selo'); selo.style.setProperty('--formato', 'var(--muted)');
  const dados = elemento('div', undefined, 'cv-arquivo-dados'), nm = elemento('span', rotulo || nome || caminho.split('/').pop(), 'cv-arquivo-nome'), meta = elemento('span', nome ? '' : tx('arquivo indisponível no painel'), 'cv-arquivo-meta');
  dados.append(nm, meta);
  const topo = elemento('div', undefined, 'cv-arquivo-topo'); topo.append(selo, dados); c.append(topo);
  if (!nome) { c.classList.add('indisponivel'); return c; }
  const acoes = elemento('div', undefined, 'cv-arquivo-acoes'), baixar = elemento('a', tx('Baixar'), 'cv-baixar');
  baixar.href = rotaArquivo(nome); baixar.setAttribute('download', nome); acoes.append(baixar); topo.append(acoes);
  fetch(`${rotaArquivo(nome)}?info=1`).then(r => r.ok ? r.json() : Promise.reject()).then(i => {
    meta.textContent = tamanho(i.bytes);
    if (!['pdf', 'png', 'jpg', 'jpeg', 'webp'].includes(i.formato)) return;
    const ver = elemento('button', tx('Prévia'), 'cv-previa-botao'); ver.type = 'button'; ver.setAttribute('aria-expanded', 'false');
    let previa = null;
    ver.addEventListener('click', () => {
      if (!previa) {
        previa = i.formato === 'pdf' ? elemento('iframe', undefined, 'cv-previa') : elemento('img', undefined, 'cv-previa');
        previa.hidden = true; previa.src = `${rotaArquivo(nome)}?ver=1`; previa.title = previa.alt = tx`Prévia de ${nome}`; c.append(previa);
      }
      previa.hidden = !previa.hidden; ver.setAttribute('aria-expanded', String(!previa.hidden)); ver.textContent = previa.hidden ? tx('Prévia') : tx('Fechar');
    });
    acoes.prepend(ver);
  }).catch(() => { meta.textContent = tx('arquivo indisponível no painel'); c.classList.add('indisponivel'); acoes.remove(); });
  return c;
}
// ---- Attachments: screenshots and PDFs in composer and message ----
const extDe = nome => (nome.split('.').pop() || '').toLowerCase();
const nomeAmigavel = nome => nome.replace(/^recebido-\d{4}-\d\d-\d\d-/, '');
function anexosValidos(lista) {
  if (!Array.isArray(lista)) return undefined;
  const ok = lista.filter(a => a && typeof a.nome === 'string' && /^recebido-\d{4}-\d\d-\d\d-[\w-]{1,60}\.[a-z0-9]{2,5}$/i.test(a.nome)).map(a => ({ nome: a.nome, formato: extDe(a.nome), bytes: Number(a.bytes) || 0 }));
  return ok.length ? ok : undefined;
}
function miniatura(a) {
  const b = elemento('button', undefined, 'cv-miniatura'), img = elemento('img');
  b.type = 'button'; b.title = b.ariaLabel = tx`Abrir ${nomeAmigavel(a.nome)}`;
  img.src = `${rotaArquivo(a.nome)}?ver=1`; img.alt = nomeAmigavel(a.nome); img.loading = 'lazy';
  b.append(img); b.addEventListener('click', () => ampliar(img.src, img.alt));
  return b;
}
function ampliar(src, alt) {
  $('lightbox-img').src = src; $('lightbox-img').alt = alt;
  if (!$('lightbox').open) $('lightbox').showModal();
}
function seloDe(formato) {
  const selo = elemento('span', formato.toUpperCase().slice(0, 4), 'cv-selo'); selo.style.setProperty('--formato', 'var(--muted)');
  return selo;
}
function pintarAnexos() {
  const ul = $('anexos'); ul.replaceChildren(); ul.hidden = !pend.length;
  for (const a of pend) {
    const imagem = EXT_IMAGEM.includes(a.formato) && a.estado !== 'erro'; // an image that failed becomes a chip with the reason
    const li = elemento('li', undefined, `cv-anexo ${imagem ? 'cv-anexo-img' : 'cv-anexo-chip'} ${a.estado}`);
    if (imagem) {
      const img = elemento('img'); img.src = a.previa || `${rotaArquivo(a.salvo)}?ver=1`; img.alt = a.nome; li.append(img);
      li.title = a.estado === 'erro' ? `${a.nome}: ${a.erro}` : `${a.nome} · ${tamanho(a.bytes)}`;
    } else {
      const dados = elemento('div', undefined, 'cv-arquivo-dados');
      dados.append(elemento('span', a.nome, 'cv-arquivo-nome'), elemento('span', a.estado === 'erro' ? a.erro : a.estado === 'enviando' ? tx`Enviando ${a.pct}%` : tamanho(a.bytes), 'cv-arquivo-meta'));
      if (a.estado === 'erro') li.title = `${a.nome}: ${a.erro}`;
      if (a.estado === 'erro') li.title = `${a.nome}: ${a.erro}`;
      li.append(seloDe(a.formato), dados);
    }
    if (a.estado === 'enviando') { const barra = elemento('span', undefined, 'cv-anexo-barra'), i = elemento('i'); barra.append(i); barra.style.setProperty('--pct', `${a.pct}%`); li.append(barra); }
    const x = elemento('button', '×', 'cv-anexo-x'); x.type = 'button'; x.ariaLabel = x.title = tx`Remover ${a.nome}`;
    x.addEventListener('click', () => { if (a.previa) URL.revokeObjectURL(a.previa); a.cancelado = true; a.xhr?.abort(); pend = pend.filter(p => p !== a); pintarAnexos(); controles(); });
    li.append(x); ul.append(li);
  }
}
function limparAnexos() { for (const a of pend) { a.cancelado = true; a.xhr?.abort(); if (a.previa) URL.revokeObjectURL(a.previa); } pend = []; pintarAnexos(); }
function subirAnexo(a, arquivo) {
  // The 403 of an old csrf (the dashboard restarted): takes the new one and uploads again, once.
  const subir = (base64, deNovo = false) => new Promise((ok, falha) => {
    const xhr = new XMLHttpRequest(); a.xhr = xhr;
    xhr.open('POST', '/api/arquivos/enviar'); xhr.setRequestHeader('Content-Type', 'application/json'); xhr.setRequestHeader('X-Painel-CSRF', csrf);
    xhr.upload.onprogress = e => { if (e.lengthComputable) { a.pct = Math.round(e.loaded / e.total * 100); pintarAnexos(); } };
    xhr.onerror = () => falha(new Error(tx('Sem conexão com o painel.')));
    xhr.onload = () => {
      let r = {}; try { r = JSON.parse(xhr.responseText); } catch { /* response without JSON */ }
      if (xhr.status === 401) { location.href = '/entrar'; return falha(new Error(tx('Sessão encerrada.'))); }
      if (xhr.status === 403 && r.codigo === 'csrf' && !deNovo && !a.cancelado) return renovarCsrf().then(() => subir(base64, true)).then(ok, falha);
      xhr.status === 200 ? ok(r) : falha(new Error(r.erro || tx('Não foi possível enviar.')));
    };
    xhr.send(JSON.stringify({ nome: a.nome, base64 }));
  });
  return emBase64(arquivo).then(base64 => subir(base64)).then(r => { a.salvo = r.nome; a.bytes = r.bytes; a.estado = 'ok'; a.pct = 100; })
    .catch(e => { if (a.cancelado) return; a.estado = 'erro'; a.erro = e.message; })
    .finally(() => { if (!a.cancelado) { pintarAnexos(); controles(); } });
}
function adicionarArquivos(lista) {
  $('chat-erro').hidden = true;
  const problemas = [];
  for (const arquivo of lista) {
    const formato = extDe(arquivo.name), generico = /^image\.\w+$/i.test(arquivo.name);
    const nome = generico ? `print-${new Date().toTimeString().slice(0, 8).replaceAll(':', '')}.${arquivo.type.split('/')[1] || 'png'}` : arquivo.name;
    if (pend.length >= MAX_ANEXOS) { problemas.push(tx`Máximo de ${MAX_ANEXOS} arquivos por mensagem.`); break; }
    if (!EXT_ANEXO.includes(extDe(nome))) { problemas.push(tx`${arquivo.name}: tipo não aceito (use imagem, PDF, Word, Excel, PowerPoint ou CSV).`); continue; }
    if (arquivo.size > MAX_ANEXO) { problemas.push(tx`${arquivo.name}: maior que 20 MB.`); continue; }
    if (!arquivo.size) { problemas.push(tx`${arquivo.name}: arquivo vazio.`); continue; }
    const f = extDe(nome), a = { id: crypto.randomUUID(), nome, bytes: arquivo.size, formato: f, estado: 'enviando', pct: 0, previa: EXT_IMAGEM.includes(f) ? URL.createObjectURL(arquivo) : '' };
    pend.push(a); subirAnexo(a, arquivo);
  }
  pintarAnexos(); controles();
  if (problemas.length) erroDoChat(problemas.join(' '));
}
function marca() {
  const m = elemento('span', undefined, 'cv-marca');
  m.setAttribute('aria-hidden', 'true');
  // Agent conversation: who speaks is it, with its face.
  if (agenteFixo) { m.classList.add('cv-marca-agente'); m.innerHTML = avatarHtml(agenteFixo, 28, 'deco'); ajustarAvatares(m); return m; }
  // The revyagent diamond, the same as signin.html and conversation.html.
  m.innerHTML = '<svg viewBox="-80 -630 670 670"><path d="M60 -60V-330A190 190 0 0 1 250 -520" fill="none" stroke="currentColor" stroke-width="120" stroke-linecap="round"/><circle cx="440" cy="-520" r="70" fill="currentColor"/></svg>';
  return m;
}
// The speeches taking the place of the answered question echo (acrescentar) were already on screen: drawing them does not scroll the conversation.
let trocandoEco = false;
// Time separator between blocks (spec of 19 Dec 2026): "Fri, 18 Dec · 14:27" at the start and when the day changes, "14:37"
// when 10 min pass. The time is the stored one (`quando`) or, on the speech just entered, now (`data-hora`). One
// pass after each batch of speeches: opening a conversation draws all and separates once.
let separando = false;
function separarDepois() { if (separando) return; separando = true; queueMicrotask(() => { separando = false; pintarSeparadores(); }); }
// Only touches the separator that changed: removing and putting back all would make reading jump when new speech arrives.
function pintarSeparadores() {
  const c = $('conversa'), certos = new Set();
  let antes = null;
  for (const m of c.querySelectorAll(':scope > .cv-msg:not(.digitando)')) {
    const ms = Number(m.dataset.hora ?? m.dataset.quando), rotulo = separadorDeHora(antes, ms), ja = m.previousElementSibling?.classList.contains('cv-quando') ? m.previousElementSibling : null;
    if (rotulo) {
      if (ja && ja.textContent === rotulo) certos.add(ja);
      else { const p = elemento('p', undefined, 'cv-quando'), t = elemento('time', rotulo); t.dateTime = new Date(ms).toISOString(); p.append(t); m.before(p); certos.add(p); }
    }
    if (Number.isFinite(ms) && ms > 0) antes = ms;
  }
  for (const n of c.querySelectorAll(':scope > .cv-quando')) if (!certos.has(n)) n.remove();
  tarefas.encaixar(); // the created task cards, each after its reply
}
function desenhar(role, texto, pendente = false, skill = null, anexos = [], custo = null) {
  const div = montarFala(role, texto, pendente, skill, anexos, custo);
  div.dataset.hora = String(Date.now()); separarDepois();
  $('conversa').insertBefore(div, $('esteira-ponta')); // the tip and queue always stay after the last message
  travarPerguntas();
  if (!trocandoEco) rolar(role === 'user');
  return div;
}
// The ready speech, off screen: desenhar() puts it in the conversation; the answered question echo (ecoDaPergunta) uses it too.
function montarFala(role, texto, pendente = false, skill = null, anexos = [], custo = null) {
  const div = elemento('div', undefined, `cv-msg ${role}${pendente ? ' pending' : ''}`);
  // The speech key (conversation-place.mjs): the reread finds the same speech on screen by role and seen text.
  div._base = baseDaFala(role, texto); div._texto = String(texto ?? '');
  const corpo = elemento('div', undefined, 'cv-corpo');
  if (role === 'user') {
    // An owner speech is only what they wrote: the instruction the dashboard sends along to the agent never appears here.
    texto = semFormatoDoPainel(texto);
    if (skill) corpo.append(elemento('span', `/${skill}`, 'cv-chip'));
    // A card answer: the question small on top, the answer below.
    const citada = lerCitada(texto);
    if (citada) corpo.append(elemento('span', citada.pergunta, 'cv-citada'), citada.resposta);
    else corpo.append(texto);
    if (anexos?.length) {
      const coluna = elemento('div', undefined, 'cv-user-col'), lista = elemento('div', undefined, `cv-anexos${anexos.length === 1 ? ' um' : ''}`);
      for (const a of anexos) lista.append(EXT_IMAGEM.includes(a.formato) ? miniatura(a) : cartao(`/privado/_/arquivos/${a.nome}`, nomeAmigavel(a.nome)));
      coluna.append(lista); if (texto) coluna.append(corpo); div.append(coluna);
    } else div.append(corpo);
  }
  else {
    // Options and routine blocks, on every agent (Revy too): the valid block leaves the text and becomes a card.
    const blocos = lerBlocos(comNotas(texto));
    const { texto: limpo, midias } = extrairMedia(blocos.texto);
    let p = blocos.opcoes.length ? null : lerPergunta(limpo);
    // On the Prospecting agent the proposal is only approved on its card: an "approve" option coming from the speech leaves.
    if (agenteFixo?.tipo === 'prospeccao') {
      blocos.opcoes = blocos.opcoes.map(o => ({ ...o, opcoes: semAprovacaoNoChat(o.opcoes) }));
      // Without the option, the speech numbering no longer matches: the answer goes by the option text.
      if (p && semAprovacaoNoChat(p.opcoes).length !== p.opcoes.length) p = { ...p, opcoes: semAprovacaoNoChat(p.opcoes), direto: true };
    }
    // The first sentence becomes headline (spec of 19 Dec 2026), only on the whole reply: the partial still arriving stays as it came.
    const base = p ? p.antes : limpo, curtinha = base.trim().length <= 160 && !base.trim().includes('\n'); // a short speech gets no headline
    renderTexto(corpo, pendente || curtinha ? base : manchete(base)); for (const m of midias) corpo.append(cartao(m));
    if (p) { corpo.append(cartaoDePergunta(p, p.direto === true)); if (p.depois) { const d = elemento('div'); renderTexto(d, p.depois); corpo.append(...d.childNodes); } }
    for (const o of blocos.opcoes) corpo.append(cartaoDePergunta(o, true));
    // A short speech (the intent, "Read. Running the tests") goes in a smaller bubble.
    if (!p && !blocos.opcoes.length && !blocos.rotinas.length && !midias.length && limpo.trim().length <= 160 && !limpo.trim().includes('\n')) div.classList.add('curta');
    for (const r of blocos.rotinas) corpo.append(cartaoDeRotina(r));
    if (blocos.rotinas.length) agendarRotinas();
    div.append(marca(), corpo, elemento('div', undefined, 'cv-acoes')); div.querySelector('.cv-acoes').append(botaoCopiar(limpo));
    if (custo && Number.isFinite(custo.valor)) div.querySelector('.cv-acoes').append(elemento('span', `${usd(custo.valor)}${custo.modelo ? ` · ${nomeCurtoModelo(custo.modelo)}` : ''}`, 'cv-custo'));
  }
  return div;
}
const baseDaFala = (role, texto) => `${role}:${textoVisto(role === 'user' ? semMarca(semFormatoDoPainel(String(texto ?? ''))) : texto)}`;
// Question with options: each option answers with a click; below, the field to answer with text.
// `direto` (the agent's ```opcoes block): the answer is the option text, without number; `varias` lets mark more than one and send together.
function cartaoDePergunta({ pergunta, opcoes, varias }, direto = false) {
  const card = elemento('section', undefined, 'cv-perg'), p = { pergunta: pergunta || tx('Escolha uma opção'), opcoes, varias: direto && varias === true && opcoes.length > 1 };
  card._p = p; card._chave = JSON.stringify([p, direto]);
  card.setAttribute('aria-label', p.pergunta);
  const lista = elemento('div', undefined, 'cv-perg-opcoes');
  const enviarMarcadas = elemento('button', tx('Enviar'), 'cv-perg-enviar'); enviarMarcadas.type = 'button'; enviarMarcadas.disabled = true;
  const botoes = [], marcadas = () => opcoes.filter((_, k) => botoes[k].getAttribute('aria-pressed') === 'true');
  opcoes.forEach((o, i) => {
    const b = elemento('button', undefined, 'cv-perg-opcao'); b.type = 'button'; botoes.push(b);
    b.append(elemento('span', p.varias ? '' : String(i + 1), 'cv-perg-n'), elemento('span', o, 'cv-perg-txt'));
    if (p.varias) {
      b.setAttribute('aria-pressed', 'false'); b.classList.add('varias');
      b.addEventListener('click', () => { b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true')); enviarMarcadas.disabled = !marcadas().length; });
    } else b.addEventListener('click', () => responder(card, direto ? o : `${i + 1}. ${o}`));
    lista.append(b);
  });
  const livre = elemento('form', undefined, 'cv-perg-livre');
  const campo = elemento('input'); campo.type = 'text'; campo.maxLength = 4000 - citarPergunta(p.pergunta, '').length; campo.placeholder = tx('Outra resposta…'); campo.setAttribute('aria-label', tx('Responder com texto'));
  const ir = elemento('button', '↑', 'cv-perg-ir'); ir.type = 'submit'; ir.setAttribute('aria-label', tx('Enviar resposta')); ir.disabled = true;
  campo.addEventListener('input', () => { ir.disabled = !campo.value.trim(); });
  livre.addEventListener('submit', e => { e.preventDefault(); responder(card, campo.value); });
  livre.append(campo, ir);
  enviarMarcadas.addEventListener('click', () => responder(card, juntarEscolhas(opcoes, marcadas())));
  const dita = elemento('p', undefined, 'cv-perg-dita'); dita.hidden = true;
  card.append(elemento('div', p.pergunta, 'cv-perg-q'));
  if (opcoes.length) card.append(lista);
  if (p.varias) card.append(enviarMarcadas);
  card.append(dita, livre);
  return card;
}
// What each question on screen already got as answer comes from the messages (estadoDasPerguntas), including those still waiting in the queue and
// those on their way to the turn: removed from the queue, or refused, the message vanishes from here and the card opens again.
const respostasACaminho = new Set(); // { id: conversation, text }, from the click until the server says where the answer stayed
function lerPerguntasDaTela() {
  const falas = [], cards = [];
  for (const el of $('conversa').querySelectorAll(':scope > .cv-msg')) {
    const dono = el.classList.contains('user'), dela = dono ? [] : [...el.querySelectorAll('.cv-perg')];
    cards.push(...dela);
    falas.push({ role: dono ? 'user' : 'assistant', texto: dono ? semFormatoDoPainel(el._texto) : el._texto, perguntas: dela.map(c => c._p), vale: !el.matches('.nao-lida, .tirada, .cv-da-rotina') });
  }
  for (const x of [...filas.itens(conversa), ...[...respostasACaminho].filter(x => x.id === conversa)]) falas.push({ role: 'user', texto: x.texto });
  const ler = (mais = []) => estadoDasPerguntas([...falas, ...mais], { nota: notaDeTirada, qualquer: Boolean(cardAtual) });
  return { cards, estados: ler(), com: texto => ler([{ role: 'user', texto }]) };
}
let abrindoConversa = false; // speeches enter one by one: the questions are read once, at the end
function travarPerguntas() {
  if (abrindoConversa || !$('conversa').querySelector('.cv-perg')) return;
  const { cards, estados } = lerPerguntasDaTela();
  cards.forEach((c, i) => pintarCartaoDePergunta(c, estados[i]));
}
// The answered one shows the choice and locks; one left behind (there are newer questions) stays clickable, without calling attention.
function pintarCartaoDePergunta(card, { respondida, resposta, escolhidas, repetida, antiga }) {
  const fechada = respondida || repetida || somenteLeitura || agenteApagado, estado = JSON.stringify([fechada, antiga, escolhidas, resposta]);
  if (card._estado === estado) return;
  card._estado = estado;
  // Focus stays on the card (the screen reader says question and answer, and Tab goes to the next), never on the page body.
  if (fechada && card !== document.activeElement && card.contains(document.activeElement)) { card.tabIndex = -1; card.focus({ preventScroll: true }); }
  card.classList.toggle('respondida', fechada); card.classList.toggle('antiga', antiga && !fechada);
  card.querySelectorAll('.cv-perg-opcao').forEach((b, k) => {
    const escolhida = escolhidas.includes(k);
    b.disabled = fechada; b.classList.toggle('escolhida', escolhida);
    if (escolhida) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
    if (card._p.varias && respondida) b.setAttribute('aria-pressed', String(escolhida));
  });
  for (const n of card.querySelectorAll('.cv-perg-livre, .cv-perg-enviar')) n.hidden = fechada;
  const dita = card.querySelector('.cv-perg-dita'), escrita = escolhidas.length ? '' : resposta;
  dita.textContent = escrita; dita.hidden = !escrita;
  const com = escrita || escolhidas.map(k => card._p.opcoes[k]).join(', ');
  card.setAttribute('aria-label', com ? tx`${card._p.pergunta} Respondida: ${com}` : card._p.pergunta);
}
// The answer given by the card is a message like the field one, without passing through it: the draft and attachments stay where they are. With the
// agent working it goes to the turn (or the queue, when it does not listen midway). Never passes through the typed "yes", which approves a request.
function responder(card, resposta) {
  resposta = resposta.trim();
  if (!resposta || card.classList.contains('respondida') || voz?.ocupada?.()) return;
  const id = conversa;
  if (cardAtual) { if (!ocupada()) enviarAoCard(resposta, false, null, true); return; } // task conversation: as always
  if (aberturaFalhou) return erroDoChat(tx('A conversa não abriu direito, então a resposta não foi enviada. Recarregue a página e responda de novo.'));
  const incerto = cardIncerto();
  if (incerto || !agente?.disponivel) return erroDoChat(incerto || tx('Agente indisponível'));
  // The only open question, in the last speech, with the conversation idle: only the answer goes. Otherwise (another open, the conversation moved,
  // the agent working, a free text nobody would know which question it is for), it carries the question.
  const { cards, estados, com } = lerPerguntasDaTela(), k = cards.indexOf(card), abertas = estados.filter(e => !e.respondida && !e.repetida).length;
  const sozinha = abertas === 1 && !ocupada() && !filas.itens(id).length && com(resposta)[k].escolhidas.length > 0;
  const item = { texto: sozinha ? resposta : citarPergunta(card._p.pergunta, resposta), skill: null, anexos: [] };
  falaComPerguntas = card.closest('.cv-msg');
  if (!ocupada()) return enviar(null, { ...item, doCartao: true });
  somDeEnvio();
  if (ouveNoMeio(id)) return enviarNoMeio(id, { ...item, doCartao: true });
  soltarFila(id); filas.por(id, item);
  pintarFila(); controles(); rolar(true);
}
function digitando(naTela = true) {
  const div = elemento('div', undefined, 'cv-msg assistant digitando');
  div.dataset.desde = String(Date.now()); // turn start: the card counts time from here
  const corpo = elemento('div', undefined, 'cv-corpo');
  const bolhas = elemento('span', undefined, 'typing-dots');
  for (let i = 0; i < 3; i++) { const b = document.createElement('span'); b.setAttribute('aria-hidden', 'true'); bolhas.append(b); }
  bolhas.append(elemento('span', tx('O agente está digitando…'), 'visually-hidden'));
  const vivo = elemento('div', undefined, 'cv-vivo'); vivo.setAttribute('aria-live', 'polite');
  // The text Claude Code is still writing stays outside aria-live: the screen reader does not reread each piece.
  corpo.append(vivo, elemento('div', undefined, 'cv-parcial'), bolhas);
  div.append(marca(), corpo);
  if (naTela) { $('conversa').append(div); rolar(); }
  return div;
}

// Agent routine proposal (```rotina block): the server already queued it (the bell shows the same); here it becomes a card
// with Create and Discard, which use the bell routes. State comes from the server (pending, created or not created), so it holds
// on reload and when decided in the bell. Agent text goes in only by textContent.
const normaliza = t => String(t ?? '').trim().replace(/\s+/g, ' ');
function cartaoDeRotina(r) {
  const card = elemento('section', undefined, 'cv-rotina');
  card.dataset.estado = 'carregando'; card.setAttribute('aria-label', tx('Proposta de rotina')); card._r = r;
  return card;
}
function pintarRotina(card, estado, dados = {}) {
  const r = card._r, nome = dados.nome || r.nome || tx('Nova rotina');
  card.dataset.estado = estado; card.replaceChildren();
  if (estado === 'criada' || estado === 'nao-criada') {
    card.classList.add('encerrada');
    card.append(elemento('p', estado === 'criada' ? tx`Rotina criada · ${nome}` : tx('Rotina não criada'), estado === 'criada' ? 'cv-rotina-feita' : 'cv-rotina-nota'));
    return;
  }
  card.classList.remove('encerrada');
  if (estado === 'pendente') card.dataset.id = dados.id;
  const linhas = elemento('dl', undefined, 'cv-rotina-linhas');
  if (Array.isArray(dados.evento)) for (const [rotulo, texto] of dados.evento) linhas.append(elemento('dt', rotulo), elemento('dd', texto));
  else linhas.append(elemento('dt', tx('Quando')), elemento('dd', dados.quandoTexto || r.horario));
  linhas.append(elemento('dt', tx('O que roda')), elemento('dd', r.pedido));
  card.append(elemento('div', nome, 'cv-rotina-nome'), linhas);
  if (estado === 'pendente') card.append(elemento('p', tx('Sugestão do agente. Confira antes de criar.'), 'cv-rotina-dica'));
  if (estado === 'pendente') {
    const pe = elemento('div', undefined, 'cv-rotina-pe');
    const criar = elemento('button', tx('Criar'), 'cv-rotina-sim'), descartar = elemento('button', tx('Descartar'), 'cv-rotina-nao');
    for (const b of [criar, descartar]) b.type = 'button';
    const aviso = elemento('p', undefined, 'cv-rotina-aviso'); aviso.setAttribute('role', 'status');
    criar.addEventListener('click', () => decidirRotina(card, 'criar'));
    descartar.addEventListener('click', () => decidirRotina(card, 'descartar'));
    pe.append(criar, descartar); card.append(pe, aviso);
  } else if (estado === 'erro') card.append(elemento('p', tx('Não consegui conferir esta proposta agora.'), 'cv-rotina-aviso'));
  else if (estado === 'desconhecida') card.append(elemento('p', tx('Esta proposta não está mais na fila.'), 'cv-rotina-aviso'));
}
async function decidirRotina(card, acao) {
  const botoes = [...card.querySelectorAll('button')], aviso = card.querySelector('.cv-rotina-aviso');
  // The clicked button shows the ring and what is happening until the server answers; on error returns to its label.
  const clicado = card.querySelector(acao === 'criar' ? '.cv-rotina-sim' : '.cv-rotina-nao'), rotulo = clicado.textContent;
  botoes.forEach(b => { b.disabled = true; }); aviso.textContent = '';
  clicado.setAttribute('aria-busy', 'true'); clicado.innerHTML = anelHtml(16); clicado.append(acao === 'criar' ? tx('Criando…') : tx('Descartando…'));
  try {
    await pedir(`/api/fila/${acao === 'criar' ? 'aprovar' : 'recusar'}`, { id: card.dataset.id });
    pintarRotina(card, acao === 'criar' ? 'criada' : 'nao-criada', { nome: card._nome });
  } catch (e) { aviso.textContent = e.message; clicado.removeAttribute('aria-busy'); clicado.textContent = rotulo; botoes.forEach(b => { b.disabled = false; }); agendarRotinas(); }
}
// Skill proposed in the conversation (guardarSkill module): the server already queued it (the bell shows the same); here it becomes a card
// after the agent speech that brought it, with Approve and Adjust. Name, when and content go in only by textContent. The module
// off (field of /api/agente) asks nothing and the screen stays as before.
let skillsLigado = false, skillsAgendadas = false;
const ENCERRADA_SKILL = { recusada: tx('Não guardada'), expirada: tx('Venceu sem resposta'), substituida: tx('Trocada por uma versão nova') };
function cartaoDeSkill(s) {
  const card = elemento('section', undefined, 'cv-skill'); card.dataset.id = s.id; card.dataset.estado = s.estado; card.setAttribute('aria-label', tx('Proposta de skill'));
  if (s.estado === 'aprovada') { card.classList.add('encerrada'); card.append(elemento('p', tx('Skill guardada · vale para todos os agentes'), 'cv-skill-feita')); return card; }
  if (ENCERRADA_SKILL[s.estado]) { card.classList.add('encerrada'); card.append(elemento('p', `${ENCERRADA_SKILL[s.estado]} · ${s.nome}`, 'cv-skill-nota')); return card; }
  const quando = elemento('p', undefined, 'cv-skill-linha');
  quando.append(elemento('span', tx('Quando usar'), 'cv-skill-rotulo'), elemento('span', s.quando, 'cv-skill-quando'));
  const pre = elemento('pre', undefined, 'cv-skill-md'); pre.textContent = s.conteudo; pre.tabIndex = 0;
  card.append(elemento('div', tx('Proposta de skill'), 'cv-skill-topo'), elemento('div', s.nome, 'cv-skill-nome'), quando, pre);
  if (s.estado !== 'pendente') return card;
  if (!s.podeAprovar) { card.append(elemento('p', tx('Enviada ao dono para aprovar.'), 'cv-skill-dica')); return card; }
  const pe = elemento('div', undefined, 'cv-skill-pe'), aprovar = elemento('button', tx('Aprovar'), 'cv-skill-sim'), ajustar = elemento('button', tx('Ajustar'), 'cv-skill-nao'), recusar = elemento('button', tx('Não guardar'), 'cv-skill-nao');
  for (const b of [aprovar, ajustar, recusar]) b.type = 'button';
  const aviso = elemento('p', undefined, 'cv-skill-aviso'); aviso.setAttribute('role', 'status');
  aprovar.addEventListener('click', () => aprovarSkill(card, s));
  ajustar.addEventListener('click', () => { $('pedido').value = tx`Ajuste na skill ${s.nome}: `; controles(); $('pedido').focus(); $('pedido').setSelectionRange($('pedido').value.length, $('pedido').value.length); });
  recusar.addEventListener('click', () => recusarSkill(card, s));
  pe.append(aprovar, ajustar, recusar); card.append(pe, aviso);
  return card;
}
async function aprovarSkill(card, s) {
  const botoes = [...card.querySelectorAll('button')], aviso = card.querySelector('.cv-skill-aviso');
  botoes.forEach(b => { b.disabled = true; }); aviso.textContent = '';
  try { await pedir('/api/fila/aprovar', { id: s.id }); card.replaceWith(cartaoDeSkill({ ...s, estado: 'aprovada' })); }
  catch (e) { aviso.textContent = e.message; botoes.forEach(b => { b.disabled = false; }); }
}
// The fixed reason is what the server and the recusou_skill tool recognize as the "no" given in conversation: notes one line only.
async function recusarSkill(card, s) {
  const botoes = [...card.querySelectorAll('button')], aviso = card.querySelector('.cv-skill-aviso');
  botoes.forEach(b => { b.disabled = true; }); aviso.textContent = '';
  try { await pedir('/api/fila/recusar', { id: s.id, motivo: tx('recusada na conversa') }); card.replaceWith(cartaoDeSkill({ ...s, estado: 'recusada' })); }
  catch (e) { aviso.textContent = e.message; botoes.forEach(b => { b.disabled = false; }); }
}
function agendarSkills() { if (!skillsLigado || skillsAgendadas) return; skillsAgendadas = true; setTimeout(hidratarSkills, 0); }
let skillsChave = '';
async function hidratarSkills() {
  skillsAgendadas = false;
  const id = conversa;
  if (!skillsLigado || !id || somenteLeitura) return;
  let r;
  try { r = await pedir(`/api/fila/skills?conversa=${encodeURIComponent(id)}`); } catch (e) { if (e.status === 404) skillsLigado = false; return; }
  if (id !== conversa || !Array.isArray(r?.skills)) return;
  const lista = r.skills.filter(s => s && typeof s.id === 'string' && typeof s.nome === 'string' && typeof s.conteudo === 'string');
  // Deciding now: does not repaint over.
  if ($('conversa').querySelector('.cv-skill button:disabled')) return;
  // Same set of id:state and cards still on screen: does not recreate (would lose focus and text scroll).
  const chave = lista.map(s => `${s.id}:${s.estado}`).join('|');
  if (chave === skillsChave && $('conversa').querySelectorAll('.cv-skill').length === lista.length) return;
  skillsChave = chave;
  const divs = [...$('conversa').querySelectorAll('.cv-msg')];
  $('conversa').querySelectorAll('.cv-skill').forEach(n => n.remove());
  const ultimo = new Map();
  for (const s of lista) {
    const card = cartaoDeSkill({ ...s, quando: String(s.quando ?? '') }), i = ancoraDaAprovacao(atuais, s.criado);
    if (i < 0 || !divs[i] || !atuais.some(m => Number.isFinite(m.quando))) $('conversa').insertBefore(card, $('esteira-ponta'));
    else (ultimo.get(i) ?? divs[i]).after(card);
    if (i >= 0) ultimo.set(i, card);
  }
  if (lista.length) rolar();
}
addEventListener('focus', agendarSkills);

let rotinasAgendadas = false;
function agendarRotinas() { if (rotinasAgendadas) return; rotinasAgendadas = true; setTimeout(hidratarRotinas, 0); }
async function hidratarRotinas() {
  rotinasAgendadas = false;
  const cards = [...$('conversa').querySelectorAll('.cv-rotina')].filter(c => ['carregando', 'pendente', 'erro'].includes(c.dataset.estado));
  if (!cards.length) return;
  let l;
  try { l = await pedir(`/api/agentes/rotinas?id=${encodeURIComponent(agenteId ?? 'revy')}`); } catch { for (const c of cards) if (c.dataset.estado === 'carregando') pintarRotina(c, 'erro'); return; }
  const acha = (lista, r) => lista.find(x => normaliza(x.pedido) === normaliza(r.pedido) && normaliza(x.horario) === normaliza(r.horario));
  for (const c of cards) {
    if (c.querySelector('button:disabled')) continue; // deciding now
    const pend = acha(l.pendentes ?? [], c._r), feita = pend ? null : acha(l.criadas ?? [], c._r);
    c._nome = (pend ?? feita)?.nome ?? undefined;
    if (pend) { if (c.dataset.estado !== 'pendente' || c.dataset.id !== pend.id) pintarRotina(c, 'pendente', pend); }
    else if (feita) pintarRotina(c, 'criada', feita);
    else pintarRotina(c, 'desconhecida');
  }
  rolar(); // the card grew: who is at the end stays at the end
}
// Returned to the tab: the decision may have been made in the bell.
addEventListener('focus', () => { if ($('conversa').querySelector('.cv-rotina[data-estado="pendente"], .cv-rotina[data-estado="erro"]')) agendarRotinas(); });

// Agent created now: on first opening, without messages, it speaks first. The request is hidden (the server builds it and
// marks "already introduced" before running); by the same path and model as a normal message, without owner message on screen.
// Without a model that runs (the top notice already says), it waits for the next opening.
let semModelo = false;
const podeApresentar = () => Boolean(agenteFixo?.faltaSeApresentar && !agenteApagado && agente?.disponivel && !semModelo && !somenteLeitura && !cardAtual && !esteiraDoAgente() && !criando && atuais.length === 0 && conversa && !ocupada());
async function apresentar() {
  if (!podeApresentar()) return;
  const id = conversa, abortar = new AbortController();
  agenteFixo.faltaSeApresentar = false;
  const pendente = digitando(), passos = acompanhar(pendente, id);
  emCurso.set(id, { abortar, pendente, passos, claudeCode: ehClaudeCode(modeloAtual) }); controles(); renderHist();
  try {
    const corpo = ehClaudeCode(modeloAtual)
      ? { ...corpoDoClaudeCode({ texto: undefined, conversa: id, esforco: esforcoAtual, conta: contasLigadas() ? contaPara(null).conta : undefined, anexos: [], modelo: modeloAtual, agente: agenteId }), apresentacao: true }
      : { conversa: id, ...daConversa(), navegador, ...(modeloAtual && { modelo: modeloAtual, esforco: esforcoAtual }), apresentacao: true };
    const r = await pedir(rotaDaMensagem(modeloAtual), corpo, abortar.signal);
    await concluir(id, r, { passos, pendente, guardados: [] });
    // The first speech is read from the start, not the end (the question with options comes right after).
    if (conversa === id) { grudado = false; $('conversa').scrollTo({ top: 0 }); }
  } catch (e) {
    passos.parar(); pendente.remove(); emCurso.delete(id);
    // 409: another tab already did the introduction; other failures return the mark on the server, and the next opening tries again.
    if (e.status !== 409 && e.name !== 'AbortError' && conversa === id) erroDoChat(e.message);
  } finally { renderHist(); controles(); inicio(); }
}
// Turn steps and thought (ops/agent/steps.mjs): live on the pending message, collapsed on the final.
function passosValidos(m) {
  // The "the dashboard restarted" line (resume-chat.mjs) goes along, so the stored and reloaded conversation still show it.
  const reinicio = p => (p?.reinicio === 'seguiu' || p?.reinicio === 'retomou' ? p.reinicio : null);
  const passos = Array.isArray(m.passos) ? m.passos.filter(p => p && (typeof p.rotulo === 'string' || reinicio(p) || (typeof p.texto === 'string' && p.texto))).slice(0, 200).map(p => typeof p.texto === 'string' && p.texto ? { texto: p.texto.slice(0, 8000), ok: true } : reinicio(p) ? { reinicio: reinicio(p), ok: true } : passoParaGravar(p, m.t0)) : []; // the output stays only on screen, does not go to the database; only another agent's reply is stored
  const pensamento = typeof m.pensamento === 'string' ? m.pensamento.slice(0, 8000) : '';
  const aprovacoes = Array.isArray(m.aprovacoes) ? m.aprovacoes.map(aprovacaoValida).filter(Boolean).slice(-10) : [];
  const prints = Array.isArray(m.prints) ? m.prints.filter(n => typeof n === 'string' && PRINT.test(n)).slice(-MAX_PRINTS) : [];
  // Turn duration and whether it was stopped, for the card. History from before 2 Dec only has the Stop text.
  const duracaoDoTurno = Number.isFinite(m.duracao) && m.duracao >= 0 ? Math.round(m.duracao) : null;
  const parado = paradoDe(m);
  // Trace: the model calls and engine summary (trace.mjs); each step's `ini` goes on the step itself.
  const trace = traceValido(m.trace);
  return { ...(passos.length && { passos }), ...(trace && { trace }), ...(pensamento && { pensamento }), ...(aprovacoes.length && { aprovacoes }), ...(prints.length && { prints }), ...(duracaoDoTurno != null && { duracao: duracaoDoTurno }), ...(parado && { parado: true }) };
}
// Approval card (ops/approval/approval.mjs), below the agent speech. Pending pulses and counts time;
// Accept/Refuse decide on the dashboard and send the visible message for the agent to resume.
function cartaoDeAprovacao(a) {
  const card = elemento('section', undefined, 'cv-aprov');
  card.dataset.id = a.id; card.setAttribute('aria-label', tx`Pedido de aprovação: ${txDado(a.titulo)}`);
  const topo = elemento('div', undefined, 'cv-aprov-topo'); topo.append(elemento('span', undefined, 'cv-aprov-pulso'), elemento('span', undefined, 'cv-aprov-selo'));
  const linhas = elemento('dl', undefined, 'cv-aprov-linhas');
  for (const [r, v] of [...a.detalhes, ...(a.onde ? [[tx('Onde'), txDado(a.onde)]] : [])]) linhas.append(elemento('dt', txDado(r), eAlerta(a, r) ? 'cv-aprov-alerta' : undefined), elemento('dd', r === 'Quem pode ver' ? txDado(v) : txData(v), eAlerta(a, r) ? 'cv-aprov-alerta' : undefined));
  const pe = elemento('div', undefined, 'cv-aprov-pe');
  const { sim, nao } = rotulosDoPedido(a), aceitar = elemento('button', sim, 'cv-aprov-sim'), recusar = elemento('button', nao, 'cv-aprov-nao');
  aceitar.type = recusar.type = 'button';
  aceitar.addEventListener('click', () => decidirAprovacao(a.id, 'aceitar'));
  recusar.addEventListener('click', () => decidirAprovacao(a.id, 'recusar'));
  pe.append(aceitar, recusar);
  if (a.sempre) { const sempre = elemento('button', tx('Sempre deixar'), 'cv-aprov-sempre'); sempre.type = 'button'; sempre.title = tx('Aceita e não pergunta mais por esta ação, nesta conta, com este agente.'); sempre.addEventListener('click', () => decidirAprovacao(a.id, 'aceitar', true)); pe.append(sempre); }
  const pr = a.caminho === 'engine' ? linkDaPR(a.pr?.slug, a.pr?.numero) : null;
  if (a.caminho === 'engine') card.classList.add('cv-aprov-motor');
  if (pr) { const link = elemento('a', tx('Abrir no GitHub'), 'cv-aprov-github'); link.href = pr; link.target = '_blank'; link.rel = 'noopener noreferrer'; pe.append(link); }
  pe.append(elemento('span', undefined, 'cv-aprov-tempo'));
  card.append(topo, elemento('div', txDado(a.titulo), 'cv-aprov-acao'));
  if (linhas.children.length) card.append(linhas);
  card.append(pe);
  if (a.caminho === 'telegram' || a.caminho === 'whatsapp' || a.caminho === 'delegado' || a.caminho === 'claude-code') { card.classList.add('cv-aprov-zap'); const aviso = elemento('p', undefined, 'cv-aprov-aviso'); aviso.setAttribute('role', 'status'); card.append(aviso); }
  pintarAprovacao(card, a);
  return card;
}
function pintarAprovacao(card, a) {
  const s = situacaoDaAprovacao(a, Date.now());
  card.classList.toggle('pendente', s.pendente);
  card.classList.toggle('recusado', a.estado === 'recusado');
  card.querySelector('.cv-aprov-selo').textContent = s.pendente ? tx('Precisa da sua aprovação') : tx('Pedido de aprovação');
  card.querySelector('.cv-aprov-tempo').textContent = s.texto;
  for (const b of card.querySelectorAll('button')) b.hidden = !s.pendente;
  card.classList.toggle('esperando', s.pendente);
  repintarCartoes(); // the status card amber follows the approval: decided or expired, back to Done
}
function anexarAprovacoes(div, aprovacoes) {
  if (!aprovacoes?.length) return;
  let antes = div;
  for (const a of aprovacoes) {
    // The same request on more than one speech (the agent tried again) or already on screen (live, read from the server): a single card, that of the newest speech.
    $('conversa').querySelector(`.cv-aprov[data-id="${a.id}"]`)?.remove();
    // Decided on the live card before the reply arrived: the speech keeps the decision, not the step's pending.
    const vivo = aprovVivo.find(x => x.id === a.id);
    if (vivo && vivo.estado !== 'pendente') Object.assign(a, { estado: vivo.estado, decidido: vivo.decidido });
    const card = cartaoDeAprovacao(a); antes.after(card); antes = card;
  }
  vigiarAprovacoes();
}
// Where the request is in this conversation's history: the agent message that brought it (the newest, which is the card's).
function aprovacaoEm(id) {
  for (let k = atuais.length - 1; k >= 0; k--) { const a = atuais[k].aprovacoes?.find(x => x.id === id); if (a) return a; }
  return aprovZap.find(x => x.id === id) ?? aprovVivo.find(x => x.id === id) ?? null;
}
// The turn requests with the state the screen already knows (decided on card, read from server): engine events only say pending.
const aprovacoesFrescas = lista => (Array.isArray(lista) ? lista : []).map(a => aprovacaoEm(a.id) ?? a);
const copiasDaAprovacao = id => [...atuais.flatMap(m => m.aprovacoes?.filter(x => x.id === id) ?? []), ...aprovZap.filter(x => x.id === id), ...aprovVivo.filter(x => x.id === id)];
// Conversation requests read from the server (GET /api/aprovacoes?conversa=). On WhatsApp all cards come from here. On the dashboard the card
// comes with the turn reply; from here only the pending one no speech brings (the request step was lost, as until 20 Dec).
// Each goes right after the agent speech following the request (rule in ancoraDaAprovacao); without time, at the end.
// Returns the read list (null without server response): the outside Accept and the typed "yes" decide from it.
let aprovacoesLidas = null;
function lerAprovacoesDaConversa(id, divs = null) {
  const promessa = carregarAprovacoes(id, divs);
  aprovacoesLidas = { id, promessa };
  return promessa;
}
async function carregarAprovacoes(id, divs) {
  let r;
  try { r = await pedir(`/api/aprovacoes?conversa=${id}`); } catch { return null; }
  if (id !== conversa) return null;
  const lidas = r.aprovacoes.map(aprovacaoValida).filter(Boolean).sort((x, y) => (x.criado ?? 0) - (y.criado ?? 0));
  const novas = lidas.filter(a => !aprovacaoEm(a.id) && !$('conversa').querySelector(`.cv-aprov[data-id="${a.id}"]`) && (somenteLeitura || situacaoDaAprovacao(a, Date.now()).pendente));
  aprovZap.push(...novas);
  const ultimo = new Map(), sem = !atuais.some(m => Number.isFinite(m.quando)), ponta = $('esteira-ponta');
  const noFim = card => $('conversa').insertBefore(card, ponta?.parentNode === $('conversa') ? ponta : null);
  for (const a of novas) {
    const i = ancoraDaAprovacao(atuais, a.criado), card = cartaoDeAprovacao(a);
    if (sem || !Number.isFinite(a.criado) || (i >= 0 && !divs?.[i]?.isConnected)) noFim(card);
    else if (i < 0) divs?.[0]?.isConnected ? divs[0].before(card) : noFim(card);
    else (ultimo.get(i) ?? divs[i]).after(card);
    if (i >= 0) ultimo.set(i, card);
  }
  if (novas.length) vigiarAprovacoes();
  return lidas;
}
function atualizarAprovacao(nova) {
  const valida = aprovacaoValida(nova), copias = valida ? copiasDaAprovacao(valida.id) : [];
  if (!copias.length) return;
  for (const a of copias) Object.assign(a, valida);
  if (copias.some(a => !aprovZap.includes(a) && !aprovVivo.includes(a))) persistir();
  const card = $('conversa').querySelector(`.cv-aprov[data-id="${valida.id}"]`);
  if (card) pintarAprovacao(card, copias[0]);
}
// Accept/Refuse from bell or Team (?abrir=&aprov=&decisao=): decides via the conversation card. Without the card on screen, reads its
// requests, draws what is missing and decides. If not even so, says why: the click is never lost silently.
const MOTIVO_DO_PEDIDO = { aceito: tx('Esse pedido já foi aceito.'), usado: tx('Esse pedido já foi aceito.'), recusado: tx('Esse pedido já foi recusado.') };
async function decidirDeFora(abrirId, id, decisao) {
  if (conversa !== abrirId) return erroDoChat(tx('Não achei a conversa desse pedido.'));
  const pendente = () => $('conversa').querySelector(`.cv-aprov.pendente[data-id="${CSS.escape(id)}"]`);
  let lidas = null;
  if (!pendente()) lidas = await (aprovacoesLidas?.id === conversa ? aprovacoesLidas.promessa : lerAprovacoesDaConversa(conversa));
  if (conversa !== abrirId) return;
  if (pendente()) return decidirAprovacao(id, decisao);
  const a = aprovacaoEm(id) ?? lidas?.find(x => x.id === id);
  if (a) return erroDoChat(MOTIVO_DO_PEDIDO[a.estado] ?? tx('Esse pedido expirou.'));
  erroDoChat(lidas ? tx('Não achei o pedido nesta conversa.') : tx('Não consegui ler o pedido agora. Tente de novo.'));
}
// Typed "yes" (chat-approval.mjs, the Telegram list) with a request waiting in this conversation: approves via the card, like
// Accept. With more than one, approves none and asks for the card. Without request, returns false and the "yes" goes to the agent.
async function aprovarPeloSim() {
  const id = conversa, lidas = await lerAprovacoesDaConversa(id);
  if (conversa !== id) return true;
  // Without server response, the pending cards on screen count.
  const pendentes = lidas ? lidas.filter(a => situacaoDaAprovacao(a, Date.now()).pendente) : [...$('conversa').querySelectorAll('.cv-aprov.pendente')].map(c => ({ id: c.dataset.id, ...(c.classList.contains('cv-aprov-motor') && { caminho: 'engine' }) }));
  const alvo = alvoDoSim(pendentes);
  if (alvo.tipo === 'nenhum') return false;
  if (alvo.tipo === 'varios') { erroDoChat(alvo.aviso); return true; }
  $('pedido').value = ''; controles();
  await decidirAprovacao(alvo.id, 'aceitar');
  return true;
}
async function decidirAprovacao(id, decisao, sempre = false) {
  const a = aprovacaoEm(id), card = $('conversa').querySelector(`.cv-aprov[data-id="${id}"]`);
  if (!a || !card) { erroDoChat(tx('Não achei o pedido nesta conversa.')); return; }
  for (const b of card.querySelectorAll('button')) b.disabled = true;
  try {
    const r = await pedir('/api/aprovacoes/decidir', { id, decisao, ...(sempre && { sempre: true }) });
    atualizarAprovacao(r.aprovacao);
    if (r.avisoSempre) erroDoChat(tx('Aceitei esta vez, mas não consegui guardar o "Sempre deixar".'));
    // The engine already did it (or didn't, and said why): no agent is waiting for a message.
    if (a.caminho === 'engine') return;
    // Telegram request: the server wakes the agent there; no message is sent here.
    if (a.caminho === 'telegram' || a.caminho === 'whatsapp' || a.caminho === 'delegado' || a.caminho === 'claude-code' || somenteLeitura) { const aviso = card.querySelector('.cv-aprov-aviso'); if (aviso) aviso.textContent = decisao === 'aceitar' ? (a.caminho === 'delegado' ? tx('Aprovado.') : a.caminho === 'claude-code' ? tx('O Claude Code continua.') : tx`O agente continua pelo ${a.caminho === 'whatsapp' ? 'WhatsApp' : tx('Telegram')}.`) : tx('Recusado.'); return; }
    // The visible message is what makes the agent resume: it redoes the call or asks what to change.
    $('pedido').value = decisao === 'aceitar' ? `Aprovado: ${a.titulo}. Pode fazer.` : `Recusei: ${a.titulo}.`;
    controles();
    // Turn still running (Accept on the live card): the send queues and goes when it ends, instead of staying in the field.
    $('chat-form').requestSubmit();
  } catch (e) {
    erroDoChat(e.message);
    // 409 brings the real state (expired, already answered): the card shows it.
    try { const r = await pedir(`/api/aprovacoes?conversa=${conversa}`); for (const x of r.aprovacoes) atualizarAprovacao(x); } catch { /* stays as is */ }
  } finally { for (const b of card.querySelectorAll('button')) b.disabled = false; pintarAprovacao(card, a); }
}
// A single clock for all cards: the count every 1 s and the server state every 15 s,
// while there is a pending one on screen (the "yes" may have come from Telegram).
let relogioAprov = null, ultimaSincronia = 0;
function vigiarAprovacoes() {
  if (relogioAprov) return;
  relogioAprov = setInterval(async () => {
    const cards = [...$('conversa').querySelectorAll('.cv-aprov.pendente')];
    for (const card of cards) { const a = aprovacaoEm(card.dataset.id); if (a) pintarAprovacao(card, a); }
    if (!$('conversa').querySelector('.cv-aprov.pendente')) { clearInterval(relogioAprov); relogioAprov = null; return; }
    if (Date.now() - ultimaSincronia < 15000) return;
    ultimaSincronia = Date.now();
    try { const r = await pedir(`/api/aprovacoes?conversa=${conversa}`); for (const x of r.aprovacoes) atualizarAprovacao(x); } catch { /* tries on the next cycle */ }
  }, 1000);
}
// New request: notice sound and, with the tab hidden, browser notification. Permission is asked on the first card.
const somDePedido = (a, id) => tocar('aviso', { conversa: id, chaves: [`aprov-${a.id}`] });
function chamarAtencao(a, id = conversa) {
  somDePedido(a, id);
  if (!('Notification' in window)) return;
  // The first card asks permission and already subscribes push: the next request arrives even with the tab closed.
  if (Notification.permission === 'default') { inscreverPush({ csrf: async () => csrf, pedirPermissao: true }).catch(() => {}); return; }
  if (Notification.permission === 'granted' && document.hidden) {
    const n = new Notification(tx('Precisa da sua aprovação'), { body: `${txDado(a.titulo)}${a.onde ? ` · ${txDado(a.onde)}` : ''}`, tag: `aprov-${a.id}` });
    n.onclick = () => { window.focus(); n.close(); };
  }
}
// Block the person opens and closes; their choice survives live rebuilds (opened/closed, by id).
function dobraLembrada(id, classe, resumo, dentro, aberto, abertos, fechados) {
  const d = elemento('details', undefined, classe), sum = elemento('summary'); sum.append(...resumo);
  d.open = abertos.has(id) || (aberto && !fechados.has(id));
  let esperado = d.open;
  d.addEventListener('toggle', () => { if (d.open === esperado) return; esperado = d.open; (d.open ? abertos : fechados).add(id); (d.open ? fechados : abertos).delete(id); });
  d.append(sum, dentro); return d;
}
const icone = (nome, classe) => { const s = document.createElement('span'); s.innerHTML = svgDoIcone(nome, classe); return s.firstElementChild; };
// The block steps (work-block.mjs): icon, name, detail in monospace, time and, if failed, the pill and "See error"
// with the output. Live, the last step with output stays open until the next starts.
function listaDePassos(passos, rodando = false, abertos = new Set(), fechados = new Set()) {
  const ul = elemento('ul', undefined, 'cv-passos-lista');
  const ultimo = rodando ? passos.findLastIndex(p => !p.texto && !p.comentario && !p.reinicio) : -1;
  passos.forEach((p, i) => {
    if (p.texto) {
      const li = elemento('li', undefined, 'cv-passo-texto'), corpo = elemento('div'); renderTexto(corpo, p.texto);
      // Long text between steps stays on the first line, so it does not become a page inside the block.
      if (p.texto.length <= 400) li.append(...corpo.childNodes);
      else li.append(dobraLembrada(p.id, 'cv-passo-longo', [elemento('span', p.texto.replace(/[`*#]/g, '').trim().split('\n')[0].slice(0, 120))], corpo, false, abertos, fechados));
      ul.append(li); return;
    }
    if (p.divisor) return;
    // The dashboard restarted midway through the turn: a seam in the list, not a step. Earlier work on top, current below.
    if (p.reinicio) {
      const li = elemento('li', undefined, 'cv-passo-reinicio');
      li.append(icone('reinicio', 'cv-passo-icone'), elemento('span', p.reinicio === 'seguiu' ? tx('O painel reiniciou. O agente seguiu trabalhando.') : tx('O painel reiniciou. Retomei de onde parei.'), 'cv-reinicio-texto'));
      ul.append(li); return;
    }
    if (p.comentario) { ul.append(elemento('li', tx`Comentário de ${p.comentario.autor} na PR`, 'cv-passo-divisor')); return; }
    // The step the approval request held (`decisao`, steps.mjs) is neither error nor "running": takes the yes pill.
    const feito = p.ok !== undefined || Boolean(p.decisao), falhou = passoFalhou(p);
    const li = elemento('li', undefined, `cv-passo${feito ? (falhou ? ' erro' : p.decisao ? ` sim ${p.decisao.estado}` : '') : ' rodando'}`);
    const linha = elemento('span', undefined, 'cv-passo-linha');
    const nome = elemento('span', feito ? txDado(p.rotulo) : `${txDado(p.rotulo)}…`, `cv-passo-nome${feito ? '' : ' bt-brilho'}`); if (p.skill) nome.title = p.skill; // the slug only in the tip
    linha.append(icone(iconeDoPasso(p), 'cv-passo-icone'), nome);
    // The command detail is the human summary ("3 files"), without monospace; the raw command stays in "see command".
    const tec = tecnicoLigado(), visto = detalheVisivel(p, tec), detalhe = visto && !p.rotulo.includes(visto) ? elemento('span', visto, `cv-passo-detalhe${p.gente ? ' gente' : ''}`) : null;
    if (detalhe) {
      detalhe.title = visto; // the line cuts with ellipsis; the whole text stays in the title
      const ajudante = modeloDoPasso(p);
      if (ajudante) detalhe.replaceChildren(elemento('span', `${ajudante.modelo}:`, 'cv-modelo'), ` ${ajudante.tarefa}`);
      linha.append(detalhe);
    }
    // The "failed" pill and time go at the line end, right aligned (time is always last).
    if (falhou) linha.append(elemento('span', tx('falhou'), 'bt-falhou'));
    else if (p.decisao) linha.append(elemento('span', p.decisao.texto, `bt-sim ${p.decisao.estado}`));
    if (p.comando && !falhou) linha.append(elemento('span', tx('ver comando'), 'cv-passo-ver'));
    if (feito && p.ms != null && p.ms >= 1000) linha.append(elemento('span', duracao(p.ms), 'cv-passo-tempo')); // under 1 s is noise
    if (p.saida || p.comando) {
      const d = elemento('details', undefined, `cv-passo-saida${falhou ? ' erro' : ''}`); d.open = abertoAoVivo(p.id, i, ultimo, abertos, fechados);
      // toggle also fires when code opens; only what changes the state we put counts.
      let esperado = d.open;
      d.addEventListener('toggle', () => { if (d.open === esperado) return; esperado = d.open; (d.open ? abertos : fechados).add(p.id); (d.open ? fechados : abertos).delete(p.id); });
      // Failed: "See error" below the line. Succeeded: the line itself opens command and output, without extra label.
      const sum = elemento('summary');
      if (falhou) { sum.append(icone('chev', 'bt-chev'), tx('Ver erro')); li.append(linha); }
      else { sum.append(linha); if (p.comando) sum.setAttribute('aria-label', tx`${txDado(p.rotulo)}${visto ? `, ${visto}` : ''}: ver comando`); }
      d.append(sum);
      if (p.comando) d.append(elemento('pre', `$ ${tec ? p.comando : semCaminhoDoServidor(p.comando)}`, 'cv-passo-cmd'));
      if (p.saida) d.append(elemento('pre', tec ? p.saida : semCaminhoDoServidor(p.saida)));
      li.append(d);
    } else li.append(linha);
    ul.append(li);
  });
  return ul;
}
// A block group ("by task" variant): the agent speech in the title, how many steps, the result badge and failures.
// Only the current group comes open; the person's choice stays.
function grupoDoBloco(g, i, t) {
  const id = `grupo:${i}:${g.titulo ?? ''}`, vivo = g.atual && !t.fim;
  const resumo = [icone('chev', 'bt-chev'), elemento('span', g.titulo ?? tx('Começando'), `bt-grupo-nome${vivo ? ' bt-brilho' : ''}`)];
  const conta = contaDoGrupo(g); if (conta) resumo.push(elemento('span', `· ${conta}`, 'bt-grupo-conta'));
  if (vivo) { const ponto = elemento('span', undefined, 'bt-grupo-vivo'); ponto.setAttribute('aria-label', tx('agora')); resumo.push(ponto); }
  if (g.resultado) { const selo = elemento('span', undefined, `bt-selo${g.resultadoBom ? '' : ' ruim'}`); selo.append(icone(g.resultadoBom ? 'check' : 'aviso', ''), g.resultado); resumo.push(selo); }
  else if (!g.atual && g.passos && !g.falhas) { const ok = icone('check', 'bt-grupo-ok'); ok.setAttribute('aria-label', tx('feito')); ok.removeAttribute('aria-hidden'); resumo.push(ok); }
  if (g.falhas) resumo.push(elemento('span', textoDasFalhas(g.falhas), 'bt-falhou'));
  const d = dobraLembrada(id, `bt-grupo${vivo ? ' atual' : ''}`, resumo, listaDePassos(g.itens, vivo, t.abertos, t.fechados), vivo, t.abertos, t.fechados);
  d.querySelector('summary').classList.add('bt-grupo-topo');
  return d;
}
// Browser screenshot, served by the person's files route.
const urlDoPrint = nome => `/api/arquivos/${encodeURIComponent(nome)}?ver=1`;
function quadro(nome, rotulo) {
  const img = elemento('img', undefined, 'cv-quadro-img'); img.src = urlDoPrint(nome); img.alt = rotulo; img.loading = 'lazy';
  img.addEventListener('click', () => ampliar(img.src, rotulo));
  return img;
}
// ---- turn work block (work-block.mjs; mockup approved on 19 Dec 2026, variant "by task") ----
// Live: the agent face breathing, the sentence of the moment with detail in monospace, time and Trace; open, steps
// grouped by agent speeches. Finished: a line "Do · 10 steps · 1 failed · 3 min ›", and the reply below.
// `t` = { passos, pensamento, prints, aprovacoes, fim, parado, duracao, desde, parcial, resposta, etapa, abertos, fechados };
// the block keeps `t` to repaint when an approval changes. Applies to every agent: face and color come from its sheet.
function fraseDoCartao(estado, t) {
  const feitos = (t.passos ?? []).filter(p => !p.texto && !p.divisor && !p.comentario && !p.reinicio);
  if (estado === 'trabalhando') return fraseViva(t.passos, t).frase;
  if (estado === 'esperando' && t.pergunta) return tx('Responda a pergunta abaixo');
  if (estado === 'esperando') return t.aprovacoes?.findLast(a => situacaoDaAprovacao(a, Date.now()).pendente)?.titulo ?? '';
  if (estado === 'erro') { const n = feitos.length, m = comDecisao(feitos, t.aprovacoes).filter(passoFalhou).length; return tx`${n === 1 ? tx('1 passo') : tx`${n} passos`}, ${m} com erro`; }
  return fontesDoResumo(t.passos);
}
// The live turn has a block from the start ("Thinking…"), before the first step; finished, only with a step.
const estadoDoBloco = (t) => estadoDoCartao({ ...t, agora: Date.now() }) ?? (t.fim ? null : t.pergunta ? 'esperando' : 'trabalhando');
// The face of who works: the conversation agent's, or Revy's.
const rostoDoAgente = () => avatarHtml(agenteFixo ?? { nome: tx('Revy'), personagem: fichaDaRevy?.personagem ?? 'revy' }, 30, 'deco');
function rostoVivo() {
  const av = elemento('span', undefined, 'bt-av');
  av.innerHTML = `${rostoDoAgente()}<span class="bt-pontos" aria-hidden="true"><i></i><i></i><i></i></span>`; ajustarAvatares(av);
  return av;
}
function pintarCartao(card) {
  const t = card._t, estado = estadoDoBloco(t);
  if (!estado) return;
  // The Dev waiting for its turn to test: its live block says why, still, until the turn comes.
  const vez = estado === 'trabalhando' ? vezNaTela(card) : null;
  card.dataset.estado = estado; card.classList.toggle('na-vez', vez !== null);
  card.querySelector('.cv-pilula').textContent = vez ? tx('Esperando a vez') : PILULA[estado];
  card.querySelector('.bt-av').classList.toggle('vivo', estado === 'trabalhando' && !vez);
  card.querySelector('.bt-meta').ariaHidden = vez ? 'true' : null; // the minutes passing are not news to a screen reader
  // A finished turn becomes a single line: "Do · 6 steps · 1 failed · 4 min ›". The sources summary stays in the tip.
  // Waiting for a "yes" keeps calling attention.
  const passos = comDecisao(semRepetir(t, card), t.aprovacoes); // the step waiting for yes is not a failure ("2 failed" counted it)
  const linha = Boolean(t.fim) && estado !== 'esperando' && estado !== 'trabalhando', r = resumoDosPassos(passos);
  card.classList.toggle('linha', linha && r.n > 0);
  const vivo = estado === 'trabalhando' && !vez ? fraseViva(passos, t) : null;
  const etapa = vivo ? (t.etapa ? rotuloDoTurno(t) : montarBloco(passos).etapa) : null;
  const frase = linha && r.n ? (t.etapa ? `${rotuloDoTurno(t)} · ${r.texto}` : r.texto) : vivo ? vivo.frase : vez ? vez.texto : fraseDoCartao(estado, t), alvo = card.querySelector('.cv-cartao-frase');
  if (alvo.textContent !== frase || Boolean(alvo.querySelector('.tf-motivo')) !== Boolean(vez)) { if (vez) alvo.replaceChildren(motivoNaTela(frase)); else alvo.textContent = frase; alvo.title = linha ? fraseDoCartao(estado, t) || frase : frase; }
  alvo.classList.toggle('bt-brilho', Boolean(vivo));
  const etq = card.querySelector('.bt-etq'); etq.textContent = etapa ? `${etapa} · ` : ''; etq.hidden = !etapa;
  const det = card.querySelector('.bt-det'); det.textContent = vivo?.detalhe ?? ''; det.title = det.textContent; det.hidden = !det.textContent; det.classList.toggle('gente', vivo?.gente === true); // the command summary is a sentence, not code
  const falhou = card.querySelector('.cv-cartao-falhou');
  falhou.textContent = linha ? r.falhou : ''; falhou.hidden = !falhou.textContent;
  // Collapsed, the bad pipeline result of this turn ("tests: 1 failed") stays in view on the line; green gets no badge.
  const selo = card.querySelector('.bt-selo-srv'), texto = linha ? seloDoBloco(card._servidor) : '';
  if (selo.textContent !== texto) selo.textContent = texto; selo.hidden = !texto;
  pintarTempo(card);
}
function pintarTempo(card) {
  const t = card._t, vivo = !t.fim && Number.isFinite(t.desde), vez = card.classList.contains('na-vez') ? vezNaTela(card) : null;
  card.querySelector('.cv-cartao-tempo').textContent = tempoDoTurno(vez ? Date.now() - vez.desde : vivo ? Date.now() - t.desde : t.duracao);
}
// The wait of the open card for its turn to test (esperaDoCard, `vez`), if `card` is the live block of its stage. Otherwise null.
function vezNaTela(card) {
  const vez = esperaDoCard(cardAtual?.card), vivo = emCurso.get(conversa)?.pendente;
  return vez?.tipo === 'vez' && vivo?.contains(card) ? vez : null;
}
// A text appears only once in the conversation: what the agent said and is already a speech in view (the stored bubble, or the texts
// this block's bubble shows, `t.mostrados`) does not also become a block group title or the live block top.
// Only speeches of the same turn count, between the previous work block (or the message opening the turn) and speech `d` carrying the
// block: yesterday's "Done." does not hide today's. `inicio`: the turn start, at the time speeches are written.
function falasDoTurno(d, inicio) {
  const ditas = new Set(), antesDoTurno = (n) => { const q = Number(n.dataset.quando); return q > 0 && Number.isFinite(inicio) ? q < inicio - 1000 : null; };
  for (let n = d?.previousElementSibling; n; n = n.previousElementSibling) {
    if (!n.classList.contains('cv-msg')) continue;
    const antes = antesDoTurno(n);
    if (antes === true || (n.classList.contains('user') && antes === null) || n.querySelector(':scope > .cv-cartao')) break;
    if (n.classList.contains('assistant') && !n.hidden && n._m?.texto) ditas.add(textoVisto(n._m.texto));
  }
  return ditas;
}
function semRepetir(t, card) {
  const ditas = falasDoTurno(card.closest('.cv-msg'), card._inicio ?? t.inicio ?? t.desde);
  for (const x of t.mostrados ?? []) ditas.add(textoVisto(x));
  const resposta = textoVisto(t.resposta);
  return (t.passos ?? []).filter(p => !p.texto || textoVisto(p.texto) === resposta || !ditas.has(textoVisto(p.texto)));
}
function repintarCartoes() { for (const c of $('conversa').querySelectorAll('.cv-cartao')) if (c._t) pintarCartao(c); }
// What the pipeline said during this turn (server-block.mjs): discreet lines at the block foot, after the last group.
// The QA and Review result takes the criteria in a collapsible: "See error" when failed, the line itself when passed.
function linhasDoServidor(itens, t) {
  const ul = elemento('ul', undefined, 'cv-passos-lista bt-servidor');
  for (const it of itens) {
    const li = elemento('li', undefined, `cv-passo srv${it.ruim ? ' ruim' : ''}${it.certo ? ' certo' : ''}`);
    const linha = elemento('span', undefined, 'cv-passo-linha');
    linha.append(icone(it.certo ? 'check' : it.ruim ? 'aviso' : it.tipo === 'aviso' ? 'nota' : 'ponto', 'cv-passo-icone'), elemento('span', txDado(it.texto), 'cv-passo-nome'));
    if (it.tipo === 'qa' && it.prints && it.numero != null) {
      const a = elemento('a', tx`Ver prints (${it.prints})`, 'cv-passo-link'); a.href = `/card/${encodeURIComponent(it.numero)}/prints`; a.target = '_blank'; a.rel = 'noopener noreferrer';
      linha.append(a);
    }
    if (it.itens?.length) {
      const lista = elemento('ul', undefined, 'bt-criterios');
      for (const c of it.itens) {
        const item = elemento('li', undefined, c.ok ? 'ok' : 'falhou'), marca = icone(c.ok ? 'check' : 'erro', 'bt-criterio-marca');
        marca.removeAttribute('aria-hidden'); marca.setAttribute('role', 'img'); marca.setAttribute('aria-label', c.ok ? tx('Passou') : tx('Falhou'));
        const txt = elemento('div'); txt.append(elemento('strong', c.titulo)); if (c.texto) txt.append(elemento('span', c.texto));
        item.append(marca, txt); lista.append(item);
      }
      const resumo = it.ruim ? [icone('chev', 'bt-chev'), it.tipo === 'qa' ? tx('Ver erro') : tx('Ver o que corrigir')] : [linha];
      const d = dobraLembrada(`srv:${it.id}`, `cv-passo-saida${it.ruim ? ' erro' : ''}`, resumo, lista, false, t.abertos, t.fechados);
      if (it.ruim) li.append(linha);
      li.append(d);
    } else li.append(linha);
    ul.append(li);
  }
  return ul;
}
// What stays inside the open block: the thought, the steps (grouped when the agent spoke between them), what the pipeline
// said on this turn and the screenshots.
function conteudoDoCartao(card, t = card._t, servidor = card._servidor ?? []) {
  const dentro = elemento('div', undefined, 'cv-cartao-dentro');
  if (t.pensamento) {
    const resumo = [icone('pensar', 'bt-icone'), elemento('span', tx('Pensamento')), icone('chev', 'bt-chev')];
    dentro.append(dobraLembrada('pensamento', 'cv-detalhe bt-pensamento', resumo, elemento('div', t.pensamento, 'cv-pensamento'), false, t.abertos, t.fechados));
  }
  const passos = comDecisao(semRepetir(t, card), t.aprovacoes).map(p => (p.texto || p.divisor || p.comentario || p.reinicio ? p : { ...passoDeGente(p), ...(t.fim && { ok: p.ok !== false }) }));
  const b = montarBloco(passos, { fim: Boolean(t.fim), resposta: t.resposta });
  if (b.simples) { const itens = b.grupos.flatMap(g => g.itens); if (itens.length) dentro.append(listaDePassos(itens, !t.fim, t.abertos, t.fechados)); }
  else for (const [i, g] of b.grupos.entries()) dentro.append(grupoDoBloco(g, i, t));
  if (servidor?.length) dentro.append(linhasDoServidor(servidor, t));
  if (t.prints?.length) { const faixa = elemento('div', undefined, 'cv-prints'); for (const n of t.prints) faixa.append(quadro(n, tx('Print do navegador'))); dentro.append(faixa); }
  return dentro;
}
function cartaoDoTurno(t) {
  if (!estadoDoBloco(t)) return null;
  t.abertos ??= new Set(); t.fechados ??= new Set();
  const card = elemento('section', undefined, `cv-cartao bt${t.fim ? '' : ' ao-vivo'}`); card._t = t;
  const det = elemento('details', undefined, 'cv-cartao-passos'), topo = elemento('summary', undefined, 'cv-cartao-topo');
  const cabeca = elemento('span', undefined, 'bt-cabeca'), frase = elemento('span', undefined, 'bt-frase');
  frase.append(elemento('span', undefined, 'bt-etq'), elemento('span', undefined, 'cv-cartao-frase'));
  cabeca.append(elemento('span', undefined, 'cv-pilula'), frase, elemento('span', undefined, 'cv-cartao-falhou'), elemento('span', undefined, 'bt-selo-srv'), icone('chev', 'bt-chev'), elemento('span', undefined, 'bt-det'));
  const meta = elemento('span', undefined, 'bt-meta'); meta.append(elemento('span', undefined, 'cv-cartao-tempo'));
  topo.append(rostoVivo(), cabeca, meta, elemento('span', tx('Ver passos'), 'cv-cartao-ver visually-hidden'));
  det.append(topo);
  // Content is only built on opening (and rebuilt live while open): closed, the block is just the line.
  det.addEventListener('toggle', () => { det.querySelector('.cv-cartao-dentro')?.remove(); det.querySelector('.cv-cartao-ver').textContent = det.open ? tx('Recolher') : tx('Ver passos'); if (!det.open) return; const d = conteudoDoCartao(card); det.append(d); if (!card._t.fim) d.scrollTop = d.scrollHeight; });
  card.append(det);
  pintarCartao(card);
  // Live the block opens: the current group stays in view (the person may collapse). Finished, the line stays.
  if (!t.fim && !t.pergunta) det.open = true;
  return card;
}
// New state of the same turn (live): swaps `t`, repaints the top and, if open, rebuilds what is inside.
function atualizarCartao(card, t) {
  card._t = t; pintarCartao(card);
  const det = card.querySelector('.cv-cartao-passos');
  if (!det.open) return;
  // The live list scrolls inside the block (fixed height in CSS) and follows the end, unless the person scrolled up in it.
  const antes = det.querySelector('.cv-cartao-dentro'), topo = antes?.scrollTop ?? 0;
  const noFim = !antes || antes.scrollHeight - antes.scrollTop - antes.clientHeight < 40;
  // What the person just opened in here is redrawn along: the anchor passes to the new node, and the list does not run to the end.
  const tocado = antes && ancoraDoToque ? [...antes.querySelectorAll(RECOLHIVEL)].indexOf(ancoraDoToque.el) : -1;
  antes?.remove();
  const novo = conteudoDoCartao(card); det.append(novo);
  novo.scrollTop = noFim && tocado < 0 ? novo.scrollHeight : topo;
  if (tocado >= 0) ancoraDoToque.el = novo.querySelectorAll(RECOLHIVEL)[tocado] ?? ancoraDoToque.el;
}
// The server phase and card wait (before the stage has steps) use the same live top, with nothing to open. `parado`: waiting for its turn to test, still.
function blocoVivo(texto, { desde = null, classe = '', parado = false } = {}) {
  const card = elemento('section', undefined, `cv-cartao bt ao-vivo${classe ? ` ${classe}` : ''}`), topo = elemento('div', undefined, 'cv-cartao-topo');
  card.dataset.estado = 'trabalhando';
  const cabeca = elemento('span', undefined, 'bt-cabeca'), frase = elemento('span', undefined, 'bt-frase'), alvo = elemento('span', parado ? undefined : texto, `cv-cartao-frase${parado ? '' : ' bt-brilho'}`);
  if (parado) { card.classList.add('na-vez'); alvo.append(motivoNaTela(texto)); }
  alvo.title = texto; frase.append(alvo);
  cabeca.append(elemento('span', parado ? tx('Esperando a vez') : tx('Trabalhando'), 'cv-pilula'), frase);
  const av = rostoVivo(); av.classList.toggle('vivo', !parado);
  topo.append(av, cabeca);
  if (desde != null) { card.dataset.desde = String(desde); const meta = elemento('span', undefined, 'bt-meta'); meta.append(elemento('span', tempoDoTurno(Date.now() - desde), 'cv-cartao-tempo')); topo.append(meta); }
  card.append(topo);
  return card;
}
// Without a tool in the turn (a "hi"), the card steps are the model calls: every measured reply, of any model,
// engine or agent, gets the same line with "See steps" and the Trace. They do not go to the database: they come from the trace here.
const temTool = passos => (passos ?? []).some(p => p && !p.texto && !p.divisor && !p.comentario && !p.reinicio);
const passosDoCartao = (passos, modelos) => (temTool(passos) ? passos : [...(passos ?? []), ...passosDoModelo(modelos)]);
function anexarPassos(div, m) {
  const card = cartaoDoTurno({ passos: passosDoCartao(m.passos, chamadasDoTrace(traceValido(m.trace))), pensamento: m.pensamento, prints: m.prints, aprovacoes: m.aprovacoes, fim: true, parado: m.parado === true, duracao: m.duracao, etapa: m.etapa, resposta: m.texto, mostrados: div._ditos });
  // The "N steps · time ›" line and "Memory: N saved ›" stay outside the reply bubble, above and below it.
  const corpo = div.querySelector('.cv-corpo');
  // The turn start: it is how what the pipeline said later goes into this block (porNosBlocos).
  if (card) { card._inicio = Number.isFinite(m.desde) ? m.desde : Number.isFinite(m.t0) ? m.t0 : (Number.isFinite(m.quando) ? m.quando : Date.now()) - (Number.isFinite(m.duracao) ? m.duracao : 0); corpo.before(card); botaoDoTrace(card, m); agendarBlocos(); }
  // "Learns with you": the collapsed pill "Memory: N saved" comes out of the tool step and stays there after reload.
  const fatos = anoteiDoTurno(m);
  if (fatos.length) corpo.after(pilulaDaMemoria(fatos));
}
// Trace (trace.mjs, trace-dialog.mjs): the button goes on the card of every reply with something measured (tool or model
// call), on the stored one with steps, on the one that got the turn read from the file (completarTraces) and on the live turn.
const ICONE_TRACE = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 4h6M5 8h8.5M3.5 12h5"/></svg>';
function botaoDoTrace(card, m) {
  const t = montarTrace(m);
  if (!t) return;
  const b = elemento('button', undefined, 'cv-cartao-trace'); b.type = 'button';
  b.innerHTML = txHtml`${ICONE_TRACE}<span>Trace</span>`; b.setAttribute('aria-label', m.etapa ? tx`Abrir o Trace da etapa ${rotuloDoTurno(m)}` : tx('Abrir o Trace desta resposta'));
  b.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); abrirTrace(t, { agente: agenteFixo?.nome ?? tx('Revy'), volta: b, titulo: m.etapa ? tx`Trace · ${rotuloDoTurno(m)}` : tx('Trace') }); });
  card.querySelector('.cv-cartao-tempo').after(b);
}
// Event times are from the server clock: the live turn "now" advances from the last event that arrived,
// not from this device's clock (which may be ahead or behind).
function marcarRelogio(estado, eventos) {
  const t = Math.max(...eventos.map(e => e?.t).filter(Number.isFinite));
  if (Number.isFinite(t) && t >= (estado.relogio?.t ?? 0)) estado.relogio = { t, em: Date.now() };
}
const agoraDoServidor = (estado) => (estado.relogio ? estado.relogio.t + (Date.now() - estado.relogio.em) : Date.now());
// Live turn Trace: the button appears on the card as soon as there is something measured and the open window updates every second.
function botaoDoTraceAoVivo(card, estado) {
  if (card.querySelector('.cv-cartao-trace') || !montarTrace(mensagemAoVivo(estado, agoraDoServidor(estado)))) return;
  const b = elemento('button', undefined, 'cv-cartao-trace'); b.type = 'button';
  b.innerHTML = txHtml`${ICONE_TRACE}<span>Trace</span>`; b.setAttribute('aria-label', tx('Abrir o Trace deste turno, ao vivo'));
  b.addEventListener('click', e => {
    e.preventDefault(); e.stopPropagation();
    const m = () => { const x = mensagemAoVivo(estado, agoraDoServidor(estado)); return { ...x, aprovacoes: aprovacoesFrescas(x.aprovacoes) }; }, d = abrirTrace(montarTrace(m()), { agente: agenteFixo?.nome ?? tx('Revy'), volta: b, titulo: m().etapa ? tx`Trace · ${rotuloDoTurno(m())} · ao vivo` : tx('Trace · ao vivo') });
    const relogio = setInterval(() => { if (!d.isConnected) clearInterval(relogio); else d.atualizar(montarTrace(m())); }, 1000);
  });
  card.querySelector('.cv-cartao-tempo').after(b);
}
// A reply written without steps (routine that became conversation, pipeline stage, Prospecting alone): the turn the engine wrote
// for this conversation (/api/agente/turnos) becomes the line with the Trace. Read at most every 20 s per conversation.
const turnosLidos = new Map();
// The conversations whose stored turns already arrived (or failed): before that replies have no block yet, and what the pipeline
// said is not distributed (porNosBlocos), so it does not flash loose or in the wrong block and then jump to the right one.
const turnosChegaram = new Set();
const faltaTurno = () => [...$('conversa').querySelectorAll(':scope > .cv-msg.assistant:not(.digitando)')].some(d => d._m && !d._m.andamento && !(d._m.passos?.length) && !d.querySelector('.cv-cartao'));
async function completarTraces(id = conversa) {
  if (!id) return;
  esconderFalasDoBloco();
  const todas = [...$('conversa').querySelectorAll(':scope > .cv-msg.assistant:not(.digitando)')];
  const faltam = todas.filter(d => d._m && !d._m.andamento && !(d._m.passos?.length) && !d.querySelector('.cv-cartao'));
  if (!faltam.length) return;
  let lido = turnosLidos.get(id);
  if (!lido || Date.now() - lido.em > 20_000) {
    turnosLidos.set(id, { em: Date.now(), turnos: lido?.turnos ?? [] });
    // Telegram/WhatsApp: the steps are in the gateway session the copied reply keeps; the server checks it belongs to this conversation.
    const doCanal = canalAtual && faltam.map(d => d._m).find(m => m.sessao), extra = doCanal ? `&sessao=${encodeURIComponent(doCanal.sessao)}&trecho=${doCanal.trecho ?? 0}&canal=${canalAtual}` : '';
    try { lido = { em: Date.now(), turnos: (await pedir(`/api/agente/turnos?conversa=${id}${extra}`)).turnos ?? [] }; } catch { turnosChegaram.add(id); agendarBlocos(); return; }
    turnosLidos.set(id, lido);
    if (!turnosChegaram.has(id)) { turnosChegaram.add(id); agendarBlocos(); }
  }
  if (conversa !== id) return;
  // A turn goes with a single reply, also between two reads: what is already on a line does not match again with the speech that
  // arrived later (before, the transition speech repeated "Understand · 9 steps" of the stage above).
  const usados = new Set(todas.map(d => d._turno).filter(Boolean)), livres = lido.turnos.filter(t => !usados.has(chaveDoTurno(t)));
  const pares = casarTurnos(faltam.map(d => d._m), livres);
  if (!pares.size) return;
  // The line goes above the bubble: who is reading stays at the same height (the first speech in view does not move).
  const c = $('conversa'), noFim = segueOFim(), { top: topo, bottom: fundo } = c.getBoundingClientRect();
  const ancora = noFim ? null : [...c.querySelectorAll(':scope > .cv-msg')].find(m => { const r = m.getBoundingClientRect(); return r.bottom > topo + 1 && r.top < fundo; });
  const y = ancora?.getBoundingClientRect().top;
  for (const [i, j] of pares) {
    const d = faltam[i];
    if (d.isConnected && !d.querySelector('.cv-cartao')) { const tg = cortarNoMeio(d, livres[j]); anexarPassos(d, { ...d._m, ...tg, aprovacoes: d._m.aprovacoes?.length ? d._m.aprovacoes : aprovacoesFrescas(tg.aprovacoes) }); d._turno = chaveDoTurno(livres[j]); }
  }
  esconderFalasDoBloco();
  if (ancora?.isConnected) c.scrollTop += ancora.getBoundingClientRect().top - y;
}
const chaveDoTurno = (t) => `${t?.desde}:${t?.fim}`;
// The stored turn that read owner messages midway (the card stage: turns.mjs, turnoCortado): what it did before reading each
// one becomes a block right above it, and speech `d` keeps only the rest. A message not on screen before `d` does not cut:
// its steps go to the next block. Returns the turn for speech `d`.
function cortarNoMeio(d, turno) {
  const tg = turnoGravavel(turno), cortado = turnoCortado(turno);
  if (!cortado) return tg;
  let sobra = [];
  for (const p of cortado.partes) {
    const u = falaDoMeio(p.id), passos = [...sobra, ...p.passos];
    sobra = passos;
    if (!u || !(u.compareDocumentPosition(d) & Node.DOCUMENT_POSITION_FOLLOWING) || !passos.some(x => !x.texto)) continue;
    sobra = [];
    // The block the read closed is already on screen (put live): does not enter again.
    if ([...$('conversa').querySelectorAll(':scope > .cv-msg[data-corte]')].some(x => x.dataset.corte === p.id)) continue;
    u.before(falaDaParte({ role: 'assistant', texto: '', passos, ...(p.etapa && { etapa: p.etapa }), ...(Number.isFinite(p.desde) && { desde: p.desde }), ...(Number.isFinite(p.duracao) && { duracao: p.duracao }) }));
  }
  return { ...tg, passos: [...sobra, ...cortado.resto.passos] };
}
// The short speeches the agent said mid-work are already in the block, as group titles: the loose message leaves the
// conversation. Only the one marked by the server (`andamento`, pipeline.mjs): an answer to the owner equal to a turn text ("Noted,
// going on from here.") is an answer, and stays.
function esconderFalasDoBloco() {
  const c = $('conversa'), ditas = new Set();
  for (const card of c.querySelectorAll('.cv-cartao')) for (const p of card._t?.passos ?? []) if (p.texto && ehFala(p.texto)) ditas.add(p.texto.trim());
  for (const d of c.querySelectorAll(':scope > .cv-msg.assistant:not(.digitando)')) {
    if (!d._m?.andamento || d.querySelector('.cv-cartao')) continue;
    d.hidden = ditas.has(d._m.texto.trim());
  }
  agendarBlocos();
}
// ---- What the pipeline said, inside the blocks (server-block.mjs) ----
// The conversation blocks, in order, with each turn start: the stored (anexarPassos) and the live one (its `desde`).
function blocosDaConversa() {
  // The live block start in server time (the turn's `inicio`), the same as pipeline times; `desde` is the browser's,
  // and a clock ahead or behind put lines in the wrong block. Without the start read yet, `desde` serves.
  // A card's "thinking" block (no stage yet) is not a work block: what the pipeline said does not go into it.
  return [...$('conversa').querySelectorAll('.cv-cartao.bt')].filter(b => b._t && !b._soPensando).map(b => ({ b, inicio: Number.isFinite(b._inicio) ? b._inicio : b._t.fim ? NaN : Number.isFinite(b._t.inicio) ? b._t.inicio : b._t.desde }));
}
// Puts in each block the lines that are its own and returns those that found no block (only when the conversation has none yet). The block
// only repaints when what it shows changes; open, content is rebuilt in place.
let soltosPintados = '[]';
function porNosBlocos(c = cardAtual, { pintando = false } = {}) {
  if (c && !turnosChegaram.has(conversa) && faltaTurno()) { if (pintando) soltosPintados = '[]'; return []; }
  const blocos = c ? blocosDaConversa() : [];
  const itens = c ? itensDoCard(c, { fase: emCurso.has(conversa) ? null : c.fase }) : [];
  const { porBloco, soltos } = distribuir(itens, blocos.map(x => ({ inicio: x.inicio })));
  blocos.forEach(({ b }, i) => {
    const lista = porBloco[i], chave = chaveDosItens(lista);
    if ((b._chaveSrv ?? '[]') === chave) return;
    b._servidor = lista; b._chaveSrv = chave;
    if (!b._t.fim) { atualizarCartao(b, b._t); return; }
    pintarCartao(b);
    const det = b.querySelector('.cv-cartao-passos'), velho = det?.open && det.querySelector('.cv-cartao-dentro');
    if (velho) { const topo = velho.scrollTop; const novo = conteudoDoCartao(b); velho.replaceWith(novo); novo.scrollTop = topo; }
  });
  // What stays loose changed outside the card paint (a block arrived and took the lines): the tip repaints at once, without waiting 3 s.
  const chave = chaveDosItens(soltos);
  if (pintando) soltosPintados = chave; else if (chave !== soltosPintados) queueMicrotask(pintarEsteira);
  return soltos;
}
let blocosAgendados = false;
function agendarBlocos() { if (blocosAgendados) return; blocosAgendados = true; queueMicrotask(() => { blocosAgendados = false; if (cardAtual) porNosBlocos(); }); }
const ICONE_MEMORIA = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 2.5h7v11L8 11l-3.5 2.5Z"/></svg>';
const SETA_MEMORIA = '<svg class="cv-memoria-seta" viewBox="0 0 16 16" aria-hidden="true"><path d="m4.5 6.2 3.5 3.5 3.5-3.5"/></svg>';
function pilulaDaMemoria(fatos) {
  const d = elemento('details', undefined, 'cv-memoria'), s = elemento('summary');
  s.innerHTML = `${ICONE_MEMORIA}<span></span>${SETA_MEMORIA}`; s.querySelector('span').textContent = rotuloDaMemoria(fatos.length);
  const lista = elemento('ul');
  for (const f of fatos) {
    const li = elemento('li'); li.innerHTML = ICONE_MEMORIA;
    li.append(elemento('span', tx('Salvo'), 'cv-memoria-salvo'), elemento('span', f, 'cv-memoria-fato'));
    lista.append(li);
  }
  d.append(s, lista);
  return d;
}
const ESPERA_DO_FIM_MS = 2000;
// How often the screen asks for the turn: the engine writes live text every 150 ms (ops/agent/steps.mjs), and at 0.7 s the
// text jumped in blocks. Short request (reads the file from the last byte), one at a time.
const LEITURA_AO_VIVO_MS = 250;
// The agent speech appears written little by little (writing.mjs), on every agent and engine. The discreet cursor marks where it grows; the
// text cards (question, routine) only exist on screen when writing reaches them.
const escritas = criarEscritas({
  cursor: () => { const c = elemento('span', undefined, 'cv-cursor'); c.setAttribute('aria-hidden', 'true'); return c; },
  aoTerminar: fala => { travarPerguntas(); if (fala?.querySelector('.cv-rotina')) agendarRotinas(); },
});
function desenharParcial(alvo, parcial, { escrevendo = true } = {}) {
  const { texto, curta } = paraDesenhar(escrevendo ? semPontaCrua(parcial) : parcial);
  alvo.classList.toggle('curta', curta && texto.trim() !== '');
  escritas.vivo(alvo.closest('.cv-msg'), alvo, parcial, { desenhado: texto, aberto: escrevendo, desenhar: t => { const d = elemento('div'); renderTexto(d, t, { aberto: true }); return d; } });
}
// ---- the turn cut by midway messages (turn-parts.mjs) ----
// An owner message read mid-turn stays where they read it: the block of what was done until then closes on top of it, and the reply to
// it and the rest of the work come in new blocks, below. The same rule cuts the stored conversation (server and save here), so
// what appears live is what returns on reload.
const paraGravar = ({ rotulo, ms, ok, detalhe, texto, anotei, saida, desde, reinicio, sim, barrado }) => ({ rotulo, ms, ok, detalhe, texto, anotei, saida, desde, reinicio, sim, barrado });
const passosDaParte = (itens, p) => itens.slice(p.de, p.ate).map(i => i.passo).filter(Boolean);
// A closed block's time, by its steps (server clock): from the start of the first to the end of the last.
function tempoDosPassos(passos) {
  const feitos = passos.filter(p => Number.isFinite(p.desde));
  if (!feitos.length) return undefined;
  const ini = Math.min(...feitos.map(p => p.desde)), fim = Math.max(...feitos.map(p => p.desde + (Number.isFinite(p.ms) ? p.ms : 0)));
  return Math.max(0, fim - ini);
}
// The speech of a block closed by a midway message (or by the reply to it), as the conversation stores it.
function mensagemDaParte(p, itens, t0, texto = p.texto) {
  // The stage start is not a step: it says which stage the block is of (the stored turn cuts the same, turnoCortado).
  const passos = passosDaParte(itens, p).filter(x => !x.divisor), etapa = itens.slice(0, p.ate).findLast(i => i.passo?.divisor)?.passo.etapa;
  return { role: 'assistant', texto, ...(etapa && { etapa }), ...passosValidos({ passos: passos.map(paraGravar), t0, duracao: tempoDosPassos(passos) }) };
}
// A speech without text (the block the message closed mid-work) shows only the block: no empty bubble.
function marcarSoBloco(d, m) { d.classList.toggle('so-bloco', m.role === 'assistant' && !String(m.texto ?? '').trim() && !d._ditos?.length); }
const textosLongos = (passos) => (passos ?? []).filter(p => p.texto && !p.divisor && !p.comentario && !p.reinicio && !ehFala(p.texto)).map(p => p.texto);
// The block a midway message closed has no answer of its own: its bubble shows the long texts it said there, the same
// that were live, instead of vanishing into the block. What is already a stored speech in view does not repeat (the card
// progress, which may arrive after the block).
function pintarDitos(d) {
  const m = d._m; if (!m || String(m.texto ?? '').trim()) return;
  const inicio = d.querySelector(':scope > .cv-cartao')?._inicio, ditas = new Set();
  for (const n of $('conversa').querySelectorAll(':scope > .cv-msg.assistant')) if (n !== d && !n.hidden && n._m?.texto && Number.isFinite(inicio) && Number(n.dataset.quando) >= inicio - 1000) ditas.add(textoVisto(n._m.texto));
  const ditos = textosLongos(m.passos).filter(x => !ditas.has(textoVisto(x)));
  if (JSON.stringify(ditos) === JSON.stringify(d._ditos ?? [])) return;
  d._ditos = ditos;
  const corpo = d.querySelector(':scope > .cv-corpo'); corpo.replaceChildren();
  renderTexto(corpo, ditos.join('\n\n')); d.querySelector(':scope > .cv-acoes')?.replaceChildren(botaoCopiar(ditos.join('\n\n')));
  marcarSoBloco(d, m);
  const card = d.querySelector(':scope > .cv-cartao'); if (card?._t) atualizarCartao(card, { ...card._t, mostrados: ditos });
}
function acertarDitos() { for (const d of $('conversa').querySelectorAll(':scope > .cv-msg.assistant:not(.digitando)')) pintarDitos(d); }
function falaDaParte(m) {
  const d = montarFala('assistant', m.texto);
  d._m = m; d._parte = true; d.dataset.hora = String(Date.now()); marcarSoBloco(d, m); anexarPassos(d, m); pintarDitos(d); separarDepois();
  return d;
}
// The cut turn as it enters the conversation: the parts in order, each block with its steps, the last with `final` (the reply
// with the rest of what the turn keeps: Trace, thought, approvals, screenshots). `doMeio`: the read ones (with id); those the parts do not
// cite go before everything, as before. `textos`: the server's, when they match the parts (the stored conversation uses its own).
function trocaCortada(estado, final, doMeio, textos = null) {
  const itens = itensDosPassos(estado.passos, estado.cortes), partes = partesDoTurno(itens, final.texto);
  const falas = partes.filter(p => p.tipo === 'fala'), deles = Array.isArray(textos) && textos.length === falas.length ? textos : null;
  const porId = new Map(doMeio.map(m => [m.id, m])), usadas = new Set(), lista = [];
  partes.forEach(p => {
    if (p.tipo === 'meio') { const m = porId.get(p.id); if (m && !usadas.has(m.id)) { usadas.add(m.id); lista.push(m); } return; }
    const k = falas.indexOf(p);
    if (k < falas.length - 1) return lista.push(mensagemDaParte(p, itens, estado.t0, deles ? deles[k] : p.texto));
    const { passos: _doTurno, ...resto } = final, daParte = passosValidos({ passos: passosDaParte(itens, p).map(paraGravar), t0: estado.t0 }).passos;
    lista.push({ ...resto, ...(daParte && { passos: daParte }) });
  });
  return [...doMeio.filter(m => !usadas.has(m.id)), ...lista].map(({ id: _id, ...m }) => m);
}
// Asks the dashboard, every LEITURA_AO_VIVO_MS, what the engine noted of this turn. A network failure does not bring down the turn.
// `retomar`: a turn already running when the page opened (F5, another tab): reads from its start, not the end.
// `card`: the card stage (adotarEtapa). Only the read cuts the block: the answer to the message is written by the pipeline in the conversation, and it enters
// through the reread, right after the message (turn-parts.mjs, soLidas). `aoVirar`: the next stage started before the screen saw
// this one end; this block stops at its end (the text stays) and the caller closes it and adopts the new one.
function acompanhar(pendente, id, { retomar = false, card: doCard = false, aoVirar = null } = {}) {
  const estado = novoPassos(), vivo = pendente.querySelector('.cv-vivo'), parcial = pendente.querySelector('.cv-parcial'), abertos = new Set(), fechados = new Set();
  // The card "thinking" already brings the block (blocoPensando): it stays the same, updated in place.
  let pos = 0, parado = false, ocupado = false, virou = false, dito = false, card = vivo?.querySelector(':scope > .cv-cartao') ?? null, relogioCartao = card ? setInterval(() => pintarTempo(card), 1000) : null, escrito = '';
  // Turn parts already put in the conversation (cut by midway messages): `postas[k]` is the speech of closed block k; `inicioDaParte`,
  // the time (of this page) the live block started, for its duration.
  const postas = [];
  let feitas = 0, inicioDaParte = null;
  const cortado = () => { const itens = itensDosPassos(estado.passos, estado.cortes); return { itens, partes: partesDoTurno(itens, '', { soLidas: doCard }) }; };
  // Each closed part (all but the last, the live one) enters the conversation before the live block. The midway message goes right
  // after the block it closed when its read passes (virarFala).
  const postarPartes = () => {
    if (!estado.cortes?.length) return;
    const { itens, partes } = cortado();
    for (; feitas < partes.length - 1; feitas++) {
      const p = partes[feitas];
      if (p.tipo !== 'fala') continue;
      const d = falaDaParte(mensagemDaParte(p, itens, estado.t0)); escritas.nova(d, { de: pendente });
      if (partes[feitas + 1]?.tipo === 'meio') d.dataset.corte = partes[feitas + 1].id;
      postas[feitas] = d; inicioDaParte = Date.now();
      if (pendente.isConnected) porParte(d, partes[feitas + 1], pendente);
    }
  };
  // The server time when the send went out (the first read goes with it): the wait until `inicio` goes into the Trace.
  // Only counts if it fits in the time the page counted since the send: a server clock different from the steps' one does not become waiting.
  let servidorNoEnvio = null;
  const medirEspera = () => {
    if (retomar || estado.espera != null || !Number.isFinite(estado.t0) || !Number.isFinite(servidorNoEnvio)) return;
    const espera = estado.t0 - servidorNoEnvio, decorrido = Date.now() - Number(pendente.dataset.desde);
    estado.espera = espera >= 0 && espera <= decorrido + 500 ? Math.min(espera, decorrido) : 0;
  };
  // Live: a single work block, from the start ("Thinking…", with the face breathing).
  // Each event repaints the top; time runs on a 1 s clock that only swaps the time text.
  // With cuts, the live block shows only the current part's steps; model calls are of the whole turn and do not go in.
  const passosVivos = () => { if (!estado.cortes?.length) return passosDoCartao(estado.passos, estado.modelos?.length ? estado.modelos : chamadasDoTrace({ resumo: estado.resumo })); const { itens, partes } = cortado(); return passosDaParte(itens, partes.at(-1)); };
  const dados = () => ({ passos: passosVivos(), pensamento: estado.pensamento, prints: estado.prints, aprovacoes: aprovacoesFrescas(estado.aprovacoes), fim: false, pergunta: esperaResposta(id), desde: desdeDoTurno(), inicio: Number.isFinite(estado.t0) ? estado.t0 : undefined, parcial: estado.parcial, mostrados: jaDitos(), abertos, fechados });
  // The bubble's live text: the long texts it already said in this part and what it still writes, one below another. What already
  // appeared does not leave to make room for the next. A short one becomes the group title in the block; what is already a speech in view does not repeat.
  const jaDitos = () => { const ditas = falasDoTurno(pendente, estado.t0 ?? undefined); return textosLongos(passosVivos()).filter(x => !ditas.has(textoVisto(x))); };
  // `dito`: the stage text already closed on the server and stays in view until the stored speech enters; stored (whole or without the summary), it leaves.
  const jaGravado = agora => dito && [...falasDoTurno(pendente, estado.t0 ?? undefined)].some(x => x === agora || x.startsWith(agora) || (x.length > 40 && agora.startsWith(x)));
  const aoVivo = () => {
    const ditos = jaDitos(); let agora = textoVisto(estado.parcial);
    if (agora && jaGravado(agora)) agora = '';
    // The last partial still repeated after the text closes does not appear twice.
    return [...ditos, ...(agora && !textoVisto(ditos.at(-1)).startsWith(agora) ? [estado.parcial] : [])].join('\n\n');
  };
  // The adopted turn (F5, another tab, card stage) counts from its start on the server, not when the page opened. A turn
  // sent from here counts from the send, always: `inicio` arrives later (the gateway or Claude starting) and the clock does not go back to zero.
  const desdeDoTurno = () => (retomar && Number.isFinite(estado.t0) && estado.relogio ? Date.now() - (agoraDoServidor(estado) - estado.t0) : Number(pendente.dataset.desde));
  const desenharVivo = () => {
    // Claude Code writing: the text grows with the same drawing as the reply, which enters its place at the end (concluir).
    // The server repeats the last partial on each read: only redraws when it changes.
    const texto = aoVivo();
    if (escrito !== texto) { escrito = texto; desenharParcial(parcial, escrito, { escrevendo: Boolean(estado.parcial) }); }
    postarPartes();
    if (card) atualizarCartao(card, dados());
    else {
      card = cartaoDoTurno(dados());
      vivo.replaceChildren(card); pendente.classList.add('com-cartao');
      if (!parado) relogioCartao = setInterval(() => pintarTempo(card), 1000); // the last pull after parar() starts no clock
    }
    // The request enters with the buttons as soon as it arrives, on both engines: Claude Code holds the turn until "yes"; on OpenClaw the
    // turn ends right after the request and the card moves below the reply (anexarAprovacoes). Already on screen (another speech, or
    // read from the server), does not repeat.
    for (const a of estado.aprovacoes) {
      if (vivo.querySelector(`.cv-aprov[data-id="${a.id}"]`) || $('conversa').querySelector(`.cv-aprov[data-id="${a.id}"]`)) continue;
      const meu = aprovVivo.find(x => x.id === a.id) ?? (aprovVivo.push({ ...a }), aprovVivo.at(-1));
      vivo.append(cartaoDeAprovacao(meu)); vigiarAprovacoes(); somDePedido(meu, id);
    }
    botaoDoTraceAoVivo(card, estado);
    // With the browser in use, "See screen" enlarges the last screenshot; the screenshot strip stays inside "See steps".
    if (estado.prints.length && !card.querySelector('.cv-cartao-tela')) {
      const ver = elemento('button', tx('Ver tela'), 'cv-cartao-tela'); ver.type = 'button';
      ver.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); ampliar(urlDoPrint(estado.prints.at(-1)), tx('Tela do navegador agora')); });
      card.querySelector('.cv-cartao-tempo').before(ver);
    }
    esconderFalasDoBloco();
    if (pendente.isConnected && !esperaResposta(id)) rolar(); // with a question on screen, progress does not take the person off it
  };
  desenharVivo();
  const puxar = async () => {
    if (ocupado || virou) return; ocupado = true;
    try {
      const r = await pedir(`/api/agente/passos?conversa=${id}&desde=${pos}`);
      // The last partial comes on every read while it exists: repeated (the text and live reasoning) is not news. On a turn sent from here, a partial before
      // `inicio` is from another turn (leftover in the file) and does not enter.
      let comecou = retomar || estado.t0 != null;
      pos = r.pos; const novos = r.eventos.filter(e => { if (e.tipo === 'inicio' || e.tipo === 'retomada') comecou = true; return e.tipo !== 'parcial' || (comecou && ((e.texto ?? '') !== estado.parcial || (e.pensamento ?? '') !== (estado.pensamentoVivo ?? ''))); });
      if (doCard) {
        let fim = estado.fim; const i = novos.findIndex(e => { if (e.tipo === 'fim') fim = true; return e.tipo === 'inicio' && fim; });
        if (i >= 0) { virou = true; novos.splice(i); queueMicrotask(() => aoVirar?.()); }
        lidaPelosPassos(id, novos);
        // At the end of each stage turn the server sends an empty partial: the speech goes to the conversation. It only arrives on the reread, so
        // the text does not leave the screen because of it. A read on the same piece closes the block without it, as before.
        for (let k = novos.length - 1; k >= 0; k--) {
          if (novos[k].tipo !== 'parcial') continue;
          if (novos[k].texto) dito = false;
          else if (!novos[k].pensamento) { novos.splice(k, 1); dito = Boolean(estado.parcial); }
        }
        if (dito && novos.some(e => e.tipo === 'lida')) { estado.parcial = ''; dito = false; }
      }
      if (novos.length) { marcarRelogio(estado, novos); juntar(estado, novos, titulosDasSkills()); medirEspera(); desenharVivo(); leuNoMeio(id, novos); if (tirarDaFila(id, x => jaLeu(x, novos))) trazerResposta(id); else if (esperandoFala.has(id) && novos.some(e => e.tipo === 'texto')) trazerResposta(id); }
    } catch { /* the next cycle tries again */ } finally { ocupado = false; }
  };
  const pronto = pedir(`/api/agente/passos?conversa=${id}&desde=${retomar ? 'turno' : -1}`).then(r => {
    pos = r.pos; if (Number.isFinite(r.agora)) servidorNoEnvio = r.agora;
    if (retomar && r.eventos?.length) { marcarRelogio(estado, r.eventos); juntar(estado, r.eventos, titulosDasSkills()); jaVisto(estado.aprovacoes.map(a => `aprov-${a.id}`)); desenharVivo(); leuNoMeio(id, r.eventos); if ((r.agora ?? Date.now()) - estado.t0 > performance.now()) escritas.terminarTudo(); } // started before the page opened: what had already arrived enters whole
  }, () => { pos = 0; });
  const timer = setInterval(() => { if (!parado) pronto.then(puxar); }, LEITURA_AO_VIVO_MS);
  return {
    estado, texto: aoVivo,
    // The turn start, the same as the card clock: the duration written at the end matches what the person saw counting.
    desde: desdeDoTurno,
    repintar() { const texto = aoVivo(); if (escrito !== texto) { escrito = texto; desenharParcial(parcial, escrito, { escrevendo: Boolean(estado.parcial) }); } if (card) atualizarCartao(card, dados()); },
    temTexto: () => aoVivo() !== '',
    // Is this text already in view in the live bubble?
    mostra: texto => { const x = textoVisto(texto); return x !== '' && [...jaDitos(), estado.parcial, aoVivo()].some(y => textoVisto(y) === x); },
    // Has the turn already ended on the server? Reads steps now, without waiting for the next cycle.
    async acabou() { await pronto; for (let k = 0; ocupado && k < 40; k++) await new Promise(ok => setTimeout(ok, 50)); await puxar(); return Boolean(estado.fim) || virou; },
    // The live part's start (without cuts, the turn's): the stored duration of the last speech is its.
    inicioDaParte: () => inicioDaParte,
    // It read `idm` now (Esc counted, or the steps show the read without the `lida` step): the live block closes here, as on `lida`.
    ler(idm) { if (parado || estado.cortes?.some(c => c.id === idm)) return; juntar(estado, [{ tipo: 'lida', id: idm }]); desenharVivo(); },
    // The redrawn conversation (mostrar) puts back, before `vivo`, the closed parts and read messages, in order.
    repor(vivo) {
      if (!estado.cortes?.length) return false;
      const { partes } = cortado();
      partes.slice(0, -1).forEach((p, k) => {
        if (p.tipo === 'fala') { if (postas[k] && !postas[k].isConnected) porParte(postas[k], partes[k + 1], vivo); return; }
        const el = itensNoMeio(id).find(x => x.id === p.id && x.lida)?.el;
        if (el && !el.isConnected) vivo.before(el);
      });
      return true;
    },
    // `esperarFim`: the reply arrived, but on the gateway the model call end, the summary and `fim` come from hooks OpenClaw
    // does not wait for (llm_output, agent_end): the last read came before them and the "hi" was left without card or Trace.
    // With the turn started and without `fim`, reads again for up to ESPERA_DO_FIM_MS.
    async parar({ esperarFim = false } = {}) {
      tirarDaFila(id); esperandoFala.delete(id); parado = true; clearInterval(timer); clearInterval(relogioCartao); await pronto; ocupado = false; await puxar();
      for (const ate = Date.now() + ESPERA_DO_FIM_MS; esperarFim && estado.t0 != null && !estado.fim && Date.now() < ate;) { await new Promise(r => setTimeout(r, 200)); ocupado = false; await puxar(); }
      return estado;
    },
  };
}
// `junto`: the opening read, shared with the bar and bell (joined-reading.mjs) instead of an extra request.
// The csrf changes when the dashboard restarts (deploy): a POST with the old one returns 403 `codigo: 'csrf'`. The page fetches the new one and sends
// the same request again, once, without reloading: what the owner wrote stays on the way. A new JS version is something else
// (the "New dashboard version" pill).
async function renovarCsrf() {
  const d = await (await fetch('/api/agente', { cache: 'no-store' })).json();
  if (typeof d?.csrf === 'string' && d.csrf) csrf = d.csrf;
}
async function pedir(url, dados, signal, { junto = false, deNovo = false } = {}) {
  const resposta = await (!dados && junto ? lerJunto(url) : fetch(url, dados ? {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Painel-CSRF': csrf }, body: JSON.stringify(dados), signal,
  } : { cache: 'no-store' }));
  let resultado;
  try { resultado = await resposta.json(); } catch { throw Object.assign(new Error(semJson(resposta.status)), { caminho: caiuNoCaminho(resposta.status), status: resposta.status }); }
  if (resposta.status === 401) { location.href = '/entrar'; throw new Error(resultado.erro || tx('Sessão encerrada.')); }
  if (resposta.status === 403 && resultado?.codigo === 'csrf' && dados && !deNovo) { await renovarCsrf(); return pedir(url, dados, signal, { deNovo: true }); }
  // The status stays on error: the voice screen closes when the server no longer knows the call (403/404/410).
  if (!resposta.ok) throw Object.assign(new Error(resultado.erro || resultado.error || tx('Não foi possível concluir. Tente novamente.')), { status: resposta.status, ...(resultado.codigo && { codigo: resultado.codigo }) });
  return resultado;
}
// Empty state: the example requests come from the server (skills the person sees); without them the fixed HTML ones stay.
function pintarTela() {
  const b = $('selo-tela'); b.hidden = !telaAtual;
  if (telaAtual) b.replaceChildren(elemento('span', telaAtual.selo, 'cv-projeto-nome'), elemento('span', '×'));
  if (telaAtual) b.setAttribute('aria-label', tx`Contexto: ${telaAtual.selo}. Tirar`);
  pintarExemplos(telaAtual ? telaAtual.chips.map(texto => ({ texto })) : exemplosGerais);
}
function pintarExemplos(exemplos) {
  // Agent conversation: the suggestions are Revy's (Revy folder, create skill or routine), so they stay out.
  if (agenteId) { if (!tarefas.ligado()) document.querySelector('.cv-sugestoes').replaceChildren(); return; }
  const lista = (Array.isArray(exemplos) ? exemplos : []).filter(e => e && typeof e.texto === 'string' && e.texto);
  if (!lista.length) return;
  document.querySelector('.cv-sugestoes').replaceChildren(...lista.map(e => {
    const b = elemento('button', e.texto); b.type = 'button'; b.dataset.texto = e.texto; return b;
  }));
}
const MOTIVO_APAGADO = tx('Esse agente foi apagado. A conversa fica aqui para consulta.');
const ID_DE_AGENTE = /^[a-z0-9][a-z0-9-]{0,40}$/;
// Who is this page's agent: that of the ?abrir= conversation (GET /api/conversas?id=, which counts more than the address and finds
// even a deleted agent's) or that of the address (?agente=). Not being the owner (/api/agentes gives 403) all stays as today, Revy.
// Returns {id, registro|null (deleted), lista} or null.
// Requests go out together: /api/agentes, the ?abrir= conversation and the address agent's list do not wait for each other
// (before there were three round trips in line). Only the list of an agent the ?abrir= conversation revealed waits for the conversation.
// The ?abrir= conversation's tasks already come in the same response: opening does not ask again (conferirConversa).
let lidasNaAbertura = null, popupPedido = 0;
async function resolverAgente(pedido, abrirId) {
  const doEndereco = pedido && pedido !== 'revy' && ID_DE_AGENTE.test(pedido) ? pedido : null;
  const registroP = pedir('/api/agentes', undefined, undefined, { junto: true });
  // undefined: the conversation is not this person's (the address counts); null: Revy's conversation.
  const daConversaP = abrirId ? pedir(`/api/conversas?id=${encodeURIComponent(abrirId)}`).then(r => { if (Array.isArray(r.conversa.tarefas)) lidasNaAbertura = r.conversa; return r.conversa.agente ?? null; }, () => undefined) : null;
  const listaP = doEndereco ? lerHist(doEndereco, true) : null;
  let registro;
  try { registro = (await registroP).agentes; } catch { return null; }
  let id = doEndereco;
  if (daConversaP) { const daConversa = await daConversaP; if (daConversa !== undefined) id = daConversa; }
  if (!id || id === 'revy') return null;
  return { id, registro: registro.find(a => a.id === id && !a.revy) ?? null, lista: await (id === doEndereco ? listaP : lerHist(id, true)) };
}
// Agent header: avatar, name, what it does and the way to Settings. A deleted agent keeps only the name.
// The agent bubbles color (--cv-cor): the one chosen in the settings drawer; without choice, blue on the Developer and graphite on the rest.
function pintarCor() { $('painel-chat').style.setProperty('--cv-cor', corDoAgente(agenteFixo ?? fichaDaRevy)); }
function pintarAgente() {
  document.body.classList.toggle('so-texto', soTexto());
  pintarCor(); $('gv-configurar').href = `/agente?id=${encodeURIComponent(agenteFixo ? agenteId : 'revy')}`;
  const cab = $('cabeca-agente');
  cab.hidden = !agenteId;
  if (!agenteId) return;
  const a = agenteFixo ?? { nome: agenteId, personagem: 'revy', faz: '' };
  cab.innerHTML = `${avatarHtml(a, 56)}<div class="cv-ag-texto"><strong>${escapar(a.nome)}</strong><span>${escapar(a.faz)}</span></div>${agenteFixo?.esteira ? txHtml`<a class="cv-proj-botao" href="/quadro?agente=${encodeURIComponent(agenteId)}">Quadro</a>` : ''}${agenteFixo?.tipo === 'prospeccao' ? txHtml`<a class="cv-proj-botao" href="/prospeccao?agente=${encodeURIComponent(agenteId)}">Quadro</a>` : ''}`; // Settings lives in the settings drawer (button beside the bell)
  ajustarAvatares(cab);
  // Opening screen: the agent face and name in place of Revy's mark.
  const inicio = $('chat-inicio');
  // The face may already be there, painted from the stored copy (conversation-early.js): swaps for the network one.
  (inicio.querySelector('#inicio-av') ?? inicio.querySelector('.cv-marca-grande'))?.replaceWith(Object.assign(document.createElement('span'), { id: 'inicio-av', innerHTML: avatarHtml(a, 96) }));
  inicio.querySelector('h2').textContent = a.nome;
  ajustarAvatares(inicio);
  document.title = tx`${a.nome} · Conversa`;
}
// An agent's conversation switched engine in the selector (gateway <-> Claude Code): they are different sessions, so the other
// engine's history does not follow. The line only warns; it does not go to the database.
const linhaDeMotor = () => elemento('p', tx`Daqui em diante, ${agenteFixo.nome} responde com ${nomeDoModelo(modeloAtual)}.`, 'cv-aviso-motor');
function avisarTrocaDeMotor(antes) {
  if (!agenteFixo || !antes || !modeloAtual || ehClaudeCode(antes) === ehClaudeCode(modeloAtual) || !atuais.some(m => m.role === 'user')) return;
  $('conversa').append(linhaDeMotor());
}
// Opening paints once: requests go out together, and history, suggestions and conversation appear on the same frame
// (before, each response repainted the screen: fixed suggestions, server ones, source screen ones, and history last).
// All opening reads go in the first wave, together: the address agent already says whose list it is, and what the bar and bell
// also read (/api/agente, /api/agentes, andamento) goes only once. From Brazil to the VPS each round trip costs ~250 ms; before there were
// four in line until the conversation was ready.
async function abrir() {
  try {
    const q0 = new URLSearchParams(location.search), comAgente = Boolean(q0.get('agente') || q0.get('abrir'));
    const agenteP = pedir('/api/agente' + (q0.get('de') ? location.search : ''), undefined, undefined, { junto: !q0.get('de') });
    const resolvidoP = comAgente ? resolverAgente(q0.get('agente'), q0.get('abrir')) : Promise.resolve(null);
    const skillsP = pedir('/api/skills/lista').then(r => r.skills, () => skills);
    // Revy's list only when the page is hers; an agent's comes from resolverAgente.
    const histP = comAgente ? null : lerHist(), projetosP = pedir('/api/projetos').then(r => r.projetos, () => null);
    const andamentoP = pedir('/api/agente/andamento', undefined, undefined, { junto: true });
    // An agent that had a pipeline on the last visit (stored-conversation.mjs): the New request options and cards already go out now.
    const doGuardado = { opcoes: '/api/esteira/opcoes', cards: `/api/esteira/cards?agente=${encodeURIComponent(q0.get('agente'))}` };
    for (const x of esteiraNaUltimaVisita()) lerJunto(doGuardado[x]).catch(() => {});
    // Without this, a failure of /api/agente would leave the other promises rejecting with nobody listening.
    skillsP.catch(() => {}); histP?.catch(() => {}); resolvidoP.catch(() => {}); andamentoP.catch(() => {});
    const dados = await agenteP;
    csrf = dados.csrf; agente = dados.agente; skillsLigado = dados.guardarSkill === true;
    const resolvido = await resolvidoP;
    if (resolvido) { agenteId = resolvido.id; agenteFixo = resolvido.registro; agenteApagado = !resolvido.registro; }
    else pedir('/api/agentes', undefined, undefined, { junto: true }).then(r => { fichaDaRevy = r.agentes?.find(a => a.revy) ?? null; if (!agenteFixo) pintarCor(); }, () => {});
    ligarVoz(dados);
    exemplosGerais = dados.exemplos; pintarExemplos(dados.exemplos);
    estadoClaudeCode = dados.claudeCode ?? null; modelos = Array.isArray(dados.modelos) ? dados.modelos : []; padraoModelo = dados.padrao ?? padraoModelo;
    // One selector for every agent (server: seletorDoTipo): the list, what is marked and the top notice of this agent's
    // type. What does not run comes with `aviso` and appears dimmed; the server decides each name's engine.
    const doTipo = dados.seletores?.[agenteFixo?.tipo ?? 'comum'] ?? dados.seletores?.comum;
    seletorDoServidor = Boolean(doTipo);
    modelosNoMenu = doTipo ? doTipo.modelos : modelos;
    if (doTipo) { modelos = doTipo.modelos.filter(m => m.disponivel !== false); padraoModelo = doTipo.padrao ?? padraoModelo; }
    preferencias = dados.preferencias ?? preferencias; definirTecnico(preferencias.tecnico === true);
    usarModelo(null, null, { nova: true }); pintarAgente();
    // Prospecting agent: the Work (what it did today) at the top of the chat, reread by itself while the tab is open.
    if (agenteFixo?.tipo === 'prospeccao' && !agenteApagado) montarTrabalho($('faixa-trabalho'), { agente: agenteId });
    // Microphone only exists on a secure page (https or localhost) and in a browser with MediaRecorder.
    const microfone = Boolean(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);
    audioLigado = Boolean(dados.audio && microfone);
    // Without a button, the screen says why: otherwise it looks like the audio was not built.
    audioMotivo = audioLigado ? '' : !dados.audio ? tx('Áudio desligado: a transcrição ainda não foi configurada. Avise quem instalou o Revy Agents.') : tx('Áudio indisponível: este navegador não libera o microfone nesta página.');
    $('nome-agente').textContent = !agente.disponivel ? tx('Agente indisponível') : agente.donoNome ? tx`Agente de ${agente.donoNome}` : tx('Agente');
    // Model notice: that of this agent's selector; without it (test agent), the notice the agent gave.
    const msg = agente.disponivel ? (doTipo && 'aviso' in doTipo ? doTipo.aviso : agente.aviso) : (agente.motivo || tx('O agente não está disponível.'));
    semModelo = Boolean(agente.disponivel && msg);
    $('agente-motivo').hidden = !msg;
    $('agente-motivo').textContent = msg ?? '';
    // Missing model notice (only the owner gets avisoPasso): the button opens the wizard at the step that solves it.
    const passo = agente.disponivel && msg && ['claude', 'deepseek'].includes(agente.avisoPasso) ? agente.avisoPasso : null;
    if (passo) { const b = document.createElement('a'); b.className = 'agente-motivo-acao'; b.href = `/configuracoes?passo=${passo}`; b.textContent = tx('Conectar'); $('agente-motivo').append(' ', b); }
    if (agenteApagado) { $('agente-motivo').textContent = MOTIVO_APAGADO; $('agente-motivo').hidden = false; }
    // Resumes where it stopped, reusing the id: the active conversation returns to the screen.
    skills = await skillsP; // without skills: `/` does not open the list
    hist = { ...(await (resolvido?.lista ?? histP ?? lerHist())), ativa: lerAtiva() };
    // With the tasks chat, the one the address asks or the one open may not come in the list: only then one extra read.
    const faltando = chatLigadoNa(agenteFixo) && [q0.get('abrir'), eraDeTarefa(hist.ativa) && hist.ativa].find(id => id && !hist.itens.some(e => e.id === id));
    if (faltando) { const { itens } = await lerHist(agenteId, true, faltando); if (itens.length) hist.itens = itens; }
    await adotarAndamento(andamentoP);
    const anterior = hist.ativa ? hist.itens.find(e => e.id === hist.ativa) : null;
    if (anterior) mostrar(anterior);
    else {
      conversa = hist.ativa || crypto.randomUUID(); marcarVendo();
      atuais = [];
      // Conversation still without message: choices made before F5 only exist here in the tab.
      const guardadas = lerEscolhas(conversa);
      if (guardadas.projeto) projetoAtual = guardadas.projeto;
      if (guardadas.contaClaude) contaFixa = guardadas.contaClaude;
      if (guardadas.modelo && modelos.length) usarModelo(guardadas.modelo, guardadas.esforco);
    }
    hist.ativa = conversa;
    try { projetos = Object.fromEntries((await projetosP).map(p => [p.slug, { nome: p.nome, icone: p.icone, cor: p.cor, contaClaude: p.contaClaude }])); } catch { /* without projects: everything becomes "no project" on send */ }
    gravarHist(); renderHist(); pintarProjeto();
    // Creation always starts on a new conversation: the open one goes to history.
    const tipo = tipoDeCriacao(location.search), deTela = new URLSearchParams(location.search).get('de');
    const slug = new URLSearchParams(location.search).get('projeto'), abrirId = new URLSearchParams(location.search).get('abrir');
    // Coming from the bell (?abrir=<conversation>): opens the approval request conversation, if in history.
    if (abrirId) {
      // The bell and Team also send ?aprov=<id>&decisao=aceitar|recusar: after opening the conversation, decides via the card
      // (once only, and only with the click noted on the tab; decidirDeFora draws the missing card or says why it did not work).
      const q = new URLSearchParams(location.search), aprov = q.get('aprov'), decisao = q.get('decisao');
      history.replaceState(null, '', enderecoLimpo()); tarefas.abrirCom(abrirId, Number(q.get('tarefa')));
      const achou = hist.itens.some(e => e.id === abrirId), popup = chatLigadoNa(agenteFixo) ? Number(q.get('popup')) : 0;
      // The notice of a task whose chat no longer exists: the board shows the same task.
      if (popup > 0 && !achou) { location.replace(`/quadro?agente=${encodeURIComponent(agenteId)}&tarefa=${popup}`); return; }
      if (popup > 0) popupPedido = popup;
      if (abrirId !== conversa && achou) retomar(abrirId); inicio();
      if (aprov && (decisao === 'aceitar' || decisao === 'recusar') && usarClique(aprov, decisao)) decidirDeFora(abrirId, aprov, decisao);
    }
    else if (tipo) { nova(); abrirCriacao(tipo); } else if (deTela && dados.tela) {
      // Came from a screen: new conversation with its context and that screen's example requests.
      nova(); const t = dados.tela; history.replaceState(null, '', enderecoLimpo());
      if (t.de === 'projeto') { projetoAtual = t.projeto; pintarProjeto(); exemplosGerais = t.chips.map(texto => ({ texto })); pintarExemplos(exemplosGerais); }
      else { telaAtual = { de: t.de, skill: t.skill, pessoa: t.pessoa, selo: t.selo, chips: t.chips }; pintarTela(); }
      inicio(); renderHist();
    } else if (slug && projetos[slug]) {
      // New conversation already on the project; the URL goes back to normal so reloading does not open another.
      nova(); projetoAtual = slug; history.replaceState(null, '', enderecoLimpo()); inicio(); renderHist(); pintarProjeto();
    } else if (new URLSearchParams(location.search).has('nova')) {
      // New conversation from the sidebar, coming from another page: opens on a new conversation and the address goes back to normal.
      nova(); history.replaceState(null, '', enderecoLimpo());
    } else inicio();
    rolar(true);
    trocouConversa();
    paginaPronta = true; lidasNaAbertura = null; lerBolinhas(true); guardarCedo();
    if (popupPedido) { tarefas.abrirPopup(abrirId, popupPedido); popupPedido = 0; }
    apresentar();
  } catch (e) { aberturaFalhou = true; avisar(e.message); }
  controles();
  for (const e of listaHist.querySelectorAll('.hist-esqueleto')) e.remove(); // if opening failed before renderHist
  $('workspace').classList.remove('carregando');
}
// ---- Developer pipeline: a card's conversation (routes in site/server/pipeline.mjs) ----
// With an open card: stage strip on top, question with buttons, spec to approve and actions at the end of the conversation. Sending goes
// to /api/esteira/mensagem. Without an open conversation, on an agent with `esteira`, the field becomes "New request". Model text
// always enters by textContent (renderTexto, elemento) or escaped (pipeline-conversation.mjs); never raw innerHTML.
const timersDeConfirmacao = new Set();
const comentariosDecididos = new Map(); // `number:id` -> { d: comment, decidido: 'atendido' | 'ignorado' }
let caraDaPonta = ''; // what the tip showed on the last paint
let numeroPintado = null; // card of the last strip paint
// The card strip is the steps piece (steps-rail.mjs). The card level is a single button ("Normal" with arrow) on its side; the three
// options open in the slot below. Opening the level closes the step list and the list closes the level. Nodes are only redone when something
// of theirs changes: the 3 s read does not close the list or options, takes no focus and does not restart the dot breathing.
let nivelAberto = false, nivelEnviando = false, nivelNo = null, nivelChave = '', opcoesNo = null, opcoesChave = '';
let passosAbertos = false, linksNo = null, linksChave = '', cancelarNo = null;
const comoNo = (html) => { const t = document.createElement('template'); t.innerHTML = html; return t.content.firstElementChild; };
const encaixe = (nome) => $('faixa-esteira').querySelector(`[data-encaixe="${nome}"]`);
function pintarNivel(foco = null) {
  const n = cardAtual ? nivelDoCard(cardAtual) : null, lado = encaixe('lado'), extra = encaixe('extra'), dentro = encaixe('lista');
  const destino = n?.pode ? lado : dentro; // switchable: button on the strip side; fixed: the "Level: Normal" line in the list
  if (!n || !lado || !dentro) { nivelNo?.remove(); opcoesNo?.remove(); nivelNo = opcoesNo = null; nivelChave = opcoesChave = ''; nivelAberto = nivelEnviando = false; return; }
  const aberto = nivelAberto && n.pode, ativo = document.activeElement;
  const refoco = foco ?? (nivelNo?.contains(ativo) ? 'trocar' : opcoesNo?.contains(ativo) ? ativo.dataset.nivel : null);
  const chaveNivel = [n.valor, n.pode, aberto, nivelEnviando].join();
  if (chaveNivel !== nivelChave || !nivelNo?.isConnected || nivelNo.parentElement !== destino) {
    const novo = comoNo(nivelHtml(n, { aberto, enviando: nivelEnviando, emLinha: true })); // escaped in pipeline-conversation.mjs
    novo.querySelector('.es-nivel-trocar')?.addEventListener('click', () => {
      if (nivelEnviando) return;
      nivelAberto = !nivelAberto; if (nivelAberto) passosAbertos = false;
      pintarFaixa(nivelAberto ? n.valor : 'trocar');
    });
    nivelNo?.remove(); destino.prepend(novo);
    nivelNo = novo; nivelChave = chaveNivel;
  }
  const chaveOpcoes = aberto ? [n.valor, nivelEnviando].join() : '';
  if (chaveOpcoes !== opcoesChave || (aberto && !opcoesNo?.isConnected)) {
    opcoesNo?.remove(); opcoesNo = null;
    if (aberto) {
      opcoesNo = comoNo(opcoesDeNivelHtml(n.valor, { enviando: nivelEnviando }));
      for (const b of opcoesNo.querySelectorAll('.es-nivel-opcao')) b.addEventListener('click', () => escolherNivel(b.dataset.nivel));
      extra.append(opcoesNo);
    }
    opcoesChave = chaveOpcoes;
  }
  if (refoco) (refoco === 'trocar' ? nivelNo.querySelector('.es-nivel-trocar') : opcoesNo?.querySelector(`[data-nivel="${refoco}"]`))?.focus({ preventScroll: true });
}
// The "Plan deliveries" panel below the trail (only with the API list; an old card goes without it). Open on computer, collapsed
// on phone; the person's choice stays per card while the page is open. Only redraws when something changes, so the 3 s read
// does not take focus off the button. Returns the slot of the changes link in the header, or null without panel.
const entregasAbertas = new Map();
let entregasChave = '';
const noCelular = () => matchMedia('(max-width: 779px)').matches;
function pintarEntregas(c) {
  const sec = $('entregas-card'), numero = c?.card?.numero;
  if (!entregasAbertas.has(numero)) entregasAbertas.set(numero, !noCelular());
  const html = c ? entregasHtml(c.entregas, { aberto: entregasAbertas.get(numero), repo: c.card.repo }) : '';
  const chave = `${numero}|${html}`;
  if (chave !== entregasChave) {
    const tinhaFoco = sec.contains(document.activeElement) && document.activeElement.classList.contains('en-abre');
    // The changes link that was in the header leaves along; pintarFaixa puts it again (linksNo disconnected).
    sec.innerHTML = html; entregasChave = chave; sec.hidden = !html; // escaped in pipeline-conversation.mjs
    if (tinhaFoco) sec.querySelector('.en-abre')?.focus({ preventScroll: true });
  }
  return html ? sec.querySelector('[data-encaixe="entregas-lado"]') : null;
}
$('entregas-card').addEventListener('click', (e) => {
  const b = e.target.closest('.en-abre'), numero = cardAtual?.card?.numero;
  if (!b || numero == null) return;
  entregasAbertas.set(numero, b.getAttribute('aria-expanded') !== 'true'); pintarFaixa();
});
// The card steps piece: steps, situation (color and text), "In <place>", the changes link beside and Cancel card at the list foot.
// Below the trail, the line "Doing delivery 3 of 5 · Stage 5 of 8" and the deliveries panel; the changes link goes to the
// panel header when it exists.
function pintarFaixa(foco = null) {
  const faixa = $('faixa-esteira'), c = cardAtual, sub = $('faixa-sub');
  if (!c) { montarPassos(faixa, {}); nivelNo = opcoesNo = linksNo = cancelarNo = null; linksChave = ''; passosAbertos = false; pintarNivel(); sub.hidden = true; pintarEntregas(null); return; }
  const { card, arquivos } = c, { situacao, rotulo } = situacaoDoCard(c), lugar = ondeDoCard(card);
  const passos = passosDoCard(c.etapas, arquivos).map((p) => (situacao === 'pronto' ? { ...p, estado: 'feita' } : p));
  const nos = montarPassos(faixa, {
    id: 'passos-card', passos, situacao, rotulo, aberto: passosAbertos, linkAberto: arquivoAberto,
    onde: lugar.texto ? { frase: tx`Em ${lugar.texto}`, dica: lugar.dica } : { frase: tx('Lugar a escolher'), dica: tx('Onde este pedido vai ser feito') },
  }, {
    aoAlternar: (aberto) => { passosAbertos = aberto; if (aberto) nivelAberto = false; pintarFaixa(); },
    aoLink: (chave) => {
      arquivoAberto = arquivoAberto === chave ? null : chave; pintarEsteira();
      if (arquivoAberto) $('esteira-ponta').querySelector('.es-arquivo')?.scrollIntoView({ block: 'nearest' });
    },
  });
  if (!nos) { pintarNivel(); sub.hidden = true; pintarEntregas(null); return; }
  pintarNivel(foco);
  const linha = linhaDoTopo(passos, c.entregas);
  if (sub.textContent !== linha) sub.textContent = linha;
  sub.hidden = !linha;
  const ladoDoPainel = pintarEntregas(c);
  // The changes link stays in view with the list closed. The short text is the phone one; the accessible name is always the long one (aria-label).
  const url = urlDaPr(card.pr);
  const destino = ladoDoPainel ?? nos.lado;
  const icone = !ladoDoPainel && Boolean(nivelDoCard(c)?.pode), chaveLink = `${url ?? ''}|${icone}`; // switchable level and link together: the link becomes just the icon
  if (linksNo?.isConnected && linksNo.parentElement !== destino) destino.append(linksNo);
  if (chaveLink !== linksChave || (url && !linksNo?.isConnected)) {
    linksNo?.remove(); linksNo = null; linksChave = chaveLink;
    if (url) {
      const a = elemento('a', undefined, `es-link es-link-pr${icone ? ' es-link-icone' : ''}`); a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.setAttribute('aria-label', tx('Ver as mudanças'));
      const longo = elemento('span', tx('Ver as mudanças'), 'es-link-longo'), curto = elemento('span', tx('Mudanças'), 'es-link-curto'); curto.setAttribute('aria-hidden', 'true');
      const seta = comoNo('<svg class="es-link-svg" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M7 17 17 7M9 7h8v8"/></svg>');
      a.append(longo, curto, seta); destino.append(a); linksNo = a;
    }
  }
  // Cancel card lives at the list foot, far from the conversation: in it, it looked like an agent reply. One button per card, so the
  // confirmation request (two taps) does not vanish when the card updates.
  const cancelavel = card.estado !== 'feito' && card.estado !== 'cancelado';
  if (!cancelavel) { cancelarNo?.remove(); cancelarNo = null; }
  else if (!cancelarNo) cancelarNo = botaoConfirmado(tx('Cancelar card'), tx('Confirmar: cancelar o card?'), 'es-link es-cancelar', () => agirNoCard('/api/esteira/cancelar'));
  if (cancelarNo && !cancelarNo.isConnected) nos.pe.append(cancelarNo);
}
// The open card effort: writes on the server and counts from the next stage. Refused, the selector goes back to the card's.
let esforcoEnviando = false;
async function trocarEsforcoDoCard(valor) {
  const c = cardAtual; if (!c?.card) return;
  const outro = () => cardAtual?.card.numero !== c.card.numero;
  if (esforcoEnviando || valor === c.card.esforco) { chaveDaEsteira = ''; pintarModeloDaEsteira(); return; }
  esforcoEnviando = true;
  try {
    const r = await pedir('/api/esteira/esforco', { numero: c.card.numero, esforco: valor });
    if (outro()) return;
    $('chat-erro').hidden = true;
    c.card.esforco = typeof r?.card?.esforco === 'string' ? r.card.esforco : valor;
    await atualizarCard(true);
  } catch (e) { if (!outro()) erroDoChat(e.message); }
  finally { esforcoEnviando = false; }
  if (!outro()) { chaveDaEsteira = ''; pintarModeloDaEsteira(); }
}
async function escolherNivel(valor) {
  const c = cardAtual; if (!c || nivelEnviando) return;
  const outro = () => cardAtual?.card.numero !== c.card.numero; // switched card midway: the result does not touch what is on screen
  if (valor === c.nivel) { nivelAberto = false; pintarNivel('trocar'); return; }
  nivelEnviando = true; pintarNivel();
  try { await pedir('/api/esteira/nivel', { numero: c.card.numero, nivel: valor }); if (outro()) return; $('chat-erro').hidden = true; nivelAberto = false; nivelEnviando = false; await atualizarCard(true); }
  catch (e) { if (outro()) return; erroDoChat(e.message); nivelEnviando = false; }
  if (outro()) return;
  pintarNivel(nivelAberto ? valor : 'trocar');
}
document.addEventListener('keydown', (e) => {
  if (!nivelAberto || !(nivelNo || opcoesNo)) return;
  if (e.key === 'Escape') { e.preventDefault(); nivelAberto = false; pintarNivel('trocar'); return; }
  const alvo = e.target.closest?.('.es-nivel-opcao'), passo = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
  if (!alvo || !passo) return;
  e.preventDefault();
  const l = [...opcoesNo.querySelectorAll('.es-nivel-opcao')]; l[(l.indexOf(alvo) + passo + l.length) % l.length].focus({ preventScroll: true });
});
const blocosEscolhidos = new Map(); // `number:stage:round` -> { aberto, todos }: what the person did with QA and Review
let planoEscolhido = null; // { numero, aberto }: what the person did with the plan's <details>; only counts for the same card
// `pedindoMudanca`: false, or the stage the change request returns to ('produto' or 'design').
let cardAtual = null, relogioCard = null, assinaturaCard = '', atualizadoDoCard = null, respostasDoCard = null, arquivoAberto = null, pedindoMudanca = false;
const cartoes = new Set(); // conversations that are a card's: the server writes their messages, the page does not save
// An agent-with-pipeline conversation: 'carregando' until the card GET returns, 'erro' if it failed (not 404), 'nao' on 404.
// While not 'nao', sending never falls on the common route: it would push to the default branch without PR (final review, I2).
const situacaoCard = new Map();
const AVISO_CARD_CARREGANDO = tx('Ainda conferindo se esta conversa é de um card. Tente de novo em instantes.');
const AVISO_CARD_ERRO = tx('Não consegui conferir se esta conversa é de um card. Tente de novo.');
const ESTADOS_PARADOS = new Set(['feito', 'cancelado', 'spec-para-aprovar', 'pr-pronta', 'conferir', 'travou']);
// Every agent with the `esteira` block (object) is in pipeline mode; the pre-11 Dec `repos` no longer counts.
const esteiraDoAgente = () => (agenteFixo?.esteira && typeof agenteFixo.esteira === 'object' && !Array.isArray(agenteFixo.esteira) ? agenteFixo.esteira : null);
const modoNovoPedido = () => Boolean(esteiraDoAgente() && !chatDeTarefas() && !cardAtual && atuais.length === 0 && !somenteLeitura && !agenteApagado);
// Card model and effort: chosen on New request; in the card conversation, those written at creation, locked. The New request
// models come from GET /api/esteira/opcoes, once per page; until then, the Claude Code ones the conversation selector already has.
let opcoesDaEsteira = null, opcoesPedidas = false, escolhaDoPedido = { modelo: null, esforco: null }, chaveDaEsteira = '';
// Without a terminal the Developer does not run: the server sentence says how to turn it on in this installation, with the command (when there is one) to copy.
function mostrarSemAcesso() {
  const [, frase, comando] = /^([\s\S]+?: )((?:node|docker) [\s\S]+)$/.exec(opcoesDaEsteira.semAcesso) ?? [null, opcoesDaEsteira.semAcesso];
  erroDoChat(frase);
  if (!comando) return;
  const linha = elemento('span', undefined, 'cv-comando'), copiar = botaoCopiar(comando); copiar.setAttribute('aria-label', tx('Copiar'));
  linha.append(elemento('code', comando), copiar); $('chat-erro').append(linha);
}
async function pedirOpcoesDaEsteira() {
  opcoesPedidas = true;
  try { opcoesDaEsteira = await pedir('/api/esteira/opcoes', undefined, undefined, { junto: true }); } catch { return; } // without options, the conversation selector ones stay
  if (opcoesDaEsteira?.semAcesso && atuais.length === 0) mostrarSemAcesso();
  pintarModeloDaEsteira();
}
// With the server selector, the New request list is the same as this agent's selector (seletorDoTipo); old server, the pipeline one.
const modelosDaEsteira = (noMenu = false) => (!seletorDoServidor && Array.isArray(opcoesDaEsteira?.modelos) ? opcoesDaEsteira.modelos : noMenu ? modelosNoMenu : modelos)
  .filter(m => ehClaudeCode(m?.ref) && Array.isArray(m.esforcos));
function escolherNaEsteira() {
  const doCard = cardAtual?.card;
  if (doCard) { modeloAtual = ehClaudeCode(doCard.modelo) ? doCard.modelo : CLAUDE_CODE; esforcoAtual = doCard.esforco ?? null; return; }
  if (!modoNovoPedido()) { modeloAtual = CLAUDE_CODE; esforcoAtual = 'high'; return; }
  const lista = modelosDaEsteira(), livres = lista.filter(x => !avisoDoModelo(x));
  const lemb = escolhaDoPedido.modelo ? null : escolhaLembrada(preferencias.escolhas, chaveDaEscolha(), livres), pedido = lemb ? { modelo: lemb.modelo, esforco: lemb.esforco } : escolhaDoPedido;
  const escolhido = acharModelo(livres, pedido.modelo);
  const m = escolhido ?? livres.find(x => x.ref === CLAUDE_CODE) ?? livres[0] ?? lista.find(x => x.ref === CLAUDE_CODE) ?? lista[0];
  modeloAtual = escolhido ? pedido.modelo : m?.ref ?? CLAUDE_CODE;
  esforcoAtual = m?.esforcos.includes(pedido.esforco) ? pedido.esforco : m?.padrao ?? 'high';
}
// What the selector shows in pipeline mode: null hides. The card only takes what it wrote (the name comes from the server).
function seletorDaEsteira() {
  const doCard = cardAtual?.card;
  if (doCard) {
    const ref = doCard.modelo ?? CLAUDE_CODE;
    // Open card: its model's efforts, to switch midway (POST /api/esteira/esforco). Closed, only the written one.
    const livre = doCard.podeTrocarEsforco === true && Array.isArray(doCard.esforcos) && doCard.esforcos.length > 1 && doCard.esforcos.includes(doCard.esforco);
    return { lista: [{ ref, nome: doCard.modeloNome ?? modelos.find(m => m.ref === ref)?.nome ?? tx('Claude') }], valor: ref, esforcos: livre ? doCard.esforcos : doCard.esforco ? [doCard.esforco] : [], fixo: true, esforcoLivre: livre };
  }
  if (!modoNovoPedido()) return null;
  const lista = modelosDaEsteira(true);
  return { lista, valor: modeloAtual, esforcos: acharModelo(lista, modeloAtual)?.esforcos ?? [], fixo: false };
}
// Runs on each controles() (each key): only repaints when card, mode or choice change.
function pintarModeloDaEsteira() {
  if (!opcoesPedidas && chatDeTarefas() && atuais.length === 0) pedirOpcoesDaEsteira(); // in the tasks chat with nothing said, only for the sentence of no terminal
  if (!comEsteira()) { chaveDaEsteira = ''; return; }
  if (!opcoesPedidas && modoNovoPedido()) pedirOpcoesDaEsteira();
  escolherNaEsteira();
  const doCard = cardAtual?.card;
  const chave = JSON.stringify([doCard ? [doCard.numero, doCard.modelo, doCard.esforco, doCard.modeloNome, doCard.esforcos ?? null, doCard.podeTrocarEsforco === true] : null, modoNovoPedido(), modeloAtual, esforcoAtual, opcoesDaEsteira?.modelos ?? null, modelos.length]);
  if (chave === chaveDaEsteira) return;
  chaveDaEsteira = chave;
  pintarModelo();
}
// Only GitHub links become links; anything else the server sends stays without href.
function urlDaPr(pr) {
  try { const u = new URL(pr); return u.protocol === 'https:' && u.hostname === 'github.com' ? u.href : null; } catch { return null; }
}
function botaoDeAcao(texto, classe, aoClicar) {
  const b = elemento('button', texto, classe); b.type = 'button'; b.addEventListener('click', aoClicar); return b;
}
// Irreversible action (main, cancel): the first click asks confirmation on the button for 5 s; only the second acts.
function botaoConfirmado(texto, confirmar, classe, aoConfirmar) {
  let timer = null;
  const b = botaoDeAcao(texto, classe, () => {
    if (timer) { clearTimeout(timer); timersDeConfirmacao.delete(timer); timer = null; aoConfirmar(); return; }
    b.textContent = confirmar; b.classList.add('confirmando');
    timer = setTimeout(() => { timersDeConfirmacao.delete(timer); timer = null; b.textContent = texto; b.classList.remove('confirmando'); }, 5000);
    timersDeConfirmacao.add(timer);
  });
  return b;
}
// Keeps what the person already marked or wrote on the question (and change request) so the read repaint does not erase.
function estadoDosCampos() {
  const campos = [...$('esteira-ponta').querySelectorAll('.es-mudanca textarea, .es-discorda input')];
  return { numero: numeroPintado, valores: campos.map(c => ({ n: c.name || 'mudanca', v: c.value, marcado: c.checked, t: c.type })) };
}
function restaurarCampos(antes, raiz) {
  for (const c of raiz.querySelectorAll('.es-mudanca textarea, .es-discorda input')) {
    const nome = c.name || 'mudanca';
    for (const x of antes.valores) {
      if (x.n !== nome) continue;
      if (c.type === 'radio' || c.type === 'checkbox') { if (x.marcado && x.v === c.value) c.checked = true; }
      else if (x.v && !c.value) c.value = x.v;
    }
  }
}
// Inside a card, who the agent is fits on the top line: the conversation gains the big header's height.
function acomodarCabeca(noCard) {
  const pane = $('painel-chat'), cab = $('cabeca-agente');
  if (pane.classList.contains('com-card') === noCard) return;
  pane.classList.toggle('com-card', noCard);
  if (noCard) $('tamanho').before(cab); else $('faixa-esteira').before(cab);
}
// The QA and Review reports stay in the conversation at the time they came out: enter before the first newer speech. With nothing
// newer, right before the tip (and the live bubble). Without time (old card), enter before the first owner message
// after the agent's last speech. Always children of the conversation, never of the tip, which keeps only what asks an action.
function porNaHora(novo, quando, chave) {
  const c = $('conversa'), ponta = $('esteira-ponta'), vivo = emCurso.get(conversa)?.pendente;
  // The same report of the previous paint (same key) is the same element, updated in place.
  const hora = quando ? Date.parse(quando) : NaN;
  novo.classList.add('es-relatorio');
  if (Number.isFinite(hora)) novo.dataset.quando = String(hora);
  const velho = relatoriosVelhos.get(chave); relatoriosVelhos.delete(chave);
  const bloco = velho ? noLugar(velho, novo) : novo; bloco._lugar = chave;
  const falas = [...c.querySelectorAll(':scope > .cv-msg')];
  let antes;
  // Already placed blocks (QA, Review, progress lines) also have time: what arrives enters in the right order among them.
  if (Number.isFinite(hora)) antes = [...c.querySelectorAll(':scope > .cv-msg, :scope > .es-relatorio[data-quando]')].find(m => m !== bloco && Number(m.dataset.quando ?? -1) > hora);
  else {
    const ultima = falas.findLastIndex(m => m.classList.contains('assistant') && !m.classList.contains('pending') && !m.classList.contains('digitando'));
    antes = falas.slice(ultima + 1).find(m => m.classList.contains('user'));
  }
  // The live bubble has no time. Without a newer speech, the block stays before it, unless a speech is already after it
  // (a message sent with the stage running enters below the bubble).
  const vivoNoFim = vivo?.isConnected && !falas.some(m => m.dataset.quando !== undefined && (vivo.compareDocumentPosition(m) & Node.DOCUMENT_POSITION_FOLLOWING));
  return porNoLugar(bloco, chave, antes ?? (vivoNoFim ? vivo : ponta));
}
// The previous paint's reports, by key: what the repaint does not put again leaves at its end (desenharEsteira).
let relatoriosVelhos = new Map();
// Puts `el` before `ref`, unless it is already there: between the two can only be what does not count for order (the time between
// speeches, another report without time). Moving removes the element from screen and puts it again, so only what is out of place moves.
const ORDEM_DA_CONVERSA = ':scope > .cv-msg, :scope > .es-relatorio[data-quando], :scope > .es-eco, #esteira-ponta';
function porNoLugar(novo, chave, ref) {
  const c = $('conversa'), velho = relatoriosVelhos.get(chave); relatoriosVelhos.delete(chave);
  const el = velho && velho !== novo ? noLugar(velho, novo) : novo; el._lugar = chave;
  let n = el.parentNode === c ? el.nextElementSibling : null;
  while (n && n !== ref && !n.matches(ORDEM_DA_CONVERSA)) n = n.nextElementSibling;
  if (el.parentNode !== c || n !== ref) c.insertBefore(el, ref);
  return el;
}
// The on-screen element receives the new drawing without leaving it: equal, nothing changes (not even inside); different, attributes and
// content become the new one's, with its listeners. Focus (and cursor) inside returns to the same place; what was
// typed, marked, opened or closed already comes in the new drawing (estadoDosCampos, planoEscolhido, blocosEscolhidos).
function noLugar(velho, novo) {
  if (velho === novo || velho.isEqualNode(novo)) return velho;
  const foco = velho !== document.activeElement && velho.contains(document.activeElement) ? document.activeElement : null, caminho = [];
  for (let n = foco; n && n !== velho; n = n.parentElement) caminho.unshift([...n.parentElement.children].indexOf(n));
  const cursor = foco?.matches('textarea, input[type=text]') ? [foco.selectionStart, foco.selectionEnd, foco.selectionDirection] : null;
  for (const a of [...velho.attributes]) if (!novo.hasAttribute(a.name)) velho.removeAttribute(a.name);
  for (const a of novo.attributes) if (velho.getAttribute(a.name) !== a.value) velho.setAttribute(a.name, a.value);
  velho.replaceChildren(...novo.childNodes);
  if (foco) {
    const mesmo = caminho.reduce((n, i) => n?.children[i], velho);
    if (mesmo?.tagName === foco.tagName && mesmo.className === foco.className) { mesmo.focus({ preventScroll: true }); if (cursor) mesmo.setSelectionRange(...cursor); }
  }
  return velho;
}
// Repainting the card does not touch what the person is reading: the first speech in view stays at the same height. At the end of the conversation there is nothing
// to keep: who is there stays there.
function pintarEsteira() {
  const c = $('conversa'), noFim = segueOFim(), { top: topo, bottom: fundo } = c.getBoundingClientRect();
  const ancora = noFim ? null : [...c.querySelectorAll(':scope > .cv-msg')].find(m => { const r = m.getBoundingClientRect(); return r.bottom > topo + 1 && r.top < fundo; });
  const y = ancora?.getBoundingClientRect().top;
  desenharEsteira(); pintarSeparadores(); // time separators enter before measuring, otherwise reading jumps
  if (ancora?.isConnected) c.scrollTop += ancora.getBoundingClientRect().top - y;
  completarTraces(); // the stage that just ended gets the Trace on its last speech
}
function desenharEsteira() {
  const c = cardAtual, faixa = $('faixa-esteira'), ponta = $('esteira-ponta');
  acomodarCabeca(Boolean(c)); tarefas.modo(chatDeTarefas());
  if (esteiraDoAgente()) pintarEstadoClaudeCode(); // the selector account: the card's (locked) or the conversation's
  const antes = estadoDosCampos();
  // The keyboard-focused option stays focused when the card updates by itself.
  const focada = ponta.contains(document.activeElement) && document.activeElement.matches('.es-opcao') ? document.activeElement.dataset.chave : null;
  // Focus the repaint would erase: the change field (with cursor), the button opening it or the plan summary.
  const ativo = document.activeElement;
  antes.grupo = ativo?.classList?.contains('es-andamento-mais') ? ativo.dataset.grupo : null;
  const focoNaPonta = ponta.contains(ativo) ? (ativo.matches('.es-mudanca textarea') ? { campo: true, ini: ativo.selectionStart, fim: ativo.selectionEnd } : ativo.dataset?.mudar ? { mudar: ativo.dataset.mudar } : ativo.matches('.es-plano > summary') ? { resumo: true } : null) : null;
  // Armed confirmation buttons on one card do not pass to another; fields only pass within the same card.
  if (numeroPintado !== (c?.card.numero ?? null)) { for (const x of timersDeConfirmacao) clearTimeout(x); timersDeConfirmacao.clear(); pedindoMudanca = false; planoEscolhido = null; antes.valores = []; nivelAberto = nivelEnviando = passosAbertos = false; cancelarNo = linksNo = null; }
  numeroPintado = c?.card.numero ?? null;
  faixa.hidden = !c;
  // What the repaint puts: the tip pieces (in order) and reports in the conversation (each at its time, porNaHora). Nothing is
  // erased first: what continues stays the same element (card 21: the 3 s repaint flashed tip, reports and echoes).
  const naPonta = [], poe = (chave, el) => naPonta.push([chave, el]);
  relatoriosVelhos = new Map([...$('conversa').querySelectorAll(':scope > .es-relatorio, :scope > .es-eco')].map(x => [x._lugar ?? x, x]));
  if (!c) { for (const x of [...ponta.children, ...relatoriosVelhos.values()]) x.remove(); relatoriosVelhos = new Map(); ponta.hidden = true; pintarFaixa(); controles(); return; }
  const { card, arquivos, perguntaAberta } = c;
  pintarFaixa();
  // What the pipeline said about the work (stage lines, notices it solved by itself, QA and Review) goes into the
  // work blocks; outside them only what found no block (the conversation still without any).
  const soltos = porNosBlocos(c, { pintando: true }), solto = (tipo, texto) => soltos.some(x => x.tipo === tipo && (texto === undefined || x.texto === texto));
  // Card notices asking the owner (missing skill, gh permission, ambiguous repo, account): already masked, without repeating.
  const avisos = (Array.isArray(c.avisos) ? c.avisos : []).filter(a => typeof a?.texto === 'string' && a.texto && (!a.interno || solto('aviso', a.texto)));
  if (avisos.length) {
    const caixa = elemento('section', undefined, 'es-avisos'), lista = elemento('ul', undefined, 'es-avisos-lista');
    caixa.setAttribute('aria-label', tx('Avisos do card'));
    // Without frame: one yellow line each, right below the work block (or stage summary).
    for (const a of avisos) { const li = elemento('li'); li.append(icone('aviso', ''), elemento('span', a.texto)); lista.append(li); }
    caixa.append(elemento('h3', tx('Avisos'), 'visually-hidden'), lista); poe('avisos', caixa);
  }
  if (arquivoAberto && arquivos?.[arquivoAberto]) {
    const caixa = elemento('section', undefined, 'es-caixa es-arquivo'); caixa.setAttribute('aria-label', `${arquivoAberto}.md`);
    renderTexto(caixa, arquivos[arquivoAberto]); poe(`arquivo:${arquivoAberto}`, caixa);
  }
  // Stuck on the undo question: it says what happened itself and is the action (Resume, which counts as Undo, gets out of the way).
  const travouPergunta = card.estado === 'travou' && temPerguntaAberta(conversa);
  // Stopped by the owner: the conversation's "Stopped on request" already tells; below only Resume stays.
  if (card.estado === 'travou' && !card.parado && !travouPergunta) poe('travou', elemento('p', tx`Travou: ${card.motivo || tx('sem motivo registrado')}`, 'es-aviso'));
  // QA, Review and Security: the card files already read by the server; HTML comes escaped from pipeline-conversation.mjs.
  const html = (trecho) => { if (!trecho) return null; const t = document.createElement('template'); t.innerHTML = trecho; return t.content.firstElementChild; };
  // Open or closed and "See all" are the person's choice, kept per card, stage and round: the 3 s repaint does not undo it,
  // and the new round (with failure) starts from the default.
  const chaveDe = (etapa) => `${card.numero}:${etapa}:${c.relatorios?.[{ qa: 'rodadaQa', review: 'rodadaReview', seguranca: 'rodadaSeguranca' }[etapa]] ?? 1}`;
  const doQa = html(qaHtml({ criterios: c.criterios, prints: c.prints, numero: card.numero, ...blocosEscolhidos.get(chaveDe('qa')) }));
  const doReview = html(achadosHtml(c.achados, { existe: Boolean(arquivos?.review), ...blocosEscolhidos.get(chaveDe('review')) }));
  const daSeguranca = html(achadosHtml(c.achadosSeguranca, { existe: Boolean(arquivos?.seguranca), etapa: 'seguranca', ...blocosEscolhidos.get(chaveDe('seguranca')) }));
  const relatorios = [['qa', doQa], ['review', doReview], ['seguranca', daSeguranca]];
  for (const [etapa, bloco] of relatorios) {
    const chave = chaveDe(etapa), det = bloco?.querySelector('details'); if (!det) continue;
    det.querySelector('summary').addEventListener('click', () => blocosEscolhidos.set(chave, { ...blocosEscolhidos.get(chave), aberto: !det.open }));
    det.querySelector('[data-ver-todos]')?.addEventListener('click', () => { blocosEscolhidos.set(chave, { aberto: true, todos: true }); pintarEsteira(); $('conversa').querySelector(`.es-${etapa} summary`)?.focus({ preventScroll: true }); });
  }
  // A running stage is not a block (the live card already shows): only the previous round's, which has a time, stays in its place. With a work
  // block in the conversation, the result goes into it (porNosBlocos) and there is no loose card.
  for (const [etapa, bloco] of relatorios) {
    const hora = c.relatorios?.[etapa], rodando = c.etapas?.some(e => e.etapa === etapa && e.estado === 'agora');
    if (bloco && !(rodando && !hora) && (solto(etapa) || !hora)) porNaHora(bloco, hora, etapa);
  }
  pintarAndamento(c, (l) => !linhaDeEtapa(l) || solto('linha', l.texto));
  // Third-party comments on the PR: text enters escaped (pipeline-conversation.mjs). Decided, the block stays with "Addressed" or "Ignored"
  // until the card switches screens, even after the next read no longer lists it as pending.
  const doCard = [...comentariosDecididos].filter(([k]) => k.startsWith(`${card.numero}:`)).map(([, v]) => v);
  const pendentes = (Array.isArray(c.comentarios) ? c.comentarios : []).filter(x => !comentariosDecididos.has(`${card.numero}:${x.id}`));
  if (pendentes.length || doCard.length) {
    const caixa = elemento('section', undefined, 'es-caixa es-comentarios'); caixa.setAttribute('aria-label', tx('Comentários no GitHub'));
    caixa.append(elemento('h3', tx('Comentários no GitHub'), 'es-titulo'));
    for (const x of [...pendentes.map(d => ({ d, decidido: null })), ...doCard]) {
      const b = html(comentarioHtml(x.d, { decidido: x.decidido }));
      b.addEventListener('click', async e => {
        const botao = e.target.closest('button[data-acao]'); if (!botao) return;
        if (await agirNoCard('/api/esteira/comentario', { id: x.d.id, acao: botao.dataset.acao })) { comentariosDecididos.set(`${card.numero}:${x.d.id}`, { d: x.d, decidido: botao.dataset.acao === 'atender' ? 'atendido' : 'ignorado' }); pintarEsteira(); }
      });
      caixa.append(b);
    }
    poe('comentarios', caixa);
  }
  if (card.estado === 'travou' && Array.isArray(c.discordancias) && c.discordancias.length) {
    const caixa = elemento('section', undefined, 'es-caixa'); caixa.setAttribute('aria-label', tx('Achados em discordância'));
    caixa.append(elemento('h3', tx('O Dev discorda destes achados'), 'es-titulo'));
    for (const d of c.discordancias) {
      const f = html(discordanciaHtml(d));
      if (antes.numero === card.numero) restaurarCampos(antes, f);
      f.addEventListener('click', e => {
        const b = e.target.closest('button[data-decisao]'); if (!b) return;
        const texto = f.querySelector('input').value.trim();
        agirNoCard('/api/esteira/decidir', { achado: d.achado, decisao: b.dataset.decisao, ...(texto && { texto }) });
      });
      caixa.append(f);
    }
    poe('discordancias', caixa);
  }
  if (card.estado === 'travou' && c.podeRetomar && !travouPergunta) {
    const f = html(retomarHtml());
    f.querySelector('button').addEventListener('click', () => agirNoCard('/api/esteira/retomar', {}));
    poe('retomar', f);
  }
  if (card.estado === 'cancelado') poe('cancelado', elemento('p', tx('Card cancelado.'), 'es-nota'));
  if (card.estado === 'feito') poe('feito', elemento('p', tx('Card concluído.'), 'es-nota'));
  // With the stage on screen (emCurso), its card already shows the work.
  // Without an agent stage on screen, the server phase (tests, PR, main) is also work: its card takes the place of "Starting…".
  const espera = emCurso.has(conversa) ? null : esperaDoCard(card), fase = emCurso.has(conversa) || ['volta', 'vez'].includes(espera?.tipo) ? null : faseViva(c.fase);
  // The "thinking" of the speech the owner just sent already says the agent started: "Starting…" does not enter along. When the card
  // says something else (server phase, the return time, a question), it takes its place.
  const pensando = pensandoDoCard.get(conversa)?.el;
  if (pensando && (!pensando.isConnected || fase || ['volta', 'vez'].includes(espera?.tipo) || temPerguntaAberta(conversa))) tirarPensandoDoCard(conversa);
  const comPensando = pensandoDoCard.has(conversa);
  if (fase) poe('fase', falaDaFase(fase)); else if (espera?.tipo === 'vez') poe(`espera:vez:${espera.desde}:${espera.texto}`, falaDaVez(espera)); else if (espera && !(comPensando && espera.tipo === 'trabalhando')) poe(`espera:${espera.tipo}`, falaDeEspera(espera));
  // Stopped by account (limit or expired login): the switch stays right below the notice.
  if (card.contaParada && card.podeTrocarConta) {
    const linha = elemento('div', undefined, 'es-acoes es-troca-conta');
    const troca = botaoDeAcao(tx('Trocar a conta'), 'primary-button', () => abrirContas(troca, card, (rota, corpo) => agirNoCard(`/api/esteira/${rota}`, corpo)));
    troca.setAttribute('aria-haspopup', 'menu'); linha.append(troca); poe('troca-conta', linha);
  }
  // The answered question stays where its speeches will enter (before the live steps, which keep working), until they
  // reach the conversation.
  const eco = respondida?.numero === card.numero ? respondida : null, aberta = temPerguntaAberta(conversa) && perguntaAberta.id !== eco?.aberta.id ? perguntaAberta : null;
  const falasAntes = falasNaPonta; falasNaPonta = new Set();
  if (eco) { const vivo = emCurso.get(conversa)?.pendente; porNoLugar(ecoDaPergunta(card, eco, falasAntes), 'eco', vivo?.isConnected ? vivo : ponta); }
  if (aberta) poe(`pergunta:${aberta.id}`, pintarPergunta(card, aberta, respostasDaPergunta(aberta), falasAntes));
  if (card.estado === 'spec-para-aprovar') {
    // An agent speech, without box: the screen thumbnail (click opens whole, in another tab), the decision and plan in a <details>, open only when there is no screen.
    const comTela = arquivos?.design === true;
    const bloco = elemento('section', undefined, 'es-conversa es-aprovacao'); bloco.setAttribute('aria-label', comTela ? tx('Tela e plano para aprovar') : tx('Plano para aprovar'));
    const { fala, corpo } = falaDoAgente(comTela ? tx('A tela está pronta. Dá uma olhada e me diz se posso fazer.') : tx('O plano está pronto. Posso fazer?'));
    const caixa = elemento('div', undefined, 'es-decidir'); corpo.append(caixa);
    if (comTela) caixa.append(html(designHtml(card.numero, arquivos.designVersao))); // escaped in pipeline-conversation.mjs
    const plano = elemento('details', undefined, 'es-plano'), resumo = elemento('summary', card.noChat ? tx('O que vai ser feito') : tx('Ver o plano'));
    plano.open = planoEscolhido?.numero === card.numero ? planoEscolhido.aberto : !comTela;
    resumo.addEventListener('click', () => { planoEscolhido = { numero: card.numero, aberto: !plano.open }; });
    const spec = elemento('div', undefined, 'es-spec'); renderTexto(spec, arquivos?.spec || tx('O plano ainda não está na pasta do card.'));
    plano.append(resumo, spec);
    // Opening or swapping the field does not repaint the tip: text and open plan stay as they are.
    const mudar = (etapa) => { pedindoMudanca = pedindoMudanca === etapa ? false : etapa; campoDeMudanca(caixa, comTela); };
    const pedido = (texto, etapa) => { const b = botaoDeAcao(texto, 'es-secundario', () => mudar(etapa)); b.dataset.mudar = etapa; return b; };
    if (comTela) { const linha = elemento('div', undefined, 'es-acoes'); linha.append(pedido(tx('Mudar o plano'), 'produto')); plano.append(linha); }
    const acoes = elemento('div', undefined, 'es-acoes');
    // One born in chat is approved in the popup, where everything the Dev gets is; from here, only the way to it.
    const aprovar = card.noChat ? botaoDeAcao(tx('Ver o plano'), 'primary-button', () => verNoPopup(card, aprovar))
      : botaoDeAcao(tx('Aprovar'), 'primary-button', () => agirNoCard('/api/esteira/aprovar', c.plano ? { versao: c.plano.versao } : {}));
    acoes.append(aprovar, comTela ? pedido(tx('Mudar a tela'), 'design') : pedido(tx('Pedir mudança'), 'produto'));
    // With screen, the plan is the detail: goes in the row, after buttons. Without screen, it is what is read: comes before the decision.
    if (comTela) acoes.append(plano); else caixa.append(plano);
    caixa.append(acoes);
    bloco.append(fala); poe('aprovacao', bloco);
    campoDeMudanca(caixa, comTela, antes);
  }
  const gasto = card.estado === 'pr-pronta' || card.estado === 'feito' ? linhaDeGasto(c.gasto, { tecnico: tecnicoLigado() }) : null;
  if (gasto) poe('gasto', elemento('p', gasto, 'es-gasto'));
  const barreira = card.estado === 'feito' ? linhaDeBarreira(c.barrou) : '';
  if (barreira) poe('barreira', elemento('p', barreira, 'es-gasto'));
  const botoes = elemento('div', undefined, 'es-acoes');
  // Without the button, why: the same lines of the chat card and popup.
  if (card.estado === 'pr-pronta' && c.aceitaMain && !c.podeMandarNaMain) linhasDoEnvio(c).forEach((p, i) => poe(`envio-${i}`, p));
  if (card.estado === 'pr-pronta' && c.podeMandarNaMain) botoes.append(botaoConfirmado(tx('Mandar na main'), tx('Confirmar: mandar na main?'), 'es-secundario', () => agirNoCard('/api/esteira/main', { commit: c.prCommit })));
  if (card.estado === 'conferir') botoes.append(botaoDeAcao(tx('Conferido'), 'primary-button', () => agirNoCard('/api/esteira/conferido')));
  if (botoes.childElementCount) poe('botoes', botoes);
  // The tip and reports already there stay the same elements: the equal does not change, the different changes in place, what vanished leaves.
  const postos = reconciliar(ponta, naPonta, { chave: ([k]) => k, criar: ([, el]) => el, atualizar: (velho, [, el]) => noLugar(velho, el) });
  for (const x of [...ponta.children]) if (!postos.includes(x)) x.remove();
  for (const x of relatoriosVelhos.values()) x.remove();
  relatoriosVelhos = new Map();
  ponta.hidden = ponta.childElementCount === 0;
  // Entry only animates what is new: the card updates on each step, and repainting the same thing cannot look like change.
  const cara = JSON.stringify([card.numero, card.estado, (eco ?? aberta) && (eco?.aberta ?? aberta).id, aberta ? respostasDaPergunta(aberta).textos.length : 0, fase ? 'trabalhando' : espera?.tipo ?? null]);
  ponta.classList.toggle('quieta', cara === caraDaPonta); caraDaPonta = cara;
  if (focada) [...ponta.querySelectorAll('.es-opcao')].find(b => b.dataset.chave === focada)?.focus({ preventScroll: true });
  if (antes.grupo) $('conversa').querySelector(`.es-andamento-mais[data-grupo="${CSS.escape(antes.grupo)}"]`)?.focus({ preventScroll: true });
  if (focoNaPonta?.campo) { const t = ponta.querySelector('.es-mudanca textarea'); if (t && t !== document.activeElement) { t.focus({ preventScroll: true }); t.setSelectionRange(focoNaPonta.ini, focoNaPonta.fim); } }
  else if (focoNaPonta?.mudar) ponta.querySelector(`button[data-mudar="${focoNaPonta.mudar}"]`)?.focus({ preventScroll: true });
  else if (focoNaPonta?.resumo) ponta.querySelector('.es-plano > summary')?.focus({ preventScroll: true });
  controles();
  if (perguntaNova(card, perguntaAberta)) return mostrarPergunta();
  if (aprovacaoNova(card)) return mostrarPergunta();
  if (!ponta.hidden && pertoDoFim()) rolar();
}
// ---- The agent question, as conversation: one speech at a time, with its face. Clicking an option or typing in the field below
// answers; the last answer sends all together. What was answered stays here until the server writes the speeches.
const respondendo = new Map(); // `number:id` -> { textos, marcadas, enviando }
// The last answer sent, { numero, aberta, r, ultima }: question and answers stay on screen (ecoDaPergunta, before the
// live steps) until the server-written speeches enter the conversation (acrescentar). Without this, the card read already without the
// question removed them before they returned as messages, and the conversation flashed.
let respondida = null;
// The question speeches in the previous paint: repaint does not make them enter again; only the new speech animates.
let falasNaPonta = new Set();
const temPerguntaAberta = (id) => id === conversa && Boolean(cardAtual?.perguntaAberta?.id) && Array.isArray(cardAtual.perguntaAberta.perguntas) && cardAtual.perguntaAberta.perguntas.length > 0;
// The open question still waiting for the person: the one they just answered no longer waits, even before the server closes it.
const esperaResposta = (id) => temPerguntaAberta(id) && !(respondida?.numero === cardAtual.card.numero && respondida.aberta.id === cardAtual.perguntaAberta.id);
// The answered question's speeches arrived (`novas`, the messages just entered): the echo leaves in the same paint, without a
// frame with both or with neither.
const ecoChegou = (novas) => Boolean(respondida) && novas.some(m => m.role === 'user' && [respondida.ultima, txPergunta(respondida.ultima)].includes(semMarca(m.texto).trim()));
function consumirEco(novas) { if (ecoChegou(novas)) { respondida = null; pintarEsteira(); } }
const chaveDaPergunta = (aberta = cardAtual.perguntaAberta) => `${cardAtual.card.numero}:${aberta.id}`;
function respostasDaPergunta(aberta) {
  const chave = chaveDaPergunta(aberta);
  if (!respondendo.has(chave)) respondendo.set(chave, { textos: [], marcadas: new Set(), enviando: false });
  return respondendo.get(chave);
}
let perguntaVista = null;
function perguntaNova(card, aberta) {
  const chave = temPerguntaAberta(conversa) ? `${card.numero}:${aberta.id}` : null;
  const nova = chave !== null && chave !== perguntaVista;
  perguntaVista = chave;
  return nova;
}
// The approval, like the question, appears once: the speech start stays in view and later repaints do not scroll again.
let aprovacaoVista = null;
function aprovacaoNova(card) {
  const chave = card.estado === 'spec-para-aprovar' ? card.numero : null;
  const nova = chave !== null && chave !== aprovacaoVista;
  aprovacaoVista = chave;
  return nova;
}
// A question arrived: steps collapse and its start stays in view, even when taller than the screen.
function mostrarPergunta() {
  const passos = emCurso.get(conversa)?.pendente?.querySelector('.cv-cartao-passos'); if (passos) passos.open = false;
  emCurso.get(conversa)?.passos?.repintar?.();
  requestAnimationFrame(() => {
    const c = $('conversa'), fala = $('esteira-ponta').querySelector('.es-fala:last-of-type'); if (!fala) return;
    c.scrollTop += fala.getBoundingClientRect().top - c.getBoundingClientRect().top - 24;
  });
}
// The work card before the stage has steps, so the conversation never sits without a signal.
function falaDeEspera({ tipo, texto }) {
  const { fala, corpo } = falaDoAgente(tipo === 'volta' ? texto : '');
  fala.classList.add('es-espera'); fala.setAttribute('role', 'status');
  if (tipo === 'volta') return fala;
  corpo.replaceChildren(blocoVivo(texto));
  return fala;
}
// The wait for its turn to test. The same speech stays while the reason is the same: repainting the card does not read it out again, and the time,
// which changes by itself, is only for the eyes.
let vezMostrada = null;
function falaDaVez({ texto, desde }) {
  const chave = `${conversa}:${desde}:${texto}`;
  if (vezMostrada?.chave === chave) return vezMostrada.fala;
  const { fala, corpo } = falaDoAgente('');
  fala.classList.add('es-espera'); fala.setAttribute('role', 'status');
  corpo.replaceChildren(blocoVivo(texto, { desde, classe: 'fase', parado: true }));
  corpo.querySelector('.bt-meta')?.setAttribute('aria-hidden', 'true');
  vezMostrada = { chave, fala };
  return fala;
}
// The server phase: the same card of the working agent, with the phase text and time since it started. Does not animate on
// entering: it takes the stage card's place (or "Starting…"), and the swap cannot look like a blink.
function falaDaFase({ texto, desde }) {
  const { fala, corpo } = falaDoAgente('');
  fala.classList.add('es-espera', 'fase-viva'); fala.setAttribute('role', 'status');
  corpo.replaceChildren(blocoVivo(txDado(texto), { desde, classe: 'fase' }));
  return fala;
}
setInterval(() => {
  if (document.hidden) return;
  for (const card of $('conversa').querySelectorAll('.cv-cartao.fase')) { const t = card.querySelector('.cv-cartao-tempo'), novo = tempoDoTurno(Date.now() - Number(card.dataset.desde)); if (t.textContent !== novo) t.textContent = novo; }
}, 1000);
// The server progress lines: small, without bubble, each at its time (porNaHora). More than 5 in a row: the last 4
// stay and older ones collapse into "See N more" (never for a single line). A line still the live phase does not enter (the card already says it). Entry only animates what arrived after
// the card's first paint; what the person opened stays open on the 3 s repaint.
const MAX_LINHAS = 4, linhasVistas = new Map(), gruposAbertos = new Set();
function pintarAndamento(c, naConversa = () => true) {
  const numero = c.card.numero, lista = linhasDeAndamento(c.andamento, emCurso.has(conversa) ? null : c.fase).filter(naConversa), vistas = linhasVistas.get(numero);
  // "Publish now": on the newest wait line ("Goes up at", "Waiting for tests"...), only while the server says the deploy wait applies (esperaAoVivo).
  const sobe = lista.findLast(l => /sobe às \d{1,2}:\d{2}\.?$|^Esperando os testes para subir|^Os testes (falharam|não rodaram) e não subiu|Voltei para a versão anterior\.$/i.test(l.texto));
  const doPublicar = avisoDoPublicar?.numero === numero ? avisoDoPublicar.texto : null;
  for (const l of lista) {
    const linha = elemento('div', undefined, 'es-andamento'), texto = elemento('span', txDado(l.texto), 'es-linha-texto');
    linha.dataset.id = l.id; linha.title = l.hora;
    // Without bubble: a work line, with the signal in the face column (green check on what worked, like the group badge).
    const certo = l.noAr || linhaDeResultado(l.texto), ruim = !certo && !resultadoBom(l.texto);
    if (l.noAr) linha.classList.add('no-ar');
    linha.classList.toggle('certo', certo); linha.classList.toggle('ruim', ruim);
    const sinal = elemento('span', undefined, 'es-linha-sinal'); sinal.setAttribute('aria-hidden', 'true');
    sinal.append(icone(certo ? 'check' : ruim ? 'aviso' : 'ponto', ''));
    linha.append(sinal, texto);
    if (l.link) { const a = elemento('a', l.link.texto, 'es-linha-link'); a.href = l.link.href; if (/^https?:/.test(l.link.href)) { a.target = '_blank'; a.rel = 'noopener noreferrer'; } linha.append(a); }
    if (l === sobe && c.esperaAoVivo) linha.append(botaoDePublicar(numero));
    if (vistas && !vistas.has(l.id)) linha.classList.add('nova');
    const posta = porNaHora(linha, new Date(l.ms).toISOString(), `linha:${l.id}`);
    if (l === sobe && doPublicar) { const aviso = elemento('p', doPublicar, 'es-relatorio es-publicar-aviso'); aviso.setAttribute('role', 'status'); porNoLugar(aviso, 'publicar-aviso', posta.nextElementSibling); }
  }
  // Seen are all lines that arrived, also those that went into a block: one leaving it for the
  // conversation (conversation still without block) does not animate as new.
  linhasVistas.set(numero, new Set([...(vistas ?? []), ...linhasDeAndamento(c.andamento, null).map(l => l.id)]));
  const grupos = []; let atual = [];
  // The previous paint's "See more" stays in the middle of its group: does not cut the group.
  for (const x of $('conversa').children) { if (x.classList.contains('es-andamento-mais')) continue; if (x.classList.contains('es-andamento')) atual.push(x); else { if (atual.length) grupos.push(atual); atual = []; } }
  if (atual.length) grupos.push(atual);
  for (const g of grupos) {
    if (g.length <= MAX_LINHAS + 1) continue;
    const velhas = g.slice(0, g.length - MAX_LINHAS), chave = `${numero}:${g[0].dataset.id}`;
    // The same button of the previous paint (same key) stays on screen; the click uses this paint's lines.
    const velho = relatoriosVelhos.get(`mais:${chave}`); relatoriosVelhos.delete(`mais:${chave}`);
    const botao = velho ?? botaoDeAcao('', 'es-relatorio es-andamento-mais', () => botao._alternar());
    botao._lugar = `mais:${chave}`;
    const pintar = () => { const aberto = gruposAbertos.has(chave); for (const x of velhas) x.hidden = !aberto; const rotulo = aberto ? tx('Ver menos') : tx`Ver mais ${velhas.length}`; if (botao.textContent !== rotulo) botao.textContent = rotulo; botao.setAttribute('aria-expanded', String(aberto)); };
    botao._alternar = () => { if (gruposAbertos.has(chave)) gruposAbertos.delete(chave); else gruposAbertos.add(chave); pintar(); };
    botao.dataset.grupo = chave; pintar();
    if (botao.nextElementSibling !== g[0]) g[0].before(botao);
  }
}
// One click, without confirmation (the owner already knows it skips the revert window). Locked until the response; the 3 s repaint midway
// does not unlock it. The 409 ("There is nothing waiting.") and a failed dispatch become the notice right below the line.
let publicandoNo = null, avisoDoPublicar = null;
function botaoDePublicar(numero) {
  const b = botaoDeAcao(publicandoNo === numero ? tx('Publicando…') : tx('Publicar agora'), 'es-publicar', async () => {
    publicandoNo = numero; avisoDoPublicar = null;
    b.disabled = true; b.textContent = tx('Publicando…');
    try { const r = await pedir('/api/esteira/publicar', { numero }); if (r.aviso) avisoDoPublicar = { numero, texto: r.aviso }; }
    catch (e) { avisoDoPublicar = { numero, texto: e.message }; }
    publicandoNo = null;
    await atualizarCard(true);
  });
  b.disabled = publicandoNo === numero;
  return b;
}
function falaDoAgente(texto) {
  const fala = elemento('div', undefined, 'es-fala'), corpo = elemento('div', undefined, 'cv-corpo');
  renderTexto(corpo, semMarca(texto)); fala.append(marca(), corpo);
  return { fala, corpo };
}
// The answered question drawn like the server-written speeches (the agent question and the answer without the recommended
// mark): when the real ones arrive, the swap changes nothing on screen. Only the new answer enters animated.
function ecoDaPergunta(card, { aberta, r }, falasAntes) {
  const bloco = elemento('div', undefined, 'es-eco');
  r.textos.forEach((texto, i) => {
    const p = aberta.perguntas[i]; if (!p) return;
    for (const [role, t, chave] of [['assistant', txPergunta(p.question), `${i}`], ['user', txPergunta(semMarca(texto).trim()), `${i}=${texto}`]]) {
      const d = montarFala(role, t), k = `${card.numero}:${aberta.id}:${chave}`;
      falasNaPonta.add(k); if (falasAntes.has(k)) d.classList.add('sem-entrada');
      bloco.append(d);
    }
  });
  return bloco;
}
// `falasAntes`: the previous paint's speech keys (falasNaPonta); a speech already there does not enter again.
function pintarPergunta(card, aberta, r, falasAntes) {
  const bloco = elemento('section', undefined, 'es-conversa');
  bloco.setAttribute('aria-label', tx('Pergunta do agente')); bloco.setAttribute('aria-live', 'polite');
  const vista = (no, chave) => { chave = `${card.numero}:${aberta.id}:${chave}`; falasNaPonta.add(chave); if (falasAntes.has(chave)) no.classList.add('vista'); };
  const atual = Math.min(r.textos.length, aberta.perguntas.length - 1);
  aberta.perguntas.slice(0, atual + 1).forEach((p, i) => {
    const { fala, corpo } = falaDoAgente(txPergunta(p.question)); bloco.append(fala); vista(fala, i);
    // Right below live steps, the face is already on the line above.
    if (i === 0 && emCurso.get(conversa)?.pendente?.isConnected) fala.classList.add('segue');
    if (i < r.textos.length) {
      const dita = elemento('div', undefined, 'es-dita'); dita.append(elemento('div', txPergunta(semMarca(r.textos[i])), 'cv-corpo'));
      if (!r.enviando) { const mudar = botaoDeAcao(tx('Mudar'), 'es-mudar', () => { r.textos.length = i; r.marcadas.clear(); pintarEsteira(); $('pedido').focus(); }); mudar.setAttribute('aria-label', tx`Mudar a resposta: ${txPergunta(semMarca(r.textos[i]))}`); dita.prepend(mudar); }
      vista(dita, `${i}=${r.textos[i]}`); bloco.append(dita); return;
    }
    const opcoes = opcoesDaPergunta(p); if (!opcoes.length) return;
    const lista = elemento('div', undefined, 'es-opcoes'), varias = p.multiSelect === true;
    lista.setAttribute('role', 'group'); lista.setAttribute('aria-label', varias ? tx('Escolha uma ou mais') : tx('Escolha uma'));
    const enviar = varias ? botaoDeAcao(tx('Enviar'), 'primary-button es-enviar', () => responderPergunta(opcoes.filter(o => r.marcadas.has(o.valor)).map(o => o.valor).join(', '))) : null;
    if (enviar) enviar.disabled = !r.marcadas.size;
    for (const o of opcoes) {
      const b = botaoDeAcao('', 'es-opcao', () => {
        if (!varias) return responderPergunta(o.valor);
        if (!r.marcadas.delete(o.valor)) r.marcadas.add(o.valor);
        b.setAttribute('aria-pressed', String(r.marcadas.has(o.valor))); enviar.disabled = !r.marcadas.size;
      });
      b.dataset.chave = `${aberta.id}:${i}:${o.valor}`;
      if (varias) b.setAttribute('aria-pressed', String(r.marcadas.has(o.valor)));
      const titulo = elemento('span', o.rotulo, 'es-opcao-rotulo');
      if (o.recomendada) titulo.append(elemento('span', tx('recomendado'), 'es-recomendada'));
      b.append(titulo); if (o.descricao) b.append(elemento('span', o.descricao, 'es-opcao-desc'));
      lista.append(b);
    }
    lista.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); andarNasOpcoes(e.key === 'ArrowDown' ? 1 : -1); }
      // In multiple, Space marks and Enter sends what is marked.
      else if (e.key === 'Enter' && enviar && !enviar.disabled && e.target.matches('.es-opcao')) { e.preventDefault(); enviar.click(); }
      // Started typing: the letter goes to the conversation field.
      else if (e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) $('pedido').focus();
    });
    corpo.append(lista);
    const pe = elemento('div', undefined, 'es-pe');
    pe.append(elemento('span', varias ? tx('↑ ↓ para andar, Espaço marca, Enter envia') : tx('↑ ↓ para andar, Enter escolhe'), 'es-teclas'));
    if (enviar) pe.append(enviar);
    corpo.append(pe);
  });
  return bloco;
}
// Arrows on the question options, around. Without a focused option, down arrow enters the first and up the last.
function andarNasOpcoes(passo) {
  const opcoes = [...$('esteira-ponta').querySelectorAll('.es-opcao:not(:disabled)')];
  if (!opcoes.length) return false;
  const i = opcoes.indexOf(document.activeElement);
  opcoes[i < 0 ? (passo > 0 ? 0 : opcoes.length - 1) : (i + passo + opcoes.length) % opcoes.length].focus();
  return true;
}
// Returns true when the answer was accepted (or just stored, awaiting the next questions).
async function responderPergunta(texto, { anexos = pend.map(a => ({ nome: a.salvo })) } = {}) {
  if (!temPerguntaAberta(conversa)) return false;
  // Clicking an option also takes what is attached in the field.
  if (pend.some(a => a.estado === 'enviando' || a.estado === 'erro')) { erroDoChat(tx('Espere o anexo terminar de subir, ou tire ele, e responda de novo.')); return false; }
  const r = respostasDaPergunta(), { id, perguntas } = cardAtual.perguntaAberta, chave = chaveDaPergunta();
  if (r.enviando || !texto.trim()) return false;
  r.textos.push(texto.trim()); r.marcadas.clear(); somDeEnvio();
  // An attachment mid-questions stays in the field and goes with the last answer.
  if (r.textos.length < perguntas.length) { pintarEsteira(); mostrarPergunta(); return true; }
  r.enviando = true; respondida = { numero: cardAtual.card.numero, aberta: cardAtual.perguntaAberta, r, ultima: semMarca(r.textos.at(-1)).trim() };
  pintarEsteira(); emCurso.get(conversa)?.passos?.repintar?.(); rolar(true);
  const eco = respondida;
  const ok = await agirNoCard('/api/esteira/responder', { id, respostas: respostasEmOrdem(perguntas, r.textos), ...(anexos.length && { anexos: anexos.map(a => a.nome) }) });
  // Refused (repo that does not exist, for example): the question opens again, with the reason on screen.
  if (!ok) { r.enviando = false; if (respondida === eco) respondida = null; r.textos.pop(); pintarEsteira(); emCurso.get(conversa)?.passos?.repintar?.(); return false; }
  respondendo.delete(chave);
  if (anexos.length) limparAnexos();
  await recarregarMensagens();
  // The speeches did not come (a write that failed on the server): the echo leaves anyway, so it does not stay forever.
  if (respondida === eco) { respondida = null; pintarEsteira(); }
  await atualizarCard(true);
  return true;
}
// The change request field in the approval package: one only, opened by [Ask for change] or, with screen, by [Change plan] and
// [Change screen]. Switching button keeps the text. The stage only goes with screen; without it the route returns to Product, as before.
// `antes`: the previous paint's fields (tip repaint); without it, it was a click, and the field gets focus.
function campoDeMudanca(caixa, comTela, antes) {
  const velho = caixa.querySelector('.es-mudanca'), texto = velho?.querySelector('textarea').value ?? '';
  velho?.remove();
  for (const b of caixa.querySelectorAll('button[data-mudar]')) b.setAttribute('aria-expanded', String(pedindoMudanca === b.dataset.mudar));
  if (!pedindoMudanca) return;
  const etapa = pedindoMudanca, oQue = etapa === 'design' ? tx('O que mudar na tela') : tx('O que mudar no plano');
  const f = elemento('form', undefined, 'es-mudanca'), t = elemento('textarea'); t.rows = 3; t.maxLength = 4000; t.setAttribute('aria-label', oQue); t.placeholder = `${oQue}?`; t.value = texto;
  const ok = elemento('button', tx('Enviar mudança'), 'primary-button'); ok.type = 'submit';
  // Closing only closes the field and returns focus to the button that opened it; does not touch the card.
  const fechar = botaoDeAcao(tx('Fechar'), 'es-secundario', () => { pedindoMudanca = false; campoDeMudanca(caixa, comTela); caixa.querySelector(`button[data-mudar="${etapa}"]`)?.focus(); });
  const linha = elemento('div', undefined, 'es-acoes es-aprovar'); linha.append(fechar, ok);
  f.append(t, linha);
  f.addEventListener('submit', e => { e.preventDefault(); if (t.value.trim()) { pedindoMudanca = false; agirNoCard('/api/esteira/mudar', { texto: t.value.trim(), ...(comTela && { etapa }) }); } });
  if (antes) restaurarCampos(antes, f);
  caixa.append(f);
  if (!antes) t.focus();
}
// Card action: the server decides; the result returns through the next read (which also repaints the buttons).
// These make the agent work again: the card appears on click, without waiting for the server. On error, the screen returns as it was.
const RECOMECA = new Set(['/api/esteira/aprovar', '/api/esteira/mudar', '/api/esteira/retomar']);
async function verNoPopup(card, volta) {
  try { await (await import('/task-popup.mjs')).abrirTarefa(card.numero, { volta, aba: 'plano', aoMudar: () => atualizarCard(true) }); }
  catch { location.href = `/quadro?agente=${encodeURIComponent(card.agente)}&tarefa=${card.numero}`; }
}
async function agirNoCard(rota, extra = {}) {
  const c = cardAtual; if (!c) return;
  const ponta = $('esteira-ponta'), filhos = [...ponta.children];
  for (const b of ponta.querySelectorAll('button')) b.disabled = true;
  let ok = false, sinal = null;
  if (RECOMECA.has(rota)) { for (const x of filhos) x.hidden = true; sinal = falaDeEspera({ tipo: 'trabalhando', texto: tx('Começando…') }); sinal._lugar = 'espera:trabalhando'; ponta.append(sinal); ponta.hidden = false; rolar(true); }
  try { await pedir(rota, { numero: c.card.numero, ...extra }); $('chat-erro').hidden = true; ok = true; avisarSino(); }
  catch (e) {
    erroDoChat(e.message);
    if (sinal) { sinal.remove(); for (const x of filhos) x.hidden = false; for (const b of ponta.querySelectorAll('button')) b.disabled = false; }
  }
  await atualizarCard(true);
  return ok;
}
async function atualizarCard(forcar = false) {
  const id = conversa;
  if (!id || !esteiraDoAgente() || enviandoAoCard.has(id)) return;
  let r;
  if (!cardAtual && situacaoCard.get(id) !== 'nao') situacaoCard.set(id, 'carregando');
  try { r = await pedir(`/api/esteira/card?conversa=${encodeURIComponent(id)}`); } catch (e) {
    if (e.status !== 404) { if (situacaoCard.get(id) === 'carregando') situacaoCard.set(id, 'erro'); return; }
    situacaoCard.set(id, 'nao');
    if (!cardAtual && !forcar) return;
    r = null;
  }
  if (r) situacaoCard.set(id, 'card');
  // The card moved: new messages and tip change together, in one paint. Without a live stage, the answer of read-only (stuck,
  // queued card) enters the conversation without changing the card: its answer count warns. With a live stage, the answer already comes
  // through steps.
  const respondeu = r && respostasDoCard !== null && r.respostas !== respostasDoCard && !emCurso.has(id);
  const novo = r && cardAtual && atualizadoDoCard !== null && (r.card.atualizado !== atualizadoDoCard || respondeu) ? await lerHist(agenteId, true) : null;
  if (conversa !== id) return;
  if (novo && await fecharEtapaAcabada(id, novo)) return;
  if (conversa !== id) return;
  if (novo) aplicarMensagens(id, novo, { aoVivo: true });
  // Without a live stage, the gray message leaves when the answer arrives or when nothing else runs on the card.
  if (r && !emCurso.has(id) && (respondeu || !r.podeParar)) tirarDaFila(id);
  definirCard(r, forcar);
}
function definirCard(r, forcar = false) {
  const { csrf: _, ...dados } = r ?? {};
  const ass = r ? JSON.stringify([dados, esperaDoCard(dados.card), emCurso.has(conversa)]) : ''; // the wait changes with the time, and a stage on screen swaps the phase card, without the card changing
  const mudouTudo = Boolean(r) !== Boolean(cardAtual);
  cardAtual = r ? dados : null;
  if (mudouTudo) travarPerguntas(); // on the task conversation the question closes by another rule
  if (r) { cartoes.add(conversa); if (marcarBolinha(conversa, dados.card)) renderHist(); }
  if (!r) { clearInterval(relogioCard); relogioCard = null; arquivoAberto = null; pedindoMudanca = false; }
  else if (!relogioCard) relogioCard = setInterval(tiqueDoCard, 3000);
  if (ass !== assinaturaCard || mudouTudo || forcar) { assinaturaCard = ass; pintarEsteira(); const vivo = emCurso.get(conversa)?.pendente?.querySelector('.cv-cartao'); if (vivo?._t) pintarCartao(vivo); } else controles();
  if (r) { atualizadoDoCard = dados.card.atualizado; respostasDoCard = Number.isFinite(dados.respostas) ? dados.respostas : null; }
  if (r && !ESTADOS_PARADOS.has(dados.card.estado) && !emCurso.has(conversa)) adotarAndamento();
}
async function tiqueDoCard() {
  if (document.hidden || !cardAtual) return;
  await atualizarCard();
}
// The bell (notifications.js) rereads by itself only every 45 s and on returning to the tab: the card this page saw change (cancelled, answered,
// resumed, here or elsewhere) asks the reread at once, so the item does not stay in the bell until reload.
const avisarSino = () => document.dispatchEvent(new Event('painel-sino'));
// Each card's dot on the list. The open card changes at once (definirCard); others, on the 10 s reread. The first read of
// a card only marks; change after it warns the bell.
const bolinhas = new Map(); // conversation -> trabalhando | voce | fila | null
function marcarBolinha(id, card) {
  const b = bolinhaDoCard(card); if (bolinhas.has(id) && bolinhas.get(id) === b) return false;
  if (bolinhas.has(id)) avisarSino();
  bolinhas.set(id, b); return true;
}
// The chat a task waiting for the owner came from (`origem`, with esteira.chat): its dot lights too.
let chatsEsperando = new Set();
function marcarChats(cards) {
  const novos = new Set(cards.filter(c => chatLigadoNa(agenteFixo) && c.origem && bolinhaDoCard(c) === 'voce').map(c => c.origem.toLowerCase()));
  const mudou = novos.size !== chatsEsperando.size || [...novos].some(id => !chatsEsperando.has(id));
  chatsEsperando = novos; return mudou;
}
// `junto`: the opening one, which may already be in flight (abrir); the clock one always goes to the network.
async function lerBolinhas(junto = false) {
  if (document.hidden || !esteiraDoAgente()) return;
  let cards; try { ({ cards } = await pedir(`/api/esteira/cards?agente=${encodeURIComponent(agenteId)}`, undefined, undefined, { junto })); } catch { return; /* the last stays */ }
  let mudou = marcarChats(Array.isArray(cards) ? cards : []);
  for (const c of Array.isArray(cards) ? cards : []) if (typeof c.conversa === 'string' && c.conversa.toLowerCase() !== (cardAtual ? conversa : null)) mudou = marcarBolinha(c.conversa.toLowerCase(), c) || mudou;
  bolinhasLidas = true;
  if (mudou) renderHist();
  contarNoQuadro();
}
let bolinhasLidas = false;
const contarNoQuadro = () => tarefas.pintarQuantos([...bolinhas.values()].filter(b => b === 'voce').length);
setInterval(lerBolinhas, 10_000);
// The server writes the card speeches (pipeline.mjs); here only rereads the list and appends what arrived.
async function recarregarMensagens() {
  const id = conversa, novo = await lerHist(agenteId, true);
  if (conversa === id && !await fecharEtapaAcabada(id, novo) && conversa === id) aplicarMensagens(id, novo, { aoVivo: true });
}
// What is already on screen is not redone: redoing flashed, jumped scroll and turned writing off an instant. One continuing the on-screen
// one only appends; one changed elsewhere is fixed speech by speech (mostrar, pintarFalas). An older read removes nothing.
// `aoVivo`: the read following a running card; the return-to-tab one makes no sound.
function aplicarMensagens(id, novo, { aoVivo = false } = {}) {
  if (!novo.itens.length) return;
  const resumo = itens => JSON.stringify(itens.map(e => [e.id, e.titulo, e.quando, e.doChat])), mudou = resumo(novo.itens) !== resumo(hist.itens);
  hist.itens = novo.itens;
  const daqui = novo.itens.find(e => e.id === id);
  if (daqui) {
    const novas = mensagensDe(daqui), ambas = Math.min(novas.length, atuais.length);
    const ditas = lista => lista.filter(m => m.role === 'assistant' && !m.andamento && !m.voz);
    // Only when the conversation ends on a speech: the answered question brings its speech before the owner's answer.
    const fim = novas.findLast(m => !m.andamento);
    if (aoVivo && fim?.role === 'assistant' && ditas(novas).length > ditas(atuais).length) somDeResposta(id, fim.texto);
    const continua = novas.slice(0, ambas).every((m, i) => m.role === atuais[i].role && m.texto === atuais[i].texto);
    if (!continua) { assinaturaCard = ''; mostrar(daqui); consumirEco(atuais.slice(-2 * (respondida?.r.textos.length ?? 0))); inicio(); controles(); rolar(); }
    else if (novas.length > atuais.length) acrescentar(novas.slice(atuais.length));
  }
  if (mudou) renderHist();
}
// The owner speech on screen without being in `atuais`: a read taken before the send arrived later and left it out. The
// stored one is it, not another. More bubbles than speeches with the same text say there is such one; the same sentence sent again, not.
function falaSolta(m) {
  if (m.role !== 'user') return null;
  const base = baseDaFala(m.role, m.texto), els = [...$('conversa').querySelectorAll(':scope > .cv-msg.user')].filter(el => el._base === base);
  return els.length > atuais.filter(a => a.role === 'user' && baseDaFala(a.role, a.texto) === base).length ? els.findLast(el => !el._salva) ?? null : null;
}
function acrescentar(novas) {
  // An agent speech arrived: the owner speech's "thinking" is answered. An owner speech (from another device) enters before it.
  if (novas.some(m => m.role === 'assistant')) tirarPensandoDoCard(conversa);
  const fechando = turnoFechando.get(conversa); if (fechando && !fechando.resposta) fechando.resposta = novas.findLast(m => m.role === 'assistant' && !m.andamento) ?? null;
  const pensando = pensandoDoCard.get(conversa)?.el;
  const vivo = emCurso.get(conversa)?.pendente ?? (pensando?.isConnected ? pensando : null), perguntava = $('conversa').querySelector('.es-conversa, .es-eco') !== null;
  // The answered question's speeches take the echo's place: it leaves first, so the conversation height does not change.
  trocandoEco = ecoChegou(novas);
  if (trocandoEco) { respondida = null; $('conversa').querySelector(':scope > .es-eco')?.remove(); }
  try {
    for (const m of novas) {
      const solta = falaSolta(m);
      atuais.push(m);
      if (solta) { atualizarSalva(solta, m); continue; }
      const aVista = m.role === 'assistant' && emCurso.get(conversa)?.passos?.mostra?.(m.texto);
      // The reply of the step just closed is its live speech, in the same element (terminarEtapa).
      const fechando = turnoFechando.get(conversa);
      if (fechando?.el.isConnected && m === fechando.resposta) { noLugarDaFala(fechando.el, montarSalva(m)); fechando.virou = true; separarDepois(); rolar(); continue; }
      // Live steps stay last, without moving: the speech enters straight before them (the report, anchored by time, comes on repaint).
      const d = desenharSalva(m, vivo?.isConnected ? vivo : fechando?.el.isConnected && !fechando.virou ? fechando.el : $('esteira-ponta'));
      // The question and answer were already on screen, and live text too: only change place, without entering again.
      if (perguntava || m.role === 'user' || aVista) d.classList.add('sem-entrada');
      if (!perguntava && m.role === 'assistant' && !m.voz) escritas.nova(d, { de: vivo, quando: m.quando });
    }
  } finally { if (trocandoEco) { trocandoEco = false; pintarEsteira(); } completarTraces(); acertarDitos(); emCurso.get(conversa)?.passos?.repintar?.(); repintarCartoes(); }
  inicio(); controles(); pintarContexto();
  // A speech that arrived through the read (the page reloaded mid-turn) may be the notice with Continue or come followed by
  // messages the agent did not read (Send).
  pintarContinuar();
}
// Switched conversation (open, resume, new): zeroes the card and sees if the new one is a card's.
function trocouConversa() {
  pintarPropostas({ trocou: true });
  cardAtual = null; assinaturaCard = ''; atualizadoDoCard = null; respostasDoCard = null; arquivoAberto = null; pedindoMudanca = false; respondida = null;
  clearInterval(relogioCard); relogioCard = null;
  pintarEsteira();
  tarefas.trocar();
  if (esteiraDoAgente() && conversa && hist.itens.some(e => e.id === conversa)) conferirConversa();
}
// Card or chat? With chat off, or on a card the page already knows, it is the card read, as always. Otherwise the tasks
// read answers: it says when the conversation is a card's (`deCard`). It is one trip, in place of the card one.
async function conferirConversa() {
  // The agent's cards went out in the first wave (abrir): they already say whether the conversation is one, without asking twice.
  if (chatDeTarefas() && !bolinhasLidas && !lidasNaAbertura && esteiraNaUltimaVisita().length) { const id = conversa; await lerBolinhas(true); if (conversa !== id) return; }
  if (!chatDeTarefas() || bolinhas.has(conversa)) return atualizarCard(true);
  const id = conversa, prontas = lidasNaAbertura?.id === id ? lidasNaAbertura : null;
  if (situacaoCard.get(id) !== 'nao') situacaoCard.set(id, 'carregando');
  let r;
  try { r = prontas ?? await pedir(`/api/esteira/conversa?conversa=${encodeURIComponent(id)}`); } catch { if (situacaoCard.get(id) === 'carregando') situacaoCard.set(id, 'erro'); return; }
  if (r.deCard) { situacaoCard.set(id, 'card'); if (conversa === id) { pintarEsteira(); await atualizarCard(true); } return; }
  situacaoCard.set(id, 'nao');
  if (conversa === id) { tarefas.receber(id, r); controles(); }
}
// The Developer chat slots. Only the owner gets the agent sheet with `esteira` (/api/agentes), and routes check again.
const tarefas = criarChatDeTarefas({
  $, pedir, lendoNoLugar, tocar, jaVisto, avisar: mostrarAviso,
  agente: () => agenteFixo, conversa: () => conversa, turno: () => emCurso.get(conversa) ?? null, vivo: () => emCurso.get(conversa)?.pendente ?? null,
  cortada: () => atuais.length >= MAX_MSGS, focar: focarSemTeclado, aoLigar: () => controles(),
  // What they are typing in the field stays: the button message goes to the queue, like any other.
  mandar(texto, tarefa) { const id = conversa; soltarFila(id); filas.por(id, { texto, skill: null, tarefa, anexos: [] }); somDeEnvio(); pintarFila(); controles(); rolar(true); seguirFila(id); },
  // The list and Board number change at once, and the bell rereads (it rings): without waiting for the 10 s clock.
  aoLer(lista, abriu) {
    let mudou = false; const id = conversa, espera = lista.some(t => bolinhaDoCard(t) === 'voce');
    if (espera !== chatsEsperando.has(id)) { mudou = true; if (espera) chatsEsperando.add(id); else chatsEsperando.delete(id); }
    for (const t of lista) {
      if (!t.conversa) continue;
      if (!abriu && !bolinhas.has(t.conversa) && bolinhaDoCard(t) === 'voce') avisarSino(); // already born waiting
      mudou = marcarBolinha(t.conversa, t) || mudou;
    }
    if (mudou) { renderHist(); contarNoQuadro(); }
  },
});
// The "thinking" of a card conversation without stage on screen: enters with the owner speech (message to card or new request) and stays until
// the stage opens (adotarEtapa uses it as its card, the same element), an agent speech arrives, the card shows something else
// in place (phase, question, return time) or the deadline passes, so it never spins with nobody working.
const pensandoDoCard = new Map(); // conversation -> { el, prazo }
const PENSANDO_PRAZO_MS = 180_000;
function pensarNoCard(id, el = blocoPensando(digitando(false))) {
  tirarPensandoDoCard(id);
  pensandoDoCard.set(id, { el, prazo: setTimeout(() => tirarPensandoDoCard(id), PENSANDO_PRAZO_MS) });
  return el;
}
// The same "Thinking…" block (face breathing and time running) every conversation shows at turn start, before the first
// step. The stage opening later updates this block in place (acompanhar adopts it).
function blocoPensando(el) {
  const vivo = el.querySelector('.cv-vivo');
  if (!vivo || vivo.querySelector(':scope > .cv-cartao')) return el;
  const card = cartaoDoTurno({ passos: [], fim: false, desde: Number(el.dataset.desde) || Date.now() });
  if (!card) return el;
  card._soPensando = true; vivo.replaceChildren(card); el.classList.add('com-cartao');
  el._relogio = setInterval(() => { if (card.isConnected) pintarTempo(card); }, 1000);
  return el;
}
// `manter`: only stops being the card "thinking" (the stage adopted it); without it, leaves the screen.
function tirarPensandoDoCard(id, { manter = false } = {}) {
  const p = pensandoDoCard.get(id); if (!p) return null;
  clearTimeout(p.prazo); pensandoDoCard.delete(id);
  clearInterval(p.el._relogio); p.el._relogio = null;
  const bloco = p.el.querySelector('.cv-cartao'); if (bloco) bloco._soPensando = false; // adopted, becomes the stage block
  if (!manter) p.el.remove();
  return p.el;
}
// Sends to the card still unanswered, per conversation: the card reread waits for them, so the stored conversation (still without the
// speech) does not redraw the screen over the speech just entered.
const enviandoAoCard = new Map();
// `daFila`: the item waiting in this conversation's queue; does not touch the field and, if it fails, returns to the queue.
// `doCartao`: the answer given on a question card; the field also stays, and refused it only opens the card again.
async function enviarAoCard(texto, agora = false, daFila = null, doCartao = false) {
  const c = cardAtual, id = conversa; if (!c) return;
  $('chat-erro').hidden = true;
  const anexos = doCartao ? [] : daFila ? anexosParaEnviar(daFila.anexos) : pend.map(a => ({ nome: a.salvo, formato: a.formato, bytes: a.bytes }));
  // With a question on screen, what is typed is its answer.
  if (!daFila && temPerguntaAberta(id)) { if (doCartao) { await responderPergunta(texto, { anexos }); return; } $('pedido').value = ''; controles(); if (!(await responderPergunta(texto, { anexos })) && conversa === id && !$('pedido').value) $('pedido').value = texto; controles(); return; }
  // The speech enters at once, with the field empty and, without a stage on screen, the "thinking" right below (every conversation's). The server
  // only confirms: the response brings the message id, the "Queued" mark and "it read". Refused, it leaves and returns to the field (or queue).
  const guardados = daFila || doCartao ? [] : pend;
  if (!daFila && !doCartao) { $('pedido').value = ''; pend = []; pintarAnexos(); }
  const quando = Date.now(), m = { role: 'user', texto, quando, ...(anexos.length && { anexos }) };
  atuais.push(m); inicio(); if (!daFila) somDeEnvio();
  const fala = desenhar('user', texto, false, null, anexos); fala.dataset.quando = quando; fala.dataset.hora = String(quando);
  const pensando = emCurso.has(id) ? null : pensarNoCard(id);
  if (pensando) { fala.after(pensando); rolar(true); }
  enviandoAoCard.set(id, (enviandoAoCard.get(id) ?? 0) + 1);
  const enviando = { id, el: fala }; if (emCurso.has(id)) falasEnviando.push(enviando);
  controles();
  let r;
  try { r = await pedir('/api/esteira/mensagem', { numero: c.card.numero, texto, ...(agora && { agora: true }), ...(anexos.length && { anexos: anexos.map(a => a.nome) }) }); }
  catch (e) {
    if (pensando && pensandoDoCard.get(id)?.el === pensando) tirarPensandoDoCard(id);
    fala.remove(); separarDepois(); const k = atuais.indexOf(m); if (k >= 0) atuais.splice(k, 1);
    if (daFila) devolverAFila(id, daFila);
    else if (doCartao) { if (conversa === id) travarPerguntas(); }
    else if (conversa === id) voltarAoCampo(texto, guardados);
    else falhas.set(id, { texto, skill: null, guardados, motivo: e.message });
    if (conversa === id) { inicio(); controles(); erroDoChat(e.message); }
    return;
  } finally { const n = (enviandoAoCard.get(id) ?? 1) - 1; if (n > 0) enviandoAoCard.set(id, n); else enviandoAoCard.delete(id); const k = falasEnviando.indexOf(enviando); if (k >= 0) falasEnviando.splice(k, 1); }
  for (const a of guardados) if (a.previa) URL.revokeObjectURL(a.previa);
  // It already read (`lida` arrived before this response): the speech is already in place, out of the queue.
  if (lidasNaTela.has(fala)) {
    if (typeof r?.id !== 'string' || r.id === fala.dataset.meio) { atualizarCard(true); return; }
    // The `lida` was for another message (the remove notice, another device): this one still waits, after the live block.
    lidasNaTela.delete(fala); lidasAntes.add(fala.dataset.meio);
    const vivo = emCurso.get(id)?.pendente; if (vivo?.isConnected && fala.isConnected) vivo.after(fala);
  }
  // The message id (same as the stage's `lida` step): read, it stays below what was done until then, not the whole block.
  if (typeof r?.id === 'string') fala.dataset.meio = r.id;
  // Without a live stage on the server (server phase, stage opening): gray until the reply arrives, and Esc stops what runs and
  // answers it. Also applies with the screen still showing the stage that just closed: the server is who knows nobody reads it.
  const semLeitor = r?.entregue !== true && (r?.respondendo === true || r?.comecando === true || (agora && r?.reaberta === true));
  if (emCurso.has(id) && !semLeitor) {
    marcarNaFila(id, fala, r?.entregue === true, { texto, anexos }); if (agora && r?.entregue === true) parouParaOuvir(id);
    if (typeof r?.id === 'string' && lidasAntes.delete(r.id)) leuNoCard(id, r.id, fala); // it read before the send response arrived
  } else if (semLeitor) {
    marcarNaFila(id, fala, true, { texto, anexos, soAgora: true }); if (agora && r?.reaberta === true) parouParaOuvir(id);
  }
  atualizarCard(true);
}
// A message sent with the stage running: stays dashed, "Queued", until the agent reads (between steps). Esc or click passes
// in front: the agent stops what it does and reads now. Not delivered (the stage is closing): waits for the next.
let semId = 0;
const esperandoLeitura = new Map(); // conversation -> [{ el, fim }]
const esperandoFala = new Set(); // conversations where it already read the message and its first speech is the answer
// The item uses the same drawing as the common chat queue (queue-list.mjs): clicking opens Run now, Edit and Remove. Run now is Esc
// (on touch, tapping the item). Attachments go on the same discreet line of the common queue, inside the bubble.
const DICA_NA_FILA_CARD = dicaRodarAgora();
const anexosDoItem = x => (x.anexos ?? []).map(a => ({ nome: nomeAmigavel(a.nome), formato: a.formato }));
// `soAgora`: no stage has it (the server runs tests, the stage opens): only Run now, which stops what runs and answers it.
function marcarNaFila(id, el, entregue, { texto = '', anexos = [], soAgora = false } = {}) {
  if (!el.isConnected) return;
  const x = { el, fim: false, texto, anexos };
  el.classList.add('na-fila');
  itemDaFila(el, {
    dica: entregue ? DICA_NA_FILA_CARD : tx('Guardada para a próxima etapa'), anexos: anexosDoItem(x),
    // Not delivered (the stage was closing): counts for the next stage, and there is nothing to remove from this one.
    acoes: !entregue ? {} : soAgora ? { agora: () => passarNaFrente(id) } : { agora: () => passarNaFrente(id), editar: () => tirarDoCard(id, x, true), tirar: () => tirarDoCard(id, x, false) },
  });
  // Delivered without the server id: one from here serves for the block to close on top of it on read (lidaPelosPassos).
  if (entregue && !soAgora) el.dataset.meio ??= `daqui-${++semId}`;
  if (entregue) esperandoLeitura.set(id, [...(esperandoLeitura.get(id) ?? []), x]);
}
// The waiting message tip becomes just a notice: actions leave (stopped, it stopped to listen, or it was removed).
function soAviso(x, texto) {
  x.el.classList.remove('aberto'); x.el.querySelector('.cv-fila-acoes')?.remove();
  const d = x.el.querySelector('.cv-fila-card'); if (d) { d.disabled = true; d.removeAttribute('aria-expanded'); d.textContent = texto; }
}
// Esc counted: it stopped and reads now. The message leaves the queue and stays where it was read, with the live block right below, without waiting for the
// `lida` step (which, when it comes, finds the read already done). It stays awaiting the answer (parou), which its first speech brings.
function parouParaOuvir(id) {
  for (const x of esperandoLeitura.get(id) ?? []) {
    if (x.tirada) continue;
    x.parou = true;
    if (x.el.dataset.meio) { lidasNaTela.add(x.el); emCurso.get(id)?.passos?.ler?.(x.el.dataset.meio); virarFala(id, { id: x.el.dataset.meio, el: x.el }); }
    else virarFala(id, x);
    // No live stage reads it (the server phase, the closing stage): the "thinking" enters below it and becomes the block of the one that opens.
    if (conversa === id && x.el.isConnected && !proximaFala(x.el)?.matches('.digitando, .na-fila')) x.el.after(pensarNoCard(id));
  }
}
// Edit and Remove on the card. The message is already with the agent (the pipeline delivers at once, and it reads at the step end): it cannot
// be unsent. So, by the same path, a notice goes for it to disregard, and both arrive together at the step end. The
// message stays struck through in the conversation. Edit returns text and attachments to the field; what is sent after is a new message.
// Only with the stage running and no open question: otherwise the pipeline reads the message as answer, resume or change.
// For a card answer, the notice takes question and answer on one line.
const semCitacao = texto => { const c = lerCitada(texto); return c ? `${c.pergunta} ${c.resposta}` : texto; };
const notaDeTirada = (dita, texto = semCitacao(dita)) => tx`Tirei da fila a mensagem anterior${texto ? `: «${texto.length > 300 ? `${texto.slice(0, 300)}…` : texto}»` : ''}. Desconsidere o que ela pedia.`;
async function tirarDoCard(id, x, editar) {
  const c = cardAtual;
  if (id !== conversa || !c || x.tirada || x.parou || !emCurso.has(id) || temPerguntaAberta(id) || !(esperandoLeitura.get(id) ?? []).includes(x)) return;
  x.tirada = true; soAviso(x, tx('Tirando…'));
  const nota = notaDeTirada(x.texto);
  try { await pedir('/api/esteira/mensagem', { numero: c.card.numero, texto: nota }); }
  catch (e) { x.tirada = false; x.el.querySelector('.cv-fila-card')?.remove(); marcarDeNovo(id, x); return erroDoChat(e.message); }
  x.el.classList.remove('na-fila'); x.el.classList.add('tirada');
  const d = x.el.querySelector('.cv-fila-card'); if (d) d.textContent = tx('Tirada · ele vai desconsiderar');
  if (conversa === id) {
    const quando = Date.now();
    atuais.push({ role: 'user', texto: nota, quando }); inicio();
    const el = desenhar('user', nota, false, null, []); el.dataset.quando = quando; el.dataset.hora = String(quando);
    if (editar) {
      const campo = $('pedido');
      if (x.texto) campo.value = campo.value.trim() ? `${campo.value.trimEnd()}\n${x.texto}` : x.texto;
      devolverAnexosAoCampo((x.anexos ?? []).map(a => ({ salvo: a.nome, formato: a.formato, bytes: a.bytes })));
      controles(); campo.focus();
    }
    rolar(true);
  }
}
// The notice did not go: the message waits again with actions.
function marcarDeNovo(id, x) {
  x.el.querySelector('.cv-fila-acoes')?.remove();
  itemDaFila(x.el, { dica: DICA_NA_FILA_CARD, anexos: anexosDoItem(x), acoes: { agora: () => passarNaFrente(id), editar: () => tirarDoCard(id, x, true), tirar: () => tirarDoCard(id, x, false) } });
}
// ---- midway message (Claude Code in common chat, any agent) ----
// With the Claude Code turn in progress, Enter sends the message to the process (/api/claude-code/no-meio): it goes in at the next pause
// between steps without stopping the work, as in Claude Code, with the note to answer now (OUVIU_NO_MEIO, claude-code.mjs). Until it
// reads, it stays dashed after the turn block, with the same card queue item (queue-list.mjs). Read (the server's `lida` step),
// it becomes a normal speech where it was read: the block of what was done until then closes on top of it and work goes on in a new block,
// below (turn-parts.mjs; the stored conversation stays in the same order). Run now and Esc cut the step
// (/api/claude-code/na-frente). Edit and Remove send a notice to disregard, like on the card. One it did not read returns to the
// queue and runs as the next turn; a server that no longer listens (the turn was closing) also returns it to the queue.
// `noMeio` (conversation -> items) lives beside emCurso, at the top. Each item: { id, el, texto, anexos, quando, lida, parou, tirada, aviso }.
function itensNoMeio(id) { return noMeio.get(id) ?? []; }
function esperandoNoMeio(id) { return itensNoMeio(id).filter(x => !x.lida && !x.tirada && !x.aviso); }
// The gateway (the other models, `ouve`) also listens: the message goes to the running turn and it reads at the next boundary between
// tools (site/server/agent.mjs, mensagemNoMeio). There is no way to cut just the step there: Run now and Esc stop the turn
// (chat.abort) and the message runs next, as the next turn.
function ouveNoMeio(id) { const t = emCurso.get(id); return Boolean((t?.claudeCode || t?.ouve) && t.card === undefined && !t.cancelado); }
const rotaNoMeio = (id) => (emCurso.get(id)?.claudeCode ? '/api/claude-code/no-meio' : '/api/agente/no-meio');
const cortaNoMeio = (id) => emCurso.get(id)?.claudeCode === true;
// The one Claude reads between steps does not wait its turn in a queue: it reads at the next step.
const DICA_NO_MEIO = tx('Lida no próximo passo');
// Run now: on Claude Code cuts the step for it to read; on the gateway stops the turn and the message runs next (agoraJa).
const acoesNoMeio = (id, x) => ({ agora: () => (cortaNoMeio(id) ? naFrenteNoMeio(id) : id === conversa && pararTurno({ seguir: true })), editar: () => tirarNoMeio(id, x, true), tirar: () => tirarNoMeio(id, x, false) });
// Only in the open conversation; one arriving with another open is drawn when it returns (mostrar).
function desenharNoMeio(id, x) {
  if (conversa !== id || x.el) return;
  const el = desenhar('user', x.texto, false, null, x.anexos); el.dataset.quando = x.quando; el.dataset.hora = String(x.quando);
  el.classList.add('na-fila', 'no-meio');
  itemDaFila(el, x.aviso ? { dica: tx('Na fila'), anexos: anexosDoItem(x) } : { dica: DICA_NO_MEIO, anexos: anexosDoItem(x), acoes: acoesNoMeio(id, x) });
  x.el = el;
}
function marcarNoMeioDeNovo(id, x) {
  if (!x.el || x.lida) return;
  x.el.querySelector('.cv-fila-card')?.remove(); x.el.querySelector('.cv-fila-acoes')?.remove();
  x.el.classList.add('na-fila');
  itemDaFila(x.el, { dica: DICA_NO_MEIO, anexos: anexosDoItem(x), acoes: acoesNoMeio(id, x) });
}
// What is in the field goes to the running turn. `agora`: cuts the step (Esc with text typed).
function enviarCampoNoMeio(agora = false) {
  const id = conversa, texto = $('pedido').value.trim();
  const anexos = pend.filter(a => a.estado === 'ok' && a.salvo).map(a => ({ nome: a.salvo, formato: a.formato, bytes: a.bytes }));
  if (!texto && !anexos.length) return;
  $('pedido').value = ''; fecharSlash(); if (pend.length) limparAnexos();
  controles(); somDeEnvio();
  enviarNoMeio(id, { texto, anexos, agora });
}
// The `lida` step arriving before the no-meio response (server ids, unique); and, per conversation, those the last turn read.
const lidasAntes = new Set(), lidasDoFim = new Map();
async function enviarNoMeio(id, { texto, anexos = [], agora = false, doCartao = false }) {
  $('chat-erro').hidden = true;
  const caminho = { id, texto };
  if (doCartao) { respostasACaminho.add(caminho); travarPerguntas(); }
  const turno = emCurso.get(id);
  if (turno) turno.releasedHold = false; // sent after the Stop: the queue moves again
  const refs = anexos.map(a => ({ salvo: a.nome, formato: a.formato, bytes: a.bytes }));
  let r;
  if (!cortaNoMeio(id)) agora = false;
  try { r = await pedir(rotaNoMeio(id), { conversa: id, texto, ...(anexos.length && { anexos: anexos.map(a => a.nome) }), ...(agora && { agora: true }) }); }
  catch (e) {
    // Refused text returns to the field; network or server down: goes to the queue, which tries again as the next turn.
    if (e.status === 400 && doCartao) {
      respostasACaminho.delete(caminho);
      if (conversa === id) { travarPerguntas(); erroDoChat(e.message); } else falhas.set(id, { texto: '', skill: null, guardados: [], motivo: e.message });
      return;
    }
    if (e.status === 400 && conversa === id) {
      const campo = $('pedido'); if (texto) campo.value = campo.value.trim() ? `${texto}\n${campo.value}` : texto;
      devolverAnexosAoCampo(refs); controles(); return erroDoChat(e.message);
    }
    r = { entregue: false };
  } finally { respostasACaminho.delete(caminho); } // from here it is already in the conversation or queue
  if (!r?.entregue) {
    // Stop came with it on the way: runs next, like one already in the turn (fecharNoMeio).
    if (emCurso.get(id) === turno && turno?.cancelado) soltarFila(id);
    if (agora) filas.adiantar(id, { texto, skill: null, anexos: refs }); else filas.por(id, { texto, skill: null, anexos: refs });
    if (conversa === id) { pintarFila(); rolar(true); }
    if (!emCurso.has(id)) seguirFila(id);
    else if (agora && conversa === id && !emCurso.get(id).cancelado) pararTurno({ seguir: true });
    controles(); return;
  }
  const x = { id: r.id, texto, anexos, quando: Date.now(), lida: false };
  // The turn ended before this response arrived: its end already said whether it was read. Read, it enters the conversation before the
  // last reply, as the server wrote; unread, goes to the queue.
  if (emCurso.get(id) !== turno) {
    if (!lidasDoFim.get(id)?.has(x.id)) { filas.por(id, { texto, skill: null, anexos: refs }); if (conversa === id) pintarFila(); if (!emCurso.has(id)) seguirFila(id); controles(); return; }
    if (conversa === id) {
      const i = atuais.findLastIndex(m => m.role === 'assistant');
      atuais.splice(i < 0 ? atuais.length : i, 0, { role: 'user', texto, quando: x.quando, ...(anexos.length && { anexos }) });
      persistir(); const e = hist.itens.find(h => h.id === id); if (e) mostrar(e);
    }
    return;
  }
  noMeio.set(id, [...itensNoMeio(id), x]);
  desenharNoMeio(id, x);
  if (agora) ouvindoNoMeio(id);
  if (lidasAntes.delete(x.id)) { x.lida = true; virarFala(id, x); }
  controles(); rolar(true);
}
// The `lida` step: it read. The message leaves the queue and stays right after the block the read closed (acompanhar).
function leuNoMeio(id, eventos) {
  for (const e of eventos) {
    if (e.tipo !== 'lida') continue;
    const x = itensNoMeio(id).find(y => y.id === e.id);
    if (x) { if (!x.lida) { x.lida = true; virarFala(id, x); } continue; }
    // The card one (enviarAoCard, or stored and redrawn): leaves the queue and stays right after the block the read closed.
    let el = conversa === id ? falaDoMeio(e.id) : null;
    // Read before the send response arrived: it is the oldest speech still waiting that response.
    if (!el && conversa === id && cardAtual) { const k = falasEnviando.findIndex(f => f.id === id && f.el.isConnected); if (k >= 0) { el = falasEnviando[k].el; falasEnviando.splice(k, 1); el.dataset.meio = e.id; esperandoFala.add(id); } }
    if (el) leuNoCard(id, e.id, el); else lidasAntes.add(e.id);
  }
}
// The closed part `d` enters the conversation. The message that closed it (`seguinte`) is already before the live block (the card one, stored and
// redrawn, with its answer right below): the part goes right above it. Otherwise before the live block, and the message moves
// below it when the read passes (virarFala).
function porParte(d, seguinte, vivo) {
  d.classList.add('sem-entrada'); // what it brings was already in view in the live block: fading again is blinking
  const fechou = seguinte?.tipo === 'meio' ? falaDoMeio(seguinte.id) : null;
  if (fechou && fechou.parentNode === vivo.parentNode && fechou.compareDocumentPosition(vivo) & Node.DOCUMENT_POSITION_FOLLOWING) fechou.before(d);
  else vivo.before(d);
}
// The owner speech the card read mid-stage: `meio` is the id the `lida` step carries (pipeline.mjs, mensagem).
const falaDoMeio = (idm) => [...$('conversa').querySelectorAll(':scope > .cv-msg.user[data-meio]')].find(d => d.dataset.meio === idm) ?? null;
function leuNoCard(id, idm, el) {
  lidasNaTela.add(el);
  if (tirarDaFila(id, x => x.el === el)) trazerResposta(id);
  emCurso.get(id)?.passos?.ler?.(idm);
  virarFala(id, { id: idm, el });
}
// The owner speeches it already read (the queue does not mark them again when the send response arrives after the read).
const lidasNaTela = new WeakSet();
// The speeches sent to the card whose send response has not arrived: a `lida` arriving before it is one of these.
const falasEnviando = [];
// The card read without the `lida` step (old server, or lost step): the steps show where (ondeLeu) and the read enters there,
// before the event showing it, as if the `lida` step had come.
function lidaPelosPassos(id, eventos) {
  for (const x of esperandoLeitura.get(id) ?? []) {
    const idm = x.el.dataset.meio;
    if (x.parou || x.tirada || !idm || lidasNaTela.has(x.el) || eventos.some(e => e.tipo === 'lida' && e.id === idm)) continue;
    const i = ondeLeu({ fim: x.fim }, eventos);
    if (i >= 0) eventos.splice(i, 0, { tipo: 'lida', id: idm });
  }
}
function virarFala(id, x) {
  const el = x.el; if (!el?.isConnected) return;
  el.classList.remove('na-fila', 'aberto'); el.querySelector('.cv-fila-acoes')?.remove(); el.querySelector('.cv-fila-card')?.remove();
  // Right after the block it closed; without block (it read before any step of the part), before the live block. Already in
  // place, does not move (moving removes from screen and puts again).
  const bloco = [...el.parentNode.querySelectorAll(':scope > .cv-msg[data-corte]')].find(d => d.dataset.corte === x.id);
  const vivo = emCurso.get(id)?.pendente;
  const mover = fazer => { el.classList.add('sem-entrada'); fazer(); }; // was already in view: changes place without entering again
  if (bloco) { if (proximaFala(bloco) !== el) mover(() => bloco.after(el)); }
  else if (vivo?.isConnected && vivo.parentNode === el.parentNode && el.compareDocumentPosition(vivo) & Node.DOCUMENT_POSITION_PRECEDING) mover(() => vivo.before(el));
}
// The next speech, not counting the time between speeches or what the tasks chat puts between them.
function proximaFala(el) { let n = el.nextElementSibling; while (n?.matches('.cv-quando, .ch-criadas, .ch-nota, .ch-main, .ch-ponta')) n = n.nextElementSibling; return n; }
// Esc counted on Claude Code: it cuts the step and reads now. The message stays where it was read, as on the `lida` step (which comes later).
function ouvindoNoMeio(id) {
  for (const x of esperandoNoMeio(id)) { x.parou = true; x.lida = true; emCurso.get(id)?.passos?.ler?.(x.id); virarFala(id, x); }
}
async function naFrenteNoMeio(id) {
  const esperando = esperandoNoMeio(id).filter(x => !x.parou);
  if (id !== conversa || !esperando.length || !cortaNoMeio(id)) return;
  for (const x of esperando) { x.el?.classList.remove('aberto'); const d = x.el?.querySelector('.cv-fila-card'); if (d) d.disabled = true; }
  let r = null;
  try { r = await pedir('/api/claude-code/na-frente', { conversa: id }); } catch (e) { erroDoChat(e.message); }
  if (r?.entregue) ouvindoNoMeio(id); else for (const x of esperando) marcarNoMeioDeNovo(id, x);
}
async function tirarNoMeio(id, x, editar) {
  if (id !== conversa || x.lida || x.tirada || x.parou || !ouveNoMeio(id)) return;
  x.tirada = true; soAviso(x, tx('Tirando…'));
  const nota = notaDeTirada(x.texto);
  let r = null;
  try { r = await pedir(rotaNoMeio(id), { conversa: id, texto: nota }); } catch (e) { erroDoChat(e.message); }
  if (!r?.entregue) { x.tirada = false; return marcarNoMeioDeNovo(id, x); }
  if (x.el) { x.el.classList.remove('na-fila'); x.el.classList.add('tirada'); const d = x.el.querySelector('.cv-fila-card'); if (d) d.textContent = tx('Tirada · ele vai desconsiderar'); }
  const aviso = { id: r.id, texto: nota, anexos: [], quando: Date.now(), lida: false, aviso: true };
  noMeio.set(id, [...itensNoMeio(id), aviso]);
  desenharNoMeio(id, aviso);
  if (editar && conversa === id) {
    const campo = $('pedido');
    if (x.texto) campo.value = campo.value.trim() ? `${campo.value.trimEnd()}\n${x.texto}` : x.texto;
    devolverAnexosAoCampo(x.anexos.map(a => ({ salvo: a.nome, formato: a.formato, bytes: a.bytes })));
    controles(); campo.focus();
  }
  rolar(true);
}
// Turn end. `lidas`: the ids the server says it read (without its response, the `lida` step seen live counts). The read ones
// stay as speeches and return to enter the conversation before the reply; unread ones leave the screen and go to the front of the
// queue (the remove notice and the removed one do not return). `falhou`: the turn errored and nothing midway counts; the queue stops, like the question
// returning to the field.
function fecharNoMeio(id, { lidas = null, falhou = false } = {}) {
  const itens = itensNoMeio(id); noMeio.delete(id);
  const foi = x => !falhou && (lidas ? lidas.has(x.id) : x.lida);
  const voltam = itens.filter(x => !foi(x) && !x.tirada && !x.aviso && !x.adotada).map(x => ({ texto: x.texto, skill: null, anexos: x.anexos.map(a => ({ salvo: a.nome, formato: a.formato, bytes: a.bytes })) }));
  for (const x of itens) { if (!foi(x)) x.el?.remove(); else if (!x.lida) { x.lida = true; virarFala(id, x); } }
  for (const item of voltam.reverse()) { if (falhou) filas.devolver(id, item); else filas.adiantar(id, item); }
  tirarDaConversa(id, voltam.map(x => x.texto));
  // Sent midway and stopped: the message is what they want now, so it runs next; the queue only waits when there is none.
  if (voltam.length && !falhou) soltarFila(id);
  if (voltam.length && conversa === id) pintarFila();
  return itens.filter(foi).map(x => ({ id: x.id, role: 'user', texto: x.texto, quando: x.quando, ...(x.anexos.length && { anexos: x.anexos }) }));
}
// Read ones another tab sent: this one only knows them by the server response. Without them, writing the exchange would erase the owner message.
function comAsDeOutraAba(minhas, doServidor) {
  const porId = new Map(minhas.map(m => [m.id, m])), delas = (Array.isArray(doServidor) ? doServidor : []).filter(m => typeof m?.id === 'string' && typeof m.texto === 'string');
  const todas = delas.map(m => porId.get(m.id) ?? { id: m.id, role: 'user', texto: m.texto, ...(Number.isFinite(m.quando) && { quando: m.quando }), ...(m.anexos?.length && { anexos: anexosValidos(m.anexos.map(a => (typeof a === 'string' ? { nome: a } : a))) }) });
  const ids = new Set(delas.map(m => m.id));
  return [...minhas.filter(m => !ids.has(m.id)), ...todas];
}
const lidasDoServidor = r => (Array.isArray(r?.noMeio) || Array.isArray(r?.naoLidas) ? new Set((r.noMeio ?? []).map(m => m.id)) : null);
// The answer to who interrupted, the server writes when it goes out; if the read arrives before the write, tries once more.
async function trazerResposta(id) {
  const antes = atuais.length;
  for (const espera of [200, 1500]) { await new Promise(ok => setTimeout(ok, espera)); if (conversa !== id) return; await recarregarMensagens(); if (atuais.length > antes) { esperandoFala.delete(id); return; } }
}
// Returns true when one waiting for its answer (Esc) left.
function tirarDaFila(id, leu = () => true) {
  let respondeu = false;
  const ficam = (esperandoLeitura.get(id) ?? []).filter(x => {
    if (!leu(x)) return true;
    respondeu ||= x.parou === true; if (!x.parou) esperandoFala.add(id);
    x.el.classList.remove('na-fila', 'aberto');
    x.el.querySelector('.cv-fila-card')?.remove(); x.el.querySelector('.cv-fila-acoes')?.remove(); return false;
  });
  if (ficam.length) esperandoLeitura.set(id, ficam); else esperandoLeitura.delete(id);
  return respondeu;
}
async function passarNaFrente(id) {
  if (id !== conversa || !cardAtual || !(esperandoLeitura.get(id) ?? []).some(x => !x.parou && !x.tirada)) return;
  const esperando = esperandoLeitura.get(id).filter(x => !x.tirada), dicas = esperando.map(x => x.el.querySelector('.cv-fila-card')).filter(Boolean);
  for (const x of esperando) x.el.classList.remove('aberto');
  for (const d of dicas) d.disabled = true;
  try {
    const r = await pedir('/api/esteira/na-frente', { numero: cardAtual.card.numero });
    if (r.entregue) parouParaOuvir(id); else for (const x of esperando) soAviso(x, tx('Guardada para a próxima etapa'));
  } catch (e) { for (const d of dicas) d.disabled = false; erroDoChat(e.message); }
}
// The open conversation may be a card's but the card has not arrived (loading) or GET failed: returns the notice, or null.
function cardIncerto() {
  if (cardAtual || !conversa || !esteiraDoAgente()) return null;
  if (cartoes.has(conversa)) return AVISO_CARD_CARREGANDO;
  const s = situacaoCard.get(conversa);
  if (s === 'carregando' || s === 'card') return AVISO_CARD_CARREGANDO;
  if (s === 'erro') { conferirConversa(); return AVISO_CARD_ERRO; }
  return null;
}
// Account and model go on creation and stay on the card until the end. The repo comes from the request text or the repo question.
// The request enters at once as owner speech, with the "thinking" and empty field; the card is created behind and the same "thinking" continues
// in the card conversation until the stage opens. Failed: the speech leaves, text and attachments return to the field and the reason appears.
let criandoCard = false;
async function criarPedido(pedido) {
  if (criandoCard) return;
  // The card writes the version the menu shows marked, even the factory one: it stays on it to the end.
  const modelo = $('escolher-versao').value || modeloAtual, esforco = esforcoAtual, anexos = pend.map(a => ({ nome: a.salvo, formato: a.formato, bytes: a.bytes })), guardados = pend;
  $('chat-erro').hidden = true; $('enviar').disabled = true; criandoCard = true;
  $('pedido').value = ''; pend = []; pintarAnexos(); $('chat-inicio').hidden = true;
  const fala = desenhar('user', pedido, false, null, anexos), pensando = blocoPensando(digitando(false));
  fala.after(pensando); rolar(true); somDeEnvio();
  let id = null;
  try {
    // DeepSeek uses no account: it does not even go.
    const { card } = await pedir('/api/esteira/criar', { agente: agenteId, pedido, ...(usaConta(modelo) && { conta: contaAtual }), modelo, esforco, ...(anexos.length && { anexos: anexos.map(a => a.nome) }) });
    if (typeof card?.conversa !== 'string') throw new Error(tx('O servidor não devolveu a conversa do card.'));
    id = card.conversa.toLowerCase();
    const lista = (await lerHist(agenteId, true)).itens; if (lista.length) hist.itens = lista;
    if (!hist.itens.some(e => e.id === id)) hist.itens = [{ id, titulo: tituloDe([{ role: 'user', texto: pedido }]), quando: new Date().toISOString(), agente: agenteId, mensagens: [{ role: 'user', texto: pedido, ...(anexos.length && { anexos }) }] }, ...hist.itens];
    cartoes.add(id); for (const a of guardados) if (a.previa) URL.revokeObjectURL(a.previa); escolhaDoPedido = { modelo: null, esforco: null };
    pensarNoCard(id, pensando);
    retomar(id);
    // The card conversation redraws the same speech in the same place: it does not enter again.
    fala.remove(); [...$('conversa').querySelectorAll(':scope > .cv-msg.user')].at(-1)?.classList.add('sem-entrada');
  } catch (e) {
    if (id && pensandoDoCard.get(id)?.el === pensando) tirarPensandoDoCard(id);
    fala.remove(); pensando.remove(); clearInterval(pensando._relogio); separarDepois(); inicio();
    voltarAoCampo(pedido, guardados);
    erroDoChat(e.message);
  } finally { criandoCard = false; }
  controles();
}
// Stage running (server progress): steps enter live in the card conversation, like a common conversation's.
function adotarEtapa(t) {
  // The "thinking" entered with the owner speech becomes the stage card: the same element, without leaving the screen and entering again.
  const ja = tirarPensandoDoCard(t.conversa, { manter: true }), adotado = ja?.isConnected === true;
  if (ja && !adotado) ja.remove();
  const id = t.conversa, pendente = adotado ? ja : digitando(false);
  if (adotado) { pendente.dataset.desde = String(Date.now()); pendente.classList.add('sem-entrada'); }
  cartoes.add(id);
  const turno = { abortar: null, pendente, remoto: true, claudeCode: true, card: t.card };
  turno.passos = acompanhar(pendente, id, { retomar: true, card: true, aoVirar: () => terminarEtapa(id, turno) });
  emCurso.set(id, turno);
  if (id === conversa) {
    const ponta = $('esteira-ponta'), espera = ponta.querySelector('.es-espera'); if (espera) { espera.remove(); pendente.classList.add('sem-entrada'); } if (!ponta.childElementCount) ponta.hidden = true;
    // The adopted "thinking" already the last speech does not move.
    if (!adotado || proximaFala(pendente)?.matches('.cv-msg')) $('conversa').insertBefore(pendente, ponta);
    rolar(); controles();
  }
}
const etapasFechando = new Set();
// The card reread may bring the stage's last speech before the screen sees its `fim`: the stage closes first, and the speech enters
// the live block instead of beside it. Returns true when the closer rereads the conversation.
async function fecharEtapaAcabada(id, novo) {
  if (etapasFechando.has(id)) return true;
  const t = emCurso.get(id), daqui = novo.itens.find(e => e.id === id);
  if (t?.card === undefined || !t.passos || !daqui) return false;
  if (!mensagensDe(daqui).slice(atuais.length).some(m => m.role === 'assistant' && !m.andamento)) return false;
  if (!await t.passos.acabou()) return false;
  await terminarEtapa(id, t);
  return true;
}
async function terminarEtapa(id, t) {
  if (emCurso.get(id) !== t) return;
  emCurso.delete(id);
  etapasFechando.add(id);
  try { await t.passos.parar(); } finally { etapasFechando.delete(id); }
  // The card only leaves when what comes after is on screen. The just-finished turn is read now: with the read kept
  // under 20 s, the new speech was left without its block and it entered later, pushing the conversation.
  turnosLidos.delete(id);
  // The step's stored speech enters its live block (turnoFechando), without a frame without it or with it twice.
  if (conversa === id) await fecharNoLugar(id, t.pendente, async () => {
    // The reply is written right after the stage end: if the read arrives before it, live text waits on screen.
    for (const espera of [0, 400, 1500]) {
      if (espera) await new Promise(ok => setTimeout(ok, espera));
      if (conversa !== id) return;
      await recarregarMensagens();
      if (turnoFechando.get(id)?.virou || !t.passos.temTexto()) break;
    }
    // Cut by midway messages: the conversation repaints from the stored turn (the same cut, in completarTraces), as
    // after reloading; what is already on screen stays.
    const entrada = t.passos.estado.cortes?.length ? hist.itens.find(e => e.id === id) : null;
    if (entrada && conversa === id) { assinaturaCard = ''; mostrar(entrada); inicio(); controles(); rolar(); }
    await atualizarCard(true);
  });
  else t.pendente.remove();
  controles();
}
// A message that never went to the server (the screen failed, or the account check refused): speech and "thinking" leave, and what
// was typed returns to the field, with attachments and skill (or the item returns to the queue), with the reason in view. Outside the conversation
// (the person opened another midway), the text returns to the field when they resume this one.
function desfazerEnvio({ id, pergunta, usuario, pendente, passos, daFila, texto, skill, guardados, tarefa }, motivo) {
  emCurso.delete(id); passos?.parar?.(); pendente?.remove(); usuario?.remove(); separarDepois(); // the time of the speech that left leaves along
  const k = atuais.lastIndexOf(pergunta); if (k >= 0) atuais.splice(k, 1);
  try {
    if (daFila?.doCartao) { if (conversa === id) travarPerguntas(); else if (motivo) falhas.set(id, { texto: '', skill: null, guardados: [], motivo }); }
    else if (daFila) devolverAFila(id, daFila);
    else if (conversa === id) { voltarAoCampo(texto, guardados); if (skill) escolher(skill); if (tarefa) tarefas.ligar(tarefa); }
    else falhas.set(id, { texto, skill, guardados, motivo, tarefa });
    if (conversa === id) inicio();
    controles();
  } catch { /* text already returned to the field; the notice below is what matters */ }
  if (motivo && conversa === id) erroDoChat(motivo);
}
// Refused before going: text returns to the field without erasing what the person typed after, and attachments return ahead of new ones.
function voltarAoCampo(texto, guardados = []) {
  const campo = $('pedido');
  campo.value = campo.value.trim() ? `${texto}\n${campo.value}` : texto;
  if (guardados.length) { pend = [...guardados, ...pend]; pintarAnexos(); }
  controles();
}
// How many times each conversation's queue item returned for "still answering" (see the enviar catch).
const tentativasOcupada = new Map();
// `daFila`: {texto, skill} waiting in the queue; does not touch the field, which may have another message being written. With
// `doCartao` it is the answer given now on a question card: the field also stays, and the rest is like a message typed in it.
async function enviar(evento, daFila) {
  evento?.preventDefault();
  const doCartao = daFila?.doCartao === true;
  if (!daFila) falaComPerguntas = null;
  // With the voice screen open the conversation is its: no text turn underneath.
  if (voz?.ocupada?.()) return;
  if (aberturaFalhou && !daFila) return erroDoChat(tx('A conversa não abriu direito, então a mensagem não foi enviada. Ela ficou no campo: recarregue a página e mande de novo.'));
  if (!daFila && (cardAtual || modoNovoPedido())) {
    const escrito = $('pedido').value.trim();
    if (!escrito || $('enviar').disabled || criandoCard) return;
    return cardAtual ? enviarAoCard(escrito) : criarPedido(escrito);
  }
  // A queue item in a card conversation goes to the card; card still uncertain: neither common route nor queue moving.
  if (daFila && cardAtual) return enviarAoCard(daFila.texto, false, daFila);
  const incerto = cardIncerto();
  if (incerto) { if (daFila) devolverAFila(conversa, daFila); return erroDoChat(incerto); }
  const texto = daFila ? daFila.texto : $('pedido').value.trim();
  // Typed "yes" with a request waiting in this conversation approves via the card (aprovarPeloSim); without request, goes as a message.
  if (!daFila && !somenteLeitura && !skillEscolhida && !tarefas.ligada() && !pend.length && ehSim(texto) && await aprovarPeloSim()) return;
  // Claude Code turn in progress: the message goes to it and enters at the next pause between steps. With a skill chosen, the usual
  // queue (the skill opens its own turn).
  // The item from Edit returns to the queue in its place (does not go to the running turn as midway message).
  const edicao = !daFila && edicaoDaFila?.conversa === conversa ? edicaoDaFila : null;
  if (!daFila && ocupada()) { if ((texto || pend.length) && !$('enviar').disabled) { if (ouveNoMeio(conversa) && !skillEscolhida && !tarefas.ligada() && !edicao) enviarCampoNoMeio(); else porNaFila(conversa, { texto, skill: skillEscolhida, anexos: refsDosPendentes(), tarefa: tarefas.ligada()?.numero }, edicao); } return; }
  if (ocupada() || !agente?.disponivel || (!texto && !(daFila ? daFila.anexos?.length : pend.length)) || (!daFila && $('enviar').disabled)) return;
  const criar = !daFila && criando ? criacao() : undefined;
  if (!daFila && criando && !criar) { $('criar-nome').focus(); return; }
  // Without login (or binary) the server does not even run. An account without a good read yet is checked after the speech and "thinking"
  // are on screen (right below): the check wait does not hold the message.
  const conferirConta = usaConta(modeloAtual) && !podeEnviar(estadoDaConta());
  // The reply returns to this conversation even if the person opens another midway.
  const id = conversa, abortar = new AbortController();
  $('chat-erro').hidden = true; falhas.delete(id);
  if (!daFila || doCartao) soltarFila(id);
  if (!daFila) edicaoDaFila = null;
  const skill = daFila ? (daFila.skill ?? null) : skillEscolhida, tarefa = (daFila ? daFila.tarefa : tarefas.ligada()?.numero) ?? undefined;
  // The account goes out before the skill chip vanishes, and the conversation stays on it from then on (Claude resumes its session). With the
  // account being checked, it goes after the check.
  const contaDaSkill = () => (usaConta(modeloAtual) && contasLigadas() ? contaPara(skill).conta : undefined);
  let contaDoEnvio = conferirConta ? undefined : contaDaSkill();
  if (contaDoEnvio) contaFixa = contaDoEnvio;
  // A queue item takes the attachments in the field when it entered the queue (only the reference of what was uploaded).
  const anexos = daFila ? anexosParaEnviar(daFila.anexos) : pend.map(a => ({ nome: a.salvo, formato: a.formato, bytes: a.bytes })), guardados = daFila ? [] : pend;
  if (!daFila) { pend = []; pintarAnexos(); }
  // A conversation continuing another: the first send takes the summary, which this new session's agent has not seen.
  const resumo = atuais.some(m => m.role === 'user') ? undefined : atuais.find(m => m.resumo)?.texto;
  const pergunta = { role: 'user', texto, skill: skill ?? undefined, anexos: anexos.length ? anexos : undefined, tarefa };
  let usuario, pendente, passos, turno;
  try {
    atuais.push(pergunta); inicio();
    if (!daFila) { $('pedido').value = ''; escolher(null); tarefas.soltar(); }
    if (atuais.length > MAX_MSGS) atuais = atuais.slice(-MAX_MSGS);
    $('conversa').querySelectorAll('.cv-continuar').forEach(n => n.remove());
    usuario = desenhar('user', texto, false, skill, anexos); tarefas.marcarFala(usuario, tarefa); pendente = digitando(); passos = acompanhar(pendente, id);
    turno = { abortar, pendente, passos, claudeCode: ehClaudeCode(modeloAtual), ouve: !ehClaudeCode(modeloAtual) };
    emCurso.set(id, turno); controles(); if (!conferirConta) persistir();
  } catch (e) {
    // The screen broke before the message left: nothing went to the server. It returns to the field (or queue), with the reason
    // in view, instead of vanishing (21 Dec 2026: the send erased the field and stopped here).
    console.error(e);
    desfazerEnvio({ id, pergunta, usuario, pendente, passos, daFila, texto, skill, guardados, tarefa }, tx('A mensagem não foi enviada: a tela falhou ao mostrá-la. Ela ficou no campo; tente de novo ou recarregue a página.'));
    return;
  }
  if (conferirConta) {
    await atualizarEstadoClaudeCode();
    // Without login, or the person switched conversation during the check (model and project would already be the other's): nothing went to the
    // server. The speech leaves and text returns to the field (or item to queue), with the reason.
    if (conversa !== id || !podeEnviar(estadoDaConta())) {
      desfazerEnvio({ id, pergunta, usuario, pendente, passos, daFila, texto, skill, guardados, tarefa }, conversa === id ? bolinha(estadoDaConta()).dica : '');
      // No Claude in the chat because the installation has no terminal: the reason is that, not the sign-in.
      if (conversa === id && !estadoClaudeCode && chatDeTarefas()) {
        if (!opcoesPedidas) await pedirOpcoesDaEsteira();
        if (conversa === id && opcoesDaEsteira?.semAcesso) mostrarSemAcesso();
      }
      return;
    }
    contaDoEnvio = contaDaSkill();
    if (contaDoEnvio) contaFixa = contaDoEnvio;
    persistir();
  }
  if (!daFila || doCartao) somDeEnvio();
  try {
    const doContinuar = daFila?.continuar === true ? { continuar: true } : {};
    const envio = () => pedir(rotaDaMensagem(modeloAtual), { ...doContinuar, ...(ehClaudeCode(modeloAtual) ? corpoDoClaudeCode({ texto, conversa: id, esforco: esforcoAtual, conta: contaDoEnvio, anexos: anexos.map(a => a.nome), modelo: modeloAtual, agente: agenteId, skill, projeto: projetoAtual && projetos[projetoAtual] ? projetoAtual : undefined, resumo, tarefa }) : { texto, conversa: id, ...daConversa(), ...(anexos.length && { anexos: anexos.map(a => a.nome) }), ...(criar && { criar }), ...(projetoAtual && projetos[projetoAtual] && { projeto: projetoAtual }), ...(skill && { skill, chamada: true }), ...(telaAtual && { tela: { de: telaAtual.de, ...(telaAtual.skill && { skill: telaAtual.skill }), ...(telaAtual.pessoa && { pessoa: telaAtual.pessoa }) } }), ...(resumo && { resumo }), navegador, ...(modeloAtual && { modelo: modeloAtual, esforco: esforcoAtual }) }) }, abortar.signal);
    let r;
    for (let tries = 0; ; tries++) {
      try { r = await envio(); break; } catch (e) {
        // Sent in the instant the previous reply was closing: nothing to join on the server, only a moment to wait.
        // A queue item has its own wait (below, in the catch), unless it was stopped.
        if (!ehConversaOcupada(e) || (daFila && !doCartao && !turno.stopAsked)) throw e;
        turno.refused = true;
        if (!turno.stopAsked) {
          const giveUp = tries >= CLOSING_TRIES || await turnRunning(id);
          if (!giveUp) await new Promise(r => setTimeout(r, CLOSING_WAIT_MS));
          else if (!turno.stopAsked) throw e;
        }
        // Stop before or during the wait: this message never started, so it is not sent again, whatever the server says of the previous one.
        // A `fechando` answered before this refusal had released the queue the Stop held: held again.
        if (turno.stopAsked) { turno.cancelado = true; if (turno.releasedHold) turno.segurarFila = true; throw new DOMException('', 'AbortError'); }
        turno.refused = false;
      }
    }
    limparFechando();
    // The server found the requested account out of the registry and used another: the conversation goes on with it, and the notice stays in view.
    if (r?.escolha?.avisoConta && conversa === id) { contaFixa = r.escolha.conta; pintarEstadoClaudeCode(); avisoConta = r.escolha.avisoConta; pintarConta(); }
    await concluir(id, r, { passos, pendente, guardados });
  } catch (e) {
    limparFechando();
    // Network dropped (phone with screen off) or the tunnel cut the long request: the agent goes on on the server. The page starts asking for it.
    if ((e instanceof TypeError || e.caminho) && emCurso.has(id)) { emCurso.get(id).remoto = true; vigiarRemotos(); return; }
    // Stop erases nothing: the question stays, with the steps done. The queue only goes on if Stop was for an item to pass
    // (Run now, Esc with text); the owner's Stop holds it (pararTurno, segurarSeParou in finally).
    if (emCurso.get(id)?.cancelado && (e.name === 'AbortError' || e.status === 499)) { await concluir(id, { mensagem: '_Parado a pedido._', parado: true }, { passos, pendente, guardados }); return; }
    passos.parar(); pendente.remove(); emCurso.delete(id);
    // A queue item that hit the previous turn still closing (lint, test, merge): goes back to the front without stopping the queue and
    // tries again in 5 s, up to 12 times; after that the previous behavior counts (queue stops).
    if (daFila && !doCartao && tentarDeNovo(e, tentativasOcupada.get(id) ?? 0)) {
      fecharNoMeio(id, { falhou: true });
      tentativasOcupada.set(id, (tentativasOcupada.get(id) ?? 0) + 1);
      hist.itens = hist.itens.map(x => x.id === id && x.mensagens.at(-1)?.role === 'user' ? { ...x, mensagens: x.mensagens.slice(0, -1) } : x);
      if (conversa === id) { atuais.pop(); (usuario.isConnected ? usuario : [...$('conversa').querySelectorAll('.cv-msg.user')].at(-1))?.remove(); inicio(); }
      filas.adiantar(id, daFila); pintarFila(); controles();
      setTimeout(() => seguirFila(id), ESPERA_OCUPADA_MS);
      return;
    }
    tentativasOcupada.delete(id);
    if ((!daFila || doCartao) && ehConversaOcupada(e) && await entrarNoTurnoEmCurso(id, { texto, skill, anexos, usuario, tarefa, doCartao })) { for (const a of guardados) if (a.previa) URL.revokeObjectURL(a.previa); return; }
    // The midway ones do not count on a failed turn: return to the queue, which stops.
    fecharNoMeio(id, { falhou: true });
    // The question stays in the conversation, unanswered, with the reason and "Try again" (pintarMandar): nothing the owner wrote
    // vanishes, nor the queue item. The queue stops, so the next do not hit the same error.
    const motivo = motivoDaFalha(e);
    for (const a of guardados) if (a.previa) URL.revokeObjectURL(a.previa);
    if (daFila && !doCartao) filas.parar(id);
    marcarSemResposta(id, pergunta, motivo, usuario, { encerrada: e?.codigo === 'conversa-encerrada' });
    if (conversa !== id) falhas.set(id, { texto: '', skill: null, guardados: [], motivo: '' });
    const tinha = conversa === id ? atuais.length : hist.itens.find(x => x.id === id)?.mensagens.length ?? 0;
    if (e.name !== 'AbortError') recuperar(id, tinha, texto);
  } finally { segurarSeParou(id, turno); renderHist(); controles(); if (conversa === id) { focarSemTeclado(); pintarFila(); } setTimeout(() => seguirFila(id), 0); }
}
const isTurnOf = (id) => (t) => t.conversa === id && t.card === undefined && (t.agente ?? null) === agenteId;
const turnRunning = async (id) => { try { return Boolean((await pedir('/api/agente/andamento')).andamento?.some(isTurnOf(id))); } catch { return false; } };
// The server refused because the conversation is already answering another send (from another screen, or this one before reload), and this screen did
// not know. Not a failure: the screen starts showing the running turn and the message enters it, like any sent midway.
// Returns false, touching nothing, when the server has no such turn running.
async function entrarNoTurnoEmCurso(id, { texto, skill, anexos, usuario, tarefa, doCartao }) {
  let lido;
  try { lido = await pedir('/api/agente/andamento'); } catch { return false; }
  if (emCurso.has(id) || !lido.andamento?.some(isTurnOf(id))) return false;
  // The stored conversation may have speeches this screen did not see; without database, the screen's stays, without the just refused speech.
  const salva = (await lerHist(agenteId, true)).itens.find(x => x.id === id);
  if (emCurso.has(id)) return false;
  hist.itens = hist.itens.map(x => (x.id !== id ? x : salva ?? (x.mensagens.at(-1)?.role === 'user' ? { ...x, mensagens: x.mensagens.slice(0, -1) } : x)));
  if (conversa === id) { atuais.pop(); usuario?.remove(); }
  await adotarAndamento(lido);
  const entrada = hist.itens.find(x => x.id === id);
  if (conversa === id && entrada) mostrar(entrada);
  if (ouveNoMeio(id) && !skill && !tarefa) await enviarNoMeio(id, { texto, anexos, doCartao });
  else { filas.por(id, { texto, skill, tarefa, anexos: anexos.map(a => ({ salvo: a.nome, formato: a.formato, bytes: a.bytes })) }); pintarFila(); }
  if (conversa === id) rolar(true);
  return true;
}
// The reason at the foot of the unanswered question: the server sentence, without "Try again" (the button is beside).
function motivoDaFalha(e) {
  if (e?.name === 'AbortError') return tx('Pedido cancelado.');
  const m = String(e?.message ?? '').trim().replace(/\s*Tente (?:novamente|de novo)( em um minuto)?\.?$/i, '');
  return m || tx('O agente não conseguiu responder.');
}
// A failed turn's question stays where it is, marked unanswered (`naoLida` + `motivo`), and goes to the database like that.
// `div`: the bubble drawn on send (who left and returned has another; the screen's last question counts).
// `encerrada`: the conversation does not go on with this agent, and the foot takes the question to a new one instead of retrying.
function marcarSemResposta(id, pergunta, motivo, div = null, { encerrada = false } = {}) {
  const marca = { naoLida: true, motivo, ...(encerrada && { encerrada }) };
  Object.assign(pergunta, marca);
  if (conversa === id) {
    const el = div?.isConnected ? div : [...$('conversa').querySelectorAll(':scope > .cv-msg.user')].at(-1);
    if (el) { el._m = pergunta; el.classList.add('nao-lida'); }
    persistir(); pintarContinuar(); travarPerguntas(); rolar(true); // without reaching the agent it answers nothing: the card opens again
  }
  const e = hist.itens.find(x => x.id === id);
  if (!e) return;
  const k = e.mensagens.findLastIndex(m => m.role === 'user');
  if (k >= 0 && e.mensagens[k] !== pergunta) e.mensagens = e.mensagens.map((m, n) => (n === k ? { ...m, ...marca } : m));
  // Only the mark changed (the text is the same): without `forcar` archiving would think nothing changed and the database would lack the question.
  salvarEntrada(e, { forcar: true }); gravarHist(); renderHist();
}
const respostaAoMeioDe = r => (typeof r?.respostaAoMeio?.texto === 'string' && r.respostaAoMeio.texto.trim() ? { role: 'assistant', texto: r.respostaAoMeio.texto, respostaAoMeio: true, ...(r.modelo && { modelo: r.modelo }) } : null);
// Reply (or the "stopped" of the Stop button) enters the conversation with the steps done.
async function concluir(id, r, { passos, pendente, guardados }) {
  for (const a of guardados) if (a.previa) URL.revokeObjectURL(a.previa);
  const e = await passos.parar({ esperarFim: r.parado !== true });
  if (r.parado === true) r = { ...r, mensagem: comOQueDisse(passos.texto?.(), r.mensagem) };
  // The midway read ones enter the conversation where it read them (turn parts); the others return to the queue.
  let lidas = lidasDoServidor(r);
  if (!lidas && r.parado === true) {
    // OpenClaw's Stop cuts here, without the server response: its same rule (semRespostaAoParar).
    const voltam = semRespostaAoParar(itensDosPassos(e.passos, e.cortes), Boolean(String(e.parcial ?? '').trim()));
    if (voltam.size) lidas = new Set(itensNoMeio(id).filter(x => x.lida && !voltam.has(x.id)).map(x => x.id));
  }
  if (lidas) { lidasDoFim.set(id, lidas); if (r.parado === true && e.cortes?.length) e.cortes = e.cortes.filter(c => lidas.has(c.id)); }
  const doMeio = comAsDeOutraAba(fecharNoMeio(id, { lidas }), r.noMeio);
  const cortado = e.cortes?.length > 0;
  const extra = passosValidos({ passos: e.passos.map(paraGravar), t0: e.t0, trace: traceParaGravar(e), pensamento: e.pensamento, aprovacoes: e.aprovacoes, prints: e.prints, duracao: Date.now() - ((cortado && passos.inicioDaParte?.()) || (passos.desde?.() ?? Number(pendente.dataset.desde))), parado: r.parado === true });
  const custo = Number.isFinite(r.custo) ? { custo: r.custo, modelo: r.modelo ?? undefined } : {};
  const mensagem = { role: 'assistant', texto: r.mensagem, ...extra, ...custo, ...usoValido(r) };
  const pedindo = extra.aprovacoes?.findLast(a => a.estado === 'pendente');
  // Cut by midway messages: the exchange goes in time order (trocaCortada), with the server-written texts.
  const troca = cortado ? trocaCortada(e, mensagem, doMeio, Array.isArray(r.partes) ? r.partes.filter(p => typeof p?.fala === 'string').map(p => p.fala) : null) : [...doMeio.map(({ id: _id, ...m }) => m), mensagem];
  // It read a midway message and stayed silent: the server ran a short turn only to answer (respostaAoMeio), which enters
  // right after the final, like the stored conversation (turn-switch.mjs).
  const aoMeio = respostaAoMeioDe(r);
  if (aoMeio) troca.push(aoMeio);
  // The approval request rings in place of the reply that brought it.
  if (pedindo) chamarAtencao(pedindo, id); else if (r.parado !== true && r.mensagem) somDeResposta(id, r.mensagem);
  if (conversa !== id) { pendente.remove(); emCurso.delete(id); for (const m of troca) anexarFora(id, m); return; }
  if (cortado) {
    fecharCriacao();
    // The screen is redrawn from the stored conversation: what stays is what returns on reload.
    if (r.aviso) { usarModelo(r.escolha?.modelo, r.escolha?.esforco); erroDoChat(r.aviso); }
    atuais.push(...troca);
    if (atuais.length > MAX_MSGS) atuais = atuais.slice(-MAX_MSGS);
    emCurso.delete(id); persistir();
    const entrada = hist.itens.find(h => h.id === id);
    await fecharNoLugar(id, pendente, () => { if (entrada) mostrar(entrada); });
    rolar(true); agendarSkills(); pintarPropostas();
    return;
  }
  fecharCriacao();
  // The reply enters the live block, in the same place: the text being written becomes the stored one without leaving the screen.
  const pronta = montarFala('assistant', r.mensagem, false, null, [], custo.custo != null ? { valor: custo.custo, modelo: custo.modelo } : null);
  pronta.dataset.hora = String(Date.now());
  anexarPassos(pronta, { ...extra, ...custo, texto: r.mensagem });
  const fala = pendente.isConnected ? noLugarDaFala(pendente, pronta) : (pendente.remove(), $('conversa').insertBefore(pronta, $('esteira-ponta')));
  separarDepois(); travarPerguntas(); rolar();
  if (aoMeio) escritas.nova(desenhar('assistant', aoMeio.texto));
  // Claude cap hit (or database down): the server answered with the default; the selector follows and warns.
  if (r.aviso) { usarModelo(r.escolha?.modelo, r.escolha?.esforco); erroDoChat(r.aviso); }
  atuais.push(...troca);
  if (atuais.length > MAX_MSGS) atuais = atuais.slice(-MAX_MSGS);
  emCurso.delete(id); persistir(); pintarContexto();
  anexarAprovacoes(fala, extra.aprovacoes); rolar(); agendarSkills(); pintarPropostas();
}
// ---- Prospecting agent proposals (text and niche), decided here in chat; the bell only warns ----
// Those of the open conversation go after the last reply; those of another conversation, routine or without round, in a block on top. Reread on
// opening, switching conversation and after each reply. Only the owner opens the agent chat; the route also only answers them.
let propostasPedido = 0;
const propostasEmAjuste = new Set();
async function pintarPropostas({ trocou = false } = {}) {
  const raiz = $('conversa');
  if (trocou) raiz.querySelectorAll('.cv-prop, .cv-props-topo').forEach(n => n.remove());
  if (agenteFixo?.tipo !== 'prospeccao' || agenteApagado) return;
  const pedido = ++propostasPedido, id = conversa;
  let pendencias;
  try {
    const r = await fetch('/api/prospeccao/pendencias', { cache: 'no-store' });
    if (!r.ok) return;
    pendencias = (await r.json()).pendencias ?? [];
  } catch { return; }
  if (pedido !== propostasPedido || id !== conversa) return;
  const { daConversa, outras } = separarPropostas(pendencias, { agente: agenteId, conversa: id });
  raiz.querySelectorAll('.cv-prop:not(.decidida), .cv-props-topo').forEach(n => n.remove());
  const abertos = new Set(pendencias.map(p => p.id));
  for (const x of propostasEmAjuste) if (!abertos.has(x)) propostasEmAjuste.delete(x);
  const cartao = p => cartaoDaProposta(p, {
    emAjuste: propostasEmAjuste.has(p.id),
    decidir: async decisao => { const r = await pedir('/api/prospeccao/pendencias/decidir', { id: p.id, decisao }); propostasEmAjuste.delete(p.id); return r; },
    ajustar: q => {
      propostasEmAjuste.add(q.id);
      const campo = $('pedido');
      if (!campo.value.trim()) campo.value = textoDoAjuste(q);
      ajustar(); controles(); campo.focus(); campo.setSelectionRange(campo.value.length, campo.value.length);
    },
    aoReabrir: q => propostasEmAjuste.delete(q.id),
  });
  if (outras.length) {
    const bloco = elemento('section', undefined, 'cv-props-topo'); bloco.setAttribute('aria-label', tx('Propostas esperando você'));
    bloco.append(elemento('h2', outras.length === 1 ? tx('Uma proposta espera você') : tx`${outras.length} propostas esperam você`, 'cv-props-titulo'), ...outras.map(cartao));
    $('criar').after(bloco);
  }
  const pendente = emCurso.get(id)?.pendente;
  for (const p of daConversa) { const c = cartao(p); if (pendente?.isConnected && pendente.parentNode === raiz) raiz.insertBefore(c, pendente); else raiz.append(c); }
  if (daConversa.length) rolar();
}

// ---- queue ----
// The field attachments, as the queue item keeps: only the reference of what was uploaded to the server, never content.
const refsDosPendentes = () => pend.filter(a => a.estado === 'ok' && a.salvo).map(a => ({ salvo: a.salvo, formato: a.formato, bytes: a.bytes }));
// The stored reference becomes the attachment going in the message ({ nome: the server-saved one, formato, bytes }).
const anexosParaEnviar = (refs) => (refs ?? []).map(a => ({ nome: a.salvo, formato: a.formato, bytes: a.bytes }));
// To show on the item: the name without the server prefix.
const anexosParaMostrar = (refs) => (refs ?? []).map(a => ({ nome: nomeAmigavel(a.salvo), formato: a.formato }));
// Edit: the item attachments return to the field, already sent (without re-uploading).
function devolverAnexosAoCampo(refs) {
  const cabem = Math.max(0, MAX_ANEXOS - pend.length), lista = refs ?? [];
  for (const a of lista.slice(0, cabem)) pend.push({ id: crypto.randomUUID(), nome: nomeAmigavel(a.salvo), salvo: a.salvo, bytes: a.bytes, formato: a.formato, estado: 'ok', pct: 100, previa: '' });
  pintarAnexos();
  if (lista.length > cabem) erroDoChat(tx`Máximo de ${MAX_ANEXOS} arquivos por mensagem.`);
}
// Run now or new message after Stop: the queue moves again, also when the stopped turn is still closing.
function soltarFila(id) {
  const t = emCurso.get(id); if (t) t.segurarFila = t.releasedHold = false;
  if (filas.motivoDaParada(id) === 'parar') filas.retomar(id);
}
function porNaFila(id, item, edicao = null) {
  soltarFila(id);
  filas.por(id, item, { antesDe: edicao?.antesDe ?? [] });
  somDeEnvio();
  if (edicao) edicaoDaFila = null;
  // Attachments went with the item: the field stays empty (files stay on the server).
  $('pedido').value = ''; escolher(null); tarefas.soltar(); fecharSlash(); if (item.anexos?.length) limparAnexos();
  pintarFila(); controles(); rolar(true); // the new bubble appears at the conversation end
}
function devolverAFila(id, item, motivo) {
  filas.devolver(id, item);
  if (motivo && conversa !== id) falhas.set(id, { texto: '', skill: null, guardados: [], motivo: tx`${motivo} A fila desta conversa parou.` });
  pintarFila();
}
// "Now": what is in the field goes to the front of the queue and the running turn is stopped (the same Stop of both agents).
// When the stopped reply arrives, `concluir` calls `seguirFila` and the first item leaves. Empty field and queue: only stops.
function agoraJa() {
  if (cardAtual) {
    const texto = $('pedido').value.trim();
    // Without anything typed: the queued message passes ahead; without queue, it is Stop (as in every agent's chat).
    if (texto) { if (!$('enviar').disabled) enviarAoCard(texto, true); }
    else if ((esperandoLeitura.get(conversa) ?? []).some(x => !x.parou)) passarNaFrente(conversa);
    else $('cancelar').click();
    return;
  }
  if (!ocupada() || emCurso.get(conversa)?.cancelado) return;
  const texto = $('pedido').value.trim();
  if (texto || pend.length) falaComPerguntas = null;
  // Claude Code: what is typed cuts the step and opens the next turn; with nothing typed, those waiting pass ahead.
  // Gateway (OpenClaw): it does not cut a step, so Esc stops the turn (chat.abort) and what waits runs now: the midway unread ones
  // return to the front of the queue (fecharNoMeio) and typed text goes along, below. Without either, the usual Stop.
  if (ouveNoMeio(conversa) && !skillEscolhida && !tarefas.ligada()) {
    if (cortaNoMeio(conversa) && (texto || pend.length) && !$('enviar').disabled) return enviarCampoNoMeio(true);
    if (!texto && !pend.length && esperandoNoMeio(conversa).some(x => !x.parou)) return cortaNoMeio(conversa) ? naFrenteNoMeio(conversa) : pararTurno({ seguir: true });
  }
  if ((texto || pend.length) && !$('enviar').disabled) {
    const anexos = refsDosPendentes();
    edicaoDaFila = null; // Run now sends the field ahead: the edited item's old place no longer counts
    somDeEnvio(); filas.adiantar(conversa, { texto, skill: skillEscolhida, anexos, tarefa: tarefas.ligada()?.numero }); $('pedido').value = ''; escolher(null); tarefas.soltar(); fecharSlash(); if (anexos.length) limparAnexos(); pintarFila();
    return pararTurno({ seguir: true });
  }
  pararTurno();
}
// Sends the next in queue when the conversation is open and free.
function seguirFila(id) {
  if (conversa !== id || emCurso.has(id) || !agente?.disponivel || somenteLeitura || voz?.ocupada?.()) return;
  const item = filas.proxima(id);
  if (!item) return;
  pintarFila();
  enviar(null, item);
}
// "Run now" of a queue item: it goes to the front and the running turn stops keeping the work; when the
// stopped reply arrives, `concluir` calls `seguirFila` and it leaves. Without running turn (stopped queue), leaves now.
function rodarAgora(idItem) {
  const item = filas.tirar(conversa, idItem); if (!item) { filaAberta = null; pintarFila(); return; }
  filas.adiantar(conversa, item); filaAberta = null;
  soltarFila(conversa);
  if (filas.parada(conversa)) { filas.retomar(conversa); $('chat-erro').hidden = true; }
  pintarFila(); controles();
  if (ocupada()) { if (!emCurso.get(conversa)?.cancelado) pararTurno({ seguir: true }); } else seguirFila(conversa);
}
// The queue appears in the conversation, as in Claude: each item is a dashed bubble after the running turn. Click
// (or Esc, on the first) opens in it Run now, Edit and Remove. `filaAberta` is the open item id (null: none). Actions find
// the item by id, never position: another tab may have sent, removed or edited an item since the drawing; what no longer exists
// does nothing. The item drawing is the same as the waiting message in the card conversation (queue-list.mjs).
let filaAberta = null;
// Queue item that went to the field by Edit: { conversa, antesDe } (ids of those after it). The next field send in
// this conversation returns it to that place, not the end. Counts once: any field send consumes it.
let edicaoDaFila = null;
function editarDaFila(idItem) {
  const fila = filas.itens(conversa), pos = fila.findIndex(item => item.id === idItem);
  const tirado = filas.tirar(conversa, idItem); if (!tirado) { filaAberta = null; pintarFila(); return; }
  edicaoDaFila = { conversa, antesDe: fila.slice(pos + 1).map(item => item.id) };
  const campo = $('pedido');
  if (tirado.texto) campo.value = campo.value.trim() ? `${campo.value.trimEnd()}\n${tirado.texto}` : tirado.texto;
  if (tirado.skill && !skillEscolhida) escolher(tirado.skill);
  if (tirado.tarefa && tarefas.ligado()) tarefas.ligar(tirado.tarefa);
  devolverAnexosAoCampo(tirado.anexos);
  filaAberta = null; pintarFila(); controles(); campo.focus();
}
function pintarFila() {
  const lista = $('fila-envio'), fila = filas.itens(conversa);
  if (filaAberta !== null && !fila.some(item => item.id === filaAberta)) filaAberta = null;
  const botao = (texto, classe, acao) => { const b = elemento('button', texto, classe); b.type = 'button'; b.addEventListener('click', e => { e.stopPropagation(); acao(); }); return b; };
  const parada = filas.motivoDaParada(conversa);
  const itens = fila.map((item, i) => {
    const li = elemento('li', undefined, 'cv-fila-item');
    li.dataset.id = item.id;
    const citada = lerCitada(item.texto);
    itemDaFila(li, {
      texto: (item.skill ? `/${item.skill} ` : '') + (citada?.resposta ?? item.texto), citada: citada?.pergunta,
      anexos: anexosParaMostrar(item.anexos),
      // The Esc (or touch) tip only on the first: it is what Run now sends.
      dica: i === 0 && (ocupada() || parada) ? DICA_NA_FILA_CARD : tx('Na fila'),
      aberto: item.id === filaAberta,
      aoAlternar: () => { filaAberta = filaAberta === item.id ? null : item.id; pintarFila(); },
      acoes: {
        agora: () => rodarAgora(item.id),
        editar: () => editarDaFila(item.id),
        tirar: () => { filas.tirar(conversa, item.id); filaAberta = null; pintarFila(); controles(); },
      },
    });
    return li;
  });
  if (fila.length && parada) {
    const li = elemento('li', undefined, 'cv-fila-item cv-fila-parada aberto');
    const bolha = elemento('div', undefined, 'cv-fila-bolha'); bolha.append(elemento('span', parada === 'parar' ? tx('Você parou. A fila espera.') : tx('A fila parou depois de um erro.'), 'cv-fila-texto'));
    const acoes = elemento('div', undefined, 'cv-fila-acoes');
    acoes.append(botao(tx('Retomar'), 'cv-fila-editar', () => { const id = conversa; filas.retomar(id); $('chat-erro').hidden = true; pintarFila(); seguirFila(id); }));
    li.append(bolha, acoes);
    itens.unshift(li);
  }
  lista.replaceChildren(...itens);
  lista.hidden = !fila.length;
  if (lista.nextElementSibling) $('conversa').append(lista);
  travarPerguntas(); // an answer waiting in the queue answers; removed from it, the question opens again
}
// Esc with queue: opens (or closes) the first item and takes focus to "Run now".
function mostrarFila(abrir) {
  filaAberta = abrir ? (filas.itens(conversa)[0]?.id ?? null) : null; pintarFila();
  if (abrir) $('fila-envio').querySelector('.cv-fila-item.aberto .cv-fila-agora')?.focus();
}
// The card tip (question, notices, actions) and queue always stay after the last message. What enters after the tip goes
// before it and the queue returns to the end.
new MutationObserver((mudancas) => {
  const raiz = $('conversa'), ponta = $('esteira-ponta'), lista = $('fila-envio');
  for (const m of mudancas) for (const n of m.addedNodes) {
    if (n === ponta || n === lista || n.parentNode !== raiz) continue;
    if (ponta.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING) raiz.insertBefore(n, ponta);
  }
  if (lista.nextElementSibling) raiz.append(lista);
  travarPerguntas(); // a speech leaving the conversation takes the answer it gave
}).observe($('conversa'), { childList: true });
// The reply may have been lost on the way (phone with screen off) after the server already
// wrote the exchange in history. If the database has more than the screen, the screen adopts its version; without it,
// the next save would rewrite the conversation without the exchange.
async function recuperar(id, tinha, texto) {
  const { itens } = await lerHist();
  const salva = itens.find(e => e.id === id);
  if (!salva || salva.mensagens.length <= tinha || emCurso.has(id)) return;
  // Swaps only this one: others in the list may have a running question the database does not have yet.
  hist.itens = hist.itens.some(e => e.id === id) ? hist.itens.map(e => e.id === id ? salva : e) : [salva, ...hist.itens];
  falhas.delete(id);
  if (conversa !== id) { prontas.add(id); renderHist(); return; }
  mostrar(salva); renderHist(); rolar(true);
  $('chat-erro').hidden = true;
  if ($('pedido').value.trim() === texto) { $('pedido').value = ''; ajustar(); pend = []; pintarAnexos(); }
}
function erroDoChat(texto) { $('chat-erro').textContent = texto; $('chat-erro').hidden = false; }
function emBase64(blob) {
  return new Promise((ok, falha) => {
    const leitor = new FileReader();
    leitor.onload = () => ok(String(leitor.result).split(',')[1] ?? '');
    leitor.onerror = () => falha(new Error(tx('Não foi possível ler o arquivo.')));
    leitor.readAsDataURL(blob);
  });
}
async function transcreverGravacao(pedacos, tipo) {
  transcrevendo = true; controles();
  try {
    const r = await pedir('/api/agente/audio', { audio: await emBase64(new Blob(pedacos, { type: tipo })), tipo });
    // The text goes to the field, not the agent: the person checks and sends.
    const campo = $('pedido');
    campo.value = (campo.value.trim() ? campo.value.trimEnd() + ' ' : '') + r.texto; ajustar();
  } catch (e) { erroDoChat(e.message); }
  finally { transcrevendo = false; controles(); $('pedido').focus(); }
}
async function gravar() {
  if (gravador) { gravador.stop(); return; }
  if (ocupada() || transcrevendo) return;
  $('chat-erro').hidden = true;
  let fluxo;
  try { fluxo = await navigator.mediaDevices.getUserMedia({ audio: true }); }
  catch { erroDoChat(tx('Não foi possível usar o microfone. Libere o acesso no navegador ou escreva a mensagem.')); return; }
  const pedacos = [];
  try { gravador = new MediaRecorder(fluxo, { audioBitsPerSecond: 24000 }); }
  catch { fluxo.getTracks().forEach(t => t.stop()); erroDoChat(tx('Este navegador não grava áudio. Escreva a mensagem.')); return; }
  const atual = gravador, inicio = Date.now();
  atual.addEventListener('dataavailable', e => { if (e.data.size) pedacos.push(e.data); });
  atual.addEventListener('stop', () => {
    clearInterval(relogio); gravador = null;
    fluxo.getTracks().forEach(t => t.stop());
    controles();
    if (pedacos.length) transcreverGravacao(pedacos, atual.mimeType || 'audio/webm');
  });
  const marcar = () => {
    const s = Math.floor((Date.now() - inicio) / 1000);
    $('gravar').querySelector('.cv-mic-t').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    if (s >= MAX_GRAVACAO_S && atual.state === 'recording') atual.stop();
  };
  atual.start(); controles(); marcar(); relogio = setInterval(marcar, 500);
}
// Turns going on on the server without an open request on this page (it was reloaded, or the network dropped midway).
// The question returns to the conversation end and the bubble shows live steps until the server releases the turn.
// `lido`: the read the opening already put in flight.
async function adotarAndamento(lido = null) {
  let andamento;
  try { ({ andamento } = await (lido ?? pedir('/api/agente/andamento'))); } catch { return; }
  for (const t of andamento) {
    const id = t.conversa;
    if (typeof id !== 'string' || typeof t.texto !== 'string' || emCurso.has(id) || (t.agente ?? null) !== agenteId) continue;
    // Pipeline stage running: only live steps. The `andamento` text is the stage prompt, not a person's speech.
    if (t.card !== undefined) { adotarEtapa(t); continue; }
    // The server already sends only the owner text; the mark leaves here too, so nothing of the dashboard instruction becomes their speech.
    // With the time it was made: without time, the question went above everything the conversation had (the task cards).
    const comecou = new Date(t.desde ?? NaN).getTime();
    const pergunta = { role: 'user', texto: semFormatoDoPainel(t.texto), skill: typeof t.skill === 'string' ? t.skill : undefined, anexos: anexosValidos((t.anexos ?? []).map(nome => ({ nome }))), ...(comecou > 0 && { quando: comecou }) };
    let entrada = hist.itens.find(e => e.id === id);
    // Model, effort, account and project of the running turn: without them the conversation reopened on the default (first turn,
    // not yet in the database) or the old choice (the database only writes the new when the turn ends).
    const escolhas = escolhasDoAndamento(t);
    if (!entrada) { entrada = { id, titulo: tituloDe([pergunta]), quando: new Date().toISOString(), mensagens: [], ...escolhas }; hist.itens = [entrada, ...hist.itens]; }
    else Object.assign(entrada, escolhas);
    if (entrada.mensagens.at(-1)?.role !== 'user') entrada.mensagens = [...entrada.mensagens, pergunta];
    // This turn's midway messages: enter dashed and each one's read (the `lida` step, reread from the turn start)
    // puts them where it read. They are from another page (or this before F5): those it does not read stay with the server, do not return to the queue.
    if (Array.isArray(t.meio) && !itensNoMeio(id).length) noMeio.set(id, t.meio.filter(m => typeof m?.id === 'string' && typeof m.texto === 'string').map(m => ({ id: m.id, texto: m.texto, anexos: anexosValidos((m.anexos ?? []).map(nome => ({ nome }))) ?? [], quando: Number.isFinite(m.quando) ? m.quando : Date.now(), lida: false, adotada: true })));
    const pendente = digitando(false);
    emCurso.set(id, { abortar: null, pendente, passos: acompanhar(pendente, id, { retomar: true }), remoto: true, claudeCode: t.claudeCode === true, ouve: t.ouve === true });
    if (conversa === id) for (const x of itensNoMeio(id)) desenharNoMeio(id, x);
  }
  vigiarRemotos();
}
let relogioRemoto = null;
function vigiarRemotos() {
  if (relogioRemoto || ![...emCurso.values()].some(t => t.remoto)) return;
  relogioRemoto = setInterval(async () => {
    const remotos = [...emCurso].filter(([, t]) => t.remoto);
    if (!remotos.length) { clearInterval(relogioRemoto); relogioRemoto = null; return; }
    let vivos, motivos;
    try {
      const r = await pedir('/api/agente/andamento');
      vivos = new Set(r.andamento.map(a => a.conversa));
      motivos = new Map((r.falhas ?? []).map(f => [f.conversa, f.motivo]));
    } catch { return; }
    for (const [id, t] of remotos) if (!vivos.has(id.toLowerCase())) { if (t.card !== undefined) terminarEtapa(id, t); else terminarRemoto(id, t, motivos.get(id.toLowerCase())); }
  }, 2000);
}
// The server released the turn: with reply, it is already in the database (conversas.registrar); without, it was cancelled or failed
// (`falha`: the reason the server kept, see site/server/failures.mjs).
async function terminarRemoto(id, t, falha) {
  if (emCurso.get(id) !== t) return;
  emCurso.delete(id);
  const e = await t.passos.parar({ esperarFim: true });
  // With the reply, the stored conversation already brings the midway ones it read (seen live by the `lida` step); others return to the queue.
  const restoDoMeio = itensNoMeio(id);
  const local = hist.itens.find(x => x.id === id), pergunta = local?.mensagens.at(-1)?.role === 'user' ? local.mensagens.at(-1) : null;
  let salva = null;
  try { await gravando; salva = (await lerHist()).itens.find(x => x.id === id) ?? null; } catch { /* without database: treats as no reply */ }
  // Those the server wrote as pending after the reply (`naoLida`) and this page has: return to the queue, not staying in the conversation.
  const pendentes = new Set();
  while (salva?.mensagens.at(-1)?.naoLida) {
    const m = salva.mensagens.at(-1), x = restoDoMeio.findLast(y => !pendentes.has(y.id) && y.texto === m.texto);
    if (!x) break;
    pendentes.add(x.id); salva = { ...salva, mensagens: salva.mensagens.slice(0, -1) };
  }
  const respondeu = salva && salva.mensagens.at(-1)?.role === 'assistant' && salva.mensagens.length > (local?.mensagens.length ?? 1) - 1;
  if (restoDoMeio.length) { noMeio.set(id, restoDoMeio); fecharNoMeio(id, { falhou: !respondeu, ...(pendentes.size && { lidas: new Set(restoDoMeio.filter(x => x.lida && !pendentes.has(x.id)).map(x => x.id)) }) }); if (respondeu && pendentes.size) t.segurarFila = false; }
  if (respondeu) {
    // Steps seen live go with the speech, as in a normal send.
    const extra = passosValidos({ passos: e.passos.map(paraGravar), t0: e.t0, trace: traceParaGravar(e), pensamento: e.pensamento, aprovacoes: e.aprovacoes, prints: e.prints, duracao: Date.now() - ((e.cortes?.length && t.passos.inicioDaParte?.()) || Number(t.pendente.dataset.desde)) });
    // The short turn reply to the midway message (respostaAoMeio) stays at the end, without steps: those are the final reply's.
    const nSobra = salva.mensagens.length - 1 - salva.mensagens.findLastIndex(m => !m.respostaAoMeio);
    const gravadas = salva.mensagens.slice(0, salva.mensagens.length - nSobra), sobra = salva.mensagens.slice(gravadas.length);
    let mensagens = [...gravadas.slice(0, -1), { ...gravadas.at(-1), ...extra }];
    const fim = mensagens.at(-1), junto = comOQueDisse(t.passos.texto?.(), fim.texto);
    if (junto !== fim.texto) mensagens[mensagens.length - 1] = { ...fim, texto: junto, parado: true }; // stopped: what it had written stays
    // Turn cut by midway messages: the server already wrote the parts in order; each of their speeches gets its block's steps.
    const k0 = (local?.mensagens.length ?? 1) - 1, cauda = gravadas.slice(k0 + 1);
    if (e.cortes?.length && cauda.filter(m => m.role === 'assistant').length > 1) {
      const minhas = trocaCortada(e, { ...gravadas.at(-1), ...extra }, []).filter(m => m.role === 'assistant');
      const delas = cauda.filter(m => m.role === 'assistant');
      if (minhas.length === delas.length) { let k = 0; mensagens = [...gravadas.slice(0, k0 + 1), ...cauda.map(m => (m.role === 'assistant' ? { ...m, ...minhas[k++], texto: m.texto } : m))]; }
    }
    mensagens.push(...sobra);
    const entrada = { ...salva, mensagens };
    hist.itens = hist.itens.some(x => x.id === id) ? hist.itens.map(x => x.id === id ? entrada : x) : [entrada, ...hist.itens];
    if (Object.keys(extra).length) enfileirar('/api/conversas/salvar', { id, titulo: entrada.titulo, projeto: entrada.projeto ?? null, modelo: entrada.modelo ?? null, esforco: entrada.esforco ?? null, contaClaude: entrada.contaClaude ?? null, ...daConversa(), mensagens, ...levarTiradas(id) });
    // The reply enters the live block, in the same place (turnoFechando): the text being written does not vanish.
    if (conversa === id) await fecharNoLugar(id, t.pendente, () => { mostrar(entrada); inicio(); rolar(true); }); else { t.pendente.remove(); prontas.add(id); }
    const pedindo = extra.aprovacoes?.findLast(a => a.estado === 'pendente');
    if (pedindo) chamarAtencao(pedindo, id); else if (!t.cancelado && !mensagens.at(-1).parado) somDeResposta(id, mensagens.at(-1).texto);
  } else {
    t.pendente.remove();
    // No reply: the question stays in the conversation, marked, with the reason and "Try again" (as in this page's send).
    const motivo = t.cancelado ? tx('Pedido cancelado.') : motivoDaFalha({ message: falha || '' });
    const alvo = conversa === id ? (atuais.at(-1)?.role === 'user' ? atuais.at(-1) : null) : pergunta;
    if (alvo) marcarSemResposta(id, alvo, motivo);
    if (conversa === id) inicio(); else if (pergunta) falhas.set(id, { texto: '', skill: null, guardados: [], motivo: '' });
  }
  segurarSeParou(id, t);
  renderHist(); controles(); if (conversa === id) pintarFila();
  setTimeout(() => seguirFila(id), 0);
}
function nova() {
  persistir(); escritas.terminarTudo();
  conversa = crypto.randomUUID(); marcarVendo(); contaFixa = null; projetoAtual = null; if (telaAtual) { telaAtual = null; pintarTela(); } somenteLeitura = false; canalAtual = null; aprovZap = []; aprovVivo = []; pintarCanal(); pintarProjeto(); usarModelo(null, null, { nova: true }); navegadoresDisp = []; navegadorAtual = 'nenhum'; atualizarEscrita();
  atuais = []; fecharTroca(); pintarContexto(); pintarFila();
  $('conversa').querySelectorAll('.cv-msg, .cv-aprov, .cv-skill, .cv-aviso-motor, .cv-quando, .cv-continuar').forEach(n => n.remove()); limparAnexos();
  fecharCriacao(); inicio(); $('chat-erro').hidden = true; $('pedido').value = ''; grudado = true; $('rolar-fim').hidden = true; fecharBarra();
  hist.ativa = conversa; gravarHist(); renderHist();
  trocouConversa();
  controles(); focarSemTeclado();
}
// On a phone, focusing the box opens the keyboard and covers the conversation: there it only gets focus when the person taps.
// Whoever is renaming a conversation in the bar stays in the field: the arriving reply does not take focus. Nor from who is on a
// question card: choosing, typing in it or, keyboard only, on the way to the next open question.
function noCartaoDePergunta() { const a = document.activeElement, card = a?.closest('.cv-perg'); return Boolean(card) && (a !== card || (a.matches(':focus-visible') && faltaPergunta())); }
function focarSemTeclado() { if (!matchMedia('(pointer:coarse)').matches && !document.activeElement?.classList.contains('hist-renomear-campo') && !noCartaoDePergunta()) $('pedido').focus(); }
// A routine's request (ops/routines/in-chat.mjs): its name and title, text only.
const rotinaValida = (r) => (r && typeof r === 'object' && typeof r.nome === 'string' && typeof r.titulo === 'string'
  ? { id: typeof r.id === 'string' ? r.id.slice(0, 80) : '', nome: r.nome.slice(0, 80), titulo: r.titulo.slice(0, 80) } : null);
// Draws a history conversation on screen, replacing the current one.
const mensagensDe = (entrada) => entrada.mensagens
  .filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.texto === 'string')
  .map(m => ({ role: m.role, texto: m.texto, skill: typeof m.skill === 'string' ? m.skill : undefined, anexos: anexosValidos(m.anexos), ...passosValidos(m), ...custoValido(m), ...usoValido(m), ...(Number.isFinite(m.quando) && { quando: m.quando }), ...(m.role === 'user' && Number.isSafeInteger(m.tarefa) && { tarefa: m.tarefa }), ...(m.role === 'assistant' && m.resumo === true && { resumo: true }), ...(m.voz === true && { voz: true }), ...(m.role === 'assistant' && m.andamento === true && { andamento: true }), ...(m.role === 'assistant' && m.interrompido === true && { interrompido: true, continuar: typeof m.continuar === 'string' && m.continuar.trim() ? m.continuar.slice(0, 8000) : 'Continue de onde parou.' }), ...(m.role === 'assistant' && typeof m.sessao === 'string' && { sessao: m.sessao, ...(Number.isSafeInteger(m.trecho) && m.trecho > 0 && { trecho: m.trecho }) }), ...(m.role === 'user' && rotinaValida(m.rotina) && { rotina: rotinaValida(m.rotina) }), ...(m.role === 'user' && typeof m.meio === 'string' && /^[\w-]{1,64}$/.test(m.meio) && { meio: m.meio }), ...(m.role === 'user' && m.naoLida === true && { naoLida: true, ...(typeof m.motivo === 'string' && m.motivo.trim() && { motivo: m.motivo.trim().slice(0, 300) }), ...(m.encerrada === true && { encerrada: true }) }) }));
function desenharSalva(m, antes = $('esteira-ponta')) {
  const d = montarSalva(m);
  $('conversa').insertBefore(d, antes);
  travarPerguntas();
  if (!trocandoEco) rolar(m.role === 'user');
  if (m.role === 'assistant') anexarAprovacoes(d, m.aprovacoes);
  return d;
}
// The ready stored speech, off screen: enters straight in its place (entering and then moving is leaving and returning).
function montarSalva(m) {
  const d = montarFala(m.role, m.texto, false, m.skill, m.anexos, m.custo != null ? { valor: m.custo, modelo: m.modelo } : null);
  separarDepois();
  d.dataset.quando = Number.isFinite(m.quando) ? m.quando : 0; d.dataset.hora = d.dataset.quando;
  d._salva = true; d._sig = JSON.stringify(m);
  if (m.resumo) marcarResumo(d);
  if (m.rotina) marcarRotina(d, m.rotina);
  if (m.tarefa) tarefas.marcarFala(d, m.tarefa);
  if (m.naoLida) { d._m = m; d.classList.add('nao-lida'); }
  if (m.meio) d.dataset.meio = m.meio; // the message the card read mid-stage: the earlier part goes above it (completarTraces)
  if (m.role === 'assistant') { d._m = m; marcarSoBloco(d, m); if (m.andamento) d.classList.add('andamento'); if (m.interrompido) d.classList.add('interrompido'); anexarPassos(d, m); pintarDitos(d); }
  return d;
}
// The live block of the just-finished turn, awaiting its stored speech: it enters it, same place, and the screen
// never has a frame without the live text or with it twice. Per conversation: { el, resposta, virou }.
const turnoFechando = new Map();
async function fecharNoLugar(id, pendente, fazer) {
  turnoFechando.set(id, { el: pendente, resposta: null, virou: false });
  try { await fazer(); } finally {
    const f = turnoFechando.get(id); turnoFechando.delete(id);
    if (!f?.virou) pendente.remove();
  }
}
// A speech already on screen receives the stored one in the same element. One that entered live (the owner's on send, the reply at turn
// end) only gets what the stored one knows more; a changed stored one is redrawn inside it.
function atualizarSalva(el, m) {
  const sig = JSON.stringify(m);
  if (el._vivo) { el._vivo = false; const f = turnoFechando.get(conversa); if (f) f.virou = true; noLugarDaFala(el, montarSalva(m)); if (m.role === 'assistant') anexarAprovacoes(el, m.aprovacoes); return; }
  if (el._sig === sig) return;
  if (el._sig === undefined) {
    el._salva = true; el._sig = sig;
    if (Number.isFinite(m.quando)) el.dataset.quando = String(m.quando);
    if (m.meio) el.dataset.meio = m.meio;
    if (m.naoLida) { el._m = m; el.classList.add('nao-lida'); }
    if (m.role === 'assistant') {
      el._m = m; marcarSoBloco(el, m); if (m.andamento) el.classList.add('andamento'); if (m.interrompido) el.classList.add('interrompido');
      if (!el.querySelector('.cv-cartao') && m.passos?.length) anexarPassos(el, m);
    }
    return;
  }
  // The work block read from the stored turn (completarTraces) does not come in the speech: it stays.
  const turno = el._turno, bloco = turno ? el.querySelector(':scope > .cv-cartao') : null, novo = montarSalva(m);
  if (bloco && !novo.querySelector(':scope > .cv-cartao')) { noLugarDaFala(el, novo, bloco); el._turno = turno; } else noLugarDaFala(el, novo);
  if (m.role === 'assistant') anexarAprovacoes(el, m.aprovacoes);
}
// `el` becomes the speech `novo` without leaving the screen (the live speech becomes the stored; a changed stored one redraws).
function noLugarDaFala(el, novo, bloco = null) {
  // Stopped (the server writes only the notice): what it had written stays in the speech, above the notice.
  const m = novo._m, junto = m && (!el.classList.contains('digitando') || el.querySelector('.cv-parcial')?.hasChildNodes()) ? comOQueDisse(el._escrita?.texto, m.texto) : m?.texto;
  if (junto !== m?.texto) { novo = montarSalva({ ...m, texto: junto, parado: true }); novo._m = m; novo._base = baseDaFala(m.role, m.texto); novo._sig = JSON.stringify(m); }
  // The question card already in the speech is the same: what the person marked or typed in it, and focus, stay.
  const foco = document.activeElement, jaTem = [...el.querySelectorAll('.cv-perg')], comFoco = jaTem.some(c => c.contains(foco));
  for (const c of novo.querySelectorAll('.cv-perg')) { const k = jaTem.findIndex(x => x._chave === c._chave); if (k >= 0) c.replaceWith(...jaTem.splice(k, 1)); }
  const voltarSelecao = escritas.trocar(el, novo);
  clearInterval(el._relogio); el._relogio = null;
  // The steps block the person opened (or closed) live stays as they left it.
  const antes = el.querySelector(':scope > .cv-cartao .cv-cartao-passos'), depois = novo.querySelector(':scope > .cv-cartao .cv-cartao-passos');
  if (antes && depois) depois.open = antes.open;
  el.className = novo.className; el.classList.add('sem-entrada'); // the same speech, same place: does not enter again
  for (const k of Object.keys(el.dataset)) delete el.dataset[k];
  Object.assign(el.dataset, novo.dataset);
  if (bloco) { // `bloco` stays on screen: the rest enters around it, which stays right above the bubble
    for (const n of [...el.childNodes]) if (n !== bloco) n.remove();
    const filhos = [...novo.childNodes], k = filhos.findIndex(n => n.matches?.('.cv-corpo'));
    bloco.before(...filhos.slice(0, k)); bloco.after(...filhos.slice(k));
  } else el.replaceChildren(...novo.childNodes);
  voltarSelecao();
  if (comFoco && foco.isConnected) foco.focus({ preventScroll: true });
  for (const k of ['_m', '_base', '_texto', '_sig', '_salva', '_parte', '_ditos']) el[k] = novo[k];
  el._turno = undefined;
  return el;
}
// What `fazer` puts or changes above the view does not push the reader: the first speech in view stays at the same height. At the end, follows the end.
function lendoNoLugar(fazer) {
  const c = $('conversa'), { top: topo, bottom: fundo } = c.getBoundingClientRect();
  const ancora = segueOFim() ? null : [...c.querySelectorAll(':scope > .cv-msg')].find(m => { const r = m.getBoundingClientRect(); return r.bottom > topo + 1 && r.top < fundo; });
  const y = ancora?.getBoundingClientRect().top, r = fazer();
  if (ancora?.isConnected) c.scrollTop += ancora.getBoundingClientRect().top - y;
  return r;
}
// The reread conversation is the on-screen one: each stored speech finds its own (same key) and stays; a new one enters its place, one that
// left the stored conversation leaves the screen. What is not a stored speech (the live block, the midway waiting ones, the card part
// blocks) stays where it is. Returns the speeches, in order.
function pintarFalas(msgs) {
  const c = $('conversa'), vivo = emCurso.get(conversa)?.pendente, pensando = pensandoDoCard.get(conversa)?.el;
  const chaves = chavesDasFalas(msgs, m => baseDaFala(m.role, m.texto)), bases = new Set(chaves.map(k => k.slice(0, k.lastIndexOf('#'))));
  const esperam = new Set(itensNoMeio(conversa).map(x => x.el).filter(Boolean)), vezes = new Map();
  const atuaisNaTela = [...c.querySelectorAll(':scope > .cv-msg:not(.digitando)')].filter(el => el._base !== undefined && !esperam.has(el) && (el._salva || bases.has(el._base)));
  for (const el of atuaisNaTela) { const n = vezes.get(el._base) ?? 0; vezes.set(el._base, n + 1); el._lugar = `${el._base}#${n}`; }
  // The live block of the closed turn becomes the last agent speech the screen does not have yet.
  const f = turnoFechando.get(conversa);
  if (f?.el.isConnected && !f.virou && !atuaisNaTela.includes(f.el)) {
    const tem = new Set(atuaisNaTela.map(el => el._lugar));
    const k = chaves.findLast((c, i) => msgs[i].role === 'assistant' && !msgs[i].andamento && !tem.has(c));
    if (k) { f.el._lugar = k; f.el._vivo = true; atuaisNaTela.push(f.el); }
  }
  // The owner speech that just left and the read does not bring yet: what came in it was said before, and enters above.
  const saindo = [...c.querySelectorAll(':scope > .cv-msg.user')].find(el => el._base !== undefined && !el._salva && !bases.has(el._base));
  const fim = vivo?.isConnected ? vivo : saindo ?? (pensando?.isConnected ? pensando : $('esteira-ponta'));
  const novas = [];
  const pares = msgs.map((m, i) => ({ m, k: chaves[i] }));
  const els = reconciliar(c, pares, { chave: x => x.k, atuais: atuaisNaTela, fim, criar: x => { const d = montarSalva(x.m); if (x.m.role === 'assistant' && emCurso.get(conversa)?.passos?.mostra?.(x.m.texto)) d.classList.add('sem-entrada'); novas.push([d, x.m]); return d; }, atualizar: (el, x) => atualizarSalva(el, x.m) });
  separarDepois(); travarPerguntas();
  for (const [d, m] of novas) if (m.role === 'assistant') anexarAprovacoes(d, m.aprovacoes);
  return els;
}
// The dashboard restarted mid-reply and could not resume alone (site/server/resume-chat.mjs): the notice is the last
// speech and gets Continue, which sends the continue request (with what the owner wrote midway and it did not read) as a message.
// Only the last speech has the button: after any new message it vanishes.
function pintarContinuar() {
  const raiz = $('conversa');
  raiz.querySelectorAll('.cv-continuar').forEach(n => n.remove());
  const falas = [...raiz.querySelectorAll(':scope > .cv-msg:not(.digitando)')], ultima = falas.at(-1);
  if (ultima?._m?.naoLida && !somenteLeitura) return pintarMandar(falas);
  if (!ultima?._m?.interrompido || emCurso.has(conversa) || somenteLeitura) return;
  const pe = elemento('div', undefined, 'cv-continuar'), botao = elemento('button', tx('Continuar'), 'cv-continuar-botao');
  botao.type = 'button';
  botao.addEventListener('click', () => {
    // The bubble says only the request; the midway ones the agent did not read the server joins (`continuar: true`).
    const item = { texto: ultima._m.continuar, skill: null, anexos: [], continuar: true };
    pe.remove(); somDeEnvio();
    if (ocupada()) { filas.adiantar(conversa, item); pintarFila(); controles(); } else enviar(null, item);
  });
  pe.append(botao);
  ultima.querySelector('.cv-corpo')?.append(pe);
}
// Midway messages the agent did not get to read, written by the server after the reply (`naoLida`): the page
// waiting the reply reloaded and could not queue them. They stay at the conversation end with Send, which removes them from the conversation and
// queues them (they leave one at a time, like any item). The live page never sees them: it queues them and the save tells the database to remove them (tirarDaConversa).
// A failed turn's question also stays like this (`motivo`, marcarSemResposta): "No reply", the reason and Try again.
// Both return to the front of the queue, in order, and the queue moves (the owner asked).
function pintarMandar(falas) {
  const doFim = [];
  for (let i = falas.length - 1; i >= 0 && falas[i]._m?.naoLida; i--) doFim.unshift(falas[i]);
  const ultima = doFim.at(-1), motivo = doFim.findLast(d => d._m.motivo)?._m.motivo;
  const pe = elemento('div', undefined, 'cv-continuar cv-mandar');
  const dica = motivo ? `${doFim.length === 1 ? tx('Sem resposta') : tx('Sem resposta para estas')}: ${txMotivo(motivo)}` : doFim.length === 1 ? tx('Esta mensagem não chegou ao agente.') : tx('Estas mensagens não chegaram ao agente.');
  pe.append(elemento('p', dica, `cv-nao-lida-dica${motivo ? ' sem-resposta' : ''}`));
  const encerrada = doFim.some(d => d._m.encerrada);
  const botao = elemento('button', encerrada ? tx('Nova conversa') : motivo ? tx('Tentar de novo') : tx('Mandar'), 'cv-continuar-botao');
  botao.type = 'button';
  botao.addEventListener('click', () => {
    if (encerrada) { const texto = doFim.map(d => d._m.texto).join('\n\n'); nova(); $('pedido').value = texto; $('pedido').dispatchEvent(new Event('input', { bubbles: true })); return; }
    const id = conversa, saem = doFim.map(d => d._m);
    pe.remove(); somDeEnvio();
    for (const d of doFim) d.remove();
    atuais = atuais.filter(m => !saem.includes(m)); tirarDaConversa(id, saem.map(m => m.texto));
    for (const m of [...saem].reverse()) filas.adiantar(id, { texto: m.texto, skill: m.skill ?? null, tarefa: m.tarefa, anexos: (m.anexos ?? []).map(a => ({ salvo: a.nome, formato: a.formato, bytes: a.bytes })) });
    soltarFila(id); if (filas.parada(id)) filas.retomar(id);
    $('chat-erro').hidden = true; falhas.delete(id);
    persistir();
    pintarFila(); controles(); seguirFila(id);
  });
  pe.append(botao);
  ultima.after(pe);
}
function mostrar(entrada) {
  // The same conversation again (reread, turn end): appends or updates in place. Another conversation: draws from zero.
  const mesma = Boolean(conversa) && entrada.id === conversa && $('conversa').querySelector(':scope > .cv-msg') !== null;
  if (telaAtual) { telaAtual = null; pintarTela(); }
  conversa = entrada.id; marcarVendo(); contaFixa = typeof entrada.contaClaude === 'string' ? entrada.contaClaude : null; projetoAtual = entrada.projeto ?? null; somenteLeitura = canalDeZap(entrada.canal); canalAtual = somenteLeitura ? entrada.canal : null; aprovZap = []; aprovVivo = []; pintarCanal(); pintarProjeto(); navegadoresDisp = []; navegadorAtual = 'nenhum';
  atuais = mensagensDe(entrada);
  let divs;
  if (mesma) divs = lendoNoLugar(() => pintarFalas(atuais));
  else { escritas.terminarTudo(); $('conversa').querySelectorAll('.cv-msg, .cv-aprov, .cv-skill, .cv-aviso-motor, .cv-quando').forEach(n => n.remove()); abrindoConversa = true; try { divs = atuais.map(m => desenharSalva(m)); } finally { abrindoConversa = false; } travarPerguntas(); }
  pintarContinuar();
  completarTraces(entrada.id);
  agendarSkills();
  lerAprovacoesDaConversa(entrada.id, divs);
  // Still answering: the bubble with live steps returns below the question, already before the tip (the observer would move
  // again). Putting back zeroes the open step box's scroll: live, it returns to the end, as on opening.
  const vivo = emCurso.get(entrada.id)?.pendente;
  if (vivo && !vivo.isConnected) { $('conversa').insertBefore(vivo, $('esteira-ponta')); for (const d of vivo.querySelectorAll('.cv-cartao-dentro')) d.scrollTop = d.scrollHeight; }
  // The owner speech "thinking" on a card (no stage yet) returns with it; with the reply already in the conversation, it leaves.
  const pensando = vivo ? null : pensandoDoCard.get(entrada.id)?.el;
  if (pensando) { if (atuais.at(-1)?.role !== 'user') tirarPensandoDoCard(entrada.id); else if (!pensando.isConnected) { pensando.classList.add('sem-entrada'); $('conversa').insertBefore(pensando, $('esteira-ponta')); } }
  // The running turn's midway ones return with it: the read ones and the blocks they closed before the live block, in the order
  // they happened (acompanhar, repor); the waiting ones after it.
  const repostas = vivo ? emCurso.get(entrada.id)?.passos?.repor?.(vivo) : false;
  for (const x of itensNoMeio(entrada.id)) {
    if (!x.el) { if (!x.lida) desenharNoMeio(entrada.id, x); continue; }
    if (x.el.isConnected) continue; // already in place: does not leave the screen to return
    if (x.lida && vivo) { if (!repostas || !x.el.isConnected) vivo.before(x.el); } else $('conversa').insertBefore(x.el, $('esteira-ponta'));
  }
  acertarDitos();
  if (mesma) emCurso.get(entrada.id)?.passos?.repintar?.(); // the speech just entered does not repeat in the live block
  fecharTroca();
  if (modelos.length || comEsteira()) usarModelo(entrada.modelo, entrada.esforco);
  // Only after the conversation model counts: before, modeloAtual was still the previous screen's and the browser list was zeroed.
  atualizarEscrita();
  pintarContexto();
}
// The summary opening a continued conversation: label above the text, so it does not look like a reply.
function marcarResumo(div) {
  div.classList.add('cv-resumo');
  div.querySelector('.cv-corpo').prepend(elemento('span', tx('Resumo da conversa anterior'), 'cv-resumo-rotulo'));
}
// The request a routine sent: label above the text, so it does not look like the owner wrote.
function marcarRotina(div, r) {
  div.classList.add('cv-da-rotina');
  div.querySelector('.cv-corpo')?.prepend(elemento('span', tx`Rotina · ${r.nome}`, 'cv-resumo-rotulo cv-rotina-rotulo'));
}
const custoValido = m => ({ ...(Number.isFinite(m.custo) && { custo: m.custo }), ...(typeof m.modelo === 'string' && /^[a-z0-9.:/-]{1,80}$/i.test(m.modelo) && { modelo: m.modelo }) });
function retomar(id) {
  if (id === conversa) return;
  const entrada = hist.itens.find(e => e.id === id);
  if (!entrada) return;
  persistir();
  mostrar(entrada);
  fecharCriacao(); limparAnexos(); escolher(null);
  $('chat-erro').hidden = true; $('pedido').value = '';
  prontas.delete(id);
  const falha = falhas.get(id);
  if (falha) { falhas.delete(id); if (falha.texto) { $('pedido').value = falha.texto; escolher(falha.skill); if (falha.tarefa) tarefas.ligar(falha.tarefa); pend = falha.guardados; pintarAnexos(); } if (falha.motivo) erroDoChat(falha.motivo); }
  inicio();
  hist.ativa = id; gravarHist(); renderHist();
  fecharBarra(); pintarFila(); controles(); rolar(true); focarSemTeclado();
  trocouConversa();
  seguirFila(id);
}
// Delete vanishes from the list at once and only goes to the database (which only hides: the row stays) when the Undo notice leaves,
// in 6 s; another notice waits in queue (toast.mjs). Leaving the page or hiding the tab before writes at once,
// with keepalive and outside the `gravando` chain. While waiting, the reread does not bring it back (`ocultando`, up there).
// Focus: the pressed button vanished, so focus goes to Undo; when the notice leaves, returns to the list, at position
// `pos` (or the typing field, if the list became empty).
function apagarComDesfazer(texto, ids, antes, pos = 0) {
  for (const id of ids) ocultando.add(id);
  const soltar = () => { for (const id of ids) ocultando.delete(id); };
  const ocultarJa = () => fetch('/api/conversas/ocultar', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json', 'X-Painel-CSRF': csrf }, body: JSON.stringify({ ids }) })
    .then(r => { if (!r.ok) throw new Error(String(r.status)); }).catch(() => naoSalvo({ antes, ids })).finally(soltar);
  mostrarAviso(texto, { ms: 6000, focar: true,
    acao: { texto: tx('Desfazer'), fazer: () => { soltar(); devolver(antes, ids); } },
    aoSumir: (motivo) => { if (motivo === 'saida') ocultarJa(); else enfileirar('/api/conversas/ocultar', { ids }).finally(() => { soltar(); if (chatLigadoNa(agenteFixo)) recarregar(); }); }, // its task conversations return to the list
    voltarFoco: () => { const itens = listaHist.querySelectorAll('.hist-item .hist-abrir'); return itens[Math.min(pos, itens.length - 1)] ?? $('pedido'); } });
}
// The leaving write failed: conversations stay in the database. With the tab hidden, nobody would see the notice; it waits for the
// tab to return. On return, conversations return to the list and the notice says it did not work.
const semGravar = [];
function naoSalvo(apagado) {
  semGravar.push(apagado);
  if (document.visibilityState === 'visible') avisarNaoSalvo();
}
function avisarNaoSalvo() {
  if (!semGravar.length) return;
  for (const { antes, ids } of semGravar.splice(0)) devolver(antes, ids);
  mostrarAviso(tx('Histórico não salvo. Tente apagar de novo.'), { ms: 6000 });
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') avisarNaoSalvo(); });
// Undo: conversations return to their place; ones arriving meanwhile stay on top.
function devolver(antes, ids) {
  const voltam = new Set(ids), agora = new Map(hist.itens.map(e => [e.id, e]));
  hist.itens = [...hist.itens.filter(e => !antes.some(a => a.id === e.id)), ...antes.filter(e => voltam.has(e.id) || agora.has(e.id)).map(e => agora.get(e.id) ?? e)];
  renderHist();
  if (document.activeElement === document.body) listaHist.querySelector(`li[data-id="${ids[0]}"] .hist-abrir`)?.focus();
}
// Trash of each item. If it is the open one, the screen goes to a new conversation first.
function apagarConversa(id) {
  if (emCurso.has(id)) return;
  const antes = hist.itens.slice(), pos = Math.max(0, [...listaHist.querySelectorAll('.hist-item')].findIndex(li => li.dataset.id === id));
  falhas.delete(id); prontas.delete(id);
  if (id === conversa) nova();
  hist.itens = hist.itens.filter(e => e.id !== id);
  gravarHist(); renderHist();
  apagarComDesfazer(tx('Conversa apagada'), [id], antes, pos);
}
// Rename in place: the title becomes a field. Enter saves, Esc cancels; leaving the field also saves (as in other chats).
// Empty or equal to before: only closes. The name appears at once; refused, the previous returns and the notice says why.
function comecarRenomear(id) {
  const e = hist.itens.find(x => x.id === id);
  if (!e || emCurso.has(id)) return;
  renomeando = { id, valor: e.titulo };
  renderHist();
  const c = listaHist.querySelector('.hist-renomear-campo');
  c?.focus({ preventScroll: true }); c?.select();
}
function campoDeRenomear(e) {
  const campo = elemento('input', undefined, 'hist-renomear-campo');
  campo.type = 'text'; campo.value = renomeando.valor; campo.maxLength = 80; campo.enterKeyHint = 'done';
  campo.setAttribute('aria-label', tx`Novo nome da conversa ${e.titulo}. Enter salva, Esc cancela.`);
  campo.addEventListener('input', () => { if (renomeando?.id === e.id) renomeando.valor = campo.value; });
  campo.addEventListener('keydown', ev => {
    if (ev.key === 'Enter' && !ev.isComposing) { ev.preventDefault(); terminarRenomear(true); }
    else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); terminarRenomear(false); }
  });
  // The repaint blur (the field left the list and an equal one entered) does not count; the outside click one does.
  campo.addEventListener('blur', () => { if (!repintandoHist && campo.isConnected && renomeando?.id === e.id) terminarRenomear(true, false); });
  return campo;
}
async function terminarRenomear(salvar, focar = true) {
  if (!renomeando) return;
  const { id, valor } = renomeando, e = hist.itens.find(x => x.id === id);
  renomeando = null;
  const titulo = valor.replace(/\s+/g, ' ').trim();
  const antes = e && { titulo: e.titulo, tituloProprio: e.tituloProprio };
  const muda = Boolean(salvar && e && titulo && titulo !== e.titulo);
  if (muda) { e.titulo = titulo; e.tituloProprio = true; }
  renderHist();
  if (focar) listaHist.querySelector(`li[data-id="${id}"] .hist-abrir`)?.focus({ preventScroll: true });
  if (!muda) return;
  try { const r = await pedir('/api/conversas/renomear', { id, titulo }); if (typeof r?.titulo === 'string' && r.titulo !== e.titulo) { e.titulo = r.titulo; renderHist(); } }
  catch (err) { Object.assign(e, antes); if (!antes.tituloProprio) delete e.tituloProprio; renderHist(); mostrarAviso(tx`Não renomeei a conversa: ${err.message}`, { ms: 6000 }); }
}
// Back on the tab: another device may have written after. Reloads the list and, if the open conversation changed there, redraws.
async function recarregar() {
  // With a running question the database does not have the question yet: swapping the list now would erase it from screen.
  // Before the opening ends it is not yet known whose page it is: the list read here would be Revy's, over the agent's.
  if (document.hidden || emCurso.size || !paginaPronta) return;
  await gravando;
  const novo = await lerHist();
  if (!emCurso.size) aplicarMensagens(conversa, novo);
}
$('chat-form').addEventListener('submit', enviar);
$('pedido').addEventListener('input', () => { controles(); atualizarSlash(); });
$('chip-skill').querySelector('button').addEventListener('click', () => { escolher(null); $('pedido').focus(); });
for (const [valor, rotulo] of DIAS) $('criar-dias').append(new Option(rotulo, valor));
for (const id of ['criar-nome', 'criar-hora', 'criar-dias']) $(id).addEventListener('input', () => { notaDaCriacao(); controles(); });
$('criar-nome').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('pedido').focus(); } });
$('pedido').addEventListener('keydown', e => {
  if (achadas.length) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); destaque = (destaque + (e.key === 'ArrowDown' ? 1 : achadas.length - 1)) % achadas.length; return pintarSlash(); }
    if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); const nome = achadas[destaque].nome; $('pedido').value = ''; escolher(nome); return; }
    if (e.key === 'Escape') { e.preventDefault(); return fecharSlash(); }
  }
  if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !$('pedido').value && temPerguntaAberta(conversa) && andarNasOpcoes(e.key === 'ArrowDown' ? 1 : -1)) { e.preventDefault(); return; }
  if (e.key === 'Escape' && tarefas.ligada()) { e.preventDefault(); e.stopPropagation(); return tarefas.soltar(); }
  if (e.key === 'Backspace' && skillEscolhida && !$('pedido').value) { e.preventDefault(); return escolher(null); }
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('chat-form').requestSubmit(); }
});
$('pedido').addEventListener('blur', fecharSlash);
// Focus nowhere (after clicking the conversation): arrows still find the question.
document.addEventListener('keydown', e => {
  if (e.target === document.body && (e.key === 'ArrowDown' || e.key === 'ArrowUp') && temPerguntaAberta(conversa) && andarNasOpcoes(e.key === 'ArrowDown' ? 1 : -1)) e.preventDefault();
});
// Stop tells the server (the only way to cut the agent) and releases this page's request, if any.
// The owner's Stop holds the queue: after it nothing runs alone, until they tap Run now or send another message (segurarFila,
// applied when the turn closes). `seguir`: the Stop opening the way for an item (Run now, Esc with text), which leaves next.
$('cancelar').addEventListener('click', () => pararTurno());
function pararTurno({ seguir = false } = {}) {
  const t = emCurso.get(conversa);
  if (!t) { if (cardParavel()) pararCard(); return; }
  if (t.cancelado) return;
  if (!seguir && t.card === undefined) { t.segurarFila = true; filas.parar(conversa, 'parar'); }
  else if (seguir && filas.parada(conversa)) filas.retomar(conversa);
  // Pipeline stage: the same Stop of every agent. The server cuts the stage and the card stays stopped waiting for you, without cancelling
  // anything; the next message (or Resume) goes on the same session. Cancelling the card lives in the card menu (the step list).
  if (t.card !== undefined) {
    t.cancelado = true; controles();
    const id = conversa;
    pedir('/api/esteira/parar', { numero: t.card })
      .then(() => { for (const x of esperandoLeitura.get(id) ?? []) if (!x.tirada) soAviso(x, tx('Guardada: ele lê quando seguir')); })
      .catch(e => { t.cancelado = false; if (conversa === id) { erroDoChat(e.message); controles(); } })
      .then(() => { if (conversa === id) atualizarCard(true); });
    return;
  }
  t.cancelado = true; t.stopAsked = true; controles();
  const id = conversa;
  const enviado = pedir(rotaDeCancelar(t.claudeCode), { conversa }).catch(e => { erroDoChat(e.message); return null; });
  // The agent returns 499 and has nothing to wait: cuts now.
  if (!t.claudeCode) { t.abortar?.abort(); return; }
  // Claude Code answers on stop, after saving what was done (and says where): waits that response, with a
  // limit. If it already finished and is on lint, test and merge (`fechando`), nothing to stop: keeps waiting for the end.
  // Not when this message was refused (`refused`): what is closing is the previous reply, and the stop of this one holds.
  enviado.then(r => {
    if (r?.fechando && !t.refused) { t.cancelado = false; t.releasedHold = t.segurarFila; t.segurarFila = false; if (filas.motivoDaParada(id) === 'parar') filas.retomar(id); if (conversa === id) { controles(); avisar(NOTA_FECHANDO); pintarFila(); } return; }
    setTimeout(() => t.abortar?.abort(), 30_000);
  });
}
// The card without a live stage on screen (server phase: tests, PR; queue): the same card Stop, which cuts what runs on the server.
function pararCard() {
  const id = conversa, numero = cardAtual?.card.numero;
  if (numero === undefined || parandoCard === id) return;
  parandoCard = id; controles();
  pedir('/api/esteira/parar', { numero })
    .then(() => { for (const x of esperandoLeitura.get(id) ?? []) if (!x.tirada) soAviso(x, tx('Guardada: ele lê quando seguir')); })
    .catch(e => { if (conversa === id) erroDoChat(e.message); })
    .finally(() => { if (parandoCard === id) parandoCard = null; if (conversa === id) atualizarCard(true); controles(); });
}
// The turn stopped by the owner closed: what returned to the queue at its end (unread midway ones) also waits.
function segurarSeParou(id, t) { if (t?.segurarFila) filas.parar(id, 'parar'); }
// With the conversation answering: Esc without queue (or Ctrl/Cmd+C with nothing selected) stops and sends the next now;
// Esc with queue shows "Run now" on the first item (and again hides), as in Claude.
document.addEventListener('keydown', e => {
  if (e.defaultPrevented || !(ocupada() || cardParavel()) || e.target.closest?.('dialog, select, #troca-modelo')) return;
  if (!$('lista-projetos').hidden || document.documentElement.classList.contains('sb-gaveta')) return;
  const selecionado = Boolean(window.getSelection()?.toString()) || (e.target.selectionStart != null && e.target.selectionStart !== e.target.selectionEnd);
  const acao = atalhoDeEnvio(e, { selecionado, ocupada: true, temFila: filas.itens(conversa).length > 0, mostrando: filaAberta !== null });
  if (acao === 'agora') { e.preventDefault(); agoraJa(); }
  else if (acao === 'mostrar' || acao === 'esconder') { e.preventDefault(); mostrarFila(acao === 'mostrar'); }
});
// New conversation and Ctrl K from the sidebar (rail.js): new conversation with the open agent. Before the page opens, the
// bar goes by itself to /conversa?nova=1.
document.addEventListener('revy-nova', e => { if (paginaPronta) { e.preventDefault(); nova(); } });
// The list already enters the bar, below the address agent, with the skeleton; ?abrir= only says the agent after reading the conversation.
if (!new URLSearchParams(location.search).has('abrir')) mostrarConversas({ agente: new URLSearchParams(location.search).get('agente') || 'revy', caixa: caixaHist, trabalhando: false });
$('escolher-projeto').addEventListener('click', () => ($('lista-projetos').hidden ? abrirMenuProjetos() : fecharMenuProjetos()));
document.addEventListener('click', e => { if (!e.target.closest('.cv-proj-escolha')) fecharMenuProjetos(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('lista-projetos').hidden) { e.stopPropagation(); fecharMenuProjetos(); $('escolher-projeto').focus(); } }, true);
$('chip-projeto').querySelector('button').addEventListener('click', () => { escolherProjeto(null); $('pedido').focus(); });
// "Use a skill": "/" at the field start opens the skill list, like typing.
$('usar-skill').addEventListener('click', () => { menuMais.fechar(); if (!$('pedido').value.startsWith('/')) $('pedido').value = `/${$('pedido').value}`; $('pedido').focus(); controles(); atualizarSlash(); });
$('anexar').addEventListener('click', () => menuMais.fechar());
// Choosing the account by hand fixes it on the conversation: skill and project no longer change the selector.
$('escolher-conta').addEventListener('change', e => { if (cardAtual?.card) { agirNoCard('/api/esteira/conta', { conta: e.target.value }); return; } contaFixa = e.target.value; pintarEstadoClaudeCode(); persistir({ escolha: true }); });
$('escolher-versao').addEventListener('change', e => {
  if (!comEsteira()) { pedirTroca(e.target.value); return; }
  escolhaDoPedido = { modelo: e.target.value, esforco: esforcoAtual }; pintarModeloDaEsteira(); lembrarEscolha();
});
// On New request the switch has no context to lose: counts at once, without warning or kept conversation.
$('escolher-modelo').addEventListener('change', e => {
  if (comEsteira()) { escolhaDoPedido = { modelo: e.target.value, esforco: null }; pintarModeloDaEsteira(); if (!cardAtual?.card) lembrarEscolha(); relerUso(); return; }
  pedirTroca(e.target.value); if (ehClaudeCode(e.target.value)) { atualizarEstadoClaudeCode(); atualizarEscrita(); }
});
$('troca-sim').addEventListener('click', () => fecharTroca(true));
document.addEventListener('vb-tecnico', pintarContexto);
$('troca-nao').addEventListener('click', () => fecharTroca(false));
$('troca-modelo').addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); fecharTroca(false); } });
$('escolher-esforco').addEventListener('change', e => {
  if (comEsteira() && cardAtual?.card) { trocarEsforcoDoCard(e.target.value); return; }
  if (comEsteira()) { escolhaDoPedido = { ...escolhaDoPedido, esforco: e.target.value }; pintarModeloDaEsteira(); lembrarEscolha(); return; }
  esforcoAtual = e.target.value; persistir({ escolha: true }); lembrarEscolha();
});
maisHist.addEventListener('click', () => {
  histTudo = !histTudo;
  try { localStorage.setItem(CHAVE_TUDO, histTudo ? '1' : '0'); } catch { /* private mode: counts only on this page */ }
  renderHist();
});
$('gravar').addEventListener('click', gravar);
// Releases from the end only when the person scrolls up. The scroll event arrives a frame later: if meanwhile a card grew at the end,
// the position looks far from the end with nobody scrolling; and animated scroll passes through positions far from the end on its way.
// In both cases the top did not decrease, so the conversation stays stuck to the end. And the top also decreases with nobody scrolling: a block
// collapses, or the area shrinks, and the browser brings it back. So it only counts with a gesture, or without anything changing size.
// With the speech being written, or anything growing, the conversation returns to the end on each frame and cancels the scroll the gesture
// started: the upward gesture releases at once, even near the end.
let ultimoTopo = 0, ultimoTamanho = '';
const subindo = vigiarSubida($('conversa'), { aoSubir: () => { if (crescendo()) grudado = false; } });
$('conversa').addEventListener('scroll', () => {
  const c = $('conversa'), topo = c.scrollTop, perto = pertoDoFim(), tamanho = `${c.scrollHeight}/${c.clientHeight}`;
  if (perto && !(crescendo() && subindo())) grudado = true; else if (topo < ultimoTopo - 1 && (subindo() || tamanho === ultimoTamanho)) grudado = false;
  ultimoTopo = topo; ultimoTamanho = tamanho;
  if (perto && faltaPergunta() && perguntasQueFaltam().at(-1).getBoundingClientRect().bottom <= c.getBoundingClientRect().top) falaComPerguntas = null;
  $('rolar-fim').hidden = grudado && (perto || !faltaPergunta()); if (grudado) $('rolar-fim').classList.remove('novo');
}, { passive: true });
vigiarAltura($('conversa')); vigiarRecolhiveis($('conversa'));
$('rolar-fim').addEventListener('click', () => { falaComPerguntas = null; escritas.terminarTudo(); rolar(true); $('rolar-fim').hidden = true; $('rolar-fim').classList.remove('novo'); });
document.querySelector('.cv-sugestoes').addEventListener('click', e => {
  const b = e.target.closest('button[data-texto]');
  if (!b || b.disabled) return;
  $('pedido').value = b.dataset.texto; controles(); $('pedido').focus();
});
$('selo-tela').addEventListener('click', () => { telaAtual = null; pintarTela(); });
$('anexar').addEventListener('click', () => $('arquivo').click());
$('arquivo').addEventListener('change', () => { adicionarArquivos([...$('arquivo').files]); $('arquivo').value = ''; });
$('pedido').addEventListener('paste', e => {
  const arquivos = [...(e.clipboardData?.files ?? [])];
  if (!arquivos.length || e.clipboardData.getData('text/plain')) return;
  e.preventDefault(); if (!$('anexar').disabled) adicionarArquivos(arquivos);
});
{
  const pane = $('painel-chat'), aviso = elemento('div', tx('Solte para anexar'), 'cv-soltar'); aviso.hidden = true; pane.append(aviso);
  let fundo = 0;
  const comArquivo = e => [...(e.dataTransfer?.types ?? [])].includes('Files');
  pane.addEventListener('dragenter', e => { if (comArquivo(e)) { e.preventDefault(); fundo++; aviso.hidden = false; } });
  pane.addEventListener('dragover', e => { if (comArquivo(e)) e.preventDefault(); });
  pane.addEventListener('dragleave', () => { fundo = Math.max(0, fundo - 1); if (!fundo) aviso.hidden = true; });
  pane.addEventListener('drop', e => { if (!comArquivo(e)) return; e.preventDefault(); fundo = 0; aviso.hidden = true; if (!$('anexar').disabled) adicionarArquivos([...e.dataTransfer.files]); });
  window.addEventListener('dragover', e => { if (comArquivo(e)) e.preventDefault(); });
  window.addEventListener('drop', e => { if (comArquivo(e)) e.preventDefault(); });
}
$('lightbox-fechar').addEventListener('click', () => $('lightbox').close());
$('lightbox').addEventListener('click', e => { if (e.target === $('lightbox') || e.target === $('lightbox-img')) $('lightbox').close(); });
document.addEventListener('visibilitychange', recarregar);
abrir();
// Voice: only exists with the module on (/api/agente brings `voz` only for the owner). Without it, nothing is requested or painted.
let vigiaDaVoz = null;
function pararVigiaDaVoz() { if (vigiaDaVoz) { clearInterval(vigiaDaVoz); vigiaDaVoz = null; } }
// After the call: the speech already entered `atuais`; if a query was still preparing, the written reply arrives later
// (up to 20 min) and must be fetched while the person is in the same conversation, or the next save would erase it.
function aoFecharDaVoz(motivo, { pendente } = {}) {
  const id = conversa, antes = atuais.length;
  recarregar();
  pararVigiaDaVoz();
  if (!pendente) return;
  const fim = Date.now() + 20 * 60_000;
  vigiaDaVoz = setInterval(() => {
    if (document.hidden) return;
    if (conversa !== id || Date.now() > fim) { pararVigiaDaVoz(); return; }
    recarregar().then(() => { if (conversa !== id || atuais.length > antes || Date.now() > fim) pararVigiaDaVoz(); }, () => {});
  }, 15_000);
}
function ligarVoz(dados) {
  if (!dados.voz) return;
  if (voz) { voz.atualizar(dados.voz); return; }
  if (dados.voz.falta?.includes('GEMINI_API_KEY')) return; // without the Gemini key there is no Speak button: Settings says what voice needs
  import('./voice-screen.js').then(m => {
    voz = m.montarVoz({
      estado: dados.voz, pedir, conversaAtual: () => conversa, csrf: () => csrf, aoErro: erroDoChat,
      // The finished speech enters the written conversation at once: the next full save takes the transcript along.
      aoFalar: (role, texto, id) => {
        if (id !== conversa) return;
        atuais.push({ role, texto, voz: true });
        if (atuais.length > MAX_MSGS) atuais = atuais.slice(-MAX_MSGS);
        desenhar(role, texto);
      },
      aoFechar: aoFecharDaVoz,
    });
    controles();
  }).catch(() => {});
}
