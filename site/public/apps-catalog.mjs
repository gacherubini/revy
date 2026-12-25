// Pure rules of the Connections screen catalog: search filter and grouping by category.
// No browser import: the Node test loads this file directly.

import { tx } from './language.mjs';
export const normalizar = (t) => String(t ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

// Each typed word must appear in the app name, id, sentence or category.
// A name starting with what was typed comes first; then what only matches in the sentence or category.
export function filtrarApps(apps, termo) {
  const t = normalizar(termo);
  if (!t) return apps;
  const palavras = t.split(' '), junto = t.replaceAll(' ', '');
  const nota = (a) => {
    const nome = normalizar(a.nome), id = a.id.replaceAll('_', '');
    if (nome.startsWith(t) || id.startsWith(junto)) return 0;
    if (palavras.every((p) => nome.includes(p) || id.includes(p))) return 1;
    const tudo = `${nome} ${id} ${normalizar(a.descricao)} ${normalizar(a.categoria)}`;
    return palavras.every((p) => tudo.includes(p)) ? 2 : -1;
  };
  return apps.map((a, i) => ({ a, n: nota(a), i })).filter((x) => x.n >= 0).sort((x, y) => x.n - y.n || x.i - y.i).map((x) => x.a);
}

// Groups in the order categories appear in the list (the server already sends in screen order).
export function agrupar(apps) {
  const grupos = new Map();
  for (const a of apps) {
    const c = a.categoria || tx('Outros');
    if (!grupos.has(c)) grupos.set(c, { categoria: c, apps: [] });
    grupos.get(c).apps.push(a);
  }
  return [...grupos.values()];
}

// Default view: a short selection of the apps a small business uses most, in this list's order.
export const POPULARES = tx('Populares');
export const IDS_POPULARES = ['gmail', 'whatsapp', 'googlecalendar', 'googledrive', 'googlesheets', 'instagram', 'notion', 'slack', 'trello', 'canva', 'outlook', 'hubspot'];
const MAX_POPULARES = 12;

// What the screen shows. With search: the whole catalog filtered, by category, ignoring the pill.
// Without search: "Popular" (no header) or only the chosen category, whole.
//   -> { grupos: [{ categoria, apps }], cabecalhos: bool }
export function vistaDoCatalogo(apps, { termo = '', categoria = POPULARES } = {}) {
  if (normalizar(termo)) return { grupos: agrupar(filtrarApps(apps, termo)), cabecalhos: true };
  if (categoria === POPULARES) {
    const porId = new Map(apps.map((a) => [a.id, a]));
    const escolhidos = IDS_POPULARES.map((id) => porId.get(id)).filter(Boolean).slice(0, MAX_POPULARES);
    return { grupos: escolhidos.length ? [{ categoria: POPULARES, apps: escolhidos }] : [], cabecalhos: false };
  }
  return { grupos: agrupar(apps.filter((a) => (a.categoria || tx('Outros')) === categoria)), cabecalhos: false };
}

// Pills: "Popular" and the categories in catalog order.
export const categoriasDoCatalogo = (apps) => [POPULARES, ...agrupar(apps).map((g) => g.categoria)];
