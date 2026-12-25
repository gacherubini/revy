// The dashboard's side of merge and test release: only the owner sees and decides, and the decision goes to the engine.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { registroEmMemoria } from '../../ops/aprovacao/aprovacao.mjs';
import { relativo } from '../../ops/comum/caminhos.mjs';
import { definirSenha } from '../../ops/pessoas/senha.mjs';
import { criarServidor } from './server.mjs';

delete process.env.BRAIN_DB_URL;
const ID = 'aaaaaaaaaaaaaaaa', CONVERSA = '11111111-2222-3333-4444-555555555555';
const request = () => ({
  id: ID, tipo: 'merge', agente: 'ana--porteiro', chave: null, sessao: CONVERSA, canal: null, hash: null, titulo: 'Juntar a PR #64?', onde: 'GitHub', detalhes: [['Autor', 'bia']],
  pr: { agent: 'porteiro', repo: 'dono/projeto', numero: 64, sha: 'a'.repeat(40), baseRef: 'main' }, criado: Date.now(), expira: Date.now() + 3600_000, estado: 'pendente', decidido: null,
});

async function server(t) {
  const raiz = await mkdtemp(join(tmpdir(), 'engine-')); t.after(() => rm(raiz, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  await mkdir(join(raiz, 'config'), { recursive: true }); await mkdir(join(raiz, 'estado'), { recursive: true }); await writeFile(join(raiz, '.env'), '');
  await writeFile(join(raiz, relativo.pessoas), JSON.stringify({ ana: { dono: true }, bia: { dono: true } }));
  for (const p of ['ana', 'bia']) definirSenha(raiz, p, `senha-de-${p}-123`);
  const aprovacoes = registroEmMemoria(); await aprovacoes.gravar(request());
  const s = criarServidor({ raiz, senha: 'x', aprovacoes, env: { OPENCODE_API_KEY: 'chave-de-teste' }, buscar: async () => ({ json: async () => ({ ready: true, failing: [] }) }) });
  await new Promise((r) => s.listen(0, '127.0.0.1', r)); t.after(() => { s.closeAllConnections(); return new Promise((r) => s.close(r)); });
  const url = `http://127.0.0.1:${s.address().port}`;
  const login = async (person) => {
    const r = await fetch(url + '/entrar', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ usuario: person, senha: `senha-de-${person}-123` }) });
    const headers = { cookie: r.headers.get('set-cookie').split(';')[0] };
    const get = async (path) => (await fetch(url + path, { headers })).json();
    const { csrf } = await get('/api/perfil');
    const decide = (body) => fetch(url + '/api/aprovacoes/decidir', { method: 'POST', headers: { ...headers, 'content-type': 'application/json', 'x-painel-csrf': csrf }, body: JSON.stringify(body) });
    return { get, decide };
  };
  const owner = await login('ana'), other = await login('bia');
  // Only owners can sign in with a password; bia stops being one with the session still open.
  const demote = () => writeFile(join(raiz, relativo.pessoas), JSON.stringify({ ana: { dono: true }, bia: {} }));
  return { s, aprovacoes, owner, other, demote };
}

test('another person neither sees the request nor decides it, a second owner included', async (t) => {
  const b = await server(t); const pressed = [];
  b.s.openSource = { press: async (x) => { pressed.push(x); return {}; } };
  assert.deepEqual((await b.other.get('/api/aprovacoes/pendentes')).aprovacoes, []);
  assert.deepEqual((await b.other.get(`/api/aprovacoes?conversa=${CONVERSA}`)).aprovacoes, []);
  for (const decisao of ['aceitar', 'recusar']) assert.equal((await b.other.decide({ id: ID, decisao })).status, 403);
  // Whoever stops being an owner loses the session altogether.
  await b.demote();
  assert.ok(!(await b.other.get('/api/aprovacoes/pendentes')).aprovacoes);
  assert.ok([401, 403].includes((await b.other.decide({ id: ID, decisao: 'aceitar' })).status));
  assert.deepEqual(pressed, []); assert.equal((await b.aprovacoes.ler(ID)).estado, 'pendente');
});

test('the owner’s button goes to the engine, and its reason comes back', async (t) => {
  const b = await server(t); const pressed = [];
  let answer = { erro: 'Não juntei: os testes não passaram.' };
  b.s.openSource = { press: async (x) => { pressed.push(x); return answer; } };
  const [shown] = (await b.owner.get('/api/aprovacoes/pendentes')).aprovacoes;
  assert.deepEqual([shown.caminho, shown.tipo, shown.pr], ['engine', 'merge', { slug: 'dono/projeto', numero: 64 }]);
  const no = await b.owner.decide({ id: ID, decisao: 'aceitar' });
  assert.deepEqual([no.status, (await no.json()).erro], [409, 'Não juntei: os testes não passaram.']);
  answer = { aprovacao: { ...request(), estado: 'usado' } };
  const yes = await b.owner.decide({ id: ID, decisao: 'aceitar' });
  assert.deepEqual([yes.status, (await yes.json()).aprovacao.estado], [200, 'usado']);
  assert.deepEqual(pressed[0], { id: ID, person: 'ana', decisao: 'aceitar' });
  assert.equal((await b.owner.decide({ id: ID, decisao: 'aceitar', sempre: true })).status, 400);
});

test('without the engine running, pressing says so and the request stays', async (t) => {
  const b = await server(t);
  const r = await b.owner.decide({ id: ID, decisao: 'aceitar' });
  assert.equal(r.status, 409); assert.match((await r.json()).erro, /ainda não está no ar/);
  assert.equal((await b.aprovacoes.ler(ID)).estado, 'pendente');
});
