// The app's local screens (first opening and error) use the `revy` bridge. On dashboard, ready update and theme: Windows title bar
// is system's and does not follow CSS, so preload watches <html> data-theme and tells main process.
const { contextBridge, ipcRenderer } = require("electron");

if (location.protocol === "file:") {
  contextBridge.exposeInMainWorld("revy", {
    salvarEndereco: (texto) => ipcRenderer.invoke("revy:salvar-endereco", texto),
    tentarDeNovo: () => ipcRenderer.invoke("revy:tentar-de-novo"),
    endereco: () => ipcRenderer.invoke("revy:endereco"),
    trocarIdioma: (idioma) => ipcRenderer.invoke("revy:trocar-idioma", idioma),
    // modo B
    escolherModo: (modo) => ipcRenderer.invoke("revy:escolher-modo", modo),
    voltar: () => ipcRenderer.invoke("revy:voltar"),
    pastaPadrao: () => ipcRenderer.invoke("revy:pasta-padrao"),
    escolherPasta: () => ipcRenderer.invoke("revy:escolher-pasta"),
    comecarLocal: (dados) => ipcRenderer.invoke("revy:comecar-local", dados),
    aoProgresso: (fn) => ipcRenderer.on("revy:progresso", (_e, p) => fn(p)),
    abrirPainel: () => ipcRenderer.invoke("revy:abrir-painel"),
    abrirLink: (url) => ipcRenderer.invoke("revy:abrir-link", url),
    // Prepare the Developer
    devEstado: () => ipcRenderer.invoke("revy:dev-estado"),
    abrirDesenvolvedor: () => ipcRenderer.invoke("revy:abrir-desenvolvedor"),
    devGithub: () => ipcRenderer.invoke("revy:dev-github"),
    devNavegador: () => ipcRenderer.invoke("revy:dev-navegador"),
    aoCodigoDoGithub: (fn) => ipcRenderer.on("revy:dev-codigo", (_e, c) => fn(c)),
    aoAndamentoDoNavegador: (fn) => ipcRenderer.on("revy:dev-navegador-andamento", (_e, l) => fn(l)),
  });
}

if (location.protocol !== "file:") {
  // Dashboard "Update ready · Restart" pill (site/publico/pilula-atualizacao.mjs). Main process
  // checks who asks: only main window, with dashboard on origin app opened; here page only gets the version.
  // `acao`: "reiniciar" (downloaded) or "baixar" (on Mac, when app cannot replace itself: pill becomes "New version · Download").
  let pronta = null, acao = "reiniciar";
  const ouvintes = [];
  const chegou = (versao, qual) => {
    if (!versao || pronta === String(versao)) return;
    pronta = String(versao);
    acao = qual === "baixar" ? "baixar" : "reiniciar";
    for (const fn of ouvintes) { try { fn(pronta, acao); } catch { /* a page error does not stop the others */ } }
  };
  ipcRenderer.on("revy:atualizacao-pronta", (_e, versao, qual) => chegou(versao, qual));
  ipcRenderer.invoke("revy:atualizacao-estado").then((r) => (r ? chegou(r.versao, r.acao) : null), () => {});
  contextBridge.exposeInMainWorld("revyApp", {
    atualizacao: {
      aoPronto: (fn) => { if (typeof fn !== "function") return; ouvintes.push(fn); if (pronta) fn(pronta, acao); },
      reiniciar: () => ipcRenderer.invoke("revy:atualizacao-reiniciar"),
    },
    // Dashboard Setup in local mode: opens app screen that downloads GitHub CLI and test browser.
    prepararDesenvolvedor: () => ipcRenderer.invoke("revy:painel-desenvolvedor"),
    // Signs in again as the person, without password (site/publico/entrar.js and criar-senha.mjs). true = window already has new session.
    entrar: () => ipcRenderer.invoke("revy:entrar"),
    // "Continue with Google" through computer browser (site/publico/google-no-app.mjs): return port and proof; then opens the
    // address dashboard gave and waits for the ticket, or null.
    google: { preparar: () => ipcRenderer.invoke("revy:google-preparar"), abrir: (url) => ipcRenderer.invoke("revy:google-abrir", url) },
    // Settings "Open when computer starts" line: without argument reads, with true/false writes.
    abrirComOComputador: (ligar) => ipcRenderer.invoke("revy:abrir-com-o-computador", ligar),
    // Settings "On this computer" tab: what to show, and do one of the actions ("modo", "pasta", "navegador", "atualizacao").
    esteComputador: { ler: () => ipcRenderer.invoke("revy:este-computador"), fazer: (acao) => ipcRenderer.invoke("revy:este-computador-fazer", acao) },
  });
  const avisar = () => ipcRenderer.send("revy:tema", document.documentElement.dataset.theme === "light" ? "light" : "dark");
  addEventListener("DOMContentLoaded", () => {
    avisar();
    new MutationObserver(avisar).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  });
}
