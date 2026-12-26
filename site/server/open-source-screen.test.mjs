// The open source agent on the dashboard: what the screens read, the partial changes, the key routes and its row on Routines.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { criarServidor } from './server.mjs';
import { definirSenha } from '../../ops/people/password.mjs';

const TOKEN = 'github_pat_abcdefghijklmnopqrstuvwxyz012345';
const BLOCK = { repo: 'dono/projeto', account: 'pessoal', state: 'stopped', model: 'sonnet', effort: 'medium' };
const AGENT = { nome: 'Cuida do GitHub', personagem: 'medico', faz: 'Cuida do repositório.', instrucoes: '', contas: [] };
/** GitHub as the proofs of saveKey see a good key. */
const github = async (url, o) => (String(url).endsWith('/user') ? Response.json({ login: 'ana-gh' }) : { status: o.method === 'GET' ? 200 : String(url).endsWith('/comments') ? 422 : 403, body: null });
let owner = 'ana-gh';

async function start(t, { modules = { openSource: true, rotinas: true }, block = BLOCK } = {}) {
  const raiz = mkdtempSync(join(tmpdir(), 'open-source-screen-'));
  mkdirSync(join(raiz, 'config')); mkdirSync(join(raiz, 'estado')); writeFileSync(join(raiz, '.env'), '');
  writeFileSync(join(raiz, 'config', 'pessoas.json'), JSON.stringify({ ana: { dono: true }, bia: { dono: true } }));
  writeFileSync(join(raiz, 'config', 'cliente.json'), JSON.stringify({ modulos: modules }));
  writeFileSync(join(raiz, 'config', 'agentes.json'), JSON.stringify({ agentes: { github: { ...AGENT, criadoEm: '2026-12-01T00:00:00.000Z', openSource: block }, financas: { ...AGENT, nome: 'Finanças' } } }));
  definirSenha(raiz, 'ana', 'senha-da-ana-123'); definirSenha(raiz, 'bia', 'senha-da-bia-123');
  const server = criarServidor({ raiz, senha: 'x', sincronizar: () => ({ status: 'ok' }), pausaSync: 0, regenerarConfig: async () => {}, buscarGithub: github, ownersLogin: async () => owner, env: {} }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { await new Promise((ok) => { server.close(ok); server.closeAllConnections(); }); rmSync(raiz, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); });
  const url = `http://127.0.0.1:${server.address().port}`;
  const login = async (usuario, senha) => (await fetch(`${url}/entrar`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ usuario, senha }) })).headers.get('set-cookie').split(';')[0];
  const cookie = await login('ana', 'senha-da-ana-123'), guest = await login('bia', 'senha-da-bia-123');
  writeFileSync(join(raiz, 'config', 'pessoas.json'), JSON.stringify({ ana: { dono: true }, bia: {} })); // only an owner can sign in; bia stops being one
  const get = async (path) => { const r = await fetch(url + path, { headers: { cookie } }); return { status: r.status, text: await r.text() }; };
  const { csrf } = JSON.parse((await get('/api/agentes')).text);
  const post = async (path, body, { as = cookie, token = csrf } = {}) => {
    const r = await fetch(url + path, { method: 'POST', headers: { cookie: as, 'content-type': 'application/json', 'x-painel-csrf': token }, body: JSON.stringify(body) });
    const text = await r.text();
    return { status: r.status, text, data: JSON.parse(text) };
  };
  const part = (change, id = 'github') => post('/api/agentes/parte', { id, dados: { openSource: change } });
  const saved = () => JSON.parse(readFileSync(join(raiz, 'config', 'agentes.json'), 'utf8')).agentes;
  const keyFile = join(raiz, 'estado', 'conexoes', 'open-source-github.json');
  return { raiz, get, post, part, saved, keyFile, guest };
}
const card = async (s) => JSON.parse((await s.get('/api/agentes?id=github')).text).agentes[0];

