import { tx } from './language.mjs';
import { escapar as esc } from './characters.mjs';
// Dashboard wait. Slow agent action (create, save, delete): the spinning ring and the text of the step the server is
// running, read from GET /api/agentes/andamento. Screen loading: the skeleton (.osso-tela) inside the .carrega regions
// with aria-busy=true (shell.css) until data arrives.

// Decorative: the text beside informs. Still (reduced motion), it remains an arc with the dot at the tip.
export const anelHtml = (tamanho = 26) => `<svg class="anel" width="${tamanho}" height="${tamanho}" viewBox="0 0 40 40" aria-hidden="true"><circle class="anel-trilha" cx="20" cy="20" r="16"/><g class="anel-gira"><circle class="anel-arco" cx="20" cy="20" r="16" pathLength="100" stroke-dasharray="30 70" transform="rotate(-90 20 20)"/><circle class="anel-ponto" cx="20" cy="4" r="2.8" transform="rotate(108 20 20)"/></g></svg>`;

// Locks the button at once (double click does not send twice) and only shows the ring after 150 ms, so as not to flash.
export async function ocupar(botao, frase, fazer) {
  if (botao.getAttribute('aria-busy') === 'true') return;
  const antes = botao.innerHTML, largura = botao.offsetWidth, estava = botao.disabled;
  botao.disabled = true; botao.setAttribute('aria-busy', 'true');
  const mostra = setTimeout(() => { botao.style.minWidth = `${largura}px`; botao.innerHTML = `${anelHtml(18)}${frase ? `<span>${esc(frase)}</span>` : ''}`; if (!frase) botao.setAttribute('aria-label', botao.getAttribute('aria-label') ?? tx('Carregando')); }, 150);
  try { return await fazer(); }
  finally {
    clearTimeout(mostra);
    if (botao.isConnected) { botao.removeAttribute('aria-busy'); botao.disabled = estava; botao.innerHTML = antes; botao.style.minWidth = ''; }
  }
}

const APOIO = { validar: tx('O gateway confere a config inteira antes de ligar o agente.') };
// getRandomValues works outside https (randomUUID does not); 32 hex fits the format the server accepts.
const novoPedido = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');

// Shows in `regiao` (role=status) the ring and `primeira` at once; calls `enviar(pedido)` and, while it does not return, reads the
// step every 500 ms. On finishing (right or wrong) empties the region and returns or rethrows the `enviar` result.
// `manter: true` leaves the ring when it works, for who switches page next.
// `anel: false` leaves only the text (New agent puts the ring around the portrait).
export async function acaoComEtapas(regiao, enviar, { primeira, anel = true, manter = false }) {
  const pedido = novoPedido();
  let chave = null, fim = false;
  const mostrar = (k, texto) => {
    chave = k;
    regiao.innerHTML = `${anel ? anelHtml() : ''}<span class="aguarde-txt"><span class="aguarde-etapa">${esc(texto)}</span>${APOIO[k] ? `<span class="aguarde-apoio">${APOIO[k]}</span>` : ''}</span>`;
  };
  mostrar(null, primeira);
  (async () => {
    for (;;) {
      await new Promise((r) => setTimeout(r, 500));
      if (fim) return;
      try {
        const { etapa } = await (await fetch(`/api/agentes/andamento?pedido=${pedido}`, { cache: 'no-store' })).json();
        if (!fim && etapa && etapa.chave !== chave) mostrar(etapa.chave, etapa.texto);
      } catch { /* the read failed: the last text stays */ }
    }
  })();
  let certo = false;
  try { const r = await enviar(pedido); certo = true; return r; } finally { fim = true; if (!certo || !manter) regiao.replaceChildren(); }
}

// Removes aria-busy from .carrega regions when `ler()` ends, right or wrong: the skeleton gives way to content or
// to the error the screen already shows its way.
export async function esperarTela(ler) {
  try { return await ler(); } finally { document.querySelectorAll('.carrega[aria-busy=true]').forEach((r) => r.removeAttribute('aria-busy')); }
}
