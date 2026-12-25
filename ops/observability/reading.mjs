// The Monitor screen computations over the `turnos` table (one row per reply, migration 043). The sums are Postgres's; from here come
// numbers, names and ids. Step file names and another person's conversation do not leave: the conversation only shows to its owner.
import { ETAPAS } from "../pipeline/config.mjs";
import { TIPOS_DO_TRABALHO, trabalhoPorEtapa } from "../pipeline/time.mjs";
import { diaLocal, instanteLocal, noFuso } from "../common/timezone.mjs";

export const PERIODOS = Object.freeze([1, 7, 30]);
const DIA_MS = 86_400_000;
const MAX_FERRAMENTAS = 5, MIN_USOS = 10, MAX_FALHAS = 6, MAX_TURNOS = 5;
export const MAX_GRUPOS = 200;

export const somarDias = (dia, n) => new Date(Date.parse(`${dia}T00:00:00Z`) + n * DIA_MS).toISOString().slice(0, 10);

const RELOGIO = noFuso("en-GB", { hourCycle: "h23", hour: "2-digit", minute: "2-digit" });
/** The request instants, on the home clock. `itens` and `marcas` belong to the series (always the whole period; mark i opens item i and
 * the last closes); `de` and `ate` belong to the rest, which with `dia` speaks only of that day. The previous period, from `antes` to `antesAte`, has the same
 * size: when the last day is today, which has not ended, it also stops at this clock time, otherwise every morning would look like a drop. */
export function janela({ periodo, dia = null, agora }) {
  const hoje = diaLocal(agora), amanha = instanteLocal(somarDias(hoje, 1));
  const itens = periodo === 1 ? Array.from({ length: 24 }, (_, hora) => ({ hora })) : Array.from({ length: periodo }, (_, i) => ({ dia: somarDias(hoje, i + 1 - periodo) }));
  const marcas = [...itens.map((i) => (periodo === 1 ? instanteLocal(hoje, `${String(i.hora).padStart(2, "0")}:00`) : instanteLocal(i.dia))), amanha];
  const dias = dia ? 1 : periodo, ultimo = dia ?? hoje, primeiro = somarDias(ultimo, 1 - dias), de = instanteLocal(primeiro);
  return {
    itens, marcas, de, ate: instanteLocal(somarDias(ultimo, 1)), antes: instanteLocal(somarDias(primeiro, -dias)),
    antesAte: ultimo === hoje ? instanteLocal(somarDias(primeiro, -1), RELOGIO.format(new Date(agora))) + (agora % 60_000) : de,
  };
}

const RESPOSTA = "t.canal in ('painel', 'telegram', 'whatsapp', 'rotina')";
const ESPERADA = "t.canal in ('painel', 'telegram', 'whatsapp') and t.resultado = 'ok'";
const SOMAS = `count(*) filter (where ${RESPOSTA})::int as n,
  count(*) filter (where ${RESPOSTA} and t.resultado = 'falhou')::int as falhas,
  percentile_cont(0.5) within group (order by t.duracao_ms) filter (where ${ESPERADA}) as tempo,
  percentile_cont(0.9) within group (order by t.duracao_ms) filter (where ${ESPERADA}) as p90,
  sum(t.custo)::float8 as custo,
  coalesce(sum(coalesce(t.entrada, 0) + coalesce(t.saida, 0) + coalesce(t.cache_lido, 0) + coalesce(t.cache_escrito, 0)), 0)::float8 as tokens`;
// $1 and $2: the interval; $3: the agent, or null for all.
const NO_PEDIDO = "t.quando >= $1::timestamptz and t.quando < $2::timestamptz and ($3::text is null or t.agente = $3)";
// The conversation vanishes for whoever does not own it, and also the deleted one: there is nothing to open.
const conversaDe = (eu) => `left join conversas c on c.id = t.conversa and c.pessoa = ${eu} and not c.oculta`;

const iso = (ms) => new Date(ms).toISOString();
const inteiro = (v) => (v === null ? null : Math.round(v));
const numeros = (r) => ({ n: r.n, falhas: r.falhas, tempo: inteiro(r.tempo), custo: r.custo, tokens: r.tokens });
const comP90 = ({ n, falhas, tempo, ...resto }, r) => ({ n, falhas, tempo, p90: inteiro(r.p90), ...resto });
const conversa = (r) => ({ conversa: r.conversa ?? null, titulo: r.titulo || null });

