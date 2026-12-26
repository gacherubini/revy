// Sidebar (sections, collapse, drawer on phone) and person big menu, on real server (owner and collaborator).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { encontrarChrome } from '../../ops/files/files.mjs';
import { relativo } from '../../ops/common/paths.mjs';
import { definirSenha } from '../../ops/people/password.mjs';
import { criarServidor } from './server.mjs';

const CHROME = encontrarChrome();
// One Chrome per file and one context per test: opening Chrome per test was good part of check time.
let navegador;
test.after(async () => { await navegador?.close(); });

async function subir(t, viewport = { width: 1280, height: 900 }) {
  const raiz = await mkdtemp(join(tmpdir(), 'trilho-')); t.after(() => rm(raiz, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
  await mkdir(join(raiz, 'config'), { recursive: true }); await mkdir(join(raiz, 'estado'), { recursive: true });
  await writeFile(join(raiz, relativo.pessoas), JSON.stringify({ ana: { dono: true } }));
  definirSenha(raiz, 'ana', 'senha-da-ana-123');
  const s = criarServidor({ raiz, agora: () => Date.now(), buscar: async () => ({ json: async () => ({}) }) });
  await new Promise(r => s.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${s.address().port}`;
  const entrada = await fetch(url + '/entrar', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ usuario: 'ana', senha: 'senha-da-ana-123' }) });
  const [nome, valor] = entrada.headers.get('set-cookie').split(';')[0].split('=');
  navegador ??= await chromium.launch({ executablePath: CHROME, headless: true });
  const ctx = await navegador.newContext({ viewport }); t.after(async () => { await ctx.close(); s.closeAllConnections(); await new Promise(r => s.close(r)); });
  await ctx.addCookies([{ name: nome, value: valor, url }]);
  const p = await ctx.newPage(); await p.goto(url + '/');
  return p;
}

test('owner: bar with three sections; sun/moon on their card and short menu, in order', { skip: !CHROME, timeout: 60000 }, async t => {
  const p = await subir(t);
  assert.deepEqual(await p.locator('#trilho a').evaluateAll(a => a.map(x => x.dataset.s)), ['equipe', 'conexoes', 'mapa']);
  // Theme swaps by card button, without opening menu.
  const antes = await p.evaluate(() => document.documentElement.dataset.theme);
  await p.click('.sb-cartao [data-tema]');
  assert.notEqual(await p.evaluate(() => document.documentElement.dataset.theme), antes);
  assert.equal(await p.locator('#eu-menu').isVisible(), false);
  await p.click('#eu-botao');
  assert.deepEqual(await p.locator('#eu-menu a:visible').evaluateAll(a => a.map(x => x.getAttribute('href'))), ['/perfil', '/pessoas', '/projetos', '/memoria', '/ajustes', '/configuracoes', '/vps', '/monitor']);
  assert.equal(await p.locator('#eu-menu [data-tema]').count(), 0);
  assert.equal(await p.locator('#fab-conversa').count(), 0);
  const caixa = await p.locator('#eu-menu').boundingBox();
  assert.ok(caixa.y >= 0 && caixa.y + caixa.height <= 900, 'o menu cabe na tela');
});

test('shortcuts of New chat and of the steps window: ⌘ on a Mac, Ctrl on other systems', { skip: !CHROME, timeout: 60000 }, async t => {
  const p = await subir(t), button = p.locator('#sb-nova');
  for (const [platform, key, aria] of [['Win32', 'Ctrl', 'Control+K'], ['MacIntel', '⌘', 'Meta+K']]) {
    await p.addInitScript((name) => Object.defineProperty(navigator, 'platform', { get: () => name, configurable: true }), platform);
    await p.reload();
    await button.locator('kbd', { hasText: `${key} K` }).waitFor();
    assert.deepEqual([await button.getAttribute('title'), await button.getAttribute('aria-keyshortcuts')], [`Nova conversa (${key} K)`, aria], platform);
    const search = await p.evaluate(async () => {
      const [{ traceHtml }, { montarTrace }] = await Promise.all([import('/trace-dialog.mjs'), import('/trace.mjs')]);
      return new DOMParser().parseFromString(traceHtml(montarTrace({ passos: [{ rotulo: 'Lendo arquivos', ms: 900, ok: true, ini: 100 }] })), 'text/html').querySelector('.tr-busca kbd').textContent;
    });
    assert.equal(search, `${key} F`, platform);
  }
});

test('PC: bar touches left edge top to bottom, at most 272 px, content makes room only for it', { skip: !CHROME, timeout: 60000 }, async t => {
  const p = await subir(t, { width: 1440, height: 900 });
  const barra = await p.locator('#sb').boundingBox();
  assert.deepEqual([barra.x, barra.y, barra.height], [0, 0, 900]);
  assert.ok(barra.width <= 272, `barra fina (${barra.width} px)`);
  assert.equal(await p.locator('.trilho, .eu').count(), 0, 'sem trilho flutuante nem avatar solto');
  const titulo = await p.locator('h1').first().boundingBox();
  assert.ok(titulo.x >= barra.width, `o conteúdo começa depois da barra (${titulo.x})`);
  const sino = await p.locator('#notif-botao').boundingBox();
  assert.ok(sino.x + sino.width > 1440 - 20 && sino.y < 20, 'o sino segue no canto de cima, à direita');
});

// As approved mockup: conversation is plain, no glass frame or hexagon mesh, going from bar to window edges.
test('conversation: no frame or grid, against bar and edges; A− / A+ stays outside bell and drawer button', { skip: !CHROME, timeout: 60000 }, async t => {
  for (const [largura, altura] of [[1440, 900], [390, 844]]) {
    const p = await subir(t, { width: largura, height: altura });
    await p.goto(new URL(p.url()).origin + '/conversa');
    await p.waitForTimeout(300);
    // This server has no agent, so notice line shows on top; it is passing and left out of measure.
    await p.evaluate(() => { document.getElementById('mensagem-status').hidden = true; });
    const barra = largura > 760 ? (await p.locator('#sb').boundingBox()).width : 0;
    const area = await p.locator('#workspace').boundingBox();
    assert.deepEqual([area.x, area.y, area.x + area.width, area.y + area.height].map(Math.round), [Math.round(barra), 0, largura, altura], `${largura}: a conversa encosta na barra e nas bordas`);
    const estilo = await p.evaluate(() => ({ malha: getComputedStyle(document.body).backgroundImage, borda: getComputedStyle(document.getElementById('workspace')).borderTopWidth }));
    assert.deepEqual(estilo, { malha: 'none', borda: '0px' }, `${largura}: sem malha nem moldura`);
    // On phone A− / A+ lives in settings drawer (agent name needs place); drawer button stays on top.
    const tam = await p.locator(largura <= 520 ? '#ajustes' : '#tamanho').boundingBox(), sino = await p.locator('#notif-botao').boundingBox();
    if (largura <= 520) assert.equal(await p.locator('#tamanho').isVisible(), false);
    const cruza = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
    assert.ok(!cruza(tam, sino), `${largura}: o A− / A+ fica sob o sino`);
    if (largura <= 760) assert.ok(!cruza(tam, await p.locator('#sb-abrir').boundingBox()), 'o A− / A+ fica sob o botão da gaveta');
  }
});

test('collapsing leaves icon strip, applies to other pages, returns same on reload; same top button reopens', { skip: !CHROME, timeout: 60000 }, async t => {
  const p = await subir(t, { width: 1440, height: 900 });
  const centros = async () => p.locator('#trilho a:visible svg, .sb-marca svg, #sb-nova svg').evaluateAll(l => l.map(e => { const r = e.getBoundingClientRect(); return Math.round(r.x + r.width / 2); }));
  const antes = await centros();
  assert.equal(new Set(antes).size, 1, `logo, + e ícones das seções na mesma coluna (${antes})`);
  await p.click('#sb-recolher');
  assert.equal(await p.getAttribute('#sb-recolher', 'aria-expanded'), 'false');
  assert.equal(await p.getAttribute('#sb-recolher', 'aria-label'), 'Abrir a barra');
  assert.deepEqual(await centros(), antes, 'os ícones não saem do lugar ao recolher');
  await p.goto(new URL(p.url()).origin + '/mapa');
  // Already at first paint: class comes from theme.js, in <head>.
  assert.equal(await p.evaluate(() => document.documentElement.classList.contains('sb-fechada')), true);
  const faixa = await p.locator('#sb').boundingBox();
  assert.ok(faixa.width >= 56 && faixa.width <= 72, `faixa de ícones (${faixa.width} px)`);
  assert.equal(await p.locator('#sb-abrir').isVisible(), false, 'no computador não há botão solto no canto');
  assert.equal(await p.locator('#trilho a[data-s=mapa]').getAttribute('title'), 'Mapa');
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await p.click('#sb-recolher');
  assert.ok((await p.locator('#sb').boundingBox()).width > 200);
  await p.reload();
  assert.equal(await p.evaluate(() => document.documentElement.classList.contains('sb-fechada')), false);
  assert.equal(await p.getAttribute('#sb-recolher', 'aria-expanded'), 'true');
});

test('phone 390x844: bar is drawer, opened by corner button, closed by backdrop, no side scroll', { skip: !CHROME, timeout: 60000 }, async t => {
  const p = await subir(t, { width: 390, height: 844 });
  assert.equal(await p.locator('#sb').isVisible(), false);
  await p.click('#sb-abrir');
  await p.waitForTimeout(350);
  assert.equal(await p.locator('#sb').isVisible(), true);
  assert.deepEqual(await p.locator('#trilho a').evaluateAll(a => a.map(x => x.dataset.s)), ['equipe', 'conexoes', 'mapa']);
  await p.click('#eu-botao');
  await p.locator('#eu-menu:not([hidden])').waitFor();
  const menu = await p.locator('#eu-menu').boundingBox();
  assert.ok(menu.x >= 0 && menu.x + menu.width <= 390 && menu.y >= 0 && menu.y + menu.height <= 844, 'o menu cabe na tela');
  await p.keyboard.press('Escape');
  await p.mouse.click(370, 400);
  await p.waitForTimeout(350);
  assert.equal(await p.locator('#sb').isVisible(), false);
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
});

test('phone 390x844: drawer has sections, agents and person at foot; X closes, focus returns to corner button', { skip: !CHROME, timeout: 60000 }, async t => {
  const p = await subir(t, { width: 390, height: 844 });
  await p.click('#sb-abrir');
  await p.waitForTimeout(350);
  assert.equal(await p.getAttribute('#sb-abrir', 'aria-expanded'), 'true');
  await p.locator('#sb-lista .sb-ag').first().waitFor();
  assert.equal(await p.locator('#sb-lista .sb-ag').first().getAttribute('data-id'), 'revy');
  const barra = await p.locator('#sb').boundingBox(), eu = await p.locator('#eu-botao').boundingBox();
  assert.ok(barra.x === 0 && barra.width < 390, 'a gaveta encosta na esquerda e deixa o fundo à mostra');
  assert.ok(eu.y + eu.height <= 844, 'a pessoa fica no pé, dentro da tela');
  await p.click('#sb-fechar');
  await p.waitForTimeout(350);
  assert.equal(await p.locator('#sb').isVisible(), false);
  assert.equal(await p.getAttribute('#sb-abrir', 'aria-expanded'), 'false');
  assert.equal(await p.evaluate(() => document.activeElement?.id), 'sb-abrir');
});

test('phone 390x844: every page, nothing scrolls sideways, bell top right and drawer button left', { skip: !CHROME, timeout: 120000 }, async t => {
  const p = await subir(t, { width: 390, height: 844 });
  const origem = new URL(p.url()).origin;
  for (const caminho of ['/', '/conversa', '/conexoes', '/mapa', '/projetos', '/memoria', '/pessoas', '/perfil', '/whatsapp', '/vps']) {
    await p.goto(origem + caminho);
    await p.waitForTimeout(300);
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${caminho}: rola para o lado`);
    const sino = await p.locator('#notif-botao').boundingBox(), abrir = await p.locator('#sb-abrir').boundingBox();
    assert.ok(sino.x + sino.width > 390 - 16 && sino.y < 16, `${caminho}: sino fora do canto (${sino.x}, ${sino.y})`);
    assert.ok(abrir.x < 16 && abrir.y < 16, `${caminho}: botão da gaveta fora do canto`);
  }
  // VPS screen starts below two top buttons and goes to bottom: without old bottom bar gap.
  const vps = await p.locator('.vps').boundingBox(), abrir = await p.locator('#sb-abrir').boundingBox();
  assert.ok(vps.y >= abrir.y + abrir.height, `a tela da VPS fica embaixo do botão da gaveta (${vps.y})`);
  assert.ok(844 - (vps.y + vps.height) <= 12, `a tela da VPS vai até o pé (${vps.y + vps.height})`);
});

