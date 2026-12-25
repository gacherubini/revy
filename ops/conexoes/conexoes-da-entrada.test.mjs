// The single rule of connections per entry (person + agent): two gates, Revy, special ones and installation without
// owner registry.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { conexoesDaEntrada, diretasVivas, lerConexoes, substituidas, VAZIO } from './conexoes-da-entrada.mjs';
import { CONTAS_ESPECIAIS } from '../agente/agentes.mjs';

// Test registry: owner "gustavo"; collaborator "ana", released only for "financas", with sheet [gmail_eq, gmail_eq3, gmail_meu].
// "financas" has two team accounts (gmail_eq in ana sheet, gmail_eq2 out), owner's only-mine and two special;
// gmail_eq3 is team and in ana sheet, but not in agent.
// "agenda" (owner only) has only-mine and browser.
const base = {
  pessoas: { gustavo: { dono: true }, ana: { agentes: ['financas'], contas: ['gmail_eq', 'gmail_eq3', 'gmail_meu'] } },
  agentes: {
    revy: { contas: 'todas' },
    financas: { contas: ['gmail_meu', 'gmail_eq2', 'gmail_eq', 'timesheet', 'navegador'] },
    agenda: { contas: ['gmail_meu', 'navegador'] },
  },
  donas: {
    gmail_eq: { toolkit: 'gmail', dona: 'empresa', apelido: 'Contato' },
    gmail_eq2: { toolkit: 'gmail', dona: 'empresa', apelido: 'Vendas' },
    gmail_eq3: { toolkit: 'gmail', dona: 'empresa', apelido: 'Suporte' },
    gmail_meu: { toolkit: 'gmail', dona: 'gustavo', apelido: 'Pessoal' },
    gmail_semdona: { toolkit: 'gmail', dona: null, apelido: '' },
  },
  diretas: ['linear'],
};

test('owner Revy gets all accounts they may use, direct login and specials', () => {
  const r = conexoesDaEntrada({ ...base, p: 'gustavo', a: 'revy' });
  assert.deepEqual(r.composio, ['gmail_eq', 'gmail_eq2', 'gmail_eq3', 'gmail_meu']);
  assert.deepEqual(r.diretas, ['linear']);
  assert.equal(r.navegador && r.timesheet, true);
  assert.ok(!Object.hasOwn(r, 'github'));
  assert.equal(r.composioAoVivo, false);
});

test('owner agent gets only its list', () => {
  const r = conexoesDaEntrada({ ...base, p: 'gustavo', a: 'agenda' });
  assert.deepEqual(r.composio, ['gmail_meu']);
  assert.deepEqual(r.diretas, []);
  assert.equal(r.navegador, true);
  assert.equal(r.timesheet, false);
});

test('"todas" only counts for Revy: other agent with hand-written "todas" gets nothing, not even live', () => {
  const agentes = { ...base.agentes, solto: { contas: 'todas' } };
  assert.deepEqual(conexoesDaEntrada({ ...base, agentes, p: 'gustavo', a: 'solto' }), VAZIO);
  assert.deepEqual(conexoesDaEntrada({ ...base, agentes, donas: {}, migrado: false, p: 'gustavo', a: 'solto' }), VAZIO);
});

test('owner agent: list comes in order', () => {
  assert.deepEqual(conexoesDaEntrada({ ...base, p: 'gustavo', a: 'financas' }).composio, ['gmail_eq', 'gmail_eq2', 'gmail_meu']);
});

test('collaborator on agent: only agent account in record AND team; no browser', () => {
  // gmail_eq2: team and agent, outside sheet. gmail_eq3: team and sheet, outside agent.
  // gmail_meu: in agent and sheet, but owner only.
  const r = conexoesDaEntrada({ ...base, p: 'ana', a: 'financas' });
  assert.deepEqual(r.composio, ['gmail_eq']);
  assert.deepEqual(r.diretas, []);
  assert.equal(r.navegador, false);
  assert.equal(r.timesheet, true);
});

test('collaborator without `contas` in record: their agents union counts, team only', () => {
  const pessoas = { ...base.pessoas, ana: { agentes: ['financas'] } };
  assert.deepEqual(conexoesDaEntrada({ ...base, pessoas, p: 'ana', a: 'financas' }).composio, ['gmail_eq', 'gmail_eq2']);
});

