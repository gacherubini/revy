import test from 'node:test';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TIMEOUT_DO_HOOK_S } from './approval-wait.mjs';
import { TEMPO_DO_GANCHO_S } from './heavy-folder.mjs';
import { configuracaoDaConferencia, configuracaoDoAgenteProspeccao, configuracaoDaSessao, configuracaoDaRotina, prefixoDoHookDaRotina, configuracaoRestrita, INTERNAS, NAVEGADOR_NEGADO, regraNega, regraPermite, soLeituraEm } from './permissions.mjs';

// Owner client fixture: caixa-de-ferramentas is the read-only repo (config/cliente.json, repos.soLeitura).
const hook = { node: '/usr/bin/node', script: '/srv/brain/ops/claude-code/lock-hook.mjs', soLeitura: ['AcmeLabs/caixa-de-ferramentas'] };

test('caixa-de-ferramentas: deny rules alone (without hook) refuse write, push and all gh', () => {
  const { permissions } = configuracaoDaSessao({ repoTravado: true, ...hook, reposDir: '/home/g/repos' });
  for (const c of [
    'git push', 'git push origin main', 'git -C /home/g/repos/caixa-de-ferramentas push', 'git -c a=b push', 'cd /home/g/repos/caixa-de-ferramentas && git push',
    'gh pr create --draft', 'gh pr view 3', 'gh api -X POST repos/AcmeLabs/caixa-de-ferramentas/issues', 'gh api repos/x/y', 'gh issue create', 'gh repo edit',
    'gh release create v1', 'gh auth token', 'ls && gh pr create',
  ]) assert.equal(regraNega(permissions.deny, c), true, c);
  assert.ok(permissions.deny.some(r => /^(Edit|Write)\(/.test(r)), 'sem Edit/Write no caixa-de-ferramentas');
  assert.ok(!permissions.allow.some(r => /^(Edit|Write|NotebookEdit)\b/.test(r)));
});

test('card check (Review and Security): reads and calls helper, does not write, run command or read secret', () => {
  const s = configuracaoDaConferencia({ ajudantes: { script: '/s/helpers.mjs', pasta: '/e/ajudantes', limite: 6 }, node: '/usr/bin/node' });
  assert.deepEqual(s.permissions.allow, ['Read', 'Glob', 'Grep', 'Agent']);
  for (const t of ['Bash', 'PowerShell', 'Edit', 'Write', 'NotebookEdit', 'WebFetch', 'WebSearch', 'mcp__*']) assert.ok(s.permissions.deny.includes(t), t);
  assert.ok(s.permissions.deny.some((r) => /^Read\(.*gh/.test(r)));
  assert.ok(Object.keys(s.hooks).length);
  const sem = configuracaoDaConferencia({ node: '/usr/bin/node' });
  assert.deepEqual([sem.permissions.allow, sem.hooks], [['Read', 'Glob', 'Grep'], undefined]);
});

test('PreToolUse hook enters Bash with absolute node and script', () => {
  const { hooks } = configuracaoDaSessao({ repoTravado: true, ...hook, reposDir: '/home/g/repos' });
  const h = hooks.PreToolUse[0];
  assert.equal(h.matcher, 'Bash');
  assert.equal(h.hooks[0].type, 'command');
  assert.equal(h.hooks[0].command, '"/usr/bin/node" "/srv/brain/ops/claude-code/lock-hook.mjs" --so-leitura "AcmeLabs/caixa-de-ferramentas" || exit 2');
});

test('read-only list goes to hook by command and removes Edit of each repo folder; empty, no argument or rule', () => {
  const com = configuracaoDaSessao({ ...hook, soLeitura: ['AcmeLabs/caixa-de-ferramentas', 'acme/lib', '../x', 'a/b/c'], reposDir: '/home/g/repos' });
  assert.match(com.hooks.PreToolUse[0].hooks[0].command, / --so-leitura "AcmeLabs\/caixa-de-ferramentas,acme\/lib" \|\| exit 2$/, 'slug inválido não entra');
  for (const r of ['Edit(//home/g/repos/caixa-de-ferramentas/**)', 'Edit(//home/g/repos/lib/**)']) assert.ok(com.permissions.deny.includes(r), r);
  const sem = configuracaoDaSessao({ ...hook, soLeitura: [], reposDir: '/home/g/repos' });
  assert.equal(sem.hooks.PreToolUse[0].hooks[0].command, '"/usr/bin/node" "/srv/brain/ops/claude-code/lock-hook.mjs" || exit 2');
  assert.ok(!sem.permissions.deny.some((r) => /caixa-de-ferramentas/.test(r)));
});

test('helpers: Agent in allow and helper hooks before and after, on write and read-only; without them, nothing changes', () => {
  const ajudantes = { script: '/srv/brain/ops/claude-code/helpers-hook.mjs', pasta: '/est/ajudantes' };
  const cmd = '"/usr/bin/node" "/srv/brain/ops/claude-code/helpers-hook.mjs" "--pasta" "/est/ajudantes"';
  for (const escrita of [true, false]) {
    const s = configuracaoDaSessao({ escrita, ...hook, ajudantes, reposDir: '/home/g/repos' });
    assert.ok(s.permissions.allow.includes('Agent'), `escrita=${escrita}`);
    const pre = s.hooks.PreToolUse.find((h) => h.matcher === 'Agent|Task');
    assert.equal(pre.hooks[0].command, `${cmd} || exit 2`);
    for (const ev of ['PostToolUse', 'PostToolUseFailure']) assert.equal(s.hooks[ev][0].matcher, 'Agent|Task', ev);
    assert.equal(s.hooks.PostToolUse[0].hooks[0].command, cmd);
    const sem = configuracaoDaSessao({ escrita, ...hook, reposDir: '/home/g/repos' });
    assert.ok(!sem.permissions.allow.includes('Agent'));
    assert.ok(!sem.hooks?.PreToolUse?.some((h) => h.matcher === 'Agent|Task') && !sem.hooks?.PostToolUse);
  }
  // Read only keeps the Bash lock together.
  assert.ok(configuracaoDaSessao({ ...hook, ajudantes, reposDir: '/r' }).hooks.PreToolUse.some((h) => h.matcher === 'Bash'));
});

test('helpers with limit (card stage): number goes to hook in --limite, before and after; without limit command is chat\'s', () => {
  const ajudantes = { script: '/srv/brain/ops/claude-code/helpers-hook.mjs', pasta: '/est/ajudantes', limite: 6 };
  const cmd = '"/usr/bin/node" "/srv/brain/ops/claude-code/helpers-hook.mjs" "--pasta" "/est/ajudantes" "--limite" "6"';
  const s = configuracaoDaSessao({ escrita: true, ...hook, ajudantes, reposDir: '/home/g/repos' });
  assert.equal(s.hooks.PreToolUse.find((h) => h.matcher === 'Agent|Task').hooks[0].command, `${cmd} || exit 2`);
  for (const ev of ['PostToolUse', 'PostToolUseFailure']) assert.equal(s.hooks[ev][0].hooks[0].command, cmd, ev);
  const chat = configuracaoDaSessao({ escrita: true, ...hook, ajudantes: { ...ajudantes, limite: undefined }, reposDir: '/home/g/repos' });
  assert.doesNotMatch(chat.hooks.PreToolUse.find((h) => h.matcher === 'Agent|Task').hooks[0].command, /--limite/);
});

const VEZ = { script: '/srv/brain/ops/claude-code/heavy-hook.mjs', pasta: '/est/vez-pesada/7d4c1f0e-8a52-4b7e-9d3a-1c2b3a4d5e6f' };
test('heavy turn (card Dev and QA): hook before and after tests and browser, refusing on failure and on its own timeout; without it, nothing changes', () => {
  const ajudantes = { script: '/srv/brain/ops/claude-code/helpers-hook.mjs', pasta: '/est/ajudantes' }, aprovacao = { script: '/s/approval-hook.mjs', args: [] };
  const comum = { escrita: true, ...hook, ajudantes, aprovacao, conexoes: ['composio'], navegador: true, reposDir: '/r' };
  const s = configuracaoDaSessao({ ...comum, vez: VEZ }), sem = configuracaoDaSessao(comum);
  const cmd = `"/usr/bin/node" "${VEZ.script}" "--pasta" "${VEZ.pasta}"`;
  const pre = s.hooks.PreToolUse.at(-1);
  assert.deepEqual(pre.hooks, [{ type: 'command', command: `${cmd} || exit 2`, timeout: TEMPO_DO_GANCHO_S, onFailure: 'block' }]);
  for (const ev of ['PostToolUse', 'PostToolUseFailure']) assert.deepEqual(s.hooks[ev].at(-1), { matcher: pre.matcher, hooks: [{ type: 'command', command: cmd }] }, ev);
  // The others stay whole, in the same place.
  for (const ev of Object.keys(sem.hooks)) assert.deepEqual(s.hooks[ev].slice(0, -1), sem.hooks[ev], ev);
  assert.deepEqual(s.permissions.allow, sem.permissions.allow);
  assert.deepEqual(s.permissions.deny, [...sem.permissions.deny, 'Read(//est/vez-pesada/**)', 'Edit(//est/vez-pesada/**)'], 'só fecha a pasta da vez');
  const casa = (tool) => new RegExp(pre.matcher).test(tool);
  for (const tool of ['Bash', 'PowerShell', 'Monitor', 'mcp__navegador__browser_navigate', 'mcp__plugin_x_playwright__browser_close']) assert.equal(casa(tool), true, tool);
  for (const tool of ['Read', 'Edit', 'Agent', 'mcp__composio__GMAIL_SEND']) assert.equal(casa(tool), false, tool);
});

test('heavy turn: hook command with a space in the paths reaches the script whole, and a script that does not start refuses', (t) => {
  const dir = join(mkdtempSync(join(tmpdir(), 'vez perm ')), 'minha área'), eco = join(dir, 'eco.mjs'), pasta = join(dir, 'a b');
  t.after(() => rmSync(join(dir, '..'), { recursive: true, force: true }));
  mkdirSync(dir);
  writeFileSync(eco, 'process.stdout.write(JSON.stringify(process.argv.slice(2)))');
  const comando = (script) => configuracaoDaSessao({ escrita: true, node: process.execPath, vez: { script, pasta }, reposDir: '/r' }).hooks.PreToolUse[0].hooks[0].command;
  const r = spawnSync(comando(eco), { shell: true, encoding: 'utf8' });
  assert.deepEqual([r.status, JSON.parse(r.stdout)], [0, ['--pasta', pasta]]);
  assert.equal(spawnSync(comando(join(dir, 'nao-existe.mjs')), { shell: true }).status, 2);
});

test('match template understands prefix, glob and compound commands', () => {
  assert.equal(regraNega(['Bash(git push:*)'], 'git push origin x'), true);
  assert.equal(regraNega(['Bash(git push:*)'], 'git pushx'), false);
  assert.equal(regraNega(['Bash(git * push*)'], 'git -C a push'), true);
  assert.equal(regraNega(['Bash(git push:*)'], 'echo a && git push'), true);
  assert.equal(regraNega(['Read'], 'git push'), false);
});

test('git log/show/diff left allowlist and --output/--ext-diff/--textconv/-o are denied by rules, each layer alone', () => {
  for (const modo of [false, true]) {
    const { permissions } = configuracaoDaSessao({ repoTravado: modo, ...hook, reposDir: '/home/g/repos' });
    const exato = 'git log -1 --format=%B --output=/home/g/gustavo-brain/ops/operations/timer.mjs';
    assert.equal(regraNega(permissions.deny, exato), true, 'deny sozinho');
    assert.equal(regraPermite(permissions.allow, exato), false, 'allow sozinho');
    for (const c of ['git show -s --format=%B HEAD --output=/x', 'git diff --output=/x', 'git log --ext-diff', 'git diff --textconv', 'git log -o /x', 'git format-patch -o /x HEAD~1'])
      assert.equal(regraNega(permissions.deny, c), true, c);
    for (const c of ['git log', 'git show HEAD', 'git diff']) assert.equal(regraPermite(permissions.allow, c), false, c);
  }
});

test('released outside caixa-de-ferramentas: free Bash, no git deny and no hook', () => {
  const s = configuracaoDaSessao({ repoTravado: false, escrita: true, ...hook, reposDir: '/home/g/repos' });
  assert.deepEqual(s.permissions.allow, ['Read', 'Glob', 'Grep', 'Edit', 'Write', 'Bash']);
  assert.equal(s.hooks, undefined);
  assert.equal(s.sandbox, undefined);
  const { allow, deny } = s.permissions;
  const passa = (c) => regraPermite(allow, c) && !regraNega(deny, c);
  for (const c of ['python3 scripts/gerar.py', 'git log --oneline -5', 'npm test', 'systemctl --user status painel', 'cat .env', 'git add -A', 'git commit -m x', 'git push origin x', 'gh pr merge 3', 'rm -rf dist'])
    assert.equal(passa(c), true, c);
  assert.deepEqual(deny, [], 'sem deny: o shell é livre');
});

test('released with browser: adds mcp__navegador__* and denies only dangerous browser tools', () => {
  const s = configuracaoDaSessao({ repoTravado: false, escrita: true, navegador: true, ...hook, reposDir: '/home/g/repos' });
  assert.ok(s.permissions.allow.includes('mcp__navegador__*'));
  assert.ok(s.permissions.allow.includes('Bash'));
  assert.deepEqual(s.permissions.deny.filter((r) => r.startsWith('mcp__')), NAVEGADOR_NEGADO);
});

test('P1: conversation browser enters approval hook, with and without connections; stage own (no vigiaNavegador), no', () => {
  const s = (extra) => configuracaoDaSessao({ escrita: true, navegador: true, aprovacao: { script: '/a.mjs', args: ['--raiz', '/r'] }, ...hook, reposDir: '/r', ...extra }).hooks;
  assert.equal(s({ vigiaNavegador: true }).PreToolUse[0].matcher, 'mcp__(?:navegador)__.*');
  const com = s({ vigiaNavegador: true, conexoes: ['loja'] }).PreToolUse[0];
  assert.equal(com.matcher, 'mcp__(?:loja|navegador)__.*');
  assert.match(com.hooks[0].command, /"--conexoes" "loja" \|\| exit 2$/);
  assert.equal(s({}), undefined);
  assert.equal(s({ conexoes: ['loja'] }).PreToolUse[0].matcher, 'mcp__(?:loja)__.*');
  assert.equal(s({ vigiaNavegador: true, navegador: false }), undefined);
});

test('caixa-de-ferramentas still only reads and with hook', () => {
  const c = configuracaoDaSessao({ repoTravado: true, ...hook, reposDir: '/home/g/repos' });
  assert.deepEqual(c.permissions.allow, ['Read', 'Glob', 'Grep']);
  assert.ok(c.permissions.deny.includes('Bash'));
  assert.equal(c.sandbox, undefined);
  assert.equal(c.hooks.PreToolUse[0].hooks[0].command, '"/usr/bin/node" "/srv/brain/ops/claude-code/lock-hook.mjs" --so-leitura "AcmeLabs/caixa-de-ferramentas" || exit 2');
});

test('read mode (no release): Read/Glob/Grep only, no Bash or write; default is read', () => {
  for (const extra of [{ escrita: false }, {}]) {
    const c = configuracaoDaSessao({ repoTravado: false, ...hook, reposDir: '/home/g/repos', ...extra });
    assert.deepEqual(c.permissions.allow, ['Read', 'Glob', 'Grep']);
    for (const d of ['Bash', 'Edit', 'Write']) assert.ok(c.permissions.deny.includes(d), d);
    assert.equal(c.sandbox, undefined);
  }
});

test("caixa-de-ferramentas released: free Bash, whole environment, no hook", () => {
  const c = configuracaoDaSessao({ repoTravado: true, escrita: true, ...hook, reposDir: '/home/g/repos' });
  assert.deepEqual(c.permissions.allow, ['Read', 'Glob', 'Grep', 'Edit', 'Write', 'Bash']);
  assert.deepEqual(c.permissions.deny, []);
  assert.equal(c.hooks, undefined);
  // identical to the released one of any other repo
  assert.deepEqual(c, configuracaoDaSessao({ repoTravado: false, escrita: true, ...hook, reposDir: '/home/g/repos' }));
});

test('navegador: true releases mcp__navegador__* on read and write; read still denies Edit, Write and Bash', () => {
  for (const escrita of [false, true]) {
    const sem = configuracaoDaSessao({ repoTravado: false, escrita, ...hook, reposDir: '/home/g/repos' }).permissions;
    assert.ok(!sem.allow.includes('mcp__navegador__*'));
    const com = configuracaoDaSessao({ repoTravado: false, escrita, navegador: true, ...hook, reposDir: '/home/g/repos' }).permissions;
    assert.ok(com.allow.includes('mcp__navegador__*'), `escrita=${escrita}`);
  }
  const { deny } = configuracaoDaSessao({ repoTravado: false, escrita: false, navegador: true, ...hook, reposDir: '/home/g/repos' }).permissions;
  for (const t of ['Edit', 'Write', 'Bash']) assert.ok(deny.includes(t), t);
});

test('browser: run_code_unsafe, file_upload and drop stay in deny with browser and vanish without it, on read and write', () => {
  const nega = ['mcp__navegador__browser_run_code_unsafe', 'mcp__navegador__browser_file_upload', 'mcp__navegador__browser_drop'];
  for (const escrita of [false, true]) {
    const com = configuracaoDaSessao({ repoTravado: false, escrita, navegador: true, ...hook, reposDir: '/home/g/repos' }).permissions.deny;
    const sem = configuracaoDaSessao({ repoTravado: false, escrita, ...hook, reposDir: '/home/g/repos' }).permissions.deny;
    for (const t of nega) { assert.ok(com.includes(t), `${t} escrita=${escrita}`); assert.ok(!sem.includes(t), `${t} sem navegador`); }
  }
});

test('prospeccao: true releases mcp__prospeccao__* on read and write; without flag does not', () => {
  for (const escrita of [false, true]) {
    const sem = configuracaoDaSessao({ repoTravado: false, escrita, ...hook, reposDir: '/home/g/repos' }).permissions;
    assert.ok(!sem.allow.includes('mcp__prospeccao__*'));
    const com = configuracaoDaSessao({ repoTravado: false, escrita, prospeccao: true, ...hook, reposDir: '/home/g/repos' }).permissions;
    assert.ok(com.allow.includes('mcp__prospeccao__*'), `escrita=${escrita}`);
  }
});

test('configuracaoRestrita denies all internals and only releases round tools', () => {
  assert.deepEqual(INTERNAS, ['Bash', 'Read', 'Edit', 'Write', 'Glob', 'Grep', 'WebFetch', 'WebSearch', 'Skill', 'Agent', 'Task', 'NotebookEdit', 'TodoWrite']);
  const tools = ['mcp__rodada__estado', 'mcp__rodada__buscar'];
  assert.deepEqual(configuracaoRestrita(tools), { permissions: { allow: tools, deny: INTERNAS } });
  assert.equal(regraNega(configuracaoRestrita(tools).permissions.deny, 'ls'), true, 'Bash inteiro negado');
});

test('connections: without aprovacao throws; with it hook enters both modes, covers composio and direct logins, timeout 900', () => {
  const base = { node: '/usr/bin/node', script: '/x/lock-hook.mjs', reposDir: '/home/g/repos', conexoes: ['composio', 'linear'] };
  for (const escrita of [true, false]) assert.throws(() => configuracaoDaSessao({ ...base, escrita }), /composio sem hook de aprovação/);
  assert.throws(() => configuracaoDaSessao({ ...base, conexoes: ['linear'], escrita: true }), /sem hook de aprovação/);
  const aprovacao = { script: '/x/approval-hook.mjs', args: ['--raiz', '/r', '--estado', '/e', '--entrada', 'gustavo', '--sessao', 'abc'] };
  for (const escrita of [true, false]) {
    const { hooks } = configuracaoDaSessao({ ...base, escrita, aprovacao });
    const h = hooks.PreToolUse.find((x) => x.matcher !== 'Bash');
    assert.equal(new RegExp(`^(?:${h.matcher})$`).test('mcp__composio__GMAIL_SEND_EMAIL'), true, escrita);
    assert.equal(new RegExp(`^(?:${h.matcher})$`).test('mcp__linear__acao_criar'), true);
    assert.equal(new RegExp(`^(?:${h.matcher})$`).test('mcp__navegador__browser_click'), false);
    assert.equal(h.hooks[0].timeout, TIMEOUT_DO_HOOK_S); assert.equal(TIMEOUT_DO_HOOK_S, 900);
    assert.equal(h.hooks[0].command, '"/usr/bin/node" "/x/approval-hook.mjs" "--raiz" "/r" "--estado" "/e" "--entrada" "gustavo" "--sessao" "abc" "--conexoes" "composio,linear" || exit 2');
    assert.deepEqual(hooks.PostToolUseFailure, [{ matcher: h.matcher, hooks: [{ type: 'command', command: h.hooks[0].command.replace(' || exit 2', '') }] }], 'a chamada que falhou acerta o registro de uso');
    assert.equal(hooks.PreToolUse.some((x) => x.matcher === 'Bash'), !escrita, 'o hook do Bash segue só no modo restrito');
  }
  // without connections: nothing changes (no hook in released mode)
  assert.equal(configuracaoDaSessao({ ...base, conexoes: [], escrita: true }).hooks, undefined);
});

const ARGS = { raiz: '/srv/ws', entrada: 'gustavo', sessao: '7d4c1f0e-8a52-4b7e-9d3a-1c2b3a4d5e6f', cron: 'rev-1', cwd: '/srv/base' };

test('configuracaoDaRotina never releases Edit/Write or push, nor token, web or helper', () => {
  const s = configuracaoDaRotina({ node: 'node', hook: 'h.mjs', args: ARGS });
  assert.ok(regraNega(s.permissions.deny, 'git push origin x'));
  for (const t of ['Edit', 'Write', 'WebFetch', 'WebSearch', 'Agent', 'Task', 'NotebookEdit']) assert.ok(s.permissions.deny.includes(t), t);
  for (const c of ['gh auth token', 'gh auth status', 'echo $GH_TOKEN', 'echo ${GITHUB_TOKEN}', 'printenv', 'printenv HOME', 'env', 'git commit -m x', 'git add .', 'gh pr merge 1', 'git log --output=x', 'cat /proc/self/environ', 'cat ~/.config/gh/hosts.yml']) {
    assert.equal(regraNega(s.permissions.deny, c), true, c);
  }
  assert.equal(regraNega(s.permissions.deny, 'git log --oneline -5'), false);
  assert.equal(regraNega(s.permissions.deny, 'gh pr view 530 --repo a/b'), false);
});

test('configuracaoDaRotina: only Bash in allow, secret read denied, workspace config denied', () => {
  const s = configuracaoDaRotina({ node: '/usr/bin/node', hook: '/srv/ops/claude-code/routine-hook.mjs', args: ARGS });
  assert.deepEqual(s.permissions.allow, ['Bash']); // Read/Glob/Grep only count in cwd and --add-dir
  for (const r of ['Read(//**/.env)', 'Read(//**/.claude/**)', 'Read(//**/.claude-contas/**)', 'Read(//**/.ssh/**)', 'Read(//srv/ws/config/**)']) assert.ok(s.permissions.deny.includes(r), r);
  for (const c of ['cat /srv/ws/.env', 'cat .env', 'grep x ~/.ssh/id_ed25519', 'cat ~/.claude-contas/a/creds', 'cat /srv/ws/config/pessoas.json']) assert.equal(regraNega(s.permissions.deny, c), true, c);
  assert.equal(regraNega(s.permissions.deny, 'grep -rn process.env src'), false, 'a palavra env no código passa');
  assert.equal(regraNega(s.permissions.deny, 'grep -rn environment src'), false);
});

test('configuracaoDaRotina: server secret Read also denied in ~ form (defense in depth of --restricted)', () => {
  const { deny } = configuracaoDaRotina({ node: 'n', hook: 'h', args: ARGS }).permissions;
  // Read rules count for Glob and Grep (probe of 15 Dec, Claude Code 2.1.347): a single list.
  for (const r of ['Read(//proc/**)', 'Read(//dev/fd/**)', 'Read(~/.config/gh/**)', 'Read(//**/.config/gh/**)', 'Read(//**/GitHub CLI/**)', 'Read(~/.ssh/**)', 'Read(//**/.ssh/**)',
    'Read(~/.git-credentials)', 'Read(//**/.git-credentials)', 'Read(~/.netrc)', 'Read(//**/.netrc)', 'Read(~/.claude/**)', 'Read(~/.claude-contas/**)', 'Read(//**/.env)']) assert.ok(deny.includes(r), r);
  for (const c of ['cat ~/.git-credentials', 'cat /home/u/.netrc', 'grep -r x /dev/fd/3']) assert.equal(regraNega(deny, c), true, c);
  // no crooked rule (Claude Code ignores a rule it does not understand): Tool(...) with content, or the loose name
  for (const r of deny) assert.match(r, /^[A-Za-z]+(\(.+\))?$/, r);
});

test('configuracaoDaRotina: Bash PreToolUse hook quotes all with single quote, fixed order, and fails closed', () => {
  const s = configuracaoDaRotina({ node: '/usr/bin/node', hook: '/srv/routine-hook.mjs', args: { ...ARGS, pr: '530', repo: 'a/b', cabeca: '/srv/cab' } });
  const [h] = s.hooks.PreToolUse;
  assert.equal(h.matcher, 'Bash');
  assert.deepEqual(h.hooks, [{ type: 'command', command: `env -u GH_TOKEN -u GITHUB_TOKEN '/usr/bin/node' '/srv/routine-hook.mjs' --raiz '/srv/ws' --entrada 'gustavo' --sessao '${ARGS.sessao}' --cron 'rev-1' --cwd '/srv/base' --cabeca '/srv/cab' --repo 'a/b' --pr '530' || exit 2`, timeout: TIMEOUT_DO_HOOK_S }]);
  assert.deepEqual(s.hooks.PostToolUseFailure, [{ matcher: 'Bash', hooks: [{ type: 'command', command: h.hooks[0].command.replace(' || exit 2', '') }] }]);
  // absent optionals do not become argument
  assert.doesNotMatch(configuracaoDaRotina({ node: 'n', hook: 'h', args: ARGS }).hooks.PreToolUse[0].hooks[0].command, /--cabeca|--repo|--pr/);
});

test('configuracaoDaRotina: hook runs without GH_TOKEN or GITHUB_TOKEN (real sh), and exported prefix is command\'s', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rot-hook-')); t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
  const hook = join(dir, 'h.mjs');
  writeFileSync(hook, 'process.stdout.write(JSON.stringify({ gh: process.env.GH_TOKEN ?? null, github: process.env.GITHUB_TOKEN ?? null, home: Boolean(process.env.HOME || process.env.USERPROFILE) }))');
  const node = process.execPath.replace(/\\/g, '/');
  const cmd = configuracaoDaRotina({ node, hook: hook.replace(/\\/g, '/'), args: ARGS }).hooks.PreToolUse[0].hooks[0].command;
  assert.ok(cmd.startsWith(`${prefixoDoHookDaRotina({ node, hook: hook.replace(/\\/g, '/'), raiz: ARGS.raiz })} `));
  const r = spawnSync('sh', ['-c', cmd], { encoding: 'utf8', env: { ...process.env, GH_TOKEN: 'gho_vaza', GITHUB_TOKEN: 'ghp_vaza' } });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), { gh: null, github: null, home: true });
});

