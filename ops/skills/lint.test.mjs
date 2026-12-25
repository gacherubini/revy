import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { errosDo, errosNovos, lint } from './lint.mjs';
import { raizDoMotor } from '../comum/raizes.mjs';
import { cenario } from './skills-do-motor.test.mjs';

const achadosDaMemoria = (r) => r.categorias.find((c) => c.id === 'memoria').achados;

const caminhos = (r) => r.categorias.find((c) => c.id === 'caminhos').achados.map((a) => a.mensagem);

test('estado/ citation does not count as missing path (state lives outside git and worktree)', (t) => {
  const raiz = mkdtempSync(join(tmpdir(), 'lint-'));
  t.after(() => rmSync(raiz, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
  writeFileSync(join(raiz, 'nota.md'), 'Veja `estado/emails-recrutamento.json` e `docs/nao-existe.md`.\n');
  const msgs = caminhos(lint(raiz));
  assert.ok(!msgs.some((m) => m.includes('estado/')));
  assert.ok(msgs.some((m) => m.includes('docs/nao-existe.md')), 'o resto continua conferido');
});

// Test workspace without ops/: code lives in engine, and citing it cannot become an error.
function workspaceTempSemOps(t, arquivos) {
  const raiz = mkdtempSync(join(tmpdir(), 'lint-ws-'));
  t.after(() => rmSync(raiz, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
  for (const [rel, texto] of Object.entries(arquivos)) writeFileSync(join(raiz, rel), texto);
  return raiz;
}

test('backticked path existing only in engine is no error', (t) => {
  const r = lint(workspaceTempSemOps(t, { 'STACK.md': 'Ver `ops/agente/config.mjs`.' }), { motor: raizDoMotor() });
  assert.deepEqual(caminhos(r).filter((e) => /ops\/agente\/config\.mjs/.test(e)), []);
});

test('memory: typed line counts as dated fact; undated or empty-text line still flagged', (t) => {
  const r = lint(workspaceTempSemOps(t, {
    'MEMORY.md': '- 2026-12-01 [prazo · até 2026-12-20 · Gmail "x"]: Entregar (via coleta)\n- sem data\n- 2026-10-11:\n',
  }), { motor: raizDoMotor() });
  const achados = achadosDaMemoria(r);
  assert.deepEqual(achados.map((a) => [a.arquivo, a.linha]), [['MEMORY.md', 2], ['MEMORY.md', 3]]);
  assert.deepEqual(achados.map((a) => a.mensagem), [
    'fato sem data (formato: `- AAAA-MM-DD: fato` ou `- AAAA-MM-DD [tipo · ...]: fato`)',
    'fato sem data (formato: `- AAAA-MM-DD: fato` ou `- AAAA-MM-DD [tipo · ...]: fato`)',
  ]);
});

test('errosNovos: moved-down line and grown entry are no new error; second equal in same file is', (t) => {
  const nota = (n, texto) => ({ 'AGENTS.md': '# A\n1. `MEMORY.md`\n', 'MEMORY.md': 'x'.repeat(n), 'nota.md': texto });
  const antes = errosDo(lint(workspaceTempSemOps(t, nota(9000, 'Ver `docs/a.md`.\n')))), depois = errosDo(lint(workspaceTempSemOps(t, nota(9900, 'um\ndois\nVer `docs/a.md`.\n'))));
  assert.ok(antes.some((e) => e.regra === 'entrada' && /limite/.test(e.mensagem)));
  assert.deepEqual(errosNovos(depois, antes), []);
  const dobrado = errosDo(lint(workspaceTempSemOps(t, nota(9000, 'Ver `docs/a.md`.\nE `docs/a.md`, `docs/b.md`.\n'))));
  assert.deepEqual(errosNovos(dobrado, antes).map((e) => [e.linha, e.mensagem]), [[2, '`docs/a.md` não existe'], [2, '`docs/b.md` não existe']]);
});

const achadosDeSkills = (r) => r.categorias.find((c) => c.id === 'skills').achados.map((a) => a.mensagem);
const LINHA = (nome) => `# SKILLS.md\n\n| Skill | Quando usar |\n|---|---|\n| \`${nome}\` | x |\n`;

test('part 8: SKILLS.md line for visible engine skill is no error', (t) => {
  const { raiz } = cenario(t, { motor: ['lint'] });
  writeFileSync(join(raiz, 'SKILLS.md'), LINHA('lint'));
  assert.deepEqual(achadosDeSkills(lint(raiz, { motor: raizDoMotor() })), []);
});

test('part 8: line for disabled engine skill says which module', (t) => {
  const { raiz } = cenario(t, { motor: ['entrevista'] });
  writeFileSync(join(raiz, 'SKILLS.md'), LINHA('entrevista'));
  assert.deepEqual(achadosDeSkills(lint(raiz, { motor: raizDoMotor() })),
    ['`entrevista` listada no SKILLS.md, mas a skill do motor está desligada (modulos.entrevista)']);
});

test('part 8: disabled engine skill line with folder holding only LOGS.md in workspace says which module', (t) => {
  const { raiz } = cenario(t, { motor: ['entrevista'], workspace: { 'Skills/entrevista/LOGS.md': '# Log\n' } });
  writeFileSync(join(raiz, 'SKILLS.md'), LINHA('entrevista'));
  assert.deepEqual(achadosDeSkills(lint(raiz, { motor: raizDoMotor() })),
    ['`entrevista` listada no SKILLS.md, mas a skill do motor está desligada (modulos.entrevista)']);
});

test('part 8: folder with only LOGS.md of engine skill passes, on or off; other name still error (pins second case)', (t) => {
  for (const modulos of [{}, { entrevista: true }]) {
    const { raiz } = cenario(t, { modulos, motor: ['entrevista'], workspace: { 'Skills/entrevista/LOGS.md': '# Log\n', 'Skills/qualquer/LOGS.md': '# Log\n' } });
    writeFileSync(join(raiz, 'SKILLS.md'), '# SKILLS.md\n\n| Skill | Quando usar |\n|---|---|\n');
    const msgs = achadosDeSkills(lint(raiz, { motor: raizDoMotor() }));
    assert.ok(!msgs.some((m) => m.includes('Skills/entrevista/')), JSON.stringify(msgs));
    assert.ok(msgs.includes('`Skills/qualquer/` sem SKILL.md'), JSON.stringify(msgs));
  }
});

test('tools: nonexistent Composio tool name is error; .env.example variable and right name no', (t) => {
  const raiz = mkdtempSync(join(tmpdir(), 'lint-tools-'));
  t.after(() => rmSync(raiz, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
  mkdirSync(join(raiz, 'config'));
  mkdirSync(join(raiz, 'Skills', 'rotina'), { recursive: true });
  writeFileSync(join(raiz, 'config', 'integracoes.json'), JSON.stringify({ composio: { url: 'https://x', modo: 'leitura', toolkits: { gmail: ['GMAIL_FETCH_EMAILS'], github: ['GITHUB_FIND_PULL_REQUESTS'] }, tools: ['GMAIL_FETCH_EMAILS', 'GITHUB_FIND_PULL_REQUESTS'] } }));
  writeFileSync(join(raiz, '.env.example'), 'GITHUB_APP_ID=\n');
  writeFileSync(join(raiz, 'Skills', 'rotina', 'SKILL.md'), 'Use `GMAIL_FETCH_EMAILS`, `composio_ana__GMAIL_FETCH_EMAILS`, `GMAIL_LER_TUDO`, `GITHUB_TOKEN`, `GITHUB_APP_ID` e `brain__ler`.\n');
  const achados = lint(raiz, { motor: raizDoMotor() }).categorias.find((c) => c.id === 'tools').achados;
  assert.equal(achados.length, 1);
  assert.match(achados[0].mensagem, /GMAIL_LER_TUDO/);
  assert.equal(achados[0].linha, 1);
});

test('tools: without integracoes.json category flags nothing', (t) => {
  const r = lint(workspaceTempSemOps(t, { 'TOOLS.md': 'Use `GMAIL_LER_TUDO`.' }), { motor: raizDoMotor() });
  assert.deepEqual(r.categorias.find((c) => c.id === 'tools').achados, []);
});

test('diary is day record: path no longer existing is no error; in other folder document it still is', (t) => {
  const raiz = workspaceTempSemOps(t, {});
  mkdirSync(join(raiz, 'docs', 'superpowers'), { recursive: true });
  writeFileSync(join(raiz, 'docs', 'superpowers', 'diario.md'), 'Usei `ops/saiu-daqui.mjs`.\n');
  writeFileSync(join(raiz, 'docs', 'superpowers', 'outro.md'), 'Veja `ops/nao-ha.mjs`.\n');
  const msgs = caminhos(lint(raiz));
  assert.ok(!msgs.some((m) => m.includes('saiu-daqui')));
  assert.ok(msgs.some((m) => m.includes('nao-ha')));
});
