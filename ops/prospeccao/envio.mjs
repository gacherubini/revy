// Prospecting send locks, ported from the old system's lib/comandos.mjs (liberarEnvio) and lib/donos.mjs (podeEnviar,
// "ja-enviada"). Pure functions: nothing here reads database, clock or socket (`agora` comes from outside).
// The dispatch really sends; here it only decides whether a send may go out, waits or goes to rehearsal.
import { erro } from "../comum/util.mjs";
import { PROSPECCAO_PADRAO } from "./config.mjs";
import { TIPOS_ENVIO, checarSegunda, devidoLembrete, enviosQueContamHoje, falha, motivoSemFollowUp, tetoDoDia } from "./etapas.mjs";
import { dataLocal, dentroDoHorario } from "./regras.mjs";

/**
 * The first switch: with false, no send type really goes out, whatever the agent switch.
 * Released: what goes out then depends on the agent switch (Settings > Sending), the rehearsal per type,
 * the 7-day window of imported ones and the dispatch locks (hours, cap, interval).
 */
export const ENVIO_LIBERADO = true;

// Link in text: http(s), www or domain with a common ending.
export const TEM_LINK = /https?:\/\/|\bwww\.|\b[\w-]+\.(com|br|dev|net|org|app|site|io)\b/i;

const MIN = 60_000;
const HORA = 60 * MIN;
const JANELA_REPETIDA_MS = 20 * HORA;
const RESPOSTAS_RECUSADAS_ATE_A_RAJADA = 2;
const FRIOS = ["abertura", "lembrete", "follow-up"];

const ms = (d) => (d == null ? null : new Date(d).getTime());

// Follow-up: only one, to whoever is at viu-exemplo or viu-print and did not write afterwards, on the next business day.
function checarFollowUp(lead, agora) {
  const motivo = motivoSemFollowUp(lead, agora);
  if (motivo === "cedo") throw falha("cedo", "follow-up só no dia útil seguinte ao do link ou do print");
  if (motivo) throw falha("etapa", "follow-up é um só, para viu-exemplo ou viu-print sem mensagem dela depois e sem espera do dono");
}

// Reminder = step 2 of the opening: only one, from `abordada`, never on Instagram, `dias.lembrete` days after the opening.
function checarLembrete(lead, agora, canal, dias) {
  if (canal === "instagram") throw falha("etapa", "no Instagram não há lembrete");
  if (lead.etapa !== "abordada" || lead.lembreteEm != null) throw falha("etapa", "lembrete é um só, e só para quem está em abordada");
  // Whoever answered step 1 receives step 2 as `segunda`, never as a reminder.
  if (lead.ultimaDelaEm != null && new Date(lead.ultimaDelaEm) > new Date(lead.abordadaEm ?? 0)) throw falha("etapa", "ela respondeu: o passo 2 sai como segunda");
  if (!devidoLembrete(lead, agora, { canal, dias })) throw falha("cedo", "o lembrete ainda não é devido");
}

// Next full hour within business hours, from the next day when `diaSeguinte`.
function proximaAbertura(agora, horario, diaSeguinte) {
  const hoje = dataLocal(agora);
  let t = Math.floor(agora.getTime() / HORA) * HORA + HORA;
  for (let i = 0; i < 24 * 15; i++, t += HORA) {
    const d = new Date(t);
    if (diaSeguinte && dataLocal(d) <= hoje) continue;
    if (dentroDoHorario(d, horario)) return d;
  }
  return new Date(t);
}

/**
 * Decides whether the send goes out now. Refusal throws `falha(code, sentence)`; outside hours, above the cap or before the
 * interval is a wait (`{ espera, ate }`), not a refusal. Released: `{ ok: true, esperarMin }`, the drawn minutes
 * the dispatch waits before the next cold send (0 for reply and second; their wait,
 * to look human, is `quandoResponder`).
 *
 * `envio`: `{ tipo, texto, rodada?, ateMensagem?, aprovado? }` (`ateMensagem`: ts in ms of their last message read).
 * `lead`: the lead (etapa, assumida, aguardandoDono, abordadaEm, lembreteEm, followUpEm, exemploEm, ultimaDelaEm, print).
 * `conversa`: `{ pendente, ultimaDelaTs, ultimaNossa: { ts, papel, rodada }|null, recusasSeguidas? }`.
 * `envios`: `[{ data, tipo, em? }]` of the agent and channel (only cold ones count in cap and interval).
 * `ritmo`: whole `PROSPECCAO.ritmo` (`ritmo[canal]` and `ritmo.horario`). `ultimoFrioEm`: the largest of `abordadaEm`,
 * `lembreteEm` and `followUpEm` of all leads of the agent and channel. `dias`: `PROSPECCAO.dias`. `temLink`: the lead niche has a link (the `segunda` goes without screenshot).
 */
