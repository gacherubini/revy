// Monitor in browser, with real server and invented answers of monitor-fixture.mjs: who sees, move
// (was Settings tab), tabs and filters in address, chart by mouse and keyboard, errors and steps.
// FOTOS=<folder> keeps screenshots.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { encontrarChrome } from '../../ops/files/files.mjs';
import { arquivoPessoas } from '../../ops/common/paths.mjs';
import { definirSenha } from '../../ops/people/password.mjs';
import { criarServidor } from './server.mjs';
import { traduzirFrase, traduzirResposta } from './language.mjs';
import { AGORA, ESTADO, erros, errosSemBanco, monitor, SEM_BANCO, TURNOS, VAZIO } from './monitor-fixture.mjs';

const CHROME = encontrarChrome();
const sem = { skip: CHROME ? false : 'sem Chrome nesta máquina' };
let navegador;
test.after(async () => { await navegador?.close(); });

async function servidor(t, { idioma = 'pt' } = {}) {
  const raiz = await mkdtemp(join(tmpdir(), 'monitor-tela-')); t.after(() => rm(raiz, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  await mkdir(join(raiz, 'config'), { recursive: true }); await mkdir(join(raiz, 'estado'), { recursive: true }); await writeFile(join(raiz, '.env'), '');
  await writeFile(join(raiz, 'config', 'cliente.json'), JSON.stringify({ idioma, modulos: { pessoas: true, rotinas: true } }));
  const en = idioma === 'en';
  // Dona Horta was created by person: screen does not know her name.
  await writeFile(join(raiz, 'config', 'agentes.json'), JSON.stringify({ agentes: { revy: { nome: 'Revy' }, desenvolvedor: { nome: en ? 'Developer' : 'Desenvolvedor', personagem: 'trabalho' }, divulgacao: { nome: en ? 'Promotion' : 'Divulgação', personagem: 'divulgacao' }, horta: { nome: 'Dona Horta', personagem: 'saude' } } }));
  await writeFile(arquivoPessoas(raiz), JSON.stringify({ bruno: { dono: true, nome: 'Bruno Lima' }, clara: { dono: true, nome: 'Clara Souza' } }));
  definirSenha(raiz, 'bruno', 'senha-do-bruno-123');
  const s = criarServidor({ raiz, senha: 'x', env: {}, sincronizar: () => ({ status: 'ok' }), pausaSync: 0, uso: { listar: async () => [] }, buscar: async () => ({ json: async () => ({}) }) });
  await new Promise((r) => s.listen(0, '127.0.0.1', r)); t.after(() => { s.closeAllConnections(); return new Promise((r) => s.close(r)); });
  const url = `http://127.0.0.1:${s.address().port}`;
  const e = await fetch(url + '/entrar', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ usuario: 'bruno', senha: 'senha-do-bruno-123' }) });
  const cookie = e.headers.get('set-cookie').split(';')[0];
  return { raiz, url, cookie, ler: (rota) => fetch(url + rota, { headers: { cookie }, redirect: 'manual' }) };
}

// On Monitor routes server only translates `erro`: tool name, reason and title go as is, screen translates.
const soOErro = (v) => JSON.parse(JSON.stringify(v), (k, x) => (k === 'erro' && typeof x === 'string' ? traduzirFrase('en', x) : x));

// `mock` swaps a route answer: gets query and returns JSON (or { status, json }).
async function subir(t, { idioma = 'pt', largura = 1440, altura = 900, tema = 'light', rota = '/monitor', mock = {} } = {}) {
  const { url, cookie } = await servidor(t, { idioma }), [name, value] = cookie.split('=');
  navegador ??= await chromium.launch({ executablePath: CHROME, headless: true });
  const ctx = await navegador.newContext({ viewport: { width: largura, height: altura }, reducedMotion: 'reduce', serviceWorkers: 'block' }); t.after(() => ctx.close());
  await ctx.addCookies([{ name, value, url }]);
  await ctx.addInitScript((tm) => { try { localStorage.setItem('revy-tema', tm); } catch {} }, tema);
  const pedidos = [], outros = [];
  await ctx.route(/\/api\/(monitor|estado)/, async (r) => {
    const u = new URL(r.request().url()), q = Object.fromEntries(u.searchParams); pedidos.push(u.pathname + u.search);
    const v = mock[u.pathname] ? await mock[u.pathname](q) : u.pathname === '/api/estado' ? ESTADO : u.pathname === '/api/monitor' ? monitor({ ...q, periodo: Number(q.periodo) })
      : u.pathname === '/api/monitor/erros' ? erros(q) : TURNOS[q.id] ?? { status: 404, json: { erro: 'Não achei esta resposta.' } };
    if (v.abortar) return r.abort(); // the connection drops: the browser gets no response at all
    if (v.status) return r.fulfill(v);
    return r.fulfill({ json: idioma !== 'en' ? v : u.pathname === '/api/estado' ? traduzirResposta('en', u.pathname, v) : soOErro(v) });
  });
  ctx.on('request', (r) => { if (r.method() !== 'GET') outros.push(`${r.method()} ${new URL(r.url()).pathname}`); });
  const p = await ctx.newPage(); p.erros = []; p.pedidos = pedidos; p.outros = outros; p.url0 = url;
  p.on('pageerror', (x) => p.erros.push(x.message));
  p.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && p.erros.push(m.text()));
  await p.clock.setFixedTime(new Date(AGORA));
  await p.goto(url + rota);
  return p;
}
const pronta = (p, aba = 'geral') => p.locator({ geral: '#mo-geral > :last-child', erros: '#mo-erros > :last-child' }[aba] ?? '#mo-estado .aj-cartao .aj-linha').first().waitFor();
const rota = (p) => p.evaluate(() => location.pathname + location.search);
const sobra = (p) => p.evaluate(() => { const m = document.querySelector('.aj'); return Math.max(m.scrollWidth - m.clientWidth, document.documentElement.scrollWidth - innerWidth); });
const foto = async (p, nome, o = {}) => { if (process.env.FOTOS) await p.screenshot({ path: join(process.env.FOTOS, `${nome}.png`), ...o }); };

