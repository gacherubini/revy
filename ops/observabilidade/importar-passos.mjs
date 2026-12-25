// Once per installation: the replies from before the `turnos` table existed, read from the step files, so the Monitor screen is not
// born empty. Runs in the background, after the dashboard opens, one file at a time and with pauses.
//
// Only what has a certain owner goes in: the conversation in the database, or the session the gateway links to a person on Telegram, WhatsApp
// or to another agent. The old file does not say model, cost or why it failed: they stay null, and the reason is `outro`.
import { createReadStream, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { agenteDaEntrada, idDaEntrada, pessoaDaEntrada, REVY } from "../agente/agentes.mjs";
import { nomeDoArquivo } from "../agente/passos.mjs";
import { ficouSemSim } from "../claude-code/aprovacao-espera.mjs";
import { arquivoCronsLog, arquivoTurnosImportados } from "../comum/caminhos.mjs";
import { linhas } from "../comum/linhas.mjs";
import { gravarAtomico } from "../comum/util.mjs";
import { estadoDoOpenClaw } from "../operacao/consumo.mjs";
import { criarColetor, DIAS_RETENCAO, turnosDe } from "./turnos.mjs";
import { origemDoTurno } from "./turnos-do-gateway.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LINHAS_POR_FOLEGO = 500;

// The finished replies of a step file, in order: { quando, fim, ok, motor, etapa, sistema, coletor }. A crooked or
// cut line is skipped, and the reply left without `fim` (the process died) does not go in.
export async function lerRespostas(arquivo, { folego = async () => {} } = {}) {
  const prontas = [];
  let atual = null, seguiu = false, n = 0;
  const abrir = (e) => ({ quando: e.t, run: e.run ?? null, motor: Object.hasOwn(e, "run") ? "openclaw" : "claude-code", etapa: null, sistema: seguiu, coletor: criarColetor({ inicio: e.t, naoEErro: (x) => ficouSemSim(x.saida) }) });
  for await (const linha of linhas(createReadStream(arquivo))) {
    if (++n % LINHAS_POR_FOLEGO === 0) await folego();
    let e; try { e = JSON.parse(linha); } catch { continue; }
    if (!e || typeof e !== "object" || !Number.isFinite(e.t)) continue;
    if (e.tipo === "inicio") {
      const ultima = prontas.at(-1);
      // The dashboard restarted midway and ran the same turn again: the reply is one, from the first start.
      if (atual?.retomada) { atual.retomada = false; continue; }
      // The same reply retried by the gateway (the same run).
      if (e.run && ultima?.run === e.run) { atual = prontas.pop(); continue; }
      atual = abrir(e); seguiu = false;
    } else if (e.tipo === "mais") seguiu = true; // the round that goes on with the work on its own is not another reply to the person
    else if (!atual) continue;
    else if (e.tipo === "retomada") atual.retomada = true;
    else if (e.tipo === "etapa") atual.etapa ??= e.etapa;
    else if (e.tipo === "fim") { prontas.push(Object.assign(atual, { fim: e.t, ok: e.ok !== false })); atual = null; }
    else atual.coletor.evento(e, e.t);
  }
  return prontas;
}

// The conversations a routine opened: conversation -> routine id (estado/crons.log).
function rotinasDasConversas(raiz) {
  const por = new Map();
  let texto = "";
  try { texto = readFileSync(arquivoCronsLog(raiz), "utf8"); } catch { return por; }
  for (const linha of texto.split("\n")) {
    try { const l = JSON.parse(linha); if (typeof l?.id === "string" && UUID.test(l.conversa)) por.set(l.conversa.toLowerCase(), l.id); } catch { /* crooked line */ }
  }
  return por;
}

// The sessions the gateway knows: step file name -> { sessao, entrada, chave, canal }. Read only; without its database, nothing.
export async function sessoesDoGateway(estado) {
  const por = new Map();
  let entradas = [], DatabaseSync;
  try { entradas = readdirSync(join(estado, "agents")); ({ DatabaseSync } = await import("node:sqlite")); } catch { return por; }
  for (const entrada of entradas) {
    let db = null;
    try {
      db = new DatabaseSync(join(estado, "agents", entrada, "agent", "openclaw-agent.sqlite"), { readOnly: true });
      for (const l of db.prepare("select session_id, session_key, channel from session_windows").all()) {
        if (typeof l.session_id === "string" && typeof l.session_key === "string") por.set(nomeDoArquivo(l.session_id), { sessao: l.session_id, entrada, chave: l.session_key, canal: l.channel });
      }
    } catch { /* agent without database, or the database in use: stays without its own */ } finally { try { db?.close(); } catch { /* already closed */ } }
  }
  return por;
}

const lerMarca = (raiz) => { try { return JSON.parse(readFileSync(arquivoTurnosImportados(raiz), "utf8")); } catch { return null; } };

/**
 * `consultar(sql, values)`: the dashboard database. Returns how many rows went in, or null if it was not the time (already done, no database).
 * The cut (only what is older than the first row written live goes in) is kept on disk before starting: a dashboard that
 * restarts midway goes on with the same, and the repeated row does not go in again.
 */
export async function importarPassos({ raiz, consultar, estado = estadoDoOpenClaw(), turnos = turnosDe(raiz), agora = Date.now, pausaMs = 25, sessoes = sessoesDoGateway }) {
  const marca = lerMarca(raiz);
  if (!turnos || marca?.feito) return null;
  const corte = Number.isFinite(marca?.corte) ? marca.corte : (await turnos.maisVelho()) ?? agora();
  const marcar = (feito, quantas) => gravarAtomico(arquivoTurnosImportados(raiz), JSON.stringify({ corte, feito, ...(feito && { linhas: quantas, quando: new Date(agora()).toISOString() }) }) + "\n");
  marcar(false);
  const conversas = new Map((await consultar("select id, pessoa, agente from conversas where canal = 'painel'")).rows.map((c) => [String(c.id).toLowerCase(), c]));
  const cards = new Map((await consultar("select numero, conversa, pessoa, agente from esteira_cards")).rows.map((c) => [String(c.conversa).toLowerCase(), c]));
  const rotinas = rotinasDasConversas(raiz), gateway = await sessoes(estado);
  const folego = () => new Promise((r) => { setTimeout(r, pausaMs); });
  const pasta = join(estado, "passos"), limite = agora() - DIAS_RETENCAO * 86_400_000;
  let nomes = [], entraram = 0;
  try { nomes = readdirSync(pasta).filter((n) => n.endsWith(".jsonl")); } catch { /* there were never steps */ }

  // Whose file it is, and through where each of its replies was requested. null: cannot know.
  function donoDe(nome) {
    const card = cards.get(nome), conversa = conversas.get(nome), sessao = gateway.get(nome);
    if (card) return { sessao: nome, pessoa: card.pessoa, agente: card.agente, origem: (r) => ({ canal: r.etapa ? "fabrica" : "painel", conversa: nome, card: r.etapa ? Number(card.numero) : null, etapa: r.etapa }) };
    if (conversa) {
      const agente = conversa.agente ?? REVY, entrada = idDaEntrada(conversa.pessoa, agente), rotina = rotinas.get(nome);
      // The routine opens the conversation: the first reply is its own, and the rest is the person continuing.
      return { sessao: nome, pessoa: conversa.pessoa, agente, origem: (r, i) => (rotina && i === 0 ? { canal: "rotina", conversa: nome, rotina } : { ...origemDoTurno({ raiz, entrada, sessao: nome, chave: `agent:${entrada}:explicit:${nome}` }), conversa: nome }) };
    }
    if (!sessao) return null;
    const origem = origemDoTurno({ raiz, entrada: sessao.entrada, sessao: sessao.sessao, chave: sessao.chave, canalDoCtx: sessao.canal });
    // Dashboard session outside the database: deleted conversation, eval or old routine. Cannot say which.
    return origem.canal === "painel" ? null : { sessao: sessao.sessao, pessoa: pessoaDaEntrada(sessao.entrada), agente: agenteDaEntrada(sessao.entrada), origem: () => origem };
  }

  for (const arquivo of nomes) {
    const nome = arquivo.slice(0, -".jsonl".length), dono = donoDe(nome.toLowerCase()) ?? donoDe(nome);
    if (!dono) continue;
    await folego();
    let respostas = [];
    try { if (statSync(join(pasta, arquivo)).mtimeMs < limite) continue; respostas = await lerRespostas(join(pasta, arquivo), { folego }); } catch { continue; }
    for (const [i, r] of respostas.entries()) {
      if (r.quando >= corte || r.quando < limite) continue;
      const origem = dono.origem(r, i);
      try {
        if (await turnos.registrar({
          quando: r.quando, sessao: dono.sessao, pessoa: dono.pessoa, agente: dono.agente ?? REVY, ...origem, ...(r.sistema && origem.canal !== "fabrica" && { canal: "sistema" }), motor: r.motor,
          duracaoMs: Math.max(0, r.fim - r.quando), primeiraMs: r.coletor.primeira(), ...(r.coletor.tokens() ?? {}), ferramentas: r.coletor.ferramentas(), resultado: r.ok ? "ok" : "falhou", motivo: "outro",
        })) entraram++;
      } catch (e) { if (e?.status === 503) throw e; /* the database went down: the next start continues; crooked line: go on */ }
    }
  }
  marcar(true, entraram);
  return entraram;
}
