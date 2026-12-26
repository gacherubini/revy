// Is there room for one more background card now, and which ones cannot move together. Pure functions; resources.mjs measures,
// machine-limits.mjs says how many this computer takes and despacharFila (pipeline.mjs) decides.
import { tx } from "../../site/public/language.mjs";
import { POR_TAREFA } from "./machine-limits.mjs";
import { cabeMais } from "./resources.mjs";

// A card that just started does not yet use the memory it will use: another only starts after this.
export const ENTRE_PARTIDAS = 45_000;

// Is there memory now for one more card writing code? The CPU does not count: another card's tests fill it, and writing code does not need it.
// Tests and browser ask for their own room (heavy-turn.mjs). Without a measure, no.
export const cabeOutroCard = (r) => cabeMais(r, 1, { cada: POR_TAREFA });

// The files a plan cites: a path with folder and extension, anywhere in the text, or a loose name between backticks (package.json).
const COM_PASTA = /(?:[\w@.()[\]-]+\/)+[\w@.()[\]-]*\.[A-Za-z]\w{0,9}\b/g;
const SOLTO = /`([\w@-][\w@.-]*\.[A-Za-z]\w{0,9})`/g;
export function arquivosDoPlano(spec) {
  const t = String(spec ?? "").replace(/\\/g, "/").replace(/\b[a-z][a-z+.-]*:\/\/\S+/gi, " ");
  return [...new Set([...(t.match(COM_PASTA) ?? []).map((a) => a.replace(/^[([]+/, "").replace(/^\.\//, "")), ...[...t.matchAll(SOLTO)].map((m) => m[1])])];
}
// The first file both touch, or null. The plan may cite only the end of the path (`pipeline/config.mjs`); a loose name only matches equal.
export function arquivoEmComum(a, b) {
  const mesmo = (x, y) => x === y || (x.includes("/") && y.includes("/") && (x.endsWith(`/${y}`) || y.endsWith(`/${x}`)));
  return a.find((x) => b.some((y) => mesmo(x, y))) ?? null;
}

// The reason the card shows while waiting for the other. cardDaEspera reads it and returns the other's number.
export const motivoDaEspera = (numero) => `Esperando o card ${numero} terminar: os dois mexem nos mesmos arquivos.`;
export const cardDaEspera = (motivo) => Number(/^Esperando o card (\d+) terminar: /.exec(motivo ?? "")?.[1]) || null;
// Why the queue holds a card other than because of another's files. Stays in the card reason, and the screen shows it.
export const ESPERA = Object.freeze({
  partida: tx("Já vai começar: outra tarefa acabou de sair, e elas começam uma de cada vez."),
  lugar: tx("Esperando outra tarefa terminar: este computador já está com o máximo ao mesmo tempo."),
  folga: tx("Esperando folga: o computador está com pouca memória livre."),
});
// What `folga` said while the CPU also counted: a card waiting since then still has it in the database.
const FOLGA_ANTIGA = tx("Esperando folga: o computador está com pouca memória livre ou muito ocupado.");
export const ehEspera = (motivo) => cardDaEspera(motivo) !== null || Object.values(ESPERA).includes(motivo) || motivo === FOLGA_ANTIGA;
