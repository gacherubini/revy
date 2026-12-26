// Agent notice: the single point that decides where what an agent has to tell the owner outside the conversation goes (ready
// reply, card question, ready PR, stuck, check, live, lead waiting, finished routine). The same for every
// agent, including ones created later: nothing here looks at name or type.
//
// - Push: the agent name and face, a short title and the link to the conversation (or to the card, which is a conversation). Goes through the
//   person's "Notify me" for that agent (`tudo`, `precisa`, `nada`; without a saved choice, `precisa`). The device that has
//   the conversation open and visible does not receive: it is already seeing it. The other devices receive, also the one with the dashboard
//   open on another screen.
// - Bell: the state events (`noSino`), with the agent face, in "Para saber"; several unread ones of the same conversation
//   become one item. What waits for an owner action (card question, plan, ready PR, stuck card, lead) never comes in here: the bell
//   reads it from state (waiting cards, Prospecting notices), under "Precisa de você", and the item goes away on its own when the action is done.
// - Telegram: the caller passes the usual send (`telegram`), which runs first and the same way; the rest never holds it.
//
// No noise: several notices of the same conversation within `janelaMs` become a single push, sent at the end of the window with the title
// of the most important one (what asks the owner before the informative; among equals, the most recent) and how many came. The `tag` is
// the conversation's, so the device replaces the old notification instead of stacking; the informative one has its own tag and never replaces
// one asking the owner, and one asking the owner with `assunto` (the lead) does not replace another subject's.
import { lerAgentes, PERSONAGENS, REVY } from "../agent/agents.mjs";
import { bancoPreguicoso, urlDoBanco } from "../common/database.mjs";
import { registrarAviso } from "./notices.mjs";
import { criarPush } from "./push.mjs";
import { noIdiomaDe, tx } from "../common/text.mjs";

export const NIVEIS = Object.freeze(["tudo", "precisa", "nada"]);
export const NIVEL_PADRAO = "precisa";
// The events that ask the owner: they go out under "When it needs you". The others (ready reply, live, finished routine) only under "Everything".
export const PEDEM_O_DONO = Object.freeze(["pergunta", "plano", "travou", "pr-pronta", "conferir", "deploy-falhou", "lead", "rotina-falhou", "interrompida", "github", "github-falhou"]);
// What the bell reads from state (site/public/notifications.js): does not go into estado/avisos.json, otherwise it shows twice.
export const SINO_PELO_ESTADO = Object.freeze(["pergunta", "plano", "pr-pronta", "travou", "lead"]);
// The short name of the event: it is what stays in the bell's "Antes:" when several notices of the same conversation become one item.
export const ROTULO_DO_EVENTO = Object.freeze({ pergunta: "Pergunta", plano: "Plano para aprovar", "pr-pronta": "PR pronta", travou: "Travou", conferir: "Conferir no ar", "no-ar": "No ar", "deploy-falhou": "Deploy falhou", resposta: "Respondeu", rotina: "Rotina", "rotina-falhou": "Rotina falhou", lead: "Lead", interrompida: "Resposta interrompida", github: "Novidade no GitHub", "github-falhou": "GitHub parado" });
export const JANELA_MS = 60_000;
// The ready chat reply: the push says the agent in the title and this in the body. The reply text never goes (locked screen).
export const RESPONDEU = "Respondeu. Toque para ler.";
// The reply the dashboard restart cut off (`interrompida` event): waits for the owner to tap Continue.
export const INTERROMPIDA = "O painel reiniciou no meio da resposta. Toque para continuar.";
const MAX_TITULO = 140;

// The failure of a request made by voice, after the call ended: asks the owner (passes "When it needs you").
export const VOZ_NAO_TERMINOU = "O pedido feito por voz não terminou. Toque para ver.";
const curto = (t, max = MAX_TITULO) => { const s = String(t ?? "").replace(/\s+/g, " ").trim(); return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s; };
const LINK_DO_PAINEL = /^\/(?!\/)[^\s\\]{0,300}$/;

// The notice's agent: name and character from the registry. No agent means Revy; a vanished agent or unreadable registry: "O agente".
export function quemAvisa(raiz, agente) {
  const id = agente ?? REVY;
  let a = null;
  try { a = lerAgentes(raiz)[id] ?? null; } catch { /* unreadable registry */ }
  const nome = typeof a?.nome === "string" && a.nome.trim() ? a.nome.trim() : tx("O agente");
  const personagem = PERSONAGENS.includes(a?.personagem) ? a.personagem : REVY;
  return { id, nome, personagem };
}

