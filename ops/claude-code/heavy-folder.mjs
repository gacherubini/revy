// The folder where a stage's heavy-hook.mjs and the server talk about the heavy turn (ops/pipeline/heavy-turn.mjs): the stage runs without the
// database address, so files do it. One folder per stage process, given in the hook command: it says which card asks, never the hook input.
//   pedido-<id>.json   the hook wants to run a test or use the browser; it touches the file while it waits
//   passou-<id>.json   the server renamed the request: it may run. One rename, so "gave up" and "passed" never happen together
//   fim-<id>.json      the command ended (or moved to the background, or the browser closed)
//   vivo               the server touches it: too old means the dashboard is down, and the hook refuses
// This file is the server side: `atenderVez` turns those files into `pedir` and its release. Seen with the real claude 2.1.358 on 26 Dec 2026:
// the after hook runs when the command passes (PostToolUse) and when it fails (PostToolUseFailure); a command that hits its timeout moves to the
// background and PostToolUse runs with `backgroundTaskId` while it still works; an interrupted command runs no hook at all. So the turn never
// depends only on the hook: the command's own time limit, `interrompeu` and the end of the process also give it back.
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// The `timeout` of the hook in the settings, in seconds, and how long the hook waits before it refuses by itself: a hook that overruns its
// timeout lets the command through. With the longest command (10 min) after the wait, the stage stays under its 30 min without an answer.
export const TEMPO_DO_GANCHO_S = 900;
export const ESPERA_DO_GANCHO_MS = 14 * 60_000;
// The longest foreground command Claude Code takes by default. The stage starts with it as the default too (BASH_DEFAULT_TIMEOUT_MS): with the usual
// 2 min, a longer test would move to the background and keep the turn there.
export const COMANDO_MAX_MS = 10 * 60_000;
// Older than this, `vivo` is of a dashboard that stopped.
export const VIVO_VELHO_MS = 30_000;

const ID = /^[\w-]{1,200}$/;
export const idValido = (id) => typeof id === "string" && ID.test(id);
export const arquivosDaVez = (pasta, id) => ({ pedido: join(pasta, `pedido-${id}.json`), passou: join(pasta, `passou-${id}.json`), fim: join(pasta, `fim-${id}.json`) });
export const sinalDeVida = (pasta) => join(pasta, "vivo");

const SESSAO = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export function pastaDaVez(raiz, sessao) {
  if (typeof sessao !== "string" || !SESSAO.test(sessao)) throw new Error("vez pesada: sessão inválida");
  return join(raiz, "estado", "vez-pesada", sessao);
}

const PRAZO_MAXIMO_MS = 24 * 60 * 60_000;
const lerPedido = (arquivo) => { try { return JSON.parse(readFileSync(arquivo, "utf8")); } catch { return null; } };

