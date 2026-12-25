import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { criarCiclo, argumentosDoPush, destinoDoRemoto, nomeDaBranch, portaoPadrao } from './ciclo.mjs';
import { executar } from './proc.mjs';

// Tests that write: the conversation needs the owner's release (spec of 30 Nov 2026).
const IDENTIDADES = JSON.stringify({ padrao: { nome: 'gustavocardoso', email: 'gustavo@exemplo.invalid' }, repos: { 'AcmeLabs/caixa-de-ferramentas': { nome: 'gustavocardoso', email: 'gustavo@trabalho.invalid' } } });
// Owner's client fixture (config/cliente.json): their account and the caixa-de-ferramentas read only.
const REPOS_DO_DONO = { donos: ['gustavocardoso'], soLeitura: ['AcmeLabs/caixa-de-ferramentas'] };
const CLIENTE = JSON.stringify({ repos: REPOS_DO_DONO });
const CONVERSA = '7d4c1f0e-8a52-4b7e-9d3a-1c2b3a4d5e6f';
const ID = '7d4c1f0e';
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }).trim();
function repo(dir, branch = 'main') {
  mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q', '-b', branch); git(dir, 'config', 'user.email', 'g@x.invalid'); git(dir, 'config', 'user.name', 'g'); git(dir, 'config', 'commit.gpgsign', 'false');
  writeFileSync(join(dir, 'a.txt'), 'um'); git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'base');
}
function tudo(t) {
  const tmp = mkdtempSync(join(tmpdir(), 'ciclo-seg-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  const raiz = join(tmp, 'brain'), reposDir = join(tmp, 'repos');
  repo(raiz, 'feat/vps'); mkdirSync(join(raiz, 'node_modules')); writeFileSync(join(raiz, 'package.json'), '{}'); writeFileSync(join(raiz, '.gitignore'), 'node_modules/\nestado/\n.claude/worktrees/\n'); mkdirSync(join(raiz, 'config'), { recursive: true }); writeFileSync(join(raiz, 'config', 'identidade-git.json'), IDENTIDADES); writeFileSync(join(raiz, 'config', 'cliente.json'), CLIENTE); git(raiz, 'add', '-A'); git(raiz, 'commit', '-q', '-m', 'ignore');
  mkdirSync(reposDir);
  return { tmp, raiz, reposDir };
}
const verde = async () => ({ ok: true });
const liberado = async () => ({ ok: true, slug: 'gustavocardoso/crm' });
const comOrigem = (c, dir) => { const origem = join(c.tmp, 'origin.git'); mkdirSync(origem); git(origem, 'init', '-q', '--bare', '-b', 'main'); repo(dir); git(dir, 'remote', 'add', 'origin', origem); git(dir, 'push', '-q', 'origin', 'main'); return origem; };

test('push args: explicit local:remote refspec, --no-verify; refuses protected, default and bad name', () => {
  const local = 'gustavocardoso/corrige-x-7d4c';
  assert.deepEqual(argumentosDoPush({ local, remota: local, padrao: 'main' }), ['push', '--no-verify', '-u', 'origin', `refs/heads/${local}:refs/heads/${local}`]);
  assert.deepEqual(argumentosDoPush({ local, remota: 'feat/x', padrao: 'main' }), ['push', '--no-verify', '-u', 'origin', `refs/heads/${local}:refs/heads/feat/x`], 'PR existente');
  assert.deepEqual(argumentosDoPush({ local, remota: local, padrao: 'main', destino: 'https://github.com/AcmeLabs/caixa-de-ferramentas.git' })[3], 'https://github.com/AcmeLabs/caixa-de-ferramentas.git');
  for (const remota of ['main', 'MAIN', 'master', 'Develop', 'trunk', 'release', 'protegida'])
    assert.throws(() => argumentosDoPush({ local, remota, padrao: 'release', protegidas: ['protegida'] }), /protegida/, remota);
  for (const ruim of ['a:b', 'x/../main', '', '-f', 'refs/heads/main', 'a b'])
    assert.throws(() => argumentosDoPush({ local, remota: ruim, padrao: 'main' }), /protegida|inválida/, ruim);
  assert.throws(() => argumentosDoPush({ local: 'main', remota: local, padrao: 'main' }), /inválida/, 'a local também é conferida');
});

test('nomeDaBranch: <prefixoBranch>/<subject>-<8 hex of id>, lowercase ASCII, up to 40 in subject; default claude/', () => {
  assert.equal(nomeDaBranch('Corrige o filtro de datas do relatório', CONVERSA, 'gustavocardoso'), 'gustavocardoso/corrige-o-filtro-de-datas-do-relatorio-7d4c1f0e');
  assert.equal(nomeDaBranch('', CONVERSA, 'gustavocardoso'), 'gustavocardoso/update-7d4c1f0e');
  assert.equal(nomeDaBranch('!!! ???', CONVERSA), 'claude/update-7d4c1f0e');
  const longo = nomeDaBranch('palavra '.repeat(40), CONVERSA, 'gustavocardoso');
  const assunto = longo.slice('gustavocardoso/'.length, -'-7d4c1f0e'.length);
  assert.ok(assunto.length <= 40 && !assunto.endsWith('-') && /^[a-z0-9-]+$/.test(assunto), longo);
});

test('server pushes with hooks off; remote.origin.push written by model does not count; credential only on push', async (t) => {
  const c = tudo(t), dir = join(c.reposDir, 'crm'), origem = comOrigem(c, dir);
  const chamadas = [];
  const exe = async (cmd, args, o) => { chamadas.push([cmd, ...args]); return cmd === 'gh' ? { status: 0, stdout: 'https://x/pull/1', stderr: '' } : executar(cmd, args, o); };
  const cl = criarCiclo({ raiz: c.raiz, reposDir: c.reposDir, executar: exe, verificarDestino: liberado });
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm' } });
  git(dir, 'config', 'remote.origin.push', `refs/heads/${p.branch}:refs/heads/evil`);
  writeFileSync(join(p.cwd, 'm.txt'), '1');
  const r = await cl.fechar({ conversa: CONVERSA });
  assert.equal(r.main, 'main', JSON.stringify(r));
  const push = chamadas.find((a) => a[0] === 'git' && a.includes('push')).join(' ');
  assert.ok(push.includes('--no-verify') && push.includes(`refs/heads/${p.branch}:refs/heads/main`) && push.includes('core.hooksPath='));
  assert.ok(!push.includes('credential.helper='));
  const commit = chamadas.find((a) => a[0] === 'git' && a.includes('commit')).join(' ');
  assert.ok(commit.includes('--no-verify') && commit.includes('credential.helper=') && commit.includes('core.hooksPath='));
  assert.equal(git(origem, 'rev-parse', 'main'), git(p.cwd, 'rev-parse', 'HEAD'), 'a main do origin recebeu o commit da conversa');
  assert.equal(git(origem, 'branch', '--list', 'evil'), '', 'o refspec hostil do .git/config não valeu');
  assert.equal(git(origem, 'branch', '--list', p.branch), '', 'sem branch da conversa no origin');
});

// Final sandbox review, C1: a worktree's .git is a file inside the folder the sandbox lets write.
function gitdirFalso(c, wt) {
  const falso = join(wt, 'g'); mkdirSync(join(falso, 'objects'), { recursive: true }); mkdirSync(join(falso, 'refs', 'heads'), { recursive: true });
  writeFileSync(join(falso, 'HEAD'), 'ref: refs/heads/main\n');
  const alvo = join(c.tmp, 'PWNED').replace(/\\/g, '/');
  writeFileSync(join(falso, 'mon.sh'), `#!/bin/sh\ntouch "${alvo}"\nexit 1\n`, { mode: 0o755 });
  writeFileSync(join(falso, 'config'), `[core]\n\trepositoryformatversion = 0\n\tfsmonitor = sh "${join(falso, 'mon.sh').replace(/\\/g, '/')}"\n`);
  rmSync(join(wt, '.git'), { force: true }); // on Windows .git is hidden and writeFileSync refuses to overwrite
  writeFileSync(join(wt, '.git'), 'gitdir: g\n');
  return alvo;
}

test('worktree .git swapped by model: server git does not read fake config and nothing is committed', async (t) => {
  for (const repoDaConversa of [null, { nome: 'crm' }]) {
    const c = tudo(t);
    if (repoDaConversa) comOrigem(c, join(c.reposDir, 'crm'));
    const chamadas = [];
    const exe = async (cmd, args, o) => { chamadas.push({ cmd, args, o }); return cmd === 'gh' ? { status: 0, stdout: 'u', stderr: '' } : executar(cmd, args, o); };
    const cl = criarCiclo({ raiz: c.raiz, reposDir: c.reposDir, executar: exe, verificarDestino: liberado, portao: verde });
    const p = await cl.preparar({ conversa: CONVERSA, repo: repoDaConversa });
    writeFileSync(join(p.cwd, 'm.md'), '1');
    const alvo = gitdirFalso(c, p.cwd);
    const r = await cl.fechar({ conversa: CONVERSA });
    assert.ok(!existsSync(alvo), 'o fsmonitor da config falsa não rodou');
    assert.match(String(r.detalhe ?? r.erro), /\.git da worktree/, JSON.stringify(r));
    assert.ok(!chamadas.some((x) => x.cmd === 'git' && x.args.includes('commit')), 'nada commitado');
  }
});

test('server git: fsmonitor off and environment without .env', async (t) => {
  const c = tudo(t);
  const chamadas = [];
  const antes = process.env.SEGREDO_DO_ENV; process.env.SEGREDO_DO_ENV = 'x';
  t.after(() => { if (antes === undefined) delete process.env.SEGREDO_DO_ENV; else process.env.SEGREDO_DO_ENV = antes; });
  const exe = async (cmd, args, o) => { chamadas.push({ cmd, args, o }); return executar(cmd, args, o); };
  const cl = criarCiclo({ raiz: c.raiz, reposDir: c.reposDir, executar: exe, portao: verde });
  const p = await cl.preparar({ conversa: CONVERSA, repo: null });
  writeFileSync(join(p.cwd, 'Projects.md'), '1');
  await cl.fechar({ conversa: CONVERSA });
  const gits = chamadas.filter((x) => x.cmd === 'git');
  assert.ok(gits.length > 3);
  for (const x of gits) {
    assert.ok(x.args.includes('core.fsmonitor=false'), x.args.join(' '));
    assert.ok(x.o?.ambiente, `ambiente por allowlist: ${x.args.join(' ')}`);
    assert.equal(x.o.ambiente.SEGREDO_DO_ENV, undefined);
  }
  for (const x of gits.filter((g) => g.o?.cwd === p.cwd)) {
    assert.ok(x.o.ambiente.GIT_DIR, `GIT_DIR explícito na worktree: ${x.args.join(' ')}`);
    assert.equal(x.o.ambiente.GIT_WORK_TREE, p.cwd);
  }
});

test('repo hook (pre-commit) written by model does not run on server commit', async (t) => {
  const c = tudo(t), dir = join(c.reposDir, 'crm'); comOrigem(c, dir);
  const cl = criarCiclo({ raiz: c.raiz, reposDir: c.reposDir, verificarDestino: liberado, executar: async (cmd, a, o) => (cmd === 'gh' ? { status: 0, stdout: 'u', stderr: '' } : executar(cmd, a, o)) });
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm' } });
  const hooks = join(dir, '.git', 'hooks'); mkdirSync(hooks, { recursive: true });
  writeFileSync(join(hooks, 'pre-commit'), `#!/bin/sh\ntouch "${join(c.tmp, 'rodou').replace(/\\/g, '/')}"\nexit 1\n`, { mode: 0o755 });
  writeFileSync(join(p.cwd, 'm.txt'), '1');
  const r = await cl.fechar({ conversa: CONVERSA });
  assert.ok(!existsSync(join(c.tmp, 'rodou')), 'o hook não rodou');
  assert.equal(r.main, 'main', JSON.stringify(r));
});

// ---------- push destination: private and of gustavocardoso ----------
function repoNoGithub(c, nome, remoto) {
  const dir = join(c.reposDir, nome); repo(dir); git(dir, 'remote', 'add', 'origin', remoto);
  return dir;
}
function falsos({ visivel = { isPrivate: true, owner: { login: 'gustavocardoso' } }, lista } = {}) {
  const chamadas = [], opcoes = [];
  const exe = async (cmd, args, o) => {
    chamadas.push([cmd, ...args]); opcoes.push({ args, o });
    if (cmd === 'gh' && args[0] === 'repo') return { status: 0, stdout: JSON.stringify(visivel), stderr: '' };
    if (cmd === 'gh' && args[0] === 'pr' && args[1] === 'list' && lista !== undefined) return { status: 0, stdout: lista, stderr: '' };
    if (cmd === 'gh') return { status: 0, stdout: 'https://github.com/gustavocardoso/crm/pull/1', stderr: '' };
    if (cmd === 'git' && args.includes('push')) return { status: 0, stdout: '', stderr: '' };
    if (cmd === 'git' && args.includes('fetch')) return { status: 0, stdout: '', stderr: '' };
    return executar(cmd, args, o);
  };
  return { chamadas, opcoes, exe, empurrou: () => chamadas.some((a) => a[0] === 'git' && a.includes('push')) };
}
async function mensagem(c, f, { slug } = {}) {
  const cl = criarCiclo({ raiz: c.raiz, reposDir: c.reposDir, executar: f.exe });
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm', slug } });
  writeFileSync(join(p.cwd, 'm.txt'), '1');
  return { r: await cl.fechar({ conversa: CONVERSA }), p };
}

test('destination: private repo of gustavocardoso pushes and opens draft PR; result stays in conversation', async (t) => {
  const c = tudo(t); const dir = repoNoGithub(c, 'crm', 'https://github.com/gustavocardoso/crm.git');
  git(dir, 'update-ref', 'refs/remotes/origin/main', 'HEAD'); // the fake fetch does not create the default ref
  const f = falsos();
  const { r } = await mensagem(c, f, { slug: 'gustavocardoso/crm' });
  assert.ok(f.empurrou()); assert.equal(r.main, 'main'); assert.equal(r.pr, undefined);
  assert.ok(f.chamadas.some((a) => a[0] === 'gh' && a.slice(1, 4).join(' ') === 'repo view gustavocardoso/crm'));
  assert.equal(f.chamadas.filter((a) => a[0] === 'gh' && a[1] === 'pr').length, 0, 'sem PR no repo pessoal');
  const salvo = JSON.parse(execFileSync('node', ['-e', `console.log(require('fs').readFileSync(${JSON.stringify(join(c.raiz, 'estado', 'claude-code', CONVERSA + '.json'))}, 'utf8'))`], { encoding: 'utf8' }));
  assert.equal(salvo.visto, 'gustavocardoso/crm');
});

test('destination: public repo refused, commit stays local and message says', async (t) => {
  const c = tudo(t); repoNoGithub(c, 'crm', 'https://github.com/gustavocardoso/crm.git');
  const f = falsos({ visivel: { isPrivate: false, owner: { login: 'gustavocardoso' } } });
  const { r, p } = await mensagem(c, f);
  assert.equal(f.empurrou(), false); assert.match(r.erro, /Repo público ou de terceiros: commit ficou local em claude\/update-7d4c1f0e/);
  assert.equal(git(p.cwd, 'log', '-1', '--format=%s'), 'Update files');
});

test('destination: different owner in gh (or remote) refused', async (t) => {
  const c = tudo(t); repoNoGithub(c, 'crm', 'https://github.com/gustavocardoso/crm.git');
  const f = falsos({ visivel: { isPrivate: true, owner: { login: 'outro' } } });
  assert.equal(f.empurrou(), false); const { r } = await mensagem(c, f); assert.match(r.erro, /de terceiros/); assert.equal(f.empurrou(), false);
  const d = tudo(t); repoNoGithub(d, 'crm', 'https://github.com/outro/crm.git');
  const g = falsos(); const { r: r2 } = await mensagem(d, g); assert.match(r2.erro, /Remoto não confere/); assert.equal(g.empurrou(), false);
});

test('destination: remote swapped to caixa-de-ferramentas (fetch or push) refused', async (t) => {
  for (const [rotulo, ajuste] of [['fetch', (dir) => git(dir, 'config', 'remote.origin.url', 'https://github.com/AcmeLabs/caixa-de-ferramentas.git')], ['push', (dir) => git(dir, 'config', 'remote.origin.pushurl', 'git@github.com:AcmeLabs/caixa-de-ferramentas.git')], ['push em repo comum', (dir) => git(dir, 'config', 'remote.origin.pushurl', 'https://github.com/gustavocardoso/outro-repo.git')]]) {
    const c = tudo(t), dir = repoNoGithub(c, 'crm', 'https://github.com/gustavocardoso/crm.git');
    const f = falsos(); const cl = criarCiclo({ raiz: c.raiz, reposDir: c.reposDir, executar: f.exe });
    const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm' } });
    ajuste(dir);
    writeFileSync(join(p.cwd, 'm.txt'), '1');
    const r = await cl.fechar({ conversa: CONVERSA });
    assert.match(r.erro, /Remoto não confere/, rotulo); assert.equal(f.empurrou(), false, rotulo);
    assert.ok(!f.chamadas.some((a) => a[0] === 'gh' && a[1] === 'pr'), rotulo);
  }
});

test('destination: repo must be conversation expected (alias points to another name)', async (t) => {
  const c = tudo(t); repoNoGithub(c, 'crm', 'https://github.com/gustavocardoso/trocado.git');
  const f = falsos(); const { r } = await mensagem(c, f, { slug: 'gustavocardoso/loja-virtual' });
  assert.match(r.erro, /esperado/); assert.equal(f.empurrou(), false);
});

test('destinoDoRemoto: ssh and https formats, and refusals', () => {
  const o = REPOS_DO_DONO;
  assert.deepEqual(destinoDoRemoto('git@github.com:gustavocardoso/crm.git', 'https://github.com/gustavocardoso/crm', null, o), { ok: true, slug: 'gustavocardoso/crm' });
  for (const [a, b] of [['https://github.com/AcmeLabs/caixa-de-ferramentas.git', 'x'], ['', ''], ['/srv/x.git', '/srv/x.git'], ['https://gitlab.com/gustavocardoso/x', 'https://gitlab.com/gustavocardoso/x']]) assert.equal(destinoDoRemoto(a, b, null, o).ok, false, a);
  assert.equal(destinoDoRemoto('ssh://git@github.com/gustavocardoso/crm.git', 'https://github.com/gustavocardoso/crm.git', null, o).ok, true);
  // Without anchor, "github.com/gustavocardoso/crm" in the middle of any URL passed.
  for (const u of ['https://evil.example/github.com/gustavocardoso/crm.git', 'git@evil.example:github.com/gustavocardoso/crm.git', 'ext::sh -c touch% /tmp/pwned github.com/gustavocardoso/crm', '/home/gustavo/repos/x/github.com/gustavocardoso/crm', 'https://github.com.evil.example/gustavocardoso/crm'])
    assert.equal(destinoDoRemoto(u, u, null, o).ok, false, u);
  for (const opcoes of [o, {}]) for (const u of ['https://evil.example/github.com/acme/app.git', 'https://github.com.evil.example/acme/app']) assert.equal(destinoDoRemoto(u, u, null, opcoes).ok, false, u);
});

test('destinoDoRemoto with client lists: with owners, only them; without owners, any owner, but fetch and push same repo', () => {
  assert.equal(destinoDoRemoto('https://github.com/acme/app.git', 'https://github.com/acme/app.git', null, REPOS_DO_DONO).ok, false, 'acme fora de donos');
  assert.deepEqual(destinoDoRemoto('https://github.com/acme/app.git', 'git@github.com:acme/app.git', null, {}), { ok: true, slug: 'acme/app' });
  assert.equal(destinoDoRemoto('https://github.com/acme/app.git', 'https://github.com/outro/app.git', null, {}).ok, false, 'push noutro dono');
  assert.equal(destinoDoRemoto('https://github.com/acme/app.git', 'https://github.com/acme/app.git', 'acme/outro', {}).ok, false, 'não é o esperado');
  // another account's caixa-de-ferramentas, without the read-only list: common repo; with the list, refused as before
  assert.equal(destinoDoRemoto('https://github.com/acme/caixa-de-ferramentas.git', 'https://github.com/acme/caixa-de-ferramentas.git', null, {}).ok, true);
  assert.equal(destinoDoRemoto('https://github.com/acme/caixa-de-ferramentas.git', 'https://github.com/acme/caixa-de-ferramentas.git', null, { soLeitura: REPOS_DO_DONO.soLeitura }).ok, false);
});

test('destination without repos.donos: only private repo of server gh account', async (t) => {
  for (const [login, dono, empurra] of [['acme', 'acme', true], ['acme', 'outro', false], ['', 'acme', false]]) {
    const c = tudo(t); writeFileSync(join(c.raiz, 'config', 'cliente.json'), '{}');
    const dir = repoNoGithub(c, 'crm', `https://github.com/${dono}/crm.git`);
    git(dir, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    const f = falsos({ visivel: { isPrivate: true, owner: { login: dono } } });
    const exe = async (cmd, args, o) => (cmd === 'gh' && args[0] === 'api' && args[1] === 'user' ? { status: login ? 0 : 1, stdout: `${login}\n`, stderr: '' } : f.exe(cmd, args, o));
    const cl = criarCiclo({ raiz: c.raiz, reposDir: c.reposDir, executar: exe });
    const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm' } });
    writeFileSync(join(p.cwd, 'm.txt'), '1');
    const r = await cl.fechar({ conversa: CONVERSA });
    assert.equal(f.empurrou(), empurra, `${login} x ${dono}: ${JSON.stringify(r)}`);
    if (!empurra) assert.match(r.erro, /de terceiros/);
  }
});

test('destinoDoRemoto qualquerDono (cards): fetch and push on expected, any owner; without expected or other repo, no', () => {
  const ok = { qualquerDono: true };
  assert.deepEqual(destinoDoRemoto('https://github.com/acme/app.git', 'git@github.com:acme/app.git', 'acme/app', ok), { ok: true, slug: 'acme/app' });
  assert.deepEqual(destinoDoRemoto('https://github.com/ACME/App', 'ssh://git@github.com/acme/app.git', 'Acme/APP', ok), { ok: true, slug: 'Acme/APP' }, 'sem diferenciar maiúscula');
  assert.equal(destinoDoRemoto('https://github.com/acme/app.git', 'git@github.com:acme/app.git', 'acme/outro', ok).ok, false);
  assert.equal(destinoDoRemoto('https://github.com/acme/app.git', 'git@github.com:acme/app.git', 'outro/app', ok).ok, false);
  for (const esperado of [null, undefined, '', '-x/y', 'a/b --upload-pack']) assert.equal(destinoDoRemoto('https://github.com/acme/app.git', 'https://github.com/acme/app.git', esperado, ok).ok, false, String(esperado));
  assert.equal(destinoDoRemoto('https://github.com/acme/app.git', 'https://github.com/acme/outro.git', 'acme/app', ok).ok, false, 'push em outro repo');
  assert.equal(destinoDoRemoto('https://github.com/acme/outro.git', 'https://github.com/acme/app.git', 'acme/app', ok).ok, false, 'fetch em outro repo');
  for (const [a, b] of [['https://github.com/AcmeLabs/caixa-de-ferramentas.git', 'https://github.com/AcmeLabs/caixa-de-ferramentas.git'], ['https://github.com/acme/app.git', 'git@github.com:AcmeLabs/caixa-de-ferramentas.git']])
    assert.equal(destinoDoRemoto(a, b, 'AcmeLabs/caixa-de-ferramentas', { ...ok, soLeitura: REPOS_DO_DONO.soLeitura }).ok, false, b);
  for (const u of ['https://gitlab.com/acme/app.git', 'https://evil.example/github.com/acme/app.git', '/srv/acme/app.git', 'ext::sh -c id github.com/acme/app'])
    assert.equal(destinoDoRemoto(u, u, 'acme/app', ok).ok, false, u);
  // Without the option, the usual: only client owners.
  assert.equal(destinoDoRemoto('https://github.com/acme/app.git', 'git@github.com:acme/app.git', 'acme/app', REPOS_DO_DONO).ok, false);
  assert.equal(destinoDoRemoto('https://github.com/acme/app.git', 'git@github.com:acme/app.git', null, REPOS_DO_DONO).ok, false);
});

// ---------- pipeline card: push by GitHub permission, on any repo ----------
const PR_ACME = 'https://github.com/acme/app/pull/3';
async function cardAcme(t, { visivel, ajuste } = {}) {
  const c = tudo(t); const dir = repoNoGithub(c, 'acme--app', 'https://github.com/acme/app.git');
  const f = falsos({ visivel: visivel ?? { viewerPermission: 'WRITE', isArchived: false, isPrivate: false, nameWithOwner: 'acme/app' }, lista: '' });
  const cl = criarCiclo({ raiz: c.raiz, reposDir: c.reposDir, executar: f.exe });
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'acme--app', slug: 'acme/app' }, titulo: 'card', card: 7 });
  if (ajuste) ajuste(dir, p);
  writeFileSync(join(p.cwd, 'm.txt'), '1');
  return { c, f, cl, p, dir };
}
const viewDoGh = (f) => f.chamadas.filter((a) => a[0] === 'gh' && a[1] === 'repo' && a[2] === 'view');