test('the screens read the block and whether there is a key, never the token', async (t) => {
  const s = await start(t);
  assert.deepEqual((await card(s)).openSource, { ...BLOCK, connected: false });
  assert.equal((await card(s)).tipo, 'open-source');
  const r = await s.post('/api/agentes/github-key', { id: 'github', token: TOKEN });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data, { connected: true, openSource: { ...BLOCK, connected: true } });
  for (const text of [r.text, (await s.get('/api/agentes')).text, (await s.get('/api/agentes?id=github')).text, (await s.get('/api/rotinas')).text]) assert.doesNotMatch(text, /github_pat_/);
  const options = JSON.parse((await s.get('/api/agentes/opcoes')).text);
  assert.equal(options['open-source'], true);
  assert.deepEqual(options.openSourceAccounts, { default: 'pessoal', names: ['pessoal'] });
});

test('a partial change is merged over the saved block', async (t) => {
  const s = await start(t);
  assert.equal((await s.part({ effort: 'high' })).status, 200);
  assert.deepEqual(s.saved().github.openSource, { ...BLOCK, effort: 'high' });
  assert.equal((await s.part({ state: 'rehearsal' })).status, 200);
  assert.deepEqual(s.saved().github.openSource, { ...BLOCK, effort: 'high', state: 'rehearsal' });
});

test('the block only changes on an agent that already has it, and with known values', async (t) => {
  const s = await start(t);
  assert.equal((await s.part({ repo: 'dono/outro' }, 'financas')).status, 400);
  assert.equal(s.saved().financas.openSource, undefined);
  for (const change of [{ repo: 'sem-barra' }, { token: TOKEN }, { connected: true }, { state: 'publishing' }, 'working']) assert.equal((await s.part(change)).status, 400, JSON.stringify(change));
  assert.deepEqual(s.saved().github.openSource, BLOCK);
});

test('working without a key is refused; with a key it is accepted', async (t) => {
  const s = await start(t);
  const r = await s.part({ state: 'working' });
  assert.equal(r.status, 400);
  assert.equal(r.data.erro, 'Salve a chave do GitHub antes de pôr o agente para trabalhar.');
  const whole = await s.post('/api/agentes/salvar', { id: 'github', dados: { ...AGENT, openSource: { ...BLOCK, state: 'working' } } });
  assert.equal(whole.status, 400);
  const born = await s.post('/api/agentes/criar', { dados: { ...AGENT, nome: 'Outro', openSource: { ...BLOCK, state: 'working' } } });
  assert.equal(born.status, 400);
  assert.equal(s.saved().github.openSource.state, 'stopped');
  await s.post('/api/agentes/github-key', { id: 'github', token: TOKEN });
  assert.equal((await s.part({ state: 'working' })).status, 200);
  assert.equal(s.saved().github.openSource.state, 'working');
});

test('changing the repository removes the key and stops publishing', async (t) => {
  const s = await start(t);
  await s.post('/api/agentes/github-key', { id: 'github', token: TOKEN });
  await s.part({ state: 'working' });
  assert.equal((await s.part({ repo: 'dono/projeto' })).status, 200);
  assert.ok(existsSync(s.keyFile), 'the same repository keeps the key');
  assert.equal((await s.part({ repo: 'dono/outro', state: 'working' })).status, 400);
  assert.equal((await s.part({ repo: 'dono/outro' })).status, 200);
  assert.ok(!existsSync(s.keyFile));
  assert.deepEqual((await card(s)).openSource, { ...BLOCK, repo: 'dono/outro', state: 'rehearsal', connected: false });
});

