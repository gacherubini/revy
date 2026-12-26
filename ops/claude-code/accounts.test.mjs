import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MODULOS } from '../common/client.mjs';
import {
  adicionarConta, contaEfetiva, gravarContas, lerContas, pastaDaConta, prepararPasta, removerConta, renomearConta,
} from './accounts.mjs';

const temporaria = (prefixo) => mkdtempSync(join(tmpdir(), prefixo));
const raiz = () => temporaria('brain-contas-');
const casa = () => temporaria('brain-casa-');
const arquivo = (r) => join(r, 'config', 'contas-claude.json');
const escrever = (r, registro) => {
  mkdirSync(join(r, 'config'), { recursive: true });
  writeFileSync(arquivo(r), JSON.stringify(registro, null, 2) + '\n');
};
const escreverCliente = (r, modulos) => {
  mkdirSync(join(r, 'config'), { recursive: true });
  writeFileSync(join(r, 'config', 'cliente.json'), JSON.stringify({ modulos }) + '\n');
};
const recusa = (fn, mensagem) => assert.throws(fn, (e) => e.status === 400 && e.message === mensagem);

test('without file, only personal account', () => {
  assert.deepEqual(lerContas(raiz()), { padrao: 'pessoal', contas: [{ nome: 'pessoal' }] });
});

test('module off ignores registry file', () => {
  const r = raiz();
  escrever(r, { padrao: 'trabalho', contas: [{ nome: 'trabalho' }] });
  assert.deepEqual(lerContas(r), { padrao: 'pessoal', contas: [{ nome: 'pessoal' }] });
});

test('module on reads registry and drops invalid entry', (t) => {
  assert.ok(MODULOS.includes('contasClaude'));
  const r = raiz();
  escreverCliente(r, { contasClaude: true });
  escrever(r, { padrao: 'sumiu', contas: [{ nome: 'trabalho' }, null, { nome: 'MAIÚSCULO' }, { nome: 'trabalho' }, { nome: 'pessoal' }] });
  assert.deepEqual(lerContas(r), { padrao: 'pessoal', contas: [{ nome: 'pessoal' }, { nome: 'trabalho' }] });
});

test('pastaDaConta: personal in ~/.claude, other in ~/.claude-contas/<name>; invalid name is 400', () => {
  assert.equal(pastaDaConta('pessoal', '/h'), join('/h', '.claude'));
  assert.equal(pastaDaConta('trabalho', '/h'), join('/h', '.claude-contas', 'trabalho'));
  assert.equal(pastaDaConta('a'.repeat(31), '/h'), join('/h', '.claude-contas', 'a'.repeat(31)));
  for (const nome of ['../x', 'Pessoal', '-x', 'a'.repeat(32), 'com espaço', '']) recusa(() => pastaDaConta(nome, '/h'), 'Nome de conta inválido.');
});

const registro = { padrao: 'trabalho', contas: [{ nome: 'pessoal' }, { nome: 'trabalho' }, { nome: 'casa' }] };

test('contaEfetiva: chosen > skill > project > default', () => {
  assert.deepEqual(contaEfetiva({ registro, escolhida: 'casa', skill: 'trabalho', projeto: 'pessoal' }), { conta: 'casa', aviso: null });
  assert.deepEqual(contaEfetiva({ registro, skill: 'casa', projeto: 'trabalho' }), { conta: 'casa', aviso: null });
  assert.deepEqual(contaEfetiva({ registro, projeto: 'casa' }), { conta: 'casa', aviso: null });
  assert.deepEqual(contaEfetiva({ registro }), { conta: 'trabalho', aviso: null });
  assert.deepEqual(contaEfetiva({ registro, escolhida: '', skill: undefined, projeto: null }), { conta: 'trabalho', aviso: null });
});

test('contaEfetiva: requested account that vanished becomes first notice, and missing default falls to pessoal', () => {
  assert.deepEqual(contaEfetiva({ registro, escolhida: 'sumiu', skill: 'casa' }), { conta: 'casa', aviso: 'A conta sumiu não existe mais; usando casa.' });
  assert.deepEqual(contaEfetiva({ registro, escolhida: 'sumiu', skill: 'foi', projeto: 'casa' }), { conta: 'casa', aviso: 'A conta sumiu não existe mais; usando casa.' });
  assert.deepEqual(contaEfetiva({ registro: { padrao: 'sumiu', contas: [{ nome: 'pessoal' }] } }), { conta: 'pessoal', aviso: 'A conta sumiu não existe mais; usando pessoal.' });
  assert.deepEqual(contaEfetiva({ registro: { padrao: 'pessoal', contas: [{ nome: 'pessoal' }] }, escolhida: 'sumiu' }), { conta: 'pessoal', aviso: 'A conta sumiu não existe mais; usando pessoal.' });
});

