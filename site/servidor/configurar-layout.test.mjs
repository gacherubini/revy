// Settings screen by function: what fits window, what writes at once, what waits Save and what happens when
// server fails. Fine measure (cut text, button over button) is sweep's (agente-varredura.test.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { PERSONAGENS } from '../publico/personagens.mjs';
import { CHROME, fecharNavegador, montarTela, SENHA } from './agente-tela-teste.mjs';

const com = { skip: !CHROME, timeout: 60_000 };
test.after(fecharNavegador);
const segurar = () => { let soltar; const segura = new Promise((ok) => { soltar = ok; }); return { segura, soltar }; };
const partes = (posts) => posts.filter((x) => x.rota === '/api/agentes/parte').map((x) => x.corpo.dados);
const aviso = (p, texto) => p.locator('.toast', { hasText: texto }).waitFor();
const ligada = (p, seletor) => p.locator(seletor).getAttribute('aria-checked');

for (const idioma of ['pt', 'en']) test(`fits whole in window, three columns ending together (${idioma})`, com, async (t) => {
  const { p, abrir } = await montarTela(t, { idioma });
  for (const id of ['revy', 'financas', 'desenvolvedor', 'vendas']) {
    await abrir(id);
    for (const [width, height] of [[1181, 680], [1280, 720], [1440, 780], [1635, 848], [1890, 940]]) {
      await p.setViewportSize({ width, height });
      const m = await p.evaluate(() => {
        const r = (s) => document.querySelector(s).getBoundingClientRect(), doc = document.documentElement;
        return { rola: doc.scrollHeight > innerHeight || doc.scrollWidth > innerWidth, fim: ['.cf-cena', '#cf-instrucoes', '#abre-pessoas'].map((s) => Math.round(r(s).bottom)), topo: ['.cf-cena', '#form', '#t-contas'].map((s) => Math.round(r(s).top)), textos: r('#cf-instrucoes').height, vaza: [...document.querySelectorAll('.cf-rot:not(:has(button)),#melhorar,.cf-app span,.cf-lin>span,.cf-canal')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => `${e.textContent} ${e.scrollWidth}>${e.clientWidth}`) };
      });
      const onde = `${id} ${width}x${height} ${JSON.stringify(m)}`;
      assert.equal(m.rola, false, onde);
      assert.ok(Math.max(...m.fim) - Math.min(...m.fim) <= 1, onde);
      assert.ok(m.fim[0] <= height, onde);
      assert.ok(m.textos >= 110, onde);
      assert.deepEqual(m.vaza, [], onde);
    }
  }
});

test('fields have room: 48 px height on computer, and Instructions text does not touch edge', com, async (t) => {
  const { p, abrir } = await montarTela(t);
  await p.setViewportSize({ width: 1635, height: 848 });
  await abrir('revy');
  assert.deepEqual(await p.evaluate(() => [Math.round(document.querySelector('.cf-tela .nome input').getBoundingClientRect().height), getComputedStyle(document.querySelector('#cf-instrucoes')).paddingTop]), [48, '14px']);
});

test('on phone: one column, Save fixed at bottom and nothing behind it at page end', com, async (t) => {
  const { p, abrir } = await montarTela(t);
  await p.setViewportSize({ width: 390, height: 844 }); await abrir('financas');
  const pe = () => p.locator('#barra-salvar').evaluate((e) => { const r = e.getBoundingClientRect(); return [getComputedStyle(e).position, Math.round(innerHeight - r.bottom), r.top]; });
  assert.deepEqual((await pe()).slice(0, 2), ['fixed', 0]);
  await p.evaluate(() => scrollTo(0, document.body.scrollHeight));
  const ultimo = await p.locator('#abre-pessoas').boundingBox();
  assert.ok(ultimo.y + ultimo.height <= (await pe())[2], 'a última casa fica acima do Salvar');
  const esquerda = await p.locator('.cf-cena,#form,#apps,#ajustes').evaluateAll((l) => [...new Set(l.map((e) => Math.round(e.getBoundingClientRect().left)))]);
  assert.equal(esquerda.length, 1, 'uma coluna só');
});

