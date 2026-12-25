#!/usr/bin/env node
// Routines that do not get stuck (Projects/2026-10-19-spec-banco-e-aprendizado.md, section 4).
//
// The cron proposal lists the actions with an effect the routine will take (`acoes`, per tool). Approving the cron
// approves those actions with any argument: at run time they pass. An action outside the list is skipped
// (the hook answers "skip and continue", without opening a request) and, at the end, the person who owns the routine gets
// "I did not do X, want to allow it?"; the "yes" adds the tool. Each action has a risk (nivelDeRisco, in
// ops/aprovacao/aprovacao.mjs): medium passes; high (send, publish, delete, invite, share) asks for "yes" in the
// first five runs and, after those, whenever a recipient appears that this routine has not yet
// used with a "yes" (decision of 24 Oct 2026). An owner
// can also allow it beforehand ("Allow" button on the task, in the dashboard, or the command line below). Editing the time,
// request, enviaPara or project through the conversation changes the version: list, count and allowance stop applying. In the routines
// screen the owner changes only the time, and the version follows: their click counts as the yes (piece 11).
//
// The timer writes the session → cron link (rotinas_em_execucao table) before calling the gateway; the
// plugin hook looks up this link to know the call comes from a routine.
//
// Usage:
//   node ops/aprovacao/rotinas.mjs liberar <cron> <tool> --por <owner>   risky action passes without "yes" (after 5)
import { createHash, randomBytes } from "node:crypto";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { destinatariosDe, ehArriscada, estavel, fraseDaTool, nivelDeRisco } from "./aprovacao.mjs";
import { eDeUmaVez, lerCrons, validarHorario } from "./crons.mjs";
import { gravarAtomico } from "../comum/util.mjs";
import { arquivoCrons } from "../comum/caminhos.mjs";
import { raizDoWorkspace } from "../comum/raizes.mjs";
import { VALIDADE_ATRASADOS_MS } from "../rotinas/constantes.mjs";
import { ENVIO_WHATSAPP } from "../conexoes/whatsapp-pessoal/comum.mjs";
import { noIdiomaDe, tx, txFrase } from "../comum/texto.mjs";

export const EXECUCOES_COM_SIM = 5;
export const MAX_ACOES = 20;
// An allow request is valid for three days, like the queue proposal.
export const VALIDADE_LIBERAR_MS = 72 * 60 * 60 * 1000;
const NOME_DE_TOOL = /^[A-Za-z][A-Za-z0-9_-]{0,80}$/;

// In the gateway each profile sees the server under its own name (composio_dono__x); the list keeps the common name.
export const nomeComum = (tool) => String(tool ?? "").replace(/^([a-z0-9]+)_[a-z0-9-]+__/i, "$1__");

export function validarAcoes(acoes) {
  if (acoes === undefined || acoes === null) return [];
  if (!Array.isArray(acoes) || acoes.length > MAX_ACOES || acoes.some((a) => typeof a !== "string" || !NOME_DE_TOOL.test(a.trim()))) {
    throw new Error(`acoes: lista de até ${MAX_ACOES} nomes de tool, por exemplo composio__GMAIL_SEND_EMAIL`);
  }
  return [...new Set(acoes.map((a) => nomeComum(a.trim())))];
}

// What the high risk action can cause, in one sentence, for whoever approves the routine. By rule, no model.
const RISCO_POR_TIPO = [
  [/send|enviar|reply|forward|mail/i, "Manda e-mail ou mensagem sozinha: se o dado de origem trouxer o destinatário errado, vai para a pessoa errada e não dá para desfazer."],
  [/publish|post|publicar/i, "Publica em nome do escritório: o texto sai para o público sem alguém conferir antes."],
  [/delete|trash|remove|apagar|excluir|empty/i, "Apaga arquivo ou registro: se a lixeira for esvaziada, não volta."],
  [/invite|convidar|attendee/i, "Convida pessoas de fora: o convite chega ao e-mail delas e o aviso já saiu."],
  [/share|compartilhar|permission/i, "Compartilha arquivo ou pasta: quem recebe o link passa a ver o conteúdo, inclusive o que não devia."],
];
const RISCO_GENERICO = "Faz uma ação que chega a outras pessoas ou não se desfaz.";

