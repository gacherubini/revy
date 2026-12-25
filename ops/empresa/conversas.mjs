// Conversation history in the database (database spec, section 2): each person sees only theirs.
// The dashboard sends the messages it has on every change, and they join those in the database (juntar-mensagens.mjs): saving from the screen
// never deletes what it did not know. A Telegram conversation comes in through the timer ('telegram' channel) and is read only on the dashboard.
// "Delete" only hides.
import { erro as falha } from "../comum/util.mjs";
import { juntarDados, planejar } from "./juntar-mensagens.mjs";

export const MAX_HIST = 20, MAX_MSGS = 100;
const MAX_TEXTO = 200_000, MAX_DADOS = 64_000, MAX_TITULO = 80;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG = /^[a-z0-9][a-z0-9-]{0,40}$/;
const CONTA = /^[a-z0-9][a-z0-9-]{0,30}$/; // the same name as in ops/claude-code/contas.mjs

// Database rows -> the format the dashboard kept in the browser.
function montar(conversas, mensagens) {
  const por = new Map(conversas.map((c) => [c.id, { id: c.id, titulo: c.titulo, quando: c.atualizada.toISOString(), projeto: c.projeto ?? undefined, canal: c.canal, modelo: c.modelo ?? undefined, esforco: c.esforco ?? undefined, contaClaude: c.conta_claude ?? undefined, agente: c.agente ?? undefined, ...(c.do_chat && { doChat: c.do_chat }), ...(c.titulo_proprio && { tituloProprio: true }), mensagens: [] }]));
  for (const m of mensagens) { const { daTela: _, ...dados } = m.dados; por.get(m.conversa)?.mensagens.push({ ...dados, role: m.papel, texto: m.texto }); }
  return [...por.values()];
}

// `semTarefas` (the agent with the tasks chat): the own conversation of a task born in a chat stays out while that chat exists, so
// it does not take the chats' place; `com` is the one the page has open: always comes, with its chat in `doChat` when it is a task one.
const SEM_TAREFAS = `select id, titulo, titulo_proprio, projeto, canal, modelo, esforco, conta_claude, agente, atualizada, do_chat from (
    select c.*, k.origem as do_chat, row_number() over (partition by k.origem is null order by c.atualizada desc) as n
      from conversas c left join esteira_cards k on k.conversa = c.id
       and exists (select 1 from conversas o where o.id = k.origem and o.pessoa = c.pessoa and o.agente is not distinct from c.agente and not o.oculta)
     where c.pessoa = $1 and not c.oculta and c.agente is not distinct from $3
  ) x where (do_chat is null and n <= $2) or id = $4 order by atualizada desc`;
export async function listar(banco, pessoa, { limite = MAX_HIST, agente = null, semTarefas = false, com = null } = {}) {
  const { rows: conversas } = semTarefas ? await banco.consultar(SEM_TAREFAS, [pessoa, limite, agente, UUID.test(com ?? "") ? com.toLowerCase() : null]) : await banco.consultar(
    "select id, titulo, titulo_proprio, projeto, canal, modelo, esforco, conta_claude, agente, atualizada from conversas where pessoa = $1 and not oculta and agente is not distinct from $3 order by atualizada desc limit $2",
    [pessoa, limite, agente === "revy" ? null : agente],
  );
  if (!conversas.length) return [];
  const { rows: mensagens } = await banco.consultar(
    // The database keeps everything (Telegram only grows); the dashboard receives the last MAX_MSGS of each conversation.
    `select conversa, papel, texto, dados from (
       select *, row_number() over (partition by conversa order by ordem desc) as n from mensagens where conversa = any($1::uuid[])
     ) x where n <= $2 order by conversa, ordem`,
    [conversas.map((c) => c.id), MAX_MSGS],
  );
  return montar(conversas, mensagens);
}

