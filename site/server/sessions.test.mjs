import test from 'node:test';
import assert from 'node:assert/strict';
import { linkSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { criarSessoes } from './sessions.mjs';

test('session survives restart, writing another swaps file without overwriting', () => {
  const pasta = mkdtempSync(join(tmpdir(), 'sessoes-')), arquivo = join(pasta, 'sessoes.json');
  const validade = Date.now() + 60_000;
  criarSessoes(arquivo).set('um', { pessoa: 'ana', validade });
  const antes = readFileSync(arquivo, 'utf8');
  linkSync(arquivo, join(pasta, 'antes.json'));
  criarSessoes(arquivo).set('dois', { pessoa: 'bia', validade });
  assert.equal(readFileSync(join(pasta, 'antes.json'), 'utf8'), antes);
  const depois = criarSessoes(arquivo);
  assert.deepEqual([depois.get('um').pessoa, depois.get('dois').pessoa], ['ana', 'bia']);
  if (process.platform !== 'win32') assert.equal(statSync(arquivo).mode & 0o777, 0o600);
});

test('changing password drops person\'s other sessions, also after restart; changer\'s stays', () => {
  const arquivo = join(mkdtempSync(join(tmpdir(), 'sessoes-')), 'sessoes.json'), validade = Date.now() + 60_000;
  const senhas = { ana: 'a1', bia: 'b1' }, marcaDe = (p) => senhas[p];
  const s = criarSessoes(arquivo, undefined, marcaDe);
  for (const [t, pessoa] of [['celular', 'ana'], ['pc', 'ana'], ['bia', 'bia'], ['desligado', 'ana']]) s.set(t, { pessoa, validade });
  senhas.ana = 'a2'; s.renovar('pc', 'ana');
  assert.deepEqual(['celular', 'pc', 'bia'].map((t) => s.get(t)?.pessoa), [undefined, 'ana', 'bia']);
  const depois = criarSessoes(arquivo, undefined, marcaDe);
  assert.deepEqual(['desligado', 'pc'].map((t) => depois.get(t)?.pessoa), [undefined, 'ana']);
});

test('session written before mark goes on until next change; unreadable password file drops nobody', () => {
  const arquivo = join(mkdtempSync(join(tmpdir(), 'sessoes-')), 'sessoes.json'), validade = Date.now() + 60_000;
  criarSessoes(arquivo).set('velha', { pessoa: 'ana', validade });
  let senha = 'a1';
  const s = criarSessoes(arquivo, undefined, () => { if (!senha) throw new Error('corrompido'); return senha; });
  assert.equal(s.get('velha').pessoa, 'ana');
  senha = null; assert.equal(s.get('velha').pessoa, 'ana');
  senha = 'a2'; assert.equal(s.get('velha'), undefined);
});

test('old session gains mark already on disk: password change before another restart still drops it', () => {
  const arquivo = join(mkdtempSync(join(tmpdir(), 'sessoes-')), 'sessoes.json'), validade = Date.now() + 60_000;
  criarSessoes(arquivo).set('velha', { pessoa: 'ana', validade });
  criarSessoes(arquivo, undefined, () => 'a1');
  assert.equal(criarSessoes(arquivo, undefined, () => 'a2').get('velha'), undefined);
});
