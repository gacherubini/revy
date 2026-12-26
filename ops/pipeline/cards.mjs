// Developer pipeline cards and the event log (tables esteira_cards and esteira_eventos).
// Every function receives the `banco` (ops/common/database.mjs) first.

const CAMPOS = {
  agente: "agente", pessoa: "pessoa", repo: "repo", projeto: "projeto", conta: "conta", modelo: "modelo", esforco: "esforco", titulo: "titulo", pedido: "pedido",
  tipo: "tipo", tamanho: "tamanho", tela: "tela", nivel: "nivel", nivelMinimo: "nivel_minimo", estado: "estado", motivo: "motivo", etapa: "etapa",
  volta: "volta", semProgresso: "sem_progresso", subcard: "subcard", falhas: "falhas",
  sessao: "sessao", despacho: "despacho", pid: "pid", retomarEm: "retomar_em", retomar: "retomar",
  branch: "branch", pr: "pr", fim: "fim", limpoEm: "limpo_em", ordem: "ordem", exigePlano: "exige_plano",
};
const JSON_COLS = new Set(["falhas"]);

const card = (r) => r && ({
  numero: Number(r.numero), agente: r.agente, pessoa: r.pessoa, repo: r.repo, projeto: r.projeto, conta: r.conta, modelo: r.modelo, esforco: r.esforco,
  titulo: r.titulo, pedido: r.pedido, tipo: r.tipo, tamanho: r.tamanho, tela: r.tela, nivel: r.nivel, nivelMinimo: r.nivel_minimo, estado: r.estado,
  motivo: r.motivo, etapa: r.etapa, volta: r.volta, semProgresso: r.sem_progresso, subcard: r.subcard,
  falhas: r.falhas, conversa: r.conversa, origem: r.origem, ordem: r.ordem, exigePlano: r.exige_plano, sessao: r.sessao, despacho: r.despacho, pid: r.pid,
  retomarEm: r.retomar_em, retomar: r.retomar, branch: r.branch, pr: r.pr,
  criado: r.criado, atualizado: r.atualizado, fim: r.fim, limpoEm: r.limpo_em,
});

const um = async (banco, sql, valores) => card((await banco.consultar(sql, valores)).rows[0] ?? null);

// `origem`: the chat conversation the card was born in; without it, the card is its own conversation, as always. `nivel`: the requested mode.
// `exigePlano`: true on a card the chat created, until the owner approves the plan. `marca`: who asked for it, in the `origem` event. Goes in the same command:
// without it the routine cap and the redone turn do not count the card, so either both stay or neither.
export const criarCard = (banco, { agente, pessoa, repo = null, projeto = null, conta = null, modelo = null, esforco = null, titulo, pedido, conversa, despacho = null, origem = null, nivel = null, exigePlano = null, marca = null }) =>
  um(banco, `${marca ? "with novo as (" : ""}insert into esteira_cards (agente, pessoa, repo, projeto, conta, modelo, esforco, titulo, pedido, conversa, despacho, origem, nivel, exige_plano)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) returning *${marca ? `),
             marcado as (insert into esteira_eventos (card, tipo, dados) select numero, 'origem', $15 from novo) select * from novo` : ""}`,
    [agente, pessoa, repo, projeto, conta, modelo, esforco, titulo, pedido, conversa, despacho, origem, nivel, exigePlano, ...(marca ? [JSON.stringify(marca)] : [])]);

/** Born from a request to the tasks chat, on screen, on Telegram (without `origem`) or by a routine. The screen one has both null. */
export const nasceuNoChat = (c) => c?.exigePlano != null || Boolean(c?.origem);

// The cards born in a chat conversation, in creation order.
export const cardsDaOrigem = async (banco, origem, { pessoa } = {}) =>
  (await banco.consultar("select * from esteira_cards where origem = $1 and ($2::text is null or pessoa = $2) order by numero", [origem, pessoa ?? null])).rows.map(card);

// This person's card that last entered main in each repo: Map from the lowercased repo to the number.
export async function ultimosNaMain(banco, repos, { pessoa }) {
  const lista = [...new Set(repos.filter(Boolean).map((r) => r.toLowerCase()))];
  if (!lista.length) return new Map();
  const { rows } = await banco.consultar(
    `select distinct on (lower(c.repo)) lower(c.repo) as repo, c.numero from esteira_cards c join esteira_eventos e on e.card = c.numero
     where lower(c.repo) = any($1::text[]) and c.pessoa = $2 and e.tipo in ('entrou', 'main') order by lower(c.repo), e.id desc`, [lista, pessoa]);
  return new Map(rows.map((r) => [r.repo, Number(r.numero)]));
}

// Repos of the agent's cards, without repeats, from the newest card to the oldest.
export async function reposUsados(banco, { agente, limite = 8 }) {
  const { rows } = await banco.consultar(
    `select repo from esteira_cards where agente = $1 and repo is not null
     group by repo order by max(numero) desc limit $2`, [agente, limite]);
  return rows.map((r) => r.repo);
}