test('prepararPasta creates folder and projects link to ~/.claude/projects', () => {
  const home = casa();
  const pasta = prepararPasta('trabalho', home);
  assert.equal(pasta, join(home, '.claude-contas', 'trabalho'));
  assert.ok(existsSync(pasta));
  assert.ok(existsSync(join(home, '.claude', 'projects')));
  const link = join(pasta, 'projects');
  assert.equal(lstatSync(link).isSymbolicLink(), true);
  assert.equal(realpathSync(link), realpathSync(join(home, '.claude', 'projects')));
  assert.equal(prepararPasta('trabalho', home), pasta);
});

test('prepararPasta links skills to ~/.claude/skills (creating if missing)', () => {
  const home = casa();
  const pasta = prepararPasta('trabalho', home);
  const link = join(pasta, 'skills');
  assert.equal(lstatSync(link).isSymbolicLink(), true);
  assert.equal(realpathSync(link), realpathSync(join(home, '.claude', 'skills')));
  assert.equal(prepararPasta('trabalho', home), pasta);
});

test('prepararPasta does not touch a real skills folder', () => {
  const home = casa();
  const pasta = join(home, '.claude-contas', 'trabalho');
  mkdirSync(join(pasta, 'skills'), { recursive: true });
  writeFileSync(join(pasta, 'skills', 'minha.txt'), 'oi');
  prepararPasta('trabalho', home);
  assert.equal(lstatSync(join(pasta, 'skills')).isSymbolicLink(), false);
  assert.equal(readFileSync(join(pasta, 'skills', 'minha.txt'), 'utf8'), 'oi');
});

test('prepararPasta of personal creates no skills link', () => {
  const home = casa();
  prepararPasta('pessoal', home);
  assert.equal(existsSync(join(home, '.claude', 'skills')), false);
});

test('adicionarConta creates folder, enters registry and writes JSON with 2 spaces and trailing newline', () => {
  const r = raiz(), home = casa();
  const saida = adicionarConta(r, 'trabalho', { home });
  assert.deepEqual(saida, {
    registro: { padrao: 'pessoal', contas: [{ nome: 'pessoal' }, { nome: 'trabalho' }] },
    mexidos: ['config/contas-claude.json'],
  });
  assert.equal(readFileSync(arquivo(r), 'utf8'), JSON.stringify(saida.registro, null, 2) + '\n');
  assert.ok(existsSync(join(home, '.claude-contas', 'trabalho')));
});

test('adicionarConta refuses repeated name, pessoal included, without touching file', () => {
  const r = raiz(), home = casa();
  adicionarConta(r, 'trabalho', { home });
  const antes = readFileSync(arquivo(r), 'utf8');
  recusa(() => adicionarConta(r, 'trabalho', { home }), 'Já existe uma conta com esse nome.');
  recusa(() => adicionarConta(r, 'pessoal', { home }), 'Já existe uma conta com esse nome.');
  assert.equal(readFileSync(arquivo(r), 'utf8'), antes);
});

test('gravarContas writes normalized registry, with pessoal always, and returns touched', () => {
  const r = raiz();
  const saida = gravarContas(r, { padrao: 'trabalho', contas: [{ nome: 'trabalho' }] });
  assert.deepEqual(saida, {
    registro: { padrao: 'trabalho', contas: [{ nome: 'pessoal' }, { nome: 'trabalho' }] },
    mexidos: ['config/contas-claude.json'],
  });
  assert.equal(readFileSync(arquivo(r), 'utf8'), JSON.stringify(saida.registro, null, 2) + '\n');
  recusa(() => gravarContas(r, { padrao: 'pessoal', contas: [{ nome: 'Mau' }] }), 'Nome de conta inválido.');
});

