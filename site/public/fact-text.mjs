// "até 5/10" typed in New fact becomes YYYY-MM-DD: the year is the current one, or next if the day already passed.
export function dataDoTexto(texto, hoje = new Date()) {
  const m = texto.match(/\baté\s+(\d{1,2})\/(\d{1,2})/i);
  if (!m) return '';
  const dia = Number(m[1]), mes = Number(m[2]);
  const hojeZero = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate());
  let ano = hoje.getFullYear();
  const em = a => new Date(a, mes - 1, dia);
  const valida = d => d.getMonth() === mes - 1 && d.getDate() === dia;
  if (!valida(em(ano))) return '';
  if (em(ano) < hojeZero) ano++;
  if (!valida(em(ano))) return '';
  return `${ano}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
}

// "até 5/10" is a deadline; a loose day at the end ("até sexta", "amanhã", "by Friday", "tomorrow") gives the date of a pending item.
const DIAS = {
  domingo: 0, sunday: 0,
  segunda: 1, monday: 1,
  terça: 2, terca: 2, tuesday: 2,
  quarta: 3, wednesday: 3,
  quinta: 4, thursday: 4,
  sexta: 5, friday: 5,
  sábado: 6, sabado: 6, saturday: 6,
};
const FIM_DATA = /\s+(?:(?:até|para|no|na|by)\s+)?(hoje|amanhã|amanha|today|tomorrow|domingo|segunda|terça|terca|quarta|quinta|sexta|sábado|sabado|sunday|monday|tuesday|wednesday|thursday|friday|saturday)(?:-feira)?$/i;

export function pendenciaDoTexto(texto, hoje = new Date()) {
  const t = texto.trim(), exata = dataDoTexto(t, hoje);
  if (exata) return { tipo: 'prazo', ate: exata, texto: t.replace(/\s*\baté\s+\d{1,2}\/\d{1,2}(?!\d)/i, '').trim() || t };
  const m = FIM_DATA.exec(t);
  if (!m) return { tipo: 'pendência', texto: t };
  const palavra = m[1].toLowerCase();
  const n = palavra === 'hoje' || palavra === 'today' ? 0
    : palavra === 'amanhã' || palavra === 'amanha' || palavra === 'tomorrow' ? 1
    : (DIAS[palavra] - hoje.getDay() + 7) % 7 || 7;
  const d = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() + n);
  return { tipo: 'pendência', ate: d.toLocaleDateString('en-CA'), texto: t.slice(0, m.index).trim() };
}
