// Approval before an action with an effect (Projects/2026-10-18-spec-aprovacao.md). The rule is here;
// the brain-tetos plugin (ops/agent/plugin) only wires it to the gateway hooks, and the dashboard decides by button.
//
// In two turns, because OpenClaw 2026.9.9 does not let a tool pause waiting for someone: native
// approval refuses outright a turn without an origin channel (the dashboard's `openclaw agent`), the hook has a 10 min
// cap and the turn, 120 s. So:
//   1. the tool with an effect is blocked; the request sits in the database's aprovacoes table, valid for 30 min (10 if the question goes out on Telegram or WhatsApp);
//   2. the dashboard shows the card (the event goes along with the steps) and Telegram receives the question;
//   3. Accept (button) or "yes" (message from the requester) marks the request; the agent redoes the same call
//      and it passes once, checked by the hash of the tool and parameters.
// The one who decides is always a person through a path the model cannot reach: page text does not approve.
//
// The first argument of the state functions is the registry: registroNoBanco (gateway and dashboard) or
// registroEmMemoria (tests). Everything is asynchronous; the gateway hooks already are.
import { createHash, randomBytes } from "node:crypto";
import { agenteDaEntrada, pessoaDaEntrada } from "../agent/agents.mjs";
import { donoDe } from "../people/person.mjs";
import { ENVIO_WHATSAPP } from "../connections/personal-whatsapp/common.mjs";
import { cartaoDoEnvio } from "../connections/personal-whatsapp/send.mjs";
import { MAX_TEXTO_COMENTARIO, REVIEW_EM_PAUTA_MS, VALIDADE_REVIEW_MS, eventoDoReview } from "../routines/constants.mjs";
import { lerEscolha, limpo, responderNoCanal, escolhas as escolhasDoSim } from "./approval-choice.mjs";
import { SIM } from "../channel/card-proposal.mjs";
import { destroysSomething, linhasDoDestino, semSegredo, touchedItem } from "./card-recipients.mjs";
import { noFuso, fuso } from "../common/timezone.mjs";
import { locale, noIdiomaDe, tx, txFrase } from "../common/text.mjs";

export const VALIDADE_MS = 30 * 60 * 1000;
// On Telegram and WhatsApp the written "yes" decides the last request, without saying which: it is worth less than the dashboard button, so as not to land on a
// request the person already forgot. The routine one (`cron`) arrives with nobody watching and keeps the 30 min, like what the owner decides in the dashboard.
export const VALIDADE_NO_CANAL_MS = 10 * 60 * 1000;
const validadeDo = ({ canal, cron, aprovador }) => (!cron && !aprovador && (canal === "telegram" || canal === "whatsapp") ? VALIDADE_NO_CANAL_MS : VALIDADE_MS);
/** How many minutes the request is valid, for the texts. */
export const minutosDoPedido = (a) => Math.round(((a.expira - a.criado) || VALIDADE_MS) / 60_000);
// After the "yes", the agent has this window to redo the call.
export const USO_MS = 10 * 60 * 1000;
// `retomado`: when the timer told the routine to continue (rotinasDoTimer.retomar). It may be busy at the time of the "yes", and the
// window belongs to the agent, not to the timer queue. Only the timer writes it, and only on a routine request.
const simVale = (r, agora) => r.estado === "aceito" && agora - (r.retomado ?? r.decidido) <= USO_MS;
// A decided record stays a week: the card in the dashboard history still shows the outcome.
export const GUARDA_MS = 7 * 24 * 60 * 60 * 1000;
export const ID_APROVACAO = /^[a-f0-9]{16}$/;

// Requests the engine creates on its own and carries out itself (ops/open-source/requests.mjs): no model, channel, typed "sim" or
// autonomy switch decides them, only the owner's button.
const ENGINE_TYPES = new Set(["merge", "tests"]);
export const isEngineRequest = (r) => ENGINE_TYPES.has(r?.tipo);

// Button or field words that indicate an effect outside here. When in doubt, ask "yes".
const ARRISCADO = /\b(envi|send|submit|subm|compr|buy|purchas|checkout|pag(ar|ue|ament)|pay|finaliz|conclu|public|publish|post|apag|exclu|delet|remov|trash|lixeira|confirm|aceit|accept|agree|concord|assin|sign|transfer|place order|pedido|cancel|unsubscribe|descadastr)/i;
// Write verb in the name of an outside MCP's tool (Composio, connections).
export const ESCRITA = /(^|_)(send|create|delete|update|insert|move|upload|reply|forward|patch|remove|trash|share|add|edit|post|publish|write|copy|rename|archive|modify|set|replace|batch|import|lancar|lançar|criar|editar|apagar|registrar|atualizar|excluir|enviar)(_|$)/i;
// What spends, deletes or touches access and is not in ESCRITA: a workspace MCP's `pagar_boleto` passed without the "yes".
const ACAO_FORTE = /(^|_)(pagar|comprar|transferir|cobrar|emitir|estornar|reembolsar|agendar|cancelar|deletar|remover|limpar|zerar|revogar|conceder|redefinir|trocar|alterar|mudar|esvaziar|pay|buy|cancel|purge|wipe|destroy|drop|truncate|revoke|grant|reset)(_|$)|^(purchase|place_order|charge|refund|transfer|withdraw|execute|exec)(_|$)/i;
// Composio read rule, offline and deterministic: the slug has a read verb and no write verb
// (ESCRITA above, plus the verbs below). When in doubt, refuse.
const LEITURA = /(^|_)(get|list|fetch|find|search|read|retrieve|query|describe|lookup|count|view)(_|$)/i;
const MAIS_ESCRITA = /(^|_)(execute|exec|run|bash|shell|workbench|multi|remote|clear|sync|connect|disconnect|subscribe|unsubscribe|start|stop|accept|decline|assign|invite|merge|duplicate|clone|generate|download|export|empty|restore|undelete|mark|pin|unpin|watch|lock|unlock|enable|disable|activate|deactivate|approve|reject|cancel|schedule|trigger|invoke|submit|push|put|save|upsert|append|resend|revoke|grant|authorize|login|logout|manage|wait|feedback)(_|$)/i;
export function ehLeituraComposio(slug, toolkit) {
  if (typeof slug !== 'string' || !/^[A-Za-z][A-Za-z0-9_]*$/.test(slug) || /^COMPOSIO_/i.test(slug)) return false;
  if (toolkit !== undefined && !slug.toUpperCase().startsWith(`${String(toolkit).toUpperCase()}_`)) return false;
  const nome = slug.replace(/(^|_)batch_get(_|$)/i, '$1get$2');
  return LEITURA.test(nome) && !ESCRITA.test(nome) && !MAIS_ESCRITA.test(nome);
}

// Writes that Composio may expose (owner's decision on 23 Oct 2026): an app tool that is not a read. Executor,
// shell and Composio's own meta tools (COMPOSIO_*) never pass: they are the "remote executor" the
// adapter exists to hide.
const EXECUTOR = /(^|_)(execute|exec|run|bash|shell|workbench|remote|code|script|sql|query_raw|multi)(_|$)/i;
export function ehEscritaComposio(slug, toolkit) {
  if (typeof slug !== 'string' || !/^[A-Za-z][A-Za-z0-9_]*$/.test(slug) || /^COMPOSIO_/i.test(slug)) return false;
  if (toolkit !== undefined && !slug.toUpperCase().startsWith(`${String(toolkit).toUpperCase()}_`)) return false;
  return !ehLeituraComposio(slug, toolkit) && !EXECUTOR.test(slug);
}

// The brain's `rodar` tool (person or reflection): its "yes" depends on the script level (ops/skills/scripts-execution.mjs).
export const ehRodar = (toolName) => /^brain(_[a-z0-9-]+)?__rodar$/i.test(String(toolName ?? ""));
// The brain's own servers: their writes already go through the approval queue (brain__propor*).
const DO_BRAIN = /^brain(_[a-z0-9-]+)?__/i;
const SEGREDO = /token|secret|senha|password|auth|cookie|key|credential/i;

const corta = (v, n) => { const s = String(v ?? "").replace(/\s+/g, " ").trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };

function ondeDoMcp(servidor, tool) {
  const t = `${servidor} ${tool}`;
  if (/gmail/i.test(t)) return "Gmail";
  if (/calendar/i.test(t)) return "Google Agenda";
  if (/sheets/i.test(t)) return "Google Sheets";
  if (/linkedin/i.test(t)) return "LinkedIn";
  if (/figma/i.test(t)) return "Figma";
  if (/plaud/i.test(t)) return "Plaud";
  if (/rd_station/i.test(t)) return "RD Station CRM";
  if (/drive|docs|sheets|slides/i.test(t)) return "Google Drive";
  if (/notion/i.test(t)) return "Notion";
  if (/timesheet/i.test(servidor)) return "Timesheet";
  return corta(servidor, 40);
}

// Timesheet actions (timesheet_<person>__acao_*) always ask for a card: not every verb of theirs is in ESCRITA.
export const ACAO_TIMESHEET = /^timesheet(_[a-z0-9-]+)?__acao_/i;
// Every <server>__acao_* (direct login: the adapter puts acao_ on every tool that is not a read) asks for a card, with or without a write verb.
// Also applies to composio_* names: direct login cannot use this prefix (integrations.mjs).
export const ACAO_MCP = /^[a-z][a-z0-9_-]*__acao_/i;
const FRASES_DO_TIMESHEET = {
  iniciar_relogio: "iniciar o relógio", parar_relogio: "parar o relógio", criar_task: "criar uma tarefa", editar_task: "editar a tarefa",
  mover_task: "mover a tarefa", comentar_task: "comentar na tarefa", pedir_ferias: "pedir férias", aprovar_ferias: "aprovar as férias",
  rejeitar_ferias: "rejeitar as férias", lancar_despesa: "lançar uma despesa", aprovar_despesa: "aprovar a despesa",
  rejeitar_despesa: "rejeitar a despesa", lancar_bonus: "lançar um bônus", editar_bonus: "editar o bônus", apagar_bonus: "apagar o bônus",
};
const ROTULOS_DO_TIMESHEET = [["projeto", "Projeto"], ["tarefa", "Tarefa"], ["titulo", "Título"], ["texto", "Texto"], ["pessoa", "Pessoa"], ["valor", "Valor"], ["data", "Data"],
  ["inicio", "Início"], ["fim", "Fim"], ["status", "Vai para"], ["destino", "Vai para"], ["destino_da_anterior", "A anterior vai para"], ["etapa", "Etapa"], ["prioridade", "Prioridade"],
  ["prazo", "Prazo"], ["responsaveis", "Responsáveis"], ["adicionar_responsavel", "Adicionar"], ["remover_responsavel", "Tirar"], ["motivo", "Motivo"], ["descricao", "Descrição"], ["nota", "Nota"], ["id", "Item"]];
