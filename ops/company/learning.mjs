// The learning loops that run on their own (database spec, section 8), called by the timer:
//   nightly reflection   every day after 22h: the default model reads the day's conversations (dashboard and
//                      Telegram) and the signals, and sends candidates to the queue through the proposal tools;
//   weekly harvest    Monday after 8h: the numbered list (ops/company/harvest.mjs) goes to the owner through
//                      Telegram, when delivery is on; the dashboard shows the same list in the bell;
//   monthly promotion  day 1 after 9h, only with `promocaoMemoria`: the promover skill runs over the MEMORY.md files and proposes;
// Reflection runs in the `reflexao` profile (ops/agent/config.mjs), in a new session, with nobody on the
// other side: proposals show in the queue as from @reflexao. The harvest goes to the first owner. What is kept
// between runs: the day each loop ran (<git-dir>/brain-aprendizado.json) and the
// numbering of the last delivered harvest (<git-dir>/brain-colheita-entregue.json), which the owner's "1, 3"
// on Telegram uses to approve.
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { moduloLigado } from "../common/client.mjs";
import { pastaDeEstado, PREAMBULO } from "../approval/crons.mjs";
import { gravarAtomico, lerJson } from "../common/util.mjs";
import { adicionar, lerPessoas, PERFIL_REFLEXAO } from "../people/person.mjs";
import { CONVERSA_COM_WHATSAPP } from "../connections/personal-whatsapp/trail.mjs";
import { fuso } from "../common/timezone.mjs";
import { FROM_STRANGERS } from "../open-source/store.mjs";

const DIA_MS = 24 * 60 * 60 * 1000;
const MAX_CONVERSAS = 30, MAX_MSGS_POR_CONVERSA = 30, MAX_TEXTO_MSG = 600, MAX_PEDIDO = 40_000;
export const MAX_CANDIDATOS = 5;
// A delivered harvest is valid for a week for "1, 3".
export const VALIDADE_COLHEITA_MS = 7 * DIA_MS;

const partes = (ms) => Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: fuso(), year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", weekday: "short", hourCycle: "h23" }).formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
export const diaDe = (ms) => { const p = partes(ms); return `${p.year}-${p.month}-${p.day}`; };

// Which loop is due now, given what already ran. Each runs once in its period.
export function devidos(feitos, agora, { promocao = false } = {}) {
  const p = partes(agora), hora = Number(p.hour), dia = diaDe(agora), mes = dia.slice(0, 7);
  return {
    reflexao: hora >= 22 && feitos.reflexao !== dia,
    colheita: p.weekday === "Mon" && hora >= 8 && feitos.colheita !== dia,
    skillsSemanal: p.weekday === "Mon" && hora >= 7 && feitos.skillsSemanal !== dia,
    ...(promocao ? { promocao: p.day === "01" && hora >= 9 && feitos.promocao !== mes } : {}),
  };
}

// The source collection: from 3h on, once a day (the timer marks the day only when it finishes).
export const coletaDevida = (feitos, agora) => Number(partes(agora).hour) >= 3 && feitos.coletaFontes !== diaDe(agora);

const arquivo = (raiz, nome) => join(pastaDeEstado(raiz), nome);
export const lerFeitos = (raiz) => lerJson(arquivo(raiz, "brain-aprendizado.json")) ?? {};
export function marcarFeito(raiz, laco, agora) {
  const feitos = lerFeitos(raiz);
  feitos[laco] = laco === "promocao" ? diaDe(agora).slice(0, 7) : diaDe(agora);
  gravarAtomico(arquivo(raiz, "brain-aprendizado.json"), JSON.stringify(feitos));
}

export function promocaoLigada(raiz) {
  try { return moduloLigado("promocaoMemoria", raiz); } catch { return false; }
}

export function primeiroDono(raiz) {
  const pessoas = lerPessoas(raiz);
  return Object.keys(pessoas).sort().find((p) => pessoas[p]?.dono === true) ?? null;
}

// The reflection profile only exists in the config with an owner to approve. Its private area is created
// here, with the same entry copies as the other profiles, before the first turn. Exported for the
// timer to prepare the area before any turn.
export function perfilDaReflexao(raiz) {
  if (!primeiroDono(raiz)) return null;
  // adding already removes the BOOTSTRAP.md and the empty .git the gateway seeds.
  adicionar(raiz, PERFIL_REFLEXAO);
  return PERFIL_REFLEXAO;
}

// The conversations updated that day, with each one's last messages. Text cut: reflection
// needs the gist of the conversation, not all of it.
export async function conversasDoDia(banco, desde, ate) {
  const { rows: conversas } = await banco.consultar(
    // A conversation where the agent read the person's WhatsApp is left out: what leaves here becomes skill and commit. The open source
    // agent's too: it is text from strangers, and whoever reads here proposes skills and routines.
    `select c.id, c.pessoa, c.canal, c.titulo from conversas c where c.atualizada >= $1 and c.atualizada < $2 and not ${CONVERSA_COM_WHATSAPP} and not ${FROM_STRANGERS} order by c.atualizada desc limit $3`,
    [new Date(desde), new Date(ate), MAX_CONVERSAS],
  );
  if (!conversas.length) return [];
  const { rows: mensagens } = await banco.consultar(
    `select conversa, papel, texto from (
       select *, row_number() over (partition by conversa order by ordem desc) as n from mensagens where conversa = any($1::uuid[])
     ) x where n <= $2 order by conversa, ordem`,
    [conversas.map((c) => c.id), MAX_MSGS_POR_CONVERSA],
  );
  return conversas.map((c) => ({ ...c, mensagens: mensagens.filter((m) => m.conversa === c.id).map((m) => ({ papel: m.papel, texto: m.texto.slice(0, MAX_TEXTO_MSG) })) }));
}