// The push body: the title is the agent name, the body what happened, the icon its face. The conversation text never goes
// (locked screen): only the short title the caller built.
export function formatoDoAviso(quem, { titulo, url, chave, tag = `agente-${chave}` }) {
  return { titulo: quem.nome, corpo: curto(tx(titulo)), url, tag, icone: `/characters/${quem.personagem}-face.png`, agente: quem.id };
}

// The "Notify me" level in the database (avisos_preferencias). Database down or without the migration: the default applies, and writing fails with 503.
export function preferenciasNoBanco(abrirBanco) {
  const q = async (sql, v) => (await abrirBanco()).consultar(sql, v);
  return {
    async ler(pessoa, agente) {
      try {
        const { rows } = await q("select nivel from avisos_preferencias where pessoa = $1 and agente = $2", [pessoa, agente ?? REVY]);
        return NIVEIS.includes(rows[0]?.nivel) ? rows[0].nivel : NIVEL_PADRAO;
      } catch { return NIVEL_PADRAO; }
    },
    async gravar(pessoa, agente, nivel) {
      if (!NIVEIS.includes(nivel)) throw Object.assign(new Error("Escolha tudo, precisa ou nada."), { status: 400 });
      try {
        await q("insert into avisos_preferencias (pessoa, agente, nivel) values ($1, $2, $3) on conflict (pessoa, agente) do update set nivel = excluded.nivel", [pessoa, agente ?? REVY, nivel]);
      } catch { throw Object.assign(new Error("Não consegui guardar agora. Tente de novo em instantes."), { status: 503 }); }
      return { nivel };
    },
  };
}

// Does the level let the event through?
export const passaNoNivel = (nivel, evento) => nivel === "tudo" || (nivel === "precisa" && PEDEM_O_DONO.includes(evento));

// The push tag: the conversation's (or the agent and event's) for what asks the owner, with `assunto` when there is one (one lead does not replace
// another's notice); the informative one has its own, so it never replaces on the locked screen a notice that asks the owner.
const ASSUNTO = /^[\w-]{1,60}$/;
export function tagDoAviso(chave, { pede, assunto = null }) {
  if (!pede) return `agente-${chave}-info`;
  return typeof assunto === "string" && ASSUNTO.test(assunto) ? `agente-${chave}-${assunto}` : `agente-${chave}`;
}

// The notice of a voice request that got ready (or failed) after the call ended. Voice is Revy's. The ready reply
// is `resposta` (only under "Everything"); the failure is `interrompida`, which asks the owner and passes by default.
export const avisoDaVoz = ({ pessoa, conversa, erro = null }) =>
  ({ pessoa, agente: null, evento: erro ? "interrompida" : "resposta", titulo: erro ? VOZ_NAO_TERMINOU : RESPONDEU, conversa });

/**
 * `push`: that of ops/operations/push.mjs (avisar, vendo). `preferencias`: { ler(pessoa, agente) }. `sino(dados)`: registrarAviso.
 * In `avisar`: `titulo` is the short line of the push and bell; `tituloDoPush` (optional) swaps only the push's (the locked screen);
 * `origem`: the chat where the task was born; whoever has it open does not receive the push either.
 * `texto` (optional) only in the bell, collapsed; `link` (dashboard path) replaces the conversation; `telegram()` is the caller's
 * usual send. `pedeODono` (optional; without it, the event counts) and `assunto` (optional, the lead) only order the window and
 * pick the tag: who passes the level is still the event.
 * `avisar` never throws and returns what went out: { telegram, sino, push } (push: 'saiu'; 'outros', when one device was seeing the conversation
 * and only the others received; 'junto'; 'nivel'; 'sem-pessoa').
 */
