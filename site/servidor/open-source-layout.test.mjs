// The screens of the open source agent in the browser, against the real server: Configure, Routines, New agent, chat and Team.
// OPEN_SOURCE_SHOTS=<folder> saves screenshots.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { encontrarChrome } from '../../ops/arquivos/arquivos.mjs';
import { definirSenha } from '../../ops/pessoas/senha.mjs';
import { criarServidor } from './server.mjs';
import { filaEmMemoria } from '../../ops/rotinas/fila.mjs';

const CHROME = encontrarChrome(), SHOTS = process.env.OPEN_SOURCE_SHOTS;
const with_ = { skip: !CHROME, timeout: 90_000 };
const TOKEN = 'github_pat_abcdefghijklmnopqrstuvwxyz012345';
const github = async (url, o) => (String(url).endsWith('/user') ? Response.json({ login: 'ana-gh' }) : { status: o.method === 'GET' ? 200 : String(url).endsWith('/comments') ? 422 : 403, body: null });
const BLOCK = { repo: 'dono/projeto', account: 'pessoal', state: 'stopped', model: 'sonnet', effort: 'medium' };
const EVENT = { id: 'ev', pessoa: 'ana', nome: 'Revisão das PRs de outro projeto', pedido: 'Revise a PR.', gatilho: { tipo: 'github', alvo: 'prs', consulta: 'repo:dono/outro review-requested:@me' }, executor: { tipo: 'claude-code', conta: 'pessoal', repo: 'dono/outro' }, entrega: 'review' };

let browser;
test.after(async () => { await browser?.close(); });

