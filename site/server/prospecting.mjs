// Dashboard routes for the Prospecting agent (/api/prospeccao/<agent>/*): the leads Board, Search and Settings. They only build the
// responses: the rules are in ops/prospecting/. Each function returns the JSON body or throws error(status, message);
// server.mjs handles owner, CSRF and origin, and the 404 with the module off. The lead's phone does not leave here.
import { readFileSync } from "node:fs";
import { lerAgentes, slugDoNome, tipoDoAgente } from "../../ops/agent/agents.mjs";
import { erro } from "../../ops/common/util.mjs";
import { listarAvisos, marcarVisto, textoDoAviso } from "../../ops/prospecting/notices.mjs";
import { cidadesDoNicho } from "../../ops/prospecting/search.mjs";
import { nomeSeguro } from "../../ops/prospecting/arrival.mjs";
import { lerControle, mudarControle } from "../../ops/prospecting/control.mjs";
import { ENVIO_LIBERADO, ligarEnvio } from "../../ops/prospecting/send.mjs";
import { estadoFino } from "../../ops/prospecting/fine-state.mjs";
import { DIAS_MAX, trabalhoDoAgente } from "../../ops/prospecting/work.mjs";
import { COLUNAS, ROTULO_DA_ETAPA, assumir, colunaDoLead, devolver, encerrarEspera, marcarCliente, marcarEntregue, marcarPerdido, motivoEmPalavras } from "../../ops/prospecting/stages.mjs";
import { lerLead, listarLeads, mensagensDoLead, mudarLead, paraLeitura, resumoDoAgente } from "../../ops/prospecting/leads.mjs";
import { lerListas, lerNicho, listarNichos, salvarListas, salvarNicho, travarAgente, validarListas, validarNicho } from "../../ops/prospecting/niches.mjs";
import { avisoDaProposta, decidirPendencia, linkDaProposta, listarPendencias } from "../../ops/prospecting/pending.mjs";
import { normalizar } from "../../ops/prospecting/rules.mjs";
import { conferirToken } from "../../ops/prospecting/runs.mjs";
import { CHAVES_DE_TEXTO, lerTexto, listarTextos, novaVersao } from "../../ops/prospecting/texts.mjs";
import { chamarServico, pastaDoServico } from "../../ops/prospecting/service-common.mjs";
import { PERFIL_DO_TIPO, criarTools } from "../../ops/prospecting/tools.mjs";
import { moldesDisponiveis } from "../../ops/prospecting/screenshot.mjs";
import { criarPrints } from "../../ops/prospecting/screenshots.mjs";
import { commitarMolde, instalarMolde, apagarRascunhoDoMolde, pastaDoAgente, rascunhoDe } from "../../ops/prospecting/draft-templates.mjs";
import { sync } from "../../ops/company/git-sync.mjs";
import { criarConexaoProspeccao } from "./prospecting-connection.mjs";

// /api/prospeccao/<agent>/<action>; the action may have a slash ("lead/assumir").
const CAMINHO = /^\/api\/prospeccao\/([^/]+)\/(.+)$/;
const partes = (caminho) => { const [, agente, acao] = CAMINHO.exec(caminho) ?? []; return { agente, acao }; };

// The actions that write, in the server.mjs POST list. Every key of `escritas` (below) goes in here.
const ACOES_POST = Object.freeze(["lead/assumir", "lead/cliente", "lead/entregue", "lead/perdido", "lead/devolver", "devolver-em-lote", "buscar", "nicho", "listas", "texto", "conectar", "desconectar", "controle", "previa"]);
// The pending items and bell notices apply to all prospecting agents; they match before the per-agent routes.
const ROTA_PENDENCIAS = "/api/prospeccao/pendencias", ROTA_DECIDIR = "/api/prospeccao/pendencias/decidir";
const ROTA_AVISOS = "/api/prospeccao/avisos", ROTA_VISTO = "/api/prospeccao/avisos/visto";
export const ehRotaPostProspeccao = (caminho) => caminho === ROTA_DECIDIR || caminho === ROTA_VISTO || ACOES_POST.includes(partes(caminho).acao);

// The tools route (/api/prospeccao/rodada/<run>/tool) is the MCP's, which runs on the same machine: only arrives straight by loopback,
// never through the tunnel or proxy (those carry headers of who came from outside).
export const ROTA_TOOL = /^\/api\/prospeccao\/rodada\/(\d{1,15})\/tool$/;
export const LIMITE_TOOL = 64 * 1024;

