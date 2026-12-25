import { createHash } from "node:crypto";
import { assinaturaDaFalha } from "./checagem.mjs";

// Decides, after each loop (Dev+check, QA or review), whether the card goes on, passes or locks. Brake order: same failure, no progress, loops.
// origin "checagem": ok passes (contarProgresso only counts with ok; red always counts); without diff adds to semProgresso (if contarProgresso), with diff resets.
// origin "qa"/"review"/"ci"/"comentario": always a returned loop; adds a loop and failures, does not touch semProgresso.
// `assinatura`: one, or the list of those who failed together (Review and Security). It is one loop, and each failure counts its own.
export function avaliarVolta(card, { ok, mudou, assinatura, origem = "checagem", contarProgresso = true }, freios) {
  const volta = card.volta ?? 0;
  const semProgresso = card.semProgresso ?? 0;
  const falhas = { ...(card.falhas ?? {}) };
  const assinaturas = [...new Set([assinatura].flat())];
  const comEstas = () => ({ ...falhas, ...Object.fromEntries(assinaturas.map((a) => [a, (falhas[a] ?? 0) + 1])) });
  const etapa = { checagem: "checagem", qa: "QA", review: "review", ci: "CI", comentario: "comentários na PR", conflito: "conflito com a main" }[origem] ?? "review";
  let campos;
  if (origem === "checagem") {
    const sp = mudou ? 0 : ok && !contarProgresso ? semProgresso : semProgresso + 1;
    if (ok) {
      campos = { volta, semProgresso: sp, falhas };
      if (!mudou && sp >= freios.semProgresso) return { estado: "travou", motivo: `${freios.semProgresso} voltas sem mudar nada`, campos };
      return { estado: "passou", campos };
    }
    campos = { volta: volta + 1, semProgresso: sp, falhas: comEstas() };
  } else {
    campos = { volta: volta + 1, semProgresso, falhas: comEstas() };
  }
  let motivo = null;
  if (assinaturas.some((a) => campos.falhas[a] >= freios.mesmaFalha)) motivo = `a mesma falha ${freios.mesmaFalha} vezes`;
  else if (origem === "checagem" && campos.semProgresso >= freios.semProgresso) motivo = `${freios.semProgresso} voltas sem mudar nada`;
  else if (campos.volta >= freios.voltas) {
    motivo = origem === "comentario" ? `${freios.voltas} voltas com ${etapa}` : `${freios.voltas} voltas sem passar ${origem === "checagem" ? "na" : "no"} ${etapa}`;
  }
  return motivo ? { estado: "travou", motivo, campos } : { estado: "dev", campos };
}

// qa: "qa:" + numbers of the failed criteria, in order. review: sha1 (12 hex) of the files (without line, in order and without repeats) of the blocking findings.
// seguranca: "seguranca:" + the same computation, so a finding of its never adds with Review's on the same file.
export function assinaturaDaEtapa(origem, itens = []) {
  if (origem === "qa") return `qa:${itens.map((i) => Number(i.numero)).sort((a, b) => a - b).join(",")}`;
  if (origem === "seguranca") return `seguranca:${assinaturaDaEtapa("review", itens)}`;
  if (origem === "review") {
    const arquivos = [...new Set(itens.map((i) => String(i.local ?? "").replace(/:\d+(-\d+)?$/, "")))].sort();
    return createHash("sha1").update(arquivos.join("\n")).digest("hex").slice(0, 12);
  }
  // ci: assinaturaDaFalha of the logs. comentario: "comentario:" + ids in order.
  if (origem === "ci") return assinaturaDaFalha(itens.join("\n"));
  if (origem === "comentario") return `comentario:${itens.join(",")}`;
  if (origem === "conflito") return "conflito";
  throw new Error(`origem sem assinatura: ${origem}`);
}
