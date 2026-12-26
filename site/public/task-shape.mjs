// The Developer task in screen words and numbers, for the per-agent board (agents-board.mjs) and popup (task-popup.mjs).
// Pure functions: get what /api/esteira/cards and /api/esteira/card send. Nothing here builds HTML.
import { tx, txPergunta } from './language.mjs';
import { NIVEIS_TELA, esperaDoCard, opcoesDaPergunta } from './pipeline-conversation.mjs';
import { abreviado } from './numbers.mjs';
import { COLUNAS_DO_TIME, TIME } from './dev-team.mjs';

export const FECHADAS = Object.freeze(['feito', 'cancelado']);
const COM_VOCE = ['spec-para-aprovar', 'travou', 'pr-pronta', 'conferir'];
export const nomeDoPapel = (id) => (id === 'seguranca' ? tx('Segurança') : TIME[id]?.nome ?? '');
// Queue and Done are strips opening on click; others stay always open.
export const COLUNAS = Object.freeze([
  { id: 'fila', nome: tx('Fila'), dobra: true }, ...COLUNAS_DO_TIME.map((id) => ({ id, nome: nomeDoPapel(id), papel: id })),
  { id: 'voce', nome: tx('Com você') }, { id: 'pronto', nome: tx('Pronto'), dobra: true },
]);
const doTime = (lista) => (Array.isArray(lista) ? lista : []).map((p) => p?.id).filter((id) => Object.hasOwn(TIME, id ?? ''));

// Each task falls in one column. Who waits for the owner is with them, whatever the stage; a state this screen does not know stays in queue.
export function colunaDaTarefa(c) {
  if (FECHADAS.includes(c.estado)) return 'pronto';
  if (c.esperandoVoce === true || c.acao || COM_VOCE.includes(c.estado)) return 'voce';
  if (!['grill', 'produto', 'fazendo'].includes(c.estado)) return 'fila';
  return TIME[doTime(c.papeis)[0]]?.coluna ?? 'dev';
}
// The roles the screen shows on the task, card, popup top and trail: who has it or, with the PR open, who delivered it (the
// Dev, if no check ran). In queue and done, nobody.
export function papeisDaTarefa(c) {
  if (['fila', 'pronto'].includes(colunaDaTarefa(c))) return [];
  const agora = doTime(c.papeis);
  return agora.length ? agora : [quemEntregou(c)];
}
/** From whom the task came: the last check that closed or, without any, who had the stage. It is the face of a finished task. */
export const quemEntregou = (c) => doTime([{ id: c.entregou === 'review' ? 'reviewer' : c.entregou }, { id: PAPEL_DA_ETAPA[c.etapa] }])[0] ?? 'dev';
const listaEm = (nomes) => (nomes.length > 1 ? tx`${nomes.slice(0, -1).join(', ')} e ${nomes.at(-1)}` : nomes[0] ?? '');
export const nomesDosPapeis = (papeis) => listaEm(papeis.map(nomeDoPapel));

// "15 to 30 min", "1h30 to 3h". Without server range, ''.
const horas = (min) => (min < 60 ? `${min} min` : `${Math.floor(min / 60)}h${min % 60 ? String(min % 60).padStart(2, '0') : ''}`);
export function faixaDeTempo(t) {
  if (t?.tipo !== 'faixa' || !(t.min > 0) || !(t.max >= t.min)) return '';
  return t.max <= 90 ? tx`${t.min} a ${t.max} min` : tx`${horas(t.min)} a ${horas(t.max)}`;
}
const TAMANHOS = { curta: tx('tarefa curta'), media: tx('tarefa média'), longa: tx('tarefa longa') };
export const tamanhoDaTarefa = (t) => (t?.tipo === 'tamanho' ? TAMANHOS[t.tamanho] ?? '' : '');

