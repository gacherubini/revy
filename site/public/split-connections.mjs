// Without browser import: the Node test loads this file directly.
// From /api/estado (owner only): connections with account list, and apps connected without accounts (MCP from "Connect new").
export function separarConexoes(todas) {
  const itens = todas.filter((f) => f.toolkit && Array.isArray(f.contas) && f.contas.length);
  const ligada = (f) => (f.estado === 'configurado' || f.estado === 'conectado') && f.remocao && f.remocao.tipo !== 'integracao';
  const soApps = todas.filter((f) => !itens.includes(f) && !(Array.isArray(f.contas) && f.contas.length) && (f.conta === true || ligada(f)));
  return { itens, soApps };
}