export function liberar({ envio, lead, conversa = {}, envios = [], ritmo, canal, agora, ultimoFrioEm = null, temLink = false, dias = PROSPECCAO_PADRAO.dias, sortear = Math.random }) {
  const { tipo } = envio;
  // 1. valid type and non-empty text
  if (!TIPOS_ENVIO.includes(tipo)) throw falha("entrada-invalida", `tipo ${tipo}: use ${TIPOS_ENVIO.join("|")}`);
  const texto = String(envio.texto ?? "").trim();
  if (!texto) throw falha("entrada-invalida", "texto vazio");
  // 2. lost, 3. taken over, 3b. aguardandoDono (only an already approved reply passes)
  if (lead.etapa === "perdido") throw falha("etapa", "conversa perdida não recebe mais nada");
  if (lead.assumida) throw falha("assumida", "o dono assumiu esta conversa; só volta com devolve");
  if (lead.aguardandoDono && !(tipo === "resposta" && envio.aprovado === true)) {
    throw falha("aguardando-dono", "o dono ainda não decidiu esta conversa");
  }
  // 4. reply: to whoever wrote, without cap, hours or interval
  if (tipo === "resposta") {
    if (envio.ateMensagem == null) throw falha("entrada-invalida", "a resposta precisa dizer até qual mensagem dela leu");
    const nova = conversa.ultimaDelaTs != null && conversa.ultimaDelaTs > envio.ateMensagem;
    if (nova && (conversa.recusasSeguidas ?? 0) < RESPOSTAS_RECUSADAS_ATE_A_RAJADA) {
      throw falha("ela-escreveu", "ela escreveu de novo depois da mensagem que esta resposta leu");
    }
    return { ok: true, esperarMin: 0 };
  }
  // 5. second: also a reply to whoever wrote, outside cap, hours and interval
  if (tipo === "segunda") {
    checarSegunda(lead, { temLink });
    return { ok: true, esperarMin: 0 };
  }
  // 6. preview: no sample site in this version
  if (tipo === "previa") throw falha("etapa", "sem site de exemplo nesta versão");
  // 7. opening only from the queue and without link; 8. reminder; 9. follow-up
  if (tipo === "abertura") {
    if (lead.etapa !== "fila") throw falha("etapa", `abertura só sai de fila (está em ${lead.etapa})`);
    if (TEM_LINK.test(texto)) throw falha("link", "a primeira mensagem nunca leva link");
  }
  if (tipo === "lembrete") checarLembrete(lead, agora, canal, dias.lembrete);
  if (tipo === "follow-up") checarFollowUp(lead, agora);
  // 10. hours, 11. day cap, 12. interval
  const cfg = ritmo[canal];
  if (!dentroDoHorario(agora, ritmo.horario)) return { espera: "horario", ate: proximaAbertura(agora, ritmo.horario, false) };
  const teto = tetoDoDia(envios, agora, cfg);
  if (enviosQueContamHoje(envios, agora) >= teto) return { espera: "teto", ate: proximaAbertura(agora, ritmo.horario, true) };
  const ultimo = Math.max(0, ms(ultimoFrioEm) ?? 0, ...envios.filter((e) => FRIOS.includes(e.tipo) && e.em != null).map((e) => ms(e.em)));
  const { min, max } = cfg.intervalo;
  if (ultimo + min * MIN > agora.getTime()) return { espera: "intervalo", ate: new Date(ultimo + min * MIN) };
  // 13. reminder and follow-up with their message unanswered: the conversation is who answers
  if ((tipo === "lembrete" || tipo === "follow-up") && conversa.pendente) {
    throw falha("pendente", "ela escreveu e ninguém respondeu: quem responde é a conversa");
  }
  // 14. ja-enviada: the last conversation message is ours, from another round, less than 20 h ago
  const nossa = conversa.ultimaNossa;
  if (nossa?.papel && nossa.rodada !== envio.rodada && agora.getTime() - nossa.ts < JANELA_REPETIDA_MS) {
    throw falha("ja-enviada", "esta conversa já recebeu uma mensagem nossa há menos de 20 h");
  }
  return { ok: true, esperarMin: min + Math.floor(sortear() * (max - min + 1)) };
}

