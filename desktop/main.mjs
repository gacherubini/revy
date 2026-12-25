// Revy Agents desktop app, with two modes.
// A: a window for the dashboard running on server (VPS). Screens come from server.
// B: all on this computer. App creates workspace, starts embedded Postgres and engine services as children and
//    opens local dashboard. Closing window hides; Quit turns off services and, last, database (local/modo-local.mjs).
//    Windows and Mac (logica.mjs, temModoLocal).
import { app, BrowserWindow, Tray, Menu, shell, globalShortcut, nativeImage, ipcMain, Notification, session, powerMonitor, nativeTheme, dialog, clipboard } from "electron";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { normalizarEndereco, enderecoInicial, enderecoDasConfiguracoes, guardarNavegacao, permissaoDaPagina, agenteSemElectron, idiomaDoApp, trocarIdioma, enderecoDoAviso, calarAviso, proximoPonto, enderecoNoNavegador, naOrigemDoPainel, podeFalarDaAtualizacao, primeiraTela, temModoLocal, itensDoMenuDeContexto, menuDaAplicacao } from "./logica.mjs";
import { conferirPrimeiraAbertura, pastaPadrao, trocarDeModo, voltaAoLocal } from "./local/logica-local.mjs";
import { criarModoLocal, limparSobrasDoLocal } from "./local/modo-local.mjs";
import { entrarComBilhete } from "./local/sessao.mjs";
import { criarGoogleDoApp } from "./google.mjs";
import { criarAtualizacao, fonteDaAtualizacao } from "./atualizacao.mjs";
import { bundleDoExe, criarAtualizadorMac, ioDoMac, lugarRecusado, PAGINA_DO_RELEASE } from "./atualizacao-mac.mjs";
import atualizador from "electron-updater";
import "./paginas/textos.js"; // puts RevyTextos on globalThis

const { traduzir: tx } = globalThis.RevyTextos;
const menuEm = (itens) => itens.map((i) => (i.label ? { ...i, label: tx(i.label) } : i));
const aqui = dirname(fileURLToPath(import.meta.url));
const ATALHO = "CommandOrControl+Alt+R";
const ESCONDIDO = process.argv.includes("--escondido");
const AVISOS_A_CADA_MS = 20_000;
const MAC = process.platform === "darwin";

let janela = null;
let bandeja = null;
let saindo = false;
let local = null; // mode B, when on
let desligado = false; // mode B already turned all off (quit may go on)
let atualizacao = null; // only in installed app (or with REVY_ATUALIZACAO_URL, in tests)
const versaoDoClaudeCode = () => JSON.parse(readFileSync(join(aqui, "package.json"), "utf8")).revy.claudeCode;

// --- configuration (dashboard address, window size, tray notice) ---
const arquivoConfig = () => join(app.getPath("userData"), "config.json");
function lerConfig() {
  try { return JSON.parse(readFileSync(arquivoConfig(), "utf8")); } catch { return {}; }
}
function gravarConfig(mudanca) {
  const nova = { ...lerConfig(), ...mudanca };
  const tmp = `${arquivoConfig()}.tmp`;
  writeFileSync(tmp, JSON.stringify(nova, null, 2));
  renameSync(tmp, arquivoConfig());
  return nova;
}

// Separate data folder, to test without touching installed Revy (REVY_DADOS=<folder> npm start).
if (process.env.REVY_DADOS) app.setPath("userData", process.env.REVY_DADOS);

// --- single instance: opening again brings existing window ---
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => mostrar());
  app.whenReady().then(iniciar);
}

app.userAgentFallback = agenteSemElectron(app.userAgentFallback);

// Right button on any app page (main window, those it opens and local screens): Copy, Paste, Cut,
// Select all and Copy link, only those valid there (logica.mjs, itensDoMenuDeContexto).
app.on("web-contents-created", (_e, conteudo) => {
  guardarNavegacao(conteudo, { origem: () => lerConfig().endereco, abrirFora: (url) => shell.openExternal(url), janelaNova: { autoHideMenuBar: true, icon: icone() } });
  conteudo.on("context-menu", (_ev, params) => {
    const itens = itensDoMenuDeContexto(params);
    if (!itens.length) return;
    const modelo = itens.map((i) => i.separador ? { type: "separator" } : i.copiar ? { label: i.rotulo, click: () => clipboard.writeText(i.copiar) } : { label: i.rotulo, role: i.papel });
    Menu.buildFromTemplate(menuEm(modelo)).popup({ window: BrowserWindow.fromWebContents(conteudo) ?? undefined });
  });
});

