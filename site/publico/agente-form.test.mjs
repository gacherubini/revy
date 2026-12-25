import test from 'node:test';
import assert from 'node:assert/strict';
import { nomeDaConta, nomeDoApp } from './nomes-contas.mjs';
import { marcaFonte } from './galaxia.mjs';
import { inicialDoModelo, avisoDoModelo, citaveis, moldesDoNovo, primeiraFrase, dadosDoNovo, textoDoMolde } from './agente-form.mjs';

const opcoes = {
  contas: [{ id: 'gmail-1', toolkit: 'gmail', apelido: 'pessoal', marca: '/marcas/composio/gmail.svg' }, { id: 'github', toolkit: 'github', apelido: '', marca: null }],
  personagens: [],
};
const vazio = { nome: '', faz: '', instrucoes: '', personagem: 'ideias', contas: [] };

test('nomeDaConta: Composio apps with screen name, fallback capitalizes initial', () => {
  const nomes = { googledocs: 'Google Docs', googlecalendar: 'Google Calendar', googlesheets: 'Google Sheets', googledrive: 'Google Drive', gmail: 'Gmail', linkedin: 'LinkedIn', github: 'GitHub', notion: 'Notion', slack: 'Slack', outlook: 'Outlook' };
  for (const [toolkit, nome] of Object.entries(nomes)) assert.equal(nomeDoApp(toolkit), nome);
  assert.equal(nomeDoApp('hubspot'), 'Hubspot');
  assert.equal(nomeDoApp('some_app'), 'Some app');
  assert.equal(nomeDaConta({ id: 'ca_1', toolkit: 'googlecalendar', apelido: 'pessoal' }), 'Google Calendar · pessoal');
});

test('nomeDaConta: github account is Composio GitHub only', () => {
  assert.equal(nomeDaConta({ id: 'github', toolkit: 'github', apelido: '' }), 'GitHub');
  assert.equal(nomeDaConta({ id: 'ca_9', toolkit: 'github', apelido: '' }), 'GitHub');
  assert.equal(nomeDaConta({ id: 'navegador', toolkit: 'navegador', apelido: '' }), 'Navegador');
  assert.equal(nomeDaConta({ id: 'timesheet', toolkit: 'timesheet', apelido: 'login de quem fala' }), 'Timesheet · login de quem fala');
});

test('marcaFonte: browser has Chrome brand, no letter', () => {
  assert.ok(marcaFonte('navegador').miolo.includes('#4285f4'));
});

test('aprende: every type model starts with switch on', () => {
  for (const m of moldesDoNovo({ desenvolvedor: true, prospeccao: true })) assert.equal(m.aprende, true, m.id);
});

test('inicialDoModelo: checks type accounts and lists missing', () => {
  const { inicial, faltam } = inicialDoModelo({ nome: 'S', faz: 'f', instrucoes: 'i', personagem: 'agenda', aprende: true, contas: ['gmail', 'googlecalendar'] }, opcoes);
  assert.deepEqual(inicial.contas, ['gmail-1']); assert.deepEqual(faltam, ['googlecalendar']);
});

test('algumaDas: checks all person accounts of these types, missing only if none', () => {
  const op = { ...opcoes, contas: [...opcoes.contas, { id: 'notion-1', toolkit: 'notion', apelido: '' }, { id: 'sheets-1', toolkit: 'googlesheets', apelido: '' }] };
  const m = { nome: 'Tarefas', faz: 'f', instrucoes: 'i', personagem: 'ideias', contas: [], algumaDas: ['excel', 'googlesheets', 'notion', 'trello'] };
  const com = inicialDoModelo(m, op);
  assert.deepEqual(com.inicial.contas, ['sheets-1', 'notion-1']); assert.deepEqual(com.faltaAlguma, []);
  const sem = inicialDoModelo(m, opcoes);
  assert.deepEqual(sem.inicial.contas, []); assert.deepEqual(sem.faltaAlguma, ['excel', 'googlesheets', 'notion', 'trello']);
});

test('avisoDoModelo: one sentence per missing, both joined when two missing', () => {
  assert.equal(avisoDoModelo([], []), '');
  assert.equal(avisoDoModelo(['gmail', 'googlecalendar']), 'Este modelo usa Gmail e Google Agenda. Conecte em Conexões para ele poder usar.');
  assert.equal(avisoDoModelo([], ['excel', 'googlesheets', 'notion', 'trello']), 'Este modelo usa Excel, Google Sheets, Notion ou Trello. Conecte um deles em Conexões.');
  assert.equal(avisoDoModelo(['gmail'], ['excel', 'notion']), 'Este modelo usa Gmail. Conecte em Conexões para ele poder usar. Este modelo usa Excel ou Notion. Conecte um deles em Conexões.');
});

