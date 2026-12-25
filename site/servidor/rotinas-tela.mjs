// The routines screen (piece 11): the state the page draws and the owner's two actions (turn on/off and change the time).
// Free text does not leave here: the request, the log's `erro` and `motivo` and the hand-written destinations stay on the server;
// the page receives only fixed labels, the routine name and times.
import { existsSync, readFileSync } from 'node:fs';
import { descreverHorario, HORARIO_PERSONALIZADO, eDeUmaVez, execucoesDoDia, lerCrons, rotinaLigada, validarHorario } from '../../ops/aprovacao/crons.mjs';
import { ligarRotina, mudarHorarioDaRotina } from '../../ops/aprovacao/rotinas.mjs';
import { moduloLigado } from '../../ops/comum/cliente.mjs';
import { arquivoCronsLog, relativo } from '../../ops/comum/caminhos.mjs';
import { linhasDesde } from '../../ops/observabilidade/fim-do-log.mjs';
import { erro, ehObjeto as objeto } from '../../ops/comum/util.mjs';
import { lerAgentes, tipoDoAgente, REVY } from '../../ops/agente/agentes.mjs';
import { lerPessoas } from '../../ops/pessoas/pessoa.mjs';
import { descreverExecutor, descreverGatilho, ehDeEvento } from '../../ops/rotinas/evento.mjs';
import { horarioCron } from '../publico/criar.mjs';
import { CONTROLE, proximaExecucao } from './estado.mjs';
import { fuso } from '../../ops/comum/fuso.mjs';
import { OPEN_SOURCE } from '../../ops/open-source/config.mjs';

const LINHAS_DO_LOG = 2000;
const MAX_NOME = 60;
const MAX_HOJE = 12;
export const MAX_ULTIMAS = 7;
// The calendar shows the result of the days passed until here; before that, the day appears without mark.
const HISTORICO_MS = 62 * 24 * 60 * 60000;
const CONVERSA = /^[a-zA-Z0-9-]{8,64}$/;
const JANELA_MS = 60 * 60000;
const SLUG = /^[a-z][a-z0-9-]{0,79}$/;

// The strings `rodarDevidos` writes in `erro` (crons.mjs) and in `motivo` when nothing was delivered, and those the round writes.
// Each has a translation in idioma-en.mjs, already with "Failed: " in front.
export const ERROS_CONHECIDOS = [
  'horário inválido', 'pessoa não cadastrada', 'projeto não encontrado', 'entrega falhou', 'consulta ao gateway falhou',
  'leitura da fonte falhou', 'gatilho inválido', 'executor inválido', 'entrega inválida', 'fonte do GitHub só do dono: não lida', 'item parou várias vezes',
  'passou do tempo e foi cortada', 'conversa da rotina não abriu', 'parou no meio', 'não rodou, o servidor estava parado',
];
export const MOTIVOS_SEM_ENTREGA = ['resposta vazia', 'sem canal de entrega'];
const URL_DO_GITHUB = 'https://github.com/';

const nomeDe = (id) => id.split('-').map((p) => p[0].toUpperCase() + p.slice(1)).join(' ');

export const rotinasLigado = (raiz) => moduloLigado('rotinas', raiz);

export function canalDaRotina(cron, pessoas = {}) {
  const destinos = Array.isArray(cron.enviaPara) && cron.enviaPara.length ? cron.enviaPara : [cron.pessoa];
  return destinos.map((d) => {
    if (d === 'rotinas') return 'Telegram · tópico Rotinas';
    if (d === 'alertas') return 'Telegram · tópico Alertas';
    if (d === 'dono') return 'Telegram · privado do dono';
    if (typeof d === 'string' && SLUG.test(d) && objeto(pessoas[d])) return pessoas[d].dono === true ? 'Telegram · privado do dono' : `Privado de ${nomeDe(d)}`;
    return 'Destino inválido';
  });
}