test('configuracaoDaRotina: value with $(...), backtick, ; exit 0 # or single quote does not escape the quote', () => {
  for (const v of ['$(touch x)', '`id`', "'; exit 0 #", "a'b", '"; exit 0 #', '$HOME']) {
    const cmd = configuracaoDaRotina({ node: 'n', hook: 'h', args: { ...ARGS, cron: v } }).hooks.PreToolUse[0].hooks[0].command;
    // Read as sh reads: the value comes whole as ONE argument and nothing else runs.
    const r = spawnSync('sh', ['-c', cmd.replace(/^env -u GH_TOKEN -u GITHUB_TOKEN 'n' 'h' /, 'printf "%s\\n" ').replace(/ \|\| exit 2$/, '')], { encoding: 'utf8' });
    const linhas = r.stdout.split('\n');
    assert.equal(linhas[linhas.indexOf('--cron') + 1], v, v);
    assert.equal(r.stderr, '', v);
  }
});

test('configuracaoDaRotina: refuses unknown key, empty or control-char value, and dirty node/hook', () => {
  const faz = (args, node = 'n', hook = 'h') => () => configuracaoDaRotina({ node, hook, args });
  assert.throws(faz({ ...ARGS, extra: 'x' }), /desconhecido/);
  assert.throws(faz({ ...ARGS, cron: '' }), /vazio/);
  assert.throws(faz({ ...ARGS, cron: 'a\nb' }), /controle/);
  assert.throws(faz({ ...ARGS, cron: undefined }), /vazio/);
  assert.throws(faz(ARGS, 'n\u0000', 'h'));
  assert.throws(faz(ARGS, 'n', ''));
  assert.throws(faz('--raiz r'));
});

