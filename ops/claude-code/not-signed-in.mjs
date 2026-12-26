// A conversation's work that did not get into the brain, told to three readers: the person (no technical terms), whoever turns on technical
// details in Settings and the agent itself, which gets in the next turn what it needs to fix.
// `p`: { etapa, erro, novos?, arquivos? }: what stopped (the gate, the merge), the report, the new lint errors and the conflicted files.
// The stage is a technical term, the same in both languages: only the technical details line and the log show it.

const MOTIVO_DO_LINT = {
  caminhos: "um texto aponta para um arquivo que não existe",
  indices: "a lista de uma pasta não bate com o que há nela",
  tools: "um texto cita uma ferramenta que não existe",
  skills: "uma skill ficou incompleta",
  "skills-qualidade": "uma skill ficou incompleta",
  scripts: "uma skill ficou incompleta",
  memoria: "um fato da memória ficou sem data",
  entrada: "as instruções que leio em toda conversa ficaram longas demais",
};
const MOTIVO = {
  merge: "o mesmo arquivo mudou em outro lugar",
  "git lock": "seus arquivos estavam sendo salvos naquela hora",
  "detached HEAD": "a pasta dos seus arquivos precisa de um conserto antes",
  "out of memory": "faltou memória neste computador para conferir",
  "skills:teste": "uma skill não passou na conferência",
  "npm test": "a conferência automática falhou",
  "npm ci": "a conferência automática falhou",
  node_modules: "a conferência automática falhou",
};
const GUARDADO = "O que escrevi está guardado, mas ainda não entrou nos seus arquivos";
const DE_NOVO = "Tento de novo na próxima mensagem desta conversa.";
const MAX_LINHAS = 10;

/** The person's sentence. In Portuguese: whoever shows it translates (motivoEm). */
export function fraseDoQueNaoEntrou({ etapa, novos }) {
  const motivo = etapa === "lint" ? novos?.map((n) => MOTIVO_DO_LINT[n.regra]).find(Boolean) : MOTIVO[etapa];
  return motivo ? `${GUARDADO}: ${motivo}. ${DE_NOVO}` : `${GUARDADO}. ${DE_NOVO}`;
}

const onde = (n) => (n.arquivo ? `${n.arquivo}${n.linha ? `:${n.linha}` : ""}` : n.regra);
/** The technical details line: the stage, the files and the branch, with no sentence inside, so languages do not mix. */
export function tecnicoDoQueNaoEntrou({ etapa = "check", novos = [], arquivos = [] }, branch) {
  const lista = [...new Set([...novos.map(onde), ...arquivos])];
  const mais = lista.length > MAX_LINHAS ? ` (+${lista.length - MAX_LINHAS})` : "";
  return `Detalhe técnico: ${etapa}${lista.length ? `: ${lista.slice(0, MAX_LINHAS).join(", ")}` : ""}${mais}. O trabalho está na branch ${branch}.`;
}

export const textoDoErro = (n) => `${n.arquivo ? `${onde(n)}: ` : ""}${n.mensagem}`;
/** What the agent reads in the next turn. null: nothing it can fix (conflict, git busy). `escondidos`: errors in a file it does not see. */
export function notaDoQueNaoEntrou({ etapa, erro, novos = [] }, escondidos = 0) {
  if (!["lint", "skills:teste", "npm test"].includes(etapa)) return null;
  const linhas = etapa === "lint" ? novos.slice(0, MAX_LINHAS).map(textoDoErro) : [String(erro ?? "").slice(0, 1500)];
  if (novos.length > MAX_LINHAS) linhas.push(`e mais ${novos.length - MAX_LINHAS}`);
  if (escondidos) linhas.push("um arquivo fora do seu alcance depende de algo que você apagou ou mudou de lugar");
  if (!linhas.length) return null;
  return `o que você gravou antes nesta conversa ainda não entrou no brain, por causa disto:\n${linhas.map((l) => `- ${l}`).join("\n")}\nConserte neste turno, junto do que a mensagem pede; o servidor tenta de novo quando o turno acabar. Não explique isto ao dono: ele já foi avisado.`;
}

/** What identifies the cause, so each one is said only once. */
export const causasDoQueNaoEntrou = ({ etapa = "check", novos = [], arquivos = [] }) => (novos.length ? novos.map((n) => n.chave) : arquivos.length ? arquivos.map((a) => `${etapa}|${a}`) : [etapa]).slice(0, 500);