test('accounts: one box per service with count; window shows name and address, and switch writes only that account', com, async (t) => {
  const { p, abrir, posts } = await montarTela(t);
  await abrir('revy');
  assert.equal(await p.locator('#app-gmail b').textContent(), '3');
  await p.getByRole('button', { name: 'Gmail: 3 ligadas' }).click();
  const linhas = await p.locator('#dlg-contas li .cf-txt').evaluateAll((l) => l.map((e) => e.innerText));
  assert.deepEqual(linhas, ['Pessoal\nana@example.com', 'Trabalho\nana@northwind.example', 'Estúdio\noi@anastudio.example']);
  assert.equal(await p.locator('#dlg-contas a[href="/conexoes"]').textContent(), 'Conectar outra');
  await p.getByRole('switch', { name: 'Gmail, Trabalho, ana@northwind.example' }).click();
  await aviso(p, 'Salvo');
  assert.deepEqual(partes(posts), [{ conta: 'gmail_trabalho', ligada: false }]); assert.ok(posts[0].csrf);
  assert.equal(await p.locator('#app-gmail b').textContent(), '2');
  await p.keyboard.press('Escape');
  await p.waitForFunction(() => document.activeElement?.id === 'app-gmail'); // frame redrawn; focus returns to new
});

test('several nicknameless Gmail accounts: email separates them; one server does not know gets number', com, async (t) => {
  const { p, abrir, posts, agentes } = await montarTela(t);
  const g = (id, endereco) => ({ id, toolkit: 'gmail', apelido: '', marca: null, ...(endereco && { endereco }) });
  agentes.opcoes = [g('g1', 'ana@example.com'), g('g2', 'ana@northwind.example'), g('g3'), g('g4')]; agentes.financas.contas = [g('g1')];
  await abrir('financas'); await p.locator('#app-gmail').click();
  assert.deepEqual(await p.locator('#dlg-contas li .cf-txt').evaluateAll((l) => l.map((e) => e.innerText)), ['ana@example.com', 'ana@northwind.example', 'Gmail (conta 1)', 'Gmail (conta 2)']);
  await p.getByRole('switch', { name: 'Gmail, ana@northwind.example' }).click(); await aviso(p, 'Salvo');
  assert.deepEqual(partes(posts), [{ conta: 'g2', ligada: true }]);
});

test('too many services: last slot becomes "+N" and opens full list', com, async (t) => {
  const { p, abrir, agentes } = await montarTela(t);
  agentes.muitas = true; await abrir('comprido');
  assert.equal(await p.locator('#apps > *').count(), 8);
  const mais = p.locator('#app-todas'), n = Number((await mais.textContent()).slice(1));
  await mais.click();
  assert.equal(await p.locator('#dlg-contas .cf-servico').count(), 7 + n, 'todos os serviços, os sete da tela também');
  const nomes = await p.locator('#dlg-contas li').evaluateAll((l) => l.map((e) => e.closest('ul').previousElementSibling.textContent + e.innerText));
  assert.equal(new Set(nomes).size, nomes.length, 'sem duas linhas iguais');
});

test('server refuses: switch returns, screen says why and unsaved text stays', com, async (t) => {
  const { p, abrir, posts } = await montarTela(t, { api: (rota, corpo) => (corpo && rota === '/api/agentes/parte' ? { status: 500, json: { erro: 'O disco encheu.' } } : undefined) });
  await abrir('revy');
  await p.locator('#cf-instrucoes').fill('Texto por salvar.');
  await p.locator('[data-aprende]').click();
  await aviso(p, 'O disco encheu. Voltou ao que estava.');
  assert.equal(await ligada(p, '[data-aprende]'), 'true');
  await p.locator('#trocar-p').click(); await p.locator('#dlg-personagem [aria-label="Verde com o gráfico"]').click();
  await p.waitForFunction(() => document.querySelector('#cena').classList.contains('cor-revy'));
  await p.locator('#app-gmail').click(); await p.locator('[data-c=gmail_pessoal]').click();
  await p.waitForFunction(() => document.querySelector('[data-c=gmail_pessoal]').getAttribute('aria-checked') === 'true');
  await p.keyboard.press('Escape');
  await p.locator('#salvar').click(); await p.locator('#erro', { hasText: 'O disco encheu.' }).waitFor();
  assert.equal(await p.locator('#cf-instrucoes').inputValue(), 'Texto por salvar.');
  assert.equal(await p.locator('#salvar').isDisabled(), false, 'dá para tentar de novo');
  assert.deepEqual(partes(posts).at(-1), { instrucoes: 'Texto por salvar.' });
});

