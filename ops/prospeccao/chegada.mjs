// What happens when a lead message arrives: `conferir` runs over the last 30 of the conversation, "asked to stop"
// cancels what is queued without telling anyone, the owner who wrote from the phone takes over the conversation, the notice goes to the bell and
// to Telegram (once) and whoever answered step 1 gets step 2 queued at once. Ported from the old lib/chegada.mjs
// and from the check part of the old servidor.mjs. Their text only goes through `conferir`; nothing of it leaves here.
import { lerAgentes } from "../agente/agentes.mjs";
import { donoDe as donoDaInstalacao, lerPessoas } from "../pessoas/pessoa.mjs";
import { avisar, avisarDoAgente, textoDoAviso } from "./avisos.mjs";
import { chegouNoBanco, respondidaNoBanco } from "./despertador.mjs";
import { conferir } from "./etapas.mjs";
import { cancelarDoLead, enfileirar } from "./envios.mjs";
import { lerLead, mensagensDoLead, mudarLead, paraLeitura } from "./leads.mjs";
import { nomeDeExibicao, validarNomeExibicao } from "./modelos.mjs";
import { lerListas, lerNicho } from "./nichos.mjs";

const NADA = Object.freeze({ pediuParaParar: false, assumida: false, passo2: false });
const ULTIMAS = 30;

/**
 * D7: who tells the owner the lead replied. In phase 2a the agent does not answer on its own yet: always notifies.
 * In 2b only notifies when the agent is not going to answer: replies off, conversation taken over or waiting for the owner.
 */
export function regraDoAviso({ lead, respostasLigadas = true, fase = "2a" }) {
  if (fase !== "2b") return true;
  return respostasLigadas !== true || lead.assumida === true || Boolean(lead.aguardandoDono);
}

// The name that goes in the notice: the display one or the cleaned Maps one, always within the `validarNomeExibicao` alphabet.
export const nomeSeguro = (lead, listas) => {
  for (const candidato of [lead.nomeExibicao, lead.nome && nomeDeExibicao(lead.nome, { regiao: listas?.regiao ?? [] })]) {
    try { if (candidato) return validarNomeExibicao(candidato); } catch { /* try the next */ }
  }
  return null;
};

export const caminhoDoPrint = (print) => (typeof print === "string" ? print : print?.caminho ?? null);

export function criarChegada({
  banco, raiz, agora = Date.now, fase = "2a", base = "", acordar = () => {}, acordarRespostas = () => {}, ocupados = new Set(), reconferir = new Set(),
  telegram = (aviso) => avisarDoAgente({ raiz, ...aviso }),
  donoDe = () => donoDaInstalacao(lerPessoas(raiz)),
  configDe = (agente) => lerAgentes(raiz)[agente]?.prospeccao ?? {},
}) {
  /** Checks the lead conversation and cancels what is needed. `{ lead, r }` or null (nothing to do). */
  async function conferirLead({ agente, lead: id }) {
    if (id === null || id === undefined) return null;
    const antes = await lerLead(banco, id);
    if (!antes || antes.agente !== agente || antes.etapa === "fila") return null;
    const mensagens = (await mensagensDoLead(banco, id, { ultimas: ULTIMAS })).map(paraLeitura);
    let r;
    const lead = await mudarLead(banco, id, (l) => { r = conferir(l, mensagens, new Date(agora())); });
    if (r.pediuParaParar) await cancelarDoLead(banco, id, "pediu para parar");
    else if (r.assumida) await cancelarDoLead(banco, id, "o dono assumiu");
    return { lead, r };
  }

  async function avisarODono(agente, lead) {
    const { novo } = await avisar(banco, { agente, lead: lead.id, tipo: "respondeu", agora: new Date(agora()) });
    if (!novo) return;
    const dono = donoDe(agente);
    if (!dono) return;
    const nomeExibicao = nomeSeguro(lead, await lerListas(banco, agente));
    await telegram({ agente, dono, tipo: "respondeu", texto: textoDoAviso("respondeu", { nomeExibicao }), link: `${base}/prospeccao?agente=${encodeURIComponent(agente)}&lead=${lead.id}` });
  }

  // Whoever answered step 1 receives step 2 (the presentation with the preview) at once, without waiting for the reminder.
  async function passo2(agente, lead) {
    if (lead.etapa !== "abordada" || lead.assumida || lead.aguardandoDono) return false;
    const { rows } = await banco.consultar(
      "select 1 from prospeccao_envios where lead = $1 and tipo = 'segunda' and estado in ('na-fila', 'enviando', 'ensaio', 'enviado') limit 1", [lead.id]);
    if (rows[0]) return false;
    const imagem = caminhoDoPrint(lead.print);
    // Without a screenshot and without the niche link the presentation has nothing to show: stays for the replies round.
    if (!imagem && !(lead.nicho && (await lerNicho(banco, agente, lead.nicho))?.link)) return false;
    try {
      await enfileirar(banco, { agente, canal: lead.canal, lead: lead.id, tipo: "segunda", modelo: "apresentacao", nicho: lead.nicho, imagem });
    } catch (e) {
      if (e.status === 409) return false;
      throw e;
    }
    acordar(agente);
    return true;
  }

  return {
    /** Mensagem dela. Devolve `{ pediuParaParar, assumida, passo2 }`. */
    async aoChegar({ agente, lead, conversa = null }) {
      // The echo of our send still without the server mark would become "the owner wrote": the dispatch calls again when done.
      if (ocupados.has(Number(lead))) { reconferir.add(Number(lead)); return { ...NADA }; }
      const feito = await conferirLead({ agente, lead });
      if (!feito) return { ...NADA };
      const { lead: atual, r } = feito;
      if (r.pediuParaParar) return { pediuParaParar: true, assumida: false, passo2: false };
      if (regraDoAviso({ lead: atual, respostasLigadas: configDe(agente).respostasLigadas, fase })) await avisarODono(agente, atual);
      if (r.assumida) return { pediuParaParar: false, assumida: true, passo2: false };
      const foiPasso2 = await passo2(agente, atual);
      // Phase 2b: the message goes into the alarm clock and wakes the replies round, unless the agent is not going to answer
      // (replies off, waiting for the owner) or the message itself already got step 2 (the presentation is the reply).
      if (fase === "2b" && !foiPasso2 && configDe(agente).respostasLigadas === true && !atual.aguardandoDono && atual.etapa !== "perdido") {
        if (await chegouNoBanco(banco, { agente, conversa, lead: atual.id, agora: agora() })) acordarRespostas(agente);
      }
      return { pediuParaParar: false, assumida: false, passo2: foiPasso2 };
    },
    /** The owner's message, written from the phone. The echo of a server send (lead in `ocupados`) does not count. */
    async aoMeu({ agente, lead, ts }) {
      if (ocupados.has(Number(lead))) return { ...NADA };
      const feito = await conferirLead({ agente, lead });
      // The owner replied from the phone: the lead leaves the alarm queue (if they did not write afterwards).
      if (feito && fase === "2b" && lead !== null && lead !== undefined) await respondidaNoBanco(banco, { agente, lead: Number(lead), ts: Number.isFinite(ts) ? ts : Infinity });
      return feito ? { pediuParaParar: false, assumida: feito.r.assumida, passo2: false } : { ...NADA };
    },
    /** Leads the dispatch is sending now: the send echo cannot become "the owner wrote". */
    ocupados,
    /** Leads that wrote during sending: the dispatch calls their `aoChegar` again at the end. */
    reconferir,
  };
}
