// "até 5/10" digitado no Novo fato vira AAAA-MM-DD: o ano é o corrente, ou o próximo se o dia já passou.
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

// "até 5/10" é prazo; um dia solto no fim ("até sexta", "by Friday", "amanhã") dá a data de uma pendência.
const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const DIAS_EN = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
export function pendenciaDoTexto(texto, hoje = new Date()) {
  const t = texto.trim(), exata = dataDoTexto(t, hoje);
  if (exata) return { tipo: 'prazo', ate: exata, texto: t.replace(/\s*\baté\s+\d{1,2}\/\d{1,2}(?!\d)/i, '').trim() || t };
  const m = /\s+(?:(?:até|para|no|na|by)\s+)?(hoje|amanhã|amanha|domingo|segunda|terça|terca|quarta|quinta|sexta|sábado|sabado|today|tomorrow|sunday|monday|tuesday|wednesday|thursday|friday|saturday)(?:-feira)?$/i.exec(t);
  if (!m) return { tipo: 'pendência', texto: t };
  const palavra = m[1].toLowerCase().replace('amanha', 'amanhã').replace('terca', 'terça').replace('sabado', 'sábado');
  const dia = DIAS.indexOf(palavra) >= 0 ? DIAS.indexOf(palavra) : DIAS_EN.indexOf(palavra);
  const n = palavra === 'hoje' || palavra === 'today' ? 0 : palavra === 'amanhã' || palavra === 'tomorrow' ? 1 : (dia - hoje.getDay() + 7) % 7 || 7;
  const d = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() + n);
  return { tipo: 'pendência', ate: d.toLocaleDateString('en-CA'), texto: t.slice(0, m.index).trim() };
}