async function totais(banco, { de, ate, antes, antesAte }, agente) {
  const { rows } = await banco.consultar(`select p.atual, (select min(quando) from turnos) as inicio, ${SOMAS}
    from (values (true, $1::timestamptz, $2::timestamptz), (false, $4::timestamptz, $5::timestamptz)) p (atual, de, ate)
    left join turnos t on t.quando >= p.de and t.quando < p.ate and ($3::text is null or t.agente = $3)
    group by p.atual order by p.atual desc`, [iso(de), iso(ate), agente, iso(antes), iso(antesAte)]);
  const [atual, anterior] = rows, inicio = atual.inicio;
  return {
    inicio: inicio?.toISOString() ?? null,
    total: comP90(numeros(atual), atual),
    anterior: anterior.n && inicio.getTime() <= antes ? comP90(numeros(anterior), anterior) : null,
  };
}

async function serie(banco, { itens, marcas }, agente) {
  const { rows } = await banco.consultar(`select width_bucket(t.quando, $4::timestamptz[]) as i, ${SOMAS} from turnos t where ${NO_PEDIDO} group by 1`,
    [iso(marcas[0]), iso(marcas.at(-1)), agente, marcas.slice(0, -1).map(iso)]);
  const por = new Map(rows.map((r) => [r.i - 1, numeros(r)]));
  return itens.map((item, i) => ({ ...item, ...(por.get(i) ?? { n: 0, falhas: 0, tempo: null, custo: 0, tokens: 0 }) }));
}

async function porAgente(banco, { de, ate }, agente) {
  const { rows } = await banco.consultar(`select t.agente as id, ${SOMAS} from turnos t where ${NO_PEDIDO} group by 1 order by n desc, tokens desc, 1`, [iso(de), iso(ate), agente]);
  return rows.map((r) => ({ id: r.id, ...numeros(r) }));
}

async function ferramentas(banco, { de, ate }, agente) {
  const { rows } = await banco.consultar(`select f.nome, sum(f.n)::int as n, sum(f.erros)::int as erros
    from turnos t cross join lateral jsonb_to_recordset(t.ferramentas) f (nome text, n int, erros int)
    where ${NO_PEDIDO} and t.ferramentas <> '[]' group by 1 having sum(f.n) >= ${MIN_USOS} and sum(f.erros) >= 1
    order by sum(f.erros)::float8 / sum(f.n) desc, 3 desc, 1 limit ${MAX_FERRAMENTAS}`, [iso(de), iso(ate), agente]);
  return rows;
}

async function falhas(banco, { de, ate }, agente, eu) {
  const { rows } = await banco.consultar(`with g as (
      select t.agente, coalesce(t.motivo, 'outro') as motivo, count(*)::int as n, (array_agg(t.id order by t.quando desc, t.id desc))[1] as id
      from turnos t where ${NO_PEDIDO} and ${RESPOSTA} and t.resultado = 'falhou' group by 1, 2 order by 3 desc, max(t.quando) desc limit ${MAX_FALHAS})
    select g.*, t.quando, c.id as conversa, c.titulo from g join turnos t on t.id = g.id ${conversaDe("$4")} order by g.n desc, t.quando desc, g.agente, g.motivo`, [iso(de), iso(ate), agente, eu]);
  return rows.map((r) => ({ agente: r.agente, motivo: r.motivo, n: r.n, ultimo: { id: Number(r.id), quando: r.quando.toISOString(), ...conversa(r) } }));
}