// Risks for the owner to read before approving the routine: empty if no action is high risk.
// One sentence per action type, plus the rule for asking (first 5 runs and new recipient).
export function riscosDaRotina({ acoes = [], enviaPara = [] } = {}) {
  const altas = acoes.filter((a) => nivelDeRisco(a) === "alto");
  if (!altas.length) return [];
  const frases = [];
  for (const a of altas) {
    const nome = String(a).split("__").pop().replace(/_/g, " ");
    const f = RISCO_POR_TIPO.find(([re]) => re.test(nome))?.[1] ?? RISCO_GENERICO;
    if (!frases.includes(f)) frases.push(f);
  }
  if (enviaPara.length) frases.push(`Manda o resultado para ${enviaPara.join(", ")} sem passar por você.`);
  frases.push(`Pergunta nas ${EXECUCOES_COM_SIM} primeiras execuções e a cada destinatário novo; depois disso age sem perguntar.`);
  return frases.slice(0, 5);
}

// What defines the routine for the owner: change this, and the approval of the actions no longer holds.
export function versaoDaRotina({ horario, pedido, enviaPara = [], projeto = null, agente = null, gatilho = null, executor = null, entrega = null }) {
  // Event routine: the trigger, the executor and the delivery also define what the owner approved.
  if (gatilho) return createHash("sha256").update(estavel(["evento", gatilho, executor, entrega ?? null, pedido, enviaPara, projeto ?? null, agente ?? null])).digest("hex").slice(0, 16);
  // The agent only counts when it exists: the version of earlier routines does not change.
  return createHash("sha256").update(JSON.stringify(agente ? [horario, pedido, enviaPara, projeto ?? null, agente] : [horario, pedido, enviaPara, projeto ?? null])).digest("hex").slice(0, 16);
}

// List, count and allowance only apply to the approved version.
function daVersao(cron) {
  const vale = typeof cron?.versao === "string" && cron.versao === versaoDaRotina(cron);
  return {
    acoes: vale && Array.isArray(cron.acoes) ? cron.acoes : [],
    contagem: vale && cron.arriscadas && typeof cron.arriscadas === "object" ? cron.arriscadas : {},
    liberadas: vale && Array.isArray(cron.liberadas) ? cron.liberadas : [],
    destinatarios: vale && cron.destinatarios && typeof cron.destinatarios === "object" ? cron.destinatarios : {},
  };
}

// The gateway delivers the tool name lowercased (composio__gmail_send_email); the list keeps it as it was
// approved (composio__GMAIL_SEND_EMAIL). Compares ignoring case and returns the list's name.
const canonica = (v, tool) => { const t = nomeComum(tool).toLowerCase(); return v.acoes.find((a) => a.toLowerCase() === t) ?? nomeComum(tool); };
const naLista = (v, tool) => v.acoes.some((a) => a.toLowerCase() === nomeComum(tool).toLowerCase());

// The count does not release an event routine (with `gatilho`): the input is third-party text. Only the manual allowance counts.
const liberada = (v, tool, cron) => v.liberadas.includes(tool) || (!cron?.gatilho && (Number(v.contagem[tool]) || 0) >= EXECUCOES_COM_SIM);

// "passa", "pular" or "pedir" (normal approval flow). Only called for a tool that would need a "yes".
export function decidirNaRotina(cron, toolName, params) {
  // A personal WhatsApp message never goes out by itself: not on the list, not allowed, not after the first five.
  if (ENVIO_WHATSAPP.test(String(toolName ?? ""))) return "pedir";
  const v = daVersao(cron);
  if (!naLista(v, toolName)) return "pular";
  const tool = canonica(v, toolName);
  // Risky asks for "yes" in the first EXECUCOES_COM_SIM; after the fifth approved one it passes by itself
  // (owner's decision on 23 Oct 2026). The manual allowance still applies.
  if (nivelDeRisco(toolName, params) !== "alto") return "passa";
  if (!liberada(v, tool, cron)) return "pedir";
  return destinatariosNovos(cron, toolName, params).length ? "pedir" : "passa";
}

