// Mirrors PERSONAGENS of ops/agente/agentes.mjs (server module, not importable in the browser).
export const PERSONAGENS = ['revy', 'carreira', 'trabalho', 'financas', 'prospeccao', 'ideias', 'atendimento', 'agenda', 'vendas', 'divulgacao', 'saude', 'professor', 'advogado', 'medico', 'chef', 'viagem', 'designer', 'dados', 'economias'];

// Revy card text when the registry has none (server and Team screen use this).
export const FAZ_REVY = 'Seu agente do dia a dia: lembretes, anotações e qualquer pedido.';

export const escapar = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// The big drawing of a screen, in the same <img> from one character to another. The browser keeps painting the old one until the
// new one arrives, when color and marking are already the new one's: so the <img> vanishes at once and only returns with the asked drawing.
// Asking another midway swaps listeners, so the last counts. If it fails, asks again and, the second time, the small face stays.
export function mostrarPersonagem(img, id) {
  if (img.dataset.personagem === id) return;
  img.dataset.personagem = id;
  const inteiro = `/personagens/${encodeURIComponent(id)}.png`, tentativas = [inteiro, inteiro.replace('.png', '-rosto.png')];
  img.onload = () => {
    img.style.visibility = '';
    // The jump asked by the screen ran with the drawing hidden: restarts now that it can be seen.
    if (img.classList.contains('pula')) { img.classList.remove('pula'); void img.offsetWidth; img.classList.add('pula'); }
  };
  img.onerror = () => { const outra = tentativas.shift(); if (outra) img.src = outra; };
  img.style.visibility = 'hidden';
  img.src = inteiro;
}

// Agent avatar: below 80px uses the cropped face; from 80px, the whole character.
export function avatarHtml({ nome, personagem }, tamanho, classe = '') {
  const id = PERSONAGENS.includes(personagem) ? personagem : 'revy';
  const arquivo = tamanho < 80 ? `${id}-rosto.png` : `${id}.png`;
  const acessivel = classe.includes('deco') ? ' aria-hidden="true"' : ` role="img" aria-label="${escapar(nome)}"`;
  return `<span class="ag-av ${classe}" data-t="${tamanho}"${acessivel}><img src="/personagens/${arquivo}" alt="" width="${tamanho}" height="${tamanho}"></span>`;
}

// The dashboard CSP blocks style="...": the size goes in data-t and this function applies it through CSSOM after innerHTML.
export function ajustarAvatares(raiz = document) {
  for (const e of raiz.querySelectorAll('.ag-av[data-t]')) e.style.setProperty('--t', `${e.dataset.t}px`);
}
