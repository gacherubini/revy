// Reads one line without echo, for password and key. Without a real terminal, refuses right away: whoever runs
// through an agent has no TTY, and waiting for typing there would hang forever.
import { createInterface } from "node:readline/promises";

export const SAIDA_SEM_TERMINAL = 2;
export const SAIDA_CANCELADO = 130;

// Error with its own code, so the CLI exits with a number the caller can tell apart from a real error.
const erroComCodigo = (mensagem, codigo) => Object.assign(new Error(mensagem), { codigo });

export function lerEscondido(pergunta, { entrada = process.stdin, saida = process.stdout } = {}) {
  return new Promise((ok, falha) => {
    if (!entrada.isTTY) return falha(erroComCodigo("rode no seu terminal: o valor é pedido sem eco", "SEM_TERMINAL"));
    saida.write(pergunta);
    entrada.setRawMode(true); entrada.resume(); entrada.setEncoding("utf8");
    let texto = "";
    // Every exit path goes through here: terminal back to normal and no listener left hanging.
    const fim = () => {
      entrada.off("data", ler); entrada.off("end", acabou); entrada.off("close", acabou); entrada.off("error", acabou);
      entrada.setRawMode(false); entrada.pause(); saida.write("\n");
    };
    const acabou = () => { fim(); falha(erroComCodigo("cancelado", "CANCELADO")); };
    const ler = (pedaco) => {
      for (const c of pedaco) {
        if (c === "\r" || c === "\n") { fim(); return ok(texto); }
        if (c === "\u0003") return acabou();
        if (c === "\u007f" || c === "\b") texto = [...texto].slice(0, -1).join("");
        else texto += c;
      }
    };
    entrada.on("end", acabou); entrada.on("close", acabou); entrada.on("error", acabou);
    entrada.on("data", ler);
  });
}

/** A question with echo. The text typed ("" is just Enter), or null when the input ended without an answer; Ctrl-C throws CANCELADO. */
export async function perguntarNaTela(pergunta, { entrada = process.stdin, saida = process.stdout } = {}) {
  const rl = createInterface({ input: entrada, output: saida });
  try {
    return await new Promise((ok, falha) => {
      rl.once("SIGINT", () => falha(erroComCodigo("cancelado", "CANCELADO")));
      rl.once("close", () => ok(null));
      rl.question(pergunta).then(ok, () => ok(null));
    });
  } finally { rl.close(); }
}
