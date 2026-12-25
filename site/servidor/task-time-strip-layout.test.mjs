// The time strip of the task popup in a real browser, on the real panel with a fake task whose pieces come from a real event log.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { encontrarChrome } from '../../ops/arquivos/arquivos.mjs';
import { timeStrip } from '../../ops/esteira/time-strip.mjs';
import { CARD, EVENTS, at } from '../../ops/esteira/time-strip.sample.mjs';
import { abrirQuadro, navegar, tarefa } from './teste/quadro-agentes.mjs';

const CHROME = encontrarChrome(), sem = { skip: !CHROME, timeout: 180_000 };
let nav; test.after(() => nav?.close());
const FOTOS = process.env.CHAT_TAREFAS_FOTOS, foto = async (p, nome) => { if (FOTOS) { await p.waitForTimeout(400); await p.screenshot({ path: join(FOTOS, `${nome}.png`) }); } };
const STEPS = ['grill', 'produto', 'design', 'dev', 'review', 'seguranca', 'qa', 'pr'];
const stages = (now) => STEPS.map((etapa, i) => ({ etapa, estado: !now || i < STEPS.indexOf(now) ? 'feita' : etapa === now ? 'agora' : 'falta' }));
const done = () => tarefa(32, 'pr-pronta', { titulo: 'Visual novo em todas as telas', etapa: 'pr', entregou: 'qa', pr: 'https://github.com/loja/loja-web/pull/1', esperandoVoce: true, acao: { tipo: 'pr' }, papeis: [{ id: 'qa' }], progresso: { pct: 100, corrigindo: false, frase: 'PR pronta' } });
const whole = () => ({ timeStrip: timeStrip(CARD, EVENTS, at('20:00:00')), etapas: stages(null) });
const running = (until) => ({ timeStrip: timeStrip({ ...CARD, estado: 'fazendo' }, EVENTS.filter((e) => Date.parse(e.quando) <= at('14:40:00')), at(until)), etapas: stages('dev') });
const live = () => tarefa(32, 'fazendo', { titulo: 'Visual novo em todas as telas', papeis: [{ id: 'dev' }], progresso: { pct: 40, corrigindo: false, frase: 'Escrevendo o código, parte 1 de 6' } });

async function open(t, { card = done(), detail = whole(), ...o } = {}) {
  const r = await abrirQuadro(t, nav ??= await navegar(CHROME), { cards: [card], detalhes: { 32: detail }, ...o });
  await r.p.evaluate(() => import('/tarefa-popup.mjs').then((m) => m.abrirTarefa(32)));
  await r.p.locator('.ts-track').waitFor(); await r.p.waitForTimeout(450);
  return r;
}
const boxes = (p, selector) => p.locator(selector).evaluateAll((l) => l.map((x) => { const r = x.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, r: r.right, b: r.bottom }; }));
const box = async (p, selector) => (await boxes(p, selector))[0];
const crosses = (a, b) => a.x < b.r - 0.5 && b.x < a.r - 0.5 && a.y < b.b - 0.5 && b.y < a.b - 0.5;
const said = (p) => p.locator('.ts-say > *').allTextContents();