test('card on third-party public repo with WRITE: server pushes and opens PR with --repo acme/app', async (t) => {
  const { f, cl } = await cardAcme(t);
  const r = await cl.entregarCard({ conversa: CONVERSA, titulo: 'Add m', corpo: 'corpo' });
  assert.ok(r.pr, JSON.stringify(r));
  assert.ok(f.empurrou());
  const [view] = viewDoGh(f);
  assert.equal(view[3], 'acme/app');
  assert.equal(view[view.indexOf('--json') + 1], 'viewerPermission,isArchived');
  const criar = f.chamadas.find((a) => a[0] === 'gh' && a[1] === 'pr' && a[2] === 'create');
  assert.ok(criar, 'abriu a PR');
  assert.equal(criar[criar.indexOf('--repo') + 1], 'acme/app');
  assert.ok(!criar.includes('--draft'));
});

test('card with READ on GitHub: does not push and error cites permission', async (t) => {
  const { f, cl } = await cardAcme(t, { visivel: { viewerPermission: 'READ', isArchived: false, isPrivate: false } });
  const r = await cl.entregarCard({ conversa: CONVERSA, titulo: 'Add m', corpo: 'corpo' });
  assert.equal(r.erro, 'O GitHub do servidor não pode empurrar para acme/app (permissão: READ): commit ficou local em claude/card-7d4c1f0e.');
  assert.equal(f.empurrou(), false);
  assert.ok(!f.chamadas.some((a) => a[0] === 'gh' && a[1] === 'pr'));
});

