#!/usr/bin/env node
// Claude Code hook for the heavy turn: before a test or the browser it asks the server for the turn and waits; after, it returns it. It runs
// inside helpers too. The conversation with the server is by files (heavy-folder.mjs), because the stage has no database address.
//   node heavy-hook.mjs --pasta <folder of this stage process>      on PreToolUse, PostToolUse and PostToolUseFailure
// A hook that overruns its timeout lets the command through: so it answers before that, refuses and asks for the same command, and the server
// keeps the place. Fail-closed on PreToolUse, like the others: denying is exiting with 2 and the reason on stderr. A dashboard that is down also denies.
// `--espera <ms>` shortens the wait in the tests.
import { existsSync, rmSync, statSync, utimesSync } from "node:fs";
import { gravarAtomico, opcao } from "../common/util.mjs";
import { ehComandoPesado, ehNavegadorDaEtapa, fechaONavegador, testeEmSegundoPlano } from "./heavy-command.mjs";
import { ESPERA_DO_GANCHO_MS, VIVO_VELHO_MS, arquivosDaVez, idValido, sinalDeVida } from "./heavy-folder.mjs";

const PASSO_MS = 150, TOQUE_MS = 2000;
// A computer that wakes from sleep finds the sign of life old for a moment.
const TOLERANCIA_MS = 3000;

const FUNDO = "Rode o teste em primeiro plano, sem run_in_background, sem & e fora do Monitor: em segundo plano ele continuaria depois de devolver a vez de testar.";
const DE_NOVO = "Ainda não chegou a vez de testar desta tarefa: outra está testando, ou o computador está sem folga. O lugar na fila está guardado. Rode agora o mesmo comando, sem mudar nada.";
const SEM_PAINEL = "O painel não respondeu ao pedido da vez de testar. Não rodei. Tente o mesmo comando daqui a pouco.";

const negar = (motivo) => { process.stderr.write(`${motivo}\n`); process.exit(2); };
process.on("uncaughtException", (e) => negar(`vez de testar: erro inesperado (${e?.message ?? e}).`));

const pasta = opcao("pasta"), espera = Number(opcao("espera") ?? ESPERA_DO_GANCHO_MS);

// The longest this command may run before Claude Code stops it or moves it to the background: past that, the turn does not wait for the after hook.
function prazoDoComando(entrada) {
  const de = (v, padrao) => (Number(v) > 0 ? Number(v) : padrao);
  const padrao = de(process.env.BASH_DEFAULT_TIMEOUT_MS, 120_000), maximo = Math.max(padrao, de(process.env.BASH_MAX_TIMEOUT_MS, 600_000));
  return Math.min(de(entrada?.timeout, padrao), maximo);
}

const idade = (arquivo) => { try { return Date.now() - statSync(arquivo).mtimeMs; } catch { return Infinity; } };

function pedirEEsperar(e) {
  const a = arquivosDaVez(pasta, e.tool_use_id), vivo = sinalDeVida(pasta), inicio = Date.now();
  const pedir = () => gravarAtomico(a.pedido, JSON.stringify({ navegador: ehNavegadorDaEtapa(e.tool_name), prazoMs: prazoDoComando(e.tool_input) }));
  // Takes the request back. If the server renamed it first, the turn is ours: true.
  const desistir = () => { try { rmSync(a.pedido); return false; } catch { return existsSync(a.passou); } };
  const passar = () => { rmSync(a.passou, { force: true }); process.exit(0); };
  let mudoDesde = 0, toque = inicio;
  if (!existsSync(vivo)) return negar(SEM_PAINEL); // before asking: writing would create the folder of a stage that ended
  pedir();
  const olhar = () => {
    if (existsSync(a.passou)) return passar();
    const agora = Date.now();
    if (!existsSync(vivo)) return negar(SEM_PAINEL);
    mudoDesde = idade(vivo) > VIVO_VELHO_MS ? mudoDesde || agora : 0;
    const mudo = mudoDesde && agora - mudoDesde >= TOLERANCIA_MS;
    if (mudo || agora - inicio >= espera) return desistir() ? passar() : negar(mudo ? SEM_PAINEL : DE_NOVO);
    if (agora - toque >= TOQUE_MS) {
      toque = agora;
      // Without the file, the server took this hook for dead (the computer slept): asks again.
      try { utimesSync(a.pedido, new Date(), new Date()); } catch { if (!existsSync(a.passou)) pedir(); }
    }
    setTimeout(olhar, PASSO_MS);
  };
  olhar();
}

let bruto = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (p) => { bruto += p; });
process.stdin.on("end", () => {
  let e;
  try { e = JSON.parse(bruto); } catch { return negar("vez de testar: entrada do hook ilegível."); }
  const antes = e?.hook_event_name === "PreToolUse", fechou = fechaONavegador(e?.tool_name), pesado = ehComandoPesado(e?.tool_name, e?.tool_input);
  if (antes) {
    if (!pesado) return;
    if (testeEmSegundoPlano(e.tool_name, e.tool_input)) return negar(FUNDO);
    if (!pasta || !idValido(e.tool_use_id) || !(espera > 0)) return negar("vez de testar: pasta ou chamada ilegível.");
    return pedirEEsperar(e);
  }
  // After: the browser only gives the turn back when it closes; a failed close leaves it to the end of the stage.
  const tipo = fechou ? e.hook_event_name === "PostToolUse" && "fechou" : pesado && !ehNavegadorDaEtapa(e.tool_name) && (e.tool_response?.backgroundTaskId ? "solto" : "fim");
  if (!tipo || !pasta || !idValido(e.tool_use_id) || !existsSync(sinalDeVida(pasta))) return;
  gravarAtomico(arquivosDaVez(pasta, e.tool_use_id).fim, JSON.stringify({ tipo }));
});
