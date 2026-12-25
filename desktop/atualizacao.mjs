// Automatic update (electron-updater). Where from: `build.publish` of package.json, the only place
// (electron-builder writes the package's app-update.yml from it). REVY_ATUALIZACAO_URL swaps for a generic server
// (test with a local server serving latest.yml and installer). Checks on opening and every few hours, downloads in
// background and, with all downloaded, asks "Restart to update". Who restarts turns off services and database first.
export const PRIMEIRA_EM_MS = 30_000;
export const A_CADA_MS = 4 * 60 * 60_000;

// Source for setFeedURL: null = the package's (app-update.yml).
export function fonteDaAtualizacao(env = process.env) {
  const url = String(env.REVY_ATUALIZACAO_URL ?? "").trim();
  return /^https?:\/\//.test(url) ? { provider: "generic", url } : null;
}

// `atualizador`: the autoUpdater (or a fake in tests). `aoPronto(version)`: new version already downloaded.
// `aoMudar()`: checking, downloading or back to normal (the tray menu shows the state).
export function criarAtualizacao({ atualizador, env = process.env, log = () => {}, aoPronto = () => {}, aoMudar = () => {}, relogio = globalThis }) {
  let pronta = null, conferindo = false, relogioDaProxima = null, ligada = false, baixando = null, achou = null;
  const fonte = fonteDaAtualizacao(env);
  if (fonte) atualizador.setFeedURL(fonte);
  atualizador.autoDownload = true;
  atualizador.autoInstallOnAppQuit = true; // who quits from the menu after downloading also leaves updated
  atualizador.on("update-available", (i) => { log(`atualização ${i?.version}: baixando`); baixando = i?.version ?? "nova"; achou = "nova"; aoMudar(); });
  atualizador.on("update-not-available", () => { log("atualização: já na última"); achou = "ultima"; });
  atualizador.on("error", (e) => { log(`atualização: ${e?.message ?? e}`); achou = "erro"; if (baixando) { baixando = null; aoMudar(); } });
  atualizador.on("update-downloaded", (i) => {
    if (pronta === i?.version) return;
    pronta = i?.version ?? "nova";
    baixando = null;
    log(`atualização ${pronta}: baixada`);
    aoPronto(pronta);
  });

  // What it found: "nova" (downloading or downloaded), "ultima", "erro"; "ocupada" if already checking or downloading.
  async function conferir() {
    if (pronta) return "nova";
    if (conferindo || baixando) return "ocupada";
    conferindo = true; achou = null; aoMudar();
    try { await atualizador.checkForUpdates(); } catch (e) { log(`atualização: ${e?.message ?? e}`); achou = "erro"; }
    finally { conferindo = false; aoMudar(); }
    return achou ?? "ultima";
  }
  const agendar = (ms) => {
    relogio.clearTimeout(relogioDaProxima);
    relogioDaProxima = relogio.setTimeout(async () => { await conferir(); if (ligada) agendar(A_CADA_MS); }, ms);
  };

  return {
    fonte,
    ligar() { if (ligada) return; ligada = true; agendar(PRIMEIRA_EM_MS); },
    desligar() { ligada = false; relogio.clearTimeout(relogioDaProxima); },
    conferir,
    get pronta() { return pronta; },
    get conferindo() { return conferindo; },
    get baixando() { return baixando; },
    // "reiniciar" (downloaded, ready to install) or "baixar" (the Mac updater cannot swap the app where it is:
    // the person downloads from the release page).
    get acao() { return atualizador.acao ?? "reiniciar"; },
    // Only after turning off services and database: the installer closes the app and swaps files. On Mac (atualizacao-mac.mjs)
    // returns a promise rejecting if the swap failed.
    instalar() { return atualizador.quitAndInstall(true, true); },
  };
}
