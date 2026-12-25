// Measures of a conversation, from the steps the brain-tetos plugin writes (ops/agente/passos.mjs).
// (The envelope failure right after the inner tool failure is an echo and does not count.)
// The plugin sees `tool_call` (the envelope) and again the inner tool: the envelope only counts when it failed without reaching the inner one.
const PROCURAS = new Set(["tool_search", "tool_describe"]);

export function medir(eventos, inicioMs) {
  const passos = eventos.filter((e) => e?.tipo === "passo");
  const fins = passos.filter((e) => e.fase === "fim");
  // An inner tool failure comes followed by the envelope failure: it is a single error. The envelope fails alone when the name does not even exist.
  const eco = (e, i) => e.tool === "tool_call" && e.ok === false && fins[i - 1]?.ok === false && fins[i - 1]?.tool !== "tool_call" && !PROCURAS.has(fins[i - 1]?.tool);
  const proprios = fins.filter((e, i) => !eco(e, i));
  const contam = proprios.filter((e) => e.tool !== "tool_call" || e.ok === false);
  const tentadas = [...new Set(passos.map((e) => e.tool).filter((t) => t && t !== "tool_call"))];
  const primeiro = passos[0]?.t;
  return {
    chamadas: contam.length,
    procuras: fins.filter((e) => PROCURAS.has(e.tool)).length,
    erros: proprios.filter((e) => e.ok === false).length,
    desconhecidas: fins.filter((e) => /Unknown tool id/i.test(String(e.saida ?? ""))).length,
    primeiroPassoMs: Number.isFinite(primeiro) ? primeiro - inicioMs : null,
    tentadas,
  };
}
