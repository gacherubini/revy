// Current usage of the 5-hour and 7-day windows of each Claude Code account, for the dashboard selector.
// Lives in estado/claude-code/limites.json (outside git): the dashboard writes it at the end of each reply and when asked to refresh.
import { join } from "node:path";
import { gravarAtomico, lerJson } from "../common/util.mjs";

const arquivo = (raiz) => join(raiz, "estado", "claude-code", "limites.json");

// A missing or malformed file counts as empty: the screen shows "no data" instead of breaking.
export function lerLimites(raiz) {
  const bruto = lerJson(arquivo(raiz));
  return bruto && typeof bruto === "object" && !Array.isArray(bruto) ? bruto : {};
}

// Writes only the requested account; the others stay as they were.
export function gravarLimites(raiz, conta, janelas, agora = Date.now()) {
  const registro = { ...lerLimites(raiz), [conta]: { janelas, lidoEm: agora } };
  gravarAtomico(arquivo(raiz), JSON.stringify(registro, null, 2) + "\n");
  return registro;
}

// A renamed account takes the usage along; a removed one (`para` null) deletes its own. Without a file, nothing to do.
export function moverLimites(raiz, de, para) {
  const registro = lerLimites(raiz);
  if (!Object.hasOwn(registro, de)) return registro;
  const { [de]: uso, ...resto } = registro;
  const novo = para ? { ...resto, [para]: uso } : resto;
  gravarAtomico(arquivo(raiz), JSON.stringify(novo, null, 2) + "\n");
  return novo;
}

// The account's saved limit (limites.json): blocks if some window is full and has not renewed yet. Returns when it renews
// (the latest of the full ones), or null. The pipeline and the event routine runner use the same rule.
export function limiteDaConta(registro, agoraMs) {
  const janelas = registro?.janelas && typeof registro.janelas === "object" ? Object.values(registro.janelas) : [];
  const cheias = [registro, ...janelas].filter((j) => Number.isFinite(j?.uso) && j.uso >= 1 && Number.isFinite(j?.renovaEm) && j.renovaEm > agoraMs);
  return cheias.length ? Math.max(...cheias.map((j) => j.renovaEm)) : null;
}