test('timesheet in algumaDas: checked with others when person has; gone entirely when install lacks', () => {
  const ts = { id: 'timesheet', toolkit: 'timesheet', apelido: 'login de quem fala', marca: null };
  const xl = { id: 'excel-1', toolkit: 'excel', apelido: '' };
  const m = { nome: 'Horas', faz: 'f', instrucoes: 'i', personagem: 'ideias', contas: [], algumaDas: ['timesheet', 'excel', 'notion'] };
  const dois = inicialDoModelo(m, { ...opcoes, contas: [ts, xl] });
  assert.deepEqual(dois.inicial.contas, ['timesheet', 'excel-1']); assert.deepEqual(dois.faltaAlguma, []);
  // Without timesheet in installation: nothing of it in gallery or notice.
  const sem = inicialDoModelo(m, opcoes);
  assert.deepEqual(sem.faltaAlguma, ['excel', 'notion']);
  assert.equal(avisoDoModelo([], sem.faltaAlguma), 'Este modelo usa Excel ou Notion. Conecte um deles em Conexões.');
  // With timesheet in installation and person account, nothing missing.
  assert.deepEqual(inicialDoModelo(m, { ...opcoes, contas: [ts] }).faltaAlguma, []);
  assert.deepEqual(citaveis(['timesheet', 'gmail'], opcoes), ['gmail']);
  // Timesheet only and installation lacks it: no notice.
  assert.deepEqual(inicialDoModelo({ ...m, algumaDas: ['timesheet'] }, opcoes).faltaAlguma, []);
});

test('moldesDoNovo: Developer and Prospecting only with module, PRIMEIROS order, rest at end', () => {
  const modelos = [{ id: 'anuncios' }, { id: 'novo' }, { id: 'nutricionista' }, { id: 'secretaria' }];
  assert.deepEqual(moldesDoNovo({ desenvolvedor: true, prospeccao: true, modelos }).map((m) => m.id), ['desenvolvedor', 'prospeccao', 'nutricionista', 'secretaria', 'anuncios', 'novo']);
  assert.deepEqual(moldesDoNovo({ modelos }).map((m) => m.id), ['nutricionista', 'secretaria', 'anuncios', 'novo']);
  assert.deepEqual(moldesDoNovo({}), []);
});

test('primeiraFrase: first sentence of first line, at most 160 characters, no cut word', () => {
  assert.equal(primeiraFrase('Cuida das contas. E avisa.\nOutra linha'), 'Cuida das contas.');
  assert.equal(primeiraFrase('Gasta até R$ 1.500 por mês e avisa'), 'Gasta até R$ 1.500 por mês e avisa');
  assert.equal(primeiraFrase('  \n '), '');
  const longa = primeiraFrase('palavra '.repeat(40));
  assert.ok(longa.length <= 160 && longa.endsWith('palavra…'), longa);
  assert.equal(primeiraFrase('a'.repeat(300)).length, 160);
});

test('dadosDoNovo: untouched model carries its faz; edited text becomes first sentence; type goes as empty block', () => {
  const [dev, prosp] = moldesDoNovo({ desenvolvedor: true, prospeccao: true });
  const base = { nome: ' A ', personagem: 'ideias', contas: ['x'], aprende: false };
  assert.deepEqual(dadosDoNovo({ ...base, texto: 'Faz isto. E aquilo.', molde: null }), { nome: 'A', personagem: 'ideias', faz: 'Faz isto.', instrucoes: 'Faz isto. E aquilo.', contas: ['x'], aprende: false });
  const d = dadosDoNovo({ ...base, texto: textoDoMolde(dev), molde: dev });
  assert.equal(d.faz, dev.faz); assert.equal(d.instrucoes, dev.instrucoes); assert.deepEqual(d.esteira, {});
  const p = dadosDoNovo({ ...base, texto: textoDoMolde(prosp), molde: prosp });
  assert.equal(p.instrucoes, '', 'o texto de fábrica da Prospecção é só a descrição'); assert.deepEqual(p.prospeccao, {}); assert.equal('esteira' in p, false);
  assert.equal(dadosDoNovo({ ...base, texto: 'Só padarias.', molde: prosp }).instrucoes, 'Só padarias.');
});

test('the open source template: only with its module, after the other types, with the clipboard character and a whole block', () => {
  assert.equal(moldesDoNovo({ desenvolvedor: true }).some((m) => m.id === 'open-source'), false);
  const [, , molde] = moldesDoNovo({ desenvolvedor: true, prospeccao: true, 'open-source': true });
  assert.equal(molde.id, 'open-source'); assert.equal(molde.personagem, 'medico'); assert.equal(molde.nome, 'Cuida do GitHub');
  const d = dadosDoNovo({ nome: ' Ajuda ', personagem: 'medico', texto: textoDoMolde(molde), molde, contas: ['x'], aprende: true, repo: ' dono/projeto ', account: 'pessoal', versao: 'claude-code:sonnet', esforco: 'medium' });
  assert.deepEqual(d.contas, []); assert.equal(d.aprende, false);
  assert.deepEqual(d.openSource, { repo: 'dono/projeto', account: 'pessoal', model: 'sonnet', effort: 'medium', state: 'stopped' });
});
