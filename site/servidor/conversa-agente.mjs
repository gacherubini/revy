// The conversation of an owner's agent: its entry on the gateway. The model and effort are not the agent's: the
// conversation's apply, chosen in the chat selector as in Revy (the server receives what the browser sends).
import { lerAgentes, tipoDoAgente, idDaEntrada, idValido, REVY } from '../../ops/agente/agentes.mjs';
import { moduloLigado } from '../../ops/comum/cliente.mjs';
import { erro } from '../../ops/comum/util.mjs';

export function motorDoAgente(raiz, dono, agenteId) {
  const agentes = lerAgentes(raiz);
  if (!idValido(agenteId) || !Object.hasOwn(agentes, agenteId)) throw erro(404, 'Esse agente não existe mais.');
  // An agent with a pipeline (the Developer) or a Prospecting one only runs on Claude Code: the server refuses the gateway for it.
  // Prospecting only with the module on: off, the agent is common here too, as on screen (estadoAgentes).
  const lido = tipoDoAgente(agentes[agenteId]), tipo = lido === 'prospeccao' && !moduloLigado('prospeccao', raiz) ? 'comum' : lido;
  return { agente: agenteId, entrada: idDaEntrada(dono, agenteId), ...(tipo !== 'comum' && { soClaudeCode: true }), ...(tipo === 'prospeccao' && { tipo }) };
}

// Revy is the null agent in the database: 'revy' and null are the same.
export const mesmoAgente = (gravado, pedido) => (gravado ?? REVY) === (pedido ?? REVY);
