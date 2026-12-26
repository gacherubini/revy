// Settings (and what stayed in My profile) and "Voice conversation" line in browser (piece 9, Task 7b): summary, form, save, only owner with module on,
// 1440 and 390 px. Real server, temporary workspace, no network. Photos: VOZ_FOTOS=<folder>.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { encontrarChrome } from '../../ops/files/files.mjs';
import { criarServidor } from './server.mjs';
import { arquivoPessoas } from '../../ops/common/paths.mjs';
import { definirSenha } from '../../ops/people/password.mjs';
import { resumoDaVoz } from '../public/voice-profile.js';

const CHROME = encontrarChrome();
const FOTOS = process.env.VOZ_FOTOS;
const T = Date.parse('2026-11-11T15:00:00Z');
const sem = { skip: !CHROME, timeout: 90_000 };
const VOZ = { nome: 'Jarvis', modo: 'debochado', voz: 'Charon', paciencia: 'normal', sensibilidade: 'normal', respostas: 'curtas', camadas: { agenda: true, email: true, projetos: true } };

// t.after runs in registration order, and here cleanup must be reversed: page, server and only then folder.
// With folder deleted first, page went to /entrar and server did not close.
const limpezas = new WeakMap();
function aoFim(t, limpar) {
  if (!limpezas.has(t)) { const pilha = []; limpezas.set(t, pilha); t.after(async () => { while (pilha.length) await pilha.pop()(); }); }
  limpezas.get(t).push(limpar);
}

// Invented keys: with them the line has Edit; without the Gemini one it only says what voice needs.
const CHAVES = { GEMINI_API_KEY: 'chave-falsa-teste', OPENCLAW_GATEWAY_TOKEN: 'token-falso' };
async function subir(t, { modulos = { voz: true }, voz, env = CHAVES } = {}) {
  const raiz = await mkdtemp(join(tmpdir(), 'voz-perfil-')); aoFim(t, () => rm(raiz, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
  await mkdir(join(raiz, 'config'), { recursive: true }); await mkdir(join(raiz, 'estado'), { recursive: true }); await writeFile(join(raiz, '.env'), '');
  await writeFile(join(raiz, 'config', 'cliente.json'), JSON.stringify({ modulos, ...(voz && { voz }) }));
  await writeFile(arquivoPessoas(raiz), JSON.stringify({ ana: { dono: true } }));
  definirSenha(raiz, 'ana', 'senha-da-ana-123');
  const conversas = { donaDe: async () => null, registrar: async () => ({}), listar: async () => [] };
  const push = { avisar: async () => ({}), chavePublica: () => 'k' };
  const s = criarServidor({ raiz, senha: 'x', agora: () => T, sincronizar: () => ({ status: 'ok' }), pausaSync: 0, uso: { listar: async () => [] }, conversas, push, env });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok)); aoFim(t, () => { s.closeAllConnections(); return new Promise((ok) => s.close(ok)); });
  return { raiz, url: `http://127.0.0.1:${s.address().port}` };
}
let navegadorUnico;
test.after(async () => { await navegadorUnico?.close(); });
async function abrir(t, { pessoa = 'ana', largura = 1440, altura = 900, rotas = {}, permissao, rota = '/ajustes#geral', fusoDoNavegador, ...opcoes } = {}) {
  const srv = await subir(t, opcoes);
  const e = await fetch(srv.url + '/entrar', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ usuario: pessoa, senha: `senha-da-${pessoa}-123` }) });
  const [nome, valor] = e.headers.get('set-cookie').split(';')[0].split('=');
  navegadorUnico ??= await chromium.launch({ executablePath: CHROME, headless: true });
  const ctx = await navegadorUnico.newContext({ viewport: { width: largura, height: altura }, locale: 'pt-BR', reducedMotion: 'reduce', ...(fusoDoNavegador && { timezoneId: fusoDoNavegador }) });
  aoFim(t, () => ctx.close());
  await ctx.addCookies([{ name: nome, value: valor, url: srv.url }]);
  if (permissao) await ctx.addInitScript((v) => { Object.defineProperty(Notification, 'permission', { get: () => v }); Notification.requestPermission = async () => v; }, permissao);
  const p = await ctx.newPage();
  const pedidos = []; p.on('request', (r) => pedidos.push(new URL(r.url()).pathname));
  for (const [padrao, f] of Object.entries(rotas)) await p.route(padrao, f);
  await p.goto(srv.url + rota);
  await p.locator(rota === '/perfil' ? '#p-nome' : '.aj-folha .aj-cartao').first().waitFor();
  return { ...srv, p, pedidos, cookie: `${nome}=${valor}` };
}
const semRolagem = (p) => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const foto = async (p, nome) => { if (!FOTOS) return; mkdirSync(FOTOS, { recursive: true }); await p.screenshot({ path: join(FOTOS, nome), fullPage: true }); };

