// The send queue dispatch: one tick per agent, one send at a time. Reply and `segunda` go ahead of everything and do not
// wait for the interval, but wait like a person (`quandoResponder`: 20-45 s from their message, "typing…" at the end, only in the
// reply hours): the send gets an `ate` and the dispatch goes on with the others until then; opening, reminder and follow-up (the "cold" ones) respect locks, hours, cap and interval. It is the only one
// that calls `sendMessage` (through the session). Really goes out only with `ENVIO_LIBERADO` and the agent switch on and the type's
// rehearsal off; otherwise the send becomes a rehearsal pending item (the bell).
// Ported from the send loop of the old servidor.mjs (send, number lookup, ack), over the engine session.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { lerAgentes } from "../agente/agentes.mjs";
import { lerCliente } from "../comum/cliente.mjs";
import { donoDe as donoDaInstalacao, lerPessoas } from "../pessoas/pessoa.mjs";
import { avisar, avisarDoAgente } from "./avisos.mjs";
import { barrarTexto } from "./barreira.mjs";
import { nomeSeguro } from "./chegada.mjs";
import { pastaDaProspeccao } from "./config.mjs";
import { lerControle, mudarControle } from "./controle.mjs";
import { chegouNoBanco, respondidaNoBanco } from "./despertador.mjs";
import { ENVIO_LIBERADO, destino, liberar, quandoResponder } from "./envio.mjs";
import { registrarEvento } from "./eventos.mjs";
import { cancelarDoLead, marcarEnvio, proximoNaFila } from "./envios.mjs";
import { esperarDono, falha, registrar } from "./etapas.mjs";
import { lerLead, mudarLead } from "./leads.mjs";
import { render } from "./modelos.mjs";
import { lerListas, lerNicho, nichosParados } from "./nichos.mjs";
import { criarPendencia } from "./pendencias.mjs";
import { dataLocal } from "./regras.mjs";
import { lerTexto } from "./textos.mjs";
import { soEmPrints } from "./whatsapp/caminho.mjs";
import { anotarEnvio, ultimaNossa } from "./whatsapp/guarda.mjs";

const FRIOS = ["abertura", "lembrete", "follow-up"];
const RESPOSTAS = ["resposta", "segunda"];
const ESPERA_DE_RECUSA_MS = 3_600_000;
const ESPERA_SEM_CONEXAO_MS = 60_000;
const PARAR_ATE_MS = 25_000;
const RASTRO_DE_ACKS = 2_000;
const PADROES = new URL("./modelos-padrao/", import.meta.url);

// `falha(code, sentence)` of the locks and render (code lowercase and hyphen), not a database error (code "23505").
const ehFalha = (e) => e instanceof Error && typeof e.code === "string" && /^[a-z][a-z-]*$/.test(e.code);

function modeloPadrao(chave) {
  if (!/^[a-z][a-z-]*$/.test(chave)) throw falha("modelo", "modelo desconhecido");
  try { return readFileSync(new URL(`${chave}.md`, PADROES), "utf8"); } catch { throw falha("modelo", `o modelo ${chave} não existe`); }
}

/**
 * @param {object} deps
 *   sessaoDe(agente) -> session (estado, enviar, existe, assentar) or null; guardaDe(agente) -> guard (esquecerLeads);
 *   ocupados: Set shared with arrival (the echo of our send is not "the owner wrote"); agora: () => ms;
 *   configDe(agente) -> `prospeccao` block; pastaDePrints(agente) -> the agent's prints/.
 *   agendar(fn, ms) -> cancel: wakes the agent at the time of a scheduled reply (the 15 s tick also catches it);
 *   dormir(ms): the "typing…" before the reply (the session needs `digitando(jid, ligado)`).
 * @returns {{ tique(agente): Promise<string>, acordar(agente): Promise<void>, recuperar(): Promise<number>, parar(): Promise<void>, aoAck({ id, status }): void }}
 */
