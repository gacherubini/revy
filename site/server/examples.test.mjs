import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { exemplosDaPessoa } from './examples.mjs';

function pasta(skills) {
  const raiz = mkdtempSync(join(tmpdir(), 'exemplos-'));
  mkdirSync(join(raiz, 'Skills'));
  const linhas = ['| Skill | Quando usar |', '|---|---|'];
  for (const [nome, { para, corpo }] of Object.entries(skills)) {
    linhas.push(`| \`${nome}\` | usa |`);
    mkdirSync(join(raiz, 'Skills', nome));
    writeFileSync(join(raiz, 'Skills', nome, 'SKILL.md'),
      `---\nname: ${nome}\ndescription: d\ntools: brain\nowner: dono\n${para ? `para: ${para}\n` : ''}---\n\n# ${nome}\n\n${corpo}\n\n## Aprendizados\n`);
  }
  writeFileSync(join(raiz, 'SKILLS.md'), linhas.join('\n') + '\n');
  return raiz;
}
const ex = (...frases) => `## Exemplos de pedido\n${frases.map(f => `- "${f}"`).join('\n')}\n`;

test('one example per skill, without quotes, at most four', () => {
  const raiz = pasta({
    a: { corpo: ex('Pedido A1.', 'Pedido A2.') }, b: { corpo: ex('Pedido B.') }, c: { corpo: ex('Pedido C.') },
    d: { corpo: ex('Pedido D.') }, e: { corpo: ex('Pedido E.') },
  });
  const r = exemplosDaPessoa(raiz, { dono: true });
  assert.equal(r.length, 4);
  assert.equal(new Set(r.map(x => x.skill)).size, 4);
  for (const x of r) assert.match(x.texto, /^Pedido [A-E]\d?\.$/);
});

test('owner skill does not show to collaborator; example marked (dono) likewise, without suffix', () => {
  const raiz = pasta({
    resumo: { para: 'dono', corpo: ex('Resumo do dia.') },
    ensino: { corpo: ex('O que você sabe fazer?') },
    entrevista: { corpo: `## Exemplos de pedido\n- "Quero ensinar uma tarefa."\n- "Entrevista a @ana." (dono)\n` },
  });
  const colab = exemplosDaPessoa(raiz, { dono: false, semente: 1 }).map(x => x.texto);
  assert.ok(!colab.includes('Resumo do dia.'));
  assert.ok(!colab.some(t => t.includes('@ana')));
  const dono = exemplosDaPessoa(raiz, { dono: true }).map(x => x.texto);
  assert.ok(dono.includes('Resumo do dia.'));
});

test('seed rotates each skill examples', () => {
  const raiz = pasta({ a: { corpo: ex('Primeiro.', 'Segundo.') } });
  assert.equal(exemplosDaPessoa(raiz, { dono: true, semente: 0 })[0].texto, 'Primeiro.');
  assert.equal(exemplosDaPessoa(raiz, { dono: true, semente: 1 })[0].texto, 'Segundo.');
});

test('skill without section, or outside SKILLS.md, ignored; without skills returns empty list', () => {
  const raiz = pasta({ a: { corpo: 'sem exemplos' }, b: { corpo: ex('Pedido B.') } });
  assert.deepEqual(exemplosDaPessoa(raiz, { dono: true }).map(x => x.skill), ['b']);
  assert.deepEqual(exemplosDaPessoa(pasta({}), { dono: true }), []);
});

test('folder without SKILLS.md does not break', () => {
  assert.deepEqual(exemplosDaPessoa(mkdtempSync(join(tmpdir(), 'exemplos-')), { dono: true }), []);
});
