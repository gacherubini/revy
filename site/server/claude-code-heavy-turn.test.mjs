// The heavy turn in a card's Dev and QA sessions: the hook runs as Claude Code runs it, a real process with the command of the settings it received.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { criarClaudeCode } from './claude-code.mjs';
import { criarVezPesada } from '../../ops/pipeline/heavy-turn.mjs';
import { GB } from '../../ops/pipeline/resources.mjs';
import { arquivoPessoas } from '../../ops/common/paths.mjs';
import { pastaDaVez } from '../../ops/claude-code/heavy-folder.mjs';
import { rodar as rodarReal } from '../../ops/claude-code/execution.mjs';

const FALSO = fileURLToPath(new URL('../../ops/claude-code/fixtures/fake-claude.mjs', import.meta.url));
const FIM = JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'feito', session_id: 's' });
const dormir = (ms) => new Promise((ok) => setTimeout(ok, ms));
async function ate(cond, oque, ms = 8000) { const fim = Date.now() + ms; while (!cond()) { if (Date.now() > fim) assert.fail(`não aconteceu: ${oque}`); await dormir(15); } }

const DA_VEZ = /heavy-hook\.mjs/;
const comandoDe = (settings, evento) => settings.hooks?.[evento]?.find((h) => DA_VEZ.test(h.hooks[0].command))?.hooks[0].command ?? null;

