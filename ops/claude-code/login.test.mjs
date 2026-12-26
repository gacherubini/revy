import test from 'node:test';
import assert from 'node:assert/strict';
import { BINARIO, DICA_LOGIN_APP, estadoDoClaude, executarSimples, versaoDoClaude } from './login.mjs';

test('BINARIO: CLAUDE_BIN rules; else official installer in ~/.local/bin; else PATH one', () => {
  const home = '/home/g';
  assert.equal(BINARIO({ CLAUDE_BIN: ' /opt/claude ' }, { home, existe: () => true }), '/opt/claude');
  // the dashboard unit lacks ~/.local/bin on PATH (seen on VPS 30 Nov 2026)
  assert.equal(BINARIO({}, { home, existe: (p) => p === '/home/g/.local/bin/claude' }), '/home/g/.local/bin/claude');
  assert.equal(BINARIO({}, { home, existe: () => false }), 'claude');
});

test('versaoDoClaude: reads "2.1.332 (Claude Code)"; anything else is null', async () => {
  const com = (stdout, status = 0) => async () => ({ status, stdout });
  assert.equal(await versaoDoClaude({ executar: com('2.1.332 (Claude Code)\n') }), '2.1.332');
  assert.equal(await versaoDoClaude({ executar: com('') }), null);
  assert.equal(await versaoDoClaude({ executar: com('Claude Code') }), null);
  assert.equal(await versaoDoClaude({ executar: com('2.1.332 (Claude Code)', 1) }), null);
  assert.equal(await versaoDoClaude({ executar: async () => { throw Object.assign(new Error('x'), { code: 'ENOENT' }); } }), null);
});

const AGORA = Date.parse('2026-11-30T12:00:00Z');
const com = (saida) => async () => saida;

test('logged in: loggedIn and unexpired login', async () => {
  const r = await estadoDoClaude({ executar: com({ status: 0, stdout: JSON.stringify({ loggedIn: true, loginExpiresAt: '2026-12-28T06:45:32.883Z' }) }), agora: AGORA });
  assert.equal(r.estado, 'logado');
});

test('logged in without expiry date (long token) also counts', async () => {
  assert.equal((await estadoDoClaude({ executar: com({ status: 0, stdout: '{"loggedIn":true}' }), agora: AGORA })).estado, 'logado');
});

test('login expired: logged out, past date, bad output, binary error, timeout (not knowing = expired)', async () => {
  for (const saida of [
    { status: 1, stdout: '{"loggedIn":false}' }, { status: 0, stdout: '{"loggedIn":false}' },
    { status: 0, stdout: JSON.stringify({ loggedIn: true, loginExpiresAt: '2026-11-01T00:00:00Z' }) },
    { status: 0, stdout: 'lixo' }, { status: 1, stdout: '' }, { status: null, stdout: '', timeout: true },
  ]) {
    const r = await estadoDoClaude({ executar: com(saida), agora: AGORA });
    assert.equal(r.estado, 'expirou', JSON.stringify(saida));
    assert.match(r.dica, /\/login/);
  }
});

test('missing binary: ENOENT', async () => {
  const r = await estadoDoClaude({ executar: async () => { throw Object.assign(new Error('x'), { code: 'ENOENT' }); }, agora: AGORA });
  assert.equal(r.estado, 'ausente');
  assert.match(r.dica, /instal/i);
});

test('other error running counts expired', async () => {
  assert.equal((await estadoDoClaude({ executar: async () => { throw new Error('boom'); }, agora: AGORA })).estado, 'expirou');
});

test('answer never carries email or organization', async () => {
  const r = await estadoDoClaude({ executar: com({ status: 0, stdout: JSON.stringify({ loggedIn: true, email: 'a@b.c', orgName: 'Org' }) }), agora: AGORA });
  assert.deepEqual(Object.keys(r).sort(), ['dica', 'estado']);
});

test('executarSimples: env goes to child with dashboard environment', async () => {
  const r = await executarSimples(process.execPath, ['-e', 'process.stdout.write(process.env.CLAUDE_CONFIG_DIR ?? "nada")'], { env: { CLAUDE_CONFIG_DIR: '/h/.claude-contas/trabalho' } });
  assert.equal(r.stdout, '/h/.claude-contas/trabalho');
});

