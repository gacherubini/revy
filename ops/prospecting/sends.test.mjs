import test from "node:test";
import assert from "node:assert/strict";
import { bancoDeTeste, semBanco } from "../tests/database-fixture.mjs";
import { cancelarDoLead, enfileirar, marcarEnvio, proximoNaFila } from "./sends.mjs";
import { inserirLead } from "./leads.mjs";
import { salvarNicho } from "./niches.mjs";
import { criarPendencia, listarPendencias } from "./pending.mjs";

let n = 0;
const lead = (b) => { n += 1; return inserirLead(b, { agente: "vendas", canal: "whatsapp", nome: `Loja ${n}`, telefone: `+55519999900${String(n).padStart(2, "0")}`, chaveTelefone: `519999${String(n).padStart(4, "0")}` }); };
const base = { agente: "vendas", canal: "whatsapp", nicho: "pet" };
const estado = async (b, id) => (await b.consultar("select estado from prospeccao_envios where id = $1", [id])).rows[0].estado;

test("two openings of same lead give 409", { skip: semBanco }, async (t) => {
  const b = await bancoDeTeste(t, { migrado: true });
  const l = await lead(b);
  await enfileirar(b, { ...base, lead: l, tipo: "abertura" });
  await assert.rejects(enfileirar(b, { ...base, lead: l, tipo: "abertura" }), { status: 409, message: "Esse envio já está na fila." });
  await enfileirar(b, { ...base, lead: l, tipo: "lembrete" });
});

test("cancelarDoLead takes na-fila and dry run to refused, closes pending and leaves sent", { skip: semBanco }, async (t) => {
  const b = await bancoDeTeste(t, { migrado: true });
  const l = await lead(b);
  const fila = await enfileirar(b, { ...base, lead: l, tipo: "abertura" });
  const ensaio = await enfileirar(b, { ...base, lead: l, tipo: "lembrete" });
  const enviado = await enfileirar(b, { ...base, lead: l, tipo: "follow-up" });
  const pend = await criarPendencia(b, { agente: "vendas", tipo: "envio", dados: { envio: ensaio } });
  await marcarEnvio(b, ensaio, { estado: "ensaio", pendencia: pend });
  await marcarEnvio(b, enviado, { estado: "enviado" });
  await cancelarDoLead(b, l, "perdido");
  assert.deepEqual([await estado(b, fila), await estado(b, ensaio), await estado(b, enviado)], ["recusado", "recusado", "enviado"]);
  assert.deepEqual(await listarPendencias(b, {}), []);
});

test("a reply jumps ahead of 20 older openings", { skip: semBanco }, async (t) => {
  const b = await bancoDeTeste(t, { migrado: true });
  for (let i = 0; i < 20; i += 1) await enfileirar(b, { ...base, lead: await lead(b), tipo: "abertura" });
  assert.equal((await proximoNaFila(b, "vendas")).tipo, "abertura");
  const id = await enfileirar(b, { ...base, lead: await lead(b), tipo: "resposta" });
  assert.equal((await proximoNaFila(b, "vendas")).id, id);
});

test("soRespostas lets no opening go; second enters; wait holds send", { skip: semBanco }, async (t) => {
  const b = await bancoDeTeste(t, { migrado: true });
  await enfileirar(b, { ...base, lead: await lead(b), tipo: "abertura" });
  assert.equal(await proximoNaFila(b, "vendas", { soRespostas: true }), null);
  const futuro = new Date(Date.now() + 3600e3);
  await enfileirar(b, { ...base, lead: await lead(b), tipo: "segunda", ate: futuro });
  assert.equal(await proximoNaFila(b, "vendas", { soRespostas: true }), null);
  const s = await enfileirar(b, { ...base, lead: await lead(b), tipo: "segunda" });
  assert.equal((await proximoNaFila(b, "vendas", { soRespostas: true })).id, s);
});

test("paused niche holds cold in queue without deleting; reply and second pass; reactivating releases cold", { skip: semBanco }, async (t) => {
  const b = await bancoDeTeste(t, { migrado: true });
  const nicho = { slug: "pet", nome: "Pet", canal: "whatsapp", buscas: ["pet shop"], cidades: [{ nome: "Canoas", lat: -29.9, lon: -51.1 }], entra: ["pet"], corta: [] };
  await salvarNicho(b, { agente: "vendas", nicho, estado: "pausado" });
  const l = await lead(b);
  await b.consultar("update prospeccao_leads set nicho = 'pet' where id = $1", [l]);
  const frios = [];
  for (const tipo of ["abertura", "lembrete", "follow-up"]) frios.push(await enfileirar(b, { ...base, lead: l, tipo }));
  assert.equal(await proximoNaFila(b, "vendas"), null);
  const r = await enfileirar(b, { ...base, lead: l, tipo: "resposta" });
  assert.equal((await proximoNaFila(b, "vendas")).id, r);
  await marcarEnvio(b, r, { estado: "enviado" });
  const s = await enfileirar(b, { ...base, lead: l, tipo: "segunda" });
  assert.equal((await proximoNaFila(b, "vendas")).id, s);
  await marcarEnvio(b, s, { estado: "enviado" });
  assert.equal(await proximoNaFila(b, "vendas"), null);
  for (const id of frios) assert.equal(await estado(b, id), "na-fila");
  await salvarNicho(b, { agente: "vendas", nicho, estado: "ativo" });
  assert.equal((await proximoNaFila(b, "vendas")).id, frios[0]);
});

test("two requests together of same lead and type: one passes, other gets 409 (unique index)", { skip: semBanco }, async (t) => {
  const b = await bancoDeTeste(t, { migrado: true });
  const l = await lead(b);
  const r = await Promise.allSettled([enfileirar(b, { ...base, lead: l, tipo: "abertura" }), enfileirar(b, { ...base, lead: l, tipo: "abertura" })]);
  assert.deepEqual(r.map((x) => x.status).sort(), ["fulfilled", "rejected"]);
  assert.equal(r.find((x) => x.status === "rejected").reason.status, 409);
  const { rows } = await b.consultar("select count(*)::int as n from prospeccao_envios where lead = $1", [l]);
  assert.equal(rows[0].n, 1);
});
