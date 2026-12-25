// A team member's request (their Revy or one of their agents) that the owner decides in the dashboard: after the decision the person's
// conversation goes on. Approved, their Revy runs again on the channel and the agent redoes the same call (which now matches by
// entry and hash, ops/approval/approval.mjs). Refused or expired, the person gets the notice outside the conversation.
import { chaveDaSessao, destinoDaChave, argvDeEntrega, rodarNoGateway } from "../agent/delegation.mjs";
import { agenteDaEntrada, lerAgentes, pessoaDaEntrada } from "../agent/agents.mjs";
import { contaDaEntrada } from "../channel/telegram-people.mjs";
import { contaDoZapDaEntrada, numeroParaEnvio } from "../channel/whatsapp.mjs";
import { idiomaDaPessoa } from "../agent/language.mjs";
import { fraseEm } from "../common/text.mjs";
import { estadoDoOpenClaw } from "../operations/spending.mjs";
import { acaoDoTitulo, marcarAvisado, vencidosSemAviso } from "./approval.mjs";
import { enviosDoMotor } from "./engine-sends.mjs";
import { destinoEhDaPessoa, enviarForaDaConversa } from "./outside-conversation.mjs";

export { enviosDoMotor };

// The person's conversation: the one the agent's request saved (`conversa`, that of whoever started the chain), the request's own key
// (their Revy on the channel or agent bot) or that of the delegated session. Only the person's own conversation, with their registered
// destination: another person's key or a number that is not theirs is neither resumed nor notified. The conversation with an agent's bot
// (agent:<person>--<agent>:telegram:direct:<id>), whether the request's or the one that started the chain, carries `entrada` and `conta` to
// go out through the same bot. If the bot account left the gateway, throws: nothing goes out, and never through Revy's bot.
function conversaDe(raiz, r) {
  const pessoa = pessoaDaEntrada(r.agente ?? "");
  const propria = !r.conversa && Boolean(destinoDaChave(r.chave));
  const chave = r.conversa ?? (propria ? r.chave : chaveDaSessao(raiz, r.agente, r.sessao));
  const alvo = destinoDaChave(chave);
  if (!alvo) return null;
  // The entry that owns the conversation (Revy, `person`, or an agent, `person--agent`): always of the same person as the request. The conversation
  // with another agent's bot only counts when it is the origin saved by the delegation; the key of the call itself is of the request's entry.
  const dona = /^agent:([^:]+):/.exec(String(chave))?.[1] ?? "";
  if (!pessoa || pessoaDaEntrada(dona) !== pessoa) return null;
  if (propria && dona.includes("--") && dona !== r.agente) return null;
  if (dona.includes("--") && chave === `agent:${dona}:telegram:direct:${alvo.destino}`) {
    const conta = contaDaEntrada(raiz, dona);
    if (!conta) throw new Error(`a conversa de ${dona} é com o bot do agente, que não está no gateway: nada foi enviado`);
    if (!destinoEhDaPessoa(raiz, pessoa, { ...alvo, entrada: dona })) return null;
    return { chave, ...alvo, entrada: dona, conta };
  }
  // The conversation with an agent's number: the same rule, by its account in the gateway; without it nothing goes out, never through Revy's number.
  if (dona.includes("--") && alvo.canal === "whatsapp" && chave === `agent:${dona}:whatsapp:direct:${alvo.destino}`) {
    if (!destinoEhDaPessoa(raiz, pessoa, alvo)) return null;
    const conta = contaDoZapDaEntrada(raiz, dona);
    if (!conta) throw new Error(`a conversa de ${dona} é com o número do agente, que não está no gateway: nada foi enviado`);
    return { chave, ...alvo, entrada: dona, conta };
  }
  if (dona !== pessoa || !destinoEhDaPessoa(raiz, pessoa, alvo)) return null;
  return { chave, ...alvo };
}

async function avisarNoCanal(raiz, r, { canal, destino, entrada, conta }, texto, enviar, estado) {
  const alvo = canal === "whatsapp" ? { chat: numeroParaEnvio(estado ?? estadoDoOpenClaw(), destino), ...(conta ? { conta } : {}) } : { chat: destino };
  await enviarForaDaConversa(raiz, { canal, pessoa: pessoaDaEntrada(r.agente), destino: alvo, entrada }, texto, enviar);
}

export async function retomarPedido({ raiz, aprovacao: r, decisao, rodar = rodarNoGateway(raiz), enviar = enviosDoMotor(raiz), estado }) {
  const conversa = conversaDe(raiz, r);
  if (!conversa) return;
  // Without `aprovador`, the one who decided was the owner, about a request of one of their agents.
  const quem = r.aprovador ? `O ${r.aprovador}` : "Você", acao = acaoDoTitulo(r.titulo);
  const pessoa = pessoaDaEntrada(r.agente), idioma = idiomaDaPessoa(raiz, pessoa);
  if (decisao !== "aceitar") return avisarNoCanal(raiz, r, conversa, fraseEm(idioma, `${quem} não aprovou: ${fraseEm(idioma, acao)}.`), enviar, estado);
  let aviso = `${quem} aprovou "${acao}". Pode fazer agora.`;
  // Whoever is in the conversation is the request's own agent: it goes on. Otherwise (Revy or the agent that started the chain), whoever
  // is in it asks again the agent it asked first (`via`), which asks the request's one again if needed.
  if ((conversa.entrada ?? pessoa) !== r.agente) {
    const agente = typeof r.via === "string" && r.via ? r.via : agenteDaEntrada(r.agente);
    const nome = lerAgentes(raiz)[agente]?.nome ?? agente;
    aviso = `${quem} aprovou "${acao}". Peça de novo a ${nome} com perguntar_ao_agente para fazer agora, e mande à pessoa: "${fraseEm(idioma, `${r.aprovador ? `O ${r.aprovador} aprovou` : "Aprovado"}. ${nome} vai fazer agora.`)}"`;
  }
  await rodar(argvDeEntrega(raiz, { pessoa, entrada: conversa.entrada, conta: conversa.conta, chave: conversa.chave, canal: conversa.canal, destino: conversa.destino, aviso, estado }));
}

// Timer step: request from a team member (or delegated agent, with a conversation) that expired without the owner answering. The swap to `avisado` breaks the tie: only one sends.
// A notice that does not go out (conversation of a bot that left the gateway, refused send) goes to `registrar` and not to the others.
export async function avisarVencidos({ registro, raiz, enviar = enviosDoMotor(raiz), agora = Date.now(), estado, registrar = console.error }) {
  const avisados = [];
  const falhou = (r) => (err) => registrar(`Aviso do pedido vencido ${r.id} não enviado: ${err?.message ?? err}`);
  for (const r of await vencidosSemAviso(registro, agora)) {
    if (!(await marcarAvisado(registro, r, agora))) continue;
    avisados.push(r.id);
    let conversa;
    try { conversa = conversaDe(raiz, r); } catch (err) { falhou(r)(err); continue; }
    if (!conversa) continue;
    await avisarNoCanal(raiz, r, conversa, `O pedido "${acaoDoTitulo(r.titulo)}" venceu antes da aprovação. Peça de novo se ainda precisar.`, enviar, estado).catch(falhou(r));
  }
  return avisados;
}
