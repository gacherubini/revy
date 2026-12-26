// Labels and deadline of approval requests on the dashboard. The review request swaps the buttons: Send = accept (the timer
// sends later) and Discard = refuse.
import { tx } from './language.mjs';
export const rotulosDoPedido = (a) => a?.tipo === 'review' ? { sim: tx('Enviar'), nao: tx('Descartar') }
  : a?.tipo === 'merge' ? { sim: tx('Juntar'), nao: tx('Agora não') } : a?.tipo === 'tests' ? { sim: tx('Liberar testes'), nao: tx('Agora não') }
  : { sim: tx('Aceitar'), nao: tx('Recusar') };
// The row of an engine request that warns about what changes how things run.
export const eAlerta = (a, rotulo) => (a?.tipo === 'merge' || a?.tipo === 'tests') && rotulo === 'Atenção';

// The review request can also be approved or ask changes from the dashboard: the owner picks the send event (Send is a comment).
// Closed list, only engine labels; the server checks again (ops/routines/constants.mjs). Third-party text never enters here.
export const eventosDoPedido = (a) => a?.tipo === 'review' ? [{ evento: 'APPROVE', rotulo: tx('Aprovar'), aviso: tx('Aceito. Aprovo a PR em até 1 min.') }, { evento: 'REQUEST_CHANGES', rotulo: tx('Pedir mudanças'), aviso: tx('Aceito. Peço as mudanças em até 1 min.') }] : [];

export function prazoDoPedido(expira, agora = Date.now()) {
  const min = Math.max(0, Math.ceil((expira - agora) / 60000));
  if (min > 48 * 60) return tx`vence em ${Math.round(min / 1440)} dias`;
  if (min > 90) return tx`vence em ${Math.round(min / 60)} h`;
  return tx`vence em ${min} min`;
}
