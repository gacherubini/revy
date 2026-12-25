// One read per resource on page opening. Conversation, the sidebar (trilho.js) and bell (notificacoes.js) read
// /api/agente, /api/agentes and /api/agente/andamento at once; each asking its own, opening paid the same round
// trip (~250 ms from Brazil to the VPS) two or three times. lerJunto(url) gives all the request already in flight, or that
// returned less than JANELA_MS ago; after that the read goes to network again, like a plain fetch.
// Only for reads (GET) that can repeat without difference: nothing changing every second (turn steps, QR).
export const JANELA_MS = 2000;
const vivas = new Map();
// Whoever just changed the resource cannot read the response from before the change.
export const esquecer = (url) => vivas.delete(url);

export function lerJunto(url, { buscar = globalThis.fetch, janela = JANELA_MS } = {}) {
  let lida = vivas.get(url);
  if (!lida) {
    lida = buscar(url, { cache: 'no-store' }).then(async (r) => ({ status: r.status, tipo: r.headers.get('content-type'), texto: await r.text() }));
    vivas.set(url, lida);
    const sair = () => { if (vivas.get(url) === lida) vivas.delete(url); };
    lida.then(() => setTimeout(sair, janela), sair);
  }
  // Each gets its own Response: a Response body can only be read once.
  return lida.then(({ status, tipo, texto }) => new Response([101, 204, 205, 304].includes(status) ? null : texto, { status, headers: { 'content-type': tipo || 'application/json; charset=utf-8' } }));
}
