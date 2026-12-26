// Turn Revy WhatsApp channel on and off by screen. npm and gateway are fake (`comando`, `regenerar`, `reiniciar`) and
// channel answers what test says: no test installs plugin, restarts service or talks to WhatsApp.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { criarLigacaoWhatsapp, normalizarNumero, ERROS, numeroDoDono } from './connect-whatsapp.mjs';
import { arquivoPessoas } from '../../ops/common/paths.mjs';

const PESSOAS = { ana: { dono: true, telegram: { id: 1000000001 } }, bia: { numero: '+5551988887777' } };
const CLIENTE = { perfil: 'x', modulos: { pessoas: true } };

async function fixture(t, { pessoas = PESSOAS, cliente = CLIENTE } = {}) {
  const raiz = await mkdtemp(join(tmpdir(), 'ligar-zap-')); t.after(() => rm(raiz, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  await mkdir(join(raiz, 'config'), { recursive: true }); await mkdir(join(raiz, 'estado'), { recursive: true });
  await writeFile(arquivoPessoas(raiz), JSON.stringify(pessoas, null, 2) + '\n');
  if (cliente !== null) await writeFile(join(raiz, 'config', 'cliente.json'), typeof cliente === 'string' ? cliente : JSON.stringify(cliente, null, 2) + '\n');
  return raiz;
}
const ler = (raiz, rel) => readFile(join(raiz, rel), 'utf8');

// fake npm/gateway: `saidas` swaps a command reply; `travar` holds command until released.
function montar(raiz, { versao = 'OpenClaw 2026.9.6 (eb377ac)', instalado = false, saidas = {}, estados = ['desconectado'], reinicio = [{ nome: 'gateway', subiu: true }], regenerarFalha = 0, prazos = { gateway: 40, consulta: 1 }, desconectar } = {}) {
  const ordem = [], comandos = []; let falhas = regenerarFalha, i = 0, soltar;
  const comando = async (args) => {
    const nome = args.join(' ').replace(/@.*$/, '@V');
    comandos.push(args); ordem.push(nome);
    if (saidas[nome]) { const r = await (typeof saidas[nome] === 'function' ? saidas[nome]() : saidas[nome]); return { stderr: '', stdout: '', ...r }; }
    if (nome === '--version') return { codigo: 0, stdout: versao + '\n', stderr: '' };
    if (nome === 'plugins list --json') return { codigo: 0, stdout: JSON.stringify({ plugins: instalado ? [{ id: 'whatsapp', version: '2026.9.6', status: 'loaded' }] : [{ id: 'brain-tetos', version: '1.0.0' }] }), stderr: '' };
    return { codigo: 0, stdout: 'ok', stderr: '' };
  };
  const regenerar = async () => { ordem.push('regenerar'); if (falhas > 0) { falhas--; throw new Error('recusou'); } };
  const reiniciar = async () => { ordem.push('reiniciar'); return reinicio; };
  const canal = { estado: async () => { ordem.push('estado'); const e = estados[Math.min(i++, estados.length - 1)]; return { estado: e }; }, desconectar: desconectar ?? (async () => { ordem.push('logout'); return { estado: 'desconectado' }; }) };
  const gravados = []; const gravar = async (m) => { gravados.push(m); return 'ok'; };
  const ligacao = criarLigacaoWhatsapp({ raiz, canal, regenerar, reiniciar, comando, prazos, pausa: async () => {} });
  return { ligacao, ordem, comandos, gravados, gravar, soltar: () => soltar?.(), canal };
}
const acabar = async (ligacao) => { for (let n = 0; n < 500; n++) { const a = ligacao.andamento(); if (a.estado !== 'ligando') return a; await new Promise((r) => setTimeout(r, 2)); } throw new Error('não terminou'); };

test('normalizarNumero: typed becomes E.164, without country code +55, crooked refused with fixed sentence', () => {
  for (const [entrada, saida] of [['(51) 99999-0000', '+5551999990000'], ['51 99999 0000', '+5551999990000'], ['+55 51 99999-0000', '+5551999990000'], ['5551999990000', '+5551999990000'], ['0055 51 99999-0000', '+5551999990000'], ['(51) 3333-4444', '+555133334444'], ['+1 415 555 2671', '+14155552671'], ['  +351 912 345 678 ', '+351912345678']]) assert.equal(normalizarNumero(entrada), saida, entrada);
  for (const ruim of ['', '   ', 'abc', '99999-0000', '(51) 8888-00000', '(01) 99999-0000', '(51) 89999-0000 0', 12345678901, null, undefined, '+0 51 99999', '+55 51', '5'.repeat(41), '51 99999-0000; rm -rf'])
    assert.throws(() => normalizarNumero(ruim), (e) => e.status === 400 && /^Número inválido/.test(e.message), String(ruim));
});

test('connect, happy path: plugin at exact version, number and module written keeping rest, regenerates before restart, waits gateway, commits both files', async (t) => {
  const raiz = await fixture(t); const m = montar(raiz, { estados: ['fora-do-ar', 'fora-do-ar', 'desconectado'] });
  const primeiro = m.ligacao.ligar({ numero: '(51) 99999-0000', gravar: m.gravar });
  assert.equal(primeiro.estado, 'ligando'); assert.equal(primeiro.etapa, 'instalando'); assert.match(primeiro.texto, /Instalando/);
  assert.deepEqual(await acabar(m.ligacao), { estado: 'pronto' });
  assert.deepEqual(m.comandos, [['--version'], ['plugins', 'list', '--json'], ['plugins', 'install', '@openclaw/whatsapp@2026.9.6']]);
  assert.ok(!m.comandos.flat().some((a) => /latest/.test(a)));
  assert.deepEqual(m.ordem.filter((x) => ['regenerar', 'reiniciar', 'estado'].includes(x)), ['regenerar', 'reiniciar', 'estado', 'estado', 'estado']);
  assert.equal(JSON.parse(await ler(raiz, 'config/pessoas.json')).ana.numero, '+5551999990000');
  assert.deepEqual(JSON.parse(await ler(raiz, 'config/pessoas.json')).ana.telegram, { id: 1000000001 });
  assert.equal(JSON.parse(await ler(raiz, 'config/pessoas.json')).bia.numero, '+5551988887777');
  assert.deepEqual(JSON.parse(await ler(raiz, 'config/cliente.json')), { perfil: 'x', modulos: { pessoas: true, whatsapp: true } });
  assert.deepEqual(m.gravados, [['config/pessoas.json', 'config/cliente.json']]);
  assert.equal(numeroDoDono(raiz), '+5551999990000');
});

test('plugin already at gateway version: no install; without config/cliente.json, file born with module only', async (t) => {
  const raiz = await fixture(t, { cliente: null }); const m = montar(raiz, { instalado: true });
  m.ligacao.ligar({ numero: '51999990000', gravar: m.gravar });
  assert.deepEqual(await acabar(m.ligacao), { estado: 'pronto' });
  assert.ok(!m.comandos.some((a) => a[1] === 'install'));
  assert.deepEqual(JSON.parse(await ler(raiz, 'config/cliente.json')), { modulos: { whatsapp: true } });
});

test('one at a time: connecting during connection returns its progress, without second npm or reading new number', async (t) => {
  const raiz = await fixture(t); let soltar; const trava = new Promise((r) => { soltar = r; });
  const m = montar(raiz, { saidas: { 'plugins install @V': async () => { await trava; return { codigo: 0 }; } } });
  m.ligacao.ligar({ numero: '51999990000', gravar: m.gravar });
  await new Promise((r) => setTimeout(r, 20));
  const outra = m.ligacao.ligar({ numero: 'lixo', gravar: m.gravar });
  assert.deepEqual(outra, { estado: 'ligando', etapa: 'instalando', texto: 'Instalando o WhatsApp no agente…' });
  assert.equal(m.comandos.filter((a) => a[1] === 'install').length, 1);
  soltar(); assert.deepEqual(await acabar(m.ligacao), { estado: 'pronto' });
  assert.equal(JSON.parse(await ler(raiz, 'config/pessoas.json')).ana.numero, '+5551999990000');
});

test('swapping number: new counts, module stays on', async (t) => {
  const raiz = await fixture(t, { pessoas: { ana: { dono: true, numero: '+5551999990000' } }, cliente: { modulos: { whatsapp: true } } }); const m = montar(raiz, { instalado: true });
  m.ligacao.ligar({ numero: '(11) 98888-7777', gravar: m.gravar }); await acabar(m.ligacao);
  assert.equal(JSON.parse(await ler(raiz, 'config/pessoas.json')).ana.numero, '+5511988887777');
});

test('number refused before anything: invalid 400, another\'s 409 (both mobile forms), no owner 409; no command', async (t) => {
  const raiz = await fixture(t); const m = montar(raiz);
  assert.throws(() => m.ligacao.ligar({ numero: 'abc' }), (e) => e.status === 400);
  assert.throws(() => m.ligacao.ligar({ numero: '(51) 98888-7777' }), (e) => e.status === 409 && /outra pessoa/.test(e.message));
  assert.throws(() => m.ligacao.ligar({ numero: '(51) 8888-7777' }), (e) => e.status === 409);
  const semDono = await fixture(t, { pessoas: { ana: {} } });
  assert.throws(() => montar(semDono).ligacao.ligar({ numero: '51999990000' }), (e) => e.status === 409 && /dono/.test(e.message));
  assert.equal(m.comandos.length, 0); assert.deepEqual(m.ordem, []);
  assert.deepEqual(m.ligacao.andamento(), { estado: 'nada' });
});

test('version nonexistent on npm: fails with fixed sentence, without npm output, no file changes', async (t) => {
  const raiz = await fixture(t); const antes = [await ler(raiz, 'config/pessoas.json'), await ler(raiz, 'config/cliente.json')];
  const m = montar(raiz, { saidas: { 'plugins install @V': { codigo: 1, stderr: 'npm error code E404\nnpm error 404 Not Found - GET https://registry.npmjs.org/@openclaw%2fwhatsapp - /home/x/segredo' } } });
  m.ligacao.ligar({ numero: '51999990000', gravar: m.gravar });
  const r = await acabar(m.ligacao);
  assert.deepEqual(r, { estado: 'falhou', erro: ERROS.versao });
  assert.ok(!JSON.stringify(r).includes('npm') && !JSON.stringify(r).includes('segredo'));
  assert.deepEqual([await ler(raiz, 'config/pessoas.json'), await ler(raiz, 'config/cliente.json')], antes);
  assert.ok(!m.ordem.includes('regenerar') && !m.ordem.includes('reiniciar')); assert.deepEqual(m.gravados, []);
});

test('npm failed otherwise, or gateway version not obtained: own fixed sentences', async (t) => {
  const raiz = await fixture(t);
  const a = montar(raiz, { saidas: { 'plugins install @V': { codigo: 1, stderr: 'ECONNRESET' } } });
  a.ligacao.ligar({ numero: '51999990000', gravar: a.gravar }); assert.deepEqual(await acabar(a.ligacao), { estado: 'falhou', erro: ERROS.instalar });
  const b = montar(raiz, { saidas: { '--version': { codigo: 0, stdout: 'sem versao aqui' } } });
  b.ligacao.ligar({ numero: '51999990000', gravar: b.gravar }); assert.deepEqual(await acabar(b.ligacao), { estado: 'falhou', erro: ERROS.desconhecida });
  const c = montar(raiz, { saidas: { '--version': { codigo: 0, stdout: 'OpenClaw latest; rm -rf /' } } });
  c.ligacao.ligar({ numero: '51999990000', gravar: c.gravar }); assert.deepEqual(await acabar(c.ligacao), { estado: 'falhou', erro: ERROS.desconhecida });
  assert.ok(!c.comandos.some((x) => x[1] === 'install'));
});

test('config refused: files byte for byte as before, config regenerated, agent not restarted', async (t) => {
  const raiz = await fixture(t); const antes = [await ler(raiz, 'config/pessoas.json'), await ler(raiz, 'config/cliente.json')];
  const m = montar(raiz, { instalado: true, regenerarFalha: 1 });
  m.ligacao.ligar({ numero: '51999990000', gravar: m.gravar });
  assert.deepEqual(await acabar(m.ligacao), { estado: 'falhou', erro: ERROS.gateway });
  assert.deepEqual([await ler(raiz, 'config/pessoas.json'), await ler(raiz, 'config/cliente.json')], antes);
  assert.deepEqual(m.ordem.filter((x) => x === 'regenerar' || x === 'reiniciar'), ['regenerar', 'regenerar']); assert.deepEqual(m.gravados, []);
  // and can retry
  m.ligacao.ligar({ numero: '51999990000', gravar: m.gravar }); assert.deepEqual(await acabar(m.ligacao), { estado: 'pronto' });
});

test('agent did not restart (subiu: false): undoes, regenerates previous config and tries restart', async (t) => {
  const raiz = await fixture(t); const antes = [await ler(raiz, 'config/pessoas.json'), await ler(raiz, 'config/cliente.json')];
  const m = montar(raiz, { instalado: true, reinicio: [{ nome: 'gateway', subiu: false }] });
  m.ligacao.ligar({ numero: '51999990000', gravar: m.gravar });
  assert.deepEqual(await acabar(m.ligacao), { estado: 'falhou', erro: ERROS.reiniciar });
  assert.deepEqual([await ler(raiz, 'config/pessoas.json'), await ler(raiz, 'config/cliente.json')], antes);
  assert.deepEqual(m.ordem.filter((x) => x === 'regenerar' || x === 'reiniciar'), ['regenerar', 'reiniciar', 'regenerar', 'reiniciar']);
});

test('agent not back in time: undoes, and what other screen wrote meanwhile stays', async (t) => {
  const raiz = await fixture(t);
  const m = montar(raiz, { instalado: true, estados: ['fora-do-ar'], prazos: { gateway: 60, consulta: 1 } });
  m.canal.estado = async () => { m.ordem.push('estado'); if (!m.tocou) { m.tocou = true; const p = JSON.parse(await ler(raiz, 'config/pessoas.json')); p.bia.numero = '+5551977776666'; await writeFile(arquivoPessoas(raiz), JSON.stringify(p, null, 2) + '\n'); } return { estado: 'fora-do-ar' }; };
  m.ligacao.ligar({ numero: '51999990000', gravar: m.gravar });
  assert.deepEqual(await acabar(m.ligacao), { estado: 'falhou', erro: ERROS.prazo });
  const p = JSON.parse(await ler(raiz, 'config/pessoas.json'));
  assert.equal('numero' in p.ana, false); assert.equal(p.bia.numero, '+5551977776666');
  assert.deepEqual(JSON.parse(await ler(raiz, 'config/cliente.json')), CLIENTE);
});

test('unreadable cliente.json: does not overwrite, fails and undoes number', async (t) => {
  const raiz = await fixture(t, { cliente: '{ quebrado' }); const antes = await ler(raiz, 'config/pessoas.json');
  const m = montar(raiz, { instalado: true });
  m.ligacao.ligar({ numero: '51999990000', gravar: m.gravar });
  const r = await acabar(m.ligacao);
  assert.equal(r.estado, 'falhou'); assert.equal(await ler(raiz, 'config/cliente.json'), '{ quebrado'); assert.equal(await ler(raiz, 'config/pessoas.json'), antes);
});

test('progress: after ready or failed, result stays a while then vanishes', async (t) => {
  const raiz = await fixture(t); let relogio = 0;
  const m = montar(raiz, { instalado: true });
  const l = criarLigacaoWhatsapp({ raiz, canal: m.canal, regenerar: async () => {}, reiniciar: async () => [], comando: async () => ({ codigo: 0, stdout: '', stderr: '' }), agora: () => relogio, prazos: { guardar: 1000, gateway: 10, consulta: 1 }, pausa: async () => {} });
  assert.deepEqual(l.andamento(), { estado: 'nada' });
  l.ligar({ numero: '51999990000' });
  for (let n = 0; n < 200 && l.andamento().estado === 'ligando'; n++) await new Promise((r) => setTimeout(r, 2));
  assert.equal(l.andamento().estado === 'ligando', false);
  relogio = 1001; assert.deepEqual(l.andamento(), { estado: 'nada' });
});

test('disconnect: logout, module off, regenerates and restarts; number kept; commits cliente.json only', async (t) => {
  const raiz = await fixture(t, { pessoas: { ana: { dono: true, numero: '+5551999990000' } }, cliente: { modulos: { whatsapp: true, pessoas: true } } });
  const m = montar(raiz);
  const r = await m.ligacao.desligar({ pessoa: 'ana', gravar: m.gravar });
  assert.equal(r.estado, 'desligado'); assert.equal(r.titulo, 'WhatsApp desligado'); assert.equal(r.commit, 'ok');
  assert.deepEqual(m.ordem, ['logout', 'regenerar', 'reiniciar']);
  assert.deepEqual(JSON.parse(await ler(raiz, 'config/cliente.json')), { modulos: { whatsapp: false, pessoas: true } });
  assert.equal(JSON.parse(await ler(raiz, 'config/pessoas.json')).ana.numero, '+5551999990000');
  assert.deepEqual(m.gravados, [['config/cliente.json']]);
  // again: already off, nothing to do
  const m2 = montar(raiz); const de_novo = await m2.ligacao.desligar({ pessoa: 'ana', gravar: m2.gravar });
  assert.equal(de_novo.estado, 'desligado'); assert.deepEqual(m2.ordem, []);
});

test('disconnect with agent offline, erroring or still connected: returns state and does NOT turn off', async (t) => {
  for (const estado of ['fora-do-ar', 'erro', 'conectado', 'reconectando']) {
    const raiz = await fixture(t, { pessoas: { ana: { dono: true, numero: '+5551999990000' } }, cliente: { modulos: { whatsapp: true } } }); const antes = await ler(raiz, 'config/cliente.json');
    const m = montar(raiz, { desconectar: async () => ({ estado, titulo: 't', texto: 'x' }) });
    const r = await m.ligacao.desligar({ pessoa: 'ana', gravar: m.gravar });
    assert.equal(r.estado, estado); assert.equal(await ler(raiz, 'config/cliente.json'), antes); assert.deepEqual(m.ordem, []);
  }
});

test('disconnect with pluginless channel ("indisponivel"): nothing to log out, turns off; refused config returns module on', async (t) => {
  const raiz = await fixture(t, { pessoas: { ana: { dono: true, numero: '+5551999990000' } }, cliente: { modulos: { whatsapp: true } } }); const antes = await ler(raiz, 'config/cliente.json');
  const m = montar(raiz, { desconectar: async () => ({ estado: 'indisponivel' }), regenerarFalha: 1 });
  await assert.rejects(m.ligacao.desligar({ pessoa: 'ana', gravar: m.gravar }), (e) => e.status === 500);
  assert.equal(await ler(raiz, 'config/cliente.json'), antes); assert.deepEqual(m.ordem, ['regenerar', 'regenerar']);
});

// ---- One number per agent: same on and off, with invented-id agent ----
const AG = 'zq-teste';
const fichaZap = (extra = {}) => ({ nome: 'Zq Teste', personagem: 'ideias', faz: '', instrucoes: '', contas: [], ...extra });
async function comAgentes(t, agentes, pessoas = { ana: { dono: true, telegram: { id: 1000000001 } } }) {
  const raiz = await fixture(t, { pessoas });
  await writeFile(join(raiz, 'config', 'agentes.json'), JSON.stringify({ agentes }, null, 2) + '\n');
  return raiz;
}

test('agent: connect writes owner number and key on record (not Revy module), waits its account, commits people and agents', async (t) => {
  const raiz = await comAgentes(t, { [AG]: fichaZap() });
  const contas = [];
  const m = montar(raiz, { estados: ['indisponivel', 'desconectado'] });
  const estadoOriginal = m.canal.estado; m.canal.estado = async (o) => { contas.push(o?.conta); return estadoOriginal(); };
  assert.equal(m.ligacao.ligar({ numero: '(51) 99999-0000', gravar: m.gravar, agente: AG }).estado, 'ligando');
  assert.equal(m.ligacao.andamento().estado, 'nada');
  assert.equal(m.ligacao.andamento(AG).estado, 'ligando');
  assert.deepEqual(await (async () => { for (let n = 0; n < 500; n++) { const a = m.ligacao.andamento(AG); if (a.estado !== 'ligando') return a; await new Promise((r) => setTimeout(r, 2)); } })(), { estado: 'pronto' });
  assert.equal(JSON.parse(await ler(raiz, 'config/pessoas.json')).ana.numero, '+5551999990000');
  assert.equal(JSON.parse(await ler(raiz, 'config/agentes.json')).agentes[AG].whatsapp, true);
  assert.deepEqual(JSON.parse(await ler(raiz, 'config/cliente.json')), CLIENTE);
  assert.deepEqual(m.gravados, [['config/pessoas.json', 'config/agentes.json']]);
  // waits until agent account appears (indisponivel does not serve)
  assert.deepEqual(contas, [`agente-${AG}`, `agente-${AG}`]);
});

test('agent: refused config undoes record and number byte for byte', async (t) => {
  const raiz = await comAgentes(t, { [AG]: fichaZap() });
  const antes = { a: await ler(raiz, 'config/agentes.json'), p: await ler(raiz, 'config/pessoas.json') };
  const m = montar(raiz, { regenerarFalha: 1 });
  m.ligacao.ligar({ numero: '(51) 99999-0000', gravar: m.gravar, agente: AG });
  let a; for (let n = 0; n < 500; n++) { a = m.ligacao.andamento(AG); if (a.estado !== 'ligando') break; await new Promise((r) => setTimeout(r, 2)); }
  assert.equal(a.estado, 'falhou'); assert.equal(a.erro, ERROS.gateway);
  assert.equal(await ler(raiz, 'config/agentes.json'), antes.a); assert.equal(await ler(raiz, 'config/pessoas.json'), antes.p);
});

test('agent: one at a time on server; other agent during connection gets 409 without reading number', async (t) => {
  const raiz = await comAgentes(t, { [AG]: fichaZap(), 'zq-outro': fichaZap({ nome: 'Zq Outro' }) });
  let soltar; const m = montar(raiz, { saidas: { '--version': () => new Promise((r) => { soltar = () => r({ codigo: 0, stdout: 'OpenClaw 2026.9.6' }); }) } });
  m.ligacao.ligar({ numero: '(51) 99999-0000', gravar: m.gravar, agente: AG });
  assert.throws(() => m.ligacao.ligar({ numero: 'lixo', gravar: m.gravar, agente: 'zq-outro' }), (e) => e.status === 409 && /Outro WhatsApp/.test(e.message));
  assert.throws(() => m.ligacao.ligar({ numero: 'lixo', gravar: m.gravar }), (e) => e.status === 409);
  assert.equal(m.ligacao.ligar({ numero: 'lixo', gravar: m.gravar, agente: AG }).estado, 'ligando');
  soltar(); for (let n = 0; n < 500 && m.ligacao.andamento(AG).estado === 'ligando'; n++) await new Promise((r) => setTimeout(r, 2));
});

test('agent: pipeline, prospecting or nonexistent id gives 404 before any command', async (t) => {
  const raiz = await comAgentes(t, { dev: fichaZap({ esteira: {} }), pro: fichaZap({ prospeccao: {} }) });
  const m = montar(raiz);
  for (const agente of ['dev', 'pro', 'sumido', '../x']) {
    assert.throws(() => m.ligacao.ligar({ numero: '(51) 99999-0000', gravar: m.gravar, agente }), (e) => e.status === 404, agente);
    await assert.rejects(m.ligacao.desligar({ pessoa: 'ana', gravar: m.gravar, agente }), (e) => e.status === 404, agente);
  }
  assert.deepEqual(m.ordem, []);
});

test('agent: disconnect logs out its account, removes key from record and commits only agentes.json; Revy unchanged', async (t) => {
  const raiz = await fixture(t, { pessoas: { ana: { dono: true, numero: '+5551999990000' } }, cliente: { modulos: { whatsapp: true } } });
  await writeFile(join(raiz, 'config', 'agentes.json'), JSON.stringify({ agentes: { [AG]: fichaZap({ whatsapp: true }) } }));
  const pedidos = [];
  const m = montar(raiz, { desconectar: async (o) => { pedidos.push(o); m.ordem.push('logout'); return { estado: 'desconectado' }; } });
  const r = await m.ligacao.desligar({ pessoa: 'ana', gravar: m.gravar, agente: AG });
  assert.equal(r.estado, 'desligado');
  assert.deepEqual(pedidos, [{ pessoa: 'ana', conta: `agente-${AG}` }]);
  assert.deepEqual(m.ordem, ['logout', 'regenerar', 'reiniciar']);
  assert.equal(JSON.parse(await ler(raiz, 'config/agentes.json')).agentes[AG].whatsapp, undefined);
  assert.deepEqual(JSON.parse(await ler(raiz, 'config/cliente.json')), { modulos: { whatsapp: true } });
  assert.deepEqual(m.gravados, [['config/agentes.json']]);
});