// Reply and second: how much "typing…" shows before sending, by the text size (≈60 ms per character, from 1.5 to 8 s).
const DIGITAR_MIN_MS = 1_500;
const DIGITAR_MAX_MS = 8_000;
const DIGITAR_POR_CARACTERE_MS = 60;
// Reply held outside hours: besides the usual wait, up to 5 min more, so the night ones do not all go at 8.
const ESPALHAR_ABERTURA_MS = 5 * MIN;
// An already scheduled reply reaching the dispatch right after the end of hours (scheduled at 21:59 to go at 22:00:30): goes.
// The slack is the maximum wait plus 1 min (the tick is 15 s); past that (e.g. WhatsApp down all night), hold.
const FOLGA_DO_AGENDADO_MS = MIN;

export const digitarMs = (texto) => Math.min(DIGITAR_MAX_MS, DIGITAR_MIN_MS + String(texto ?? "").length * DIGITAR_POR_CARACTERE_MS);

/**
 * When the reply (or second) goes out, so as not to look like a robot: a wait drawn between `ritmo[canal].resposta.min` and
 * `max` seconds, counted from their last message (`base`, ms), and only within `ritmo.horarioRespostas`. Outside hours, the
 * reply is held until the next opening, plus the wait and a spread. The last seconds of the wait are
 * "typing…" (`digitarMs`), never longer than the wait.
 *
 * `jaAgendada`: the send already has `ate` (this dispatch scheduled it, or it came back from lack of connection): goes now, typing.
 * Returns `{ ate: Date }` (schedule and let the dispatch go on) or `{ agora: true, digitarMs }` (type and send now).
 */
export function quandoResponder({ base, agora, ritmo, canal = "whatsapp", texto, jaAgendada = false, sortear = Math.random }) {
  const faixa = ritmo?.[canal]?.resposta ?? PROSPECCAO_PADRAO.ritmo.whatsapp.resposta;
  const horario = ritmo?.horarioRespostas ?? PROSPECCAO_PADRAO.ritmo.horarioRespostas;
  const esperaMs = (faixa.min + sortear() * (faixa.max - faixa.min)) * 1000;
  const digitar = Math.min(digitarMs(texto), esperaMs);
  const t = agora.getTime();
  const segurar = () => {
    const abre = proximaAbertura(agora, horario, false).getTime();
    return { ate: new Date(abre + esperaMs + Math.floor(sortear() * ESPALHAR_ABERTURA_MS) - digitar) };
  };
  if (jaAgendada) {
    const folga = faixa.max * 1000 + FOLGA_DO_AGENDADO_MS;
    return dentroDoHorario(agora, horario) || dentroDoHorario(new Date(t - folga), horario) ? { agora: true, digitarMs: digitar } : segurar();
  }
  if (!dentroDoHorario(agora, horario)) return segurar();
  const alvo = (Number.isFinite(base) ? base : t) + esperaMs;
  if (alvo - digitar > t) return { ate: new Date(alvo - digitar) };
  return { agora: true, digitarMs: Math.max(0, alvo - t) };
}

/**
 * Where the send goes: "enviar" (really goes out) or "ensaio" (becomes a pending item for the owner to see).
 * The switches (the constant, the agent switch and the 7-day window of imported ones) always apply; the type's
 * rehearsal only gives way to an already approved send.
 */
export function destino({ liberado = ENVIO_LIBERADO, controle, ensaio, envio, lead, agora }) {
  if (!liberado || !controle.envioLigado) return "ensaio";
  if ((envio.tipo === "lembrete" || envio.tipo === "follow-up") && lead?.importado) {
    // Without a connection date there is no way to measure the 7 days: stays in rehearsal.
    if (!controle.envioLigadoEm || agora.getTime() < new Date(controle.envioLigadoEm).getTime() + 7 * 24 * HORA) return "ensaio";
  }
  if (ensaio[envio.tipo] !== false && envio.aprovado !== true) return "ensaio";
  return "enviar";
}

/** The second switch: returns the control with sending on now. Without release, 409 and nothing changes. */
export function ligarEnvio(controle, { liberado = ENVIO_LIBERADO, agora }) {
  if (!liberado) throw erro(409, "O envio ainda não foi liberado nesta versão.");
  return { ...controle, envioLigado: true, envioLigadoEm: agora.toISOString() };
}