test('resumoDaVoz: name, mode and voice one line; nameless says Sem nome', () => {
  const opcoes = { modos: [{ id: 'debochado', nome: 'Debochado' }, { id: 'direto', nome: 'Direto' }] };
  assert.equal(resumoDaVoz(VOZ, opcoes), 'Jarvis, debochado, voz Charon');
  assert.equal(resumoDaVoz({ ...VOZ, nome: '', modo: 'direto', voz: 'Kore' }, opcoes), 'Sem nome, direto, voz Kore');
});

test('off: /ajustes is same HTML, without Voice line or asking voice-profile.js', sem, async (t) => {
  const desligado = await abrir(t, { modulos: {} });
  assert.equal(await desligado.p.locator('#voz-bloco').count(), 0);
  assert.ok(!desligado.pedidos.some((x) => /voz-perfil|voice-profile/.test(x)));
  const ligado = await subir(t);
  const pegar = async (srv, cookie) => (await fetch(srv.url + '/ajustes', { headers: { cookie } })).text();
  const e = await fetch(ligado.url + '/entrar', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ usuario: 'ana', senha: 'senha-da-ana-123' }) });
  const cookieLigado = e.headers.get('set-cookie').split(';')[0];
  assert.equal(await pegar(desligado, desligado.cookie), await pegar(ligado, cookieLigado));
  assert.equal((await fetch(desligado.url + '/voice-profile.js', { headers: { cookie: desligado.cookie } })).status, 404);
});

test('owner: summary, Edit opens form, Save writes and updates summary; Cancel discards', sem, async (t) => {
  const r = await abrir(t, { voz: VOZ });
  const { p } = r;
  await p.locator('#voz-resumo').waitFor();
  assert.equal(await p.locator('#voz-resumo').textContent(), 'Jarvis, debochado, voz Charon');
  assert.equal(await p.locator('#voz-janela').evaluate((d) => d.open), false);
  await foto(p, 'perfil-voz-resumo-1440.png');
  const antes = await p.locator('.aj-folha').evaluate((n) => n.getBoundingClientRect().height);
  await p.locator('#voz-editar').click();
  assert.equal(await p.locator('#voz-janela').evaluate((d) => d.open), true);
  assert.equal(await p.locator('.aj-folha').evaluate((n) => n.getBoundingClientRect().height), antes, 'o popup não mexe na página');
  assert.ok(await p.locator('#voz-janela').evaluate((d) => d.scrollHeight <= d.clientHeight), 'cabe sem rolar');
  assert.equal(await p.locator('input[name="v-modo"]').count(), 4);
  assert.equal(await p.locator('input[name="v-modo"]:checked').inputValue(), 'debochado');
  assert.ok(await semRolagem(p));
  await foto(p, 'perfil-voz-form-1440.png');
  // Cancel drops edit
  await p.locator('#v-nome').fill('Outro');
  await p.locator('#voz-cancelar').click();
  assert.equal(await p.locator('#voz-resumo').textContent(), 'Jarvis, debochado, voz Charon');
  // Edit again, swap and save
  await p.locator('#voz-editar').click();
  assert.equal(await p.locator('#v-nome').inputValue(), 'Jarvis');
  await p.locator('#v-nome').fill('Fênix');
  await p.locator('input[name="v-modo"][value="formal"]').check();
  await p.locator('#v-voz').selectOption('Kore');
  await p.locator('.voz-mais summary').click();
  await p.locator('input[name="v-pac"][value="paciente"]').check();
  await p.locator('input[name="v-sen"][value="alta"]').check();
  await p.locator('input[name="v-res"][value="normais"]').check();
  await p.getByLabel('E-mail').uncheck();
  await p.locator('#voz-form button[type="submit"]').click();
  await p.waitForFunction(() => document.querySelector('#voz-resumo').textContent === 'Fênix, formal, voz Kore');
  await p.locator('.toast', { hasText: 'Salvo. Vale a partir da próxima chamada.' }).waitFor();
  assert.equal(await p.locator('#voz-msg').textContent(), '');
  const arquivo = JSON.parse(await readFile(join(r.raiz, 'config', 'cliente.json'), 'utf8'));
  assert.deepEqual(arquivo.voz, { nome: 'Fênix', modo: 'formal', voz: 'Kore', paciencia: 'paciente', sensibilidade: 'alta', respostas: 'normais', camadas: { agenda: true, email: false, projetos: true } });
});

