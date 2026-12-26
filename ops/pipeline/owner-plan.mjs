// What the owner approves: everything Dev receives, in one place. The popup shows this object, the version is its whole mark and the yes counts for it.
// A new text in the Dev or later-stage request goes into ONDE_FICA: either the popup already shows it (and it goes in here), or it is born after the yes, or it is
// a server sentence. The test (owner-plan.test.mjs) breaks when one is missing.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { idiomaDaPessoa } from "../agent/language.mjs";
import { pastaEsteira } from "../common/paths.mjs";
import { soVisivel } from "../common/invisible.mjs";
import { gravarAtomico } from "../common/util.mjs";
import { nasceuNoChat } from "./cards.mjs";
import { CONFERENCIAS, falasDoDono, pendentes, textoDaVolta, ultimoRetorno } from "./stages.mjs";
import { instrucoesDoProjeto, pastaDeTrabalho } from "./folder.mjs";
import { lerPlano, versaoDoPlano } from "./plan.mjs";

// The fields of pedidoDaEtapa and pedidoDeContinuacao (stages.mjs), and those of the card they read. `plano`: the part here where the owner reads it.
const noPlano = (parte) => ({ plano: parte }), depois = (porque) => ({ depois: porque }), servidor = (porque) => ({ servidor: porque });
export const ONDE_FICA = Object.freeze({
  "card.titulo": noPlano("titulo"), "card.pedido": noPlano("pedido"),
  pasta: noPlano("arquivos"), anexos: noPlano("anexos"), instrucoes: noPlano("instrucoes"),
  mensagens: noPlano("falas"), falasDoDono: noPlano("falas"), retorno: noPlano("voltas"), falha: noPlano("voltas"),
  ticket: noPlano("arquivos"), tickets: noPlano("arquivos"),
  comandos: noPlano("instrucoes"), // the preparation: its line in the project instructions, or the command the server found in the repo
  anterior: depois("o relatório da conferência de antes"), descartados: depois("os achados que o dono descartou"), openSecurity: depois("os achados abertos da Segurança"), diff: depois("o que o Dev mudou"),
  conflitos: depois("os arquivos em conflito com a branch padrão"), testes: depois("os arquivos de teste que a checagem roda"), naoRodou: depois("o que a checagem não rodou aqui"), passaram: depois("os testes que a checagem já passou neste commit"),
  designAnterior: servidor("o caminho da tela de antes, só na etapa do Designer"), situacao: servidor("a PR e o deploy"), estado: servidor("a entrega e o contexto"), padrao: servidor("a branch padrão do repo"),
  idioma: servidor("a língua em que o dono lê"), etapa: servidor("a etapa"), motivo: servidor("por que a sessão continua"), ate: servidor("a última entrega do lote"), cardInteiro: servidor("o Dev olha o card todo"),
  segurancaAParte: servidor("há Segurança"), codigoAParte: servidor("há Review"), alone: servidor("a volta só corrigiu achados"), securityHere: servidor("a Segurança não voltou nesta rodada"), ligadas: servidor("as etapas ligadas do agente"), abrirApp: servidor("o dono pediu, no botão, que a app abra num clique"),
  "card.nivel": servidor("o modo"), "card.tela": servidor("tem tela"), "card.tamanho": servidor("o tamanho"), "card.tipo": servidor("o tipo"), "card.subcard": servidor("a entrega da vez"),
  "card.exigePlano": servidor("nasceu no chat"), "card.origem": servidor("nasceu no chat"),
});

// Whose request it is, from the event the chat card saves at birth. Without it, it was written on screen.
function origemDoPedido(card, lidos) {
  const m = lidos.find((e) => e.tipo === "origem")?.dados;
  if (m?.rotina != null) return { de: "rotina", rotina: typeof m.nomeDaRotina === "string" ? m.nomeDaRotina : null };
  return { de: m?.conversa || card.origem ? "chat" : m || card.exigePlano != null ? "telegram" : "tela" };
}

