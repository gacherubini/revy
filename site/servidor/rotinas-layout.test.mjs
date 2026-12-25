// /rotinas calendar in browser: Day, Week and Month, strips without time, 390 px, empty and error. Real server with
// rotinas-fixture.mjs data. A routine page in rotina-pagina-layout.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { abrir, CHROME, EVENTO, itemNaFila, LOG_EVENTO, MOD_EVENTO, PR, semRolagem } from './rotinas-navegador.mjs';
import { filaEmMemoria } from '../../ops/rotinas/fila.mjs';
import { AGENTES_MUITOS, CRONS, CRONS_MUITOS, CRONS_UMA_PESSOA, LOG_MUITOS } from './rotinas-fixture.mjs';

const opcoes = { skip: !CHROME, timeout: 60000 };
const FOTOS = process.env.ROTINAS_FOTOS;

test('off: /rotinas 404 and Routines item leaves rail and profile menu', opcoes, async (t) => {
  const { p, url, cookie } = await abrir(t, { modulos: {}, caminho: '/mapa' });
  assert.equal((await fetch(url + '/rotinas', { headers: { cookie } })).status, 404);
  assert.equal(await p.locator('a[data-s="rotinas"]').count(), 0);
});

test('on: Routines comes after Map in bar, not in profile menu', opcoes, async (t) => {
  for (const largura of [1890, 390]) {
    const { p } = await abrir(t, { largura });
    if (largura <= 760) { await p.click('#sb-abrir'); await p.waitForTimeout(350); }
    const item = p.locator('#trilho a[data-s="rotinas"]');
    assert.equal(await item.getAttribute('href'), '/rotinas');
    assert.equal(await item.getAttribute('aria-current'), 'page');
    assert.deepEqual(await p.locator('#trilho a').evaluateAll((as) => as.map((a) => a.dataset.s)), ['equipe', 'conexoes', 'mapa', 'rotinas']);
    assert.equal(await p.locator('#eu-menu a[data-s="rotinas"]').count(), 0);
    const caixa = await item.boundingBox(), trilho = await p.locator('#trilho').boundingBox();
    assert.ok(caixa.x >= trilho.x - 1 && caixa.x + caixa.width <= trilho.x + trilho.width + 1 && caixa.y + caixa.height <= trilho.y + trilho.height + 1, `cabe na barra a ${largura}px`);
    if (process.env.SHOT_PREFIX) {
      await p.screenshot({ path: `${process.env.SHOT_PREFIX}-trilho-${largura}.png` });
      await p.evaluate(() => localStorage.setItem('revy-tema', 'dark')); await p.reload(); await p.waitForTimeout(500);
      await p.screenshot({ path: `${process.env.SHOT_PREFIX}-trilho-escuro-${largura}.png` });
    }
  }
});

test('map with disabled routine (module off): off text and label, record with "Desligada, não roda"', opcoes, async (t) => {
  const { p } = await abrir(t, { modulos: {}, caminho: '/mapa#rotinas' });
  await p.locator('button.linha[data-k="cron:r5"]').waitFor();
  assert.match(await p.locator('button.linha[data-k="cron:r5"] small').textContent(), /^Ana\. Desligada, não roda\. Última: /);
  assert.equal(await p.locator('button.linha[data-k="cron:r5"] .tag').textContent(), 'desligada');
  assert.match(await p.locator('button.linha[data-k="cron:r1"] small').textContent(), /Próxima: \S/);
  await p.locator('button.linha[data-k="cron:r5"]').click();
  const proxima = p.locator('dt', { hasText: /^Próxima$/ }).locator('xpath=following-sibling::dd[1]');
  assert.equal(await proxima.first().textContent(), 'Desligada, não roda');
});

const cartoes = (p, dia) => p.locator(`.rt-coluna[data-dia="${dia}"] .rt-cartao`);
const nomes = (l) => l.evaluateAll((ns) => ns.map((n) => `${n.querySelector('time').textContent} ${n.querySelector('.rt-cartao-nome').textContent}`));
const imagens = (p) => p.waitForFunction(() => [...document.images].every((i) => !i.checkVisibility() || i.complete));
const titulo = (p) => p.locator('#rt-titulo').textContent();