test('only owner opens Monitor: item last in person menu, stopped owner neither sees nor opens', async (t) => {
  const { raiz, ler } = await servidor(t);
  const r = await ler('/monitor'), html = await r.text();
  assert.equal(r.status, 200);
  assert.match(html, /<a [^>]*href="\/monitor"[^>]*data-s="monitor"[^>]*aria-current="page"[^>]*>[^\n]*Monitor<\/a>\n<hr>/);
  assert.doesNotMatch(html.match(/<nav class="sb-secoes[\s\S]*?<\/nav>/)[0], /monitor/i, 'fora das seções da barra');
  await writeFile(arquivoPessoas(raiz), JSON.stringify({ bruno: { agentes: ['horta'] }, clara: { dono: true } }));
  assert.equal((await ler('/monitor')).status, 302);
});

test('open menu: Monitor last item before Sign out, marked when page is it', sem, async (t) => {
  const p = await subir(t, { idioma: 'en' }); await pronta(p);
  await p.click('#eu-botao');
  const itens = p.locator('#eu-menu a:visible');
  assert.equal((await itens.last().textContent()).trim(), 'Monitor');
  assert.equal(await itens.last().getAttribute('aria-current'), 'page');
  assert.equal(await itens.last().getAttribute('role'), 'menuitem');
  assert.equal(await p.locator('#eu-menu a[data-s="monitor"] + hr').count(), 1);
  await foto(p, 'menu');
});

test('old address, in Settings, leads to Monitor; Settings lacks tab', sem, async (t) => {
  const p = await subir(t, { rota: '/ajustes' });
  await p.locator('.aj-folha .aj-cartao').first().waitFor();
  assert.equal(await p.locator('#aj-abas a[href="#monitor"], .aj-folha[data-aba="monitor"]').count(), 0);
  for (const [antigo, novo] of [['#monitor', '/monitor'], ['#monitor/consumo', '/monitor?aba=consumo'], ['#monitor/saude', '/monitor?aba=saude'], ['#monitor/erros', '/monitor?aba=erros'], ['#monitor/atividade', '/monitor?aba=atividade'], ['#monitor/"><x', '/monitor']]) {
    await p.goto(p.url0 + '/perfil'); await p.goto(p.url0 + '/ajustes' + antigo);
    await p.waitForURL((u) => u.pathname === '/monitor');
    assert.equal(await rota(p), novo, antigo);
  }
  // With Settings open, changing only # also goes.
  await p.goto(p.url0 + '/ajustes'); await p.locator('.aj-folha .aj-cartao').first().waitFor();
  await p.evaluate(() => { location.hash = '#monitor/saude'; });
  await p.waitForURL((u) => u.pathname === '/monitor');
  assert.equal(await rota(p), '/monitor?aba=saude');
});

test('Overview: sentence, four cards switching chart and /api/agentes faces', sem, async (t) => {
  const p = await subir(t); await pronta(p);
  assert.equal(await p.locator('.mo-frase p').textContent(), '26 de 437 respostas falharam, 24 delas na terça-feira, 22 de dezembro.');
  assert.deepEqual(await p.locator('.mo-tile > span').allTextContents(), ['Respostas', 'Tempo normal', 'Falharam', 'Gastos']);
  assert.equal(await p.locator('.mo-col').count(), 7);
  assert.equal(await p.locator('.mo-legenda').count(), 1);
  assert.equal(await p.locator('.mo-barras .mo-nome:has-text("Dona Horta") img').getAttribute('src').then((s) => /saude/.test(s)), true, 'o agente criado pela pessoa entra com o rosto dele');
  await p.click('[data-medida="falhas"]');
  assert.equal(await rota(p), '/monitor?medida=falhas');
  assert.equal(await p.locator('.mo-dois h2').first().textContent(), 'Falharam');
  assert.equal(await p.locator('[data-medida="falhas"]').getAttribute('aria-pressed'), 'true');
  assert.equal(await p.evaluate(() => document.activeElement.dataset.medida), 'falhas', 'o foco fica no cartão');
  assert.equal(await p.locator('.mo-legenda').count(), 0, 'uma série só não tem legenda');
  await p.click('[data-medida="tempo"]');
  assert.equal(await p.locator('.mo-grafico .mo-linha').count(), 1);
  assert.equal(p.pedidos.filter((x) => x.startsWith('/api/monitor')).length, 1, 'trocar a medida não vai à rede');
  assert.equal(await p.locator('.mo-etapas li').count(), 7, 'a fábrica aparece mesmo sem filtrar o Desenvolvedor');
  assert.deepEqual(p.erros, []);
});

test('clicking day filters screen and stays in address; again, × or other period removes filter', sem, async (t) => {
  const p = await subir(t); await pronta(p);
  await p.locator('.mo-col').nth(4).click();
  await p.locator('.mo-chip').waitFor();
  assert.equal(await rota(p), '/monitor?dia=2026-12-22');
  assert.equal(p.pedidos.at(-1), '/api/monitor?periodo=7&dia=2026-12-22');
  assert.equal(await p.locator('.mo-tile[data-medida="n"] strong').textContent(), '162');
  assert.equal(await p.locator('.mo-frase p').textContent(), '24 de 162 respostas falharam.');
  assert.equal(await p.locator('.mo-col').count(), 7, 'os outros dias seguem no gráfico');
  assert.equal(await p.locator('.mo-col.fora').count(), 6);
  await p.locator('.mo-col').nth(4).click();
  await p.locator('.mo-chip').waitFor({ state: 'detached' });
  assert.equal(await rota(p), '/monitor');
  await p.goto(p.url0 + '/monitor?dia=2026-12-22'); await p.locator('.mo-chip').click();
  await p.locator('.mo-chip').waitFor({ state: 'detached' });
  assert.equal(await rota(p), '/monitor');
  await p.locator('.mo-col').nth(4).click(); await p.locator('.mo-chip').waitFor();
  await p.click('[data-periodo="1"]'); await p.waitForFunction(() => document.querySelectorAll('.mo-col').length === 24);
  assert.equal(await rota(p), '/monitor?periodo=1');
  assert.equal(await p.locator('.mo-col[data-clica]').count(), 0, 'hora não filtra');
  assert.deepEqual(p.erros, []);
});

test('chart by keyboard: one tab stop, arrows, Home, End, Enter picks, Esc undoes; tooltip follows', sem, async (t) => {
  const p = await subir(t); await pronta(p);
  assert.equal(await p.locator('.mo-col[tabindex="0"]').count(), 1);
  await p.locator('.mo-col[tabindex="0"]').focus();
  const onde = () => p.evaluate(() => document.activeElement.dataset.i);
  await p.keyboard.press('End'); assert.equal(await onde(), '6');
  await p.keyboard.press('ArrowRight'); assert.equal(await onde(), '6');
  await p.keyboard.press('ArrowLeft'); await p.keyboard.press('ArrowLeft'); assert.equal(await onde(), '4');
  const dica = p.locator('.mo-dica.ve');
  assert.match(await dica.innerText(), /22 de dezembro\s+Respostas\s+162\s+Falharam\s+24\s+Tempo normal\s+5,3 s/);
  assert.match(await p.locator('.mo-col[data-i="4"]').getAttribute('aria-label'), /22 de dezembro.*162.*24/, 'quem ouve a tela recebe o mesmo que a dica mostra');
  await p.keyboard.press('Enter'); await p.locator('.mo-chip').waitFor();
  assert.equal(await onde(), '4', 'o foco fica na coluna escolhida');
  await p.keyboard.press('Escape'); await p.locator('.mo-chip').waitFor({ state: 'detached' });
  assert.equal(await onde(), '4');
  await p.keyboard.press('Home'); assert.equal(await onde(), '0');
  // On mouse, tooltip stays inside chart card, not covering cards above.
  await p.locator('.mo-col').nth(6).hover();
  const [d, g] = [await dica.boundingBox(), await p.locator('.mo-dois > .mo-cx').first().boundingBox()];
  assert.ok(d.y >= g.y && d.x >= g.x && d.x + d.width <= g.x + g.width, JSON.stringify({ d, g }));
  assert.deepEqual(p.erros, []);
});

test('Table shows same chart numbers, and back', sem, async (t) => {
  const p = await subir(t, { rota: '/monitor?periodo=30' }); await pronta(p);
  await p.click('[data-foco="tabela"]');
  assert.equal(await rota(p), '/monitor?periodo=30&ver=tabela');
  assert.equal(await p.locator('.mo-rola tbody tr').count(), 26, 'só dias com resposta');
  assert.deepEqual((await p.locator('.mo-rola tbody tr', { hasText: '22 de dezembro' }).locator('td').allTextContents()).slice(0, 3), ['162', '24', '5,3 s']);
  await p.click('[data-foco="tabela"]');
  assert.equal(await p.locator('.mo-grafico').count(), 1);
});

test('tabs by keyboard and address: tab and filters return with Back and link', sem, async (t) => {
  const p = await subir(t); await pronta(p);
  const aba = () => p.locator('#mo-abas [aria-selected="true"]').getAttribute('data-aba');
  await p.focus('#aba-geral');
  await p.keyboard.press('ArrowRight'); assert.equal(await aba(), 'erros');
  assert.equal(await p.evaluate(() => document.activeElement.id), 'aba-erros');
  await p.keyboard.press('End'); assert.equal(await aba(), 'atividade');
  assert.equal(await rota(p), '/monitor?aba=atividade');
  assert.equal(await p.locator('#mo-filtros').isVisible(), false, 'Atividade não tem período');
  await p.goBack(); assert.equal(await aba(), 'erros');
  assert.equal(await p.locator('#mo-abas [tabindex="0"]').count(), 1);
  await p.goto(p.url0 + '/monitor?aba=erros&periodo=30&agente=desenvolvedor&fonte=resposta'); await pronta(p, 'erros');
  assert.equal(p.pedidos.at(-1), '/api/monitor/erros?periodo=30&agente=desenvolvedor&fonte=resposta');
  assert.equal(await p.locator('#mo-agente').inputValue(), 'desenvolvedor');
  assert.equal(await p.locator('[data-periodo="30"]').getAttribute('aria-pressed'), 'true');
  await p.click('#aba-geral'); await pronta(p);
  assert.equal(await rota(p), '/monitor?periodo=30&agente=desenvolvedor', 'período e agente valem nas duas abas');
  await p.goto(p.url0 + '/monitor?aba=xx&periodo=9&dia=ontem&fonte=__proto__'); await pronta(p);
  assert.equal(p.pedidos.at(-1), '/api/monitor?periodo=7', 'endereço torto abre o padrão');
  assert.deepEqual(p.erros, []);
});

test('Errors: what failed, on whom, how often, since when, reason and solving button', sem, async (t) => {
  const p = await subir(t, { rota: '/monitor?aba=erros' }); await pronta(p, 'erros');
  assert.deepEqual(await p.locator('.mo-fontes button').allTextContents(), ['Todos136', 'Respostas27', 'Ferramentas105', 'Rotinas2', 'Sistema2']);
  const linha = p.locator('.mo-erros > li');
  assert.match(await linha.first().innerText(), /Olhando o GitHub\s+Desenvolvedor, ferramenta\s+24 de dez\., 13:20\s+desde 18\/12\s+41×\s+Ver os passos\s+Reconectar/);
  assert.match(await linha.nth(1).innerText(), /Conferir os posts\s+Divulgação, rotina\s+O modelo demorou demais\./);
  // Routine that fell for another cause has cause button, and its name leads to routine.
  assert.equal(await linha.nth(2).locator('b a').getAttribute('href'), '/rotinas?id=r4');
  assert.equal(await linha.nth(1).locator('b a').count(), 0, 'o botão já abre a rotina');
  assert.match(await linha.last().innerText(), /A cópia de segurança falhou/);
  assert.deepEqual(await linha.locator('.mo-bt.cheio').evaluateAll((l) => l.map((a) => [a.textContent, a.getAttribute('href')])), [['Reconectar', '/conexoes?app=github'], ['Abrir a rotina', '/rotinas?id=r2'], ['Entrar', '/configuracoes'], ['Entrar', '/configuracoes'], ['Ver o consumo', '/monitor?aba=consumo'], ['Reconectar', '/conexoes']]);
  await p.click('[data-fonte="rotina"]'); await p.waitForFunction(() => document.querySelectorAll('.mo-erros > li').length === 2);
  assert.equal(await rota(p), '/monitor?aba=erros&fonte=rotina');
  assert.equal(await p.locator('.mo-fontes [aria-pressed="true"]').getAttribute('data-fonte'), 'rotina');
  assert.equal(await p.evaluate(() => document.activeElement.dataset.fonte), 'rotina');
  await p.click('[data-fonte=""]'); await p.waitForFunction(() => document.querySelectorAll('.mo-erros > li').length === 10);
  await p.getByRole('link', { name: /^Ver o consumo/ }).click(); await pronta(p, 'consumo');
  assert.equal(await rota(p), '/monitor?aba=consumo', 'sem recarregar a página');
  assert.deepEqual(p.erros, []);
});

test('model, title and error text enters as text, never HTML', sem, async (t) => {
  const p = await subir(t, { rota: '/monitor?aba=erros' }); await pronta(p, 'erros');
  assert.match(await p.locator('.mo-erros').innerText(), /<img src=x onerror="window\.__furou=1">/);
  assert.equal(await p.locator('.mo-erros img[src="x"]').count(), 0);
  await p.locator('.mo-erros [data-foco="passos:0"]').click();
  await p.locator('.mo-passos').waitFor();
  assert.equal(await p.locator('#dlg-passos h2').textContent(), '<b>Por que</b> o build da loja está falhando?');
  assert.match(await p.locator('.mo-passos pre').textContent(), /<script>window\.__furou=1<\/script>/);
  assert.equal(await p.locator('#dlg-passos :is(h2 b, script)').count(), 0);
  assert.equal(await p.evaluate(() => window.__furou), undefined);
  assert.deepEqual(p.erros, []);
});

test('See steps: each time, what failed, "Abrir conversa" only with conversation, nothing resent', sem, async (t) => {
  const p = await subir(t); await pronta(p);
  await p.locator('.mo-falhas .mo-bt').first().click(); await p.locator('.mo-passos').waitFor();
  assert.equal(await p.locator('#dlg-passos h2').textContent(), 'Compara esses três planos de celular para mim');
  assert.equal(await p.locator('.mo-passos li').count(), 4);
  assert.match(await p.locator('.mo-passos li').last().innerText(), /Pensando\s+falhou\s+2 min/);
  assert.equal(await p.locator('#dlg-passos .mo-bt.cheio').getAttribute('href'), '/conversa?abrir=00000000-0000-4000-8000-000000000001');
  assert.equal(await p.getByText(/de novo|again/i).filter({ visible: true }).count(), 0);
  await p.keyboard.press('Escape'); await p.waitForFunction(() => !document.querySelector('#dlg-passos').open);
  assert.equal(await p.evaluate(() => document.activeElement.dataset.foco), 'passos:0', 'fechar devolve o foco ao botão');
  await p.locator('.mo-falhas .mo-bt', { hasText: 'Ver os passos' }).last().click();
  await p.locator('#dlg-passos .mo-passos li').first().waitFor();
  assert.equal(await p.locator('#dlg-passos .mo-bt.cheio').count(), 0, 'sem conversa, sem o botão');
  assert.equal(await p.locator('#dlg-passos h2').textContent(), 'Uma conexão falhou');
  await p.keyboard.press('Escape');
  // In Errors, stored times pass one by one; one that lost steps and one gone say so.
  await p.click('#aba-erros'); await pronta(p, 'erros');
  await p.locator('.mo-erros [data-foco="passos:3"]').click(); await p.locator('.mo-passos').waitFor();
  assert.equal(await p.locator('.mo-outras span').textContent(), '1 de 3');
  await p.click('[data-anda="1"]'); await p.getByText('Os passos desta resposta não estão mais guardados.').waitFor();
  await p.click('[data-anda="1"]'); await p.getByText('Esta resposta não está mais guardada.').waitFor();
  assert.equal(await p.locator('.mo-outras span').textContent(), '3 de 3');
  await p.click('#dlg-passos .mo-bt[data-fechar]');
  assert.deepEqual(p.outros.filter((x) => !/perfil|push|versao/.test(x)), [], 'só leituras');
  assert.deepEqual(p.erros, []);
});

test('new install: invitation instead of zeros; Errors, nothing failed', sem, async (t) => {
  const p = await subir(t, { mock: { '/api/monitor': () => VAZIO, '/api/monitor/erros': () => ({ contagem: { resposta: 0, ferramenta: 0, rotina: 0, sistema: 0 }, itens: [] }) } }); await pronta(p);
  assert.equal(await p.locator('#mo-geral h2').textContent(), 'Ainda não há nada para mostrar');
  assert.equal(await p.locator('#mo-geral a').getAttribute('href'), '/conversa?nova=1');
  assert.equal(await p.locator('.mo-tile, .mo-grafico, #mo-filtros:visible').count(), 0);
  await p.click('#aba-erros'); await pronta(p, 'erros');
  assert.equal(await p.locator('#mo-erros h2').textContent(), 'Nada falhou nos últimos 7 dias.');
  assert.equal(await p.locator('.mo-fontes').count(), 0);
});

test('without any price, card is tokens; before first record chart draws no zero', sem, async (t) => {
  const semPreco = ({ periodo, dia }) => { const d = monitor({ periodo: Number(periodo), dia }); d.total.custo = null; for (const x of [...d.serie, ...d.agentes]) x.custo = null; return d; };
  const p = await subir(t, { rota: '/monitor?periodo=30&medida=custo', mock: { '/api/monitor': semPreco } }); await pronta(p);
  assert.deepEqual((await p.locator('.mo-tile > span').allTextContents()).at(-1), 'Tokens');
  assert.equal(await p.locator('.mo-dois h2').first().textContent(), 'Tokens');
  assert.doesNotMatch(await p.locator('#mo-geral').innerText(), /US\$/);
  assert.equal(await p.locator('.mo-tile[data-medida="n"] em').textContent(), 'Desde 29/11');
  await p.locator('.mo-col').first().hover();
  assert.match(await p.locator('.mo-dica.ve').innerText(), /Sem registro/);
  assert.equal(await p.locator('.mo-col').first().locator('.mo-marca').count(), 0);
});

test('without database: screen says why no numbers and leads to errors, showing only file ones', sem, async (t) => {
  let banco = 'sem';
  const p = await subir(t, { mock: { '/api/monitor': (q) => (banco ? SEM_BANCO[banco] : monitor({ ...q, periodo: Number(q.periodo) })), '/api/monitor/erros': (q) => (banco ? errosSemBanco(banco, q) : erros(q)) } });
  await p.locator('#mo-falha').waitFor();
  assert.match(await p.locator('#mo-falha').innerText(), /Ainda não há números aqui\s+O Monitor guarda os números no banco de dados, e esta instalação está sem ele\.\s+Ver os erros/);
  assert.equal(await p.locator('#mo-filtros').isVisible(), false);
  assert.equal(await p.getByText('Tentar de novo').count(), 0, 'tentar de novo não liga um banco que não existe');
  await p.click('#mo-falha a'); await pronta(p, 'erros');
  assert.equal(await rota(p), '/monitor?aba=erros');
  assert.match(await p.locator('.mo-falta').innerText(), /só aparecem aqui as falhas de rotinas e do sistema/);
  assert.deepEqual(await p.locator('.mo-fontes button').allTextContents(), ['Todos4', 'Rotinas2', 'Sistema2'], 'sem "Respostas 0", que seria mentira');
  assert.equal(await p.locator('.mo-erros > li').count(), 4);
  banco = 'fora'; await p.click('#aba-geral'); await p.getByText('Os números estão fora do ar').waitFor();
  banco = null; await p.locator('#mo-falha button').click(); await pronta(p);
  assert.equal(await p.locator('#mo-filtros').isVisible(), true, 'os filtros voltam com os números');
  banco = 'fora'; await p.click('#aba-erros'); await p.locator('.mo-falta button').waitFor();
  banco = null; await p.locator('.mo-falta button').click(); await p.locator('.mo-falta').waitFor({ state: 'detached' });
  assert.deepEqual(p.erros, []);
});

test('changing filter leaves old numbers dimmed until new; old read does not overwrite; failure offers retry', sem, async (t) => {
  let soltar, quebrar = false;
  const p = await subir(t, { mock: { '/api/monitor': async (q) => {
    if (quebrar) return { status: 500, json: { erro: 'O banco não respondeu.' } };
    if (q.periodo === '30') await new Promise((ok) => { soltar = ok; });
    return monitor({ ...q, periodo: Number(q.periodo) });
  } } }); await pronta(p);
  await p.click('[data-periodo="30"]'); await p.locator('#mo-geral[aria-busy="true"]').waitFor();
  assert.equal(await p.locator('.mo-tile[data-medida="n"] strong').textContent(), '437', 'os números de antes ficam');
  await p.click('[data-periodo="1"]'); await p.locator('.mo-tile[data-medida="n"] strong', { hasText: '82' }).waitFor();
  soltar(); await p.waitForTimeout(150);
  assert.equal(await p.locator('.mo-tile[data-medida="n"] strong').textContent(), '82');
  assert.equal(await p.locator('#mo-geral').getAttribute('aria-busy'), null);
  quebrar = true; await p.click('[data-periodo="7"]'); await p.locator('#mo-falha').waitFor();
  assert.match(await p.locator('#mo-falha').innerText(), /Não consegui ler o Monitor agora\.\s+O banco não respondeu\./);
  quebrar = false; await p.click('#mo-falha button'); await pronta(p);
  assert.equal(await p.locator('#mo-falha').isVisible(), false);
});

test('Monitor says it could not reach the dashboard when the connection drops', sem, async (t) => {
  const p = await subir(t, { mock: { '/api/monitor': () => ({ abortar: true }) } });
  await p.locator('#mo-falha').waitFor();
  const texto = await p.locator('#mo-falha').innerText();
  assert.match(texto, /Não consegui ler o Monitor agora\.\s+Não consegui alcançar o painel\. Confira sua conexão e tente de novo\./);
  assert.doesNotMatch(texto, /Failed to fetch/);
  assert.equal(await p.getByText('Tentar de novo').count(), 1, 'trying again stays available');
});

test('Consumption, Health and Activity moved with same data and release', sem, async (t) => {
  const p = await subir(t, { rota: '/monitor?aba=consumo' }); await pronta(p, 'consumo');
  await p.getByText('Parou por hoje', { exact: false }).first().waitFor();
  const barras = await p.locator('#mo-estado .aj-barra').evaluateAll((l) => l.map((b) => b.getAttribute('aria-label') ?? ''));
  assert.ok(barras.length > 0 && barras.every((nome) => /^Consumo de .+: (?:\d+% do teto de hoje|sem teto definido)$/.test(nome)), `every bar has a name: ${barras}`);
  assert.ok(await p.locator('.aj-marca svg path[fill="#D97757"]').count() > 0, 'Claude com a marca');
  assert.equal(await p.locator('#mo-estado .aj-seg').count(), 0, 'sem a segunda fila de abas');
  const xs = () => p.locator('#mo-estado .aj-linha .aj-txt b').evaluateAll((e) => [...new Set(e.map((x) => Math.round(x.getBoundingClientRect().x)))]);
  assert.equal((await xs()).length, 1);
  await p.locator('[data-a="liberar"]').first().click();
  assert.equal(await p.evaluate(() => document.activeElement.id), 'aj-teto');
  await p.click('#aba-saude'); await p.getByText('O celular saiu da conta.').waitFor(); assert.equal((await xs()).length, 1);
  await p.click('#aba-atividade'); await p.getByText('Atividade recente').waitFor(); assert.equal((await xs()).length, 1);
  assert.equal(await p.locator('.aj-marca svg path[fill="#ea4335"]').count() > 0, true, 'Gmail com a marca');
  assert.deepEqual(p.erros, []);
});

test('in Activity, only the failed line leads to the Errors tab, without reloading', sem, async (t) => {
  const p = await subir(t, { rota: '/monitor?aba=atividade' }); await pronta(p, 'atividade');
  assert.equal(await p.locator('#mo-estado .aj-estado').count() - await p.locator('#mo-estado a.aj-estado').count() > 0, true, 'as outras linhas seguem sem link');
  const link = p.locator('#mo-estado a.aj-estado'); assert.equal(await link.count(), 1);
  assert.equal(await link.getAttribute('aria-label'), 'Falhou. Ver os erros');
  await p.evaluate(() => { window.__mesma = true; });
  await link.click(); await p.locator('#mo-erros > :last-child').waitFor();
  assert.equal(await rota(p), '/monitor?aba=erros');
  assert.equal(await p.evaluate(() => window.__mesma), true, 'a página não recarregou');
  assert.deepEqual(p.erros, []);
});

test('in English no Portuguese left on screen, tabs or window', sem, async (t) => {
  const p = await subir(t, { idioma: 'en' }); await pronta(p);
  assert.equal(await p.title(), 'Monitor · Revy Agents');
  assert.deepEqual(await p.locator('#mo-abas button').allTextContents(), ['Overview', 'Errors', 'Usage', 'Health', 'Activity']);
  assert.equal(await p.locator('.mo-frase p').textContent(), '26 of 437 answers failed, 24 of them on Tuesday, Dec 22.');
  assert.deepEqual(await p.locator('.mo-tile > span').allTextContents(), ['Answers', 'Usual time', 'Failed', 'Spent']);
  assert.equal(await p.locator('.mo-tile[data-medida="custo"] strong').textContent(), '$4.07');
  // Routine and agent name is person's and stays as they wrote.
  const PT = /[ãõçáéíóúâêô]|\b(resposta|falh|passos|ferramenta|rotina|desde|vezes|dias|hoje|pensando|levou)/i;
  const visivel = (s) => p.locator(s).evaluate((el) => { const c = el.cloneNode(true); for (const x of c.querySelectorAll('.mo-rotinas .mo-nome, .mo-oque q, h2 b, pre')) x.remove(); return `${c.innerText} ${[...c.querySelectorAll('[aria-label],[title]')].map((x) => `${x.getAttribute('aria-label') ?? ''} ${x.getAttribute('title') ?? ''}`).join(' ')}`; });
  assert.doesNotMatch(await visivel('#mo-geral'), PT);
  await p.locator('.mo-falhas .mo-bt').first().click(); await p.locator('.mo-passos').waitFor();
  assert.match(await p.locator('.mo-passos li').last().innerText(), /Thinking\s+failed/);
  assert.equal(await p.locator('#dlg-passos .mo-bt.cheio').textContent(), 'Open chat');
  await p.keyboard.press('Escape');
  await p.click('#aba-erros'); await pronta(p, 'erros');
  assert.match(await p.locator('.mo-erros > li').first().innerText(), /Checking GitHub\s+Developer, tool\s+Dec 24, 1:20\sPM\s+since Dec 18\s+41×\s+See the steps\s+Reconnect/);
  await p.click('#aba-saude'); await pronta(p, 'saude');
  assert.deepEqual(p.erros, []);
});

// Alignment measured with real boxes: each group is number list that must be equal, with half pixel
// slack. Runs inside page; baseline is bottom of nothing placed at text start.
const medir = () => {
  const caixa = (e) => e.getBoundingClientRect(), folha = [...document.querySelectorAll('.mo-folha')].find((f) => !f.hidden && f.getClientRects().length);
  const ver = (s, r = folha) => [...r.querySelectorAll(s)].filter((e) => e.getClientRects().length);
  const texto = (e) => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect(); };
  const base = (e) => { const x = document.createElement('i'); x.style.cssText = 'all:unset;display:inline-block;width:0;height:0'; e.prepend(x); const y = caixa(x).bottom; x.remove(); return y; };
  const linha1 = (e) => { const s = getComputedStyle(e); return caixa(e).top + parseFloat(s.paddingTop) + parseFloat(s.lineHeight) / 2; }, meio = (e) => caixa(e).top + caixa(e).height / 2;
  const miolo = document.querySelector('.mo .aj-miolo'), m = caixa(miolo), s = getComputedStyle(miolo), L = m.left + parseFloat(s.paddingLeft), R = m.right - parseFloat(s.paddingRight);
  const abas = document.querySelector('.mo-abas'), agente = document.querySelector('#mo-agente'), g = {}, por = (nome, ...v) => (g[nome] ??= []).push(...v);
  // Both borders: title, tabs, filters and every sheet block.
  por('borda esquerda', L, texto(document.querySelector('.mo h1')).left, caixa(abas.firstElementChild).left + abas.scrollLeft);
  por('borda direita', R);
  if (agente.getClientRects().length) por('borda direita', caixa(agente).right);
  for (const e of folha.children) {
    if (e.matches('.mo-fontes')) { por('borda esquerda', caixa(e.firstElementChild).left); continue; }
    por('borda esquerda', caixa(e.matches('.mo-frase') ? e.firstElementChild : e).left); por('borda direita', caixa(e).right);
  }
  // Inside each card: same margin both sides and title on same baseline.
  const cartoes = ver('.mo-cx,.aj-cartao');
  for (const c of cartoes) {
    const q = caixa(c);
    for (const e of ver('h2,.mo-tile>span,li,.aj-linha,.mo-rola', c)) por('margem', (e.matches('h2,span') ? texto(e) : caixa(e)).left - q.left);
    for (const e of ver('.mo-ver,.mo-lado-texto,header .aj-valor', c)) if (!e.matches('.mo-lista+.mo-ver')) por('margem', q.right - texto(e).right);
    for (const e of ver('li,.aj-linha,.mo-mini,.mo-grafico', c)) por('margem', q.right - caixa(e).right);
    // SVG text box rounded up: half pixel more here.
    for (const v of ver('.mo-grafico', c)) for (const e of ver('text', v)) { por('gráfico: nada passa da margem', Math.min(0, caixa(e).left - caixa(v).left), Math.max(0, caixa(e).right - caixa(v).right - 0.5)); if (e.getAttribute('x') === '0') por('margem', caixa(e).left - q.left); }
    for (const e of ver('h2,.mo-ver,.mo-lado-texto,header .aj-valor', c)) if (!e.matches('.mo-lista+.mo-ver')) por('linha do título', base(e) - q.top);
  }
  for (const t of ver('.mo-tile')) for (const x of ['span', 'strong', '.mo-mini', 'em']) for (const e of ver(x, t)) por(`número: ${x}`, caixa(e).top - caixa(t).top);
  // Three-column grid of chart and row, and lines of three cards at same height.
  const [dois, tres] = [ver('.mo-dois>.mo-cx').map(caixa), ver('.mo-fileira>.mo-cx')];
  if (tres.length === 3 && caixa(tres[0]).top === caixa(tres[2]).top) {
    por('coluna do meio', dois[0].right, caixa(tres[1]).right); por('coluna da direita', dois[1].left, caixa(tres[2]).left);
    por('altura da fileira', ...tres.map((c) => caixa(c).height)); por('altura do gráfico', ...dois.map((c) => c.height));
    for (const c of tres) ver('li', c).forEach((l, i) => por(`linha ${i + 1} da fileira`, meio(l.querySelector('.mo-nome')), meio(l.querySelector('.mo-dias,b'))));
  }
  for (const l of ver('.mo-barras li')) { const b = caixa(l.querySelector('.mo-trilho')); por('barra: começo', b.left - caixa(l).left, caixa(l.querySelector('.mo-nome')).left - caixa(l).left); por('barra: fim', b.right - caixa(l).right, texto(l.querySelector('b')).right - caixa(l).right); }
  // Failures: face, text, count and two button columns.
  for (const [onde, titulo] of [['.mo-falhas', 'b'], ['.mo-erros', '.mo-oque>b']]) for (const l of ver(`${onde}>li`)) {
    const c = caixa(l), b = l.querySelector(titulo), rosto = l.firstElementChild, vezes = l.querySelector('.mo-vezes'), quando = l.querySelector('time'), nome = (x) => `${onde} ${x}`;
    por(nome('rosto'), caixa(rosto).left - c.left); por(nome('texto'), texto(b).left - c.left); por(nome('vezes'), texto(vezes).right - c.left);
    por(nome('linha de base'), base(vezes) - base(b)); if (quando && folha.clientWidth > 640) { por(nome('linha de base'), base(quando) - base(b)); por(nome('quando'), texto(quando).left - c.left); }
    if (onde === '.mo-falhas') por(nome('rosto na primeira linha'), meio(rosto) - linha1(b), 0);
    const p = l.querySelector('.mo-bt:not(.cheio)'), f = l.querySelector('.mo-bt.cheio');
    // In pair, each in its column; alone, button touches edge like pair, no hole on right.
    if (p && f) { por(nome('passos'), caixa(p).left - c.left); por(nome('passos: largura'), caixa(p).width); por(nome('resolve'), caixa(f).left - c.left); por(nome('resolve: largura'), caixa(f).width); }
    if (p ?? f) por(nome('botão até a borda'), c.right - caixa(f ?? p).right, 0);
    if ((p ?? f) && !(p && f)) por(nome('sozinho'), caixa(p ?? f).left - c.left);
    if (folha.clientWidth > 640 && onde === '.mo-erros' && (p ?? f)) por(nome('botão no meio do rosto'), meio(p ?? f) - meio(rosto), 0);
  }
  for (const e of ver('.aj-estado i')) por('estado: ponto', caixa(e).right - caixa(e.closest('.aj-linha')).right, 0);
  const janela = document.querySelector('#dlg-passos[open]');
  if (janela) {
    const meioDela = caixa(janela.querySelector('.cf-d-meio')), cs = getComputedStyle(janela.querySelector('.cf-d-meio')), e0 = meioDela.left + parseFloat(cs.paddingLeft), d0 = meioDela.right - parseFloat(cs.paddingRight);
    por('janela: esquerda', e0, texto(janela.querySelector('h2')).left, caixa(janela.querySelector('.cf-d-pe>*')).left); por('janela: direita', d0, caixa(janela.querySelector('.mo-seta:last-child')).right);
    for (const l of ver('.mo-passos li', janela)) {
      const b = l.querySelector('.mo-trilho'), pre = l.querySelector('pre');
      por('janela: esquerda', texto(l.firstElementChild).left); por('janela: direita', texto(l.querySelector('b')).right); por('janela: barra', caixa(b).left); por('janela: fim da barra', caixa(b).right);
      por('janela: barra e nome', caixa(b).top - caixa(l.firstElementChild).top);
      if (pre) { por('janela: esquerda', caixa(pre).left); por('janela: direita', caixa(pre).right); }
    }
  }
  return g;
};
test('all aligned: edges, card margins, Errors columns and row lines, measured on each tab', sem, async (t) => {
  for (const [largura, idioma, tema] of [[1440, 'en', 'light'], [1440, 'pt', 'dark'], [1280, 'pt', 'light'], [1100, 'pt', 'dark'], [390, 'pt', 'light'], [390, 'en', 'dark']]) {
    const p = await subir(t, { largura, idioma, tema }); await pronta(p);
    const conferir = async (onde, precisa) => {
      const g = await p.evaluate(medir), tortos = Object.entries(g).filter(([, v]) => Math.max(...v) - Math.min(...v) > 0.5).map(([k, v]) => `${k}: ${[...new Set(v.map((x) => x.toFixed(1)))].join(', ')}`);
      assert.deepEqual(tortos, [], `${onde} em ${largura} ${idioma}`);
      for (const k of precisa) assert.ok(g[k]?.length > 1, `${onde} em ${largura}: nada mediu "${k}"`);
      return g.margem?.[0];
    };
    const margens = [await conferir('geral', ['margem', 'linha do título', 'número: em', 'barra: fim', '.mo-falhas botão até a borda', ...(largura >= 1280 ? ['coluna do meio', 'linha 1 da fileira', 'linha 4 da fileira'] : [])])];
    await p.click('[data-periodo="30"]'); await p.waitForFunction(() => document.querySelectorAll('.mo-col').length === 30); await conferir('geral, 30 dias', ['gráfico: nada passa da margem']);
    // Chosen card has thick outline, and nothing inside moves; sentence below fits one line.
    const altos = await p.locator('.mo-tile em').evaluateAll((l) => l.map((e) => e.getBoundingClientRect().height)); assert.deepEqual(altos, [20, 20, 20, 20], `${largura} ${idioma}`);
    for (const aba of ['erros', 'consumo', 'saude', 'atividade']) {
      await p.evaluate((a) => document.getElementById(`aba-${a}`).click(), aba); await pronta(p, aba);
      margens.push(await conferir(aba, { erros: ['margem', '.mo-erros passos', '.mo-erros resolve', '.mo-erros sozinho', '.mo-erros botão até a borda', '.mo-erros vezes'], consumo: ['linha do título'] }[aba] ?? ['estado: ponto']));
    }
    assert.ok(Math.max(...margens) - Math.min(...margens) <= 0.5, `a mesma margem nas cinco abas: ${margens}`);
    await p.evaluate(() => document.getElementById('aba-erros').click()); await pronta(p, 'erros');
    await p.locator('.mo-erros [data-foco="passos:0"]').click(); await p.locator('.mo-passos').waitFor();
    await conferir('passos', ['janela: esquerda', 'janela: direita', 'janela: barra']);
    assert.deepEqual(p.erros, []);
  }
});

test('fits screen without side overflow, both themes, phone to big monitor; row cards same height', sem, async (t) => {
  for (const [largura, altura] of [[390, 844], [820, 1100], [1100, 800], [1280, 800], [1440, 900], [1920, 1080]]) {
    const p = await subir(t, { largura, altura, tema: largura % 20 ? 'light' : 'dark' }); await pronta(p);
    for (const aba of ['geral', 'erros', 'consumo', 'saude', 'atividade']) {
      await p.evaluate((a) => document.getElementById(`aba-${a}`).click(), aba); await pronta(p, aba);
      assert.ok(await sobra(p) <= 0, `${aba} em ${largura} sobra ${await sobra(p)} px`);
      if (aba !== 'geral') continue;
      const alturas = await p.locator('.mo-fileira > .mo-cx').evaluateAll((l) => l.map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.height)]; }));
      if (largura >= 1280) assert.equal(new Set(alturas.map(String)).size, 1, `${largura}: ${JSON.stringify(alturas)}`);
      // Nothing escapes own card (big number against miniature, buttons, long names).
      const fora = await p.evaluate(() => [...document.querySelectorAll('#mo-geral .mo-cx')].flatMap((c) => { const r = c.getBoundingClientRect(); return [...c.querySelectorAll('strong,.mo-bt,.mo-mini,.mo-nome,.mo-dias,b')].filter((x) => { const q = x.getBoundingClientRect(); return q.width && (q.right > r.right - 8 || q.left < r.left + 8); }).map((x) => x.className || x.tagName); }));
      assert.deepEqual(fora, [], `em ${largura}`);
    }
    if (largura === 390) {
      const pequenos = await p.evaluate(() => [...document.querySelectorAll('.mo :is(button,a,select)')].filter((e) => e.getClientRects().length && e.getBoundingClientRect().height < 40).map((e) => e.className || e.id));
      assert.deepEqual(pequenos, []);
    }
    assert.deepEqual(p.erros, []);
  }
});