// Recipients of this call that the routine has never used with a "yes" on this action.
export function destinatariosNovos(cron, toolName, params) {
  const v = daVersao(cron);
  const conhecidos = new Set(v.destinatarios[canonica(v, toolName)] ?? []);
  return destinatariosDe(params).filter((d) => !conhecidos.has(d));
}

function mudarCron(raiz, id, mudar) {
  const lista = lerCrons(raiz);
  const c = lista.find((x) => x.id === id);
  if (!c) throw new Error(`cron ${id} não existe`);
  mudar(c, daVersao(c));
  gravarAtomico(arquivoCrons(raiz), JSON.stringify(lista, null, 2) + "\n");
  return c;
}

// Turning off keeps the routine in the file; turning on erases the field, so the entry returns to what it was.
export function ligarRotina(raiz, id, ligada) {
  if (typeof ligada !== "boolean") throw new Error("ligada: true ou false");
  return mudarCron(raiz, id, (c) => {
    // Turning on counts: a deleted agent's reminder moves turned off to Revy.
    if (eDeUmaVez(c) && !ligada) throw new Error("lembrete de uma vez não desliga: apague ou mude pela conversa");
    if (ligada) delete c.ligada; else c.ligada = false;
  });
}

// The owner's click on the time counts as the yes: the version that applied follows the new time.
export function mudarHorarioDaRotina(raiz, id, horario) {
  const novo = validarHorario(horario);
  return mudarCron(raiz, id, (c) => {
    if (eDeUmaVez(c)) throw new Error("lembrete de uma vez muda pela conversa");
    const valia = typeof c.versao === "string" && c.versao === versaoDaRotina(c);
    c.horario = novo;
    if (valia) c.versao = versaoDaRotina(c);
  });
}

// The "yes" of "want to allow?": the tool goes into the current version's list.
export function liberarAcao(raiz, id, tool) {
  return mudarCron(raiz, id, (c, v) => {
    c.versao = versaoDaRotina(c);
    c.acoes = naLista(v, tool) ? v.acoes : [...v.acoes, nomeComum(tool)];
    c.arriscadas = v.contagem;
    c.liberadas = v.liberadas;
    c.destinatarios = v.destinatarios;
  });
}

// One more risky run approved; its recipients become known to this routine.
export function contarArriscada(raiz, id, tool, params = {}) {
  return mudarCron(raiz, id, (c, v) => {
    const t = canonica(v, tool);
    c.arriscadas = { ...v.contagem, [t]: (Number(v.contagem[t]) || 0) + 1 };
    const novos = destinatariosDe(params);
    if (novos.length) c.destinatarios = { ...v.destinatarios, [t]: [...new Set([...(v.destinatarios[t] ?? []), ...novos])].sort() };
  });
}

// The risky ones that already passed EXECUCOES_COM_SIM approvals and still ask "yes": the dashboard shows the button.
export function prontasParaLiberar(cron) {
  const v = daVersao(cron);
  return Object.entries(v.contagem)
    .filter(([t, n]) => (Number(n) || 0) >= EXECUCOES_COM_SIM && v.acoes.includes(t) && !v.liberadas.includes(t))
    .map(([t]) => t);
}

// What the routine sheet shows the owner: the request, who receives and each approved action, with the "yes".
// `frase`: the action in words (the dashboard only shows the tool name with technical details on).
// `sim`: "nao" (passes straight), "pede" (risky, still asks) or "liberada" (risky, an owner allowed it).
export function detalheDaRotina(cron) {
  const v = daVersao(cron);
  return {
    id: cron.id,
    pedido: cron.pedido,
    enviaPara: Array.isArray(cron.enviaPara) ? cron.enviaPara : [],
    projeto: cron.projeto ?? null,
    acoes: v.acoes.map((tool) => {
      const arriscada = ehArriscada(tool) || Object.hasOwn(v.contagem, tool);
      return { tool, frase: fraseDaTool(tool), sim: !arriscada ? "nao" : liberada(v, tool, cron) ? "liberada" : "pede", aprovadas: Number(v.contagem[tool]) || 0, destinatarios: v.destinatarios[tool] ?? [] };
    }),
    // List approved for another version (time or request changed): the actions are skipped until a new "yes".
    versaoMudou: typeof cron.versao === "string" && cron.versao !== versaoDaRotina(cron),
  };
}

