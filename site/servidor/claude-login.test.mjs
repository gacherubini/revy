// Claude account login by dashboard with fake process instead of `claude auth login`.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import { criarLoginClaude } from './claude-login.mjs';

const LINK = 'https://claude.ai/oauth/authorize?code=true&client_id=abc&state=xyz';

// Fake process: prints link like CLI 2.1.332 and, on getting code, exits with `saida`.
function processoFalso({ imprime = `If the browser didn't open, visit:\n${LINK}\nPaste code here if prompted > `, saida = 0 } = {}) {
  const chamadas = [];
  const iniciar = (bin, args, opcoes) => {
    const p = new EventEmitter();
    p.stdout = new EventEmitter(); p.stderr = new EventEmitter();
    p.recebido = '';
    p.stdin = { write: (t) => { p.recebido += t; setImmediate(() => p.emit('close', saida)); }, on() {} };
    p.kill = () => { p.morto = true; };
    chamadas.push({ bin, args, opcoes, p });
    setImmediate(() => { if (imprime === null) p.emit('close', 1); else p.stdout.emit('data', imprime); });
    return p;
  };
  return { iniciar, chamadas };
}

test('opens login in account folder, returns link and sends code to same process', async () => {
  const f = processoFalso();
  const l = criarLoginClaude({ bin: 'claude', home: '/casa', env: { PATH: '/bin', HOME: '/casa', ANTHROPIC_API_KEY: 'nao', SEGREDO: 'nao' }, iniciar: f.iniciar });
  assert.deepEqual(await l.comecar('trabalho'), { url: LINK });
  const { args, opcoes, p } = f.chamadas[0];
  assert.deepEqual(args, ['auth', 'login', '--claudeai']);
  assert.equal(opcoes.env.CLAUDE_CONFIG_DIR, join('/casa', '.claude-contas', 'trabalho'));
  assert.equal(opcoes.env.ANTHROPIC_API_KEY, undefined);
  assert.equal(opcoes.env.SEGREDO, undefined);
  assert.deepEqual(await l.codigo('trabalho', '  abc123#def456  '), { ok: true });
  assert.equal(p.recebido, 'abc123#def456\n');
  assert.equal(l.aberto('trabalho'), false);
});

test('pessoal logs in usual ~/.claude, without CLAUDE_CONFIG_DIR', async () => {
  const f = processoFalso();
  const l = criarLoginClaude({ bin: 'claude', home: '/casa', env: { PATH: '/bin' }, iniciar: f.iniciar });
  await l.comecar('pessoal');
  assert.equal(f.chamadas[0].opcoes.env.CLAUDE_CONFIG_DIR, undefined);
});

test('code refused by CLI returns ok false; crooked code and closed login refused before', async () => {
  const f = processoFalso({ saida: 1 });
  const l = criarLoginClaude({ bin: 'claude', home: '/casa', env: {}, iniciar: f.iniciar });
  await assert.rejects(l.codigo('trabalho', 'abc123#def456'), { status: 409 });
  await l.comecar('trabalho');
  await assert.rejects(l.codigo('trabalho', 'com espaço no meio'), { status: 400 });
  assert.equal(f.chamadas[0].p.recebido, '');
  assert.deepEqual(await l.codigo('trabalho', 'abc123#def456'), { ok: false });
});

test('CLI exiting without link becomes 502; reopening ends account previous login', async () => {
  const sem = criarLoginClaude({ bin: 'claude', home: '/casa', env: {}, iniciar: processoFalso({ imprime: null }).iniciar });
  await assert.rejects(sem.comecar('trabalho'), { status: 502, codigo: 'no-login-link' });
  const f = processoFalso();
  const l = criarLoginClaude({ bin: 'claude', home: '/casa', env: {}, iniciar: f.iniciar });
  await l.comecar('trabalho'); await l.comecar('trabalho');
  assert.equal(f.chamadas[0].p.morto, true);
  assert.equal(f.chamadas[1].p.morto, undefined);
});

test('invalid account name opens no process', async () => {
  const f = processoFalso();
  const l = criarLoginClaude({ bin: 'claude', home: '/casa', env: {}, iniciar: f.iniciar });
  await assert.rejects(l.comecar('../fora'), { status: 400 });
  assert.equal(f.chamadas.length, 0);
});