test('owner: out-of-rule name shows section error and writes nothing', sem, async (t) => {
  const r = await abrir(t, { voz: VOZ });
  await r.p.locator('#voz-editar').click();
  await r.p.locator('#v-nome').fill('Jar<vis>');
  await r.p.locator('#voz-form button[type="submit"]').click();
  await r.p.waitForFunction(() => document.querySelector('#voz-msg').classList.contains('erro'));
  assert.match(await r.p.locator('#voz-msg').textContent(), /letras, espaço e hífen/);
  assert.equal(JSON.parse(await readFile(join(r.raiz, 'config', 'cliente.json'), 'utf8')).voz.nome, 'Jarvis');
});

test('without the Gemini key: one line says what voice needs, with no button and no form', sem, async (t) => {
  for (const largura of [1440, 390]) {
    const r = await abrir(t, { env: { OPENCLAW_GATEWAY_TOKEN: 'token-falso' }, largura });
    await r.p.locator('#voz-resumo').waitFor();
    assert.equal(await r.p.locator('#voz-resumo').textContent(), 'Para usar, ponha uma chave do Gemini no .env do servidor (GEMINI_API_KEY) e reinicie o gateway e o painel.');
    assert.equal(await r.p.locator('#voz-bloco button, #voz-janela').count(), 0);
    assert.ok(await semRolagem(r.p));
    await foto(r.p, `perfil-voz-sem-chave-${largura}.png`);
  }
});

test('390 px phone: no side scroll, summary and form', sem, async (t) => {
  const r = await abrir(t, { voz: VOZ, largura: 390, altura: 844 });
  await r.p.locator('#voz-resumo').waitFor();
  assert.ok(await semRolagem(r.p));
  await foto(r.p, 'perfil-voz-resumo-390.png');
  await r.p.locator('#voz-editar').click();
  assert.ok(await semRolagem(r.p));
  await foto(r.p, 'perfil-voz-form-390.png');
});

test('without voz key in file: form opens with defaults (nameless, direct, Charon)', sem, async (t) => {
  const r = await abrir(t);
  await r.p.locator('#voz-resumo').waitFor();
  assert.equal(await r.p.locator('#voz-resumo').textContent(), 'Sem nome, direto, voz Charon');
});