test('Week: opens today, Monday to Sunday side by side, São Paulo time, brand and doer face', opcoes, async (t) => {
  const { p } = await abrir(t);
  assert.equal(await titulo(p), 'Dezembro 2026');
  assert.deepEqual(await p.locator('.rt-cabecas .rt-dia').allTextContents(), ['seg7', 'ter8', 'qua9', 'qui10', 'sex11', 'sáb12', 'dom13']);
  assert.equal(await p.locator('.rt-dia[data-hoje]').textContent(), 'seg7');
  assert.equal(await p.locator('#rt-hoje').isDisabled(), true);
  assert.deepEqual(await nomes(cartoes(p, '2026-12-07')), ['09:00 Resumo do dia', '14:30 Pagar a conta', '18:00 r2']);
  assert.deepEqual(await nomes(cartoes(p, '2026-12-12')), ['18:00 r2']);
  const primeiro = cartoes(p, '2026-12-07').first();
  assert.equal(await primeiro.getAttribute('data-marca'), 'ok');
  assert.equal(await primeiro.getAttribute('aria-label'), '09:00, Resumo do dia, Revy, Ana, Hoje, segunda, 7 de dezembro, Entregue');
  assert.equal(await primeiro.locator('.rt-rosto').getAttribute('src'), '/personagens/revy-rosto.png');
  assert.equal(await cartoes(p, '2026-12-07').last().getAttribute('data-marca'), null, 'o que ainda vai rodar fica sem marca');
  const xs = await p.locator('.rt-coluna').evaluateAll((ns) => ns.map((n) => n.getBoundingClientRect()).map((b) => [b.top, b.width]));
  assert.ok(xs.every(([y, w]) => Math.abs(y - xs[0][0]) < 1 && Math.abs(w - xs[0][1]) < 1), 'colunas iguais, na mesma linha');
});

test('face is routine agent\'s, any agent; vanished agent goes to Revy', opcoes, async (t) => {
  const { p } = await abrir(t, {
    agentes: { jardineiro: { nome: 'Jardineiro', personagem: 'vendas' }, torto: { nome: 'Torto', personagem: '"><img src=x>' } },
    crons: [{ id: 'a', pessoa: 'ana', agente: 'jardineiro', nome: 'Regar', horario: '0 15 * * *', pedido: 'x' }, { id: 'b', pessoa: 'ana', agente: 'sumiu', nome: 'Órfã', horario: '0 16 * * *', pedido: 'x' }, { id: 'c', pessoa: 'ana', agente: 'torto', nome: 'Torta', horario: '0 17 * * *', pedido: 'x' }], log: [],
  });
  assert.deepEqual(await cartoes(p, '2026-12-07').locator('.rt-rosto').evaluateAll((ns) => ns.map((n) => n.getAttribute('src'))), ['vendas', 'revy', 'revy'].map((x) => `/personagens/${x}-rosto.png`));
  assert.match(await cartoes(p, '2026-12-07').first().getAttribute('aria-label'), /Jardineiro/);
});

test('Week on notebook screen: face does not cover time', opcoes, async (t) => {
  const { p } = await abrir(t);
  for (const width of [820, 1180, 1280, 1340, 1366, 1440]) {
    await p.setViewportSize({ width, height: 800 });
    const folga = await p.locator('.rt-coluna .rt-cartao').evaluateAll((ns) => Math.min(...ns.map((n) => { const r = document.createRange(); r.selectNodeContents(n.querySelector('time')); return n.querySelector('.rt-rosto').getBoundingClientRect().left - r.getBoundingClientRect().right; })));
    assert.ok(folga >= 0, `${width}: a hora entra ${-folga}px no rosto`);
  }
});

test('moving: arrows by week, Today returns; past day shows what ran, failure marked', opcoes, async (t) => {
  const { p } = await abrir(t);
  await p.click('#rt-antes');
  assert.equal(await titulo(p), 'Nov – Dez 2026');
  assert.deepEqual(await nomes(cartoes(p, '2026-12-05')), ['18:00 r2']);
  assert.equal(await cartoes(p, '2026-12-05').getAttribute('data-marca'), 'falha');
  assert.equal(await cartoes(p, '2026-12-06').getAttribute('data-marca'), 'ok');
  assert.equal(await cartoes(p, '2026-12-03').count(), 0, 'sem registro, o dia que passou não inventa execução');
  await p.click('#rt-hoje');
  assert.equal(await p.locator('.rt-coluna[data-hoje]').count(), 1);
  await p.keyboard.press('ArrowRight');
  assert.equal(await p.locator('.rt-coluna').first().getAttribute('data-dia'), '2026-12-14');
});