// The person's conversations in a project, of any agent, without messages. Only those each agent's list still
// shows (its MAX_HIST newest): that is how ?abrir= finds the conversation.
export async function doProjeto(banco, pessoa, projeto) {
  const { rows } = await banco.consultar(
    `select id, titulo, agente, atualizada from (
       select *, row_number() over (partition by agente order by atualizada desc) as n from conversas where pessoa = $1 and not oculta
     ) x where projeto = $2 and n <= $3 order by atualizada desc`,
    [pessoa, projeto, MAX_HIST],
  );
  return rows.map((c) => ({ id: c.id, titulo: c.titulo, agente: c.agente, quando: new Date(c.atualizada).toISOString() }));
}

// One-line preview of the last message: simple markdown goes, spaces collapse, the text is cut here.
export const MAX_PREVIA = 140;
export function previa(texto) {
  const t = String(texto ?? "")
    .replace(/```[^\n]*\n?/g, " ").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, "").replace(/(\*\*|__|~~|`)/g, "")
    .replace(/\s+/g, " ").trim();
  return t.length > MAX_PREVIA ? t.slice(0, MAX_PREVIA - 1).trimEnd() + "…" : t;
}

// The last message of each of the person's agents (from the most recent non-hidden conversation with a message), in a single query.
// Revy is the null agent in the database. Returns { [agent]: { quando, texto, minha } }; nothing else of the conversation goes out.
// "Your week" in My profile: per agent (null is Revy), how many of the person's conversations had movement since `desde` and the
// title of the newest.
export async function semana(banco, pessoa, desde) {
  const { rows } = await banco.consultar(
    `select agente, count(*)::int as conversas, (array_agg(titulo order by atualizada desc))[1] as ultima, max(atualizada) as quando
     from conversas where pessoa = $1 and not oculta and atualizada >= $2 group by agente order by max(atualizada) desc`,
    [pessoa, new Date(desde)],
  );
  return rows.map((r) => ({ agente: r.agente ?? "revy", conversas: r.conversas, ultima: r.ultima ?? "" }));
}

// The routine that had nothing to tell ends with NADA A ENVIAR (crons.mjs, eNada): it is an internal note, the previous conversation counts.
export async function ultimasPorAgente(banco, pessoa) {
  const { rows } = await banco.consultar(
    `select distinct on (coalesce(c.agente, 'revy')) coalesce(c.agente, 'revy') as agente, c.atualizada, m.papel, left(m.texto, 1000) as texto
     from conversas c join lateral (select papel, texto from mensagens where conversa = c.id order by ordem desc limit 1) m on true
     where c.pessoa = $1 and not c.oculta and m.texto !~* '^[[:space:]*"''\\x60]*nada a enviar[[:space:]*"''.\\x60]*$'
     order by coalesce(c.agente, 'revy'), c.atualizada desc`,
    [pessoa],
  );
  return Object.fromEntries(rows.map((r) => [r.agente, { quando: r.atualizada.toISOString(), texto: previa(r.texto), minha: r.papel === "user" }]));
}

// Every agent that ever had a conversation, of any person, hidden ones too: their id cannot go to a new agent.
export async function agentes(banco) {
  const { rows } = await banco.consultar("select distinct agente from conversas where agente is not null");
  return rows.map((r) => r.agente);
}