export function pedidoDaReflexao({ dia, conversas, sinais }) {
  const linhas = [
    `${PREAMBULO}[Reflexão noturna de ${dia}. Você lê as conversas do dia da equipe (painel e Telegram) e os sinais de uso, e propõe o que o agente deve aprender. A equipe sabe que as conversas são lidas.`,
    `Procure: correção que a pessoa fez (vira aprendizado de skill: brain__propor em Skills/<nome>/SKILL.md), passo a passo ensinado (skill nova: brain__propor_skill), o mesmo pedido repetido (rotina: brain__propor_cron), fato novo da empresa ou de cliente (brain__propor no MEMORY.md certo).`,
    `No máximo ${MAX_CANDIDATOS} propostas, só as que têm evidência abaixo. Em cada correção, ponha em \`prova\` a pergunta que deu errado e um trecho curto da resposta errada. Nada de segredo, valor-hora, salário ou dado pessoal sensível. Não fale com ninguém. No fim, responda em até 5 linhas o que propôs e por quê, ou ${"NADA A ENVIAR"}.]`,
    "",
    "Sinais do dia:",
    ...(sinais.length ? sinais.map((s) => `- ${s.criada.slice(11, 16)} @${s.pessoa} ${s.tipo}${Object.keys(s.detalhe ?? {}).length ? ` ${JSON.stringify(s.detalhe)}` : ""}`) : ["- nenhum"]),
    "",
    "Conversas do dia:",
  ];
  for (const c of conversas) {
    linhas.push(`## @${c.pessoa} (${c.canal}) ${c.titulo}`.trim());
    for (const m of c.mensagens) linhas.push(`${m.papel === "user" ? "Pessoa" : "Agente"}: ${m.texto.replace(/\s+/g, " ")}`);
    linhas.push("");
  }
  const texto = linhas.join("\n");
  return texto.length > MAX_PEDIDO ? `${texto.slice(0, MAX_PEDIDO)}\n(cortado)` : texto;
}

// A reflection. `perguntar(person, request, session)` is the timer's. Returns what the model answered.
export async function refletir({ raiz, banco, sinais, perguntar, agora = Date.now() }) {
  const perfil = perfilDaReflexao(raiz);
  if (!perfil) return { feito: false, motivo: "sem dono" };
  const desde = agora - DIA_MS;
  const [conversas, lidos] = await Promise.all([conversasDoDia(banco, desde, agora), sinais.desde(desde, agora)]);
  const resposta = String(await perguntar(perfil, pedidoDaReflexao({ dia: diaDe(agora), conversas, sinais: lidos }), randomUUID()));
  await sinais.registrar({ pessoa: perfil, tipo: "reflexao", detalhe: { dia: diaDe(agora), conversas: conversas.length, sinais: lidos.length, resumo: resposta.slice(0, 800) } });
  return { feito: true, resposta };
}

export async function promoverMemorias({ raiz, perguntar }) {
  const perfil = perfilDaReflexao(raiz);
  if (!perfil) return { feito: false, motivo: "sem dono" };
  const pedido = `${PREAMBULO}[Promoção mensal. Siga Skills/promover/SKILL.md sobre o MEMORY.md da casa, os dos clientes (em Spaces/) e os dos projetos em Projects/. Você não apaga nada: cada promoção vai por brain__propor_edicao (o destino com a regra e o MEMORY.md sem a linha), para o dono aprovar. No fim, liste em até 5 linhas o que propôs, ou NADA A ENVIAR.]`;
  return { feito: true, resposta: String(await perguntar(perfil, pedido, randomUUID())) };
}

// Saves the delivered numbering: "1, 3" approves the proposals of those numbers.
export function guardarColheita(raiz, candidatos, agora = Date.now()) {
  const itens = candidatos.map((c, i) => ({ n: i + 1, ...(c.fonte === "proposta" ? { proposta: c.id } : {}) }));
  gravarAtomico(arquivo(raiz, "brain-colheita-entregue.json"), JSON.stringify({ quando: agora, itens }));
}

// "1, 3" or "1 e 3": the numbers of the answer. Any other text is not a harvest answer.
export function numerosDaResposta(texto) {
  const t = String(texto ?? "").trim();
  if (!/^\d{1,2}(\s*(,|e|\s)\s*\d{1,2})*\.?$/i.test(t)) return null;
  return [...new Set(t.match(/\d{1,2}/g).map(Number))];
}

// The proposals the numbers point to, if the delivered harvest still counts. An item number that is not a
// proposal (signal, error, lint) is only reported.
export function propostasDosNumeros(raiz, numeros, agora = Date.now()) {
  const entregue = lerJson(arquivo(raiz, "brain-colheita-entregue.json"));
  if (!entregue || !Array.isArray(entregue.itens) || agora - entregue.quando > VALIDADE_COLHEITA_MS) return null;
  return numeros.map((n) => ({ n, id: entregue.itens.find((i) => i.n === n)?.proposta ?? null }));
}
