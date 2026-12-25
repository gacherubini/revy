// Dashboard theme: light is Revy's main (<html data-theme="light">); dark only by choice, kept in
// localStorage. Without choice, light, even with system in dark. Classic script in <head>, before first paint, so the page does not blink.
// Any button with data-tema toggles; the map (canvas) listens to the revy-tema event to repaint.
// Chat text size: `--fs` on <html>, in fixed steps, kept like the theme. Buttons with data-tamanho="-1|0|1"
// decrease, reset and increase; the middle one shows the percentage and [data-tamanho-aviso] announces the change.
(() => {
  const raiz = document.documentElement;
  const aplicar = (tema) => { if (tema === 'light') raiz.dataset.theme = 'light'; else delete raiz.dataset.theme; };
  let salvo = null;
  try { salvo = localStorage.getItem('revy-tema'); } catch { /* without localStorage: light */ }
  aplicar(salvo === 'dark' ? 'dark' : 'light');
  // Collapsed sidebar: class sb-fechada on <html>, here so the page already opens without it. trilho.js switches.
  let fechada = false;
  // A page needing width (per-agent board) says in <script> up to how many px the bar opens collapsed; who already chose rules.
  const estreita = innerWidth < Number(document.currentScript?.dataset.barraFina ?? 0);
  try { const barra = localStorage.getItem('revy-barra'); fechada = barra === 'fechada' || (estreita && barra !== 'aberta'); } catch { fechada = estreita; }
  raiz.classList.toggle('sb-fechada', fechada);

  const PASSOS = [15, 16, 17, 18, 20, 22], PADRAO = 17;
  let tamanho = PADRAO;
  try { const n = Number(localStorage.getItem('revy-tamanho')); if (PASSOS.includes(n)) tamanho = n; } catch { /* without localStorage: default */ }
  const porcento = () => `${Math.round(tamanho / PADRAO * 100)}%`;
  const pintar = () => {
    raiz.style.setProperty('--fs', `${tamanho}px`);
    for (const b of document.querySelectorAll('[data-tamanho]')) {
      const passo = Number(b.dataset.tamanho);
      if (passo) b.disabled = tamanho === (passo < 0 ? PASSOS[0] : PASSOS.at(-1));
      else {
        b.textContent = porcento();
        b.setAttribute('aria-label', raiz.lang?.startsWith('en') ? (tamanho === PADRAO ? 'Text at default size' : `Text at ${porcento()}; back to default`) : tamanho === PADRAO ? 'Texto no tamanho padrão' : `Texto em ${porcento()}; voltar ao padrão`);
      }
    }
  };
  pintar();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', pintar);

  document.addEventListener('click', (e) => {
    const botaoTamanho = e.target.closest('[data-tamanho]');
    if (botaoTamanho) {
      const passo = Number(botaoTamanho.dataset.tamanho);
      tamanho = passo ? PASSOS[Math.min(PASSOS.length - 1, Math.max(0, PASSOS.indexOf(tamanho) + passo))] : PADRAO;
      try { localStorage.setItem('revy-tamanho', String(tamanho)); } catch { /* holds only on this page */ }
      pintar();
      const aviso = document.querySelector('[data-tamanho-aviso]');
      if (aviso) aviso.textContent = `Texto em ${porcento()}`;
      return;
    }
    if (!e.target.closest('[data-tema]')) return;
    const novo = raiz.dataset.theme === 'light' ? 'dark' : 'light';
    try { localStorage.setItem('revy-tema', novo); } catch { /* holds only on this page */ }
    aplicar(novo);
    dispatchEvent(new Event('revy-tema'));
  });
})();