// The diary of cards that closed some stage in the interval. From the event data, only what the computation uses: never the question text.
async function fabrica(banco, { de, ate }, agente) {
  const { rows } = await banco.consultar(`select e.card, e.tipo, e.quando, jsonb_build_object('etapa', e.dados->'etapa', 'ms', e.dados->'ms', 'id', e.dados->'id') as dados
    from esteira_eventos e where e.tipo = any($4) and e.quando < $2::timestamptz and e.card in (
      select g.card from esteira_eventos g join esteira_cards k on k.numero = g.card
      where g.tipo = 'gasto' and g.quando >= $1::timestamptz and g.quando < $2::timestamptz and ($3::text is null or k.agente = $3))
    order by e.card, e.id`, [iso(de), iso(ate), agente, TIPOS_DO_TRABALHO]);
  const cards = Map.groupBy(rows, (r) => r.card), porEtapa = new Map();
  let quantos = 0;
  for (const eventos of cards.values()) {
    const gasto = Object.entries(trabalhoPorEtapa(eventos, { de, ate }));
    if (gasto.length) quantos += 1;
    for (const [etapa, ms] of gasto) porEtapa.set(etapa, [...(porEtapa.get(etapa) ?? []), ms]);
  }
  if (!quantos) return null;
  return { cards: quantos, etapas: ETAPAS.filter((e) => porEtapa.has(e)).map((etapa) => ({ etapa, ms: Math.round(porEtapa.get(etapa).reduce((s, x) => s + x, 0) / porEtapa.get(etapa).length) })) };
}

/** Everything of GET /api/monitor that comes from the database. `eu`: who asks. */
export async function resumoDoPeriodo(banco, { janela: j, agente = null, eu }) {
  const [t, s, a, fe, fa, fb] = await Promise.all([totais(banco, j, agente), serie(banco, j, agente), porAgente(banco, j, agente), ferramentas(banco, j, agente), falhas(banco, j, agente, eu), fabrica(banco, j, agente)]);
  return { ...t, serie: s, agentes: a, ferramentas: fe, falhas: fa, fabrica: fb };
}

/** One row, with the step file name (`sessao`), which does not leave the server. null: does not exist. */
export async function umTurno(banco, { id, eu }) {
  const { rows: [r] } = await banco.consultar(`select t.id, t.quando, t.agente, t.motivo, t.resultado, t.duracao_ms, t.erro, t.sessao, c.id as conversa, c.titulo from turnos t ${conversaDe("$2")} where t.id = $1`, [id, eu]);
  return r ? { id: Number(r.id), quando: r.quando.toISOString(), agente: r.agente, motivo: r.motivo, resultado: r.resultado, duracao: r.duracao_ms, erro: r.erro, sessao: r.sessao, ...conversa(r) } : null;
}

// ---- the error list ----
// Groups with how many, from when to when, the last ids and the newest one's conversation. `total`: the sum of `n` of all, also those the limit cut.
const PONTAS = `min(t.quando) as primeira, max(t.quando) as ultima, (array_agg(t.id order by t.quando desc, t.id desc))[1:${MAX_TURNOS}] as turnos`;
async function grupos(banco, { de, ate }, agente, eu, { colunas, soma, origem, onde }) {
  const { rows } = await banco.consultar(`with g as (select ${colunas}, ${soma}::int as n, ${PONTAS}, (sum(${soma}) over ())::int as total
      from ${origem} where ${NO_PEDIDO} and ${onde} group by ${colunas.split(", ").map((_, i) => i + 1).join(", ")} order by ultima desc limit ${MAX_GRUPOS})
    select g.*, c.id as conversa from g join turnos t on t.id = g.turnos[1] ${conversaDe("$4")} order by g.ultima desc, g.turnos[1] desc, g.n desc`, [iso(de), iso(ate), agente, eu]);
  return { total: rows[0]?.total ?? 0, grupos: rows.map(({ total, turnos, primeira, ultima, conversa: c, n, ...chave }) => ({ ...chave, n, primeira: primeira.toISOString(), ultima: ultima.toISOString(), turnos: turnos.map(Number), conversa: c })) };
}

/** The failed replies. The `sistema` channel nobody asked for, and a known routine's failure belongs to the routine (falhasDeRotina). */
export async function errosDeResposta(banco, { janela: j, agente = null, eu }) {
  const r = await grupos(banco, j, agente, eu, { colunas: "t.agente, t.canal, t.motivo, t.erro", soma: "count(*)", origem: "turnos t", onde: "t.resultado = 'falhou' and t.canal <> 'sistema' and not (t.canal = 'rotina' and t.rotina is not null)" });
  return { ...r, grupos: r.grupos.map((g) => ({ ...g, motivo: g.motivo ?? "outro" })) };
}
export const errosDeFerramenta = (banco, { janela: j, agente = null, eu }) => grupos(banco, j, agente, eu, { colunas: "t.agente, f.nome", soma: "sum(f.erros)", origem: "turnos t cross join lateral jsonb_to_recordset(t.ferramentas) f (nome text, erros int)", onde: "t.ferramentas <> '[]' and f.erros > 0" });

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** The failed routine replies, oldest to newest (`erraram`: the tools with errors in them), and which of the `conversas` (those of crons.log) belong to the asker.
 * The row's `conversa` is used to match with the log, and may be another person's: only those in `minhas` go to the screen. */
