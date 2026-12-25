// Append or update in place (card 21, 21 Dec 2026). Every agent's conversation and the card tip do not erase and redo what
// is already on screen: each piece has a key, one that continues is the same element, one that changed is updated in it, one that vanished leaves
// and the new one enters in its position. An out-of-order element is moved, and only it (those already in the right order stay still).
// No `document`: what touches the DOM comes by parameter, so the test runs on node.

// The longest increasing subsequence of `v` (indices): the elements already in the right order that need not move.
export function maiorCrescente(v) {
  const fim = [], antes = new Array(v.length);
  for (let i = 0; i < v.length; i++) {
    let lo = 0, hi = fim.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (v[fim[m]] < v[i]) lo = m + 1; else hi = m; }
    antes[i] = lo > 0 ? fim[lo - 1] : -1;
    fim[lo] = i;
  }
  const fica = new Set();
  for (let i = fim.at(-1) ?? -1; i >= 0; i = antes[i]) fica.add(i);
  return fica;
}

// Puts `pecas` (in the right order) inside `pai`, touching only what changed.
// `atuais`: the current elements this list takes care of, in screen order (each with `_lugar`, the key); the other children of
// `pai` stay where they are. `fim`: before whom what comes after everything goes (the live block, the tip); without it, at the end of the parent.
// `chave(peca)`: a stable string; `criar(peca)`: the new key's element; `atualizar(el, peca)`: the key continues, changes in place.
// Returns the elements in piece order.
export function reconciliar(pai, pecas, { chave, criar, atualizar = () => {}, atuais = [...pai.children], fim = null }) {
  const livres = new Map();
  atuais.forEach((el, i) => { if (el._lugar !== undefined && !livres.has(el._lugar)) livres.set(el._lugar, { el, i }); });
  const lista = pecas.map((p) => {
    const k = chave(p), ja = livres.get(k);
    if (ja) { livres.delete(k); atualizar(ja.el, p); return { el: ja.el, i: ja.i }; }
    const el = criar(p); el._lugar = k;
    return { el, i: -1 };
  });
  for (const { el } of livres.values()) el.remove();
  // Those already there and still in the right order among themselves do not move.
  const velhos = lista.map((x, k) => [x.i, k]).filter(([i]) => i >= 0);
  const fica = new Set([...maiorCrescente(velhos.map(([i]) => i))].map((j) => velhos[j][1]));
  // What comes after the last that stays goes right after it (or before `fim`, if `fim` comes after it).
  const ultimo = [...fica].reduce((a, b) => Math.max(a, b), -1), pivo = ultimo >= 0 ? lista[ultimo].el : null;
  const depois = !pivo ? fim : fim && fim.parentNode === pai && seguem(pivo, fim) ? fim : pivo.nextSibling;
  let ref = depois;
  for (let k = lista.length - 1; k >= 0; k--) {
    const { el } = lista[k];
    if (fica.has(k)) { ref = el; continue; }
    if (el.parentNode !== pai || el.nextSibling !== ref) {
      if (lista[k].i >= 0) el.classList?.add('sem-entrada'); // already on screen: changes place without the animation of one arriving
      pai.insertBefore(el, ref);
    }
    ref = el;
  }
  return lista.map((x) => x.el);
}
// `b` comes after `a` among the same parent's children.
function seguem(a, b) {
  for (let n = a.nextSibling; n; n = n.nextSibling) if (n === b) return true;
  return false;
}

// The text the person sees in a speech, to compare the live one with the stored one: without extra space, dashboard mark, or emphasis `*`/`_`
// the drawing already strips. A difference nobody sees does not make the conversation "change".
export const textoVisto = (t) => String(t ?? '').replace(/[*_`]+/g, '').replace(/\s+/g, ' ').trim();
// The key of each speech, in order: the role and the seen text, with the time it repeats (two equal speeches are two keys).
export function chavesDasFalas(falas, base = (m) => `${m.role}:${textoVisto(m.texto)}`) {
  const vezes = new Map();
  return falas.map((m) => { const b = base(m), n = vezes.get(b) ?? 0; vezes.set(b, n + 1); return `${b}#${n}`; });
}
