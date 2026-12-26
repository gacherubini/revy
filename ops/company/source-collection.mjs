// Fact collection from the connected sources (email; drive once it has a reader). Each item goes through a model without tools
// (extractor.mjs) and each fact goes straight in or to the owner's queue, by the source level
// (config/fontes-nivel.json) and the fact type. Source text is data, never instruction.
// State in <git-dir>/brain-coleta-fontes.json: { [id]: { desde, paginaToken, vistos, tentativas } }.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { pastaDeEstado } from "../approval/crons.mjs";
import { gravarAtomico, lerJson } from "../common/util.mjs";
import { FONTES, lerChaves } from "../connections/collection-sources.mjs";
import { MAX_PENDENTES, nivelDaFonte, pendentes, precisaSim, propor } from "./brain.mjs";
import { extrair, MAX_TEXTO_ITEM, umaLinha } from "./extractor.mjs";
import { DO_CLIENTE, TIPOS, UNICOS, lerFato } from "./facts.mjs";
import { acharSegredos } from "./git-sync.mjs";
import { fatosDoArquivo, gravarFato } from "./memory.mjs";
import { criarProjeto, lerProjeto, listarProjetos } from "./projects.mjs";

export const PROJETO_DONOS = "assuntos-dos-donos";
export const MAX_ITENS = 50;
const JANELA_DIAS = 30;
const SOBREPOSICAO_DIAS = 2;
const NOME_DA_FONTE = { email: "Gmail", drive: "Drive" };
const FILA_CHEIA = /^pendentes demais esperando o dono/;
// Refusal of a single candidate (the `propor` validation): counts in `recusados` and the item goes on. A database or network error does not match.
const RECUSA_DO_CANDIDATO = /^(parece conter segredo|fora do alcance|texto (vazio|longo demais)|a proposta:|a fonte:|fonte sem colchetes|link:|substitui|tipo inválido|ate no formato)/;
const TENTATIVAS_EXTRATOR = 3; // the first plus 2 retries
const MAX_LEITURAS = 100; // per source and per run: a token cycle does not stall collection
const CONTROLE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

