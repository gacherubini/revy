// Local Composio catalog (ignored by git, like composio-contas.json): what discovery found per app.
// It has its own file, only with node:fs, node:path and paths.mjs, so integrations.mjs can read it without a cycle.
import { readFileSync } from 'node:fs';
import { gravarAtomico } from '../common/util.mjs';
import { arquivoConexao } from '../common/paths.mjs';

const arquivo = raiz => arquivoConexao(raiz, 'composio-tools');

export function lerCatalogo(raiz) {
  try { const c = JSON.parse(readFileSync(arquivo(raiz), 'utf8')); return c && typeof c === 'object' && !Array.isArray(c) ? c : {}; } catch { return {}; }
}

export function salvarCatalogo(raiz, catalogo) {
  gravarAtomico(arquivo(raiz), JSON.stringify(catalogo, null, 2) + '\n');
  return catalogo;
}