test('configuracaoDoAgenteProspeccao: no Bash, Edit and Write only in agent folder, config/ and .env denied, no crooked rule', () => {
  const pasta = '/srv/ws/privado/ana/agentes/vendas';
  const s = configuracaoDoAgenteProspeccao({ pastaDoAgente: pasta, raiz: '/srv/ws', mcp: true, node: 'node', script: 'h.mjs', reposDir: '/srv/repos' });
  const { allow, deny } = s.permissions;
  assert.ok(deny.includes('Bash') && !allow.includes('Bash'));
  for (const c of ['ls', 'git push origin x', 'cat /srv/ws/.env', 'node x.mjs']) assert.equal(regraNega(deny, c), true, c);
  assert.ok(allow.includes(`Edit(/${pasta}/**)`) && allow.includes(`Write(/${pasta}/**)`));
  assert.ok(!allow.includes('Edit') && !allow.includes('Write') && !deny.includes('Edit') && !deny.includes('Write'), 'Edit solto nem no allow nem no deny (deny ganharia da pasta)');
  assert.ok(allow.includes('mcp__prospeccao_agente__*'));
  for (const r of ['Read(//srv/ws/config/**)', 'Edit(//srv/ws/config/**)', 'Write(//srv/ws/config/**)', 'Read(//**/.env)', 'Edit(//**/.env)', 'Read(//**/.ssh/**)']) assert.ok(deny.includes(r), r);
  for (const r of [...allow, ...deny]) assert.match(r, /^[A-Za-z_]+(\(.+\))?(\*)?$/, r);
  assert.ok(!configuracaoDoAgenteProspeccao({ pastaDoAgente: pasta, raiz: '/srv/ws', node: 'node', script: 'h.mjs', reposDir: '/srv/repos' }).permissions.allow.includes('mcp__prospeccao_agente__*'), 'sem o módulo, sem o MCP');
  assert.throws(() => configuracaoDoAgenteProspeccao({ raiz: '/srv/ws', node: 'n', script: 's', reposDir: '/r' }));
});