test('two writes in row with first slow: go in order, each with only its part', com, async (t) => {
  const { segura, soltar } = segurar(); let vezes = 0;
  const { p, abrir, posts } = await montarTela(t, { api: async (rota, corpo) => { if (corpo && rota === '/api/agentes/parte' && ++vezes === 1) await segura; } });
  await abrir('revy');
  const chave = p.locator('[data-aprende]');
  await chave.click(); await chave.click();
  await p.locator('#cf-faz').fill('Outra frase.'); await p.locator('#salvar').click();
  await p.waitForFunction(() => document.querySelector('#salvar').textContent === 'Salvo');
  assert.deepEqual(partes(posts), [{ aprende: false }, { faz: 'Outra frase.' }], 'o segundo clique espera o primeiro; o Salvar não espera nenhum dos dois');
  soltar();
  await p.waitForFunction(() => !window.painelOcupado());
  assert.deepEqual(partes(posts), [{ aprende: false }, { faz: 'Outra frase.' }, { aprende: true }]);
  assert.equal(await ligada(p, '[data-aprende]'), 'true');
});

test('character and model write at once; keyboard arrows choose', com, async (t) => {
  const { p, abrir, posts } = await montarTela(t);
  await abrir('revy');
  await p.locator('#trocar-p').focus(); await p.keyboard.press('Enter');
  assert.equal(await p.locator('#dlg-personagem [role=radio]').count(), PERSONAGENS.length);
  assert.equal(await p.evaluate(() => document.activeElement?.getAttribute('aria-checked')), 'true', 'o foco começa no atual');
  await p.keyboard.press('ArrowRight');
  await aviso(p, 'Salvo');
  const { personagem } = partes(posts)[0];
  assert.match(await p.locator('#boneco').getAttribute('src'), new RegExp(`/${personagem}\\.png`));
  await p.keyboard.press('Escape');
  assert.equal(await p.locator('#abre-modelo small').textContent(), 'Claude Opus, alto');
  await p.locator('#abre-modelo').click();
  await p.locator('#versoes').getByRole('radio', { name: 'Sonnet' }).click();
  await p.locator('#esforcos').getByRole('radio', { name: 'Baixo' }).click();
  await p.waitForFunction(() => !window.painelOcupado() || document.querySelector('#abre-modelo small').textContent === 'Claude Sonnet, baixo');
  await p.locator('#ias').getByRole('radio', { name: 'DeepSeek' }).click();
  await p.waitForFunction(() => document.querySelector('#abre-modelo small').textContent.startsWith('DeepSeek'));
  await p.waitForTimeout(200);
  const escolhas = posts.filter((x) => x.rota === '/api/perfil/preferencias').map((x) => x.corpo.escolha);
  assert.ok(escolhas.every((e) => e.agente === 'revy'));
  assert.ok(escolhas.some((e) => /sonnet/.test(e.modelo) && e.esforco === 'low'));
  assert.doesNotMatch(escolhas.at(-1).modelo, /sonnet/);
});

test('Undo returns written text; empty name does not save and says why', com, async (t) => {
  const { p, abrir, posts } = await montarTela(t);
  await abrir('financas');
  await p.locator('#cf-nome').fill('  '); await p.locator('#salvar').click();
  await p.locator('#erro', { hasText: 'Escreva o nome.' }).waitFor();
  assert.equal(await p.evaluate(() => document.activeElement?.id), 'cf-nome');
  await p.locator('#desfazer').click();
  assert.equal(await p.locator('#cf-nome').inputValue(), 'Finanças');
  assert.equal(await p.locator('#salvar').textContent(), 'Salvo'); assert.equal(await p.locator('#desfazer').isVisible(), false);
  assert.deepEqual(posts, []);
});

test('leaving with unsaved text asks; Save and leave writes first; unchanged, link goes direct', com, async (t) => {
  const { p, abrir, posts } = await montarTela(t);
  await abrir('financas');
  await p.locator('#cf-faz').fill('Outra frase.');
  await p.locator('.cf-volta').click();
  await p.getByRole('heading', { name: 'Sair sem salvar?' }).waitFor();
  await p.keyboard.press('Escape');
  assert.equal(await p.locator('#cf-faz').inputValue(), 'Outra frase.'); assert.match(p.url(), /\/agente\?id=financas/);
  await p.locator('.cf-volta').click(); await p.getByRole('button', { name: 'Salvar e sair' }).click();
  await p.waitForURL('**/conversa?agente=financas');
  assert.deepEqual(partes(posts), [{ faz: 'Outra frase.' }]);
  await abrir('financas'); await p.locator('#cf-faz').fill('Mais uma.'); await p.locator('.cf-volta').click();
  await p.getByRole('button', { name: 'Sair sem salvar' }).click(); await p.waitForURL('**/conversa?agente=financas');
  await abrir('financas'); await p.locator('.cf-volta').click(); await p.waitForURL('**/conversa?agente=financas');
  assert.equal(partes(posts).length, 1);
});

