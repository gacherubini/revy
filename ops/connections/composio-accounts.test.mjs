// Several accounts of same app in Composio: owner per account, migration, filter by owner.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { criarLeituras, contasDoDono, ErroDeUso } from './composio-mcp.mjs';
import { contasAtivas, contasPorConta, removerConta, renomearConta, listarContas, lerContasSalvas, salvarContas } from './composio.mjs';
import { listarAtivas, lerDonas, reconciliar, sincronizarContas, contasPermitidas, contasDaEmpresa, registrarPendente, atualizarConta, validarApelido, apelidoLivre, contasDoColaborador } from './composio-owners.mjs';

const raiz = (pessoas = { gustavo: { dono: true }, joao: { dono: true }, ana: {} }) => {
  const r = mkdtempSync(join(tmpdir(), 'contas-'));
  mkdirSync(join(r, 'config'), { recursive: true });
  writeFileSync(join(r, 'config', 'pessoas.json'), JSON.stringify(pessoas));
  return r;
};
const envelope = (results) => ({ content: [{ type: 'text', text: JSON.stringify({ data: { results } }) }] });
const conta = (id, extra = {}) => ({ id, status: 'active', ...extra });
const VIVAS = {
  gmail: { status: 'active', accounts: [conta('gmail_a', { alias: 'Contato', user_info: { email: 'contato@x.com' } }), conta('gmail_b', { alias: 'Pessoal do Gustavo', user_info: { email: 'g@x.com' } }), { id: 'gmail_c', status: 'expired' }] },
  googlecalendar: { status: 'active', accounts: [conta('googlecalendar_p', { user_info: { summary: 'agenda@x.com' } })] },
  slack: { status: 'inactive', accounts: [] },
};
const chamarLista = (vivas = VIVAS) => async (nome, args) => { assert.equal(nome, 'COMPOSIO_MANAGE_CONNECTIONS'); return envelope(Object.fromEntries(args.toolkits.filter(t => vivas[t.name]).map(t => [t.name, vivas[t.name]]))); };

test('migration: already linked accounts become "empresa", and running again changes nothing', async () => {
  const r = raiz();
  const ativas = await listarAtivas(chamarLista(), ['gmail', 'googlecalendar', 'slack']);
  const primeira = sincronizarContas({ raiz: r, ativas, completa: true });
  assert.deepEqual(primeira.map(c => [c.id, c.dona, c.apelido]), [['gmail_a', 'empresa', 'Contato'], ['gmail_b', 'empresa', 'Pessoal do Gustavo'], ['googlecalendar_p', 'empresa', 'agenda@x.com']]);
  const antes = readFileSync(join(r, 'config', 'composio-contas.json'), 'utf8');
  const segunda = sincronizarContas({ raiz: r, ativas, completa: true });
  assert.deepEqual(segunda, primeira);
  assert.equal(readFileSync(join(r, 'config', 'composio-contas.json'), 'utf8'), antes);
  assert.equal(lerDonas(r).migrado, true);
  assert.doesNotMatch(antes, /@x\.com|token|secret/i); // no email or secret in file
});

test('migration: listing one app only does not close migration, and other apps\' accounts still become "empresa"', async () => {
  const r = raiz();
  const ativas = await listarAtivas(chamarLista(), ['gmail', 'googlecalendar', 'slack']);
  sincronizarContas({ raiz: r, ativas: [] }); // an app without any account (Gmail case on 11 Nov 2026)
  assert.equal(lerDonas(r).migrado, false);
  sincronizarContas({ raiz: r, ativas: ativas.filter(a => a.toolkit === 'googlecalendar') });
  sincronizarContas({ raiz: r, ativas: ativas.filter(a => a.toolkit === 'gmail') });
  assert.deepEqual(Object.values(lerDonas(r).contas).map(c => c.dona), ['empresa', 'empresa', 'empresa']);
  assert.equal(lerDonas(r).migrado, false);
  sincronizarContas({ raiz: r, ativas, completa: true });
  assert.equal(lerDonas(r).migrado, true);
});

