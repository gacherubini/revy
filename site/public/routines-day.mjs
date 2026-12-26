// The routines screen calculations (the week): house time, days, parts of day, cron schedule reading and each card state.
// Without DOM: runs in browser and test. The time zone is the installation's (timezone.mjs).
import { idioma, locale, tx } from './language.mjs';
import { deslocamento } from './timezone.mjs';
const SEMANA = [tx('domingo'), tx('segunda'), tx('terça'), tx('quarta'), tx('quinta'), tx('sexta'), tx('sábado')];
const SEMANA_CURTA = [tx('dom'), tx('seg'), tx('ter'), tx('qua'), tx('qui'), tx('sex'), tx('sáb')];
const MESES = [tx('janeiro'), tx('fevereiro'), tx('março'), tx('abril'), tx('maio'), tx('junho'), tx('julho'), tx('agosto'), tx('setembro'), tx('outubro'), tx('novembro'), tx('dezembro')];
const diaDoMes = (d) => (idioma === 'en' ? `${MESES[d.getUTCMonth()]} ${d.getUTCDate()}` : `${d.getUTCDate()} de ${MESES[d.getUTCMonth()]}`);
const MESES_CURTOS = [tx('jan'), tx('fev'), tx('mar'), tx('abr'), tx('mai'), tx('jun'), tx('jul'), tx('ago'), tx('set'), tx('out'), tx('nov'), tx('dez')];
export const ORDEM_SEMANA = [1, 2, 3, 4, 5, 6, 0];
const pad = (n) => String(n).padStart(2, '0');
const sp = (iso) => { const ms = Date.parse(iso); return new Date(ms + deslocamento(ms)); };
const meioDia = (dia) => new Date(`${dia}T12:00:00Z`);

