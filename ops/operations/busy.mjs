// The dashboard signals, through a file in .git/, that there is a conversation in progress (Claude Code or agent). The deploy
// (ops/operations/deploy.mjs) reads this file and does not restart the dashboard or gateway while it holds: systemd's restart
// kills the whole dashboard tree, including the `claude` of a conversation midway.
//
// The file keeps the dashboard pid. A dashboard that fell without deleting leaves a dead pid, and then the file does not count.
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { gravarAtomico } from "../common/util.mjs"; // the deploy never reads the file half: unreadable counts as free

export const NOME_DO_MARCADOR = "brain-painel-ocupado.json";
export const arquivoDoMarcador = (pastaDeEstado) => join(pastaDeEstado, NOME_DO_MARCADOR);

// `durante(fn)`: the file exists while there is at least one call in progress.
// `cede`: work that resumes cheaply after a restart (the card check). The file says `cede: true` while there is only that kind, and the
// deploy that has been waiting long goes ahead of it.
// `limparJa: false`: leftovers only go in `limpar()`, after the dashboard gets the port (before, the file may belong to the one running).
export function criarOcupacao(arquivo, { pid = process.pid, agora = () => Date.now(), limparJa = true } = {}) {
  let andamento = 0, firmes = 0, desde = null;
  // Leftover of a previous dashboard that fell: this process starts free.
  const limpar = () => rmSync(arquivo, { force: true });
  if (limparJa) limpar();
  const marcar = () => {
    if (!andamento) return limpar();
    try { gravarAtomico(arquivo, JSON.stringify({ pid, desde, ...(!firmes && { cede: true }) })); } catch { /* without the marker the deploy just does not wait */ }
  };
  return {
    limpar,
    async durante(fn, { cede = false } = {}) {
      const firme = cede ? 0 : 1;
      if (andamento++ === 0) desde = new Date(agora()).toISOString();
      firmes += firme;
      if (andamento === 1 || firmes === firme) marcar();
      try {
        return await fn();
      } finally {
        andamento--; firmes -= firme;
        if (!andamento || (firme && !firmes)) marcar();
      }
    },
    emAndamento: () => andamento,
  };
}

const processoVivo = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
};

// { ocupado, desde, cede? } from the file; a dead pid or unreadable file counts as free.
export function painelOcupado(arquivo, { vivo = processoVivo } = {}) {
  let dados;
  try {
    dados = JSON.parse(readFileSync(arquivo, "utf8"));
  } catch {
    return { ocupado: false };
  }
  const pid = Number(dados?.pid);
  if (!Number.isInteger(pid) || pid <= 0 || !vivo(pid)) return { ocupado: false };
  return { ocupado: true, desde: dados.desde ?? null, ...(dados.cede === true && { cede: true }) };
}