test('new account after migration: with pending matches by nickname and gets owner; without pending stays ownerless', async () => {
  const r = raiz();
  sincronizarContas({ raiz: r, ativas: [], completa: true });
  registrarPendente(r, { toolkit: 'gmail', apelido: 'Pessoal do Gustavo', dona: 'gustavo' });
  const ativas = await listarAtivas(chamarLista(), ['gmail', 'googlecalendar', 'slack']);
  const l = sincronizarContas({ raiz: r, ativas });
  assert.equal(l.find(c => c.id === 'gmail_b').dona, 'gustavo');
  assert.equal(l.find(c => c.id === 'gmail_a').dona, null);
  assert.equal(lerDonas(r).pendentes.length, 0);
  // Without owner nobody uses, not even the owner.
  assert.deepEqual((await contasPermitidas(r, 'gustavo', 'googlecalendar')).map(c => c.id), []);
});

test('owner filter: one\'s personal does not show to another; company shows to all owners; non-owner sees nothing', async () => {
  const r = raiz();
  sincronizarContas({ raiz: r, ativas: [], completa: true });
  registrarPendente(r, { toolkit: 'gmail', apelido: 'Pessoal do Gustavo', dona: 'gustavo' });
  registrarPendente(r, { toolkit: 'gmail', apelido: 'Contato', dona: 'empresa' });
  sincronizarContas({ raiz: r, ativas: await listarAtivas(chamarLista(), ['gmail', 'googlecalendar', 'slack']) });
  const ids = async (p, deps) => (await contasPermitidas(r, p, 'gmail', deps)).map(c => c.id);
  assert.deepEqual(await ids('gustavo'), ['gmail_a', 'gmail_b']);
  assert.deepEqual(await ids('joao'), ['gmail_a']);
  assert.deepEqual(await ids('ana'), []);
  assert.deepEqual(await ids('desconhecida'), []);
  // Same result checking live on Composio.
  assert.deepEqual(await ids('joao', { chamar: chamarLista() }), ['gmail_a']);
  assert.deepEqual((await contasDaEmpresa(r, 'gmail')).map(c => c.id), ['gmail_a']);
});

test('nickname: validation and uniqueness per app', () => {
  assert.equal(validarApelido('  Gmail   do João '), 'Gmail do João');
  for (const ruim of ['', '   ', 'x'.repeat(41), 'a<b']) assert.throws(() => validarApelido(ruim), /apelido/i);
  const r = raiz();
  atualizarConta(r, 'gmail_a', { toolkit: 'gmail', apelido: 'Contato', dona: 'empresa' });
  assert.throws(() => apelidoLivre(r, 'gmail', 'contato'), /Já existe/);
  assert.doesNotThrow(() => apelidoLivre(r, 'gmail', 'contato', 'gmail_a'));
  assert.doesNotThrow(() => apelidoLivre(r, 'googlecalendar', 'Contato'));
});

test('missing registry born from integracoes.json accounts, company\'s and labeled by nickname', () => {
  const r = raiz({ gustavo: { dono: true } });
  writeFileSync(join(r, 'config', 'integracoes.json'), JSON.stringify({ composio: { ativa: true, modo: 'leitura', url: '${COMPOSIO_MCP_URL}', toolkits: { gmail: ['GMAIL_FETCH_EMAILS'] },
    contas: [{ app: 'gmail', conta: 'ca_1', rotulo: 'pessoal' }, { app: 'gmail', conta: 'ca_2', rotulo: 'trabalho' }] } }));
  const d = lerDonas(r);
  assert.equal(d.migrado, false);
  assert.deepEqual(d.contas, { ca_1: { toolkit: 'gmail', dona: 'empresa', apelido: 'pessoal' }, ca_2: { toolkit: 'gmail', dona: 'empresa', apelido: 'trabalho' } });
  assert.equal(existsSync(join(r, 'config', 'composio-contas.json')), false, 'ler não grava');
  const l = sincronizarContas({ raiz: r, ativas: [{ toolkit: 'gmail', id: 'ca_1', alias: '', conta: 'a@x.com' }, { toolkit: 'gmail', id: 'ca_3', alias: '', conta: 'b@x.com' }] });
  assert.deepEqual(l.map(c => [c.id, c.dona, c.apelido]), [['ca_1', 'empresa', 'pessoal'], ['ca_3', 'empresa', 'b@x.com']]);
});
test('without registry and without accounts in integracoes.json, registry starts empty', () => {
  assert.deepEqual(lerDonas(raiz()), { migrado: false, contas: {}, pendentes: [] });
});

