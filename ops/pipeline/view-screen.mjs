// The card screen (design.html) as it appears: the engine fonts, the CSP the dashboard serves it with and the photo taken in a
// child Chromium (view-screen-process.mjs). The Designer has no browser: the engine is what shows it what it drew.
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ambienteDoFilho } from "../claude-code/environment.mjs";
import { comandoNoEscopo } from "../claude-code/scopes.mjs";
import { executar } from "../claude-code/proc.mjs";
import { raizDoMotor } from "../common/roots.mjs";
import { criarTemporaria } from "../common/temporary.mjs";

// Opaque origin, no network, no disk. Applies to the dashboard (GET /api/esteira/design) and the photo.
export const CSP_DA_TELA = "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; form-action 'none'; base-uri 'none'; frame-ancestors 'self'";

export const PASTA_DAS_FONTES = join(raizDoMotor(), "vendor", "pipeline", "fonts");
export const FONTES = Object.freeze(["inter", "geist", "figtree", "instrument-sans", "source-serif-4"]);
// Each swap adds tens of KB: without a cap, a file with thousands of `url(fonte:...)` would take down the dashboard.
const MAX_TROCAS = 8;
const USO = /(url\(\s*["']?)fonte:([a-z0-9-]+)(?=["']?\s*\))/gi;

/** `url(fonte:<name>)` becomes the font as data:. A name the engine does not have stays as is. The file on disk does not change. */
export function comFontes(html) {
  let trocas = 0;
  return String(html).replace(USO, (tudo, antes, nome) => {
    const n = nome.toLowerCase();
    if (!FONTES.includes(n) || ++trocas > MAX_TROCAS) return tudo;
    return `${antes}data:font/woff2;base64,${readFileSync(join(PASTA_DAS_FONTES, `${n}.woff2`)).toString("base64")}`;
  });
}

/** Leaves in <card folder>/fontes the fonts (and licenses) design.html uses: Dev copies them from there into the repo. */
export function copiarFontes(pasta) {
  let html;
  try { html = readFileSync(join(pasta, "design.html"), "utf8"); } catch { return []; }
  const usadas = [...new Set([...html.matchAll(USO)].map((m) => m[2].toLowerCase()))].filter((n) => FONTES.includes(n));
  if (!usadas.length) return [];
  const para = join(pasta, "fontes");
  rmSync(para, { recursive: true, force: true });
  mkdirSync(para);
  for (const n of usadas) for (const arquivo of [`${n}.woff2`, `${n}.LICENSE`]) copyFileSync(join(PASTA_DAS_FONTES, arquivo), join(para, arquivo));
  return usadas;
}

export const MAX_TELAS = 6;
/** The names in <meta name="telas" content="funil,clientes">: each screen opens by #name. */
export function telasDoHtml(html) {
  const meta = String(html).replace(/<!--[\s\S]*?-->/g, "").match(/<meta\b[^>]*\bname\s*=\s*["']telas["'][^>]*>/i)?.[0];
  const lista = meta?.match(/\bcontent\s*=\s*["']([^"']*)["']/i)?.[1] ?? "";
  const nomes = lista.split(",").map((n) => n.trim().toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 30)).filter(Boolean);
  return [...new Set(nomes)].slice(0, MAX_TELAS);
}

const PROCESSO = join(dirname(fileURLToPath(import.meta.url)), "view-screen-process.mjs");
// Where Chromium lives in this installation (desktop app, container).
const DO_NAVEGADOR = ["PLAYWRIGHT_BROWSERS_PATH", "BRAIN_PRINT_CHROMIUM", "CHROME_PATH"];
const MAX_ARQUIVO = 1_048_576;

/**
 * Photographs <folder>/design.html into <folder>/telas/ (deletes the earlier photos). Never throws: without Chromium, out of time or a
 * strange file returns { ok: false, motivo }.
 */
export async function verTela({ pasta, sinal, tempoMs = 40_000, env = process.env }) {
  const saida = join(pasta, "telas");
  let escopo = null, temporaria = null;
  try {
    rmSync(saida, { recursive: true, force: true });
    const arquivo = join(pasta, "design.html");
    const s = existsSync(arquivo) ? lstatSync(arquivo) : null;
    // A shortcut does not count: the photo would read to the model a file its Read refuses.
    if (!s?.isFile() || s.size > MAX_ARQUIVO) return { ok: false, motivo: "sem design.html" };
    mkdirSync(saida);
    // The Chromium killed by the time limit leaves its profile in it.
    temporaria = criarTemporaria();
    const ambiente = { ...ambienteDoFilho(env), ...temporaria.env };
    for (const nome of DO_NAVEGADOR) if (env[nome]) ambiente[nome] = env[nome];
    escopo = comandoNoEscopo({ bin: process.execPath, args: [PROCESSO, arquivo, saida, String(Math.max(1000, tempoMs - 5000))], ambiente, teto: "1500M" });
    const r = await executar(escopo.comando, escopo.args, { ambiente: escopo.env, tempo: tempoMs, sinal: sinal ?? new AbortController().signal });
    if (r.abortado) return { ok: false, motivo: "parado" };
    if (r.timeout) return { ok: false, motivo: "tempo" };
    let resposta = null;
    try { resposta = JSON.parse(r.stdout.trim().split("\n").pop()); } catch { /* output out of format */ }
    if (!resposta) return { ok: false, motivo: `o navegador saiu com código ${r.status}` };
    return resposta.ok ? { ok: true, arquivos: resposta.arquivos.map((nome) => join(saida, nome)) } : { ok: false, motivo: String(resposta.motivo) };
  } catch (e) {
    return { ok: false, motivo: String(e?.message ?? e) };
  } finally {
    await escopo?.parar().catch(() => {});
    await temporaria?.apagar();
  }
}
