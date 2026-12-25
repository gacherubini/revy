// The use of the Claude and OpenCode accounts read by itself every 10 minutes, only while someone is using one of them. The
// dashboard calls `tique()` once a minute (server.mjs); at night, with nothing running, no read goes out.
export const CADA_MS = 10 * 60_000;
const FOLGA_MS = 30_000; // half a tick: the tick clock runs a bit early or late

// What counts as use: something running now, or finished less than 10 minutes ago. Whoever runs Claude or OpenCode goes through
// `durante`; the usage read does not, otherwise it would feed itself.
export function criarUsoRecente({ agora = () => Date.now(), duranteMs = CADA_MS } = {}) {
  let rodando = 0, acabou = -Infinity;
  return {
    async durante(fn) { rodando++; try { return await fn(); } finally { rodando--; acabou = agora(); } },
    emUso: () => rodando > 0 || agora() - acabou < duranteMs,
  };
}

// `contas()`: [{ id, lidoEm, logada }]; `ler(id)`: the same read as the refresh button. One account at a time. The failing one keeps
// the previous number and time, and the next attempt waits the same 10 minutes. The 10 minutes count from the tick that read, and not
// from the end of the read (`lidoEm`), which would skip the right tick; an outside read (button, end of reply) counts from its time.
export function criarLeituraDoUso({ emUso, contas, ler, agora = () => Date.now(), cadaMs = CADA_MS }) {
  const minhas = new Map(); // the last read from here, per account: { inicio (of the tick), fim }
  let lendo = false;
  async function tique() {
    if (lendo) return;
    lendo = true;
    const inicio = agora();
    try {
      if (!emUso()) return;
      for (const { id, lidoEm, logada } of await contas()) {
        const minha = minhas.get(id), deFora = !minha || lidoEm > minha.fim;
        if (!logada || (deFora ? inicio - (lidoEm ?? -Infinity) < cadaMs : inicio - minha.inicio < cadaMs - FOLGA_MS)) continue;
        try { await ler(id); } catch { /* the old number stays, with its age */ }
        minhas.set(id, { inicio, fim: agora() });
      }
    } catch { /* unreadable accounts: the next tick tries again */ } finally { lendo = false; }
  }
  return { tique };
}
