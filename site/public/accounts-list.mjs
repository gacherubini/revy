// Pieces of the connected accounts list, used by the Connections screen and the person sheet: one entry per email,
// each app's mark and the line text. The screen draws the interaction (click, faces, arrow).
import { tx } from './language.mjs';
import { iconeFonte, marcaFonte } from '/galaxy.mjs';
import { nomeDoApp } from '/account-names.mjs';
import { agruparContas, chaveDaConta } from '/app-accounts.mjs';

export function elemento(tag, texto, classe) {
  const n = document.createElement(tag);
  if (texto !== undefined) n.textContent = texto;
  if (classe) n.className = classe;
  return n;
}

export { nomeDoApp };

export function pastilha(item) {
  const m = marcaFonte(item.id, item.modelo, item.marca), chip = elemento('span', undefined, 'brand-chip' + (m?.clara ? ' light' : ''));
  chip.innerHTML = m ? `<svg viewBox="${m.vb}" aria-hidden="true">${m.miolo}</svg>` : `<svg viewBox="0 0 24 24" aria-hidden="true" class="inline-icon">${iconeFonte(item.id)}</svg>`;
  return chip;
}

export { separarConexoes } from '/split-connections.mjs';

// One entry per account (email), with the nickname when there is one. Joins the same account's connections in different apps.
export function porEmail(itens) {
  const grupos = new Map();
  for (const item of itens) for (const c of agruparContas(item.contas)) {
    const k = chaveDaConta(c), g = grupos.get(k) ?? { chave: k, email: c.conta || '', apelido: '', ligacoes: [] };
    if (!g.apelido && c.apelido && c.apelido.toLowerCase() !== String(c.conta ?? '').toLowerCase()) g.apelido = c.apelido;
    g.ligacoes.push({ item, conta: c }); grupos.set(k, g);
  }
  return [...grupos.values()];
}

// Core of an account line: stacked marks and the text (nickname or email, and the apps).
export function miolo(g) {
  const marcas = elemento('span', undefined, 'marcas');
  for (const { item } of g.ligacoes.slice(0, 4)) marcas.append(pastilha(item));
  const txt = elemento('span', undefined, 'txt'); txt.append(elemento('strong', g.apelido || g.email || g.ligacoes[0].conta.apelido));
  const apps = g.ligacoes.length === 1 ? nomeDoApp(g.ligacoes[0].item.toolkit) : `${g.ligacoes.length} apps`;
  txt.append(elemento('small', [g.apelido && g.email, apps].filter(Boolean).join(' · ')));
  return [marcas, txt];
}

// An app connected without account list: one app line, without panel.
export function linhaDoApp(item, i, rostos) {
  const li = elemento('li'), b = elemento('div', undefined, 'linha');
  const txt = elemento('span', undefined, 'txt'); txt.append(elemento('strong', item.nome || nomeDoApp(item.id)));
  const tag = elemento('span', tx('conectado'), 'tag'); tag.style.setProperty('--c', 'var(--green)');
  b.append(pastilha(item), txt, ...(rostos ? [rostos] : []), tag); li.append(b); li.style.setProperty('--i', i);
  return li;
}
