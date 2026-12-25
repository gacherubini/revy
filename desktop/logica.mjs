// Desktop app rules not depending on Electron, to test with node --test.

// Login hosts that must open inside window: dashboard is behind Cloudflare Access,
// and Access may send to Google, Microsoft or GitHub login and return. Dashboard "Continue with Google" does not go
// here: it opens in computer browser (google.mjs).
const LOGIN = ["cloudflareaccess.com", "accounts.google.com", "login.microsoftonline.com", "github.com"];

const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]"]);

// What person types becomes dashboard origin ("meu.painel.com" -> "https://meu.painel.com").
// http only for this computer; null when unusable.
export function normalizarEndereco(texto) {
  const bruto = String(texto ?? "").trim();
  if (!bruto) return null;
  const comEsquema = /^[a-z][a-z0-9+.-]*:\/\//i.test(bruto) ? bruto : `https://${bruto}`;
  let url;
  try { url = new URL(comEsquema); } catch { return null; }
  if (url.username || url.password) return null;
  if (url.protocol === "https:") return url.origin;
  if (url.protocol === "http:" && LOCAL.has(url.hostname)) return url.origin;
  return null;
}

// Dashboard's first screen, the same as browser-installed app (manifest start_url).
export function enderecoInicial(origem) {
  return `${origem}/conversa`;
}

// App language, only "pt" or "en": REVY_IDIOMA from environment, stored in config.json (first screen choice) or English.
// Up to 0.4.0 app followed computer language and stored nothing: who already used it (first screen writes mode or address)
// stays as was. `guardar`: what is missing in config.json. Writes on first opening, else second would seem from before.
export const ehIdioma = (idioma) => idioma === "pt" || idioma === "en";
export function idiomaDoApp({ ambiente, config, sistema }) {
  const guardar = ehIdioma(config.idioma) ? null : "modo" in config || "endereco" in config ? sistema : "en";
  return { idioma: ehIdioma(ambiente) ? ambiente : guardar ?? config.idioma, guardar };
}

// "English / Português" choice on first opening: counts at once (screens, menus and folder to be born) and next times.
export function trocarIdioma(idioma, { usar, montarMenu, gravar }) {
  if (!ehIdioma(idioma)) return false;
  usar(idioma);
  montarMenu();
  gravar({ idioma });
  return true;
}

// Dashboard Setup (the one-step-at-a-time wizard): first screen after local mode connects, and the icon's
// "Setup…". `passo` opens directly on a step (#github).
export function enderecoDasConfiguracoes(origem, passo = "") {
  return `${origem}/configuracoes${/^[a-z]+$/.test(passo) ? `#${passo}` : ""}`;
}

function dominioOuSub(host, dominio) {
  return host === dominio || host.endsWith(`.${dominio}`);
}

// Navigation in own window: dashboard and login stay; rest opens in browser.
export function ficaNaJanela(alvo, origem) {
  let url;
  try { url = new URL(alvo); } catch { return false; }
  if (url.origin === origem) return true;
  if (url.protocol !== "https:") return false;
  return LOGIN.some((d) => dominioOuSub(url.hostname, d));
}

// Link asking new window: dashboard's opens another app window; outside goes to browser.
export function destinoDeJanelaNova(alvo, origem) {
  let url;
  try { url = new URL(alvo); } catch { return "nada"; }
  if (url.origin === origem) return "app";
  if (url.protocol === "https:" || url.protocol === "http:" || url.protocol === "mailto:") return "navegador";
  return "nada";
}

// The two rules above on every app window, also those the dashboard opens. A non-web, non-email address (ms-settings:,
// search-ms:, file:) opens nothing: Windows would hand it to a program without asking.
export function guardarNavegacao(conteudo, { origem, abrirFora, janelaNova = {} }) {
  conteudo.on("will-navigate", (e, alvo) => {
    const painel = origem();
    if (!painel || alvo.startsWith("file:") || ficaNaJanela(alvo, painel)) return;
    e.preventDefault();
    if (destinoDeJanelaNova(alvo, painel) === "navegador") abrirFora(alvo);
  });
  conteudo.setWindowOpenHandler(({ url }) => {
    const destino = destinoDeJanelaNova(url, origem() ?? "");
    if (destino === "navegador") abrirFora(url);
    return destino === "app" ? { action: "allow", overrideBrowserWindowOptions: janelaNova } : { action: "deny" };
  });
}

// Microphone, notices and rest the browser would ask: Electron grants all to any page if nobody answers. Only dashboard
// gets it, and not even it opens computer programs (openExternal).
export function permissaoDaPagina(permissao, { url, principal }, origem) {
  return permissao !== "openExternal" && principal === true && naOrigemDoPainel(url, origem);
}

// Google refuses login in embedded browser when it sees "Electron" in user agent.
export function agenteSemElectron(agente) {
  return String(agente).replace(/\s(Electron|revy-desktop|Revy)\/\S+/g, "");
}

// Where clicking a notice goes: only dashboard paths; rest opens first screen.
export function enderecoDoAviso(origem, caminho) {
  const c = String(caminho ?? "");
  if (!c.startsWith("/") || c.startsWith("//") || c.includes("\\")) return enderecoInicial(origem);
  const url = new URL(c, origem);
  return url.origin === origem ? url.href : enderecoInicial(origem);
}

