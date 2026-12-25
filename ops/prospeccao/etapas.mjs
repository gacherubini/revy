// The lead state machine: port of the old system's lib/comandos.mjs and lib/estado.mjs, with the
// same transitions, locks and error codes. Without the `estado.conversas` envelope: each function receives the
// lead and changes only it; `registrar` returns the send record instead of pushing onto a list.
// Pure functions: nothing here reads disk, database or clock (`agora` comes from outside).
//
// Errors come with `code`: 'entrada-invalida' | 'etapa' | 'preco' | 'cedo'.
// Messages read from the conversation arrive in the old format `{ de: 'eu'|'ela', texto, peloServidor? }`;
// whoever reads from the database adapts before calling.

import { createHash } from "node:crypto";
import { dataLocal, normalizar } from "./regras.mjs";

export const ETAPAS = ["fila", "abordada", "respondeu", "viu-exemplo", "viu-print", "negociando", "call", "entrada-paga", "entregue", "perdido"];
// Through `marcar`: fila/abordada come from registrar; entrada-paga/entregue only through confirmarPix.
export const ETAPAS_LIVRES = ["respondeu", "viu-exemplo", "viu-print", "negociando", "call", "perdido"];
export const ANTES_DO_PIX = ["respondeu", "viu-exemplo", "viu-print", "negociando", "call"];
export const TIPOS_ENVIO = ["abertura", "lembrete", "follow-up", "previa", "resposta", "segunda"];

export const COLUNAS = [
  { id: "fila", nome: "Fila" },
  { id: "abordado", nome: "Abordado" },
  { id: "interessado", nome: "Interessado" },
  { id: "cliente", nome: "Cliente" },
  { id: "perdido", nome: "Perdido" },
];

export const ROTULO_DA_ETAPA = {
  fila: "na fila",
  abordada: "abordada",
  respondeu: "respondeu",
  "viu-exemplo": "viu o exemplo",
  "viu-print": "viu o print",
  negociando: "negociando",
  call: "call",
  "entrada-paga": "entrada paga",
  entregue: "entregue",
  perdido: "perdido",
};

// viu-print stays out: it depends on who answered (see colunaDoLead).
const COLUNA_DA_ETAPA = {
  fila: "fila",
  abordada: "abordado",
  respondeu: "interessado",
  "viu-exemplo": "interessado",
  negociando: "interessado",
  call: "interessado",
  "entrada-paga": "cliente",
  entregue: "cliente",
  perdido: "perdido",
};

const DIA_MS = 24 * 60 * 60 * 1000;
const CONTAM_NO_TETO = ["abertura", "lembrete", "follow-up"];

export function falha(code, mensagem) {
  const e = new Error(mensagem);
  e.code = code;
  return e;
}

function exigirTexto(t, campo) {
  const s = String(t ?? "").trim();
  if (!s) throw falha("entrada-invalida", `${campo} vazio`);
  return s;
}

const reais = (v) => "R$ " + v.toFixed(2).replace(".", ",");

/** Board column: only a view of `etapa`. viu-print only becomes Interested if a person replied. */
export function colunaDoLead(lead) {
  if (lead.etapa === "viu-print") return lead.respostaDe === "gente" ? "interessado" : "abordado";
  const coluna = COLUNA_DA_ETAPA[lead.etapa];
  if (!coluna) throw falha("entrada-invalida", `etapa desconhecida: ${lead.etapa}`);
  return coluna;
}

/** sha256 do texto normalizado, 32 primeiros caracteres hex. */
export function hashDoTexto(texto) {
  return createHash("sha256").update(normalizar(texto)).digest("hex").slice(0, 32);
}

const enviadaPelaIA = (texto) => ({ hash: hashDoTexto(texto), versao: normalizar(texto) });