const detalhesDoTimesheet = (p) => ROTULOS_DO_TIMESHEET.filter(([campo]) => p[campo] !== undefined && p[campo] !== null && p[campo] !== "")
  .map(([campo, rotulo]) => [rotulo, dataLegivel(p[campo]) ?? corta(Array.isArray(p[campo]) ? p[campo].join(", ") : p[campo], 160)]);
const perguntaDoTimesheet = (tool) => {
  const acao = tool.replace(/^acao_/i, "").toLowerCase();
  return `Você quer ${FRASES_DO_TIMESHEET[acao] ?? `fazer isto: ${acao.replace(/_/g, " ")}`} no timesheet?`;
};

// An ISO date in a card field becomes pt-BR: "qui 18/12 às 10h". Without a timezone, the written time counts; with a timezone (Z, -03:00), São Paulo's.
// The year only shows when it is not the current one. null when the value is not a whole date (the caller goes on with the text).
const DIAS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const FUSO = noFuso("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const partesEmSp = (d) => Object.fromEntries(FUSO.formatToParts(d).map((x) => [x.type, x.value]));
export function dataLegivel(v, agora = Date.now()) {
  if (typeof v !== "string") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/.exec(v.trim());
  if (!m) return null;
  let [, ano, mes, dia, hora, minuto] = m;
  if (m[6]) {
    const d = new Date(v.trim());
    if (Number.isNaN(d.getTime())) return null;
    ({ year: ano, month: mes, day: dia, hour: hora, minute: minuto } = partesEmSp(d));
  }
  const data = new Date(Date.UTC(Number(ano), Number(mes) - 1, Number(dia)));
  if (data.getUTCMonth() !== Number(mes) - 1 || data.getUTCDate() !== Number(dia) || (hora !== undefined && (Number(hora) > 23 || Number(minuto) > 59))) return null;
  const texto = `${DIAS[data.getUTCDay()]} ${dia}/${mes}${ano === partesEmSp(new Date(agora)).year ? "" : `/${ano}`}`;
  return hora === undefined ? texto : `${texto} às ${Number(hora)}h${minuto === "00" ? "" : minuto}`;
}

// The card details: what the person needs to see to decide. Never a field that looks like a secret.
const CAMPOS = [["subject", "Assunto"], ["title", "Título"], ["summary", "Título"], ["name", "Nome"], ["file_name", "Arquivo"], ["start_datetime", "Início"], ["start", "Início"], ["date", "Data"], ["amount", "Valor"], ["valor", "Valor"], ["horas", "Horas"], ["obra", "Obra"], ["body", "Conteúdo"], ["message", "Conteúdo"], ["text", "Conteúdo"], ["commentary", "Conteúdo"], ["image", "Imagem"]];
// With `conta` (Composio per owner), the card says which account the action goes out from, before the other fields. Recipients come all and whole
// (card-recipients.mjs); of the rest, what fits in 5 lines, and at least 2.
function detalhesDoMcp(toolName, params, { conta = false } = {}) {
  const saida = [...(conta && params?.conta ? [["Conta", corta(params.conta, 160)]] : []), ...linhasDoDestino(toolName, params)];
  // What gets deleted always shows. In any other action, the item only fills a card that would say nothing.
  const item = touchedItem(params), saysNothing = !linhasDoDestino(toolName, params).length && !CAMPOS.some(([campo]) => params?.[campo]);
  if (item && (saysNothing || destroysSomething(toolName))) saida.push(["Item", item]);
  const teto = Math.max(5, saida.length + 2);
  for (const [campo, rotulo] of CAMPOS) {
    if (saida.length >= teto) break;
    const v = params?.[campo];
    if (v === undefined || v === null || v === "" || SEGREDO.test(campo) || saida.some(([r]) => r === rotulo)) continue;
    saida.push([rotulo, dataLegivel(v) ?? corta(Array.isArray(v) ? v.join(", ") : typeof v === "object" ? JSON.stringify(v, semSegredo) : v, 160)]);
  }
  return saida;
}

// The card title is the question the person answers: "Do you want to send an email to ana@x.com?".
const VERBOS = [["send", "enviar"], ["reply", "responder"], ["forward", "encaminhar"], ["draft", "criar um rascunho"], ["create", "criar"], ["add", "adicionar"],
  ["insert", "inserir"], ["update", "atualizar"], ["edit", "editar"], ["patch", "atualizar"], ["modify", "alterar"], ["delete", "apagar"], ["remove", "remover"],
  ["trash", "mandar para a lixeira"], ["move", "mover"], ["share", "compartilhar"], ["upload", "enviar um arquivo"], ["post", "publicar"], ["publish", "publicar"],
  ["copy", "copiar"], ["rename", "renomear"], ["archive", "arquivar"], ["lancar", "lançar"], ["registrar", "registrar"], ["criar", "criar"], ["editar", "editar"],
  ["atualizar", "atualizar"], ["apagar", "apagar"], ["excluir", "excluir"], ["enviar", "enviar"]];
const primeiro = (v) => corta(Array.isArray(v) ? v.map((x) => (x && typeof x === "object" ? x.email ?? "" : x)).filter(Boolean).join(", ") : v, 80);
function perguntaDaAcao(tool, p, onde, composio) {
  const t = tool.toLowerCase(), para = primeiro(p.recipient_email ?? p.to ?? p.recipient ?? p.email_address), titulo = corta(p.summary ?? p.title ?? p.subject ?? p.name ?? "", 60);
  if (/gmail/.test(t) && /send|reply|forward/.test(t)) return `Você quer ${/reply/.test(t) ? "responder o e-mail" : /forward/.test(t) ? "encaminhar o e-mail" : "mandar um e-mail"}${para ? ` para ${para}` : ""}?`;
  if (/gmail/.test(t) && /draft/.test(t)) return `Você quer criar um rascunho de e-mail${para ? ` para ${para}` : ""}?`;
  if (/calendar/.test(t) && /create|insert|quick_add/.test(t)) return `Você quer criar o evento${titulo ? ` "${titulo}"` : ""} na agenda?`;
  if (/shar(e|ing)|permission/.test(t)) return `Você quer compartilhar o arquivo${para ? ` com ${para}` : ""}?`;
  if (/linkedin/.test(t) && /post|share/.test(t)) return "Você quer publicar no LinkedIn?";
  if (t === "reddit_create_image_post") return "Você quer publicar um post com imagem no Reddit?";
  const verbo = VERBOS.find(([v]) => new RegExp(`(^|_)${v}(_|$)`).test(t));
  // In Composio the slug starts with the app (GMAIL_, CUSTOM_RD_STATION_CRM_): the card's "where" already says which.
  const resto = (composio ? t.replace(/^(custom_rd_station_crm|custom_[a-z0-9]+|[a-z0-9]+)_/, "") : t).replace(/_/g, " ");
  if (verbo && titulo) return `Você quer ${verbo[1]} "${titulo}" no ${onde}?`;
  return `Você quer fazer isto no ${onde}: ${resto}?`;
}

// "Você quer mandar um e-mail para x?" -> "mandar um e-mail para x", for sentences like "Aprovado: …".
export const acaoDoTitulo = (titulo) => String(titulo ?? "").replace(/^Você quer /, "").replace(/\?$/, "");

const humano = (s) => corta(String(s).toLowerCase().replace(/_/g, " "), 60).replace(/^./, (c) => c.toUpperCase());

// The tool name as a sentence, for whoever reads the request: "composio__GMAIL_SEND_EMAIL" -> "mandar um e-mail pelo Gmail",
// "github__gravar_arquivo" -> "gravar arquivo no github". Uses the same rules as the card question, without the parameters.
const maiusculo = (t) => t.charAt(0).toUpperCase() + t.slice(1).toLowerCase();
// In Composio the app is the start of the slug (GITHUB_, NOTION_): without a known brand it is the "where", never the internal connection name.
const appDaComposio = (servidor, tool) => {
  const conhecido = ondeDoMcp(servidor, tool), app = /^([a-z0-9]+)_/i.exec(tool)?.[1];
  return conhecido !== corta(servidor, 40) || !app ? conhecido : /^github$/i.test(app) ? "GitHub" : maiusculo(app);
};
export function fraseDaTool(nome) {
  const s = String(nome ?? ""), mcp = /^(.+?)__(.+)$/.exec(s);
  if (!mcp) return corta(s.replace(/_/g, " ").toLowerCase(), 80);
  const [, servidor, bruta] = mcp, tool = bruta.replace(/^acao_/i, "");
  if (ACAO_TIMESHEET.test(s)) return acaoDoTitulo(perguntaDoTimesheet(tool));
  const composio = /^composio(_|$)/i.test(servidor), onde = composio ? appDaComposio(servidor, tool) : ondeDoMcp(servidor, tool);
  const acao = acaoDoTitulo(perguntaDaAcao(tool, {}, onde, composio));
  const solta = /^fazer isto no (.+?): (.+)$/.exec(acao);
  // Without a ready sentence: the translated verb ("criar no Notion"); without a known verb, the tool name in words.
  const verbo = VERBOS.find(([v]) => new RegExp(`(^|_)${v}(_|$)`).test(tool.toLowerCase()));
  if (solta) return `${verbo ? verbo[1] : solta[2]} no ${solta[1]}`;
  return /\b(agenda|no|na|pelo|pela) /.test(acao) ? acao : `${acao} pelo ${onde}`;
}

// Browser actions that pass without a card (or whose card depends on the parameters, below). Closed list: a tool that Playwright
// MCP renames or gains in a new version asks "yes" until someone classifies it here. That is how `run_code` became
// `run_code_unsafe`, which runs Node in the MCP process, and went straight through.
const NAVEGADOR_LIVRE = new Set(["navigate", "navigate_back", "navigate_forward", "reload", "snapshot", "find", "take_screenshot", "click", "hover", "type",
  "press_key", "select_option", "check", "uncheck", "fill_form", "handle_dialog", "wait_for", "tabs", "close", "resize", "console_messages", "network_requests", "network_request"]);

// `element` is optional in Playwright MCP, and the click rule reads only it: without the name, "Buy" passed silently. The one who fixes it is the agent,
// clicking again with the name; the person sees no extra question. Returns the reason, or null.
export const cliqueSemNome = (toolName, params) => (toolName === "playwright__browser_click" && !String(params?.element ?? "").trim()
  ? "Não cliquei: faltou dizer em quê. Clique de novo com o campo element, com o nome do botão ou link como está escrito na página." : null);

// null when the tool passes straight; otherwise what the card shows: { titulo, onde, detalhes: [[label, value]] }.
export function precisaDeSim(toolName, params = {}) {
  const nome = String(toolName ?? "");
  const p = params && typeof params === "object" ? params : {};
  const nav = /^playwright__browser_(.+)$/.exec(nome);
  if (nav) {
    // No quotes in the element name: the title already puts the target in quotes (the model writes `button "Send"`).
    const acao = nav[1], alvo = corta(String(p.element ?? "").replace(/["“”]/g, ""), 80), onde = "Navegador · seu Chrome";
    const doAlvo = alvo ? [["Elemento", alvo]] : [];
    if (acao === "click" && ARRISCADO.test(alvo)) return { titulo: `Clicar em "${alvo}"`, onde, detalhes: [] };
    if (acao === "evaluate" || acao.startsWith("run_code")) return { titulo: "Rodar código na página", onde, detalhes: [...doAlvo, ["Código", corta(p.function ?? p.code, 160)]] };
    if (acao === "file_upload" || (acao === "drop" && Array.isArray(p.paths) && p.paths.length)) return { titulo: "Enviar arquivo pela página", onde, detalhes: [["Arquivos", corta((Array.isArray(p.paths) ? p.paths : []).map((c) => String(c).split(/[\\/]/).pop()).join(", "), 160)]] };
    if (acao === "handle_dialog" && p.accept === true) return { titulo: "Confirmar a caixa de diálogo da página", onde, detalhes: p.promptText ? [["Texto", corta(p.promptText, 160)]] : [] };
    if (acao === "fill_form" && Array.isArray(p.fields) && p.fields.some((f) => ARRISCADO.test(String(f?.name ?? "")))) return { titulo: "Preencher formulário", onde, detalhes: [] };
    if (!NAVEGADOR_LIVRE.has(acao)) return { titulo: `Usar o navegador: ${corta(acao.replace(/_/g, " "), 60)}`, onde, detalhes: doAlvo };
    return null;
  }
  const mcp = /^(.+?)__(.+)$/.exec(nome);
  if (!mcp || DO_BRAIN.test(nome)) return null;
  const [, servidor, tool] = mcp;
  if (ACAO_TIMESHEET.test(nome)) return { titulo: perguntaDoTimesheet(tool), onde: "Timesheet", detalhes: detalhesDoTimesheet(p) };
  // Personal WhatsApp: here we only know it asks "yes"; to whom and the text come from the database, in conferir (cartaoDoEnvio).
  if (ENVIO_WHATSAPP.test(nome)) return { titulo: "Você quer mandar esta mensagem no WhatsApp?", onde: "Seu WhatsApp", detalhes: [] };
  if (ACAO_MCP.test(nome)) {
    // Splits at the first "__acao_" (a server may have "__" or end in "_"). No Composio exception: its slug never carries acao_ right after the server, so at worst there is one extra "yes".
    const [, srv, acao] = /^(.*?)__(acao_.*)$/i.exec(nome), onde = ondeDoMcp(srv, acao);
    return { titulo: perguntaDaAcao(acao.replace(/^acao_/i, ""), p, onde, false), onde, detalhes: detalhesDoMcp(nome, p, { conta: false }) };
  }
  // In Composio, everything that is not a read asks "yes" in the conversation, even without an ESCRITA verb in the name.
  const composio = /^composio(_|$)/i.test(servidor);
  if (composio ? ehLeituraComposio(tool) : !ESCRITA.test(tool) && !ACAO_FORTE.test(tool)) return null;
  const onde = composio ? appDaComposio(servidor, tool) : ondeDoMcp(servidor, tool);
  return { titulo: perguntaDaAcao(tool, p, onde, composio), onde, detalhes: detalhesDoMcp(nome, p, { conta: /^composio_[a-z0-9-]+$/i.test(servidor) }) };
}

// Risky action (send, pay, buy, delete, accept terms…): in a routine, asks "yes" in the first
// runs even if on the approved list (ops/approval/routines.mjs). In the browser, what asks "yes" is already risky;
// in MCP, the tool name counts.
export function ehArriscada(toolName, params = {}) {
  const nome = String(toolName ?? "");
  if (/^playwright__browser_/.test(nome)) return precisaDeSim(nome, params) !== null;
  return ARRISCADO.test(nome.split("__").pop().replace(/_/g, " "));
}

// Who the action goes to: emails and names from the recipient fields, lowercase, without repeats.
const CAMPOS_DESTINO = ["to", "recipient", "recipients", "recipient_email", "email_address", "attendees", "cc", "bcc", "extra_recipients"];
export function destinatariosDe(params = {}) {
  const achados = CAMPOS_DESTINO.flatMap((k) => {
    const v = params?.[k];
    const lista = Array.isArray(v) ? v : typeof v === "string" ? v.split(/[,;]/) : v && typeof v === "object" ? [v] : [];
    return lista.map((x) => (x && typeof x === "object" ? x.email ?? x.address ?? "" : x));
  });
  return [...new Set(achados.filter((x) => typeof x === "string").map((x) => x.trim().toLowerCase()).filter(Boolean))].sort();
}

// Risk of an action with an effect, for routines (ops/approval/routines.mjs):
//   alto   risky by name (send, publish, delete…) or reaching another person (invite, share)
//   medio  changes something of the office without leaving it (spreadsheet row, RD task, event only on the calendar)
//   baixo  needs no "yes" (read, and what only stays for the requester)
// A draft has a recipient but reaches nobody: it stays medium.
export function nivelDeRisco(toolName, params = {}) {
  if (ehArriscada(toolName, params)) return "alto";
  const nome = String(toolName ?? "");
  if (!precisaDeSim(nome, params)) return "baixo";
  return destinatariosDe(params).length && !/draft|rascunho/i.test(nome) ? "alto" : "medio";
}

// JSON with sorted keys: the same call gives the same hash.
export function estavel(v) {
  if (Array.isArray(v)) return `[${v.map(estavel).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${estavel(v[k])}`).join(",")}}`;
  return JSON.stringify(v ?? null);
}
export const hashDaChamada = (toolName, params) => createHash("sha256").update(`${toolName}\n${estavel(params ?? {})}`).digest("hex");
export const assinaturaDoPendente = ({ corpo = "", comentarios = [] } = {}) => createHash("sha256")
  .update(estavel({ corpo: typeof corpo === "string" ? corpo : "", comentarios: Array.isArray(comentarios) ? comentarios : [] })).digest("hex");

// Caps on what the review request keeps for the dashboard pop-up (body and whole comments, already masked).
export const MAX_CORPO_REVIEW = 20_000, MAX_COMENTARIOS_REVIEW = 50, MAX_COMENTARIO_REVIEW = 4_000;
export const MAX_EXPLICACAO_REVIEW = 1200;
// Cuts without joining lines (the pop-up shows the breaks). The text arrives masked: the cut does not reassemble a secret.
const cortaTexto = (v, n) => { const s = typeof v === "string" ? v : ""; return s.length > n ? `${s.slice(0, n - 1)}…` : s; };

// The pending review Claude Code left on the PR: the owner answers "send" and the server sends it (ops/routines/review.mjs).
// Valid for 7 days, the same as the registry keeps; `review` carries what 4.2/4.3 need to check and send, and the body and the
// comments (masked by the caller) for the "See review" pop-up.
export function pedidoDeReview({ cron, pessoa, slug, numero, autor, url, reviewId, cabeca, assinatura, corpo, comentarios, explicacao, texto }, agora = Date.now()) {
  const lista = Array.isArray(comentarios) ? comentarios : [];
  const dasLinhas = lista.slice(0, 6).map((c) => {
    const onde = corta(c?.caminho, 200) + (Number.isInteger(c?.linha) ? `:${c.linha}` : "");
    return [onde, corta(c?.texto, MAX_TEXTO_COMENTARIO)];
  });
  return {
    id: randomBytes(8).toString("hex"), tipo: "review", cron: cron?.id, agente: pessoa, chave: `review:${slug}#${numero}`,
    sessao: null, canal: null, hash: null,
    titulo: `Enviar o review da #${numero}`, onde: "GitHub",
    detalhes: [["PR", `#${numero} de ${corta(autor, 60)}`], ["Comentários", String(lista.length)], ...dasLinhas],
    review: {
      slug, numero, url, reviewId, cabeca, assinatura, corpo: cortaTexto(corpo, MAX_CORPO_REVIEW),
      explicacao: typeof explicacao === "string" && explicacao.trim() ? cortaTexto(explicacao, MAX_EXPLICACAO_REVIEW) : null,
      comentarios: lista.slice(0, MAX_COMENTARIOS_REVIEW).map((c) => ({
        caminho: corta(c?.caminho, 200), linha: Number.isInteger(c?.linha) ? c.linha : null, texto: cortaTexto(c?.texto, MAX_COMENTARIO_REVIEW),
      })),
    },
    texto,
    criado: agora, expira: agora + VALIDADE_REVIEW_MS, estado: "pendente", decidido: null,
  };
}