// What the owner said on the task and Dev reads: the speeches after the plan, those awaiting reply and those of the last stage.
function oQueODonoDisse(lidos) {
  const etapa = lidos.findLastIndex((e) => e.tipo === "etapa"), esperam = new Set(pendentes(lidos).map((m) => m.id));
  const falas = falasDoDono(lidos), semData = new Set(falas.map((f) => f.replace(/^\[[^\]]*\] /, "")));
  const outras = lidos.filter((e, i) => e.tipo === "mensagem" && typeof e.dados?.texto === "string" && (i > etapa || esperam.has(e.dados.id))).map((e) => e.dados.texto.trim());
  return [...new Set(outras.filter((x) => x && !semData.has(x))), ...falas];
}

const ler = (arquivo) => { try { return arquivo ? readFileSync(arquivo, "utf8") : null; } catch { return null; } };

// On a chat card, what the screen does not draw leaves both sides: here and what the stage receives (textoDaEtapa and instrucoesDaEtapa). The plan
// files were already cleaned when the stage closed them (limparPlano).
const comoSeLe = (card) => (nasceuNoChat(card) ? (x) => (typeof x === "string" ? soVisivel(x) : x) : (x) => x);
export const textoDaEtapa = (card, texto) => comoSeLe(card)(texto);

/** { titulo, pedido: { texto, de, rotina? }, arquivos, anexos, instrucoes, falas, voltas }. `lidos`: the card events, all. Read only: does not create the folder. */
export function planoDoDono({ raiz, card, lidos }) {
  const lido = comoSeLe(card);
  return {
    titulo: lido(card.titulo), pedido: { texto: lido(card.pedido ?? ""), ...origemDoPedido(card, lidos) }, ...lerPlano(join(pastaEsteira(raiz), String(card.numero))),
    instrucoes: lido(ler(instrucoesDoProjeto(raiz, card.projeto))), falas: oQueODonoDisse(lidos).map(lido), voltas: lido(textoDaVolta(ultimoRetorno(lidos), idiomaDaPessoa(raiz, card.pessoa))),
  };
}

// The project instructions may change after the yes, and the chat task holds by what the owner read: Approve saves their text in the
// `aprovado` event, and Dev, the checkers and the check read a copy in the card folder. It is remade from the event on every read: a stage that touches
// it does not change what the next one receives. A card not born in chat, a quick-mode one (no plan) and the plan stages read the project's.
const COPIA = "instrucoes-aprovadas.md";
export function instrucoesDaEtapa({ raiz, card, lidos, etapa }) {
  const aprovadas = nasceuNoChat(card) && card.exigePlano !== true && ["dev", ...CONFERENCIAS].includes(etapa) ? lidos.findLast((e) => e.tipo === "aprovado")?.dados?.instrucoes : undefined;
  if (aprovadas === undefined) return instrucoesDoProjeto(raiz, card.projeto);
  if (aprovadas === null) return null;
  const arquivo = join(pastaDeTrabalho(raiz, card.numero), COPIA);
  if (ler(arquivo) !== aprovadas) gravarAtomico(arquivo, aprovadas);
  return arquivo;
}

/** The version the popup last showed this person, if it is still the current one; otherwise null. `pessoa`: who is speaking, who may not be the card owner. */
export function versaoVista({ raiz, card, lidos, pessoa }) {
  const versao = pessoa && lidos.findLast((e) => e.tipo === "plano-visto" && e.dados?.pessoa === pessoa)?.dados.versao;
  return versao && versao === versaoDoPlano(planoDoDono({ raiz, card, lidos })) ? versao : null;
}
export const PLANO_MUDOU = "O plano mudou depois que você abriu. Leia de novo antes de aprovar.";
export const ABRA_O_PLANO = (numero) => `Abra o plano da tarefa #${numero} para ler e aprovar.`;