async function measure(p, width, where) {
  const popup = await box(p, 'dialog.tarefa'), track = await box(p, '.ts-track'), pieces = await boxes(p, '.ts-track > span');
  assert.ok(track.h >= 34 && track.x >= popup.x && track.r <= popup.r, `${where}: track ${JSON.stringify(track)}`);
  assert.ok(pieces.every((b) => b.w >= 3.9), `${where}: narrow piece ${Math.min(...pieces.map((b) => b.w))}`);
  pieces.slice(1).forEach((b, i) => assert.ok(Math.abs(b.x - pieces[i].r - 3) < 0.6, `${where}: gap ${b.x - pieces[i].r} after ${i}`));
  assert.ok(Math.abs(pieces.at(-1).r - track.r) < 1 && Math.abs(pieces[0].x - track.x) < 1, `${where}: the pieces fill the track`);
  const who = await box(p, '.ts-who'), say = await boxes(p, '.ts-say > *'), sum = await box(p, '.ts-sum'), replay = await boxes(p, '.ts-replay:not([hidden])');
  for (const line of say) {
    assert.ok(line.x >= popup.x && line.r <= popup.r, `${where}: text out ${JSON.stringify(line)}`);
    assert.ok(!crosses(line, who), `${where}: text over the character`);
    for (const other of [track, sum, ...replay]) assert.ok(!crosses(line, other), `${where}: text over ${JSON.stringify(other)}`);
  }
  assert.ok(who.x >= popup.x && who.r <= popup.r, `${where}: character out`);
  for (const other of [sum, ...replay]) assert.ok(!crosses(who, other), `${where}: character over the total or the button`);
  if (replay.length) assert.ok(Math.abs(replay[0].r - track.r) < 1 && Math.abs(sum.x - track.x) < 1, `${where}: total left, button right`);
  const chips = await boxes(p, '.ts-roles li');
  chips.forEach((a, i) => chips.slice(i + 1).forEach((b) => assert.ok(!crosses(a, b), `${where}: roles overlap`)));
  assert.ok(chips.every((c) => c.x >= track.x - 0.5 && c.r <= track.r + 0.5), `${where}: role out`);
  assert.ok(await p.evaluate(() => ['.ta-meio', '.ta-aba', '.ts'].every((s) => { const e = document.querySelector(s); return e.scrollWidth <= e.clientWidth + 1; })), `${where}: sideways scroll`);
  if (width > 760) assert.equal(new Set(chips.map((c) => Math.round(c.y))).size, 1, `${where}: roles in one row`);
}