test('profile: success becomes toast with role=status; error and "Enviando" stay on badge line', sem, async (t) => {
  const { p } = await abrir(t, { rota: '/perfil' });
  const caixa = p.locator('#avisos');
  assert.equal(await caixa.getAttribute('role'), 'status');
  assert.equal(await caixa.getAttribute('aria-live'), 'polite');
  await p.locator('#p-nome').fill('Ana Maria'); await p.locator('#p-nome').blur();
  await p.locator('.toast').waitFor();
  assert.equal(await p.locator('.toast').textContent(), 'Nome salvo.');
  assert.equal(await p.locator('#cracha-msg').innerText(), '');
  const png = Buffer.from(await p.evaluate(() => { const c = document.createElement('canvas'); c.width = c.height = 8; return c.toDataURL().split(',')[1]; }), 'base64'); // enquadrar decodes: must be real image
  await p.locator('#p-foto').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: png });
  // Photo goes through enquadrar; only cropped square goes up.
  await p.locator('#enquadrar[open] #enq-salvar').click();
  await p.waitForFunction(() => document.querySelector('.toast')?.textContent === 'Foto trocada.');
  assert.equal(await p.locator('#cracha-msg').innerText(), '');
  await p.locator('#tirar-foto').click();
  await p.waitForFunction(() => document.querySelector('.toast')?.textContent === 'Foto tirada.');
  assert.equal(await p.locator('.toast').count(), 1);
  await p.locator('#p-foto').setInputFiles({ name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('x') });
  assert.equal(await p.locator('#cracha-msg').innerText(), 'Use uma foto png, jpg ou webp.');
  assert.equal(await p.locator('#cracha-msg').evaluate((e) => e.classList.contains('erro')), true);
  assert.equal(await semRolagem(p), true);
});

test('changing password with empty field: error shows in form, not browser bubble', sem, async (t) => {
  const { p } = await abrir(t, { rota: '/perfil' });
  await p.click('#senha-abrir');
  assert.equal(await p.locator('#senha-form').evaluate((f) => f.noValidate), true, 'sem validação nativa');
  await p.locator('#senha-form [type=submit]').click();
  assert.equal(await p.locator('#senha-msg').textContent(), 'Preencha a senha atual.');
  assert.equal(await p.locator('#senha-msg').evaluate((n) => n.classList.contains('erro')), true);
  assert.equal(await p.locator('#s-atual').getAttribute('aria-invalid'), 'true');
  assert.equal(await p.locator('#s-atual').evaluate((n) => n === document.activeElement), true);
  await p.fill('#s-atual', 'senha-da-ana-123');
  // Typing in field already removes error mark and message, without waiting next send.
  assert.equal(await p.locator('#s-atual').getAttribute('aria-invalid'), null);
  assert.equal(await p.locator('#senha-msg').textContent(), '');
  await p.locator('#senha-form [type=submit]').click();
  assert.equal(await p.locator('#senha-msg').textContent(), 'Preencha a senha nova.');
  assert.equal(await p.locator('#s-atual').getAttribute('aria-invalid'), null);
});

test('changing password: error under wrong field, also short password and different repeat', sem, async (t) => {
  const { p } = await abrir(t, { rota: '/perfil' });
  await p.click('#senha-abrir');
  const minimo = await p.locator('#senha-minimo').textContent();
  assert.match(minimo, /^Pelo menos \d+ letras ou números\.$/);
  const enviar = async (nova, conf) => { await p.fill('#s-atual', 'senha-da-ana-123'); await p.fill('#s-nova', nova); await p.fill('#s-conf', conf); await p.locator('#senha-form [type=submit]').click(); };
  const onde = () => p.evaluate(() => [document.querySelector('#senha-msg').previousElementSibling.id, document.activeElement.id, document.activeElement.getAttribute('aria-invalid')]);
  await enviar('abc', 'abc');
  assert.match(await p.locator('#senha-msg').textContent(), /precisa de pelo menos/);
  assert.deepEqual(await onde(), ['s-nova', 's-nova', 'true']);
  await enviar('uma-senha-nova-456', 'outra-senha-nova-456');
  assert.equal(await p.locator('#senha-msg').textContent(), 'As duas senhas novas não são iguais.');
  assert.deepEqual(await onde(), ['s-conf', 's-conf', 'true']);
  await enviar('uma-senha-nova-456', 'uma-senha-nova-456');
  await p.locator('.toast', { hasText: 'Senha trocada.' }).waitFor();
  assert.equal(await p.locator('#senha-form').isVisible(), false);
  assert.equal(await p.evaluate(() => document.activeElement.id), 'senha-abrir', 'o foco volta para o botão');
});

const AVISOS = '/ajustes#notificacoes';
for (const [permissao, frase, botao] of [['default', /^Desligados/, true], ['granted', /^Ligados/, false], ['denied', /^Bloqueados/, false]]) {
  test(`phone notices with permission${permissao}`, sem, async (t) => {
    const { p } = await abrir(t, { modulos: {}, permissao, rota: AVISOS });
    await p.locator('#aj-push .aj-txt span', { hasText: frase }).waitFor();
    assert.equal(await p.locator('#aj-push [data-a="push"]').isVisible(), botao);
  });
}

