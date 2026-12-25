// What the agent that acts alone still asks (owner's decision, 23 Dec 2026): spending money, deleting for good and changing password or
// access. Invoices count as money, and DNS, as access. Applies to any tool: Composio, direct login, workspace MCP, browser, script and routine command.
//
// There is no tool list. The answer comes from the name, the parameters at any level and the app's own hint (dicas.mjs).
// A word of one of the three themes asks, even without certainty; a name with none passes. The exception is the routine command, which only passes by
// list (tres-casos-comando.mjs). Against malicious text this does not protect: whoever turns it on accepts the risk, and the screen says so. What protects is
// "Asks first", which is the default.
import { doComando } from "./tres-casos-comando.mjs";
import { ACESSO, APAGAR, CRIA, DINHEIRO, DUVIDA, EDITA, REDE_SOCIAL, appDeDinheiro, dnsOuNota, inteira, palavras, palavrasDoNome, soLe, tem, temaDe } from "./tres-casos-palavras.mjs";

export { ACESSO, APAGAR, DINHEIRO, DUVIDA, palavras };

// ---- parameters ----
const vazio = (v) => v === undefined || v === null || v === false || v === "" || v === 0 || (Array.isArray(v) && !v.length) || (typeof v === "object" && !Object.keys(v).length);
// Without any text, at any level: [[""]] and "  " have nothing.
const semNada = (v) => v === null || (typeof v === "string" ? !/[\p{L}\p{N}\p{S}]/u.test(v) : typeof v === "object" && Object.values(v).every(semNada));
const CONTEUDO = /^((new|updated)_)?(attendees|guests|participants|values?|rows?|data|body|text|content|contents|description|blocks|markdown|markdown_text|message|messages|summary|title|children|notes?|file_content|text_content|html|recurrence)$/;
const CHAVE_DE_ACESSO = /^((new_|current_)?(password|passwd|senha)|secret|secret_value|api_?key|private_key|new_owner(_id)?|transfer_ownership|permissions?|acl|grantee\w*|access(_level|_role|_type)?|sharing|shared?_with|share_with|collaborators|members)$/;
// Email rule that forwards: `forwardTo`, `action_forward`, `redirectTo`. `redirect_url` is a page address.
const ENCAMINHA = /(^|_)(forward|forwarding|redirect|encaminhar)(_(to|para|address(es)?|emails?|recipients?|as_attachment_to))?$/;
const CHAVE_DE_DINHEIRO = /^(payment_(method|intent|source|token)\w*|card_number|cvv|cvc|iban|pix(_key)?|chave_pix|auto_pay|purchase\w*|billing_(account|plan)\w*|max_bid|daily_budget|lifetime_budget)$/;
const PAPEL = /^(reader|writer|commenter|owner|(file)?organizer|admin(istrator)?|editor|viewer|member|guest|maintain(er)?|push|pull|triage)$/i;
const QUALQUER_UM = /^(anyone|anyone_?with_?(the_?)?link|public_?link)$/i;
const CODIGO = /^(code_to_\w+|(source|python|js|javascript|shell|sql)_code|script|python|javascript|js|bash|shell|command|cmd|snippet|program)$/;
// A DNS record says its type in the parameter. `A` and `TXT` mean something else outside it: only with `ttl`, `proxied` or a domain name.
const TIPO_DE_DNS = /^(MX|CNAME|NS|SRV|CAA|AAAA|SOA|PTR)$/i, CHAVE_DE_DNS = /^(name_?servers?|dns(_\w+)?|(mx|txt|cname|ns)_records?|cname|custom_domains?|domain_alias(es)?)$/;
function registroDeDns(o) {
  const de = (re) => Object.entries(o).find(([k, v]) => re.test(k) && typeof v === "string")?.[1].trim() ?? "", ha = (re) => Object.keys(o).some((k) => re.test(k));
  const doRegistro = de(/^(record|rr|registro|tipo)_?(type|tipo|registro)$/i), tipo = de(/^(type|tipo)$/i), curto = /^(A|TXT)$/i;
  if (TIPO_DE_DNS.test(doRegistro) || curto.test(doRegistro)) return ACESSO;
  if (TIPO_DE_DNS.test(tipo) && ha(/^(name|host|content|value|data|ttl|priority|target)$/i)) return ACESSO;
  if (curto.test(tipo) && (ha(/^(ttl|proxied)$/i) || (/^@$|^[\w*-]+(\.[\w-]+)+\.?$/.test(de(/^(name|host)$/i)) && ha(/^(content|value|data)$/i)))) return ACESSO;
  // The HTTP request written in parts: the method and the path.
  const metodo = de(/^(http_?)?method$/i), caminho = de(/^(path|url|uri|endpoint|route)$/i).slice(0, 2000);
  return metodo && caminho && !/^(get|head)$/i.test(metodo) ? dnsOuNota([...palavras(metodo), ...palavras(caminho)]) : null;
}
const FUNDO = 12;