test('Day: day strip swaps day, three parts full width, next marked, "Livre" on empty', opcoes, async (t) => {
  const { p } = await abrir(t);
  await p.click('.rt-vistas [data-vista=dia]');
  // With mouse still over, chosen view name reads.
  const cores = await p.locator('.rt-vistas [data-vista=dia]').evaluate((n) => [getComputedStyle(n).color, getComputedStyle(n).backgroundColor]);
  assert.notEqual(cores[0], cores[1]);
  assert.deepEqual(await p.locator('.rt-parte h3').allTextContents(), ['Manhã', 'Tarde', 'Noite']);
  assert.equal(await p.locator('.rt-cartao[data-proximo]').getAttribute('data-rotina'), 'r4');
  const larguras = await p.evaluate(() => [document.querySelector('.rt-partes').getBoundingClientRect().right, document.querySelector('.rt-barra').getBoundingClientRect().right]);
  assert.ok(Math.abs(larguras[0] - larguras[1]) < 1, `sem vazio à direita: ${larguras}`);
  await p.click('.rt-dia[data-dia="2026-12-12"]');
  assert.equal(await p.locator('.rt-dia[aria-pressed=true]').getAttribute('data-dia'), '2026-12-12');
  assert.deepEqual(await p.locator('.rt-livre').allTextContents(), ['Livre', 'Livre']);
  assert.equal(await p.evaluate(() => document.activeElement.dataset.dia), '2026-12-12', 'o foco fica no dia');
  await p.keyboard.press('ArrowRight');
  assert.equal(await p.locator('.rt-dia[aria-pressed=true]').getAttribute('data-dia'), '2026-12-13');
});

test('Month: starts right Monday, faces without repeat, failure marked, click opens Day', opcoes, async (t) => {
  const { p } = await abrir(t, { crons: CRONS_MUITOS, log: LOG_MUITOS, agentes: AGENTES_MUITOS });
  await p.click('.rt-vistas [data-vista=mes]');
  assert.equal(await p.locator('.rt-quadro').count(), 31);
  assert.equal(await p.locator('.rt-mes>i').count(), 1, '1º de dezembro de 2026 é terça');
  const amanha = p.locator('.rt-quadro[data-dia="2026-12-08"]');
  assert.equal(await amanha.locator('.rt-rosto').count(), 3);
  assert.equal(await amanha.locator('em').textContent(), '+4');
  assert.equal(await p.locator('.rt-quadro[data-dia="2026-12-04"]').getAttribute('data-falhou'), '');
  await p.click('#rt-depois');
  assert.equal(await titulo(p), 'Janeiro 2027');
  await p.click('.rt-quadro[data-dia="2027-01-06"]');
  assert.equal(await p.locator('.rt-vistas [aria-pressed=true]').textContent(), 'Dia');
  assert.equal(await p.locator('.rt-dia[aria-pressed=true]').getAttribute('data-dia'), '2027-01-06');
});

test('many same day: Week shows 5 and "+N mais", opening Day with all', opcoes, async (t) => {
  const { p } = await abrir(t, { crons: CRONS_MUITOS, log: LOG_MUITOS, agentes: AGENTES_MUITOS });
  const coluna = p.locator('.rt-coluna[data-dia="2026-12-08"]');
  assert.equal(await coluna.locator('.rt-cartao').count(), 5);
  const resto = Number((await coluna.locator('.rt-mais').textContent()).match(/\d+/)[0]);
  await coluna.locator('.rt-mais').click();
  assert.equal(await p.locator('.rt-partes .rt-cartao').count(), 5 + resto);
  assert.equal(await semRolagem(p), true);
});

