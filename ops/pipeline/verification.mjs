// What is left to check on a card before the PR: the review (Review and Security, together) and, once passed, QA. Reads only the card
// events and what changed in the code since each check; criarEsteira (pipeline.mjs) is who runs the stages.
import { createHash } from "node:crypto";
import { CONFERENCIAS, DA_REVISAO, commitDoFecho, ehFecho, juntouComAMain, precisa, virouCuidadosa } from "./stages.mjs";
import { TESTE, nivelDo, sensiveis } from "./level.mjs";
import { onlyCorrections } from "./small-fix.mjs";

// The spec a check read, to know whether it changed later (Dev updates it when the owner changes the request).
export const marcaDoSpec = (spec) => createHash("sha1").update(String(spec ?? "").replace(/\r\n/g, "\n").trim()).digest("hex").slice(0, 12);

// Looks only: style, image and font (not SVG, it carries script).
const SO_APARENCIA = /\.(?:css|png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf|eot)$/i;
const DOCUMENTO = /^(?:.*\/)?(?:README|CHANGELOG)[^/]*\.(?:md|txt)$|^docs\/.*\.(?:md|txt)$/i;
const nomeDe = (caminho) => caminho.split("/").pop();
// Does a check that already passed on another commit need repeating because of these files? It only skips when surely nothing it
// looked at changed; when in doubt (no list, spec changed), it repeats. `correction`: since that pass there were only corrections, so Security
// comes back only for a sensitive file (`sensitive`: the project's own prefixes); the review reads the rest of what changed (rodarLado).
export function alcanca(etapa, arquivos, { spec = "", correction = false, sensitive = [] } = {}) {
  if (!Array.isArray(arquivos)) return true;
  if (etapa === "seguranca") return correction ? sensiveis(arquivos, sensitive).length > 0 : arquivos.some((a) => !SO_APARENCIA.test(a));
  if (etapa === "qa") return arquivos.some((a) => !(TESTE.test(nomeDe(a)) || DOCUMENTO.test(a)) || String(spec).includes(nomeDe(a)));
  return true;
}

// The last closing of a check: { passou, commit, spec, etapa, achados, itens, depois, virou }, or null if it never closed.
// `virou`: the card became careful after it started, so it was checked with the care of a lower level.
export function ultimoFecho(lidos, etapa) {
  const i = lidos.findLastIndex((e) => ehFecho(e, etapa));
  if (i < 0) return null;
  const { tipo, dados } = lidos[i];
  const comeco = lidos.findLastIndex((e, k) => k < i && e.tipo === "etapa" && e.dados?.etapa === etapa && e.dados?.nova);
  return { tipo, passou: tipo === etapa, commit: commitDoFecho(lidos, i), spec: dados?.spec ?? null, etapa, achados: dados?.achados ?? [], itens: dados?.itens ?? [], depois: lidos.slice(i + 1), virou: lidos.slice((comeco < 0 ? i : comeco) + 1).some(virouCuidadosa) };
}

// What is missing for the PR of commit `cabeca`: { revisao, reprovados, qa }.
// `revisao`: the sides that still need to run (["review"], ["seguranca"] or both). `reprovados`: those that already failed this commit and
// whose return has not gone to Dev yet (the other side was still running, or the dashboard crashed midway). `qa`: QA needs to run, after review.
// Repeats whoever failed, whoever the new code reaches, and everything when the card became careful or joined with main later; on a careful one, Review and QA are of
// the commit that goes to the PR, and Security too unless only corrections outside sensitive files came after it. With any check on, at least one
// saw that commit.
// `arquivosEntre(commit)`: the files that changed from there to `cabeca`, or null if it could not be known.
export async function oQueFalta({ card, lidos, ligadas, cabeca = null, spec = "", arquivosEntre = async () => null, sensitive = [] }) {
  const pedidas = CONFERENCIAS.filter((e) => precisa(card, e, ligadas));
  const falta = [], reprovados = [];
  let vista = false;
  for (const etapa of pedidas) {
    const f = ultimoFecho(lidos, etapa);
    if (!f) { falta.push(etapa); continue; }
    const noCommit = Boolean(cabeca) && f.commit === cabeca;
    if (f.tipo === "reprovou" && noCommit && !f.depois.some((e) => e.tipo === "volta")) { reprovados.push(f); continue; }
    if (!f.passou || !cabeca || !f.commit || f.virou || f.depois.some(juntouComAMain) || (f.spec && etapa !== "seguranca" && f.spec !== marcaDoSpec(spec))) { falta.push(etapa); continue; }
    if (noCommit) { vista = true; continue; }
    // A closing from before the spec was marked: on another commit, there is no way to know whether it is the same.
    const correction = onlyCorrections(f.depois);
    // Without the review, only Security itself can say its open findings were solved.
    const reread = etapa === "seguranca" && correction && !pedidas.includes("review") && achadosDaSeguranca(lidos).length > 0;
    if (reread || (nivelDo(card) === "cuidadosa" && !(etapa === "seguranca" && correction)) || (etapa === "qa" && !f.spec) || alcanca(etapa, await arquivosEntre(f.commit), { spec, correction, sensitive })) falta.push(etapa);
  }
  if (!falta.length && !reprovados.length && !vista && pedidas.length) falta.push(pedidas[0]);
  return { revisao: DA_REVISAO.filter((e) => falta.includes(e)), reprovados, qa: falta.includes("qa") };
}

// What the review said of Security's findings when it reread for it (`daSeguranca` of its closing); null if Security closed after that, or never.
export function relidosDaSeguranca(lidos) {
  return lidos.findLast((e) => ehFecho(e, "seguranca") || Array.isArray(e.dados?.daSeguranca))?.dados?.daSeguranca ?? null;
}
// Security's findings as they stand now. They do not depend on the commit: one only leaves when a later check takes it out.
export const achadosDaSeguranca = (lidos) => relidosDaSeguranca(lidos) ?? ultimoFecho(lidos, "seguranca")?.achados ?? [];

// The non-blocking findings the review left on commit `cabeca`, from those who passed and those who failed: [{ etapa, itens }].
export const levesDoCommit = (o) => achadosDoCommit(o).map((l) => ({ ...l, itens: l.itens.filter((a) => a.bloqueante === false) })).filter((l) => l.itens.length);
// The blocking ones, in one list.
export const relevantesDoCommit = (o) => achadosDoCommit(o).flatMap((l) => l.itens.filter((a) => a.bloqueante !== false));
function achadosDoCommit({ card, lidos, ligadas, cabeca }) {
  if (!cabeca) return [];
  return DA_REVISAO.filter((e) => precisa(card, e, ligadas)).map((etapa) => {
    const f = etapa === "review" && ultimoFecho(lidos, etapa);
    return { etapa, itens: etapa === "seguranca" ? achadosDaSeguranca(lidos) : f?.commit === cabeca ? f.achados : [] };
  });
}
// The commit of the open PR: the one saved in the `pr` event; on a card from before that, that of the last green check.
export function commitDaPR(lidos) {
  return lidos.findLast((e) => e.tipo === "pr")?.dados?.commit ?? lidos.findLast((e) => e.tipo === "checagem" && e.dados?.ok === true)?.dados.cabeca ?? null;
}
export const faltaAlgo = (f) => f.revisao.length > 0 || f.reprovados.length > 0 || f.qa;
