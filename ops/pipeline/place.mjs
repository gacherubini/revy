// How many cards move at once in the background and which cannot move together. Pure functions; resources.mjs measures and
// despacharFila (pipeline.mjs) decides.
import { tx } from "../../site/public/language.mjs";
import { GB } from "./resources.mjs";

// What a background card asks at its worst moment: `claude`, the repo tests and the QA browser.
const POR_CARD = 3 * GB, LIVRE_PARA_O_RESTO = 2 * GB;
// The computer size each extra card requires, after what stays for the system, dashboard and database.
const DA_MAQUINA_POR_CARD = 5 * GB, DA_MAQUINA_PARA_O_RESTO = 4 * GB, NUCLEOS_POR_CARD = 2;
// Above this the computer is already busy with something else (0 to 1).
const CPU_OCUPADA = 0.7;
// A card that just started does not yet use the memory it will use: another only starts after this.
export const ENTRE_PARTIDAS = 45_000;

// The maximum of background cards on this computer: 1 with 8 GB, 2 with 16 GB, and the `teto` (freios.processos) on a 32 GB one.
// Without a measure, 1, as it always was.
export function tetoDeCards(r, teto) {
  if (!Number.isFinite(r?.total) || !Number.isFinite(r?.nucleos)) return 1;
  const cabem = Math.min(Math.floor((r.total - DA_MAQUINA_PARA_O_RESTO) / DA_MAQUINA_POR_CARD), Math.floor(r.nucleos / NUCLEOS_POR_CARD), teto);
  return Math.max(1, cabem);
}
// Is there room now for one more, besides those already moving? Without a measure, no.
export const cabeOutroCard = (r) => Number.isFinite(r?.livre) && r.livre - LIVRE_PARA_O_RESTO >= POR_CARD && Number.isFinite(r.cpu) && r.cpu <= CPU_OCUPADA;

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
