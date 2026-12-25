// A response that did not come in JSON: who answered was the tunnel, with its error page, not the dashboard.
// 502/503/504 is the dashboard restarting or the agent starting (about 3 min after a restart): wait.
// Tunnel error page (502-504, Cloudflare 520-527): the request fell on the way, but the dashboard may go on
// with the turn. Cloudflare cuts at ~100 s, and the end of an interview passes that.
import { tx } from './language.mjs';
export const caiuNoCaminho = status => [502, 503, 504].includes(status) || (status >= 520 && status <= 527);
export function semJson(status) {
  if (status === 502 || status === 503 || status === 504) return tx('O painel ou o agente está reiniciando. Tente de novo em um minuto.');
  return tx('O painel não respondeu. Confira o servidor e atualize esta aba.');
}
// The response body. Without JSON, the error already brings the sentence above and the status: read as an empty object, the screen could only say
// "Couldn't finish that". A request cancelled by the screen itself stays cancelled.
export async function lerJson(r) {
  try { return await r.json(); } catch (e) { throw e?.name === 'AbortError' ? e : Object.assign(new Error(semJson(r.status)), { status: r.status }); }
}
