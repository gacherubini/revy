// The prospecting tools the owner's Revy has in the brain MCP (ops/company/brain-mcp.mjs).
import { ehDono } from "../company/brain.mjs";
import { pausarAgente } from "./pause.mjs";
import { chamarServico, pastaDoServico } from "./service-common.mjs";

export function ferramentasDaProspeccao({ raiz: RAIZ, pessoa: PESSOA, abrirBanco, texto }) {
  const soDono = () => { if (!ehDono(RAIZ, PESSOA)) throw new Error("só o dono pode usar a prospecção"); };
  return [
    // The two below are for Revy's scheduled routine: local effect (one database row), without "yes". Only with the prospeccao module on.
    ...[["prospeccao_pausar", true, "Pausa a prospecção de um agente: nenhuma abertura nem lembrete sai; as respostas a quem já conversa continuam. Só o dono.", "pausada"],
      ["prospeccao_retomar", false, "Tira a pausa da prospecção de um agente. Só o dono.", "retomada"]].map(([name, pausado, description, feito]) => ({
      name,
      description,
      inputSchema: { type: "object", properties: { agente: texto("id do agente de prospecção, por exemplo vendas") }, required: ["agente"] },
      rodar: async (a) => {
        soDono();
        const r = await pausarAgente({ banco: await abrirBanco(), raiz: RAIZ, agente: a.agente, pausado });
        // Resume wakes the service to dispatch now; a stopped service ignores it.
        if (!pausado) { try { await chamarServico(pastaDoServico(RAIZ), "/acordar", { agente: r.agente }, { prazoMs: 3000 }); } catch { /* without service */ } }
        return `Prospecção ${feito} no agente ${r.agente}.`;
      },
    })),
  ];
}