// Checks what came from the browser: the database only keeps what the dashboard knows how to draw.
export function validar(entrada) {
  if (!entrada || typeof entrada !== "object") throw falha(400, "Conversa inválida.");
  const { id, titulo = "", projeto = null, modelo = null, esforco = null, contaClaude = null, agente = null, mensagens, tirar = [] } = entrada;
  if (typeof id !== "string" || !UUID.test(id)) throw falha(400, "Conversa inválida.");
  if (typeof titulo !== "string") throw falha(400, "Título inválido.");
  if (projeto !== null && projeto !== undefined && (typeof projeto !== "string" || !SLUG.test(projeto))) throw falha(400, "Projeto inválido.");
  // Model and effort only as a conversation label; what really checks the choice is sending.
  for (const v of [modelo, esforco]) if (v !== null && (typeof v !== "string" || !/^[a-z0-9.:/-]{1,80}$/i.test(v))) throw falha(400, "Modelo inválido.");
  if (contaClaude !== null && (typeof contaClaude !== "string" || !CONTA.test(contaClaude))) throw falha(400, "Conta do Claude inválida.");
  if (agente !== null && (typeof agente !== "string" || !SLUG.test(agente))) throw falha(400, "Agente inválido.");
  if (!Array.isArray(mensagens) || mensagens.length > MAX_MSGS) throw falha(400, "Mensagens inválidas.");
  if (!Array.isArray(tirar) || tirar.length > MAX_MSGS || tirar.some((t) => typeof t !== "string" || t.length > MAX_TEXTO)) throw falha(400, "Mensagens inválidas.");
  const linhas = mensagens.map((m, ordem) => {
    if (!m || typeof m !== "object" || !["user", "assistant"].includes(m.role) || typeof m.texto !== "string" || m.texto.length > MAX_TEXTO) throw falha(400, "Mensagens inválidas.");
    const { role, texto, daTela: _, ...dados } = m;
    if (JSON.stringify(dados).length > MAX_DADOS) throw falha(400, "Mensagem grande demais.");
    return { ordem, papel: role, texto, dados };
  });
  return { id: id.toLowerCase(), titulo: titulo.replace(/\s+/g, " ").trim().slice(0, MAX_TITULO), projeto: projeto || null, modelo, esforco, contaClaude, agente: agente === "revy" ? null : agente, linhas, tirar };
}

// `daTela` (time): the message came from the screen before the server recorded the same exchange, as on Stop, where it does not wait for the
// reply. For JANELA_DA_TELA, `registrar` completes that row instead of repeating. Does not come out of `listar`.
const JANELA_DA_TELA = 2 * 60_000;
const canonico = (v) => (Array.isArray(v) ? v.map(canonico) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonico(v[k])])) : v);
const iguais = (a, b) => JSON.stringify(canonico(a)) === JSON.stringify(canonico(b));

// Writes the `planejar` plan, only what changed. The conversation row is already locked by the caller's upsert.
async function gravarPlano(q, id, banco, chegou, { lista, saem }, { servidor = false } = {}) {
  const pares = lista.filter((x) => x.i !== undefined && x.j !== undefined);
  const { rows } = pares.length ? await q("select ordem, dados from mensagens where conversa = $1 and ordem = any($2::int[])", [id, pares.map((x) => banco[x.i].ordem)]) : { rows: [] };
  const inteiros = new Map(rows.map((r) => [r.ordem, r.dados])), mudam = [], movem = [], entram = [];
  let ultima = (banco[0]?.ordem ?? 0) - 1;
  lista.forEach((x, k) => {
    const s = chegou[x.j], respondida = lista[k + 1]?.papel === "assistant";
    if (x.i === undefined) { ultima += 1; entram.push({ ...s, ordem: ultima, dados: servidor ? s.dados : { ...s.dados, daTela: Date.now() } }); return; }
    const d = banco[x.i];
    if (s) {
      const antes = inteiros.get(d.ordem), dados = juntarDados(antes, s.dados), texto = x.texto ?? d.texto;
      // Stopped when the reply was already whole in the database: it stays as complete.
      if (x.texto === d.texto && s.texto !== d.texto && antes.parado !== true && !d.texto.includes("_Parado a pedido")) delete dados.parado;
      // No reply: the screen marks the question that failed; with the reply right after, the mark no longer counts.
      if (servidor || (respondida && s.dados.naoLida !== true)) { delete dados.naoLida; delete dados.motivo; }
      else if (s.dados.naoLida === true && !respondida) { dados.naoLida = true; if (s.dados.motivo) dados.motivo = s.dados.motivo; }
      if (servidor) delete dados.daTela;
      if (texto !== d.texto || !iguais(antes, dados)) mudam.push({ ordem: d.ordem, texto, dados });
    }
    if (d.ordem > ultima) ultima = d.ordem; else { ultima += 1; movem.push({ de: d.ordem, para: ultima }); }
  });
  if (saem.length) await q("delete from mensagens where conversa = $1 and ordem = any($2::int[])", [id, saem.map((i) => banco[i].ordem)]);
  if (mudam.length) await q("update mensagens m set texto = x.texto, dados = x.dados from jsonb_to_recordset($2::jsonb) as x(ordem int, texto text, dados jsonb) where m.conversa = $1 and m.ordem = x.ordem", [id, JSON.stringify(mudam)]);
  if (movem.length) {
    // In two steps, through the negative: the key (conversation, order) cannot repeat in the middle of the swap.
    await q("update mensagens m set ordem = -x.para - 1 from jsonb_to_recordset($2::jsonb) as x(de int, para int) where m.conversa = $1 and m.ordem = x.de", [id, JSON.stringify(movem)]);
    await q("update mensagens set ordem = -ordem - 1 where conversa = $1 and ordem < 0", [id]);
  }
  if (entram.length) await q(
    "insert into mensagens (conversa, ordem, papel, texto, dados) select $1, x.ordem, x.papel, x.texto, x.dados from jsonb_to_recordset($2::jsonb) as x(ordem int, papel text, texto text, dados jsonb)",
    [id, JSON.stringify(entram)],
  );
}
// The heavy fields stay in the database: alignment only needs the text and marks.
const LEVES = "ordem, papel, texto, dados - '{passos,trace,prints,pensamento,aprovacoes}'::text[] as dados";

