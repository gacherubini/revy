import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { criarVezPesada } from '../pipeline/heavy-turn.mjs';
import { GB } from '../pipeline/resources.mjs';
import { ESPERA_DO_GANCHO_MS, TEMPO_DO_GANCHO_S, atenderVez, pastaDaVez } from './heavy-folder.mjs';

const HOOK = fileURLToPath(new URL('./heavy-hook.mjs', import.meta.url));
const dormir = (ms) => new Promise((ok) => setTimeout(ok, ms));
async function ate(cond, oque, ms = 8000) { const fim = Date.now() + ms; while (!cond()) { if (Date.now() > fim) assert.fail(`não aconteceu: ${oque}`); await dormir(15); } }

function montar(t, { limite = 1, ...opcoes } = {}) {
  const base = mkdtempSync(join(tmpdir(), 'vez-')), portas = [], ganchos = [];
  const vez = criarVezPesada({ limite: () => limite, medir: async () => ({ livre: 90 * GB, cpu: 0 }) });
  t.after(() => { for (const p of portas) p.fechar(); for (const g of ganchos) g.filho.kill('SIGKILL'); rmSync(base, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }); });
  // One stage process per card: its folder and the server side of it.
  const porta = (numero) => { const p = atenderVez({ vez, numero, pasta: join(base, String(numero)), passoMs: 20, ...opcoes }); portas.push(p); return p; };
  // The hook as Claude Code runs it: a process, with the call on stdin. `fim`: { negou, motivo } when it exits.
  const chamar = (numero, entrada, extra = []) => {
    const filho = spawn(process.execPath, [HOOK, '--pasta', join(base, String(numero)), ...extra], { stdio: ['pipe', 'ignore', 'pipe'] });
    const g = { filho, saiu: false };
    let erro = '';
    filho.stderr.on('data', (d) => { erro += d; });
    filho.stdin.on('error', () => {});
    filho.stdin.end(typeof entrada === 'string' ? entrada : JSON.stringify(entrada));
    g.fim = new Promise((ok) => filho.on('close', (status) => { g.saiu = true; ok({ negou: status === 2, status, motivo: erro.trim() }); }));
    ganchos.push(g);
    return g;
  };
  return { base, vez, porta, chamar };
}
const evento = (hook_event_name) => (id, command = 'npm test', extra = {}) => ({ hook_event_name, session_id: 's', tool_name: 'Bash', tool_use_id: id, tool_input: { command }, ...extra });
const antes = evento('PreToolUse'), depois = evento('PostToolUse'), falhou = evento('PostToolUseFailure');
const navegar = (id, acao = 'navigate', ev = 'PreToolUse') => ({ hook_event_name: ev, tool_name: `mcp__navegador__browser_${acao}`, tool_use_id: id, tool_input: {} });
const passou = async (g) => assert.deepEqual(await g.fim, { negou: false, status: 0, motivo: '' });

test('two sessions, one turn: the second test waits and goes when the first ends, passing or failing', async (t) => {
  const { vez, porta, chamar } = montar(t);
  porta(1); porta(2);
  await passou(chamar(1, antes('a')));
  const dois = chamar(2, antes('b'));
  await ate(() => vez.situacao(2)?.espera === 'vez', 'o card 2 na fila');
  await dormir(200);
  assert.equal(dois.saiu, false);
  await passou(chamar(1, depois('a')));
  await passou(dois);
  assert.deepEqual(vez.situacao(2), { com: true });
  const um = chamar(1, antes('c'));
  await ate(() => vez.situacao(1)?.espera, 'o card 1 na fila');
  await passou(chamar(2, falhou('b')));
  await passou(um);
});

test('what does not weigh passes without a queue, even with the dashboard down', async (t) => {
  const { vez, chamar } = montar(t);
  await passou(chamar(1, antes('a', 'git status')));
  await passou(chamar(1, { ...antes('b'), tool_name: 'Read', tool_input: { file_path: 'a.test.mjs' } }));
  await passou(chamar(1, navegar('c', 'close')));
  assert.equal(vez.situacao(1), null);
});

test('test in the background is refused with the reason, and takes no place', async (t) => {
  const { vez, porta, chamar } = montar(t);
  porta(1);
  for (const e of [antes('a', 'npm test', { tool_input: { command: 'npm test', run_in_background: true } }), antes('b', 'npm test > a.log &')]) {
    const r = await chamar(1, e).fim;
    assert.equal(r.negou, true);
    assert.match(r.motivo, /primeiro plano/);
  }
  assert.equal(vez.situacao(1), null);
});

