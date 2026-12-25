// What the app says about its own tool: { nome, descricao, destrutiva }, or null. The hook only receives name and parameters, so the hint
// comes from the files the adapters already leave on disk: the Composio definitions and, in direct login, the server list
// (gravarDicas). `nome` is the tool's with the right case: OpenClaw delivers everything lowercased and cut (nomes-openclaw.mjs).
import { mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { nomeDaToolNoOpenclaw, nomesDeServidorNoOpenclaw } from "../agente/nomes-openclaw.mjs";
import { gravarAtomico, lerJson } from "../comum/util.mjs";

const noCache = (raiz, arquivo) => join(raiz, "estado", "cache", arquivo);
const arquivoDe = (raiz, nome) => noCache(raiz, `dicas-${String(nome).replace(/[^A-Za-z0-9_-]/g, "_")}.json`);

export function gravarDicas(raiz, nome, tools) {
  const dicas = Object.fromEntries(tools.map((t) => [t.name, { descricao: String(t.description ?? "").slice(0, 600), destrutiva: t.annotations?.destructiveHint === true }]));
  try { mkdirSync(join(raiz, "estado", "cache"), { recursive: true }); gravarAtomico(arquivoDe(raiz, nome), JSON.stringify(dicas)); } catch { /* without a hint, the name and parameters apply */ }
}

const minusculas = (s) => String(s).toLowerCase();
// The server's files: the one with its own name and those OpenClaw would deliver under this name (uppercase, cut).
function listasDe(raiz, servidor) {
  let nomes = [];
  try { nomes = readdirSync(join(raiz, "estado", "cache")).flatMap((a) => /^dicas-(.+)\.json$/.exec(a)?.[1] ?? []); } catch { /* no cache */ }
  return nomes.filter((n) => minusculas(n) === minusculas(servidor) || minusculas(nomesDeServidorNoOpenclaw([n]).get(n)) === minusculas(servidor));
}

export const dicaDaTool = (raiz) => (toolName) => {
  const inteiro = String(toolName ?? "").slice(0, 200), [, servidor, tool] = /^(.+?)__(?:acao_)?(.+)$/i.exec(inteiro) ?? [];
  if (!servidor) return null;
  try {
    if (/^composio(_|$)/i.test(servidor)) {
      const d = lerJson(noCache(raiz, "composio-definicoes.json"))?.definicoes?.[tool.toUpperCase()];
      return d ? { nome: tool.toUpperCase(), descricao: String(d.description ?? "").slice(0, 600), destrutiva: false } : null;
    }
    const daqui = (n) => [n, `acao_${n}`].some((x) => minusculas(`${servidor}__${x}`) === minusculas(inteiro) || minusculas(nomeDaToolNoOpenclaw(servidor, x)) === minusculas(inteiro));
    for (const lista of listasDe(raiz, servidor)) {
      const [nome, d] = Object.entries(lerJson(noCache(raiz, `dicas-${lista}.json`)) ?? {}).find(([n]) => daqui(n)) ?? [];
      if (nome) return { ...d, nome };
    }
    return null;
  } catch { return null; }
};
