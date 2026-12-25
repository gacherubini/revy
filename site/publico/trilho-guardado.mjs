// What the trail showed last (avatar, name, agent list, limit items), kept in the browser per session. The new page
// paints it before first screen (trilho-cedo.js), and page switch does not make avatar and limits vanish and return.
// Network reads repaint after, as usual. The key carries the session mark (cookie painel_vista), like pegar-rapido.
import { marcaDaSessao as marca } from './pegar-rapido.mjs';

const PREFIXO = 'revy:trilho:';

export function guardarTrilho(parte) {
  try {
    const m = marca(); if (!m) return;
    const chave = PREFIXO + m, atual = JSON.parse(localStorage.getItem(chave) || '{}');
    for (let i = localStorage.length - 1; i >= 0; i--) { const k = localStorage.key(i); if (k?.startsWith(PREFIXO) && k !== chave) localStorage.removeItem(k); }
    localStorage.setItem(chave, JSON.stringify({ ...atual, ...parte }));
  } catch { /* without storage: the page only paints after the network */ }
}