// One time per day, on any weekdays: `M H * * <* | days, as list or range>`. The rest only changes through conversation.
export function editavelDe(horario) {
  const m = /^(\d{1,2}) (\d{1,2}) \* \* (\*|[0-6](?:-[0-6])?(?:,[0-6](?:-[0-6])?)*)$/.exec(String(horario ?? ''));
  if (!m || Number(m[1]) > 59 || Number(m[2]) > 23) return null;
  const dias = new Set();
  for (const parte of (m[3] === '*' ? '0-6' : m[3]).split(',')) {
    const [a, z = a] = parte.split('-').map(Number);
    for (let d = a; d <= z; d += 1) dias.add(d);
  }
  if (!dias.size) return null;
  return { hora: `${m[2].padStart(2, '0')}:${m[1].padStart(2, '0')}`, dias: [...dias].sort() };
}

// The lines of a run (same id and when; one destination per line) become one result and a fixed text.
export function resultadoDaExecucao(linhas) {
  const comErro = linhas.find((l) => Object.hasOwn(l, 'erro'));
  if (comErro) return { resultado: 'falha', texto: ERROS_CONHECIDOS.includes(comErro.erro) ? `Falhou: ${comErro.erro}` : 'Falhou' };
  if (linhas.some((l) => l.entregue === true)) return { resultado: 'entregue', texto: 'Mensagem entregue' };
  if (linhas.some((l) => l.motivo === 'nada a enviar')) return { resultado: 'nada', texto: 'Rodou, mas não tinha nada a avisar' };
  const motivo = linhas[0]?.motivo;
  return { resultado: 'sem entrega', texto: MOTIVOS_SEM_ENTREGA.includes(motivo) ? `Nada entregue (${motivo})` : 'Nada entregue' };
}

const ultimasDoArquivo = (raiz) => {
  const arquivo = arquivoCronsLog(raiz);
  return existsSync(arquivo) ? readFileSync(arquivo, 'utf8').split('\n').slice(-LINHAS_DO_LOG) : [];
};

// Log groups, per id, oldest to newest. A run is id + conversation when the line has a conversation: the routine running
// on the dashboard writes the opening (noPainel) and, minutes later, the delivery, each with its own `quando` (17 Dec 2026, Prospecting
// appeared as "Not delivered" with the delivery right after). Without conversation, id + when applies.
function gruposDoLog(raiz, linhas = ultimasDoArquivo(raiz)) {
  const porId = new Map();
  for (const linha of linhas) {
    let l;
    try { l = JSON.parse(linha); } catch { continue; }
    if (!objeto(l) || typeof l.id !== 'string') continue;
    const instante = Date.parse(l.quando);
    if (!Number.isFinite(instante)) continue;
    const grupos = porId.get(l.id) ?? new Map();
    const chave = typeof l.conversa === 'string' && l.conversa ? `conversa:${l.conversa}` : l.quando;
    const grupo = grupos.get(chave) ?? { instante, quando: new Date(instante).toISOString(), linhas: [] };
    grupo.linhas.push(l);
    grupos.set(chave, grupo);
    porId.set(l.id, grupos);
  }
  return new Map([...porId].map(([id, grupos]) => [id, [...grupos.values()].sort((a, b) => a.instante - b.instante)]));
}

function lerLista(raiz) {
  try { return lerCrons(raiz); } catch { throw erro(500, 'config/crons.json corrompido: restaure pelo git.'); }
}

const valida = (c) => typeof c.id === 'string' && SLUG.test(c.id) && typeof c.pessoa === 'string' && SLUG.test(c.pessoa);

// Validation errors that ligarRotina/mudarHorarioDaRotina (ops/aprovacao/rotinas.mjs) raise on purpose.
// The rest is a write failure: becomes 500 with fixed text, without the server path on screen.
const ERRO_DE_DOMINIO = [/^lembrete de uma vez/, /^cron \S+ não existe$/, /^ligada: true ou false$/, /^horário inválido: use os 5 campos/];
function gravarRotina(fazer) {
  try { fazer(); } catch (e) {
    if (ERRO_DE_DOMINIO.some((re) => re.test(String(e?.message ?? '')))) throw erro(409, e.message);
    throw erro(500, 'Não consegui gravar a rotina.');
  }
}