test('reconciliar is pure and drops pending older than 24 h', () => {
  const antes = { migrado: true, contas: {}, pendentes: [{ toolkit: 'gmail', apelido: 'X', dona: 'gustavo', em: 0 }] };
  const { d, mudou } = reconciliar(antes, [{ toolkit: 'gmail', id: 'gmail_z', alias: 'X', conta: '' }], 25 * 3600_000);
  assert.equal(mudou, true);
  assert.equal(d.contas.gmail_z.dona, null);
  assert.equal(antes.pendentes.length, 1);
});

test('listing: one entry per active account, with id, nickname and email', async () => {
  const l = await contasPorConta(chamarLista());
  assert.deepEqual(l, [
    { toolkit: 'gmail', id: 'gmail_a', alias: 'Contato', conta: 'contato@x.com' },
    { toolkit: 'gmail', id: 'gmail_b', alias: 'Pessoal do Gustavo', conta: 'g@x.com' },
    { toolkit: 'googlecalendar', id: 'googlecalendar_p', alias: '', conta: 'agenda@x.com' },
  ]);
  assert.equal((await listarAtivas(chamarLista(), ['gmail'])).length, 2);
  // engine contasAtivas stays one entry per app
  assert.deepEqual(await contasAtivas(chamarLista()), [{ toolkit: 'gmail', conta: 'contato@x.com, g@x.com' }, { toolkit: 'googlecalendar', conta: 'agenda@x.com' }]);
});

test('remove and rename touch one account only, by id', async () => {
  const chamadas = [];
  const chamar = async (n, a) => { chamadas.push(a); return {}; };
  await removerConta(chamar, 'gmail', 'gmail_b');
  await renomearConta(chamar, 'gmail', 'gmail_a', 'Novo');
  assert.deepEqual(chamadas, [{ toolkits: [{ name: 'gmail', action: 'remove', account_id: 'gmail_b' }] }, { toolkits: [{ name: 'gmail', action: 'rename', account_id: 'gmail_a', alias: 'Novo' }] }]);
  await assert.rejects(removerConta(chamar, 'gmail', ''), /inválida/);
  await assert.rejects(removerConta(chamar, 'gmail', 'a b'), /inválida/);
  await assert.rejects(removerConta(chamar, 'inventado', 'gmail_a'), /desconhecido/);
  await assert.rejects(removerConta(async () => ({ isError: true }), 'gmail', 'gmail_a'), /recusou/);
  assert.equal(chamadas.length, 2);
});

// ---- listarContas and dashboard saved list ----
const raizComComposio = (cliente) => {
  const r = raiz();
  writeFileSync(join(r, 'config', 'integracoes.json'), JSON.stringify({ composio: { ativa: true, modo: 'leitura', url: '${COMPOSIO_MCP_URL}', headers: { Authorization: 'Bearer ${COMPOSIO_MCP_TOKEN}' }, tools: ['GMAIL_FETCH_EMAILS'] } }));
  if (cliente) writeFileSync(join(r, 'config', 'cliente.json'), JSON.stringify(cliente));
  return r;
};
const ENV = { COMPOSIO_MCP_URL: 'http://fake', COMPOSIO_MCP_TOKEN: 't' };
const rede = async (_url, o) => {
  const m = JSON.parse(o.body);
  const args = m.params?.arguments;
  const corpo = m.method === 'tools/call' ? { content: [{ type: 'text', text: JSON.stringify({ data: { results: Object.fromEntries(args.toolkits.filter(t => VIVAS[t.name]).map(t => [t.name, VIVAS[t.name]])) } }) }] } : {};
  return { ok: true, headers: new Headers(), text: async () => JSON.stringify({ jsonrpc: '2.0', id: m.id, result: corpo }) };
};

test('listarContas off: one entry per app and nothing in config/composio-contas.json', async () => {
  const r = raizComComposio();
  const l = await listarContas({ raiz: r, env: ENV, buscar: rede });
  assert.deepEqual(l.map((c) => Object.keys(c).sort()), [['conta', 'toolkit'], ['conta', 'toolkit']]);
  assert.equal(existsSync(join(r, 'config', 'composio-contas.json')), false);
});