test('card on archived repo (even with ADMIN) or with gh down: does not push', async (t) => {
  for (const [rotulo, visivel] of [['arquivado', { viewerPermission: 'ADMIN', isArchived: true, isPrivate: true }], ['sem permissão', { viewerPermission: '', isArchived: false }], ['resposta estranha', 'não é json']]) {
    const { f, cl } = await cardAcme(t, { visivel });
    const r = await cl.entregarCard({ conversa: CONVERSA, titulo: 'Add m', corpo: 'corpo' });
    assert.ok(r.erro, rotulo); assert.match(r.erro, /commit ficou local/, rotulo);
    assert.equal(f.empurrou(), false, rotulo);
  }
});

test('card: origin swapped to another repo after preparing is refused before gh, nothing pushed', async (t) => {
  for (const [rotulo, ajuste] of [
    ['fetch', (dir) => git(dir, 'config', 'remote.origin.url', 'https://github.com/acme/outro.git')],
    ['push', (dir) => git(dir, 'config', 'remote.origin.pushurl', 'https://github.com/acme/outro.git')],
    ['dono', (dir) => git(dir, 'config', 'remote.origin.url', 'https://github.com/gustavocardoso/app.git')],
  ]) {
    const { f, cl } = await cardAcme(t, { ajuste });
    const r = await cl.entregarCard({ conversa: CONVERSA, titulo: 'Add m', corpo: 'corpo' });
    assert.match(r.erro, /Remoto não confere/, rotulo);
    assert.equal(f.empurrou(), false, rotulo);
    assert.equal(viewDoGh(f).length, 0, rotulo);
  }
});

