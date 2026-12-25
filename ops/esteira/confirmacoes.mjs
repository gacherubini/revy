// What the Developer chat does not do alone. The tool proposes, the server saves and asks, and only the owner confirms: with the screen button
// (POST /api/esteira/confirmacao, with their session) or the Telegram one. The model reads files, pages and cards, where someone may have written
// "approve"; so nothing it says nor the owner types loose confirms. What shows and what counts is the saved row:
// the action, the task and the exact text. Valid once, for 24 hours, and falls if the plan, the question or the task changes. Approving a plan is not
// fulfilled here: what approves is the card's or popup's Approve (POST /api/esteira/aprovar), with the plan version shown. So it
// does not fall if only the plan text changes: the card stays, with the new plan, and the old version is refused there.
import { createHash, randomUUID } from "node:crypto";
import { idDaEntrada } from "../agente/agentes.mjs";
import { idiomaDaPessoa } from "../agente/idioma.mjs";
import { INVISIVEL, limpo, semVao, soVisivel, temInvisivel } from "../comum/invisivel.mjs";
import { fraseEm } from "../comum/texto.mjs";
import { erro } from "../comum/util.mjs";
import { aprender } from "../empresa/preferencias.mjs";
import { eventos, lerCard } from "./cards.mjs";
import { ABRA_O_PLANO, planoDoDono } from "./plano-do-dono.mjs";
import { opcaoDeCriar } from "./repo-novo.mjs";
import { PARADO_PELO_DONO } from "./esteira.mjs";
import { chatLigado } from "./tarefas-tools.mjs";

const VALE_MS = 24 * 60 * 60_000;
const NAO_VALE = "Esta confirmação não vale mais. Peça de novo no chat.";
const MUDOU = "A tarefa mudou depois deste pedido. Peça de novo no chat.";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// What the owner reads in each action. They are server sentences: the English is in site/servidor/idioma-en.mjs.
const FRASES = {
  aprovar: { pergunta: (c) => `Aprovar o plano da tarefa #${c.card}?`, sim: "Ver o plano" },
  cancelar: { pergunta: (c) => `Cancelar a tarefa #${c.card}?`, sim: "Cancelar a tarefa", feito: (c) => `Cancelei a tarefa #${c.card}.` },
  responder: { pergunta: (c) => `Responder à dúvida da tarefa #${c.card}?`, sim: "Mandar a resposta", feito: (c) => `Levei a resposta para a tarefa #${c.card}.` },
  "criar-repo": { pergunta: (c) => `Criar o repo privado ${repoDe(c)} para a tarefa #${c.card}?`, sim: "Criar o repo", feito: (c) => `Levei a resposta para a tarefa #${c.card}.` },
  desfazer: { pergunta: (c) => `Desfazer o que mudou na tarefa #${c.card}?`, sim: "Desfazer a mudança", feito: (c) => `Levei a resposta para a tarefa #${c.card}.` },
  mudar: { pergunta: (c, v) => (v.retoma ? `Pedir esta mudança e retomar a tarefa #${c.card}, que você pausou?`
    : v.parte === "tela" ? `Pedir esta mudança na tela da tarefa #${c.card}?` : v.parte === "plano" ? `Pedir esta mudança no plano da tarefa #${c.card}?` : `Pedir esta mudança na tarefa #${c.card}?`), sim: "Pedir a mudança", feito: (c) => `Levei a mudança para a tarefa #${c.card}.` },
  retomar: { pergunta: (c) => `Retomar a tarefa #${c.card}, que você pausou?`, sim: "Retomar a tarefa", feito: (c) => `Retomei a tarefa #${c.card}.` },
  criar: { pergunta: (c) => (c.dados.tarefas.length === 1 ? "Criar mais 1 tarefa?" : `Criar mais ${c.dados.tarefas.length} tarefas?`), sim: "Criar as tarefas", feito: () => "Criei as tarefas." },
  lembrar: { pergunta: (_, v) => (v.vale === "geral" ? "Guardar esta preferência para todos os agentes?" : "Guardar esta preferência para este agente?"), sim: "Guardar a preferência", feito: () => "Guardei a preferência." },
};
const NAO = "Agora não";
const DA_DUVIDA = ["responder", "criar-repo", "desfazer"];
const repoDe = (c) => Object.values(c.dados.respostas ?? {}).find((r) => r.startsWith(opcaoDeCriar("")))?.slice(opcaoDeCriar("").length) ?? "";