export function desdeQuando(valor, agora = Date.now()) {
  const t = typeof valor === 'number' ? valor : Date.parse(valor);
  if (!Number.isFinite(t)) return '';
  const m = Math.max(0, Math.round((agora - t) / 60000));
  return m < 1 ? tx('agora') : m < 60 ? tx`há ${m} min` : m < 1440 ? tx`há ${Math.round(m / 60)} h` : tx`há ${Math.round(m / 1440)} d`;
}

// What happens to the task now, in a sentence. In queue because of limit, the time it returns; stuck, the whole reason.
export function fraseDaTarefa(c, agora = new Date()) {
  if (c.estado === 'cancelado') return tx('Cancelada');
  if (c.estado === 'travou' && !c.parado && c.motivo && !c.acao?.pergunta) return c.motivo;
  const espera = c.estado === 'na-fila' ? esperaDoCard(c, agora) : null;
  if (espera?.tipo === 'volta') return espera.texto;
  return c.progresso?.frase ?? '';
}

// The question fitting in buttons: a single one, single choice, with up to three short self-explaining answers.
export function perguntaCurta(acao) {
  const perguntas = acao?.tipo === 'responder' ? acao.pergunta?.perguntas ?? [] : [];
  if (perguntas.length !== 1 || perguntas[0].multiSelect === true || typeof perguntas[0].question !== 'string') return null;
  const opcoes = opcoesDaPergunta(perguntas[0]);
  return opcoes.length && opcoes.length <= 3 && opcoes.every((o) => o.rotulo.length <= 24 && !o.descricao) ? { pergunta: txPergunta(perguntas[0].question), opcoes } : null;
}

// Where the task goes in queue: the `lugar` /api/esteira/ordem understands, or null when already there. `fila`: numbers, in order.
export function lugarNaFila(fila, numero, para) {
  const i = fila.indexOf(numero);
  if (i < 0) return null;
  if (para === 'primeira') return i > 0 ? 'primeira' : null;
  if (para === 'sobe') return i > 0 ? { antesDe: fila[i - 1] } : null;
  if (para === 'desce') return i === fila.length - 1 ? null : i + 2 < fila.length ? { antesDe: fila[i + 2] } : 'ultima';
  // Dropped on another: enters before it; at list end (null), last.
  if (para === null) return i === fila.length - 1 ? null : 'ultima';
  return para === numero || para === fila[i + 1] || !fila.includes(para) ? null : { antesDe: para };
}

// ---- The popup ----
export const NOME_DA_ETAPA = { grill: tx('Entender'), produto: tx('Plano'), design: tx('Tela'), dev: tx('Código'), review: tx('Revisão'), seguranca: tx('Segurança'), qa: tx('Testes'), pr: 'PR' };
export const PAPEL_DA_ETAPA = { grill: 'pm', produto: 'pm', design: 'designer', dev: 'dev', review: 'reviewer', seguranca: 'seguranca', qa: 'qa' };
// Which stages the task is in, by the roles the screen shows on it: the trail ring is always on whom the card and popup top say.
// Waiting for approval or stopped on it, the PM's last. In queue and done, none.
function daVez(c, lista) {
  const papeis = papeisDaTarefa(c);
  if (['pr-pronta', 'conferir'].includes(c.estado)) return ['pr'];
  return papeis.map((papel) => {
    const dele = lista.map((e) => e.etapa).filter((id) => PAPEL_DA_ETAPA[id] === papel);
    return papel === 'dev' && c.etapa === 'pr' ? 'pr' : dele.includes(c.etapa) ? c.etapa : dele.at(-1);
  });
}
// Task stages: [{ id, nome, papel, estado, ms }]. Approval does not appear: it is no team member's stage. The PR is whoever has it.
export function trilhaDaTarefa(c) {
  const lista = (Array.isArray(c?.etapas) ? c.etapas : []).filter((e) => ['feita', 'agora', 'falta'].includes(e?.estado) && Object.hasOwn(NOME_DA_ETAPA, e.etapa));
  const vez = daVez(c ?? {}, lista), primeira = lista.findIndex((e) => vez.includes(e.etapa));
  return lista.map((e, i) => ({
    id: e.etapa, nome: NOME_DA_ETAPA[e.etapa], ms: Number.isFinite(e.ms) ? e.ms : null, papel: PAPEL_DA_ETAPA[e.etapa] ?? (vez.includes('pr') ? papeisDaTarefa(c)[0] : null),
    estado: vez.includes(e.etapa) ? 'agora' : e.estado === 'agora' ? (i < primeira ? 'feita' : 'falta') : e.estado,
  }));
}
export function agoraNaTrilha(c) {
  const coluna = colunaDaTarefa(c);
  if (c.estado === 'travou') return c.parado ? tx('pausada') : tx('parada');
  return coluna === 'voce' ? tx('com você') : coluna === 'fila' ? tx('na fila') : c.progresso?.corrigindo ? tx('corrigindo') : tx('agora');
}
export const nomeDoModo = (nivel) => NIVEIS_TELA.find((n) => n.valor === nivel)?.rotulo ?? '';

