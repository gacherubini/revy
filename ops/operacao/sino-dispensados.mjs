// What the owner removed from the bell ("×" on an item or "Clear" in the drawer). Dismissing only hides from the bell: does not approve, refuse,
// or decide anything; the item stays decidable in the agent conversation or in "Waiting for you". The mark applies to the `versao` the
// dashboard saw: if the item changes (new review, swapped proposal, new message in the send queue), the version changes and it comes back.
// Stored in the database per person, to apply on every device.

export const MAX_ITENS = 300;
// The bell item key: "aprov-<id>", "prosp-12", "prosp-envios-vendas", "aviso-<id>", "fila-<id>", "colheita".
const CHAVE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/;
// The version is opaque (date, id, hash), single-line text only.
const VERSAO = /^[^\u0000-\u001f\u007f]{1,200}$/u;
// An old mark is useless after the item vanishes; cleaned on write.
const GUARDA_DIAS = 180;

/** `[{ chave, versao }]` validated, without repeating a key (the last wins), or null. */
export function lerItens(itens) {
  if (!Array.isArray(itens) || !itens.length || itens.length > MAX_ITENS) return null;
  const porChave = new Map();
  for (const i of itens) {
    if (!i || typeof i !== "object" || typeof i.chave !== "string" || typeof i.versao !== "string") return null;
    if (!CHAVE.test(i.chave) || !VERSAO.test(i.versao)) return null;
    porChave.set(i.chave, i.versao);
  }
  return [...porChave].map(([chave, versao]) => ({ chave, versao }));
}

/** Validated key list, without repeats, or null. */
export function lerChaves(chaves) {
  if (!Array.isArray(chaves) || !chaves.length || chaves.length > MAX_ITENS) return null;
  if (!chaves.every((c) => typeof c === "string" && CHAVE.test(c))) return null;
  return [...new Set(chaves)];
}

export function dispensadosNoBanco(abrirBanco) {
  const q = async (sql, valores) => (await abrirBanco()).consultar(sql, valores);
  return {
    async listar(pessoa) {
      const { rows } = await q("select chave, versao from sino_dispensados where pessoa = $1 order by dispensado desc limit 5000", [pessoa]);
      return rows.map((r) => ({ chave: r.chave, versao: r.versao }));
    },
    async dispensar(pessoa, itens) {
      await q(
        `insert into sino_dispensados (pessoa, chave, versao)
         select $1, chave, versao from unnest($2::text[], $3::text[]) as i(chave, versao)
         on conflict (pessoa, chave) do update set versao = excluded.versao, dispensado = now()`,
        [pessoa, itens.map((i) => i.chave), itens.map((i) => i.versao)],
      );
      await q(`delete from sino_dispensados where pessoa = $1 and dispensado < now() - interval '${GUARDA_DIAS} days'`, [pessoa]);
    },
    async desfazer(pessoa, chaves) {
      await q("delete from sino_dispensados where pessoa = $1 and chave = any($2::text[])", [pessoa, chaves]);
    },
  };
}

export function dispensadosEmMemoria() {
  const porPessoa = new Map();
  const de = (p) => { if (!porPessoa.has(p)) porPessoa.set(p, new Map()); return porPessoa.get(p); };
  return {
    async listar(pessoa) { return [...de(pessoa)].map(([chave, versao]) => ({ chave, versao })); },
    async dispensar(pessoa, itens) { for (const i of itens) de(pessoa).set(i.chave, i.versao); },
    async desfazer(pessoa, chaves) { for (const c of chaves) de(pessoa).delete(c); },
  };
}
