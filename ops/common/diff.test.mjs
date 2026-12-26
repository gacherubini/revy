import test from 'node:test';
import assert from 'node:assert/strict';

async function comparar(antes, depois) {
  const { diferenca } = await import('./diff.mjs');
  return diferenca(antes, depois);
}

test('changes a line preserving context and numbers of both files', async () => {
  assert.deepEqual(await comparar('# Skill\nantiga\nfim\n', '# Skill\nnova\nfim\n'), [
    { tipo: 'igual', texto: '# Skill', antes: 1, depois: 1 },
    { tipo: 'removida', texto: 'antiga', antes: 2, depois: null },
    { tipo: 'adicionada', texto: 'nova', antes: null, depois: 2 },
    { tipo: 'igual', texto: 'fim', antes: 3, depois: 3 },
  ]);
});

test('preserves empty lines and records missing final newline', async () => {
  const linhas = await comparar('a\n\nb\n', 'a\n\nb');
  assert.equal(linhas.filter(l => l.tipo === 'igual').length, 2);
  assert.deepEqual(linhas.slice(2), [
    { tipo: 'removida', texto: 'b', antes: 3, depois: null },
    { tipo: 'adicionada', texto: 'b', antes: null, depois: 3, semQuebra: true },
  ]);
  assert.deepEqual(await comparar('', ''), []);
});

test('rebuilds both documents even with thousands of lines', async () => {
  const antes = Array.from({ length: 8000 }, (_, i) => `a${i}\n`).join('');
  const depois = antes.replace('a4000\n', 'substituída\nextra\n');
  const linhas = await comparar(antes, depois);
  for (const [tipo, original] of [['removida', depois], ['adicionada', antes]]) {
    assert.equal(linhas.filter(l => l.tipo !== tipo).map(l => l.texto + (l.semQuebra ? '' : '\n')).join(''), original);
  }
  assert.equal(linhas.filter(l => l.tipo !== 'igual').length, 3);
});
