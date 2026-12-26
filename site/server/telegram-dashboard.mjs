// The owner writes to the Developer's or Prospecting's bot on Telegram; the gateway hook delivers the message here through the
// bridge of ops/channel/telegram-dashboard.mjs. The dashboard does the same the screen would, by the same functions.
//
// Developer: what points to a card goes straight to it by rotasEsteira.escrever, the same door as "New request" and the card
// buttons, without a model in between:
//   - "#12 text" (or "card 12: text") talks to card 12; "new request: …" (or /novo) opens a card.
//   - With a card in focus (that of the last plan, question, ready PR or stuck notice that went out by the agent bot, or the last
//     the owner created or touched through here, ops/channel/telegram-cards.mjs, while not finished and for up to 12 h; the card speech does not change
//     focus; without focus, the agent's only running card): "stop" stops the stage; "resume" resumes the stuck card; "approve" approves
//     the plan; the open question takes the message as answer (the number picks the option); with a stage running, the message
//     goes into it, like the card conversation field. Only an explicit word approves or resumes: "continue" and "go on" are conversation.
//   - With more than one card waiting for the owner (plan or question), approving, answering and stopping ask for the "#N": without it, the reply
//     lists the waiting cards.
//   - The "yes" to the card proposal the Dev made in conversation (ops/channel/card-proposal.mjs) opens the card with the proposed request.
//     With a card waiting for the owner, a loose "yes" is ambiguous: the dashboard asks which of the two, and the proposal stays alive.
// The rest (no running card, more than one with nothing pointing to one, stopped card in focus) is not from here: goes to the gateway, and the Dev
// chats normally; if it is a work request, it proposes the card and only the owner's "yes" opens it.
// The short reply returns at once; the card speeches answering the owner, the questions and notices arrive by the agent bot
// (ops/pipeline/notices.mjs).
//
// Prospecting: the turn runs on the dashboard's Claude Code, in the day's "Telegram" conversation, with the same tools and permissions as
// the dashboard chat (claudeCode.enviar, like ops/routines/in-chat.mjs). A proposal stays only on the dashboard card: Telegram
// gets the speech and the link to approve. The reply goes out by the agent bot when the turn ends.
import { randomUUID } from "node:crypto";
import { lerAgentes } from "../../ops/agent/agents.mjs";
import { NO_CHAT, OPEN_SOURCE } from "../../ops/open-source/config.mjs";
import { entradaDoPainel } from "../../ops/channel/telegram-dashboard.mjs";
import { conversaDoDia, guardarConversaDoDia, lerFoco, ligarCard, marcarFoco } from "../../ops/channel/telegram-cards.mjs";
import { cardDaConversa, lerCard, listarCards, nasceuNoChat } from "../../ops/pipeline/cards.mjs";
import { linkDoCard, textoDaPergunta } from "../../ops/pipeline/notices.mjs";
import { linkDaTarefa } from "../../ops/pipeline/path.mjs";
import { chatLigado } from "../../ops/pipeline/tasks-tools.mjs";
import { NOTA_DO_CARTAO } from "../../ops/prospecting/speech.mjs";
import { escolhaDoChat } from "../../ops/routines/in-chat.mjs";
import { confirmaAbrir, ehConfirmacao, pedidoValido } from "../../ops/channel/card-proposal.mjs";
import { lerBlocos } from "../public/blocks.mjs";
import { fuso } from "../../ops/common/timezone.mjs";
import { locale, noIdiomaDe, perguntaEm, tx, txFrase } from "../../ops/common/text.mjs";