test('removing the key leaves a working agent rehearsing; deleting the agent removes it too', async (t) => {
  const s = await start(t);
  await s.post('/api/agentes/github-key', { id: 'github', token: TOKEN });
  await s.part({ state: 'working' });
  const r = await s.post('/api/agentes/github-key/remove', { id: 'github' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data, { connected: false, openSource: { ...BLOCK, state: 'rehearsal', connected: false } });
  assert.ok(!existsSync(s.keyFile));
  await s.post('/api/agentes/github-key', { id: 'github', token: TOKEN });
  assert.equal((await s.post('/api/agentes/apagar', { id: 'github' })).status, 200);
  assert.ok(!existsSync(s.keyFile));
});

test('the key routes are for the owner, with the page CSRF, on an open source agent', async (t) => {
  const s = await start(t);
  for (const path of ['/api/agentes/github-key', '/api/agentes/github-key/remove']) {
    assert.equal((await s.post(path, { id: 'github', token: TOKEN }, { as: s.guest })).status === 200, false, path);
    assert.equal((await s.post(path, { id: 'github', token: TOKEN }, { token: 'x' })).status, 403, path);
    assert.equal((await s.post(path, { id: 'financas', token: TOKEN })).status, 404, path);
    assert.equal((await s.post(path, { id: '../x', token: TOKEN })).status, 404, path);
  }
  const bad = await s.post('/api/agentes/github-key', { id: 'github', token: 'ghp_classic_token_not_accepted' });
  assert.equal(bad.status, 400); assert.doesNotMatch(bad.text, /ghp_/);
  assert.ok(!existsSync(s.keyFile));
});

test('its row on Routines: the switch stops it, rehearses without a key and works with one, and crons.json is not written', async (t) => {
  const s = await start(t);
  const rows = async () => JSON.parse((await s.get('/api/rotinas')).text).eventos;
  assert.deepEqual(await rows(), [{ id: 'open-source:github', tipo: 'open-source', agente: 'github', pessoa: 'ana', nome: 'Cuida do GitHub', repo: 'dono/projeto', ligada: false, ultimas: [] }]);
  const turn = (ligada) => s.post('/api/rotinas/ligar', { id: 'open-source:github', ligada });
  let r = await turn(true);
  assert.equal(r.status, 200); assert.equal(r.data.rotina.ligada, true);
  assert.equal(s.saved().github.openSource.state, 'rehearsal');
  await turn(false);
  assert.equal(s.saved().github.openSource.state, 'stopped');
  await s.post('/api/agentes/github-key', { id: 'github', token: TOKEN });
  await turn(true);
  assert.equal(s.saved().github.openSource.state, 'working');
  assert.equal((await s.post('/api/rotinas/ligar', { id: 'open-source:financas', ligada: true })).status, 404);
  assert.equal((await turn('sim')).status, 400);
  assert.equal((await s.post('/api/rotinas/remover', { id: 'open-source:github' })).status, 404);
  assert.ok(!existsSync(join(s.raiz, 'config', 'crons.json')));
});

test('with the module off nothing of it is left: no agent, no option, no row, no route', async (t) => {
  const s = await start(t, { modules: { rotinas: true } });
  const list = JSON.parse((await s.get('/api/agentes')).text).agentes;
  assert.deepEqual(list.map((a) => a.id), ['revy', 'financas']);
  assert.equal((await s.get('/api/agentes?id=github')).status, 404);
  const options = JSON.parse((await s.get('/api/agentes/opcoes')).text);
  assert.ok(!('open-source' in options) && !('openSourceAccounts' in options));
  assert.deepEqual(JSON.parse((await s.get('/api/rotinas')).text).eventos, []);
  assert.equal((await s.post('/api/agentes/github-key', { id: 'github', token: TOKEN })).status, 404);
  assert.equal((await s.post('/api/rotinas/ligar', { id: 'open-source:github', ligada: true })).status, 404);
  assert.equal((await s.part({ state: 'rehearsal' })).status, 400);
  assert.equal((await s.post('/api/agentes/criar', { dados: { ...AGENT, nome: 'Novo', openSource: BLOCK } })).status, 400);
  assert.equal(s.saved().github.openSource.state, 'stopped');
});

test('an unreadable block stays closed: stopped, no key saved, never a common agent', async (t) => {
  const s = await start(t, { block: { repo: 'quebrado' } });
  const c = await card(s);
  assert.equal(c.tipo, 'open-source'); assert.equal(c.openSource.repo, null); assert.equal(c.openSource.state, 'stopped');
  assert.equal((await s.post('/api/agentes/github-key', { id: 'github', token: TOKEN })).status, 400);
  assert.equal((await s.part({ state: 'rehearsal' })).status, 400);
});

test('the key of another GitHub account, or no GitHub connected: refused, and nothing is saved', async (t) => {
  const s = await start(t); t.after(() => { owner = 'ana-gh'; });
  owner = 'outra-gh'; const other = await s.post('/api/agentes/github-key', { id: 'github', token: TOKEN }); assert.equal(other.status, 400);
  owner = null; assert.equal((await s.post('/api/agentes/github-key', { id: 'github', token: TOKEN })).status, 409);
  assert.equal((await card(s)).openSource.connected, false);
});