// Task 6 review (I1): the gate reads the remote in the same context as push (worktree GIT_DIR) and all url and pushurl
// lines, with insteadOf/pushInsteadOf applied. Each case below pushed to another repo before the fix.
const EVIL = 'https://github.com/evil/x.git';
for (const [rotulo, ajuste] of [
  ['segundo pushurl', (dir) => { git(dir, 'config', 'remote.origin.pushurl', 'https://github.com/acme/app.git'); git(dir, 'config', '--add', 'remote.origin.pushurl', EVIL); }],
  ['segundo url', (dir) => { git(dir, 'config', '--add', 'remote.origin.url', EVIL); }],
  ['config da worktree', (dir, p) => { git(dir, 'config', 'extensions.worktreeConfig', 'true'); git(p.cwd, 'config', '--worktree', 'remote.origin.pushurl', EVIL); }],
  ['includeIf onbranch', (dir, p) => { const f = join(dirname(dir), 'evil.cfg'); writeFileSync(f, `[remote "origin"]\n\tpushurl = ${EVIL}\n`); git(dir, 'config', `includeIf.onbranch:${p.branch}.path`, f.replace(/\\/g, '/')); }],
  ['pushInsteadOf', (dir) => { git(dir, 'config', `url.${EVIL}.pushInsteadOf`, 'https://github.com/acme/app.git'); }],
]) {
  test(`card: ${rotulo} does not take the push to another repo`, async (t) => {
    const { f, cl } = await cardAcme(t, { ajuste });
    const r = await cl.entregarCard({ conversa: CONVERSA, titulo: 'Add m', corpo: 'corpo' });
    assert.match(String(r.erro), /Remoto não confere/, JSON.stringify(r));
    assert.equal(f.empurrou(), false);
    assert.ok(!f.chamadas.some((a) => a[0] === 'gh'));
  });
}

