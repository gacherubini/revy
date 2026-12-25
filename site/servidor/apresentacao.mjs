// The new agent's first speech: the hidden request the server sends in the owner's place (never appears as their message).
import { idiomaDaPessoa } from '../../ops/agente/idioma.mjs';
import { lerAgentes, REVY } from '../../ops/agente/agentes.mjs';
import { FIM_DO_TURNO, FORMATO_DA_FALA } from '../../ops/agente/formato-da-fala.mjs';
import { estadoAgentes } from './agentes.mjs';
import { nomeDe } from './perfil.mjs';
import { executorDe } from '../../ops/rotinas/evento.mjs';
import { proporCron, pendentes, linhasDoEvento } from '../../ops/empresa/brain.mjs';
import { descreverHorario, lerCrons, validarHorario } from '../../ops/aprovacao/crons.mjs';
import { lerBlocos } from '../publico/blocos.mjs';
import { MARCA_DO_DONO, MARCA_DO_PAINEL, semFormatoDoPainel } from '../publico/formato-do-painel.mjs';

// The block format only the dashboard understands (Telegram and WhatsApp would show the raw JSON): goes only on dashboard routes, along with
// that time's message, in an agent conversation. What the dashboard stores as the owner's message stays only their text.
// semFormatoDoPainel undoes: what becomes the owner's speech (progress, title, bubble) goes through it.
export const comFormatoDoPainel = (texto) => `${MARCA_DO_PAINEL}\n${FORMATO_DA_FALA}\n\n${FIM_DO_TURNO}\n\n${MARCA_DO_DONO}\n${texto}`;
export { semFormatoDoPainel };

export function pedidoDeApresentacao(raiz, pessoa, id) {
  const a = lerAgentes(raiz)[id];
  const contas = (estadoAgentes(raiz, pessoa, id).agentes[0]?.contas ?? []).map((c) => c.apelido ? `${c.toolkit} (${c.apelido})` : c.toolkit);
  return [
    `[Painel: o dono ${nomeDe(raiz, pessoa)} acabou de criar você e abriu a primeira conversa. Ele ainda não escreveu nada: fale primeiro.]`,
    `Você é ${a.nome}.`,
    a.faz ? `O que você faz, nas palavras dele: ${a.faz}` : '',
    a.instrucoes ? `Instruções que ele deu:\n${a.instrucoes}` : '',
    contas.length ? `Contas conectadas a você: ${contas.join(', ')}.` : 'Você ainda não tem contas conectadas.',
    '',
    `Faça assim, em ${idiomaDaPessoa(raiz, pessoa) === 'en' ? 'inglês' : 'português'}, com tom natural e curto:
1. Cumprimente ${nomeDe(raiz, pessoa)} pelo nome e diga em uma ou duas frases o que você faz, pelo que ele escreveu.
2. Diga que quer acertar o formato logo de cara e faça UMA pergunta curta com opções (bloco opcoes). Se precisar, uma segunda pergunta depois que ele responder (por exemplo, o horário). No máximo duas perguntas.
3. Com as respostas, proponha UMA rotina com o bloco rotina e diga em uma frase o que ela faz e quando. Não crie nada além da proposta.`,
  ].filter((x) => x !== '').join('\n\n');
}

// ---- routine proposal written in the speech ----

// Revy is the agent without `agente` in the proposal and routine (validarAgenteDaRotina writes it so).
const doMesmo = (c, agente) => (c.agente ?? REVY) === (agente ?? REVY);
const igual = (c, agente, r) => doMesmo(c, agente) && c.pedido === r.pedido && c.horario === r.horario;
// Text the agent read (email, page, another person's message) may induce a ```rotina block: so there is a cap of the agent's
// proposals waiting for the owner, and the proposal is never created without their click.
export const MAX_PROPOSTAS_ABERTAS = 2;

// The agent's speech brought ```rotina blocks: each becomes a pending proposal in the queue (the bell shows it and the conversation too), linked
// to the agent, up to the cap. Nothing is created here: only the owner's "Create" (the same approval as the bell). Bad block, invalid time,
// equal proposal already pending or created, or cap full: does not propose. Never brings down the reply.
export async function proporRotinaDaFala(raiz, pessoa, agente, fala, agora = Date.now()) {
  const { rotinas } = lerBlocos(fala);
  const ids = [];
  for (const rotina of rotinas) {
    try {
      const r = { ...rotina, horario: validarHorario(rotina.horario) };
      const abertas = (await pendentes(raiz)).filter((p) => p.tipo === 'cron' && p.pessoa === pessoa && doMesmo(p, agente));
      if (abertas.length >= MAX_PROPOSTAS_ABERTAS || abertas.some((p) => igual(p, agente, r)) || lerCrons(raiz).some((c) => c.pessoa === pessoa && igual(c, agente, r))) continue;
      ids.push((await proporCron(raiz, { pessoa, horario: r.horario, pedido: r.pedido, ...(r.nome && { nome: r.nome }), agente, agora })).id);
    } catch { /* bad proposal: only the text stays */ }
  }
  return ids;
}

// This agent's routines for the conversation: the still pending proposals and the already created (the conversation matches by the block text).
export async function rotinasDoAgente(raiz, pessoa, agente) {
  const doAgente = (c) => c.pessoa === pessoa && doMesmo(c, agente);
  let agentes = {};
  try { agentes = lerAgentes(raiz); } catch { /* unreadable registry: the card shows the agent id */ }
  const quando = (c) => (c.gatilho ? { evento: linhasDoEvento(c, agentes), executorTipo: executorDe(c).tipo } : { quandoTexto: descreverHorario(c.horario) });
  return {
    pendentes: (await pendentes(raiz)).filter((p) => p.tipo === 'cron' && doAgente(p)).map((p) => ({ id: p.id, nome: p.nome ?? null, horario: p.horario, pedido: p.pedido, ...quando(p) })),
    criadas: lerCrons(raiz).filter(doAgente).map((c) => ({ id: c.id, nome: c.nome ?? null, horario: c.horario, pedido: c.pedido, ...quando(c) })),
  };
}