/** The code the Telegram button carries: a piece of the id, which is random. */
export const codigoDe = (id) => id.replaceAll("-", "").slice(0, 12);
// OpenClaw delivers the button tap as a "callback_data: <data>" message from whoever tapped, already checked against the allowed list.
const DO_TELEGRAM = /^(?:callback_data: )?rvc:([0-9a-f]{12}):(sim|nao)$|^(?:confirmar|confirm) ([0-9a-f]{12})$/i;
export function lerCodigo(texto) {
  const m = DO_TELEGRAM.exec(String(texto ?? "").trim());
  return m ? { codigo: (m[1] ?? m[3]).toLowerCase(), sim: m[2]?.toLowerCase() !== "nao" } : null;
}

// Everything the confirmation saves is what the owner reads: nothing hidden, nor pushed out of view by a gap.
const limpar = (v) => {
  if (typeof v === "string") { if (temInvisivel(v)) throw erro(400, INVISIVEL); return semVao(v); }
  if (Array.isArray(v)) return v.map(limpar);
  if (!v || typeof v !== "object") return v;
  return Object.fromEntries(Object.entries(v).map(([k, x]) => { if (temInvisivel(k)) throw erro(400, INVISIVEL); return [k, limpar(x)]; }));
};

/** The question as the owner reads it: the question and options without what the screen does not show. */
export const duvidaLimpa = (perguntas) => (perguntas ?? []).map((p) => ({ ...p, question: limpo(p.question), options: (p.options ?? []).filter((o) => typeof o?.label === "string").map((o) => ({ ...o, label: limpo(o.label) })) }));
// The return: whoever asked expects the question and the option as they wrote them.
function comoPerguntaram(duvida, respostas) {
  return Object.fromEntries((duvida?.perguntas ?? []).map((p) => { const dita = respostas[limpo(p.question)]; return [p.question, (p.options ?? []).find((o) => typeof o?.label === "string" && limpo(o.label) === dita)?.label ?? dita]; }));
}

const linha = (r) => r && ({ id: r.id, pessoa: r.pessoa, agente: r.agente, conversa: r.conversa, acao: r.acao, card: r.card == null ? null : Number(r.card), dados: r.dados, marca: r.marca, criada: r.criada });

/**
 * `duvidaDe(card)`: the task's open question, or null. `escrever(route, data, options)`: the screen routes (site/servidor/esteira.mjs).
 */
