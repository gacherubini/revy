// Text and state of the limit card (limites-cartao.mjs), without DOM: the test checks what the screen writes.

import { tx } from './idioma.mjs';
export const NOME_DA_JANELA = { sessao: tx('5 horas'), semana: tx('Semana'), mes: tx('Mês') };

// How long until `alvo`: "4h 51m", "5d 14h", "12m", "less than 1m". Two units at most, the biggest first.
export function tempoAte(alvo, agora = Date.now()) {
  if (!Number.isFinite(alvo)) return '';
  const min = Math.floor((alvo - agora) / 60_000);
  if (min < 1) return tx('menos de 1m');
  const d = Math.floor(min / 1440), h = Math.floor((min % 1440) / 60), m = min % 60;
  if (d) return h ? `${d}d ${h}h` : `${d}d`;
  if (h) return m ? `${h}h ${m}m` : `${h}h`;
  return `${m}m`;
}

// Remaining percentage, integer between 0 and 100. Use of 0.034 leaves 97%; full use, 0%.
export function restante(uso) {
  if (!Number.isFinite(uso)) return null;
  return Math.max(0, Math.min(100, Math.round((1 - uso) * 100)));
}

// Percentage already spent, integer between 0 and 100: it is what every screen shows ("week: 45% used").
export function usado(uso) {
  if (!Number.isFinite(uso)) return null;
  return Math.max(0, Math.min(100, Math.round(uso * 100)));
}
export const textoUsado = (rotulo, uso) => (Number.isFinite(uso) ? tx`${rotulo}: ${usado(uso)}% usado` : null);

// The same ruler as the Consumption meter: green; amber with 20% or less left; pink when exhausted.
export function estadoDoRestante(pct) {
  if (pct == null) return 'sem';
  if (pct <= 0) return 'cheio';
  return pct <= 20 ? 'atencao' : 'ok';
}

// A card line: { nome, pct, estado, renova, rotulo } (rotulo is the accessible name of the whole line).
// An expired window (renewal passed after the last read) or without measure gets no number: asks a new read.
export function linhaDaJanela(janela, agora = Date.now()) {
  const nome = NOME_DA_JANELA[janela?.id] ?? tx('Janela');
  const pct = janela?.vencida ? null : restante(janela?.uso), gasto = pct == null ? null : usado(janela?.uso);
  if (pct == null) {
    const renova = janela?.vencida ? tx('Renovou depois da última leitura') : tx('Sem leitura');
    return { nome, pct: null, estado: 'sem', renova, rotulo: `${nome}: ${renova}.` };
  }
  const falta = tempoAte(janela?.renovaEm, agora);
  const renova = janela?.renovaEm == null ? '' : falta === 'menos de 1m' ? tx('Renova em menos de 1m') : tx`Renova em ${falta}`;
  return { nome, pct, usado: gasto, estado: estadoDoRestante(pct), renova, rotulo: tx`${nome}: ${gasto}% usado.${renova ? ` ${renova}.` : ''}` };
}

// Stale read: over 30 min, no read, or some window renewed after it. The card rereads by itself on opening.
export const VELHA_MS = 30 * 60_000;
export function precisaLer(conta, agora = Date.now()) {
  if (!Number.isFinite(conta?.lidoEm) || agora - conta.lidoEm > VELHA_MS) return true;
  const janelas = Array.isArray(conta?.janelas) ? conta.janelas : [];
  return !janelas.length || janelas.some((j) => j?.vencida || (Number.isFinite(j?.renovaEm) && j.renovaEm <= agora));
}

// An account's tightest window (with least left): it is what the trail ring draws.
export function maisApertada(janelas) {
  let pior = null;
  for (const j of Array.isArray(janelas) ? janelas : []) {
    const pct = j?.vencida ? null : restante(j?.uso);
    if (pct != null && (pior == null || pct < pior.pct)) pior = { ...j, pct };
  }
  return pior;
}

// "Read now", "Read 3 min ago", "Read 2 h ago". Up to 1 min counts as now.
export function lidoHa(lidoEm, agora = Date.now()) {
  if (!Number.isFinite(lidoEm)) return '';
  const min = Math.floor((agora - lidoEm) / 60_000);
  if (min < 1) return tx('Lido agora');
  if (min < 60) return tx`Lido há ${min} min`;
  const h = Math.floor(min / 60);
  return h < 48 ? tx`Lido há ${h} h` : tx`Lido há ${Math.floor(h / 24)} dias`;
}
