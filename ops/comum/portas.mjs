// Local brain ports: the OpenClaw gateway's comes from BRAIN_GATEWAY_PORTA; empty or invalid = 18789.
import { createServer } from "node:net";

export const PORTA_GATEWAY_PADRAO = 18789;

// Integer between 1024 and 65535; anything else falls back to the default.
export function portaDoGateway(env = process.env) {
  const bruto = String(env.BRAIN_GATEWAY_PORTA ?? "").trim();
  if (!/^\d+$/.test(bruto)) return PORTA_GATEWAY_PADRAO;
  const n = Number(bruto);
  return n >= 1024 && n <= 65535 ? n : PORTA_GATEWAY_PADRAO;
}

// Where the dashboard answers on this machine (PAINEL_PORT and PAINEL_HOST, as in site/servidor/server.mjs). Open to the network: loopback.
export function urlDoPainel(env = process.env) {
  const host = String(env.PAINEL_HOST ?? "").trim();
  const aqui = !host || host === "0.0.0.0" ? "127.0.0.1" : host === "::" ? "::1" : host;
  return `http://${aqui.includes(":") ? `[${aqui}]` : aqui}:${Number(env.PAINEL_PORT) || 8787}/`;
}

// Opens and closes a server on the port: true if it managed to open.
export function portaLivre(porta, { host = "127.0.0.1" } = {}) {
  return new Promise((resolver) => {
    const s = createServer();
    s.once("error", () => resolver(false));
    s.listen(porta, host, () => s.close(() => resolver(true)));
  });
}

// First free port in inicio..inicio+limite-1, skipping those in `evitar`.
export async function primeiraLivre(inicio, { livre = portaLivre, limite = 100, evitar = [] } = {}) {
  for (let p = inicio; p < inicio + limite; p++) {
    if (evitar.includes(p)) continue;
    if (await livre(p)) return p;
  }
  throw new Error(`sem porta livre de ${inicio} a ${inicio + limite - 1}`);
}