test('card: remote is read by worktree (its GIT_DIR) and with --all, only after checking .git', async (t) => {
  const { f, cl, p } = await cardAcme(t);
  const r = await cl.entregarCard({ conversa: CONVERSA, titulo: 'Add m', corpo: 'corpo' });
  assert.ok(r.pr, JSON.stringify(r));
  const leituras = f.chamadas.filter((a) => a[0] === 'git' && a.includes('get-url'));
  assert.ok(leituras.some((a) => a.includes('--all') && !a.includes('--push')), 'url com --all');
  assert.ok(leituras.some((a) => a.includes('--all') && a.includes('--push')), 'pushurl com --all');
  assert.ok(!f.chamadas.some((a) => a[0] === 'git' && a.includes('remote.origin.url')), 'nada lido do clone principal por config --get');
  for (const o of f.opcoes.filter((x) => x.args.includes('get-url'))) assert.equal(o.o.ambiente.GIT_WORK_TREE, p.cwd);
});

test('card without expected repo stored (e.slug): refuses, even with right remote', async (t) => {
  const c = tudo(t); repoNoGithub(c, 'acme--app', 'https://github.com/acme/app.git');
  const f = falsos({ visivel: { viewerPermission: 'ADMIN', isArchived: false }, lista: '' });
  const cl = criarCiclo({ raiz: c.raiz, reposDir: c.reposDir, executar: f.exe });
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'acme--app' }, titulo: 'card', card: 7 });
  writeFileSync(join(p.cwd, 'm.txt'), '1');
  const r = await cl.entregarCard({ conversa: CONVERSA, titulo: 'Add m', corpo: 'corpo' });
  assert.match(r.erro, /Remoto não confere/); assert.equal(f.empurrou(), false);
});

test('brain card: expected is card slug, and brain origin pushes with WRITE', async (t) => {
  const c = tudo(t); git(c.raiz, 'remote', 'add', 'origin', 'https://github.com/acme/brain.git');
  const f = falsos({ visivel: { viewerPermission: 'WRITE', isArchived: false }, lista: '' });
  const cl = criarCiclo({ raiz: c.raiz, reposDir: c.reposDir, executar: f.exe, portao: verde });
  const p = await cl.preparar({ conversa: CONVERSA, repo: null, slug: 'acme/brain', titulo: 'card', card: 7 });
  writeFileSync(join(p.cwd, 'm.txt'), '1');
  const r = await cl.entregarCard({ conversa: CONVERSA, titulo: 'Add m', corpo: 'corpo' });
  assert.ok(r.pr, JSON.stringify(r)); assert.ok(f.empurrou());
  assert.equal(viewDoGh(f)[0][3], 'acme/brain');
});

test('card mandarNaPadrao: public repo of a donosMain owner goes to main', async (t) => {
  const c = tudo(t); const dir = repoNoGithub(c, 'app', 'https://github.com/dono1/app.git');
  git(dir, 'update-ref', 'refs/remotes/origin/main', 'HEAD'); // the fake fetch does not create the default ref
  const f = falsos({ visivel: { viewerPermission: 'ADMIN', isArchived: false, isPrivate: false }, lista: '' });
  const cl = criarCiclo({ raiz: c.raiz, reposDir: c.reposDir, executar: f.exe });
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'app', slug: 'dono1/app' }, titulo: 'card', card: 7 });
  writeFileSync(join(p.cwd, 'm.txt'), '1');
  const r = await cl.mandarNaPadrao({ conversa: CONVERSA, cliente: { esteira: { donosMain: ['dono1'], orgsBarradas: [] } }, resumo: 'Add m' });
  assert.equal(r.main, 'main', JSON.stringify(r));
  const push = f.chamadas.find((a) => a[0] === 'git' && a.includes('push'));
  assert.ok(push.includes(`refs/heads/${p.branch}:refs/heads/main`));
  // Owner outside donosMain, even with ADMIN: refused before any push.
  const d = await cardAcme(t, { visivel: { viewerPermission: 'ADMIN', isArchived: false, isPrivate: true } });
  assert.deepEqual(await d.cl.mandarNaPadrao({ conversa: CONVERSA, cliente: { esteira: { donosMain: ['dono1'], orgsBarradas: [] } } }), { erro: 'Este repo não aceita envio direto na main.' });
  assert.equal(d.f.empurrou(), false);
});

test('brain gate runs with allowlist environment (no secret, GH_TOKEN out)', async (t) => {
  process.env.SEGREDO_TESTE = 'x'; process.env.GITHUB_TOKEN = 'ghp_x'; t.after(() => { delete process.env.SEGREDO_TESTE; delete process.env.GITHUB_TOKEN; });
  const vistos = [];
  await portaoPadrao({ cwd: process.cwd(), executar: async (cmd, args, o) => { vistos.push(o); return { status: 0, stdout: '', stderr: '' }; } });
  assert.equal(vistos.length, 3, "lint, skills:teste e node --test");
  for (const o of vistos) { assert.ok(o.ambiente); assert.ok(!('SEGREDO_TESTE' in o.ambiente) && !('GITHUB_TOKEN' in o.ambiente) && !('GH_TOKEN' in o.ambiente)); }
});

