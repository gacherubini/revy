import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mcpDaEntrada } from './connections-mcp.mjs';
import { configuracaoDaSessao } from './permissions.mjs';

const ENV = { COMPOSIO_MCP_URL: 'u', COMPOSIO_MCP_TOKEN: 't', OUTRA: 'x' };

function raizCom(t, { pessoas, agentes = {}, integracoes, contas } = {}) {
  const raiz = mkdtempSync(join(tmpdir(), 'cc-con-'));
  t.after(() => rmSync(raiz, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  mkdirSync(join(raiz, 'config'), { recursive: true });
  const j = (n, v) => writeFileSync(join(raiz, 'config', n), typeof v === 'string' ? v : JSON.stringify(v));
  j('pessoas.json', pessoas ?? { gustavo: { dono: true }, ana: { agentes: ['fin'] } });
  j('agentes.json', { agentes: agentes });
  j('integracoes.json', integracoes ?? {
    composio: { url: '${COMPOSIO_MCP_URL}', headers: { Authorization: 'Bearer ${COMPOSIO_MCP_TOKEN}' }, modo: 'leitura', toolkits: { gmail: ['GMAIL_FETCH_EMAILS'] } },
    linear: { url: 'https://mcp.linear.app/mcp', login: 'oauth', tools: ['list_issues'] },
  });
  j('composio-contas.json', contas ?? { migrado: true, contas: { gmail_a: { toolkit: 'gmail', dona: 'gustavo', apelido: 'a' } }, pendentes: [] });
  return raiz;
}

test('owner Revy on Claude Code: composio with BRAIN_AGENTE revy and direct linear', (t) => {
  const raiz = raizCom(t);
  const m = mcpDaEntrada({ raiz, pessoa: 'gustavo', env: ENV });
  assert.equal(m.servidores.composio.env.BRAIN_AGENTE, 'revy');
  assert.equal(m.servidores.composio.env.BRAIN_PESSOA, 'gustavo');
  assert.equal(m.servidores.composio.env.BRAIN_FALANTE, 'gustavo');
  assert.equal(m.servidores.composio.env.BRAIN_RAIZ, raiz);
  assert.equal(m.servidores.composio.env.COMPOSIO_MCP_TOKEN, 't');
  assert.equal(m.servidores.composio.env.COMPOSIO_MCP_URL, 'u');
  assert.equal(m.servidores.composio.env.OUTRA, undefined);
  assert.equal(m.servidores.linear.env.CONEXAO, 'linear');
  assert.equal(m.servidores.linear.env.BRAIN_RAIZ, raiz);
  assert.match(m.servidores.linear.args[0].replace(/\\/g, '/'), /ops\/connections\/mcp-connection\.mjs$/);
  assert.equal(m.navegador, true);
});

test('agent without Composio account: no composio server; broken registry: nothing and navegador false', (t) => {
  const raiz = raizCom(t, { agentes: { fin: { nome: 'Fin', contas: ['github'] } } });
  const m = mcpDaEntrada({ raiz, pessoa: 'gustavo', agente: 'fin', env: ENV });
  assert.equal(m.servidores.composio, undefined);
  assert.equal(m.servidores.linear, undefined);
  assert.equal(m.navegador, false);
  // Unreadable or absent people registry, or invalid integration: no connection.
  writeFileSync(join(raiz, 'config', 'pessoas.json'), '{quebrado');
  const erros = []; const antes = console.error; console.error = (...a) => erros.push(a.join(' '));
  try {
    assert.deepEqual(mcpDaEntrada({ raiz, pessoa: 'gustavo', env: ENV }), { servidores: {}, navegador: false });
    rmSync(join(raiz, 'config', 'pessoas.json'));
    assert.deepEqual(mcpDaEntrada({ raiz, pessoa: 'gustavo', env: ENV }), { servidores: {}, navegador: false });
    assert.deepEqual(mcpDaEntrada({ raiz: join(raiz, 'nao-existe'), pessoa: 'gustavo', env: ENV }), { servidores: {}, navegador: false });
  } finally { console.error = antes; }
  assert.ok(erros.length >= 1);
  assert.ok(erros.every((e) => !e.includes('t') || !/COMPOSIO_MCP_TOKEN|Bearer/.test(e)));
});

test('person outside registry and collaborator Revy: nothing; agent outside person: nothing', (t) => {
  const raiz = raizCom(t, { agentes: { fin: { nome: 'Fin', contas: ['gmail_a'] } } });
  assert.deepEqual(mcpDaEntrada({ raiz, pessoa: 'intruso', env: ENV }), { servidores: {}, navegador: false });
  assert.deepEqual(mcpDaEntrada({ raiz, pessoa: 'ana', env: ENV }), { servidores: {}, navegador: false });
  assert.deepEqual(mcpDaEntrada({ raiz, pessoa: 'gustavo', agente: 'sumiu', env: ENV }), { servidores: {}, navegador: false });
});

test('collaborator with released agent and owner released account: BRAIN_PESSOA is owner, BRAIN_FALANTE is them', (t) => {
  const raiz = raizCom(t, {
    pessoas: { gustavo: { dono: true }, ana: { agentes: ['fin'], contas: ['gmail_a'] } },
    agentes: { fin: { nome: 'Fin', contas: ['gmail_a'] } },
    contas: { migrado: true, contas: { gmail_a: { toolkit: 'gmail', dona: 'empresa', apelido: 'a' } }, pendentes: [] },
  });
  const m = mcpDaEntrada({ raiz, pessoa: 'ana', agente: 'fin', env: ENV });
  assert.equal(m.servidores.composio.env.BRAIN_PESSOA, 'gustavo');
  assert.equal(m.servidores.composio.env.BRAIN_FALANTE, 'ana');
  // The account is its owner's: the collaborator does not get it.
  assert.equal(mcpDaEntrada({ raiz: raizCom(t, { pessoas: { gustavo: { dono: true }, ana: { agentes: ['fin'], contas: ['gmail_a'] } }, agentes: { fin: { nome: 'Fin', contas: ['gmail_a'] } } }), pessoa: 'ana', agente: 'fin', env: ENV }).servidores.composio, undefined);
  assert.equal(m.servidores.linear, undefined);
  assert.equal(m.navegador, false);
});

test('direct login with fixed server name does not enter', (t) => {
  const raiz = raizCom(t, { integracoes: { navegador: { url: 'https://x.example/mcp', login: 'oauth', tools: ['a'] } } });
  assert.deepEqual(mcpDaEntrada({ raiz, pessoa: 'gustavo', env: ENV }).servidores, {});
});

test('configuracaoDaSessao: each connection becomes mcp__<name>__* in allow, both modes', () => {
  const base = { node: '/usr/bin/node', script: '/x/hook.mjs', reposDir: '/home/g/repos', conexoes: ['composio', 'linear'], aprovacao: { script: '/x/approval-hook.mjs', args: [] } };
  for (const escrita of [true, false]) {
    const { permissions } = configuracaoDaSessao({ ...base, escrita });
    assert.ok(permissions.allow.includes('mcp__composio__*'));
    assert.ok(permissions.allow.includes('mcp__linear__*'));
  }
  assert.ok(!configuracaoDaSessao({ ...base, conexoes: [], escrita: true }).permissions.allow.some((r) => r.startsWith('mcp__composio')));
});

test('search: Composio gets BRAIN_COMPOSIO_BUSCA; without it, nothing changes; direct login does not carry mark', (t) => {
  const raiz = raizCom(t);
  const com = mcpDaEntrada({ raiz, pessoa: 'gustavo', env: ENV, busca: true });
  const sem = mcpDaEntrada({ raiz, pessoa: 'gustavo', env: ENV });
  assert.equal(com.servidores.composio.env.BRAIN_COMPOSIO_BUSCA, '1');
  assert.equal(sem.servidores.composio.env.BRAIN_COMPOSIO_BUSCA, undefined);
  const { BRAIN_COMPOSIO_BUSCA: _, ...resto } = com.servidores.composio.env;
  assert.deepEqual(resto, sem.servidores.composio.env);
  assert.deepEqual(com.servidores.linear, sem.servidores.linear);
});