test('executarSimples: with account folder, dashboard CLAUDE_CODE_OAUTH_TOKEN does not go to child', async (t) => {
  const antes = process.env.CLAUDE_CODE_OAUTH_TOKEN;
  process.env.CLAUDE_CODE_OAUTH_TOKEN = 'token-do-painel';
  t.after(() => { if (antes === undefined) delete process.env.CLAUDE_CODE_OAUTH_TOKEN; else process.env.CLAUDE_CODE_OAUTH_TOKEN = antes; });
  const script = 'process.stdout.write(process.env.CLAUDE_CODE_OAUTH_TOKEN ?? "nada")';
  assert.equal((await executarSimples(process.execPath, ['-e', script], { env: { CLAUDE_CONFIG_DIR: '/h/.claude-contas/trabalho' } })).stdout, 'nada');
  // The personal one (no own folder) goes with the dashboard environment as before.
  assert.equal((await executarSimples(process.execPath, ['-e', script])).stdout, 'token-do-painel');
});

test('estadoDoClaude passes env to executor', async () => {
  let visto;
  const executar = async (bin, args, opcoes) => { visto = { bin, args, opcoes }; return { status: 0, stdout: '{"loggedIn":true}' }; };
  const env = { CLAUDE_CONFIG_DIR: '/h/.claude-contas/trabalho' };
  const r = await estadoDoClaude({ executar, bin: 'claude', agora: AGORA, env });
  assert.equal(r.estado, 'logado');
  assert.deepEqual(visto, { bin: 'claude', args: ['auth', 'status', '--json'], opcoes: { env } });
});

test('in desktop app login tip points to app menu, not VPS', async () => {
  const fora = async () => ({ status: 1, stdout: '{"loggedIn":false}' });
  const r = await estadoDoClaude({ executar: fora, ambiente: { BRAIN_SUPERVISOR: 'desktop' }, existe: () => true });
  assert.deepEqual(r, { estado: 'expirou', dica: DICA_LOGIN_APP });
  assert.match((await estadoDoClaude({ executar: fora, ambiente: {} })).dica, /VPS/);
});

test('on Docker tips point to Settings and next startup, not VPS', async () => {
  const ambiente = { BRAIN_SUPERVISOR: 'docker' };
  const expirou = await estadoDoClaude({ ambiente, executar: async () => ({ status: 1, stdout: '{"loggedIn":false}' }) });
  const ausente = await estadoDoClaude({ ambiente, executar: async () => { throw Object.assign(new Error('x'), { code: 'ENOENT' }); } });
  assert.match(expirou.dica, /Configuração/);
  assert.match(ausente.dica, /docker compose restart revy/);
  for (const r of [expirou, ausente]) assert.doesNotMatch(r.dica, /VPS/);
});

test('never: logged out without login file is "not yet signed in"; with file, or unknown, is expired login', async () => {
  const fora = com({ status: 1, stdout: '{"loggedIn":false}' }), procurados = [];
  const nunca = await estadoDoClaude({ executar: fora, agora: AGORA, ambiente: {}, home: '/casa', existe: (p) => { procurados.push(p.replaceAll('\\', '/')); return false; } });
  assert.equal(nunca.estado, 'expirou'); assert.equal(nunca.nunca, true);
  await estadoDoClaude({ executar: fora, agora: AGORA, ambiente: {}, env: { CLAUDE_CONFIG_DIR: '/contas/trabalho' }, existe: (p) => { procurados.push(p.replaceAll('\\', '/')); return false; } });
  assert.deepEqual(procurados, ['/casa/.claude/.credentials.json', '/contas/trabalho/.credentials.json']);
  assert.equal((await estadoDoClaude({ executar: fora, agora: AGORA, ambiente: {}, existe: () => true })).nunca, undefined);
  assert.equal((await estadoDoClaude({ executar: com({ status: 1, stdout: 'x' }), agora: AGORA, ambiente: {}, existe: () => false })).nunca, undefined);
});
