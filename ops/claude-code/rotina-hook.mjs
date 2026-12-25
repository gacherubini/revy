#!/usr/bin/env node
// PreToolUse hook of the `claude` of an event routine. The decision lives in rotina-decisao.mjs; here only the shell, which always
// runs (no guard by path: a link to the script cannot make the hook exit 0 without reading anything).
// Usage: node rotina-hook.mjs --raiz <dir> --entrada <person> --sessao <uuid> --cron <id> --cwd <dir> [--cabeca <dir>] [--repo <slug> --pr <n>]
// On PostToolUseFailure, only fixes the usage log: the command that passed errored.
// Fail-closed: denying is exiting with 2 and the reason on stderr.
import { ESPERA_MS, esperarAprovacao } from "./aprovacao-espera.mjs";
import { leitorDoTrabalho } from "../aprovacao/arquivo-do-trabalho.mjs";
import { alvoDe, decidirComando, lerArgumentos, pastaValida } from "./rotina-decisao.mjs";

function principal() {
  const negar = (motivo) => { process.stderr.write(`${motivo}\n`); process.exit(2); };
  process.on("uncaughtException", (e) => negar(`rotina: erro inesperado (${e?.message ?? e}).`));
  process.on("unhandledRejection", (e) => negar(`rotina: erro inesperado (${e?.message ?? e}).`));
  // Hard limit inside the process: if the database or disk hangs, deny here, before Claude Code kills the hook.
  setTimeout(() => negar("rotina: sem resposta a tempo. Não fiz."), ESPERA_MS + 60_000);

  let bruto = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (p) => { bruto += p; });
  process.stdin.on("end", async () => {
    try {
      let e;
      try { e = JSON.parse(bruto); } catch { return negar("rotina: entrada do hook ilegível."); }
      const tool = e?.tool_name;
      if (typeof tool !== "string") return negar("rotina: tool ilegível.");
      const { valores: a, erro } = lerArgumentos(process.argv.slice(2));
      if (erro) return negar(`rotina: ${erro}`);
      const { raiz, entrada, sessao, cron, cwd, cabeca } = a;
      if (!raiz || !entrada || !sessao || !cron || !cwd) return negar("rotina: faltam argumentos do hook.");
      if (!pastaValida(raiz) || !pastaValida(cwd) || (cabeca !== undefined && !pastaValida(cabeca))) return negar("rotina: --raiz, --cwd ou --cabeca inválido.");
      const { alvo, erro: erroAlvo } = alvoDe(a);
      if (erroAlvo) return negar(`rotina: ${erroAlvo}`);
      if (tool !== "Bash") return process.exit(0); // not even a shell: the session permissions handle it
      const comando = e.tool_input?.command;
      if (typeof comando !== "string" || !comando.trim()) return negar("rotina: comando ilegível.");

      const [{ registroNoBanco }, { bancoPreguicoso }, { lerPessoas }, { lerAgentes, pessoaDaEntrada, agenteDaEntrada }, { autonomiaDe }, { naTabela }, { registrarUso, usoFalhou }, { lerCrons }, { turnoSoLe }] = await Promise.all([
        import("../aprovacao/aprovacao.mjs"), import("../comum/banco.mjs"), import("../pessoas/pessoa.mjs"), import("../agente/agentes.mjs"),
        import("../aprovacao/autonomia.mjs"), import("../aprovacao/autonomia-banco.mjs"), import("../operacao/uso.mjs"), import("../aprovacao/crons.mjs"), import("../agente/delegacao.mjs"),
      ]);
      if (e.hook_event_name === "PostToolUseFailure") { await usoFalhou(raiz, e.tool_use_id); return process.exit(0); }
      const pastas = [cwd, ...(cabeca ? [cabeca] : [])];
      // The registry only opens if there is a need to ask: a denial and reading its own folder do not touch the database.
      const banco = bancoPreguicoso({ raiz });
      // `cwd` of the JSON: the folder Claude Code says the terminal is in now, which relative paths come from. Outside the work ones
      // (`deFora`), the turned-on agent asks about everything.
      const dentro = e.cwd === undefined || (pastaValida(e.cwd) && leitorDoTrabalho({ pastas, cwd, raiz })(e.cwd));
      const doAgente = autonomiaDe({ raiz, banco: naTabela(banco), trabalho: { pastas, cwd: dentro ? e.cwd ?? cwd : cwd, deFora: !dentro } });
      const autonomia = turnoSoLe(raiz, entrada, sessao) ? doAgente.soLendo() : doAgente;
      const aoPassar = ({ toolName, params, passou, conta }) => registrarUso(raiz, { pessoa: pessoaDaEntrada(entrada), agente: agenteDaEntrada(entrada), tipo: "tool", alvo: toolName, modo: "escrita", resultado: "ok", args: params, passou, conta, destino: alvo ? `${alvo.slug}#${alvo.numero}` : null, chamada: e.tool_use_id });
      const esperar = (o) => esperarAprovacao({ registro: registroNoBanco(banco), autonomia, aoPassar, entrada, sessao, pessoas: lerPessoas(raiz), lerAgentes: () => lerAgentes(raiz), lerCrons: () => lerCrons(raiz), raiz, ...o });
      const r = await decidirComando({ comando, alvo, pastas, cwd, sessao, cron, esperar, conferir: (texto) => autonomia.leituraPergunta({ entrada, comando: texto }) });
      if (!r.passa) return negar(r.motivo);
      process.exit(0);
    } catch (erro) { negar(`rotina: erro ao decidir o comando (${erro?.message ?? erro}).`); }
  });
}

principal();
