// Personal WhatsApp conversations in the database. The data is only reached through `guardaDe(banco, pessoa)`: the person goes in once,
// pinned by whoever opens (the service or the MCP, never the model), and every query filters by them and by the number connected now.
import { GUARDA_MS, pessoaValida } from "./common.mjs";
import { ehGrupo, ehLid, numeroDe, numeroLegivel } from "./messages.mjs";

const LOTE = 500;
// Search without accent or case, the same on both sides.
const COM = "áàâãäéèêëíìîïóòôõöúùûüçñ", SEM = "aaaaaeeeeiiiiooooouuuucn";
const raso = (sql) => `translate(lower(${sql}), '${COM}', '${SEM}')`;
const molde = (t) => `%${String(t).replace(/[\\%_]/g, "\\$&")}%`;

// `nome` is the contact list one (or the group subject); the nickname is what the other person wrote in their profile and comes with ~.
export function nomeDe({ id, nome, apelido }) {
  if (nome) return nome;
  if (apelido) return `~${apelido}`;
  const n = numeroDe(id);
  return n ? numeroLegivel(n) : ehGrupo(id) ? "Grupo sem nome" : "Contato sem número";
}

export function guardaDe(banco, pessoa, { agora = Date.now } = {}) {
  if (!pessoaValida(pessoa)) throw new Error("pessoa inválida");
  const q = (sql, v) => banco.consultar(sql, v);
  const corte = () => new Date(agora() - GUARDA_MS);
  const conta = async () => (await q("select conta from whatsapp_pessoal_contas where pessoa = $1", [pessoa])).rows[0]?.conta ?? null;

  // --- writing: only the service calls, with the number of the open session ---
  const lids = new Map();

  // A conversation stored by lid (id without number) moves to the number when it appears.
  async function juntar(num, id, lid) {
    if (!lid || ehLid(id) || ehGrupo(id) || lids.get(`${num} ${lid}`) === id) return;
    await banco.transacao(async (t) => {
      await t(`insert into whatsapp_pessoal_contatos as c (pessoa, conta, id, lid, nome, apelido)
        select $1, $2, $3, $4, v.nome, v.apelido from (select 1) u left join whatsapp_pessoal_contatos v on v.pessoa = $1 and v.conta = $2 and v.id = $4
        on conflict (pessoa, conta, id) do update set lid = excluded.lid, nome = coalesce(c.nome, excluded.nome), apelido = coalesce(c.apelido, excluded.apelido)`, [pessoa, num, id, lid]);
      // The same lid on two numbers (the person changed number): the last one counts.
      await t("update whatsapp_pessoal_contatos set lid = null where pessoa = $1 and conta = $2 and lid = $4 and id <> $3", [pessoa, num, id, lid]);
      await t(`insert into whatsapp_pessoal_conversas as c (pessoa, conta, id, nome, temporaria)
        select pessoa, conta, $3, nome, temporaria from whatsapp_pessoal_conversas where pessoa = $1 and conta = $2 and id = $4
        on conflict (pessoa, conta, id) do update set temporaria = greatest(c.temporaria, excluded.temporaria)`, [pessoa, num, id, lid]);
      await t(`insert into whatsapp_pessoal_mensagens (pessoa, conta, conversa, id, de_mim, autor, apelido, quando, tipo, texto, midia)
        select pessoa, conta, $3, id, de_mim, autor, apelido, quando, tipo, texto, midia from whatsapp_pessoal_mensagens where pessoa = $1 and conta = $2 and conversa = $4
        on conflict do nothing`, [pessoa, num, id, lid]);
      await t("update whatsapp_pessoal_mensagens set autor = $3 where pessoa = $1 and conta = $2 and autor = $4", [pessoa, num, id, lid]);
      await t("delete from whatsapp_pessoal_mensagens where pessoa = $1 and conta = $2 and conversa = $3", [pessoa, num, lid]);
      await t("delete from whatsapp_pessoal_conversas where pessoa = $1 and conta = $2 and id = $3", [pessoa, num, lid]);
      await t("delete from whatsapp_pessoal_contatos where pessoa = $1 and conta = $2 and id = $3", [pessoa, num, lid]);
    });
    lids.set(`${num} ${lid}`, id);
  }

  // The id the peer is stored under: the number when known, otherwise the lid.
  async function idDoPar(num, p) {
    if (!p) return null;
    if (p.lid) await juntar(num, p.id, p.lid);
    if (!ehLid(p.id)) return p.id;
    const chave = `${num} ${p.id}`;
    if (!lids.has(chave)) {
      const { rows } = await q("select id from whatsapp_pessoal_contatos where pessoa = $1 and conta = $2 and lid = $3", [pessoa, num, p.id]);
      if (!rows[0]) return p.id;
      lids.set(chave, rows[0].id);
    }
    return lids.get(chave);
  }

  async function guardarContatos(num, lista) {
    for (const c of lista) {
      if (!c.par || ehGrupo(c.par.id)) continue;
      const id = await idDoPar(num, c.par);
      if (!c.nome && !c.apelido) continue;
      await q(`insert into whatsapp_pessoal_contatos as c (pessoa, conta, id, nome, apelido) values ($1, $2, $3, $4, $5)
        on conflict (pessoa, conta, id) do update set nome = coalesce(excluded.nome, c.nome), apelido = coalesce(excluded.apelido, c.apelido)`, [pessoa, num, id, c.nome ?? null, c.apelido ?? null]);
    }
  }

  // `nome` only for groups: a person's name lives in the contact. `temporaria` undefined leaves it alone.
  async function guardarConversa(num, { par: p, nome = null, temporaria }) {
    const id = await idDoPar(num, p);
    if (!id) return;
    await q(`insert into whatsapp_pessoal_conversas as c (pessoa, conta, id, nome, temporaria) values ($1, $2, $3, $4, coalesce($5::integer, 0))
      on conflict (pessoa, conta, id) do update set nome = coalesce(excluded.nome, c.nome), temporaria = coalesce($5::integer, c.temporaria)`, [pessoa, num, id, ehGrupo(id) ? nome : null, temporaria ?? null]);
  }

  // Stores what is within 90 days and outside disappearing conversations. Returns how many went in.
  async function guardarMensagens(num, lista) {
    const limite = corte().getTime(), teto = agora();
    const prontas = [], conversas = new Set(), apelidos = new Map();
    for (const m of lista) {
      if (!m || m.quando < limite) continue;
      const conversa = await idDoPar(num, m.conversa), autor = m.grupo ? await idDoPar(num, m.autor) : m.deMim ? null : conversa;
      conversas.add(conversa);
      if (autor && m.apelido) apelidos.set(autor, m.apelido);
      prontas.push({ conversa, id: m.id, de_mim: m.deMim, autor, apelido: m.apelido, quando: new Date(Math.min(m.quando, teto)).toISOString(), tipo: m.tipo, texto: m.texto, midia: m.midia ?? null });
    }
    if (!prontas.length) return 0;
    const ids = [...conversas];
    await q("insert into whatsapp_pessoal_conversas (pessoa, conta, id) select $1, $2, unnest($3::text[]) on conflict do nothing", [pessoa, num, ids]);
    const somem = new Set((await q("select id from whatsapp_pessoal_conversas where pessoa = $1 and conta = $2 and id = any($3) and temporaria > 0", [pessoa, num, ids])).rows.map((r) => r.id));
    let entraram = 0;
    const vivas = prontas.filter((m) => !somem.has(m.conversa));
    for (let i = 0; i < vivas.length; i += LOTE) {
      // A repeated id does not rewrite: whoever reuses a message id does not change its text.
      entraram += (await q(`insert into whatsapp_pessoal_mensagens (pessoa, conta, conversa, id, de_mim, autor, apelido, quando, tipo, texto, midia)
        select $1, $2, x.conversa, x.id, x.de_mim, x.autor, x.apelido, x.quando, x.tipo, x.texto, x.midia
        from jsonb_to_recordset($3::jsonb) as x(conversa text, id text, de_mim boolean, autor text, apelido text, quando timestamptz, tipo text, texto text, midia jsonb)
        on conflict do nothing`, [pessoa, num, JSON.stringify(vivas.slice(i, i + LOTE))])).rowCount;
    }
    await guardarContatos(num, [...apelidos].map(([id, apelido]) => ({ par: { id, lid: null }, apelido })));
    return entraram;
  }

  // Deleted or edited on the other side. In a two-person conversation only touches a message of whoever asked; in a group the
  // admin deletes anyone's, and editing is only the author's.
  async function mudarMensagem(num, m) {
    const conversa = await idDoPar(num, m.conversa), autor = await idDoPar(num, m.autor);
    const alvo = [pessoa, num, conversa, m.id];
    if (m.acao === "apagar") {
      if (ehGrupo(conversa)) return (await q("delete from whatsapp_pessoal_mensagens where pessoa = $1 and conta = $2 and conversa = $3 and id = $4", alvo)).rowCount;
      return (await q("delete from whatsapp_pessoal_mensagens where pessoa = $1 and conta = $2 and conversa = $3 and id = $4 and de_mim = $5", [...alvo, m.deMim])).rowCount;
    }
    // An edited one becomes another message: the previous audio key no longer applies.
    return (await q("update whatsapp_pessoal_mensagens set texto = $5, midia = null where pessoa = $1 and conta = $2 and conversa = $3 and id = $4 and de_mim = $6 and ($6 or $7::text is null or autor = $7)",
      [...alvo, m.texto, m.deMim, ehGrupo(conversa) ? autor ?? "" : null])).rowCount;
  }
  // Deleted "for me" on the phone: vanishes here too.
  async function apagarMensagens(num, p, ids) {
    const conversa = await idDoPar(num, p);
    if (conversa) await q("delete from whatsapp_pessoal_mensagens where pessoa = $1 and conta = $2 and conversa = $3 and ($4::text[] is null or id = any($4))", [pessoa, num, conversa, ids ?? null]);
  }

  const ligar = (num) => q(`insert into whatsapp_pessoal_contas (pessoa, conta, ligada) values ($1, $2, $3)
    on conflict (pessoa) do update set conta = excluded.conta, ligada = excluded.ligada`, [pessoa, num, new Date(agora())]);
  // Without the account row nothing is read or sent; the messages stay until the person deletes or they expire.
  const desligar = () => q("delete from whatsapp_pessoal_contas where pessoa = $1", [pessoa]);
  async function apagarTudo() {
    lids.clear();
    await banco.transacao(async (t) => {
      for (const tabela of ["mensagens", "conversas", "contatos"]) await t(`delete from whatsapp_pessoal_${tabela} where pessoa = $1`, [pessoa]);
      // The last hour's sends stay only until the cap and their "yes" expire (limparVelhas).
      await t("delete from whatsapp_pessoal_envios where pessoa = $1 and quando < now() - interval '1 hour'", [pessoa]);
    });
  }
  const quantas = async () => (await q("select count(*)::int as n from whatsapp_pessoal_mensagens where pessoa = $1 and quando > $2", [pessoa, corte()])).rows[0].n;

  // --- reading: service and MCP ---
  const NOME = "coalesce(ct.nome, c.nome) as nome, ct.apelido";
  const DE_CONVERSA = `from whatsapp_pessoal_conversas c
    join whatsapp_pessoal_contas k on k.pessoa = c.pessoa and k.conta = c.conta
    left join whatsapp_pessoal_contatos ct on ct.pessoa = c.pessoa and ct.conta = c.conta and ct.id = c.id
    join lateral (select m.de_mim, m.quando, m.tipo, m.texto, m.autor, m.apelido from whatsapp_pessoal_mensagens m
      where m.pessoa = c.pessoa and m.conta = c.conta and m.conversa = c.id and m.quando > $2 order by m.quando desc, m.id desc limit 1) u on true
    where c.pessoa = $1`;
  const daLinha = (r) => ({ id: r.id, nome: nomeDe(r), naAgenda: Boolean(r.nome), numero: numeroDe(r.id), grupo: ehGrupo(r.id), temporaria: r.temporaria, ultima: { deMim: r.de_mim, quando: r.quando.getTime(), tipo: r.tipo, texto: r.texto } });
  const COLUNAS = `select c.id, c.temporaria, ${NOME}, u.de_mim, u.quando, u.tipo, u.texto`;

  async function listar({ naoRespondidas = false, nome = "", limite = 20 } = {}) {
    const digitos = /^[\d\s()+-]{4,}$/.test(nome) ? nome.replace(/\D/g, "") : "";
    const { rows } = await q(`${COLUNAS} ${DE_CONVERSA}
      and (not $3::boolean or (not u.de_mim and c.id not like '%@g.us'))
      and ($4::text = '' or ${raso("coalesce(ct.nome, c.nome, '') || ' ' || coalesce(ct.apelido, '')")} like ${raso("$5::text")} or ($6::text <> '' and split_part(c.id, '@', 1) like '%' || $6))
      order by u.quando desc limit $7`, [pessoa, corte(), naoRespondidas, nome, molde(nome), digitos, limite]);
    return rows.map(daLinha);
  }

  // The conversation the agent asked for: the id listar returned, or the exact name or number. Never guesses between two.
  async function achar(referencia) {
    const ref = String(referencia ?? "").trim();
    if (!ref) return { conversa: null, opcoes: [] };
    const { rows } = await q(`${COLUNAS} ${DE_CONVERSA} and c.id = $3`, [pessoa, corte(), ref]);
    if (rows[0]) return { conversa: daLinha(rows[0]), opcoes: [] };
    const raso2 = (s) => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/^~/, "").trim();
    const opcoes = await listar({ nome: ref.replace(/^~/, ""), limite: 10 }), digitos = ref.replace(/\D/g, "");
    const iguais = opcoes.filter((c) => raso2(c.nome) === raso2(ref) || (c.numero && digitos.length >= 10 && c.numero.endsWith(digitos)));
    return iguais.length === 1 ? { conversa: iguais[0], opcoes } : { conversa: null, opcoes: iguais.length ? iguais : opcoes };
  }

  const DE_MENSAGEM = `from whatsapp_pessoal_mensagens m
    join whatsapp_pessoal_contas k on k.pessoa = m.pessoa and k.conta = m.conta
    left join whatsapp_pessoal_contatos a on a.pessoa = m.pessoa and a.conta = m.conta and a.id = m.autor`;
  const COLUNAS_M = "select m.id, m.conversa, m.de_mim, m.autor, m.quando, m.tipo, m.texto, a.nome, coalesce(a.apelido, m.apelido) as apelido";
  const daMensagem = (r) => ({ id: r.id, conversa: r.conversa, deMim: r.de_mim, autor: r.de_mim ? null : nomeDe({ id: r.autor ?? r.conversa, nome: r.nome, apelido: r.apelido }), quando: r.quando.getTime(), tipo: r.tipo, texto: r.texto });

  // The newest of the period, oldest to newest.
  async function ler(conversa, { de = null, ate = null, limite = 50 } = {}) {
    const { rows } = await q(`${COLUNAS_M} ${DE_MENSAGEM} where m.pessoa = $1 and m.quando > $2 and m.conversa = $3
      and ($4::timestamptz is null or m.quando >= $4) and ($5::timestamptz is null or m.quando < $5) order by m.quando desc, m.id desc limit $6`, [pessoa, corte(), conversa, de, ate, limite]);
    return rows.reverse().map(daMensagem);
  }

  async function buscar(texto, { de = null, ate = null, limite = 20 } = {}) {
    const palavras = String(texto ?? "").split(/\s+/).filter(Boolean).slice(0, 8).map(molde);
    if (!palavras.length) return [];
    const { rows } = await q(`${COLUNAS_M}, coalesce(ct.nome, c.nome) as conversa_nome, ct.apelido as conversa_apelido ${DE_MENSAGEM}
      left join whatsapp_pessoal_conversas c on c.pessoa = m.pessoa and c.conta = m.conta and c.id = m.conversa
      left join whatsapp_pessoal_contatos ct on ct.pessoa = m.pessoa and ct.conta = m.conta and ct.id = m.conversa
      where m.pessoa = $1 and m.quando > $2 and ($3::timestamptz is null or m.quando >= $3) and ($4::timestamptz is null or m.quando < $4)
      and not exists (select 1 from unnest($5::text[]) p where ${raso("coalesce(m.texto, '')")} not like ${raso("p")})
      order by m.quando desc limit $6`, [pessoa, corte(), de, ate, palavras, limite]);
    return rows.map((r) => ({ ...daMensagem(r), conversaNome: nomeDe({ id: r.conversa, nome: r.conversa_nome, apelido: r.conversa_apelido }) }));
  }

  // One message by id, with the audio key (`midia`), for the service to transcribe. Does not filter the type: the caller says
  // "not audio". Only here does the key leave the database.
  async function lerAudio(conversa, id) {
    const { rows } = await q(`${COLUNAS_M}, m.midia ${DE_MENSAGEM} where m.pessoa = $1 and m.quando > $2 and m.conversa = $3 and m.id = $4`, [pessoa, corte(), conversa, id]);
    return rows[0] ? { ...daMensagem(rows[0]), midia: rows[0].midia } : null;
  }
  // Only audio still without text: a caption, edit or earlier transcription are never replaced. true when it wrote.
  async function gravarTranscricao(conversa, id, texto) {
    return (await q(`update whatsapp_pessoal_mensagens m set texto = $5 from whatsapp_pessoal_contas k
      where k.pessoa = m.pessoa and k.conta = m.conta and m.pessoa = $1 and m.quando > $2 and m.conversa = $3 and m.id = $4 and m.tipo = 'áudio' and m.texto is null`,
    [pessoa, corte(), conversa, id, texto])).rowCount === 1;
  }

  return { pessoa, conta, ligar, desligar, apagarTudo, quantas, guardarContatos, guardarConversa, guardarMensagens, mudarMensagem, apagarMensagens, juntar, listar, achar, ler, buscar, lerAudio, gravarTranscricao };
}

