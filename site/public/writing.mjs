// The agent speech written little by little (card 21, delivery 4). A single piece, for every agent and both engines: the server may
// send in pieces or all at once, the screen writes at the same pace. The conversation draws the markdown (`desenhar`); here the
// whole drawing is taken apart and returns letter by letter, so formatting is born right and no raw mark shows. Nodes
// already on screen stay: new text only extends the end, and the stored version continues at the same point.
// No DOM import: clock, frame and document come by parameter, so the test runs on node.
import { textoVisto } from './conversation-place.mjs';

const RITMO = 75; // letters per second
const ATRASO_S = 1.5; // with more than this left to write, accelerates in proportion to what is missing
// What is written inside. The rest (table row, button, file or question card) enters whole in its turn.
const POR_DENTRO = /^(?:P|UL|OL|LI|H[1-6]|BLOCKQUOTE|PRE|CODE|STRONG|EM|A|TABLE|THEAD|TBODY)$/;
const porDentro = (no) => POR_DENTRO.test(no.tagName) || (no.tagName === 'DIV' && (no.classList.contains('cv-tabela') || no.classList.contains('cv-codigo')));

// ---- the drawing as a list of pieces: { tipo, no, n (letters), assin, filhos? } ----
function desmontar(pai) {
  return [...pai.childNodes].map((no) => {
    no.remove();
    if (no.nodeType === 3) return { tipo: 'texto', no, texto: no.data, n: no.data.length };
    if (!porDentro(no)) return { tipo: 'inteira', no, assin: no.outerHTML, n: no.tagName === 'TR' ? Math.max(1, no.textContent.length) : 1 };
    const assin = no.tagName + [...no.attributes].map((a) => ` ${a.name}=${a.value}`).join(''), filhos = desmontar(no);
    return { tipo: 'aberta', no, assin, filhos, n: Math.max(1, somar(filhos)) };
  }).filter((p) => p.tipo !== 'texto' || p.n);
}
const somar = (pecas) => pecas.reduce((s, p) => s + p.n, 0);
// The new drawing keeps the nodes of what was there, piece by piece; a node no longer serving leaves. Returns whether nothing changed.
// The whole piece only stays if what comes before it did not change either: a grown table's "Copy" would copy the old one.
function aproveitar(velhas, novas) {
  let igual = velhas.length === novas.length, anterior = true;
  novas.forEach((p, i) => {
    const v = velhas[i];
    let mesma = false;
    if (v && v.tipo === p.tipo && v.assin === p.assin && (p.tipo !== 'inteira' || anterior)) {
      p.no = v.no; v.ficou = true;
      mesma = p.tipo === 'texto' ? v.texto === p.texto : p.tipo === 'aberta' ? aproveitar(v.filhos, p.filhos) : true;
    }
    anterior = mesma; igual &&= mesma;
  });
  for (const v of velhas) if (!v.ficou) v.no.remove();
  return igual;
}
// The cut does not split the parts of an emoji or the letter from its accent.
const COLA = /[\udc00-\udfff\u200d\ufe0e\ufe0f\u0300-\u036f]/, TOM = /^\ud83c[\udffb-\udfff]/;
function cortar(texto, n) {
  let k = Math.min(n, texto.length);
  while (k > 0 && k < texto.length && (COLA.test(texto[k]) || texto[k - 1] === '\u200d' || TOM.test(texto.slice(k, k + 2)))) k++;
  return k;
}
// Puts in `pai` the first `resta` letters of the pieces. What is ready is not touched; an outside node (Continue) stays where it is.
function montar(pai, pecas, resta) {
  let antes = null;
  for (const p of pecas) {
    if (resta <= 0 || (p.tipo === 'inteira' && resta < p.n)) { resta = 0; if (p.no.parentNode === pai) p.no.remove(); p.pronta = false; continue; }
    if (p.no.parentNode !== pai) pai.insertBefore(p.no, antes ? antes.nextSibling : pai.firstChild);
    if (!p.pronta) {
      if (p.tipo === 'texto') escreverNo(p.no, p.texto.slice(0, cortar(p.texto, resta)));
      else if (p.tipo === 'aberta') montar(p.no, p.filhos, resta);
      p.pronta = resta >= p.n;
    }
    antes = p.no; resta -= p.n;
  }
}
// Only touches from the point of change forward: swapping the whole text would lose the selection of whoever is copying.
function escreverNo(no, texto) {
  const tem = no.data;
  if (tem === texto) return;
  if (texto.startsWith(tem)) { no.appendData(texto.slice(tem.length)); return; }
  let k = 0; while (k < tem.length && tem[k] === texto[k]) k++;
  no.replaceData(k, tem.length - k, texto.slice(k));
}
// The cursor goes at the end of the last paragraph, item or heading; after code or table, at the speech end.
function porCursor(raiz, pecas, cursor) {
  let pai = raiz, lista = pecas;
  for (;;) {
    const p = lista.findLast((x) => x.no.parentNode === pai);
    if (p?.tipo !== 'aberta' || !/^(?:P|UL|OL|LI|H[1-6]|BLOCKQUOTE)$/.test(p.no.tagName)) break;
    pai = p.no; lista = p.filhos;
  }
  if (cursor.parentNode !== pai || cursor.nextSibling) pai.append(cursor);
}

