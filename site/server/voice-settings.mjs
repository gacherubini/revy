// The `voz` key of config/cliente.json: the voice name, conversation mode and per-call settings (piece 9, Task 7b).
// Reads the raw file (lerCliente only knows the machine fields) and never throws: without the key, `null` and all counts as today.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { erro } from '../../ops/common/util.mjs';
import { normalizarVoz } from './voice.mjs';

export const ARQUIVO_CLIENTE = 'config/cliente.json';
const caminho = (raiz) => join(raiz, 'config', 'cliente.json');

function lerCru(raiz) {
  try { const d = JSON.parse(readFileSync(caminho(raiz), 'utf8')); return d && typeof d === 'object' && !Array.isArray(d) ? d : null; }
  catch { return null; }
}

export function lerVozDoCliente(raiz) {
  const d = lerCru(raiz);
  return d && Object.hasOwn(d, 'voz') && d.voz !== false ? normalizarVoz(d.voz) : null;
}

// Writes only the `voz` key, keeping the rest of the file. An existing file that is not a JSON object is not overwritten.
export function gravarVozNoCliente(raiz, cfg) {
  let atual = {};
  try { atual = JSON.parse(readFileSync(caminho(raiz), 'utf8')); }
  catch (e) { if (e.code !== 'ENOENT') throw erro(500, 'O config/cliente.json não está legível. Corrija o arquivo antes de salvar.'); }
  if (!atual || typeof atual !== 'object' || Array.isArray(atual)) throw erro(500, 'O config/cliente.json não está legível. Corrija o arquivo antes de salvar.');
  mkdirSync(join(raiz, 'config'), { recursive: true });
  writeFileSync(caminho(raiz), JSON.stringify({ ...atual, voz: cfg }, null, 2) + '\n');
  return ARQUIVO_CLIENTE;
}
