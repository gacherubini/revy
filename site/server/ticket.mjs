// The proof that whoever asks to sign in is the person. Being on the same machine proves nothing: an agent with a terminal also talks to
// 127.0.0.1. The proof comes where it does not reach, and here only its hash arrives:
// - from the desktop app, through the dashboard standard input, which only the app writes;
// - from the terminal of whoever runs Docker, in a root file of the container (ops/docker/signin.mjs);
// - from the first Docker start, through the dashboard environment, while nobody has signed in.
// And there is the ticket of the Google return through the app (desktop/google.mjs): born here, goes through the computer's browser and only opens together with the
// secret that never left the app. Whoever sends a sign-in address from afar gets nothing back; a program on this machine could
// pass as the app, and that is why the agents' browser does not open the Google address (ops/claude-code/browsers.mjs).
import { lstatSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { BILHETE_MS, CODIGO_MS, hashDaProva, normalizarCodigo, novoBilhete } from '../../ops/docker/signin.mjs';

// For how long a session opened with a ticket may still create the installation password.
export const RECENTE_MS = 5 * 60_000;
const HASH = /^[0-9a-f]{64}$/;

// { hash, quando } of the file, only if it and the folder belong to root.
function doRoot(arquivo, uid) {
  try {
    const pasta = lstatSync(dirname(arquivo)), a = lstatSync(arquivo);
    if (pasta.uid !== uid || a.uid !== uid || !a.isFile()) return null;
    const hash = readFileSync(arquivo, 'utf8').trim();
    return HASH.test(hash) ? { hash, quando: a.mtimeMs } : null;
  } catch { return null; }
}
// "<hash>.<expiry>", what ops/docker/entrypoint.mjs puts in the environment.
export function lerInicial(texto) {
  const [hash, validade] = String(texto ?? '').split('.');
  return HASH.test(hash) && Number(validade) > 0 ? { hash, validade: Number(validade) } : null;
}

// `dono()`: who runs the installation now. `ninguemEntrou()`: no session was opened until today.
export function criarBilhetes({ agora = () => Date.now(), dono, pasta = null, inicial = null, ninguemEntrou = () => false, uid = 0 }) {
  const guardados = new Map(), usados = new Set(), subiu = agora(); // hash -> { pessoa, validade }
  const doApp = new Map(); // hash -> { pessoa, prova, para, validade }
  const doTerminal = (hash) => {
    if (usados.has(hash)) return null;
    const a = pasta && doRoot(join(pasta, 'bilhete'), uid);
    // The one from before this start does not count: this process does not know if it was already used.
    if (a?.hash === hash && a.quando >= subiu) return { pessoa: dono(), validade: a.quando + BILHETE_MS };
    return inicial?.hash === hash && ninguemEntrou() ? { pessoa: dono(), validade: inicial.validade } : null;
  };
  return {
    guardar(hash) {
      if (typeof hash !== 'string' || !HASH.test(hash)) return;
      for (const [h, b] of guardados) if (b.validade <= agora()) guardados.delete(h);
      guardados.set(hash, { pessoa: dono(), validade: agora() + BILHETE_MS });
    },
    // `prova`: the hash of the app's secret.
    novoDoApp({ pessoa, prova, para }) {
      const bilhete = novoBilhete();
      for (const [h, b] of doApp) if (b.validade <= agora()) doApp.delete(h);
      doApp.set(hashDaProva(bilhete), { pessoa, prova, para, validade: agora() + BILHETE_MS });
      return bilhete;
    },
    // "<ticket>.<secret>": { pessoa, para } or null. With the wrong secret the ticket is lost: nobody tries again with it.
    usarDoApp(texto) {
      const [, bilhete, segredo] = /^([\w-]{43})\.([\w-]{43})$/.exec(texto ?? '') ?? [];
      if (!bilhete) return null;
      const hash = hashDaProva(bilhete), b = doApp.get(hash);
      doApp.delete(hash);
      return b && b.validade > agora() && b.prova === hashDaProva(segredo) ? { pessoa: b.pessoa, para: b.para } : null;
    },
    // The person the ticket opens, or null. In a single step, without waiting for anything midway: two requests together do not use the same one.
    usar(bilhete) {
      if (typeof bilhete !== 'string' || !/^[\w-]{43}$/.test(bilhete)) return null;
      const hash = hashDaProva(bilhete), b = guardados.get(hash) ?? doTerminal(hash);
      guardados.delete(hash);
      if (!b?.pessoa || b.validade <= agora() || b.pessoa !== dono()) return null;
      usados.add(hash);
      return b.pessoa;
    },
  };
}

// The installation code. The last request counts; whoever checks whether the account already exists is the sign-in.
export function criarCodigos({ agora = () => Date.now(), pasta, inicial = null, uid = 0 }) {
  return {
    confere(texto) {
      const a = doRoot(join(pasta, 'codigo'), uid), hash = hashDaProva(normalizarCodigo(texto));
      const ultimo = [a && { hash: a.hash, validade: a.quando + CODIGO_MS }, inicial].filter(Boolean).sort((x, y) => y.validade - x.validade)[0];
      return ultimo?.hash === hash && ultimo.validade > agora();
    },
  };
}
