// The names OpenClaw gives MCP tools (agent-bundle-mcp-names, checked on 2026.9.6): the model sees
// "<safe server>__<safe tool>", and each entry's tools.allow/deny matches against that name, in lowercase.
//   server: replaces what is not [A-Za-z0-9_-] with "-", adds "mcp-" if it does not start with a letter, cuts at 30 and breaks ties
//             in declaration order (mcp.servers) with -2, -3...
//   tool:     the same replacement ("tool-" if it does not start with a letter), cut so the whole name fits in 64.
// "composio_<p>--desenvolvedor" goes past 30 and becomes "composio_<p>--desenvolvedo": allow, deny and the guide must use this one.
const SEGURO = /[^A-Za-z0-9_-]/g;
const MAX_SERVIDOR = 30, MAX_TOTAL = 64;

const fragmento = (bruto, reserva) => {
  const t = String(bruto ?? "").trim().replace(SEGURO, "-") || reserva;
  return /^[A-Za-z]/.test(t) ? t : `${reserva}-${t}`;
};

export function nomesDeServidorNoOpenclaw(nomes) {
  const usados = new Set(), saida = new Map();
  for (const nome of nomes) {
    const base = fragmento(nome, "mcp").slice(0, MAX_SERVIDOR);
    let candidato = base;
    for (let n = 2; usados.has(candidato.toLowerCase()); n++) candidato = `${base.slice(0, Math.max(1, MAX_SERVIDOR - `-${n}`.length))}-${n}`;
    usados.add(candidato.toLowerCase());
    saida.set(nome, candidato);
  }
  return saida;
}

// Tool name as the model sees it, given the server's safe name. Without the tiebreak of two tools that become equal after
// the cut (OpenClaw adds -2 to the second): then this name is the first one's, in OpenClaw's order.
export const nomeDaToolNoOpenclaw = (servidorSeguro, tool) =>
  `${servidorSeguro}__${fragmento(tool, "tool").slice(0, Math.max(1, MAX_TOTAL - String(servidorSeguro).length - 2))}`;

// An allow/deny item written with the server's declared name ("<name>__*", "<name>__tool", "<name>__acao_*") is changed
// to the OpenClaw name. The longest server name that is a prefix wins; an item without a known server stays as is. A wildcard
// only swaps the server; an explicit tool also goes through the tool cut.
export function itemNoOpenclaw(item, seguros) {
  const t = String(item), baixo = t.toLowerCase();
  let nome = null;
  for (const n of seguros.keys()) if (baixo.startsWith(`${n.toLowerCase()}__`) && (!nome || n.length > nome.length)) nome = n;
  if (nome === null) return t;
  const seguro = seguros.get(nome), resto = t.slice(nome.length + 2);
  return resto.includes("*") ? `${seguro}__${resto}` : nomeDaToolNoOpenclaw(seguro, resto);
}