test('collaborator Revy: nothing', () => assert.deepEqual(conexoesDaEntrada({ ...base, p: 'ana', a: 'revy' }), VAZIO));

test('unreleased agent, missing agent or outsider: nothing', () => {
  // agenda with what ana would reach if released to them
  const agentes = { ...base.agentes, agenda: { contas: ['gmail_eq', 'timesheet'] } };
  assert.deepEqual(conexoesDaEntrada({ ...base, agentes, p: 'ana', a: 'agenda' }), VAZIO);
  assert.deepEqual(conexoesDaEntrada({ ...base, p: 'gustavo', a: 'sumiu' }), VAZIO);
  assert.deepEqual(conexoesDaEntrada({ ...base, p: 'ze', a: 'revy' }), VAZIO);
  assert.deepEqual(conexoesDaEntrada({ ...base, p: 'constructor', a: 'revy' }), VAZIO);
  assert.deepEqual(conexoesDaEntrada({ ...base, p: 'gustavo', a: 'constructor' }), VAZIO);
});

test('account id with other case or not in donas does not pass', () => {
  const agentes = { ...base.agentes, caixa: { contas: ['GMAIL_EQ', 'gmail_x'] } };
  const pessoas = { ...base.pessoas, ana: { ...base.pessoas.ana, agentes: ['caixa'], contas: ['GMAIL_EQ', 'gmail_x'] } };
  assert.deepEqual(conexoesDaEntrada({ ...base, agentes, p: 'gustavo', a: 'caixa' }).composio, []);
  assert.deepEqual(conexoesDaEntrada({ ...base, agentes, pessoas, p: 'ana', a: 'caixa' }).composio, []);
});

test('ownerless account reaches nobody, not even owner', () => {
  assert.equal(conexoesDaEntrada({ ...base, p: 'gustavo', a: 'revy' }).composio.includes('gmail_semdona'), false);
  const agentes = { ...base.agentes, financas: { contas: ['gmail_semdona'] } };
  const pessoas = { ...base.pessoas, ana: { agentes: ['financas'], contas: ['gmail_semdona'] } };
  assert.deepEqual(conexoesDaEntrada({ ...base, agentes, p: 'gustavo', a: 'financas' }).composio, []);
  assert.deepEqual(conexoesDaEntrada({ ...base, agentes, pessoas, p: 'ana', a: 'financas' }).composio, []);
});

test('direct login goes only to owner, and only if in agent list', () => {
  const agentes = { ...base.agentes, financas: { contas: ['linear', 'outro'] } };
  assert.deepEqual(conexoesDaEntrada({ ...base, agentes, p: 'gustavo', a: 'financas' }).diretas, ['linear']);
  assert.deepEqual(conexoesDaEntrada({ ...base, agentes, p: 'ana', a: 'financas' }).diretas, []);
});

test('VAZIO grants nothing and is frozen', () => {
  assert.deepEqual(VAZIO, { composio: [], diretas: [], navegador: false, timesheet: false, whatsapp: false, composioAoVivo: false });
  assert.equal(Object.isFrozen(VAZIO) && Object.isFrozen(VAZIO.composio) && Object.isFrozen(VAZIO.diretas), true);
});

test('unmigrated and empty owners registry: only owner Revy keeps today\'s Composio (live)', () => {
  const semRegistro = { ...base, donas: {}, migrado: false };
  const r = conexoesDaEntrada({ ...semRegistro, p: 'gustavo', a: 'revy' });
  assert.equal(r.composioAoVivo, true);
  assert.deepEqual(r.composio, []);
  assert.equal(conexoesDaEntrada({ ...semRegistro, p: 'gustavo', a: 'agenda' }).composioAoVivo, false);
  const ana = conexoesDaEntrada({ ...semRegistro, p: 'ana', a: 'financas' });
  assert.deepEqual([ana.composio, ana.composioAoVivo], [[], false]);
  assert.deepEqual(conexoesDaEntrada({ ...semRegistro, p: 'ana', a: 'revy' }), VAZIO);
  // migrated (or not saying): empty registry is no account.
  assert.equal(conexoesDaEntrada({ ...base, donas: {}, migrado: true, p: 'gustavo', a: 'revy' }).composioAoVivo, false);
  assert.equal(conexoesDaEntrada({ ...base, donas: {}, p: 'gustavo', a: 'revy' }).composioAoVivo, false);
  // not migrated but with accounts: registry counts.
  assert.equal(conexoesDaEntrada({ ...base, migrado: false, p: 'gustavo', a: 'revy' }).composioAoVivo, false);
});