// After the fifth approved, an owner removes the "yes" from this routine's risky action.
export function liberarArriscada(raiz, id, tool, { por, ehDono }) {
  if (!ehDono(por)) throw new Error("só um dono libera ação arriscada de rotina");
  return mudarCron(raiz, id, (c, v) => {
    const t = canonica(v, tool);
    if (!naLista(v, t)) throw new Error(`"${fraseDaTool(t)}" não está nas ações aprovadas desta rotina`);
    if ((Number(v.contagem[t]) || 0) < EXECUCOES_COM_SIM) throw new Error(`faltam execuções aprovadas: ${Number(v.contagem[t]) || 0} de ${EXECUCOES_COM_SIM}`);
    c.liberadas = [...new Set([...v.liberadas, t])];
  });
}

// ---- session → routine link, in the database ----

export function vinculosNoBanco(abrirBanco) {
  const q = async (sql, valores) => (await abrirBanco()).consultar(sql, valores);
  return {
    async marcar(sessao, cron, agora = Date.now()) {
      await q("insert into rotinas_em_execucao (sessao, cron, pessoa, criada) values ($1, $2, $3, $4) on conflict (sessao) do nothing", [sessao, cron.id, cron.pessoa, agora]);
    },
    async daSessao(sessao) {
      return (await q("select sessao, cron, pessoa, puladas, aguardando from rotinas_em_execucao where sessao = $1", [sessao])).rows[0] ?? null;
    },
    async pular(sessao, tool) {
      await q("update rotinas_em_execucao set puladas = (select jsonb_agg(distinct x) from jsonb_array_elements(puladas || to_jsonb($2::text)) x) where sessao = $1", [sessao, nomeComum(tool)]);
    },
    async aguardar(sessao, aprovacao) {
      await q("update rotinas_em_execucao set aguardando = $2 where sessao = $1", [sessao, aprovacao]);
    },
    // The run is over: gives back the link. With an open "yes" request it stays, for the timer to resume later.
    async encerrar(sessao) {
      const r = (await q("select sessao, cron, pessoa, puladas, aguardando from rotinas_em_execucao where sessao = $1", [sessao])).rows[0] ?? null;
      if (r && !r.aguardando) await q("delete from rotinas_em_execucao where sessao = $1", [sessao]);
      return r;
    },
    async esperando() {
      return (await q("select sessao, cron, pessoa, puladas, aguardando from rotinas_em_execucao where aguardando is not null order by criada")).rows;
    },
    async apagar(sessao) {
      await q("delete from rotinas_em_execucao where sessao = $1", [sessao]);
    },
  };
}

export function vinculosEmMemoria() {
  const linhas = new Map();
  return {
    linhas,
    async marcar(sessao, cron) { if (!linhas.has(sessao)) linhas.set(sessao, { sessao, cron: cron.id, pessoa: cron.pessoa, puladas: [], aguardando: null }); },
    async daSessao(sessao) { return linhas.has(sessao) ? structuredClone(linhas.get(sessao)) : null; },
    async pular(sessao, tool) { const l = linhas.get(sessao); if (l && !l.puladas.includes(nomeComum(tool))) l.puladas.push(nomeComum(tool)); },
    async aguardar(sessao, aprovacao) { const l = linhas.get(sessao); if (l) l.aguardando = aprovacao; },
    async encerrar(sessao) { const l = linhas.get(sessao); if (l && !l.aguardando) linhas.delete(sessao); return l ? structuredClone(l) : null; },
    async esperando() { return [...linhas.values()].filter((l) => l.aguardando).map((l) => structuredClone(l)); },
    async apagar(sessao) { linhas.delete(sessao); },
  };
}