export async function falhasDeRotina(banco, { janela: { de, ate }, eu, conversas = [] }) {
  const { rows } = await banco.consultar("select t.id, t.rotina, t.agente, t.motivo, t.erro, t.quando, t.duracao_ms, t.conversa, array(select f.nome from jsonb_to_recordset(t.ferramentas) f (nome text, erros int) where f.erros > 0) as erraram from turnos t where t.quando >= $1::timestamptz and t.quando < $2::timestamptz and t.canal = 'rotina' and t.rotina is not null and t.resultado = 'falhou' order by t.quando, t.id", [iso(de), iso(ate)]);
  const linhas = rows.map((r) => ({ id: Number(r.id), rotina: r.rotina, agente: r.agente, motivo: r.motivo ?? "outro", erro: r.erro, quando: r.quando.getTime(), ate: r.quando.getTime() + (r.duracao_ms ?? 0), conversa: r.conversa, erraram: r.erraram }));
  const ids = [...new Set([...conversas.filter((c) => UUID.test(c)).map((c) => c.toLowerCase()), ...linhas.map((l) => l.conversa).filter(Boolean)])];
  const minhas = ids.length ? (await banco.consultar("select id from conversas where id = any($1::uuid[]) and pessoa = $2 and not oculta", [ids, eu])).rows.map((r) => r.id) : [];
  return { linhas, minhas: new Set(minhas) };
}

// The slack between writing the log and writing the reply.
const FOLGA_MS = 60_000;
/** From the error log (estado/erros-*.log), the indexes of lines already shown by a failed reply, by the spending cap
 * or by a tool with error of the same person. `casos`: [{ tipo, pessoa, nome (tool label), de, ate }]. */
export async function coberturaDosErros(banco, casos) {
  if (!casos.length) return new Set();
  const nomes = [...new Set(casos.filter((c) => c.tipo === "ferramenta").map((c) => c.nome))];
  // A single read, of those that failed or erred in one of these tools; the matching is here, without a search per log line.
  const { rows } = await banco.consultar(`select t.pessoa, t.canal, t.motivo, t.resultado = 'falhou' as falhou, t.quando, t.duracao_ms, f.nomes
    from turnos t left join lateral (select array_agg(x.nome) as nomes from jsonb_to_recordset(t.ferramentas) x (nome text, erros int) where x.erros > 0 and x.nome = any($3)) f on cardinality($3::text[]) > 0
    where t.quando >= $1::timestamptz - interval '1 day' and t.quando < $2::timestamptz and t.pessoa = any($4) and (t.resultado = 'falhou' or f.nomes is not null)`,
  [iso(Math.min(...casos.map((c) => c.de))), iso(Math.max(...casos.map((c) => c.ate)) + FOLGA_MS), nomes, [...new Set(casos.map((c) => c.pessoa))]]);
  const daPessoa = Map.groupBy(rows.map((r) => ({ ...r, quando: r.quando.getTime(), fim: r.quando.getTime() + (r.duracao_ms ?? 0) })), (r) => r.pessoa);
  const coberto = (c) => (daPessoa.get(c.pessoa) ?? []).some((r) => {
    if (c.tipo === "teto") return r.motivo === "teto" && r.canal !== "sistema" && r.quando >= c.de && r.quando < c.ate;
    if (r.quando > c.ate + FOLGA_MS || r.fim < c.de - FOLGA_MS) return false;
    return c.tipo === "resposta" ? r.falhou && r.canal === "painel" : Boolean(r.nomes?.includes(c.nome));
  });
  return new Set(casos.flatMap((c, i) => (coberto(c) ? [i] : [])));
}