// `inteira`: replaces everything with what came. Only for whoever owns the whole conversation (the demo), never for the screen.
export async function salvar(banco, pessoa, entrada, { inteira = false } = {}) {
  const c = validar(entrada);
  return banco.transacao(async (q) => {
    // Another person's or a Telegram conversation does not change: the update does not match and nothing comes back.
    const { rows } = await q(
      `insert into conversas (id, pessoa, titulo, projeto, modelo, esforco, conta_claude, agente) values ($1, $2, $3, $4, $5, $6, $7, $8)
       on conflict (id) do update set titulo = case when conversas.titulo_proprio then conversas.titulo else excluded.titulo end, projeto = excluded.projeto, modelo = excluded.modelo, esforco = excluded.esforco, conta_claude = coalesce(excluded.conta_claude, conversas.conta_claude), atualizada = now(), oculta = false
       where conversas.pessoa = excluded.pessoa and conversas.canal = 'painel'
       returning atualizada`,
      [c.id, pessoa, c.titulo, c.projeto, c.modelo, c.esforco, c.contaClaude, c.agente],
    );
    if (!rows.length) throw falha(404, "Conversa não encontrada.");
    if (inteira) await q("delete from mensagens where conversa = $1", [c.id]);
    const { rows: gravadas } = await q(`select ${LEVES} from mensagens where conversa = $1 order by ordem`, [c.id]);
    await gravarPlano(q, c.id, gravadas, c.linhas, planejar(gravadas, c.linhas, { tirar: c.tirar }));
    return { id: c.id, quando: rows[0].atualizada.toISOString() };
  });
}

// The same title the dashboard gives: the start of the first question.
const tituloDe = (texto) => { const t = texto.replace(/\s+/g, " ").trim(); return t ? t.slice(0, 40) + (t.length > 40 ? "…" : "") : "Conversa"; };