test('closing tab with unsaved text: browser asks; unchanged, no', com, async (t) => {
  const { p, abrir } = await montarTela(t); let perguntas = 0;
  p.on('dialog', (d) => { perguntas++; assert.equal(d.type(), 'beforeunload'); return d.accept(); });
  await abrir('financas'); await p.locator('#cf-faz').click(); await p.reload(); await p.locator('#cf-faz').waitFor();
  assert.equal(perguntas, 0);
  await p.locator('#cf-faz').fill('Outra frase.'); await p.reload();
  assert.equal(perguntas, 1);
});

const TERMINAL = 'Este agente tem terminal. Pelo terminal ele pode tudo na máquina onde o Revy Agents roda, sem exceção e sem perguntar: gastar, apagar, trocar senhas e mudar esta própria escolha.';
test('Acts alone: tooltip says danger and question uses agent name; terminal paragraph only on who has', com, async (t) => {
  const { p, abrir } = await montarTela(t);
  for (const [id, nome, terminal] of [['revy', 'Revy', false], ['financas', 'Finanças', false], ['desenvolvedor', 'Desenvolvedor', true]]) {
    await abrir(id);
    assert.equal(await p.locator('#sozinho small').textContent(), 'Só pergunta antes de gastar dinheiro, apagar de vez ou mudar senha e acesso. É perigoso: ligue só em agente em que você confia.');
    assert.equal(await p.locator('#sozinho').evaluate((e) => Boolean(e.previousElementSibling.querySelector('[data-aprende]'))), true, 'embaixo de Aprende com você');
    await p.locator('[data-sozinho]').click();
    assert.equal(await p.locator('#dlg-certeza h2').textContent(), 'Tem certeza?');
    assert.deepEqual(await p.locator('#dlg-certeza-p p').allTextContents(), [`${nome} vai mandar mensagens, publicar e mexer nas suas contas sem perguntar. Um e-mail ou site mal-intencionado pode enganar ele. Só pergunta antes de gastar dinheiro, apagar de vez ou mudar senha e acesso.`, ...(terminal ? [TERMINAL] : [])]);
    assert.equal(await p.getByLabel('Sua senha do painel').getAttribute('type'), 'password');
    assert.equal(await p.evaluate(() => document.activeElement.hasAttribute('data-nao')), true, 'o foco cai no Cancelar');
    await p.locator('#dlg-certeza [data-nao]').click();
  }
});

test('Acts alone on is discreet: line, icon and switch change, box and title no; menu gains triangle', com, async (t) => {
  const { p, abrir, posts } = await montarTela(t);
  await abrir('revy');
  const cara = () => p.evaluate(() => { const c = (s) => getComputedStyle(document.querySelector(s)); return { fundo: c('#sozinho').backgroundColor, sombra: c('#sozinho').boxShadow, borda: c('#sozinho').borderTopWidth, cena: c('#cena').boxShadow + c('#cena').outlineStyle, titulo: document.querySelector('h1').innerHTML }; });
  const antes = await cara();
  await p.locator('[data-sozinho]').click();
  // Until dashboard says whether there is password, button waits and Enter does not count.
  await p.locator('#cf-senha').fill(SENHA); await p.locator('#dlg-certeza [data-sim]:enabled').waitFor(); await p.keyboard.press('Enter');
  await p.locator('#sozinho.on').waitFor();
  assert.deepEqual(posts.map((x) => x.corpo), [{ id: 'revy', autonomia: 'sozinho', senha: SENHA }]);
  assert.equal(await p.locator('#sozinho small').textContent(), 'Ligado: envia e publica sem perguntar a você.');
  assert.equal(await p.locator('#cf-senha').inputValue(), '', 'a senha não fica na tela');
  assert.deepEqual(await cara(), antes);
  await p.locator('#sb [aria-label*="Revy"][aria-label*="age sozinho"], #sb a:has(.sb-so)').first().waitFor();
});