/** In production `banco` is the lazy function (ops/common/database.mjs); leads and searches need `consultar` and `transacao`. */
export const bancoDaProspeccao = (banco) => (typeof banco !== "function" ? banco : {
  consultar: async (...a) => (await banco()).consultar(...a),
  transacao: async (fazer) => (await banco()).transacao(fazer),
});

const CANAIS = ["whatsapp", "instagram"];
const DATAS_DE_CONTATO = ["abordadaEm", "lembreteEm", "followUpEm", "exemploEm", "printEm", "audioEm", "ultimaDelaEm"];

// Whichever is newer: the last stored message or the lead dates (an imported one may have no conversation).
function ultimoContato(lead, tsDaMensagem) {
  const datas = [...DATAS_DE_CONTATO.map((c) => lead[c]), lead.previa?.enviadaEm].map((d) => Date.parse(d ?? ""));
  const quando = Math.max(...[...datas, tsDaMensagem ?? NaN].filter(Number.isFinite));
  return Number.isFinite(quando) ? new Date(quando).toISOString() : null;
}

// The Board card: only what the screen shows.
const paraCard = (lead, tsDaMensagem, estadoFino = null) => ({
  id: lead.id, nome: lead.nome, nomeExibicao: lead.nomeExibicao, cidade: lead.cidade, canal: lead.canal, nicho: lead.nicho,
  etapa: lead.etapa, rotulo: ROTULO_DA_ETAPA[lead.etapa], estadoFino, coluna: colunaDoLead(lead), ultimoContato: ultimoContato(lead, tsDaMensagem),
  marcas: {
    previa: Boolean(lead.previa && !lead.previa.apagadaEm), aguardandoVoce: Boolean(lead.aguardandoDono),
    assumida: lead.assumida, telefoneRepetido: lead.telefoneRepetido,
  },
  // Why the lead waits for the owner, in words (our text, not the lead's).
  ...(lead.aguardandoDono && { esperando: { motivo: motivoEmPalavras(lead.aguardandoDono), desde: lead.aguardandoDono.desde ?? null } }),
});

function idDoLead(v) {
  const id = Number(v);
  if (!/^\d+$/.test(String(v ?? "")) || !Number.isSafeInteger(id) || id < 1) throw erro(400, "Lead inválido.");
  return id;
}

// The niche as Settings reads and sends back: its fields, plus state and version.
const paraConfig = ({ id, agente, atualizado, ...nicho }) => nicho;

// The slug is internal: comes from the name, without repeating, within `validarNicho`'s limit (2 to 40).
function slugDoNicho(nome, existentes) {
  const slug = slugDoNome(String(nome ?? "").slice(0, 30), []);
  return slugDoNome(slug.length < 2 ? `nicho-${slug}` : slug, existentes);
}

function versaoDoTexto(v) {
  const n = Number(v);
  if (!/^\d+$/.test(String(v)) || n < 1 || n > 2 ** 31 - 1) throw erro(400, "Versão do texto inválida.");
  return n;
}

/**
 * `buscas` is the process's criarBuscas (ops/prospecting/search.mjs). New route: a function in `leituras` or in `escritas`
 * (and, if it writes, its name in ACOES_POST). All receive the id of an already checked prospecting agent.
 */
