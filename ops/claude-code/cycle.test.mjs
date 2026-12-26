import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { criarCiclo, argumentosDoPushNaPadrao, portaoPadrao } from './cycle.mjs';
import { executar } from './proc.mjs';

const IDENTIDADES = JSON.stringify({ padrao: { nome: 'gustavocardoso', email: 'gustavo@exemplo.invalid' }, repos: { 'AcmeLabs/caixa-de-ferramentas': { nome: 'gustavocardoso', email: 'gustavo@trabalho.invalid' } } });
// Owner's client fixture (config/cliente.json): their account and caixa-de-ferramentas read only.
const CLIENTE = JSON.stringify({ repos: { donos: ['gustavocardoso'], soLeitura: ['AcmeLabs/caixa-de-ferramentas'] } });
const CONVERSA = '7d4c1f0e-8a52-4b7e-9d3a-1c2b3a4d5e6f';
const ID = '7d4c1f0e';
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }).trim();
function repo(dir, branch = 'main') {
  mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q', '-b', branch); git(dir, 'config', 'user.email', 'g@x.invalid'); git(dir, 'config', 'user.name', 'g'); git(dir, 'config', 'commit.gpgsign', 'false');
  writeFileSync(join(dir, 'a.txt'), 'um\n'); git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'base');
}
function tudo(t) {
  const tmp = mkdtempSync(join(tmpdir(), 'ciclo-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  const raiz = join(tmp, 'brain'), reposDir = join(tmp, 'repos');
  repo(raiz, 'feat/vps'); mkdirSync(join(raiz, 'node_modules')); mkdirSync(join(raiz, 'estado')); writeFileSync(join(raiz, '.gitignore'), 'node_modules/\nestado/\n.claude/worktrees/\n'); mkdirSync(join(raiz, 'config'), { recursive: true }); writeFileSync(join(raiz, 'config', 'identidade-git.json'), IDENTIDADES); writeFileSync(join(raiz, 'config', 'cliente.json'), CLIENTE); git(raiz, 'add', '-A'); git(raiz, 'commit', '-q', '-m', 'ignore');
  mkdirSync(reposDir);
  return { tmp, raiz, reposDir };
}
const ciclo = (c, extra = {}) => criarCiclo({ raiz: c.raiz, reposDir: c.reposDir, executar, pausaTrava: 0, tentativasTrava: 1, ...extra });
const skill = (base, nome, texto) => { const f = join(base, 'Skills', nome, 'SKILL.md'); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, texto); return f; };
const verde = async () => ({ ok: true });

test('brain: worktree in .claude/worktrees from current branch, links hidden from git, idempotent', async (t) => {
  const c = tudo(t), cl = ciclo(c);
  const p = await cl.preparar({ conversa: CONVERSA, titulo: 'cria skill' });
  assert.equal(p.cwd, join(c.raiz, '.claude', 'worktrees', ID).replace(/\\/g, '/'));
  assert.equal(p.branch, `claude/cria-skill-${ID}`); assert.equal(p.primeira, true);
  assert.equal(git(p.cwd, 'rev-parse', '--abbrev-ref', 'HEAD'), p.branch);
  assert.ok(!existsSync(join(p.cwd, 'node_modules')), 'sem link de node_modules: o modelo não grava código que o painel carrega');
  assert.ok(!existsSync(join(p.cwd, 'estado')), 'estado/ (tokens e o estado das conversas) fica fora do alcance do Claude');
  assert.equal(git(p.cwd, 'status', '--porcelain'), '');
  assert.equal(git(c.raiz, 'status', '--porcelain'), '', '.claude/worktrees fica ignorado');
  cl.iniciou(CONVERSA);
  const q = await cl.preparar({ conversa: CONVERSA });
  assert.equal(q.cwd, p.cwd); assert.equal(q.primeira, false);
});

// The Playwright MCP resolves `filename` against the client root (worktree); the cycle keeps the image out of the commit.
test('with browser: new screenshot (png/jpeg) stays out of commit; text along goes; already tracked image goes on', async (t) => {
  const c = tudo(t), cl = ciclo(c, { portao: verde });
  cl.escolherNavegador({ conversa: CONVERSA, id: 'vps-playwright' });
  const p = await cl.preparar({ conversa: CONVERSA, titulo: 'com captura' });
  writeFileSync(join(p.cwd, 'tela.png'), 'png'); writeFileSync(join(p.cwd, 'tela.JPEG'), 'jpg');
  skill(p.cwd, 'nova', 'x\n');
  await cl.fechar({ conversa: CONVERSA });
  const arquivos = git(p.cwd, 'show', '--name-only', '--format=', p.branch).split('\n');
  assert.deepEqual(arquivos, ['Skills/nova/SKILL.md']);
  assert.ok(existsSync(join(p.cwd, 'tela.png')), 'a captura segue solta na worktree');
});

test('with browser: only new screenshot becomes no commit or merge', async (t) => {
  const c = tudo(t), cl = ciclo(c, { portao: verde });
  cl.escolherNavegador({ conversa: CONVERSA, id: 'vps-playwright' });
  const p = await cl.preparar({ conversa: CONVERSA, titulo: 'so captura' });
  const antes = git(p.cwd, 'rev-parse', 'HEAD');
  writeFileSync(join(p.cwd, 'tela.png'), 'png');
  assert.deepEqual(await cl.fechar({ conversa: CONVERSA }), { mudou: false, foraDoCommit: ['tela.png'] });
  assert.equal(git(p.cwd, 'rev-parse', 'HEAD'), antes);
});

test('without browser: new image still goes in commit', async (t) => {
  const c = tudo(t), cl = ciclo(c, { portao: verde });
  cl.escolherNavegador({ conversa: CONVERSA, id: 'nenhum' });
  const p = await cl.preparar({ conversa: CONVERSA, titulo: 'imagem' });
  writeFileSync(join(p.cwd, 'logo.png'), 'png');
  await cl.fechar({ conversa: CONVERSA });
  assert.equal(git(p.cwd, 'show', '--name-only', '--format=', p.branch), 'logo.png');
});

test('another repo: worktree outside repo, from origin default branch; caixa-de-ferramentas also in worktree', async (t) => {
  const c = tudo(t), cl = ciclo(c);
  const origem = join(c.tmp, 'origin.git'); mkdirSync(origem); git(origem, 'init', '-q', '--bare', '-b', 'main');
  repo(join(c.reposDir, 'crm')); git(join(c.reposDir, 'crm'), 'remote', 'add', 'origin', origem); git(join(c.reposDir, 'crm'), 'push', '-q', 'origin', 'main');
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm' } });
  assert.equal(p.cwd, join(c.reposDir, '.worktrees', 'crm', ID).replace(/\\/g, '/'));
  assert.equal(git(p.cwd, 'rev-parse', '--abbrev-ref', 'HEAD'), p.branch);
  const ubDir = join(c.reposDir, 'caixa-de-ferramentas'), ubOrigem = join(c.tmp, 'ub.git'); mkdirSync(ubOrigem); git(ubOrigem, 'init', '-q', '--bare', '-b', 'main');
  repo(ubDir); git(ubDir, 'remote', 'add', 'origin', ubOrigem); git(ubDir, 'push', '-q', 'origin', 'main');
  const ub = await cl.preparar({ conversa: '11111111-8a52-4b7e-9d3a-1c2b3a4d5e6f', repo: { nome: 'caixa-de-ferramentas', repoTravado: true } });
  assert.equal(ub.ub, true); assert.equal(ub.cwd, join(c.reposDir, '.worktrees', 'caixa-de-ferramentas', '11111111').replace(/\\/g, '/'));
  assert.deepEqual(await cl.fechar({ conversa: '11111111-8a52-4b7e-9d3a-1c2b3a4d5e6f' }), { mudou: false });
});

test('brain: without change does nothing; with change and green gate merges into root CURRENT branch, not main', async (t) => {
  const c = tudo(t), cl = ciclo(c, { portao: verde });
  const p = await cl.preparar({ conversa: CONVERSA, titulo: 'nova skill' });
  assert.deepEqual(await cl.fechar({ conversa: CONVERSA }), { mudou: false });
  skill(p.cwd, 'nova', 'x\n');
  const r = await cl.fechar({ conversa: CONVERSA });
  assert.deepEqual([r.mudou, r.juntou, r.em], [true, true, 'feat/vps']);
  assert.equal(readFileSync(join(c.raiz, 'Skills', 'nova', 'SKILL.md'), 'utf8').replaceAll(String.fromCharCode(13), ''), 'x\n');
  assert.equal(git(c.raiz, 'log', '-1', '--format=%s', p.branch), 'Update files', 'commit em inglês, sem citar agente');
  // checkout switches branch: the next join goes to the new one
  git(c.raiz, 'checkout', '-q', '-b', 'outra');
  skill(p.cwd, 'outra', 'y\n');
  const r2 = await cl.fechar({ conversa: CONVERSA });
  assert.equal(r2.em, 'outra'); assert.ok(existsSync(join(c.raiz, 'Skills', 'outra', 'SKILL.md')));
  assert.equal(git(c.raiz, 'branch', '--list', 'main'), '');
});

test('brain: red gate does not merge; commit stays only on conversation branch and error returns', async (t) => {
  const c = tudo(t), cl = ciclo(c, { portao: async () => ({ ok: false, erro: 'lint falhou:\nSkills/x: erro' }) });
  const p = await cl.preparar({ conversa: CONVERSA });
  skill(p.cwd, 'ruim', 'x\n');
  const r = await cl.fechar({ conversa: CONVERSA });
  assert.equal(r.mudou, true); assert.equal(r.juntou, false);
  assert.equal(r.erro, 'O que escrevi está guardado, mas ainda não entrou nos seus arquivos. Tento de novo na próxima mensagem desta conversa.', 'uma linha, sem o relatório nem a branch');
  assert.ok(r.tecnico.includes(p.branch));
  assert.match(r.detalhe, /Skills\/x: erro/, 'o relatório inteiro vai à parte, para o log');
  assert.ok(!existsSync(join(c.raiz, 'Skills', 'ruim', 'SKILL.md')));
  assert.match(git(c.raiz, 'log', '--format=%s', p.branch), /Update files/);
  // the next message without new change still tries to join (commit is ahead)
  const r2 = await ciclo(c, { portao: verde }).fechar({ conversa: CONVERSA });
  assert.equal(r2.juntou, true); assert.ok(existsSync(join(c.raiz, 'Skills', 'ruim', 'SKILL.md')));
});

test('brain on detached HEAD: does not merge and says', async (t) => {
  const c = tudo(t), cl = ciclo(c, { portao: verde });
  const p = await cl.preparar({ conversa: CONVERSA });
  skill(p.cwd, 'n', 'x\n');
  git(c.raiz, 'checkout', '-q', '--detach');
  const r = await cl.fechar({ conversa: CONVERSA });
  assert.equal(r.juntou, false); assert.match(r.detalhe, /HEAD/);
});

test('brain: conflict aborts merge and leaves root clean', async (t) => {
  const c = tudo(t), cl = ciclo(c, { portao: verde });
  const p = await cl.preparar({ conversa: CONVERSA });
  skill(p.cwd, 'c', 'da conversa\n');
  skill(c.raiz, 'c', 'da raiz\n'); git(c.raiz, 'add', '-A'); git(c.raiz, 'commit', '-q', '-m', 'raiz mexeu');
  const r = await cl.fechar({ conversa: CONVERSA });
  assert.equal(r.juntou, false); assert.match(r.detalhe, /conflito com feat\/vps/); assert.match(r.tecnico, /Skills\/c\/SKILL\.md/);
  assert.equal(git(c.raiz, 'status', '--porcelain'), '');
  assert.equal(readFileSync(join(c.raiz, 'Skills', 'c', 'SKILL.md'), 'utf8').replaceAll(String.fromCharCode(13), ''), 'da raiz\n');
});

// Personal repo with bare origin; fake `gh` records calls.
function pessoal(t, extra = {}) {
  const c = tudo(t);
  const origem = join(c.tmp, 'origin.git'); mkdirSync(origem); git(origem, 'init', '-q', '--bare', '-b', 'main');
  const dir = join(c.reposDir, 'crm'); repo(dir); git(dir, 'remote', 'add', 'origin', origem); git(dir, 'push', '-q', 'origin', 'main');
  const gh = [];
  const exe = async (cmd, args, o) => cmd === 'gh' ? (gh.push(args), { status: 0, stdout: args[1] === 'list' ? '' : 'https://github.com/gustavocardoso/crm/pull/7\n', stderr: '' }) : executar(cmd, args, o);
  const cl = criarCiclo({ raiz: c.raiz, reposDir: c.reposDir, executar: exe, verificarDestino: async () => ({ ok: true, slug: 'gustavocardoso/crm' }), ...extra });
  const outro = join(c.tmp, 'outro'); // second clone, for main to move on GitHub
  const clonar = () => { git(c.tmp, 'clone', '-q', origem, outro); git(outro, 'config', 'user.email', 'o@x.invalid'); git(outro, 'config', 'user.name', 'o'); git(outro, 'config', 'commit.gpgsign', 'false'); };
  return { c, origem, dir, gh, cl, outro, clonar };
}

test('personal repo: commit goes to origin main, without PR; second message pushes only new', async (t) => {
  const { origem, gh, cl } = pessoal(t);
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm' }, titulo: 'muda a mensagem' });
  writeFileSync(join(p.cwd, 'm.txt'), '1\n');
  const antes = Number(git(origem, 'rev-list', '--count', 'main'));
  const r = await cl.fechar({ conversa: CONVERSA });
  assert.equal(r.main, 'main'); assert.equal(r.pr, undefined);
  assert.equal(r.commit, git(origem, 'rev-parse', '--short=7', 'main'));
  assert.equal(Number(git(origem, 'rev-list', '--count', 'main')), antes + 1);
  assert.equal(gh.filter(a => a[1] === 'create').length, 0);
  writeFileSync(join(p.cwd, 'm.txt'), '2\n');
  const r2 = await cl.fechar({ conversa: CONVERSA });
  assert.equal(Number(git(origem, 'rev-list', '--count', 'main')), antes + 2);
  assert.equal(r2.pr, undefined); assert.equal(r2.main, 'main');
});

test('tasks chat (soPR): a change becomes a draft PR, never a push to main, also on later messages', async (t) => {
  const { origem, gh, cl } = pessoal(t), abrir = (mais) => cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm' }, ...mais });
  const mainAntes = git(origem, 'rev-parse', 'main'), criadas = () => gh.filter((a) => a[1] === 'create').length;
  const p = await abrir({ soPR: true });
  assert.equal(p.soPR, true);
  writeFileSync(join(p.cwd, 'disco.txt'), '1\n');
  const r = await cl.fechar({ conversa: CONVERSA });
  assert.ok(r.pr, JSON.stringify(r)); assert.equal(r.main, undefined); assert.equal(r.aviso, undefined); assert.equal(criadas(), 1);
  assert.ok(git(origem, 'ls-tree', '--name-only', p.branch).split('\n').includes('disco.txt'));
  // A message that changes nothing sends nothing, and does not repeat the PR in the reply.
  await abrir({ soPR: true });
  assert.deepEqual(await cl.fechar({ conversa: CONVERSA }), { mudou: false });
  // The chat turned off later: what this conversation has pending still does not go to main.
  assert.equal((await abrir()).soPR, true);
  writeFileSync(join(p.cwd, 'disco.txt'), '2\n');
  assert.ok((await cl.fechar({ conversa: CONVERSA })).pr);
  assert.equal(criadas(), 1, 'the same PR');
  assert.equal(git(origem, 'rev-parse', 'main'), mainAntes);
});

test('tasks chat (soPR): with its PR already merged, a new change opens another one', async (t) => {
  let estado = 'OPEN', criadas = 0;
  const exe = async (cmd, args, o) => {
    if (cmd !== 'gh') return executar(cmd, args, o);
    if (args[1] === 'view') return { status: 0, stdout: JSON.stringify({ state: estado }), stderr: '' };
    return { status: 0, stdout: args[1] === 'create' ? `https://github.com/gustavocardoso/crm/pull/${++criadas}\n` : '', stderr: '' };
  };
  const { cl } = pessoal(t, { executar: exe }), p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm' }, soPR: true });
  const mudar = async (n) => { writeFileSync(join(p.cwd, 'm.txt'), `${n}\n`); return (await cl.fechar({ conversa: CONVERSA })).pr; };
  assert.match(await mudar(1), /pull\/1$/); assert.match(await mudar(2), /pull\/1$/);
  estado = 'MERGED';
  assert.match(await mudar(3), /pull\/2$/);
});

test('personal repo: main moved without conflict → rebase and push; conversation commit stays on top', async (t) => {
  const { origem, cl, outro, clonar } = pessoal(t);
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm' } });
  clonar(); writeFileSync(join(outro, 'b.txt'), 'b\n'); git(outro, 'add', '-A'); git(outro, 'commit', '-q', '-m', 'do outro'); git(outro, 'push', '-q', 'origin', 'main');
  const doOutro = git(outro, 'rev-parse', 'HEAD');
  writeFileSync(join(p.cwd, 'm.txt'), '1\n');
  const r = await cl.fechar({ conversa: CONVERSA });
  assert.equal(r.main, 'main', JSON.stringify(r));
  const ls = git(origem, 'ls-tree', '--name-only', 'main').split('\n');
  assert.ok(ls.includes('b.txt') && ls.includes('m.txt'));
  assert.equal(git(origem, 'rev-parse', 'main~1'), doOutro);
});

test('personal repo: main moved with conflict → rebase aborted, clean worktree, draft PR with notice', async (t) => {
  const { origem, cl, outro, clonar } = pessoal(t);
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm' } });
  clonar(); writeFileSync(join(outro, 'a.txt'), 'outro\n'); git(outro, 'add', '-A'); git(outro, 'commit', '-q', '-m', 'do outro'); git(outro, 'push', '-q', 'origin', 'main');
  const mainAntes = git(origem, 'rev-parse', 'main');
  writeFileSync(join(p.cwd, 'a.txt'), 'conversa\n');
  const r = await cl.fechar({ conversa: CONVERSA });
  assert.ok(r.pr, JSON.stringify(r)); assert.match(r.aviso, /conflita/);
  assert.equal(git(origem, 'rev-parse', 'main'), mainAntes);
  assert.equal(git(p.cwd, 'status', '--porcelain'), '');
  const gd = git(p.cwd, 'rev-parse', '--absolute-git-dir');
  assert.ok(!existsSync(join(gd, 'rebase-merge')) && !existsSync(join(gd, 'rebase-apply')));
});

test('personal repo: push refused on main → draft PR with notice, without force', async (t) => {
  const { origem, cl, gh } = pessoal(t);
  const hook = join(origem, 'hooks', 'pre-receive');
  writeFileSync(hook, '#!/bin/sh\nwhile read o n ref; do\n  if [ "$ref" = "refs/heads/main" ]; then echo "main protegida" >&2; exit 1; fi\ndone\nexit 0\n', { mode: 0o755 });
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm' } });
  const mainAntes = git(origem, 'rev-parse', 'main');
  writeFileSync(join(p.cwd, 'm.txt'), '1\n');
  const r = await cl.fechar({ conversa: CONVERSA });
  assert.ok(r.pr, JSON.stringify(r)); assert.match(r.aviso, /recusou/);
  const prs = gh.filter((a) => a[0] === 'pr'); assert.ok(prs.length > 0);
  for (const a of prs) assert.equal(a[a.indexOf('--repo') + 1], 'gustavocardoso/crm', `gh ${a.slice(0, 2).join(' ')} sem --repo`);
  assert.equal(git(origem, 'rev-parse', 'main'), mainAntes);
});

test('pinned PR never pushes to main (caixa-de-ferramentas: only guard e.repoTravado on close, without own test)', async (t) => {
  const { origem, dir, cl } = pessoal(t, { conferirPR: async () => ({ ok: true }) });
  git(dir, 'checkout', '-q', '-b', 'feat/x'); git(dir, 'push', '-q', 'origin', 'feat/x'); git(dir, 'checkout', '-q', 'main');
  const url = 'https://github.com/gustavocardoso/crm/pull/7';
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm' }, pr: { numero: 7, head: 'feat/x', url } });
  const mainAntes = git(origem, 'rev-parse', 'main');
  writeFileSync(join(p.cwd, 'm.txt'), '1\n');
  const r = await cl.fechar({ conversa: CONVERSA });
  assert.equal(r.pr, url); assert.equal(r.main, undefined);
  assert.equal(git(origem, 'rev-parse', 'main'), mainAntes, 'a main do origin não mexeu');
  assert.ok(git(origem, 'ls-tree', '--name-only', 'feat/x').split('\n').includes('m.txt'));
});

test('worktree idle over 7 days leaves and branch stays; recent stays', async (t) => {
  const c = tudo(t); let agora = Date.parse('2026-11-01T00:00:00Z');
  const cl = criarCiclo({ raiz: c.raiz, reposDir: c.reposDir, executar, agora: () => agora });
  const velha = await cl.preparar({ conversa: CONVERSA });
  const outra = '22222222-8a52-4b7e-9d3a-1c2b3a4d5e6f';
  agora += 6 * 86_400_000;
  const nova = await cl.preparar({ conversa: outra });
  agora += 2 * 86_400_000; // the old is 8 days old, the new 2
  const removidas = await cl.limparParadas();
  assert.deepEqual(removidas, [velha.cwd]);
  assert.ok(!existsSync(velha.cwd)); assert.ok(existsSync(nova.cwd));
  assert.ok(existsSync(join(c.raiz, 'node_modules')), 'o link não apagou o destino');
  assert.match(git(c.raiz, 'branch', '--list', velha.branch), new RegExp(velha.branch));
  // returning to the conversation recreates the worktree on the same branch
  const volta = await cl.preparar({ conversa: CONVERSA });
  assert.ok(existsSync(volta.cwd));
});

// Full access always (owner's decision, 19 Dec 2026): no release or read-only mode.
const estadoAntigo = (c, campos) => { const d = pastaClaudeCode(c.raiz); mkdirSync(d, { recursive: true }); writeFileSync(join(d, `${CONVERSA}.json`), JSON.stringify({ conversa: CONVERSA, sessao: CONVERSA, iniciada: false, ...campos })); };

test('write always on: without any click preparar returns write, and cycle no longer has liberar', async (t) => {
  const c = tudo(t), cl = ciclo(c);
  assert.equal(cl.liberar, undefined);
  const p = await cl.preparar({ conversa: CONVERSA, repo: null });
  assert.equal(p.escrita, true);
  assert.equal(cl.estadoDe(CONVERSA).modoVisto, 'escrita');
});

test('old conversation off (escrita: false) starts writing: note returns once and close commits', async (t) => {
  const c = tudo(t), cl = ciclo(c, { portao: verde });
  estadoAntigo(c, { escrita: false, escritaEm: 1, modoVisto: 'leitura', iniciada: true });
  const p = await cl.preparar({ conversa: CONVERSA, repo: null, titulo: 'antiga' });
  assert.equal(p.escrita, true); assert.equal(p.nota, true, 'a sessão retomada fica sabendo que agora edita');
  assert.equal(cl.estadoDe(CONVERSA).escrita, undefined, 'o campo velho sai do estado');
  skill(p.cwd, 'velha', '# velha\n');
  const antes = git(c.raiz, 'rev-parse', 'HEAD');
  const f = await cl.fechar({ conversa: CONVERSA, resumo: 'Add old skill' });
  assert.equal(f.mudou, true);
  assert.notEqual(git(c.raiz, 'rev-parse', 'HEAD'), antes, 'juntou no brain');
});

test('tasks chat terminal: a session already started learns once that it changed; a new one has nothing to learn', async (t) => {
  const c = tudo(t), cl = ciclo(c), virar = async (terminal) => (await cl.preparar({ conversa: CONVERSA, repo: null, ...(terminal !== undefined && { terminal }) })).terminalMudou;
  assert.equal(await virar(true), false, 'not started yet');
  cl.iniciou(CONVERSA);
  assert.deepEqual([await virar(true), await virar(false), await virar(), await virar(true), await virar(true)], [false, true, false, true, false]);
});

test('argumentosDoPushNaPadrao: explicit refspec to default, without force; invalid local branch throws', () => {
  assert.deepEqual(argumentosDoPushNaPadrao({ local: 'gustavocardoso/muda-x', padrao: 'main' }),
    ['push', '--no-verify', 'origin', 'refs/heads/gustavocardoso/muda-x:refs/heads/main']);
  assert.throws(() => argumentosDoPushNaPadrao({ local: 'main', padrao: 'main' }), /branch local inválida/);
  assert.throws(() => argumentosDoPushNaPadrao({ local: 'claude/1234abcd', padrao: 'x:y' }), /branch remota inválida/);
  assert.ok(!argumentosDoPushNaPadrao({ local: 'claude/1234abcd', padrao: 'main' }).some(a => /force|^\+/.test(a)));
});

// --- hardening of the default push (final review) ---
import { pastaClaudeCode } from '../common/paths.mjs';

test('personal repo: rebase fails without conflict → notice "rebase ... falhou", not "conflita"', async (t) => {
  const { origem, c, cl, outro, clonar } = pessoal(t);
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm' } });
  clonar(); writeFileSync(join(outro, 'b.txt'), 'b\n'); git(outro, 'add', '-A'); git(outro, 'commit', '-q', '-m', 'do outro'); git(outro, 'push', '-q', 'origin', 'main');
  // fake rebase: fails without CONFLICT or unmerged paths
  writeFileSync(join(p.cwd, 'm.txt'), '1\n');
  const exe = async (cmd, args, o) => cmd === 'git' && args.includes('--abort') ? { status: 0, stdout: '', stderr: '' } : cmd === 'git' && args.includes('rebase') ? { status: 1, stdout: '', stderr: 'fatal: algo quebrou no rebase' } : cmd === 'gh' ? { status: 0, stdout: args[1] === 'list' ? '' : 'https://github.com/gustavocardoso/crm/pull/7\n', stderr: '' } : executar(cmd, args, o);
  const cl2 = criarCiclo({ raiz: c.raiz, reposDir: c.reposDir, executar: exe, verificarDestino: async () => ({ ok: true, slug: 'gustavocardoso/crm' }) });
  const mainAntes = git(origem, 'rev-parse', 'main');
  const r = await cl2.fechar({ conversa: CONVERSA });
  assert.ok(r.pr, JSON.stringify(r)); assert.match(r.aviso, /rebase sobre a main falhou: .*algo quebrou/); assert.doesNotMatch(r.aviso, /conflita/);
  assert.equal(git(origem, 'rev-parse', 'main'), mainAntes);
});

test('personal repo: rebase --abort fails → explicit error, without PR', async (t) => {
  const { origem, c, cl, outro, clonar } = pessoal(t);
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm' } });
  clonar(); writeFileSync(join(outro, 'b.txt'), 'b\n'); git(outro, 'add', '-A'); git(outro, 'commit', '-q', '-m', 'do outro'); git(outro, 'push', '-q', 'origin', 'main');
  writeFileSync(join(p.cwd, 'm.txt'), '1\n');
  const gh = [];
  const exe = async (cmd, args, o) => {
    if (cmd === 'git' && args.includes('rebase')) return args.includes('--abort') ? { status: 1, stdout: '', stderr: 'fatal: sem abort' } : { status: 1, stdout: '', stderr: 'quebrou' };
    if (cmd === 'gh') { gh.push(args); return { status: 0, stdout: 'https://github.com/gustavocardoso/crm/pull/7\n', stderr: '' }; }
    return executar(cmd, args, o);
  };
  const cl2 = criarCiclo({ raiz: c.raiz, reposDir: c.reposDir, executar: exe, verificarDestino: async () => ({ ok: true, slug: 'gustavocardoso/crm' }) });
  const mainAntes = git(origem, 'rev-parse', 'main');
  const r = await cl2.fechar({ conversa: CONVERSA });
  assert.match(r.erro, /Não consegui desfazer o rebase da conversa: .*sem abort.* Nada foi enviado\./);
  assert.equal(r.pr, undefined); assert.equal(gh.length, 0);
  assert.equal(git(origem, 'rev-parse', 'main'), mainAntes);
});

test('personal repo: origin only has trunk and e.padrao is main → no push, draft PR with notice', async (t) => {
  const { origem, dir, c, cl } = pessoal(t);
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm' } });
  git(origem, 'branch', '-m', 'main', 'trunk');
  git(dir, 'update-ref', '-d', 'refs/remotes/origin/main');
  const f = join(pastaClaudeCode(c.raiz), `${CONVERSA}.json`);
  const e = JSON.parse(readFileSync(f, 'utf8')); e.padrao = 'main'; writeFileSync(f, JSON.stringify(e)); // old state: the real default became trunk
  writeFileSync(join(p.cwd, 'm.txt'), '1\n');
  const r = await cl.fechar({ conversa: CONVERSA });
  assert.ok(r.pr, JSON.stringify(r)); assert.match(r.aviso, /não achei a branch padrão main no GitHub/);
  assert.equal(git(origem, 'branch', '--list', 'main'), '', 'main não foi criada no origin');
});

test('personal repo: e.padrao missing in old state → draft PR, nothing goes to "undefined"', async (t) => {
  const { origem, c, cl } = pessoal(t);
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm' } });
  const f = join(pastaClaudeCode(c.raiz), `${CONVERSA}.json`);
  const e = JSON.parse(readFileSync(f, 'utf8')); delete e.padrao; writeFileSync(f, JSON.stringify(e));
  writeFileSync(join(p.cwd, 'm.txt'), '1\n');
  const mainAntes = git(origem, 'rev-parse', 'main');
  const r = await cl.fechar({ conversa: CONVERSA });
  assert.equal(r.main, undefined);
  assert.equal(git(origem, 'branch', '--list', 'undefined'), '');
  assert.equal(git(origem, 'rev-parse', 'main'), mainAntes);
});

test('personal repo: repo becomes public on second message → does not push to main (check on every push)', async (t) => {
  let publico = false;
  const gh = [];
  const exe = async (cmd, args, o) => {
    if (cmd === 'gh' && args[0] === 'repo') return { status: 0, stdout: JSON.stringify({ isPrivate: !publico, owner: { login: 'gustavocardoso' } }), stderr: '' };
    if (cmd === 'gh') { gh.push(args); return { status: 0, stdout: args[1] === 'list' ? '' : 'https://github.com/gustavocardoso/crm/pull/7\n', stderr: '' }; }
    if (cmd === 'git' && args.includes('get-url')) return { status: 0, stdout: 'https://github.com/gustavocardoso/crm.git\n', stderr: '' };
    if (cmd === 'git' && args.includes('--get') && args.includes('remote.origin.url')) return { status: 0, stdout: 'https://github.com/gustavocardoso/crm.git\n', stderr: '' };
    return executar(cmd, args, o);
  };
  const { origem, cl } = pessoal(t, { executar: exe, verificarDestino: undefined });
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm' } });
  writeFileSync(join(p.cwd, 'm.txt'), '1\n');
  const r1 = await cl.fechar({ conversa: CONVERSA });
  assert.equal(r1.main, 'main', JSON.stringify(r1));
  const mainDepois = git(origem, 'rev-parse', 'main');
  publico = true;
  writeFileSync(join(p.cwd, 'm.txt'), '2\n');
  const r2 = await cl.fechar({ conversa: CONVERSA });
  assert.match(r2.erro, /Repo público ou de terceiros/);
  assert.equal(git(origem, 'rev-parse', 'main'), mainDepois);
});

test('escolherNavegador: writes and survives preparar; without choice VPS counts; odd id throws', async (t) => {
  const c = tudo(t), cl = ciclo(c);
  assert.equal(cl.navegador(CONVERSA), 'vps-playwright');
  assert.deepEqual(cl.escolherNavegador({ conversa: CONVERSA, id: 'nenhum' }), { id: 'nenhum' });
  assert.equal(cl.navegador(CONVERSA), 'nenhum');
  assert.deepEqual(cl.escolherNavegador({ conversa: CONVERSA, id: 'vps-playwright' }), { id: 'vps-playwright' });
  assert.equal(cl.navegador(CONVERSA), 'vps-playwright');
  await cl.preparar({ conversa: CONVERSA, repo: null });
  assert.equal(cl.navegador(CONVERSA), 'vps-playwright');
  assert.equal(cl.navegador(CONVERSA), 'vps-playwright');
  await cl.preparar({ conversa: CONVERSA, repo: null });
  assert.equal(cl.navegador(CONVERSA), 'vps-playwright');
  assert.throws(() => cl.escolherNavegador({ conversa: CONVERSA, id: 'chrome' }), /navegador/);
  assert.throws(() => cl.escolherNavegador({ conversa: '../x', id: 'nenhum' }), /conversa inválida/);
  assert.equal(cl.navegador('11111111-1111-4111-8111-111111111111'), 'vps-playwright');
  assert.equal(cl.navegador('../x'), 'nenhum');
});

test('escolherNavegador in desktop app: without choice app\'s counts; VPS one stored before becomes app\'s and is no longer chosen', async (t) => {
  const c = tudo(t), vps = ciclo(c, { env: {} }), app = ciclo(c, { env: { BRAIN_SUPERVISOR: 'desktop' } });
  assert.equal(app.navegador(CONVERSA), 'local-playwright');
  vps.escolherNavegador({ conversa: CONVERSA, id: 'vps-playwright' });
  assert.equal(app.navegador(CONVERSA), 'local-playwright');
  assert.throws(() => app.escolherNavegador({ conversa: CONVERSA, id: 'vps-playwright' }), /navegador/);
  assert.throws(() => vps.escolherNavegador({ conversa: CONVERSA, id: 'local-playwright' }), /navegador/);
  assert.deepEqual(app.escolherNavegador({ conversa: CONVERSA, id: 'nenhum' }), { id: 'nenhum' });
  assert.equal(app.navegador(CONVERSA), 'nenhum');
  assert.deepEqual(app.escolherNavegador({ conversa: CONVERSA, id: 'local-playwright' }), { id: 'local-playwright' });
  assert.equal(app.navegador(CONVERSA), 'local-playwright');
  assert.equal(vps.navegador(CONVERSA), 'vps-playwright');
});

test('with browser: close result lists screenshots left out; name with * does not become glob', async (t) => {
  const c = tudo(t), cl = ciclo(c, { portao: verde });
  cl.escolherNavegador({ conversa: CONVERSA, id: 'vps-playwright' });
  const p = await cl.preparar({ conversa: CONVERSA, titulo: 'glob' });
  writeFileSync(join(p.cwd, 'a1.png'), 'x'); writeFileSync(join(p.cwd, 'b.png'), 'y');
  skill(p.cwd, 'nova', 'x\n');
  const r = await cl.fechar({ conversa: CONVERSA });
  assert.deepEqual(r.foraDoCommit.sort(), ['a1.png', 'b.png']);
  assert.deepEqual(git(p.cwd, 'show', '--name-only', '--format=', p.branch).split('\n'), ['Skills/nova/SKILL.md']);
  const g = await cl.fechar({ conversa: CONVERSA });
  assert.deepEqual(g.foraDoCommit, ['a1.png', 'b.png'], 'segue avisando enquanto soltas');
});

test('with browser: screenshot at root stays out of commit; new asset in subfolder stays in commit', async (t) => {
  const c = tudo(t), cl = ciclo(c, { portao: verde });
  cl.escolherNavegador({ conversa: CONVERSA, id: 'vps-playwright' });
  const p = await cl.preparar({ conversa: CONVERSA, titulo: 'raiz-e-subpasta' });
  writeFileSync(join(p.cwd, 'tela.png'), 'x');
  mkdirSync(join(p.cwd, 'public'));
  writeFileSync(join(p.cwd, 'public', 'og.png'), 'y');
  skill(p.cwd, 'nova', 'x\n');
  const r = await cl.fechar({ conversa: CONVERSA });
  assert.deepEqual(r.foraDoCommit, ['tela.png']);
  assert.deepEqual(git(p.cwd, 'show', '--name-only', '--format=', p.branch).split('\n').sort(), ['Skills/nova/SKILL.md', 'public/og.png'].sort());
});

test('store (stopped request): commit only on conversation branch, without merging into brain', async (t) => {
  const c = tudo(t), cl = ciclo(c);
  const antes = git(c.raiz, 'rev-parse', 'HEAD');
  const p = await cl.preparar({ conversa: CONVERSA, titulo: 'meio caminho' });
  skill(p.cwd, 'meia', '# meia\n');
  const g = await cl.guardar({ conversa: CONVERSA });
  assert.deepEqual([g.guardou, g.branch], [true, p.branch]);
  assert.equal(git(p.cwd, 'log', '-1', '--format=%s'), 'Save work in progress');
  assert.equal(git(p.cwd, 'status', '--porcelain'), '');
  assert.equal(git(c.raiz, 'rev-parse', 'HEAD'), antes, 'a raiz não anda');
  assert.equal((await cl.guardar({ conversa: CONVERSA })).guardou, false, 'nada novo, nada a commitar');
});

test('parou/consumirParado: flag survives other writes and vanishes after read', async (t) => {
  const c = tudo(t), cl = ciclo(c);
  await cl.preparar({ conversa: CONVERSA, titulo: 'parada' });
  cl.parou(CONVERSA);
  cl.iniciou(CONVERSA);
  assert.equal(cl.estadoDe(CONVERSA).parado, true);
  assert.equal(cl.consumirParado(CONVERSA), true);
  assert.equal(cl.consumirParado(CONVERSA), false);
  assert.equal(cl.estadoDe(CONVERSA).parado, undefined);
});

test('brain: change in ops/ goes through gate and merges', async (t) => {
  const c = tudo(t); let rodou = 0;
  const cl = ciclo(c, { portao: async () => { rodou++; return { ok: true }; } });
  const p = await cl.preparar({ conversa: CONVERSA });
  mkdirSync(join(p.cwd, 'ops'), { recursive: true }); writeFileSync(join(p.cwd, 'ops', 'x.mjs'), 'export {};\n');
  const r = await cl.fechar({ conversa: CONVERSA });
  assert.equal(r.juntou, true); assert.equal(r.deploy, true); assert.equal(rodou, 1);
  assert.ok(existsSync(join(c.raiz, 'ops', 'x.mjs')));
});

test('brain: gate failed, stays on branch and says which step', async (t) => {
  const c = tudo(t), cl = ciclo(c, { portao: async () => ({ ok: false, erro: 'npm test falhou:\n✖ x' }) });
  const p = await cl.preparar({ conversa: CONVERSA });
  mkdirSync(join(p.cwd, 'ops'), { recursive: true }); writeFileSync(join(p.cwd, 'ops', 'x.mjs'), 'export {};\n');
  const r = await cl.fechar({ conversa: CONVERSA });
  assert.equal(r.juntou, false); assert.match(r.detalhe, /npm test falhou/);
  assert.ok(!existsSync(join(c.raiz, 'ops', 'x.mjs')));
});

test('portaoPadrao: worktree without node_modules gets root link', async (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'portao-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  const raiz = join(tmp, 'raiz'), wt = join(tmp, 'wt');
  for (const d of [raiz, wt]) { mkdirSync(d); writeFileSync(join(d, 'package-lock.json'), '{"a":1}'); }
  mkdirSync(join(raiz, 'node_modules')); writeFileSync(join(raiz, 'node_modules', 'm.txt'), 'm');
  const chamadas = []; let linkVisto = null;
  const r = await portaoPadrao({ cwd: wt, raiz, executar: async (cmd, args) => { chamadas.push(args); linkVisto ??= existsSync(join(wt, 'node_modules', 'm.txt')); return { status: 0, stdout: '', stderr: '' }; } });
  assert.deepEqual(r, { ok: true });
  assert.equal(linkVisto, true, 'o link existe enquanto o portão roda');
  assert.ok(!existsSync(join(wt, 'node_modules')), 'o link sai ao fim do portão');
  assert.equal(chamadas.length, 3);
  assert.ok(chamadas[2].includes('--test'));
  assert.ok(!chamadas.some((a) => a.includes('ci')), 'lock igual: sem npm ci');
});

test('portaoPadrao: different lock runs npm ci in worktree; npm test failure names step', async (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'portao-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  const raiz = join(tmp, 'raiz'), wt = join(tmp, 'wt');
  mkdirSync(raiz); mkdirSync(wt); mkdirSync(join(raiz, 'node_modules'));
  writeFileSync(join(raiz, 'package-lock.json'), '{"a":1}'); writeFileSync(join(wt, 'package-lock.json'), '{"a":2}');
  const chamadas = [];
  const r = await portaoPadrao({ cwd: wt, raiz, executar: async (cmd, args) => { chamadas.push([cmd, ...args]); return args.includes('--test') ? { status: 1, stdout: '✖ quebrou', stderr: '' } : { status: 0, stdout: '', stderr: '' }; } });
  assert.ok(chamadas.some((a) => a.includes('ci')), 'npm ci');
  assert.equal(r.ok, false); assert.match(r.erro, /npm test falhou/); assert.match(r.erro, /quebrou/);
});

// 21 Dec 2026: Stop at closing cuts the gate (minutes of tests); commit stays on branch and nothing goes to main.
test('portaoPadrao with Stop: running step gets signal, no next step runs and returns stopped', async (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'portao-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  const raiz = join(tmp, 'raiz'), wt = join(tmp, 'wt');
  for (const d of [raiz, wt]) { mkdirSync(d); writeFileSync(join(d, 'package-lock.json'), '{"a":1}'); }
  mkdirSync(join(raiz, 'node_modules'));
  const parar = new AbortController(), chamadas = [];
  const r = await portaoPadrao({ cwd: wt, raiz, sinal: parar.signal, executar: (cmd, args, o) => { chamadas.push(o.sinal); parar.abort(); return Promise.resolve({ status: null, stdout: '', stderr: '', abortado: true }); } });
  assert.deepEqual(r, { ok: false, parado: true, erro: 'parado pelo dono' });
  assert.equal(chamadas.length, 1); assert.equal(chamadas[0], parar.signal);
  assert.ok(!existsSync(join(wt, 'node_modules')), 'o link sai também quando para');
});

test('brain: closing with gate stopped does not merge; commit stays on conversation branch', async (t) => {
  const c = tudo(t), parar = new AbortController();
  const cl = ciclo(c, { portao: async (o) => { assert.equal(o.sinal, parar.signal); parar.abort(); return { ok: false, parado: true, erro: 'parado pelo dono' }; } });
  const p = await cl.preparar({ conversa: CONVERSA });
  mkdirSync(join(p.cwd, 'ops'), { recursive: true }); writeFileSync(join(p.cwd, 'ops', 'x.mjs'), 'export {};\n');
  const r = await cl.fechar({ conversa: CONVERSA, sinal: parar.signal });
  assert.equal(r.parado, true); assert.equal(r.branch, p.branch); assert.notEqual(r.juntou, true);
  assert.ok(!existsSync(join(c.raiz, 'ops', 'x.mjs')), 'nada na main');
  assert.equal(git(p.cwd, 'status', '--porcelain'), '', 'o que mudou está no commit da branch');
});

test('brain: two messages same conversation with real gate: node_modules link never enters commit', async (t) => {
  const c = tudo(t);
  writeFileSync(join(c.raiz, 'package-lock.json'), '{"a":1}'); git(c.raiz, 'add', '-A'); git(c.raiz, 'commit', '-q', '-m', 'lock');
  const falso = async () => ({ status: 0, stdout: '', stderr: '' });
  const cl = ciclo(c, { portao: (o) => portaoPadrao({ ...o, executar: falso }) });
  const p = await cl.preparar({ conversa: CONVERSA });
  skill(p.cwd, 'um', 'x');

  assert.equal((await cl.fechar({ conversa: CONVERSA })).juntou, true);
  skill(p.cwd, 'dois', 'y');
  const r2 = await cl.fechar({ conversa: CONVERSA });
  assert.equal(r2.juntou, true);
  assert.ok(!git(c.raiz, 'ls-tree', '-r', '--name-only', p.branch).split('\n').some((n) => n.startsWith('node_modules')), 'node_modules fora da branch');
  assert.ok(existsSync(join(c.raiz, 'node_modules')) && !git(c.raiz, 'status', '--porcelain').includes('node_modules'));
});

const OUTRA = '8e5d2a1f-9b63-4c8f-ae4b-2d3c4b5e6f70';

test('brain: conversation A gate runs on tree already having what B merged before, and A merges clean', async (t) => {
  const c = tudo(t);
  const vistos = [];
  const cl = ciclo(c, { portao: async ({ cwd }) => { vistos.push(existsSync(join(cwd, 'Skills', 'b', 'SKILL.md'))); return { ok: true }; } });
  const a = await cl.preparar({ conversa: CONVERSA, titulo: 'conversa a' });
  const b = await cl.preparar({ conversa: OUTRA, titulo: 'conversa b' });
  skill(a.cwd, 'a', 'a\n'); skill(b.cwd, 'b', 'b\n');
  assert.equal((await cl.fechar({ conversa: OUTRA })).juntou, true);
  const r = await cl.fechar({ conversa: CONVERSA });
  assert.equal(r.juntou, true);
  assert.deepEqual(vistos, [true, true], 'o portão de A viu o arquivo da B');
  assert.ok(existsSync(join(c.raiz, 'Skills', 'a', 'SKILL.md')) && existsSync(join(c.raiz, 'Skills', 'b', 'SKILL.md')));
});

test('brain: conflict with root branch aborts merge, does not run gate or merge', async (t) => {
  const c = tudo(t);
  let rodou = 0;
  const cl = ciclo(c, { portao: async () => { rodou++; return { ok: true }; } });
  const a = await cl.preparar({ conversa: CONVERSA, titulo: 'conversa a' });
  const b = await cl.preparar({ conversa: OUTRA, titulo: 'conversa b' });
  writeFileSync(join(a.cwd, 'a.txt'), 'da A\n'); writeFileSync(join(b.cwd, 'a.txt'), 'da B\n');
  assert.equal((await cl.fechar({ conversa: OUTRA })).juntou, true);
  const antes = rodou;
  const r = await cl.fechar({ conversa: CONVERSA });
  assert.equal(r.juntou, false);
  assert.match(r.detalhe, /conflito com feat\/vps/);
  assert.match(r.detalhe, new RegExp(a.branch.replace(/[/]/g, '\/')));
  assert.equal(rodou, antes, 'portão não rodou');
  assert.equal(git(a.cwd, 'status', '--porcelain'), '', 'merge abortado, worktree limpa');
  assert.equal(readFileSync(join(c.raiz, 'a.txt'), 'utf8'), 'da B\n');
});

test('portaoPadrao: worktree without ops/ runs engine lint and skills by absolute path, with BRAIN_WORKSPACE on worktree', async (t) => {
  const wt = mkdtempSync(join(tmpdir(), 'portao-ws-'));
  t.after(() => rmSync(wt, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  const motor = join(tmpdir(), 'motor-de-mentira');
  const chamadas = [];
  const r = await portaoPadrao({ cwd: wt, motor, escopo: { teto: '0' }, executar: async (cmd, args, o) => { chamadas.push({ cmd, args, o }); return { status: 0, stdout: '', stderr: '' }; } });
  assert.deepEqual(r, { ok: true });
  assert.equal(chamadas.length, 3);
  assert.equal(chamadas[0].args[0], join(motor, 'ops', 'skills', 'lint.mjs'));
  assert.equal(chamadas[1].args[0], join(motor, 'ops', 'skills', 'skills-quality.mjs'));
  for (const c of chamadas) {
    assert.equal(c.cmd, process.execPath);
    assert.equal(c.o.cwd, wt);
    assert.equal(c.o.ambiente.BRAIN_WORKSPACE, wt);
    assert.equal(c.o.ambiente.BRAIN_MOTOR, motor);
  }
});

test('portaoPadrao: workspace mcps/ tests enter npm test', async (t) => {
  const wt = mkdtempSync(join(tmpdir(), 'portao-mcps-'));
  t.after(() => rmSync(wt, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  mkdirSync(join(wt, 'mcps'), { recursive: true }); writeFileSync(join(wt, 'mcps', 'database.test.mjs'), '');
  const chamadas = [];
  await portaoPadrao({ cwd: wt, motor: join(tmpdir(), 'motor-de-mentira'), executar: async (cmd, args) => { chamadas.push(args); return { status: 0, stdout: '', stderr: '' }; } });
  assert.ok(chamadas.at(-1).includes('mcps/database.test.mjs'));
});

test('portaoPadrao: workspace tarefas/ tests enter npm test', async (t) => {
  const wt = mkdtempSync(join(tmpdir(), 'portao-tarefas-'));
  t.after(() => rmSync(wt, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  mkdirSync(join(wt, 'tarefas'), { recursive: true }); writeFileSync(join(wt, 'tarefas', 'coleta.test.mjs'), '');
  const chamadas = [];
  await portaoPadrao({ cwd: wt, motor: join(tmpdir(), 'motor-de-mentira'), executar: async (cmd, args) => { chamadas.push(args); return { status: 0, stdout: '', stderr: '' }; } });
  assert.ok(chamadas.at(-1).includes('tarefas/coleta.test.mjs'));
});

test('brain: merge of Skills/ only promises no deploy; config/ does', async (t) => {
  const c = tudo(t), cl = ciclo(c, { portao: verde });
  let p = await cl.preparar({ conversa: CONVERSA });
  skill(p.cwd, 'nova', '# nova\n');
  let r = await cl.fechar({ conversa: CONVERSA });
  assert.equal(r.juntou, true); assert.equal(r.deploy, false);
  writeFileSync(join(p.cwd, 'config', 'x.json'), '{}\n');
  r = await cl.fechar({ conversa: CONVERSA });
  assert.equal(r.juntou, true); assert.equal(r.deploy, true);
});

// --- Card delivery (Task 10) ---
const URL_PR = 'https://github.com/gustavocardoso/crm/pull/9';
function entrega(t, { lista = '', saida = {}, extra = {} } = {}) {
  const gh = [];
  const exe = async (cmd, args, o) => {
    if (cmd !== 'gh') return executar(cmd, args, o);
    gh.push(args);
    const chave = `${args[0]} ${args[1]}`;
    if (saida[chave]) return saida[chave];
    return { status: 0, stdout: chave === 'pr list' ? lista : chave === 'pr create' ? `${URL_PR}\n` : '', stderr: '' };
  };
  return { ...pessoal(t, { executar: exe, ...extra }), gh };
}
const comando = (gh, a, b) => gh.filter((x) => x[0] === a && x[1] === b);

test('estadoDaPR: MERGED, CLOSED, OPEN and gh error', async (t) => {
  const estados = { MERGED: 'mergeada', CLOSED: 'fechada', OPEN: 'aberta' };
  for (const [gh, esperado] of Object.entries(estados)) {
    const c = tudo(t);
    const cl = criarCiclo({ raiz: c.raiz, reposDir: c.reposDir, executar: async () => ({ status: 0, stdout: JSON.stringify({ state: gh }), stderr: '' }) });
    assert.equal(await cl.estadoDaPR(URL_PR), esperado);
  }
  const c = tudo(t);
  const cl = criarCiclo({ raiz: c.raiz, reposDir: c.reposDir, executar: async () => ({ status: 1, stdout: '', stderr: 'rede caiu' }) });
  assert.equal(await cl.estadoDaPR(URL_PR), null);
});

test('mergeDaPR: returns merge commit; without merge or gh down, null', async (t) => {
  const OID = 'a'.repeat(40);
  const com = (saida) => { const c = tudo(t); return criarCiclo({ raiz: c.raiz, reposDir: c.reposDir, executar: async (cmd, args) => { assert.deepEqual(args.slice(0, 2), ['pr', 'view']); assert.ok(args.includes('state,mergeCommit')); return saida; } }); };
  assert.deepEqual(await com({ status: 0, stdout: JSON.stringify({ state: 'MERGED', mergeCommit: { oid: OID } }), stderr: '' }).mergeDaPR(URL_PR), { commit: OID });
  assert.equal(await com({ status: 0, stdout: JSON.stringify({ state: 'CLOSED', mergeCommit: null }), stderr: '' }).mergeDaPR(URL_PR), null);
  assert.equal(await com({ status: 0, stdout: 'lixo', stderr: '' }).mergeDaPR(URL_PR), null);
  assert.equal(await com({ status: 1, stdout: '', stderr: 'rede caiu' }).mergeDaPR(URL_PR), null);
});

test('alcancaRepo: gh error returns with its text', async (t) => {
  const c = tudo(t);
  const cl = criarCiclo({ raiz: c.raiz, reposDir: c.reposDir, executar: async () => ({ status: 1, stdout: '', stderr: 'Could not resolve to a Repository' }) });
  const r = await cl.alcancaRepo('AcmeLabs/caixa-de-ferramentas');
  assert.match(r.erro, /Could not resolve to a Repository/);
});

test('alcancaRepo: permission, archived and GitHub slug (nameWithOwner), public or private', async (t) => {
  const c = tudo(t);
  const vistos = [];
  const com = (resposta) => criarCiclo({ raiz: c.raiz, reposDir: c.reposDir, executar: async (cmd, args) => { vistos.push([cmd, ...args]); return { status: 0, stdout: JSON.stringify(resposta), stderr: '' }; } });
  const privado = com({ isArchived: false, isPrivate: true, nameWithOwner: 'AcmeLabs/caixa-de-ferramentas', owner: { login: 'AcmeLabs' }, viewerPermission: 'MAINTAIN' });
  assert.deepEqual(await privado.alcancaRepo('acmelabs/CAIXA-DE-FERRAMENTAS'), { ok: true, privado: true, dono: 'AcmeLabs', permissao: 'MAINTAIN', arquivado: false, slug: 'AcmeLabs/caixa-de-ferramentas' });
  const [view] = vistos;
  assert.deepEqual(view.slice(0, 4), ['gh', 'repo', 'view', 'acmelabs/CAIXA-DE-FERRAMENTAS']);
  assert.equal(view[view.indexOf('--json') + 1], 'isPrivate,owner,viewerPermission,isArchived,nameWithOwner');
  const publico = com({ isArchived: true, isPrivate: false, nameWithOwner: 'outra/x', owner: { login: 'outra' }, viewerPermission: 'READ' });
  assert.deepEqual(await publico.alcancaRepo('outra/x'), { ok: true, privado: false, dono: 'outra', permissao: 'READ', arquivado: true, slug: 'outra/x' });
  // isArchived becomes a strict boolean; without readable permission, permissao null.
  const torto = com({ isArchived: 'true', isPrivate: 'true', nameWithOwner: 'outra/x', owner: { login: 'outra' } });
  assert.deepEqual(await torto.alcancaRepo('outra/x'), { ok: true, privado: false, dono: 'outra', permissao: null, arquivado: false, slug: 'outra/x' });
});

test('reposRecentes: only ones accepting push and not archived, in GitHub order; failing gh gives empty list', async (t) => {
  const c = tudo(t);
  const com = (r) => criarCiclo({ raiz: c.raiz, reposDir: c.reposDir, executar: async () => r });
  const push = { push: true };
  const lista = [{ full_name: 'acme/b', permissions: push }, { full_name: 'acme/velho', permissions: push, archived: true }, { full_name: 'x/leitura', permissions: { push: false } }, { full_name: 'acme/a', permissions: push }, null];
  assert.deepEqual(await com({ status: 0, stdout: JSON.stringify(lista), stderr: '' }).reposRecentes(), ['acme/b', 'acme/a']);
  for (const r of [{ status: 1, stdout: '', stderr: 'x' }, { status: 0, stdout: 'não é json', stderr: '' }, { status: 0, stdout: '{}', stderr: '' }]) assert.deepEqual(await com(r).reposRecentes(), []);
});

test('alcancaRepo: hostile slug does not reach gh; missing or bad nameWithOwner becomes error', async (t) => {
  const c = tudo(t);
  let chamou = 0;
  const cl = criarCiclo({ raiz: c.raiz, reposDir: c.reposDir, executar: async () => { chamou++; return { status: 0, stdout: '{}', stderr: '' }; } });
  for (const ruim of ['-x/y', 'a/../b', 'a/b --upload-pack', 'git@evil:x/y', 'site/public/x', '', null]) assert.ok((await cl.alcancaRepo(ruim)).erro, String(ruim));
  assert.equal(chamou, 0, 'nenhum slug hostil foi ao gh');
  for (const resposta of ['{}', 'não é json', JSON.stringify({ nameWithOwner: '-x/y', viewerPermission: 'ADMIN' })]) {
    const g = criarCiclo({ raiz: c.raiz, reposDir: c.reposDir, executar: async () => ({ status: 0, stdout: resposta, stderr: '' }) });
    const r = await g.alcancaRepo('acme/app');
    assert.ok(r.erro, resposta); assert.equal(r.ok, undefined, resposta);
  }
});

test('commitarCard: commits what is left without pushing; without change, mudou false', async (t) => {
  const { origem, cl } = entrega(t);
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm', slug: 'gustavocardoso/crm' }, titulo: 'card' });
  assert.deepEqual(await cl.commitarCard({ conversa: CONVERSA, resumo: 'Add m' }), { mudou: false });
  writeFileSync(join(p.cwd, 'm.txt'), '1\n');
  const r = await cl.commitarCard({ conversa: CONVERSA, resumo: 'Add m' });
  assert.equal(r.mudou, true); assert.equal(r.commit, git(p.cwd, 'rev-parse', '--short=7', 'HEAD'));
  assert.equal(git(p.cwd, 'log', '-1', '--format=%s'), 'Add m');
  assert.equal(git(origem, 'branch', '--list', p.branch), '');
});

// Delivery 2 Review Focus 1: QA and Review change no code; the engine keeps what they left (tracked only) in a stash.
test('descartarMudancas: changed tracked file goes to labeled stash; new untracked only returns in list', async (t) => {
  const { cl } = entrega(t);
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm', slug: 'gustavocardoso/crm' }, titulo: 'card' });
  const head = git(p.cwd, 'rev-parse', 'HEAD');
  writeFileSync(join(p.cwd, 'a.txt'), 'mexido pelo QA\n');
  writeFileSync(join(p.cwd, 'novo.txt'), 'servidor de dev\n');
  const r = await cl.descartarMudancas({ conversa: CONVERSA, rotulo: 'card 7: qa' });
  assert.equal(r.descartou, true);
  assert.deepEqual(r.novos, ['novo.txt']);
  assert.equal(r.erro, undefined);
  assert.equal(git(p.cwd, 'status', '--porcelain'), '?? novo.txt', 'rastreado limpo; o novo fica onde está');
  assert.equal(readFileSync(join(p.cwd, 'a.txt'), 'utf8'), 'um\n');
  assert.equal(git(p.cwd, 'rev-parse', 'HEAD'), head, 'nada commitado');
  assert.match(git(p.cwd, 'stash', 'list'), /card 7: qa/);
});

test('descartarMudancas: clean worktree or only new file creates no stash', async (t) => {
  const { cl } = entrega(t);
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm', slug: 'gustavocardoso/crm' }, titulo: 'card' });
  assert.deepEqual(await cl.descartarMudancas({ conversa: CONVERSA, rotulo: 'card 7: review' }), { descartou: false, novos: [] });
  assert.equal(git(p.cwd, 'stash', 'list'), '');
  for (let i = 0; i < 22; i++) writeFileSync(join(p.cwd, `print-${String(i).padStart(2, '0')}.txt`), 'x');
  const r = await cl.descartarMudancas({ conversa: CONVERSA, rotulo: 'card 7: review' });
  assert.equal(r.descartou, false);
  assert.equal(r.novos.length, 20);
  assert.equal(r.maisNovos, 2);
  assert.equal(git(p.cwd, 'stash', 'list'), '');
  assert.equal(git(p.cwd, 'status', '--porcelain').split('\n').length, 22, 'os novos continuam no worktree');
});

test('descartarMudancas: deleted or renamed tracked file counts too; without worktree returns descartou false', async (t) => {
  const { cl } = entrega(t);
  assert.deepEqual(await cl.descartarMudancas({ conversa: CONVERSA, rotulo: 'x' }), { descartou: false, novos: [] });
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm', slug: 'gustavocardoso/crm' }, titulo: 'card' });
  git(p.cwd, 'mv', 'a.txt', 'b.txt');
  const r = await cl.descartarMudancas({ conversa: CONVERSA, rotulo: 'card 7: qa' });
  assert.equal(r.descartou, true);
  assert.deepEqual(r.novos, []);
  assert.equal(git(p.cwd, 'status', '--porcelain'), '');
  assert.equal(existsSync(join(p.cwd, 'a.txt')), true);
});

test('descartarMudancas with manter: every new untracked since photo leaves, any folder; what was in photo stays', async (t) => {
  const { cl } = entrega(t);
  assert.equal(await cl.naoRastreados({ conversa: CONVERSA }), null, 'sem worktree, sem foto');
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm', slug: 'gustavocardoso/crm' }, titulo: 'card' });
  writeFileSync(join(p.cwd, 'antigo.txt'), 'do Dev');
  const foto = await cl.naoRastreados({ conversa: CONVERSA });
  assert.deepEqual(foto, ['antigo.txt']);
  mkdirSync(join(p.cwd, 'docs', 'fundo'), { recursive: true });
  for (const n of ['storage-state-1.json', 'notas.md', join('docs', 'fundo', 'tela.png')]) writeFileSync(join(p.cwd, n), 'x');
  writeFileSync(join(p.cwd, 'a.txt'), 'mexido pelo QA\n');
  const r = await cl.descartarMudancas({ conversa: CONVERSA, rotulo: 'card 7: qa', manter: foto });
  assert.equal(r.erro, undefined);
  assert.equal(r.descartou, true);
  assert.deepEqual([...r.apagados].sort(), ['docs/fundo/tela.png', 'notas.md', 'storage-state-1.json']);
  assert.deepEqual(r.novos, ['antigo.txt']);
  assert.equal(git(p.cwd, 'status', '--porcelain'), '?? antigo.txt', 'só o que já estava sobra');
  const sem = await cl.descartarMudancas({ conversa: CONVERSA, rotulo: 'card 7: qa' });
  assert.equal(sem.apagados, undefined, 'sem foto, nada é apagado');
});

test('descartarMudancas with manter: file removed from index (git rm --cached) returns tracked by stash and is not deleted', async (t) => {
  const { cl } = entrega(t);
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm', slug: 'gustavocardoso/crm' }, titulo: 'card' });
  const foto = await cl.naoRastreados({ conversa: CONVERSA });
  git(p.cwd, 'rm', '--cached', '-q', 'a.txt');
  const r = await cl.descartarMudancas({ conversa: CONVERSA, rotulo: 'card 7: qa', manter: foto });
  assert.equal(r.erro, undefined);
  assert.equal(r.descartou, true);
  assert.equal(r.apagados, undefined);
  assert.equal(readFileSync(join(p.cwd, 'a.txt'), 'utf8'), 'um\n');
  assert.equal(git(p.cwd, 'status', '--porcelain'), '');
});

test('descartarMudancas with manter: new folder git shows whole (nested repo) is not deleted and becomes error', async (t) => {
  const { cl } = entrega(t);
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm', slug: 'gustavocardoso/crm' }, titulo: 'card' });
  const foto = await cl.naoRastreados({ conversa: CONVERSA });
  mkdirSync(join(p.cwd, 'sub'));
  git(join(p.cwd, 'sub'), 'init', '-q');
  writeFileSync(join(p.cwd, 'sub', 'x.txt'), 'x');
  const r = await cl.descartarMudancas({ conversa: CONVERSA, rotulo: 'card 7: qa', manter: foto });
  assert.match(r.erro, /não consegui apagar do worktree: sub/);
  assert.equal(r.apagados, undefined);
  assert.equal(existsSync(join(p.cwd, 'sub', 'x.txt')), true);
});

test('cabecaDoCard: card worktree HEAD; without worktree, null', async (t) => {
  const { cl } = entrega(t);
  assert.equal(await cl.cabecaDoCard({ conversa: CONVERSA }), null);
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm', slug: 'gustavocardoso/crm' }, titulo: 'card' });
  assert.equal(await cl.cabecaDoCard({ conversa: CONVERSA }), git(p.cwd, 'rev-parse', 'HEAD'));
});

test('arquivosMudados: all card changed since main, also old commits; rename or delete does not hide old name; without worktree or broken git, null', async (t) => {
  const { cl } = entrega(t);
  assert.equal(await cl.arquivosMudados({ conversa: CONVERSA }), null);
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm', slug: 'gustavocardoso/crm' }, titulo: 'card' });
  assert.deepEqual(await cl.arquivosMudados({ conversa: CONVERSA }), []);
  mkdirSync(join(p.cwd, 'migrações'));
  writeFileSync(join(p.cwd, 'migrações', '1 x.sql'), 'select 1;\n');
  git(p.cwd, 'mv', 'a.txt', 'entrada.txt');
  await cl.commitarCard({ conversa: CONVERSA, resumo: 'Move it' });
  writeFileSync(join(p.cwd, 'b.txt'), 'b\n');
  await cl.commitarCard({ conversa: CONVERSA, resumo: 'Add b' });
  assert.deepEqual((await cl.arquivosMudados({ conversa: CONVERSA })).sort(), ['a.txt', 'b.txt', 'entrada.txt', 'migrações/1 x.sql']);
  const linhas = await cl.linhasMudadas({ conversa: CONVERSA });
  assert.deepEqual(linhas.map((l) => l.nome).sort(), ['a.txt', 'b.txt', 'entrada.txt', 'migrações/1 x.sql']);
  assert.ok(linhas.every((l) => Number.isInteger(l.mais) && Number.isInteger(l.menos)));
  git(p.cwd, 'update-ref', '-d', 'refs/remotes/origin/main');
  assert.equal(await cl.arquivosMudados({ conversa: CONVERSA }), null);
});

test('naBranch: commit is in card worktree history', async (t) => {
  const { cl } = entrega(t);
  assert.equal(await cl.naBranch({ conversa: CONVERSA, commit: 'c0ffee0' }), false);
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm', slug: 'gustavocardoso/crm' }, titulo: 'card' });
  const base = git(p.cwd, 'rev-parse', 'HEAD');
  writeFileSync(join(p.cwd, 'b.txt'), 'b\n');
  await cl.commitarCard({ conversa: CONVERSA, resumo: 'Add b' });
  const feito = git(p.cwd, 'rev-parse', 'HEAD');
  for (const commit of [base, feito]) assert.equal(await cl.naBranch({ conversa: CONVERSA, commit }), true);
  git(p.cwd, 'reset', '-q', '--hard', base);
  for (const commit of [feito, 'c0ffee0', '--all', '', null]) assert.equal(await cl.naBranch({ conversa: CONVERSA, commit }), false, String(commit));
});

test('arquivosEntre and diffDoCard: what changed since a commit and whole card, in file; bad or vanished commit does not pass', async (t) => {
  const { cl } = entrega(t);
  const fora = mkdtempSync(join(tmpdir(), 'diff-')), arquivo = join(fora, 'd.patch');
  assert.equal(await cl.arquivosEntre({ conversa: CONVERSA, desde: 'c0ffee0' }), null);
  assert.match((await cl.diffDoCard({ conversa: CONVERSA, arquivo })).erro, /worktree/);
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm', slug: 'gustavocardoso/crm' }, titulo: 'card' });
  writeFileSync(join(p.cwd, 'um.txt'), 'primeiro\n');
  await cl.commitarCard({ conversa: CONVERSA, resumo: 'Add um' });
  const um = git(p.cwd, 'rev-parse', 'HEAD');
  assert.deepEqual(await cl.arquivosEntre({ conversa: CONVERSA, desde: um }), []);
  writeFileSync(join(p.cwd, 'dois é.txt'), 'segundo\n');
  await cl.commitarCard({ conversa: CONVERSA, resumo: 'Add dois' });
  assert.deepEqual(await cl.arquivosEntre({ conversa: CONVERSA, desde: um }), ['dois é.txt']);
  for (const desde of ['--output=x', 'HEAD', '', null, 'f'.repeat(40)]) assert.equal(await cl.arquivosEntre({ conversa: CONVERSA, desde }), null, String(desde));
  assert.deepEqual(await cl.diffDoCard({ conversa: CONVERSA, arquivo }), { ok: true });
  const completo = readFileSync(arquivo, 'utf8');
  assert.match(completo, /\+primeiro/); assert.match(completo, /\+segundo/); assert.match(completo, /2 files changed/);
  assert.deepEqual(await cl.diffDoCard({ conversa: CONVERSA, desde: um, arquivo }), { ok: true });
  const novo = readFileSync(arquivo, 'utf8');
  assert.match(novo, /\+segundo/); assert.doesNotMatch(novo, /\+primeiro/);
  for (const desde of ['--ext-diff', 'f'.repeat(40)]) {
    assert.ok((await cl.diffDoCard({ conversa: CONVERSA, desde, arquivo })).erro, desde);
  }
  assert.equal(existsSync(arquivo), false, 'o diff que falhou não deixa o anterior no lugar');
  assert.equal(git(p.cwd, 'status', '--porcelain'), '');
});

test('entregarCard with checked commit: only it goes to PR; loose stays out and another HEAD does not pass', async (t) => {
  const { origem, cl, gh } = entrega(t);
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm', slug: 'gustavocardoso/crm' }, titulo: 'card' });
  writeFileSync(join(p.cwd, 'm.txt'), '1\n');
  await cl.commitarCard({ conversa: CONVERSA, resumo: 'Add m' });
  const cabeca = git(p.cwd, 'rev-parse', 'HEAD');
  assert.match((await cl.entregarCard({ conversa: CONVERSA, titulo: 'Add m', corpo: 'x', cabeca: 'f'.repeat(40) })).erro, /mudou depois da última conferência/);
  assert.equal(comando(gh, 'pr', 'create').length, 0);
  writeFileSync(join(p.cwd, 'solto.txt'), 'ninguém viu\n');
  assert.deepEqual(await cl.entregarCard({ conversa: CONVERSA, titulo: 'Add m', corpo: 'x', cabeca }), { pr: URL_PR });
  assert.equal(git(origem, 'rev-parse', p.branch), cabeca);
  assert.ok(!git(origem, 'ls-tree', '--name-only', p.branch).includes('solto'));
});

test('entregarCard: pushes branch and opens ready PR (without --draft) with body; main intact', async (t) => {
  const { origem, cl, gh } = entrega(t);
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm', slug: 'gustavocardoso/crm' }, titulo: 'card' });
  writeFileSync(join(p.cwd, 'm.txt'), '1\n');
  const mainAntes = git(origem, 'rev-parse', 'main');
  const r = await cl.entregarCard({ conversa: CONVERSA, titulo: 'Add m', corpo: 'Adds m.txt.' });
  assert.deepEqual(r, { pr: URL_PR });
  assert.ok(git(origem, 'ls-tree', '--name-only', p.branch).split('\n').includes('m.txt'));
  assert.equal(git(origem, 'rev-parse', 'main'), mainAntes);
  const [criar] = comando(gh, 'pr', 'create');
  assert.ok(!criar.includes('--draft'));
  assert.equal(criar[criar.indexOf('--body') + 1], 'Adds m.txt.');
  assert.equal(criar[criar.indexOf('--title') + 1], 'Add m');
  assert.equal(criar[criar.indexOf('--repo') + 1], 'gustavocardoso/crm');
  assert.equal(comando(gh, 'pr', 'edit').length, 0);
});

test('entregarCard: PR already exists for branch → gh pr edit body and same URL', async (t) => {
  const url = 'https://github.com/gustavocardoso/crm/pull/3';
  const { cl, gh } = entrega(t, { lista: `${url}\n` });
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm', slug: 'gustavocardoso/crm' }, titulo: 'card' });
  writeFileSync(join(p.cwd, 'm.txt'), '1\n');
  const r = await cl.entregarCard({ conversa: CONVERSA, titulo: 'Add m', corpo: 'Novo corpo' });
  assert.deepEqual(r, { pr: url });
  assert.equal(comando(gh, 'pr', 'create').length, 0);
  const [edit] = comando(gh, 'pr', 'edit');
  assert.equal(edit[2], url); assert.equal(edit[edit.indexOf('--body') + 1], 'Novo corpo');
});

test('entregarCard: gh pr create fails → { erro } with gh reason, never { pr }', async (t) => {
  const { cl } = entrega(t, { saida: { 'pr create': { status: 1, stdout: '', stderr: 'GraphQL: nope' } } });
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm', slug: 'gustavocardoso/crm' }, titulo: 'card' });
  writeFileSync(join(p.cwd, 'm.txt'), '1\n');
  const r = await cl.entregarCard({ conversa: CONVERSA, titulo: 'Add m', corpo: 'x' });
  assert.equal(r.pr, undefined); assert.match(r.erro, /GraphQL: nope/);
});

// Card whose delivery stays outside the repo (card folder): the branch has no commit beyond base, and GitHub would refuse the PR.
test('entregarCard: branch without commit beyond base → { semMudanca }, no push or gh', async (t) => {
  const { origem, cl, gh } = entrega(t);
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm', slug: 'gustavocardoso/crm' }, titulo: 'card' });
  const r = await cl.entregarCard({ conversa: CONVERSA, titulo: 'Add m', corpo: 'x' });
  assert.deepEqual(r, { semMudanca: true });
  assert.equal(gh.length, 0);
  assert.equal(git(origem, 'branch', '--list', p.branch), '', 'a branch não foi empurrada');
  assert.equal(cl.estadoDe(CONVERSA).prAberta, undefined);
});

test('entregarCard: rejected push → { erro } "andou no GitHub" and gh not called', async (t) => {
  const { origem, cl, gh, outro, clonar } = entrega(t);
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm', slug: 'gustavocardoso/crm' }, titulo: 'card' });
  clonar(); git(outro, 'checkout', '-q', '-b', p.branch); writeFileSync(join(outro, 'z.txt'), 'z\n'); git(outro, 'add', '-A'); git(outro, 'commit', '-q', '-m', 'outro'); git(outro, 'push', '-q', 'origin', p.branch);
  writeFileSync(join(p.cwd, 'm.txt'), '1\n');
  const r = await cl.entregarCard({ conversa: CONVERSA, titulo: 'Add m', corpo: 'x' });
  assert.match(r.erro, /andou no GitHub/); assert.equal(r.pr, undefined);
  assert.equal(gh.length, 0);
  assert.ok(!git(origem, 'ls-tree', '--name-only', p.branch).split('\n').includes('m.txt'));
});

test('mandarNaPadrao: caixa-de-ferramentas refused, no push', async (t) => {
  const { origem, cl, gh } = entrega(t);
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm', slug: 'AcmeLabs/caixa-de-ferramentas', repoTravado: true }, titulo: 'card' });
  writeFileSync(join(p.cwd, 'm.txt'), '1\n');
  const mainAntes = git(origem, 'rev-parse', 'main');
  const r = await cl.mandarNaPadrao({ conversa: CONVERSA, cliente: { esteira: { donosMain: ['gustavocardoso'], orgsBarradas: ['AcmeLabs'] } } });
  assert.deepEqual(r, { erro: 'Este repo não aceita envio direto na main.' });
  assert.equal(git(origem, 'rev-parse', 'main'), mainAntes); assert.equal(gh.length, 0);
});

test('mandarNaPadrao: barred org repo refused before any push', async (t) => {
  const { origem, cl } = entrega(t, { extra: { verificarDestino: async () => ({ ok: true, slug: 'AcmeLabs/crm' }) } });
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm', slug: 'AcmeLabs/crm' }, titulo: 'card' });
  writeFileSync(join(p.cwd, 'm.txt'), '1\n');
  const mainAntes = git(origem, 'rev-parse', 'main');
  const r = await cl.mandarNaPadrao({ conversa: CONVERSA, cliente: { esteira: { donosMain: ['gustavocardoso'], orgsBarradas: ['AcmeLabs'] } } });
  assert.match(r.erro, /não aceita envio direto/);
  assert.equal(git(origem, 'rev-parse', 'main'), mainAntes);
});

test('mandarNaPadrao: gustavocardoso/x → origin main gets commit and PR is closed', async (t) => {
  const url = 'https://github.com/gustavocardoso/crm/pull/3';
  const { origem, cl, gh } = entrega(t, { lista: `${url}\n` });
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm', slug: 'gustavocardoso/crm' }, titulo: 'card' });
  writeFileSync(join(p.cwd, 'm.txt'), '1\n');
  const r = await cl.mandarNaPadrao({ conversa: CONVERSA, cliente: { esteira: { donosMain: ['gustavocardoso'], orgsBarradas: ['AcmeLabs'] } }, resumo: 'Add m' });
  assert.equal(r.main, 'main'); assert.equal(r.commit, git(origem, 'rev-parse', '--short=7', 'main'));
  assert.equal(r.commitInteiro, git(origem, 'rev-parse', 'main')); assert.equal(r.commitInteiro.length, 40);
  assert.ok(git(origem, 'ls-tree', '--name-only', 'main').split('\n').includes('m.txt'));
  const [fechar] = comando(gh, 'pr', 'close');
  assert.equal(fechar[2], url); assert.equal(fechar[fechar.indexOf('--comment') + 1], 'Merged by push to main.');
  assert.equal(comando(gh, 'pr', 'create').length, 0);
});

// GitHub marks the PR merged by itself when its commits reach main, then `gh pr close` refuses: not a failure.
test('mandarNaPadrao: PR GitHub already closed alone becomes no notice; still open one does', async (t) => {
  const url = 'https://github.com/gustavocardoso/crm/pull/3', recusa = { status: 1, stdout: '', stderr: "X Pull request gustavocardoso/crm#3 (card) can't be closed because it was already merged" };
  for (const [state, aviso] of [['MERGED', false], ['CLOSED', false], ['OPEN', true], [null, true]]) {
    const { cl } = entrega(t, { lista: `${url}\n`, saida: { 'pr close': recusa, 'pr view': state ? { status: 0, stdout: JSON.stringify({ state }), stderr: '' } : { status: 1, stdout: '', stderr: 'rede caiu' } } });
    const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm', slug: 'gustavocardoso/crm' }, titulo: 'card' });
    writeFileSync(join(p.cwd, 'm.txt'), '1\n');
    const r = await cl.mandarNaPadrao({ conversa: CONVERSA, cliente: { esteira: { donosMain: ['gustavocardoso'], orgsBarradas: [] } }, resumo: 'Add m' });
    assert.equal(r.erro, undefined); assert.equal(/não consegui fechar a PR/.test(r.aviso ?? ''), aviso, String(state));
  }
});

// Final review, M5: a card in pr-pronta stopped 7 days loses the worktree in cleanup; Send to main recreates it by branch.
test('mandarNaPadrao: card worktree removed by cleanup returns by preparar and commit reaches main', async (t) => {
  let agora = Date.parse('2026-11-01T00:00:00Z');
  const { origem, cl } = entrega(t, { extra: { agora: () => agora } });
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm', slug: 'gustavocardoso/crm' }, titulo: 'card', card: 7 });
  assert.equal(cl.estadoDe(CONVERSA).card, 7);
  writeFileSync(join(p.cwd, 'm.txt'), '1\n');
  await cl.commitarCard({ conversa: CONVERSA, resumo: 'Add m' });
  agora += 8 * 86_400_000;
  assert.deepEqual(await cl.limparParadas(), [p.cwd]);
  assert.ok(!existsSync(p.cwd));
  assert.equal(cl.estadoDe(CONVERSA).card, 7, 'a marca do card sobrevive à limpeza');
  const r = await cl.mandarNaPadrao({ conversa: CONVERSA, cliente: { esteira: { donosMain: ['gustavocardoso'], orgsBarradas: [] } } });
  assert.equal(r.erro, undefined);
  assert.equal(r.main, 'main');
  assert.ok(git(origem, 'ls-tree', '--name-only', 'main').split('\n').includes('m.txt'));
});

test('card conflicting with main: trazerPadrao leaves merge open, marker does not become commit, and resolved reaches main', async (t) => {
  const { origem, cl } = entrega(t), tmp = join(origem, '..');
  const CLIENTE = { esteira: { donosMain: ['gustavocardoso'], orgsBarradas: [] } };
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm', slug: 'gustavocardoso/crm' }, titulo: 'card' });
  writeFileSync(join(p.cwd, 'm.txt'), 'do card\n');
  await cl.commitarCard({ conversa: CONVERSA, resumo: 'Add m' });
  assert.deepEqual(await cl.trazerPadrao({ conversa: CONVERSA }), { conflitos: [] }, 'sem conflito não mexe');
  const outro = join(tmp, 'outro'); git(tmp, 'clone', '-q', origem, outro);
  const empurrar = (texto) => {
    writeFileSync(join(outro, 'm.txt'), texto); git(outro, 'add', '-A');
    git(outro, '-c', 'user.name=x', '-c', 'user.email=x@x', 'commit', '-q', '-m', 'm da main'); git(outro, 'push', '-q', 'origin', 'HEAD:main');
  };
  writeFileSync(join(outro, 'so-da-main.txt'), 'x\n'); empurrar('da main\n');
  const r = await cl.mandarNaPadrao({ conversa: CONVERSA, cliente: CLIENTE });
  assert.equal(r.conflito, true); assert.match(r.erro, /conflita/);
  assert.equal(git(p.cwd, 'status', '--porcelain'), '', 'a tentativa não deixa nada pela metade');
  assert.deepEqual(await cl.trazerPadrao({ conversa: CONVERSA }), { conflitos: ['m.txt'] });
  assert.match(readFileSync(join(p.cwd, 'm.txt'), 'utf8'), /<<<<<<</);
  assert.deepEqual(await cl.commitarCard({ conversa: CONVERSA, resumo: 'Join main' }), { mudou: false, conflitos: ['m.txt'] });
  assert.deepEqual(await cl.trazerPadrao({ conversa: CONVERSA }), { conflitos: ['m.txt'] }, 'a junção aberta segue a mesma');
  // Solved the card's way: nothing changes in index, and the join closes anyway.
  writeFileSync(join(p.cwd, 'm.txt'), 'do card\n');
  assert.equal((await cl.commitarCard({ conversa: CONVERSA, resumo: 'Join main' })).mudou, true);
  // Whoever reviews reads the card against the new main: what came from it is not in the diff.
  const diff = join(tmp, 'card.patch');
  assert.deepEqual(await cl.diffDoCard({ conversa: CONVERSA, arquivo: diff }), { ok: true });
  assert.match(readFileSync(diff, 'utf8'), /m\.txt/); assert.doesNotMatch(readFileSync(diff, 'utf8'), /so-da-main/);
  // Main moves again in another file: rebase would trip on the already solved conflict; the join passes.
  writeFileSync(join(outro, 'n.txt'), 'n\n'); empurrar('da main\n');
  const fim = await cl.mandarNaPadrao({ conversa: CONVERSA, cliente: CLIENTE });
  assert.equal(fim.erro, undefined, JSON.stringify(fim)); assert.equal(fim.main, 'main');
  assert.equal(git(origem, 'show', 'main:m.txt'), 'do card');
  assert.ok(git(origem, 'ls-tree', '--name-only', 'main').split('\n').includes('n.txt'));
});

test('conflitoComPadrao: merges clean, conflicts, main out of reach; nothing changes in the card folder, and it holds without the worktree', async (t) => {
  const { origem, cl } = entrega(t), tmp = join(origem, '..');
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm', slug: 'gustavocardoso/crm' }, titulo: 'card' });
  writeFileSync(join(p.cwd, 'm.txt'), 'do card\n');
  await cl.commitarCard({ conversa: CONVERSA, resumo: 'Add m' });
  const commit = git(p.cwd, 'rev-parse', 'HEAD'), ler = () => cl.conflitoComPadrao({ conversa: CONVERSA, commit });
  const outro = join(tmp, 'outro'); git(tmp, 'clone', '-q', origem, outro);
  const empurrar = (nome, texto) => {
    writeFileSync(join(outro, nome), texto); git(outro, 'add', '-A');
    git(outro, '-c', 'user.name=x', '-c', 'user.email=x@x', 'commit', '-q', '-m', nome); git(outro, 'push', '-q', 'origin', 'HEAD:main');
    return git(outro, 'rev-parse', 'HEAD');
  };
  let main = empurrar('n.txt', 'n\n');
  assert.deepEqual(await ler(), { estado: 'limpo', main, arquivos: [] });
  main = empurrar('m.txt', 'da main\n');
  writeFileSync(join(p.cwd, 'solto.txt'), 'x\n');
  assert.deepEqual(await ler(), { estado: 'conflito', main, arquivos: ['m.txt'] });
  assert.equal(git(p.cwd, 'rev-parse', 'HEAD'), commit);
  assert.equal(git(p.cwd, 'status', '--porcelain'), '?? solto.txt'); assert.equal(readFileSync(join(p.cwd, 'm.txt'), 'utf8'), 'do card\n');
  assert.equal((await cl.conflitoComPadrao({ conversa: CONVERSA, commit: 'd'.repeat(40) })).estado, 'nao-sei', 'commit que não existe aqui');
  assert.equal((await cl.conflitoComPadrao({ conversa: CONVERSA, commit: null })).estado, 'nao-sei');
  rmSync(p.cwd, { recursive: true, force: true });
  assert.equal((await ler()).estado, 'conflito', 'a pasta do card já foi limpa');
  rmSync(origem, { recursive: true, force: true });
  assert.deepEqual(await ler(), { estado: 'nao-sei', main: null, arquivos: [] });
});

test('soOCommit: only a card folder with nothing beyond the commit; changes, new files and later commits do not count', async (t) => {
  const { cl } = entrega(t);
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm', slug: 'gustavocardoso/crm' }, titulo: 'card' });
  writeFileSync(join(p.cwd, 'm.txt'), 'do card\n');
  await cl.commitarCard({ conversa: CONVERSA, resumo: 'Add m' });
  const commit = git(p.cwd, 'rev-parse', 'HEAD'), ler = () => cl.soOCommit({ conversa: CONVERSA, commit });
  assert.equal(await ler(), true);
  writeFileSync(join(p.cwd, 'solto.txt'), 'x'); assert.equal(await ler(), false, 'arquivo novo');
  rmSync(join(p.cwd, 'solto.txt'));
  writeFileSync(join(p.cwd, 'm.txt'), 'outra\n'); assert.equal(await ler(), false, 'mudança sem commit');
  await cl.commitarCard({ conversa: CONVERSA, resumo: 'Change m' });
  assert.equal(await ler(), false, 'commit depois do conferido');
  rmSync(p.cwd, { recursive: true, force: true });
  assert.equal(await ler(), false, 'a pasta foi limpa, a branch continua na frente');
});

test('soOCommit: a loose root image that the commit leaves out does not block the send; any other new file does', async (t) => {
  const { cl } = entrega(t);
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm', slug: 'gustavocardoso/crm' }, titulo: 'card' });
  writeFileSync(join(p.cwd, 'm.txt'), 'do card\n');
  writeFileSync(join(p.cwd, 'tela.png'), 'x');
  await cl.commitarCard({ conversa: CONVERSA, resumo: 'Add m' });
  const commit = git(p.cwd, 'rev-parse', 'HEAD'), ler = () => cl.soOCommit({ conversa: CONVERSA, commit });
  assert.equal(await ler(), true);
  mkdirSync(join(p.cwd, 'public')); writeFileSync(join(p.cwd, 'public', 'og.png'), 'x');
  assert.equal(await ler(), false, 'imagem em subpasta entraria na PR');
  rmSync(join(p.cwd, 'public'), { recursive: true });
  cl.escolherNavegador({ conversa: CONVERSA, id: 'nenhum' });
  assert.equal(await ler(), false, 'sem navegador o commit levaria a imagem');
});

test('mandarNaPadrao: push refused on main returns { erro }, without draft PR', async (t) => {
  const { origem, cl, gh } = entrega(t);
  writeFileSync(join(origem, 'hooks', 'pre-receive'), '#!/bin/sh\nwhile read o n ref; do\n  if [ "$ref" = "refs/heads/main" ]; then echo "main protegida" >&2; exit 1; fi\ndone\nexit 0\n', { mode: 0o755 });
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm', slug: 'gustavocardoso/crm' }, titulo: 'card' });
  writeFileSync(join(p.cwd, 'm.txt'), '1\n');
  const r = await cl.mandarNaPadrao({ conversa: CONVERSA, cliente: { esteira: { donosMain: ['gustavocardoso'], orgsBarradas: [] } } });
  assert.match(r.erro, /recusou/); assert.equal(r.main, undefined);
  assert.equal(comando(gh, 'pr', 'create').length, 0); assert.equal(comando(gh, 'pr', 'close').length, 0);
});

test('mandarNaPadrao: refused after main moved, the card goes back to the commit of its PR: the next send works, and so does another delivery', async (t) => {
  const { origem, cl, c } = entrega(t), CLIENTE_DA_MAIN = { esteira: { donosMain: ['gustavocardoso'], orgsBarradas: [] } };
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm', slug: 'gustavocardoso/crm' }, titulo: 'card' });
  writeFileSync(join(p.cwd, 'm.txt'), '1\n');
  await cl.commitarCard({ conversa: CONVERSA, resumo: 'Add m' });
  assert.ok((await cl.entregarCard({ conversa: CONVERSA, titulo: 'card', corpo: 'x' })).pr);
  const daPR = git(p.cwd, 'rev-parse', 'HEAD'), outro = join(c.tmp, 'outro-main');
  git(c.tmp, 'clone', '-q', origem, outro); git(outro, 'config', 'user.email', 'o@x.invalid'); git(outro, 'config', 'user.name', 'o'); git(outro, 'config', 'commit.gpgsign', 'false');
  writeFileSync(join(outro, 'n.txt'), 'n\n'); git(outro, 'add', '-A'); git(outro, 'commit', '-q', '-m', 'main moves'); git(outro, 'push', '-q', 'origin', 'main');
  const hook = join(origem, 'hooks', 'pre-receive'), recusar = () => writeFileSync(hook, '#!/bin/sh\necho "fora do ar" >&2; exit 1\n', { mode: 0o755 });
  recusar();
  assert.match((await cl.mandarNaPadrao({ conversa: CONVERSA, cliente: CLIENTE_DA_MAIN })).erro, /recusou/);
  rmSync(hook);
  assert.equal(git(p.cwd, 'rev-parse', 'HEAD'), daPR); assert.equal(git(p.cwd, 'rev-parse', '--abbrev-ref', 'HEAD'), p.branch); assert.equal(git(p.cwd, 'status', '--porcelain'), '');
  assert.equal(await cl.soOCommit({ conversa: CONVERSA, commit: daPR }), true);
  // Another round of the Dev into the same PR is not refused as a branch that moved.
  writeFileSync(join(p.cwd, 'm.txt'), '2\n'); await cl.commitarCard({ conversa: CONVERSA, resumo: 'Change m' });
  assert.ok((await cl.entregarCard({ conversa: CONVERSA, titulo: 'card', corpo: 'x' })).pr);
  assert.equal((await cl.mandarNaPadrao({ conversa: CONVERSA, cliente: CLIENTE_DA_MAIN })).main, 'main');
  assert.equal(git(origem, 'show', 'main:m.txt'), '2'); assert.equal(git(origem, 'show', 'main:n.txt'), 'n');
});

test('entregarCard on brain: uses brain origin, without gate or merge', async (t) => {
  const c = tudo(t);
  const origem = join(c.tmp, 'brain-origin.git'); mkdirSync(origem); git(origem, 'init', '-q', '--bare', '-b', 'main');
  git(c.raiz, 'remote', 'add', 'origin', origem); git(c.raiz, 'push', '-q', 'origin', 'feat/vps');
  const gh = []; let portaoChamado = 0;
  const exe = async (cmd, args, o) => cmd === 'gh' ? (gh.push(args), { status: 0, stdout: args[1] === 'list' ? '' : 'https://github.com/gustavocardoso/gustavo-brain/pull/5\n', stderr: '' }) : executar(cmd, args, o);
  const cl = criarCiclo({ raiz: c.raiz, reposDir: c.reposDir, executar: exe, portao: async () => { portaoChamado++; return { ok: true }; }, verificarDestino: async () => ({ ok: true, slug: 'gustavocardoso/gustavo-brain' }) });
  const p = await cl.preparar({ conversa: CONVERSA, repo: null, titulo: 'card do brain' });
  writeFileSync(join(p.cwd, 'm.txt'), '1\n');
  const antes = git(c.raiz, 'rev-parse', 'HEAD');
  const r = await cl.entregarCard({ conversa: CONVERSA, titulo: 'Add m', corpo: 'corpo' });
  assert.equal(r.pr, 'https://github.com/gustavocardoso/gustavo-brain/pull/5', JSON.stringify(r));
  assert.equal(portaoChamado, 0);
  assert.equal(git(c.raiz, 'rev-parse', 'HEAD'), antes, 'o checkout do brain não recebeu junção');
  assert.ok(git(origem, 'ls-tree', '--name-only', p.branch).split('\n').includes('m.txt'));
  const [criar] = comando(gh, 'pr', 'create'); assert.ok(!criar.includes('--draft'));
});

test('entregarCard: merged prAberta is dropped and new PR opened; open one is reused', async (t) => {
  const saida = {};
  const { cl, gh } = entrega(t, { saida });
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm', slug: 'gustavocardoso/crm' }, titulo: 'card' });
  writeFileSync(join(p.cwd, 'm.txt'), '1\n');
  assert.deepEqual(await cl.entregarCard({ conversa: CONVERSA, titulo: 'a', corpo: 'b' }), { pr: URL_PR });
  // PR still open: reused with edit, without new create.
  saida['pr view'] = { status: 0, stdout: '{"state":"OPEN"}', stderr: '' };
  writeFileSync(join(p.cwd, 'n.txt'), '2\n');
  assert.deepEqual(await cl.entregarCard({ conversa: CONVERSA, titulo: 'a', corpo: 'c' }), { pr: URL_PR });
  assert.equal(comando(gh, 'pr', 'create').length, 1); assert.equal(comando(gh, 'pr', 'edit').length, 1);
  // Merged PR: discarded, new PR created.
  saida['pr view'] = { status: 0, stdout: '{"state":"MERGED"}', stderr: '' };
  const nova = 'https://github.com/gustavocardoso/crm/pull/12';
  saida['pr create'] = { status: 0, stdout: `${nova}\n`, stderr: '' };
  writeFileSync(join(p.cwd, 'o.txt'), '3\n');
  assert.deepEqual(await cl.entregarCard({ conversa: CONVERSA, titulo: 'a', corpo: 'd' }), { pr: nova });
  assert.equal(comando(gh, 'pr', 'create').length, 2);
  assert.equal(cl.estadoDe(CONVERSA).prAberta, nova);
});

test('salvarWip: commits work as "WIP: <title>" without pushing, and worktree stays clean', async (t) => {
  const { origem, cl } = entrega(t);
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm', slug: 'gustavocardoso/crm' }, titulo: 'card' });
  assert.deepEqual(await cl.salvarWip({ conversa: CONVERSA, titulo: 'Botão de exportar' }), { mudou: false });
  writeFileSync(join(p.cwd, 'm.txt'), '1\n');
  const r = await cl.salvarWip({ conversa: CONVERSA, titulo: 'Export button for the report' });
  assert.equal(r.mudou, true); assert.equal(r.commit, git(p.cwd, 'rev-parse', '--short=7', 'HEAD'));
  assert.equal(git(p.cwd, 'log', '-1', '--format=%s'), 'WIP: Export button for the report');
  assert.equal(git(p.cwd, 'status', '--porcelain'), '');
  assert.equal(git(origem, 'branch', '--list', p.branch), '');
});

test('limparParadas stores loose work before removing worktree: stopped Dev finds work on branch, and its return counts as change', async (t) => {
  let agora = Date.parse('2026-11-01T00:00:00Z');
  const { cl, origem } = entrega(t, { extra: { agora: () => agora } });
  const repo = { nome: 'crm', slug: 'gustavocardoso/crm' };
  const p = await cl.preparar({ conversa: CONVERSA, repo, titulo: 'card', card: 7, etapa: 'dev' });
  writeFileSync(join(p.cwd, '.gitignore'), '.env\n'); writeFileSync(join(p.cwd, '.env'), 'CHAVE=segredo\n'); writeFileSync(join(p.cwd, 'horas.txt'), 'trabalho\n');
  agora += 8 * 86_400_000;
  assert.deepEqual(await cl.limparParadas(), [p.cwd]);
  assert.ok(!existsSync(p.cwd));
  const volta = await cl.preparar({ conversa: CONVERSA, repo, card: 7, etapa: 'dev' });
  assert.equal(readFileSync(join(volta.cwd, 'horas.txt'), 'utf8').trim(), 'trabalho');
  assert.ok(!git(volta.cwd, 'ls-tree', '-r', '--name-only', 'HEAD').split('\n').includes('.env'), 'o que o git ignora não vira commit');
  assert.equal(git(origem, 'branch', '--list', p.branch), '', 'nada foi empurrado');
  // The resumed Dev touches nothing else: the round counts as change, else the pipeline would take the request as only answered.
  assert.equal((await cl.commitarCard({ conversa: CONVERSA, resumo: 'x' })).mudou, true);
  assert.equal((await cl.commitarCard({ conversa: CONVERSA, resumo: 'x' })).mudou, false, 'uma vez só');
});

test('limparParadas: what QA or Review left goes to stash, not to branch that passed check', async (t) => {
  let agora = Date.parse('2026-11-01T00:00:00Z');
  const { cl } = entrega(t, { extra: { agora: () => agora } });
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm', slug: 'gustavocardoso/crm' }, titulo: 'card', card: 7, etapa: 'qa' });
  const antes = git(p.cwd, 'rev-parse', 'HEAD'), principal = cl.estadoDe(CONVERSA).principal;
  writeFileSync(join(p.cwd, 'sonda-do-qa.mjs'), '1\n');
  agora += 8 * 86_400_000;
  assert.deepEqual(await cl.limparParadas(), [p.cwd]);
  assert.equal(git(principal, 'rev-parse', p.branch), antes);
  assert.match(git(principal, 'stash', 'list'), /card 7 qa/);
});

test('limparParadas: unable to store (unresolved conflict, missing git identity), worktree stays', async (t) => {
  let agora = Date.parse('2026-11-01T00:00:00Z');
  const { cl, c, clonar, outro } = entrega(t, { extra: { agora: () => agora } });
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm', slug: 'gustavocardoso/crm' }, titulo: 'card', card: 7, etapa: 'dev' });
  writeFileSync(join(p.cwd, 'a.txt'), 'do card\n'); await cl.commitarCard({ conversa: CONVERSA, resumo: 'a' });
  clonar(); writeFileSync(join(outro, 'a.txt'), 'da main\n'); git(outro, 'commit', '-qam', 'a'); git(outro, 'push', '-q', 'origin', 'main');
  assert.deepEqual((await cl.trazerPadrao({ conversa: CONVERSA })).conflitos, ['a.txt']);
  agora += 8 * 86_400_000;
  assert.deepEqual(await cl.limparParadas(), [], 'marcador de conflito não vira commit');
  writeFileSync(join(p.cwd, 'a.txt'), 'os dois\n'); writeFileSync(join(p.cwd, 'horas.txt'), 'trabalho\n');
  rmSync(join(c.raiz, 'config', 'identidade-git.json'));
  assert.deepEqual(await cl.limparParadas(), []);
  assert.ok(existsSync(join(p.cwd, 'horas.txt')));
  assert.equal(cl.estadoDe(CONVERSA).worktree, p.cwd);
});

test('entregarCard: worktree 7-day cleanup removed returns from branch, and PR opens', async (t) => {
  let agora = Date.parse('2026-11-01T00:00:00Z');
  const { cl, origem } = entrega(t, { extra: { agora: () => agora } });
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm', slug: 'gustavocardoso/crm' }, titulo: 'card', card: 7, etapa: 'dev' });
  writeFileSync(join(p.cwd, 'm.txt'), '1\n');
  await cl.commitarCard({ conversa: CONVERSA, resumo: 'Add m' });
  agora += 8 * 86_400_000;
  assert.deepEqual(await cl.limparParadas(), [p.cwd]);
  const r = await cl.entregarCard({ conversa: CONVERSA, titulo: 'Add m', corpo: 'x' });
  assert.equal(r.pr, URL_PR, r.erro);
  assert.match(git(origem, 'ls-tree', '--name-only', p.branch), /m\.txt/);
  assert.match((await cl.entregarCard({ conversa: '99999999-8a52-4b7e-9d3a-1c2b3a4d5e6f', titulo: 'x', corpo: '' })).erro, /worktree/);
});

test('without gh installed, or login: says what to do, instead of "spawn gh ENOENT"; who only queries PR gets null', async (t) => {
  const semGh = async (cmd, args, o) => { if (cmd === 'gh') throw Object.assign(new Error('spawn gh ENOENT'), { code: 'ENOENT' }); return executar(cmd, args, o); };
  const { cl } = pessoal(t, { executar: semGh });
  assert.match((await cl.alcancaRepo('gustavocardoso/crm')).dica, /GitHub CLI[\s\S]*gh auth login/);
  assert.equal(await cl.estadoDaPR(URL_PR), null);
  assert.equal(await cl.mergeDaPR(URL_PR), null);
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm', slug: 'gustavocardoso/crm' }, titulo: 'card', card: 7 });
  writeFileSync(join(p.cwd, 'm.txt'), '1\n');
  const r = await cl.entregarCard({ conversa: CONVERSA, titulo: 'Add m', corpo: 'x' });
  assert.match(r.erro, /GitHub CLI/); assert.doesNotMatch(r.erro, /ENOENT/);
  const semLogin = async (cmd, args, o) => (cmd === 'gh' ? { status: 4, stdout: '', stderr: 'To get started with GitHub CLI, please run:  gh auth login' } : executar(cmd, args, o));
  assert.match((await pessoal(t, { executar: semLogin }).cl.alcancaRepo('gustavocardoso/crm')).dica, /gh auth login/);
  const naoAcha = async (cmd, args, o) => (cmd === 'gh' ? { status: 1, stdout: '', stderr: 'HTTP 404' } : executar(cmd, args, o));
  assert.deepEqual(await pessoal(t, { executar: naoAcha }).cl.alcancaRepo('gustavocardoso/crm'), { erro: 'HTTP 404' });
});

test('entrouNaPadrao: says commit when card branch is on origin main; outside it, null; without reaching origin, throws', async (t) => {
  const { cl, origem } = entrega(t);
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm', slug: 'gustavocardoso/crm' }, titulo: 'card', card: 7 });
  writeFileSync(join(p.cwd, 'm.txt'), '1\n');
  await cl.entregarCard({ conversa: CONVERSA, titulo: 'Add m', corpo: 'x' });
  assert.equal(await cl.entrouNaPadrao({ conversa: CONVERSA }), null);
  const head = git(p.cwd, 'rev-parse', 'HEAD');
  git(origem, 'update-ref', 'refs/heads/main', head);
  assert.deepEqual(await cl.entrouNaPadrao({ conversa: CONVERSA }), { commit: head, main: 'main' });
  assert.equal(await cl.entrouNaPadrao({ conversa: '99999999-8a52-4b7e-9d3a-1c2b3a4d5e6f' }), null);
  rmSync(origem, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 });
  await assert.rejects(cl.entrouNaPadrao({ conversa: CONVERSA }));
});

test('conversation state: atomic write, by file swap, without truncating in-use or leaving leftover', async (t) => {
  const { cl, c } = entrega(t);
  await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm', slug: 'gustavocardoso/crm' }, titulo: 'card', card: 7 });
  const pasta = pastaClaudeCode(c.raiz), arquivo = join(pasta, `${CONVERSA}.json`);
  const antes = statSync(arquivo, { bigint: true }).ino;
  await cl.preparar({ conversa: CONVERSA, etapa: 'dev' });
  assert.notEqual(statSync(arquivo, { bigint: true }).ino, antes, 'o arquivo novo entrou no lugar do antigo, inteiro');
  assert.equal(JSON.parse(readFileSync(arquivo, 'utf8')).etapa, 'dev');
  assert.deepEqual(readdirSync(pasta).filter((n) => /tmp/.test(n)), []);
});