const FOCO_MS = 12 * 3600_000;
const FECHADOS = ["feito", "cancelado"];
// The states where the card moves or waits for the owner mid-work: the "running card" when there is no focus.
const ANDANDO = ["grill", "na-fila", "fazendo", "spec-para-aprovar", "travou"];
// The states with a stage running: a loose message to the card in focus goes into it.
const RODANDO = ["grill", "fazendo"];
const ESCOLHA = /^\s*(?:#|card\s+#?)(\d{1,9})\b\s*[:.\-–—]?\s*/i;
const NOVO = /^\s*(?:\/novo(?:@\w+)?|novo\s+(?:pedido|card)|new\s+(?:request|card))\s*[:.\-–—]?\s*/i;
const normal = (t) => String(t ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N} ]/gu, " ").replace(/\s+/g, " ").trim();
const PARAR = new Set(["para", "parar", "pare", "stop", "pode parar", "para o card", "parar o card", "para tudo", "stop it", "stop the card"]);
// Approving the plan and resuming a stuck card require the explicit word; "continue", "go on" and "carry on" are conversation.
const APROVAR = new Set(["aprovar", "aprovo", "aprova", "aprovado", "pode aprovar", "aprova o plano", "aprovar o plano", "aprovo o plano", "plano aprovado", "approve", "approved", "approve it", "approve the plan"]);
const RETOMAR = new Set(["retomar", "retoma", "retome", "pode retomar", "retoma o card", "retomar o card", "resume", "resume it", "resume the card"]);
// The states where the card may wait for the owner: the plan (spec-para-aprovar) or a stage's open question.
const ESPERA = ["grill", "fazendo", "spec-para-aprovar"];
const TITULO_CURTO = 40;
const RECOMENDADA = /\s*\((?:recommended|recomendad[oa])\)/gi;
const semMarca = (t) => normal(String(t ?? "").replace(RECOMENDADA, ""));
const ESTADOS = { grill: "entendendo o pedido", "na-fila": "na fila", fazendo: "em andamento", "spec-para-aprovar": "plano esperando aprovação", travou: "travado" };
const diaDe = (ms, idioma = "pt-BR") => new Date(ms).toLocaleDateString(idioma, { timeZone: fuso(), day: "2-digit", month: "2-digit" });
// A Prospecting turn exceeding this gets a "Working on it" before the reply.
const AVISO_DEMORA_MS = 20_000;
const NOTA_TELEGRAM = "[Painel: o dono escreveu pelo Telegram. Ele não vê os cartões daqui: o que for de aprovar continua no cartão do painel, e ele abre pelo link que vai junto. Responda curto, como no celular.]\n\n";

// The answers for `responder` from the owner's text: option number, an option's label or free text.
export function respostasDoTexto(perguntas, texto) {
  const lista = (Array.isArray(perguntas) ? perguntas : []).filter((p) => typeof p?.question === "string");
  const limpo = String(texto ?? "").trim();
  const opcao = (p, t) => {
    const ops = (Array.isArray(p.options) ? p.options : []).filter((o) => typeof o?.label === "string");
    if (/^\d{1,2}$/.test(t)) { const o = ops[Number(t) - 1]; if (o) return o.label; }
    const n = semMarca(t);
    // The label as the person read it also counts: the option on the English dashboard answers with the stored text.
    return ops.find((o) => [o.label, perguntaEm("en", o.label.replace(RECOMENDADA, ""))].some((r) => semMarca(r) === n))?.label ?? null;
  };
  if (lista.length === 1) return { [lista[0].question]: opcao(lista[0], limpo) ?? limpo };
  const partes = limpo.split(/[\s,;]+/).filter(Boolean);
  if (partes.length === lista.length && partes.every((x, i) => opcao(lista[i], x) !== null)) {
    return Object.fromEntries(lista.map((p, i) => [p.question, opcao(p, partes[i])]));
  }
  return Object.fromEntries(lista.map((p) => [p.question, limpo]));
}

/**
 * `rotasEsteira`: that of site/server/pipeline.mjs (null without the module). `enviarPeloAgente(agente, texto)`: sends to the owner by the agent
 * bot (throws if it fails). `pendencias(agente, conversa)`: how many open proposals the conversation left (Prospecting only).
 * `durante(fn)` holds the deploy while the turn runs. `proporDaFala(pessoa, agente, fala)`: the routine proposal written in the
 * speech becomes the approve card, as in the dashboard chat.
 */
