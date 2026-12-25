// The preview screenshot of each new lead, generated before they answer: the showcase (showcase.mjs) with the niche mold site,
// the store name, rating and photo, signed by the owner (their `nome` in config/pessoas.json) or, without it, by the agent persona.
// One lead at a time per installation, by the service's 60 s clock. The PNG stays in <prospecting folder>/prints/<lead id>.png
// (never the store name) and the lead keeps only `<id>.png`. The mold comes from `moldeDe`, which checks the path; the child browser
// (screenshot.mjs) runs locked down, without JavaScript and without network.
import { existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { lerCliente } from "../common/client.mjs";
import { avisar } from "./notices.mjs";
import { nomeSeguro } from "./arrival.mjs";
import { pastaDaProspeccao } from "./config.mjs";
import { guardarPrint } from "./stages.mjs";
import { lerLead, mudarLead } from "./leads.mjs";
import { lerListas, listarNichos } from "./niches.mjs";
import { nomeDoDono } from "../people/person.mjs";
import { gerarPrint as gerarPrintDeVerdade, moldeDe } from "./screenshot.mjs";
import { assinaturaSegura } from "./showcase.mjs";

const VITRINE = fileURLToPath(new URL("./showcase.mjs", import.meta.url));

/** Who signs the showcase: the installation owner's name; without it, the agent persona (if it is a short name); otherwise nobody. */
export function assinaturaDaVitrine(raiz, listas) {
  return assinaturaSegura(nomeDoDono(raiz)) ?? assinaturaSegura(listas?.persona);
}

/**
 * @param {{ banco: object, raiz: string, casa?: string, agora?: () => number, gerarPrint?: Function, pastaDePrints?: (agente: string) => string }} opcoes
 */
export function criarPrints({
  banco, raiz, casa = homedir(), agora = Date.now, gerarPrint = gerarPrintDeVerdade,
  pastaDePrints = (agente) => join(pastaDaProspeccao(lerCliente(raiz), casa, agente), "prints"),
}) {
  let gerando = false;

  // Leads that may need a screenshot: the agent's, WhatsApp, with opening queued or already approached, niche with preview "print".
  async function candidatos(agente, slugs) {
    const { rows } = await banco.consultar(
      `select l.id from prospeccao_leads l
       where l.agente = $1 and l.canal = 'whatsapp' and l.nicho = any($2) and l.grupo is distinct from 'site-fraco'
         and l.nota is not null and l.avaliacoes is not null and not l.assumida and l.etapa <> 'perdido'
         and (l.etapa in ('abordada', 'respondeu') or exists (
           select 1 from prospeccao_envios e where e.lead = l.id and e.tipo = 'abertura' and e.estado in ('na-fila', 'ensaio')))
         and not exists (select 1 from prospeccao_avisos a where a.lead = l.id and a.tipo = 'sem-print')
       order by l.id`, [agente, slugs]);
    return rows.map((r) => Number(r.id));
  }

  /** Generates the screenshot of one lead (if any needs it). Returns `gerou`, `falhou` (two failures, notice open), `molde`, `nada` or `ocupado`. */
  async function passo(agente) {
    if (gerando) return "ocupado";
    gerando = true;
    try {
      const nichos = (await listarNichos(banco, agente, { estados: ["ativo"] })).filter((n) => n.previa === "print" && n.molde);
      if (!nichos.length) return "nada";
      const pasta = pastaDePrints(agente);
      const moldeRuim = new Set();
      for (const id of await candidatos(agente, nichos.map((n) => n.slug))) {
        const lead = await lerLead(banco, id);
        if (!lead || moldeRuim.has(lead.nicho)) continue;
        if (typeof lead.print === "string" && existsSync(join(pasta, lead.print))) continue;
        let pastaMolde;
        try { pastaMolde = moldeDe(raiz, nichos.find((n) => n.slug === lead.nicho).molde); } catch { continue; }
        const listas = await lerListas(banco, agente);
        const nome = nomeSeguro(lead, listas);
        const saida = join(pasta, `${id}.png`);
        let r = { ok: false, motivo: "falha" };
        if (nome) {
          mkdirSync(pasta, { recursive: true });
          const dados = { nome, nota: lead.nota, avaliacoes: lead.avaliacoes, cidade: lead.cidade ?? "", foto: lead.foto || null, assinatura: assinaturaDaVitrine(raiz, listas) };
          r = await gerarPrint({ pastaMolde, dados, saida });
          if (!r.ok && r.motivo !== "molde") r = await gerarPrint({ pastaMolde, dados: r.motivo === "foto" ? { ...dados, foto: null } : dados, saida });
        }
        if (r.ok) {
          await mudarLead(banco, id, (l) => guardarPrint(l, `${id}.png`));
          return "gerou";
        }
        if (r.motivo === "molde") {
          // The niche mold did not pass the check: tells the owner once (no lead data) and goes on to the other niches.
          moldeRuim.add(lead.nicho);
          await avisar(banco, { agente, tipo: "molde-ruim", agora: new Date(agora()) });
          continue;
        }
        await avisar(banco, { agente, lead: id, tipo: "sem-print", agora: new Date(agora()) });
        return "falhou";
      }
      return moldeRuim.size ? "molde" : "nada";
    } finally { gerando = false; }
  }

  /** One step for each agent, in line: one screenshot at a time in the installation. */
  async function rodada(agentes) {
    for (const agente of agentes) if ((await passo(agente)) === "gerou") return;
  }

  // One generation per agent and mold at a time (requests together share the same promise); the failure holds for 30 s without starting Chromium again.
  const emAndamento = new Map(), falhas = new Map();
  const FALHA_MS = 30_000;

  /**
   * The mold's sample screenshot ("Loja Exemplo", 4.8, 120 reviews), kept per mold and redone if the mold changed. With `rascunho`
   * (the already checked folder of a mold the agent proposed, `nome` = its folder), the sample is of that draft.
   */
  function amostra({ agente, molde, cidade, rascunho = null }) {
    const chave = `${agente}\n${rascunho ? `rascunho:${molde}` : molde}`;
    const falhou = falhas.get(chave);
    if (falhou && falhou.ate > agora()) return falhou.erro === undefined ? Promise.resolve(null) : Promise.reject(falhou.erro);
    if (!emAndamento.has(chave)) {
      const feito = gerarAmostra({ agente, molde, cidade, rascunho }).then(
        (arq) => { if (!arq) falhas.set(chave, { ate: agora() + FALHA_MS }); return arq; },
        (erro) => { falhas.set(chave, { ate: agora() + FALHA_MS, erro }); throw erro; },
      ).finally(() => emAndamento.delete(chave));
      emAndamento.set(chave, feito);
    }
    return emAndamento.get(chave);
  }
  async function gerarAmostra({ agente, molde, cidade, rascunho }) {
    const pastaMolde = rascunho ?? moldeDe(raiz, molde);
    const saida = join(pastaDePrints(agente), "..", "amostras", `${rascunho ? `rascunho-${molde}` : molde}.png`);
    // Redone if the mold or the showcase design changed.
    const mudou = Math.max(statSync(VITRINE).mtimeMs, ...readdirSync(pastaMolde).filter((n) => /^(index\.html|styles\.css|molde\.json)$/.test(n)).map((n) => statSync(join(pastaMolde, n)).mtimeMs));
    if (existsSync(saida) && statSync(saida).mtimeMs >= mudou) return saida;
    mkdirSync(join(saida, ".."), { recursive: true });
    const assinatura = assinaturaDaVitrine(raiz, await lerListas(banco, agente));
    const r = await gerarPrint({ pastaMolde, dados: { nome: "Loja Exemplo", nota: 4.8, avaliacoes: 120, cidade: cidade ?? "", foto: null, assinatura }, saida });
    return r.ok ? saida : null;
  }

  return { passo, rodada, amostra };
}