test('listarContas on: one entry per account, with owner, and closes migration', async () => {
  const r = raizComComposio({ modulos: { pessoas: true } });
  const l = await listarContas({ raiz: r, env: ENV, buscar: rede });
  assert.equal(l.length, 3);
  assert.ok(l.every((c) => c.id && c.dona === 'empresa'));
  assert.equal(lerDonas(r).migrado, true);
});

test('lerContasSalvas returns id, nickname and owner only when written entry has them', () => {
  const r = raiz();
  salvarContas(r, [{ toolkit: 'gmail', conta: 'a@x.com' }, { toolkit: 'gmail', conta: 'b@x.com', id: 'gmail_b', apelido: 'B', dona: 'empresa' }]);
  assert.deepEqual(lerContasSalvas(r), [{ toolkit: 'gmail', conta: 'a@x.com' }, { toolkit: 'gmail', conta: 'b@x.com', id: 'gmail_b', apelido: 'B', dona: 'empresa' }]);
});

// ---- adaptador ----
const TOOLS = ['GMAIL_FETCH_EMAILS', 'GMAIL_SEND_EMAIL'];
const esquemas = { content: [{ type: 'text', text: JSON.stringify({ data: { tool_schemas: Object.fromEntries(TOOLS.map(t => [t, { input_schema: { type: 'object', properties: { query: { type: 'string' } }, required: [] }, description: 'd' }])) } }) }] };
const montar = (cs) => {
  const chamadas = [];
  const chamar = async (nome, args) => { chamadas.push({ nome, args }); return nome === 'COMPOSIO_GET_TOOL_SCHEMAS' ? esquemas : { content: [{ type: 'text', text: JSON.stringify({ data: { results: [{ response: { data: { de: args.tools[0].account } } }] } }) }] }; };
  const l = criarLeituras({ tools: TOOLS, chamar, contas: async () => cs });
  return { l, chamadas, mcp: () => chamadas.filter(c => c.nome === 'COMPOSIO_MULTI_EXECUTE_TOOL') };
};

test('each tool gets conta parameter (nickname enum); write only requires with more than one account; without allowed account tool vanishes', async () => {
  const { l } = montar([{ id: 'gmail_a', apelido: 'Contato' }, { id: 'gmail_b', apelido: 'Pessoal' }]);
  const [le, escreve] = await l.listar();
  assert.deepEqual(le.inputSchema.properties.conta.enum, ['Contato', 'Pessoal']);
  assert.deepEqual(le.inputSchema.required, []);
  assert.deepEqual(escreve.inputSchema.required, ['conta']);
  const [, escreveUma] = await montar([{ id: 'gmail_a', apelido: 'Contato' }]).l.listar();
  assert.deepEqual(escreveUma.inputSchema.required, []);
  assert.deepEqual(await montar([]).l.listar(), []);
});

test('apelidos repetidos no app ganham " (2)"', async () => {
  const { l } = montar([{ id: 'gmail_a', apelido: 'Contato' }, { id: 'gmail_b', apelido: 'contato' }]);
  assert.deepEqual((await l.listar())[0].inputSchema.properties.conta.enum, ['Contato', 'contato (2)']);
});

test('chosen account becomes `account` (with id) in MULTI_EXECUTE; parameter not in arguments', async () => {
  const { l, mcp } = montar([{ id: 'gmail_a', apelido: 'Contato' }, { id: 'gmail_b', apelido: 'Pessoal' }]);
  await l.executar('GMAIL_FETCH_EMAILS', { query: 'x', conta: 'pessoal' });
  assert.deepEqual(mcp()[0].args.tools[0], { tool_slug: 'GMAIL_FETCH_EMAILS', arguments: { query: 'x' }, account: 'gmail_b' });
  await assert.rejects(l.executar('GMAIL_FETCH_EMAILS', { conta: 'de outra pessoa' }), ErroDeUso);
  assert.equal(mcp().length, 1);
});

test('single allowed account: uses it without agent choosing', async () => {
  const { l, mcp } = montar([{ id: 'gmail_a', apelido: 'Contato' }]);
  await l.executar('GMAIL_SEND_EMAIL', { query: 'x' });
  assert.equal(mcp()[0].args.tools[0].account, 'gmail_a');
});

