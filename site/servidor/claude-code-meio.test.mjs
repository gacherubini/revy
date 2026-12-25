// Owner message with Claude Code turn live (common chat, any agent): enters on next pause between steps, without
// stopping work; "Run now"/Esc cuts step. Tests use claude-falso (never real Claude) and invented-id
// agent: rule holds for any agent, including later created.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { criarClaudeCode, CUTUCADA, OUVIU_NO_MEIO, PAROU_PARA_OUVIR, RESPONDA_O_MEIO } from './claude-code.mjs';
import { CONTINUE_O_TRABALHO } from './meio-do-turno.mjs';
import { rodar as rodarReal } from '../../ops/claude-code/execucao.mjs';
import { lerPassos } from '../../ops/agente/passos.mjs';
import { arquivoPessoas } from '../../ops/comum/caminhos.mjs';
import { filaEmMemoria } from '../../ops/empresa/fila.mjs';
import { usarFila } from '../../ops/empresa/brain.mjs';
import { criarServidor } from './server.mjs';
import { criarAgente } from './agente.mjs';

const CONVERSA = '5b2e9a71-3c4d-4e8f-9a1b-2c3d4e5f6a7b';
const AGENTE = 'zq-ouvinte-7';
const FALSO = fileURLToPath(new URL('../../ops/claude-code/teste/claude-falso.mjs', import.meta.url));
const logado = async () => ({ estado: 'logado', dica: '' });
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

function raizComAgente(t) {
  const raiz = mkdtempSync(join(tmpdir(), 'cc-meio-'));
  t.after(() => rmSync(raiz, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  mkdirSync(join(raiz, 'config'), { recursive: true });
  writeFileSync(arquivoPessoas(raiz), JSON.stringify({ ana: { dono: true } }));
  writeFileSync(join(raiz, 'config', 'agentes.json'), JSON.stringify({ agentes: { [AGENTE]: { nome: 'Ouvinte', personagem: 'ideias', faz: 'Testa a fila.', instrucoes: '', modelo: 'claude-code', contas: [] } } }));
  mkdirSync(join(raiz, 'privado', 'ana', 'agentes', AGENTE), { recursive: true });
  writeFileSync(join(raiz, 'privado', 'ana', 'agentes', AGENTE, 'AGENTE.md'), '# Ouvinte\n');
  return raiz;
}
function cicloFalso({ cwd, fechar } = {}) {
  const estados = new Map();
  return {
    estadoDe: (c) => estados.get(c) ?? null,
    preparar: async ({ conversa }) => { const antes = estados.get(conversa); estados.set(conversa, { nome: null, repoTravado: false, iniciada: antes?.iniciada ?? false }); return { cwd, branch: 'claude/5b2e9a71', ub: false, primeira: !(antes?.iniciada) }; },
    iniciou: (c) => { estados.get(c).iniciada = true; },
    parou: (c) => { estados.get(c).parado = true; },
    consumirParado: () => false,
    guardar: async () => ({ guardou: false }),
    fechar: fechar ?? (async () => ({ mudou: false })),
    limparParadas: async () => [],
    navegador: () => 'nenhum',
  };
}
// Claude Code with fake binary on script: each line it writes and each `user`/control it awaits from stdin.
// Turn ending right after reading mid message (answer only, no tool after) gets continuation
// (CONTINUE_O_TRABALHO, another process same session): without `extra.depois`, it answers only NADA_A_FAZER.
function ccComRoteiro(t, roteiro, extra = {}) {
  const raiz = raizComAgente(t), registro = join(raiz, 'registro.jsonl');
  let n = 0;
  const cc = criarClaudeCode({ raiz, estadoPassos: () => raiz, login: logado, ciclo: cicloFalso({ cwd: raiz, ...extra.ciclo }), segredos: () => [], binario: process.execPath, binArgs: [FALSO], env: {},
    rodar: (o) => { n++; return rodarReal({ ...o, temSystemdRun: false, env: { ...o.env, FALSO_CLAUDE: JSON.stringify({ roteiro: n === 1 ? roteiro : (extra.depois?.[n - 2] ?? NADA), registro }) } }); } });
  // Test failing midway does not leave fake waiting stdin forever.
  t.after(() => cc.cancelar({ conversa: CONVERSA, pessoa: 'ana' }));
  // First process record: the turn. Following ones are continuations (CONTINUE_O_TRABALHO).
  const lerRegistro = () => JSON.parse(readFileSync(registro, 'utf8').trim().split('\n')[0]);
  const registros = () => readFileSync(registro, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  return { raiz, cc, lerRegistro, registros, processos: () => n };
}
const S = 'sess-falsa';
const NADA = [{ esperarStdin: 'user' }, { escrever: JSON.stringify({ type: 'assistant', message: { id: 'm-nada', content: [{ type: 'text', text: '(nada a fazer).' }] }, session_id: S }) }, { escrever: JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: '(nada a fazer).', session_id: S, num_turns: 1, queued_turn_count: 0, usage: { input_tokens: 1, output_tokens: 1 } }) }];
const L = {
  pensouEFoi: (pensou, id) => JSON.stringify({ type: 'assistant', message: { id: `m-${id}`, content: [{ type: 'thinking', thinking: pensou }, { type: 'tool_use', id, name: 'Read', input: { file_path: 'a.txt' } }] }, session_id: S }),
  ferramenta: (id = 't1') => JSON.stringify({ type: 'assistant', message: { id: `m-${id}`, content: [{ type: 'tool_use', id, name: 'Read', input: { file_path: 'a.txt' } }] }, session_id: S }),
  saida: (id = 't1') => JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] }, session_id: S }),
  fala: (texto, id = 'm-fala') => JSON.stringify({ type: 'assistant', message: { id, content: [{ type: 'text', text: texto }] }, session_id: S }),
  // Text arriving in pieces (--include-partial-messages): dashboard sees it as `parcial` before whole block.
  delta: (texto) => JSON.stringify({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: texto } }, session_id: S }),
  fim: (texto, extra = {}) => JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: texto, session_id: S, num_turns: 1, queued_turn_count: 0, usage: { input_tokens: 1, output_tokens: 1 }, ...extra }),
  cortado: () => JSON.stringify({ type: 'result', subtype: 'error_during_execution', is_error: true, session_id: S, num_turns: 1, usage: { input_tokens: 1, output_tokens: 1 } }),
};
const users = (reg) => reg.linhas.map((l) => JSON.parse(l)).filter((o) => o.type === 'user').map((o) => o.message.content);
// Mid message as it goes to Claude: owner text and order to answer now, without stopping work.
const doMeio = (texto) => `${texto}\n\n${OUVIU_NO_MEIO}`;
// Turn opened and dashboard already has process control (first tool is in steps).
async function noPasso(raiz) {
  for (let i = 0; i < 200; i++) { if (lerPassos(raiz, CONVERSA, 0).eventos.some((e) => e.tipo === 'passo' && e.fase === 'inicio')) return; await esperar(20); }
  throw new Error('o passo não começou');
}
async function rodando(cc) {
  for (let i = 0; i < 200; i++) { if (cc.andamento('ana').length) return; await esperar(10); }
  throw new Error('o turno não começou');
}