// Task tokens, short: "1,9 mi", "820 mil"; null without measure. Cache-reread goes apart: at each step the agent rereads the whole
// conversation, and summed it made a 2-minute task seem to have spent almost a million.
export function tokensDaTarefa(g) {
  const campos = [g?.entrada, g?.cacheLido, g?.cacheEscrito, g?.saida];
  if (!campos.every((n) => Number.isFinite(n) && n >= 0)) return null;
  return { novos: abreviado(g.entrada + g.cacheEscrito + g.saida), relidos: g.cacheLido > 0 ? abreviado(g.cacheLido) : null };
}
// PR number and address, only GitHub; another address does not become a link.
export function prDaTarefa(pr) {
  try { const u = new URL(pr), m = /^\/[^/]+\/[^/]+\/pull\/(\d+)\/?$/.exec(u.pathname); return u.protocol === 'https:' && u.hostname === 'github.com' && m ? { numero: Number(m[1]), url: u.href } : null; } catch { return null; }
}
// Grill decisions as a list, without the system block: [] when the file is not a list (screen shows text).
export function decisoesEmLista(texto) {
  const limpo = String(texto ?? '').replace(/<!--[\s\S]*?-->/g, '');
  return [...limpo.matchAll(/^[ \t]*(?:[-*]|\d+[.)])[ \t]+(.+)$/gm)].map((m) => m[1].replace(/\*\*|`/g, '').trim()).filter(Boolean);
}

// Test photos, in viewing order: [{ nome, texto, titulo, passou }]. QA names by criterion ("c23-antes-de-arrastar.png");
// title and result only exist after it writes the report. What failed comes first.
export function fotosDaTarefa(c) {
  const criterios = (Array.isArray(c?.criterios) ? c.criterios : []).filter(Boolean);
  return (Array.isArray(c?.prints) ? c.prints : []).filter((n) => typeof n === 'string').map((nome) => {
    const numero = Number(/^c0*(\d+)(?=[-_.])/i.exec(nome)?.[1] ?? NaN);
    const doPrint = criterios.filter((x) => x.prints?.includes(nome)), dela = doPrint.find((x) => !x.passou) ?? doPrint[0] ?? criterios.find((x) => Number(x.numero) === numero);
    const texto = nome.replace(/\.[a-z0-9]+$/i, '').replace(/^c\d+[-_]/i, '').replace(/[-_]+/g, ' ').trim();
    return { nome, numero: Number(dela?.numero ?? numero), texto: texto.charAt(0).toUpperCase() + texto.slice(1), titulo: dela?.titulo ?? '', passou: dela ? Boolean(dela.passou) : null };
  }).sort((a, b) => (b.passou === false) - (a.passou === false) || (Number.isNaN(a.numero) ? Infinity : a.numero) - (Number.isNaN(b.numero) ? Infinity : b.numero) || a.nome.localeCompare(b.nome, undefined, { numeric: true }) || 0);
}