// Each time of today already passed matches the oldest still free group in [t, end); without group, no record.
function linhaDoDia(execucoes, grupos, ligada, agora) {
  const usados = new Set();
  return execucoes.map((quando, i) => {
    const t = Date.parse(quando);
    if (t > agora) return { quando, estado: ligada ? 'previsto' : 'desligada' };
    const fim = Math.min(t + JANELA_MS, i + 1 < execucoes.length ? Date.parse(execucoes[i + 1]) : Infinity);
    const grupo = grupos.find((g) => !usados.has(g) && g.instante >= t && g.instante < fim);
    if (!grupo) return { quando, estado: ligada ? 'sem registro' : 'desligada' };
    usados.add(grupo);
    return { quando, estado: resultadoDaExecucao(grupo.linhas).resultado };
  });
}

const nomeDaRotina = (cron) => {
  const nome = typeof cron.nome === 'string' ? cron.nome.trim() : '';
  return nome && nome.length <= MAX_NOME && !CONTROLE.test(nome) ? nome : cron.id;
};
// The deleted agent the routine came from (site/servidor/agentes.mjs), since it arrives at Revy turned off.
const origemDe = (cron) => (typeof cron.veioDe === 'string' && cron.veioDe.trim() && !CONTROLE.test(cron.veioDe) ? { veioDe: cron.veioDe.trim().slice(0, MAX_NOME) } : {});
const conversaDe = (g) => { const c = g.linhas.find((l) => typeof l.conversa === 'string' && CONVERSA.test(l.conversa))?.conversa; return c ? { conversa: c } : {}; };
const ultimasDoLog = (grupos) => grupos.slice(-MAX_ULTIMAS).reverse().map((g) => ({ quando: g.quando, ...resultadoDaExecucao(g.linhas), ...conversaDe(g) }));
const historicoDoLog = (grupos, agora) => grupos.filter((g) => g.instante >= agora - HISTORICO_MS).map((g) => ({ quando: g.quando, resultado: resultadoDaExecucao(g.linhas).resultado }));
const agenteDe = (cron) => (typeof cron.agente === 'string' ? cron.agente : null);
// Each agent's name and character: the screen puts the face of who does it next to each routine and in the "New routine" list.
// The open source agent has a face here for its own row, but no routine can be asked of it; with its module off it isn't listed.
const rostosDe = (raiz, agentes) => Object.entries(agentes).filter(([, a]) => tipoDoAgente(a) !== OPEN_SOURCE || moduloLigado('openSource', raiz))
  .map(([id, a]) => ({ id, nome: a.nome ?? id, personagem: a.personagem ?? REVY, ...(tipoDoAgente(a) === OPEN_SOURCE && { semConversa: true }) }));
const agentesDoWorkspace = (raiz) => {
  try { return lerAgentes(raiz); } catch { return {}; }
};
const urlDoGithub = (url) => (typeof url === 'string' && url.startsWith(URL_DO_GITHUB) ? url : null);

function eventoDaTela(cron, agentes) {
  return {
    id: cron.id,
    pessoa: cron.pessoa,
    agente: agenteDe(cron),
    nome: nomeDaRotina(cron),
    quando: descreverGatilho(cron.gatilho),
    quem: descreverExecutor(cron, agentes),
    ligada: rotinaLigada(cron),
    ...origemDe(cron),
    olhou: null,
    ultimas: [],
  };
}

