// The turn cut by the messages the owner sent mid-way (Claude Code in chat, any agent). Screen order is
// time order: the block of what it did until reading the message stays above, the message below it, and the answer to it and the
// work that follows come in new blocks. The browser (with live steps) and server (only with texts, to store the
// conversation even with the tab closed) cut by the same rule, here.
//
// `itens`, in order: { tipo: 'passo' } (a tool), { tipo: 'texto', texto } (what it wrote between steps) and
// { tipo: 'lida', id, parcial } (it read message `id`; `parcial`: what it had just written and was not yet a step, like
// the reply of a turn closing when the message arrived). `final`: the turn reply.
// Returns the parts, in order: { tipo: 'fala', de, ate, texto } (items [de, ate) and the visible text) and { tipo: 'meio', id }.
// Rules: each read closes the current block (with nothing in it, it is not a part); the first text after a read is the answer to
// it and closes its block, to stay in view and not inside "See steps"; the rest, to the end, is the last part, with `final`.
// `soLidas` (card stage): only the read cuts. The answer is not a part: the pipeline already stores it in the conversation the moment it
// writes (esteira.mjs, falar), and it enters the screen there, right after the message.
export function partesDoTurno(itens, final = '', { soLidas = false } = {}) {
  const lista = Array.isArray(itens) ? itens : [], partes = [];
  let de = 0, respondendo = false;
  const fechar = (ate, texto) => { if (ate > de || String(texto ?? '').trim()) partes.push({ tipo: 'fala', de, ate, texto: String(texto ?? '') }); };
  lista.forEach((it, i) => {
    if (it?.tipo === 'lida') {
      fechar(i, it.parcial);
      partes.push({ tipo: 'meio', id: it.id });
      de = i + 1; respondendo = true;
    } else if (respondendo && !soLidas && it?.tipo === 'texto' && String(it.texto ?? '').trim()) {
      fechar(i + 1, it.texto);
      de = i + 1; respondendo = false;
    }
  });
  // The answer to the message was the last thing it said: it is the final reply, without an empty block after. Its text leaves
  // the block steps (the continuation that said only "(nada a fazer)", site/servidor/meio-do-turno.mjs): it is already the speech.
  const ultima = partes.at(-1);
  if (de === lista.length && ultima?.tipo === 'fala' && ultima.ate === de && !respondendo) {
    ultima.texto = String(final ?? '');
    if (lista[ultima.ate - 1]?.tipo === 'texto' && ultima.ate - 1 >= ultima.de) ultima.ate -= 1;
  }
  else partes.push({ tipo: 'fala', de, ate: lista.length, texto: String(final ?? '') });
  return partes;
}

// The browser steps (passos.mjs) with the cuts stored by `juntar` ({ id, n, parcial }: n = how many steps existed when
// it read) become the partesDoTurno items. Each step item takes the step along (`passo`), for the screen to slice the list.
export function itensDosPassos(passos, cortes = []) {
  const itens = [], lista = Array.isArray(passos) ? passos : [], ordem = (Array.isArray(cortes) ? cortes : []).filter((c) => c && typeof c.id === 'string');
  let k = 0;
  const cortarAte = (n) => { while (k < ordem.length && ordem[k].n <= n) { const c = ordem[k++]; itens.push({ tipo: 'lida', id: c.id, parcial: c.parcial ?? '' }); } };
  lista.forEach((p, i) => { cortarAte(i); itens.push(p?.texto ? { tipo: 'texto', texto: p.texto, passo: p } : { tipo: 'passo', passo: p }); });
  cortarAte(Infinity);
  return itens;
}

// The mid messages it read and left unanswered: after the read, the first thing it did was another tool, without
// writing anything before. One it read and then answered in text, or read and closed the turn (the final reply is already its answer),
// is answered. `{ tipo: 'cutucada', ids }`: it read the dashboard reminder (claude-code.mjs, CUTUCADA); the silent one waits
// again and the rule counts again from there. The server uses this live (sends the reminder the moment it goes silent)
// and at the end (runs a short turn for the one still silent).
export function semRespostaNoMeio(itens) {
  return respostasDoMeio(itens).caladas;
}
// The owner stopped the turn: the reads it did not get to answer. They go back below "Stopped on request" and run next.
// `escrevendo`: there was text coming out at stop time, and it is already the answer of those just waiting.
export function semRespostaAoParar(itens, escrevendo = false) {
  const { esperando, caladas } = respostasDoMeio(itens);
  return new Set(escrevendo ? [] : [...esperando, ...caladas]);
}
// The two lists: `esperando` (reads that had neither text nor tool after) and `caladas`.
export function respostasDoMeio(itens) {
  const lista = Array.isArray(itens) ? itens : [], esperando = new Set(), caladas = new Set();
  for (const it of lista) {
    if (it?.tipo === 'lida') { if (typeof it.id === 'string') esperando.add(it.id); }
    else if (it?.tipo === 'cutucada') { for (const id of it.ids ?? []) if (caladas.delete(id)) esperando.add(id); }
    else if (it?.tipo === 'texto' && String(it.texto ?? '').trim()) esperando.clear();
    else if (it?.tipo === 'passo') { for (const id of esperando) caladas.add(id); esperando.clear(); }
  }
  return { esperando: [...esperando], caladas: [...caladas] };
}