// The server writes the exchange as soon as the agent answers, without waiting for the browser: a phone with the screen
// off or a closed tab lost the conversation. Appends at the end; the dashboard's next save completes the rows
// with steps and screenshots. What the screen wrote before (Stop) or was left unanswered (`naoLida`) at the end of the conversation is
// completed, not repeated. Another person's or a Telegram conversation does not change and returns null.
// `opcoes.titulo` only counts on creation: a conversation opened by a routine is born with its name (the entry `titulo` is
// ignored here, as it always was).
export async function registrar(banco, pessoa, entrada, { titulo = null } = {}) {
  const c = validar(entrada);
  return banco.transacao(async (q) => {
    const { rows } = await q(
      `insert into conversas (id, pessoa, titulo, projeto, modelo, esforco, conta_claude, agente) values ($1, $2, $3, $4, $5, $6, $7, $8)
       on conflict (id) do update set atualizada = now(), oculta = false, modelo = coalesce(excluded.modelo, conversas.modelo), esforco = coalesce(excluded.esforco, conversas.esforco), conta_claude = coalesce(excluded.conta_claude, conversas.conta_claude)
       where conversas.pessoa = excluded.pessoa and conversas.canal = 'painel'
       returning id`,
      [c.id, pessoa, (typeof titulo === "string" && titulo.replace(/\s+/g, " ").trim().slice(0, MAX_TITULO)) || tituloDe(c.linhas.find((l) => l.papel === "user")?.texto ?? ""), c.projeto, c.modelo, c.esforco, c.contaClaude, c.agente],
    );
    if (!rows.length) return null;
    const { rows: ultimas } = await q(`select * from (select ${LEVES} from mensagens where conversa = $1 order by ordem desc limit ${MAX_MSGS}) x order by ordem`, [c.id]);
    const solta = (m) => (m.papel === "user" && m.dados.naoLida === true) || Date.now() - m.dados.daTela < JANELA_DA_TELA;
    const fim = ultimas.slice(ultimas.findLastIndex((m) => !solta(m)) + 1);
    if (fim.length) {
      const plano = planejar(fim, c.linhas, { servidor: true });
      // A leftover screen reply that is not of this exchange: it is another exchange with the same question, and this one goes whole at the end.
      if (plano.pares && !plano.sozinhas.some((m) => m.papel === "assistant")) { await gravarPlano(q, c.id, fim, c.linhas, plano, { servidor: true }); return { id: c.id }; }
    }
    if (c.linhas.length) await q(
      `insert into mensagens (conversa, ordem, papel, texto, dados)
       select $1, coalesce((select max(ordem) from mensagens where conversa = $1), -1) + 1 + x.ordem, x.papel, x.texto, x.dados
       from jsonb_to_recordset($2::jsonb) as x(ordem int, papel text, texto text, dados jsonb)`,
      [c.id, JSON.stringify(c.linhas)],
    );
    return { id: c.id };
  });
}

// One of the person's conversations (null if not theirs), with the owning agent: the agent never changes after creation.
export async function daPessoa(banco, id, pessoa) {
  if (typeof id !== "string" || !UUID.test(id)) return null;
  const { rows } = await banco.consultar("select id, titulo, projeto, canal, modelo, esforco, conta_claude, agente, criada from conversas where id = $1 and pessoa = $2", [id.toLowerCase(), pessoa]);
  return rows[0] ? { ...rows[0], agente: rows[0].agente ?? null } : null;
}

// Rename: the title the owner wrote, of a conversation of theirs. It is marked as own: the dashboard save (which sends the
// start of the first question) no longer swaps it. 404 if the conversation is not theirs.
// `de`: only renames if the title is still that one (the pipeline swaps the card name without overwriting what the owner wrote).
export async function renomear(banco, pessoa, id, titulo, { de = null } = {}) {
  if (typeof id !== "string" || !UUID.test(id)) throw falha(400, "Conversa inválida.");
  if (typeof titulo !== "string") throw falha(400, "Título inválido.");
  const limpo = titulo.replace(/\s+/g, " ").trim();
  if (!limpo || limpo.length > MAX_TITULO || /[\u0000-\u001f\u007f]/.test(limpo)) throw falha(400, `Escreva um título de 1 a ${MAX_TITULO} caracteres.`);
  const { rows } = await banco.consultar("update conversas set titulo = $3, titulo_proprio = true where id = $1 and pessoa = $2 and ($4::text is null or titulo = $4) returning titulo", [id.toLowerCase(), pessoa, limpo, typeof de === "string" ? de : null]);
  if (!rows.length) throw falha(404, "Conversa não encontrada.");
  return { id: id.toLowerCase(), titulo: rows[0].titulo };
}

export async function ocultar(banco, pessoa, ids) {
  if (!Array.isArray(ids) || ids.length > 200 || ids.some((i) => typeof i !== "string" || !UUID.test(i))) throw falha(400, "Conversas inválidas.");
  const { rowCount } = await banco.consultar("update conversas set oculta = true where pessoa = $1 and id = any($2::uuid[])", [pessoa, ids.map((i) => i.toLowerCase())]);
  return { ocultas: rowCount };
}