test('the strip fits from 360 to 1440, in both themes, and the tab keeps its room', sem, async (t) => {
  for (const [width, height, theme] of [[1440, 900, 'dark'], [1440, 900, 'light'], [1280, 800, 'dark'], [760, 900, 'light'], [390, 844, 'dark'], [390, 844, 'light'], [360, 780, 'dark']]) {
    const { p, estado } = await open(t, { largura: width, altura: height, tema: theme }), where = `${width}x${height} ${theme}`;
    assert.equal(await p.locator('.ts-sum').innerText(), '2 h 20 min');
    assert.equal(await p.locator('.ta-trilha').count(), 0, 'the strip replaces the old row');
    assert.deepEqual((await p.locator('.ts-roles li').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ')), ['PM 4 min', 'Designer 12 min', 'Você 43 min', 'Dev 1 h 2 min', 'Reviewer 4 min', 'QA 16 min']);
    // Starts on the longest wait for the owner.
    assert.deepEqual(await said(p), ['43 min', 'O plano esperou o seu sim']);
    await measure(p, width, where);
    if (height === 900 && width === 1440) assert.ok((await box(p, '.ta-aba')).h >= 240, `tab area ${(await box(p, '.ta-aba')).h}`);
    await foto(p, `faixa-${width}-${theme}-voce`);
    // Both ends of the strip: the character and the text stay inside.
    for (const key of ['Home', 'End']) { await p.locator('.ts-track').press(key); await p.waitForTimeout(450); await measure(p, width, `${where} ${key}`); }
    await p.locator('.ts-track').press('Home'); for (let i = 0; i < 7; i++) await p.keyboard.press('ArrowRight');
    await p.waitForTimeout(450); await measure(p, width, `${where} part 4`);
    assert.deepEqual(await said(p), ['Dev, 9 min', 'Parte 4 de 6', '6 min escrevendo, 3 min testando']);
    await foto(p, `faixa-${width}-${theme}-dev`);
    assert.deepEqual(estado.erros, []);
  }
});

test('choosing by pointer and keys, playing it again, and stopping it with a touch', sem, async (t) => {
  const { p, estado } = await open(t, { largura: 1440, altura: 900, movimento: 'no-preference' });
  const track = p.locator('.ts-track'), now = async () => Number(await track.getAttribute('aria-valuenow'));
  assert.equal(await track.getAttribute('role'), 'slider'); assert.equal(await track.getAttribute('aria-valuemax'), '17');
  const qa = await box(p, '.ts-track > span:nth-child(14)');
  await p.mouse.move(qa.x + qa.w / 2, qa.y + qa.h / 2);
  assert.equal(await now(), 14); assert.equal((await said(p))[0], 'QA, 14 min');
  assert.equal(await p.locator('.ts-who img').getAttribute('src'), '/personagens/vendas.png');
  await track.focus(); await p.keyboard.press('ArrowLeft'); assert.equal(await now(), 13); assert.equal(await track.getAttribute('aria-valuetext'), 'Reviewer, 1 min, Aprovou');
  await p.getByRole('button', { name: 'Passar de novo' }).click();
  assert.equal(await now(), 1); assert.equal(await p.locator('.ts-track > .ahead').count(), 16);
  await p.waitForTimeout(1500); assert.ok([3, 4].includes(await now()), `about 600 ms a piece: ${await now()}`);
  const you = await box(p, '.ts-track > span:nth-child(4)'); await p.mouse.click(you.x + 10, you.y + 10);
  await p.waitForTimeout(900); assert.equal(await now(), 4, 'a touch stops it'); assert.equal(await p.locator('.ts-track > .ahead').count(), 0);
  assert.equal(await p.locator('.ts-who i').innerText(), 'Você');
  assert.equal(await p.locator('.ts-who.hop').count(), 1);
  assert.deepEqual(estado.erros, []);
  const calm = await open(t, { largura: 1440, altura: 900 });
  await calm.p.locator('.ts-track').press('ArrowRight'); assert.equal(await calm.p.locator('.ts-who.hop').count(), 0, 'reduced motion: no hop');
});

test('while the task runs the last piece grows on each re-read and the choice and the focus stay', sem, async (t) => {
  const { p, estado } = await open(t, { card: live(), detail: running('14:40:00'), largura: 1440, altura: 900 });
  assert.equal(await p.locator('.ts-replay').isVisible(), false);
  assert.deepEqual(await said(p), ['Dev, 7 min', 'Escrevendo o código, parte 1 de 6', '5 min escrevendo, 2 min testando']);
  assert.deepEqual((await p.locator('.ts-roles li.todo b').allTextContents()), ['Reviewer', 'QA']); assert.equal(await p.locator('.ts-roles li.todo small').count(), 0);
  assert.deepEqual(await p.locator('.ts-roles li.now b').allTextContents(), ['Dev']);
  const reread = async (detail, sum) => { estado.detalhes[32] = detail; await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await p.waitForFunction((x) => document.querySelector('.ts-sum').textContent === x, sum); };
  const track = p.locator('.ts-track'), last = () => box(p, '.ts-track > span:last-child'), before = (await last()).w;
  await track.evaluate((e) => { e.dataset.same = '1'; });
  await reread(running('14:50:00'), '1 h 15 min');
  assert.ok((await last()).w > before); assert.equal((await said(p))[0], 'Dev, 17 min', 'the default follows the last piece');
  await track.focus(); await p.keyboard.press('Home'); assert.equal((await said(p))[0], 'PM, 1 min');
  await reread(running('15:00:00'), '1 h 25 min');
  assert.equal((await said(p))[0], 'PM, 1 min'); assert.equal(await track.getAttribute('data-same'), '1');
  assert.ok(await p.evaluate(() => document.activeElement?.classList.contains('ts-track')), 'focus stays');
  await foto(p, 'faixa-andando-1440');
  assert.deepEqual(estado.erros, []);
});

test('with too little to draw the old row stays; English; the chat opens the same popup', sem, async (t) => {
  const old = await abrirQuadro(t, nav ??= await navegar(CHROME), { cards: [done()], detalhes: { 32: { timeStrip: null } } });
  await old.p.evaluate(() => import('/tarefa-popup.mjs').then((m) => m.abrirTarefa(32))); await old.p.locator('.ta-trilha').waitFor();
  assert.equal(await old.p.locator('.ts').count(), 0);
  const en = await open(t, { idioma: 'en', largura: 390, altura: 844 });
  assert.deepEqual(await said(en.p), ['43 min', 'The plan waited for your yes']); assert.equal(await en.p.locator('.ts-replay').innerText(), 'Play it again');
  await measure(en.p, 390, 'english 390'); await foto(en.p, 'faixa-390-english');
  const chat = await open(t, { caminho: '/conversa?agente=dev', esperar: false, largura: 1440, altura: 900 });
  assert.equal(await chat.p.locator('.ts-sum').innerText(), '2 h 20 min'); await measure(chat.p, 1440, 'chat');
  assert.deepEqual(en.estado.erros, []);
});
