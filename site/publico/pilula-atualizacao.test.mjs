import test from 'node:test';
import assert from 'node:assert/strict';
import { oQueMostrar } from './pilula-atualizacao.mjs';

test('without news, nothing', () => {
  assert.equal(oQueMostrar(), null);
  assert.equal(oQueMostrar({ base: 'aaa', atual: 'aaa' }), null);
  assert.equal(oQueMostrar({ base: 'aaa', atual: '' }), null, 'antes da primeira conferência');
  assert.equal(oQueMostrar({ base: '', atual: 'bbb' }), null, 'página sem versão (servidor antigo) não acusa mudança');
});

test('server version differs from page: reload', () => {
  const m = oQueMostrar({ base: 'aaa', atual: 'bbb' });
  assert.equal(m.tipo, 'painel');
  assert.equal(m.texto, 'Nova versão');
  assert.equal(m.botao, 'Recarregar');
});

test('with chat field filled, new dashboard waits', () => {
  assert.equal(oQueMostrar({ base: 'aaa', atual: 'bbb', digitando: true }), null);
});

test('ready app comes before new dashboard and shows even with field filled', () => {
  for (const digitando of [false, true]) {
    const m = oQueMostrar({ app: '0.3.3', base: 'aaa', atual: 'bbb', digitando });
    assert.equal(m.tipo, 'app');
    assert.equal(m.texto, 'Atualização pronta');
    assert.equal(m.botao, 'Reiniciar');
    assert.match(m.dica, /0\.3\.3/);
  }
});

test('Mac app unable to swap itself: Nova versão · Baixar', () => {
  const m = oQueMostrar({ app: '0.3.6', appAcao: 'baixar', base: 'aaa', atual: 'bbb' });
  assert.equal(m.tipo, 'app');
  assert.equal(m.texto, 'Nova versão');
  assert.equal(m.botao, 'Baixar');
  assert.match(m.dica, /0\.3\.6/);
  assert.equal(oQueMostrar({ app: '0.3.6', appAcao: 'outra' }).botao, 'Reiniciar');
});
