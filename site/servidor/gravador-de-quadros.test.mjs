import test from 'node:test';
import assert from 'node:assert/strict';
import { analisarQuadros } from './gravador-de-quadros.mjs';

const quadro = (t, fim, n) => ({ t, fim, n, chaves: ['cv-msg:oi'], cru: false });

test('off end: single measure, before paint, does not count, even with busy machine and far next frame', () => {
  assert.deepEqual(analisarQuadros([quadro(0, 0, 9), quadro(967, 219, 1), quadro(1290, 0, 40)]).foraDoFim, []);
});

test('off end: who stayed away over a frame counts, returning or not, briefly or stopped', () => {
  assert.deepEqual(analisarQuadros([quadro(0, 0, 9), quadro(967, 219, 2), quadro(1000, 0, 40)]).foraDoFim, ['967: 219px']);
  assert.deepEqual(analisarQuadros([quadro(0, 0, 9), quadro(967, 219, 1), quadro(983, 300, 1), quadro(1000, 0, 40)]).foraDoFim, ['967: 219px']);
  assert.deepEqual(analisarQuadros([quadro(0, 0, 9), quadro(967, 219, 200)]).foraDoFim, ['967: 219px']);
});