function icone(tamanho) {
  const img = nativeImage.createFromPath(join(aqui, "icone.png"));
  return tamanho ? img.resize({ width: tamanho, height: tamanho }) : img;
}

// App language stays in process REVY_IDIOMA: screens, menus, Revy folder created by first opening and services
// (inheriting environment) read from there.
function usarIdioma(idioma) {
  process.env.REVY_IDIOMA = globalThis.RevyTextos.usar(idioma);
}

async function iniciar() {
  const { idioma, guardar } = idiomaDoApp({ ambiente: process.env.REVY_IDIOMA, config: lerConfig(), sistema: globalThis.RevyTextos.idiomaDe(app.getPreferredSystemLanguages()[0] ?? app.getLocale()) });
  usarIdioma(idioma);
  if (guardar) try { gravarConfig({ idioma: guardar }); } catch (e) { registrar(`idioma: ${e.message}`); }
  if (process.platform === "win32") app.setAppUserModelId("com.revy.desktop");
  Menu.setApplicationMenu(Menu.buildFromTemplate(menuDaAplicacao(MAC)));
  session.defaultSession.setPermissionRequestHandler((_c, permissao, devolver, d) => devolver(permissaoDaPagina(permissao, { url: d.requestingUrl, principal: d.isMainFrame }, lerConfig().endereco)));
  criarJanela();
  criarBandeja();
  if (!globalShortcut.register(ATALHO, alternar)) console.warn(`atalho ${ATALHO} já está em uso`);
  await oferecerAplicativos();
  abrirPainelOuPrimeiraTela();
  buscarAvisos();
  setInterval(buscarAvisos, AVISOS_A_CADA_MS);
  powerMonitor.on("resume", buscarAvisos);
  // Mac shutting down or logging out: system waits services and database. (On Windows, window session-end.)
  if (MAC) powerMonitor.on("shutdown", (e) => { if (local && !desligado) { e.preventDefault(); app.quit(); } });
  ligarAtualizacao();
}

// On Mac, opened from inside dmg or temporary copy macOS makes of internet downloads, Revy works but does not
// update, and dmg does not eject. Offers to move to Applications; Electron copies and opens from there.
async function oferecerAplicativos() {
  if (!MAC || !app.isPackaged || ESCONDIDO || !lugarRecusado(bundleDoExe(app.getPath("exe")))) return;
  const r = await dialog.showMessageBox({
    type: "question", title: tx("Mover para Aplicativos"),
    message: tx("Mover a Revy para Aplicativos?"),
    detail: tx("Ela está aberta de uma cópia temporária. Em Aplicativos ela se atualiza sozinha."),
    buttons: [tx("Mover e abrir de novo"), tx("Agora não")], defaultId: 0, cancelId: 1, noLink: true,
  });
  if (r.response !== 0) return;
  try { saindo = true; if (!app.moveToApplicationsFolder()) saindo = false; }
  catch (e) { saindo = false; registrar(`mover para Aplicativos: ${e.message}`); dialog.showErrorBox(tx("Mover para Aplicativos"), tx("Não deu para mover. Feche a Revy e arraste o ícone dela para Aplicativos.")); }
}

