// Question with options in agent speech (SOUL.md): the last list of 2 to 4 "1. ...", with a "?" on the line right above
// or the one before it (the model sometimes puts "If it helps, choose:" between). A closing line after the list
// is tolerated and goes to `depois`. A list without "?" near (steps, summary) does not become a card. Without this format, null.
const OPCAO = /^(\d)[.)]\s+(.+)$/;
// The card is plain text: bold and italic marks (** and *) leave.
const semNegrito = s => s.replace(/\*+/g, '').trim();
export function lerPergunta(texto) {
  const linhas = String(texto ?? '').trimEnd().split('\n');
  // Up to a one-line paragraph after the list.
  const ultimo = linhas.findLastIndex(l => OPCAO.test(l.trim()));
  if (ultimo < 0) return null;
  const depois = linhas.slice(ultimo + 1).filter(l => l.trim());
  if (depois.length > 1) return null;
  const opcoes = [];
  let i = ultimo;
  for (; i >= 0; i--) {
    const m = linhas[i].trim().match(OPCAO);
    if (!m) break;
    opcoes.unshift({ n: Number(m[1]), texto: semNegrito(m[2]) });
  }
  while (i >= 0 && !linhas[i].trim()) i--;
  if (opcoes.length < 2 || opcoes.length > 4 || opcoes.some((o, k) => o.n !== k + 1) || i < 0) return null;
  // The "?" on the line above, or the one before it; the card takes both.
  let topo = i;
  if (!linhas[i].includes('?')) {
    let j = i - 1;
    while (j >= 0 && !linhas[j].trim()) j--;
    if (j < 0 || !linhas[j].includes('?')) return null;
    topo = j;
  }
  const pergunta = linhas.slice(topo, i + 1).map(semNegrito).filter(Boolean).join(' ');
  return { antes: linhas.slice(0, topo).join('\n').trimEnd(), pergunta, opcoes: opcoes.map(o => o.texto), depois: depois.join('\n').trim() };
}
const igual = (a, b) => a.trim().replace(/\s+/g, ' ').toLowerCase() === b.trim().replace(/\s+/g, ' ').toLowerCase();
const mesmoTexto = (opcoes, r) => opcoes.findIndex(o => igual(o, r));
// Which option the reply chose: its text, the number ("2", "2.") or both ("2. Semana vazia"). Only the whole message counts:
// "2 coisas que quero mudar" is free text and gives -1.
export function opcaoEscolhida(opcoes, resposta) {
  const r = String(resposta ?? '').trim(), i = mesmoTexto(opcoes, r);
  if (i >= 0) return i;
  const m = r.match(/^(\d{1,2})(?:[.)]\s*(.*))?$/s), n = m ? Number(m[1]) - 1 : -1;
  return n >= 0 && n < opcoes.length && (!m[2] || igual(m[2], opcoes[n])) ? n : -1;
}
// Several choices return in one message: comma separated, or one per line when some option has a comma inside.
export const juntarEscolhas = (opcoes, escolhas) => escolhas.join(opcoes.some(o => o.includes(',')) ? '\n' : ', ');
// The options (indices) the reply chose; empty when it is free text.
export function escolhidasDe({ opcoes, varias = false }, resposta) {
  const r = String(resposta ?? '').trim();
  if (!varias) { const i = opcaoEscolhida(opcoes, r); return i < 0 ? [] : [i]; }
  for (const partes of [[r], r.split('\n'), r.split(',')]) {
    const quais = partes.filter(x => x.trim()).map(x => mesmoTexto(opcoes, x));
    if (quais.length && quais.every(i => i >= 0)) return [...new Set(quais)].sort((a, b) => a - b);
  }
  return [];
}

// A reply carrying the question along (more than one was open, or the conversation had moved on): the quoted question, a blank
// line, the answer. The agent reads which question it answers, and so does the screen, on reload and on another device.
const CITADA = 300;
const umaLinha = t => { const s = String(t ?? '').replace(/\s+/g, ' ').trim(); return s.length > CITADA ? `${s.slice(0, CITADA - 1).trimEnd()}…` : s; };
export const citarPergunta = (pergunta, resposta) => `> ${umaLinha(pergunta)}\n\n${resposta}`;
export function lerCitada(texto) {
  const m = String(texto ?? '').match(/^> ([^\n]+)\n\n(\S[\s\S]*)$/);
  return m && m[1].length <= CITADA ? { pergunta: m[1], resposta: m[2] } : null; // a longer quote was the person's own writing
}
const chave = pergunta => umaLinha(pergunta).replace(/[*_`]/g, '').toLowerCase();

// The state of each question in the conversation, only from its messages: the same live, on reload and on another device.
// `falas`, in order: { role, texto, perguntas: [{ pergunta, opcoes, varias }], vale }. `vale: false` is a message that did not reach
// the agent. `nota(texto)`: the notice that the message was removed from the queue; a removed reply stops counting.
// `qualquer`: the task conversation, where the next speech, whatever it is, closes the question.
// Returns one line per question: { respondida, resposta, escolhidas, repetida (asked again later), antiga (there are others) }.
export function estadoDasPerguntas(falas, { nota = null, qualquer = false } = {}) {
  const todas = [];
  let ultima = -1, comPerguntas = -1; // the last agent speech, and the last with questions
  const aberta = e => !e.respondida && !e.repetida;
  const responder = (e, texto, resposta) => Object.assign(e, { respondida: true, resposta, escolhidas: escolhidasDe(e.p, resposta), de: texto });
  falas.forEach((f, k) => {
    const texto = String(f.texto ?? '').trim();
    if (qualquer) for (const e of todas.filter(aberta)) { responder(e, texto, f.role === 'user' ? texto : ''); if (!e.escolhidas.length) e.resposta = ''; }
    if (f.role === 'assistant') {
      if (!texto && !f.perguntas?.length) return; // steps only: not speech
      ultima = k;
      if (!f.perguntas?.length) return;
      comPerguntas = k;
      const novas = f.perguntas.map(p => ({ p, k, chave: chave(p.pergunta), respondida: false, resposta: '', escolhidas: [], repetida: false }));
      for (const e of todas) if (aberta(e) && novas.some(n => n.chave === e.chave)) e.repetida = true;
      todas.push(...novas);
      return;
    }
    if (qualquer || f.vale === false || !texto) return;
    const tirada = nota && todas.findLast(e => e.respondida && nota(e.de) === texto);
    if (tirada) { Object.assign(tirada, { respondida: false, resposta: '', escolhidas: [] }); return; }
    const citada = lerCitada(texto);
    if (citada) {
      const dela = todas.filter(e => aberta(e) && e.chave === chave(citada.pergunta)), perto = dela.filter(e => e.k === dela.at(-1).k);
      const alvo = perto.find(e => escolhidasDe(e.p, citada.resposta).length) ?? perto[0];
      if (alvo) responder(alvo, texto, citada.resposta);
      return;
    }
    // Without quote: the only open question of the last speech. With more than one, only text that is an option of one of them; a number does not say which.
    const abertas = todas.filter(e => e.k === ultima && aberta(e));
    const servem = abertas.filter(e => (abertas.length === 1 || !/^\d+[.)]?$/.test(texto)) && escolhidasDe(e.p, texto).length);
    if (servem.length === 1) responder(servem[0], texto, texto);
  });
  return todas.map(({ respondida, resposta, escolhidas, repetida, k }) => ({ respondida, resposta, escolhidas, repetida: repetida && !respondida, antiga: k !== comPerguntas }));
}