test('two clicks in row: first login dies and does not take down second', async () => {
  const chamadas = [];
  const iniciar = (bin, args, opcoes) => {
    const p = new EventEmitter(); p.stdout = new EventEmitter(); p.stderr = new EventEmitter();
    p.stdin = { write() {}, on() {} };
    // Dead process warns it closed, like real one.
    p.kill = () => { p.morto = true; setImmediate(() => p.emit('close', null)); };
    chamadas.push(p);
    setImmediate(() => p.stdout.emit('data', `visit:\n${LINK}\nPaste code here if prompted > `));
    return p;
  };
  const l = criarLoginClaude({ bin: 'claude', home: '/casa', env: {}, iniciar });
  const primeiro = l.comecar('trabalho');
  const segundo = l.comecar('trabalho');
  await Promise.allSettled([primeiro]);
  assert.deepEqual(await segundo, { url: LINK });
  await new Promise((ok) => setImmediate(ok));
  assert.equal(l.aberto('trabalho'), true);
  assert.equal(chamadas[1].morto, undefined);
});

// On person's PC browser reaches CLI localhost: login ends without code and CLI exits alone.
function processoQueSaiSozinho(saida) {
  const chamadas = [];
  const iniciar = () => {
    const p = new EventEmitter(); p.stdout = new EventEmitter(); p.stderr = new EventEmitter();
    p.recebido = '';
    p.stdin = { write: (t) => { p.recebido += t; }, on() {} };
    p.kill = () => { p.morto = true; };
    p.sair = () => p.emit('close', saida);
    chamadas.push(p);
    setImmediate(() => p.stdout.emit('data', `visit:\n${LINK}\nPaste code here if prompted > `));
    return p;
  };
  return { iniciar, chamadas };
}

test('login finishing itself with 0: esperarFim returns ok without code', async () => {
  const f = processoQueSaiSozinho(0);
  const l = criarLoginClaude({ bin: 'claude', home: '/casa', env: {}, iniciar: f.iniciar });
  await l.comecar('pessoal');
  const fim = l.esperarFim('pessoal', 5000);
  f.chamadas[0].sair();
  assert.deepEqual(await fim, { ok: true });
  assert.equal(f.chamadas[0].recebido, '');
  assert.equal(f.chamadas[0].morto, undefined);
  assert.equal(l.aberto('pessoal'), false);
});

test('login finishing itself with error: esperarFim returns ok false', async () => {
  const f = processoQueSaiSozinho(1);
  const l = criarLoginClaude({ bin: 'claude', home: '/casa', env: {}, iniciar: f.iniciar });
  await l.comecar('pessoal');
  const fim = l.esperarFim('pessoal', 5000);
  f.chamadas[0].sair();
  assert.deepEqual(await fim, { ok: false });
  // Code pasted after error end does not go to already-exited CLI.
  await assert.rejects(l.codigo('pessoal', 'abc123#def456'), { status: 409 });
  assert.equal(f.chamadas[0].recebido, '');
});

test('code pasted after CLI exited returns same success, without writing stdin', async () => {
  const f = processoQueSaiSozinho(0);
  const l = criarLoginClaude({ bin: 'claude', home: '/casa', env: {}, iniciar: f.iniciar });
  await l.comecar('pessoal');
  const fim = l.esperarFim('pessoal', 5000);
  f.chamadas[0].sair();
  await fim;
  assert.deepEqual(await l.codigo('pessoal', 'abc123#def456'), { ok: true });
  // Wait arriving after end also sees result.
  assert.deepEqual(await l.esperarFim('pessoal', 5000), { ok: true });
  assert.equal(f.chamadas[0].recebido, '');
});

test('expired esperarFim returns null and login stays open for code', async () => {
  const f = processoFalso();
  const l = criarLoginClaude({ bin: 'claude', home: '/casa', env: {}, iniciar: f.iniciar });
  await l.comecar('trabalho');
  assert.equal(await l.esperarFim('trabalho', 20), null);
  assert.equal(l.aberto('trabalho'), true);
  assert.equal(f.chamadas[0].p.morto, undefined);
  // Wait and code at once (VPS): both see end.
  const espera = l.esperarFim('trabalho', 5000);
  assert.deepEqual(await l.codigo('trabalho', 'abc123#def456'), { ok: true });
  assert.deepEqual(await espera, { ok: true });
});

test('esperarFim without open login, or login swapped midway, is 409', async () => {
  const f = processoQueSaiSozinho(0);
  const l = criarLoginClaude({ bin: 'claude', home: '/casa', env: {}, iniciar: f.iniciar });
  await assert.rejects(l.esperarFim('pessoal', 20), { status: 409 });
  await l.comecar('pessoal');
  const antiga = assert.rejects(l.esperarFim('pessoal', 5000), { status: 409 });
  await l.comecar('pessoal');
  await antiga;
  assert.equal(f.chamadas[0].morto, true);
});