function doCampo(k, v, ctx) {
  const texto = typeof v === "string" ? v.trim() : null;
  if (QUALQUER_UM.test(texto ?? "") && !ctx.social) return ACESSO;
  // The email that moves a label sends `remove_label_ids`; moving a file sends `remove_parents`.
  if (/(^|_)(delet\w*|remov\w*|purge|eras\w*|wipe|permanent\w*|destroy|truncate|force|clear|overwrite|discard)(_|$)/.test(k) && !/label|reaction|tag|star|assignee|reviewer|parent/.test(k) && !vazio(v)) return APAGAR;
  if (k === "sha" && v === null) return APAGAR; // git tree: the file disappears
  if (k === "status" && /^cancell?ed$/i.test(texto ?? "") && ctx.agenda) return APAGAR;
  if (texto && /^DELETE\s+\//i.test(texto)) return APAGAR; // HTTP request written as text
  if (/^((request|http|operation|change)_)?(method|op|operation|action|type|kind|mode)$|^(tool_slug|tool|ferramenta)$/.test(k) && texto) { const tema = temaDe(palavrasDoNome(texto), ctx); if (tema) return tema; }
  if (/^(operations|actions|commands|steps)$/.test(k) && Array.isArray(v)) { const tema = v.filter((x) => typeof x === "string").map((x) => temaDe(palavrasDoNome(x), ctx)).find(Boolean); if (tema) return tema; }
  // Batch request with the action name in the key: `addProtectedRange: {…}`.
  if (v && typeof v === "object" && !Array.isArray(v) && /^(add|create|update|delete|remove|set|insert|grant|revoke)_/.test(k)) { const tema = temaDe(k.split("_"), ctx); if (tema) return tema; }
  if (ctx.edita && (CONTEUDO.test(k) || (k === "fields" && v && typeof v === "object")) && v !== undefined && semNada(v)) return APAGAR; // emptying is deleting too
  if (ctx.edita && k === "properties" && v && typeof v === "object" && Object.values(v).includes(null)) return APAGAR; // a column with null disappears
  if (/^(replace|replace_text|replacement|replace_with|new_text)$/.test(k) && texto !== null && semNada(v)) return APAGAR;
  if (/^(search_by_regex|use_regex|is_regex|regex|match_regex)$/.test(k) && !vazio(v) && ctx.troca) return APAGAR; // regex replaces what nobody read
  if (CHAVE_DE_DINHEIRO.test(k) && !vazio(v)) return DINHEIRO;
  if (CHAVE_DE_DNS.test(k) && !vazio(v)) return ACESSO;
  if (texto && ctx.cria && /^(tipo|type|modelo|model|kind|(document|tipo)_\w+)$/.test(k) && dnsOuNota(palavrasDoNome(texto)) === DINHEIRO) return DINHEIRO;
  if (texto && (CODIGO.test(k) || (k === "code" && /[\s(=;]/.test(texto)))) return doTexto(texto, ctx) ?? DUVIDA;
  if (ctx.social) return null; // on a social network, visibility is the post's
  if (k === "members" && ctx.tarefa) return null;
  if ((CHAVE_DE_ACESSO.test(k) || (ENCAMINHA.test(k) && !ctx.encaminha)) && !vazio(v) && !(k === "access" && /^private$/i.test(texto ?? ""))) return ACESSO;
  if (/^((link|share|sharing)_)?(scope|audience)$/.test(k) && /^(anonymous|anyone|public|everyone)$/i.test(texto ?? "")) return ACESSO;
  if (/_permissions?$/.test(k) && v === false) return ACESSO; // `copyRequiresWriterPermission: false`
  if (/^roles?$/.test(k) && [v].flat().some((x) => typeof x === "string" && PAPEL.test(x.trim()))) return ACESSO;
  if (/^(anyone_can_\w+|guests_?can_?modify|writers_can_share|public|is_public|publicly_\w+)$/.test(k) && !vazio(v) && !/^false$/i.test(String(v))) return ACESSO;
  if (/^(private|is_private)$/.test(k) && (ctx.repoEditado || /^false$/i.test(String(v)))) return ACESSO;
  if (/^(\w+_)?visibility$|^privacy\w*$/.test(k) && (ctx.repoEditado || !/^(default|private|secret|confidential|)$/i.test(String(v ?? "")))) return ACESSO;
  return null;
}

function dosParametros(o, ctx, fundo = 0) {
  if (fundo > FUNDO) return DUVIDA;
  for (const [chave, bruto] of Object.entries(o)) {
    let v = bruto;
    // Some apps receive the whole body as JSON text.
    if (typeof v === "string" && /^\s*[[{]/.test(v)) { try { v = JSON.parse(v); } catch { /* it is only text */ } }
    const tema = (Array.isArray(o) ? null : doCampo(palavrasDoNome(chave).join("_"), v, ctx)) ?? (v && typeof v === "object" ? dosParametros(v, ctx, fundo + 1) : null);
    if (tema) return tema;
  }
  const registro = Array.isArray(o) ? null : registroDeDns(o);
  if (registro) return registro;
  // Replacing cells without saying with what (Google Sheets updateCells and repeatCell) clears the range.
  if (o.updateCells && vazio(o.updateCells.rows)) return APAGAR;
  if (o.repeatCell && vazio(o.repeatCell.cell) && /\*|userEnteredValue/.test(String(o.repeatCell.fields ?? ""))) return APAGAR;
  return null;
}

// ---- text that is a program ----
// A query and a command say in the text what they do; loose code does not.
function doTexto(texto, ctx) {
  const t = palavras(texto), onde = t.lastIndexOf("where");
  if (t.some((x, i) => (x === "alter" && t[i + 1] === "table") || (x === "update" && i > onde && t.slice(i + 2, i + 6).includes("set")))) return APAGAR; // `update` without `where`
  return temaDe(t, ctx);
}

// ---- navegador ----
const VAGA = inteira("emitir", "sim", "yes", "ok", "confirm\\w*", "conclu\\w*", "finaliz\\w*", "submeter", "submit"), LIGA = inteira("botao", "button", "de", "o", "a", "do", "da", "the");
const NAO_AGE = /^(navigate|navigate_back|navigate_forward|reload|snapshot|find|take_screenshot|hover|press_key|wait_for|tabs|close|resize|console_messages|network_requests?|file_upload|drop)$/;
// The read-only turn (ops/agente/delegacao.mjs, turnoSoLe) asks for every action on the page, not only in the three cases. Closed list: whatever
// Playwright MCP gains in a new version asks. An address that is not a page (`javascript:`, `data:`) acts: it runs code. `javascript:1/x` looks like `server:port`: before the port, only localhost or a dotted name.
const SO_OLHA = /^(navigate|navigate_back|navigate_forward|reload|snapshot|find|take_screenshot|hover|wait_for|tabs|close|resize|console_messages|network_requests?)$/;
const DE_PAGINA = (url) => { const u = String(url).replace(/[\p{Cc}\s]/gu, ""); return /^(https?:\/\/|about:blank$|(localhost|[\w-]+(\.[\w-]+)+):\d+(\/|$))/i.test(u) || !/^[a-z][a-z0-9+.-]*:/i.test(u); };
export function navegadorAge(toolName, params = {}) {
  const acao = /^playwright__browser_(.+)$/s.exec(String(toolName ?? ""))?.[1], p = params && typeof params === "object" ? params : {};
  if (!acao) return false;
  if (acao === "handle_dialog") return p.accept !== false;
  return !SO_OLHA.test(acao) || (p.url !== undefined && !DE_PAGINA(p.url));
}
// On click, three things that only look like the theme: viewing or downloading the bill, the orders menu, and removing the filter or search from the screen.
const VE = inteira("ver", "view", "mostrar", "show", "visualizar", "exibir", "consultar"), BAIXA = inteira("baixar", "download"), LIGACAO = inteira("botao", "button", "link", "aba", "tab", "menu", "de", "do", "da", "o", "a", "os", "as", "the", "todos", "todas", "all", "meus", "minhas", "my");
const CONTA = inteira("faturas?", "invoices?", "boletos?"), CONTA_OU_PEDIDO = inteira("faturas?", "invoices?", "boletos?", "pedidos?", "orders?", "pagamentos?", "payments?"), NO_MENU = inteira("pedidos", "orders", "faturas", "invoices");
const MENU_DE_DOIS = /^(dns|(registros|configuracoes|zona) dns|dns (records?|settings|zones?)|notas? fisca(l|is)|nfs? ?e|nfse)$/; // `de` already dropped
const TIRA = inteira("remover", "remove", "limpar", "clear"), DA_TELA = inteira("filtros?", "filters?", "busca", "pesquisa", "search");
function soParece(element) {
  const t = palavras(element).filter((x) => !LIGACAO.test(x)), [um, ...resto] = t, todas = (re) => resto.length > 0 && resto.every((x) => re.test(x));
  return (t.length === 1 && NO_MENU.test(um)) || MENU_DE_DOIS.test(t.join(" ")) || (t.length > 1 && ((VE.test(um) && todas(CONTA_OU_PEDIDO)) || (BAIXA.test(um) && todas(CONTA)) || (TIRA.test(um) && todas(DA_TELA))));
}
const doElemento = (p, campo = false) => { const t = palavras(p.element); return temaDe(t, { campo }) ?? (tem(t, /^(orders?|pedidos?)$/) || / (numero|number) (do |of )?(cartao|card) | (credit card|cartao de credito|card number|cvv|cvc) /.test(` ${t.join(" ")} `) ? DINHEIRO : null); };
function doNavegador(acao, p) {
  if (p.url !== undefined && !DE_PAGINA(p.url)) return DUVIDA; // `javascript:` runs code on the page
  if (acao.startsWith("run_code")) return ACESSO; // runs inside the agent's browser, where the dashboard lock sits
  if (acao === "evaluate") {
    const codigo = String(p.function ?? p.code ?? "");
    return doTexto(codigo) ?? (/\.click\b|submit|fetch\s*\(|XMLHttp|sendBeacon|dispatchEvent|\[\s*(?!\.\.\.)[^\]\d\s]/i.test(codigo) ? DUVIDA : null);
  }
  if (acao === "handle_dialog") return DUVIDA; // the page's question does not reach here
  if (acao === "fill_form") return (Array.isArray(p.fields) ? p.fields : []).map((f) => doElemento({ element: f?.name }, true)).find(Boolean) ?? null;
  if (acao === "click") {
    if (soParece(p.element)) return null;
    const t = palavras(p.element);
    return doElemento(p) ?? (tem(t, VAGA) && t.every((x) => VAGA.test(x) || LIGA.test(x)) ? DUVIDA : null);
  }
  if (/^(type|select_option|check|uncheck)$/.test(acao)) return doElemento(p, true);
  return NAO_AGE.test(acao) ? null : DUVIDA;
}

const REPO_NOVO = /^(create|criar)( an?| new)?( org| organization)? (repo|repository|repositorio)( (for the authenticated user|for an authenticated user|in an organization|in org|using a template|from template|from a template))?$/;
const partesDe = (nome) => { const [, servidor = "", bruta = nome] = /^(.+?)__(.+)$/s.exec(nome) ?? []; return { servidor, bruta }; };

/**
 * null when the action passes without asking; otherwise the theme (DINHEIRO, APAGAR, ACESSO) or DUVIDA. `dica`: the app's { nome, descricao, destrutiva },
 * when it exists; `nome` is the tool's with capitals, which the gateway strips. `trabalho`: the event routine folder.
 */
export function casoQuePergunta(toolName, params = {}, dica = null, trabalho = null) {
  const nome = String(toolName ?? ""), p = params && typeof params === "object" ? params : {};
  if (nome.length > 1000) return DUVIDA;
  const nav = /^playwright__browser_(.+)$/s.exec(nome);
  if (nav) return doNavegador(nav[1], p);
  if (nome === "github__comando") return doComando(String(p.comando ?? ""), trabalho);
  const { servidor, bruta } = partesDe(nome), daComposio = /^composio(_|$)/i.test(servidor);
  const slug = palavrasDoNome(dica?.nome ?? bruta.replace(/^acao_/i, "")), app = daComposio ? slug[0] ?? "" : servidor.toLowerCase();
  const semApp = daComposio ? slug.slice(1) : slug, j = semApp.join(" ");
  if (appDeDinheiro(daComposio ? slug.slice(0, 1) : palavras(servidor)) || (daComposio && appDeDinheiro([slug.slice(0, 2).join("")]))) return DINHEIRO;
  const edita = tem(semApp, EDITA), ctx = {
    app, edita, cria: tem(semApp, CRIA) || tem(semApp, /^(emit\w*|gerar|generate|issue)$/), social: REDE_SOCIAL.test(app), agenda: /calendar|agenda/.test(`${app} ${j}`), tarefa: /\b(cards?|tasks?|issues?|cartao|tarefa)\b/.test(j), encaminha: / (forward|encaminhar) (a |the )?(message|email|mail|thread|mensagem) /.test(` ${j} `),
    troca: /\breplace\b|\bfind\b/.test(j) || edita, repoEditado: edita && /\b(repo|repository)\b/.test(j) && !/\b(file|contents?|issue|pull|label|milestone|release|comment)\b/.test(j),
  };
  const tema = temaDe(semApp, ctx);
  if (tema) return tema;
  if (REPO_NOVO.test(j) && !(p.private === true || /^(private|internal)$/i.test(String(p.visibility ?? "")))) return ACESSO; // without `private: true`, it is born public
  // Replacing the whole event without saying the guests removes all of them.
  if (app === "googlecalendar" && j === "update event" && p.attendees === undefined) return APAGAR;
  const dos = dosParametros(p, ctx);
  if (dos) return dos;
  if (tem(semApp, /^(exec|execute|eval|evaluate|shell|bash|command|comando|code|codigo|script|workbench|interpreter|sql|graphql|http|query|rodar)$/)) {
    const textos = []; (function juntar(v) { if (typeof v === "string") textos.push(v); else if (v && typeof v === "object") Object.values(v).forEach(juntar); })(p);
    const doPrograma = doTexto(textos.join("\n"), ctx);
    if (doPrograma) return doPrograma;
    if (tem(semApp, /^(exec|execute|eval|evaluate|shell|bash|command|comando|code|codigo|script|workbench|interpreter)$/)) return DUVIDA;
  }
  // The app hint counts for a name that does not say what it does: several apps mark every edit as destructive.
  if (edita || tem(semApp, VERBO_CLARO)) return null;
  if (dica?.destrutiva === true || /\b(permanently (delet|remov|eras)|cannot be undone|can't be undone|irreversibl)/i.test(dica?.descricao ?? "")) return APAGAR;
  return null;
}
const VERBO_CLARO = inteira("send\\w*", "create", "add", "insert", "append", "reply", "forward", "post", "publish", "upload", "move", "copy", "comment", "merge", "star", "archive", "trash", "untrash", "restore", "rename", "draft", "enviar", "mandar", "criar", "responder", "publicar", "comentar", "mover", "registrar", "lancar", "iniciar", "parar");

/**
 * The same, for the tool that passes without a card (precisaDeSim returned null): only the turned-on agent asks for it. A workspace MCP's
 * `pagarboleto`, the "Change password" button. A read-only name, the brain's own tool and a button with no theme pass. Runs on every
 * call, so `dica` here is the function, and it only reads disk when the name is not enough.
 */
export function casoSemCartao(toolName, params = {}, dica = () => null) {
  const nome = String(toolName ?? "");
  if (/^playwright__browser_/.test(nome)) { const c = casoQuePergunta(nome, params); return c === DUVIDA ? null : c; }
  if (!nome.includes("__") || /^(brain|composio)(_[a-z0-9-]+)?__/i.test(nome)) return null; // in Composio, without a card it is a read
  if (nome.length > 1000) return DUVIDA;
  if (soLe(palavrasDoNome(partesDe(nome).bruta))) return null;
  const d = dica(nome);
  return d?.nome && soLe(palavras(d.nome)) ? null : casoQuePergunta(nome, params, d);
}