test('middle: two messages in row enter at next pause, without stopping turn, and return read in order', async (t) => {
  const { raiz, cc, lerRegistro } = ccComRoteiro(t, [
    { esperarStdin: 'user' }, { escrever: L.ferramenta() }, { esperarStdin: 'user' }, { esperarStdin: 'user' }, { escrever: L.saida() },
    { escrever: L.fala('Li as duas.') }, { escrever: L.fim('Li as duas.', { num_turns: 2 }) },
  ]);
  const turno = cc.enviar({ texto: 'arruma o README', conversa: CONVERSA, pessoa: 'ana', agente: AGENTE, ouvirNoMeio: true });
  await noPasso(raiz);
  const a = cc.mensagemNoMeio({ conversa: CONVERSA, pessoa: 'ana', texto: 'e o CHANGELOG' });
  const b = cc.mensagemNoMeio({ conversa: CONVERSA, pessoa: 'ana', texto: 'sem emoji' });
  assert.equal(a.entregue, true); assert.equal(b.entregue, true); assert.notEqual(a.id, b.id);
  const r = await turno;
  assert.equal(r.mensagem, 'Li as duas.');
  assert.deepEqual(r.noMeio.map((m) => [m.id, m.texto]), [[a.id, 'e o CHANGELOG'], [b.id, 'sem emoji']]);
  assert.equal(r.naoLidas, undefined);
  const reg = lerRegistro();
  assert.deepEqual(users(reg).slice(1), [doMeio('e o CHANGELOG'), doMeio('sem emoji')], 'as duas foram ao stdin, como `user`, na ordem, com o recado de responder');
  assert.ok(!reg.linhas.some((l) => /interrupt/.test(l)), 'nada foi cortado');
  for (const f of ['--input-format', '--replay-user-messages', '--restricted']) assert.ok(reg.args.includes(f), f);
  assert.equal(reg.args[reg.args.indexOf('--permission-mode') + 1], 'dontAsk', 'as permissões do chat não mudam');
  assert.deepEqual(lerPassos(raiz, CONVERSA, 0).eventos.filter((e) => e.tipo === 'lida').map((e) => e.id), [a.id, b.id], 'a tela sabe quando cada uma foi lida');
  assert.deepEqual(cc.mensagemNoMeio({ conversa: CONVERSA, pessoa: 'ana', texto: 'depois' }), { entregue: false }, 'sem turno, a tela manda como o próximo');
});

test('middle: answer to message and following work stay after it (parts), without stopping turn', async (t) => {
  const { raiz, cc } = ccComRoteiro(t, [
    { esperarStdin: 'user' }, { escrever: L.ferramenta('t1') }, { esperarStdin: 'user' }, { escrever: L.saida('t1') },
    { escrever: L.fala('Estou no README, falta o CHANGELOG.', 'm-2') }, { escrever: L.ferramenta('t2') }, { escrever: L.saida('t2') },
    { escrever: L.fala('Pronto.', 'm-3') }, { escrever: L.fim('Pronto.') },
  ]);
  const turno = cc.enviar({ texto: 'arruma o README', conversa: CONVERSA, pessoa: 'ana', agente: AGENTE, ouvirNoMeio: true });
  await noPasso(raiz);
  const m = cc.mensagemNoMeio({ conversa: CONVERSA, pessoa: 'ana', texto: 'oq ta fazendo?' });
  const r = await turno;
  assert.equal(r.mensagem, 'Pronto.');
  assert.deepEqual(r.partes, [{ fala: '' }, { meio: m.id }, { fala: 'Estou no README, falta o CHANGELOG.' }, { fala: 'Pronto.' }]);
});

test('middle: what was written before reading (turn closing) stays in earlier block, final answer does not repeat', async (t) => {
  const { raiz, cc } = ccComRoteiro(t, [
    { esperarStdin: 'user' }, { escrever: L.delta('O') }, { escrever: L.fala('Oi.', 'm-1') }, { esperarStdin: 'user' }, { escrever: L.fim('Oi.') },
    { escrever: L.fala('Banana.', 'm-2') }, { escrever: L.fim('Banana.') },
  ]);
  const turno = cc.enviar({ texto: 'diz oi', conversa: CONVERSA, pessoa: 'ana', agente: AGENTE, ouvirNoMeio: true });
  for (let i = 0; i < 200 && !lerPassos(raiz, CONVERSA, 0).eventos.some((e) => e.tipo === 'parcial'); i++) await esperar(10);
  const m = cc.mensagemNoMeio({ conversa: CONVERSA, pessoa: 'ana', texto: 'e banana' });
  const r = await turno;
  assert.equal(r.mensagem, 'Banana.');
  assert.deepEqual(r.partes, [{ fala: 'Oi.' }, { meio: m.id }, { fala: 'Banana.' }]);
  assert.equal(lerPassos(raiz, CONVERSA, 0).eventos.find((e) => e.tipo === 'lida').texto, 'Oi.', 'a tela recebe a fala inteira com a leitura, e não só o pedaço que viu ao vivo');
});

