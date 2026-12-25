// The gateway model sometimes calls the brain tools with the argument name in English or swapped
// (VPS log, 03/12/2026: `ler` with `path`, `buscar` with `consulta`). Instead of failing, the known name
// becomes the right one: only when the right one is required and missing, the alias came, and the tool does not declare the alias.
const APELIDOS = {
  caminho: ["path", "file_path", "filepath", "file", "arquivo"],
  texto: ["consulta", "query", "q", "text", "busca", "termo"],
};

export function ajustarArgumentos(args, schema) {
  const props = schema?.properties ?? {};
  const saida = { ...(args ?? {}) };
  for (const certo of schema?.required ?? []) {
    if (saida[certo] !== undefined) continue;
    const apelido = (APELIDOS[certo] ?? []).find((a) => saida[a] !== undefined && !(a in props));
    if (!apelido) continue;
    saida[certo] = saida[apelido];
    delete saida[apelido];
  }
  return saida;
}