export function criarRotasProspeccao({
  raiz, banco, buscas, agora = () => Date.now(), avisar = null, liberado = ENVIO_LIBERADO, paraSvg = null,
  conexao = criarConexaoProspeccao({ raiz, paraSvg }),
  // The sample screenshot of the Preview section; the tests put a fake `gerarPrint`.
  prints = criarPrints({ banco, raiz }),
  // After a decision that releases a send, the service dispatches at once. Service stopped: silently, its clock catches it later.
  acordar = async (agente) => { try { await chamarServico(pastaDoServico(raiz), "/acordar", { agente }, { prazoMs: 3000 }); } catch { /* without service */ } },
  // The agent work folder (mold drafts) and the approved mold commit (the dashboard passes git-sync in a separate process).
  pastaAgente = (agente) => pastaDoAgente(raiz, agente),
  sincronizar = async (opcoes) => sync(opcoes), pausaSync = 1000,
}) {
  // The ts of the last message of each of the agent's leads (or only of `lead`).
  async function ultimasMensagens(agente, lead = null) {
    const { rows } = await banco.consultar(
      `select c.lead, max(m.ts) as ts from prospeccao_conversas c join prospeccao_mensagens m on m.conversa = c.id
       where c.agente = $1 and c.lead is not null and ($2::bigint is null or c.lead = $2) group by c.lead`, [agente, lead]);
    return new Map(rows.map((r) => [Number(r.lead), Number(r.ts)]));
  }
  // Open sends, open pending items and the last message of each lead, for the card's fine state.
  async function contextoDoCard(agente, lead = null) {
    const [envios, pendencias, mensagens] = await Promise.all([
      banco.consultar(`select lead, tipo, estado from prospeccao_envios where agente = $1 and estado in ('na-fila', 'enviando', 'ensaio') and lead is not null and ($2::bigint is null or lead = $2)`, [agente, lead]),
      banco.consultar(`select (dados->>'lead')::bigint as lead, tipo from prospeccao_pendencias where agente = $1 and estado = 'aberta' and dados->>'lead' ~ '^[0-9]+$' and ($2::bigint is null or (dados->>'lead')::bigint = $2)`, [agente, lead]),
      banco.consultar(`select distinct on (c.lead) c.lead, m.de_mim from prospeccao_conversas c join prospeccao_mensagens m on m.conversa = c.id
         where c.agente = $1 and c.lead is not null and ($2::bigint is null or c.lead = $2) order by c.lead, m.ts desc, m.id desc`, [agente, lead])]);
    const porLead = (rows, f) => { const m = new Map(); for (const r of rows) m.set(Number(r.lead), [...(m.get(Number(r.lead)) ?? []), f(r)]); return m; };
    return { envios: porLead(envios.rows, (r) => ({ tipo: r.tipo, estado: r.estado })), pendencias: porLead(pendencias.rows, (r) => ({ tipo: r.tipo })),
      mensagens: porLead(mensagens.rows, (r) => ({ deMim: r.de_mim })) };
  }
  const fino = (lead, c, dias) => estadoFino(lead, { envios: c.envios.get(lead.id), pendencias: c.pendencias.get(lead.id), mensagens: c.mensagens.get(lead.id), agora: new Date(agora()), dias });
  const cardDe = async (lead) => {
    const [ultimas, c] = await Promise.all([ultimasMensagens(lead.agente, lead.id), contextoDoCard(lead.agente, lead.id)]);
    return paraCard(lead, ultimas.get(lead.id), fino(lead, c, lerAgentes(raiz)[lead.agente].prospeccao.dias));
  };
  async function textoDoAgente(agente, chave, versao) {
    if (!CHAVES_DE_TEXTO.includes(chave)) throw erro(400, "Esse texto não existe.");
    const texto = await lerTexto(banco, agente, chave, versao);
    if (!texto) throw erro(404, versao === undefined ? "Esse texto ainda não foi escrito." : "Essa versão do texto não existe.");
    return texto;
  }
  const doAgente = (lead, agente) => { if (lead?.agente !== agente) throw erro(404, "Lead não encontrado."); return lead; };

  // Four things the dashboard shows about sending: the switch, the code release, the rehearsal per type and the pause. `respostasLigadas`
  // belongs to the block (Settings), only read here.
  async function estadoDoControle(agente) {
    const { ensaio, respostasLigadas } = lerAgentes(raiz)[agente].prospeccao;
    const c = await lerControle(banco, agente);
    return { envioLigado: c.envioLigado, liberado, ensaio, respostasLigadas, pausado: c.pausado };
  }

  const leituras = {
    async conexao(agente) { return conexao.estado(agente); },
    async "conexao/qr"(agente) {
      const svg = await conexao.qr(agente);
      if (!svg) throw erro(404, "Sem QR agora.");
      return { svg };
    },
    async controle(agente) { return estadoDoControle(agente); },
    // The niche mold's sample screenshot ("Loja Exemplo", 4.8, 120 reviews, the 1st city), kept per mold.
    async "previa/amostra"(agente, consulta) {
      const nicho = await lerNicho(banco, agente, consulta.get("nicho") ?? "");
      if (!nicho) throw erro(404, "Esse nicho não existe.");
      if (!nicho.molde) throw erro(404, "Esse nicho não tem molde.");
      let arquivo;
      try { arquivo = await prints.amostra({ agente, molde: nicho.molde, cidade: nicho.cidades?.[0]?.nome }); } catch { arquivo = null; }
      if (!arquivo) throw erro(404, "Não deu para gerar o print de amostra agora.");
      return { png: readFileSync(arquivo) };
    },
    // The sample showcase of the mold the agent proposed (the open or already decided pending item), through the same locked-down browser.
    async "previa/molde"(agente, consulta) {
      const id = Number(consulta.get("pendencia"));
      if (!Number.isSafeInteger(id) || id < 1) throw erro(400, "Pendência inválida.");
      const { rows: [p] } = await banco.consultar("select dados from prospeccao_pendencias where id = $1 and agente = $2 and tipo = 'molde'", [id, agente]);
      if (!p) throw erro(404, "Essa proposta de molde não existe.");
      let pasta;
      try { pasta = rascunhoDe(pastaAgente(agente), p.dados.pasta); } catch { throw erro(404, "O rascunho desse molde não existe mais."); }
      let arquivo;
      try { arquivo = await prints.amostra({ agente, molde: p.dados.pasta, rascunho: pasta }); } catch { arquivo = null; }
      if (!arquivo) throw erro(404, "Não deu para gerar a prévia agora.");
      return { png: readFileSync(arquivo) };
    },
    async leads(agente, consulta) {
      const nicho = consulta.get("nicho") || undefined, canal = consulta.get("canal") || undefined;
      if (canal && !CANAIS.includes(canal)) throw erro(400, "Canal desconhecido.");
      const [nichos, leads, ultimas, c] = await Promise.all([
        listarNichos(banco, agente, { estados: ["ativo", "pausado"] }), listarLeads(banco, { agente, nicho, canal }), ultimasMensagens(agente), contextoDoCard(agente)]);
      const { dias } = lerAgentes(raiz)[agente].prospeccao;
      return { colunas: COLUNAS, nichos: nichos.map((n) => ({ slug: n.slug, nome: n.nome })), leads: leads.map((l) => paraCard(l, ultimas.get(l.id), fino(l, c, dias))) };
    },
    async hoje(agente) {
      const { ritmo, dias } = lerAgentes(raiz)[agente].prospeccao;
      const { porEtapa, ...hoje } = await resumoDoAgente(banco, agente, { agora: new Date(agora()), ritmo, dias });
      return hoje;
    },
    async lead(agente, consulta) {
      const lead = doAgente(await lerLead(banco, idDoLead(consulta.get("id"))), agente);
      return { lead: await cardDe(lead), mensagens: await mensagensDoLead(banco, lead.id, { ultimas: 100 }) };
    },
    // `opcoes`: only what the Search accepts now, active niche with the cities it would use (none = cannot search).
    async buscas(agente) {
      const [ultimas, ativos, listas] = await Promise.all([buscas.ultimas(agente, 10), listarNichos(banco, agente, { estados: ["ativo"] }), lerListas(banco, agente)]);
      return { buscas: ultimas, opcoes: ativos.map((n) => ({ slug: n.slug, nome: n.nome, cidades: cidadesDoNicho(n, listas).map((c) => c.nome) })) };
    },
    // The Work view of the agent chat: what it did, one block per day (`dias`, 1 to 7; default 2), lead name without phone.
    async trabalho(agente, consulta) {
      const v = consulta.get("dias");
      const dias = v === null ? 2 : Number(v);
      if (!/^\d{1,2}$/.test(String(v ?? "2")) || dias < 1 || dias > DIAS_MAX) throw erro(400, `Os dias vão de 1 a ${DIAS_MAX}.`);
      return trabalhoDoAgente(banco, { agente, agora: new Date(agora()), dias });
    },
    async config(agente) {
      const [nichos, listas, textos] = await Promise.all([listarNichos(banco, agente), lerListas(banco, agente), listarTextos(banco, agente)]);
      return { nichos: nichos.map(paraConfig), listas, textos, moldes: moldesDisponiveis(raiz) };
    },
    async texto(agente, consulta) {
      const versao = consulta.get("versao");
      return { texto: await textoDoAgente(agente, consulta.get("chave"), versao === null ? undefined : versaoDoTexto(versao)) };
    },
  };

  // Read, merge and write in a single transaction, with the agent locked: two tabs never erase each other's change.
  const noAgente = (agente, fazer) => banco.transacao(async (q) => { const tx = { consultar: q }; await travarAgente(tx, agente); return fazer(tx); });
  async function gravarNicho(tx, agente, nicho, estado) {
    const novo = nicho.slug === undefined, atual = novo ? null : await lerNicho(tx, agente, nicho.slug, { travar: true });
    if (!novo && !atual) throw erro(404, "Esse nicho não existe mais.");
    const salvos = await listarNichos(tx, agente), { estado: estadoAtual, versao: _versao, ...campos } = atual ? paraConfig(atual) : {};
    // The mold folder is only checked when the mold changed: a niche whose mold vanished can still be paused or switch preview.
    const moldeNovo = (nicho.molde !== undefined ? nicho.molde : campos.molde) ?? null, conferir = moldeNovo !== (campos.molde ?? null) ? raiz : undefined;
    const n = validarNicho({ ...campos, ...nicho, ...(novo && { slug: slugDoNicho(nicho.nome, salvos.map((s) => s.slug)) }) }, { raiz: conferir });
    const chave = ({ nome, canal }) => `${canal} ${normalizar(nome)}`;
    const igual = atual && chave(atual) === chave(n) ? null : salvos.find((s) => s.slug !== n.slug && chave(s) === chave(n));
    if (igual) throw erro(409, `Já existe um nicho com o nome "${igual.nome}".`);
    const novoEstado = estado ?? estadoAtual;
    await salvarNicho(tx, { agente, nicho: n, estado: novoEstado, raiz: conferir });
    // Activating (or pausing) a draft through Settings decides its request: otherwise the bell keeps an item that never approves again.
    if (atual && estadoAtual === "rascunho" && novoEstado !== "rascunho") {
      await tx.consultar(
        `update prospeccao_pendencias set estado = $3, decidida = now(), decidida_por = 'dono'
         where agente = $1 and tipo = 'nicho' and estado = 'aberta' and dados->>'slug' = $2`,
        [agente, n.slug, novoEstado === "ativo" ? "aprovada" : "recusada"],
      );
    }
    return { nicho: paraConfig(await lerNicho(tx, agente, n.slug)) };
  }

  // A single transaction per lead: locks the row, checks the agent, runs `regra` (synchronous) and then `ajuste` (with the conversation).
  async function comoDono(agente, dados, regra, ajuste) {
    const id = idDoLead(dados.id);
    const lead = await banco.transacao((q) => {
      const tx = { consultar: q };
      return mudarLead(tx, id, async (l) => {
        doAgente(l, agente);
        try { regra(l); if (ajuste) await ajuste(l, tx, id); } catch (e) {
          if (e.code === "etapa") throw erro(409, "Esse lead não está numa etapa que aceita isso.");
          if (e.code === "preco" || e.code === "entrada-invalida") throw erro(400, "O preço deve ser um número maior que zero.");
          throw e;
        }
      });
    });
    return { lead: await cardDe(lead) };
  }

  const escritas = {
    async conectar(agente) { return conexao.conectar(agente); },
    async desconectar(agente) { return conexao.desconectar(agente); },
    // Turning on sending goes through `ligarEnvio`: without the code release gives 409 and the database does not change.
    async controle(agente, dados) {
      if ("respostasLigadas" in dados) throw erro(400, "As respostas ligadas se mudam no Configurar do agente.");
      for (const campo of ["envioLigado", "pausado"]) if (dados[campo] !== undefined && typeof dados[campo] !== "boolean") throw erro(400, `O campo ${campo} deve ser verdadeiro ou falso.`);
      await mudarControle(banco, agente, (c) => {
        let novo = { ...c };
        if (dados.envioLigado === true && !c.envioLigado) novo = ligarEnvio(novo, { liberado, agora: new Date(agora()) });
        if (dados.envioLigado === false) novo.envioLigado = false;
        if (dados.pausado !== undefined) novo.pausado = dados.pausado;
        return novo;
      });
      if (dados.envioLigado === true || dados.pausado === false) await acordar(agente);
      return estadoDoControle(agente);
    },
    async "lead/assumir"(agente, dados) {
      const id = idDoLead(dados.id);
      if (typeof dados.assumir !== "boolean") throw erro(400, "Diga se é para assumir ou devolver.");
      // A single transaction: the lead stays locked while the conversation is read. devolver learns the whole conversation (limit
      // null), not only the screen's 100: an owner message left out would make the next read take over again.
      const lead = await banco.transacao((q) => {
        const tx = { consultar: q };
        return mudarLead(tx, id, async (l) => {
          doAgente(l, agente);
          if (dados.assumir) assumir(l);
          else devolver(l, (await mensagensDoLead(tx, id, { ultimas: null })).map(paraLeitura));
        });
      });
      return { lead: await cardDe(lead) };
    },
    // The owner resolves the handoff. Each one switches the stage and ends the wait; a rule error becomes 409 (stage) or 400 (value).
    async "lead/cliente"(agente, dados) {
      const preco = dados.preco === undefined || dados.preco === null || dados.preco === "" ? undefined : dados.preco;
      return comoDono(agente, dados, (l) => marcarCliente(l, { preco }, new Date(agora())));
    },
    async "lead/entregue"(agente, dados) { return comoDono(agente, dados, (l) => marcarEntregue(l, new Date(agora()))); },
    async "lead/perdido"(agente, dados) {
      const motivo = typeof dados.motivo === "string" ? dados.motivo.trim() : "";
      if (!motivo) throw erro(400, "Diga por que o lead foi perdido.");
      if (motivo.length > 300) throw erro(400, "O motivo é longo demais (até 300 letras).");
      return comoDono(agente, dados, (l) => {
        if (l.etapa === "perdido") throw erro(409, "Esse lead já está perdido.");
        if (["entrada-paga", "entregue"].includes(l.etapa)) throw erro(409, "Cliente não vira perdido.");
        marcarPerdido(l, motivo); encerrarEspera(l);
      });
    },
    // Return to the agent: the conversation goes back to it and the wait ends.
    async "lead/devolver"(agente, dados) {
      return comoDono(agente, dados, (l) => { if (l.etapa === "perdido") throw erro(409, "Lead perdido não volta ao agente."); }, async (l, tx, id) => {
        devolver(l, (await mensagensDoLead(tx, id, { ultimas: null })).map(paraLeitura)); encerrarEspera(l);
      });
    },
    // Lost stays as is: it does not go into the agent again by mistake.
    async "devolver-em-lote"(agente, dados) {
      if (!Array.isArray(dados.ids) || !dados.ids.length || dados.ids.length > 200) throw erro(400, "Mande de 1 a 200 leads.");
      const ids = [...new Set(dados.ids.map(idDoLead))];
      // All or nothing: a lead of another agent (404) undoes those already returned. In id order, so two tabs do not deadlock.
      let devolvidos = 0, ignorados = 0;
      await banco.transacao(async (q) => {
        const tx = { consultar: q };
        devolvidos = 0; ignorados = 0;
        for (const id of ids.sort((x, y) => x - y)) {
          let fez = false;
          await mudarLead(tx, id, async (l) => {
            doAgente(l, agente);
            if (l.etapa === "perdido") return;
            devolver(l, (await mensagensDoLead(tx, id, { ultimas: null })).map(paraLeitura)); encerrarEspera(l);
            fez = true;
          });
          if (fez) devolvidos++; else ignorados++;
        }
      });
      return { devolvidos, ignorados };
    },
    async buscar(agente, dados) {
      if (typeof dados.nicho !== "string" || !dados.nicho) throw erro(400, "Escolha o nicho da busca.");
      const nome = typeof dados.cidade === "string" ? dados.cidade.trim() : null;
      const cidade = nome === null ? dados.cidade : nome || undefined;
      try {
        const { id, avisos } = await buscas.iniciar({ agente, nicho: dados.nicho, cidade });
        return { busca: id, avisos };
      } catch (e) {
        // The Search sentence asks for lat and lon (it is for whoever sends the ready city); here the reader is the owner, on screen.
        if (nome && e.status === 400) throw erro(400, `A cidade "${nome.slice(0, 60)}" não está mais entre as cadastradas. Escolha outra da lista.`);
        throw e;
      }
    },
    // Without `slug`, it is a new niche and comes whole. With `slug`, only what changed: the rest, and the state, stay as in the database.
    async nicho(agente, { nicho, estado }) {
      if (nicho === null || typeof nicho !== "object" || Array.isArray(nicho)) throw erro(400, "O nicho deve ser um objeto.");
      return noAgente(agente, (tx) => gravarNicho(tx, agente, nicho, estado));
    },
    // Niche preview: without preview (the reminder takes the link) or the site screenshot. Switching mold is asked in chat.
    async previa(agente, { nicho, previa }) {
      if (typeof nicho !== "string" || !nicho) throw erro(400, "Escolha o nicho.");
      if (!["nada", "print"].includes(previa)) throw erro(400, "A prévia deve ser nada ou print.");
      return noAgente(agente, (tx) => gravarNicho(tx, agente, { slug: nicho, previa }));
    },
    // Each section sends only its lists; the others stay as they are.
    async listas(agente, { listas }) {
      validarListas(listas);
      return noAgente(agente, async (tx) => ({ listas: await salvarListas(tx, agente, { ...await lerListas(tx, agente), ...listas }) }));
    },
    // Always a new version: `voltarPara` writes the old version's text again.
    async texto(agente, dados) {
      const texto = "voltarPara" in dados ? (await textoDoAgente(agente, dados.chave, versaoDoTexto(dados.voltarPara))).texto : dados.texto;
      const versao = await novaVersao(banco, { agente, chave: dados.chave, texto, autor: "dono" });
      return { texto: await textoDoAgente(agente, dados.chave, versao) };
    },
  };

  const tools = criarTools({ banco, buscas, raiz, agora, avisar, acordar });
  // The token rules: the agent and profile come from the run row, never from the body. Any refusal is the same 403, without detail.
  async function tool(id, token, dados) {
    const execucao = await conferirToken(banco, id, token);
    const agentes = execucao ? lerAgentes(raiz) : {};
    if (!execucao || !Object.hasOwn(agentes, execucao.agente) || tipoDoAgente(agentes[execucao.agente]) !== "prospeccao") throw erro(403, "Não permitido.");
    if (dados === null || typeof dados !== "object" || typeof dados.nome !== "string") throw erro(400, "Diga qual tool chamar.");
    const contexto = { agente: execucao.agente, perfil: PERFIL_DO_TIPO[execucao.tipo], dono: execucao.pessoa, execucao: execucao.id };
    return { resultado: await tools.executar(contexto, dados.nome, dados.args ?? {}) };
  }

  // The owner's open pending items, with the agent name and what they need to see (the draft niche, the current and new text). The bell
  // decides `envio`; `texto` and `nicho` are decided in the agent chat (`conversa` = that of the round that proposed) and the bell only shows `aviso`.
  async function pendenciasAbertas() {
    const agentes = lerAgentes(raiz), saida = [];
    for (const p of await listarPendencias(banco)) {
      if (!Object.hasOwn(agentes, p.agente) || tipoDoAgente(agentes[p.agente]) !== "prospeccao") continue;
      const item = { id: p.id, agente: p.agente, nomeDoAgente: agentes[p.agente].nome, tipo: p.tipo, criada: p.criada, rodada: p.rodada, conversa: p.conversa };
      // A bad row does not bring down the list; the log carries only the pending item id, never lead data.
      try {
      if (p.tipo === "nicho") {
        const n = await lerNicho(banco, p.agente, p.dados.slug);
        item.nicho = n ? paraConfig(n) : null;
        if (typeof p.dados.persona === "string" && p.dados.persona) item.persona = p.dados.persona;
      } else if (p.tipo === "texto") {
        item.texto = { chave: p.dados.chave, atual: (await lerTexto(banco, p.agente, p.dados.chave))?.texto ?? null, nova: p.dados.texto };
      } else if (p.tipo === "molde") {
        const creditos = Array.isArray(p.dados.creditos) ? p.dados.creditos.slice(0, 40).map((c) => ({ fonte: String(c?.fonte ?? "").slice(0, 20), autor: String(c?.autor ?? "").slice(0, 120) })) : [];
        item.molde = { nome: String(p.dados.nome ?? "").slice(0, 40), base: String(p.dados.base ?? "").slice(0, 40), atualizar: p.dados.atualizar === true, resumo: String(p.dados.resumo ?? "").slice(0, 200), creditos };
      }
      if (p.tipo === "nicho" || p.tipo === "texto" || p.tipo === "molde") {
        item.aviso = avisoDaProposta(p.tipo, { nomeDoAgente: item.nomeDoAgente, chave: p.dados.chave, nome: item.nicho?.nome ?? p.dados.nome });
        item.link = linkDaProposta(p.agente);
      }
      if (p.tipo === "envio") {
        // The rehearsal text is ours (rendered template), not the lead's; the name already went through `nomeSeguro` when born.
        item.envio = { tipo: String(p.dados.tipo ?? "").slice(0, 20), texto: String(p.dados.texto ?? "").slice(0, 2000), comImagem: Boolean(p.dados.imagem), lead: Number(p.dados.lead) || null, nomeExibicao: String(p.dados.nomeExibicao ?? "").slice(0, 80) || null };
      }
      } catch (e) { console.error(`Painel: pulei a pendência ${p.id} da prospecção: ${e?.name ?? "erro"}`); continue; }
      saida.push(item);
    }
    return saida;
  }
  async function decidir(dados, dono) {
    const id = Number(dados?.id);
    if (!Number.isSafeInteger(id) || id < 1) throw erro(400, "Pendência inválida.");
    const { rows: [antes] } = await banco.consultar("select agente, tipo from prospeccao_pendencias where id = $1", [id]);
    const instalar = ({ agente, dados: d }) => instalarMolde({ raiz, pastaAgente: pastaAgente(agente), dados: d });
    const feito = await decidirPendencia(banco, { id, decisao: dados.decisao, por: dono, liberado, instalarMolde: instalar });
    // Approved goes now; a refused reply returns to the alarm clock and the next round tries again.
    if (antes?.tipo === "envio") await acordar(antes.agente);
    if (feito.molde) {
      // The mold is already in the workspace: the commit (as the owner, only its folder) is the trail; if it fails, the timer commits later.
      const { rows: [p] } = await banco.consultar("select dados from prospeccao_pendencias where id = $1", [id]);
      const commit = await commitarMolde({ raiz, caminho: feito.molde.caminho, nome: p.dados.nome, atualizou: feito.molde.atualizou, sincronizar, pausaMs: pausaSync });
      apagarRascunhoDoMolde(pastaAgente(antes.agente), p.dados.pasta);
      return { estado: feito.estado, molde: { nome: p.dados.nome, commit } };
    }
    return feito;
  }

  // The open bell notices: the type's fixed sentence with the lead's clean name, and the lead link. No phone or message.
  async function avisosAbertos() {
    const agentes = lerAgentes(raiz), saida = [], listas = new Map();
    for (const a of await listarAvisos(banco)) {
      if (!Object.hasOwn(agentes, a.agente) || tipoDoAgente(agentes[a.agente]) !== "prospeccao") continue;
      if (!listas.has(a.agente)) listas.set(a.agente, await lerListas(banco, a.agente));
      const lead = a.lead === null ? null : await lerLead(banco, a.lead);
      const link = `/prospeccao?agente=${encodeURIComponent(a.agente)}${lead ? `&lead=${lead.id}` : ""}`;
      saida.push({ id: a.id, agente: a.agente, nomeDoAgente: agentes[a.agente].nome, lead: lead?.id ?? null, tipo: a.tipo, texto: textoDoAviso(a.tipo, { nomeExibicao: lead ? nomeSeguro(lead, listas.get(a.agente)) : null }), link, criado: a.criado, atualizado: a.atualizado });
    }
    return saida;
  }
  async function visto(dados, dono) {
    const id = Number(dados?.id);
    if (!Number.isSafeInteger(id) || id < 1) throw erro(400, "Aviso inválido.");
    await marcarVisto(banco, id, dono);
    return { ok: true };
  }

  // `undefined` = a route that does not exist; a non-prospecting agent has no route at all.
  const chamar = async (tabela, caminho, dados) => {
    const { agente, acao } = partes(caminho);
    if (!Object.hasOwn(tabela, acao ?? "")) return undefined;
    const agentes = lerAgentes(raiz);
    if (!Object.hasOwn(agentes, agente) || tipoDoAgente(agentes[agente]) !== "prospeccao") throw erro(404, "Esse agente não existe mais ou não é de prospecção.");
    return tabela[acao](agente, dados);
  };
  return {
    ler: async (caminho, consulta) => {
      if (caminho === ROTA_PENDENCIAS) return { pendencias: await pendenciasAbertas() };
      if (caminho === ROTA_AVISOS) return { avisos: await avisosAbertos() };
      return chamar(leituras, caminho, consulta);
    },
    escrever: (caminho, dados, { dono } = {}) => {
      if (caminho === ROTA_DECIDIR) return decidir(dados, dono);
      if (caminho === ROTA_VISTO) return visto(dados, dono);
      return chamar(escritas, caminho, dados);
    },
    tool,
  };
}
