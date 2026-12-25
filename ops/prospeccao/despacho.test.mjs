import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bancoDeTeste, semBanco } from "../testes/banco-teste.mjs";
import { criarChegada } from "./chegada.mjs";
import { PROSPECCAO_PADRAO } from "./config.mjs";
import { criarDespacho } from "./despacho.mjs";
import { ENVIO_LIBERADO, digitarMs } from "./envio.mjs";
import { enfileirar, marcarEnvio } from "./envios.mjs";
import { lerControle, mudarControle } from "./controle.mjs";
import { listarAvisos } from "./avisos.mjs";
import { inserirLead, lerLead, mudarLead } from "./leads.mjs";
import { salvarListas, salvarNicho } from "./nichos.mjs";
import { listarPendencias } from "./pendencias.mjs";
import { guardaDaProspeccao, ultimaNossa } from "./whatsapp/guarda.mjs";

const comBanco = { skip: semBanco };
const DIA = Date.parse("2026-12-03T15:00:00Z"); // Thursday, 12h in SP
const NOITE = Date.parse("2026-12-03T22:00:00Z"); // 19h in SP: closed
const ABRE = Date.parse("2026-12-04T12:00:00Z"); // Friday, 9h in SP
const NICHO = { slug: "marmoraria", nome: "Marmoraria", canal: "whatsapp", buscas: ["marmoraria"], cidades: [{ nome: "Canoas", lat: -29.9, lon: -51.1 }], entra: ["m[áa]rmor"], corta: [], link: "https://exemplo.test/site" };
const SEM_ENSAIO = Object.fromEntries(Object.keys(PROSPECCAO_PADRAO.ensaio).map((k) => [k, false]));