const maisDias = (dia, n) => new Date(Date.parse(`${dia}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const arquivoDeEstado = (raiz) => join(pastaDeEstado(raiz), "brain-coleta-fontes.json");
const vivo = (f) => !f.substituido && !f.resolvido;
const objetoPuro = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});

// Text that goes inside the fact line's brackets: no double quotes, brackets or the " · " separator.
const limparTag = (t, max) => umaLinha(String(t ?? "")).replaceAll('"', "'").replace(/[[\]]/g, "").replaceAll(" · ", " ").replace(/\s+/g, " ").slice(0, max).trim();

// Who sent it, as Gmail delivers ("Name" <email>): "Name (email)", just the email when there is no name.
export function remetente(de) {
  const m = /^\s*(.*?)\s*<([^<>\s]+)>\s*$/.exec(String(de ?? ""));
  const nome = limparTag((m ? m[1] : "").replace(/^'+|'+$/g, "").replace(/^"+|"+$/g, ""), 80);
  const email = limparTag(m ? m[2] : de, 120);
  return nome && email ? `${nome} (${email})` : nome || email;
}

function rotulo(id, titulo, de) {
  const limpo = limparTag(titulo, 120);
  const quem = remetente(de);
  return `${NOME_DA_FONTE[id] ?? FONTES[id]?.nome ?? id} "${limpo || "sem assunto"}"${quem ? ` de ${quem}` : ""}`;
}

const linkValido = (url) => (typeof url === "string" && url.length <= 500 && !/[\p{Cc}\p{Cf}]/u.test(url) && /^https:\/\/[^\s[\]]+$/.test(url) ? url : undefined);

function projetosParaOModelo(raiz) {
  return listarProjetos(raiz).filter((p) => p.slug !== PROJETO_DONOS).map((p) => ({
    slug: p.slug,
    nome: p.nome,
    cliente: p.cliente ?? null,
    fatos: fatosDoArquivo(raiz, `Projects/${p.slug}/MEMORY.md`).filter((f) => vivo(f) && TIPOS.includes(f.tipo)).map((f) => ({ indice: f.indice, tipo: f.tipo, texto: f.texto, ate: f.ate })),
  }));
}

function garantirDonos(raiz, hoje, mexidos) {
  if (lerProjeto(raiz, PROJETO_DONOS)) return;
  // Archived: creating again would generate assuntos-dos-donos-2, -3... on every run. Blocks and becomes an alert.
  if (existsSync(join(raiz, "Archives", "projetos", PROJETO_DONOS))) throw new Error(`o projeto ${PROJETO_DONOS} está arquivado: desarquive para a coleta voltar a propor fatos dos donos`);
  const r = criarProjeto(raiz, {
    nome: "Assuntos dos donos", descricao: "Fatos da coleta que não são de nenhum projeto. Só os donos veem.", icone: "", cor: "#6b7280",
    colaboradores: [],
  }, new Date(`${hoje}T12:00:00Z`));
  if (r.slug !== PROJETO_DONOS) throw new Error(`o projeto dos donos nasceu com outro identificador: ${r.slug}`);
  r.mexidos.forEach((m) => mexidos.add(m));
}

function destinoDe(raiz, c) {
  if (c.projeto === null) return `Projects/${PROJETO_DONOS}/MEMORY.md`;
  const cliente = DO_CLIENTE.includes(c.tipo) ? lerProjeto(raiz, c.projeto)?.cliente : null;
  return cliente ? `Spaces/${cliente}/MEMORY.md` : `Projects/${c.projeto}/MEMORY.md`;
}

// Returns "gravado", "proposto", "recusado" or "pulado". A full queue throws and the caller stops the run.
async function aplicar({ raiz, hoje, agora, resultado }, c, item, id, nivel) {
  const caminho = destinoDe(raiz, c);
  const vivos = fatosDoArquivo(raiz, caminho).filter(vivo);
  if (vivos.some((f) => f.texto === c.texto)) return "pulado";
  if ((await pendentes(raiz)).some((p) => p.caminho === caminho && lerFato(p.linha)?.texto === c.texto)) return "pulado";

  let contradito = null;
  if (c.contradiz != null && c.projeto !== null) {
    const f = fatosDoArquivo(raiz, `Projects/${c.projeto}/MEMORY.md`).find((x) => x.indice === c.contradiz);
    if (f && vivo(f) && f.tipo === c.tipo) contradito = f;
  }
  if (!contradito && UNICOS.includes(c.tipo)) contradito = vivos.find((f) => f.tipo === c.tipo && f.texto !== c.texto) ?? null;

  // Only email has a sender; Drive comes out with the title.
  const fonte = rotulo(id, item.titulo, id === "email" ? item.de : null);
  const link = linkValido(item.url);
  const conferido = nivel !== "interna";
  const dosDonos = c.projeto === null;
  const fila = dosDonos || contradito || precisaSim(c.tipo, nivel);
  const base = { tipo: c.tipo, ate: c.ate ?? undefined, texto: c.texto, fonte, ...(link ? { link } : {}), conferido };

  if (fila) {
    if (dosDonos) garantirDonos(raiz, hoje, resultado.mexidosSet);
    try {
      await propor(raiz, { pessoa: "coleta", caminho, ...base, ...(contradito ? { substitui: contradito.cru } : {}), alcanceTotal: true, agora });
    } catch (e) {
      if (RECUSA_DO_CANDIDATO.test(e?.message ?? "")) return "recusado";
      throw e;
    }
    resultado.propostos++;
    if (dosDonos) resultado.dosDonos++;
    return "proposto";
  }
  if ([c.texto, fonte, link ?? ""].some((t) => CONTROLE.test(t) || acharSegredos(t).length)) return "recusado";
  gravarFato(raiz, caminho, { ...base, ate: c.ate ?? null, link: link ?? null, autor: "coleta" }, { hoje });
  resultado.gravados++;
  resultado.mexidosSet.add(caminho);
  return "gravado";
}

export async function coletarFontes({ raiz, hoje, adaptadores, chamarModelo, agora = Date.now() }) {
  const resultado = { gravados: 0, propostos: 0, dosDonos: 0, recusados: 0, restam: false, filaCheia: false, mexidosSet: new Set() };
  const chaves = lerChaves(raiz);
  const estado = lerJson(arquivoDeEstado(raiz), {}) ?? {};
  const salvar = () => gravarAtomico(arquivoDeEstado(raiz), JSON.stringify(estado, null, 2) + "\n");
  let feitos = 0;
  let parou = false;

  for (const id of Object.keys(FONTES)) {
    const adaptador = adaptadores?.[id];
    if (!chaves[id]?.ligada || !adaptador || parou) continue;
    if (feitos >= MAX_ITENS) { resultado.restam = true; break; }
    // Queue without a slot: neither reads the source nor calls the model; the day is not marked and the next slow run tries again.
    if ((await pendentes(raiz)).filter((x) => x.pessoa === "coleta").length >= MAX_PENDENTES) { resultado.filaCheia = true; break; }
    const nivel = nivelDaFonte(raiz, id);
    const st = estado[id] = { desde: maisDias(chaves[id].ligadaEm ?? hoje, -JANELA_DIAS), paginaToken: null, vistos: [], tentativas: {}, ...estado[id] };
    st.tentativas = objetoPuro(st.tentativas);
    st.vistos = Array.isArray(st.vistos) ? st.vistos.filter((v) => typeof v === "string") : [];
    // Never reads beyond 30 days back (a source reconnected months later, old ligadaEm): the old page token vanishes.
    let passouDoLimite = false;
    if (st.desde < maisDias(hoje, -JANELA_DIAS)) { st.desde = maisDias(hoje, -JANELA_DIAS); st.paginaToken = null; passouDoLimite = true; }
    const doZero = st.paginaToken == null;
    const vistosAgora = new Set();
    let recomecou = false;
    let leituras = 0;

    for (;;) {
      if (leituras >= MAX_LEITURAS) { resultado.restam = true; salvar(); break; } // only this source stops; the position stays
      leituras++;
      let pagina;
      try {
        pagina = await adaptador.ler({ desde: st.desde, paginaToken: st.paginaToken ?? null, max: MAX_ITENS });
      } catch (e) {
        if (st.paginaToken == null || recomecou) throw e;
        // Refused token: restarts from the top once per run; the second failure propagates.
        recomecou = true;
        st.paginaToken = null;
        salvar();
        continue;
      }
      const { itens, proximo, incompleta } = pagina;
      for (const item of itens ?? []) {
        if (!item?.id) continue;
        vistosAgora.add(item.id);
        if (st.vistos.includes(item.id)) continue;
        if (feitos >= MAX_ITENS) { resultado.restam = true; parou = true; break; }
        const corpo = { ...item, texto: String(item.texto ?? "").slice(0, MAX_TEXTO_ITEM) };
        const candidatos = await extrair({ item: corpo, projetos: projetosParaOModelo(raiz), chamarModelo });
        feitos++;
        if (candidatos === null) {
          // Unreadable answer: does not enter vistos until attempts run out, so as not to lose the email's facts.
          const n = (st.tentativas[item.id] ?? 0) + 1;
          if (n < TENTATIVAS_EXTRATOR) { st.tentativas[item.id] = n; salvar(); continue; }
          delete st.tentativas[item.id];
          resultado.recusados++;
          st.vistos.push(item.id);
          salvar();
          continue;
        }
        delete st.tentativas[item.id];
        try {
          for (const c of candidatos) {
            if ((await aplicar({ raiz, hoje, agora, resultado }, c, corpo, id, nivel)) === "recusado") resultado.recusados++;
          }
        } catch (e) {
          if (FILA_CHEIA.test(e?.message ?? "")) { parou = true; resultado.filaCheia = true; salvar(); break; }
          salvar();
          throw e;
        }
        st.vistos.push(item.id);
        salvar();
      }
      if (parou) break;
      st.paginaToken = proximo || null;
      if (incompleta) { salvar(); break; } // preview-only answer: keeps the position, does not advance "desde" or prune vistos
      if (!proximo) {
        if (doZero) {
          // The 30-day limit moved: an email attempt the source no longer returns does not come back, leaves the map.
          if (passouDoLimite) for (const v of Object.keys(st.tentativas)) if (!vistosAgora.has(v)) delete st.tentativas[v];
          // Full pass from the start: forgets the ids that left the window and advances "desde".
          // With an open attempt "desde" stays, otherwise the unreadable email leaves the reading without being counted.
          if (!Object.keys(st.tentativas).length) {
            st.vistos = st.vistos.filter((v) => vistosAgora.has(v));
            const novo = maisDias(hoje, -SOBREPOSICAO_DIAS);
            if (novo > st.desde) st.desde = novo;
          }
        }
        salvar();
        break;
      }
      salvar();
      if (feitos >= MAX_ITENS) { resultado.restam = true; parou = true; break; }
    }
  }
  salvar();
  const { mexidosSet, ...saida } = resultado;
  return { ...saida, mexidos: [...mexidosSet] };
}