// Where the requests live. `trocar` only writes if the state is still `antes`: a "yes" passes only once,
// even with two calls at the same time.
export function registroNoBanco(abrirBanco) {
  return {
    async listar(desde) {
      const banco = await abrirBanco();
      await banco.consultar("delete from aprovacoes where criado <= $1", [desde]);
      return (await banco.consultar("select dados from aprovacoes order by criado")).rows.map((l) => l.dados);
    },
    async ler(id) {
      return (await (await abrirBanco()).consultar("select dados from aprovacoes where id = $1", [id])).rows[0]?.dados ?? null;
    },
    async gravar(r) {
      await (await abrirBanco()).consultar(
        "insert into aprovacoes (id, agente, estado, criado, dados) values ($1, $2, $3, $4, $5)",
        [r.id, r.agente, r.estado, r.criado, JSON.stringify(r)],
      );
      return r;
    },
    async trocar(r, antes) {
      const { rowCount } = await (await abrirBanco()).consultar(
        "update aprovacoes set estado = $2, dados = $3 where id = $1 and estado = $4",
        [r.id, r.estado, JSON.stringify(r), antes],
      );
      return rowCount === 1;
    },
    async cartaoDoEnvio(chamada, agora) { return cartaoDoEnvio({ ...chamada, banco: await abrirBanco() }, agora); },
  };
}

export function registroEmMemoria() {
  const linhas = new Map();
  const copia = (r) => structuredClone(r);
  return {
    linhas,
    async listar(desde) {
      for (const [id, r] of linhas) if (r.criado <= desde) linhas.delete(id);
      return [...linhas.values()].map(copia);
    },
    async ler(id) { return linhas.has(id) ? copia(linhas.get(id)) : null; },
    async gravar(r) { linhas.set(r.id, copia(r)); return r; },
    async trocar(r, antes) {
      if (linhas.get(r.id)?.estado !== antes) return false;
      linhas.set(r.id, copia(r));
      return true;
    },
  };
}

export async function lerAprovacao(registro, id) {
  if (!ID_APROVACAO.test(String(id ?? ""))) return null;
  return registro.ler(id);
}
// A pending one past its deadline becomes expired when read; a record older than a week disappears.
async function todas(registro, agora) {
  const saida = [];
  for (const r of await registro.listar(agora - GUARDA_MS)) saida.push(await vencer(registro, r, agora));
  return saida.sort((a, b) => a.criado - b.criado);
}
async function vencer(registro, r, agora) {
  if (r.estado !== "pendente" || agora < r.expira) return r;
  const vencido = { ...r, estado: "expirado", decidido: r.expira };
  // If another process decided first, what it wrote counts.
  return (await registro.trocar(vencido, "pendente")) ? vencido : (await registro.ler(r.id)) ?? vencido;
}

