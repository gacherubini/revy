// Protocol of one JSON message per line (the stdio MCPs, the skill scripts). Node's `readline` also breaks lines on U+2028 and
// U+2029, which JSON leaves raw inside a string: the message arrived in pieces, none was JSON, and the caller got no reply.
// Text pasted from a page or a PDF brings these characters. Here a line ends only at \n.
import { StringDecoder } from "node:string_decoder";

/** The lines of a stream, without the \n (nor the \r before it). The last one counts even without a final \n. */
export async function* linhas(entrada) {
  const letras = new StringDecoder("utf8");
  let partes = [];
  const fechar = (fim) => { const linha = partes.join("") + fim; partes = []; return linha.endsWith("\r") ? linha.slice(0, -1) : linha; };
  for await (const pedaco of entrada) {
    const trechos = (typeof pedaco === "string" ? pedaco : letras.write(pedaco)).split("\n"), resto = trechos.pop();
    for (const trecho of trechos) yield fechar(trecho);
    partes.push(resto);
  }
  const ultima = fechar(letras.end());
  if (ultima) yield ultima;
}

/** Calls `fn(linha)` for each line, without waiting for one to finish before reading the next. */
export async function aCadaLinha(entrada, fn) {
  for await (const linha of linhas(entrada)) fn(linha);
}

/** The JSON on a single line for readers that use `readline`: U+2028 and U+2029 are escaped. */
export const linhaJson = (valor) => `${JSON.stringify(valor).replace(/[\u2028\u2029]/g, (c) => (c === "\u2028" ? "\\u2028" : "\\u2029"))}\n`;