test('answers before its own timeout: refuses, asks for the same command, and the place is kept', async (t) => {
  assert.ok(ESPERA_DO_GANCHO_MS + 30_000 <= TEMPO_DO_GANCHO_S * 1000, 'sobra tempo para recusar');
  const { vez, porta, chamar } = montar(t);
  for (const n of [1, 2, 3]) porta(n);
  await passou(chamar(1, antes('a')));
  const dois = await chamar(2, antes('b'), ['--espera', '400']).fim;
  assert.equal(dois.negou, true);
  assert.match(dois.motivo, /mesmo comando/);
  const tres = chamar(3, antes('c'));
  await ate(() => vez.situacao(3)?.espera, 'o card 3 na fila');
  assert.equal(vez.situacao(2).espera, 'vez', 'o card 2 segue na fila');
  const deNovo = chamar(2, antes('b2'));
  await dormir(300);
  await passou(chamar(1, depois('a')));
  await passou(deNovo);
  assert.equal(tres.saiu, false, 'quem chegou depois continua atrás');
});

test('who does not come back for the kept place loses it, in the queue or with the turn already there', async (t) => {
  const { vez, porta, chamar } = montar(t, { carenciaMs: 1000 });
  for (const n of [1, 2, 3]) porta(n);
  await passou(chamar(1, antes('a')));
  assert.equal((await chamar(2, antes('b'), ['--espera', '200']).fim).negou, true);
  await ate(() => vez.situacao(2) === null, 'o card 2 fora da fila');
  assert.equal((await chamar(3, antes('c'), ['--espera', '200']).fim).negou, true);
  await passou(chamar(1, depois('a')));
  await ate(() => vez.situacao(3)?.com, 'a vez chegar com ninguém esperando');
  await ate(() => vez.situacao(3) === null, 'a vez voltar sozinha');
  await passou(chamar(2, antes('d')));
});

test('same card: tests one at a time, helpers included; who has the turn does not wait for it', async (t) => {
  const { vez, porta, chamar } = montar(t);
  porta(1);
  const doServidor = await vez.pedir(1); // the QA stage: the server already holds the turn
  await passou(chamar(1, antes('a')));
  const doAjudante = chamar(1, antes('b', 'npx vitest run', { agent_id: 'ag-1' }));
  await dormir(300);
  assert.equal(doAjudante.saiu, false);
  await passou(chamar(1, depois('a')));
  await passou(doAjudante);
  await passou(chamar(1, depois('b')));
  await dormir(100);
  assert.deepEqual(vez.situacao(1), { com: true }, 'a vez da etapa não sai com o teste');
  doServidor();
  assert.equal(vez.situacao(1), null);
});

test('browser holds the turn from the first action until it closes, and tests run meanwhile', async (t) => {
  const { vez, porta, chamar } = montar(t);
  porta(1); porta(2);
  await passou(chamar(1, navegar('n1')));
  await passou(chamar(1, navegar('n1', 'navigate', 'PostToolUse')));
  const dois = chamar(2, antes('x'));
  await passou(chamar(1, antes('a')));
  await passou(chamar(1, navegar('n2', 'click')));
  await passou(chamar(1, depois('a')));
  await ate(() => vez.situacao(2)?.espera, 'o card 2 na fila');
  assert.equal(dois.saiu, false);
  await passou(chamar(1, navegar('n3', 'close')));
  await passou(chamar(1, navegar('n3', 'close', 'PostToolUse')));
  await passou(dois);
});

test('browser left open: the end of the stage process returns the turn', async (t) => {
  const { base, vez, porta, chamar } = montar(t);
  const um = porta(1); porta(2);
  await passou(chamar(1, navegar('n1')));
  const dois = chamar(2, antes('x'));
  await ate(() => vez.situacao(2)?.espera, 'o card 2 na fila');
  um.fechar(); um.fechar();
  await passou(dois);
  assert.equal(existsSync(join(base, '1')), false);
});

test('end of the stage with the hook still waiting: leaves the queue and the hook refuses', async (t) => {
  const { vez, porta, chamar } = montar(t);
  porta(1); const p2 = porta(2);
  await passou(chamar(1, antes('a')));
  const dois = chamar(2, antes('b'));
  await ate(() => vez.situacao(2)?.espera, 'o card 2 na fila');
  p2.fechar();
  assert.equal(vez.situacao(2), null);
  assert.equal((await dois.fim).negou, true);
});

