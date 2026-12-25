// The installation's timezone (config/cliente.json > fuso): applies to routines, reminders, notices, daily caps and every written time.
// Without the field, São Paulo, which is how every installation started. The file is reread at most every 2 s: changing it in the dashboard applies
// to the gateway and to routines without restarting anything. Reads the JSON directly (cliente.mjs depends on erros.mjs, which uses this one).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { raizDoWorkspace } from "./raizes.mjs";
import { gravarAtomico } from "./util.mjs";

export const FUSO_PADRAO = "America/Sao_Paulo";
export function fusoValido(v) {
  if (typeof v !== "string" || !/^[A-Za-z][A-Za-z0-9_+\-/]{1,63}$/.test(v)) return false;
  try { new Intl.DateTimeFormat("en-US", { timeZone: v }); return true; } catch { return false; }
}

const doArquivo = (raiz) => { try { return JSON.parse(readFileSync(join(raiz, "config", "cliente.json"), "utf8"))?.fuso; } catch { return undefined; } };
export const fusoDe = (raiz) => { const v = doArquivo(raiz); return fusoValido(v) ? v : FUSO_PADRAO; };
// `null` in the file: new installation that has not chosen yet. Without the field it is an old installation, and it stays in São Paulo.
export const semFusoEscolhido = (raiz) => doArquivo(raiz) === null;

const VALE_MS = 2000;
let lido = null;
export function fuso() {
  const chave = `${process.env.BRAIN_RAIZ ?? ""}|${process.env.BRAIN_WORKSPACE ?? ""}`, t = performance.now();
  if (lido?.chave !== chave || t - lido.em > VALE_MS) lido = { chave, em: t, fuso: fusoDe(raizDoWorkspace()) };
  return lido.fuso;
}

export function gravarFuso(raiz, novo) {
  if (!fusoValido(novo)) throw Object.assign(new Error("Escolha um fuso horário da lista."), { status: 400 });
  const arq = join(raiz, "config", "cliente.json");
  let atual = {};
  try { atual = JSON.parse(readFileSync(arq, "utf8")); } catch (e) { if (e.code !== "ENOENT") throw Object.assign(new Error("O config/cliente.json não está legível. Corrija o arquivo antes de salvar."), { status: 500 }); }
  gravarAtomico(arq, `${JSON.stringify({ ...atual, fuso: novo }, null, 2)}\n`);
  lido = null;
  return "config/cliente.json";
}

export const cidadeDoFuso = (f = fuso()) => (f === FUSO_PADRAO ? "São Paulo" : f.split("/").at(-1).replace(/_/g, " "));

// An Intl.DateTimeFormat in the installation's timezone, rebuilt only when the timezone changes.
export function noFuso(locale, opcoes = {}) {
  let formato = null, feitoPara = null;
  const atual = () => { const f = fuso(); if (f !== feitoPara) { formato = new Intl.DateTimeFormat(locale, { ...opcoes, timeZone: f }); feitoPara = f; } return formato; };
  return { format: (d) => atual().format(d), formatToParts: (d) => atual().formatToParts(d) };
}

const DIA = noFuso("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" });
/** "YYYY-MM-DD" of the instant, on the local day. */
export const diaLocal = (ms = Date.now()) => DIA.format(new Date(ms));

const RELOGIO = noFuso("en-US", { hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" });
/** How many ms the local clock is ahead of UTC at this instant (São Paulo: -3 h). Changes with daylight saving time. */
export function deslocamento(ms) {
  const p = Object.fromEntries(RELOGIO.formatToParts(new Date(ms)).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - Math.floor(ms / 60_000) * 60_000;
}

/** The instant (ms) of a local day and time. A time skipped by daylight saving becomes the following one. */
export function instanteLocal(dia, hora = "00:00") {
  const parede = Date.parse(`${dia}T${hora}:00Z`), t = parede - deslocamento(parede), d = deslocamento(t);
  return parede - d === t ? t : parede - Math.min(d, deslocamento(parede - d));
}

/** When daylight saving ends the same hour happens twice: `true` on the second, so the routine does not run again. */
export const horaRepetida = (ms) => deslocamento(ms - 3_600_000) - deslocamento(ms) === 3_600_000;