let n = 0;
/** Fake socket counting `sendMessage`; fake session writes send echo by real guard. */
async function montar(t, { liberado = false, ligado = true, ensaio = PROSPECCAO_PADRAO.ensaio, esperaAckMs = 20, estado = "ligada", agora = DIA, extraDespacho = {} } = {}) {
  const banco = await bancoDeTeste(t, { migrado: true });
  const raiz = mkdtempSync(join(tmpdir(), "despacho-"));
  t.after(() => rmSync(raiz, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  mkdirSync(join(raiz, "prints"));
  await salvarNicho(banco, { agente: "vendas", nicho: NICHO, estado: "ativo" });
  await salvarListas(banco, "vendas", { persona: "Lia" });
  if (ligado) await mudarControle(banco, "vendas", (c) => ({ ...c, envioLigado: true, envioLigadoEm: new Date(DIA - 30 * 86_400_000).toISOString() }));
  const ctx = { relogio: agora, mandadas: [], ganchos: {}, ocupadas: 0, maxOcupadas: 0, estado, digitou: [], dormiu: [], agendados: [] };
  const chegada = criarChegada({ banco, raiz: "/nao-usada", agora: () => ctx.relogio, donoDe: () => null, configDe: () => ({ respostasLigadas: true }) });
  let guarda = null;
  const sessao = {
    estado: () => ({ estado: ctx.estado }),
    existe: async (tel) => { await ctx.ganchos.existe?.(); return `${String(tel).replace(/\D/g, "")}@s.whatsapp.net`; },
    enviar: async ({ conversa, texto, imagem }) => {
      ctx.ocupadas += 1; ctx.maxOcupadas = Math.max(ctx.maxOcupadas, ctx.ocupadas);
      try {
        await ctx.ganchos.enviar?.();
        const id = `ENVIO${ctx.mandadas.length + 1}`;
        ctx.mandadas.push({ conversa, texto, imagem: imagem ?? null });
        await guarda.guardarMensagens("5551900000001", [{ conversa: { id: conversa, lid: null }, grupo: false, id, deMim: true, autor: null, apelido: null, quando: ctx.relogio, tipo: "texto", texto }], { aoVivo: true });
        return { id };
      } finally { ctx.ocupadas -= 1; }
    },
    assentar: async () => { await ctx.ganchos.assentar?.(); },
    digitando: async (jid, ligado) => { ctx.digitou.push([jid, ligado]); },
  };
  guarda = guardaDaProspeccao({ banco, agente: "vendas", agora: () => ctx.relogio, aoMeu: ({ conversa, lead }) => chegada.aoMeu({ agente: "vendas", conversa, lead }) });
  const despacho = criarDespacho({
    banco, raiz: "/nao-usada", sessaoDe: async () => sessao, guardaDe: () => guarda, ocupados: chegada.ocupados,
    agora: () => ctx.relogio, sortear: () => 0, liberado, esperaAckMs, configDe: () => ({ ...PROSPECCAO_PADRAO, ensaio }), pastaDePrints: () => join(raiz, "prints"),
    agendar: (_fn, ms) => { ctx.agendados.push(ms); return () => {}; }, dormir: async (ms) => { ctx.dormiu.push(ms); }, ...extraDespacho,
  });
  const novoLead = async (extra = {}) => {
    n += 1;
    const tel = `+55519999900${String(n).padStart(2, "0")}`;
    return inserirLead(banco, { agente: "vendas", canal: "whatsapp", nicho: "marmoraria", nome: "Loja Exemplo", telefone: tel, chaveTelefone: `519999${String(n).padStart(4, "0")}`, ...extra });
  };
  const conversaDe = async (lead, mensagens = []) => {
    const { rows } = await banco.consultar("insert into prospeccao_conversas (agente, jid, lead) values ('vendas', $1, $2) returning id, jid", [`555199${n}${lead}@s.whatsapp.net`, lead]);
    for (const [i, m] of mensagens.entries()) {
      await banco.consultar("insert into prospeccao_mensagens (conversa, msg_id, de_mim, texto, ts, ao_vivo, servidor) values ($1, $2, $3, $4, $5, true, $6)",
        [rows[0].id, `S${lead}-${i}`, m.deMim, m.texto, m.ts, m.servidor ? JSON.stringify(m.servidor) : null]);
    }
    return { id: Number(rows[0].id), jid: rows[0].jid };
  };
  const abertura = async (extra = {}) => { const lead = await novoLead(extra); const envio = await enfileirar(banco, { agente: "vendas", canal: "whatsapp", lead, tipo: "abertura", modelo: "abertura", nicho: "marmoraria" }); return { lead, envio }; };
  const estadoDe = async (id) => (await banco.consultar("select * from prospeccao_envios where id = $1", [id])).rows[0];
  return { banco, raiz, ctx, sessao, despacho, guarda, chegada, novoLead, conversaDe, abertura, estadoDe };
}

test("sending off: nothing goes and a dry-run pending is born with rendered text", comBanco, async (t) => {
  const c = await montar(t, { liberado: false });
  const { lead, envio } = await c.abertura();
  assert.equal(await c.despacho.tique("vendas"), "ensaio");
  assert.equal(c.ctx.mandadas.length, 0);
  const [p] = await listarPendencias(c.banco);
  assert.equal(p.tipo, "envio");
  assert.equal(p.dados.texto, "Oi, tudo bem? Aqui é Lia. Esse contato é da Loja Exemplo?");
  assert.deepEqual([p.dados.envio, p.dados.lead, p.dados.nomeExibicao], [envio, lead, "Loja Exemplo"]);
  const e = await c.estadoDe(envio);
  assert.deepEqual([e.estado, Number(e.pendencia), e.texto], ["ensaio", p.id, p.dados.texto]);
  assert.equal((await lerLead(c.banco, lead)).etapa, "fila");
});

test("force approved in database with false release stays dry run", comBanco, async (t) => {
  const c = await montar(t, { liberado: false, ensaio: SEM_ENSAIO });
  const { envio } = await c.abertura();
  await marcarEnvio(c.banco, envio, { aprovado: true });
  assert.equal(await c.despacho.tique("vendas"), "ensaio");
  assert.equal(c.ctx.mandadas.length, 0);
});

test("with code constant (released): switch on and no dry run goes direct, without pending; off nothing goes", comBanco, async (t) => {
  const c = await montar(t, { ensaio: SEM_ENSAIO, extraDespacho: { liberado: ENVIO_LIBERADO } });
  await c.abertura();
  assert.equal(await c.despacho.tique("vendas"), "enviado");
  assert.equal(c.ctx.mandadas.length, 1);
  assert.equal((await listarPendencias(c.banco)).length, 0, "sem pendência de envio no sino");
  const d = await montar(t, { ligado: false, ensaio: SEM_ENSAIO, extraDespacho: { liberado: ENVIO_LIBERADO } });
  await d.abertura();
  assert.equal(await d.despacho.tique("vendas"), "ensaio");
  assert.equal(d.ctx.mandadas.length, 0);
});

test("released, on and no dry run: goes, records abordada, counts in cap, marks server and does not take over lead", comBanco, async (t) => {
  const c = await montar(t, { liberado: true, ensaio: SEM_ENSAIO });
  const { lead, envio } = await c.abertura();
  assert.equal(await c.despacho.tique("vendas"), "enviado");
  assert.equal(c.ctx.mandadas.length, 1);
  assert.equal(c.ctx.mandadas[0].texto, "Oi, tudo bem? Aqui é Lia. Esse contato é da Loja Exemplo?");
  const l = await lerLead(c.banco, lead);
  assert.deepEqual([l.etapa, l.assumida], ["abordada", false]);
  assert.equal(l.enviadasPelaIA.length, 1);
  const e = await c.estadoDe(envio);
  assert.deepEqual([e.estado, e.confirmado, e.data.toISOString().slice(0, 10) === "2026-12-03" || typeof e.data === "string", e.msg_id], ["enviado", false, true, "ENVIO1"]);
  assert.equal(e.variacao, 0);
  assert.equal((await lerControle(c.banco, "vendas")).rodizio.abertura, 0);
  const { rows } = await c.banco.consultar("select id from prospeccao_conversas where lead = $1", [lead]);
  assert.deepEqual((await ultimaNossa(c.banco, rows[0].id)).papel, "abertura");
  assert.equal(c.chegada.ocupados.size, 0);
  const { rows: [teto] } = await c.banco.consultar("select count(*)::int as n from prospeccao_envios where agente = 'vendas' and estado = 'enviado' and tipo = 'abertura'");
  assert.equal(teto.n, 1);
});

test("send echo arrives before server trail: reply does not leave lead taken over", comBanco, async (t) => {
  const c = await montar(t, { liberado: true, ensaio: SEM_ENSAIO });
  const lead = await c.novoLead({ etapa: "abordada", abordadaEm: new Date(DIA - 3_600_000).toISOString(), ultimaDelaEm: new Date(DIA - 60_000).toISOString() });
  await c.conversaDe(lead, [{ deMim: false, texto: "oi", ts: DIA - 60_000 }]);
  await enfileirar(c.banco, { agente: "vendas", canal: "whatsapp", lead, tipo: "resposta", texto: "Oi, tudo bem!", ateMensagem: DIA - 60_000 });
  c.ctx.ganchos.assentar = () => new Promise((r) => setTimeout(r, 80));
  assert.equal(await c.despacho.tique("vendas"), "enviado");
  await new Promise((r) => setTimeout(r, 50));
  assert.equal((await lerLead(c.banco, lead)).assumida, false);
});

test("fell between sendMessage and registrar: recuperar records unconfirmed and does not resend", comBanco, async (t) => {
  const c = await montar(t, { liberado: true, ensaio: SEM_ENSAIO });
  const { lead, envio } = await c.abertura();
  await marcarEnvio(c.banco, envio, { estado: "enviando", texto: "Oi, tudo bem? Aqui é Lia." });
  assert.equal(await c.despacho.recuperar(), 1);
  const e = await c.estadoDe(envio);
  assert.deepEqual([e.estado, e.confirmado], ["enviado", false]);
  assert.equal((await lerLead(c.banco, lead)).etapa, "abordada");
  assert.equal(await c.despacho.tique("vendas"), "vazio");
  assert.equal(c.ctx.mandadas.length, 0);
});

test("no ack in 20 s: sent with confirmado false and next tick does not resend; later ack confirms", comBanco, async (t) => {
  const c = await montar(t, { liberado: true, ensaio: SEM_ENSAIO, esperaAckMs: 30 });
  const { envio } = await c.abertura();
  assert.equal(await c.despacho.tique("vendas"), "enviado");
  await new Promise((r) => setTimeout(r, 80));
  assert.equal((await c.estadoDe(envio)).confirmado, false);
  assert.equal(await c.despacho.tique("vendas"), "vazio");
  assert.equal(c.ctx.mandadas.length, 1);
  const d = await montar(t, { liberado: true, ensaio: SEM_ENSAIO, esperaAckMs: 2000 });
  const b = await d.abertura();
  await d.despacho.tique("vendas");
  d.despacho.aoAck({ id: "ENVIO1", status: 2 });
  await d.despacho.parar();
  assert.equal((await d.estadoDe(b.envio)).confirmado, true);
});

test("lead asked to stop after send picked and before sendMessage: refuses and nothing goes", comBanco, async (t) => {
  const c = await montar(t, { liberado: true, ensaio: SEM_ENSAIO });
  const { lead, envio } = await c.abertura();
  c.ctx.ganchos.existe = () => mudarLead(c.banco, lead, (l) => { l.etapa = "perdido"; l.motivoPerda = "pediu para parar"; });
  await c.despacho.tique("vendas");
  assert.equal(c.ctx.mandadas.length, 0);
  assert.equal((await c.estadoDe(envio)).estado, "recusado");
});

test("off hours stays queued and goes at 9h SP", comBanco, async (t) => {
  const c = await montar(t, { liberado: true, ensaio: SEM_ENSAIO, agora: NOITE });
  const { envio } = await c.abertura();
  assert.equal(await c.despacho.tique("vendas"), "espera");
  const e = await c.estadoDe(envio);
  assert.deepEqual([e.estado, e.ate.getTime()], ["na-fila", ABRE]);
  assert.equal(await c.despacho.tique("vendas"), "vazio");
  c.ctx.relogio = ABRE;
  assert.equal(await c.despacho.tique("vendas"), "enviado");
  assert.equal(c.ctx.mandadas.length, 1);
});

test("chat Work: queue stopped off hours becomes one event; refusal becomes event with reason, without phone", comBanco, async (t) => {
  const c = await montar(t, { liberado: true, ensaio: SEM_ENSAIO, agora: NOITE });
  await c.abertura(); await c.abertura();
  assert.equal(await c.despacho.tique("vendas"), "espera");
  assert.equal(await c.despacho.tique("vendas"), "espera");
  const parados = (await c.banco.consultar("select dados from prospeccao_eventos where tipo = 'parado'")).rows;
  assert.deepEqual(parados.map((r) => r.dados), [{ motivo: "horario", ate: new Date(ABRE).toISOString() }]);
  c.ctx.relogio = ABRE;
  const lead = await c.novoLead({ telefone: null, chaveTelefone: null });
  await c.banco.consultar("update prospeccao_envios set estado = 'recusado' where estado = 'na-fila'");
  await enfileirar(c.banco, { agente: "vendas", canal: "whatsapp", lead, tipo: "abertura", modelo: "abertura", nicho: "marmoraria" });
  assert.equal(await c.despacho.tique("vendas"), "recusado");
  const { rows } = await c.banco.consultar("select lead, dados from prospeccao_eventos where tipo = 'recusado'");
  assert.deepEqual(rows.map((r) => [Number(r.lead), r.dados]), [[lead, { tipo: "abertura", motivo: "lead sem telefone" }]]);
});

test("image outside prints/ refused and nothing goes", comBanco, async (t) => {
  const c = await montar(t, { liberado: true, ensaio: SEM_ENSAIO });
  const lead = await c.novoLead({ etapa: "abordada", abordadaEm: new Date(DIA - 3_600_000).toISOString(), ultimaDelaEm: new Date(DIA - 60_000).toISOString() });
  await c.conversaDe(lead);
  const envio = await enfileirar(c.banco, { agente: "vendas", canal: "whatsapp", lead, tipo: "segunda", modelo: "apresentacao", nicho: "marmoraria", imagem: "../fora.png" });
  await c.despacho.tique("vendas");
  assert.equal(c.ctx.mandadas.length, 0);
  assert.equal((await c.estadoDe(envio)).estado, "recusado");
});

test("second with screenshot goes with image and caption, jumps ahead of opening and does not count in interval", comBanco, async (t) => {
  const c = await montar(t, { liberado: true, ensaio: SEM_ENSAIO });
  writeFileSync(join(c.raiz, "prints", "1.png"), Buffer.from([137, 80, 78, 71]));
  const a = await c.abertura();
  const lead = await c.novoLead({ etapa: "abordada", abordadaEm: new Date(DIA - 3_600_000).toISOString(), ultimaDelaEm: new Date(DIA - 60_000).toISOString(), print: join(c.raiz, "prints", "1.png"), nota: 4.8, avaliacoes: 120 });
  await c.conversaDe(lead);
  const segunda = await enfileirar(c.banco, { agente: "vendas", canal: "whatsapp", lead, tipo: "segunda", modelo: "apresentacao", nicho: "marmoraria", imagem: join(c.raiz, "prints", "1.png"), ateMensagem: DIA - 60_000 });
  assert.equal(await c.despacho.tique("vendas"), "enviado");
  assert.equal((await c.estadoDe(segunda)).estado, "enviado");
  assert.deepEqual(c.ctx.mandadas[0].imagem, Buffer.from([137, 80, 78, 71]));
  assert.match(c.ctx.mandadas[0].texto, /Loja Exemplo/);
  assert.equal((await lerLead(c.banco, lead)).etapa, "viu-print");
  assert.equal(await c.despacho.tique("vendas"), "enviado");
  assert.equal((await c.estadoDe(a.envio)).estado, "enviado");
});

test("20 queued openings: reply queued later goes on first sendMessage", comBanco, async (t) => {
  const c = await montar(t, { liberado: true, ensaio: SEM_ENSAIO });
  for (let i = 0; i < 20; i += 1) await c.abertura();
  const lead = await c.novoLead({ etapa: "abordada", abordadaEm: new Date(DIA - 3_600_000).toISOString(), ultimaDelaEm: new Date(DIA - 60_000).toISOString() });
  await c.conversaDe(lead, [{ deMim: false, texto: "quanto custa?", ts: DIA - 60_000 }]);
  const resposta = await enfileirar(c.banco, { agente: "vendas", canal: "whatsapp", lead, tipo: "resposta", texto: "Posso te explicar por aqui.", ateMensagem: DIA - 60_000 });
  assert.equal(await c.despacho.tique("vendas"), "enviado");
  assert.equal(c.ctx.mandadas[0].texto, "Posso te explicar por aqui.");
  assert.equal((await c.estadoDe(resposta)).estado, "enviado");
});

test("paused agent: reply goes and no opening goes", comBanco, async (t) => {
  const c = await montar(t, { liberado: true, ensaio: SEM_ENSAIO });
  await mudarControle(c.banco, "vendas", (x) => ({ ...x, pausado: true }));
  const a = await c.abertura();
  const lead = await c.novoLead({ etapa: "abordada", abordadaEm: new Date(DIA - 3_600_000).toISOString(), ultimaDelaEm: new Date(DIA - 60_000).toISOString() });
  await c.conversaDe(lead, [{ deMim: false, texto: "oi", ts: DIA - 60_000 }]);
  await enfileirar(c.banco, { agente: "vendas", canal: "whatsapp", lead, tipo: "resposta", texto: "Oi!", ateMensagem: DIA - 60_000 });
  assert.equal(await c.despacho.tique("vendas"), "enviado");
  assert.equal(await c.despacho.tique("vendas"), "vazio");
  assert.deepEqual(c.ctx.mandadas.map((m) => m.texto), ["Oi!"]);
  assert.equal((await c.estadoDe(a.envio)).estado, "na-fila");
});

test("opening waits cold interval; reply right after does not", comBanco, async (t) => {
  const c = await montar(t, { liberado: true, ensaio: SEM_ENSAIO });
  await c.abertura();
  const b = await c.abertura();
  assert.equal(await c.despacho.tique("vendas"), "enviado");
  assert.equal(await c.despacho.tique("vendas"), "espera");
  assert.equal((await c.estadoDe(b.envio)).estado, "na-fila");
  const lead = await c.novoLead({ etapa: "abordada", abordadaEm: new Date(DIA - 3_600_000).toISOString(), ultimaDelaEm: new Date(DIA - 60_000).toISOString() });
  await c.conversaDe(lead, [{ deMim: false, texto: "oi", ts: DIA - 60_000 }]);
  await enfileirar(c.banco, { agente: "vendas", canal: "whatsapp", lead, tipo: "resposta", texto: "Oi!", ateMensagem: DIA - 60_000 });
  assert.equal(await c.despacho.tique("vendas"), "enviado");
  assert.equal(c.ctx.mandadas.length, 2);
});

test("follow-up with our recent message from another round waits 1 h instead of being lost", comBanco, async (t) => {
  const c = await montar(t, { liberado: true, ensaio: SEM_ENSAIO });
  const lead = await c.novoLead({ etapa: "viu-exemplo", abordadaEm: new Date(DIA - 5 * 86_400_000).toISOString(), exemploEm: new Date(DIA - 2 * 86_400_000).toISOString() });
  await c.conversaDe(lead, [{ deMim: true, texto: "oi", ts: DIA - 3_600_000, servidor: { papel: "resposta", rodada: 5 } }]);
  const envio = await enfileirar(c.banco, { agente: "vendas", canal: "whatsapp", lead, tipo: "follow-up", modelo: "follow-up", nicho: "marmoraria" });
  assert.equal(await c.despacho.tique("vendas"), "espera");
  const e = await c.estadoDe(envio);
  assert.deepEqual([e.estado, e.ate.getTime()], ["na-fila", DIA + 3_600_000]);
  assert.equal(c.ctx.mandadas.length, 0);
});

test("opening refusal becomes nao-enviado notice without lead text; dead session does nothing", comBanco, async (t) => {
  const c = await montar(t, { liberado: true, ensaio: SEM_ENSAIO });
  const { lead, envio } = await c.abertura({ etapa: "abordada" });
  assert.equal(await c.despacho.tique("vendas"), "recusado");
  const e = await c.estadoDe(envio);
  assert.equal(e.estado, "recusado");
  assert.deepEqual((await listarAvisos(c.banco, { agente: "vendas" })).map((a) => a.tipo), ["nao-enviado"]);
  const d = await montar(t, { liberado: true, ensaio: SEM_ENSAIO, estado: "esperando" });
  const x = await d.abertura();
  assert.equal(await d.despacho.tique("vendas"), "sem-sessao");
  assert.equal((await d.estadoDe(x.envio)).estado, "na-fila");
});

test("acordar runs now, one send at a time, and arrivals during send run again on end", comBanco, async (t) => {
  const c = await montar(t, { liberado: true, ensaio: SEM_ENSAIO });
  const leads = [];
  for (let i = 0; i < 2; i += 1) {
    const lead = await c.novoLead({ etapa: "abordada", abordadaEm: new Date(DIA - 3_600_000).toISOString(), ultimaDelaEm: new Date(DIA - 60_000).toISOString() });
    await c.conversaDe(lead, [{ deMim: false, texto: "oi", ts: DIA - 60_000 }]);
    leads.push(lead);
  }
  await enfileirar(c.banco, { agente: "vendas", canal: "whatsapp", lead: leads[0], tipo: "resposta", texto: "um", ateMensagem: DIA - 60_000 });
  c.ctx.ganchos.enviar = () => new Promise((r) => setTimeout(r, 40));
  const primeira = c.despacho.acordar("vendas");
  await new Promise((r) => setTimeout(r, 10));
  await enfileirar(c.banco, { agente: "vendas", canal: "whatsapp", lead: leads[1], tipo: "resposta", texto: "dois", ateMensagem: DIA - 60_000 });
  const segunda = c.despacho.acordar("vendas");
  await Promise.all([primeira, segunda]);
  assert.deepEqual(c.ctx.mandadas.map((m) => m.texto), ["um", "dois"]);
  assert.equal(c.ctx.maxOcupadas, 1);
});

test("control reread before sending: sending off midway returns to dry run, pause holds cold", comBanco, async (t) => {
  const c = await montar(t, { liberado: true, ensaio: SEM_ENSAIO });
  const { envio } = await c.abertura();
  c.ctx.ganchos.existe = () => mudarControle(c.banco, "vendas", (x) => ({ ...x, envioLigado: false }));
  assert.equal(await c.despacho.tique("vendas"), "espera");
  assert.equal(c.ctx.mandadas.length, 0);
  assert.equal((await c.estadoDe(envio)).estado, "na-fila");
  c.ctx.ganchos.existe = undefined;
  assert.equal(await c.despacho.tique("vendas"), "ensaio");
  assert.equal(c.ctx.mandadas.length, 0);
  // Pause midway: cold waits, nothing goes.
  const d = await montar(t, { liberado: true, ensaio: SEM_ENSAIO });
  const { envio: outro } = await d.abertura();
  d.ctx.ganchos.existe = () => mudarControle(d.banco, "vendas", (x) => ({ ...x, pausado: true }));
  assert.equal(await d.despacho.tique("vendas"), "espera");
  assert.equal(d.ctx.mandadas.length, 0);
  const e = await d.estadoDe(outro);
  assert.equal(e.estado, "na-fila");
  assert.ok(new Date(e.ate).getTime() > DIA);
});

test("paused niche: opening stays queued and nothing goes; paused mid send also holds; reply goes", comBanco, async (t) => {
  const c = await montar(t, { liberado: true, ensaio: SEM_ENSAIO });
  const { envio } = await c.abertura();
  c.ctx.ganchos.existe = () => salvarNicho(c.banco, { agente: "vendas", nicho: NICHO, estado: "pausado" });
  assert.equal(await c.despacho.tique("vendas"), "espera");
  c.ctx.ganchos.existe = undefined;
  assert.equal(await c.despacho.tique("vendas"), "vazio");
  const lead = await c.novoLead({ etapa: "abordada", abordadaEm: new Date(DIA - 3_600_000).toISOString(), ultimaDelaEm: new Date(DIA - 60_000).toISOString() });
  await c.conversaDe(lead, [{ deMim: false, texto: "oi", ts: DIA - 60_000 }]);
  await enfileirar(c.banco, { agente: "vendas", canal: "whatsapp", lead, tipo: "resposta", texto: "Oi!", ateMensagem: DIA - 60_000 });
  assert.equal(await c.despacho.tique("vendas"), "enviado");
  assert.deepEqual(c.ctx.mandadas.map((m) => m.texto), ["Oi!"]);
  assert.equal((await c.estadoDe(envio)).estado, "na-fila");
});

test("agent vanished from registry does not take down tick", comBanco, async (t) => {
  const c = await montar(t, { liberado: true, ensaio: SEM_ENSAIO, extraDespacho: { configDe: () => undefined } });
  await c.abertura();
  assert.equal(await c.despacho.tique("vendas"), "vazio");
});

test("arrival during lead send goes to recheck and runs at send end", comBanco, async (t) => {
  const reconferir = new Set(), chamadas = [];
  const c = await montar(t, { liberado: true, ensaio: SEM_ENSAIO, extraDespacho: { reconferir, conferirDe: async (a) => { chamadas.push(a); } } });
  const { lead } = await c.abertura();
  c.ctx.ganchos.enviar = () => { reconferir.add(lead); };
  assert.equal(await c.despacho.tique("vendas"), "enviado");
  assert.deepEqual(chamadas, [{ agente: "vendas", lead }]);
  assert.equal(reconferir.size, 0);
});

test("refusal 'she wrote again': lead returns to alarm and round woken", comBanco, async (t) => {
  const acordadas = [];
  const c = await montar(t, { liberado: true, ensaio: SEM_ENSAIO, extraDespacho: { despertar: (agente) => acordadas.push(agente) } });
  const lead = await c.novoLead({ etapa: "abordada", abordadaEm: new Date(DIA - 3_600_000).toISOString() });
  const conversa = await c.conversaDe(lead, [{ deMim: false, texto: "quanto custa?", ts: DIA - 60_000 }]);
  const resposta = await enfileirar(c.banco, { agente: "vendas", canal: "whatsapp", lead, tipo: "resposta", texto: "Posso te explicar.", ateMensagem: DIA - 120_000 });
  assert.equal(await c.despacho.tique("vendas"), "recusado");
  assert.match((await c.estadoDe(resposta)).motivo, /^ela-escreveu/);
  const { despertador } = await lerControle(c.banco, "vendas");
  assert.ok(despertador.pendentes[conversa.jid]);
  assert.deepEqual(acordadas, ["vendas"]);
});

test("N9: reply with PIX key hand put in queue is barred, nothing goes and lead goes to Waiting for you", comBanco, async (t) => {
  const c = await montar(t, { liberado: true, ensaio: SEM_ENSAIO });
  const avisosTelegram = [];
  const lead = await c.novoLead({ etapa: "respondeu", nomeExibicao: "Zuki", abordadaEm: new Date(DIA - 3_600_000).toISOString(), ultimaDelaEm: new Date(DIA - 60_000).toISOString() });
  await c.conversaDe(lead, [{ deMim: false, texto: "oi", ts: DIA - 60_000 }]);
  const envio = await enfileirar(c.banco, { agente: "vendas", canal: "whatsapp", lead, tipo: "resposta", texto: "Segue a chave pix: 51999990001", ateMensagem: DIA - 60_000 });
  const { despacho } = { despacho: criarDespacho({
    banco: c.banco, raiz: "/nao-usada", sessaoDe: async () => c.sessao, guardaDe: () => c.guarda, ocupados: c.chegada.ocupados, agora: () => c.ctx.relogio, sortear: () => 0,
    liberado: true, configDe: () => ({ ...PROSPECCAO_PADRAO, ensaio: SEM_ENSAIO }), donoDe: () => "ana", telegram: async (a) => { avisosTelegram.push(a); }, base: "https://p.test",
  }) };
  assert.equal(await despacho.tique("vendas"), "recusado");
  assert.equal(c.ctx.mandadas.length, 0);
  const e = await c.estadoDe(envio);
  assert.deepEqual([e.estado, e.motivo], ["recusado", "pix"]);
  const l = await lerLead(c.banco, lead);
  assert.equal(l.aguardandoDono.tipo, "interesse");
  assert.deepEqual((await listarAvisos(c.banco)).map((a) => a.tipo), ["esperando"]);
  assert.equal(avisosTelegram.length, 1);
  assert.equal(avisosTelegram[0].texto, "Zuki quer falar de pagamento. Está esperando você.");
  assert.ok(!JSON.stringify(avisosTelegram).includes("51999990001"));
});

test("N9: approved dry-run pending with PIX in text also barred", comBanco, async (t) => {
  const c = await montar(t, { liberado: true, ensaio: SEM_ENSAIO });
  const lead = await c.novoLead({ etapa: "respondeu", abordadaEm: new Date(DIA - 3_600_000).toISOString(), ultimaDelaEm: new Date(DIA - 60_000).toISOString() });
  await c.conversaDe(lead, [{ deMim: false, texto: "oi", ts: DIA - 60_000 }]);
  const envio = await enfileirar(c.banco, { agente: "vendas", canal: "whatsapp", lead, tipo: "resposta", texto: "manda o comprovante depois", ateMensagem: DIA - 60_000 });
  await marcarEnvio(c.banco, envio, { aprovado: true });
  assert.equal(await c.despacho.tique("vendas"), "recusado");
  assert.equal(c.ctx.mandadas.length, 0);
  assert.ok((await lerLead(c.banco, lead)).aguardandoDono);
});

// ---------- person wait before answering ----------
const HORA_SP = (hhmm, dia = "2026-12-03") => Date.parse(`${dia}T${hhmm}-03:00`);
async function respostaRecente(c, { ts = c.ctx.relogio - 2_000, texto = "Faço sim, quer ver?" } = {}) {
  const lead = await c.novoLead({ etapa: "abordada", abordadaEm: new Date(ts - 3_600_000).toISOString(), ultimaDelaEm: new Date(ts).toISOString() });
  const conversa = await c.conversaDe(lead, [{ deMim: false, texto: "vocês fazem pia?", ts }]);
  const envio = await enfileirar(c.banco, { agente: "vendas", canal: "whatsapp", lead, tipo: "resposta", texto, ateMensagem: ts });
  return { lead, conversa, envio, ts, texto };
}

test("freshly generated reply waits 20 s from her message without holding queue; then goes with 'typing…'", comBanco, async (t) => {
  const c = await montar(t, { liberado: true, ensaio: SEM_ENSAIO });
  const r = await respostaRecente(c);
  const a = await c.abertura();
  assert.equal(await c.despacho.tique("vendas"), "agendado");
  const alvo = r.ts + 20_000 - digitarMs(r.texto);
  const e = await c.estadoDe(r.envio);
  assert.deepEqual([e.estado, new Date(e.ate).getTime()], ["na-fila", alvo]);
  assert.deepEqual(c.ctx.agendados, [alvo - c.ctx.relogio]);
  // While waiting, rest of queue moves.
  assert.equal(await c.despacho.tique("vendas"), "enviado");
  assert.equal((await c.estadoDe(a.envio)).estado, "enviado");
  c.ctx.relogio = alvo;
  assert.equal(await c.despacho.tique("vendas"), "enviado");
  assert.equal(c.ctx.mandadas.at(-1).texto, r.texto);
  assert.deepEqual(c.ctx.digitou, [[r.conversa.jid, true]]);
  assert.deepEqual(c.ctx.dormiu, [digitarMs(r.texto)]);
});

test("acordar: scheduled reply does not stop loop; opening behind goes in same acordar", comBanco, async (t) => {
  const c = await montar(t, { liberado: true, ensaio: SEM_ENSAIO });
  const r = await respostaRecente(c);
  const a = await c.abertura();
  await c.despacho.acordar("vendas");
  assert.equal((await c.estadoDe(a.envio)).estado, "enviado");
  assert.equal((await c.estadoDe(r.envio)).estado, "na-fila");
});

test("she writes again during wait: at the time, old reply refused and round woken", comBanco, async (t) => {
  const acordadas = [];
  const c = await montar(t, { liberado: true, ensaio: SEM_ENSAIO, extraDespacho: { despertar: (agente) => acordadas.push(agente) } });
  const r = await respostaRecente(c);
  assert.equal(await c.despacho.tique("vendas"), "agendado");
  await c.banco.consultar("insert into prospeccao_mensagens (conversa, msg_id, de_mim, texto, ts, ao_vivo) values ($1, 'NOVA', false, 'e granito?', $2, true)", [r.conversa.id, r.ts + 8_000]);
  c.ctx.relogio = r.ts + 20_000;
  assert.equal(await c.despacho.tique("vendas"), "recusado");
  assert.match((await c.estadoDe(r.envio)).motivo, /^ela-escreveu/);
  assert.deepEqual([c.ctx.mandadas.length, acordadas], [0, ["vendas"]]);
});

test("answer hours: 21:59 goes after wait; 22:01 and 07:59 held to 8h", comBanco, async (t) => {
  const c = await montar(t, { liberado: true, ensaio: SEM_ENSAIO, agora: HORA_SP("21:59:00") });
  const tarde = await respostaRecente(c);
  assert.equal(await c.despacho.tique("vendas"), "agendado");
  c.ctx.relogio = new Date((await c.estadoDe(tarde.envio)).ate).getTime();
  assert.equal(await c.despacho.tique("vendas"), "enviado");

  c.ctx.relogio = HORA_SP("22:01:00");
  const noite = await respostaRecente(c);
  assert.equal(await c.despacho.tique("vendas"), "agendado");
  const ate = new Date((await c.estadoDe(noite.envio)).ate).getTime();
  assert.equal(ate, HORA_SP("08:00:20", "2026-12-04") - digitarMs(noite.texto));
  c.ctx.relogio = HORA_SP("07:59:00", "2026-12-04");
  assert.equal(await c.despacho.tique("vendas"), "vazio", "às 7:59 ainda não");
  c.ctx.relogio = ate;
  assert.equal(await c.despacho.tique("vendas"), "enviado");

  const cedo = await respostaRecente(c, { ts: HORA_SP("07:59:00", "2026-12-05") });
  c.ctx.relogio = HORA_SP("07:59:00", "2026-12-05");
  assert.equal(await c.despacho.tique("vendas"), "agendado");
  assert.equal(new Date((await c.estadoDe(cedo.envio)).ate).getTime(), HORA_SP("08:00:20", "2026-12-05") - digitarMs(cedo.texto));
  assert.equal(c.ctx.mandadas.length, 2);
});

test("reply going to dry run does not wait: becomes bell request at once", comBanco, async (t) => {
  const c = await montar(t, { liberado: true });
  await respostaRecente(c);
  assert.equal(await c.despacho.tique("vendas"), "ensaio");
  assert.deepEqual(c.ctx.agendados, []);
});