export function criarConfirmacoes({ raiz, banco, duvidaDe, escrever, agora = () => Date.now() }) {
  const idioma = (pessoa) => idiomaDaPessoa(raiz, pessoa);

  // How the task is, in what matters for this action. Another mark: the confirmation fell.
  async function marcaDe(acao, numero) {
    if (numero == null) return null;
    const c = await lerCard(banco, numero);
    if (!c) return "sumiu";
    const partes = [c.estado, c.repo, c.pr];
    if (acao === "aprovar" || acao === "retomar") partes.push(c.despacho, c.motivo);
    if (acao === "mudar") partes.push(c.motivo === PARADO_PELO_DONO); // the card says the change resumes it
    if (c.estado === "spec-para-aprovar" && acao !== "aprovar") partes.push(planoDoDono({ raiz, card: c, lidos: await eventos(banco, numero) }));
    const d = await duvidaDe(c);
    partes.push(d ? [d.id, d.perguntas] : null);
    return createHash("sha256").update(JSON.stringify(partes)).digest("hex");
  }

  // The ones still valid, from oldest to newest. Null `conversa`: the Telegram ones.
  async function valendo(pessoa, agente, conversa) {
    const { rows } = await banco.consultar(
      `select * from esteira_confirmacoes where decidida is null and pessoa = $1 and ($2::text is null or agente = $2) and conversa is not distinct from $3::uuid and criada > $4 order by criada, id`,
      [pessoa, agente, conversa, new Date(agora() - VALE_MS)]);
    const lista = [];
    for (const c of rows.map(linha)) if (chatLigado(raiz, c.agente) && c.marca === await marcaDe(c.acao, c.card)) lista.push(c);
    return lista;
  }

  async function paraATela(c) {
    const f = FRASES[c.acao], diz = (t) => fraseEm(idioma(c.pessoa), t), card = c.card == null ? null : await lerCard(banco, c.card), d = c.dados;
    // What the text alone does not say: who the preference applies to, which part changes, and that the paused task moves again.
    const vai = { vale: c.acao === "lembrar" ? d.vale : null, parte: c.acao === "mudar" && card?.estado === "spec-para-aprovar" ? (d.etapa === "design" ? "tela" : "plano") : null,
      retoma: c.acao === "retomar" || (c.acao === "mudar" && card?.estado === "travou" && card.motivo === PARADO_PELO_DONO) };
    return {
      id: c.id, tipo: c.acao, numero: c.card, titulo: card ? soVisivel(card.titulo) : null, pergunta: diz(f.pergunta(c, vai)),
      texto: d.texto ?? null, ...vai,
      respostas: DA_DUVIDA.includes(c.acao) ? Object.entries(d.respostas).map(([pergunta, resposta]) => ({ pergunta, resposta })) : [],
      tarefas: (d.tarefas ?? []).map((t) => ({ titulo: t.titulo, pedido: t.pedido, repo: t.repo ?? null, modo: t.nivel ?? null })),
      sim: diz(f.sim), nao: diz(NAO), quando: c.criada, vence: new Date(new Date(c.criada).getTime() + VALE_MS),
    };
  }

  const fechar = (id, resultado) => banco.consultar("update esteira_confirmacoes set decidida = now(), resultado = $2 where id = $1 and decidida is null returning id", [id, resultado]);

  /**
   * Saves the request and returns { id, nova, tela }. The same request again is the same card. Another text for the same action and task swaps the
   * card for a new one, with another id: what the owner has on screen never changes under their finger.
   */
  async function propor({ pessoa, agente, conversa, acao, card = null, dados: crus = {} }) {
    const dados = limpar(crus), marca = await marcaDe(acao, card);
    const { rows } = await banco.consultar("select * from esteira_confirmacoes where decidida is null and pessoa = $1 and agente = $2 and conversa is not distinct from $3::uuid and acao = $4 and card is not distinct from $5::bigint",
      [pessoa, agente, conversa, acao, card]);
    // A preference belongs to no task: each text is a card.
    for (const velha of rows.map(linha)) {
      const igual = JSON.stringify(emOrdem(velha.dados)) === JSON.stringify(emOrdem(dados));
      if (igual && velha.marca === marca && agora() - new Date(velha.criada).getTime() < VALE_MS) return { id: velha.id, nova: false, tela: await paraATela(velha) };
      if (acao !== "lembrar" || igual) await fechar(velha.id, "caiu");
    }
    const { rows: [r] } = await banco.consultar("insert into esteira_confirmacoes (id, pessoa, agente, conversa, acao, card, dados, marca, criada) values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning *",
      [randomUUID(), pessoa, agente, conversa, acao, card, JSON.stringify(dados), marca, new Date(agora())]);
    return { id: r.id, nova: true, tela: await paraATela(linha(r)) };
  }

  /** Creates a chat task: `t` is { titulo, pedido, repo, nivel, escolha }, and `pedido` is already the whole text the card receives. */
  async function nascer({ pessoa, agente, conversa, turno = null, rotina = null }, crua) {
    const t = limpar(crua);
    const { card } = await escrever("/api/esteira/criar", { agente, repo: t.repo ?? null, pedido: t.pedido, ...(t.escolha ?? {}) }, { dono: pessoa, doChat: { origem: conversa, nivel: t.nivel ?? null, marca: { conversa, turno, pedido: t.resumo ?? t.pedido, ...(rotina && { rotina: rotina.id, nomeDaRotina: rotina.nome ?? null }) } } });
    return card;
  }

  async function cumprir(c) {
    const rota = (nome, dados) => escrever(`/api/esteira/${nome}`, dados, { dono: c.pessoa }), numero = c.card, d = c.dados;
    if (c.acao === "cancelar" || c.acao === "retomar") return rota(c.acao, { numero });
    if (DA_DUVIDA.includes(c.acao)) return rota("responder", { numero, id: d.id, respostas: comoPerguntaram(await duvidaDe(await lerCard(banco, numero)), d.respostas) });
    if (c.acao === "mudar") return (await lerCard(banco, numero)).estado === "spec-para-aprovar" ? rota("mudar", { numero, texto: d.texto, etapa: d.etapa }) : rota("mensagem", { numero, texto: d.texto });
    if (c.acao === "lembrar") return aprender({ raiz, pessoa: c.pessoa, entrada: idDaEntrada(c.pessoa, c.agente), texto: d.texto, vale: d.vale, agora: agora() });
    // Several: the one not born stays on the card, so the owner can try again without repeating the others.
    const faltam = [...d.tarefas];
    try { while (faltam.length) { await nascer(c, faltam[0]); faltam.shift(); } }
    catch (e) { await banco.consultar("update esteira_confirmacoes set dados = $2 where id = $1", [c.id, JSON.stringify({ ...d, tarefas: faltam })]); throw e; }
  }

  /** The owner decided. The caller already proved it is them: the screen session with csrf, or the button tap on their bot. `conversa`: the one they have open; null only on Telegram. */
  async function decidir({ pessoa, id, sim, conversa }) {
    if (typeof id !== "string" || !UUID.test(id) || typeof sim !== "boolean" || (conversa !== null && (typeof conversa !== "string" || !UUID.test(conversa)))) throw erro(400, "Confirmação inválida.");
    const c = linha((await banco.consultar("select * from esteira_confirmacoes where id = $1 and pessoa = $2 and decidida is null", [id, pessoa])).rows[0]);
    if (!c || c.conversa !== (conversa?.toLowerCase() ?? null) || !chatLigado(raiz, c.agente)) throw erro(409, NAO_VALE);
    if (!sim) { await fechar(c.id, "nao"); return { sim: false, acao: c.acao, numero: c.card, agente: c.agente, texto: fraseEm(idioma(pessoa), "Certo, não fiz.") }; }
    if (agora() - new Date(c.criada).getTime() >= VALE_MS) { await fechar(c.id, "caiu"); throw erro(409, NAO_VALE); }
    if (c.marca !== await marcaDe(c.acao, c.card)) { await fechar(c.id, "caiu"); throw erro(409, MUDOU); }
    if (c.acao === "aprovar") throw erro(409, ABRA_O_PLANO(c.card));
    // Two taps: only the first gets past here.
    if (!(await fechar(c.id, "sim")).rows.length) throw erro(409, NAO_VALE);
    try { await cumprir(c); }
    catch (e) {
      await banco.consultar("update esteira_confirmacoes set decidida = null, resultado = null where id = $1", [c.id]);
      throw e?.status ? e : c.acao === "lembrar" ? erro(409, e.message) : e;
    }
    return { sim: true, acao: c.acao, numero: c.card, agente: c.agente, texto: fraseEm(idioma(pessoa), FRASES[c.acao].feito(c)) };
  }

  return {
    propor, decidir, nascer,
    /** What the screen shows, already in the owner's language. */
    abertas: async ({ pessoa, agente = null, conversa = null }) => Promise.all((await valendo(pessoa, agente, conversa)).map(paraATela)),
    /** The tasks already waiting on this conversation's create card. */
    tarefasEsperando: async ({ pessoa, agente, conversa }) => (await valendo(pessoa, agente, conversa)).find((c) => c.acao === "criar")?.dados.tarefas ?? [],
    descartar: (id) => fechar(id, "caiu"),
    /** The owner approved the plan, on the card or popup: what the model asked about it is answered. */
    planoAprovado: (numero) => banco.consultar("update esteira_confirmacoes set decidida = now(), resultado = 'sim' where card = $1 and acao = 'aprovar' and decidida is null", [numero]),
    /** The id of the Telegram confirmation with this code, or null. */
    async peloCodigo({ pessoa, agente, codigo }) {
      const { rows } = await banco.consultar("select id from esteira_confirmacoes where decidida is null and conversa is null and pessoa = $1 and agente = $2 and replace(id::text, '-', '') like $3", [pessoa, agente, `${codigo}%`]);
      return rows.length === 1 ? rows[0].id : null;
    },
  };
}

// jsonb does not keep field order: to compare, the same order on both sides.
const emOrdem = (v) => (Array.isArray(v) ? v.map(emOrdem) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => [k, emOrdem(v[k])])) : v);