// ---- lerConexoes, with temporary folder ----
const COMPOSIO = { url: '${COMPOSIO_MCP_URL}', modo: 'leitura', toolkits: { gmail: ['GMAIL_FETCH_EMAILS'] } };
const LINEAR = { login: 'oauth', nome: 'Linear', url: 'https://mcp.linear.app/mcp', tools: ['ler'] };
function raiz({ pessoas = { gustavo: { dono: true }, ana: {} }, integracoes = { composio: COMPOSIO }, cliente, agentes, donas } = {}) {
  const r = mkdtempSync(join(tmpdir(), 'conexoes-'));
  mkdirSync(join(r, 'config'), { recursive: true });
  const gravar = (nome, v) => writeFileSync(join(r, 'config', nome), typeof v === 'string' ? v : JSON.stringify(v));
  gravar('pessoas.json', pessoas);
  gravar('integracoes.json', integracoes);
  if (cliente !== undefined) gravar('cliente.json', cliente);
  if (agentes !== undefined) gravar('agentes.json', agentes);
  if (donas !== undefined) gravar('composio-contas.json', donas);
  return r;
}

test('install with pessoas off, without composio-contas.json and composio.contas: owner Revy keeps Composio', () => {
  const lidas = lerConexoes(raiz({ cliente: { modulos: {} } }));
  assert.deepEqual(lidas.donas, {});
  assert.equal(lidas.migrado, false);
  const r = conexoesDaEntrada({ ...lidas, p: 'gustavo', a: 'revy' });
  assert.equal(r.composioAoVivo, true);
  assert.deepEqual(conexoesDaEntrada({ ...lidas, p: 'ana', a: 'revy' }), VAZIO);
});

test('lerConexoes: direct are active oauth logins; donas come from registry', () => {
  const integracoes = { composio: COMPOSIO, linear: LINEAR, notion: { ...LINEAR, nome: 'Notion', ativa: false } };
  const donas = { migrado: true, contas: { gmail_eq: { toolkit: 'gmail', dona: 'empresa', apelido: 'Contato' } } };
  const agentes = { agentes: { financas: { nome: 'Finanças', personagem: 'financas', faz: '', instrucoes: '', contas: ['gmail_eq'] } } };
  const lidas = lerConexoes(raiz({ integracoes, donas, agentes }));
  assert.deepEqual(lidas.diretas, ['linear']);
  assert.deepEqual(lidas.donas, donas.contas);
  assert.equal(lidas.migrado, true);
  assert.deepEqual(Object.keys(lidas.agentes), ['revy', 'financas']);
  assert.deepEqual(Object.keys(lidas.pessoas), ['gustavo', 'ana']);
  assert.deepEqual(conexoesDaEntrada({ ...lidas, p: 'gustavo', a: 'revy' }).composio, ['gmail_eq']);
});

test('lerConexoes throws if any file unreadable', () => {
  assert.throws(() => lerConexoes(raiz({ donas: '{quebrado' })));
  assert.throws(() => lerConexoes(raiz({ pessoas: '{quebrado' })));
  assert.throws(() => lerConexoes(raiz({ agentes: '{quebrado' })));
  assert.throws(() => lerConexoes(raiz({ integracoes: '{quebrado' })));
  assert.throws(() => lerConexoes(raiz({ integracoes: { composio: { url: 'http://solto' } } })));
});

// ---- semContas: owner Revy loses only what they unchecked ----
test('Revy without semContas gets same as Delivery 1', () => {
  const sem = conexoesDaEntrada({ ...base, p: 'gustavo', a: 'revy' });
  const vazio = conexoesDaEntrada({ ...base, agentes: { ...base.agentes, revy: { contas: 'todas', semContas: [] } }, p: 'gustavo', a: 'revy' });
  assert.deepEqual(vazio, sem);
});

