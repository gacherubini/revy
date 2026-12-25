// The plan the owner approves: everything in the card folder a later stage is told to read. There is one list. The stage request takes the
// paths from here (stages.mjs), the confirmation shows and marks these files (confirmations.mjs), and a stage without an approved plan does not write in anexos/
// (ops/claude-code/folder-only.mjs). A new file Dev starts reading goes in here, otherwise it changes after the yes without anyone seeing.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { soVisivel } from "../common/invisible.mjs";
import { gravarAtomico } from "../common/util.mjs";

export const ARQUIVOS_DO_PLANO = { decisoes: "decisoes.md", spec: "spec.md", design: "design.html" };
/** What the owner attached. Only the engine writes here (guardarAnexos, folder.mjs). */
export const PASTA_DOS_ANEXOS = "anexos";

/** { decisoes, spec, design }: the paths in the card folder. */
export const caminhosDoPlano = (pasta) => Object.fromEntries(Object.entries(ARQUIVOS_DO_PLANO).map(([k, nome]) => [k, join(pasta, nome)]));
export function anexosDaPasta(pasta) {
  const dir = join(pasta, PASTA_DOS_ANEXOS);
  return existsSync(dir) ? readdirSync(dir).sort().map((n) => join(dir, n)) : [];
}

const ler = (arquivo) => { try { return readFileSync(arquivo, "utf8"); } catch { return null; } };
// The screen asks every few seconds, and an attachment may be big: the content is only read again when the file changes.
const vistos = new Map(); // path -> { de, hash }
function hashDe(arquivo, s) {
  const de = `${s.ino}:${s.size}:${s.mtimeMs}:${s.ctimeMs}`, visto = vistos.get(arquivo);
  if (visto?.de === de) return visto.hash;
  const hash = createHash("sha256").update(readFileSync(arquivo)).digest("hex");
  if (vistos.size >= 500) vistos.clear();
  vistos.set(arquivo, { de, hash });
  return hash;
}

/** The plan as it is on disk: { arquivos: { decisoes, spec, design }, anexos: [{ nome, tamanho, hash }] }. Null text: the file does not exist. */
export function lerPlano(pasta) {
  return {
    arquivos: Object.fromEntries(Object.entries(caminhosDoPlano(pasta)).map(([k, arquivo]) => [k, ler(arquivo)])),
    anexos: anexosDaPasta(pasta).map((arquivo) => { const s = statSync(arquivo); return { nome: basename(arquivo), tamanho: s.size, hash: s.isFile() ? hashDe(arquivo, s) : null }; }),
  };
}

/** The mark of the whole plan (decisions, spec, screen and attachments): the screen sends it back on Approve, and the yes only counts for what it showed. */
export const versaoDoPlano = (plano) => createHash("sha256").update(JSON.stringify(plano)).digest("hex").slice(0, 32);

/** What is written in an HTML and nobody sees on its screen: the comments, including those the browser only treats as comments (`<!x>`, `<?x>`). */
export function comentariosDoHtml(html) {
  return [...String(html ?? "").matchAll(/<!--([\s\S]*?)(?:--!?>|$)|<!(?!doctype\b|--)([^>]*)(?:>|$)|<\?([^>]*)(?:>|$)/gi)]
    .map((m) => soVisivel(m[1] ?? m[2] ?? m[3]).trim()).filter(Boolean);
}

/** Removes from what the stage wrote what the screen does not show: the owner approves what they read, and Dev reads the same. */
export function limparPlano(pasta) {
  const { decisoes, spec } = caminhosDoPlano(pasta);
  for (const arquivo of [decisoes, spec]) {
    const texto = ler(arquivo), limpo = soVisivel(texto);
    if (texto !== null && limpo !== texto) gravarAtomico(arquivo, limpo);
  }
}