// The writer of a speech element.
//  alvo(text): all the text arrived. What is on screen stays; only what the new drawing no longer has vanishes.
//    `aberto`: more still comes (the cursor waits at the end). `elemento`/`desenhar`: the speech changed place (live text became the
//    stored reply): the same nodes go there, from the point they were.
//    `desde`: letters of the text the person already saw elsewhere (jaVisto): writing starts after them.
//  terminar(): shows all at once. `revelado`: how many letters are on screen; only decreases if the whole text becomes smaller.
//  soltar(): stops writing without showing the rest (the text left the screen); the next `alvo` continues from there.
export function escreverAosPoucos(elemento, {
  desenhar, agora = () => performance.now(), quadro = (f) => requestAnimationFrame(f),
  reduzido = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false,
  cursor = null, aoTerminar = () => {},
} = {}) {
  let pecas = [], total = 0, pos = 0, texto = null, aberto = false, ultimo = 0, vez = 0, rodando = false;
  function pintar() {
    montar(elemento, pecas, Math.floor(pos));
    const escrevendo = aberto || pos < total;
    if (cursor) { if (escrevendo) porCursor(elemento, pecas, cursor); else cursor.remove(); }
    // The screen reader waits for the whole speech instead of announcing letter by letter.
    if (escrevendo) elemento.setAttribute('aria-busy', 'true'); else elemento.removeAttribute('aria-busy');
  }
  function parar() { vez++; rodando = false; }
  function fechar() { parar(); aoTerminar(!aberto); } // caught up with what arrived; with `aberto`, more still comes
  function rodar() {
    if (rodando) return;
    rodando = true; ultimo = agora();
    const minha = ++vez;
    const passo = () => {
      if (minha !== vez) return;
      if (elemento.isConnected === false) return escritor.terminar(); // the conversation left the screen: nobody sees the writing
      const t = agora(), falta = total - pos;
      pos = Math.min(total, pos + Math.max(RITMO, falta / ATRASO_S) * Math.max(0, t - ultimo) / 1000); ultimo = t;
      pintar();
      if (pos < total) quadro(passo); else fechar();
    };
    quadro(passo);
  }
  const escritor = {
    alvo(novo, o = {}) {
      const mudou = o.elemento && o.elemento !== elemento;
      if (novo === texto && !mudou && (o.aberto ?? false) === aberto) return;
      if (o.desenhar) desenhar = o.desenhar;
      const novas = desmontar(desenhar(novo));
      aproveitar(pecas, novas);
      if (mudou) { elemento.removeAttribute('aria-busy'); elemento = o.elemento; }
      pecas = novas; total = somar(novas); texto = novo; aberto = o.aberto ?? false;
      pos = reduzido ? total : Math.min(total, Math.max(pos, o.desde ?? 0, 1)); // the first letter enters now: an empty bubble does not appear
      pintar();
      if (pos < total) rodar(); else fechar();
    },
    terminar() { if (pos >= total && !rodando) return; pos = total; pintar(); fechar(); },
    soltar() { parar(); texto = null; elemento.removeAttribute('aria-busy'); },
    get revelado() { return Math.floor(pos); },
    get inteiro() { return pos >= total; },
    get escrevendo() { return rodando; },
  };
  return escritor;
}

// The same speech, even if one of the two is incomplete or has an unseen mark: they start equal.
export function mesmaFala(a, b) {
  const x = textoVisto(a), y = textoVisto(b), minimo = Math.min(20, x.length, y.length);
  let k = 0; while (k < minimo && x[k] === y[k]) k++;
  return minimo > 0 && k === minimo;
}