test('phone notices: failing enable says so and leaves button to retry', sem, async (t) => {
  const { p } = await abrir(t, { modulos: {}, permissao: 'default', rota: AVISOS, rotas: { '**/sw.js': (r) => r.abort() } });
  await p.click('#aj-push [data-a="push"]');
  await p.locator('#aj-push .aj-txt span', { hasText: 'Não consegui ativar agora. Tente de novo.' }).waitFor();
  assert.equal(await p.locator('#aj-push [data-a="push"]').isEnabled(), true);
});

test('Language: is first preference, switching makes dashboard English', sem, async (t) => {
  const { p } = await abrir(t, { voz: VOZ });
  await p.locator('#voz-bloco').waitFor();
  const titulos = () => p.locator('.aj-folha .aj-cartao :is(.aj-txt b, h3)').allTextContents();
  assert.deepEqual(await titulos(), ['Idioma', 'Fuso horário', 'Tamanho do texto', 'Conversa por voz', 'Detalhes técnicos']);
  await p.click('#aj-abas a[href="#notificacoes"]');
  await p.locator('#aj-push').waitFor();
  assert.deepEqual((await titulos()).slice(0, 3), ['Neste aparelho', 'Sons', 'Horário de silêncio']);
  await p.click('#aj-abas a[href="#geral"]');
  await p.selectOption('[data-m="idioma"]', 'en');
  await p.locator('h1', { hasText: 'Settings' }).waitFor();
  await p.locator('#voz-bloco').waitFor();
  assert.equal(await p.locator('[data-m="idioma"]').inputValue(), 'en');
  assert.equal(await p.locator('#voz-resumo').textContent(), 'Jarvis, cheeky, voice Charon');
});

test('profile neither shows nor asks usage', sem, async (t) => {
  const { p, pedidos } = await abrir(t, { modulos: { voz: true, contasClaude: true }, rota: '/perfil' });
  await p.locator('#p-papel', { hasText: /\w/ }).waitFor();
  await p.waitForTimeout(400);
  // Preferences, voice and Claude accounts left here: neither on screen nor requested.
  assert.equal(await p.locator('#grupos, #idioma, #fuso, #push-ligar, #sons-troca, #tec-troca, #voz-bloco, #contas-claude').count(), 0);
  assert.ok(!pedidos.some((x) => /voz-perfil|claude-contas/.test(x)));
  assert.doesNotMatch(await p.locator('main').innerText(), /US\$|Meu uso/);
  assert.ok(!pedidos.includes('/api/perfil/uso'));
  assert.equal(await p.locator('#p-papel').textContent(), 'Dono');
});

test('Time zone: owner switches, page returns with new one and device one on top', sem, async (t) => {
  const { p, raiz } = await abrir(t, { fusoDoNavegador: 'Asia/Tokyo' });
  const campo = p.getByRole('combobox', { name: 'Fuso horário' });
  await campo.waitFor(); assert.equal(await campo.inputValue(), 'America/Sao_Paulo');
  assert.equal(await campo.locator('optgroup').first().getAttribute('label'), 'Deste aparelho');
  assert.equal(await campo.locator('optgroup').first().locator('option').getAttribute('value'), 'Asia/Tokyo');
  await foto(p, 'fuso-1440.png');
  await campo.selectOption('Europe/Lisbon');
  await p.waitForFunction(() => document.documentElement.dataset.fuso === 'Europe/Lisbon');
  assert.equal(await p.getByRole('combobox', { name: 'Fuso horário' }).inputValue(), 'Europe/Lisbon');
  assert.equal(JSON.parse(await readFile(join(raiz, 'config', 'cliente.json'), 'utf8')).fuso, 'Europe/Lisbon');
  await p.setViewportSize({ width: 390, height: 844 }); assert.ok(await semRolagem(p)); await foto(p, 'fuso-390.png');
});