export function criarDespacho({
  banco, raiz, sessaoDe, guardaDe = () => null, ocupados = new Set(), reconferir = new Set(), conferirDe = async () => {}, agora = Date.now, sortear = Math.random,
  liberado = ENVIO_LIBERADO, esperaAckMs = 20_000, despertar = () => {}, base = "",
  telegram = (aviso) => avisarDoAgente({ raiz, ...aviso }), donoDe = () => donoDaInstalacao(lerPessoas(raiz)),
  configDe = (agente) => lerAgentes(raiz)[agente]?.prospeccao,
  pastaDePrints = (agente) => join(pastaDaProspeccao(lerCliente(raiz), homedir(), agente), "prints"),
  agendar = (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return () => clearTimeout(t); },
  dormir = (ms) => new Promise((ok) => { setTimeout(ok, ms).unref?.(); }),
}) {
  const emCurso = new Map(), repetir = new Set(), pendentes = new Set(), proximoFrio = new Map();
  const acks = new Map(), esperandoAck = new Map(), despertadores = new Set();
  let parando = false;
  const agoraData = () => new Date(agora());

  // ---------- ack ----------
  function aoAck({ id, status }) {
    if (typeof id !== "string" || !Number.isFinite(status)) return;
    acks.set(id, Math.max(acks.get(id) ?? 0, status));
    if (acks.size > RASTRO_DE_ACKS) acks.delete(acks.keys().next().value);
    if (status >= 2) esperandoAck.get(id)?.();
  }
  const confirmou = (id) => (acks.get(id) ?? 0) >= 2 ? Promise.resolve(true) : new Promise((ok) => {
    const t = setTimeout(() => { esperandoAck.delete(id); ok(false); }, esperaAckMs);
    t.unref?.();
    esperandoAck.set(id, () => { clearTimeout(t); esperandoAck.delete(id); ok(true); });
  });

  // ---------- leituras ----------
  async function conversaDoLead(agente, lead) {
    const { rows: [c] } = await banco.consultar("select id, jid from prospeccao_conversas where agente = $1 and lead = $2 order by id limit 1", [agente, lead]);
    if (!c) return null;
    const { rows: [m] } = await banco.consultar(
      `select (select max(ts)::float8 from prospeccao_mensagens where conversa = $1 and not de_mim) as ultima_dela,
              (select not de_mim from prospeccao_mensagens where conversa = $1 order by ts desc, id desc limit 1) as pendente`, [c.id]);
    const { rows: recusas } = await banco.consultar(
      "select estado, motivo from prospeccao_envios where lead = $1 and tipo = 'resposta' and estado <> 'na-fila' order by id desc limit 3", [lead]);
    let seguidas = 0;
    for (const r of recusas) { if (r.estado === "recusado" && r.motivo?.startsWith("ela-escreveu")) seguidas += 1; else break; }
    return {
      id: Number(c.id), jid: c.jid,
      info: { pendente: m.pendente === true, ultimaDelaTs: m.ultima_dela, ultimaNossa: await ultimaNossa(banco, c.id), recusasSeguidas: seguidas },
    };
  }

  async function enviosDoCanal(agente, canal) {
    const { rows } = await banco.consultar(
      `select data::text as data, tipo, enviado_em as em from prospeccao_envios
       where agente = $1 and canal = $2 and estado in ('enviado', 'enviando') and data is not null order by data, id`, [agente, canal]);
    return rows.map((r) => ({ data: r.data, tipo: r.tipo, em: r.em }));
  }

  async function ultimoFrioEm(agente, canal) {
    const { rows: [r] } = await banco.consultar(
      "select greatest(max(abordada_em), max(lembrete_em), max(follow_up_em)) as em from prospeccao_leads where agente = $1 and canal = $2", [agente, canal]);
    return r.em;
  }

  async function texto(agente, envio, { lead, nicho, listas, controle }) {
    if (envio.texto) return { texto: envio.texto, variacao: envio.variacao ?? null };
    const chave = envio.modelo ?? envio.tipo;
    const modelo = (await lerTexto(banco, agente, chave))?.texto ?? modeloPadrao(chave);
    return render({ chave, modelo, lead, nicho, listas, rodizio: controle.rodizio, agora: agoraData() });
  }

  const guardarRodizio = (agente, envio, variacao) => (envio.modelo && variacao !== null && variacao !== undefined
    ? mudarControle(banco, agente, (c) => ({ ...c, rodizio: { ...c.rodizio, [envio.modelo]: variacao } })) : null);

  // ---------- desfechos ----------
  async function recusar(agente, envio, lead, motivo) {
    await banco.consultar("update prospeccao_envios set estado = 'recusado', motivo = $2 where id = $1 and estado in ('na-fila', 'enviando')", [envio.id, motivo.slice(0, 300)]);
    // The chat's Work view shows the refusal; "they wrote again" is not a failure (the next round answers) and stays out.
    if (!motivo.startsWith("ela-escreveu")) {
      await registrarEvento(banco, { agente, lead: lead?.id ?? null, tipo: "recusado", dados: { tipo: envio.tipo, motivo: motivo.slice(0, 160) } }).catch(() => {});
    }
    if (FRIOS.includes(envio.tipo) && lead && lead.etapa !== "perdido" && !lead.assumida) {
      await avisar(banco, { agente, lead: lead.id, tipo: "nao-enviado", agora: agoraData() });
    }
    // "They wrote again": the reply no longer counts; the lead goes back to the alarm clock and the next round reads everything again.
    if (envio.tipo === "resposta" && lead && motivo.startsWith("ela-escreveu")) {
      if (await chegouNoBanco(banco, { agente, lead: lead.id, agora: agora() })) despertar(agente);
    }
    return "recusado";
  }

  // Reply or second text with PIX or payment data (the tool bars it earlier; here catches what was put by hand or approved in rehearsal):
  // nothing goes out, the lead goes to "Waiting for you" and the owner is told (bell and Telegram, with the clean name only).
  async function barrado(agente, envio, lead) {
    const resultado = await recusar(agente, envio, lead, "pix");
    if (lead.etapa === "perdido" || lead.assumida) return resultado;
    if (!lead.aguardandoDono) await mudarLead(banco, lead.id, (l) => { esperarDono(l, "interesse", agora(), "pagamento"); });
    await cancelarDoLead(banco, lead.id, "passou ao dono");
    await respondidaNoBanco(banco, { agente, lead: lead.id, ts: envio.ateMensagem ?? Infinity });
    const { novo } = await avisar(banco, { agente, lead: lead.id, tipo: "esperando", agora: agoraData() });
    const dono = novo ? await Promise.resolve(donoDe(agente)).catch(() => null) : null;
    if (dono) {
      const nome = nomeSeguro(lead, await lerListas(banco, agente)) ?? "O lead";
      await Promise.resolve(telegram({ agente, dono, texto: `${nome} quer falar de pagamento. Está esperando você.`, link: `${base}/prospeccao?agente=${encodeURIComponent(agente)}&lead=${lead.id}` })).catch(() => {});
    }
    return resultado;
  }

  async function esperar(envio, ate) {
    await marcarEnvio(banco, envio.id, { ate });
    return "espera";
  }

  // Scheduled reply: wakes the agent at its time (without this it would go on the next tick, up to 15 s later).
  function acordarEm(agente, ate) {
    if (parando) return;
    const cancelar = agendar(() => { despertadores.delete(cancelar); acordar(agente); }, Math.max(0, ate.getTime() - agora()));
    despertadores.add(cancelar);
  }

  async function ensaiar(agente, envio, { lead, listas, texto: t, variacao }) {
    const feito = await banco.transacao(async (q) => {
      const tx = { consultar: q };
      const { rowCount } = await tx.consultar("update prospeccao_envios set estado = 'ensaio', texto = $2, variacao = $3 where id = $1 and estado = 'na-fila'", [envio.id, t, variacao ?? null]);
      if (!rowCount) return false;
      const pendencia = await criarPendencia(tx, {
        agente, tipo: "envio", rodada: envio.rodada,
        dados: { envio: envio.id, tipo: envio.tipo, texto: t, imagem: envio.imagem, lead: lead.id, nomeExibicao: nomeSeguro(lead, listas) },
      });
      await tx.consultar("update prospeccao_envios set pendencia = $2 where id = $1", [envio.id, pendencia]);
      return true;
    });
    if (feito) await guardarRodizio(agente, envio, variacao);
    return feito ? "ensaio" : "vazio";
  }

  async function enviar(agente, envio, ctx) {
    const { lead, sessao, conversa, nicho, texto: t, variacao, esperarMin, digitarMs = 0 } = ctx;
    const hoje = dataLocal(agoraData());
    let bytes;
    if (envio.imagem) {
      try { const pasta = pastaDePrints(agente);
        // `lead.print` keeps only the name inside prints/ (e.g. 7.png); the full path still works.
        bytes = readFileSync(soEmPrints(isAbsolute(envio.imagem) ? envio.imagem : join(pasta, envio.imagem), { pasta })); } catch { return recusar(agente, envio, lead, "imagem fora da pasta de prints ou ilegível"); }
    }
    // Takes the send: from there on only this tick touches it (lead cancellation only reaches `na-fila`).
    const { rowCount } = await banco.consultar(
      "update prospeccao_envios set estado = 'enviando', texto = $2, variacao = $3, data = $4, enviado_em = $5 where id = $1 and estado = 'na-fila'",
      [envio.id, t, variacao ?? null, hoje, agoraData()]);
    if (!rowCount) return "vazio";
    ocupados.add(lead.id);
    try {
      let jid = conversa?.jid;
      if (!jid) {
        if (!lead.telefone) return await recusar(agente, envio, lead, "lead sem telefone");
        try { jid = await sessao.existe(lead.telefone); } catch (e) {
          if (e?.status === 503) { await marcarEnvio(banco, envio.id, { estado: "na-fila", ate: new Date(agora() + ESPERA_SEM_CONEXAO_MS) }); return "espera"; }
          return await recusar(agente, envio, lead, "não consegui consultar o número");
        }
        if (!jid) return await recusar(agente, envio, lead, "sem WhatsApp");
      }
      // The last check before sending: they may have asked to stop while the number was being looked up.
      const atual = await lerLead(banco, lead.id);
      if (!atual || atual.etapa === "perdido" || atual.assumida) return await recusar(agente, envio, atual ?? lead, atual?.assumida ? "o dono assumiu" : "pediu para parar");
      // The control may also have changed since the tick: sending off goes back to rehearsal; pause holds what is cold.
      const controleAgora = await lerControle(banco, agente);
      const cfg = configDe(agente);
      const devolver = (ate) => marcarEnvio(banco, envio.id, { estado: "na-fila", ate }).then(() => "espera");
      if (!cfg || destino({ liberado, controle: controleAgora, ensaio: cfg.ensaio, envio: { tipo: envio.tipo, aprovado: envio.aprovado }, lead: atual, agora: agoraData() }) === "ensaio") return await devolver(null);
      if (controleAgora.pausado && FRIOS.includes(envio.tipo)) return await devolver(new Date(agora() + ESPERA_SEM_CONEXAO_MS));
      // The owner may have paused the niche since the tick: the cold one goes back to the queue, stopped until the niche returns.
      if (FRIOS.includes(envio.tipo) && atual.nicho && (await nichosParados(banco, agente)).has(atual.nicho)) return await devolver(null);
      guardaDe(agente)?.esquecerLeads?.();
      // "typing…" in the last seconds of the wait; failing here does not hold the reply.
      const digitando = digitarMs > 0 && typeof sessao.digitando === "function";
      if (digitando) {
        await Promise.resolve(sessao.digitando(jid, true)).catch(() => {});
        await dormir(digitarMs);
      }
      let saiu;
      try {
        saiu = await sessao.enviar({ conversa: jid, texto: t, imagem: bytes });
      } catch (e) {
        if (digitando) await Promise.resolve(sessao.digitando(jid, false)).catch(() => {});
        if (e?.status === 503) { await marcarEnvio(banco, envio.id, { estado: "na-fila", ate: new Date(agora() + ESPERA_SEM_CONEXAO_MS) }); return "espera"; }
        return await recusar(agente, envio, lead, "o envio falhou");
      }
      // From here on the message went out: nothing below undoes or resends. What fails is left for `recuperar`.
      let motivo = null;
      try {
        await sessao.assentar();
        if (saiu?.id) {
          const { rows: [c] } = await banco.consultar("select id from prospeccao_conversas where agente = $1 and jid = $2", [agente, saiu.jid ?? jid]);
          const id = c?.id ?? conversa?.id;
          if (id) await anotarEnvio(banco, { conversa: id, msgId: saiu.id, papel: envio.tipo, rodada: envio.rodada });
        }
      } catch { motivo = "sem o rastro do envio na conversa"; }
      let registro = null;
      try { await mudarLead(banco, lead.id, (l) => { registro = registrar(l, envio.tipo, t, agoraData(), { temLink: Boolean(nicho?.link) }); }); } catch (e) { motivo = `registro: ${e.code ?? "falhou"}`; }
      await marcarEnvio(banco, envio.id, { estado: "enviado", data: registro?.data ?? hoje, enviadoEm: agoraData(), msgId: saiu?.id ?? null, confirmado: false, motivo });
      await guardarRodizio(agente, envio, variacao);
      if (FRIOS.includes(envio.tipo)) proximoFrio.set(agente, agora() + esperarMin * 60_000);
      if (saiu?.id) {
        const p = confirmou(saiu.id).then((ok) => (ok ? marcarEnvio(banco, envio.id, { confirmado: true }) : null)).catch(() => {}).finally(() => pendentes.delete(p));
        pendentes.add(p);
      }
      return "enviado";
    } finally {
      ocupados.delete(lead.id);
      // Whoever wrote during sending is checked now, with the send trail already stored.
      if (reconferir.delete(lead.id)) await Promise.resolve(conferirDe({ agente, lead: lead.id })).catch(() => {});
    }
  }

  // ---------- one tick ----------
  async function uma(agente) {
    const sessao = await sessaoDe(agente);
    if (!sessao || sessao.estado().estado !== "ligada") return { resultado: "sem-sessao" };
    const controle = await lerControle(banco, agente);
    const envio = await proximoNaFila(banco, agente, { soRespostas: controle.pausado, agora: agoraData() });
    if (!envio) return { resultado: "vazio" };
    const rapido = RESPOSTAS.includes(envio.tipo);
    const lead = envio.lead === null ? null : await lerLead(banco, envio.lead);
    if (!lead || lead.agente !== agente) return { resultado: await recusar(agente, envio, null, "o lead não existe mais"), rapido };
    const cfg = configDe(agente);
    // An agent removed from the registry with something still queued: nothing to do, and the tick does not fall.
    if (!cfg) return { resultado: "vazio" };
    const [nicho, listas, conversa] = await Promise.all([lead.nicho ? lerNicho(banco, agente, lead.nicho) : null, lerListas(banco, agente), conversaDoLead(agente, lead.id)]);
    let t, decisao;
    try {
      t = await texto(agente, envio, { lead, nicho, listas, controle });
      if (rapido && barrarTexto(t.texto)) return { resultado: await barrado(agente, envio, lead), rapido };
      const espera = FRIOS.includes(envio.tipo) ? proximoFrio.get(agente) : undefined;
      if (espera > agora()) return { resultado: await esperar(envio, new Date(espera)) };
      decisao = liberar({
        envio: { tipo: envio.tipo, texto: t.texto, rodada: envio.rodada, ateMensagem: envio.ateMensagem, aprovado: envio.aprovado }, lead, conversa: conversa?.info ?? {},
        envios: await enviosDoCanal(agente, envio.canal), ritmo: cfg.ritmo, canal: envio.canal, agora: agoraData(), ultimoFrioEm: await ultimoFrioEm(agente, envio.canal),
        temLink: Boolean(nicho?.link), dias: cfg.dias, sortear,
      });
    } catch (e) {
      if (!ehFalha(e)) throw e;
      // Whoever already received something of ours or wrote and was left unanswered does not lose the reminder or follow-up: wait.
      if ((e.code === "ja-enviada" || e.code === "pendente") && (envio.tipo === "lembrete" || envio.tipo === "follow-up")) {
        return { resultado: await esperar(envio, new Date(agora() + ESPERA_DE_RECUSA_MS)) };
      }
      return { resultado: await recusar(agente, envio, lead, `${e.code}: ${e.message}`), rapido };
    }
    if (decisao.espera) {
      // Outside hours or day cap: the queue stopped. One event per reason and return time, not one per send.
      if (decisao.espera === "horario" || decisao.espera === "teto") {
        await registrarEvento(banco, { agente, tipo: "parado", dados: { motivo: decisao.espera, ate: decisao.ate.toISOString() }, unico: ["motivo", "ate"] }).catch(() => {});
      }
      return { resultado: await esperar(envio, decisao.ate), rapido };
    }
    const ctx = { lead, sessao, conversa, nicho, listas, texto: t.texto, variacao: t.variacao, esperarMin: decisao.esperarMin };
    const para = destino({ liberado, controle, ensaio: cfg.ensaio, envio: { tipo: envio.tipo, aprovado: envio.aprovado }, lead, agora: agoraData() });
    // A reply that really goes out waits like a person; one going to rehearsal does not (the owner approves later, and by then it has passed).
    if (para === "enviar" && rapido) {
      const quando = quandoResponder({ base: envio.ateMensagem ?? conversa?.info?.ultimaDelaTs, agora: agoraData(), ritmo: cfg.ritmo, canal: envio.canal,
        texto: t.texto, jaAgendada: envio.ate != null, sortear });
      if (quando.ate) {
        await esperar(envio, quando.ate);
        acordarEm(agente, quando.ate);
        // `rapido`: the wake loop goes on with the rest of the queue; this one stays out until `ate`.
        return { resultado: "agendado", rapido: true };
      }
      ctx.digitarMs = quando.digitarMs;
    }
    const resultado = para === "ensaio" ? await ensaiar(agente, envio, ctx) : await enviar(agente, envio, ctx);
    return { resultado, rapido: rapido && resultado !== "espera" && resultado !== "vazio" };
  }

  // ---------- per-agent lock ----------
  async function tique(agente) {
    if (parando) return "parado";
    if (emCurso.has(agente)) return "ocupado";
    const p = uma(agente);
    emCurso.set(agente, p.catch(() => {}));
    try { return (await p).resultado; } finally {
      emCurso.delete(agente);
      if (repetir.has(agente)) acordar(agente);
    }
  }

  /** Runs now, without waiting for the clock. If the agent is busy, runs again when done; reply after reply goes straight on. */
  function acordar(agente) {
    if (parando) return Promise.resolve();
    repetir.add(agente);
    if (emCurso.has(agente)) return emCurso.get(agente);
    const p = (async () => {
      try {
        while (!parando && repetir.delete(agente)) {
          let r;
          do { r = await uma(agente); } while (r.rapido && !parando);
        }
      } catch { /* the next tick tries again */ } finally { emCurso.delete(agente); }
    })();
    emCurso.set(agente, p);
    return p;
  }

  /** On start: what was left `enviando` went out or not, and it cannot be known. Becomes `enviado` without confirmation; never resends. */
  async function recuperar() {
    const { rows } = await banco.consultar(
      `update prospeccao_envios set estado = 'enviado', confirmado = false where estado = 'enviando'
       returning id, agente, lead, tipo, texto, nicho, enviado_em`);
    for (const r of rows) {
      if (r.lead === null || !r.texto) continue;
      try {
        const nicho = r.nicho ? await lerNicho(banco, r.agente, r.nicho) : null;
        await mudarLead(banco, Number(r.lead), (l) => { registrar(l, r.tipo, r.texto, new Date(r.enviado_em ?? agora()), { temLink: Boolean(nicho?.link) }); });
      } catch { /* the stage changed midway: the send stays as sent, without record on the lead */ }
    }
    return rows.length;
  }

  /** Takes no new send and waits for the one in progress (up to 25 s). */
  async function parar() {
    parando = true;
    for (const cancelar of despertadores) cancelar();
    despertadores.clear();
    let t;
    const limite = new Promise((ok) => { t = setTimeout(ok, PARAR_ATE_MS); t.unref?.(); });
    // Repeats: the ack of a send finishing now only goes into `pendentes` after `parar`.
    const vazio = async () => { while (emCurso.size || pendentes.size) await Promise.allSettled([...emCurso.values(), ...pendentes]); };
    await Promise.race([vazio(), limite]);
    clearTimeout(t);
  }

  return { tique, acordar, recuperar, parar, aoAck };
}
