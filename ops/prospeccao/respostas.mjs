// The service side of the replies round: finds the ready leads (alarm clock), writes the `respostas` round in the queue with the batch
// (pedirRespostas, which also gives the NOTIFY to the dashboard) and follows its end through the database. Who RUNS claude is the dashboard
// (executor.mjs). Ported from the old servidor.mjs `vigiarUmaVez`, with the 15 s silence.
//
// The state lives in `controle.despertador`; the jid is the pending key. No lead text leaves here: the batch carries ids and ts.
import { avisar, avisarDoAgente, textoDoAviso } from "./avisos.mjs";
import { nomeSeguro } from "./chegada.mjs";
import { ehClaudeCodeOpencode } from "../agente/modelo.mjs";
import { abandonou, comecou, lerDespertador, ligar, mudarDespertador, prontas, respondida, SILENCIO_MS, terminou } from "./despertador.mjs";
import { lerControle } from "./controle.mjs";
import { lerLead } from "./leads.mjs";
import { lerListas } from "./nichos.mjs";
import { VALIDADE_DO_TOKEN_MS, lerRodada, pedirRespostas } from "./rodadas.mjs";

const NA_FILA_MAX_MS = 10 * 60_000;

/** The lead the agent must not answer now: taken over, lost (includes "asked to stop"), waiting for the owner or out of the queue. */
const foraDoLote = (lead, agente) => !lead || lead.agente !== agente || lead.assumida === true || lead.etapa === "perdido" || lead.etapa === "fila" || Boolean(lead.aguardandoDono);