// Agent notice conversation: `abrir` of dashboard link (/conversa?abrir=<id>). Other notice (request, proposal): null.
export function conversaDoAviso(aviso) {
  try {
    const u = new URL(String(aviso?.url ?? ""), "http://painel.invalid");
    const c = u.origin === "http://painel.invalid" && u.pathname === "/conversa" ? u.searchParams.get("abrir") : null;
    return c && /^[0-9a-f-]{8,64}$/i.test(c) ? c.toLowerCase() : null;
  } catch { return null; }
}

// System notice stays quiet with window in front (page already shows) and also with window visible, unfocused,
// showing the notice conversation (`vendo`: the data-vendo Conversation marks). Other conversations warn.
export function calarAviso(aviso, { naFrente = false, vendo = null } = {}) {
  if (naFrente) return true;
  const c = conversaDoAviso(aviso);
  return Boolean(c && typeof vendo === "string" && c === vendo.toLowerCase());
}

// The notice search dot: only the number server returned.
export function proximoPonto(atual, resposta) {
  const ultimo = String(resposta?.ultimo ?? "");
  return /^\d{1,18}$/.test(ultimo) ? ultimo : atual;
}

// Local mode "Open in browser": only this computer's dashboard (http://127.0.0.1:<port>), without user, password,
// path nor query in origin. Opens signed in: ticket goes after #, which browser sends to no server.
export function enderecoNoNavegador(origem, bilhete) {
  const m = /^http:\/\/127\.0\.0\.1:(\d{1,5})$/.exec(String(origem ?? ""));
  if (!m) return null;
  const porta = Number(m[1]);
  if (porta < 1 || porta > 65535 || String(porta) !== m[1]) return null;
  return `http://127.0.0.1:${porta}/entrar/bilhete#${bilhete}`;
}

// Is page on the dashboard app opened? Only origin counts (path and query no).
export function naOrigemDoPainel(url, origem) {
  if (!origem) return false;
  try { return new URL(url).origin === origem; } catch { return false; }
}

// Who may ask about ready update and request restart: app main window (`remetente` is webContents of sender,
// `janela` the window's), by main frame (not iframe), with dashboard on the origin app opened.
// Google login or another site passing through the window does not restart the app.
export function podeFalarDaAtualizacao({ remetente, janela, principal, url, origem }) {
  return Boolean(remetente) && remetente === janela && principal === true && naOrigemDoPainel(url, origem);
}

// Local mode (git, Postgres and OpenClaw inside app) exists on Windows and Mac.
export const temModoLocal = (plataforma) => plataforma === "win32" || plataforma === "darwin";

// What to open on start, by config.json: { local } starts mode B; { painel } opens dashboard; { tela } opens an app
// page. `limpar`: config came from a mode this platform lacks (local on Linux), so returns to server
// choice, without that 127.0.0.1 address.
export function primeiraTela({ modo, endereco } = {}, plataforma) {
  if (modo === "local") return temModoLocal(plataforma) ? { local: true } : { tela: "primeira", limpar: true };
  if (endereco) return { painel: endereco };
  return { tela: modo === "remoto" || !temModoLocal(plataforma) ? "primeira" : "modo" };
}

// Right-click menu: Electron brings none. Only items valid where the click fell (Chromium `editFlags`):
// Cut and Paste only in editable field, Copy only with selected text. Over http(s) or mailto link,
// "Copy link" comes first. `papel` is Electron edit role; `copiar` is text going to clipboard.
export function itensDoMenuDeContexto({ editFlags = {}, isEditable = false, selectionText = "", linkURL = "" } = {}) {
  const itens = [];
  const link = typeof linkURL === "string" && /^(https?:|mailto:)/i.test(linkURL) ? linkURL : null;
  if (link) itens.push({ rotulo: "Copiar link", copiar: link.replace(/^mailto:/i, "") });
  const selecao = typeof selectionText === "string" && selectionText.length > 0;
  const edicao = [];
  if (isEditable && editFlags.canCut && selecao) edicao.push({ rotulo: "Recortar", papel: "cut" });
  if (editFlags.canCopy && selecao) edicao.push({ rotulo: "Copiar", papel: "copy" });
  if (isEditable && editFlags.canPaste) edicao.push({ rotulo: "Colar", papel: "paste" });
  if (editFlags.canSelectAll) edicao.push({ rotulo: "Selecionar tudo", papel: "selectAll" });
  if (itens.length && edicao.length) itens.push({ separador: true });
  return [...itens, ...edicao];
}

// Application menu, hidden in bar (autoHideMenuBar): it gives Ctrl+C, Ctrl+V, Ctrl+X, Ctrl+A and Ctrl+Z to window
// (on Mac, without Edit menu shortcuts do not reach page). Same menus as Electron default, built here so as not
// to depend on it creating the default.
export function menuDaAplicacao(mac) {
  return [...(mac ? [{ role: "appMenu" }] : []), { role: "fileMenu" }, { role: "editMenu" }, { role: "viewMenu" }, { role: "windowMenu" }];
}