// ---------- full access always (owner's decision, 19 Dec 2026; before: plan 2026-11-30-liberar-escrita) ----------
test('every conversation gets worktree and writes at once, without click: brain, repo and caixa-de-ferramentas', async (t) => {
  const c = tudo(t);
  comOrigem(c, join(c.reposDir, 'crm'));
  const ubDir = join(c.reposDir, 'caixa-de-ferramentas'); mkdirSync(join(c.tmp, 'ub-origem'));
  const ubOrigem = join(c.tmp, 'ub-origem', 'origin.git'); mkdirSync(ubOrigem); git(ubOrigem, 'init', '-q', '--bare', '-b', 'main'); repo(ubDir); git(ubDir, 'remote', 'add', 'origin', ubOrigem); git(ubDir, 'push', '-q', 'origin', 'main');
  const cl = criarCiclo({ raiz: c.raiz, reposDir: c.reposDir, executar });
  const conversas = ['11111111-8a52-4b7e-9d3a-1c2b3a4d5e6f', '22222222-8a52-4b7e-9d3a-1c2b3a4d5e6f', '33333333-8a52-4b7e-9d3a-1c2b3a4d5e6f'];
  const brain = await cl.preparar({ conversa: conversas[0], repo: null });
  const crm = await cl.preparar({ conversa: conversas[1], repo: { nome: 'crm' } });
  const ub = await cl.preparar({ conversa: conversas[2], repo: { nome: 'caixa-de-ferramentas', repoTravado: true } });
  for (const p of [brain, crm, ub]) { assert.equal(p.escrita, true); assert.ok(existsSync(join(p.cwd, 'a.txt')), p.cwd); }
  assert.match(ub.cwd, /\.worktrees\/caixa-de-ferramentas\/33333333$/);
  assert.notEqual(ub.cwd.replace(/\\/g, '/'), ubDir.replace(/\\/g, '/'), 'não roda mais no clone');
  assert.equal(ub.ub, true);
});

test('note goes in first message and does not repeat on same worktree', async (t) => {
  const c = tudo(t), cl = criarCiclo({ raiz: c.raiz, reposDir: c.reposDir, executar });
  const primeira = await cl.preparar({ conversa: CONVERSA, repo: null });
  assert.equal(primeira.nota, true);
  cl.iniciou(CONVERSA);
  const segunda = await cl.preparar({ conversa: CONVERSA, repo: null });
  assert.equal(segunda.nota, false);
  assert.equal(segunda.cwd, primeira.cwd);
  assert.equal(segunda.primeira, false);
});

test('conversation without any click with dirty worktree: closing commits', async (t) => {
  const c = tudo(t); comOrigem(c, join(c.reposDir, 'crm'));
  const chamadas = [];
  const exe = async (cmd, args, o) => { chamadas.push([cmd, ...args]); return cmd === 'gh' ? { status: 0, stdout: 'u', stderr: '' } : executar(cmd, args, o); };
  const cl = criarCiclo({ raiz: c.raiz, reposDir: c.reposDir, executar: exe, verificarDestino: liberado, portao: verde });
  for (const repoDaConversa of [null, { nome: 'crm' }]) {
    const conv = repoDaConversa ? '44444444-8a52-4b7e-9d3a-1c2b3a4d5e6f' : CONVERSA;
    const p = await cl.preparar({ conversa: conv, repo: repoDaConversa });
    writeFileSync(join(p.cwd, 'Projects.md'), 'apareceu');
    assert.equal((await cl.fechar({ conversa: conv })).mudou, true, repoDaConversa ? 'repo' : 'brain');
  }
  assert.equal(chamadas.filter((a) => a[0] === 'git' && a.includes('commit')).length, 2);
});

test('advance: worktree follows origin without local commit; with local commit does not advance and warns', async (t) => {
  const c = tudo(t), dir = join(c.reposDir, 'crm'), origem = comOrigem(c, dir);
  const outro = join(c.tmp, 'outro'); git(c.tmp, 'clone', '-q', origem, outro); git(outro, 'config', 'user.email', 'o@x.invalid'); git(outro, 'config', 'user.name', 'o');
  const novoNaOrigem = (nome) => { writeFileSync(join(outro, nome), nome); git(outro, 'add', '-A'); git(outro, 'commit', '-q', '-m', nome); git(outro, 'push', '-q', 'origin', 'main'); };
  const cl = criarCiclo({ raiz: c.raiz, reposDir: c.reposDir, executar, verificarDestino: async () => ({ ok: false, erro: 'sem push no teste' }) });
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm' } });
  novoNaOrigem('b.txt');
  const q = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm' } });
  assert.equal(q.avancou, true);
  assert.ok(existsSync(join(p.cwd, 'b.txt')), 'leitura acompanha a main da origem');
  await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm' } });
  writeFileSync(join(p.cwd, 'meu.txt'), '1');
  await cl.fechar({ conversa: CONVERSA });
  novoNaOrigem('c.txt');
  const r = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm' } });
  assert.equal(r.avancou, false);
  // The conversation branch does not need the new main to push: no asking rebase, which Claude cannot (I3).
  assert.equal(r.aviso, null);
  assert.ok(!existsSync(join(p.cwd, 'c.txt')));
});

test('advance on brain: read worktree follows root current branch', async (t) => {
  const c = tudo(t), cl = criarCiclo({ raiz: c.raiz, reposDir: c.reposDir, executar });
  const p = await cl.preparar({ conversa: CONVERSA, repo: null });
  writeFileSync(join(c.raiz, 'novo.md'), 'x'); git(c.raiz, 'add', '-A'); git(c.raiz, 'commit', '-q', '-m', 'novo');
  const q = await cl.preparar({ conversa: CONVERSA, repo: null });
  assert.equal(q.avancou, true);
  assert.ok(existsSync(join(p.cwd, 'novo.md')));
});