export function criarRespostas({
  banco, raiz, agora = Date.now, silencioMs = SILENCIO_MS, base = "", dizer = () => {},
  configDe, donoDe = () => null,
  telegram = (aviso) => avisarDoAgente({ raiz, ...aviso }),
}) {
  const emCurso = new Set(), timers = new Map();
  let parado = false;
  const link = (agente, lead) => `${base}/prospeccao?agente=${encodeURIComponent(agente)}&lead=${lead}`;

  async function desistiu(agente, jid, lote) {
    const alvo = lote.find((l) => l.jid === jid);
    if (!alvo) return;
    const lead = await lerLead(banco, alvo.lead);
    if (!lead) return;
    const { novo } = await avisar(banco, { agente, lead: lead.id, tipo: "desistiu", agora: new Date(agora()) });
    const dono = novo ? donoDe(agente) : null;
    if (dono) await telegram({ agente, dono, texto: textoDoAviso("desistiu", { nomeExibicao: nomeSeguro(lead, await lerListas(banco, agente)) }), link: link(agente, lead.id) });
  }

  /**
   * Looks at the round the alarm clock says is running. `pronta` -> ended ok; `falhou` -> ended with failure (two attempts:
   * `desistiu` notice); `interrompida` (or gone) -> abandoned, without counting an attempt. `na-fila`/`rodando`: not finished yet.
   * Returns `esperando` while the round is still open. The round is read BEFORE the control lock: inside it only the re-check.
   */
  async function acompanhar(agente) {
    const antes = lerDespertador((await lerControle(banco, agente)).despertador).rodando;
    if (!antes) return "livre";
    const rodada = antes.rodada ? await lerRodada(banco, antes.rodada) : null;
    if (rodada && ["na-fila", "rodando"].includes(rodada.estado)) return "esperando";
    const lote = rodada?.lote ?? [];
    let fim = null;
    await mudarDespertador(banco, agente, (d) => {
      if (!d.rodando || d.rodando.rodada !== antes.rodada) return;
      if (rodada?.estado === "pronta") fim = terminou(d, { ok: true });
      else if (rodada?.estado === "falhou") fim = terminou(d, { ok: false });
      else abandonou(d);
    });
    for (const jid of fim?.desistiu ?? []) await desistiu(agente, jid, lote);
    return "livre";
  }

  /** Agent notice (without lead), once while open: the owner sees it on the bell and, only the first time, on Telegram. */
  async function avisarAgente(agente, tipo) {
    const { novo } = await avisar(banco, { agente, tipo, agora: new Date(agora()) });
    const dono = novo ? donoDe(agente) : null;
    if (dono) await telegram({ agente, dono, texto: textoDoAviso(tipo), link: `${base}/prospeccao?agente=${encodeURIComponent(agente)}` });
  }

  /** Round that stalled: `rodando` past the token validity (closing failed) becomes `interrompida`; `na-fila` for more than 10 min (dashboard down) tells the owner. */
  async function desatolar(agente) {
    await banco.consultar(
      "update prospeccao_rodadas set estado = 'interrompida', fim = now(), token_hash = null where agente = $1 and tipo = 'respostas' and estado = 'rodando' and inicio <= now() - ($2::bigint * interval '1 millisecond')",
      [agente, VALIDADE_DO_TOKEN_MS]);
    const { rows: [velha] } = await banco.consultar(
      "select 1 from prospeccao_rodadas where agente = $1 and tipo = 'respostas' and estado = 'na-fila' and criada <= now() - ($2::bigint * interval '1 millisecond') limit 1", [agente, NA_FILA_MAX_MS]);
    if (velha) await avisarAgente(agente, "respostas-paradas");
  }

  /** Builds the batch OUTSIDE the control lock (the queries use other pool connections). `{ lote, descartar }`; each item carries the `ultima` seen. */
  async function montarLote(agente, d, agoraData) {
    const lote = [], descartar = [];
    for (const jid of prontas(d, agoraData, { silencioMs })) {
      const ultima = d.pendentes[jid].ultima;
      const { rows: [c] } = await banco.consultar("select id, lead from prospeccao_conversas where agente = $1 and jid = $2", [agente, jid]);
      const lead = c?.lead ? await lerLead(banco, Number(c.lead)) : null;
      if (foraDoLote(lead, agente)) { descartar.push({ jid, ultima }); continue; }
      const { rows: [m] } = await banco.consultar("select max(ts)::float8 as ts from prospeccao_mensagens where conversa = $1 and not de_mim", [c.id]);
      if (m?.ts == null) { descartar.push({ jid, ultima }); continue; }
      lote.push({ lead: lead.id, jid, ateMensagem: m.ts, ultima });
    }
    return { lote, descartar };
  }

  /**
   * One step of the clock (or of the wake-up) for an agent: follows the end of the previous round and, if there are ready leads, writes
   * the next one. Returns `{ rodada, leads }`, or `{ motivo }` when it does not write (`desligado`, `esperando`, `ninguem`).
   */
  async function rodada(agente) {
    if (parado || emCurso.has(agente)) return { motivo: "ocupado" };
    emCurso.add(agente);
    try {
      const cfg = configDe(agente);
      if (!cfg) return { motivo: "desligado" };
      await desatolar(agente);
      if ((await acompanhar(agente)) === "esperando") return { motivo: "esperando" };
      // Open round the alarm clock does not know (writing the control failed after the request): wait for it to close.
      const { rows: [aberta] } = await banco.consultar("select 1 from prospeccao_rodadas where agente = $1 and tipo = 'respostas' and estado in ('na-fila', 'rodando') limit 1", [agente]);
      if (aberta) return { motivo: "esperando" };
      // Model that does not run through OpenCode: replies off and ONE notice per agent (never picks Claude on its own).
      const semProvedor = Boolean(cfg.modelo) && !ehClaudeCodeOpencode(cfg.modelo);
      if (semProvedor) await avisarAgente(agente, "respostas-sem-modelo");
      const ligado = cfg.respostasLigadas === true && Boolean(cfg.modelo) && !semProvedor;
      const agoraData = new Date(agora());
      // Without lock: reads the state, turns on/off and builds the batch.
      const atual = lerDespertador((await lerControle(banco, agente)).despertador);
      ligar(atual, ligado, cfg.modelo ?? null);
      const { lote, descartar } = await montarLote(agente, atual, agoraData);
      let saida = { motivo: "ninguem" };
      // With the lock: only the re-check (who wrote again midway stays for the next step), the insert + NOTIFY in the SAME transaction and `comecou`.
      try {
        await mudarDespertador(banco, agente, async (d, tx) => {
          ligar(d, ligado, cfg.modelo ?? null);
          for (const x of descartar) respondida(d, x.jid, x.ultima);
          const vale = lote.filter((x) => d.pendentes[x.jid]?.ultima === x.ultima);
          if (!ligado || d.rodando || !vale.length) return;
          const itens = vale.map(({ lead, jid, ateMensagem }) => ({ lead, jid, ateMensagem }));
          const { rodada: id } = await pedirRespostas(tx, { agente, lote: itens });
          comecou(d, itens.map((l) => l.jid), agoraData, id);
          saida = { rodada: id, leads: itens.map((l) => l.lead) };
        });
      } catch (e) {
        if (e?.status !== 409) throw e;
        return { motivo: "esperando" };
      }
      return saida;
    } finally { emCurso.delete(agente); }
  }

  /**
   * A message arrived (or their refusal to write again): runs a step when the silence ends. Another message before that
   * postpones the step, so a burst wakes only one round.
   */
  function acordar(agente) {
    if (parado) return;
    clearTimeout(timers.get(agente));
    const t = setTimeout(() => { timers.delete(agente); rodada(agente).catch(() => dizer("falha: respostas")); }, silencioMs + 100);
    t.unref?.();
    timers.set(agente, t);
  }

  function parar() {
    parado = true;
    for (const t of timers.values()) clearTimeout(t);
    timers.clear();
  }

  return { rodada, acompanhar, acordar, parar };
}