async function open(t, { path, width = 1440, height = 900, theme = 'dark', lang = 'pt', block = BLOCK, modules = {}, accounts } = {}) {
  const raiz = await mkdtemp(join(tmpdir(), 'open-source-layout-'));
  t.after(() => rm(raiz, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  await mkdir(join(raiz, 'config'), { recursive: true }); await mkdir(join(raiz, 'estado'), { recursive: true }); await writeFile(join(raiz, '.env'), '');
  await writeFile(join(raiz, 'config', 'cliente.json'), JSON.stringify({ modulos: { openSource: true, rotinas: true, rotinasEvento: true, contasClaude: true, ...modules } }));
  await writeFile(join(raiz, 'config', 'pessoas.json'), JSON.stringify({ ana: { dono: true } }));
  await writeFile(join(raiz, 'config', 'crons.json'), JSON.stringify([EVENT]));
  if (accounts) await writeFile(join(raiz, 'config', 'contas-claude.json'), JSON.stringify({ padrao: accounts[0], contas: accounts.map((nome) => ({ nome })) }));
  const agents = block ? { github: { nome: 'Cuida do GitHub', personagem: 'medico', faz: 'Responde issues e revisa pull requests.', instrucoes: 'Seja gentil.', contas: [], criadoEm: '2026-12-01T00:00:00.000Z', openSource: block } } : {};
  await writeFile(join(raiz, 'config', 'agentes.json'), JSON.stringify({ agentes: agents }));
  definirSenha(raiz, 'ana', 'senha-da-ana-123');
  const server = criarServidor({ raiz, senha: 'x', env: {}, fila: filaEmMemoria(), sincronizar: () => ({ status: 'ok' }), pausaSync: 0, regenerarConfig: async () => {}, buscarGithub: github, ownersLogin: async () => 'ana-gh', buscar: async () => ({ json: async () => ({}) }) });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${server.address().port}`;
  const login = await fetch(`${url}/entrar`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ usuario: 'ana', senha: 'senha-da-ana-123' }) });
  const [name, value] = login.headers.get('set-cookie').split(';')[0].split('=');
  browser ??= await chromium.launch({ executablePath: CHROME, headless: true });
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' });
  t.after(async () => { await context.close(); server.closeAllConnections(); await new Promise((ok) => server.close(ok)); });
  await context.addCookies([{ name, value, url }, { name: 'painel_idioma', value: lang, url }]);
  await context.addInitScript((x) => localStorage.setItem('revy-tema', x), theme);
  const page = await context.newPage(), errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(url + path);
  const saved = async () => JSON.parse(await readFile(join(raiz, 'config', 'agentes.json'), 'utf8')).agentes;
  return { page, url, raiz, errors, saved };
}
const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
async function shot(page, name) {
  if (!SHOTS) return;
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(() => [...document.images].every((i) => !i.checkVisibility() || i.complete));
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: true });
}
const configure = async (t, options = {}) => {
  const s = await open(t, { path: '/agente?id=github', ...options });
  await s.page.locator('#os-state [aria-checked=true]').waitFor();
  return s;
};

test('Configure: state, repository, model and key, and nothing this kind doesn\'t have', with_, async (t) => {
  const { page, errors } = await configure(t);
  assert.deepEqual(await page.locator('#os-state [role=radio]').allTextContents(), ['Parado', 'Ensaio', 'Trabalhando']);
  assert.equal(await page.locator('#os-repo').inputValue(), 'dono/projeto');
  assert.equal(await page.locator('#os-open-model small').textContent(), 'Claude Sonnet, médio');
  assert.equal(await page.locator('#os-account-box').isVisible(), false, 'only one account: no choice');
  assert.equal(await page.locator('#os-key').getAttribute('type'), 'password');
  assert.equal(await page.locator('#apps, #ajustes, [data-aprende], #abre-rotinas, #abre-projetos, #abre-pessoas, .cf-canal').count(), 0);
  assert.deepEqual(errors, []);
  await shot(page, 'configure-1440-dark-pt');
});

test('Configure: working waits for the key; saving it connects, removing it goes back to rehearsing', with_, async (t) => {
  const { page, saved } = await configure(t);
  const working = page.locator('#os-state [data-v=working]');
  assert.equal(await working.getAttribute('aria-disabled'), 'true');
  await working.click({ force: true });
  await page.locator('.toast', { hasText: 'Salve a chave do GitHub' }).waitFor();
  assert.equal((await saved()).github.openSource.state, 'stopped');
  await page.locator('#os-key').fill('ghp_wrong');
  await page.locator('#os-key').press('Enter');
  await page.locator('#os-key-error', { hasText: 'fine-grained' }).waitFor();
  await page.locator('#os-key').fill(TOKEN);
  await page.locator('#os-key-form button').click();
  await page.locator('#os-connected').waitFor();
  assert.equal(await page.locator('#os-key').inputValue(), '');
  assert.ok(!(await page.content()).includes(TOKEN));
  await working.click();
  await page.locator('.toast', { hasText: 'Salvo' }).first().waitFor();
  await page.waitForFunction(() => document.querySelector('#os-state [data-v=working]').getAttribute('aria-checked') === 'true');
  await assertEventually(async () => (await saved()).github.openSource.state === 'working');
  await shot(page, 'configure-connected-1440-dark-pt');
  await page.locator('#os-remove').click();
  await page.locator('#os-key-form').waitFor();
  await page.waitForFunction(() => document.querySelector('#os-state [data-v=rehearsal]').getAttribute('aria-checked') === 'true');
  assert.equal((await saved()).github.openSource.state, 'rehearsal');
});
async function assertEventually(check) {
  for (let i = 0; i < 100; i++) { if (await check()) return; await new Promise((ok) => setTimeout(ok, 50)); }
  assert.fail('did not happen');
}

test('Configure: a new repository drops the key; model and account save on the spot', with_, async (t) => {
  const { page, saved } = await configure(t, { accounts: ['pessoal', 'trabalho'] });
  await page.locator('#os-key').fill(TOKEN);
  await page.locator('#os-key').press('Enter');
  await page.locator('#os-connected').waitFor();
  await page.locator('#os-repo').fill('dono/outro');
  await page.locator('#os-repo-form button').click();
  await page.locator('#os-key-form').waitFor();
  assert.equal((await saved()).github.openSource.repo, 'dono/outro');
  await page.locator('#os-repo').fill('sem-barra');
  await page.locator('#os-repo').press('Enter');
  await page.locator('#os-repo-error', { hasText: 'dono/nome' }).waitFor();
  await page.locator('#os-account').selectOption('trabalho');
  await assertEventually(async () => (await saved()).github.openSource.account === 'trabalho');
  await page.locator('#os-open-model').click();
  await page.locator('#os-versions [data-v=opus]').click();
  await page.locator('#os-efforts [data-v=high]').click();
  await assertEventually(async () => { const o = (await saved()).github.openSource; return o.model === 'opus' && o.effort === 'high'; });
});

test('Configure at 390 px, light and in English: nothing spills sideways', with_, async (t) => {
  const { page, errors } = await configure(t, { width: 390, height: 844, theme: 'light', lang: 'en', accounts: ['pessoal', 'trabalho'] });
  assert.ok(await fits(page));
  assert.deepEqual(await page.locator('#os-state [role=radio]').allTextContents(), ['Stopped', 'Rehearsal', 'Working']);
  assert.match(await page.locator('#os').textContent(), /GitHub repository[\s\S]*Claude account[\s\S]*GitHub key/);
  assert.deepEqual(errors, []);
  await shot(page, 'configure-390-light-en');
});

test('Configure on a small desktop window: the column fits without scrolling the page', with_, async (t) => {
  const { page } = await configure(t, { width: 1280, height: 720, accounts: ['pessoal', 'trabalho'] });
  assert.equal(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight), true);
  await shot(page, 'configure-1280-720');
});

const routines = async (t, options = {}) => {
  const s = await open(t, { path: '/rotinas', ...options });
  await s.page.locator('#rotinas[aria-busy="false"]').waitFor();
  return s;
};
const group = (page, title) => page.locator('#rt-faixas section', { has: page.locator('h2', { hasText: title }) });

test('Routines: the agent sits with the event routines, with its face and a switch, and no other control', with_, async (t) => {
  const { page, saved, raiz, errors } = await routines(t, { block: { ...BLOCK, state: 'rehearsal' } });
  const events = group(page, 'Quando algo acontece');
  assert.equal(await events.locator('.rt-pilula').count(), 2);
  const row = events.locator('.rt-repo');
  assert.match(await row.locator('.rt-pilula').textContent(), /Cuida do GitHubQuando algo novo chegar em dono\/projeto/);
  assert.equal(await row.locator('img').getAttribute('src'), '/personagens/medico-rosto.png');
  assert.equal(await row.locator('.rt-pilula').getAttribute('href'), '/agente?id=github');
  assert.equal(await row.locator('button').count(), 1, 'only the switch');
  await shot(page, 'routines-1440-dark-pt');
  const crons = await readFile(join(raiz, 'config', 'crons.json'), 'utf8');
  await row.getByRole('switch', { name: 'Ligar Cuida do GitHub' }).press('Enter');
  await group(page, 'Desligadas').locator('.rt-repo').waitFor();
  assert.equal((await saved()).github.openSource.state, 'stopped');
  await group(page, 'Desligadas').locator('[role=switch]').click();
  await events.locator('.rt-repo').waitFor();
  assert.equal((await saved()).github.openSource.state, 'rehearsal', 'on without a key only rehearses');
  assert.equal(await readFile(join(raiz, 'config', 'crons.json'), 'utf8'), crons);
  await events.locator('.rt-repo .rt-pilula').click();
  await page.waitForURL((u) => u.pathname === '/agente');
  assert.deepEqual(errors, []);
});

test('Routines: "Nova rotina" doesn\'t offer it, and its address leads to Configure', with_, async (t) => {
  const { page, url } = await routines(t);
  await page.locator('#nova-rotina').click();
  await page.waitForURL((u) => u.pathname === '/conversa', { timeout: 10_000 });
  await page.goto(`${url}/rotinas?id=open-source%3Agithub`);
  await page.waitForURL((u) => u.pathname === '/agente' && u.search === '?id=github');
});

test('Routines at 390 px, light and in English', with_, async (t) => {
  const { page } = await routines(t, { width: 390, height: 844, theme: 'light', lang: 'en' });
  assert.match(await page.locator('.rt-repo').textContent(), /When something new arrives in dono\/projeto/);
  assert.ok(await fits(page));
  await shot(page, 'routines-390-light-en');
});

const create = async (t, options = {}) => {
  const s = await open(t, { path: '/agentes/novo', block: null, ...options });
  await s.page.locator('#form').waitFor();
  await s.page.locator('#moldes-abrir').click();
  await s.page.locator('.an-molde', { hasText: options.lang === 'en' ? 'GitHub reviewer' : 'Cuida do GitHub' }).click();
  return s;
};

test('New agent: the template asks for the repository, shows only Claude and creates a stopped agent', with_, async (t) => {
  const { page, saved, errors } = await create(t);
  assert.equal(await page.locator('#boneco').getAttribute('src'), '/personagens/medico.png');
  await page.locator('#criar').click();
  await page.locator('#falta-repo').waitFor();
  assert.equal(await page.locator('#repo').getAttribute('placeholder'), 'dono/projeto');
  await page.locator('#repo').fill('dono/projeto');
  await shot(page, 'new-agent-1-1440-dark-pt');
  await page.locator('#criar').click();
  assert.deepEqual(await page.locator('#ias button').allTextContents(), ['Claude']);
  assert.equal(await page.locator('#versoes [aria-checked=true]').textContent(), 'Sonnet');
  assert.equal(await page.locator('#esforcos [aria-checked=true]').textContent(), 'Médio');
  assert.equal(await page.locator('#bloco-contas, #aprende, #campo-conta').filter({ visible: true }).count(), 0);
  await shot(page, 'new-agent-2-1440-dark-pt');
  await page.locator('#criar').click();
  await page.waitForURL((u) => u.pathname === '/agente');
  const [agent] = Object.values(await saved());
  assert.deepEqual(agent.openSource, { repo: 'dono/projeto', account: 'pessoal', state: 'stopped', model: 'sonnet', effort: 'medium' });
  assert.equal(agent.personagem, 'medico'); assert.deepEqual(agent.contas, []); assert.equal(agent.aprende, undefined);
  assert.deepEqual(errors, []);
});

test('New agent at 390 px, light and in English: the account is a choice only when there is more than one', with_, async (t) => {
  const { page, saved } = await create(t, { width: 390, height: 844, theme: 'light', lang: 'en', accounts: ['pessoal', 'trabalho'] });
  await page.locator('#repo').fill('dono/projeto');
  assert.ok(await fits(page));
  await shot(page, 'new-agent-1-390-light-en');
  await page.locator('#criar').click();
  await page.locator('#conta-claude').selectOption('trabalho');
  assert.ok(await fits(page));
  await shot(page, 'new-agent-2-390-light-en');
  await page.locator('#criar').click();
  await page.waitForURL((u) => u.pathname === '/agente');
  assert.equal(Object.values(await saved())[0].openSource.account, 'trabalho');
});

test('New agent with the module off: no such template', with_, async (t) => {
  const { page } = await open(t, { path: '/agentes/novo', block: null, modules: { openSource: false } });
  await page.locator('#form').waitFor();
  await page.locator('#moldes-abrir').click();
  assert.equal(await page.locator('.an-molde', { hasText: 'Cuida do GitHub' }).count(), 0);
});

const THREAD = { id: '6b7f1f0e-1c1a-4a55-9a1e-000000000001', agente: 'github', titulo: 'Cuida do GitHub · #7 Erro ao abrir', quando: '2026-12-20T12:00:00.000Z', mensagens: [{ role: 'assistant', texto: `Ensaio: a resposta que eu daria está aqui.\n\n\`\`\`\n${'Not checked: I did not run anything or try it in a browser. '.repeat(6)}\n\`\`\``, quando: '2026-12-20T12:00:00.000Z' }] };
const chat = async (t, options = {}) => {
  const s = await open(t, { path: '/api/agentes', ...options });
  await s.page.route((u) => u.pathname === '/api/conversas', (r) => r.fulfill({ json: { conversas: [THREAD] } }));
  // This machine may have no Claude: the page is told that it does.
  await s.page.route((u) => u.pathname === '/api/agente', async (r) => {
    const answer = await r.fetch(), state = await answer.json(), own = state.seletores?.['open-source'];
    if (own) Object.assign(own, { aviso: null, modelos: own.modelos.map((m) => ({ ...m, disponivel: true, aviso: null })) });
    if (state.agente) Object.assign(state.agente, { disponivel: true, motivo: null });
    return r.fulfill({ response: answer, json: { ...state, ...('disponivel' in state && { disponivel: true, motivo: null }) } });
  });
  await s.page.goto(`${s.url}/conversa?agente=github`);
  await s.page.locator('#cabeca-agente strong').waitFor();
  return s;
};