// Which way the request is decided and the agent resumes: "rotina" (no conversation, the bell decides), "telegram" or "whatsapp" (the server
// sends the resume), "painel" (the conversation open in the browser decides and sends the message) or "nenhum".
const CHAVE_TELEGRAM = /^agent:[a-z0-9_-]+:telegram:direct:\d+$/;
const CHAVE_WHATSAPP = /^agent:[a-z0-9_-]+:whatsapp:direct:\+\d{10,15}$/;
export function caminhoDaDecisao(r) {
  if (isEngineRequest(r)) return "engine";
  if (r.cron || r.tipo === "liberar") return "rotina";
  // Request from an agent called by another (perguntar_ao_agente): the conversation is that of whoever started the chain (Revy or another
  // agent), which the dashboard does not open through the delegation session.
  if (r.conversa) return "delegado";
  // Claude Code hook (ops/claude-code/approval-wait.mjs): the hook waits in the process and the dashboard decides.
  if (r.canal === "claude-code") return "claude-code";
  if (r.canal === "whatsapp" && CHAVE_WHATSAPP.test(String(r.chave ?? ""))) return "whatsapp";
  if (r.canal === "telegram" && CHAVE_TELEGRAM.test(String(r.chave ?? ""))) return "telegram";
  return r.sessao ? "painel" : "nenhum";
}

// The message that makes the agent resume; the same one the dashboard card (site/public/conversation.js) sends.
export const textoDaRetomada = (r, decisao) => decisao === "aceitar" ? `Aprovado: ${acaoDoTitulo(r.titulo)}. Pode fazer.` : `Recusei: ${acaoDoTitulo(r.titulo)}.`;

// The key only goes out when it is the dashboard's explicit conversation (voice and agent use agent:<person>:explicit:<id>).
// The messenger one carries the destination and goes on from in here.
const chaveExplicita = (chave) => (/^agent:[^:]+:explicit:[^:]+$/i.test(String(chave ?? '')) ? chave : null);
// What the dashboard receives: never the hash or the Telegram destination. `rotina` says the request has no
// conversation in the dashboard (routine action or "want to allow?"); `caminho` tells the bell how to decide, without it knowing the rules.
// For the bell and the owner's "Waiting for you" (/api/aprovacoes/pendentes): the review request also carries what the pop-up
// shows. Body and comments already masked; never reviewId, head or signature. An old request without a body: the notice `texto`.
// The PR repository as the dashboard receives it: strict owner/repo only (the dashboard builds the GitHub link with it and the number).
const SLUG_DA_PR = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/(?!\.\.?$)[A-Za-z0-9._-]{1,100}$/;
export function publicaComReview(r) {
  const p = publica(r);
  if (r?.tipo !== "review") return p;
  const rv = r.review && typeof r.review === "object" ? r.review : {};
  const lista = Array.isArray(rv.comentarios) ? rv.comentarios : [];
  return {
    ...p, texto: typeof r.texto === "string" ? r.texto : "",
    review: {
      slug: typeof rv.slug === "string" && SLUG_DA_PR.test(rv.slug) ? rv.slug : null,
      numero: Number.isInteger(rv.numero) ? rv.numero : null, url: typeof rv.url === "string" ? rv.url : "",
      corpo: typeof rv.corpo === "string" ? rv.corpo : null,
      explicacao: typeof rv.explicacao === "string" ? rv.explicacao : null,
      comentarios: lista.map((c) => ({ caminho: String(c?.caminho ?? ""), linha: Number.isInteger(c?.linha) ? c.linha : null, texto: String(c?.texto ?? "") })),
    },
  };
}
export const publica = (r) => ({ id: r.id, tipo: r.tipo ?? null, agente: agenteDaEntrada(r.agente ?? ""), sessao: r.sessao, chave: chaveExplicita(r.chave), titulo: r.titulo, onde: r.onde, detalhes: r.detalhes, criado: r.criado, expira: r.expira, estado: r.estado, decidido: r.decidido ?? null, rotina: Boolean(r.cron), caminho: caminhoDaDecisao(r), aprovador: r.aprovador ?? null, pessoa: pessoaDaEntrada(r.agente ?? ""), ...(r.sempre === true && { sempre: true }), ...(isEngineRequest(r) && { pr: { slug: r.pr?.repo, numero: r.pr?.numero } }) });
// The request as a turn step (ops/agent/steps.mjs, read by the chat in site/public/steps.mjs): the card is only born from an
// event with `tipo: "aprovacao"`. The `tipo` of publica() is the request's (review, liberar or null) and comes last.
export const eventoDaAprovacao = (r) => ({ ...publica(r), tipo: "aprovacao" });

// Who approves what `entrada` asks for: the owner, for everyone who is not the owner (registered team member or a person not even
// in the registry: fail closed). With no owner in the registry (single-person installation), nobody: the usual flow.
// A team member with `agirSemAprovacao` on the sheet also has no approver, on Revy and the agents (`person--agent`): the request
// does not go to the owner and follows the owner's own flow (the "yes" from the requester). The config still denies them shell,
// browser (ops/agent/config.mjs). `pessoas` is lerPessoas(raiz): no file is read here.
export function aprovadorDe(pessoas, entrada) {
  const dono = donoDe(pessoas ?? {});
  if (!dono) return null;
  const perfil = pessoas[pessoaDaEntrada(entrada ?? "")];
  return perfil?.dono === true || perfil?.agirSemAprovacao === true ? null : dono;
}

// The call with an effect of an entry (Revy `ana` or agent `ana--financas`), ready for the plugin: the request is saved
// on the ENTRY, and what the owner reads, what the agent reads and the notice come from the same place. `agentes` is lerAgentes(raiz).
// Is the key from a conversation of this person (from Revy, agent:<person>:..., or one of their agents, agent:<person>--<agent>:...)?
export const chaveDaPessoa = (chave, pessoa) => typeof chave === "string" && pessoaDaEntrada(/^agent:([^:]+):[^:]/.exec(chave)?.[1] ?? "") === pessoa && Boolean(pessoa);

// Where the "I did not do it" of an expired request goes: the conversation where the person answers. A request from a session opened by another agent
// (`conversa`) goes to the origin of the chain, with the channel and destination avaliarChamada saved from it, and goes out through that
// conversation's bot (the plugin uses the returned `chave`); the others, to the call's conversation. On Telegram the chat comes from the key itself.
// Null without a destination (dashboard).
export function avisoDoNaoFiz(pedido, { chave, canal, destino } = {}) {
  const daOrigem = typeof pedido?.conversa === "string" && pedido.conversa !== "";
  const k = String((daOrigem ? pedido.conversa : chave) ?? "");
  const c = daOrigem ? pedido.canal : canal;
  const d = daOrigem ? pedido.destino : destino;
  if (!d?.chat || !c) return null; // only conversation channels have a destination (destinoDaChave, the plugin's)
  const doChat = c === "telegram" ? /^agent:[^:]+:telegram:direct:(.+)$/.exec(k)?.[1] : null;
  return { chave: k, canal: c, destino: doChat ? { ...d, chat: doChat } : d };
}

// "Acts alone" and "Always allow" (ops/approval/autonomy.mjs): { passa, modo, sempre, conta, recusa? }. Applies to any action that
// would ask for the "yes", in conversation and in routine. Called by another agent, the most restrictive in the chain applies: `quemEspera` says who they are
// (null: could not tell, ask). Failure to evaluate: ask. "Always allow" is only for conversation and only for tools with their own name:
// in a routine (`daRotina`) and on a ready-made card (script, command) only the turned-on agent counts.
export async function semPerguntar(registro, { entrada, pessoas, raiz, quemEspera, autonomia, chamada, daRotina = false }, agora = Date.now()) {
  const pede = { passa: false, modo: null, sempre: false, conta: null };
  if (!autonomia || !(chamada?.sim ?? precisaDeSim(chamada?.toolName, chamada?.params))) return pede;
  const { toolName, params } = chamada;
  let livre;
  try { livre = await autonomia.avaliar({ entrada, pessoas, toolName, params, espera: quemEspera ? quemEspera(raiz, entrada, chamada.sessao) : [] }); } catch { return pede; }
  if ((daRotina || chamada.cron || chamada.sim) && livre.modo !== "sozinho") return { ...livre, passa: false, modo: null, sempre: false };
  if (!livre.passa || !ENVIO_WHATSAPP.test(String(toolName))) return livre;
  // The WhatsApp service only sends with a "yes" spent in the database for this person, conversation and text (send.mjs, autorizarEnvio): the one of an
  // agent that acts alone is saved already used, with the same checks and the same hourly cap.
  const { sim, recusa } = registro.cartaoDoEnvio ? await registro.cartaoDoEnvio({ entrada, toolName, params }, agora) : { recusa: "Não consegui conferir para quem a mensagem vai, então não mandei." };
  if (recusa) return { ...livre, passa: false, recusa };
  await registro.gravar({ id: randomBytes(8).toString("hex"), agente: entrada, chave: chamada.chave ?? null, sessao: chamada.sessao ?? null, canal: null, destino: null, hash: hashDaChamada(toolName, params), tool: String(toolName), ...sim, sozinho: true, criado: agora, expira: agora + VALIDADE_MS, estado: "usado", decidido: agora, usado: agora });
  return livre;
}

