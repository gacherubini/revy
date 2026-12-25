#!/usr/bin/env node
// How well the card time forecast does on this database: each finished card is forecast only from the others (deixarUmDeFora, time.mjs)
// and compared with what it took. Read only: the transaction is `read only` and the database refuses any write. Shows no title, repo or request.
//
// Usage (at the engine root):  BRAIN_WORKSPACE=<workspace> node ops/pipeline/measure-time.mjs
import { pathToFileURL } from "node:url";
import { lerAgentes } from "../agent/agents.mjs";
import { abrir, urlDoBanco } from "../common/database.mjs";
import { raizDoWorkspace } from "../common/roots.mjs";
import { cardsTerminados, eventosDosCards } from "./cards.mjs";
import { MINIMO_DE_PARECIDOS, TIPOS_DO_HISTORICO, deixarUmDeFora, perfilDoCard } from "./time.mjs";

export const soLeitura = (banco, fazer) => banco.transacao(async (q) => {
  await q("set transaction read only");
  return fazer({ consultar: q });
});

export async function medir(banco, { ligadasDe = () => undefined, dizer = console.log } = {}) {
  const lista = await soLeitura(banco, async (q) => {
    const cards = await cardsTerminados(q), lidos = await eventosDosCards(q, cards.map((c) => c.numero), TIPOS_DO_HISTORICO);
    return cards.map((card) => ({ card, eventos: lidos.get(card.numero) }));
  });
  const perfis = lista.map((x) => perfilDoCard(x.card, x.eventos)).filter(Boolean);
  const porNivel = Object.entries(Object.groupBy(perfis, (p) => p.nivel)).map(([nivel, l]) => `${nivel} ${l.length}`).join(", ");
  dizer(`${lista.length} cards terminados, ${perfis.length} com tempo gravado (${porNivel || "nenhum"}). A faixa pede ${MINIMO_DE_PARECIDOS} do mesmo nível, fora o próprio.`);
  const m = deixarUmDeFora(lista, { ligadas: ligadasDe(lista.at(-1)?.card) });
  for (const l of m.linhas) dizer(`card ${l.numero} ${l.etapa}: previsto ${l.min} a ${l.max} min, levou ${l.real} ${l.dentro ? "ok" : l.real > l.max ? "ACIMA" : "ABAIXO"}`);
  dizer(m.pontos ? `${Math.round(m.acerto * 100)}% dentro da faixa em ${m.pontos} pontos (a promessa é 80%); a faixa típica vai até ${m.largura.toFixed(1)} vezes o mínimo. Sem faixa: ${m.semFaixa}.`
    : `Nenhuma faixa: pouco histórico em ${m.semFaixa} pontos. A tela mostra curta, media ou longa.`);
  return m;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let banco;
  try {
    const raiz = raizDoWorkspace(), agentes = lerAgentes(raiz);
    banco = abrir(urlDoBanco({ raiz }));
    await medir(banco, { ligadasDe: (card) => agentes[card?.agente]?.esteira?.etapas });
  } catch (e) { console.error(e.message); process.exitCode = 1; } finally { await banco?.fechar(); }
}