export { SEMANA, SEMANA_CURTA };
export const horaSP = (iso) => { const d = sp(iso); return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`; };
export const minutoSP = (iso) => { const d = sp(iso); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
export const diaSP = (iso) => sp(iso).toISOString().slice(0, 10);
export const diasEntre = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5);
export const somarDias = (dia, n) => new Date(meioDia(dia).getTime() + n * 864e5).toISOString().slice(0, 10);
export const diaDaSemana = (dia) => meioDia(dia).getUTCDay();

// "Today", "Tomorrow", "Yesterday" or the weekday.
export function nomeDoDia(hoje, dia) {
  const k = diasEntre(hoje, dia);
  if (k === 0) return tx('Hoje');
  if (k === 1) return tx('Amanhã');
  if (k === -1) return tx('Ontem');
  const s = SEMANA[diaDaSemana(dia)];
  return s[0].toUpperCase() + s.slice(1);
}
export const dataCurta = (dia) => { const d = meioDia(dia); return diaDoMes(d); };
// The Monday-to-Sunday week containing the day, and its month days.
export const semanaDe = (dia) => { const seg = somarDias(dia, -((diaDaSemana(dia) + 6) % 7)); return Array.from({ length: 7 }, (_, i) => somarDias(seg, i)); };
export function mesDe(dia) {
  const d = meioDia(dia), n = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate(), um = `${dia.slice(0, 8)}01`;
  return Array.from({ length: n }, (_, i) => somarDias(um, i));
}
// The same day n months ahead; the 31st falls on the last day of a shorter month.
export function somarMeses(dia, n) {
  const d = meioDia(dia), alvo = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1, 12)), dias = mesDe(alvo.toISOString().slice(0, 10));
  return dias[Math.min(d.getUTCDate(), dias.length) - 1];
}
const inicial = (t) => t[0].toUpperCase() + t.slice(1);
// "December 2026"; a week spanning two months, "Nov – Dec 2026".
export function tituloDosDias(dias) {
  const a = meioDia(dias[0]), z = meioDia(dias.at(-1));
  if (a.getUTCMonth() === z.getUTCMonth()) return `${inicial(MESES[z.getUTCMonth()])} ${z.getUTCFullYear()}`;
  return `${inicial(MESES_CURTOS[a.getUTCMonth()])} – ${inicial(MESES_CURTOS[z.getUTCMonth()])} ${z.getUTCFullYear()}`;
}

// The Day's three parts: up to 12h, up to 18h and the rest. The small hours enter the morning.
export const PARTES = [[0, tx('Manhã')], [12 * 60, tx('Tarde')], [18 * 60, tx('Noite')]];
export const parteDoDia = (min) => PARTES.filter(([m]) => min >= m).at(-1)[1];

export function passadoCurto(iso, hoje) {
  const n = diasEntre(diaSP(iso), hoje), d = sp(iso);
  if (n === 0) return tx`hoje ${horaSP(iso)}`;
  if (n === 1) return tx`ontem ${horaSP(iso)}`;
  return `${SEMANA_CURTA[d.getUTCDay()]} ${d.getUTCDate()} ${MESES_CURTOS[d.getUTCMonth()]}, ${horaSP(iso)}`;
}
// ---- the cron schedule, read in the browser: hours of day, weekdays, interval, reminder date ----
function campo(texto, min, max) {
  const s = new Set();
  for (const parte of texto.split(',')) {
    const [faixa, p] = parte.split('/'), passo = p ? Number(p) : 1;
    let a, b;
    if (faixa === '*') { a = min; b = max; } else if (faixa.includes('-')) [a, b] = faixa.split('-').map(Number);
    else { a = Number(faixa); b = p ? max : a; }
    if (!(passo > 0)) continue;
    for (let i = a; i <= b; i += passo) s.add(i === 7 && max === 6 ? 0 : i);
  }
  return [...s].sort((x, y) => x - y);
}
// More than 12 times in a day (the same cut as the server, which sends `hoje: null`) becomes a strip, not 48 cards.
export function lerHorario(r) {
  const c = String(r.horario ?? '').trim().split(/\s+/);
  const vazio = { horas: [], dias: new Set(), intervalo: null, data: null, diasDoMes: null, meses: null };
  if (c.length !== 5) return vazio;
  const [mi, ho, dm, me, ds] = c, minutos = campo(mi, 0, 59), horas = campo(ho, 0, 23);
  const h = { ...vazio, dias: new Set(campo(ds, 0, 6)) };
  if (me !== '*') h.meses = campo(me, 1, 12);
  if (r.deUmaVez && /^\d+$/.test(dm) && /^\d+$/.test(me)) h.data = { dia: Number(dm), mes: Number(me) };
  else if (dm !== '*') h.diasDoMes = campo(dm, 1, 31);
  if (minutos.length * horas.length > 12) {
    h.intervalo = mi.startsWith('*/') && ho === '*' ? tx`A cada ${mi.slice(2)} min` : minutos.length === 1 && ho === '*' ? tx('A cada hora') : minutos.length === 1 && ho.startsWith('*/') ? tx`A cada ${ho.slice(2)} h` : tx('Várias vezes ao dia');
  } else {
    for (const hh of horas) for (const mm of minutos) h.horas.push({ texto: `${pad(hh)}:${pad(mm)}`, min: hh * 60 + mm });
  }
  return h;
}
export function rodaNoDia(r, dia, h = lerHorario(r)) {
  const d = meioDia(dia);
  if (h.data) return d.getUTCDate() === h.data.dia && d.getUTCMonth() + 1 === h.data.mes;
  if (h.meses && !h.meses.includes(d.getUTCMonth() + 1)) return false;
  if (h.diasDoMes) return h.diasDoMes.includes(d.getUTCDate());
  return h.dias.has(d.getUTCDay());
}
// The name of the days combination, only when it has one.
export function diasEmTexto(dias) {
  const t = [...dias].sort().join();
  return t === '0,1,2,3,4,5,6' ? tx('Todo dia') : t === '1,2,3,4,5' ? tx('Segunda a sexta') : t === '0,6' ? tx('Sábado e domingo') : '';
}

export const PALAVRA = { entregue: tx('Entregue'), nada: tx('Nada a avisar'), falha: tx('Falhou'), 'sem entrega': tx('Não entregou'), 'sem registro': tx('Não ficou registrado') };
// The card mark: worked, failed or ran without delivering. The unknown stays unmarked.
export const marcaDe = (estado) => ({ entregue: 'ok', nada: 'ok', falha: 'falha', 'sem entrega': 'alerta' })[estado] ?? '';
// The next time, up to a year ahead: "Today, 18:00", "Friday, 09:00", "January 9, 09:00". Null when none.
export function proximaVez(r, { hoje, agoraMin }) {
  const h = lerHorario(r);
  if (h.intervalo) return h.intervalo;
  for (let i = 0; i <= 366; i += 1) {
    const dia = somarDias(hoje, i), x = rodaNoDia(r, dia, h) && h.horas.find((y) => i > 0 || y.min > agoraMin);
    if (x) return `${i < 7 ? nomeDoDia(hoje, dia) : dataCurta(dia)}, ${x.texto}`;
  }
  return null;
}
// A day's runs, ordered by time then name. One running all day does not enter: it has its own place.
// A past day is what really ran (`historico`, at the time it ran, even if the schedule changed after). Today and
// what is coming come from the schedule; a turned-off one only appears today if it already ran.
export function vezesDoDia(rotinas, dia, { hoje, agoraMin }) {
  const vezes = [], n = diasEntre(hoje, dia);
  for (const r of rotinas) {
    const h = lerHorario(r);
    if (h.intervalo) continue;
    if (n < 0) {
      for (const u of r.historico ?? []) if (diaSP(u.quando) === dia) vezes.push({ r, x: { texto: horaSP(u.quando), min: minutoSP(u.quando) }, estado: u.resultado });
      continue;
    }
    if (!rodaNoDia(r, dia, h)) continue;
    for (const x of h.horas) {
      const estado = n > 0 ? 'futuro' : (r.hoje ?? []).find((y) => minutoSP(y.quando) === x.min)?.estado ?? (x.min > agoraMin ? 'previsto' : 'sem registro');
      if (r.ligada || PALAVRA[estado]) vezes.push({ r, x, estado });
    }
  }
  return vezes.sort((p, q) => p.x.min - q.x.min || p.r.nome.localeCompare(q.r.nome, locale));
}
