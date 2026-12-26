// Fixed values of event routines, in one place.
import { VALIDADE_ESCOLHA_MS } from "../approval/approval-choice.mjs";
import { fuso } from "../common/timezone.mjs";
export { GUARDA_MS as VALIDADE_REVIEW_MS } from "../approval/approval.mjs";

export const CONSULTA_MS = 15 * 60_000; // interval between queries of a routine (owner's request, 16 Dec: 15 min)
// The source is only queried on business days, from 8 to 19 home time (owner's request, 16 Dec): at night and on weekends
// nothing goes into the queue. "Send" and sending what is already ready do not depend on this.
export const HORARIO_COMERCIAL = Object.freeze({ dias: [1, 2, 3, 4, 5], de: 8, ate: 19 });
export function dentroDoHorarioComercial(agora, h = HORARIO_COMERCIAL) {
  const partes = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: h.fuso ?? fuso(), weekday: "short", hour: "numeric", hourCycle: "h23" })
    .formatToParts(new Date(agora)).map((p) => [p.type, p.value]));
  const dia = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(partes.weekday);
  const hora = Number(partes.hour);
  return h.dias.includes(dia) && hora >= h.de && hora < h.ate;
}
export const MAX_NOVOS_POR_LEITURA = 20; // new items going into the queue per query; the rest goes on the next
export const FALHAS_PARA_AVISO = 3;
export const LEITURA_MS = 60_000; // cap of one source read
export const ORCAMENTO_EVENTOS_MS = 45_000; // cap of querying all routines in one timer run
export const ORCAMENTO_AGENTE_MS = 90_000; // cap of the agent executor per run (adds to that of the crons in the oneshot timer)
export const MAX_TENTATIVAS = 3;
export const TRAVADO_MS = 35 * 60_000; // an agent item running longer than this goes back to the queue (dead process); above the routine's 30 min cap
export const ESPERA_ESTEIRA_AVISO_MS = 60 * 60_000;
export const VALIDADE_ATRASADOS_MS = 24 * 3600_000;
// The review request is worth the same as the record keeps: one place only.
// (Re-exported from GUARDA_MS at the top.)
// The "which?" choice comes from the shared module (approval-choice.mjs): one place only.
export const ESCOLHA_MS = VALIDADE_ESCOLHA_MS;
// a loose "sim"/"não" only decides the review until this time after its notice to the owner (avisadoAoDono); "send" after that asks for confirmation.
// The review submission event belongs to the owner (word on Telegram or dashboard button), never to third-party text. Closed list;
// any other value becomes COMMENT. It is the only place defining it: approval, dashboard and GitHub submission import from here.
export const EVENTOS_DO_REVIEW = Object.freeze(["COMMENT", "APPROVE", "REQUEST_CHANGES"]);
export const eventoDoReview = (v) => (typeof v === "string" && EVENTOS_DO_REVIEW.includes(v) ? v : "COMMENT");
export const REVIEW_EM_PAUTA_MS = 30 * 60_000;
export const TEMPO_MAX_CLAUDE_MS = 30 * 60_000;
// The review waits for the PR head CI: with a check still running, the item goes back to the queue and tries again in ESPERA_CI_MS.
// Past ESPERA_CI_MAX_MS since the item arrived, reviews anyway and the review says CI had not finished.
export const ESPERA_CI_MS = 5 * 60_000;
export const ESPERA_CI_MAX_MS = 60 * 60_000;
export const MAX_DIFF_BYTES = 300_000;
export const MAX_ARQUIVOS_CABECA = 30;
export const MAX_ARQUIVO_BYTES = 100_000;
export const MAX_COMENTARIOS_NO_AVISO = 20;
export const MAX_TEXTO_COMENTARIO = 300;
export const MAX_CABECA_BYTES = 1_000_000; // sum of the PR head files saved for the review (pr.diff apart)
export const MAX_TEXTO_AO_DONO = 3500; // a routine executor message to the owner (Telegram cuts at 4096)
