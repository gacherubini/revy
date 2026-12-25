// The pill at the bar foot (trilho.html), like the Claude app's. Two news, one at a time:
// - "Update ready · Restart": the desktop app downloaded the new version (window.revyApp, from the app's preload.cjs).
//   On Mac, when the app cannot replace itself (running from the dmg, without folder permission), "New version · Download":
//   the app opens the release page.
// - "New version · Reload": the server put up another dashboard version after this page opened. The page asks
//   /api/versao-painel on opening, on returning to the tab and every few seconds (the service worker uses the answer); the first answer is the starting version, and only
//   a different one lights the pill. The HTML's data-versao (set by the server) does not serve as start: the service worker
//   opens the stored page before the new one (sw-cache.js), and the stored one brings the version before the last deploy, which
//   lit the pill right on opening. With the chat field filled it waits: reloading would lose what the person writes.
// The app comes first: restarting the app already brings the new dashboard.
import { tx } from './idioma.mjs';
// Short on purpose: the answer goes to the service worker, which only opens at once the stored page of a version confirmed recently.
export const CONFERIR_A_CADA_MS = 10_000;
const ESPERA_DIGITANDO_MS = 2000;
// The service worker page cache (sw-cache.js): the stored page opens before the new, so reloading without
// erasing it would show the old one again.
const CACHE_DE_PAGINAS = 'painel-v1-paginas';

// What the pill shows now, or null. `app`: the app's ready version (or null); `appAcao`: "reiniciar" or "baixar";
// `base`: the version the page left with; `atual`: the server's on the last check; `digitando`: the chat field has text.
export function oQueMostrar({ app = null, appAcao = 'reiniciar', base = '', atual = '', digitando = false } = {}) {
  if (app && appAcao === 'baixar') return { tipo: 'app', texto: tx('Nova versão'), botao: tx('Baixar'), dica: tx`Saiu a versão ${app} do Revy Agents. Baixar a versão nova` };
  if (app) return { tipo: 'app', texto: tx('Atualização pronta'), botao: tx('Reiniciar'), dica: tx`A versão ${app} do Revy Agents está pronta. Reiniciar para atualizar` };
  if (base && atual && base !== atual && !digitando) return { tipo: 'painel', texto: tx('Nova versão'), botao: tx('Recarregar'), dica: tx('Saiu uma versão nova do painel. Recarregar a página') };
  return null;
}

// Wires the pill into the page (called by trilho.js). `win`: the window (in tests, the browser one itself).
export function ligarPilula(win = globalThis.window) {
  const doc = win?.document, caixa = doc?.getElementById('sb-atualizar');
  if (!caixa) return;
  const texto = caixa.querySelector('.sb-atualizar-texto'), botao = caixa.querySelector('.sb-atualizar-botao'), rotulo = botao.querySelector('span');
  // `base` stays empty until the server's first answer; `data-versao` only says the server knows the pill.
  const estado = { app: null, appAcao: 'reiniciar', base: '', atual: '' };
  const conhece = Boolean(caixa.dataset.versao);
  let espera = null;
  const digitando = () => Boolean(doc.getElementById('pedido')?.value.trim());

  function pintar() {
    const m = oQueMostrar({ ...estado, digitando: digitando() });
    caixa.hidden = !m;
    doc.getElementById('sb-abrir')?.toggleAttribute('data-novidade', Boolean(m));
    // Waiting for the field to empty: sending clears the field without an input event, so checks again shortly.
    win.clearTimeout(espera);
    if (!m && estado.atual && estado.atual !== estado.base) espera = win.setTimeout(pintar, ESPERA_DIGITANDO_MS);
    if (!m) return;
    caixa.dataset.tipo = m.tipo;
    texto.textContent = m.texto;
    rotulo.textContent = m.botao;
    botao.title = `${m.texto} · ${m.botao}`;
    botao.setAttribute('aria-label', m.dica);
  }

  // Tells the service worker the current version. The bar screens go along when version or bar change: it fetches in
  // background those it lacks (or from before the deploy), for the click to open at once and only once.
  let avisadas = '';
  function avisarWorker(versao) {
    const worker = win.navigator?.serviceWorker?.controller;
    if (!worker) return;
    const paginas = [...doc.querySelectorAll('.sb a[href^="/"]:not([hidden])')].map((a) => a.getAttribute('href'));
    const cara = `${versao} ${paginas.join(' ')}`;
    worker.postMessage({ tipo: 'painel-versao', versao, ...(cara !== avisadas && { paginas }) });
    avisadas = cara;
  }

  async function recarregar() {
    try { await win.caches?.delete(CACHE_DE_PAGINAS); } catch { /* without service worker: reload is enough */ }
    win.location.reload();
  }
  botao.addEventListener('click', async () => {
    if (caixa.dataset.tipo !== 'app') return recarregar();
    botao.disabled = true;
    // The app turns off services and database before installing; if it refuses (or only opened the page to download), the button returns.
    const ok = await Promise.resolve(win.revyApp?.atualizacao?.reiniciar?.()).catch(() => false);
    if (!ok) botao.disabled = false;
  });

  const app = win.revyApp?.atualizacao;
  if (typeof app?.aoPronto === 'function') app.aoPronto((versao, acao) => { estado.app = String(versao || 'nova'); estado.appAcao = acao === 'baixar' ? 'baixar' : 'reiniciar'; pintar(); });

  let conferindo = false;
  async function conferir() {
    if (doc.hidden || conferindo || !conhece) return;
    conferindo = true;
    try {
      const r = await win.fetch('/api/versao-painel', { cache: 'no-store' });
      if (!r.ok || !String(r.headers.get('content-type')).includes('json')) return; // no session or server down: try later
      const { versao } = await r.json();
      if (typeof versao === 'string' && versao) { estado.base ||= versao; estado.atual = versao; pintar(); avisarWorker(versao); }
    } catch { /* network down: try later */ } finally { conferindo = false; }
  }
  doc.addEventListener('input', (e) => { if (e.target?.id === 'pedido') pintar(); });
  doc.addEventListener('visibilitychange', conferir);
  win.setInterval(conferir, CONFERIR_A_CADA_MS);
  conferir();
}