// The timer cleanup, for everyone and even with the service stopped: what passed 90 days, the conversation left empty
// and the contacts of whoever disconnected the account and has no more messages.
export async function limparVelhas(banco, agora = Date.now()) {
  const { rowCount } = await banco.consultar("delete from whatsapp_pessoal_mensagens where quando <= $1", [new Date(agora - GUARDA_MS)]);
  await banco.consultar(`delete from whatsapp_pessoal_conversas c where not exists (select 1 from whatsapp_pessoal_mensagens m where m.pessoa = c.pessoa and m.conta = c.conta and m.conversa = c.id)
    and (c.temporaria = 0 or not exists (select 1 from whatsapp_pessoal_contas k where k.pessoa = c.pessoa and k.conta = c.conta))`);
  await banco.consultar(`delete from whatsapp_pessoal_contatos c where not exists (select 1 from whatsapp_pessoal_contas k where k.pessoa = c.pessoa and k.conta = c.conta)
    and not exists (select 1 from whatsapp_pessoal_mensagens m where m.pessoa = c.pessoa and m.conta = c.conta)`);
  await banco.consultar("delete from whatsapp_pessoal_envios where quando < $1", [new Date(agora - 2 * 86_400_000)]);
  await banco.consultar("delete from whatsapp_pessoal_leituras where quando < $1", [new Date(agora - GUARDA_MS)]);
  return rowCount;
}