// Call it before the stage process starts, and `fechar` at every end of it (success, failure, Stop, limit, death): it gives back all this process
// holds. `interrompeu`: the owner's message cut the command in the middle, and no hook will tell.
//   carenciaMs: how long the place stays kept after a hook refused, until the same command comes back
//   sumiuMs: a request nobody touches for this long is of a hook that died
//   soltoMs: the longest a command moved to the background lives (30 min in a session without a terminal), and a little more
export function atenderVez({ vez, numero, pasta, passoMs = 250, vivoMs = 2000, carenciaMs = 2 * 60_000, sumiuMs = 15_000, sobraMs = 60_000, soltoMs = 31 * 60_000 }) {
  let fechado = false, pendente = null, soltar = null, voltaAte = 0, ultimoVivo = 0;
  let rodando = null, solto = 0, navegador = false; // { id, ate }: one test at a time in the card; the other two do not hold the next test
  const esperando = new Map(); // id -> { navegador, prazoMs }, in arrival order

  rmSync(pasta, { recursive: true, force: true });
  mkdirSync(pasta, { recursive: true });

  function lerFins(nomes) {
    for (const nome of nomes) {
      const id = /^fim-([\w-]+)\.json$/.exec(nome)?.[1];
      if (!id) continue;
      const { fim } = arquivosDaVez(pasta, id), tipo = lerPedido(fim)?.tipo;
      rmSync(fim, { force: true });
      if (tipo === "fechou") navegador = false;
      else if (rodando?.id === id) { rodando = null; if (tipo === "solto") solto = Date.now() + soltoMs; }
    }
  }
  function lerPedidos(nomes) {
    const agora = Date.now(), vistos = [];
    for (const nome of nomes) {
      const id = /^pedido-([\w-]+)\.json$/.exec(nome)?.[1];
      if (!id) continue;
      const { pedido } = arquivosDaVez(pasta, id);
      try {
        const { mtimeMs } = statSync(pedido);
        if (agora - mtimeMs > sumiuMs) rmSync(pedido, { force: true }); else vistos.push({ id, pedido, mtimeMs });
      } catch { /* the hook took it back just now */ }
    }
    // Gone without passing: the hook refused or died. The place waits a little for the same command.
    for (const id of esperando.keys()) if (!vistos.some((v) => v.id === id)) { esperando.delete(id); voltaAte = agora + carenciaMs; }
    for (const { id, pedido } of vistos.sort((a, b) => a.mtimeMs - b.mtimeMs)) {
      if (esperando.has(id)) continue;
      const p = lerPedido(pedido), prazoMs = p?.prazoMs > 0 && p.prazoMs <= PRAZO_MAXIMO_MS ? p.prazoMs : COMANDO_MAX_MS;
      esperando.set(id, { navegador: p?.navegador === true, prazoMs });
      voltaAte = 0;
    }
  }
  function pedirAVez() {
    const c = pendente = new AbortController();
    vez.pedir(numero, { sinal: c.signal }).then(
      (s) => { if (pendente !== c) return s(); pendente = null; soltar = s; tique(); },
      () => { if (pendente === c) pendente = null; });
  }
  function passar(id) {
    const a = arquivosDaVez(pasta, id);
    try { renameSync(a.pedido, a.passou); } catch { return false; }
    return esperando.delete(id);
  }
  function entregar() {
    for (const [id, p] of esperando) {
      if (p.navegador) navegador = passar(id) || navegador;
      else if (!rodando && passar(id)) rodando = { id, ate: Date.now() + p.prazoMs + sobraMs };
    }
  }
  function devolver() {
    const s = soltar, c = pendente;
    soltar = pendente = null;
    s?.(); c?.abort();
  }
  function tique() {
    if (fechado) return;
    try {
      const agora = Date.now();
      if (agora - ultimoVivo >= vivoMs) { writeFileSync(sinalDeVida(pasta), ""); ultimoVivo = agora; }
      const nomes = readdirSync(pasta);
      lerFins(nomes); lerPedidos(nomes);
      if (rodando && agora > rodando.ate) rodando = null;
      if (solto && agora > solto) solto = 0;
      if (esperando.size && !soltar && !pendente) pedirAVez();
      if (soltar) entregar();
      if (!esperando.size && !rodando && !solto && !navegador && agora >= voltaAte) devolver();
    } catch (e) { console.error(`vez pesada: a pasta do card ${numero} não respondeu: ${e?.message ?? e}`); }
  }
  tique();
  const relogio = setInterval(tique, passoMs);
  relogio.unref();
  return {
    // The cut takes the waiting calls too: their hooks die with them, and without this the card would keep a place it does not want for a while. A hook
    // that survives asks again.
    interrompeu() {
      rodando = null; voltaAte = 0;
      for (const id of esperando.keys()) rmSync(arquivosDaVez(pasta, id).pedido, { force: true });
      esperando.clear();
      tique();
    },
    fechar() {
      if (fechado) return;
      fechado = true;
      clearInterval(relogio);
      devolver();
      try { rmSync(pasta, { recursive: true, force: true }); } catch { /* the next stage of this session cleans it */ }
    },
  };
}