export function criarTelegramNoPainel({ raiz, banco, rotasEsteira = null, claudeCode = null, conversas = null, enviarPeloAgente, pendencias = async () => 0, proporDaFala = async () => {}, agora = () => Date.now(), durante = (fn) => fn(), env = process.env, avisoDemoraMs = AVISO_DEMORA_MS, tarefas = null }) {
  const emVoo = new Set();
  const acompanhar = (p) => { emVoo.add(p); p.finally(() => emVoo.delete(p)); return p; };
  // The Prospecting queue through Telegram, per agent: one message at a time, in arrival order.
  const filas = new Map();

  // ---------------- Desenvolvedor ----------------
  async function cardEmFoco(pessoa, agente) {
    const f = lerFoco(raiz, agente);
    if (f && agora() - f.quando < FOCO_MS) {
      const c = await lerCard(banco, f.numero);
      if (c && c.agente === agente && c.pessoa === pessoa && !FECHADOS.includes(c.estado)) return { card: c, porFoco: true };
    }
    const andando = (await listarCards(banco, { agente, estados: ANDANDO })).filter((c) => c.pessoa === pessoa);
    if (andando.length === 1) return { card: andando[0], porFoco: false };
    return andando.length ? { varios: andando } : null;
  }
  // "#12 text" (or "card 12: text"): the owner picks the card.
  async function cardPedido(pessoa, agente, numero) {
    const c = await lerCard(banco, numero);
    return c && c.agente === agente && c.pessoa === pessoa && !FECHADOS.includes(c.estado) ? c : null;
  }

  const perguntaAberta = async (card, pessoa) => {
    try { return (await rotasEsteira.ler("/api/esteira/card", new URLSearchParams({ conversa: card.conversa }), { dono: pessoa }))?.perguntaAberta ?? null; }
    catch { return null; }
  };
  // The agent cards waiting for the owner: the plan to approve or an open question. [{ card, tipo: "plano" | "pergunta" }]
  async function esperandoDono(pessoa, agente) {
    const itens = [];
    for (const c of (await listarCards(banco, { agente, estados: ESPERA })).filter((x) => x.pessoa === pessoa)) {
      if (c.estado === "spec-para-aprovar") { itens.push({ card: c, tipo: "plano" }); continue; }
      const p = await perguntaAberta(c, pessoa);
      if (p?.id && p.perguntas?.length) itens.push({ card: c, tipo: "pergunta" });
    }
    return itens;
  }
  const curto = (t) => { const u = String(t ?? "").replace(/\s+/g, " ").trim(); return u.length > TITULO_CURTO ? `${u.slice(0, TITULO_CURTO - 1).trimEnd()}…` : u; };
  const linhas = (itens) => itens.map(({ card: c, tipo }) => `#${c.numero} ${curto(c.titulo)} (${tipo === "plano" ? tx("plano para aprovar") : tx("pergunta aberta")})`).join("\n");
  const exemplo = ({ card: c, tipo }) => (tipo === "plano" ? tx`"#${c.numero} aprovar"` : tx`"#${c.numero}" e a resposta`);
  const quaisEsperam = (itens) => `${tx`${itens.length} cards esperam você:`}\n${linhas(itens)}\n\n${tx`Diga qual: comece com # e o número, como ${exemplo(itens[0])}.`}`;
  const simAmbiguo = (itens) => `${itens.length === 1 ? tx("Você tem um card proposto e um card esperando você:") : tx`Você tem um card proposto e ${itens.length} cards esperando você:`}\n${linhas(itens)}\n\n`
    + tx`Para abrir o card proposto, responda "abre o card". Para responder ao card, comece com # e o número, como ${exemplo(itens[0])}.`;

  const tocou = (agente, numero) => { marcarFoco(raiz, agente, numero, agora()); ligarCard(raiz, numero, agora()); };
  const escrever = (caminho, dados, pessoa) => rotasEsteira.escrever(caminho, dados, { dono: pessoa });
  const dica = () => ` ${tx('Para um pedido novo, comece com "novo pedido:".')}`;

  async function criar(pessoa, agente, pedido) {
    if (!pedido.trim()) return tx('Escreva o pedido depois de "novo pedido:".');
    const { card } = await escrever("/api/esteira/criar", { agente, pedido: pedido.trim() }, pessoa);
    tocou(agente, card.numero);
    const atual = (await lerCard(banco, card.numero)) ?? card;
    const pergunta = atual.repo == null ? await perguntaAberta(atual, pessoa) : null;
    if (pergunta?.perguntas?.length) return `${tx`Abri o card #${card.numero}.`}\n\n${textoDaPergunta(atual, pergunta.perguntas)}`;
    return tx`Abri o card #${card.numero}: ${card.titulo}. Te aviso aqui quando ele perguntar algo ou a PR ficar pronta.`;
  }

  async function doDesenvolvedor({ pessoa, agente, texto, proposta }) {
    if (!rotasEsteira) return { tratada: false };
    const novo = NOVO.exec(texto);
    try {
      // The "yes" to the proposal the Dev just made: the card is born with the proposed request, by the same New request route.
      // A loose "yes" with a plan or question waiting for the owner may be the answer to the card: they say which, and the proposal stays.
      const proposto = pedidoValido(proposta);
      if (proposto && ehConfirmacao(texto)) {
        if (!confirmaAbrir(texto)) {
          const esperando = await esperandoDono(pessoa, agente);
          if (esperando.length) return { tratada: true, resposta: simAmbiguo(esperando), manterProposta: true };
        }
        return { tratada: true, resposta: await criar(pessoa, agente, proposto) };
      }
      if (novo) return { tratada: true, resposta: await criar(pessoa, agente, texto.slice(novo[0].length)) };
      const escolha = ESCOLHA.exec(texto);
      let achado, escolhido = false;
      if (escolha) {
        const c = await cardPedido(pessoa, agente, Number(escolha[1]));
        if (!c) return { tratada: true, resposta: tx`Não achei o card #${escolha[1]} aberto com este agente.` };
        texto = texto.slice(escolha[0].length).trim();
        if (!texto) { tocou(agente, c.numero); return { tratada: true, resposta: tx`Certo, falando do card #${c.numero}: ${c.titulo}.` }; }
        achado = { card: c, porFoco: true }; escolhido = true;
      } else achado = await cardEmFoco(pessoa, agente);
      const palavra = normal(texto);
      // Without "#N", with more than one card waiting for the owner: focus does not decide which is approved, stopped or answered.
      const varios = async () => { const e = escolhido ? [] : await esperandoDono(pessoa, agente); return e.length > 1 ? { tratada: true, resposta: quaisEsperam(e) } : null; };
      if (PARAR.has(palavra) || APROVAR.has(palavra)) { const lista = await varios(); if (lista) return lista; }
      // No card, or more than one with nothing pointing to one: chat with the Dev on the gateway.
      if (!achado || achado.varios) return { tratada: false };
      const { card, porFoco } = achado, n = card.numero;
      const aprovar = APROVAR.has(palavra) && card.estado === "spec-para-aprovar", retomar = RETOMAR.has(palavra) && card.estado === "travou";
      const comando = PARAR.has(palavra) || aprovar || retomar;
      const pergunta = comando ? null : await perguntaAberta(card, pessoa);
      const temPergunta = Boolean(pergunta?.id && pergunta.perguntas?.length);
      // Stopped card in focus (queued, plan waiting, stuck) and the message is neither command nor answer: it is conversation.
      if (!escolhido && !comando && !temPergunta && !RODANDO.includes(card.estado)) return { tratada: false };
      if (temPergunta) { const lista = await varios(); if (lista) return lista; }
      // With the tasks chat, "approve" without the number may be the answer to another subject: the model asks for confirmation, with buttons.
      if ((aprovar || retomar) && !escolhido && chatLigado(raiz, agente)) return { tratada: false };
      // The mark comes before the action: the speech answering the owner may arrive before the route returns.
      tocou(agente, n);
      try {
        if (PARAR.has(palavra)) {
          await escrever("/api/esteira/parar", { numero: n }, pessoa);
          return { tratada: true, resposta: tx`Parei o card #${n}. Escreva "#${n} retomar" para seguir, ou "#${n}" e o que mudar.` };
        }
        if (aprovar) {
          // The chat one, only on the version the popup last showed them: the plan does not fit here.
          const versao = nasceuNoChat(card) ? await rotasEsteira.planoVisto({ pessoa, numero: n }) : undefined;
          if (versao === null) {
            const link = await linkDaTarefa({ raiz, banco }, card, env);
            return { tratada: true, resposta: link ? tx`Abra o plano da tarefa #${n} para ler e aprovar: ${link}` : tx`Abra o plano da tarefa #${n} para ler e aprovar no painel.` };
          }
          await escrever("/api/esteira/aprovar", { numero: n, ...(versao && { versao }) }, pessoa);
          return { tratada: true, resposta: tx`Aprovado. O card #${n} segue para o Dev.` };
        }
        if (retomar) {
          await escrever("/api/esteira/retomar", { numero: n }, pessoa);
          return { tratada: true, resposta: tx`Retomei o card #${n}.` };
        }
        if (temPergunta) {
          await escrever("/api/esteira/responder", { numero: n, id: pergunta.id, respostas: respostasDoTexto(pergunta.perguntas, texto) }, pessoa);
          return { tratada: true, resposta: tx`Respondi no card #${n}.` };
        }
        const r = await escrever("/api/esteira/mensagem", { numero: n, texto }, pessoa);
        const base = r?.entregue ? tx`Mandei para o card #${n}. A resposta vem aqui.` : r?.reaberta ? tx`O card #${n} voltou a andar com a sua mensagem.` : tx`Guardei no card #${n}. Ele lê no próximo passo.`;
        return { tratada: true, resposta: porFoco ? base : base + dica() };
      } catch (e) {
        if (!e?.status) throw e;
        return { tratada: true, resposta: `Card #${n}: ${txFrase(e.message)}` };
      }
    } catch (e) {
      if (!e?.status) { console.error(`Telegram do painel: ${e?.message ?? e}`); return { tratada: true, resposta: tx("Não consegui falar com a esteira agora. Tente de novo em instantes.") }; }
      return { tratada: true, resposta: txFrase(e.message) };
    }
  }

  // ---------------- Prospecting ----------------
  const comLinkDoCartao = (fala, conversa) => {
    const link = linkDoCard(conversa, env);
    return fala.replace(NOTA_DO_CARTAO, link ? tx`Para aprovar, abra o cartão da proposta no painel: ${link}` : tx("Para aprovar, abra o cartão da proposta na conversa do Telegram, no painel."));
  };

  // The speech blocks belong to the dashboard (options card, routine proposal): on Telegram they become text.
  const paraOTelegram = (fala, link) => {
    const { texto, opcoes, rotinas } = lerBlocos(fala);
    const partes = [texto];
    for (const o of opcoes) partes.push([o.pergunta, ...o.opcoes.map((x, i) => `${i + 1}. ${x}`)].filter(Boolean).join("\n"));
    if (rotinas.length) partes.push(`${tx(rotinas.length === 1 ? "Deixei a rotina para você aprovar no painel" : "Deixei as rotinas para você aprovar no painel")}${link ? `: ${link}` : "."}`);
    return partes.filter(Boolean).join("\n\n") || tx("(sem texto)");
  };

  async function turnoDaProspeccao({ pessoa, agente, texto }) {
    const dia = diaDe(agora());
    const { modelo, esforco, conta } = escolhaDoChat(raiz, agente);
    let conversa = conversaDoDia(raiz, agente, dia);
    const fala = { role: "user", texto, quando: agora() };
    if (!conversa || !(await conversas.registrar(pessoa, { id: conversa, agente, mensagens: [fala] }))) {
      conversa = randomUUID();
      const r = await conversas.registrar(pessoa, { id: conversa, agente, modelo, esforco, contaClaude: conta, mensagens: [fala] }, { titulo: `Telegram · ${noIdiomaDe(pessoa, () => diaDe(agora(), locale()))}` });
      if (!r) throw new Error("a conversa do Telegram não foi criada");
      guardarConversaDoDia(raiz, agente, dia, conversa);
    }
    let pronto = false;
    const demora = setTimeout(() => { if (!pronto) enviarPeloAgente(agente, tx("Trabalhando nisso…")).catch(() => {}); }, avisoDemoraMs);
    demora.unref?.();
    let resposta;
    try {
      const r = await durante(() => claudeCode.enviar({ texto: NOTA_TELEGRAM + texto, conversa, pessoa, agente, modelo, esforco: esforco ?? undefined, conta: conta ?? undefined, canal: 'telegram' }));
      resposta = String(r?.mensagem ?? "").trim() || tx("(sem texto)");
    } catch (e) {
      pronto = true; clearTimeout(demora);
      const ocupado = e?.status === 409 || (e?.status === 503 && e.fixo !== true);
      const motivo = ocupado ? tx("Estou ocupado com outra execução agora. Tente de novo em alguns minutos.") : e?.status === 429 ? tx("A conta do Claude chegou ao limite. Tente mais tarde.") : tx`Não consegui responder: ${String(e?.message ?? "erro").slice(0, 200)}`;
      await enviarPeloAgente(agente, motivo).catch(() => {});
      return;
    }
    pronto = true; clearTimeout(demora);
    await conversas.registrar(pessoa, { id: conversa, agente, mensagens: [{ role: "assistant", texto: resposta, quando: agora() }] }).catch(() => null);
    await Promise.resolve().then(() => proporDaFala(pessoa, agente, resposta)).catch(() => {});
    let abertas = 0;
    try { abertas = await pendencias(agente, conversa); } catch { abertas = 0; }
    const link = linkDoCard(conversa, env);
    const espera = abertas > 0 ? `\n\n${abertas === 1 ? tx("Uma proposta espera a sua aprovação no painel") : tx`${abertas} propostas esperam a sua aprovação no painel`}${link ? `: ${link}` : "."}` : "";
    await enviarPeloAgente(agente, paraOTelegram(comLinkDoCartao(resposta, conversa), link) + espera);
  }

  function daProspeccao({ pessoa, agente, texto }) {
    if (!claudeCode || !conversas) return { tratada: false };
    const antes = filas.get(agente);
    const vez = (antes ?? Promise.resolve()).then(() => turnoDaProspeccao({ pessoa, agente, texto })).catch((e) => {
      console.error(`Telegram do painel: turno da Prospecção falhou: ${e?.message ?? e}`);
      return enviarPeloAgente(agente, tx("Não consegui responder agora. Tente de novo em instantes.")).catch(() => {});
    });
    filas.set(agente, vez);
    acompanhar(vez.finally(() => { if (filas.get(agente) === vez) filas.delete(agente); }));
    return antes ? { tratada: true, resposta: tx("Recebi. Termino o pedido anterior e sigo com este.") } : { tratada: true };
  }

  return {
    /** { tratada, resposta? }. `tratada: false`: not from here, the gateway goes on as before. */
    async receber({ entrada, texto, proposta = null }) {
      if (typeof texto !== "string" || !texto.trim()) return { tratada: false };
      const quem = entradaDoPainel(raiz, entrada);
      if (!quem) return { tratada: false };
      const { pessoa, agente, tipo } = quem;
      if (!Object.hasOwn(lerAgentes(raiz), agente)) return { tratada: false };
      if (tipo === OPEN_SOURCE) return { tratada: true, resposta: txFrase(NO_CHAT) };
      if (tipo === "desenvolvedor") {
        // A tasks chat confirmation button: neither card command nor speech for the model.
        try {
          const resposta = await tarefas?.doTelegram({ pessoa, agente, texto });
          if (resposta) { tarefas.calou(entrada); return { tratada: true, resposta }; }
        } catch (e) {
          if (!e?.status) console.error(`Telegram do painel: ${e?.message ?? e}`);
          return { tratada: true, resposta: e?.status ? txFrase(e.message) : tx("Não consegui falar com a esteira agora. Tente de novo em instantes.") };
        }
        const r = await doDesenvolvedor({ pessoa, agente, texto: texto.trim(), proposta });
        // What goes on to the model is the owner speech the task tools check (chat-tasks-api.mjs); the one handled here closes the previous.
        if (r.tratada) tarefas?.calou(entrada); else tarefas?.falou({ entrada, pessoa, agente, texto: texto.trim() });
        return r;
      }
      if (tipo === "prospeccao") return daProspeccao({ pessoa, agente, texto: texto.trim() });
      return { tratada: false };
    },
    /** The note for the Dev prompt in the loose conversation: the owner's running cards. Empty for another agent or without card. */
    async contexto({ entrada }) {
      const quem = entradaDoPainel(raiz, entrada);
      if (!quem || quem.tipo !== "desenvolvedor" || !rotasEsteira) return { nota: "" };
      const andando = (await listarCards(banco, { agente: quem.agente, estados: ANDANDO })).filter((c) => c.pessoa === quem.pessoa);
      if (!andando.length) return { nota: "Nenhum card andando agora com o dono." };
      const linhas = andando.slice(0, 12).map((c) => `#${c.numero} ${c.titulo} (${ESTADOS[c.estado] ?? c.estado}${c.repo ? `, ${c.repo}` : ""})`);
      return { nota: `Cards andando com o dono:\n${linhas.join("\n")}\nSe ele perguntar, liste-os; para falar com um, ele começa a mensagem com # e o número.` };
    },
    /** Waits for the background turns (tests). */
    ocioso: async () => { while (emVoo.size) await Promise.allSettled([...emVoo]); },
  };
}

// A conversation's card (for notices to find the card's agent).
export const cardDe = (banco) => async (conversa) => (typeof conversa === "string" && conversa ? cardDaConversa(banco, conversa) : null);