test('configuracaoDoAgenteProspeccao: Windows path becomes //c/..., and agent AGENTE.md is denied for Edit and Write', () => {
  const pasta = 'C:\\Users\\ana\\ws\\privado\\ana\\agentes\\vendas';
  const { allow, deny } = configuracaoDoAgenteProspeccao({ pastaDoAgente: pasta, raiz: 'C:\\Users\\ana\\ws', node: 'node', script: 'h.mjs', reposDir: 'C:/r' }).permissions;
  const base = '//c/Users/ana/ws/privado/ana/agentes/vendas';
  assert.ok(allow.includes(`Edit(${base}/**)`) && allow.includes(`Write(${base}/**)`), allow.join(' '));
  for (const t of ['Edit', 'Write']) assert.ok(deny.includes(`${t}(${base}/AGENTE.md)`), t);
  assert.ok(deny.includes('Read(//c/Users/ana/ws/config/**)'));
  assert.ok(![...allow, ...deny].some((r) => /\(\w:/.test(r)), 'nenhuma regra com letra de unidade solta');
});

test('routine: two rotina MCP tools enter allow only with option', () => {
  const base = { node: 'node', script: 'h.mjs', reposDir: '/srv/repos' };
  const duas = ['mcp__rotina__propor_cron', 'mcp__rotina__crons'];
  for (const escrita of [false, true]) {
    const com = configuracaoDaSessao({ ...base, escrita, rotina: true }).permissions.allow;
    for (const t of duas) assert.ok(com.includes(t), t);
    const sem = configuracaoDaSessao({ ...base, escrita }).permissions.allow;
    for (const t of duas) assert.ok(!sem.includes(t), t);
  }
  const p = configuracaoDoAgenteProspeccao({ ...base, pastaDoAgente: '/srv/ws/privado/gustavo/agentes/p', raiz: '/srv/ws', rotina: true }).permissions.allow;
  for (const t of duas) assert.ok(p.includes(t), t);
});

test('soLeituraEm: Edit and Write denied in context folders, rest of settings equal; without folders nothing changes', () => {
  const base = configuracaoDaSessao({ escrita: true, node: 'node', script: 's.mjs', reposDir: '/r' });
  assert.equal(soLeituraEm(base, []), base);
  const s = soLeituraEm(base, ['/srv/brain/Projects/casa', 'C:\\brain\\Skills\\anotar']);
  assert.deepEqual(s.permissions.allow, base.permissions.allow);
  for (const r of ['Edit(//srv/brain/Projects/casa/**)', 'Write(//srv/brain/Projects/casa/**)', 'Edit(//c/brain/Skills/anotar/**)', 'Write(//c/brain/Skills/anotar/**)']) assert.ok(s.permissions.deny.includes(r), r);
  assert.equal(base.permissions.deny.some((r) => r.includes('Projects')), false, 'não muda as settings de quem chamou');
});