export function criarAvisoDeAgente({ raiz, push, preferencias, agora = () => Date.now(), janelaMs = JANELA_MS, relogio = { esperar: (fn, ms) => setTimeout(fn, ms), parar: (t) => clearTimeout(t) }, sino = (dados) => registrarAviso(raiz, dados), erro = (m) => console.error(m) }) {
  // `${pessoa}|${chave}` -> { ultimo, juntos: [notice], timer }
  const janelas = new Map();
  // `conversa`: the device showing it is left out at send time (also in the end-of-window summary).
  const mandar = async (pessoa, aviso, conversa) => {
    try { await push.avisar(pessoa, aviso, { agora: agora(), presenca: false, excetoVendo: conversa }); } catch (e) { erro(`aviso de agente: o push falhou: ${e?.message ?? e}`); }
  };
  const fechar = (chave) => {
    const j = janelas.get(chave);
    if (!j) return;
    j.timer = null;
    if (!j.juntos.length) { janelas.delete(chave); return; }
    // The summary shows the most important: what asks the owner before the informative; among equals, the most recent.
    const juntos = j.juntos.splice(0), mais = juntos.length - 1;
    const escolhido = juntos.reduce((a, b) => (b.pede || !a.pede ? b : a));
    const aviso = mais ? { ...escolhido.aviso, corpo: curto(`${escolhido.aviso.corpo} ${noIdiomaDe(escolhido.pessoa, () => (mais === 1 ? tx("E mais 1 aviso.") : tx`E mais ${mais} avisos.`))}`, 180) } : escolhido.aviso;
    j.ultimo = agora();
    j.timer = relogio.esperar(() => fechar(chave), janelaMs); j.timer?.unref?.();
    return mandar(escolhido.pessoa, aviso, escolhido.conversa);
  };

  async function avisar({ pessoa, agente = null, evento, titulo, tituloDoPush = null, texto = "", conversa = null, origem = null, link = null, noSino = false, telegram = null, pedeODono = null, assunto = null }) {
    const saida = { telegram: null, sino: false, push: null };
    // 1. The usual Telegram, first and without depending on the rest.
    if (typeof telegram === "function") {
      try { saida.telegram = await telegram(); } catch (e) { saida.telegram = { erro: String(e?.message ?? e) }; }
    }
    try {
      const quem = quemAvisa(raiz, agente);
      const url = typeof link === "string" && LINK_DO_PAINEL.test(link) ? link : conversa ? `/conversa?abrir=${encodeURIComponent(conversa)}` : "/conversa";
      const chave = conversa ?? `${quem.id}-${evento}`;
      const abertaPor = async (c) => { if (!pessoa || !c || typeof push.vendo !== "function") return false; try { return await push.vendo(pessoa, c, { agora: agora() }); } catch { return false; } };
      const vendo = await abertaPor(conversa);
      // Whoever is on the chat where the task was born (`origem`) already sees it there: the push leaves them out. The bell stays as is.
      const onde = conversa && origem ? [conversa, origem] : conversa;
      // 2. The bell: only the state events the bell does not read from elsewhere; a reply the person is already seeing does not stay there.
      if (noSino && !SINO_PELO_ESTADO.includes(evento) && !(vendo && evento === "resposta")) {
        saida.sino = Boolean(sino({ tipo: "agente", agente: quem.id, titulo: curto(titulo, 120), rotulo: ROTULO_DO_EVENTO[evento] ?? null, texto, agora: agora(), link: url, chave: `agente-${chave}` }));
      }
      // 3. The push.
      if (!pessoa) { saida.push = "sem-pessoa"; return saida; }
      const nivel = await preferencias.ler(pessoa, quem.id);
      if (!passaNoNivel(nivel, evento)) { saida.push = "nivel"; return saida; }
      const pede = typeof pedeODono === "boolean" ? pedeODono : PEDEM_O_DONO.includes(evento);
      const aviso = noIdiomaDe(pessoa, () => formatoDoAviso(quemAvisa(raiz, agente), { titulo: tituloDoPush || titulo, url, chave, tag: tagDoAviso(chave, { pede, assunto }) }));
      const id = `${pessoa}|${chave}`, j = janelas.get(id);
      if (j && agora() - j.ultimo < janelaMs) {
        j.juntos.push({ pessoa, aviso, conversa: onde, pede });
        if (!j.timer) { j.timer = relogio.esperar(() => fechar(id), Math.max(0, j.ultimo + janelaMs - agora())); j.timer?.unref?.(); }
        saida.push = "junto";
        return saida;
      }
      if (j?.timer) relogio.parar(j.timer);
      const nova = { ultimo: agora(), juntos: [], timer: null };
      janelas.set(id, nova);
      // The window closes by itself: with nothing grouped, it vanishes; with something, the summary goes out.
      nova.timer = relogio.esperar(() => fechar(id), janelaMs); nova.timer?.unref?.();
      await mandar(pessoa, aviso, onde);
      saida.push = vendo || await abertaPor(origem) ? "outros" : "saiu";
    } catch (e) {
      erro(`aviso de agente: ${e?.message ?? e}`);
    }
    return saida;
  }

  return { avisar, janelas };
}

// The agent notice of processes outside the dashboard (the routines timer, the Prospecting service): one per root and process, so the
// grouping window holds between calls. Without database (tests, installation without Postgres): null, and the caller goes on without push.
const doAmbiente = new Map();
export function avisoDoAmbiente(raiz, { env = process.env } = {}) {
  if (!raiz || !urlDoBanco({ raiz, env })) return null;
  if (!doAmbiente.has(raiz)) {
    const abrirBanco = bancoPreguicoso({ raiz, env });
    doAmbiente.set(raiz, criarAvisoDeAgente({ raiz, push: criarPush({ raiz, abrirBanco, env }), preferencias: preferenciasNoBanco(abrirBanco) }).avisar);
  }
  return doAmbiente.get(raiz);
}