// The end of text still arriving, without what may become something else: "- ", "1.", "##", the code fence, a table header
// without separator, "[name](https://…" halfway, "Fonte:" and "MEDIA:". Waits for the next piece instead of flashing raw.
const MARCA_SOLTA = /^\s*(?:#{1,6}|[-*+>]|[-*_]{2,}|\d{1,3}[.)]?|`{1,2}|```.*)\s*$/;
export function semPontaCrua(texto) {
  const linhas = String(texto ?? '').split('\n');
  const dentroDeCodigo = linhas.slice(0, -1).filter((l) => l.startsWith('```')).length % 2 === 1;
  let fim = linhas.pop();
  if (dentroDeCodigo) return [...linhas, ...(/^`{1,3}\s*$/.test(fim) ? [] : [fim])].join('\n');
  let k = 0; while (k < linhas.length && linhas[linhas.length - 1 - k].trimStart().startsWith('|')) k++;
  if (fim.trimStart().startsWith('|')) { if (k < 2) linhas.length -= k; return linhas.join('\n'); }
  if (!fim.trim() && k === 1) { linhas.pop(); return linhas.join('\n'); }
  fim = fim.replace(/!?\[[^\]\n]{0,200}(?:\](?:\([^)\s]{0,500})?)?$/, '')
    .replace(/(^|[^\p{L}\p{N}_])_(?:[^\s_][^_\n]{0,80})?$/u, '$1')
    .replace(/(^\s*|[.!?)]["*_”’]*\s+)F(?:o(?:n(?:t(?:e(?::\s*)?)?)?)?)?$/, '$1');
  if (/^ {0,3}M(?:E(?:D(?:I(?:A(?::.*)?)?)?)?)?$/.test(fim) || MARCA_SOLTA.test(fim)) return linhas.join('\n');
  return [...linhas, fim].join('\n');
}

// The live block may show more than one text, one below another. When one changes speech, the other was already on screen:
// how many letters of `texto` writing `w` (or its snapshot) already showed. Writing again what the person read is blinking.
export function jaVisto(w, texto) {
  const antes = textoVisto(w?.texto), novo = textoVisto(texto), em = novo ? antes.indexOf(novo.slice(0, 40)) : -1;
  return em < 0 ? 0 : Math.max(0, (w.inteiro ? antes.length : w.revelado) - em);
}
const retrato = (w) => (w ? { texto: w.texto, inteiro: w.inteiro, revelado: w.revelado } : null);

const RECENTE_MS = 60_000;
// The conversation writings. The writer lives on the speech (`_escrita`): the running turn's, on the live block; when the stored reply
// enters its place, passes to it.
//  `cursor()`: a new cursor. `aoTerminar(fala)`: the speech is whole on screen (its cards already exist for whoever looks).
export function criarEscritas({ cursor = () => null, aoTerminar = () => {}, documento = globalThis.document, reduzido, ...relogio } = {}) {
  const todas = new Set();
  // A hidden tab has no frame: arriving text enters whole, and what was midway finishes before leaving view.
  documento?.addEventListener?.('visibilitychange', () => { if (documento.hidden) terminarTudo(); });
  function terminarTudo() { for (const w of [...todas]) w.terminar(); }
  function novo(elemento, fala) {
    const quieto = reduzido?.() ?? globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    const w = escreverAosPoucos(elemento, { ...relogio, reduzido: quieto, cursor: cursor(), aoTerminar: (inteira) => { todas.delete(w); if (inteira) aoTerminar(w.fala); } });
    w.fala = fala;
    return w;
  }
  function escrever(w, texto, desenhado, o) {
    w.texto = texto;
    todas.add(w);
    const repor = guardarSelecao(o.elemento);
    w.alvo(desenhado, o); repor(o.elemento);
    if (documento?.hidden) w.terminar();
    if (!w.escrevendo) todas.delete(w);
  }
  // In `corpo` (already drawn whole), speech `el` is written from the point the same speech was in `de`, or the start.
  function corpoDe(el, corpo, texto, de, desde = 0) {
    let w = de?._escrita;
    if (w && mesmaFala(w.texto, texto)) { if (de !== el) de._visto = retrato(w); de._escrita = undefined; } else w = novo(corpo, el);
    w.fala = el; el._escrita = w;
    escrever(w, texto, texto, { elemento: corpo, desenhar: () => corpo, desde });
  }
  return {
    // The turn's live text, in `elemento` (inside speech `fala`). `texto`: what arrived; `desenhado`: what is drawn of it.
    vivo(fala, elemento, texto, { desenhado = texto, aberto = false, desenhar }) {
      let w = fala._escrita;
      if (!String(desenhado ?? '').trim()) { if (w) { w.soltar(); todas.delete(w); } elemento.replaceChildren(); return; }
      let desde = 0;
      if (!w || !mesmaFala(w.texto, texto)) { desde = jaVisto(w ?? fala._visto, texto); w?.soltar(); todas.delete(w); elemento.replaceChildren(); w = fala._escrita = novo(elemento, fala); }
      fala._visto = undefined;
      escrever(w, texto, desenhado, { elemento, aberto, desenhar, desde });
    },
    // `fala` will receive the children of `nova` (the stored, already drawn). If it is the live block or was written here, the text
    // continues from where it was, even if writing had reached the end: only what is missing is written. Call before the swap; the returned function, after it, restores the copier's selection.
    trocar(fala, nova) {
      const w = fala._escrita, corpo = nova.querySelector(':scope > .cv-corpo'), texto = nova._texto;
      if (!fala.classList.contains('digitando') && !w?.escrevendo && !(w && mesmaFala(w.texto, texto))) { fala._escrita = undefined; return () => {}; }
      const repor = guardarSelecao(fala.querySelector('.cv-parcial') ?? fala.querySelector(':scope > .cv-corpo'));
      const desde = jaVisto(w, texto);
      if (w && !mesmaFala(w.texto, texto)) { w.soltar(); todas.delete(w); fala._escrita = undefined; }
      // Without any text (a block that only worked), there is nothing to write.
      if (corpo && String(texto ?? '').trim()) corpoDe(fala, corpo, texto, fala, desde);
      return () => corpo && repor(corpo);
    },
    // New speech that just entered ready in the conversation. `de`: the live block, if it was writing it. `quando`: its time;
    // one arriving late (the tab slept, the network returned) is history and stays whole.
    nova(fala, { de = null, quando } = {}) {
      const corpo = fala.querySelector(':scope > .cv-corpo'), texto = fala._texto;
      if (!corpo || !String(texto ?? '').trim()) return;
      const segue = Boolean(de?._escrita) && mesmaFala(de._escrita.texto, texto);
      if (!segue && Number.isFinite(quando) && quando > 0 && Date.now() - quando > RECENTE_MS) return;
      corpoDe(fala, corpo, texto, segue ? de : null, segue ? 0 : jaVisto(de?._escrita, texto));
    },
    terminar(fala) { fala?._escrita?.terminar(); },
    terminarTudo,
    get escrevendo() { return todas.size > 0; },
  };
}
// Whoever is copying does not lose the selection when the text changes place (live became stored) or shape (the first sentence
// got the headline bold): keeps the piece in letters and restores it if it came loose.
function guardarSelecao(raiz) {
  const s = globalThis.getSelection?.();
  if (!raiz || !s || s.isCollapsed || !raiz.contains(s.anchorNode) || !raiz.contains(s.focusNode)) return () => {};
  const letras = (no, k) => { const r = document.createRange(); r.setStart(raiz, 0); r.setEnd(no, k); return r.toString().length; };
  const pontas = [letras(s.anchorNode, s.anchorOffset), letras(s.focusNode, s.focusOffset)], trecho = s.toString();
  return (agora) => {
    if (s.toString() === trecho && agora.contains(s.anchorNode)) return;
    const [a, b] = pontas.map((n) => { const w = document.createTreeWalker(agora, NodeFilter.SHOW_TEXT); let t; while ((t = w.nextNode())) { if (n <= t.length) return [t, n]; n -= t.length; } return null; });
    if (a && b) s.setBaseAndExtent(...a, ...b);
  };
}

// The owner stopped the turn: the reply is just "_Parado a pedido._", and what it had written stays above it, in the same speech.
export function comOQueDisse(dito, texto) {
  const d = String(dito ?? '').trimEnd();
  if (d.endsWith(`\n\n${texto}`)) return d; // already joined: the conversation was reread
  if (!d.trim() || !/^_Parado a pedido[. ]/.test(String(texto ?? ''))) return texto;
  return `${d}${d.split('\n').filter((l) => l.startsWith('```')).length % 2 ? '\n```' : ''}\n\n${texto}`;
}

// Who scrolls up while the speech grows: on each frame the conversation returns to the end, and a small gesture (near the end) never
// released. `subindo()` says whether the person scrolled up just now.
export function vigiarSubida(rolagem, { agora = () => performance.now(), aoSubir = () => {} } = {}) {
  let em = -Infinity, y = null, barra = false;
  const subiu = () => { if (rolagem.scrollTop <= 0) return; em = agora(); aoSubir(); };
  const passivo = { passive: true };
  rolagem.addEventListener('wheel', (e) => { if (e.deltaY < 0) subiu(); else if (e.deltaY > 0) em = -Infinity; }, passivo);
  rolagem.addEventListener('touchstart', (e) => { y = e.touches[0]?.clientY ?? null; }, passivo);
  rolagem.addEventListener('touchmove', (e) => { const n = e.touches[0]?.clientY; if (y !== null && n > y) subiu(); else if (n < y) em = -Infinity; y = n; }, passivo);
  // Keyboard (outside a field) and the scrollbar, which is the element itself and not a child.
  rolagem.addEventListener('keydown', (e) => { if (/^(?:PageUp|ArrowUp|Home)$/.test(e.key) && !e.target?.closest?.('input, textarea, select')) subiu(); });
  rolagem.addEventListener('pointerdown', (e) => { barra = e.target === rolagem; }, passivo);
  for (const tipo of ['pointerup', 'pointercancel']) globalThis.addEventListener?.(tipo, () => { barra = false; }, passivo);
  return () => barra || agora() - em < 400;
}