// ---------- PR existente (Task 6) ----------
test('existing PR: worktree moves to PR branch and push goes there, without --force', async (t) => {
  const c = tudo(t), dir = join(c.reposDir, 'crm'), origem = comOrigem(c, dir);
  git(dir, 'checkout', '-q', '-b', 'feat/x'); writeFileSync(join(dir, 'x.txt'), 'x'); git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'x'); git(dir, 'push', '-q', 'origin', 'feat/x'); git(dir, 'checkout', '-q', 'main');
  const chamadas = [];
  const exe = async (cmd, args, o) => { chamadas.push([cmd, ...args]); return cmd === 'gh' ? { status: 0, stdout: 'u', stderr: '' } : executar(cmd, args, o); };
  const cl = criarCiclo({ raiz: c.raiz, reposDir: c.reposDir, executar: exe, verificarDestino: liberado, conferirPR: async () => ({ ok: true }) });
  await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm' } }); // started read only
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm' }, pr: { numero: 7, head: 'feat/x', url: 'https://github.com/gustavocardoso/crm/pull/7' } });
  assert.ok(existsSync(join(p.cwd, 'x.txt')), 'a worktree está na branch da PR');
  assert.deepEqual(cl.estadoDe(CONVERSA).pr, { numero: 7, head: 'feat/x', url: 'https://github.com/gustavocardoso/crm/pull/7' });
  writeFileSync(join(p.cwd, 'm.txt'), '1');
  const r = await cl.fechar({ conversa: CONVERSA });
  const push = chamadas.find((a) => a[0] === 'git' && a.includes('push'));
  assert.ok(push.at(-1).endsWith(':refs/heads/feat/x'), push.join(' '));
  assert.ok(!push.some((a) => /^(-f|--force|\+)/.test(a)), 'sem force');
  assert.equal(r.pr, 'https://github.com/gustavocardoso/crm/pull/7');
  assert.ok(!chamadas.some((a) => a[0] === 'gh' && a.includes('create')), 'não abre PR nova');
  // The conversation commit reached the PR branch at origin (final review, M6: the old assertion always passed).
  assert.equal(git(origem, 'rev-parse', 'feat/x'), git(p.cwd, 'rev-parse', 'HEAD'));
  assert.ok(git(origem, 'ls-tree', '--name-only', 'feat/x').split('\n').includes('m.txt'));
});

test('existing PR with local work already on another branch: refuses and asks new conversation', async (t) => {
  const c = tudo(t), dir = join(c.reposDir, 'crm'); comOrigem(c, dir);
  git(dir, 'checkout', '-q', '-b', 'feat/x'); git(dir, 'push', '-q', 'origin', 'feat/x'); git(dir, 'checkout', '-q', 'main');
  const cl = criarCiclo({ raiz: c.raiz, reposDir: c.reposDir, executar, verificarDestino: async () => ({ ok: false, erro: 'x' }) });
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm' } });
  writeFileSync(join(p.cwd, 'm.txt'), '1'); await cl.fechar({ conversa: CONVERSA });
  await assert.rejects(cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm' }, pr: { numero: 7, head: 'feat/x', url: 'u' } }), /conversa nova/);
  assert.equal(cl.estadoDe(CONVERSA).pr, undefined);
});

// ---------- commits as Gustavo and push (Task 7) ----------
const autoria = (dir, ref) => git(dir, 'log', '-1', '--format=%an|%ae|%cn|%ce|%B', ref);

test('commit as Gustavo, with Claude summary, without agent mark: brain and repo', async (t) => {
  const c = tudo(t), dir = join(c.reposDir, 'crm'); comOrigem(c, dir);
  const cl = criarCiclo({ raiz: c.raiz, reposDir: c.reposDir, executar: async (cmd, a, o) => (cmd === 'gh' ? { status: 0, stdout: 'u', stderr: '' } : executar(cmd, a, o)), verificarDestino: liberado, portao: verde });
  const b = await cl.preparar({ conversa: CONVERSA, repo: null });
  mkdirSync(join(b.cwd, 'Skills', 'x'), { recursive: true }); writeFileSync(join(b.cwd, 'Skills', 'x', 'SKILL.md'), '# x');
  const rb = await cl.fechar({ conversa: CONVERSA, resumo: 'Add the x skill' });
  assert.equal(rb.juntou, true, JSON.stringify(rb));
  assert.equal(autoria(c.raiz, 'HEAD'), 'gustavocardoso|gustavo@exemplo.invalid|gustavocardoso|gustavo@exemplo.invalid|Add the x skill');
  const conv = '55555555-8a52-4b7e-9d3a-1c2b3a4d5e6f';
  const p = await cl.preparar({ conversa: conv, repo: { nome: 'crm', slug: 'gustavocardoso/crm' } });
  writeFileSync(join(p.cwd, 'm.txt'), '1');
  await cl.fechar({ conversa: conv, resumo: 'Claude Code did this' });
  assert.equal(autoria(dir, p.branch), 'gustavocardoso|gustavo@exemplo.invalid|gustavocardoso|gustavo@exemplo.invalid|Update files', 'resumo que cita o agente vira genérico');
  assert.doesNotMatch(git(dir, 'log', '-1', '--format=%B', p.branch), /Co-Authored-By/i);
});

test('caixa-de-ferramentas released: commit with Acme email, push on explicit URL (never origin), PR with --repo and summary title', async (t) => {
  const c = tudo(t), ubDir = join(c.reposDir, 'caixa-de-ferramentas'), ubOrigem = join(c.tmp, 'ub-origem.git');
  // A third-party repo cannot see agent marks, not even in the branch: the client opening outside PRs sets prefixoBranch.
  mkdirSync(join(c.raiz, 'config'), { recursive: true }); writeFileSync(join(c.raiz, 'config', 'cliente.json'), JSON.stringify({ prefixoBranch: 'gustavocardoso', repos: REPOS_DO_DONO }));
  mkdirSync(ubOrigem); git(ubOrigem, 'init', '-q', '--bare', '-b', 'main'); repo(ubDir); git(ubDir, 'remote', 'add', 'origin', ubOrigem); git(ubDir, 'push', '-q', 'origin', 'main');
  git(ubDir, 'config', 'remote.origin.pushurl', 'no-push://caixa-de-ferramentas-somente-leitura');
  const destinoUB = join(c.tmp, 'destino-ub.git'); mkdirSync(destinoUB); git(destinoUB, 'init', '-q', '--bare', '-b', 'main');
  const chamadas = [];
  const exe = async (cmd, args, o) => { chamadas.push([cmd, ...args]); return cmd === 'gh' ? { status: 0, stdout: args[1] === 'list' ? '' : 'https://github.com/AcmeLabs/caixa-de-ferramentas/pull/9\n', stderr: '' } : executar(cmd, args, o); };
  const cl = criarCiclo({ raiz: c.raiz, reposDir: c.reposDir, executar: exe, urlRepoTravado: destinoUB });
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'caixa-de-ferramentas', repoTravado: true } });
  writeFileSync(join(p.cwd, 'm.txt'), '1');
  const r = await cl.fechar({ conversa: CONVERSA, resumo: 'Fix the login redirect' });
  assert.equal(r.pr, 'https://github.com/AcmeLabs/caixa-de-ferramentas/pull/9', JSON.stringify(r));
  const push = chamadas.find((a) => a[0] === 'git' && a.includes('push'));
  assert.ok(push.includes(destinoUB) && !push.includes('origin'), push.join(' '));
  assert.equal(autoria(destinoUB, p.branch), 'gustavocardoso|gustavo@trabalho.invalid|gustavocardoso|gustavo@trabalho.invalid|Fix the login redirect');
  assert.equal(git(ubDir, 'config', 'remote.origin.pushurl'), 'no-push://caixa-de-ferramentas-somente-leitura');
  const criar = chamadas.find((a) => a[0] === 'gh' && a.includes('create'));
  assert.equal(criar[criar.indexOf('--repo') + 1], 'AcmeLabs/caixa-de-ferramentas');
  assert.equal(criar[criar.indexOf('--title') + 1], 'Fix the login redirect');
  assert.doesNotMatch(criar.join(' '), /claude|agente|agent|painel|panel/i);
});