test('several accounts and none chosen: read queries all and marks origin; write requires choice', async () => {
  const { l, mcp } = montar([{ id: 'gmail_a', apelido: 'Contato' }, { id: 'gmail_b', apelido: 'Pessoal' }]);
  const r = await l.executar('GMAIL_FETCH_EMAILS', { query: 'x' });
  assert.deepEqual(mcp().map(c => c.args.tools[0].account), ['gmail_a', 'gmail_b']);
  const corpo = JSON.parse(r.content[0].text);
  assert.deepEqual(corpo.contas.map(c => c.conta), ['Contato', 'Pessoal']);
  assert.equal(corpo.contas[1].resultado.data.results[0].response.data.de, 'gmail_b');
  await assert.rejects(l.executar('GMAIL_SEND_EMAIL', { query: 'x' }), /mais de uma conta/);
  assert.equal(mcp().length, 2);
});

test('one account failing in all-read becomes only its error; all failing refuses', async () => {
  const chamar = async (nome, args) => { if (nome !== 'COMPOSIO_MULTI_EXECUTE_TOOL') return esquemas; if (args.tools[0].account === 'gmail_b') return { isError: true }; return { content: [{ type: 'text', text: '{"data":{}}' }] }; };
  const l = criarLeituras({ tools: TOOLS, chamar, contas: async () => [{ id: 'gmail_a', apelido: 'A' }, { id: 'gmail_b', apelido: 'B' }] });
  const corpo = JSON.parse((await l.executar('GMAIL_FETCH_EMAILS', {})).content[0].text);
  assert.deepEqual(corpo.contas.map(c => Object.keys(c).sort().join()), ['conta,resultado', 'conta,erro']);
  const todas = criarLeituras({ tools: TOOLS, chamar: async (n) => n === 'COMPOSIO_GET_TOOL_SCHEMAS' ? esquemas : { isError: true }, contas: async () => [{ id: 'a', apelido: 'A' }, { id: 'b', apelido: 'B' }] });
  await assert.rejects(todas.executar('GMAIL_FETCH_EMAILS', {}), /recusou/);
});

test('without account list adapter remains old: no `account`', async () => {
  const chamadas = [];
  const l = criarLeituras({ tools: TOOLS, chamar: async (n, a) => { chamadas.push(a); return esquemas; } });
  await l.executar('GMAIL_FETCH_EMAILS', { query: 'x' });
  assert.equal('account' in chamadas[0].tools[0], false);
});

test('fixed account: always sends that `account` and drops conta parameter', async () => {
  const chamadas = [];
  const l = criarLeituras({ tools: TOOLS, chamar: async (n, a) => { chamadas.push(a); return esquemas; }, conta: 'gmail_a' });
  await l.executar('GMAIL_FETCH_EMAILS', { query: 'x', conta: 'qualquer' });
  assert.deepEqual(chamadas[0].tools[0], { tool_slug: 'GMAIL_FETCH_EMAILS', arguments: { query: 'x' }, account: 'gmail_a' });
});

test('async accounts with [] hide app tools; null keeps tool without account', async () => {
  const chamar = async () => esquemas;
  const vazio = criarLeituras({ tools: TOOLS, chamar, contas: async (app) => app === 'gmail' ? [] : null });
  assert.deepEqual(await vazio.listar(), []);
  const nulo = criarLeituras({ tools: TOOLS, chamar, contas: async () => null });
  const lista = await nulo.listar();
  assert.equal(lista.length, 2);
  assert.equal('conta' in lista[0].inputSchema.properties, false);
  const sincrono = criarLeituras({ tools: TOOLS, chamar, contas: () => [{ id: 'gmail_a', apelido: 'A' }] });
  assert.deepEqual((await sincrono.listar())[0].inputSchema.properties.conta.enum, ['A']);
});

const ILEGIVEIS = ['{ quebrado', '[]', '{}', '"texto"', '{"contas": []}'];

test('unreadable registry: lerDonas throws 500 naming file; missing continues with seed', () => {
  for (const conteudo of ILEGIVEIS) {
    const r = raiz();
    writeFileSync(join(r, 'config', 'composio-contas.json'), conteudo);
    assert.throws(() => lerDonas(r), e => e.status === 500 && /composio-contas\.json/.test(e.message), conteudo);
  }
  assert.deepEqual(lerDonas(raiz()), { migrado: false, contas: {}, pendentes: [] });
});