export const lerCard = (banco, numero) => um(banco, "select * from esteira_cards where numero = $1", [numero]);

export const cardDaConversa = (banco, conversa) => um(banco, "select * from esteira_cards where conversa = $1", [conversa]);

// The card's place in the queue: the one someone chose, or its number.
export const lugarNaFila = (c) => c.ordem ?? c.numero;
const NA_ORDEM = "coalesce(ordem, numero), numero";
// `fila`: in the order the queue moves, not by number.
// `marca`: each card carries `marca`, how many events it has and the last one. If the mark changed, the log changed (even in an undone reply).
export async function listarCards(banco, { agente, estados, marca = false, fila = false } = {}) {
  const onde = [];
  const valores = [];
  if (agente) { valores.push(agente); onde.push(`agente = $${valores.length}`); }
  if (estados?.length) { valores.push(estados); onde.push(`estado = any($${valores.length})`); }
  const filtro = onde.length ? `where ${onde.join(" and ")}` : "";
  if (!marca) return (await banco.consultar(`select * from esteira_cards ${filtro} order by ${fila ? NA_ORDEM : "numero"}`, valores)).rows.map(card);
  const { rows } = await banco.consultar(
    `select c.*, m.marca from (select * from esteira_cards ${filtro}) c
     left join (select card, count(*) || ':' || max(id) as marca from esteira_eventos group by card) m on m.card = c.numero order by c.numero`, valores);
  return rows.map((r) => ({ ...card(r), marca: r.marca ?? null }));
}

// With `despacho`, only writes if the run still owns the card (decision 29); otherwise returns null and nothing changes.
// With `de` (list of states), only writes if the card is still in one of them: the guard for whoever takes the card without dispatch.
// With `nivelDe` (a read card), only writes if the level and minimum are still its own: the owner's swap, the Grill close and the sensitive
// file lock write the level at the same time, and whoever read earlier reads again.
export async function mudar(banco, numero, campos, opcoes = {}) {
  return (await mudarComAntes(banco, numero, campos, opcoes))?.depois ?? null;
}

// The same mudar, but also returns the previous state ({ antes, depois }, or null if nothing was written). The old state comes in the
// same statement (CTE that locks the row), never from an earlier read: whoever announces the entry into pr-pronta/travou cannot
// see a state another run has already changed.
// `fatos`: the card born in a chat conversation that entered a state waiting for the owner (plan, PR ready, stuck) gets, in the same
// statement, the `fato` event that becomes the notice there (tasks.mjs). Together with the state, it is never missing nor sent twice, even crashing midway.
export const VIRA_FATO = Object.freeze(["spec-para-aprovar", "pr-pronta", "travou"]);
export async function mudarComAntes(banco, numero, campos, { despacho, de, nivelDe, fatos = false } = {}) {
  const sets = [];
  const valores = [numero];
  for (const [k, v] of Object.entries(campos ?? {})) {
    const coluna = CAMPOS[k];
    if (!coluna) throw new Error(`campo do card desconhecido: ${k}`);
    valores.push(JSON_COLS.has(k) ? JSON.stringify(v) : v);
    sets.push(`${coluna} = $${valores.length}`);
  }
  sets.push("atualizado = now()");
  if ((campos?.estado === "feito" || campos?.estado === "cancelado") && campos.fim === undefined) sets.push("fim = now()");
  let onde = "esteira_cards.numero = $1";
  if (despacho !== undefined) { valores.push(despacho); onde += ` and esteira_cards.despacho = $${valores.length}`; }
  if (de !== undefined) { valores.push(de); onde += ` and esteira_cards.estado = any($${valores.length})`; }
  if (nivelDe) {
    valores.push(nivelDe.nivel, nivelDe.nivelMinimo);
    onde += ` and esteira_cards.nivel is not distinct from $${valores.length - 1} and esteira_cards.nivel_minimo is not distinct from $${valores.length}`;
  }
  const troca = `update esteira_cards set ${sets.join(", ")} from velho where ${onde} returning esteira_cards.*, velho.estado as estado_antes`;
  const velho = "with velho as (select estado from esteira_cards where numero = $1 for update)";
  const comFato = fatos && VIRA_FATO.includes(campos?.estado);
  const { rows } = await banco.consultar(!comFato ? `${velho} ${troca}` : `${velho}, novo as (${troca}),
     fato as (insert into esteira_eventos (card, tipo, dados) select numero, 'fato', jsonb_build_object('estado', estado, 'motivo', motivo, 'pr', pr)
              from novo where origem is not null and estado <> estado_antes)
     select * from novo`, valores);
  if (!rows[0]) return null;
  return { antes: rows[0].estado_antes, depois: card(rows[0]) };
}

