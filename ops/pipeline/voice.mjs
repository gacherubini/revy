// What the server says in the card conversation: the progress lines (`andamento` event) and its phase on the live card.
// Only texts and pure functions; criarEsteira's `dizer` (pipeline.mjs) writes.
import { fuso } from "../common/timezone.mjs";

// The server phase between one process and another. The text goes on the live card and, lowercased, in the reply to whoever writes midway.
export const FASES = Object.freeze({
  commit: "Guardando o que mudou",
  testes: "Rodando os testes",
  pr: "Abrindo a PR",
  main: "Mandando para a main",
});

const problemas = (n) => (n === 1 ? "1 problema" : `${n} problemas`);
// `volta`: the card goes back to Dev; locked by the brake, the line does not promise what will not happen.
const eVoltei = (texto, volta) => (volta ? `${texto} Voltei para arrumar.` : texto);

export const LINHAS = Object.freeze({
  testes: "Rodando os testes do que mudou.",
  testesPassaram: "Testes passaram.",
  testesFalharam: (volta = true) => eVoltei("Um teste falhou.", volta),
  qa: "Testando como um usuário.",
  review: "Revisando o código.",
  seguranca: "Procurando falhas de segurança.",
  qaDevolveu: (n, volta = true) => eVoltei(`O teste achou ${problemas(n)}.`, volta),
  reviewDevolveu: (n, volta = true) => eVoltei(`A revisão achou ${problemas(n)}.`, volta),
  segurancaDevolveu: (n, volta = true) => eVoltei(`A conferência de segurança achou ${problemas(n)}.`, volta),
  prPronta: "Pronto para você ver.",
  semPR: (pasta) => `Pronto. Não mudou nada no repo, então não abri PR: a entrega está na pasta do card (${pasta}).`,
  semResposta: (minutos, opcoes) => `Não tive resposta em ${minutos} minutos. Segui com: ${opcoes.join(", ")}.`,
  unicoRepo: (slug) => `Repo: ${slug}, o único que achei. Se o pedido é de outro, cancele este card e diga qual.`,
  conflito: "A main mudou no mesmo lugar. Estou juntando os dois lados.",
  sensivel: (assunto) => `Isto mexe em ${assunto}. Vou conferir com mais cuidado.`,
  semLista: "Não consegui ver tudo o que mudou. Vou conferir com mais cuidado.",
});

// Card notices (`aviso` event) are of two kinds, and the conversation shows them in different places:
// - internal: the pipeline already solved it on its own and went on ("já falham na main; segui", "nenhum teste cobre", "guardei num stash").
//   Becomes a discreet line inside the work block, only once.
// - the owner's: only they solve it (missing skill on the VPS, gh permission, ambiguous repo, account). Stays visible outside the block.
// Whoever saves marks `interno: true`; events from before the mark (19 Dec 2026) are recognized by text. What matches
// nothing is the owner's: a new unmarked notice shows, instead of vanishing inside the block.
const AVISOS_INTERNOS = Object.freeze([
  /^O brain estava ocupado; os arquivos do card entram no próximo commit\.$/,
  /^Não publiquei (o .+ no brain|os arquivos do card no brain): /,
  /^Não consegui guardar o trabalho do Dev como WIP: /,
  /^A sessão da etapa .+ não abriu no Claude Code; a etapa recomeçou do zero/,
  /^Os testes que falharam já falham na main; segui\.$/,
  /^O repo não tem testes \(nem script test no package\.json, nem alvo test no Makefile, nem test_\*\.sh, nem pytest\): a checagem não rodou nada\.$/,
  /^Não achei testes automáticos neste repo: a checagem não rodou nada\.$/,
  /^Nenhum teste cobre o que esta volta mudou: a checagem não rodou nada\./,
  /; guardei num stash e segui com o código que passou na checagem\.$/,
  /^Já havia arquivos novos no worktree antes do /,
]);
export const avisoInterno = (dados) => dados?.interno === true || (dados?.interno !== false && typeof dados?.texto === "string" && AVISOS_INTERNOS.some((r) => r.test(dados.texto)));

// The progress lines (`andamento` event, by `chave`) that tell a stage's work: they go inside the work
// block. The others (PR ready with link, the "Li." answering the owner, the deploy and "Está no ar") stay in the conversation.
export const linhaDaEtapa = (chave) => typeof chave === "string" && (["qa", "review", "seguranca", "conflito", "testes", "testes-falharam", "testes-passaram", "nivel"].includes(chave) || chave.endsWith("-devolveu"));

// The speech in place of the plan approval, on the quick task. The title is what the owner wrote: without the final punctuation.
export const comecoDaRapida = (titulo) => `É uma tarefa rápida. Já vou fazer: ${String(titulo ?? "").trim().replace(/[.!?,;:…]+$/, "")}. Se não for isso, me fala.`;

export const hora = (quando) => new Intl.DateTimeFormat("pt-BR", { timeZone: fuso(), hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(quando));
export const dia = (quando) => new Intl.DateTimeFormat("pt-BR", { timeZone: fuso(), day: "2-digit", month: "2-digit" }).format(new Date(quando));
// "14:10" if today; otherwise "14/12 às 14:10". `aHora`: with the preposition, "às 14:10" or "em 14/12 às 14:10".
export const horaOuDia = (quando, agora) => (dia(quando) === dia(agora) ? hora(quando) : `${dia(quando)} às ${hora(quando)}`);
export const aHora = (quando, agora) => `${dia(quando) === dia(agora) ? "às" : "em"} ${horaOuDia(quando, agora)}`;

// The line that answers right away a message no process can read now: says it was read and what is missing.
export const LI = Object.freeze({
  naFase: (fase) => `Li. Estou ${fase[0].toLowerCase()}${fase.slice(1)} e já te respondo.`,
  atrasDe: (titulo) => `Li. Começo assim que ${titulo} terminar.`,
  noLimite: (quando, agora) => `Li. Bati o limite de uso. Volto ${aHora(quando, agora)} e já te respondo.`,
  jaComeco: "Li. Já vou começar.",
  jaRespondo: "Li. Já te respondo.",
  pergunta: "Li. Responda a pergunta acima e já te respondo.",
  travouComMotivo: (motivo) => `Não consegui analisar agora, mas o card parou por isto: ${motivo ?? "sem motivo gravado"}. Escreva "pode continuar" ou toque em Retomar para tentar de novo.`,
  travou: "Li. Eu parei aqui: toque em Retomar e eu te respondo.",
  decidir: "Li. Decida os pontos da revisão e eu te respondo.",
  plano: "Li. Aprove o plano ou peça uma mudança e eu te respondo.",
  desisti: "Não consegui responder a sua mensagem. Escreva de novo, por favor.",
});