// The "I did not do X, want to allow it?" request, in the same registry as approvals: the dashboard bell shows it,
// and the Telegram "yes" decides it. `tipo: "liberar"` says the decision changes the routine, does not redo a tool.
export function pedidoDeLiberar(cron, tool, agora = Date.now()) {
  const nome = cron.nome || cron.pedido.slice(0, 40), acao = fraseDaTool(nomeComum(tool));
  // `tool` keeps the raw name, which is what Allow writes into the routine; title and details carry the sentence, which is what the person reads.
  return {
    id: randomBytes(8).toString("hex"), tipo: "liberar", agente: cron.pessoa, chave: `rotina:${cron.id}`, sessao: null, canal: null, destino: null,
    hash: null, tool: nomeComum(tool), cron: cron.id,
    titulo: `Liberar a rotina "${nome}" para ${acao}`, onde: "Rotina", detalhes: [["Rotina", nome], ["Ação que ficou de fora", acao]],
    criado: agora, expira: agora + VALIDADE_LIBERAR_MS, estado: "pendente", decidido: null,
  };
}

// Both questions go to the routine's person, in their language.
export const perguntaDeLiberar = (cron, puladas) => noIdiomaDe(cron.pessoa, () => tx`Na rotina "${cron.nome || cron.pedido.slice(0, 40)}" não fiz: ${puladas.map((t) => txFrase(fraseDaTool(t))).join(", ")}. Quer liberar? Responda sim ou não.`);

// "There are N waiting, do those too?": when creating an event routine, what already existed only enters the queue with the owner's
// "yes". Same registry and same Telegram "yes" as the allow request; `tipo: "atrasados"` says the decision does not redo
// a tool or touch the routine list: the one that acts is `liberarAtrasados`, in the timer. Without an answer in 24 h the request expires and the
// earlier items never run.
export function pedidoDeAtrasados(cron, n, agora = Date.now()) {
  const nome = cron.nome || cron.pedido.slice(0, 40);
  return {
    id: randomBytes(8).toString("hex"), tipo: "atrasados", agente: cron.pessoa, chave: `rotina:${cron.id}`, sessao: null, canal: null, destino: null,
    hash: null, cron: cron.id, n, base: agora,
    titulo: `Rodar a rotina "${nome}" nos ${n} itens que já esperavam`, onde: "Rotina", detalhes: [["Rotina", nome], ["Itens que já esperavam", String(n)]],
    criado: agora, expira: agora + VALIDADE_ATRASADOS_MS, estado: "pendente", decidido: null,
  };
}

export const perguntaDeAtrasados = (cron, n) => noIdiomaDe(cron.pessoa, () => tx`A rotina "${cron.nome || cron.pedido.slice(0, 40)}" começou. Já tem ${n} esperando de antes dela. Faço essas também? Responda sim ou não.`);

// The "yes" was given: the earlier items go to the queue, once. Only an accepted request still within 24 h counts; refused,
// pending or expired touches nothing. Whoever wins the accepted -> used swap is the one that releases (two processes do not release twice).
export async function liberarAtrasados({ registro, fila, agora = Date.now() }) {
  let liberados = 0;
  for (const r of await registro.listar(0)) {
    if (r.tipo !== "atrasados" || r.estado !== "aceito" || typeof r.cron !== "string" || !Number.isFinite(r.base)) continue;
    if (agora > r.expira) {
      await registro.trocar({ ...r, estado: "expirado", decidido: r.decidido ?? agora }, "aceito");
      continue;
    }
    if (await registro.trocar({ ...r, estado: "usado", usado: agora }, "aceito")) liberados += await fila.liberarAntes(r.cron, { chegou: r.base });
  }
  return liberados;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [comando, id, tool] = process.argv.slice(2);
  const i = process.argv.indexOf("--por");
  const raiz = raizDoWorkspace();
  try {
    if (comando !== "liberar" || !id || !tool) throw new Error("uso: node ops/aprovacao/rotinas.mjs liberar <cron> <tool> --por <dono>");
    const { lerPessoas } = await import("../pessoas/pessoa.mjs");
    const pessoas = lerPessoas(raiz);
    const c = liberarArriscada(raiz, id, tool, { por: process.argv[i + 1], ehDono: (p) => pessoas[p]?.dono === true });
    console.log(`liberada: ${nomeComum(tool)} em ${c.id}`);
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