test('middle unanswered (production, 21 Dec): read, went to next tool silent; short turn in same session answers', async (t) => {
  const raiz = raizComAgente(t), registro = join(raiz, 'registro.jsonl');
  // 1st process: five reads with a line each; message read on 6th and it goes straight to 7th, without text (production steps file).
  const principal = [{ esperarStdin: 'user' }];
  for (let i = 1; i <= 5; i++) principal.push({ escrever: L.ferramenta(`t${i}`) }, { escrever: L.saida(`t${i}`) }, { escrever: L.fala(`Arquivo ${i}.`, `m-${i}`) });
  principal.push({ escrever: L.ferramenta('t6') }, { esperarStdin: 'user' }, { escrever: L.saida('t6') });
  principal.push({ escrever: L.ferramenta('t7') }, { escrever: L.saida('t7') }, { escrever: L.fala('Resumo dos 7.', 'm-fim') }, { escrever: L.fim('Resumo dos 7.') });
  // 2nd process (--resume, stdin with request): short answer.
  const curto = [L.fala('Li 6 de 7; falta o SKILLS.md.', 'm-r'), L.fim('Li 6 de 7; falta o SKILLS.md.')];
  let n = 0;
  const cc = criarClaudeCode({ raiz, estadoPassos: () => raiz, login: logado, ciclo: cicloFalso({ cwd: raiz }), segredos: () => [], binario: process.execPath, binArgs: [FALSO], env: {},
    rodar: (o) => { n++; return rodarReal({ ...o, temSystemdRun: false, env: { ...o.env, FALSO_CLAUDE: JSON.stringify(n === 1 ? { roteiro: principal, registro } : { linhas: curto, registro }) } }); } });
  t.after(() => cc.cancelar({ conversa: CONVERSA, pessoa: 'ana' }));
  const turno = cc.enviar({ texto: 'leia os 7', conversa: CONVERSA, pessoa: 'ana', agente: AGENTE, ouvirNoMeio: true });
  for (let i = 0; i < 300 && lerPassos(raiz, CONVERSA, 0).eventos.filter((e) => e.tipo === 'passo' && e.fase === 'inicio').length < 6; i++) await esperar(10);
  const m = cc.mensagemNoMeio({ conversa: CONVERSA, pessoa: 'ana', texto: 'quantos já leu?' });
  const r = await turno;
  assert.equal(n, 2, 'rodou o turno curto');
  assert.equal(r.mensagem, 'Resumo dos 7.');
  assert.deepEqual(r.respostaAoMeio, { texto: 'Li 6 de 7; falta o SKILLS.md.', ids: [m.id] });
  assert.equal(r.partes.at(-1).fala, 'Resumo dos 7.');
  const [, segundo] = readFileSync(registro, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.ok(segundo.args.includes('--resume'), 'na mesma sessão');
  assert.ok(segundo.entrada.includes(RESPONDA_O_MEIO(['quantos já leu?'])), 'o pedido cita a mensagem');
  assert.ok(!lerPassos(raiz, CONVERSA, 0).eventos.some((e) => e.tipo === 'parcial' && /Li 6 de 7/.test(e.texto ?? '')), 'o texto do turno curto não passa pela tela ao vivo');
});

test('middle silent: when going to next tool unanswered, reminder goes by stdin; answers one step later and end short turn does not run', async (t) => {
  const raiz = raizComAgente(t), registro = join(raiz, 'registro.jsonl');
  // Read message with 2nd read result and went to 3rd silently; dashboard sends reminder; with 3rd result it reads and
  // answers before 4th.
  const roteiro = [{ esperarStdin: 'user' }, { escrever: L.ferramenta('t1') }, { escrever: L.saida('t1') }, { escrever: L.fala('Arquivo 1.', 'm-1') },
    { escrever: L.ferramenta('t2') }, { esperarStdin: 'user' }, { escrever: L.saida('t2') },
    { escrever: L.ferramenta('t3') }, { esperarStdin: 'user' }, { escrever: L.saida('t3') },
    { escrever: L.fala('Li 2 de 4; estou no 3º.', 'm-r') }, { escrever: L.ferramenta('t4') }, { escrever: L.saida('t4') },
    { escrever: L.fala('Resumo dos 4.', 'm-fim') }, { escrever: L.fim('Resumo dos 4.') }];
  let n = 0;
  const cc = criarClaudeCode({ raiz, estadoPassos: () => raiz, login: logado, ciclo: cicloFalso({ cwd: raiz }), segredos: () => [], binario: process.execPath, binArgs: [FALSO], env: {},
    rodar: (o) => { n++; return rodarReal({ ...o, temSystemdRun: false, env: { ...o.env, FALSO_CLAUDE: JSON.stringify({ roteiro, registro }) } }); } });
  t.after(() => cc.cancelar({ conversa: CONVERSA, pessoa: 'ana' }));
  const turno = cc.enviar({ texto: 'leia os 4', conversa: CONVERSA, pessoa: 'ana', agente: AGENTE, ouvirNoMeio: true });
  for (let i = 0; i < 300 && lerPassos(raiz, CONVERSA, 0).eventos.filter((e) => e.tipo === 'passo' && e.fase === 'inicio').length < 2; i++) await esperar(10);
  const m = cc.mensagemNoMeio({ conversa: CONVERSA, pessoa: 'ana', texto: 'quantos já leu?' });
  const r = await turno;
  assert.equal(n, 1, 'sem turno curto no fim');
  assert.equal(r.respostaAoMeio, undefined);
  assert.deepEqual(users(JSON.parse(readFileSync(registro, 'utf8').trim().split('\n')[0])).slice(1), [doMeio('quantos já leu?'), CUTUCADA(['quantos já leu?'])], 'um lembrete só, depois da mensagem');
  assert.deepEqual(r.noMeio.map((x) => x.id), [m.id], 'o lembrete não é mensagem do dono');
  assert.deepEqual(r.partes, [{ fala: '' }, { meio: m.id }, { fala: 'Li 2 de 4; estou no 3º.' }, { fala: 'Resumo dos 4.' }], 'a resposta fica logo depois da mensagem');
  assert.ok(!lerPassos(raiz, CONVERSA, 0).eventos.some((e) => e.tipo === 'lida' && e.id !== m.id), 'a tela não vê o lembrete como lida');
});

test('middle answered in thinking (Opus on real brain): short thought becomes answer, before tool, without reminder', async (t) => {
  const raiz = raizComAgente(t), registro = join(raiz, 'registro.jsonl');
  const roteiro = [{ esperarStdin: 'user' }, { escrever: L.ferramenta('t1') }, { esperarStdin: 'user' }, { escrever: L.saida('t1') },
    { escrever: L.pensouEFoi('Já li 1 de 3 (IDENTITY); sigo com o SOUL.', 't2') }, { escrever: L.saida('t2') },
    { escrever: L.pensouEFoi(`${'raciocínio longo '.repeat(60)}`, 't3') }, { escrever: L.saida('t3') },
    { escrever: L.fala('Resumo.', 'm-fim') }, { escrever: L.fim('Resumo.') }];
  let n = 0;
  const cc = criarClaudeCode({ raiz, estadoPassos: () => raiz, login: logado, ciclo: cicloFalso({ cwd: raiz }), segredos: () => [], binario: process.execPath, binArgs: [FALSO], env: {},
    rodar: (o) => { n++; return rodarReal({ ...o, temSystemdRun: false, env: { ...o.env, FALSO_CLAUDE: JSON.stringify({ roteiro, registro }) } }); } });
  t.after(() => cc.cancelar({ conversa: CONVERSA, pessoa: 'ana' }));
  const turno = cc.enviar({ texto: 'leia os 3', conversa: CONVERSA, pessoa: 'ana', agente: AGENTE, ouvirNoMeio: true });
  await noPasso(raiz);
  const m = cc.mensagemNoMeio({ conversa: CONVERSA, pessoa: 'ana', texto: 'quantos?' });
  const r = await turno;
  assert.equal(n, 1); assert.equal(r.respostaAoMeio, undefined);
  assert.deepEqual(users(JSON.parse(readFileSync(registro, 'utf8').trim().split('\n')[0])).slice(1), [doMeio('quantos?')], 'sem lembrete');
  assert.deepEqual(r.partes, [{ fala: '' }, { meio: m.id }, { fala: 'Já li 1 de 3 (IDENTITY); sigo com o SOUL.' }, { fala: 'Resumo.' }]);
  const ev = lerPassos(raiz, CONVERSA, 0).eventos.filter((e) => e.tipo === 'texto' || (e.tipo === 'passo' && e.fase === 'inicio') || e.tipo === 'lida').map((e) => e.tipo === 'texto' ? `texto:${e.texto.slice(0, 12)}` : e.tipo);
  assert.deepEqual(ev, ['passo', 'lida', 'texto:Já li 1 de 3', 'passo', 'passo'], 'a tela recebe a resposta antes da ferramenta; o pensamento longo não vira fala');
});

test('middle silent even with reminder: end short turn answers', async (t) => {
  const raiz = raizComAgente(t), registro = join(raiz, 'registro.jsonl');
  const roteiro = [{ esperarStdin: 'user' }, { escrever: L.ferramenta('t1') }, { esperarStdin: 'user' }, { escrever: L.saida('t1') },
    { escrever: L.ferramenta('t2') }, { esperarStdin: 'user' }, { escrever: L.saida('t2') }, { escrever: L.ferramenta('t3') }, { escrever: L.saida('t3') },
    { escrever: L.fala('Resumo.', 'm-fim') }, { escrever: L.fim('Resumo.') }];
  const curto = [L.fala('Li 1 de 3.', 'm-r'), L.fim('Li 1 de 3.')];
  let n = 0;
  const cc = criarClaudeCode({ raiz, estadoPassos: () => raiz, login: logado, ciclo: cicloFalso({ cwd: raiz }), segredos: () => [], binario: process.execPath, binArgs: [FALSO], env: {},
    rodar: (o) => { n++; return rodarReal({ ...o, temSystemdRun: false, env: { ...o.env, FALSO_CLAUDE: JSON.stringify(n === 1 ? { roteiro, registro } : { linhas: curto }) } }); } });
  t.after(() => cc.cancelar({ conversa: CONVERSA, pessoa: 'ana' }));
  const turno = cc.enviar({ texto: 'leia os 3', conversa: CONVERSA, pessoa: 'ana', agente: AGENTE, ouvirNoMeio: true });
  await noPasso(raiz);
  const m = cc.mensagemNoMeio({ conversa: CONVERSA, pessoa: 'ana', texto: 'quantos?' });
  const r = await turno;
  assert.deepEqual(users(JSON.parse(readFileSync(registro, 'utf8').trim().split('\n')[0])).slice(1), [doMeio('quantos?'), CUTUCADA(['quantos?'])], 'um lembrete só, mesmo calada de novo');
  assert.equal(n, 2);
  assert.deepEqual(r.respostaAoMeio, { texto: 'Li 1 de 3.', ids: [m.id] });
});

test('middle answered: text right after read, or read closing turn, runs no short turn', async (t) => {
  for (const [depois, processos] of [
    [[{ escrever: L.fala('Li 1.', 'm-r') }, { escrever: L.ferramenta('t2') }, { escrever: L.saida('t2') }, { escrever: L.fala('Fim.', 'm-f') }, { escrever: L.fim('Fim.') }], 1],
    // Read closing turn: continuation asks if work is left, and "(nothing to do)" vanishes.
    [[{ escrever: L.fala('Fim, li 1.', 'm-f') }, { escrever: L.fim('Fim, li 1.') }], 2],
  ]) {
    let n = 0;
    const raiz = raizComAgente(t);
    const cc = criarClaudeCode({ raiz, estadoPassos: () => raiz, login: logado, ciclo: cicloFalso({ cwd: raiz }), segredos: () => [], binario: process.execPath, binArgs: [FALSO], env: {},
      rodar: (o) => { n++; return rodarReal({ ...o, temSystemdRun: false, env: { ...o.env, FALSO_CLAUDE: JSON.stringify({ roteiro: n === 1 ? [{ esperarStdin: 'user' }, { escrever: L.ferramenta('t1') }, { esperarStdin: 'user' }, { escrever: L.saida('t1') }, ...depois] : NADA }) } }); } });
    t.after(() => cc.cancelar({ conversa: CONVERSA, pessoa: 'ana' }));
    const turno = cc.enviar({ texto: 'leia', conversa: CONVERSA, pessoa: 'ana', agente: AGENTE, ouvirNoMeio: true });
    await noPasso(raiz);
    cc.mensagemNoMeio({ conversa: CONVERSA, pessoa: 'ana', texto: 'quantos?' });
    const r = await turno;
    assert.equal(n, processos); assert.equal(r.respostaAoMeio, undefined);
    assert.equal(r.mensagem, processos === 1 ? 'Fim.' : 'Fim, li 1.', 'o "(nada a fazer)" da continuação não aparece');
  }
});

test('middle with attachment: same format as normal send (note with path before text)', async (t) => {
  const { raiz, cc, lerRegistro } = ccComRoteiro(t, [{ esperarStdin: 'user' }, { escrever: L.ferramenta() }, { esperarStdin: 'user' }, { escrever: L.saida() }, { escrever: L.fala('Vi.') }, { escrever: L.fim('Vi.') }]);
  mkdirSync(join(raiz, 'privado', 'ana', 'arquivos'), { recursive: true });
  writeFileSync(join(raiz, 'privado', 'ana', 'arquivos', 'recebido-2026-12-20-print.png'), 'png');
  const turno = cc.enviar({ texto: 'olha', conversa: CONVERSA, pessoa: 'ana', agente: AGENTE, ouvirNoMeio: true });
  await noPasso(raiz);
  assert.equal(cc.mensagemNoMeio({ conversa: CONVERSA, pessoa: 'ana', texto: '', anexos: ['recebido-2026-12-20-print.png'] }).entregue, true);
  await assert.rejects(async () => cc.mensagemNoMeio({ conversa: CONVERSA, pessoa: 'ana', texto: 'x', anexos: ['../fora.png'] }), (e) => e.status === 400);
  const r = await turno;
  assert.deepEqual(r.noMeio.map((m) => [m.texto, m.anexos]), [['Veja o anexo.', ['recebido-2026-12-20-print.png']]]);
  const pedido = users(lerRegistro())[1];
  assert.match(pedido, /^\[Painel: o dono anexou um arquivo a esta mensagem\. Abra com Read antes de responder:\n- .*recebido-2026-12-20-print\.png\]\n\nVeja o anexo\.\n\n\[Painel: o dono mandou a mensagem acima enquanto você trabalhava\./);
});

test('Esc with text: cuts step and message opens next turn; answer is new turn\'s', async (t) => {
  const { raiz, cc, lerRegistro } = ccComRoteiro(t, [
    { esperarStdin: 'user' }, { escrever: L.ferramenta() }, { esperarStdin: 'control_request/interrupt' }, { escrever: L.cortado() },
    { esperarStdin: 'user' }, { escrever: L.fala('Parei e li.') }, { escrever: L.fim('Parei e li.') },
  ]);
  const turno = cc.enviar({ texto: 'roda os testes', conversa: CONVERSA, pessoa: 'ana', agente: AGENTE, ouvirNoMeio: true });
  await noPasso(raiz);
  const m = cc.mensagemNoMeio({ conversa: CONVERSA, pessoa: 'ana', texto: 'para, roda só o lint', agora: true });
  assert.equal(m.entregue, true);
  const r = await turno;
  assert.equal(r.mensagem, 'Parei e li.');
  assert.deepEqual(r.noMeio.map((x) => x.texto), ['para, roda só o lint']);
  const tipos = lerRegistro().linhas.map((l) => JSON.parse(l)).map((o) => o.type === 'control_request' ? o.request.subtype : o.type);
  assert.deepEqual(tipos, ['user', 'interrupt', 'user'], 'o interrupt vai antes da mensagem');
});

test('Run now without text: cuts step to read waiting ones, with dashboard note', async (t) => {
  const { raiz, cc, lerRegistro } = ccComRoteiro(t, [
    // Fake discards what is not expected: mid message (arriving before interrupt) is read before it here.
    { esperarStdin: 'user' }, { escrever: L.ferramenta() }, { esperarStdin: 'user' }, { esperarStdin: 'control_request/interrupt' }, { escrever: L.cortado() },
    { esperarStdin: 'user' }, { escrever: L.fala('Li.') }, { escrever: L.fim('Li.') },
  ]);
  const turno = cc.enviar({ texto: 'faz o deploy', conversa: CONVERSA, pessoa: 'ana', agente: AGENTE, ouvirNoMeio: true });
  await noPasso(raiz);
  assert.deepEqual(cc.naFrente({ conversa: CONVERSA, pessoa: 'ana' }), { entregue: false }, 'nada esperando: não corta');
  const m = cc.mensagemNoMeio({ conversa: CONVERSA, pessoa: 'ana', texto: 'espera, é sexta' });
  assert.deepEqual(cc.naFrente({ conversa: CONVERSA, pessoa: 'ana' }), { entregue: true });
  const r = await turno;
  assert.deepEqual(r.noMeio.map((x) => x.id), [m.id]);
  assert.deepEqual(users(lerRegistro()).slice(1), [doMeio('espera, é sexta'), PAROU_PARA_OUVIR]);
});

test('turn closing when message arrives: opens another turn in same process and both answers stay', async (t) => {
  // 20 Dec 2026 probe: `user` arriving between last talk and `result` does not count in queued_turn_count (0), and claude reads it
  // after stdin closes, in own turn.
  const { raiz, cc } = ccComRoteiro(t, [
    { esperarStdin: 'user' }, { escrever: L.fala('Oi.', 'm-1') }, { esperarStdin: 'user' }, { escrever: L.fim('Oi.') },
    { escrever: L.fala('Banana.', 'm-2') }, { escrever: L.fim('Banana.') },
  ]);
  const turno = cc.enviar({ texto: 'diz oi', conversa: CONVERSA, pessoa: 'ana', agente: AGENTE, ouvirNoMeio: true });
  await rodando(cc);
  const m = cc.mensagemNoMeio({ conversa: CONVERSA, pessoa: 'ana', texto: 'e banana' });
  assert.equal(m.entregue, true);
  const r = await turno;
  assert.equal(r.mensagem, 'Oi.\n\nBanana.');
  assert.deepEqual(r.noMeio.map((x) => x.id), [m.id]);
  assert.ok(lerPassos(raiz, CONVERSA, 0).eventos.some((e) => e.tipo === 'lida' && e.id === m.id));
});

test('process dying on turn opened by middle message: returns unread, answer says left unanswered', async (t) => {
  const { cc } = ccComRoteiro(t, [
    { esperarStdin: 'user' }, { escrever: L.fala('Oi.', 'm-1') }, { escrever: L.fim('Oi.', { queued_turn_count: 1 }) },
    { esperarStdin: 'user' }, { escrever: L.fala('Vou ler o arquivo.', 'm-2') }, { escrever: L.ferramenta() }, { sair: 1 },
  ]);
  let m;
  const turno = cc.enviar({ texto: 'diz oi', conversa: CONVERSA, pessoa: 'ana', agente: AGENTE, ouvirNoMeio: true, aoMeio: (lista) => { m = lista; } });
  await rodando(cc);
  const enviada = cc.mensagemNoMeio({ conversa: CONVERSA, pessoa: 'ana', texto: 'e banana' });
  assert.equal(enviada.entregue, true);
  const r = await turno;
  assert.equal(r.noMeio, undefined, 'não conta como lida numa resposta que não fala dela');
  assert.deepEqual(r.naoLidas.map((x) => [x.id, x.texto]), [[enviada.id, 'e banana']]);
  assert.match(r.mensagem, /^Oi\.\n\n_O Claude parou antes de responder à sua última mensagem/, 'a fala pela metade do turno cortado não entra');
  assert.equal(m.find((x) => x.id === enviada.id).lida, false, 'o turno em curso guardado em disco também a tem como não lida');
});

test('turn already closed (claude left, commit pending): message does not enter and screen sends as next turn', async (t) => {
  let soltar, fechando;
  const noFechar = new Promise((r) => { fechando = r; });
  const { cc } = ccComRoteiro(t, [{ esperarStdin: 'user' }, { escrever: L.fala('Feito.') }, { escrever: L.fim('Feito.') }],
    { ciclo: { fechar: () => { fechando(); return new Promise((r) => { soltar = () => r({ mudou: false }); }); } } });
  const turno = cc.enviar({ texto: 'faz', conversa: CONVERSA, pessoa: 'ana', agente: AGENTE, ouvirNoMeio: true });
  await noFechar;
  assert.deepEqual(cc.mensagemNoMeio({ conversa: CONVERSA, pessoa: 'ana', texto: 'mais uma' }), { entregue: false });
  assert.deepEqual(cc.naFrente({ conversa: CONVERSA, pessoa: 'ana' }), { entregue: false });
  soltar();
  const r = await turno;
  assert.equal(r.noMeio, undefined); assert.equal(r.naoLidas, undefined);
});

test('dead process: message does not enter; entered unread returns in naoLidas on Stop', async (t) => {
  const { raiz, cc } = ccComRoteiro(t, [{ esperarStdin: 'user' }, { escrever: L.ferramenta() }, { esperarStdin: 'control_request/nunca' }]);
  const turno = cc.enviar({ texto: 'demora', conversa: CONVERSA, pessoa: 'ana', agente: AGENTE, ouvirNoMeio: true });
  await noPasso(raiz);
  const m = cc.mensagemNoMeio({ conversa: CONVERSA, pessoa: 'ana', texto: 'não lida' });
  assert.equal(m.entregue, true);
  assert.equal(cc.cancelar({ conversa: CONVERSA, pessoa: 'ana' }), true);
  assert.deepEqual(cc.mensagemNoMeio({ conversa: CONVERSA, pessoa: 'ana', texto: 'tarde' }), { entregue: false }, 'parando: não aceita mais');
  const r = await turno;
  assert.equal(r.parado, true);
  assert.deepEqual(r.naoLidas.map((x) => [x.id, x.texto]), [[m.id, 'não lida']]);
  assert.equal(r.noMeio, undefined);
});

test('process falling without result: turn fails and next message not stuck', async (t) => {
  const raiz = raizComAgente(t);
  const cc = criarClaudeCode({ raiz, estadoPassos: () => raiz, login: logado, ciclo: cicloFalso({ cwd: raiz }), segredos: () => [], binario: process.execPath, binArgs: [FALSO], env: {},
    rodar: (o) => rodarReal({ ...o, temSystemdRun: false, env: { ...o.env, FALSO_CLAUDE: JSON.stringify({ linhas: [L.ferramenta()], codigo: 1, stderr: 'caiu' }) } }) });
  await assert.rejects(cc.enviar({ texto: 'oi', conversa: CONVERSA, pessoa: 'ana', agente: AGENTE, ouvirNoMeio: true }), (e) => e.status === 502);
  assert.deepEqual(cc.mensagemNoMeio({ conversa: CONVERSA, pessoa: 'ana', texto: 'e agora?' }), { entregue: false });
});

test('process still opening: message waits and enters when open; unopened session passes received to new', async (t) => {
  const raiz = raizComAgente(t), recebidas = [];
  let chamada = 0, chegou;
  const cc = criarClaudeCode({ raiz, estadoPassos: () => raiz, login: logado, ciclo: cicloFalso({ cwd: raiz }), segredos: () => [],
    rodar: async (o) => {
      const n = ++chamada;
      if (n === 1) {
        await new Promise((r) => { chegou = r; });
        o.aoControle({ enviar: (t, id) => { recebidas.push([n, t, id]); return true; }, interromper: () => {} });
        return { texto: '', erro: 'No conversation found with session ID x', sessao: o.sessao };
      }
      o.aoControle({ enviar: (t, id) => { recebidas.push([n, t, id]); o.aoLida(id); return true; }, interromper: () => {} });
      return { texto: 'Recomecei.', textos: ['Recomecei.'], erro: null, sessao: o.sessao, uso: null };
    } });
  const ciclo = cc.ciclo; ciclo.preparar({ conversa: CONVERSA }).then(() => ciclo.iniciou(CONVERSA));
  await esperar(10);
  const turno = cc.enviar({ texto: 'continua', conversa: CONVERSA, pessoa: 'ana', agente: AGENTE, ouvirNoMeio: true });
  await rodando(cc);
  const m = cc.mensagemNoMeio({ conversa: CONVERSA, pessoa: 'ana', texto: 'antes de abrir' });
  assert.equal(m.entregue, true, 'aceita: entra quando o processo abrir');
  chegou();
  const r = await turno;
  assert.deepEqual(recebidas, [[1, doMeio('antes de abrir'), m.id], [2, doMeio('antes de abrir'), m.id]]);
  assert.deepEqual(r.noMeio.map((x) => x.id), [m.id]);
});

test('lock: middle message does not take normal send turn, and other person cannot speak in conversation', async (t) => {
  const { raiz, cc, lerRegistro } = ccComRoteiro(t, [{ esperarStdin: 'user' }, { escrever: L.ferramenta() }, { esperarStdin: 'user' }, { escrever: L.saida() }, { escrever: L.fala('Ok.') }, { escrever: L.fim('Ok.') }]);
  const turno = cc.enviar({ texto: 'faz', conversa: CONVERSA, pessoa: 'ana', agente: AGENTE, ouvirNoMeio: true });
  await noPasso(raiz);
  await assert.rejects(cc.enviar({ texto: 'outra', conversa: CONVERSA, pessoa: 'ana', agente: AGENTE, ouvirNoMeio: true }), (e) => e.status === 503, 'o envio normal segue esperando a vez');
  assert.deepEqual(cc.mensagemNoMeio({ conversa: CONVERSA, pessoa: 'bia', texto: 'oi' }), { entregue: false }, 'a conversa é da ana');
  assert.equal(cc.mensagemNoMeio({ conversa: CONVERSA, pessoa: 'ana', texto: 'oi' }).entregue, true);
  await turno;
  assert.equal(cc.andamento('ana').length, 0);
  assert.ok(lerRegistro().args.includes('--input-format'));
});

test('lock: two sends on same conversation during login check: only one launches claude, lock returns free at end', async (t) => {
  const raiz = raizComAgente(t);
  let rodando = 0, maximo = 0, chamadas = 0;
  const login = async () => { await esperar(150); return { estado: 'logado', dica: '' }; };
  const cc = criarClaudeCode({ raiz, estadoPassos: () => raiz, login, ciclo: cicloFalso({ cwd: raiz }), segredos: () => [], binario: process.execPath, binArgs: [FALSO], env: {},
    rodar: async (o) => { chamadas++; rodando++; maximo = Math.max(maximo, rodando); try { return await rodarReal({ ...o, temSystemdRun: false, env: { ...o.env, FALSO_CLAUDE: JSON.stringify({ roteiro: [{ esperarStdin: 'user' }, { dormir: 100 }, { escrever: L.fala('ok') }, { escrever: L.fim('ok') }] }) } }); } finally { rodando--; } } });
  const [a, b] = await Promise.allSettled([
    cc.enviar({ texto: 'um', conversa: CONVERSA, pessoa: 'ana', agente: AGENTE, ouvirNoMeio: true }),
    cc.enviar({ texto: 'dois', conversa: CONVERSA, pessoa: 'ana', agente: AGENTE, ouvirNoMeio: true }),
  ]);
  assert.deepEqual([a.status, b.status].sort(), ['fulfilled', 'rejected']);
  assert.equal((a.status === 'rejected' ? a : b).reason.status, 503);
  assert.equal(maximo, 1); assert.equal(chamadas, 1);
  assert.equal(cc.andamento('ana').length, 0);
  assert.equal((await cc.enviar({ texto: 'três', conversa: CONVERSA, pessoa: 'ana', agente: AGENTE, ouvirNoMeio: true })).mensagem, 'ok', 'a trava não ficou presa');
});

test('chat routine (without ouvirNoMeio): runs as before, stdin closed with text, middle message does not enter', async (t) => {
  const raiz = raizComAgente(t), registro = join(raiz, 'registro.jsonl');
  let soltar;
  const cc = criarClaudeCode({ raiz, estadoPassos: () => raiz, login: logado, ciclo: cicloFalso({ cwd: raiz }), segredos: () => [], binario: process.execPath, binArgs: [FALSO], env: {},
    rodar: async (o) => { await new Promise((r) => { soltar = r; }); return rodarReal({ ...o, temSystemdRun: false, env: { ...o.env, FALSO_CLAUDE: JSON.stringify({ registro, linhas: [L.fala('Rotina.'), L.fim('Rotina.')] }) } }); } });
  const turno = cc.enviar({ texto: 'rotina', conversa: CONVERSA, pessoa: 'ana', agente: AGENTE });
  await rodando(cc);
  assert.deepEqual(cc.mensagemNoMeio({ conversa: CONVERSA, pessoa: 'ana', texto: 'oi' }), { entregue: false });
  soltar();
  assert.equal((await turno).mensagem, 'Rotina.');
  const reg = JSON.parse(readFileSync(registro, 'utf8').trim());
  assert.ok(!reg.args.includes('--input-format') && !reg.args.includes('--replay-user-messages'));
  assert.equal(reg.entrada.endsWith('rotina'), true);
});

// ---------- rotas ----------
async function subir(t, claudeCode, gravados) {
  const raiz = await mkdtemp(join(tmpdir(), 'cc-meio-rota-')); t.after(() => rm(raiz, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
  await mkdir(join(raiz, 'config'), { recursive: true }); await mkdir(join(raiz, 'estado'), { recursive: true });
  await writeFile(arquivoPessoas(raiz), JSON.stringify({ ana: { dono: true } })); await writeFile(join(raiz, 'MEMORY.md'), '# F\n'); usarFila(raiz, filaEmMemoria());
  const { definirSenha } = await import('../../ops/pessoas/senha.mjs'); definirSenha(raiz, 'ana', 'senha-de-ana-123');
  const conversas = new Proxy({ donaDe: async () => null, registrar: async (p, e) => { gravados.push(e); return { id: e.id }; } }, { get: (o, k) => o[k] ?? (async () => null) });
  const s = criarServidor({ raiz, senha: 'x', env: {}, conversas, agente: criarAgente({ raiz, perguntar: async () => 'oi', env: {} }), claudeCode, sincronizar: () => ({ status: 'ok' }), pausaSync: 0 });
  await new Promise((r) => s.listen(0, '127.0.0.1', r)); t.after(() => new Promise((r) => s.close(r)));
  const url = `http://127.0.0.1:${s.address().port}`;
  const entrada = await fetch(url + '/entrar', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ usuario: 'ana', senha: 'senha-de-ana-123' }) });
  const auth = { cookie: entrada.headers.get('set-cookie').split(';')[0] };
  const csrf = (await (await fetch(url + '/api/agente', { headers: auth })).json()).csrf;
  return { raiz, post: (r, corpo, comCsrf = true) => fetch(url + r, { method: 'POST', headers: { ...auth, 'content-type': 'application/json', ...(comCsrf && { 'x-painel-csrf': csrf }) }, body: JSON.stringify(corpo) }) };
}
const falsoCC = (extra = {}) => ({ estado: async () => ({ estado: 'logado', dica: '' }), cancelar: () => true, andamento: () => [], limpar: async () => [], navegador: () => 'nenhum', listarNavegadores: async () => [], ...extra });

test('route: no-meio and na-frente reach Claude Code with conversation, text, attachments and now; without CSRF, 403', async (t) => {
  const pedidos = [];
  const a = await subir(t, falsoCC({
    mensagemNoMeio: (o) => { pedidos.push(['meio', o]); return { entregue: true, id: 'x1' }; },
    naFrente: (o) => { pedidos.push(['frente', o]); return { entregue: false }; },
  }), []);
  assert.deepEqual(await (await a.post('/api/claude-code/no-meio', { conversa: CONVERSA, texto: 'oi', anexos: ['a1-b.png'], agora: true })).json(), { entregue: true, id: 'x1' });
  assert.deepEqual(await (await a.post('/api/claude-code/na-frente', { conversa: CONVERSA })).json(), { entregue: false });
  assert.deepEqual(pedidos, [['meio', { conversa: CONVERSA, pessoa: 'ana', texto: 'oi', anexos: ['a1-b.png'], agora: true }], ['frente', { conversa: CONVERSA, pessoa: 'ana' }]]);
  assert.equal((await a.post('/api/claude-code/no-meio', { conversa: CONVERSA, texto: 'oi' }, false)).status, 403);
});

test('route: conversation writes question, middle read messages and answer, in that order; send asks to listen', async (t) => {
  const gravados = [], envios = [];
  const a = await subir(t, falsoCC({ enviar: async (o) => { envios.push(o); return { mensagem: 'Feito, com o CHANGELOG.', modelo: 'claude-code', custo: null, uso: null, noMeio: [{ id: 'm1', texto: 'e o CHANGELOG', quando: 5, anexos: ['a1-b.png'] }], naoLidas: [{ id: 'm2', texto: 'tarde', quando: 6 }] }; } }), gravados);
  const r = await (await a.post('/api/claude-code/mensagem', { texto: 'arruma o README', conversa: CONVERSA })).json();
  assert.deepEqual(r.naoLidas.map((m) => m.id), ['m2'], 'a tela recebe as não lidas para mandar como o próximo turno');
  assert.equal(envios[0].ouvirNoMeio, true);
  // Unread ones stay after answer, marked: page reloading before HTTP answer does not lose them.
  assert.deepEqual(gravados[0].mensagens.map((m) => [m.role, m.texto, m.naoLida ?? false]), [['user', 'arruma o README', false], ['user', 'e o CHANGELOG', false], ['assistant', 'Feito, com o CHANGELOG.', false], ['user', 'tarde', true]]);
  assert.deepEqual(gravados[0].mensagens[1].anexos, [{ nome: 'a1-b.png' }]);
});

test('route: turn ending on conversation deletes stored old Continue, even without Continue', async (t) => {
  const gravados = [];
  const a = await subir(t, falsoCC({ enviar: async () => ({ mensagem: 'Feito.', modelo: 'claude-code', custo: null, uso: null }) }), gravados);
  const { criarTurnosEmCurso, PASTA_DOS_TURNOS } = await import('./retomar-chat.mjs');
  const turnos = criarTurnosEmCurso({ pasta: PASTA_DOS_TURNOS(a.raiz) });
  turnos.guardarContinuar('ana', CONVERSA, [{ id: 'v1', texto: 'velha', lida: false }]);
  assert.equal(turnos.lerContinuar('ana', CONVERSA).length, 1);
  assert.equal((await a.post('/api/claude-code/mensagem', { texto: 'outra coisa', conversa: CONVERSA })).status, 200);
  assert.deepEqual(turnos.lerContinuar('ana', CONVERSA), []);
});

test('route: with parts, conversation writes in time order (earlier block, message, its answer, final)', async (t) => {
  const gravados = [];
  const a = await subir(t, falsoCC({ enviar: async () => ({ mensagem: 'Pronto.', modelo: 'claude-code', custo: null, uso: null, noMeio: [{ id: 'm1', texto: 'oq ta fazendo?', quando: 5 }], partes: [{ fala: '' }, { meio: 'm1' }, { fala: 'Rodando os testes.' }, { fala: 'Pronto.' }] }) }), gravados);
  assert.equal((await a.post('/api/claude-code/mensagem', { texto: 'roda os testes', conversa: CONVERSA })).status, 200);
  assert.deepEqual(gravados[0].mensagens.map((m) => [m.role, m.texto]), [['user', 'roda os testes'], ['assistant', ''], ['user', 'oq ta fazendo?'], ['assistant', 'Rodando os testes.'], ['assistant', 'Pronto.']]);
});

// Card stage (rodarEtapa): message pipeline sends midway (enviar with owner id and text) follows same rule as
// chat (meio-do-turno.mjs): echo writes `lida` step, short thought becomes answer going to pipeline before tool,
// and silent one gets reminder and, at end, short turn, returning to pipeline marked `respostaAoMeio`.
const CLIENTE = { repos: { donos: ['gustavocardoso'], soLeitura: [] }, esteira: { donosMain: ['gustavocardoso'], orgsBarradas: [], qaBarrado: [] } };
function etapaComRoteiro(t, roteiros) {
  const raiz = raizComAgente(t), registro = join(raiz, 'registro.jsonl'), chamadas = [];
  writeFileSync(join(raiz, 'config', 'cliente.json'), JSON.stringify(CLIENTE));
  const ciclo = { ...cicloFalso({ cwd: raiz }), liberar: (o) => ({ escrita: o.ligar }) };
  const cc = criarClaudeCode({ raiz, estadoPassos: () => raiz, login: logado, ciclo, segredos: () => [], binario: process.execPath, binArgs: [FALSO], env: {}, reposDir: join(raiz, 'repos'), clonar: async () => {},
    rodar: (o) => { chamadas.push(o); const r = roteiros[chamadas.length - 1]; return rodarReal({ ...o, temSystemdRun: false, env: { ...o.env, FALSO_CLAUDE: JSON.stringify(Array.isArray(r) ? { roteiro: r, registro } : r) } }); } });
  const card = { numero: 7, conversa: CONVERSA, pessoa: 'ana', agente: AGENTE, repo: 'gustavocardoso/x', conta: 'pessoal', titulo: 'Ler os arquivos' };
  const daEsteira = [];
  let controle = null;
  const etapa = cc.rodarEtapa({ card, etapa: 'dev', texto: 'leia os 3', sessao: CONVERSA, primeira: true, extraDirs: [], sinal: new AbortController().signal, aoPergunta: async () => null,
    aoControle: (c) => { controle = c; }, aoEvento: (e) => daEsteira.push(e) });
  const mandar = (texto, id) => controle.enviar(`${texto}\n\n[recado da esteira]`, id, texto);
  return { raiz, registro, chamadas, etapa, daEsteira, mandar };
}

test('card middle answered in thinking: echo writes read and short thought goes to pipeline as text, before tool', async (t) => {
  const { raiz, registro, chamadas, etapa, daEsteira, mandar } = etapaComRoteiro(t, [[{ esperarStdin: 'user' }, { escrever: L.ferramenta('t1') }, { esperarStdin: 'user' }, { escrever: L.saida('t1') },
    { escrever: L.pensouEFoi('Já li 1 de 3 (IDENTITY); sigo com o SOUL.', 't2') }, { escrever: L.saida('t2') },
    { escrever: L.pensouEFoi(`${'raciocínio longo '.repeat(60)}`, 't3') }, { escrever: L.saida('t3') },
    { escrever: L.fala('Resumo.', 'm-fim') }, { escrever: L.fim('Resumo.') }]]);
  await noPasso(raiz);
  assert.equal(mandar('quantos?', 'msg-1'), true);
  await etapa;
  assert.equal(chamadas.length, 1, 'sem turno curto no fim');
  assert.deepEqual(users(JSON.parse(readFileSync(registro, 'utf8').trim().split('\n')[0])).slice(1), ['quantos?\n\n[recado da esteira]'], 'sem lembrete');
  const ev = lerPassos(raiz, CONVERSA, 0).eventos.filter((e) => e.tipo === 'texto' || (e.tipo === 'passo' && e.fase === 'inicio') || e.tipo === 'lida').map((e) => (e.tipo === 'texto' ? `texto:${e.texto.slice(0, 12)}` : e.tipo === 'lida' ? `lida:${e.id}` : e.tipo));
  assert.deepEqual(ev, ['passo', 'lida:msg-1', 'texto:Já li 1 de 3', 'passo', 'passo'], 'a tela corta na lida e vê a resposta antes da ferramenta');
  const naEsteira = daEsteira.filter((e) => e.tipo === 'texto' || (e.tipo === 'passo' && e.fase === 'inicio')).map((e) => (e.tipo === 'texto' ? e.texto.slice(0, 12) : 'passo'));
  assert.deepEqual(naEsteira, ['passo', 'Já li 1 de 3', 'passo', 'passo'], 'a esteira recebe a resposta logo depois da leitura');
});

test('card middle silent even with reminder: end short turn, read only same session, answers pipeline with ids', async (t) => {
  const { raiz, registro, chamadas, etapa, daEsteira, mandar } = etapaComRoteiro(t, [
    [{ esperarStdin: 'user' }, { escrever: L.ferramenta('t1') }, { esperarStdin: 'user' }, { escrever: L.saida('t1') },
      { escrever: L.ferramenta('t2') }, { esperarStdin: 'user' }, { escrever: L.saida('t2') }, { escrever: L.ferramenta('t3') }, { escrever: L.saida('t3') },
      { escrever: L.fala('Resumo.', 'm-fim') }, { escrever: L.fim('Resumo.') }],
    { linhas: [L.fala('Li 1 de 3.', 'm-r'), L.fim('Li 1 de 3.')] },
  ]);
  await noPasso(raiz);
  mandar('quantos?', 'msg-1');
  const r = await etapa;
  assert.equal(r.texto, 'Resumo.', 'a etapa volta com o resultado dela');
  assert.deepEqual(users(JSON.parse(readFileSync(registro, 'utf8').trim().split('\n')[0])).slice(1), ['quantos?\n\n[recado da esteira]', CUTUCADA(['quantos?'])], 'um lembrete só, com o texto do dono');
  assert.equal(chamadas.length, 2);
  const curto = chamadas[1];
  assert.equal(curto.texto, RESPONDA_O_MEIO(['quantos?']));
  assert.equal(curto.primeira, false); assert.equal(curto.sessao, CONVERSA);
  assert.equal(curto.ferramentas, 'Read,Glob,Grep,Skill,ToolSearch', 'o turno curto só lê');
  assert.deepEqual(daEsteira.filter((e) => e.respostaAoMeio), [{ tipo: 'texto', texto: 'Li 1 de 3.', respostaAoMeio: true, ids: ['msg-1'] }]);
});

// Production, 21 Dec 2026 (gateway, same on Claude Code): answered mid message in text only and turn ended there,
// work half done. Continuation runs on same session, still listening, and work goes on in same block.
test('middle answered and turn ended there: continuation (CONTINUE_O_TRABALHO) follows work in same session', async (t) => {
  const { raiz, cc, registros, processos } = ccComRoteiro(t, [
    { esperarStdin: 'user' }, { escrever: L.ferramenta('t1') }, { esperarStdin: 'user' }, { escrever: L.saida('t1') },
    { escrever: L.fala('Li 1 de 7; sigo nos outros.', 'm-r') }, { escrever: L.fim('Li 1 de 7; sigo nos outros.') },
  ], { depois: [[
    { esperarStdin: 'user' }, { escrever: L.ferramenta('t2') }, { escrever: L.saida('t2') }, { escrever: L.fala('Li os 7.', 'm-f') }, { escrever: L.fim('Li os 7.') },
  ]] });
  const turno = cc.enviar({ texto: 'leia os 7', conversa: CONVERSA, pessoa: 'ana', agente: AGENTE, ouvirNoMeio: true });
  await noPasso(raiz);
  const m = cc.mensagemNoMeio({ conversa: CONVERSA, pessoa: 'ana', texto: 'quantos?' });
  const r = await turno;
  assert.equal(processos(), 2);
  const [, segundo] = registros();
  assert.ok(segundo.args.includes('--resume'), 'na mesma sessão');
  assert.ok(segundo.entrada.includes(CONTINUE_O_TRABALHO));
  assert.equal(r.mensagem, 'Li os 7.');
  assert.deepEqual(r.partes, [{ fala: '' }, { meio: m.id }, { fala: 'Li 1 de 7; sigo nos outros.' }, { fala: 'Li os 7.' }]);
  const ev = lerPassos(raiz, CONVERSA, 0).eventos.filter((e) => ['lida', 'texto', 'passo'].includes(e.tipo) && e.fase !== 'fim').map((e) => e.tipo);
  assert.deepEqual(ev, ['passo', 'lida', 'texto', 'passo'], 'a resposta fica à vista logo depois da mensagem, e o trabalho segue embaixo');
  assert.equal(r.respostaAoMeio, undefined);
});

for (const [nome, extra, volta] of [['sem responder', [], true], ['com a resposta saindo', [{ escrever: L.delta('Foram 612') }], false]])
  test(`Stop with middle message already read,${nome}: ${volta ? 'volta em naoLidas' : 'fica como lida'}`, async (t) => {
    const { raiz, cc } = ccComRoteiro(t, [{ esperarStdin: 'user' }, { escrever: L.ferramenta() }, { esperarStdin: 'user' }, { escrever: L.saida() }, { escrever: L.ferramenta('t2') }, { escrever: L.saida('t2') }, ...extra, { esperarStdin: 'control_request/nunca' }]);
    const turno = cc.enviar({ texto: 'demora', conversa: CONVERSA, pessoa: 'ana', agente: AGENTE, ouvirNoMeio: true });
    await noPasso(raiz);
    const m = cc.mensagemNoMeio({ conversa: CONVERSA, pessoa: 'ana', texto: 'era o tradicional' });
    const ev = () => lerPassos(raiz, CONVERSA, 0).eventos;
    for (let i = 0; i < 300 && !(ev().some((e) => e.tipo === 'lida') && (volta || ev().some((e) => e.tipo === 'parcial' && e.texto))); i++) await esperar(20);
    assert.ok(ev().some((e) => e.tipo === 'lida'), 'leu');
    assert.equal(cc.cancelar({ conversa: CONVERSA, pessoa: 'ana' }), true);
    const r = await turno;
    assert.equal(r.parado, true);
    assert.deepEqual((r.naoLidas ?? []).map((x) => x.id), volta ? [m.id] : []);
    assert.deepEqual((r.noMeio ?? []).map((x) => x.id), volta ? [] : [m.id]);
  });
