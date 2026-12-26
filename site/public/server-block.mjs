// What the pipeline says between the agent turns (a stage's progress lines, notices it solved by itself, the
// QA and Review result) goes into the agent's work block, as a discreet line of the last group, instead of staying
// loose in the conversation (owner request on 19 Dec 2026: "everything inside the little guy's thought"). In the conversation only what
// asks the owner stays: the question, the notice only they solve, the ready PR, the deploy and the "Read." answering them.
// Calculation only, without `document`: conversation.js draws. Applies to every agent: nothing here looks at an agent name.
import { tx } from './language.mjs';
import { fraseDosAchados, linhasDeAndamento } from './pipeline-conversation.mjs';
import { linhaDeResultado, resultadoBom } from './work-block.mjs';

const plural = (n, um, varios) => (n === 1 ? um : varios);
// Old server (without the `etapa` mark on lines): the pipeline stage speeches (ops/pipeline/voice.mjs, LINHAS) by text.
const DE_ETAPA = /^(Rodando os testes do que mudou|Testes passaram|Um teste falhou|Testando como um usuário|Revisando o código|Procurando falhas de segurança|O teste achou|A revisão achou|A conferência de segurança achou|A main mudou no mesmo lugar|Isto mexe em|Não consegui ver tudo o que mudou)\b/;
export const linhaDeEtapa = (l) => (typeof l?.etapa === 'boolean' && l.etapa ? true : DE_ETAPA.test(String(l?.texto ?? '')));
// A notice without the `interno` mark (old server) asks the owner: stays in view.
export const avisoInterno = (a) => a?.interno === true;

// The QA result: "Tests: 8 of 8 passed" or "Tests: 8 criteria, 1 failed"; the failed criteria come first.
export function resultadoDoQa(criterios) {
  const lista = (Array.isArray(criterios) ? criterios : []).filter(Boolean);
  if (!lista.length) return null;
  const falhas = lista.filter((c) => !c.passou);
  const texto = falhas.length ? tx`Testes: ${lista.length} ${plural(lista.length, tx('critério'), tx('critérios'))}, ${falhas.length} ${plural(falhas.length, tx('falhou'), tx('falharam'))}` : tx`Testes: ${lista.length} de ${lista.length} ${plural(lista.length, tx('passou'), tx('passaram'))}`;
  const itens = [...falhas, ...lista.filter((c) => c.passou)].map((c) => ({ ok: Boolean(c.passou), titulo: `C${c.numero ?? ''} ${c.titulo ?? ''}`.trim(), texto: c.pendente ? [c.evidencia, tx('conferir no ar')].filter(Boolean).join(' · ') : String(c.evidencia ?? '') }));
  return { texto, ruim: falhas.length > 0, falhas: falhas.length, itens, selo: falhas.length ? tx`testes: ${falhas.length} ${plural(falhas.length, tx('falhou'), tx('falharam'))}` : '' };
}
// The Review or Security result (`etapa`): "Check: 2 problems to fix" or "Check: nothing to fix"; blockers first.
export function resultadoDoReview(achados, existe = false, etapa = 'review') {
  const lista = (Array.isArray(achados) ? achados : []).filter(Boolean);
  if (!lista.length) return existe ? { texto: fraseDosAchados(etapa), ruim: false, itens: [], selo: '' } : null;
  const graves = lista.filter((a) => a.bloqueante), leves = lista.filter((a) => !a.bloqueante);
  const texto = fraseDosAchados(etapa, graves.length, leves.length);
  const itens = [...graves, ...leves].map((a) => ({ ok: !a.bloqueante, titulo: [a.id, a.local].filter(Boolean).join(' '), texto: String(a.texto ?? '') }));
  return { texto, ruim: graves.length > 0, itens, selo: !graves.length ? '' : etapa === 'seguranca' ? tx`segurança: ${graves.length} ${plural(graves.length, tx('problema'), tx('problemas'))}` : tx`revisão: ${graves.length} ${plural(graves.length, tx('problema'), tx('problemas'))}` };
}