test('profile menu: opened by mouse, Esc closes and focus returns; with focus outside too', { skip: !CHROME, timeout: 60000 }, async t => {
  const p = await subir(t);
  await p.click('#eu-botao');
  await p.locator('#eu-menu:not([hidden])').waitFor();
  await p.keyboard.press('Escape');
  assert.equal(await p.locator('#eu-menu').isHidden(), true, 'Esc com o foco no botão fecha');
  assert.equal(await p.getAttribute('#eu-botao', 'aria-expanded'), 'false');
  assert.equal(await p.evaluate(() => document.activeElement?.id), 'eu-botao');
  await p.click('#eu-botao');
  await p.locator('#eu-menu:not([hidden])').waitFor();
  await p.evaluate(() => document.activeElement.blur());
  await p.keyboard.press('Escape');
  assert.equal(await p.locator('#eu-menu').isHidden(), true, 'Esc com o foco na página fecha');
  assert.equal(await p.evaluate(() => document.activeElement?.id), 'eu-botao');
  // By keyboard, inside menu, same.
  await p.focus('#eu-botao'); await p.keyboard.press('ArrowDown');
  await p.locator('#eu-menu:not([hidden])').waitFor();
  await p.keyboard.press('Escape');
  assert.equal(await p.locator('#eu-menu').isHidden(), true);
  assert.equal(await p.evaluate(() => document.activeElement?.id), 'eu-botao');
});