// --- automatic update (atualizacao.mjs): downloads by itself and warns without interrupting ---
// Ready: the pill "Update ready · Restart" at dashboard bar foot (site/publico/pilula-atualizacao.mjs, via
// preload), tray item and system notice. No dialog: who is typing does not lose thread.
// On Mac, own updater (atualizacao-mac.mjs), only packaged app and without REVY_ATUALIZACAO_URL: reads only from
// revy-releases.
function ligarAtualizacao() {
  if (MAC ? !app.isPackaged : !app.isPackaged && !fonteDaAtualizacao()) return;
  atualizacao = criarAtualizacao({
    atualizador: MAC ? atualizadorDoMac() : atualizador.autoUpdater,
    env: MAC ? {} : process.env,
    log: registrar,
    aoMudar: () => montarMenu(),
    aoPronto: (versao) => {
      montarMenu();
      avisarAtualizacao();
      if (!Notification.isSupported()) return;
      const corpo = atualizacao.acao === "baixar"
        ? `Saiu a versão ${versao}. Baixe pelo botão no pé da barra.`
        : `A versão ${versao} está pronta. Reinicie pelo botão no pé da barra.`;
      const n = new Notification({ title: "Revy Agents", body: tx(corpo), icon: icone() });
      n.on("click", () => mostrar());
      n.show();
    },
  });
  atualizacao.ligar();
}
// Tray "Check for update": checks at once and says what found (finding, downloads and warns as usual).
// What the search found, in a sentence; null when new version already ready (dashboard pill warns).
async function buscarAtualizacao() {
  const achou = await atualizacao.conferir();
  const corpo = { ultima: `O Revy Agents já está na versão mais nova (${app.getVersion()}).`, erro: "Não consegui procurar atualização agora. Confira a internet e tente de novo.", nova: atualizacao.pronta ? null : `Achei a versão ${atualizacao.baixando}. Baixando; aviso quando estiver pronta.` }[achou];
  return corpo ? tx(corpo) : null;
}
async function procurarAtualizacao() {
  const corpo = await buscarAtualizacao();
  if (!corpo || !Notification.isSupported()) return;
  const n = new Notification({ title: "Revy Agents", body: corpo, icon: icone() });
  n.on("click", () => mostrar());
  n.show();
}
function atualizadorDoMac() {
  return criarAtualizadorMac({
    versao: app.getVersion(),
    exe: app.getPath("exe"),
    arch: process.arch === "arm64" || app.runningUnderARM64Translation ? "arm64" : "x64",
    pasta: join(app.getPath("userData"), "atualizacao"),
    io: ioDoMac({ reiniciar: () => { app.relaunch(); app.exit(0); } }),
    log: registrar,
  });
}
// Sends ready version to page, only if it is the dashboard (not Google login nor error screen). A page
// opening later asks by itself (revy:atualizacao-estado).
function avisarAtualizacao() {
  const conteudo = janela?.webContents;
  if (!conteudo || conteudo.isDestroyed() || !atualizacao?.pronta) return;
  if (naOrigemDoPainel(conteudo.getURL(), lerConfig().endereco)) conteudo.send("revy:atualizacao-pronta", atualizacao.pronta, atualizacao.acao);
}
// "Download" (Mac without permission to swap app) opens release page and returns false: nothing restarted.
function reiniciarParaAtualizar() {
  if (atualizacao.acao === "baixar") { shell.openExternal(PAGINA_DO_RELEASE); return false; }
  instalarAtualizacao();
  return true;
}
async function instalarAtualizacao() {
  saindo = true;
  guardarMedidas();
  await desligarTudo(); // services and database before installer swaps files
  try {
    await atualizacao.instalar();
  } catch (e) { // Mac only: swap of Revy.app failed and it returned as was
    saindo = false;
    registrar(`atualização: ${e.message}`);
    dialog.showErrorBox(tx("Atualização"), tx(`Não deu para trocar a versão do Revy Agents: ${e.message}\n\nEle segue na versão atual. A versão nova está em ${PAGINA_DO_RELEASE}`));
    if (lerConfig().modo === "local") { desligado = false; ligarLocal(); } // all had turned off for the swap
  }
}

// --- notices: Electron gets no Web Push, so app asks dashboard what went out ---
// Same notices as to phone (reply ready, approval request). With window in front,
// page already shows; Windows notice only goes with it hidden or behind another. With it shown and same
// conversation on screen, that conversation's notice also quiet (like push on watching device); others warn.
let pontoDosAvisos = null;
let origemDoPonto = null;
let buscando = false;
async function buscarAvisos() {
  const origem = lerConfig().endereco;
  if (!origem || buscando) return;
  if (origemDoPonto !== origem) { pontoDosAvisos = null; origemDoPonto = origem; }
  buscando = true;
  try {
    const consulta = pontoDosAvisos ? `?desde=${pontoDosAvisos}` : "";
    const r = await session.defaultSession.fetch(`${origem}/api/push/avisos${consulta}`, { credentials: "include", redirect: "manual", cache: "no-store" });
    if (!r.ok || !String(r.headers.get("content-type")).includes("json")) return; // no login or server down: tries next
    const resposta = await r.json();
    const primeira = pontoDosAvisos === null;
    pontoDosAvisos = proximoPonto(pontoDosAvisos, resposta);
    if (primeira) return;
    const naFrente = Boolean(janela?.isVisible() && janela.isFocused());
    const vendo = naFrente ? null : await conversaNaTela();
    for (const aviso of Array.isArray(resposta.avisos) ? resposta.avisos : []) {
      if (!calarAviso(aviso, { naFrente, vendo })) mostrarAviso(origem, aviso);
    }
  } catch { /* network down: tries next */ } finally {
    buscando = false;
  }
}