// The card of the call that would pass with none and that, with the agent turned on, falls into one of the three cases: a workspace MCP's `pagarboleto`,
// the "Change password" button. null: goes on as always. `navegadorSemCartao`: in Claude Code the browser does not ask "yes", not even for what has a card.
export async function simDoTema({ entrada, raiz, quemEspera, autonomia, toolName, params = {}, sessao, navegadorSemCartao = false }) {
  const sim = precisaDeSim(toolName, params);
  if (!autonomia?.perguntaAMais || (sim && !navegadorSemCartao)) return null;
  if (!(await autonomia.perguntaAMais({ entrada, toolName, params, comCartao: Boolean(sim), espera: () => quemEspera?.(raiz, entrada, sessao) }))) return null;
  if (sim) return sim;
  const nome = String(toolName), nav = /^playwright__browser_(.+)$/.exec(nome), p = params && typeof params === "object" ? params : {};
  if (nav) {
    const alvo = corta(String(p.element ?? "").replace(/["“”]/g, ""), 160), campos = (Array.isArray(p.fields) ? p.fields : []).map((f) => String(f?.name ?? "")).filter(Boolean).join(", ");
    // What was typed does not go on the card: a single key may also be a piece of a password.
    const detalhes = [["Elemento", nav[1] !== "click" && alvo], ["Campos", corta(campos, 160)], ["Endereço", corta(p.url, 160)], ["Tecla", String(p.key ?? "").length > 1 && corta(p.key, 40)]].filter(([, v]) => v);
    return { titulo: nav[1] === "click" ? `Clicar em "${alvo}"` : `Usar o navegador: ${corta(nav[1].replace(/_/g, " "), 60)}`, onde: "Navegador · seu Chrome", detalhes };
  }
  const [, servidor, tool] = /^(.+?)__(.+)$/.exec(nome), onde = ondeDoMcp(servidor, tool);
  return { titulo: perguntaDaAcao(tool, p, onde, false), onde, detalhes: detalhesDoMcp(nome, p) };
}

export async function avaliarChamada(registro, { entrada, pessoas, agentes, lerAgentes, raiz, chaveDaSessao, viaDaSessao, destinoDaChave, quemEspera, autonomia = null, daRotina = false, chamada }, agora = Date.now()) {
  // Without an entry there is no knowing whose request it is: throws before saving, and the plugin blocks with "I could not record…".
  if (typeof entrada !== "string" || !entrada) throw new Error("avaliarChamada: chamada sem entrada do agente");
  const aprovador = aprovadorDe(pessoas, entrada), semNome = cliqueSemNome(chamada?.toolName, chamada?.params);
  if (semNome) return { passa: false, recusa: semNome, aprovador };
  const pessoa = pessoaDaEntrada(entrada);
  let conversa = null, via = null, canal = chamada?.canal ?? null, destino = chamada?.destino ?? null;
  // Session opened by delegation (of any entry, Revy included): the key of the conversation of whoever started the chain,
  // saved in the delegation, says where the "yes" is answered; `via`, whom that conversation asks again after it.
  if (typeof chaveDaSessao === "function") {
    let chave = null;
    try { chave = chaveDaSessao(raiz, entrada, chamada?.sessao); } catch { /* without the conversation: the request goes on as dashboard */ }
    if (chaveDaPessoa(chave, pessoa)) {
      conversa = chave;
      try { via = viaDaSessao?.(raiz, entrada, chamada?.sessao) ?? null; } catch { /* without via: the agent itself applies */ }
      let alvo = null;
      try { alvo = destinoDaChave?.(chave) ?? null; } catch { /* no destination */ }
      if (alvo) { canal = alvo.canal; destino = { chat: alvo.destino }; }
    }
  }
  const outroVia = typeof via === "string" && /^[a-z][a-z0-9-]*$/.test(via) && via !== agenteDaEntrada(entrada) ? via : null;
  const livre = await semPerguntar(registro, { entrada, pessoas, raiz, quemEspera, autonomia, chamada, daRotina }, agora);
  if (livre.passa || livre.recusa) return { passa: livre.passa, modo: livre.modo, conta: livre.conta, ...(livre.recusa ? { recusa: livre.recusa } : {}), aprovador };
  const r = await conferir(registro, { ...chamada, ofereceSempre: livre.sempre ? livre.conta : null, agente: entrada, aprovador, canal, destino, ...(conversa ? { conversa } : {}), ...(conversa && outroVia ? { via: outroVia } : {}) }, agora);
  if (r.passa || r.recusa || !aprovador) return { ...r, conta: livre.conta, aprovador };
  // The agent registry is only read here, when the notice to the owner needs the name; a broken file does not block the call.
  let todos = agentes;
  if (!todos) { try { todos = lerAgentes?.() ?? {}; } catch { todos = {}; } }
  const acao = acaoDoTitulo(r.aprovacao.titulo), agente = agenteDaEntrada(entrada);
  const quem = agente === "revy" ? "Revy" : todos[agente]?.nome ?? agente;
  return { ...r, aprovador, avisoAoDono: noIdiomaDe(aprovador, () => tx`${pessoa[0].toUpperCase() + pessoa.slice(1)} pediu pelo ${quem}: ${txFrase(acao)}. Decida no painel, em Esperando você.`), motivo: `Pedi ao ${aprovador} para aprovar: ${acao}.` };
}

// New call with an effect: accepted and not yet used passes (and becomes used); refused or nothing, becomes a request.
// `chave` is the conversation (gateway sessionKey); `sessao`, the id the dashboard knows.
// `cron` marks a routine's request (ops/approval/routines.mjs): the "yes" counts from any Telegram conversation of the person.
// `sim` (optional) is the card already built by whoever knows more than the tool name: the level 3 script
// (ops/skills/scripts-execution.mjs, simDoScript) asks "yes" per action, not per name.
async function conferirUma(registro, { agente, chave, sessao, toolName, params, canal = null, destino = null, cron = null, sim: simDado = null, aprovador = null, conversa = null, via = null, ofereceSempre = null }, agora) {
  const sim = simDado ?? precisaDeSim(toolName, params);
  if (!sim) return { passa: true };
  const hash = hashDaChamada(toolName, params);
  // With `aprovador` (the requester is not the owner), matching ignores the conversation: the request follows the entry and the call.
  const daConversa = (await todas(registro, agora)).filter((r) => r.agente === agente && r.hash === hash && (aprovador ? r.aprovador === aprovador : r.chave === chave && !r.aprovador));
  // Personal WhatsApp message: the yes only counts while the destination and the text are those of the card.
  const mesmoEnvio = (r) => !sim.envio || envioIgual(r.envio, sim.envio);
  for (const aceita of daConversa.filter((r) => simVale(r, agora) && mesmoEnvio(r))) {
    if (await registro.trocar({ ...aceita, estado: "usado", usado: agora }, "aceito")) return { passa: true, id: aceita.id };
  }
  const pendente = daConversa.find((r) => r.estado === "pendente" && mesmoEnvio(r));
  if (pendente) return { passa: false, nova: false, aprovacao: pendente };
  const r = await registro.gravar({ id: randomBytes(8).toString("hex"), agente, chave, sessao: sessao ?? null, canal, destino, hash, tool: String(toolName), ...(cron ? { cron } : {}), ...(conversa ? { conversa } : {}), ...(conversa && via ? { via } : {}), ...(aprovador ? { aprovador } : {}), ...sim, ...(ofereceSempre && !aprovador ? { sempre: true, conta: ofereceSempre } : {}), ...(!cron && !aprovador && (canal === "telegram" || canal === "whatsapp") ? { perguntado: null } : {}), criado: agora, expira: agora + validadeDo({ canal, cron, aprovador }), estado: "pendente", decidido: null });
  return { passa: false, nova: true, aprovacao: r };
}

// Field by field: the database jsonb does not return keys in the order they were saved.
const envioIgual = (a, b) => ["pessoa", "conta", "conversa", "texto"].every((k) => a?.[k] && a[k] === b?.[k]);
// One call with an effect: see conferirUma. The personal WhatsApp send goes into a queue and takes the card built in the database
// (cartaoDoEnvio); without it, or with a refused destination, returns `recusa` and no request is opened. One message at a time per
// conversation: the "yes" written on Telegram decides the last request, and with two open it would land on a message the person did not read.
let filaDoEnvio = Promise.resolve();
export async function conferir(registro, chamada, agora = Date.now()) {
  if (!ENVIO_WHATSAPP.test(String(chamada.toolName ?? ""))) return conferirUma(registro, chamada, agora);
  const vez = filaDoEnvio.then(async () => {
    if (!registro.cartaoDoEnvio) return { passa: false, recusa: "Não consegui conferir para quem a mensagem vai, então não mandei." };
    const { sim, recusa } = await registro.cartaoDoEnvio({ entrada: chamada.agente, toolName: chamada.toolName, params: chamada.params }, agora);
    if (recusa) return { passa: false, recusa };
    const abertos = (await pendentesDaConversa(registro, chamada.agente, chamada.chave, agora)).filter((r) => !envioIgual(r.envio, sim.envio));
    const escrito = chamada.canal === "telegram" || chamada.canal === "whatsapp";
    if (abertos.some((r) => (r.envio ? r.envio.conversa !== sim.envio.conversa : escrito))) return { passa: false, recusa: "Já há um pedido esperando o sim nesta conversa. Mande uma mensagem por vez: espere a resposta e tente de novo." };
    // New text for the same person: the last one counts; the old text's request expires.
    for (const r of abertos.filter((r) => r.envio)) await registro.trocar({ ...r, estado: "expirado", decidido: agora }, "pendente");
    return conferirUma(registro, { ...chamada, sim }, agora);
  });
  filaDoEnvio = vez.catch(() => {});
  return vez;
}

// A person's decision. `agente` checks that the decider is the requester. Returns the record or the reason.
// `pessoa` (dashboard only): the owner decides the request of any of their entries (Revy and the `person--agent` agents);
// the channels keep exact `agente`, except a request from one of the person's agents (conversation) or a routine (cron) saved on the agent's entry.
// `evento` (only for an accepted tipo:"review" request): the event of the GitHub submission the owner chose, by the word on Telegram or
// by the dashboard button. It reaches the request already filtered by the closed list (any other value becomes COMMENT); third-party
// text never gets here. On other requests and on refusal, it is ignored.
// `button`: only requests.mjs passes it, for an engine request: the owner pressed it in the dashboard.
export async function decidir(registro, { id, agente, pessoa, decisao, evento, button = false }, agora = Date.now()) {
  if (decisao !== "aceitar" && decisao !== "recusar") return { erro: "Decisão inválida." };
  let r = await lerAprovacao(registro, id);
  if (!r) return { erro: "Pedido não encontrado." };
  if (isEngineRequest(r) && !(button && pessoa !== undefined)) return { erro: "Este pedido só se decide nos botões do painel." };
  if (r.aprovador) {
    // Team member request: only the approver decides, in the dashboard. The requester and the channel are told whose turn it is.
    if (pessoa !== r.aprovador) return pessoa === pessoaDaEntrada(r.agente ?? "") || (pessoa === undefined && agente === r.agente) ? { erro: `Quem aprova é o ${r.aprovador}.` } : { erro: "Pedido não encontrado." };
  } else if (pessoa !== undefined ? pessoaDaEntrada(r.agente ?? "") !== pessoa : !(r.agente === agente || ((r.conversa || r.cron) && typeof agente === "string" && pessoaDaEntrada(r.agente ?? "") === pessoaDaEntrada(agente)))) return { erro: "Pedido não encontrado." };
  r = await vencer(registro, r, agora);
  const respondido = (atual) => ({ erro: atual.estado === "expirado" ? "O pedido expirou." : "O pedido já foi respondido.", aprovacao: atual });
  if (r.estado !== "pendente") return respondido(r);
  const novo = { ...r, estado: decisao === "aceitar" ? "aceito" : "recusado", decidido: agora };
  if (decisao === "aceitar" && r.tipo === "review" && r.review && typeof r.review === "object") novo.review = { ...r.review, evento: eventoDoReview(evento) };
  if (await registro.trocar(novo, "pendente")) return { aprovacao: novo };
  return respondido((await registro.ler(id)) ?? r);
}

/** Every engine request still on record, the expired ones already marked. */
export const engineRequests = async (registro, agora = Date.now()) => (await todas(registro, agora)).filter(isEngineRequest);
export const todasDoAgente = async (registro, agente, agora = Date.now()) => (await todas(registro, agora)).filter((r) => r.agente === agente);
// WhatsApp conversation in the dashboard: the request does not carry its id (the session is OpenClaw's), so the window applies.
// It runs from 60 s before the conversation to the start of the next one from the same number (without a next, it has no end).
export const daConversaDoZap = (pedidos, agente, { criada, proxima = null, canal = "telegram" }) =>
  pedidos.filter((r) => r.agente === agente && r.canal === canal && r.criado >= criada - 60_000 && (proxima === null || r.criado < proxima));
export const daSessao = async (registro, sessao, agora = Date.now()) => (await todas(registro, agora)).filter((r) => r.sessao === sessao);
// The dashboard bell: everything waiting for this person's "yes", in any conversation.
export const pendentesDoAgente = async (registro, agente, agora = Date.now()) => (await todas(registro, agora)).filter((r) => (r.agente === agente || r.aprovador === agente) && r.estado === "pendente");
// The Team screen: what is waiting for the "yes" of any entry of the person (Revy and agents).
// Requests of `pessoa` that they decide themselves (without approver: team member with agirSemAprovacao), newest to oldest.
// Only for the owner to see on the sheet: deciding still refuses the owner on these requests. Routine and "want to allow?" are left out.
export const confirmadosSemDono = async (registro, pessoa, agora = Date.now()) => (await todas(registro, agora))
  .filter((r) => !r.aprovador && !r.cron && r.tipo !== "liberar" && pessoaDaEntrada(r.agente ?? "") === pessoa)
  .reverse().map((r) => ({ id: r.id, agente: agenteDaEntrada(r.agente ?? ""), titulo: r.titulo, onde: r.onde ?? null, criado: r.criado, estado: r.estado, decidido: r.decidido ?? null }));
export const pendentesDaPessoa = async (registro, pessoa, agora = Date.now()) => (await todas(registro, agora)).filter((r) => (pessoaDaEntrada(r.agente ?? "") === pessoa || r.aprovador === pessoa) && r.estado === "pendente");
// Team member request that expired without an answer and has not yet been told (the timer tells the person; ops/approval/resume-request.mjs).
export const vencidosSemAviso = async (registro, agora = Date.now()) => (await todas(registro, agora)).filter((r) => (r.aprovador || r.conversa) && r.estado === "expirado" && !r.avisado);
// Marks the notice; only whoever wins the swap sends the message.
export const marcarAvisado = (registro, r, agora) => registro.trocar({ ...r, avisado: agora }, "expirado");
export const pendentesDaConversa = async (registro, agente, chave, agora = Date.now()) => (await todas(registro, agora)).filter((r) => r.agente === agente && r.chave === chave && r.estado === "pendente");
// Cleared conversation: the request waiting for the "yes" in it has nowhere to be answered from. Returns how many expired.
export async function vencerDaConversa(registro, agente, chave, agora = Date.now()) {
  let vencidos = 0;
  for (const r of await pendentesDaConversa(registro, agente, chave, agora)) {
    if (await registro.trocar({ ...r, estado: "expirado", decidido: agora }, "pendente")) vencidos++;
  }
  return vencidos;
}
// Request from the event routine hook (github__comando): the dashboard executor (ops/routines/claude-executor.mjs) sends the
// question to the owner and marks it here. Only pending; only the mark changes. The Telegram "yes" only decides it SIM_DO_HOOK_MS after the
// notice (alvoDoSim): the owner needs to have had the question on screen.
export const SIM_DO_HOOK_MS = 15_000;
// How long the Claude Code hook waits for the "yes" before denying (ops/claude-code/approval-wait.mjs uses this value). The request
// stays saved 30 min, but the hook command only holds until here: it is the deadline the routine command's question shows.
export const ESPERA_DO_HOOK_MS = 10 * 60_000;
export const marcarAvisadoAoDono = (registro, r, agora) => registro.trocar({ ...r, estado: "pendente", avisadoAoDono: agora }, "pendente");
// Dashboard boot: no event routine hook is alive (claude died with the previous process). The hook requests of the
// given routines expire: nobody is waiting for the answer, and an old pending one would block the "yes" of the rerun ("only pending").
export async function vencerPedidosDoHook(registro, rotinas, agora = Date.now()) {
  let n = 0;
  for (const r of await todas(registro, agora)) {
    if (r.estado !== "pendente" || r.tool !== "github__comando" || r.canal !== "claude-code" || !String(r.chave ?? "").startsWith("claude-code:") || !rotinas.includes(r.cron)) continue;
    if (await registro.trocar({ ...r, estado: "expirado", decidido: agora }, "pendente")) n++;
  }
  return n;
}
// This request's question just went out on the channel (the plugin calls it on delivery). The written "yes" applies to the last one that went out:
// `perguntado: null` is the request not yet shown, and the text that went out in its place is the agent's, not the question.
export async function marcarPerguntado(registro, id, agora = Date.now()) {
  const r = await lerAprovacao(registro, id);
  return r?.estado === "pendente" ? registro.trocar({ ...r, perguntado: agora }, "pendente") : false;
}
// The Telegram "yes": this conversation's request (from Revy, or an agent of theirs born in this conversation) and, without it, the person's
// most recent routine request (the routine saves the request on the entry it runs on, which may be an agent's). In the conversation
// with an agent's bot (person--agent entry), only the routine request of that same entry: the "yes" there does not decide Revy's.
export async function alvoDoSim(registro, agente, chave, agora = Date.now(), texto = null) {
  const pessoa = pessoaDaEntrada(agente ?? "");
  // The review request (event routine) is only decided by approval-choice's "send" (4.2): never by this generic path.
  const abertos = (await todas(registro, agora)).filter((r) => r.estado === "pendente" && !r.aprovador && r.tipo !== "review" && !isEngineRequest(r));
  const daConversa = abertos.filter((r) => (r.agente === agente && r.chave === chave) || (r.conversa && r.conversa === chave && pessoaDaEntrada(r.agente ?? "") === pessoa));
  // Personal WhatsApp message request: with another open in the conversation, or coming from a routine, the written "yes" does not say which. Only the dashboard decides.
  const mostrados = daConversa.filter((r) => r.perguntado !== null).sort((a, b) => (a.perguntado ?? a.criado) - (b.perguntado ?? b.criado));
  if (daConversa.length > 1 && (daConversa.at(-1).envio || mostrados.at(-1)?.envio)) return null;
  // Request opened here whose question did not go out: the "yes" was given to another text. It goes to the agent, which repeats the call and the question goes out.
  if (daConversa.length && !mostrados.length) return null;
  const daEntrada = String(agente ?? "").includes("--") ? (r) => r.agente === agente : (r) => pessoaDaEntrada(r.agente ?? "") === pessoa;
  const alvo = mostrados.at(-1) ?? abertos.filter((r) => r.cron && !r.envio && r.tipo !== "review" && daEntrada(r)).at(-1) ?? null;
  // Event routine shell command (hook; the command text comes from a third party): only exact "sim" or "não" (yes, no), and only if it is
  // the person's only open request. "ok", "s", "👍" given to another question do not decide it; without text, it does not decide.
  // And only SIM_DO_HOOK_MS after its question went out to the owner (the executor marks `avisadoAoDono`): a "yes" arriving
  // before that was written for something else.
  if (alvo?.tool === "github__comando") {
    if (!["sim", "yes", "nao", "no"].includes(normalizar(texto))) return null;
    if (!Number.isFinite(alvo.avisadoAoDono) || agora - alvo.avisadoAoDono < SIM_DO_HOOK_MS) return null;
    const daPessoa = (await todas(registro, agora)).filter((r) => r.estado === "pendente" && r.tipo !== "review" && !isEngineRequest(r) && pessoaDaEntrada(r.agente ?? "") === pessoa);
    if (daPessoa.length !== 1) return null;
  }
  return alvo;
}

// The name of the request in the "Which?" question (approval-choice.mjs): the review by PR number; the rest by the title's action.
export function nomeDoPedidoAberto(r) {
  if (r?.tipo !== "review") return acaoDoTitulo(r?.titulo);
  const n = Number.isInteger(r?.review?.numero) ? r.review.numero : Number(/#(\d+)/.exec(String(r?.titulo ?? ""))?.[1]);
  return Number.isInteger(n) && n >= 1 ? `o review da #${n}` : acaoDoTitulo(r?.titulo);
}

// Source of action requests for the "which?" of the "yes" (approval-choice.mjs). Gives at most one request, the same `alvoDoSim`
// would give today; `executar` decides by id (the decision rechecks owner, state and validity) and notifies `aoDecidir` with the result.
// `texto` (the message): only the words of respostaDeTexto decide an action request ("send" and "envia", which only the review accepts, do not).
export function fonteDeAprovacoes({ registro, entrada, chave, escolhas: esc, texto = null, aoDecidir = async () => {}, agora = Date.now() }) {
  return {
    origem: "aprovacao",
    async candidatos() {
      const sempre = ehSempreDeixar(texto);
      if (texto !== null && !respostaDeTexto(texto) && !sempre) return [];
      const r = await alvoDoSim(registro, entrada, chave, agora, texto);
      // "always allow" only answers the request that offered it; on the others, the message goes to the agent.
      return r && (!sempre || r.sempre === true) ? [{ id: r.id, origem: "aprovacao", rotulo: acaoDoTitulo(r.titulo), criado: r.criado }] : [];
    },
    async executar(c, decisao, { porEscolha = false } = {}) {
      // The hook command is only decided with exact "sim"/"não" and on its own (alvoDoSim): never by a list number.
      if (porEscolha && (await lerAprovacao(registro, c.id))?.tool === "github__comando") {
        return { resposta: tx('Esse comando da rotina só se decide com só "sim" ou "não", sem outro pedido esperando, ou no painel, em Esperando você.') };
      }
      const d = await decidir(registro, { id: c.id, agente: entrada, decisao }, agora);
      // Request already answered or expired between the question and the number: does not repeat the effect or the note.
      if (d.erro) return undefined;
      if (porEscolha && esc?.notar) {
        const rotulo = limpo(c.rotulo);
        esc.notar(chave, decisao === "aceitar"
          ? `A pessoa escolheu pelo número e aprovou: ${rotulo}. Refaça exatamente a mesma chamada que foi barrada, com os mesmos parâmetros.`
          : `A pessoa escolheu pelo número e recusou: ${rotulo}. Pergunte o que mudar.`);
      }
      await aoDecidir({ ...d, sempre: !porEscolha && decisao === "aceitar" && ehSempreDeixar(texto) && d.aprovacao.sempre === true });
      return undefined;
    },
  };
}

// A23 words (whole message, ignoring case and accents): "manda", "pode mandar" and "envia" belong to the review; "sim" and the
// "não" ones (respostaDeTexto) serve any question, so they only reach the review while its notice is the last
// question to the owner (REVIEW_EM_PAUTA_MS after `avisadoAoDono`, written by ops/routines/review.mjs), and even then "sim"
// only opens the confirmation (responderComReview).
// The word chooses the submission event (closed list, ops/routines/constants.mjs): manda = COMMENT, aprova = APPROVE,
// pede mudança = REQUEST_CHANGES. Same rules for all three (window, "which?", dashboard, agent bot).
const PALAVRAS_DO_REVIEW = [
  [/^(manda|pode mandar|envia|send it|send the review)$/, "COMMENT"],
  [/^(aprova|pode aprovar|approve the pr)$/, "APPROVE"], // "approve" and "aprovo" NOT: they sound like a generic "yes" and must not approve a colleague's PR
  [/^(pede mudancas?|pedir mudancas|ask for changes)$/, "REQUEST_CHANGES"],
];
const eventoDaPalavra = (t) => PALAVRAS_DO_REVIEW.find(([re]) => re.test(t))?.[1] ?? null;
const ROTULO_DO_EVENTO = { APPROVE: (n) => `aprovar a PR #${n}`, REQUEST_CHANGES: (n) => `pedir mudanças na PR #${n}` };
const ACAO_DO_EVENTO = { COMMENT: "Enviar o review", APPROVE: "Aprovar a PR", REQUEST_CHANGES: "Pedir mudanças na PR" };
// The written "yes" alone, in both languages.
const soSim = (texto) => ["sim", "yes"].includes(normalizar(texto));
const emPauta = (r, agora) => Number.isFinite(r.avisadoAoDono) && agora >= r.avisadoAoDono && agora - r.avisadoAoDono <= REVIEW_EM_PAUTA_MS;
const numeroDoReview = (r) => (Number.isInteger(r?.review?.numero) && r.review.numero >= 1 ? r.review.numero : null);

// Source of the event routine review request (tipo:"review", ops/routines/review.mjs) for "send" and "which?".
// Candidates: the person's pending reviews without approver. In the conversation with an agent's bot (person--agent entry),
// only those of that entry, the same rule as alvoDoSim: the review is saved on the person's entry, so there are none there.
// "manda"/"pode mandar"/"envia" list all; "sim"/"não" only those notified up to REVIEW_EM_PAUTA_MS ago.
export function fonteDeReview({ registro, entrada, texto = null, agora = Date.now() }) {
  const pessoa = pessoaDaEntrada(entrada ?? "");
  const daEntrada = String(entrada ?? "").includes("--") ? (r) => r.agente === entrada : (r) => pessoaDaEntrada(r.agente ?? "") === pessoa;
  const t = normalizar(texto);
  const evento = eventoDaPalavra(t);
  const propria = evento !== null;
  const solta = soSim(texto) || respostaDeTexto(texto) === "recusar";
  return {
    origem: "review",
    async candidatos() {
      if (!propria && !solta) return [];
      return (await todas(registro, agora))
        .filter((r) => r.tipo === "review" && r.estado === "pendente" && !r.aprovador && daEntrada(r) && (propria || emPauta(r, agora)))
        .map((r) => {
          const n = numeroDoReview(r);
          // The event comes only from the owner's word ("sim" and "não" do not choose: COMMENT). The label says the action in "Which?".
          return { id: r.id, origem: "review", rotulo: evento && evento !== "COMMENT" && n !== null ? ROTULO_DO_EVENTO[evento](n) : nomeDoPedidoAberto(r), criado: r.criado, numero: n, emPauta: emPauta(r, agora), evento: evento ?? "COMMENT" };
        });
    },
    async executar(c, decisao) {
      const d = await decidir(registro, { id: c.id, agente: entrada, decisao, evento: c.evento }, agora);
      if (d.erro) return { resposta: tx(d.erro) };
      const n = numeroDoReview(d.aprovacao);
      if (decisao === "aceitar") {
        const evento = eventoDoReview(d.aprovacao.review?.evento);
        if (evento === "APPROVE") return { resposta: n === null ? tx("Aprovando a PR. Te aviso quando sair.") : tx`Aprovando a PR #${n}. Te aviso quando sair.` };
        if (evento === "REQUEST_CHANGES") return { resposta: n === null ? tx("Pedindo mudanças na PR. Te aviso quando sair.") : tx`Pedindo mudanças na PR #${n}. Te aviso quando sair.` };
        return { resposta: n === null ? tx("Enviando o review. Te aviso quando sair.") : tx`Enviando o review da #${n}. Te aviso quando sair.` };
      }
      if (decisao === "recusar") return { resposta: n === null ? tx("Ok, não envio o review. O rascunho segue no GitHub.") : tx`Ok, não envio o review da #${n}. O rascunho segue no GitHub.` };
      return undefined;
    },
  };
}

// "send" without a pending review: if the watch (ops/routines/review.mjs) closed the request recently because the owner submitted or deleted the
// draft on GitHub, or because the PR closed, "send" says why instead of staying silent, only within the notice window (emPauta) and on the same entry (daEntrada). Without that, goes on as before (null).
async function porqueOReviewSumiu(registro, entrada, agora) {
  const pessoa = pessoaDaEntrada(entrada ?? "");
  const daEntrada = String(entrada ?? "").includes("--") ? (r) => r.agente === entrada : (r) => pessoaDaEntrada(r.agente ?? "") === pessoa;
  const achado = (await todas(registro, agora))
    .filter((r) => r.tipo === "review" && r.estado === "expirado" && !r.aprovador && daEntrada(r) && emPauta(r, agora)
      && (r.motivo === "PR fechada" || r.motivo === "rascunho não existe mais") && Number.isFinite(r.decidido))
    .sort((a, b) => b.decidido - a.decidido)[0];
  if (!achado) return null;
  const n = numeroDoReview(achado);
  if (achado.motivo === "PR fechada") return n === null ? tx("A PR já foi fechada; não fiz nada.") : tx`A PR #${n} já foi fechada; não fiz nada.`;
  return n === null ? tx("Esse review já foi enviado ou apagado no GitHub; não fiz nada.") : tx`Esse review da #${n} já foi enviado ou apagado no GitHub; não fiz nada.`;
}

// The `responder` of tratarMensagem (channel-approval.mjs) when there is a review source: the review rules on top of
// responderNoCanal, which still decides everything else.
//  - Answer to a saved "Which?" (list number or "no"): the common module handles it. A number off the list spends the choice and
//    answers here (does not go to the harvest); another message spends the choice and goes on as a new message.
//  - With a review candidate, every pending action request of the person (without approver, any conversation) counts (C1). If any
//    is not among the candidates (alvoDoSim hides it: recent hook or no notice, two open, WhatsApp send) or is the
//    hook command (which does not go into a list), nothing is decided and the owner goes to the dashboard.
//  - Review alone and off the agenda ("send" days after the notice), or "yes" even on the agenda: does not submit; asks with a
//    single option (I2). On the agenda, "manda"/"pode mandar"/"envia" submit and "no" refuses (refusing publishes nothing).
export function responderComReview({ registro, entrada, agora = Date.now() }) {
  const pessoa = pessoaDaEntrada(entrada ?? "");
  return async ({ texto, decisao, chave, fontes, escolhas: esc }) => {
    const comum = (fs = fontes) => responderNoCanal({ texto, decisao, chave, fontes: fs, escolhas: esc });
    const guardada = esc.ver(chave);
    if (guardada) {
      if (lerEscolha(texto, guardada) || decisao === "recusar") return comum();
      esc.tirar(chave);
      if (/^\d+$/.test(String(texto ?? "").trim())) return { resposta: tx("Esse número não está na lista; não fiz nada.") };
    }
    if (!decisao) return null;
    const review = fontes.find((f) => f.origem === "review");
    const reviews = review ? await review.candidatos() : [];
    if (!reviews.length) {
      const r = await comum();
      if (r || eventoDaPalavra(normalizar(texto)) === null) return r;
      const porque = await porqueOReviewSumiu(registro, entrada, agora);
      return porque ? { resposta: porque } : r;
    }
    // List only once; responderNoCanal receives the sources with the list already built.
    const outras = [];
    for (const f of fontes) if (f !== review) outras.push({ f, lista: await f.candidatos() });
    const decidiveis = new Set(outras.flatMap((o) => o.lista.map((c) => c.id)));
    const acoes = (await todas(registro, agora)).filter((r) => r.estado === "pendente" && !r.aprovador && r.tipo !== "review" && !isEngineRequest(r) && pessoaDaEntrada(r.agente ?? "") === pessoa);
    if (acoes.some((r) => !decidiveis.has(r.id) || r.tool === "github__comando")) {
      const nomes = [...reviews.map((c) => ({ nome: c.rotulo, criado: c.criado })), ...acoes.map((r) => ({ nome: nomeDoPedidoAberto(r), criado: r.criado }))]
        .sort((a, b) => a.criado - b.criado).map((x) => `- ${limpo(txFrase(x.nome))}`);
      return { resposta: `${tx`Tem ${nomes.length} pedidos esperando e não sei a qual você respondeu:`}\n${nomes.join("\n")}\n${tx("Decida no painel, em Esperando você.")}` };
    }
    const fixas = [...outras.map(({ f, lista }) => ({ ...f, candidatos: async () => lista })), { ...review, candidatos: async () => reviews }];
    // "yes" serves any question (Revy's too): alone, it never submits the review, only opens the confirmation.
    if (decidiveis.size === 0 && reviews.length === 1 && (!reviews[0].emPauta || soSim(texto))) {
      esc.guardar(chave, { decisao, candidatos: reviews });
      const n = reviews[0].numero;
      // The confirmation says the action: approving and requesting changes cannot pass for "Submit the review".
      if (decisao !== "recusar" && reviews[0].evento !== "COMMENT") return { resposta: tx`${tx(ACAO_DO_EVENTO[reviews[0].evento])}${n === null ? "" : ` #${n}`}? Responda 1.` };
      const acao = tx(decisao === "recusar" ? "Descartar o review" : "Enviar o review");
      return { resposta: tx`${n === null ? acao : tx`${acao} da PR #${n}`}? Responda 1.` };
    }
    return comum(fixas);
  };
}

// What the plugin passes to tratarMensagem (channel-approval.mjs) in before_agent_reply: the message decision, the sources and the
// `responder`. `review` (Telegram with the rotinasEvento module on) adds the review source; without it, it is the previous path:
// respostaDeTexto + alvoDoSim. When merged with the keep-as-skill branch, the skill source goes into the same list.
export function decidirPeloTexto(registro, { agente, chave, texto, escolhas: esc = escolhasDoSim(), aoDecidir = async () => {}, review = true }, agora = Date.now()) {
  const fontes = [fonteDeAprovacoes({ registro, entrada: agente, chave, escolhas: esc, texto, aoDecidir, agora })];
  if (review) fontes.push(fonteDeReview({ registro, entrada: agente, texto, agora }));
  const decisao = respostaDeTexto(texto) ?? (ehSempreDeixar(texto) ? "aceitar" : null) ?? (review && eventoDaPalavra(normalizar(texto)) !== null ? "aceitar" : null);
  return { decisao, fontes, responder: responderComReview({ registro, entrada: agente, agora }) };
}

// The routine question ("I did not do X, want to allow it?" and the "yes" of a risky action) goes out through the Bot API, outside the agent's
// session. This note goes in the message channels' prompt so it knows about the request when the person answers "why?".
export async function notaDosPedidosDeRotina(registro, agente, agora = Date.now()) {
  const abertos = (await todas(registro, agora)).filter((r) => pessoaDaEntrada(r.agente ?? "") === pessoaDaEntrada(agente ?? "") && r.estado === "pendente" && r.cron).slice(-3);
  if (!abertos.length) return "";
  const hora = (ms) => new Date(ms).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: fuso() });
  // Request from the event routine hook: title and command come from text claude wrote after reading a third party's PR.
  // Nothing of it goes in here (Revy's system context): a fixed line, with the routine id only if it is a simple name.
  const doHook = (r) => `- ${hora(r.criado)}: a rotina${/^[A-Za-z0-9_-]{1,64}$/.test(String(r.cron)) ? ` "${r.cron}"` : ""} pediu para rodar um comando (pergunta enviada no Telegram). Só "sim" ou "não", escritos assim, decidem; com outro pedido aberto, o dono decide no painel, em Esperando você.`;
  const doReview = (r) => {
    const n = Number.isInteger(r.review?.numero) ? r.review.numero : /#(\d+)/.exec(String(r.titulo ?? ""))?.[1];
    return `- ${hora(r.criado)}: ${r.titulo}${n ? ` (PR #${n})` : ""}. O rascunho do review está pronto no GitHub e espera o dono responder. Só no Telegram: "manda", "pode mandar" e "envia" enviam o review como comentário; "aprova" e "pode aprovar" aprovam a PR; "pede mudança", "pede mudanças" e "pedir mudanças" pedem mudanças. Qualquer uma das três vale direto se o aviso chegou há até 30 min; depois disso o bot pergunta "Responda 1" dizendo a ação. "sim" nunca aprova nem pede mudanças: abre só a pergunta de enviar o review. "não" nos mesmos 30 min descarta e deixa o rascunho no GitHub; com outro pedido aberto, o bot pergunta qual ou manda ao painel. No painel, o caminho é o sino.`;
  };
  const linhas = abertos.map((r) => r.tool === "github__comando" ? doHook(r) : r.tipo === "review" ? doReview(r) : r.tipo === "atrasados"
    ? `- ${hora(r.criado)}: ${r.titulo}. A rotina por evento começou e já havia ${r.n} itens esperando de antes dela. "sim" roda a rotina nesses itens que já esperavam; "não" deixa só os novos.`
    : r.tipo === "liberar"
    ? `- ${hora(r.criado)}: ${r.titulo}. A rotina rodou sozinha e pulou "${r.tool}" porque ação com efeito (gravar, enviar, apagar) só roda em rotina depois que o dono libera. "sim" libera essa ação nessa rotina daqui para a frente; "não" deixa como está e a ação continua sendo pulada.`
    : `- ${hora(r.criado)}: ${r.titulo}${r.onde ? ` (${r.onde})` : ""}. A rotina parou esperando o "sim" para essa ação. "sim" deixa fazer agora; "não" cancela só essa vez.`);
  const fim = abertos.some((r) => r.tool === "github__comando" || r.tipo === "review")
    ? 'Se a mensagem dela for sobre isso (por exemplo "pq?", "o que é isso?"), explique em poucas linhas com estes dados. Cada linha diz o que a resposta decide; não diga que algo foi decidido nem peça para repetir.'
    : 'Se a mensagem dela for sobre isso (por exemplo "pq?", "o que é isso?"), explique em poucas linhas com estes dados. O "sim" ou "não" dela decide sozinho; não peça para repetir.';
  return ["Pedidos de rotina ainda sem resposta, que a pessoa recebeu fora desta conversa (a pergunta foi enviada pelo sistema):", ...linhas, fim].join("\n");
}

// The request of an agent called by another reaches the person straight through the channel, outside the session of whoever started the chain (Revy
// or another agent). This note tells whoever is in the conversation where it was born what to do when the person answers "yes": ask
// again the agent it asked first (`via`; without it, the request's own agent). Only a request of this conversation, pending or
// accepted and not yet used.
export async function notaDosPedidosDelegados(registro, entrada, chave, agora = Date.now(), agentes = {}) {
  if (!chave || typeof entrada !== "string") return "";
  const pessoa = pessoaDaEntrada(entrada);
  const abertos = (await todas(registro, agora)).filter((r) => r.conversa === chave && !r.aprovador && pessoaDaEntrada(r.agente ?? "") === pessoa
    && (r.estado === "pendente" || simVale(r, agora)));
  if (!abertos.length) return "";
  const linhas = abertos.slice(-3).map((r) => {
    const id = agenteDaEntrada(r.agente), nome = agentes[id]?.nome ?? id, via = typeof r.via === "string" && r.via ? r.via : id;
    const pelo = via !== id ? ` (o ${nome} foi chamado pelo ${agentes[via]?.nome ?? via})` : "";
    return `- ${nome}: ${r.titulo}${r.estado === "aceito" ? " (já aprovado)" : ""}${pelo}. Se a pessoa aprovou ("sim"), chame perguntar_ao_agente de novo com agente "${via}" e o mesmo pedido.`;
  });
  return ["Pedidos de agentes seus que esperam o \"sim\" desta pessoa (ela recebeu a pergunta direto no canal, fora desta conversa):", ...linhas].join("\n");
}

// Telegram and WhatsApp answer: "sim" and "não" and short variations; the rest does not decide. The yes is the list from the card
// proposal and dashboard chat (card-proposal.mjs, SIM) plus unambiguous approval verbs; a stray conversation word
// ("ok", "beleza", "isso", "manda", 👍) does not approve.
const APROVO = new Set(["aprovo", "aprovado", "confirmo", "pode fazer", "approve", "approved", "i approve"]);
const normalizar = (texto) => String(texto ?? "").trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[.!\s]+$/g, "");
export function respostaDeTexto(texto) {
  const t = normalizar(texto);
  if (SIM.has(t) || APROVO.has(t)) return "aceitar";
  if (/^(nao|n|nao pode|recuso|recusado|cancela|cancelar|nao faca|no|cancel|reject|rejected|👎)$/.test(t)) return "recusar";
  return null;
}

// "always allow", the third answer of the request that offers it. The whole sentence: "always" alone answers other questions.
export const ehSempreDeixar = (texto) => /^(pode )?sempre deixar$|^deixar sempre$|^always allow$/.test(normalizar(texto));

// What the model reads in place of the tool result.
export function motivoDoBloqueio({ aprovacao, nova }) {
  const quando = new Date(aprovacao.expira).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: fuso() });
  return `Ação com efeito barrada até quem pediu aprovar (pedido ${aprovacao.id}, ${nova ? "aberto agora" : "ainda sem resposta"}, vale até ${quando}). `
    + `Diga em uma linha o que vai fazer e que está esperando o "sim"; não tente outra forma de fazer a mesma coisa. `
    + `Quando a pessoa aprovar, refaça exatamente a mesma chamada, com os mesmos parâmetros. Se recusar, pergunte o que mudar.`;
}

// The push of the new request, in the decider's language: the approver or the person.
export const avisoDoPedido = (p) => noIdiomaDe(p.aprovador ?? p.agente, () => ({ titulo: tx("Precisa da sua aprovação"), corpo: `${txFrase(p.titulo)}${p.onde ? ` · ${txFrase(p.onde)}` : ""}` }));

// Telegram question, as text: the same summary as the card, in the requester's language (the request's entry).
export const perguntaDoTelegram = (a) => noIdiomaDe(a.agente, () => perguntaEmTexto(a));
function perguntaEmTexto(a) {
  // A new title is already the question ("Do you want…?"); the old one, saved before, was only the action name.
  // A recipient already shown in a line below leaves the title ("…to joao@x.com?" -> "…?").
  const valores = new Set((a.detalhes ?? []).map(([, v]) => String(v)));
  const titulo = String(a.titulo).replace(/ (?:para|com) (.+)\?$/, (todo, quem) => (valores.has(quem) ? "?" : todo));
  const linhas = [titulo.endsWith("?") ? `*${txFrase(titulo)}* (${txFrase(a.onde)})` : tx`Posso fazer isto? *${txFrase(titulo)}* (${txFrase(a.onde)})`];
  for (const [r, v] of a.detalhes ?? []) linhas.push(`${txFrase(r)}: ${v}`);
  // Routine command: the hook denies at ESPERA_DO_HOOK_MS (not at the request's 30 min), and only exact "sim"/"não" decide.
  const ate = (ms) => new Date(ms).toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit", timeZone: fuso() });
  if (a.tool === "github__comando" && Number.isFinite(a.criado)) linhas.push(tx`Responda só sim ou não, até ${ate(a.criado + ESPERA_DO_HOOK_MS)}.`);
  else if (a.tipo === "review") linhas.push(tx("Responda manda para enviar, aprova para aprovar ou pede mudança para pedir mudanças. Vale por 7 dias."));
  else if (a.sempre === true) linhas.push(tx`Responda sim, não ou "sempre deixar". Vale por ${minutosDoPedido(a)} min.`);
  else linhas.push(a.envio && a.cron ? tx`Decida no painel, em Esperando você. Vale por ${minutosDoPedido(a)} min.` : tx`Responda sim ou não. Vale por ${minutosDoPedido(a)} min.`);
  return linhas.join("\n");
}

// Browser on WhatsApp: the reader is not technical. "Run code on the page (Browser · your Chrome)" with a line of
// JavaScript leaves the person not knowing what they approve, and "your Chrome" makes it sound like their phone would be used.
// No code, no element, no "Chrome": the action in words. The dashboard card keeps the details.
const NAVEGADOR_NO_ZAP = [
  [/^Rodar código na página$/, "fazer uma ação automática na página que abri"],
  [/^Clicar em (.+)$/, (_, alvo) => `clicar em ${alvo}`],
  [/^Enviar arquivo pela página$/, "enviar um arquivo pelo site"],
  [/^Confirmar a caixa de diálogo da página$/, "confirmar um aviso do site"],
  [/^Preencher formulário$/, "preencher um formulário do site"],
];
function perguntaDoNavegador(a) {
  const titulo = String(a.titulo);
  const achado = NAVEGADOR_NO_ZAP.find(([re]) => re.test(titulo));
  const acao = achado ? titulo.replace(achado[0], achado[1]) : titulo.replace(/^./, (c) => c.toLowerCase());
  const linhas = [tx`*Posso ${txFrase(acao)} no navegador?* Faço isso no computador do agente, não no seu celular.`];
  for (const [r, v] of a.detalhes ?? []) if (r === "Arquivos" || r === "Texto") linhas.push(`${txFrase(r)}: ${v}`);
  linhas.push(tx`Responda sim ou não. Vale por ${minutosDoPedido(a)} min.`);
  return linhas.join("\n");
}

// WhatsApp question, as text: the same summary as the card.
export function perguntaDoWhatsApp(a) {
  if (String(a.onde ?? "").startsWith("Navegador")) return noIdiomaDe(a.agente, () => perguntaDoNavegador(a));
  // Same text as the Telegram question for everything that is not the browser.
  return perguntaDoTelegram(a);
}
