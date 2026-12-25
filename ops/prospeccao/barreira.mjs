// The text barrier of the replies round: the agent talks about price, but never PIX, key, receipt, boleto,
// transfer or bank data (that is the owner's). Two layers use the same function: the `responder` tool and the dispatch.
// Normalizes accent and case first. Only returns "pix" or null; talking about payment without any of that passes.

const PADROES = [
  /pix(?!el)/,                                   // pix, pixzinho, chavepix, {{pix}}; "pixel" no
  /\bcomprovantes?\b/,
  /\bboletos?\b/,
  /\btransfer(enc|ir|e|a|ia)/,                   // transferência, transferir, transfere, transfira
  /\bted\b/,
  /\bdados (bancarios|do banco|da conta)\b|\bconta (bancaria|corrente|poupanca)\b/,
  /\b(numero|n.{0,2}) da conta\b/,
  /\bagencia\b\D{0,10}\d{3,}|\bag\.?\s*\d|\bcc\.?\s*\d/,   // agência only with a number nearby: "não sou agência" passes
  /\bconta\b\D{0,25}\d{4,}/,                     // "minha conta é 12345-6"
  /\bchave\b.{0,20}\b(cpf|cnpj|celular|telefone|e-?mail|aleatoria)\b/,
  /\bqr ?code\b/,
  /\bdeposit/,                                   // depósito, deposita, depositar
];

const semAcento = (t) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** `"pix"` if the text talks about PIX or payment data; `null` if it may go on. */
export function barrarTexto(texto) {
  if (typeof texto !== "string" || texto === "") return null;
  // Domain transfer is a website matter, not money.
  const t = semAcento(texto).replace(/\btransfer\w*( de| do)? dominio/g, "");
  return PADROES.some((p) => p.test(t)) ? "pix" : null;
}
