// Screen with <html lang="en-US">: what server writes in Portuguese (answer key, option label) comes out in English
// only in drawing, and what returns to server is text as stored.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as nodeModule from 'node:module';
import { readFile } from 'node:fs/promises';

globalThis.document = { documentElement: { lang: 'en-US', dataset: {} } };
// In browser dictionaries come from /languages/…; here, from folder beside.
const mapear = (s) => (s.startsWith('/languages/') ? new URL(`.${s}`, import.meta.url).href : s === '/galaxy.mjs' ? new URL('./galaxy.mjs', import.meta.url).href : s);
if (nodeModule.registerHooks) {
  nodeModule.registerHooks({ resolve: (s, c, proximo) => proximo(mapear(s), c) });
} else {
  // Node 20 (no registerHooks): the same hook, through module.register, written as a data: URL.
  const base = JSON.stringify(import.meta.url);
  nodeModule.register(`data:text/javascript,${encodeURIComponent(`export async function resolve(s, c, proximo) { return proximo(s.startsWith('/languages/') ? new URL('.' + s, ${base}).href : s === '/galaxy.mjs' ? new URL('./galaxy.mjs', ${base}).href : s, c); }`)}`);
}

const { resumoDaConta } = await import('./claude-accounts.js');
const { bolinha } = await import('./claude-code.mjs');
const { linhaDeGasto, opcoesDaPergunta } = await import('./pipeline-conversation.mjs');
const { perguntaCurta, tokensDaTarefa } = await import('./task-shape.mjs');
const { marcosDaConversa } = await import('./chat-tasks.mjs');
const { comNotas, tx, txDado, txPergunta } = await import('./language.mjs');
const { dinheiro, listaEmTexto, paraEditar, rotuloDasRotinas, rotuloDoDiff, tamanho } = await import('./numbers.mjs');
const { mil, usd } = await import('./context.mjs');
const { milhares, montarTrace, tempoCurto, tokensDaChamada } = await import('./trace.mjs');
const { duracao } = await import('./steps.mjs');
const { fraseViva } = await import('./work-block.mjs');
const { dolar } = await import('./models-ui.js');
const { MANTER, DESFAZER, PERGUNTA_DESFAZER, PERGUNTA_DO_REPO } = await import('../../ops/pipeline/pipeline.mjs');
const { PERGUNTA_CRIAR, PERGUNTA_JA_EXISTE, opcaoDeCriar } = await import('../../ops/pipeline/new-repo.mjs');

test('numbers, money and size in English format on every screen', () => {
  assert.deepEqual([420, 8900, 36_400].map(tempoCurto), ['420 ms', '8.9s', '36s']);
  assert.deepEqual([940, 12_440, 158_100, 1_234_567].map(milhares), ['940', '12.4k', '158k', '1.2M']);
  assert.deepEqual([dinheiro(0.25), dinheiro(1234.5), usd(0.0042), dolar(0.0042)], ['US$ 0.25', 'US$ 1,234.50', 'US$ 0.0042', 'US$ 0.004']);
  assert.deepEqual([tamanho(1_572_864), duracao(1500), paraEditar(2.5), mil(1500), mil(42_000)], ['1.5 MB', '1.5 s', '2.5', '1.5k', '42k']);
  assert.equal(listaEmTexto(['Ana', 'Bia', 'Caio']), 'Ana, Bia, and Caio');
  assert.deepEqual(tokensDaTarefa({ entrada: 1_300_000, cacheLido: 40_000, cacheEscrito: 0, saida: 0 }), { novos: '1.3M', relidos: '40k' });
  assert.match(linhaDeGasto({ ms: 60_000, entrada: 1_300_000, cacheLido: 0, cacheEscrito: 0, saida: 0 }, { tecnico: true }), / · 1\.3M tokens/);
  assert.equal(tokensDaChamada({ entrada: 40, cacheLido: 15_000, cacheEscrito: 200, saida: 12 }), '15.2k input (15k from cache), 12 output');
});

test('screen reader labels come out in the singular in English when the number is 1', () => {
  assert.deepEqual([[0, 0], [1, 1], [2, 2]].map(([a, r]) => rotuloDoDiff(a, r)), ['0 lines added and 0 removed', '1 line added and 1 removed', '2 lines added and 2 removed']);
  assert.deepEqual([[0, 0], [1, 1], [2, 0]].map(([a, f]) => rotuloDasRotinas(a, f)), ['Ran on 0 days, failed on 0', 'Ran on 1 day, failed on 1', 'Ran on 2 days, failed on 0']);
});

test('proposal queue and conversation list dates in English order', async () => {
  const { horaCurta } = await import('./team-list.mjs');
  assert.equal(horaCurta(new Date(2026, 11, 6, 9, 0), new Date(2026, 11, 25, 12, 0)), '12/06');
  const { dataCurta, quando } = await import('../../ops/common/model-queue.mjs');
  assert.equal(dataCurta('2026-12-25'), '12/25/2026');
  assert.match(quando('2026-12-25T15:00:00Z'), /^12\/25\/26, \d{1,2}:00\s[AP]M$/);
});