// `comVez: false`: the installation as it was before. The folder has a space and an accent, as a home on Windows or Mac may have.
function montar(t, { comVez = true, limite = 1, rodar = null } = {}) {
  const raiz = join(mkdtempSync(join(tmpdir(), 'vez-srv-')), 'minha área'), filhos = [], etapas = [], mudancas = [];
  mkdirSync(join(raiz, 'config'), { recursive: true });
  writeFileSync(arquivoPessoas(raiz), JSON.stringify({ ana: { dono: true } }));
  writeFileSync(join(raiz, 'config', 'agentes.json'), JSON.stringify({ agentes: { dev: { nome: 'Dev', personagem: 'ideias', faz: 'Código.', instrucoes: '', modelo: 'claude-code', contas: [] } } }));
  writeFileSync(join(raiz, 'config', 'cliente.json'), JSON.stringify({ repos: { donos: ['loja'], soLeitura: [] }, esteira: { donosMain: ['loja'] } }));
  const vez = criarVezPesada({ limite: () => limite, medir: async () => ({ livre: 90 * GB, cpu: 0 }), aoMudar: (n, s) => mudancas.push([n, s]) });
  t.after(async () => { for (const e of etapas) e.parar.abort(); await Promise.allSettled(etapas.map((e) => e.fim)); for (const f of filhos) f.kill('SIGKILL'); rmSync(dirname(raiz), { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });
  const ciclo = { estadoDe: () => null, preparar: async () => ({ cwd: raiz, branch: 'x', ub: false, primeira: true, escrita: true }), iniciou() {}, parou() {}, consumirParado: () => false, fechar: async () => ({ mudou: false }), limparParadas: async () => [], navegador: () => 'nenhum' };
  const chegadas = new Map();
  // The stage process: open until `fechar`, or until Stop.
  const aberto = (o) => new Promise((ok, falha) => {
    o.sinal.addEventListener('abort', () => falha(Object.assign(new Error('cancelado'), { cancelado: true })), { once: true });
    o.aoControle?.({ enviar: () => true, interromper: () => true });
    chegadas.get(o.sessao)?.({ o, fechar: () => ok({ texto: 'feito', erro: null, sessao: o.sessao }), quebrar: () => falha(new Error('caiu')) });
  });
  const cc = criarClaudeCode({ raiz, estadoPassos: () => raiz, login: async () => ({ estado: 'logado', dica: '' }), ciclo, segredos: () => [], clonar: async () => {}, reposDir: join(raiz, 'repos'), binario: process.execPath, binArgs: [FALSO], env: {},
    rodar: (o) => (rodar ? rodar(o, chegadas) : aberto(o)), ...(comVez && { vez }) });
  // Opens a stage and hands back its process as the fake `claude` got it.
  async function abrir(numero, etapa = 'dev', card = {}) {
    const sessao = randomUUID(), parar = new AbortController(), e = { numero, sessao, parar, controle: null, pasta: pastaDaVez(raiz, sessao) };
    const chegou = new Promise((ok) => chegadas.set(sessao, ok));
    e.fim = cc.rodarEtapa({ card: { numero, conversa: randomUUID(), pessoa: 'ana', agente: 'dev', repo: 'loja/app', conta: 'pessoal', titulo: 'X', ...card }, etapa, texto: 'x', sessao, primeira: true, extraDirs: [], sinal: parar.signal, aoControle: (c) => { e.controle = c; } });
    e.fim.catch(() => {});
    etapas.push(e);
    return Object.assign(e, await Promise.race([chegou, e.fim.then(() => { throw new Error('a etapa acabou antes'); })]));
  }
  // One hook call by the command of the settings, through the shell. `espera`: a shorter wait than the real 14 min.
  function gancho(e, evento, id, entrada, { ferramenta = 'Bash', espera = null, ajudante = null } = {}) {
    let cmd = comandoDe(e.o.settings, evento);
    if (espera) cmd = cmd.replace(' || exit 2', ` --espera ${espera} || exit 2`);
    const filho = spawn(cmd, { shell: true, stdio: ['pipe', 'ignore', 'pipe'] }), g = { filho, saiu: false };
    let erro = '';
    filho.stderr.on('data', (d) => { erro += d; });
    filho.stdin.on('error', () => {});
    filho.stdin.end(JSON.stringify({ hook_event_name: evento, session_id: e.sessao, tool_name: ferramenta, tool_use_id: id, tool_input: entrada, ...(ajudante && { agent_id: ajudante }) }));
    g.fim = new Promise((ok) => filho.on('close', (status) => { g.saiu = true; ok({ status, motivo: erro.trim() }); }));
    filhos.push(filho);
    return g;
  }
  const antes = (e, id, command = 'npm test', extra) => gancho(e, 'PreToolUse', id, { command }, extra), depois = (e, id, command = 'npm test') => gancho(e, 'PostToolUse', id, { command });
  const navegar = (e, id) => gancho(e, 'PreToolUse', id, {}, { ferramenta: 'mcp__navegador__browser_navigate' });
  return { raiz, cc, vez, mudancas, abrir, antes, depois, navegar };
}
const passou = async (g) => assert.deepEqual(await Promise.race([g.fim, new Promise((ok) => setTimeout(ok, 8000, 'o gancho ainda espera').unref())]), { status: 0, motivo: '' });

test('only Dev and QA of a card join the queue, and an installation without it stays as it was', async (t) => {
  const { cc, raiz, abrir } = montar(t);
  for (const etapa of ['dev', 'qa']) {
    const e = await abrir(1, etapa);
    for (const ev of ['PreToolUse', 'PostToolUse', 'PostToolUseFailure']) assert.ok(comandoDe(e.o.settings, ev)?.includes(e.pasta), `${etapa} ${ev}`);
    assert.equal(e.o.env.BASH_DEFAULT_TIMEOUT_MS, '600000', 'o teste demorado não vai para o segundo plano aos 2 min');
    assert.equal(existsSync(e.pasta), true);
    e.fechar(); await e.fim;
    assert.equal(existsSync(e.pasta), false, 'a pasta sai com a etapa');
  }
  for (const [etapa, card] of [['grill', {}], ['produto', {}], ['design', {}], ['review', {}], ['seguranca', {}], ['resposta', {}], ['dev', { exigePlano: true }]]) {
    const e = await abrir(2, etapa, card);
    assert.doesNotMatch(JSON.stringify(e.o.settings), /heavy-hook|vez-pesada/, etapa);
    assert.equal(e.o.env?.BASH_DEFAULT_TIMEOUT_MS, undefined); assert.equal(e.o.esperando, undefined);
    e.fechar(); await e.fim;
  }
  assert.equal(readdirSync(join(raiz, 'estado', 'vez-pesada')).length, 0);
  const antiga = montar(t, { comVez: false }), e = await antiga.abrir(1);
  assert.doesNotMatch(JSON.stringify(e.o.settings), /heavy-hook|vez-pesada/);
  assert.equal(e.o.env?.BASH_DEFAULT_TIMEOUT_MS, undefined); assert.equal(e.o.esperando, undefined);
  assert.equal(typeof cc.enviar, 'function');
});

test('ordinary chat never joins the queue, the Developer tasks chat with the free terminal included', async (t) => {
  const vistos = [];
  const { cc, raiz } = montar(t, { rodar: async (o) => { vistos.push(o); return { texto: 'oi', erro: null, sessao: o.sessao }; } });
  writeFileSync(join(raiz, 'config', 'cliente.json'), JSON.stringify({ terminal: true, modulos: { desenvolvedor: true } }));
  writeFileSync(join(raiz, 'config', 'agentes.json'), JSON.stringify({ agentes: { dev: { nome: 'Dev', tipo: 'desenvolvedor', personagem: 'ideias', faz: 'Código.', instrucoes: '', modelo: 'claude-code', contas: [], esteira: { chat: true } } } }));
  await cc.enviar({ texto: 'roda os testes', conversa: randomUUID(), pessoa: 'ana' });
  await cc.enviar({ texto: 'roda os testes', conversa: randomUUID(), pessoa: 'ana', agente: 'dev', tarefas: { nota: async () => '', abrir: () => ({ servidores: {}, fechar() {} }) } });
  assert.equal(vistos.length, 2);
  assert.equal(vistos[1].livre, true, 'é o chat com o terminal livre');
  for (const o of vistos) { assert.doesNotMatch(JSON.stringify(o.settings), /heavy-hook|vez-pesada/); assert.equal(o.env?.BASH_DEFAULT_TIMEOUT_MS, undefined); assert.equal(o.esperando, undefined); }
});

test('two sessions, 1 turn: the second test waits and runs when the first ends; it is of a helper of the Dev', async (t) => {
  const { vez, abrir, antes, depois } = montar(t);
  const um = await abrir(1), dois = await abrir(2);
  await passou(antes(um, 'a'));
  assert.deepEqual(vez.situacao(1), { com: true });
  const g = antes(dois, 'b', 'npx vitest run', { ajudante: 'ag-1' });
  await ate(() => vez.situacao(2)?.espera === 'vez', 'o card 2 na fila');
  assert.equal(dois.o.esperando(), true); assert.equal(um.o.esperando(), false);
  await dormir(300);
  assert.equal(g.saiu, false, 'o comando não roda sem a vez');
  await passou(antes(dois, 'leve', 'git status'));
  await passou(depois(um, 'a'));
  await passou(g);
  assert.equal(dois.o.esperando(), false);
  await passou(depois(dois, 'b'));
  await ate(() => vez.situacao(2) === null, 'a vez voltar');
});

test('waiting longer than the hook: it refuses, asks for the same command, and the place is kept', async (t) => {
  const { vez, abrir, antes, depois } = montar(t);
  const um = await abrir(1), dois = await abrir(2), tres = await abrir(3);
  await passou(antes(um, 'a'));
  const r = await antes(dois, 'b', 'npm test', { espera: 400 }).fim;
  assert.equal(r.status, 2); assert.match(r.motivo, /mesmo comando/);
  const g3 = antes(tres, 'c');
  await ate(() => vez.situacao(3)?.espera, 'o card 3 na fila');
  assert.equal(vez.situacao(2).espera, 'vez');
  const deNovo = antes(dois, 'b2');
  await dormir(400);
  await passou(depois(um, 'a'));
  await passou(deNovo);
  assert.equal(g3.saiu, false, 'quem chegou depois continua atrás');
});

test('browser opened and never closed: the turn comes back at every end of the stage', async (t) => {
  const { vez, abrir, navegar, antes, depois } = montar(t);
  for (const fim of ['fechar', 'quebrar', 'parar']) {
    const um = await abrir(1), dois = await abrir(2);
    await passou(navegar(um, 'n'));
    await passou(antes(um, 'a')); await passou(depois(um, 'a'));
    await dormir(400);
    assert.deepEqual(vez.situacao(1), { com: true }, 'o navegador aberto segura a vez, mesmo sem teste');
    const g = antes(dois, 'b');
    await ate(() => vez.situacao(2)?.espera, 'o card 2 na fila');
    if (fim === 'parar') um.parar.abort(); else um[fim]();
    await um.fim.catch(() => {});
    assert.equal(vez.situacao(1), null, fim);
    await passou(g);
    dois.fechar(); await dois.fim;
  }
});

test('Stop while waiting: leaves the queue at once, before the process ends, and a live hook does not put it back', async (t) => {
  const { vez, mudancas, abrir, antes, depois } = montar(t);
  const um = await abrir(1), dois = await abrir(2), tres = await abrir(3);
  await passou(antes(um, 'a'));
  const g2 = antes(dois, 'b');
  await ate(() => vez.situacao(2)?.espera, 'o card 2 na fila');
  const g3 = antes(tres, 'c');
  await ate(() => vez.situacao(3)?.espera, 'o card 3 na fila');
  dois.parar.abort();
  assert.equal(vez.situacao(2), null, 'sai da fila no próprio Parar');
  vez.largar(2);
  const aqui = mudancas.length;
  assert.equal((await g2.fim).status, 2, 'o gancho que ficou vivo recusa');
  await dormir(600);
  assert.equal(vez.situacao(2), null);
  assert.equal(mudancas.slice(aqui).some(([n]) => n === 2), false);
  await passou(depois(um, 'a'));
  await passou(g3);
});

test('the owner cuts the step in progress: the turn of the cut test goes back', async (t) => {
  const { vez, abrir, antes } = montar(t);
  const um = await abrir(1), dois = await abrir(2);
  await passou(antes(um, 'a'));
  const g = antes(dois, 'b');
  await ate(() => vez.situacao(2)?.espera, 'o card 2 na fila');
  assert.equal(um.controle.interromper(), true, 'a resposta do comando não muda');
  await passou(g);
});

test('QA: the server already holds the turn, and the session tests run without waiting for it', async (t) => {
  const { vez, abrir, antes, depois } = montar(t);
  const soltar = await vez.pedir(1);
  const qa = await abrir(1, 'qa');
  await passou(antes(qa, 'a')); await passou(depois(qa, 'a'));
  qa.fechar(); await qa.fim;
  assert.deepEqual(vez.situacao(1), { com: true }, 'só o servidor devolve a dele');
  soltar();
  assert.equal(vez.situacao(1), null);
});

test('waiting in the queue longer than the silence limit does not end the stage; silence without waiting still does', async (t) => {
  const processo = (o, chegadas) => { chegadas.get(o.sessao)?.({ o }); return rodarReal({ ...o, silencioMax: 700, temSystemdRun: false, env: { ...o.env, FALSO_CLAUDE: JSON.stringify({ roteiro: [{ esperarStdin: 'user' }, { dormir: 2600 }, { escrever: FIM }] }) } }); };
  const { vez, abrir, antes } = montar(t, { rodar: processo });
  const soltar = await vez.pedir(9);
  const e = await abrir(1), g = antes(e, 'a');
  await ate(() => vez.situacao(1)?.espera, 'o card 1 na fila');
  await dormir(2100);
  soltar();
  await passou(g);
  assert.equal((await e.fim).erro, null);
  const mudo = await abrir(2);
  await assert.rejects(mudo.fim, /sem responder/);
});

test('one session cannot be handed the folder of another, and the file tools do not reach any of them', async (t) => {
  const { raiz, abrir } = montar(t);
  const um = await abrir(1), dois = await abrir(2);
  assert.notEqual(um.pasta, dois.pasta);
  assert.equal(JSON.stringify(um.o.settings).includes(dois.sessao), false);
  const base = join(raiz, 'estado', 'vez-pesada').replace(/\\/g, '/');
  for (const f of ['Read', 'Edit']) assert.ok(um.o.settings.permissions.deny.some((r) => r.startsWith(`${f}(/`) && r.includes(base.replace(/^[A-Za-z]:/, '')) && r.endsWith('/**)')), f);
  assert.equal(JSON.stringify(um.o.settings.permissions.allow).includes('vez-pesada'), false);
});

test('each stage process gets its own temporary folder, gone at every end; the session that comes back finds the same path', async (t) => {
  const { abrir } = montar(t);
  for (const [i, etapa] of ['dev', 'qa', 'review'].entries()) {
    const e = await abrir(70 + i, etapa), pasta = e.o.env.CLAUDE_CODE_TMPDIR;
    assert.equal(process.platform === 'win32' ? e.o.env.TEMP : e.o.env.TMPDIR, pasta);
    writeFileSync(join(pasta, 'x'), '1');
    if (i === 0) e.fechar(); else if (i === 1) e.quebrar(); else e.parar.abort();
    await e.fim.catch(() => {});
    assert.equal(existsSync(pasta), false, etapa);
  }
  const vistas = [], sessao = randomUUID();
  const { cc: outro } = montar(t, { rodar: async (o) => { vistas.push(o.env.CLAUDE_CODE_TMPDIR); assert.equal(existsSync(vistas.at(-1)), true); return { texto: 'feito', erro: null, sessao: o.sessao }; } });
  for (const primeira of [true, false]) await outro.rodarEtapa({ card: { numero: 80, conversa: randomUUID(), pessoa: 'ana', agente: 'dev', repo: 'loja/app', conta: 'pessoal', titulo: 'X' }, etapa: 'dev', texto: 'x', sessao, primeira, extraDirs: [] });
  assert.equal(vistas[0], vistas[1]); assert.equal(existsSync(vistas[0]), false);
});
