#!/usr/bin/env node
// Each Mac builds the dmg and zip of its architecture and a latest-mac.yml with only them; the updater reads one file with
// both. Joins the `files` lists in the format electron-builder writes, without dependency (the publishing job has no npm).
//   node juntar-yml-mac.mjs <saida.yml> <um.yml> <outro.yml>
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export function juntarYml(textos) {
  const partes = textos.map((t) => {
    const m = /^(version: (\S+)\nfiles:\n)((?: {2}.*\n)+)([\s\S]*)$/.exec(t.replaceAll("\r\n", "\n"));
    if (!m) throw new Error("latest-mac.yml num formato que não conheço");
    return { cabeca: m[1], versao: m[2], arquivos: m[3], resto: m[4] };
  });
  if (new Set(partes.map((p) => p.versao)).size !== 1) throw new Error(`versões diferentes: ${partes.map((p) => p.versao).join(", ")}`);
  return partes[0].cabeca + partes.map((p) => p.arquivos).join("") + partes[0].resto;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [saida, ...entradas] = process.argv.slice(2);
  writeFileSync(saida, juntarYml(entradas.map((e) => readFileSync(e, "utf8"))));
}
