// The end of a file of JSON lines with `quando`, without reading the whole file: crons.log grows forever and the Monitor screen only wants 30 days.
import { closeSync, openSync, readSync, statSync } from "node:fs";

const BLOCO = 256 * 1024, MAX_BYTES = 16 * 1024 * 1024;
// A line may carry the time the routine missed, days back: only a handful of old lines in a row says the start was reached.
const AMOSTRA = 20;

const quandoDe = (linha) => { try { return Date.parse(JSON.parse(linha).quando); } catch { return NaN; } };

/** The lines at the end of the file covering from `desde` (ms) to now. May bring some older: the caller checks the time. */
export function linhasDesde(arquivo, desde, { bloco = BLOCO, maxBytes = MAX_BYTES } = {}) {
  let tamanho;
  try { tamanho = statSync(arquivo).size; } catch { return []; }
  const fd = openSync(arquivo, "r");
  try {
    let inicio = tamanho, buf = Buffer.alloc(0);
    while (inicio > 0 && buf.length < maxBytes) {
      const n = Math.min(bloco, inicio), parte = Buffer.alloc(n);
      inicio -= n;
      readSync(fd, parte, 0, n, inicio);
      buf = Buffer.concat([parte, buf]);
      // The first line may have come in half.
      const horas = buf.toString("utf8").split("\n", AMOSTRA + 1).slice(1).map(quandoDe).filter(Number.isFinite);
      if (horas.length && Math.max(...horas) < desde) break;
    }
    const linhas = buf.toString("utf8").split("\n");
    return (inicio > 0 ? linhas.slice(1) : linhas).filter(Boolean);
  } finally { closeSync(fd); }
}