test('interrupted command runs no hook after it: the notice, or its own time limit, frees the turn', async (t) => {
  const { vez, porta, chamar } = montar(t, { sobraMs: 0 });
  const p = porta(1);
  await passou(chamar(1, antes('a')));
  p.interrompeu();
  assert.equal(vez.situacao(1), null);
  await passou(chamar(1, antes('b', 'npm test', { tool_input: { command: 'npm test', timeout: 1500 } })));
  assert.deepEqual(vez.situacao(1), { com: true });
  await ate(() => vez.situacao(1) === null, 'o prazo do comando');
});

test('interrupted while waiting: the card leaves the queue at once, and a hook that survived asks again', async (t) => {
  const { vez, porta, chamar } = montar(t);
  porta(1); const p = porta(2);
  await passou(chamar(1, antes('a')));
  const morto = chamar(2, antes('b'));
  await ate(() => vez.situacao(2)?.espera, 'o card 2 na fila');
  morto.filho.kill('SIGKILL');
  p.interrompeu();
  assert.equal(vez.situacao(2), null);
  const vivo = chamar(2, antes('c'));
  await ate(() => vez.situacao(2)?.espera, 'o card 2 na fila de novo');
  p.interrompeu();
  await ate(() => vez.situacao(2)?.espera, 'o gancho vivo pedir outra vez');
  await passou(chamar(1, depois('a')));
  await passou(vivo);
});

test('command that Claude Code moved to the background keeps the turn, and does not block the card', async (t) => {
  const { vez, porta, chamar } = montar(t, { soltoMs: 1500 });
  porta(1);
  await passou(chamar(1, antes('a')));
  await passou(chamar(1, depois('a', 'npm test', { tool_response: { stdout: '', backgroundTaskId: 'b1', timedOutAfterMs: 120000 } })));
  await dormir(100);
  assert.deepEqual(vez.situacao(1), { com: true });
  await passou(chamar(1, antes('b')));
  await passou(chamar(1, depois('b')));
  assert.deepEqual(vez.situacao(1), { com: true });
  await ate(() => vez.situacao(1) === null, 'o teto do comando em segundo plano');
});

test('a hook killed while waiting does not hold the queue', async (t) => {
  const { vez, porta, chamar } = montar(t, { carenciaMs: 200, sumiuMs: 1200 });
  porta(1); porta(2);
  await passou(chamar(1, antes('a')));
  const morto = chamar(2, antes('b'));
  await ate(() => vez.situacao(2)?.espera, 'o card 2 na fila');
  morto.filho.kill('SIGKILL');
  await ate(() => vez.situacao(2) === null, 'o card 2 fora da fila');
});

test('dashboard down refuses: before asking, and in the middle of the wait', async (t) => {
  const { base, porta, chamar } = montar(t);
  assert.match((await chamar(1, antes('a')).fim).motivo, /painel/);
  assert.equal(existsSync(join(base, '1')), false, 'não cria a pasta de ninguém');
  porta(1);
  await passou(chamar(1, antes('a')));
  // Stopped without cleaning up: the sign of life gets old.
  const parada = atenderVez({ vez: { pedir: () => new Promise(() => {}) }, numero: 2, pasta: join(base, '2'), passoMs: 20, vivoMs: 1e9 });
  const dois = chamar(2, antes('b'));
  await ate(() => readdirSync(join(base, '2')).some((f) => f.startsWith('pedido-')), 'o pedido');
  const velho = new Date(Date.now() - 10 * 60_000);
  utimesSync(join(base, '2', 'vivo'), velho, velho);
  const r = await dois.fim;
  parada.fechar();
  assert.equal(r.negou, true);
  assert.match(r.motivo, /painel/);
});

test('unreadable input, odd id or missing folder refuses a test', async (t) => {
  const { porta, chamar } = montar(t);
  porta(1);
  assert.equal((await chamar(1, '{').fim).negou, true);
  assert.equal((await chamar(1, antes('../../x')).fim).negou, true);
  assert.equal((await chamar(1, antes(undefined)).fim).negou, true);
  const semPasta = spawn(process.execPath, [HOOK], { stdio: ['pipe', 'ignore', 'ignore'] });
  semPasta.stdin.end(JSON.stringify(antes('a')));
  assert.equal(await new Promise((ok) => semPasta.on('close', ok)), 2);
});

test('the folder is inside estado/, one per session, and an odd session is refused', () => {
  const s = '7d4c1f0e-8a52-4b7e-9d3a-1c2b3a4d5e6f';
  assert.equal(pastaDaVez('/raiz', s), join('/raiz', 'estado', 'vez-pesada', s));
  for (const ruim of ['../x', '', null, 'a/b']) assert.throws(() => pastaDaVez('/raiz', ruim));
});