// The queue item becomes a "Last times" row: the PR title is third-party text and only becomes a link if the URL is GitHub's.
function ultimaDaFila(cron, u) {
  const instante = Number(u.terminou);
  if (!Number.isFinite(instante)) return null;
  const dados = objeto(u.dados) ? u.dados : {};
  const github = objeto(dados.github) ? dados.github : {};
  const numero = Number.isInteger(github.numero) ? github.numero : null;
  const titulo = typeof dados.titulo === 'string' ? dados.titulo : '';
  const nome = numero !== null ? `#${numero} ${titulo}`.trim() : (titulo.trim() || String(u.item ?? ''));
  const feito = u.estado !== 'falhou';
  const frase = feito ? (cron.entrega === 'review' ? 'review enviado' : 'entregue') : 'falhou';
  const url = urlDoGithub(dados.url);
  return { quando: new Date(instante).toISOString(), resultado: feito ? 'entregue' : 'falha', texto: `${nome}: ${frase}`, ...(url ? { url } : {}) };
}

// Only the groups with log error go into the event routine's last ones: the rest of the runs already come from `fila.ultimas`.
const errosDoLog = (grupos) => grupos
  .filter((g) => g.linhas.some((l) => Object.hasOwn(l, 'erro')))
  .slice(-MAX_ULTIMAS)
  .reverse()
  .map((g) => ({ quando: g.quando, ...resultadoDaExecucao(g.linhas) }));

async function eventoComFila(cron, { log, agentes, fila }) {
  const fonte = fila ? await fila.fonte(cron.id) : null;
  const olhou = Number.isFinite(fonte?.consultada) ? new Date(fonte.consultada).toISOString() : null;
  const daFila = fila ? (await fila.ultimas(cron.id, MAX_ULTIMAS)).map((u) => ultimaDaFila(cron, u)).filter(Boolean) : [];
  const erros = errosDoLog(log.get(cron.id) ?? []);
  const ultimas = [...daFila, ...erros].sort((a, b) => Date.parse(b.quando) - Date.parse(a.quando)).slice(0, MAX_ULTIMAS);
  return { ...eventoDaTela(cron, agentes), olhou, ultimas };
}

export async function estadoEventos(raiz, { fila, agora = Date.now() } = {}) {
  const todos = lerLista(raiz).filter(valida);
  const deEvento = moduloLigado('rotinasEvento', raiz) ? todos.filter(ehDeEvento) : [];
  if (!deEvento.length) return [];
  const log = gruposDoLog(raiz);
  const agentes = agentesDoWorkspace(raiz);
  return Promise.all(deEvento.map((cron) => eventoComFila(cron, { log, agentes, fila })));
}

export function estadoRotinas(raiz, { agora = Date.now() } = {}) {
  const todos = lerLista(raiz).filter(valida);
  const crons = todos.filter((c) => !ehDeEvento(c));
  const deEvento = moduloLigado('rotinasEvento', raiz) ? todos.filter(ehDeEvento) : [];
  const registro = lerPessoas(raiz);
  const log = gruposDoLog(raiz);
  const dia = new Intl.DateTimeFormat('en-CA', { timeZone: fuso() }).format(new Date(agora));

  const rotinas = crons.map((cron) => {
    let horario = null;
    try { horario = validarHorario(cron.horario); } catch { /* invalid time: the routine appears, without times */ }
    const ligada = rotinaLigada(cron);
    const deUmaVez = eDeUmaVez(cron);
    const execucoes = horario ? execucoesDoDia(horario, agora) : [];
    const grupos = log.get(cron.id) ?? [];
    return {
      id: cron.id,
      pessoa: cron.pessoa,
      agente: agenteDe(cron),
      nome: nomeDaRotina(cron),
      horario,
      quando: descreverHorario(cron.horario),
      // The screen decides the tip by the field, not by comparing the sentence.
      ...(descreverHorario(cron.horario) === HORARIO_PERSONALIZADO && { personalizado: true }),
      ligada,
      ...origemDe(cron),
      deUmaVez,
      canal: canalDaRotina(cron, registro),
      proxima: ligada && horario ? proximaExecucao(horario, agora) : null,
      vezesHoje: execucoes.length,
      hoje: execucoes.length > MAX_HOJE ? null : linhaDoDia(execucoes, grupos, ligada, agora),
      ultimas: ultimasDoLog(grupos),
      // The all-day one has its own place on screen, outside the calendar.
      historico: execucoes.length > MAX_HOJE ? [] : historicoDoLog(grupos, agora),
      editavel: deUmaVez ? null : editavelDe(horario),
    };
  });

  const comRotina = new Set([...rotinas.map((r) => r.pessoa), ...deEvento.map((c) => c.pessoa)]);
  const pessoas = Object.keys(registro).filter((id) => SLUG.test(id) && objeto(registro[id]) && comRotina.has(id)).map((id) => ({ id, nome: nomeDe(id) }));
  return { agora: new Date(agora).toISOString(), dia, fuso: fuso(), pessoas, agentes: rostosDe(raiz, agentesDoWorkspace(raiz)), rotinas };
}

