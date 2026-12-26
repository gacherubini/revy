// The dashboard time zone: one per installation (config/cliente.json > fuso), which the server writes on <html data-fuso>. Routine,
// conversation and notice times all go out in it, not the device's: the 8am routine is 8am at home, even travelling.
// Without DOM (test and server), São Paulo counts. `deslocamento` also serves the server (ops/common/timezone.mjs has its copy).
export const PADRAO = 'America/Sao_Paulo';
const html = globalThis.document?.documentElement;
export const FUSO = html?.dataset?.fuso || PADRAO;
// The name ops/common/timezone.mjs uses: model-queue.mjs also runs in the browser, and here its './timezone.mjs' is this file.
export const fuso = () => FUSO;
export const cidadeDe = (fuso) => (fuso === PADRAO ? 'São Paulo' : fuso.split('/').at(-1).replace(/_/g, ' '));
export const CIDADE = cidadeDe(FUSO);

const guardados = new Map();
// How many ms the `fuso` clock is ahead of UTC at this instant (São Paulo: -3 h). Changes in daylight saving.
export function deslocamento(ms, fuso = FUSO) {
  let f = guardados.get(fuso);
  if (!f) guardados.set(fuso, f = new Intl.DateTimeFormat('en-US', { timeZone: fuso, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }));
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - Math.floor(ms / 60000) * 60000;
}

// All the browser's time zones, with the current one always in the list (an old zone name may not come in it).
export const listaDeFusos = (atual = FUSO) => [...new Set([...(Intl.supportedValuesOf?.('timeZone') ?? []), 'UTC', atual])].sort();
export const fusoDoAparelho = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

// New installation still without time zone: on the first page the owner opens, their device's stays. Failed: the next page tries.
export async function escolherSozinho(csrf) {
  if (html?.dataset?.fusoVazio === undefined) return;
  delete html.dataset.fusoVazio;
  try { await fetch('/api/perfil/fuso', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Painel-CSRF': await csrf() }, body: JSON.stringify({ fuso: fusoDoAparelho(), soSeVazio: true }) }); } catch { /* the next page tries */ }
}