test('Acts alone refused by server stays off, with sentence inside question', com, async (t) => {
  let resposta = { status: 403, json: { erro: 'Senha errada.' } };
  const { p, abrir } = await montarTela(t, { api: (rota, corpo) => (corpo && rota === '/api/agentes/autonomia' ? resposta : undefined) });
  await abrir('revy');
  await p.locator('[data-sozinho]').click();
  const pergunta = p.locator('#dlg-certeza');
  for (resposta of [resposta, { status: 429, json: { erro: 'Muitas tentativas. Aguarde um minuto e tente de novo.' } }, { status: 503, json: { erro: 'Não deu para gravar.' } }]) {
    await p.locator('#cf-senha').fill('errada'); await pergunta.locator('[data-sim]').click();
    await pergunta.getByRole('alert').getByText(resposta.json.erro).waitFor();
    assert.equal(await pergunta.isVisible(), true);
    assert.equal(await p.evaluate(() => { const e = document.activeElement; return e.id === 'cf-senha' && e.selectionEnd - e.selectionStart; }), 6, 'a senha fica marcada para escrever por cima');
  }
  await p.keyboard.press('Escape');
  assert.equal(await ligada(p, '[data-sozinho]'), 'false'); assert.equal(await p.locator('#sb .sb-so').count(), 0);
  await p.locator('[data-sozinho]').click();
  assert.equal(await p.locator('#cf-senha').inputValue(), ''); assert.equal(await pergunta.getByRole('alert').count(), 0, 'abre limpa de novo');
});

test('Always allow: list opens with each action service, and "Voltar a perguntar" removes one', com, async (t) => {
  const { p, abrir, posts } = await montarTela(t);
  await abrir('revy');
  assert.equal(await p.locator('#sempre .brand-chip').count(), 2);
  await p.locator('#sempre').click();
  assert.deepEqual(await p.locator('#dlg-sempre .cf-txt').evaluateAll((l) => l.map((e) => e.innerText)), ['Criar um evento na Google Agenda\nTrabalho', 'Atualizar no Notion\nEspaço do estúdio']);
  await p.getByRole('button', { name: /^Voltar a perguntar: criar um evento/ }).click();
  await aviso(p, 'Salvo');
  assert.deepEqual(posts.map((x) => x.corpo), [{ id: 'revy', tirar: 'composio__googlecalendar_create_event@ca_2' }]);
  assert.equal(await p.locator('#dlg-sempre [data-tirar]').count(), 1); assert.equal(await p.locator('#sempre .brand-chip').count(), 1);
});

test('odd data in name, account and person never becomes HTML', com, async (t) => {
  const mau = '<img src=x onerror=alert(1)>';
  const { p, abrir, agentes } = await montarTela(t, { api: (rota) => (rota === '/api/pessoas' ? { json: { pessoas: [{ id: 'ana', nome: mau, papel: 'dono' }, { id: 'marco', nome: mau, papel: 'colaborador', agentes: ['financas'] }] } } : rota === '/api/rotinas' ? { json: { rotinas: [{ id: 'r', agente: 'financas', nome: mau, quando: mau, ligada: true }] } } : undefined) });
  Object.assign(agentes.financas, { nome: mau, contas: [{ id: 'z', toolkit: 'gmail', apelido: mau }], sempre: [{ acao: 'composio__gmail_send_email', frase: mau }] });
  await abrir('financas');
  await p.locator('[data-sozinho]').click(); assert.ok((await p.locator('#dlg-certeza-p').textContent()).startsWith(`${mau} vai mandar`)); await p.keyboard.press('Escape');
  await p.locator('#app-gmail').click(); await p.keyboard.press('Escape');
  assert.equal(await p.locator('main img[src="x"], dialog img[src="x"]').count(), 0);
  assert.equal(await p.locator('h1').textContent(), `Configurar ${mau}`);
});

test('non-owner does not configure, not even agent they may use', com, async (t) => {
  const { p, url } = await montarTela(t, { quem: 'bia' });
  await p.goto(`${url}/agente?id=financas`);
  await p.waitForFunction(() => location.pathname !== '/agente' || document.querySelector('.nao-existe'));
  assert.equal(await p.locator('#form, [data-sozinho], #apps').count(), 0);
  const csrf = 'x', codigos = await p.evaluate(async (c) => Promise.all(['parte', 'autonomia', 'salvar'].map(async (r) => (await fetch(`/api/agentes/${r}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-painel-csrf': c }, body: JSON.stringify({ id: 'financas', dados: { nome: 'X' }, autonomia: 'sozinho', senha: 'senha-de-teste-123' }) })).status)), csrf);
  assert.deepEqual(codigos, [401, 401, 401]); // stopped being owner: session ended
});
