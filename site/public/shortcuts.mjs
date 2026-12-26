// The window with the keyboard shortcuts (`?`, read in rail.js). The list is data: whoever adds or changes a shortcut changes it here too.
// A modal <dialog>: Esc closes, focus stays inside and returns to where it was. Style in shell.css.
import { tx } from './language.mjs';

// Each entry of `keys` is one way to do it, with the keys pressed together; 'Mod' is the system's own (⌘ on a Mac, Ctrl elsewhere).
export const SHORTCUTS = [
  { where: tx('Telas com a barra lateral'), items: [
    { keys: [['Mod', 'K']], what: tx('Nova conversa') },
    { keys: [['?']], what: tx('Ver os atalhos') },
  ] },
  { where: tx('Mapa'), items: [
    { keys: [['/']], what: tx('Buscar') },
    { keys: [['1'], ['2'], ['3'], ['4']], what: tx('Trocar a vista') },
  ] },
  { where: tx('Rotinas'), items: [{ keys: [['←'], ['→']], what: tx('Dia, semana ou mês anterior e próximo') }] },
  { where: tx('Passos de uma resposta'), items: [{ keys: [['Mod', 'F']], what: tx('Buscar nos passos') }] },
  { where: tx('Conversa, enquanto o agente responde'), items: [
    { keys: [['Enter']], what: tx('Pôr a mensagem na fila') },
    { keys: [['Esc']], what: tx('Parar e enviar o que você escreveu, se houver; com mensagem na fila, mostrar Rodar agora') },
    // Ctrl also on a Mac: there ⌘ C does it too, and ⌘ C reads as Copy.
    { keys: [['Ctrl', 'C']], what: tx('O mesmo que parar com Esc, quando não há texto selecionado') },
  ] },
];

export const isMac = (nav = globalThis.navigator) => /mac|iphone|ipad/i.test(nav?.userAgentData?.platform || nav?.platform || '');
export const keyName = (key, mac) => (key === 'Mod' ? (mac ? '⌘' : 'Ctrl') : key);
const READ_AS = { '⌘': 'Command', '←': tx('seta para a esquerda'), '→': tx('seta para a direita'), '/': tx('barra'), '?': tx('interrogação') };

// `?` typed on the page: not in a field, not with Ctrl, ⌘ or Alt, and not over another window.
export function opensShortcuts(e, windowOpen = false) {
  return e.key === '?' && !e.defaultPrevented && !e.isComposing && !e.ctrlKey && !e.metaKey && !e.altKey && !windowOpen
    && !e.target?.closest?.('input, textarea, select, [contenteditable]');
}

const el = (tag, className, ...children) => { const n = document.createElement(tag); if (className) n.className = className; n.append(...children); return n; };
function drawKeys(keys, mac) {
  const box = el('dt');
  for (const together of keys) {
    const one = el('span', 'at-teclas');
    for (const key of together) {
      const name = keyName(key, mac), kbd = el('kbd', '');
      if (READ_AS[name]) { const drawn = el('span', '', name), read = el('span', 'at-leitor', READ_AS[name]); drawn.setAttribute('aria-hidden', 'true'); kbd.append(drawn, read); } else kbd.append(name);
      one.append(kbd);
    }
    box.append(one, ' ');
  }
  return box;
}

export function openShortcuts({ mac = isMac() } = {}) {
  if (document.querySelector('dialog.at')) return;
  const back = document.activeElement, d = el('dialog', 'at'), title = el('h2', '', tx('Atalhos do teclado')), close = el('button', 'at-fechar');
  title.id = 'at-titulo'; d.setAttribute('aria-labelledby', title.id);
  close.type = 'button'; close.setAttribute('aria-label', tx('Fechar'));
  close.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 4 8 8m0-8-8 8"/></svg>';
  const groups = SHORTCUTS.map(({ where, items }) => el('section', '', el('h3', '', where),
    el('dl', '', ...items.map((i) => el('div', '', drawKeys(i.keys, mac), el('dd', '', i.what))))));
  d.append(el('div', 'at-topo', title, close), el('div', 'at-grupos', ...groups));
  close.addEventListener('click', () => d.close());
  d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
  // The page's own shortcuts stay quiet behind the window (Esc on the Map also closes its section).
  d.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); d.close(); } });
  d.addEventListener('close', () => { d.remove(); back?.focus?.({ preventScroll: true }); });
  document.body.append(d); d.showModal();
}