test('account unchecked in Revy leaves it and only it', () => {
  const agentes = { ...base.agentes, revy: { contas: 'todas', semContas: ['gmail_meu', 'linear', 'navegador', 'timesheet', 'github'] } };
  const r = conexoesDaEntrada({ ...base, agentes, p: 'gustavo', a: 'revy' });
  assert.deepEqual(r.composio, ['gmail_eq', 'gmail_eq2', 'gmail_eq3']);
  assert.deepEqual(r.diretas, []);
  assert.deepEqual([r.navegador, r.timesheet], [false, false]);
  const fin = conexoesDaEntrada({ ...base, agentes, p: 'gustavo', a: 'financas' });
  assert.deepEqual(fin, conexoesDaEntrada({ ...base, p: 'gustavo', a: 'financas' }));
  assert.ok(fin.composio.includes('gmail_meu'));
});

test('new registry account enters Revy and no other agent', () => {
  const donas = { ...base.donas, gmail_novo: { toolkit: 'gmail', dona: 'gustavo', apelido: 'Novo' } };
  const agentes = { ...base.agentes, revy: { contas: 'todas', semContas: ['gmail_meu'] } };
  assert.ok(conexoesDaEntrada({ ...base, donas, agentes, p: 'gustavo', a: 'revy' }).composio.includes('gmail_novo'));
  assert.ok(!conexoesDaEntrada({ ...base, donas, agentes, p: 'gustavo', a: 'financas' }).composio.includes('gmail_novo'));
});

test('removed account left in semContas or contas ignored', () => {
  const agentes = { ...base.agentes, revy: { contas: 'todas', semContas: ['gmail_fantasma', 42, null] } };
  assert.deepEqual(conexoesDaEntrada({ ...base, agentes, p: 'gustavo', a: 'revy' }), conexoesDaEntrada({ ...base, p: 'gustavo', a: 'revy' }));
  const ag2 = { ...base.agentes, financas: { contas: ['gmail_fantasma', 'gmail_meu'] } };
  assert.deepEqual(conexoesDaEntrada({ ...base, agentes: ag2, p: 'gustavo', a: 'financas' }).composio, ['gmail_meu']);
});

test('collaborator Revy stays accountless, even with empty semContas and team account in record', () => {
  const agentes = { ...base.agentes, revy: { contas: 'todas', semContas: [] } };
  assert.deepEqual(conexoesDaEntrada({ ...base, agentes, p: 'ana', a: 'revy' }), VAZIO);
});

// ---- Swap: GitHub and direct logins become Composio account when it exists ----
const comGit = { ...base.donas, github_a: { toolkit: 'github', dona: 'empresa', apelido: 'Org' }, github_b: { toolkit: 'github', dona: 'gustavo', apelido: 'Meu' }, github_c: { toolkit: 'github', dona: 'ana', apelido: 'Dela' } };

test('substituidas and diretasVivas', () => {
  const esc = new Set(['github', 'linear']);
  assert.deepEqual(substituidas(base.donas, ['linear'], 'gustavo', esc), { diretas: {} });
  assert.deepEqual(substituidas(comGit, ['linear'], 'gustavo', esc), { diretas: {} });
  // Without app write in active Composio list (or without argument), nothing swaps.
  assert.deepEqual(substituidas(comGit, ['linear'], 'gustavo', new Set()), { diretas: {} });
  assert.deepEqual(substituidas(comGit, ['linear'], 'gustavo'), { diretas: {} });
  const comLin = { ...base.donas, linear_x: { toolkit: 'linear', dona: 'empresa', apelido: '' } };
  assert.deepEqual(substituidas(comLin, ['linear', 'notion'], 'gustavo', esc).diretas, { linear: ['linear_x'] });
  assert.deepEqual(substituidas(comLin, ['linear'], 'gustavo', new Set(['github'])).diretas, {});
  assert.deepEqual(diretasVivas(['linear', 'notion'], comLin, 'gustavo', esc), ['notion']);
  assert.deepEqual(diretasVivas(['linear'], comLin, 'gustavo', new Set()), ['linear']);
  assert.deepEqual(diretasVivas(['linear'], base.donas, 'gustavo'), ['linear']);
});

