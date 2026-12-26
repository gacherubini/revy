// Dashboard language. The code's Portuguese is the key: tx('Salvar') looks up "Salvar" in languages/en.mjs and, without translation, shows
// the Portuguese. With values, tx`Faltam ${n} dias` looks up "Faltam {0} dias". The server decides the language
// (site/server/language.mjs), which writes it on <html lang>; here it is only read, so the whole page goes out in one language.
export const IDIOMAS = Object.freeze({ pt: 'Português', en: 'English' });
export const LOCALES = Object.freeze({ pt: 'pt-BR', en: 'en-US' });

export function traduzirCom(textos, partes, ...valores) {
  const chave = typeof partes === 'string' ? partes : partes.reduce((s, p, i) => `${s}{${i - 1}}${p}`);
  const frase = textos && Object.hasOwn(textos, chave) ? textos[chave] : chave;
  return valores.length ? frase.replace(/\{(\d+)\}/g, (m, i) => (i < valores.length ? String(valores[i]) : m)) : frase;
}

const ATRIBUTOS = /(\s(?:aria-label|aria-roledescription|title|placeholder|alt|data-dica)=")([^"]+)(")/g;
// The text pieces and attributes the person reads, one by one. Script, style, drawing and comment stay as they are.
export function trocarTextosDoHtml(html, trocar) {
  const troca = (s) => { const [, antes, meio, depois] = /^(\s*)([\s\S]*?)(\s*)$/.exec(s); return /\p{L}/u.test(meio) ? antes + trocar(meio.replace(/\s+/g, ' ')) + depois : s; };
  return html.split(/(<script\b[\s\S]*?<\/script>|<style\b[\s\S]*?<\/style>|<!--[\s\S]*?-->|<[^>]+>)/g)
    .map((p) => (p.startsWith('<') ? (/^<(script|style|!)/.test(p) ? p : p.replace(ATRIBUTOS, (_, a, v, b) => a + troca(v) + b)) : troca(p))).join('');
}

export const idioma = globalThis.document?.documentElement?.lang?.startsWith('en') ? 'en' : 'pt';
export const locale = LOCALES[idioma];
// All three together: in line, each cost a round trip to the server, and the whole page waits for them.
const [textos, frasesDoAgente, pedidos] = idioma === 'en'
  ? await Promise.all([import('/languages/en.mjs').then((m) => m.default), import('/languages/en-agent.mjs'), import('/languages/en-requests.mjs')])
  : [null, null, null];
export const tx = (partes, ...valores) => traduzirCom(textos, partes, ...valores);

// The day the server wrote in Portuguese inside a sentence ("25/12", "25/12, 11:15"), in English order. Only a value that is the
// whole date changes: the rest is someone's text.
export const diaEmIngles = (v) => (typeof v === 'string' ? v.replace(/^(0[1-9]|[12]\d|3[01])\/(0[1-9]|1[0-2])(?=$|, \d{2}:\d{2}$)/, '$2/$1') : v);

// The sentence the server already wrote ready (step name, card line): the whole, or one with a value in the middle
// ("O teste achou 3 problemas."). What is not in languages/en-agent.mjs passes as is: it may be agent speech.
// {0*} in the translation: the value is made of dashboard words (`partes`), and they also change language.
export function criarTxDado(frases, partes = {}) {
  const emPartes = (v) => Object.entries(partes).reduce((s, [pt, outro]) => s.replace(pt, () => outro), v).replaceAll(' e ', ' and ');
  const padroes = Object.keys(frases ?? {}).filter((c) => c.includes('{')).sort((a, b) => b.length - a.length)
    .map((c) => [c, new RegExp(`^${c.split(/\{\d\}/).map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('([^]+?)')}$`)]);
  return (frase) => {
    if (!frases || typeof frase !== 'string') return frase;
    if (Object.hasOwn(frases, frase)) return frases[frase];
    for (const [chave, re] of padroes) { const m = re.exec(frase); if (m) return frases[chave].replace(/\{(\d)(\*?)\}/g, (_, i, junto) => (junto ? emPartes(m[Number(i) + 1]) : diaEmIngles(m[Number(i) + 1]))); }
    return frase;
  };
}
export const txDado = criarTxDado(frasesDoAgente?.default, frasesDoAgente?.partes);
// The reason written at the foot of an unanswered question: the limit notice may have been written in Portuguese.
export const txMotivo = (m) => frasesDoAgente?.limiteEmIngles(m) ?? m;
// Only the questions the dashboard asks on the card (and their options): the agent's passes as written. The value returning in the answer
// is always the stored one.
export const txPergunta = criarTxDado(frasesDoAgente?.perguntas);
// The reply with dashboard notes ("_Parado a pedido._") in the screen language, paragraph by paragraph; agent speech does not change.
const umaNota = criarTxDado(frasesDoAgente?.notas);
export const comNotas = (texto) => (frasesDoAgente && typeof texto === 'string' ? texto.split('\n\n').map(umaNota).join('\n\n') : texto);
// A card's whole request: only the lines that are dashboard marks ("[The owner's message…:]") change; their speech comes quoted with ">".
export const comMarcas = (texto) => (frasesDoAgente && typeof texto === 'string' ? texto.split('\n').map((l) => frasesDoAgente.marcas[l] ?? l).join('\n') : texto);
// A value of an approval request line: only the date written by us changes; the rest is the person's.
export const txData = pedidos ? pedidos.dataDoPedido : (v) => v;

// For an HTML piece: translates only the sentences inside it, with the holes in place ("Delete {0}"), then puts the values.
// What enters by values is not translated: it is data, or already came translated.
const montados = new Map();
export function txHtml(partes, ...valores) {
  const chave = typeof partes === 'string' ? partes : partes.reduce((s, p, i) => `${s}{${i - 1}}${p}`);
  let frase = chave;
  if (textos) {
    frase = montados.get(chave) ?? trocarTextosDoHtml(chave, (s) => traduzirCom(textos, s));
    montados.set(chave, frase);
  }
  return valores.length ? frase.replace(/\{(\d+)\}/g, (m, i) => (i < valores.length ? String(valores[i]) : m)) : frase;
}

// The service worker keeps pages and data in the old language: erases all before reloading.
export async function recarregarNoIdioma() {
  try { for (const nome of await caches.keys()) await caches.delete(nome); } catch { /* without service worker */ }
  location.reload();
}
