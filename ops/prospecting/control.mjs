// Each agent's send control: on or off, lock, pause, alarm clock and variation rotation.
// `mudarControle` reads with `for update` in a transaction and writes what the function returns.
import { erro } from "../common/util.mjs";
import { iso } from "./rules.mjs";

const lido = (r) => ({
  envioLigado: r.envio_ligado, envioLigadoEm: iso(r.envio_ligado_em), travaAte: iso(r.trava_ate),
  pausado: r.pausado, despertador: r.despertador, rodizio: r.rodizio,
});

/** `travar` (inside a transaction) reads with `for update`: a simultaneous change waits for this transaction to finish. */
export async function lerControle(banco, agente, { travar = false } = {}) {
  await banco.consultar("insert into prospeccao_controle (agente) values ($1) on conflict do nothing", [agente]);
  const { rows } = await banco.consultar(`select * from prospeccao_controle where agente = $1${travar ? " for update" : ""}`, [agente]);
  return lido(rows[0]);
}

/** `fn(controle, tx)` (`tx.consultar` runs in the same transaction) returns the new control (or changes the received one). Writes everything in one transaction. */
export async function mudarControle(banco, agente, fn) {
  if (typeof fn !== "function") throw erro(400, "Falta a função que muda o controle.");
  const trabalho = async (tx) => {
    await tx.consultar("insert into prospeccao_controle (agente) values ($1) on conflict do nothing", [agente]);
    const { rows } = await tx.consultar("select * from prospeccao_controle where agente = $1 for update", [agente]);
    const atual = lido(rows[0]);
    const novo = (await fn({ ...atual }, tx)) ?? atual;
    await tx.consultar(
      `update prospeccao_controle set envio_ligado = $2, envio_ligado_em = $3, trava_ate = $4, pausado = $5,
         despertador = $6, rodizio = $7, atualizado = now() where agente = $1`,
      [agente, novo.envioLigado === true, novo.envioLigadoEm ?? null, novo.travaAte ?? null, novo.pausado === true,
        JSON.stringify(novo.despertador ?? {}), JSON.stringify(novo.rodizio ?? {})],
    );
    return { envioLigado: novo.envioLigado === true, envioLigadoEm: iso(novo.envioLigadoEm), travaAte: iso(novo.travaAte),
      pausado: novo.pausado === true, despertador: novo.despertador ?? {}, rodizio: novo.rodizio ?? {} };
  };
  return banco.transacao ? banco.transacao((q) => trabalho({ consultar: q })) : trabalho(banco);
}
