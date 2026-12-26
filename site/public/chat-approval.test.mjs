import test from 'node:test';
import assert from 'node:assert/strict';
import { SIM, alvoDoSim, ehSim } from './chat-approval.mjs';
import { SIM as SIM_DO_TELEGRAM } from '../../ops/channel/card-proposal.mjs';

test('chat list is Telegram one (#216)', () => {
  assert.deepEqual([...SIM].sort(), [...SIM_DO_TELEGRAM].sort());
});

test('ehSim: yes variations approve; loose chat word not', () => {
  for (const t of ['sim', 'Sim', 'SIM!', ' sim. ', 's', 'pode', 'Pode sim', 'sim, pode', 'yes']) assert.equal(ehSim(t), true, t);
  for (const t of ['ok', 'beleza', 'aceitei', 'aceito', 'isso', 'sim manda pro joão', 'não', '', null]) assert.equal(ehSim(t), false, String(t));
});

test('alvoDoSim: one request approves; none goes to agent; several asks card', () => {
  assert.deepEqual(alvoDoSim([]), { tipo: 'nenhum' });
  assert.deepEqual(alvoDoSim([{ id: 'a' }]), { tipo: 'um', id: 'a' });
  const v = alvoDoSim([{ id: 'a' }, { id: 'b' }]);
  assert.equal(v.tipo, 'varios');
  assert.match(v.aviso, /^2 pedidos .*cartão/);
});