// false only when the unique index of `resposta` refuses the second answer to the same question.
export async function evento(banco, numero, tipo, dados = {}) {
  const r = await banco.consultar(
    "insert into esteira_eventos (card, tipo, dados) values ($1, $2, $3) on conflict do nothing returning id",
    [numero, tipo, JSON.stringify(dados)]);
  return r.rows.length === 1;
}

// The saved answer that reached nobody (the stage did not reopen for lack of a slot) goes, so it can be sent again.
export async function desfazerResposta(banco, numero, id) {
  await banco.consultar("delete from esteira_eventos where card = $1 and tipo = 'resposta' and dados->>'id' = $2", [numero, id]);
}

const doEvento = (r) => ({ id: Number(r.id), card: Number(r.card), quando: r.quando, tipo: r.tipo, dados: r.dados });
export async function eventos(banco, numero, { desde = 0 } = {}) {
  const { rows } = await banco.consultar("select * from esteira_eventos where card = $1 and id > $2 order by id", [numero, desde]);
  return rows.map(doEvento);
}

// What weighs in an event and no list uses: the test output, the QA and Review texts, the worktree snapshot.
const PESADOS = ["saida", "itens", "achados", "daSeguranca", "criterios", "foto", "comando", "perguntas", "respostas", "texto"];
// The events of several cards in a single query, without the heavy fields: Map from card number to its list (there is always one).
// `tipos` applies to `numeros`; of the `soNivel` cards only `nivel` events come. `manter`: heavy fields the caller uses.
export async function eventosDosCards(banco, numeros, tipos, { soNivel = [], manter = [] } = {}) {
  const mapa = new Map([...numeros, ...soNivel].map((n) => [n, []]));
  if (!mapa.size) return mapa;
  const { rows } = await banco.consultar(
    `select id, card, quando, tipo, dados - $3::text[] as dados from esteira_eventos
     where (card = any($1::bigint[]) and tipo = any($2::text[])) or (card = any($4::bigint[]) and tipo = 'nivel') order by id`, [numeros, tipos, PESADOS.filter((c) => !manter.includes(c)), soNivel]);
  for (const r of rows) mapa.get(Number(r.card))?.push(doEvento(r));
  return mapa;
}

// The last cards that reached the PR (or delivered without one), from the oldest to the newest: the history the time comes from (time.mjs).
export async function cardsTerminados(banco, limite = 200) {
  const { rows } = await banco.consultar(
    `select * from (select * from esteira_cards c where exists (select 1 from esteira_eventos e where e.card = c.numero and e.tipo in ('pr', 'feito'))
     order by numero desc limit $1) t order by numero`, [limite]);
  return rows.map(card);
}

// Stopped cards with an unanswered owner message: a `mensagem` event with an id no `respondida` cites.
export async function comMensagemPendente(banco, estados) {
  const { rows } = await banco.consultar(
    `select * from esteira_cards c where estado = any($1) and limpo_em is null and exists (
       select 1 from esteira_eventos m where m.card = c.numero and m.tipo = 'mensagem' and m.dados->>'id' is not null and not exists (
         select 1 from esteira_eventos r where r.card = c.numero and r.tipo = 'respondida' and r.dados->'ids' ? (m.dados->>'id')))
     order by numero`, [estados]);
  return rows.map(card);
}

// Cards that entered main in the last 7 days, with the commit saved and without a later `no-ar`: they wait for the deploy.
// A `no-ar` with `entrou` covers only that `entrou`; without `entrou` it covers the ones before it.
export async function esperandoDeploy(banco, agora, dias = 7) {
  const desde = new Date((agora instanceof Date ? agora.getTime() : Number(agora)) - dias * 86_400_000);
  const { rows } = await banco.consultar(
    `select e.id, e.card, e.quando, e.dados from esteira_eventos e
     where e.tipo = 'entrou' and e.dados->>'commit' is not null and e.quando > $1
       and not exists (select 1 from esteira_eventos n where n.card = e.card and n.tipo = 'no-ar' and n.id > e.id
                       and (n.dados->>'entrou' is null or n.dados->>'entrou' = e.id::text))
     order by e.id`, [desde]);
  const saida = [];
  for (const r of rows) {
    const c = await lerCard(banco, Number(r.card));
    if (c) saida.push({ card: c, entrou: { id: Number(r.id), quando: r.quando, commit: r.dados.commit, repo: r.dados.repo ?? null, por: r.dados.por ?? null } });
  }
  return saida;
}

export const proximoNaFila = (banco, agora) =>
  um(banco, `select * from esteira_cards where estado = 'na-fila' and (retomar_em is null or retomar_em <= $1)
             order by ${NA_ORDEM} limit 1`, [agora]);

export async function vencidosParaLimpar(banco, agora, dias = 7) {
  const { rows } = await banco.consultar(
    `select * from esteira_cards where estado in ('feito', 'cancelado') and limpo_em is null
       and fim < $1::timestamptz - make_interval(days => $2) order by numero`, [agora, dias]);
  return rows.map(card);
}