// The card items that go into the blocks, in time order: { id, tipo, texto, ms, ruim, certo, itens?, prints?, selo? }.
// `tipo`: 'linha' (stage progress), 'aviso' (internal), 'qa', 'review', 'seguranca'. `fase`: the live phase (its line does not go in yet).
export function itensDoCard(c, { fase = c?.fase } = {}) {
  if (!c || typeof c !== 'object') return [];
  const itens = [];
  for (const l of linhasDeAndamento(c.andamento, fase)) {
    if (!linhaDeEtapa(l)) continue;
    const certo = linhaDeResultado(l.texto);
    itens.push({ id: `l:${l.id}`, tipo: 'linha', texto: l.texto, ms: l.ms, certo, ruim: !certo && !resultadoBom(l.texto) });
  }
  for (const a of Array.isArray(c.avisos) ? c.avisos : []) {
    const ms = Date.parse(a?.em);
    if (!avisoInterno(a) || typeof a.texto !== 'string' || !a.texto || !Number.isFinite(ms)) continue;
    itens.push({ id: `a:${a.texto}`, tipo: 'aviso', texto: a.texto, ms, certo: false, ruim: false });
  }
  const qa = resultadoDoQa(c.criterios), msQa = Date.parse(c.relatorios?.qa);
  if (qa && Number.isFinite(msQa)) itens.push({ id: `qa:${c.relatorios?.rodadaQa ?? 1}`, tipo: 'qa', ms: msQa, certo: !qa.ruim, ...qa, prints: Array.isArray(c.prints) ? c.prints.length : 0, numero: c.card?.numero });
  const rv = resultadoDoReview(c.achados, Boolean(c.arquivos?.review)), msRv = Date.parse(c.relatorios?.review);
  if (rv && Number.isFinite(msRv)) itens.push({ id: `rv:${c.relatorios?.rodadaReview ?? 1}`, tipo: 'review', ms: msRv, certo: !rv.ruim, ...rv });
  const sg = resultadoDoReview(c.achadosSeguranca, Boolean(c.arquivos?.seguranca), 'seguranca'), msSg = Date.parse(c.relatorios?.seguranca);
  if (sg && Number.isFinite(msSg)) itens.push({ id: `sg:${c.relatorios?.rodadaSeguranca ?? 1}`, tipo: 'seguranca', ms: msSg, certo: !sg.ruim, ...sg });
  // The same notice only once (the server already dedupes; here it applies to what arrives repeated).
  const vistos = new Set();
  return itens.sort((a, b) => a.ms - b.ms).filter((x) => (x.tipo !== 'aviso' || !vistos.has(x.texto)) && (vistos.add(x.texto), true));
}

// Slack for the server and device clocks: an item arriving up to 3 s before the turn starts is still its.
const FOLGA_MS = 3000;
// Each item goes to the last block that had already started when it happened (the turn that just ran, before the check
// that came after it); before all, it goes to the first. `blocos`: [{ inicio }] in ms, in conversation order (an unknown
// start, NaN, takes no item). Returns { porBloco: items[] per block, soltos } (soltos only when there is no block at all).
export function distribuir(itens, blocos) {
  const lista = Array.isArray(itens) ? itens : [], b = Array.isArray(blocos) ? blocos : [];
  const porBloco = b.map(() => []);
  const validos = b.map((x, i) => ({ i, inicio: Number(x?.inicio) })).filter((x) => Number.isFinite(x.inicio));
  if (!validos.length) return { porBloco, soltos: [...lista] };
  const primeiro = validos.reduce((a, x) => (x.inicio < a.inicio ? x : a));
  for (const it of lista) {
    const dono = validos.filter((x) => x.inicio - FOLGA_MS <= it.ms).reduce((a, x) => (!a || x.inicio >= a.inicio ? x : a), null) ?? primeiro;
    // A line equal to the previous one in the same block ("Running tests of what changed." twice in a row) goes in once.
    const destino = porBloco[dono.i];
    if (destino.at(-1)?.texto === it.texto && it.tipo === 'linha') continue;
    destino.push(it);
  }
  return { porBloco, soltos: [] };
}

// What the collapsed block shows beside the count: its last bad result ("tests: 1 failed"). Green has no badge.
export function seloDoBloco(itens) {
  const selo = (x) => (!x.ruim ? '' : x.selo ? x.selo : x.tipo === 'linha' && /^Um teste falhou/.test(x.texto) ? tx('testes falharam') : '');
  return (Array.isArray(itens) ? itens : []).map(selo).findLast(Boolean) ?? '';
}

// The key telling whether what the block shows changed (the 3 s repaint only rebuilds the block when it changes).
export const chaveDosItens = (itens) => JSON.stringify((itens ?? []).map((x) => [x.id, x.texto, x.ruim]));