test('unknown tool: "Working", without its name, while running and in Trace', () => {
  for (const detalhe of ['mcp__lojinha__empacotar_pedido · order 12', 'CarimbarNota']) {
    assert.deepEqual(fraseViva([{ rotulo: 'Trabalhando', detalhe }]), { frase: 'Working…', detalhe: '' });
    const [l] = montarTrace({ passos: [{ rotulo: 'Trabalhando', detalhe, ms: 900, ok: true, ini: 0 }] }).linhas;
    assert.deepEqual([txDado(l.rotulo), l.detalhe], ['Working', '']);
  }
});

test('Claude accounts: logged account says "signed in"', () => {
  assert.equal(resumoDaConta({ nome: 'pessoal', estado: 'logado' }).estado, 'signed in');
  assert.equal(bolinha({ estado: 'logado' }).rotulo, 'signed in');
});

test('dashboard question comes in English, option value stays as written', () => {
  assert.equal(txPergunta(PERGUNTA_DO_REPO), 'Which repo is this request for?');
  for (const p of [PERGUNTA_DESFAZER, PERGUNTA_CRIAR('ana/loja'), PERGUNTA_JA_EXISTE('ana/loja')]) assert.notEqual(txPergunta(p), p);
  const [criar, repo] = opcoesDaPergunta({ options: [{ label: opcaoDeCriar('ana/loja'), description: 'Ou escreva outro nome.' }, { label: 'ana/site' }] });
  assert.deepEqual([criar.valor, criar.rotulo, criar.descricao], ['Criar o repo privado ana/loja', 'Create the private repo ana/loja', 'Or type another name.']);
  assert.deepEqual([repo.valor, repo.rotulo], ['ana/site', 'ana/site']);
  const curta = perguntaCurta({ tipo: 'responder', pergunta: { perguntas: [{ question: PERGUNTA_DESFAZER, options: [{ label: MANTER }, { label: DESFAZER }] }] } });
  assert.deepEqual(curta.opcoes.map((o) => [o.valor, o.rotulo]), [[MANTER, 'Keep what I did'], [DESFAZER, 'Undo it']]);
  assert.match(curta.pergunta, /^The reviewer wants to undo/);
});

test('memory proposal item labels come in English', () => {
  assert.deepEqual(['Onde fica', 'Fonte', 'Situação', 'Substitui', 'Prazo', 'De'].map((r) => tx(r)), ['Where it goes', 'Source', 'Status', 'Replaces', 'Deadline', 'From']);
});

test('queue card and notice print the item label through tx()', async () => {
  // Both cards are page scripts without exports, so the call sites are checked in their source.
  const fila = await readFile(new URL('./queue.js', import.meta.url), 'utf8');
  const avisos = await readFile(new URL('./notifications.js', import.meta.url), 'utf8');
  assert.match(fila, /el\('b', tx\(rotulo\) \+ ': '\)/);
  assert.match(avisos, /el\('b', tx\(i\.rotulo\) \+ ': '\)/);
});

test('agent-written question stays as written, even resembling dashboard step', () => {
  for (const p of ['Abrir a loja', 'Lendo o arquivo', 'Onde fica o botão?']) assert.equal(txPergunta(p), p);
});

test('answer becoming milestone in conversation also comes in English', () => {
  const [m] = marcosDaConversa([{ id: 'd', tipo: 'duvida', fechado: '2026-12-23T10:00:00Z', respostas: { [PERGUNTA_DO_REPO]: opcaoDeCriar('ana/loja') } }]);
  assert.match(m.texto, /"Create the private repo ana\/loja"/);
});

test('note dashboard appends to answer comes in English; rest of speech not', () => {
  assert.equal(comNotas('Li o arquivo.\n\n_Parado a pedido._'), 'Li o arquivo.\n\n_Stopped at your request._');
  assert.match(comNotas('_Parado a pedido. O que já estava feito ficou salvo num commit na branch `x/y`; a próxima mensagem continua dali e junta tudo._'), /saved in a commit on branch `x\/y`/);
  assert.equal(comNotas('Parado a pedido do cliente.'), 'Parado a pedido do cliente.');
});

test('whole request: dashboard marks in English; person-written, quoted, not', async () => {
  const { comMarcas } = await import('./language.mjs');
  const { MARCA_DA_FALA, MARCA_DO_TITULO } = await import('../server/chat-tasks-api.mjs');
  for (const m of [MARCA_DO_TITULO(true), MARCA_DO_TITULO(false), MARCA_DA_FALA(true), MARCA_DA_FALA(false)]) assert.doesNotMatch(comMarcas(m), /título|mensagem|pedido/, m);
  const texto = `Remove item\n\n${MARCA_DO_TITULO(true)}\nIn the cart\n\n${MARCA_DA_FALA(false)}\n> remove it\n> ${MARCA_DA_FALA(false)}`;
  assert.equal(comMarcas(texto), `Remove item\n\n[The title above and this summary come from the chat, in its own words. If they don't match the message below, the message counts.]\nIn the cart\n\n[The owner's message, as they wrote it:]\n> remove it\n> ${MARCA_DA_FALA(false)}`);
});