test('renomearConta moves folder and default follows', () => {
  const r = raiz(), home = casa();
  adicionarConta(r, 'trabalho', { home });
  gravarContas(r, { padrao: 'trabalho', contas: [{ nome: 'trabalho' }] });
  const saida = renomearConta(r, 'trabalho', 'escritorio', { home });
  assert.deepEqual(saida, {
    registro: { padrao: 'escritorio', contas: [{ nome: 'pessoal' }, { nome: 'escritorio' }] },
    mexidos: ['config/contas-claude.json'],
  });
  assert.equal(existsSync(join(home, '.claude-contas', 'trabalho')), false);
  assert.equal(realpathSync(join(home, '.claude-contas', 'escritorio', 'projects')), realpathSync(join(home, '.claude', 'projects')));
});

test('renomearConta of non-default account keeps default', () => {
  const r = raiz(), home = casa();
  adicionarConta(r, 'trabalho', { home });
  adicionarConta(r, 'casa', { home });
  gravarContas(r, { padrao: 'trabalho', contas: [{ nome: 'trabalho' }, { nome: 'casa' }] });
  const saida = renomearConta(r, 'casa', 'pessoal2', { home });
  assert.equal(saida.registro.padrao, 'trabalho');
  assert.deepEqual(saida.registro.contas.map((c) => c.nome), ['pessoal', 'trabalho', 'pessoal2']);
});

test('renomearConta refuses pessoal, repeated name and missing account', () => {
  const r = raiz(), home = casa();
  adicionarConta(r, 'trabalho', { home });
  adicionarConta(r, 'casa', { home });
  recusa(() => renomearConta(r, 'pessoal', 'outra', { home }), 'A conta pessoal não pode ser renomeada.');
  recusa(() => renomearConta(r, 'trabalho', 'casa', { home }), 'Já existe uma conta com esse nome.');
  recusa(() => renomearConta(r, 'sumiu', 'outra', { home }), 'Conta não encontrada.');
});

test('removerConta deletes folder and, if was default, default returns to pessoal', () => {
  const r = raiz(), home = casa();
  adicionarConta(r, 'trabalho', { home });
  gravarContas(r, { padrao: 'trabalho', contas: [{ nome: 'trabalho' }] });
  const saida = removerConta(r, 'trabalho', { home });
  assert.deepEqual(saida, {
    registro: { padrao: 'pessoal', contas: [{ nome: 'pessoal' }] },
    mexidos: ['config/contas-claude.json'],
  });
  assert.equal(existsSync(join(home, '.claude-contas', 'trabalho')), false);
});

test('removerConta does not delete shared history: projects link leaves, ~/.claude/projects stays', () => {
  const r = raiz(), home = casa();
  adicionarConta(r, 'trabalho', { home });
  const conversa = join(home, '.claude', 'projects', 'x', 'sessao.jsonl');
  mkdirSync(join(home, '.claude', 'projects', 'x'), { recursive: true });
  writeFileSync(conversa, 'historico');
  removerConta(r, 'trabalho', { home });
  assert.equal(existsSync(join(home, '.claude-contas', 'trabalho')), false);
  assert.equal(readFileSync(conversa, 'utf8'), 'historico');
});

test('removerConta keeps personal skills and history, even with links inside account', () => {
  const r = raiz(), home = casa();
  adicionarConta(r, 'trabalho', { home });
  const skill = join(home, '.claude', 'skills', 'x', 'SKILL.md');
  const conversa = join(home, '.claude', 'projects', 'p.txt');
  mkdirSync(join(home, '.claude', 'skills', 'x'), { recursive: true });
  writeFileSync(skill, 'skill');
  writeFileSync(conversa, 'historico');
  removerConta(r, 'trabalho', { home });
  assert.equal(existsSync(join(home, '.claude-contas', 'trabalho')), false);
  assert.equal(readFileSync(skill, 'utf8'), 'skill');
  assert.equal(readFileSync(conversa, 'utf8'), 'historico');
});

test('removerConta of non-default account keeps default', () => {
  const r = raiz(), home = casa();
  adicionarConta(r, 'trabalho', { home });
  adicionarConta(r, 'casa', { home });
  gravarContas(r, { padrao: 'trabalho', contas: [{ nome: 'trabalho' }, { nome: 'casa' }] });
  const saida = removerConta(r, 'casa', { home });
  assert.equal(saida.registro.padrao, 'trabalho');
  assert.deepEqual(saida.registro.contas.map((c) => c.nome), ['pessoal', 'trabalho']);
});

test('removerConta refuses pessoal and missing account', () => {
  const r = raiz();
  recusa(() => removerConta(r, 'pessoal', { home: casa() }), 'A conta pessoal não pode ser removida.');
  recusa(() => removerConta(r, 'sumiu', { home: casa() }), 'Conta não encontrada.');
});