test('Chat: it takes a message, with nothing to choose or attach', with_, async (t) => {
  const { page, errors } = await chat(t);
  await page.locator('#conversa', { hasText: 'a resposta que eu daria' }).waitFor().catch(async () => { await page.getByText('#7 Erro ao abrir').first().click(); await page.locator('#conversa', { hasText: 'a resposta que eu daria' }).waitFor(); });
  assert.ok(await page.locator('#conversa pre').first().evaluate((e) => e.scrollWidth <= e.clientWidth), 'long lines wrap');
  const sent = page.waitForRequest((r) => new URL(r.url()).pathname === '/api/claude-code/mensagem', { timeout: 6000 }); sent.catch(() => {});
  await page.locator('#pedido').fill('o que chegou hoje?'); await page.locator('#enviar').click();
  assert.equal((await sent).postDataJSON().agente, 'github');
  const answer = await (await sent).response(); assert.ok(!/Modelo indispon/.test(await answer.text()), 'the model of its card, whatever the page has');
  assert.equal(await page.locator('#modelo-escolha, .cv-mais, #agente-motivo').filter({ visible: true }).count(), 0);
  await shot(page, 'chat-1440-dark-pt');
  await page.locator('#gv-abrir, [aria-controls=gaveta]').first().click();
  await page.locator('#gv-linhas li').first().waitFor();
  assert.equal(await page.locator('#gv-linhas li').count(), 1, 'only the instructions');
  assert.equal(await page.locator('#gv-modelo').isVisible(), false);
  assert.deepEqual(errors, []);
});

test('Chat at 390 px, light and in English', with_, async (t) => {
  const { page } = await chat(t, { width: 390, height: 844, theme: 'light', lang: 'en' });
  assert.equal(await page.locator('#pedido').isDisabled(), false);
  assert.equal(await page.locator('#modelo-escolha, .cv-mais').filter({ visible: true }).count(), 0);
  assert.ok(await fits(page));
  await shot(page, 'chat-390-light-en');
});

test('Team: it shows with its face like any other, and opens its chat', with_, async (t) => {
  const { page, errors } = await open(t, { path: '/' });
  const row = page.locator('.eq-item[data-id=github]');
  await row.waitFor();
  assert.match(await row.textContent(), /Cuida do GitHub/);
  assert.ok((await row.innerHTML()).includes('medico'));
  await shot(page, 'team-1440-dark-pt');
  await row.locator('.eq-link').click();
  await page.locator('#cabeca-agente strong', { hasText: 'Cuida do GitHub' }).waitFor();
  assert.deepEqual(errors, []);
});
