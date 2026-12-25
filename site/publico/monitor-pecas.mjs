// The Monitor screen pieces: node, drawing and face. Everything from outside enters as node text, never as HTML; color and
// width go through CSSOM, because CSP does not allow a style attribute.
import { personagemDe, tomDe } from '/ajustes-pecas.mjs';

function preencher(e, props, filhos) {
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k === 'css') for (const [p, x] of Object.entries(v)) e.style.setProperty(p, x);
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : String(v));
  }
  e.append(...filhos.flat(3).filter((f) => f != null && f !== false && f !== ''));
  return e;
}
export const h = (tag, props, ...filhos) => preencher(document.createElement(tag), props, filhos);
export const s = (tag, props, ...filhos) => preencher(document.createElementNS('http://www.w3.org/2000/svg', tag), props, filhos);

const TRACOS = {
  certo: ['m6 12.5 4 4 8-9'], alerta: ['M12 6v7', 'M12 17.5v.01'], nada: ['M7 12h10'], x: ['m7 7 10 10', 'M17 7 7 17'],
  antes: ['m15 5-7 7 7 7'], depois: ['m9 5 7 7-7 7'],
};
export const icone = (nome) => s('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', class: 'mo-i' }, TRACOS[nome].map((d) => s('path', { d })));

// The agent face in its color field. An agent no longer existing gets the initial, not Revy's face.
export function rosto(a, tamanho = 32, { nome = false } = {}) {
  if (a?.apagado) return h('span', { class: `aj-rosto aj-pessoa tom-${tomDe(a.id)} mo-r${tamanho}`, ...(nome ? { role: 'img', 'aria-label': a.nome, title: a.nome } : { 'aria-hidden': 'true' }) }, [...a.nome][0]?.toUpperCase() ?? '?');
  return caraDe(personagemDe(a), tamanho, { alt: nome ? a.nome : '', cor: a?.cor });
}
export const caraDe = (personagem, tamanho, { alt = '', cor = null } = {}) => h('span', { class: `aj-rosto de-${personagem} mo-r${tamanho}`, title: alt || null, css: cor ? { '--tom': cor } : null },
  h('img', { src: `/personagens/${personagem}-rosto.png`, alt, width: tamanho, height: tamanho }));

export const cartao = (titulo, lado, ...dentro) => h('section', { class: 'mo-cx' }, h('header', { class: 'mo-cab' }, h('h2', null, titulo), lado), dentro);
// The solving button's link, or null. Inside Monitor itself, monitor.js switches tabs (data-ir).
export const linkQueResolve = (r, sobre) => r && h('a', { class: 'mo-bt cheio', href: r.href, 'aria-label': sobre ? `${r.texto}: ${sobre}` : null, 'data-ir': r.href.startsWith('/monitor') ? '' : null }, r.texto);