function limpar(s) {
  return normalizar(s)
    .replace(/[*_~]/g, "")
    .replace(/\s*(?:…|\.\.\.)?\s*(?:ler mais|read more)\s*$/, "")
    .replace(/\s*(?:…|\.\.\.)\s*$/, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Does the text WhatsApp showed match what was sent? Ignores *_~ (they become formatting),
 * and accepts just the start (with at least 40 characters) because a long message comes out cut at "Read more".
 */
export function bateTexto(enviado, renderizado) {
  const a = limpar(enviado);
  const r = limpar(renderizado ?? "");
  if (!r) return false;
  return a === r || (a.startsWith(r) && r.length >= Math.min(a.length, 40));
}

// From the AI: same hash, or matches the stored version (cut at "Read more", without *_~), or contains it
// whole (link preview in front).
function daIA(enviadas, renderizado) {
  const hash = hashDoTexto(renderizado);
  if (enviadas.some((e) => e.hash === hash)) return true;
  const r = limpar(renderizado);
  return enviadas.some((e) => {
    const a = limpar(e.versao);
    return bateTexto(e.versao, renderizado) || (a.length >= 40 && r.includes(a));
  });
}

/** Some message of mine the AI did not send? Loose text counts as mine; the server's never counts. */
export function detectarAssumida(lead, mensagens) {
  return mensagens.some((m) => {
    if (typeof m === "string") return !daIA(lead.enviadasPelaIA, m);
    if (m.de !== "eu" || m.peloServidor) return false;
    return !daIA(lead.enviadasPelaIA, m.texto);
  });
}

// Safety net, not NLP: the agent judges the rest.
const PEDIDOS_PARA_PARAR = [
  /\bpar(a|e|ar|em)\b\s+(de|com)\s+((me|nos|te|vos)\s+)?(mand|envi|cham|escrev|incomod|perturb|encher)/,
  /^(para|pare|parem|chega)[!.\s]*$/,
  /\bchega de (mensage|mandar|msg)/,
  /\bnao quero\b\s*[,.!]*\s*(obrigad|valeu|mais\b|receber|mensage|nada\b|$)/,
  /\bnao (me )?(mand|envi)\w* mais\b/,
  /\btir[ae]\b.*\blista\b/,
  /\bremov\w*\b.*\b(numero|contato|lista)\b/,
  /\bbloque/,
  /\bdescadastr/,
  /^sai( fora| daqui)?[!.\s]*$/,
];

export function pediuParaParar(texto) {
  const t = normalizar(texto).normalize("NFD").replace(/[̀-ͯ]/g, "");
  return PEDIDOS_PARA_PARAR.some((r) => r.test(t));
}

export function marcarPerdido(lead, motivo) {
  lead.etapa = "perdido";
  lead.motivoPerda = motivo;
}

/** The handoff reason in words, for the screen. A value we do not know falls by type (doubt or interest). */
const MOTIVO_EM_PALAVRAS = {
  fechar: "quer fechar", proposta: "pediu proposta", call: "quer uma call", pagamento: "falou de pagamento",
  duvida: "dúvida que o agente não resolveu", irritado: "ficou irritado",
};
export function motivoEmPalavras(aguardandoDono) {
  if (!aguardandoDono) return null;
  return MOTIVO_EM_PALAVRAS[aguardandoDono.motivo] ?? (aguardandoDono.tipo === "duvida" ? MOTIVO_EM_PALAVRAS.duvida : MOTIVO_EM_PALAVRAS.fechar);
}

/** The owner resolved the wait (closed, lost or returned): the lead stops being "Waiting for you". */
export function encerrarEspera(lead) {
  lead.aguardandoDono = null;
}

/**
 * The owner says it became a client: goes to entrada-paga without going through PIX (they know about the money). `preco` is optional (in reais);
 * if it comes, writes `precoAtual`. Only from abordada or a conversation stage.
 */
export function marcarCliente(lead, { preco } = {}, agora) {
  if (lead.etapa !== "abordada" && !ANTES_DO_PIX.includes(lead.etapa)) throw falha("etapa", `virar cliente não cabe em ${lead.etapa}`);
  if (preco !== undefined && preco !== null) {
    if (typeof preco !== "number" || !Number.isFinite(preco) || preco <= 0 || preco > 1_000_000) throw falha("preco", "preço deve ser um número maior que zero");
    lead.precoAtual = preco;
  }
  lead.etapa = "entrada-paga";
  encerrarEspera(lead);
  anotar(lead, `virou cliente pelo painel${lead.precoAtual != null ? ` (${reais(lead.precoAtual)})` : ""}`, agora);
}

/** The site was delivered: only from entrada-paga. */
export function marcarEntregue(lead, agora) {
  if (lead.etapa !== "entrada-paga") throw falha("etapa", `entregar só depois de virar cliente (está em ${lead.etapa})`);
  lead.etapa = "entregue";
  anotar(lead, "site entregue", agora);
}

export function assumir(lead) {
  lead.assumida = true;
}

/** The lead waits for the owner (the "Waiting for you" column). `tipo`: interest (wants to close) or doubt. Writes no price, PIX or call. */
export function esperarDono(lead, tipo, agora, motivo) {
  if (!["interesse", "duvida"].includes(tipo)) throw falha("entrada-invalida", "use interesse|duvida");
  lead.aguardandoDono = { tipo, desde: new Date(agora).toISOString(), ...(motivo ? { motivo: String(motivo).slice(0, 300) } : {}) };
}

/** Who answered the opening: a person or the business's automatic reply. */
export function respostaDe(lead, quem) {
  if (quem !== "gente" && quem !== "automatica") throw falha("entrada-invalida", "quem: gente|automatica");
  lead.respostaDe = quem;
}

function validarMensagens(mensagens) {
  if (!Array.isArray(mensagens) || mensagens.some((m) => !m || !["eu", "ela"].includes(m.de))) {
    throw falha("entrada-invalida", 'esperado [{de:"eu"|"ela", texto}]');
  }
}

/**
 * The owner returned the conversation. With the current reading, their messages already in the conversation start
 * counting as known, so `conferir` does not take over again because of them.
 */
export function devolver(lead, mensagens) {
  if (mensagens !== undefined) {
    validarMensagens(mensagens);
    const conhecidas = new Set(lead.enviadasPelaIA.map((e) => e.hash));
    for (const m of mensagens) {
      if (m.de !== "eu" || !normalizar(m.texto ?? "")) continue;
      const nova = enviadaPelaIA(m.texto);
      if (conhecidas.has(nova.hash)) continue;
      lead.enviadasPelaIA.push(nova);
      conhecidas.add(nova.hash);
    }
  }
  lead.assumida = false;
}

export function anotar(lead, nota, agora) {
  const linha = `${dataLocal(agora)}: ${exigirTexto(nota, "nota")}`;
  lead.notas = lead.notas ? `${lead.notas}\n${linha}` : linha;
}

/** Keeps the preview screenshot: only the file name inside prints/ (e.g. `7.png`), never a path. */
export function guardarPrint(lead, arquivo) {
  if (typeof arquivo !== "string" || !/^[0-9]+\.png$/.test(arquivo)) throw falha("entrada-invalida", "o print deve ser o nome de um arquivo .png");
  lead.print = arquivo;
}

/** The stages of those who showed interest (answered the opening and saw the link or screenshot): only they get follow-up. */
export const ETAPAS_DO_FOLLOW_UP = Object.freeze(["viu-exemplo", "viu-print"]);
const quandoViu = (lead) => (lead.etapa === "viu-print" ? lead.printEm : lead.exemploEm);

/**
 * Why the follow-up does not go now: 'etapa' (outside viu-exemplo and viu-print, already went, they wrote after the
 * link or screenshot, or waits for the owner), 'cedo' (the link or screenshot went today) or null (due). A link without date = sent
 * before the rule: already due; a screenshot without date (imported) does not get one. Whoever saw the screenshot goes in since 17 Dec 2026 (owner's request: in aesthetics, resume
 * whoever showed interest).
 */
export function motivoSemFollowUp(lead, agora) {
  if (!ETAPAS_DO_FOLLOW_UP.includes(lead.etapa) || lead.followUpEm != null || lead.aguardandoDono) return "etapa";
  const viu = quandoViu(lead);
  // A screenshot without date came from the old service import: an old lead gets no resumption.
  if (lead.etapa === "viu-print" && viu == null) return "etapa";
  if (lead.ultimaDelaEm != null && (viu == null || lead.ultimaDelaEm > viu)) return "etapa";
  if (viu != null && dataLocal(agora) <= dataLocal(new Date(viu))) return "cedo";
  return null;
}

/** The follow-up template: whoever saw the screenshot gets the screenshot text; whoever saw the link, the link one. */
export const modeloDoFollowUp = (lead) => (lead.etapa === "viu-print" ? "follow-up-print" : "follow-up");

// Follow-up: only one, to whoever is at viu-exemplo or viu-print and did not write afterwards, on the next business day.
function checarFollowUp(lead, agora) {
  const motivo = motivoSemFollowUp(lead, agora);
  if (motivo === "cedo") throw falha("cedo", "follow-up só no dia útil seguinte ao do link ou do print");
  if (motivo) throw falha("etapa", "follow-up é um só, para viu-exemplo ou viu-print sem mensagem dela depois e sem espera do dono");
}

// The preview link: only after published and once.
function checarPrevia(lead) {
  if (!lead.previa?.publicadaEm || lead.previa.enviadaEm) throw falha("etapa", "link da prévia só depois de publicada e uma vez só");
}

// The 2nd (step 2 of the opening) is for whoever answered step 1: needs their message after the opening, and
// a generated screenshot or link in the niche (`temLink`) to have something to show.
export function checarSegunda(lead, { temLink = false } = {}) {
  if (!lead.print && !temLink) throw falha("etapa", "sem print e sem link do nicho");
  if (lead.etapa !== "respondeu" && lead.etapa !== "abordada") {
    throw falha("etapa", `segunda só sai de respondeu ou abordada (está em ${lead.etapa})`);
  }
  if (lead.ultimaDelaEm == null || new Date(lead.ultimaDelaEm) <= new Date(lead.abordadaEm ?? 0)) {
    throw falha("etapa", "segunda só para quem respondeu ao passo 1");
  }
}

/**
 * Writes an already made send and returns its record `{ data, tipo }` (opening/reminder/follow-up count
 * in the cap). Refuses opening outside `fila`, a second reminder, follow-up outside the rule and any send
 * to `perdido`.
 */
export function registrar(lead, tipo, texto, agora, { temLink = false } = {}) {
  if (!TIPOS_ENVIO.includes(tipo)) throw falha("entrada-invalida", `tipo ${tipo}: use ${TIPOS_ENVIO.join("|")}`);
  const t = exigirTexto(texto, "texto");
  if (lead.etapa === "perdido") throw falha("etapa", "conversa perdida não recebe mais nada");
  if (tipo === "abertura" && lead.etapa !== "fila") throw falha("etapa", `abertura só sai de fila (está em ${lead.etapa})`);
  if (tipo === "lembrete" && (lead.etapa !== "abordada" || lead.lembreteEm != null)) {
    throw falha("etapa", "lembrete é um só, e só para quem está em abordada");
  }
  if (tipo === "follow-up") checarFollowUp(lead, agora);
  if (tipo === "previa") checarPrevia(lead);
  if (tipo === "segunda") checarSegunda(lead, { temLink });
  const quando = agora.toISOString();
  lead.enviadasPelaIA.push(enviadaPelaIA(t));
  if (tipo === "abertura") lead.abordadaEm = quando;
  if (tipo === "lembrete") lead.lembreteEm = quando;
  if (tipo === "follow-up") lead.followUpEm = quando;
  if (tipo === "abertura") lead.etapa = "abordada";
  if (tipo === "segunda" || (tipo === "lembrete" && lead.print)) {
    if (lead.printEm == null) lead.printEm = quando;
    lead.etapa = "viu-print";
  }
  return { data: dataLocal(agora), tipo };
}

/** viu-exemplo keeps `exemploEm` (only the first time): the follow-up day counts from there. */
export function marcar(lead, etapa, motivo, agora) {
  if (!ETAPAS_LIVRES.includes(etapa)) {
    throw falha("entrada-invalida", `marcar aceita ${ETAPAS_LIVRES.join("|")}; entrada-paga/entregue só com confirmarPix`);
  }
  if (lead.etapa === "perdido") throw falha("etapa", "perdido é final");
  if (etapa === "perdido") return marcarPerdido(lead, exigirTexto(motivo, "motivo"));
  if (etapa === "viu-exemplo" && lead.exemploEm == null && agora) lead.exemploEm = agora.toISOString();
  lead.etapa = etapa;
}

const PROJETO = /^[a-z0-9][a-z0-9-]{0,57}$/;
const PASSOS_PREVIA = ["aceita", "publicada", "enviada", "falhou", "apagada"];

/**
 * Preview with the store photos. `args` = [step, ...rest]:
 * aceita (the store agreed; again rearms a failed one) | publicada <project> <https://link> |
 * enviada (the link went) | falhou <reason> (left for the owner) | apagada (project deleted).
 * Lost only accepts falhou and apagada (cleanup goes on).
 */
export function previa(lead, args, agora) {
  const [passo, ...resto] = args ?? [];
  if (!PASSOS_PREVIA.includes(passo)) throw falha("entrada-invalida", `use ${PASSOS_PREVIA.join("|")}`);
  if (lead.etapa === "perdido" && !["falhou", "apagada"].includes(passo)) throw falha("etapa", "perdido é final");
  const quando = agora.toISOString();
  if (passo === "aceita") {
    lead.previa ??= { aceitaEm: quando, projeto: null, link: null, publicadaEm: null, enviadaEm: null, falhou: null, apagadaEm: null };
    lead.previa.falhou = null;
    return;
  }
  const p = lead.previa;
  if (!p) throw falha("etapa", "prévia ainda não foi aceita");
  if (passo === "publicada") {
    const [projeto, link] = resto;
    if (!PROJETO.test(projeto ?? "")) throw falha("entrada-invalida", "projeto: minúsculas, números e hífen");
    if (!/^https:\/\/\S+$/.test(link ?? "")) throw falha("entrada-invalida", "link: https://...");
    Object.assign(p, { projeto, link, publicadaEm: quando });
  } else if (passo === "enviada") {
    if (!p.publicadaEm) throw falha("etapa", "prévia ainda não foi publicada");
    p.enviadaEm = quando;
  } else if (passo === "falhou") {
    p.falhou = { em: quando, motivo: exigirTexto(resto.join(" "), "motivo") };
  } else {
    if (!p.projeto) throw falha("etapa", "prévia sem projeto publicado");
    p.apagadaEm = quando;
  }
}

/** Only the owner calls this (they saw the money in the account). */
export function confirmarPix(lead, qual, agora) {
  if (qual === "entrada") {
    if (!ANTES_DO_PIX.includes(lead.etapa)) throw falha("etapa", `entrada não cabe em ${lead.etapa}`);
    if (lead.precoAtual == null) throw falha("preco", "precoAtual vazio: grave o preço combinado antes");
    lead.etapa = "entrada-paga";
  } else if (qual === "final") {
    if (lead.etapa !== "entrada-paga") throw falha("etapa", `pagamento final só depois da entrada (está em ${lead.etapa})`);
    lead.etapa = "entregue";
  } else {
    throw falha("entrada-invalida", "use entrada|final");
  }
  lead.aguardandoDono = null;
  const valor = lead.precoAtual != null ? ` de ${reais(lead.precoAtual / 2)}` : "";
  anotar(lead, `PIX ${qual}${valor} confirmada pelo dono`, agora);
}

export function confirmarCall(lead, quando, agora) {
  const q = exigirTexto(quando, "quando");
  if (lead.etapa === "perdido") throw falha("etapa", "perdido é final");
  lead.etapa = "call";
  lead.aguardandoDono = null;
  anotar(lead, `call confirmada: ${q}`, agora);
}

/**
 * Checks the messages read from the conversation ([{de:'eu'|'ela', texto, peloServidor?}]).
 * A server send not recorded goes into `enviadasPelaIA` (and returns in `semRegistro`).
 * A message of mine the AI did not send → marks taken over. Returns what they wrote after my last
 * message and whether they asked to stop; if so, marks lost (safety net; the agent judges
 * the rest). They wrote last → keeps `ultimaDelaEm` (locks the follow-up).
 */
export function conferir(lead, mensagens, agora) {
  validarMensagens(mensagens);
  const semRegistro = [];
  for (const m of mensagens) {
    if (m.de !== "eu" || !m.peloServidor || !normalizar(m.texto ?? "")) continue;
    const nova = enviadaPelaIA(m.texto);
    if (lead.enviadasPelaIA.some((e) => e.hash === nova.hash)) continue;
    lead.enviadasPelaIA.push(nova);
    semRegistro.push(String(m.texto));
  }
  if (detectarAssumida(lead, mensagens)) lead.assumida = true;
  if (lead.assumida) return { assumida: true, pediuParaParar: false, novasDela: [], semRegistro };
  let i = mensagens.length;
  while (i > 0 && mensagens[i - 1].de === "ela") i--;
  const novasDela = mensagens.slice(i).map((m) => String(m.texto ?? ""));
  if (novasDela.length && agora) lead.ultimaDelaEm = agora.toISOString();
  const parar = novasDela.some(pediuParaParar);
  if (parar) marcarPerdido(lead, "pediu para parar");
  return { assumida: false, pediuParaParar: parar, novasDela, semRegistro };
}

/** Due reminder: 1 day (or `dias`) after the opening, only one, only on WhatsApp. */
export function devidoLembrete(lead, agora, { canal, dias = 1 }) {
  // Whoever did not accept the message request does not get a second one on Instagram: no reminder.
  if (canal === "instagram") return false;
  return (
    lead.etapa === "abordada" &&
    lead.lembreteEm == null &&
    !lead.assumida &&
    lead.abordadaEm != null &&
    agora.getTime() - new Date(lead.abordadaEm).getTime() >= dias * DIA_MS
  );
}

const conta = (e) => CONTAM_NO_TETO.includes(e.tipo);

/** Sends `{ data, tipo }` of today (SP day) counting in the cap: opening, reminder and follow-up. */
export function enviosQueContamHoje(envios, agora) {
  const hoje = dataLocal(agora);
  return envios.filter((e) => e.data === hoje && conta(e)).length;
}

/** `primeiroDia` while there was no counting send on a previous day; after, `diario`. */
export function tetoDoDia(envios, agora, { primeiroDia, diario }) {
  const hoje = dataLocal(agora);
  return envios.some((e) => conta(e) && e.data < hoje) ? diario : primeiroDia;
}
