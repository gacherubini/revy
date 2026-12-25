// /api read that opens from what the browser already kept. From Brazil to the VPS each round trip costs ~280 ms: with this the
// page draws at once with the last visit's data and redraws when new data arrives (if changed).
//
// pegarRapido(url, aoAtualizar) returns a Response, like fetch:
// - with a stored one: the stored one, at once (marked `guardada = true`). The network one arrives later and, if body or status
//   changed, goes to aoAtualizar(response), which the page treats as it would the first. Who needs to know when the network
//   answered (changed or not) has `resposta.rede`: the promise of the network Response (null without network).
// - without a stored one (or route outside the list): the network one, as usual.
// Keeps 200 and also 403 and 404 (owner only, module off: without this the page would wait for network on each visit just to
// learn the block does not appear), and only from LEITURAS routes. 401 erases all; other error (5xx) does not touch the stored. A route outside the list goes straight to network (QR, progress, wait,
// secret, conversation, what changes every second).
//
// CSRF: what goes to cache leaves WITHOUT the `csrf` field. A stored response never carries csrf, so the page cannot
// POST with it; whoever POSTs asks csrfDaRede(), which returns the csrf of the last response from network on this
// page (or reads /api/agente if none brought one). So POST never carries an old csrf (csrf changes when the dashboard restarts).
//
// Person: the cache carries in its name the session mark (cookie painel_vista, which the server sets at login and removes at /sair).
// Without mark, nothing is read or kept; a new mark erases others' stored. 401 erases all (session ended) and takes
// to /entrar.

// On opening, screen, bar and bell read the same routes almost together: the read already in flight (or returned less than
// 2 s ago) counts for all (leitura-junta.mjs), and the screen gets the one the HTML already sent ahead (site/servidor/pagina-adiantada.mjs).
// After the first tap or key each asks its own: the person may have changed something, and the read would be from before.
import { lerJunto } from './leitura-junta.mjs';
let naAbertura = typeof globalThis.addEventListener === 'function';
if (naAbertura) for (const e of ['pointerdown', 'keydown', 'click', 'submit']) globalThis.addEventListener(e, () => { naAbertura = false; }, { capture: true, once: true, passive: true });

// Reads that may open from the stored copy (exact path; query enters the cache key).
// Users: Team (agente, agentes, aprovacoes/pendentes, esteira/esperando), Settings (agentes, agentes/opcoes,
// rotinas, pessoas, agentes/telegram), Memory (perfil/memoria), Connections (agentes, estado), Map (estado), Profile
// (perfil), Board (esteira/cards, esteira/vps, agentes) and every page's menu (perfil).
export const LEITURAS = new Set([
  '/api/agente', '/api/agentes', '/api/agentes/opcoes', '/api/agentes/telegram', '/api/rotinas', '/api/pessoas',
  '/api/aprovacoes/pendentes', '/api/esteira/esperando', '/api/esteira/cards', '/api/esteira/vps',
  '/api/perfil', '/api/perfil/memoria', '/api/estado',
]);
const VERSAO = 'painel-v1', PAGINAS = `${VERSAO}-paginas`, DADOS = `${VERSAO}-dados-`;

export const podeGuardar = (url) => LEITURAS.has(url.pathname);
const GUARDAVEIS = [200, 403, 404];
// The body going to cache: the JSON without `csrf` (at any top level). A non-JSON body is not kept.
export function semCsrf(texto) {
  let dados;
  try { dados = JSON.parse(texto); } catch { return null; }
  if (dados && typeof dados === 'object' && !Array.isArray(dados)) delete dados.csrf;
  return JSON.stringify(dados);
}
export const marcaDaSessao = () => /(?:^|;\s*)painel_vista=([A-Za-z0-9_-]+)/.exec(globalThis.document?.cookie ?? '')?.[1] ?? null;

// This session's data cache (or null: browser without Cache Storage, outside https, or without session mark).
let abrindo = null;
function cacheDaSessao() {
  return abrindo ??= (async () => {
    const caches = globalThis.caches;
    if (!caches) return null;
    const marca = marcaDaSessao(), meu = marca ? DADOS + marca : null;
    const nomes = await caches.keys();
    const alheios = nomes.filter((n) => n.startsWith(DADOS) && n !== meu);
    // Stored from another session: leaves, and the pages stored with it (may be the other person's).
    if (alheios.length) await Promise.all([...alheios.map((n) => caches.delete(n)), caches.delete(PAGINAS)]);
    return meu ? caches.open(meu) : null;
  })().catch(() => null);
}