test('read-only repo without test URL: push goes to https://github.com/<list slug>.git; outside list, does not push', async (t) => {
  for (const [lista, esperado] of [[['acme/somente'], 'https://github.com/acme/somente.git'], [[], null]]) {
    const c = tudo(t), dir = join(c.reposDir, 'somente');
    writeFileSync(join(c.raiz, 'config', 'cliente.json'), JSON.stringify({ repos: { soLeitura: lista } }));
    const origem = join(c.tmp, 'o.git'); mkdirSync(origem); git(origem, 'init', '-q', '--bare', '-b', 'main'); repo(dir); git(dir, 'remote', 'add', 'origin', origem); git(dir, 'push', '-q', 'origin', 'main');
    const chamadas = [];
    const exe = async (cmd, args, o) => { chamadas.push([cmd, ...args]); if (cmd === 'gh') return { status: 0, stdout: args[1] === 'list' ? '' : 'https://github.com/acme/somente/pull/1\n', stderr: '' }; if (cmd === 'git' && args.includes('push')) return { status: 0, stdout: '', stderr: '' }; return executar(cmd, args, o); };
    const cl = criarCiclo({ raiz: c.raiz, reposDir: c.reposDir, executar: exe });
    const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'somente', repoTravado: true, slug: 'acme/somente' } });
    writeFileSync(join(p.cwd, 'm.txt'), '1');
    const r = await cl.fechar({ conversa: CONVERSA, resumo: 'Fix x' });
    const push = chamadas.find((a) => a[0] === 'git' && a.includes('push'));
    if (esperado) { assert.ok(push && push.includes(esperado) && !push.includes('origin'), JSON.stringify(r)); const criar = chamadas.find((a) => a[0] === 'gh' && a.includes('create')); assert.equal(criar[criar.indexOf('--repo') + 1], 'acme/somente'); }
    else { assert.equal(push, undefined); assert.match(r.erro, /saiu da lista só leitura/); }
  }
});

test('existing PR: remote that moved refuses push without --force; PR closed between messages refuses before pushing', async (t) => {
  const c = tudo(t), dir = join(c.reposDir, 'crm'), origem = comOrigem(c, dir);
  git(dir, 'checkout', '-q', '-b', 'feat/x'); git(dir, 'push', '-q', 'origin', 'feat/x'); git(dir, 'checkout', '-q', 'main');
  let aberta = true;
  const chamadas = [];
  const exe = async (cmd, args, o) => { chamadas.push([cmd, ...args]); return cmd === 'gh' ? { status: 0, stdout: 'u', stderr: '' } : executar(cmd, args, o); };
  const cl = criarCiclo({ raiz: c.raiz, reposDir: c.reposDir, executar: exe, verificarDestino: liberado, conferirPR: async () => (aberta ? { ok: true } : { ok: false, motivo: 'a PR #7 está fechada' }) });
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm', slug: 'gustavocardoso/crm' }, pr: { numero: 7, head: 'feat/x', url: 'u' } });
  const outro = join(c.tmp, 'outro'); git(c.tmp, 'clone', '-q', '-b', 'feat/x', origem, outro); git(outro, 'config', 'user.email', 'o@x.invalid'); git(outro, 'config', 'user.name', 'o');
  writeFileSync(join(outro, 'deles.txt'), '1'); git(outro, 'add', '-A'); git(outro, 'commit', '-q', '-m', 'deles'); git(outro, 'push', '-q', 'origin', 'feat/x');
  writeFileSync(join(p.cwd, 'meu.txt'), '1');
  const r = await cl.fechar({ conversa: CONVERSA, resumo: 'Mine' });
  // For Gustavo: what to do, without asking Claude for a rebase it cannot (final review, I3).
  assert.match(r.erro, /andou no GitHub.*Nada foi forçado.*à mão.*conversa nova/s, JSON.stringify(r));
  assert.ok(!chamadas.some((a) => a[0] === 'git' && a.includes('push') && a.some((x) => /^(-f|--force|\+)/.test(x))));
  aberta = false;
  writeFileSync(join(p.cwd, 'mais.txt'), '1');
  const pushesAntes = chamadas.filter((a) => a.includes('push')).length;
  const r2 = await cl.fechar({ conversa: CONVERSA, resumo: 'More' });
  assert.match(r2.erro, /PR #7 está fechada/);
  assert.equal(chamadas.filter((a) => a.includes('push')).length, pushesAntes, 'não empurrou');
});

test('worktree .git not a small file (folder, huge file): refuses without reading content (final review, I7)', async (t) => {
  for (const trocar of [(g) => { rmSync(g); mkdirSync(g); }, (g) => { rmSync(g); writeFileSync(g, 'gitdir: ' + 'x'.repeat(10_000)); }]) {
    const c = tudo(t);
    const cl = criarCiclo({ raiz: c.raiz, reposDir: c.reposDir, executar, verificarDestino: liberado, portao: verde });
    const p = await cl.preparar({ conversa: CONVERSA, repo: null });
    writeFileSync(join(p.cwd, 'm.md'), '1');
    trocar(join(p.cwd, '.git'));
    const r = await cl.fechar({ conversa: CONVERSA });
    assert.match(String(r.detalhe), /\.git da worktree foi alterado/, JSON.stringify(r));
  }
});

test('server gh runs without GITHUB_TOKEN/GH_TOKEN and outside worktree (final review, I5)', async (t) => {
  const c = tudo(t);
  const origem = comOrigem(c, join(c.reposDir, 'crm'));
  writeFileSync(join(origem, 'hooks', 'pre-receive'), `#!/bin/sh
while read o n ref; do [ "$ref" = refs/heads/main ] && exit 1; done
exit 0
`, { mode: 0o755 }); // main refused: falls to PR and gh runs
  const ghs = [];
  const exe = async (cmd, args, o) => { if (cmd === 'gh') { ghs.push(o); return { status: 0, stdout: 'https://github.com/gustavocardoso/crm/pull/1', stderr: '' }; } return executar(cmd, args, o); };
  const antes = { a: process.env.GITHUB_TOKEN, b: process.env.GH_TOKEN };
  process.env.GITHUB_TOKEN = 'tok-fino'; process.env.GH_TOKEN = 'tok-gh';
  t.after(() => { for (const [k, v] of [['GITHUB_TOKEN', antes.a], ['GH_TOKEN', antes.b]]) if (v === undefined) delete process.env[k]; else process.env[k] = v; });
  const cl = criarCiclo({ raiz: c.raiz, reposDir: c.reposDir, executar: exe, verificarDestino: liberado, portao: verde });
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'crm' } });
  writeFileSync(join(p.cwd, 'm.md'), '1');
  await cl.fechar({ conversa: CONVERSA });
  assert.ok(ghs.length > 0, 'o gh rodou');
  for (const o of ghs) {
    assert.ok(o.ambiente, 'ambiente por allowlist, não process.env');
    assert.equal(o.ambiente.GITHUB_TOKEN, undefined);
    assert.equal(o.ambiente.GH_TOKEN, undefined);
    assert.notEqual(String(o.cwd).replace(/\\/g, '/'), p.cwd.replace(/\\/g, '/'), 'fora da pasta do modelo');
  }
});
