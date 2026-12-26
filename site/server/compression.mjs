// The dashboard's JS, CSS, SVG and fonts come out compressed from here (brotli or gzip): en.mjs is 148 KB and becomes ~45. Behind
// Cloudflare the response already arrived compressed to the browser, but from the server to it it went whole; on a dashboard without Cloudflare
// in front (local network, ssh tunnel) it went whole to the end.
// Only the file requested with the current `?v=`: the version is the cache key, and each file is compressed once per version.
// The page and /api do not pass through here: /api carries csrf along with outside text, and compressing both together lets one measure
// one by the size of the other (BREACH).
import { promisify } from 'node:util';
import { brotliCompress, constants, gzip } from 'node:zlib';

const br = promisify(brotliCompress), gz = promisify(gzip);
const COMPRIME = /^(?:text\/|image\/svg\+xml|font\/ttf)/;
const MINIMO = 512;
// Quality 5: close to the maximum size in ~1/20 of the time, and the first person after the deploy waits for it.
const FORMAS = {
  br: (b) => br(b, { params: { [constants.BROTLI_PARAM_QUALITY]: 5, [constants.BROTLI_PARAM_SIZE_HINT]: b.length } }),
  gzip: (b) => gz(b, { level: 6 }),
};

// The form asked in Accept-Encoding, or null. `;q=0` is refusal.
export function formaAceita(cabecalho) {
  const aceita = new Set();
  for (const parte of String(cabecalho ?? '').toLowerCase().split(',')) {
    const [nome, ...resto] = parte.split(';').map((x) => x.trim());
    if (!resto.some((x) => /^q=0(?:\.0*)?$/.test(x))) aceita.add(nome);
  }
  return ['br', 'gzip'].find((f) => aceita.has(f)) ?? null;
}
export const comprimivel = (tipo) => COMPRIME.test(tipo ?? '');

export function criarCompressao() {
  const guardados = new Map(); // address -> { versao, br?, gzip? } (promises): only the last version of each file
  return async function comprimir({ endereco, versao, forma, corpo }) {
    if (!forma || !versao || corpo.length < MINIMO) return null;
    let g = guardados.get(endereco);
    if (g?.versao !== versao) { g = { versao }; guardados.set(endereco, g); }
    g[forma] ??= FORMAS[forma](Buffer.from(corpo));
    try { return await g[forma]; } catch { delete g[forma]; return null; }
  };
}
