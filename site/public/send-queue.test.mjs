import test from 'node:test';
import assert from 'node:assert/strict';
import { anexosDoItem, atalhoDeEnvio, criarFilas, ehConversaOcupada, tentarDeNovo, MAX_TENTATIVAS_OCUPADA } from './send-queue.mjs';

// fake localStorage, in memory.
const guardarFalso = () => { const m = new Map(); return { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; };
const relogio = (t = 1_000_000) => { const r = () => r.t; r.t = t; return r; };

test('push three items: proxima returns in order', () => {
  const f = criarFilas({ guardar: guardarFalso(), aba: 'A', agora: relogio() });
  for (const texto of ['um', 'dois', 'tres']) f.por('c1', { texto, skill: null });
  assert.deepEqual(f.itens('c1').map(i => i.texto), ['um', 'dois', 'tres']);
  assert.equal(f.proxima('c1').texto, 'um');
  assert.equal(f.proxima('c1').texto, 'dois');
  assert.equal(f.proxima('c1').texto, 'tres');
  assert.equal(f.proxima('c1'), null);
});

test('push with antesDe: edited item returns to its place; without later ones, goes to end', () => {
  const f = criarFilas({ guardar: guardarFalso(), aba: 'A', agora: relogio() });
  for (const texto of ['a', 'b', 'c', 'd']) f.por('c1', { texto });
  const [a, b, c, d] = f.itens('c1');
  // Editing b: leaves queue and returns before c.
  f.tirar('c1', b.id);
  f.por('c1', { texto: 'b editado' }, { antesDe: [c.id, d.id] });
  assert.deepEqual(f.itens('c1').map(i => i.texto), ['a', 'b editado', 'c', 'd']);
  // c already ran while editing: enters before d, first of later ones left.
  const [, b2] = f.itens('c1');
  f.tirar('c1', b2.id); f.tirar('c1', c.id);
  f.por('c1', { texto: 'b de novo' }, { antesDe: [c.id, d.id] });
  assert.deepEqual(f.itens('c1').map(i => i.texto), ['a', 'b de novo', 'd']);
  // None of later ones left (or was last): end.
  f.tirar('c1', d.id);
  f.por('c1', { texto: 'e' }, { antesDe: [d.id] });
  f.por('c1', { texto: 'f' }, { antesDe: [] });
  assert.deepEqual(f.itens('c1').map(i => i.texto), ['a', 'b de novo', 'e', 'f']);
  assert.equal(f.itens('c1')[0].id, a.id);
});

test('devolver puts in front, proxima returns null until resume', () => {
  const f = criarFilas({ guardar: guardarFalso(), aba: 'A', agora: relogio() });
  f.por('c1', { texto: 'b' });
  f.devolver('c1', { texto: 'a' });
  assert.equal(f.parada('c1'), true);
  assert.equal(f.proxima('c1'), null);
  f.retomar('c1');
  assert.equal(f.parada('c1'), false);
  assert.equal(f.proxima('c1').texto, 'a');
  assert.equal(f.proxima('c1').texto, 'b');
});

test('reload keeps tab id, queue returns at once', () => {
  const guardar = guardarFalso(), sessao = guardarFalso(), t = relogio();
  const antes = criarFilas({ guardar, sessao, agora: t });
  antes.por('c1', { texto: 'um' });
  antes.sair(); // pagehide
  t.t += 1_000;
  const depois = criarFilas({ guardar, sessao, agora: t });
  assert.equal(depois.aba, antes.aba);
  assert.equal(depois.proxima('c1').texto, 'um');
});

test('duplicated tab (copied sessionStorage, original alive) gets new id', () => {
  const guardar = guardarFalso(), t = relogio();
  const sessaoA = guardarFalso();
  const a = criarFilas({ guardar, sessao: sessaoA, agora: t });
  a.por('c1', { texto: 'da A' });
  const sessaoB = guardarFalso(); sessaoB.setItem('vb:fila-aba-id', a.aba); // duplicate copies sessionStorage
  t.t += 5_000;
  const b = criarFilas({ guardar, sessao: sessaoB, agora: t });
  assert.notEqual(b.aba, a.aba);
  assert.equal(b.proxima('c1'), null);
});

test('adiantar puts in front without stopping queue', () => {
  const f = criarFilas({ guardar: guardarFalso(), aba: 'A', agora: relogio() });
  f.por('c1', { texto: 'b' });
  f.adiantar('c1', { texto: 'a' });
  assert.equal(f.parada('c1'), false);
  assert.equal(f.proxima('c1').texto, 'a');
});

test('items and stop survive new criarFilas (reload)', () => {
  const guardar = guardarFalso();
  const t = relogio();
  const antes = criarFilas({ guardar, aba: 'A', agora: t });
  antes.por('c1', { texto: 'um', skill: 'x' });
  antes.devolver('c1', { texto: 'zero' });
  const depois = criarFilas({ guardar, aba: 'A2', agora: t });
  t.t += 181_000; // old tab died with reload
  assert.deepEqual(depois.itens('c1').map(i => i.texto), ['zero', 'um']);
  assert.equal(depois.itens('c1')[1].skill, 'x');
  assert.equal(depois.parada('c1'), true);
});

test('tab B gets no live tab A item; without beat for 181 s, adopts', () => {
  const guardar = guardarFalso(), t = relogio();
  const a = criarFilas({ guardar, aba: 'A', agora: t });
  const b = criarFilas({ guardar, aba: 'B', agora: t });
  a.por('c1', { texto: 'da A' });
  assert.equal(b.proxima('c1'), null);
  assert.equal(a.itens('c1').length, 1);
  t.t += 179_000; b.bater();
  assert.equal(b.proxima('c1'), null, 'A ainda dentro dos 180 s');
  t.t += 2_000; b.bater(); // 181 s since A last beat
  assert.equal(b.proxima('c1').texto, 'da A');
});

test('tab beat keeps its items', () => {
  const guardar = guardarFalso(), t = relogio();
  const a = criarFilas({ guardar, aba: 'A', agora: t });
  const b = criarFilas({ guardar, aba: 'B', agora: t });
  a.por('c1', { texto: 'x' });
  for (let i = 0; i < 20; i++) { t.t += 20_000; a.bater(); }
  assert.equal(b.proxima('c1'), null);
});

test('tirar removes by item id and clears stop when emptied', () => {
  const f = criarFilas({ guardar: guardarFalso(), aba: 'A', agora: relogio() });
  f.por('c1', { texto: 'a' }); f.por('c1', { texto: 'b' });
  f.devolver('c1', { texto: 'z' });
  const [z, a, b] = f.itens('c1');
  assert.equal(f.tirar('c1', a.id).texto, 'a');
  assert.equal(f.tirar('c1', a.id), null, 'o mesmo id de novo não tira outro');
  f.tirar('c1', z.id); f.tirar('c1', b.id);
  assert.equal(f.itens('c1').length, 0);
  assert.equal(f.parada('c1'), false);
});

test('two tabs: item id same in both; what other sent or removed removes nothing here', () => {
  const guardar = guardarFalso(), t = relogio();
  const a = criarFilas({ guardar, aba: 'A', agora: t });
  const b = criarFilas({ guardar, aba: 'B', agora: t });
  a.por('c1', { texto: 'um' }); a.por('c1', { texto: 'dois' }); a.por('c1', { texto: 'três' });
  // Tab B drew queue; A sends first (all positions change).
  const naTelaDeB = b.itens('c1');
  assert.deepEqual(naTelaDeB.map((i) => i.id), a.itens('c1').map((i) => i.id));
  assert.equal(a.proxima('c1').texto, 'um');
  // Removing in B the "dois" it saw at position 1: "dois" leaves, not "três".
  assert.equal(b.tirar('c1', naTelaDeB[1].id).texto, 'dois');
  assert.deepEqual(a.itens('c1').map((i) => i.texto), ['três']);
  // Editing (removing) in B the "um" A already sent: nothing happens.
  assert.equal(b.tirar('c1', naTelaDeB[0].id), null);
  assert.deepEqual(a.itens('c1').map((i) => i.texto), ['três']);
  assert.equal(a.chaveDe('c1'), 'vb:fila:c1');
});

test('pre-id item gets one on read, same on later reads', () => {
  const guardar = guardarFalso();
  guardar.setItem('vb:fila:c1', JSON.stringify({ itens: [{ texto: 'antigo', skill: null, aba: 'A' }] }));
  const f = criarFilas({ guardar, aba: 'A', agora: relogio() });
  const id = f.itens('c1')[0].id;
  assert.match(id, /^[\w-]{1,64}$/);
  assert.equal(f.itens('c1')[0].id, id);
  assert.equal(JSON.parse(guardar.getItem('vb:fila:c1')).itens[0].id, id);
});

test('broken guardar does not take down queue', () => {
  const ruim = { getItem() { throw new Error('x'); }, setItem() { throw new Error('x'); }, removeItem() { throw new Error('x'); } };
  const f = criarFilas({ guardar: ruim, aba: 'A', agora: relogio() });
  f.por('c1', { texto: 'a' });
  assert.equal(f.proxima('c1').texto, 'a');
});

test('atalhoDeEnvio', () => {
  // Esc without queue stops turn (as today); with queue, shows "Run now" on first item, and again hides.
  assert.equal(atalhoDeEnvio({ key: 'Escape' }, { selecionado: false, ocupada: true }), 'agora');
  assert.equal(atalhoDeEnvio({ key: 'Escape' }, { ocupada: true, temFila: false }), 'agora');
  assert.equal(atalhoDeEnvio({ key: 'Escape' }, { ocupada: true, temFila: true, mostrando: false }), 'mostrar');
  assert.equal(atalhoDeEnvio({ key: 'Escape' }, { ocupada: true, temFila: true, mostrando: true }), 'esconder');
  assert.equal(atalhoDeEnvio({ key: 'c', ctrlKey: true }, { selecionado: false, ocupada: true, temFila: true }), 'agora');
  assert.equal(atalhoDeEnvio({ key: 'Enter' }, { ocupada: true, temFila: true }), 'fila');
  assert.equal(atalhoDeEnvio({ key: 'c', ctrlKey: true }, { selecionado: true, ocupada: true }), null);
  assert.equal(atalhoDeEnvio({ key: 'c', ctrlKey: true }, { selecionado: false, ocupada: false }), null);
  assert.equal(atalhoDeEnvio({ key: 'c', ctrlKey: true }, { selecionado: false, ocupada: true }), 'agora');
  assert.equal(atalhoDeEnvio({ key: 'c', metaKey: true }, { selecionado: false, ocupada: true }), 'agora');
  assert.equal(atalhoDeEnvio({ key: 'Enter' }, { selecionado: false, ocupada: true }), 'fila');
  assert.equal(atalhoDeEnvio({ key: 'Enter', shiftKey: true }, { selecionado: false, ocupada: true }), null);
  assert.equal(atalhoDeEnvio({ key: 'Enter' }, { selecionado: false, ocupada: false }), null);
});

test('tentarDeNovo: busy conversation only, up to max', () => {
  const ocupada = Object.assign(new Error('This chat is still answering. Wait or open another one.'), { status: 503, codigo: 'chat-busy' });
  assert.equal(ehConversaOcupada(ocupada), true);
  assert.equal(ehConversaOcupada(new Error('Texto inválido.')), false);
  assert.equal(tentarDeNovo(ocupada, 0), true);
  assert.equal(tentarDeNovo(ocupada, MAX_TENTATIVAS_OCUPADA - 1), true);
  assert.equal(tentarDeNovo(ocupada, MAX_TENTATIVAS_OCUPADA), false);
  assert.equal(tentarDeNovo(new Error('Texto inválido.'), 0), false);
});

// Equal agents (item 1): queue item carries attachments that were in field. localStorage keeps only reference of what already
// went to server (saved, format, bytes), never content or preview.
test('attachments: item keeps only salvo, format and bytes, returned in proxima, devolver and adiantar', () => {
  const guardar = guardarFalso();
  const f = criarFilas({ guardar, aba: 'A', agora: relogio() });
  const doCampo = { id: 'x', nome: 'print.png', salvo: 'recebido-2026-12-20-print.png', formato: 'png', bytes: 2048, estado: 'ok', previa: 'blob:http://x/1', base64: 'AAAA', xhr: {} };
  f.por('c1', { texto: 'olha', anexos: [doCampo] });
  const cru = guardar.getItem('vb:fila:c1');
  assert.doesNotMatch(cru, /blob:|AAAA|"nome"|"previa"|"estado"/, "nem a prévia, nem o conteúdo, nem o nome original");
  assert.deepEqual(JSON.parse(cru).itens[0].anexos, [{ salvo: 'recebido-2026-12-20-print.png', formato: 'png', bytes: 2048 }]);
  const item = f.proxima('c1');
  assert.deepEqual(item.anexos, [{ salvo: 'recebido-2026-12-20-print.png', formato: 'png', bytes: 2048 }]);
  f.devolver('c1', item);
  assert.deepEqual(f.itens('c1')[0].anexos, item.anexos);
  f.retomar('c1'); f.tirar('c1', f.itens('c1')[0].id);
  f.adiantar('c1', { texto: '', anexos: item.anexos });
  const { id, ...semId } = f.itens('c1')[0];
  assert.deepEqual(semId, { texto: '', skill: null, anexos: item.anexos, aba: 'A' });
  assert.equal(typeof id, 'string');
});

test('attachments: without, item has empty list; crooked localStorage one out', () => {
  const guardar = guardarFalso();
  guardar.setItem('vb:fila:c1', JSON.stringify({ itens: [{ texto: 'antigo', skill: null, aba: 'A' }, { texto: 'mexido', aba: 'A', anexos: [{ salvo: '../../etc/passwd' }, { salvo: 7 }, null, { salvo: 'recebido-2026-12-20-a.pdf', formato: 'PDF', bytes: -3 }] }] }));
  const f = criarFilas({ guardar, aba: 'A', agora: relogio() });
  assert.deepEqual(f.itens('c1').map(i => i.anexos), [[], [{ salvo: 'recebido-2026-12-20-a.pdf', formato: 'pdf', bytes: 0 }]]);
  assert.deepEqual(anexosDoItem(undefined), []);
});

// Real 20 Dec test: Stop mid OpenClaw turn made queue item run alone right after.
test('owner stop: queue holds until resume, says it was Stop; error says error', () => {
  const f = criarFilas({ guardar: guardarFalso(), aba: 'A', agora: relogio() });
  f.parar('c1', 'parar');
  assert.equal(f.motivoDaParada('c1'), null, 'fila vazia não guarda parada');
  f.por('c1', { texto: 'depois' });
  f.parar('c1', 'parar');
  assert.equal(f.parada('c1'), true);
  assert.equal(f.motivoDaParada('c1'), 'parar');
  assert.equal(f.proxima('c1'), null, 'nada roda sozinho');
  f.adiantar('c1', { texto: 'as do meio que ele não leu' });
  assert.equal(f.proxima('c1'), null, 'o que volta ao fim do turno parado também espera');
  f.retomar('c1');
  assert.equal(f.motivoDaParada('c1'), null);
  assert.equal(f.proxima('c1').texto, 'as do meio que ele não leu');
  f.devolver('c1', { texto: 'falhou' });
  assert.equal(f.motivoDaParada('c1'), 'erro');
  f.parar('c1');
  assert.equal(f.motivoDaParada('c1'), 'erro');
});

test('owner stop: stop survives reload (other creation with same guardar)', () => {
  const guardar = guardarFalso();
  criarFilas({ guardar, aba: 'A', agora: relogio() }).por('c1', { texto: 'x' });
  criarFilas({ guardar, aba: 'A', agora: relogio() }).parar('c1', 'parar');
  const outra = criarFilas({ guardar, aba: 'A', agora: relogio() });
  assert.equal(outra.motivoDaParada('c1'), 'parar');
  assert.equal(outra.proxima('c1'), null);
});