// Session ended: nothing stored stays.
export async function esquecerTudo() {
  const caches = globalThis.caches;
  if (!caches) return;
  for (const n of await caches.keys()) if (n === PAGINAS || n.startsWith(DADOS)) await caches.delete(n);
}

let csrfAtual = null;
const pendentes = new Set();
// The csrf for a POST: that of this page's last network response. Waits for reads in progress; with none bringing
// csrf, reads /api/agente. `{ renovar: true }`: the server refused the csrf (dashboard restarted); reads /api/agente again.
export async function csrfDaRede(o) {
  if (o?.renovar) csrfAtual = null;
  else while (!csrfAtual && pendentes.size) await Promise.allSettled([...pendentes]);
  if (!csrfAtual) {
    const d = await (await fetch('/api/agente', { cache: 'no-store' })).json();
    if (typeof d.csrf === 'string') csrfAtual = d.csrf;
  }
  return csrfAtual;
}
function anotarCsrf(texto) {
  try { const d = JSON.parse(texto); if (typeof d?.csrf === 'string' && d.csrf) csrfAtual = d.csrf; } catch { /* not JSON */ }
}

const comoResposta = ({ status, tipo, texto }, guardada = false) => {
  const r = new Response([101, 204, 205, 304].includes(status) ? null : texto, { status, headers: { 'content-type': tipo || 'application/json; charset=utf-8' } });
  if (guardada) Object.defineProperty(r, 'guardada', { value: true });
  return r;
};

export async function pegarRapido(url, aoAtualizar = () => {}) {
  const endereco = new URL(url, location.href);
  if (endereco.origin !== location.origin || !podeGuardar(endereco)) return fetch(url, { cache: 'no-store' });
  const chave = endereco.pathname + endereco.search;
  const rede = (naAbertura ? lerJunto(url) : fetch(url, { cache: 'no-store' })).then(async (r) => {
    const texto = await r.text();
    anotarCsrf(texto); // before the read ends: whoever waits on csrfDaRede already finds it
    return { status: r.status, tipo: r.headers.get('content-type'), texto };
  });
  pendentes.add(rede);
  rede.finally(() => pendentes.delete(rede)).catch(() => {});
  const cache = await cacheDaSessao();
  const guardada = cache ? await cache.match(chave).then(async (r) => (r ? { status: r.status, texto: await r.text() } : null)).catch(() => null) : null;
  // Keeps (200, 403, 404) or forgets (401: session ended). Returns the keepable body, or null when not kept.
  const anotar = async (n) => {
    // The page may have opened from the stored copy (the service worker did not wait for the server to say the session ended): go to login.
    if (n.status === 401) { await esquecerTudo(); globalThis.location?.assign?.('/entrar'); return null; }
    if (!GUARDAVEIS.includes(n.status)) return null;
    const limpo = semCsrf(n.texto);
    if (cache && limpo !== null) await cache.put(chave, new Response(limpo, { status: n.status, headers: { 'content-type': 'application/json; charset=utf-8' } })).catch(() => {});
    return limpo;
  };
  if (guardada == null) {
    const n = await rede;
    anotar(n).catch(() => {});
    return comoResposta(n);
  }
  const chegou = rede.then(async (n) => {
    const limpo = await anotar(n);
    if (n.status !== guardada.status || limpo !== guardada.texto) aoAtualizar(comoResposta(n));
    return comoResposta(n);
  }).catch(() => null); // without network: the stored stays
  const r = comoResposta(guardada, true);
  Object.defineProperty(r, 'rede', { value: chegou });
  return r;
}

// The service worker (sw.js) keeps pages and files with `?v=`. Registering asks no permission.
export function registrarServiceWorker() {
  if (!('serviceWorker' in navigator) || !isSecureContext) return;
  navigator.serviceWorker.register('/sw.js').catch(() => { /* without worker: the dashboard opens from network, as before */ });
}
