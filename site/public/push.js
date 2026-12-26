// Dashboard push subscription (ops/operations/push.mjs): registers the service worker and sends the subscription to the server.
// Only asks permission when called by a gesture or by the first approval card; never alone.
import { tx } from './language.mjs';
const deBase64Url = texto => {
  const b = atob(texto.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(texto.length / 4) * 4, '='));
  return Uint8Array.from(b, c => c.charCodeAt(0));
};
const mesmaChave = (a, b) => a && b && a.byteLength === b.byteLength && new Uint8Array(a).every((x, i) => x === b[i]);
export const pushPossivel = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && isSecureContext;

// Does this device already send notices? Permission given and subscription alive in the service worker.
export async function pushAtivo() {
  if (!pushPossivel() || Notification.permission !== 'granted') return false;
  try { return Boolean(await (await navigator.serviceWorker.getRegistration('/sw.js'))?.pushManager.getSubscription()); } catch { return false; }
}

// { ok } or { ok: false, motivo, detalhe }. `motivo`: sem-suporte, negado, sem-resposta (the permission prompt
// was closed or Chrome hid it in the address bar), registro, chave, inscricao or servidor.
// `pedirPermissao`: false only renews the subscription of whoever already gave permission (opening the page asks nothing).
export async function ativarPush({ csrf, pedirPermissao = false }) {
  if (!pushPossivel()) return { ok: false, motivo: 'sem-suporte' };
  if (Notification.permission === 'default' && pedirPermissao) await Notification.requestPermission().catch(() => {});
  if (Notification.permission === 'denied') return { ok: false, motivo: 'negado' };
  if (Notification.permission !== 'granted') return { ok: false, motivo: 'sem-resposta' };
  let passo = 'registro';
  try {
    await navigator.serviceWorker.register('/sw.js');
    // On first registration the worker is still installing, and subscribe refuses ("no active Service Worker").
    const registro = await Promise.race([navigator.serviceWorker.ready,
      new Promise((_, nao) => setTimeout(() => nao(Object.assign(new Error('o service worker não ativou em 15 s'), { name: 'Timeout' })), 15_000))]);
    passo = 'chave';
    const resposta = await fetch('/api/push', { cache: 'no-store' });
    if (!resposta.ok) return { ok: false, motivo: 'chave', detalhe: `GET /api/push: HTTP ${resposta.status}` };
    const chave = deBase64Url((await resposta.json()).chave);
    passo = 'inscricao';
    let inscricao = await registro.pushManager.getSubscription();
    // A subscription made with another VAPID key (key regenerated on server) receives nothing: replace.
    if (inscricao && !mesmaChave(inscricao.options?.applicationServerKey, chave)) { await inscricao.unsubscribe(); inscricao = null; }
    inscricao ??= await registro.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: chave });
    passo = 'servidor';
    const r = await fetch('/api/push/inscrever', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Painel-CSRF': await csrf() }, body: JSON.stringify(inscricao.toJSON()) });
    if (!r.ok) return { ok: false, motivo: 'servidor', detalhe: `POST /api/push/inscrever: HTTP ${r.status}` };
    return { ok: true };
  } catch (e) {
    return { ok: false, motivo: passo, detalhe: `${e?.name ?? tx('Erro')}: ${e?.message ?? e}` };
  }
}

export async function inscreverPush(opcoes) { return (await ativarPush(opcoes)).ok; }

// The visible dashboard says it is on screen: this device gets no push (the page warns itself), others receive.
// Only pings visible and only with subscription: a hidden tab or device without push holds nothing. The on-screen conversation
// goes along (`data-vendo` of <html>, which conversation.js marks): with it open, its notice becomes no push on any device. Leaving
// the screen, a last ping with `fora` releases presence at once, instead of holding push for the next 90 s.
const conversaNaTela = () => document.documentElement.dataset.vendo || null;
export function manterPresenca({ csrf, intervaloMs = 30_000 }) {
  let marcado = false;
  const ping = async ({ sair = false } = {}) => {
    const fora = sair || document.hidden;
    if ((fora && !marcado) || !pushPossivel()) return;
    try {
      const registro = await navigator.serviceWorker.getRegistration('/sw.js');
      const endpoint = (await registro?.pushManager.getSubscription())?.endpoint;
      if (!endpoint) return;
      marcado = !fora;
      await fetch('/api/push/presenca', { method: 'POST', keepalive: fora, headers: { 'Content-Type': 'application/json', 'X-Painel-CSRF': await csrf() }, body: JSON.stringify(fora ? { endpoint, fora: true } : { endpoint, vendo: conversaNaTela() }) });
    } catch { /* without network: push counts again */ }
  };
  ping();
  document.addEventListener('visibilitychange', () => ping());
  // The on-screen conversation changed (conversation.js): presence says the new one at once.
  document.addEventListener('painel-vendo', () => ping());
  addEventListener('pagehide', () => ping({ sair: true }));
  return setInterval(() => ping(), intervaloMs);
}