test('unreadable registry: sincronizarContas and writers touch no file bytes', async () => {
  const r = raiz(), arquivo = join(r, 'config', 'composio-contas.json');
  writeFileSync(arquivo, '{ quebrado à mão');
  const ativas = await listarAtivas(chamarLista(), ['gmail']);
  assert.throws(() => sincronizarContas({ raiz: r, ativas, completa: true }), /composio-contas\.json/);
  assert.throws(() => registrarPendente(r, { toolkit: 'gmail', apelido: 'X', dona: 'empresa' }), /composio-contas\.json/);
  assert.throws(() => atualizarConta(r, 'gmail_a', { dona: 'gustavo' }), /composio-contas\.json/);
  await assert.rejects(contasPermitidas(r, 'gustavo', 'gmail', { chamar: chamarLista() }), /composio-contas\.json/);
  assert.equal(readFileSync(arquivo, 'utf8'), '{ quebrado à mão');
});

test('owner adapter: with unreadable registry writes nothing and closes (no accounts, no tools)', async () => {
  const r = raiz(), arquivo = join(r, 'config', 'composio-contas.json');
  writeFileSync(arquivo, '{ quebrado');
  let chamou = 0;
  const contas = contasDoDono({ raiz: r, pessoa: 'gustavo', apps: ['gmail'], chamar: async (...a) => { chamou++; return chamarLista()(...a); } });
  assert.deepEqual(await contas('gmail'), []);
  assert.equal(readFileSync(arquivo, 'utf8'), '{ quebrado');
  assert.equal(chamou, 0);
});

test('owner adapter: migrated registry serves only what person may use', async () => {
  const r = raiz();
  writeFileSync(join(r, 'config', 'composio-contas.json'), JSON.stringify({ migrado: true, contas: { gmail_a: { toolkit: 'gmail', dona: 'empresa', apelido: 'Contato' }, gmail_b: { toolkit: 'gmail', dona: 'joao', apelido: 'Do Joao' } }, pendentes: [] }));
  const contas = pessoa => contasDoDono({ raiz: r, pessoa, apps: ['gmail'], chamar: chamarLista() });
  assert.deepEqual(await contas('gustavo')('gmail'), [{ id: 'gmail_a', apelido: 'Contato' }]);
  assert.deepEqual(await contas('ana')('gmail'), []);
});

// ---- Two gates (11 Dec 2026) ----
const agentesDoisPortoes = { revy: { contas: 'todas' }, financas: { contas: ['ca_equipe', 'ca_minha', 'timesheet'] }, vendas: { contas: ['ca_vendas'] }, outro: { contas: ['ca_outro'] } };
const donasDoisPortoes = { ca_equipe: 'empresa', ca_minha: 'chefe', ca_vendas: 'empresa', ca_outro: 'empresa', ca_sem: null };

test('contasDoColaborador: without `contas` in record their agents union counts, team ones only', () => {
  assert.deepEqual(contasDoColaborador({ agentes: ['financas', 'vendas'] }, agentesDoisPortoes, donasDoisPortoes), ['ca_equipe', 'ca_vendas']);
  assert.deepEqual(contasDoColaborador({ agentes: 'todos' }, agentesDoisPortoes, donasDoisPortoes), ['ca_equipe', 'ca_outro', 'ca_vendas']);
  assert.deepEqual(contasDoColaborador({}, agentesDoisPortoes, donasDoisPortoes), []);
});

test('contasDoColaborador: explicit list counts as is ([] is none) and "Só minha" never enters', () => {
  assert.deepEqual(contasDoColaborador({ agentes: ['financas'], contas: [] }, agentesDoisPortoes, donasDoisPortoes), []);
  assert.deepEqual(contasDoColaborador({ agentes: ['financas'], contas: ['ca_vendas', 'ca_minha', 'ca_sem', 'ca_sumida'] }, agentesDoisPortoes, donasDoisPortoes), ['ca_vendas']);
  assert.deepEqual(contasDoColaborador({ agentes: ['financas'] }, agentesDoisPortoes, {}), [], 'sem donas, nenhuma');
  assert.deepEqual(contasDoColaborador({ contas: ['CA_EQUIPE', 'Ca_Vendas'] }, agentesDoisPortoes, donasDoisPortoes), [], 'id com outra caixa não casa');
});