test('? opens the shortcuts, Esc closes and focus returns; typed in a field it is only a character', { skip: !CHROME, timeout: 60000 }, async t => {
  for (const [dark, width, height] of [[false, 1280, 900], [true, 1280, 900], [true, 390, 844]]) {
    const p = await subir(t, { width, height }), dialog = p.locator('dialog.at');
    const mistakes = []; p.on('pageerror', (e) => mistakes.push(e.message));
    await p.evaluate((theme) => { document.documentElement.dataset.theme = theme; }, dark ? 'dark' : 'light');
    if (width > 760) await p.focus('#sb-nova'); else await p.focus('#sb-abrir');
    const before = await p.evaluate(() => document.activeElement.id);
    await p.keyboard.press('?');
    await dialog.waitFor();
    assert.equal(await dialog.locator('section').count(), 5);
    assert.match(await dialog.locator('dl > div').first().innerText(), /(Ctrl|⌘)\s*(Command)?\s*K\s*Nova conversa/);
    assert.equal(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth), true, 'nothing scrolls sideways');
    if (process.env.SHORTCUT_PHOTOS) await p.screenshot({ path: join(process.env.SHORTCUT_PHOTOS, `shortcuts-${dark ? 'dark' : 'light'}-${width}.png`) });
    await p.keyboard.press('?');
    assert.equal(await dialog.count(), 1, 'a second ? does not open another');
    await p.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    assert.equal(await p.evaluate(() => document.activeElement.id), before);
    assert.deepEqual(mistakes, []);
  }
  const p = await subir(t);
  await p.goto(new URL(p.url()).origin + '/memoria');
  await p.locator('#mem-novo:enabled').waitFor();
  await p.locator('#mem-novo').pressSequentially('tudo certo?');
  await p.waitForTimeout(300);
  assert.equal(await p.locator('#mem-novo').inputValue(), 'tudo certo?');
  assert.equal(await p.locator('dialog.at').count(), 0);
});
