// What Conversation last showed of each agent (conversation list, header, opening face), kept in the browser
// per session. The new page paints it before the first screen (conversation-early.js), and the network swaps when it answers. Only what
// was already on screen goes: conversation titles, the agent's name and "does". No message, csrf or another person's data.
// The key carries the session mark (painel_vista cookie), like stored-rail.mjs: a new session erases the others'.
import { marcaDaSessao as marca } from './quick-fetch.mjs';

export const PREFIXO = 'revy:conversa:';
export const VERSAO = 1;
export const MAX_AGENTES = 8;

// Merges `parte` into the agent `id`'s stored copy and cuts the oldest agents. Pure: takes and returns the stored object.
export function juntarGuardado(guardado, id, parte, agora = Date.now()) {
  const base = guardado?.v === VERSAO && guardado.agentes && typeof guardado.agentes === 'object' ? guardado.agentes : {};
  const agentes = { ...base, [id]: { ...base[id], ...parte, em: agora } };
  const fica = Object.entries(agentes).sort((a, b) => (b[1].em ?? 0) - (a[1].em ?? 0)).slice(0, MAX_AGENTES);
  return { v: VERSAO, agentes: Object.fromEntries(fica) };
}

export function guardarConversaCedo(id, parte, armazem = globalThis.localStorage) {
  try {
    const m = marca(); if (!m) return;
    const chave = PREFIXO + m;
    for (let i = armazem.length - 1; i >= 0; i--) { const k = armazem.key(i); if (k?.startsWith(PREFIXO) && k !== chave) armazem.removeItem(k); }
    armazem.setItem(chave, JSON.stringify(juntarGuardado(JSON.parse(armazem.getItem(chave) || 'null'), id, parte)));
  } catch { /* without storage: the page only paints after the network */ }
}

export function lerConversaCedo(id, armazem = globalThis.localStorage) {
  try {
    const m = marca(); if (!m) return null;
    const g = JSON.parse(armazem.getItem(PREFIXO + m) || 'null');
    return g?.v === VERSAO ? g.agentes?.[id] ?? null : null;
  } catch { return null; }
}

// The HTML of a node as the next page can put it back: without `style` (the dashboard CSP blocks it; the avatar size returns from
// data-t), without the conversation marked open and without the "answering" of a turn that may already be over.
export function htmlParaGuardar(no) {
  const c = no.cloneNode(true);
  for (const e of [c, ...c.querySelectorAll('[style]')]) e.removeAttribute('style');
  for (const e of c.querySelectorAll('[aria-current]')) e.removeAttribute('aria-current');
  for (const e of c.querySelectorAll('.atual, .respondendo, .pronta')) e.classList.remove('atual', 'respondendo', 'pronta');
  return c.innerHTML;
}