test('Revy universe has no github account, which no longer exists', () => {
  const r = conexoesDaEntrada({ ...base, p: 'gustavo', a: 'revy' });
  assert.ok(!Object.hasOwn(r, 'github'));
  assert.ok(!CONTAS_ESPECIAIS.includes('github'));
  assert.deepEqual(r.diretas, ['linear']);
});

test('old record with "github": item ignored; Composio GitHub accounts enter only by id', () => {
  const agentes = { ...base.agentes, dev: { contas: ['github', 'gmail_meu'] } };
  const comEscrita = new Set(['github', 'linear']);
  const so = conexoesDaEntrada({ ...base, donas: comGit, agentes, comEscrita: new Set(), pessoas: { ...base.pessoas, gustavo: { dono: true } }, p: 'gustavo', a: 'dev' });
  assert.deepEqual(so.composio, ['gmail_meu']);
  const r = conexoesDaEntrada({ ...base, donas: comGit, agentes, comEscrita, pessoas: { ...base.pessoas, gustavo: { dono: true } }, p: 'gustavo', a: 'dev' });
  assert.deepEqual(r.composio, ['gmail_meu']);
  const revy = conexoesDaEntrada({ ...base, donas: comGit, comEscrita, p: 'gustavo', a: 'revy' });
  assert.ok(revy.composio.includes('github_a') && revy.composio.includes('github_b'));
});

test('direct Linear lives until a linear account exists; then vanishes and Composio account enters', () => {
  const agentes = { ...base.agentes, ag: { contas: ['linear'] } };
  const antes = conexoesDaEntrada({ ...base, agentes, p: 'gustavo', a: 'ag' });
  assert.deepEqual(antes.diretas, ['linear']);
  const donas = { ...base.donas, linear_x: { toolkit: 'linear', dona: 'empresa', apelido: '' } };
  // Linear account in Composio, but without its write: direct login stays.
  assert.deepEqual(conexoesDaEntrada({ ...base, donas, agentes, comEscrita: new Set(), p: 'gustavo', a: 'ag' }).diretas, ['linear']);
  const comEscrita = new Set(['linear']);
  const depois = conexoesDaEntrada({ ...base, donas, agentes, comEscrita, p: 'gustavo', a: 'ag' });
  assert.deepEqual(depois.diretas, []);
  assert.deepEqual(depois.composio, ['linear_x']);
  assert.deepEqual(conexoesDaEntrada({ ...base, donas, comEscrita, p: 'gustavo', a: 'revy' }).diretas, []);
});

test('another owner "Só minha" GitHub does not enter by swap; collaborator Revy stays empty', () => {
  const agentes = { ...base.agentes, dev: { contas: ['github'] } };
  const r = conexoesDaEntrada({ ...base, donas: comGit, agentes, p: 'gustavo', a: 'dev' });
  assert.ok(!r.composio.includes('github_c'));
  assert.deepEqual(conexoesDaEntrada({ ...base, donas: comGit, p: 'ana', a: 'revy' }), VAZIO);
});

test('Revy semContas: swapped ids follow own entries', () => {
  const agentes = { ...base.agentes, revy: { contas: 'todas', semContas: ['github', 'github_a'] } };
  const r = conexoesDaEntrada({ ...base, donas: comGit, agentes, p: 'gustavo', a: 'revy' });
  assert.ok(!r.composio.includes('github_a') && r.composio.includes('github_b'));
});

test('only collaborator "Só minha" GitHub/Linear in registry: owner keeps direct login', () => {
  const donas = { ...base.donas, github_c: { toolkit: 'github', dona: 'ana', apelido: '' }, linear_c: { toolkit: 'linear', dona: 'ana', apelido: '' } };
  assert.deepEqual(substituidas(donas, ['linear'], 'gustavo'), { diretas: {} });
  const r = conexoesDaEntrada({ ...base, donas, p: 'gustavo', a: 'revy' });
  assert.deepEqual(r.diretas, ['linear']);
  assert.ok(!r.composio.includes('github_c'));
});
