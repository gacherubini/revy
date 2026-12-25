// The file an agent named in a call: its real path, only when that agent could read it by itself. Two places: the agent's own folder
// (pastaDaEntrada) and the workspace, there by the same rules as `ler_documento`, the per-agent project list included.
import { realpathSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { temSegredo } from "../aprovacao/arquivo-do-trabalho.mjs";
import { pastaDaEntrada } from "../pessoas/pessoa.mjs";

const real = (p) => { try { return realpathSync.native(p); } catch { return null; } };
const dentro = (base, p) => Boolean(base && p?.startsWith(base + sep));
const ehArquivo = (p) => { try { return statSync(p).isFile(); } catch { return false; } };

/** `pessoa` is who is talking to `agente`. Null: outside its reach, or not a file. A link counts by where it leads. */
export async function arquivoDoAgente({ raiz, pessoa, agente }, caminho) {
  if (!raiz || !pessoa || !agente || typeof caminho !== "string" || /\p{Cc}/u.test(caminho)) return null;
  const pedido = caminho.trim();
  if (!pedido || pedido.startsWith("~") || /^[\\/]{2}/.test(pedido)) return null; // `\\server\x` would leave the machine
  const pasta = real(pastaDaEntrada(raiz, pessoa, agente)), dele = pasta && real(resolve(pasta, pedido));
  if (dentro(pasta, dele)) return !temSegredo(relative(pasta, dele)) && ehArquivo(dele) ? dele : null;
  // Loaded only now: the document reader is heavy, and the adapter starts with every chat.
  const [{ caminhoDe }, { comAgente, haRegra }] = await Promise.all([import("./documentos.mjs"), import("../empresa/projetos-do-agente.mjs")]);
  let rel = pedido;
  if (isAbsolute(pedido)) {
    const base = real(raiz), alvo = real(pedido);
    if (!dentro(base, alvo)) return null;
    rel = relative(base, alvo).split(sep).join("/").replace(`privado/${pessoa}/arquivos/`, "arquivos/");
  }
  const achar = () => caminhoDe(raiz, pessoa, rel);
  try {
    const achado = real(haRegra(raiz) ? comAgente([agente], achar) : achar());
    return achado && ehArquivo(achado) ? achado : null;
  } catch { return null; }
}