test('no set time: all day, when something happens, disabled and unreadable time have place', opcoes, async (t) => {
  const fila = filaEmMemoria();
  await itemNaFila(fila, 'x#530', { ...PR }, 'falhou', Date.parse('2026-12-07T13:30:00.000Z'), 'entrega falhou');
  const { p } = await abrir(t, { modulos: MOD_EVENTO, fila, log: LOG_EVENTO, crons: [...CRONS, EVENTO, { ...EVENTO, id: 'ev2', nome: 'Parada', ligada: false }, { id: 'ruim', pessoa: 'ana', nome: 'Ruim', horario: 'quebrado', pedido: 'x' }] });
  assert.deepEqual(await p.locator('#rt-faixas h2').allTextContents(), ['O dia todo', 'Sem horário', 'Quando algo acontece', 'Desligadas']);
  const pilula = (id) => p.locator(`.rt-pilula[data-rotina="${id}"]`);
  assert.equal(await pilula('r3').getAttribute('data-falhou'), '');
  assert.equal(await pilula('ev').locator('em').textContent(), 'Falhou, hoje 10:30');
  assert.equal(await pilula('r5').locator('em').textContent(), 'Todo dia, às 12:00');
  assert.equal(await pilula('ruim').locator('em').textContent(), 'Horário inválido');
  assert.equal(await p.locator('.rt-cartao[data-rotina=r5], .rt-cartao[data-rotina=r3]').count(), 0);
});

test('event routines only: no calendar; with their module off, not shown', opcoes, async (t) => {
  const a = await abrir(t, { modulos: MOD_EVENTO, crons: [EVENTO], log: [] });
  assert.equal(await a.p.locator('#calendario').isVisible(), false);
  assert.equal(await a.p.locator('.rt-pilula').count(), 1);
  const b = await abrir(t, { crons: [...CRONS, EVENTO] });
  assert.equal(await b.p.locator('.rt-pilula[data-rotina=ev]').count(), 0);
});

test('390 px: week opens on today and scrolls inside; nothing past screen and names whole', opcoes, async (t) => {
  const { p } = await abrir(t, { largura: 390, agora: Date.parse('2026-12-10T15:00:00Z'), crons: [...CRONS_UMA_PESSOA, ...CRONS_MUITOS], agentes: AGENTES_MUITOS });
  const x = await p.locator('.rt-coluna[data-hoje]').evaluate((n) => n.getBoundingClientRect().left);
  assert.ok(x >= 0 && x < 60, `hoje na borda esquerda: ${x}`);
  assert.equal(await semRolagem(p), true);
  for (const n of await p.locator('.rt-cartao-nome').evaluateAll((ns) => ns.map((e) => [e.textContent, e.scrollWidth <= e.clientWidth, getComputedStyle(e).textOverflow]))) assert.ok(n[1] && n[2] !== 'ellipsis', n[0]);
  for (const v of ['dia', 'mes']) { await p.click(`.rt-vistas [data-vista=${v}]`); assert.equal(await semRolagem(p), true, v); }
  assert.equal(await p.locator('.rt-quadro').evaluateAll((ns) => ns.every((n) => n.scrollWidth <= n.clientWidth)), true, 'os rostos cabem no dia do mês');
});

test('New routine: one agent goes straight to conversation; more, asks who does', opcoes, async (t) => {
  const a = await abrir(t);
  await a.p.click('#nova-rotina'); await a.p.waitForURL(/\/conversa/);
  const b = await abrir(t, { agentes: { jardineiro: { nome: 'Jardineiro', personagem: 'vendas' } } });
  await b.p.click('#nova-rotina');
  assert.deepEqual(await b.p.locator('#quem a').evaluateAll((ns) => ns.map((n) => [n.textContent, n.getAttribute('href')])), [['Revy', '/conversa?criar=rotina'], ['Jardineiro', '/conversa?agente=jardineiro&criar=rotina']]);
  await b.p.keyboard.press('Escape');
  assert.equal(await b.p.evaluate(() => document.activeElement.id), 'nova-rotina');
  await b.p.click('#nova-rotina'); await b.p.locator('#quem a').last().click();
  await b.p.locator('#criar-titulo', { hasText: 'Nova rotina' }).waitFor({ state: 'visible' });
  assert.match(await b.p.locator('#cabeca-agente').textContent(), /Jardineiro/);
});

