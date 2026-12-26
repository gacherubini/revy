// One dashboard per database does the background work (pipeline, routines, prospecting). On 22/12/2026 a card's QA started a copy of the
// dashboard to test a screen; the copy inherited the real database, "recovered" its own card and opened another QA, which started
// another copy. The lock belongs to Postgres (session): it goes away by itself when the process dies, so a restart is never stuck.
import { createRequire } from "node:module";
import { urlDoBanco } from "./database.mjs";

const TRAVA_DO_PAINEL = 4_207_191;
const abrirCliente = (url) => new (createRequire(import.meta.url)("pg").Client)({ connectionString: url, connectionTimeoutMillis: 3000, keepAlive: true });

// Calls `comecar` once, when this process gets the lock. Without a database URL it starts right away (nothing to share). Database
// down or lock held by another dashboard: tries again every `intervalo`, so the background only starts with the database answering.
// Connection that drops later: the work goes on and the lock is requested again. Returns `soltar()`.
export function quandoForOPainel(comecar, { raiz, env = process.env, intervalo = 5_000, avisar = console.log, cliente = abrirCliente } = {}) {
  const url = urlDoBanco({ raiz, env });
  if (!url) { comecar(); return () => {}; }
  const esquema = String(env.BRAIN_DB_ESQUEMA ?? "");
  let atual = null, comecou = false, fechado = false, relogio = null, avisou = false, avisouBanco = false;
  const largar = (c) => { if (atual === c) atual = null; Promise.resolve(c.end()).catch(() => {}); };
  const depois = () => { if (fechado) return; clearTimeout(relogio); relogio = setTimeout(tentar, intervalo); relogio.unref?.(); };
  async function tentar() {
    if (fechado || atual) return;
    const c = cliente(url);
    atual = c;
    // A dropped connection does not bring down the dashboard; it asks for the lock again.
    c.on("error", () => { if (atual === c) { largar(c); depois(); } });
    try {
      await c.connect();
      const r = await c.query("select pg_try_advisory_lock($1, hashtext($2)) as minha", [TRAVA_DO_PAINEL, esquema]);
      if (fechado) return largar(c);
      if (!r.rows[0].minha) {
        if (!avisou) { avisou = true; avisar("Painel: outro painel já cuida deste banco; aqui não rodam cards, rotinas nem prospecção."); }
        largar(c); return depois();
      }
      if (!comecou) { comecou = true; comecar(); }
    } catch {
      if (!comecou && !avisouBanco) { avisouBanco = true; avisar("Painel: o banco não respondeu; cards, rotinas e prospecção começam quando ele voltar."); }
      largar(c); depois();
    }
  }
  tentar();
  return () => { fechado = true; clearTimeout(relogio); if (atual) largar(atual); };
}
