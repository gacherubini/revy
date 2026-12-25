// The "yes" of each personal WhatsApp message, on both sides:
//   cartaoDoEnvio   before: what the card shows (name, number and whole text) comes from the database, not from what the agent wrote, and
//                   the request keeps to whom and which text (`envio`).
//   autorizarEnvio  at send time, inside the service: finds a yes used just now for this person, this destination and
//                   this text, and spends it in a unique-key table before the message goes. The service trusts neither the
//                   gateway nor the MCP: a call without a yes does not send, and one yes does not send twice.
import { createHash } from "node:crypto";
import { pessoaDaEntrada } from "../../agente/agentes.mjs";
import { ENVIOS_POR_HORA, ENVIO_WHATSAPP, MAX_TEXTO_ENVIO } from "./comum.mjs";
import { guardaDe } from "./guarda.mjs";
import { limparTexto, numeroLegivel } from "./mensagens.mjs";

// Between the gateway spending the yes and the tool reaching the service, seconds pass.
export const FOLGA_DO_SIM_MS = 2 * 60_000;

const RECUSAS = {
  conta: "O WhatsApp não está conectado. A pessoa conecta em Conexões, no painel.",
  conversa: "Não achei essa conversa. Só dá para escrever para quem já conversou com a pessoa no WhatsApp. Use listar_conversas e mande o id da conversa em `conversa`.",
  numero: "Não sei o número deste contato, então não dá para confirmar para quem a mensagem vai. Peça para a pessoa responder pelo celular.",
  vazio: "texto: escreva a mensagem.",
  grande: `texto: até ${MAX_TEXTO_ENVIO} caracteres por mensagem.`,
  teto: `Já saíram ${ENVIOS_POR_HORA} mensagens na última hora, que é o teto. Espere antes de mandar outra.`,
  outra: "Este WhatsApp é de outra pessoa.",
};
const recusa = (motivo) => ({ recusa: RECUSAS[motivo] });
const negar = (status, message) => Object.assign(new Error(message), { status });

export const hashDoTexto = (texto) => createHash("sha256").update(texto).digest("hex");

// The text as it will go out: the same on the card, in the yes and when sending.
export function textoDoEnvio(texto) {
  if (typeof texto !== "string") return { motivo: "vazio" };
  if ([...texto].length > MAX_TEXTO_ENVIO) return { motivo: "grande" };
  const limpo = limparTexto(texto);
  return limpo ? { texto: limpo } : { motivo: "vazio" };
}

// For whom and what, checked in the person's own database: { conta, conversa, texto } or { motivo }.
async function resolver(banco, pessoa, { conversa, texto }, agora) {
  const guarda = guardaDe(banco, pessoa, { agora: () => agora });
  const conta = await guarda.conta();
  if (!conta) return { motivo: "conta" };
  const t = textoDoEnvio(texto);
  if (t.motivo) return t;
  const achada = (await guarda.achar(conversa)).conversa;
  if (!achada) return { motivo: "conversa" };
  if (!achada.grupo && !achada.numero) return { motivo: "numero" };
  return { conta, conversa: achada, texto: t.texto };
}

const naUltimaHora = async (consultar, pessoa, agora) => (await consultar("select count(*)::int as n from whatsapp_pessoal_envios where pessoa = $1 and quando > $2", [pessoa, new Date(agora - 3_600_000)])).rows[0].n;

export const paraQuem = (c) => (c.grupo ? `${c.nome} (grupo)` : c.naAgenda || c.nome.startsWith("~") ? `${c.nome}, ${numeroLegivel(c.numero)}` : c.nome);

export async function cartaoDoEnvio({ banco, entrada, toolName, params }, agora = Date.now()) {
  const pessoa = pessoaDaEntrada(entrada);
  const doServidor = /^whatsapp_([a-z0-9-]+)__/i.exec(String(toolName ?? ""))?.[1];
  if (doServidor && doServidor.toLowerCase() !== pessoa) return recusa("outra");
  const r = await resolver(banco, pessoa, params ?? {}, agora);
  if (r.motivo) return recusa(r.motivo);
  if (await naUltimaHora((s, v) => banco.consultar(s, v), pessoa, agora) >= ENVIOS_POR_HORA) return recusa("teto");
  return { sim: {
    // No name or text in the title: it goes into the phone notification and comes back in the conversation as "Aprovado: …".
    titulo: "Você quer mandar esta mensagem no WhatsApp?", onde: "Seu WhatsApp",
    detalhes: [["Para", paraQuem(r.conversa)], ["Mensagem", r.texto]],
    envio: { pessoa, conta: r.conta, conversa: r.conversa.id, texto: hashDoTexto(r.texto) },
  } };
}

// Returns { aprovacao, conta, conversa, texto } with the yes already spent, or throws. `podeUsar(entrada)` says whether the agent that asked
// still has the account marked. Whatever fails after this does not return the yes: better to ask for another than send twice.
export async function autorizarEnvio({ banco, pessoa, conversa, texto, podeUsar }, agora = Date.now()) {
  const r = await resolver(banco, pessoa, { conversa, texto }, agora);
  if (r.motivo) throw negar(400, RECUSAS[r.motivo]);
  return banco.transacao(async (t) => {
    // One send at a time per person: without the lock, two requests together would both pass the cap.
    await t("select pg_advisory_xact_lock(hashtextextended($1, 0))", [`whatsapp-pessoal:${pessoa}`]);
    if (await naUltimaHora(t, pessoa, agora) >= ENVIOS_POR_HORA) throw negar(429, RECUSAS.teto);
    const { rows } = await t(`select a.id, a.dados from aprovacoes a where a.estado = 'usado' and (a.dados->>'usado')::bigint between $5 and $6
      and a.dados->'envio'->>'pessoa' = $1 and a.dados->'envio'->>'conta' = $2 and a.dados->'envio'->>'conversa' = $3 and a.dados->'envio'->>'texto' = $4
      and not exists (select 1 from whatsapp_pessoal_envios e where e.aprovacao = a.id) order by a.criado`,
      [pessoa, r.conta, r.conversa.id, hashDoTexto(r.texto), agora - FOLGA_DO_SIM_MS, agora + FOLGA_DO_SIM_MS]);
    const sim = rows.find(({ dados }) => ENVIO_WHATSAPP.test(String(dados.tool ?? "")) && pessoaDaEntrada(String(dados.agente ?? "")) === pessoa && podeUsar(dados.agente));
    if (!sim) throw negar(403, "Esta mensagem não tem o sim da pessoa. Não mandei.");
    await t("insert into whatsapp_pessoal_envios (aprovacao, pessoa, conta, conversa, quando) values ($1, $2, $3, $4, $5)", [sim.id, pessoa, r.conta, r.conversa.id, new Date(agora)]);
    return { aprovacao: sim.id, conta: r.conta, conversa: r.conversa, texto: r.texto };
  });
}

export const marcarEnviada = (banco, aprovacao) => banco.consultar("update whatsapp_pessoal_envios set enviada = true where aprovacao = $1", [aprovacao]);