test('empty and read error', opcoes, async (t) => {
  const a = await abrir(t, { crons: null });
  assert.equal(await a.p.locator('#rotinas-vazio').isVisible(), true);
  assert.equal(await a.p.locator('#calendario').isVisible(), false);
  const b = await abrir(t, { rotas: { '**/api/rotinas': { status: 500, contentType: 'application/json', body: '{"erro":"x"}' } } });
  assert.equal(await b.p.locator('#rotinas-erro').getAttribute('role'), 'alert');
  assert.equal(await b.p.locator('#rotinas-erro h2').textContent(), 'Não consegui ler as rotinas agora.');
  assert.equal(await b.p.locator('#calendario').isVisible(), false);
  await b.p.unroute('**/api/rotinas'); await b.p.click('#rotinas-tentar');
  await b.p.locator('.rt-cartao').first().waitFor();
});

test('person-written name is text, never HTML; reduced motion without transition', opcoes, async (t) => {
  const { p } = await abrir(t, { crons: [{ id: 'a', pessoa: 'ana', nome: '<img src=x onerror=alert(1)>', horario: '0 15 * * *', pedido: 'x' }], log: [] });
  assert.equal(await cartoes(p, '2026-12-07').locator('.rt-cartao-nome').textContent(), '<img src=x onerror=alert(1)>');
  assert.equal(await p.locator('.rt-cartao-nome img').count(), 0);
  await cartoes(p, '2026-12-07').click();
  assert.equal(await p.evaluate(() => [...document.querySelectorAll('main *')].every((n) => getComputedStyle(n).transitionDuration.split(',').every((d) => d.trim() === '0s'))), true);
});

for (const [largura, escuro] of [[1440, false], [1440, true], [1920, false], [390, false], [390, true]]) {
  test(`photos ${largura} ${escuro ? 'escuro' : 'claro'}`, { skip: !CHROME || !FOTOS }, async (t) => {
    mkdirSync(FOTOS, { recursive: true });
    for (const [quantos, o] of [['poucos', { agentes: AGENTES_MUITOS, crons: CRONS_MUITOS.slice(0, 5), log: LOG_MUITOS }], ['muitos', { agentes: AGENTES_MUITOS, crons: CRONS_MUITOS, log: LOG_MUITOS }]]) {
      const { p } = await abrir(t, { largura, escuro, ...o }), foto = (n) => p.screenshot({ path: join(FOTOS, `${n}-${quantos}-${largura}-${escuro ? 'escuro' : 'claro'}.png`), fullPage: largura === 390 });
      for (const v of ['semana', 'dia', 'mes']) { await p.click(`.rt-vistas [data-vista=${v}]`); await imagens(p); await foto(v); }
      if (quantos === 'muitos') continue;
      await p.click('.rt-vistas [data-vista=semana]'); await p.locator('[data-rotina=trabalho]').first().click(); await imagens(p); await foto('rotina');
      await p.click('#dias [data-semana="6"]'); await foto('mudando');
      await p.click('#desfazer'); await p.click('#ligada'); await p.locator('#cena[data-desligada]').waitFor(); await foto('desligada');
    }
    const v = await abrir(t, { largura, escuro, crons: null }); await imagens(v.p); await v.p.screenshot({ path: join(FOTOS, `vazio-${largura}-${escuro ? 'escuro' : 'claro'}.png`) });
  });
}

test('address-asked routine not yet in stored opens when network answers', opcoes, async (t) => {
  const { p, url } = await abrir(t);
  // What stayed from last visit, without r1: as before it was created.
  await p.waitForFunction(async () => { for (const n of await caches.keys()) if (n.startsWith('painel-v1-dados-') && await (await caches.open(n)).match('/api/rotinas')) return true; return false; });
  await p.evaluate(async () => {
    for (const n of await caches.keys()) {
      if (!n.startsWith('painel-v1-dados-')) continue;
      const cache = await caches.open(n), d = await (await cache.match('/api/rotinas')).json();
      d.rotinas = d.rotinas.filter((x) => x.id !== 'r1');
      await cache.put('/api/rotinas', new Response(JSON.stringify(d), { headers: { 'content-type': 'application/json' } }));
    }
  });
  await p.goto(url + '/rotinas?id=r1');
  await p.locator('#rotina #nome').waitFor();
  assert.equal(new URL(p.url()).search, '?id=r1');
});