// Conversation owner, for live steps and approvals: null when it does not exist yet.
export async function donaDe(banco, id) {
  if (typeof id !== "string" || !UUID.test(id)) return null;
  const { rows } = await banco.consultar("select pessoa from conversas where id = $1", [id.toLowerCase()]);
  return rows[0]?.pessoa ?? null;
}

// Window of a messenger conversation, Telegram or WhatsApp (ms): when it opened, when the next one of the same person and channel opened, and the channel (daConversaDoZap filters requests by it). null if not theirs or not from zap.
export async function janelaDoZap(banco, pessoa, id) {
  if (typeof id !== "string" || !UUID.test(id)) return null;
  const { rows } = await banco.consultar(
    `select (extract(epoch from criada) * 1000)::bigint as criada,
            (select (extract(epoch from min(o.criada)) * 1000)::bigint from conversas o where o.pessoa = c.pessoa and o.canal = c.canal and o.criada > c.criada) as proxima,
            c.canal as canal
     from conversas c where c.id = $1 and c.pessoa = $2 and c.canal in ('telegram', 'whatsapp')`,
    [id.toLowerCase(), pessoa],
  );
  return rows[0] ? { criada: Number(rows[0].criada), proxima: rows[0].proxima === null ? null : Number(rows[0].proxima), canal: rows[0].canal } : null;
}

// The last messages of a conversation, only if it belongs to the person: role and text, oldest to newest. Attachments, steps,
// screenshots and the rest of `dados` do not come out. It is what the engine sends the model when its session is gone (historico-da-conversa.mjs).
export async function historico(banco, pessoa, id, { limite = 40 } = {}) {
  if (typeof id !== "string" || !UUID.test(id) || typeof pessoa !== "string" || !pessoa) return [];
  const { rows } = await banco.consultar(
    `select m.papel, m.texto from mensagens m join conversas c on c.id = m.conversa
     where c.id = $1 and c.pessoa = $2 order by m.ordem desc limit $3`,
    [id.toLowerCase(), pessoa, Math.max(1, Math.min(200, Number(limite) || 40))],
  );
  return rows.reverse().map((r) => ({ papel: r.papel, texto: r.texto }));
}

// What the dashboard uses, bound to a database opened on demand (bancoPreguicoso): the database is only touched when there is a request.
// Claude account renamed (or removed, `para` null): the conversations on it follow the new name.
export async function trocarContaClaude(banco, de, para) {
  const { rowCount } = await banco.consultar("update conversas set conta_claude = $2 where conta_claude = $1", [de, para]);
  return rowCount ?? 0;
}

export function criarConversas(abrirBanco) {
  return {
    listar: async (pessoa, opcoes) => listar(await abrirBanco(), pessoa, opcoes),
    doProjeto: async (pessoa, projeto) => doProjeto(await abrirBanco(), pessoa, projeto),
    salvar: async (pessoa, entrada) => salvar(await abrirBanco(), pessoa, entrada),
    registrar: async (pessoa, entrada, opcoes) => registrar(await abrirBanco(), pessoa, entrada, opcoes),
    ultimasPorAgente: async (pessoa) => ultimasPorAgente(await abrirBanco(), pessoa),
    agentes: async () => agentes(await abrirBanco()),
    semana: async (pessoa, desde) => semana(await abrirBanco(), pessoa, desde),
    ocultar: async (pessoa, ids) => ocultar(await abrirBanco(), pessoa, ids),
    renomear: async (pessoa, id, titulo, opcoes) => renomear(await abrirBanco(), pessoa, id, titulo, opcoes),
    daPessoa: async (id, pessoa) => daPessoa(await abrirBanco(), id, pessoa),
    historico: async (pessoa, id, opcoes) => historico(await abrirBanco(), pessoa, id, opcoes),
    donaDe: async (id) => donaDe(await abrirBanco(), id),
    janelaDoZap: async (pessoa, id) => janelaDoZap(await abrirBanco(), pessoa, id),
    trocarContaClaude: async (de, para) => trocarContaClaude(await abrirBanco(), de, para),
  };
}
