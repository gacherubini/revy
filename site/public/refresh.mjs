// A page open with code from before a deploy. The service worker (sw-cache.js) opens the stored HTML and only fetches the new one
// behind, to count on the next visit; a tab already open keeps the old code until reload. On 21 Dec the
// midway-message test, on a page opened right after the deploy, ran the old conversation.js: the message went up
// above the block and its save overwrote the right order the server had written.
// Here the page compares the `?v=` of its scripts with those of the HTML the server sends now. Changed: stores the new HTML where the
// service worker looks for it and reloads, when possible: no text typed in fields and no work in progress on the page
// (`window.painelOcupado`, which the conversation turns on while a turn runs or a write has not gone out).

const SCRIPT = /<script\b[^>]*?\bsrc=["']([^"'?#]+)\?v=([0-9a-f]{12})["']/gi;
const CACHE_DAS_PAGINAS = 'painel-v1-paginas'; // the same name as sw-cache.js
const ENTRE_CONFERIDAS_MS = 60_000; // at most one check per minute (returning to the tab checks)
const DE_TEMPOS_EM_TEMPOS_MS = 5 * 60_000; // with the tab in view
const ESPERA_PARA_RECARREGAR_MS = 3000;

// The HTML scripts with version: address -> version.
export function versoesDoHtml(html) {
  const mapa = new Map();
  for (const [, endereco, v] of String(html ?? '').matchAll(SCRIPT)) mapa.set(endereco, v);
  return mapa;
}

// Changed if some script of both has another version. With none in common (error page, login), it is not a new version.
export function mudou(atual, novo) {
  for (const [endereco, v] of novo) if (atual.has(endereco) && atual.get(endereco) !== v) return true;
  return false;
}

// Can reload without losing anything: no text field touched (with something different from what the page brought) and the page does not say
// it is busy.
export function podeRecarregar(doc, ocupado) {
  if (typeof ocupado === 'function') { try { if (ocupado()) return false; } catch { return false; } }
  for (const campo of doc.querySelectorAll('textarea, input:not([type]), input[type="text"], input[type="search"], input[type="url"], input[type="email"]')) {
    if (String(campo.value ?? '').trim() && campo.value !== campo.defaultValue) return false;
  }
  return !doc.activeElement?.isContentEditable;
}

function versoesDaPagina() {
  const mapa = new Map();
  for (const s of document.querySelectorAll('script[src]')) {
    const m = /^([^?#]+)\?v=([0-9a-f]{12})/.exec(s.getAttribute('src') ?? '');
    if (m) mapa.set(m[1], m[2]);
  }
  return mapa;
}

function ligar() {
  const atual = versoesDaPagina();
  if (!atual.size) return;
  const endereco = location.href.split('#')[0];
  let ultima = 0, esperando = null;
  const recarregar = (assinatura) => {
    // Once per new version: if the stored HTML did not switch, does not keep reloading around.
    try { if (sessionStorage.getItem('painel-recarregou') === assinatura) return; sessionStorage.setItem('painel-recarregou', assinatura); } catch { /* no sessionStorage: reloads once anyway */ }
    location.reload();
  };
  const quandoDer = (assinatura) => {
    clearTimeout(esperando);
    if (podeRecarregar(document, window.painelOcupado)) return recarregar(assinatura);
    esperando = setTimeout(() => quandoDer(assinatura), ESPERA_PARA_RECARREGAR_MS);
  };
  const conferir = async () => {
    if (esperando || Date.now() - ultima < ENTRE_CONFERIDAS_MS) return;
    ultima = Date.now();
    try {
      // plain fetch (not navigation): the service worker lets it pass straight to the network.
      const r = await fetch(endereco, { cache: 'no-store', credentials: 'same-origin', headers: { accept: 'text/html' } });
      if (!r.ok || r.redirected || !/text\/html/.test(r.headers.get('content-type') ?? '')) return;
      const html = await r.text(), novo = versoesDoHtml(html);
      if (!mudou(atual, novo)) return;
      try { await (await caches.open(CACHE_DAS_PAGINAS)).put(endereco, new Response(html, { headers: { 'content-type': r.headers.get('content-type') } })); } catch { /* without service worker: the reload already fetches from the network */ }
      quandoDer([...novo].map(([e, v]) => `${e}?v=${v}`).sort().join(' '));
    } catch { /* no network: the next check tries */ }
  };
  conferir();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') conferir(); });
  setInterval(() => { if (document.visibilityState === 'visible') conferir(); }, DE_TEMPOS_EM_TEMPOS_MS);
}

if (typeof document !== 'undefined' && typeof location !== 'undefined') ligar();
