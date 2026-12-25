// "Continue with Google" inside the app. The trip is in the computer browser: Google refuses login in an application window, and swapping the
// user agent to pass as browser risks the client all installations use. Return arrives by a port of this
// computer, open only while waiting, bringing a ticket the dashboard only accepts with the secret that never leaves here.
import { createServer } from "node:http";
import { createHash, randomBytes } from "node:crypto";

export const ESPERA_MS = 10 * 60_000;
const DO_PAINEL = "/entrar/google/app", PRONTO = "/entrar/google/pronto";

// Only the dashboard page starting the trip: the pass comes after #.
export function enderecoDaIda(alvo, origem) {
  try { const u = new URL(alvo); return Boolean(origem) && u.origin === origem && u.pathname === DO_PAINEL && !u.search && /^#passe=[\w.-]{1,4096}$/.test(u.hash) ? u.href : null; } catch { return null; }
}

// `abrirNoNavegador(url)`; `voltou()`: the browser delivered the return, time to bring the window forward.
export function criarGoogleDoApp({ abrirNoNavegador, voltou = () => {}, esperaMs = ESPERA_MS }) {
  let ida = null;
  function encerrar(valor = null) {
    const esta = ida;
    if (!esta) return;
    ida = null;
    clearTimeout(esta.relogio);
    esta.servidor.close(); esta.servidor.closeIdleConnections();
    esta.entregar(valor);
  }
  return {
    encerrar,
    // Opens the port and tells the dashboard where it is and the secret hash. One trip at a time: starting another drops the previous.
    async preparar() {
      encerrar();
      const segredo = randomBytes(32).toString("base64url"), prova = createHash("sha256").update(segredo).digest("hex");
      const servidor = createServer((pedido, resposta) => {
        const url = new URL(pedido.url, "http://127.0.0.1"), bilhete = url.searchParams.get("bilhete"), desistiu = url.searchParams.has("erro");
        const nosso = ida?.servidor === servidor && ida.origem && pedido.method === "GET" && pedido.headers.host === `127.0.0.1:${ida.porta}` && url.pathname === `/${prova}`;
        resposta.setHeader("Cache-Control", "no-store"); resposta.setHeader("Referrer-Policy", "no-referrer"); resposta.setHeader("Connection", "close");
        if (!nosso || !(desistiu || /^[\w-]{43}$/.test(bilhete ?? ""))) return resposta.writeHead(404).end();
        // Only after the browser received the response: closing before would cut its page.
        resposta.on("close", () => { encerrar(desistiu ? null : `${bilhete}.${segredo}`); voltou(); });
        resposta.writeHead(303, { Location: `${ida.origem}${PRONTO}` }).end();
      });
      await new Promise((ok, falhou) => { servidor.once("error", falhou); servidor.listen(0, "127.0.0.1", ok); });
      const { port: porta } = servidor.address();
      let entregar; const volta = new Promise((ok) => { entregar = ok; });
      ida = { servidor, porta, volta, entregar, origem: null, relogio: setTimeout(() => encerrar(), esperaMs) };
      ida.relogio.unref?.();
      return { porta, prova };
    },
    // Opens the browser and waits. "<ticket>.<secret>", or null: gave up, took too long or started another.
    async abrir(alvo, origem) {
      const url = enderecoDaIda(alvo, origem);
      if (!url || !ida || ida.origem) return null;
      ida.origem = origem;
      const { volta } = ida;
      await abrirNoNavegador(url);
      return volta;
    },
  };
}
