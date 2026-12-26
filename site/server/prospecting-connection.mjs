// The Prospecting agent's connection with the phone (QR, state, disconnect). The caller (prospecting.mjs) already checked it is the owner and
// that the agent is a prospecting one. The service (ops/prospecting/service.mjs) only runs with someone connected: connecting starts the service and
// waits for it to answer. The QR only comes out through `qr()`: the state never carries it. Nothing here reads conversation.
import { erro } from "../../ops/common/util.mjs";
import { servicoVivo } from "../../ops/prospecting/keep-alive.mjs";
import { SERVICO, apagarSessao, chamarServico, gravarSituacao, lerServico, lerSituacoes, pastaDoServico } from "../../ops/prospecting/service-common.mjs";
import { subir as subirServico } from "../../ops/operations/service.mjs";

const CONECTAR_POR_MINUTO = 4;

export function criarConexaoProspeccao({ raiz, pasta = pastaDoServico(raiz), subir = () => subirServico(SERVICO, { raiz }), chamar = chamarServico, vivo = servicoVivo, paraSvg = null, agora = Date.now, dormir = (ms) => new Promise((ok) => setTimeout(ok, ms)), esperaMs = 20_000 }) {
  const tentativas = new Map();
  const noAr = () => vivo(pasta) && Boolean(lerServico(pasta));

  // Starts the service and waits for it to answer. 503 with a fixed sentence if it does not start.
  async function servico() {
    if (noAr()) return;
    if (!subir()) throw erro(503, "Não consegui ligar o serviço da prospecção. Confira os serviços do brain e tente de novo.");
    for (let t = 0; t < esperaMs; t += 500) {
      await dormir(500);
      if (lerServico(pasta)) { try { await chamar(pasta, "/estado", { agente: "" }, { prazoMs: 2000 }); return; } catch (e) { if (e.status === 403 || e.status === 400) return; } }
    }
    throw erro(503, "O serviço da prospecção não respondeu. Tente de novo em um minuto.");
  }

  async function doServico(agente) {
    if (!noAr()) return null;
    try { return await chamar(pasta, "/estado", { agente }, { prazoMs: 3000 }); } catch { return null; }
  }

  return {
    /** `{ estado, final }`; stopped service = `parada`. The `final` (4 digits) falls to the stored situation when the service does not answer. */
    async estado(agente) {
      const s = await doServico(agente);
      if (s) return { estado: s.estado, final: s.final ?? null };
      return { estado: "parada", final: lerSituacoes(pasta)[agente]?.final ?? null };
    },
    /** The pairing QR as SVG, or null. */
    async qr(agente) {
      const s = await doServico(agente);
      return s?.qr && paraSvg ? paraSvg(s.qr) : null;
    },
    async conectar(agente) {
      const recentes = (tentativas.get(agente) ?? []).filter((t) => agora() - t < 60_000);
      if (recentes.length >= CONECTAR_POR_MINUTO) throw erro(429, "Muitas tentativas. Espere um minuto.");
      tentativas.set(agente, [...recentes, agora()]);
      await servico();
      const r = await chamar(pasta, "/conectar", { agente }, { prazoMs: 30_000 });
      return { estado: r.estado, final: r.final ?? null };
    },
    async desconectar(agente) {
      let celular = true;
      if (noAr()) { try { await chamar(pasta, "/desconectar", { agente }, { prazoMs: 30_000 }); } catch { celular = false; } }
      // Without the service (or if it failed), the session leaves from here anyway; the device may stay on the phone list until the person removes it.
      apagarSessao(raiz, agente);
      gravarSituacao(pasta, agente, null);
      return { celular };
    },
  };
}