/** For the Monitor screen: the routines that exist and the log runs since `desde` (ms), per id. A run is the group with a result:
 * the open conversation not yet finished and the postponed item stay out. An unreadable list counts as no routine. */
export function rotinasEExecucoes(raiz, desde) {
  let existentes = [];
  try { existentes = lerLista(raiz).filter(valida).filter((c) => !ehDeEvento(c) || moduloLigado('rotinasEvento', raiz)); } catch { /* the routines screen is what shows the broken file */ }
  const execucoes = new Map([...gruposDoLog(raiz, linhasDesde(arquivoCronsLog(raiz), desde))].map(([id, grupos]) => [id, grupos.filter((g) => g.linhas.some((l) => Object.hasOwn(l, 'erro') || typeof l.entregue === 'boolean')).map((g) => ({
    instante: g.instante, fim: Math.max(...g.linhas.map((l) => Date.parse(l.quando))), linhas: g.linhas, conversa: conversaDe(g).conversa ?? null, ...resultadoDaExecucao(g.linhas),
  }))]));
  return { rotinas: rotinasLigado(raiz) ? existentes.map((c) => ({ id: c.id, nome: nomeDaRotina(c), agente: agenteDe(c) ?? REVY, ligada: rotinaLigada(c), deUmaVez: !ehDeEvento(c) && eDeUmaVez(c) })) : [], execucoes };
}

// Turn on or change a routine's time. The order of checks: routine, value, one-time reminder.
export function acaoRotina(raiz, acao, dados, { agora = Date.now() } = {}) {
  const lista = lerLista(raiz).filter(valida);
  const id = dados?.id;
  if (typeof id !== 'string' || !lista.some((c) => c.id === id)) throw erro(404, 'Rotina não encontrada.');
  if (acao === 'ligar') {
    if (typeof dados.ligada !== 'boolean') throw erro(400, 'Pedido inválido.');
    gravarRotina(() => ligarRotina(raiz, id, dados.ligada));
  } else if (acao === 'horario') {
    const cron = lista.find((c) => c.id === id);
    if (ehDeEvento(cron)) throw erro(409, 'Rotina por evento não tem horário.');
    const horario = horarioCron(dados.hora, dados.dias);
    if (horario === null) throw erro(400, 'Horário inválido.');
    // A time outside the form formats only changes through conversation; a broken time can be fixed here.
    let atual = null;
    try { atual = validarHorario(cron.horario); } catch { /* invalid time: the sheet fixes it */ }
    if (!eDeUmaVez(cron) && atual !== null && editavelDe(atual) === null) throw erro(409, 'Este horário só muda pela conversa.');
    gravarRotina(() => mudarHorarioDaRotina(raiz, id, horario));
  } else {
    throw erro(404, 'Página não encontrada.');
  }
  if (ehDeEvento(lista.find((c) => c.id === id))) {
    const atual = lerLista(raiz).find((c) => c.id === id);
    return { rotina: eventoDaTela(atual, agentesDoWorkspace(raiz)), mexidos: [relativo.crons] };
  }
  return { rotina: estadoRotinas(raiz, { agora }).rotinas.find((r) => r.id === id), mexidos: [relativo.crons] };
}
