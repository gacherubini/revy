// A routine's time in English. descreverHorario (ops/approval/crons.mjs) writes the sentence in Portuguese, built from
// pieces ("De segunda a sexta, às 08:00"), and it does not fit in a sentence dictionary: here each piece is translated. What is not
// a sentence of its own comes back as it came (a skill's "when", for example, is the person's text).
const DIAS = { domingo: 'Sunday', segunda: 'Monday', 'terça': 'Tuesday', quarta: 'Wednesday', quinta: 'Thursday', sexta: 'Friday', 'sábado': 'Saturday' };
const MESES = { janeiro: 'January', fevereiro: 'February', 'março': 'March', abril: 'April', maio: 'May', junho: 'June', julho: 'July', agosto: 'August', setembro: 'September', outubro: 'October', novembro: 'November', dezembro: 'December' };
const SOLTAS = { 'Horário personalizado': 'Custom schedule', 'Horário inválido': 'Invalid schedule' };
const D = Object.keys(DIAS).join('|'), M = Object.keys(MESES).join('|');
const lista = (x) => `(?:${x})(?:, (?:${x}))*(?: e (?:${x}))?`;
const SEMANA = `(?:de (?:${D}) a (?:${D})|tod[oa] (?:${D})|${lista(D)})`, NOS_MESES = `(?: de ${lista(M)})`;
const DIA = `(?:todo dia${NOS_MESES}?|${SEMANA}${NOS_MESES}?|dias? ${lista('\\d+º?')}(?: de todo mês|${NOS_MESES})(?: e ${SEMANA})?)`;
const HM = '\\d\\d:\\d\\d', FAIXA = `das ${HM} às ${HM}`, AOS = 'aos \\d\\d minutos';
const HORA = `(?:às ${lista(HM)}|a cada (?:\\d+ minutos|minuto)(?:, ${FAIXA})?|(?:de hora em hora|a cada \\d+ horas)(?:, (?:${FAIXA}|${AOS}))?)`;
const FRASE = new RegExp(`^${DIA}, ${HORA}$`, 'i');

export function horarioEmIngles(frase) {
  if (typeof frase !== 'string') return frase;
  if (Object.hasOwn(SOLTAS, frase)) return SOLTAS[frase];
  if (!FRASE.test(frase)) return frase;
  const en = (frase[0].toLowerCase() + frase.slice(1))
    .replace(/das (\S+) às (\S+)/, 'from $1 to $2')
    .replace(/aos (\d\d) minutos/, 'at $1 minutes past')
    .replace(/de hora em hora/, 'every hour').replace(/a cada minuto/, 'every minute').replace(/a cada (\d+) minutos/, 'every $1 minutes').replace(/a cada (\d+) horas/, 'every $1 hours')
    .replace(/às /, 'at ')
    .replace(/todo dia/, 'every day').replace(/ de todo mês/, ' of every month')
    .replace(new RegExp(`de (${D}) a (${D})`), '$1 to $2').replace(new RegExp(`tod[oa] (?=${D})`), 'every ')
    .replace(new RegExp(`(\\d|º) de (?=${M})`), '$1 of ').replace(new RegExp(` de (?=${M})`), ' in ')
    .replace(/^dia (?=\d)/, 'day ').replace(/^dias (?=\d)/, 'days ').replaceAll('º', '').replaceAll(' e ', ' and ')
    .replace(new RegExp(`${D}|${M}`, 'g'), (p) => DIAS[p] ?? MESES[p]);
  return en[0].toUpperCase() + en.slice(1);
}