// Conversation open in window, if shown (neither hidden in the tray nor minimized). Conversation marks id in
// <html> data-vendo (same it sends in push presence); another screen marks none. Read only: nothing runs in page beyond.
async function conversaNaTela() {
  if (!janela || janela.isDestroyed() || !janela.isVisible() || janela.isMinimized()) return null;
  try {
    const v = await janela.webContents.executeJavaScript("document.visibilityState === 'visible' ? (document.documentElement.dataset.vendo || null) : null", false);
    return typeof v === "string" ? v : null;
  } catch { return null; }
}

function mostrarAviso(origem, aviso) {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title: String(aviso.titulo ?? "Revy Agents").slice(0, 80), body: String(aviso.corpo ?? "").slice(0, 300), icon: icone(), silent: false });
  n.on("click", () => { mostrar(); janela.loadURL(enderecoDoAviso(origem, aviso.url)); });
  n.show();
}

function criarJanela() {
  const { janela: medidas = {} } = lerConfig();
  janela = new BrowserWindow({
    width: medidas.width ?? 1280,
    height: medidas.height ?? 820,
    x: medidas.x,
    y: medidas.y,
    minWidth: 380,
    minHeight: 500,
    show: false,
    title: "Revy Agents",
    icon: icone(),
    autoHideMenuBar: true,
    backgroundColor: "#111111",
    webPreferences: {
      preload: join(aqui, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  if (medidas.maximizada) janela.maximize();
  janela.once("ready-to-show", () => { if (!ESCONDIDO) janela.show(); });

  // Closing hides: Revy stays by clock. Quit is via icon menu.
  // Windows shutting down or logging out: allows time to stop database cleanly.
  janela.on("session-end", () => { saindo = true; desligarTudo(); });

  janela.on("close", (e) => {
    guardarMedidas();
    if (saindo) return;
    e.preventDefault();
    janela.hide();
    if (process.platform === "win32" && !lerConfig().avisouBandeja) {
      bandeja?.displayBalloon({ iconType: "info", title: tx("O Revy Agents continua aberto"), content: tx("Ele fica aqui perto do relógio. Ctrl+Alt+R abre de volta.") });
      gravarConfig({ avisouBandeja: true });
    }
  });

  const conteudo = janela.webContents;
  conteudo.on("did-fail-load", (_e, codigo, _descricao, alvo, principal) => {
    if (!principal || codigo === -3) return; // -3: navigation cancelled, not an error
    janela.loadFile(join(aqui, "paginas", "erro.html"), { query: { endereco: alvo, idioma: process.env.REVY_IDIOMA } });
  });
}

function guardarMedidas() {
  if (!janela || janela.isDestroyed()) return;
  const maximizada = janela.isMaximized();
  gravarConfig({ janela: { ...(maximizada ? lerConfig().janela : janela.getNormalBounds()), maximizada } });
}

function abrirPagina(nome) {
  janela.loadFile(join(aqui, "paginas", `${nome}.html`), { query: { idioma: process.env.REVY_IDIOMA } });
  if (!janela.isVisible() && !ESCONDIDO) janela.once("ready-to-show", () => janela.show());
}

function abrirPainelOuPrimeiraTela() {
  const passo = primeiraTela(lerConfig(), process.platform);
  if (passo.local) return ligarLocal();
  if (passo.limpar) { gravarConfig({ modo: "remoto", endereco: null }); montarMenu(); }
  limparSobras();
  if (passo.painel) janela.loadURL(enderecoInicial(passo.painel));
  else abrirPagina(passo.tela);
}

// ---- mode B ----
// Outside local mode, nothing of it may be up: services, OpenClaw and database left from a mode switch or
// crash are ended (only the app's: local/logica-local.mjs, processosDoApp).
// `limpando`: the cleanup in progress. Who will start local mode waits for it: it would kill what was just opened (on a slow PC,
// someone clicking Create right after opening app).
let limpando = null;
function limparSobras() {
  if (limpando || local || lerConfig().modo === "local") return;
  limpando = limparSobrasDoLocal({ dados: app.getPath("userData"), workspace: lerConfig().workspace, log: registrar })
    .then((pids) => { if (pids.length) registrar(`sobras do modo local: ${pids.length} processo(s) encerrado(s)`); })
    .catch((e) => registrar(`sobras do modo local: ${e.message}`))
    .finally(() => { limpando = null; });
}
function registrar(linha) {
  try {
    const pasta = join(app.getPath("userData"), "logs");
    mkdirSync(pasta, { recursive: true });
    appendFileSync(join(pasta, "revy.log"), `${new Date().toISOString()} ${linha}\n`);
  } catch { /* no log does not stop app */ }
}

function modoLocal() {
  local ??= criarModoLocal({ dados: app.getPath("userData"), claudeCode: versaoDoClaudeCode(), casa: process.env.REVY_CASA, log: registrar });
  return local;
}

const avisarProgresso = (p) => { if (janela && !janela.isDestroyed()) janela.webContents.send("revy:progresso", p); };

// Starts all and opens dashboard, inside it. First time opens dashboard Setup (the same VPS wizard:
// model, Claude, Composio, GitHub), which app does not repeat in own screen.
// `continuar`: "preparing" screen already open (first opening just created folder) and bar goes on from where
// it was, without reloading page.
async function ligarLocal({ continuar = false } = {}) {
  const { workspace } = lerConfig();
  if (!continuar) abrirPagina("preparando");
  try {
    await limpando;
    const { origem } = await modoLocal().ligar({ workspace }, avisarProgresso);
    await new Promise((r) => setTimeout(r, 600)); // 100% stays on screen an instant before dashboard
    gravarConfig({ endereco: origem });
    if (!(await janelaDentro(origem))) await entrarSozinho(origem).catch((e) => registrar(`entrar sozinho: ${e.message}`));
    if (!lerConfig().conectarVisto) { gravarConfig({ conectarVisto: true }); janela.loadURL(enderecoDasConfiguracoes(origem)); }
    else janela.loadURL(enderecoInicial(origem));
  } catch (e) {
    registrar(`não ligou: ${e.stack ?? e.message}`);
    avisarProgresso({ erro: e.message });
  }
}

// Does window still have a previous session dashboard accepts? Swapping needlessly would discard what it keeps.
const janelaDentro = (origem) => session.defaultSession.fetch(`${origem}/api/versao-painel`, { credentials: "include", redirect: "manual", cache: "no-store" }).then((r) => r.status === 200, () => false);

// Enters local dashboard with a ticket, with or without password, keeps cookies in window session.
async function entrarSozinho(origem) {
  const jarro = session.defaultSession.cookies, [antes] = await jarro.get({ url: origem, name: "painel_sessao" });
  for (const c of await entrarComBilhete(origem, modoLocal().bilhete(), { cookie: antes ? `painel_sessao=${antes.value}` : "" })) await jarro.set(c);
}

// Full access from menu: turns on with written warning, off with a confirmation. Menu returns with file state.
async function trocarAcesso() {
  const agora = modoLocal().acessoCompleto(lerConfig().workspace);
  const r = await dialog.showMessageBox({
    type: agora ? "question" : "warning",
    title: tx("Acesso completo"),
    message: tx(agora ? "Desligar o Acesso completo?" : "Ligar o Acesso completo?"),
    detail: tx(agora
      ? "O agente volta a trabalhar só com a pasta da Revy, a internet e as contas conectadas. O Desenvolvedor para de rodar."
      : "O agente pode ler, mudar e rodar qualquer coisa neste computador. Ligue só se você programa e quer o terminal e o agente Desenvolvedor."),
    buttons: [tx(agora ? "Desligar" : "Ligar"), tx("Cancelar")], defaultId: 1, cancelId: 1, noLink: true,
  });
  if (r.response === 0) {
    try {
      await modoLocal().trocarAcesso(!agora);
      if (!agora) { mostrar(); abrirPagina("desenvolvedor"); } // turned on: what is missing for the Developer
    } catch (e) { registrar(`acesso completo: ${e.message}`); dialog.showErrorBox(tx("Acesso completo"), tx(`Não deu para trocar: ${e.message}`)); }
  }
  montarMenu();
}

// Quit: services and database stop before app closes.
async function desligarTudo() {
  if (!local || desligado) return;
  try { await local.desligar(); } catch (e) { registrar(`desligar: ${e.message}`); }
  desligado = true;
}

ipcMain.handle("revy:salvar-endereco", (_e, texto) => {
  const origem = normalizarEndereco(texto);
  if (!origem) return { ok: false, erro: "Esse endereço não serve. Use o do seu painel, com https." };
  gravarConfig({ endereco: origem });
  janela.loadURL(enderecoInicial(origem));
  return { ok: true };
});
ipcMain.handle("revy:trocar-idioma", (_e, idioma) => trocarIdioma(idioma, { usar: usarIdioma, montarMenu, gravar: gravarConfig }));
ipcMain.handle("revy:tentar-de-novo", () => abrirPainelOuPrimeiraTela());
ipcMain.handle("revy:escolher-modo", (_e, modo) => {
  if (modo === "remoto") { gravarConfig({ modo: "remoto" }); limparSobras(); abrirPagina("primeira"); }
  if (modo === "local" && temModoLocal(process.platform)) {
    // Was local before (came from "Switch mode…"): reconnects previous workspace and database, without preparing again.
    if (voltaAoLocal(lerConfig(), existsSync) === "religar") { gravarConfig({ modo: "local" }); montarMenu(); ligarLocal(); }
    else abrirPagina("local");
  }
});
ipcMain.handle("revy:voltar", () => {
  if (!temModoLocal(process.platform)) return abrirPagina("primeira"); // without local mode nothing to choose
  gravarConfig({ modo: null });
  abrirPagina("modo");
});
ipcMain.handle("revy:pasta-padrao", () => pastaPadrao(app.getPath(MAC ? "home" : "documents")));
ipcMain.handle("revy:escolher-pasta", async () => {
  const r = await dialog.showOpenDialog(janela, { title: tx("Pasta da Revy"), properties: ["openDirectory", "createDirectory"] });
  return r.canceled ? null : r.filePaths[0];
});
ipcMain.handle("revy:comecar-local", async (_e, dados) => {
  const conferido = conferirPrimeiraAbertura(dados);
  if (!conferido.ok) return conferido;
  const workspace = dados.pasta.trim();
  abrirPagina("preparando");
  try {
    await limpando;
    const { dono } = await modoLocal().preparar({ workspace, nome: dados.nome.trim(), email: dados.email.trim(), acessoCompleto: dados.acessoCompleto === true }, avisarProgresso);
    gravarConfig({ modo: "local", workspace, dono, endereco: null, conectarVisto: false });
    montarMenu();
    ligarLocal({ continuar: true });
  } catch (e) {
    registrar(`primeira abertura: ${e.message}`);
    avisarProgresso({ erro: e.message, voltar: true });
  }
  return { ok: true };
});
// "Open Revy Agents" on Developer screen: returns to GitHub step when it came from Setup.
let voltarAoPasso = null;
ipcMain.handle("revy:abrir-painel", () => {
  gravarConfig({ conectarVisto: true });
  const origem = lerConfig().endereco;
  janela.loadURL(voltarAoPasso ? enderecoDasConfiguracoes(origem, voltarAoPasso) : enderecoInicial(origem));
  voltarAoPasso = null;
});
ipcMain.handle("revy:dev-estado", () => modoLocal().estadoDoDesenvolvedor());
ipcMain.handle("revy:abrir-desenvolvedor", () => abrirPagina("desenvolvedor"));
ipcMain.handle("revy:dev-github", async (e) => {
  try {
    await modoLocal().entrarNoGithub((codigo) => { if (!e.sender.isDestroyed()) e.sender.send("revy:dev-codigo", codigo); });
    return { ok: true };
  } catch (err) { registrar(`github: ${err.message}`); return { ok: false, erro: `Não deu para entrar: ${err.message}` }; }
});
ipcMain.handle("revy:dev-navegador", async (e) => {
  try {
    await modoLocal().baixarNavegador((linha) => { if (!e.sender.isDestroyed()) e.sender.send("revy:dev-navegador-andamento", linha); });
    return { ok: true };
  } catch (err) { registrar(`navegador: ${err.message}`); return { ok: false, erro: `Não deu para baixar: ${err.message}` }; }
});
ipcMain.handle("revy:abrir-link", (_e, url) => { if (/^https:\/\//.test(String(url))) shell.openExternal(url); });
ipcMain.handle("revy:endereco", () => lerConfig().endereco ?? "");
// The bar pill: ready version (or null) and Restart. Only main window, with dashboard on origin app opened.
const daAtualizacao = (e) => podeFalarDaAtualizacao({
  remetente: e.sender, janela: janela?.webContents, principal: e.senderFrame === e.sender.mainFrame, url: e.senderFrame?.url, origem: lerConfig().endereco,
});
ipcMain.handle("revy:atualizacao-estado", (e) => (daAtualizacao(e) && atualizacao?.pronta ? { versao: atualizacao.pronta, acao: atualizacao.acao } : null));
// "Prepare the Developer" button of dashboard Setup, inside app: GitHub CLI and test browser
// only app downloads. Same check as pill (main window, dashboard on app's origin), local mode only.
ipcMain.handle("revy:painel-desenvolvedor", (e) => {
  if (!daAtualizacao(e) || lerConfig().modo !== "local") return false;
  voltarAoPasso = "github";
  abrirPagina("desenvolvedor");
  return true;
});
ipcMain.handle("revy:atualizacao-reiniciar", (e) => {
  if (!daAtualizacao(e) || !atualizacao?.pronta) return false;
  return reiniciarParaAtualizar();
});
// Title bar in dashboard theme (light is its default; dark only by choice).
ipcMain.on("revy:tema", (e, tema) => {
  if (e.sender !== janela?.webContents) return;
  if (tema === "light" || tema === "dark") nativeTheme.themeSource = tema;
});

function mostrar() {
  if (!janela) return;
  if (janela.isMinimized()) janela.restore();
  janela.show();
  janela.focus();
}

function alternar() {
  if (janela?.isVisible() && janela.isFocused()) janela.hide();
  else mostrar();
}

// "Switch mode…": services and database stop as on Quit; local data stays in folder for return.
async function sairDoLocal() {
  mostrar();
  await trocarDeModo({
    desligar: async () => { await desligarTudo(); local = null; desligado = false; },
    gravar: gravarConfig,
    abrirModo: () => { montarMenu(); abrirPagina("modo"); },
    log: registrar,
  });
}

// Switch asked in tray or Settings: asks first, because in local mode this computer's agents stop.
async function trocarModo() {
  const daqui = lerConfig().modo === "local";
  const r = await dialog.showMessageBox({
    type: "question",
    title: tx("Trocar de modo"),
    message: tx("Trocar de modo?"),
    detail: tx(daqui
      ? "Os agentes que estão trabalhando neste computador param. As conversas e os arquivos ficam guardados aqui para quando você voltar."
      : "O app sai deste servidor e mostra a escolha de novo. Nada muda no servidor."),
    buttons: [tx("Trocar"), tx("Cancelar")], defaultId: 1, cancelId: 1, noLink: true,
  });
  if (r.response !== 0) return false;
  if (daqui) await sairDoLocal();
  else { gravarConfig({ endereco: null, modo: null }); mostrar(); abrirPainelOuPrimeiraTela(); }
  return true;
}

// Local dashboard in this computer's browser, signed in: address carries a ticket valid once, 60 s.
function abrirNoNavegador() {
  const url = enderecoNoNavegador(lerConfig().endereco, modoLocal().bilhete());
  if (url) shell.openExternal(url);
  else registrar(`abrir no navegador: endereço recusado (${lerConfig().endereco})`);
}

// Page asks to enter (passwordless door) or re-enter (create password). Same pill check, local mode only.
ipcMain.handle("revy:entrar", async (e) => {
  if (!daAtualizacao(e) || lerConfig().modo !== "local") return false;
  try { await entrarSozinho(lerConfig().endereco); return true; } catch (erro) { registrar(`entrar: ${erro.message}`); return false; }
});

// Dashboard "Continue with Google", in computer browser (google.mjs). Valid in any app window, in
// both modes, with dashboard on app's origin.
const doPainel = (e) => e.senderFrame === e.sender.mainFrame && naOrigemDoPainel(e.senderFrame?.url, lerConfig().endereco);
const googleDoApp = criarGoogleDoApp({ abrirNoNavegador: (url) => shell.openExternal(url), voltou: mostrar });
ipcMain.handle("revy:google-preparar", (e) => (doPainel(e) ? googleDoApp.preparar() : null));
ipcMain.handle("revy:google-abrir", (e, url) => (doPainel(e) ? googleDoApp.abrir(url, lerConfig().endereco) : null));

// The same tray "Open when computer starts", in dashboard Settings. Same pill check (main
// window, dashboard on app's origin); without it, null and the line does not appear.
ipcMain.handle("revy:abrir-com-o-computador", (e, ligar) => {
  if (!daAtualizacao(e)) return null;
  if (typeof ligar === "boolean") {
    app.setLoginItemSettings({ openAtLogin: ligar, args: ["--escondido"] });
    if (bandeja) montarMenu();
  }
  return abreNoLogin();
});

// Settings "On this computer" tab: what is this app's, not dashboard's. Same pill check. Page only asks
// one of listed actions, without path or address: app knows the folder. Full access stays out, tray only.
const usandoAqui = () => lerConfig().modo === "local" && temModoLocal(process.platform);
ipcMain.handle("revy:este-computador", (e) => {
  if (!daAtualizacao(e)) return null;
  const { endereco, workspace } = lerConfig(), daqui = usandoAqui();
  return { local: daqui, onde: daqui ? null : new URL(endereco).host, pasta: daqui ? workspace : null, versao: app.getVersion(), busca: Boolean(atualizacao) };
});
const DO_COMPUTADOR = {
  modo: () => trocarModo(),
  pasta: () => (usandoAqui() ? shell.openPath(lerConfig().workspace).then((erro) => !erro) : false),
  navegador: () => { if (!usandoAqui()) return false; abrirNoNavegador(); return true; },
  atualizacao: () => (atualizacao ? buscarAtualizacao() : null),
};
ipcMain.handle("revy:este-computador-fazer", (e, acao) => (daAtualizacao(e) && Object.hasOwn(DO_COMPUTADOR, acao) ? DO_COMPUTADOR[acao]() : false));

function abreNoLogin() {
  return app.getLoginItemSettings({ args: ["--escondido"] }).openAtLogin;
}

function criarBandeja() {
  bandeja = new Tray(icone(process.platform === "darwin" ? 18 : 32));
  bandeja.setToolTip("Revy Agents");
  bandeja.on("click", mostrar);
  montarMenu();
}

function montarMenu() {
  bandeja.setContextMenu(Menu.buildFromTemplate(menuEm([
    { label: "Abrir o Revy Agents", accelerator: ATALHO, click: mostrar },
    { label: "Recarregar", click: () => { mostrar(); janela.webContents.reloadIgnoringCache(); } },
    ...(lerConfig().modo === "local" && temModoLocal(process.platform)
      ? [
          { label: "Configuração…", click: () => { mostrar(); if (lerConfig().endereco) janela.loadURL(enderecoDasConfiguracoes(lerConfig().endereco)); } },
          { label: "Abrir no navegador", click: () => abrirNoNavegador() },
          { label: "Abrir a pasta da Revy", click: () => shell.openPath(lerConfig().workspace) },
          { label: "Acesso completo…", type: "checkbox", checked: modoLocal().acessoCompleto(lerConfig().workspace), click: () => trocarAcesso() },
          { label: "Preparar o Desenvolvedor…", click: () => { mostrar(); voltarAoPasso = null; abrirPagina("desenvolvedor"); } },
          { label: "Trocar de modo…", click: () => trocarModo() },
        ]
      : [{ label: "Trocar o servidor…", click: () => { gravarConfig({ endereco: null, modo: null }); mostrar(); abrirPainelOuPrimeiraTela(); } }]),
    { type: "separator" },
    {
      label: "Abrir quando o computador ligar",
      type: "checkbox",
      checked: abreNoLogin(),
      click: (item) => {
        app.setLoginItemSettings({ openAtLogin: item.checked, args: ["--escondido"] });
        montarMenu();
      },
    },
    { type: "separator" },
    ...(atualizacao?.pronta
      ? [{ label: atualizacao.acao === "baixar" ? `Baixar a versão ${atualizacao.pronta}…` : `Reiniciar para atualizar (${atualizacao.pronta})`, click: () => reiniciarParaAtualizar() }]
      : atualizacao
        ? [atualizacao.baixando ? { label: `Baixando a versão ${atualizacao.baixando}…`, enabled: false }
          : atualizacao.conferindo ? { label: "Procurando atualização…", enabled: false }
          : { label: "Procurar atualização", click: () => procurarAtualizacao() }]
        : []),
    { label: "Sair", click: () => { saindo = true; app.quit(); } },
  ])));
}

app.on("before-quit", (e) => {
  saindo = true;
  guardarMedidas();
  // Mode B: quit waits for services and database to stop.
  if (local && !desligado) {
    e.preventDefault();
    desligarTudo().finally(() => app.quit());
  }
});
app.on("will-quit", () => globalShortcut.unregisterAll());
app.on("activate", mostrar); // macOS: click on Dock icon
app.on("window-all-closed", () => {}); // stays alive in icon by clock
