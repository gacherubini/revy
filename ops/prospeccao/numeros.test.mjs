// Numbers per niche: reply rate only with who talked (wrote after our second message), stages reached (by history and inferred), date filter and
// breakdown by city/group. No lead text in output.
import test from "node:test";
import assert from "node:assert/strict";
import { bancoDeTeste, semBanco } from "../testes/banco-teste.mjs";
import { inserirLead } from "./leads.mjs";
import { salvarNicho } from "./nichos.mjs";
import { escreveuDepoisDaSegunda, lerDesde, numerosDoAgente } from "./numeros.mjs";
import { criarTools } from "./tools.mjs";

const comBanco = { skip: semBanco };
const AGORA = Date.parse("2026-12-16T15:00:00Z");
const DIA = 24 * 60 * 60 * 1000;
const iso = (ms) => new Date(ms).toISOString();
const nicho = (slug) => ({ slug, nome: slug, canal: "whatsapp", buscas: [slug], cidades: [{ nome: "Canoas", lat: -29.9, lon: -51.1 }], entra: [slug], corta: [] });
const SEGREDO = "Loja Segredo 51999990001";

let n = 0;
async function lead(banco, extra) {
  n++;
  return inserirLead(banco, { agente: "vendas", canal: "whatsapp", nome: `${SEGREDO} ${n}`, telefone: `+55519999${String(n).padStart(5, "0")}`, cidade: "Canoas", grupo: "sem-site", ...extra });
}
async function conversa(banco, leadId, mensagens) {
  const { rows: [c] } = await banco.consultar("insert into prospeccao_conversas (agente, jid, lead) values ('vendas', $1, $2) returning id", [`${leadId}@s.whatsapp.net`, leadId]);
  let i = 0;
  for (const [deMim, ts, msgId] of mensagens) {
    await banco.consultar("insert into prospeccao_mensagens (conversa, msg_id, de_mim, texto, ts) values ($1, $2, $3, $4, $5)", [c.id, msgId ?? `m${leadId}-${i}`, deMim, SEGREDO, ts]);
    i++;
  }
}
const envio = (banco, leadId, nichoSlug, tipo, estado, quando, motivo = null) => banco.consultar(
  "insert into prospeccao_envios (agente, canal, lead, tipo, nicho, estado, motivo, criado, enviado_em) values ('vendas', 'whatsapp', $1, $2, $3, $4, $5, $6, $7)",
  [leadId, tipo, nichoSlug, estado, motivo, iso(quando), estado === "enviado" ? iso(quando) : null]);

// marmoraria (active): 4 approached 2 days ago; 2 people, 1 automatic, 1 no reply after reminder; 2 still queued.
// moveis (paused): 2 approached 20 days ago (1 person, legacy without resposta_de, negociando; 1 perdido) and 1 2 days ago (no reply).
async function montar(banco) {
  await salvarNicho(banco, { agente: "vendas", nicho: nicho("marmoraria"), estado: "ativo" });
  await salvarNicho(banco, { agente: "vendas", nicho: nicho("moveis"), estado: "pausado" });
  const ab = AGORA - 2 * DIA;
  const m1 = await lead(banco, { nicho: "marmoraria", etapa: "viu-print", abordadaEm: iso(ab), respostaDe: "gente", ultimaDelaEm: iso(ab + 30 * 60000), printEm: iso(ab + 40 * 60000) });
  await conversa(banco, m1, [[true, ab], [false, ab + 30 * 60000]]);
  await envio(banco, m1, "marmoraria", "abertura", "enviado", ab);
  await envio(banco, m1, "marmoraria", "segunda", "enviado", ab + 40 * 60000);
  const m2 = await lead(banco, { nicho: "marmoraria", cidade: "Esteio", grupo: "site-fraco", etapa: "negociando", abordadaEm: iso(ab), respostaDe: "gente", aguardandoDono: { tipo: "interesse", desde: iso(ab + DIA), motivo: "fechar" } });
  await conversa(banco, m2, [[true, ab], [false, ab + 90 * 60000]]);
  await envio(banco, m2, "marmoraria", "abertura", "enviado", ab);
  // New history: went through viu-exemplo before negotiating.
  await banco.consultar("insert into prospeccao_eventos (agente, lead, tipo, dados) values ('vendas', $1, 'etapa', $2)", [m2, JSON.stringify({ de: "respondeu", para: "viu-exemplo" })]);
  const m3 = await lead(banco, { nicho: "marmoraria", etapa: "abordada", abordadaEm: iso(ab), respostaDe: "automatica", ultimaDelaEm: iso(ab + 1000) });
  await conversa(banco, m3, [[true, ab], [false, ab + 1000]]);
  await envio(banco, m3, "marmoraria", "abertura", "enviado", ab);
  const m4 = await lead(banco, { nicho: "marmoraria", etapa: "abordada", abordadaEm: iso(ab), lembreteEm: iso(ab + DIA) });
  await envio(banco, m4, "marmoraria", "abertura", "enviado", ab);
  await envio(banco, m4, "marmoraria", "lembrete", "enviado", ab + DIA);
  const f1 = await lead(banco, { nicho: "marmoraria" });
  await envio(banco, f1, "marmoraria", "abertura", "recusado", ab, "fora do horário: 18h");
  await lead(banco, { nicho: "marmoraria" });

  const velho = AGORA - 20 * DIA;
  const v1 = await lead(banco, { nicho: "moveis", etapa: "negociando", abordadaEm: iso(velho), exemploEm: iso(velho + DIA) });
  await envio(banco, v1, "moveis", "abertura", "enviado", velho);
  const v2 = await lead(banco, { nicho: "moveis", etapa: "perdido", motivoPerda: "Sem interesse", abordadaEm: iso(velho) });
  await envio(banco, v2, "moveis", "abertura", "enviado", velho);
  const v3 = await lead(banco, { nicho: "moveis", etapa: "abordada", abordadaEm: iso(ab) });
  await envio(banco, v3, "moveis", "abertura", "enviado", ab);
  await lead(banco, { nicho: "moveis", etapa: "perdido", motivoPerda: "nota baixa" });
  // Legacy lost without abordada_em, but they wrote: was approached (and not counted in date filter).
  const v4 = await lead(banco, { nicho: "moveis", etapa: "perdido", motivoPerda: "sem interesse", ultimaDelaEm: iso(velho + DIA) });
  await conversa(banco, v4, [[false, velho + DIA]]);
  // Another agent does not enter.
  await inserirLead(banco, { agente: "outro", canal: "whatsapp", nicho: "marmoraria", nome: "X", etapa: "abordada", abordadaEm: iso(ab) });
}

test("lerDesde: tudo, Nd e data", () => {
  assert.equal(lerDesde(undefined, AGORA), null);
  assert.equal(lerDesde("tudo", AGORA), null);
  assert.equal(lerDesde("7d", AGORA).getTime(), AGORA - 7 * DIA);
  assert.equal(lerDesde("2026-12-01", AGORA).toISOString(), "2026-12-01T03:00:00.000Z");
  assert.throws(() => lerDesde("ontem", AGORA), /desde/);
});

test("escreveuDepoisDaSegunda: rajada de 60 s é uma só; a nossa segunda é a 1ª nossa depois da 1ª dela", () => {
  const S = 1000;
  assert.equal(escreveuDepoisDaSegunda([], [10 * S]), false);
  assert.equal(escreveuDepoisDaSegunda([1 * S], []), false, "sem a nossa segunda");
  assert.equal(escreveuDepoisDaSegunda([1 * S], [300 * S]), false, "automática só, uma rajada");
  assert.equal(escreveuDepoisDaSegunda([1 * S, 30 * S, 80 * S], [20 * S]), false, "3 mensagens a até 60 s: uma rajada, mesmo com a nossa no meio");
  assert.equal(escreveuDepoisDaSegunda([1 * S, 600 * S], [300 * S]), true, "escreveu depois da nossa segunda");
  assert.equal(escreveuDepoisDaSegunda([1 * S, 200 * S], [300 * S]), false, "duas rajadas antes da nossa segunda");
});

test("numeros: dois nichos, taxa só com quem conversou, etapas alcançadas e envios", comBanco, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  await montar(banco);
  const r = await numerosDoAgente(banco, { agente: "vendas", agora: AGORA });
  assert.equal(r.desde, "tudo");
  assert.match(r.nota, /inferidas/);
  assert.match(r.nota, /só quem conversou/);
  const [mar, mov] = ["marmoraria", "moveis"].map((s) => r.nichos.find((x) => x.nicho === s));

  assert.equal(mar.estado, "ativo");
  assert.equal(mar.abordados, 4);
  assert.deepEqual(mar.respostas, { qualquer: 3, automaticas: 1, soUmaVez: 0, conversaram: 2 });
  assert.equal(mar.taxaResposta, 50, "a automática fica fora da taxa");
  assert.equal(mar.taxaQualquerResposta, 75);
  assert.equal(mar.semResposta, 1);
  assert.equal(mar.viuPrint, 1);
  assert.equal(mar.viuExemplo, 1, "pelo histórico de etapas");
  assert.equal(mar.negociando, 1);
  assert.deepEqual(mar.passadosAoDono, { total: 1, motivos: [{ motivo: "fechar", vezes: 1 }] });
  assert.equal(mar.fechados, 0);
  assert.equal(mar.aindaNaFila, 2);
  assert.equal(mar.medianaPrimeiraRespostaMin, 60, "mediana de 30 e 90 min, só pessoa");
  assert.deepEqual(mar.envios.enviados, { abertura: 4, segunda: 1, lembrete: 1 });
  assert.equal(mar.envios.recusados, 1);
  assert.deepEqual(mar.envios.motivosRecusa, [{ motivo: "fora do horário", vezes: 1 }]);

  assert.equal(mov.estado, "pausado");
  assert.equal(mov.abordados, 4);
  assert.deepEqual(mov.respostas, { qualquer: 2, automaticas: 0, soUmaVez: 1, conversaram: 1 }, "legado em negociando conversou");
  assert.equal(mov.taxaResposta, 25);
  assert.equal(mov.viuExemplo, 1, "inferido de exemplo_em");
  assert.deepEqual(mov.perdidos, { total: 2, motivos: [{ motivo: "sem interesse", vezes: 2 }] });
  assert.equal(mov.descartadosNaFila, 1);
  assert.equal(mov.medianaPrimeiraRespostaMin, null);

  const texto = JSON.stringify(r);
  for (const proibido of ["Segredo", "5199999", "whatsapp.net"]) assert.ok(!texto.includes(proibido), proibido);
});

test("numeros: desde filtra pela abertura; nicho e por abrem só um nicho", comBanco, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  await montar(banco);
  const r = await numerosDoAgente(banco, { agente: "vendas", desde: "7d", agora: AGORA });
  assert.equal(r.desde, "2026-12-09");
  const mov = r.nichos.find((x) => x.nicho === "moveis");
  assert.equal(mov.abordados, 1, "os de 20 dias atrás saem");
  assert.equal(mov.taxaResposta, 0);
  assert.equal(mov.perdidos.total, 0);
  assert.deepEqual(mov.envios.enviados, { abertura: 1 });
  assert.equal(r.nichos.find((x) => x.nicho === "marmoraria").abordados, 4);

  const so = await numerosDoAgente(banco, { agente: "vendas", nicho: "marmoraria", por: "cidade", agora: AGORA });
  assert.deepEqual(so.nichos.map((x) => x.nicho), ["marmoraria"]);
  const { cidade } = so.nichos[0].por;
  assert.equal(cidade.Canoas.abordados, 3);
  assert.equal(cidade.Esteio.abordados, 1);
  assert.equal(cidade.Esteio.taxaResposta, 100);
  const grupo = (await numerosDoAgente(banco, { agente: "vendas", nicho: "marmoraria", por: "grupo", agora: AGORA })).nichos[0].por.grupo;
  assert.equal(grupo["site-fraco"].abordados, 1);
  await assert.rejects(numerosDoAgente(banco, { agente: "vendas", nicho: "nada", agora: AGORA }), /nicho não encontrado/);
  await assert.rejects(numerosDoAgente(banco, { agente: "vendas", por: "bairro", agora: AGORA }), /por: cidade ou grupo/);
});

test("tool numeros: no perfil do dono, não na rodada", comBanco, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  await montar(banco);
  const tools = criarTools({ banco, buscas: { iniciar: async () => assert.fail("sem busca") }, raiz: "/nao-usada", agora: () => AGORA });
  const r = await tools.executar({ agente: "vendas", perfil: "dono", dono: "ana", execucao: null }, "numeros", { nicho: "moveis" });
  assert.equal(r.nichos[0].abordados, 4);
  await assert.rejects(tools.executar({ agente: "vendas", perfil: "respostas", execucao: null }, "numeros", {}), /tool indisponível/);
});

test("numeros: conversou é escrever depois da nossa segunda; automática e uma rajada só ficam fora", comBanco, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  await salvarNicho(banco, { agente: "vendas", nicho: nicho("vidracaria"), estado: "ativo" });
  const ab = AGORA - 2 * DIA;
  const S = 1000;
  const novo = async (extra, msgs, envios = []) => {
    const id = await lead(banco, { nicho: "vidracaria", etapa: "respondeu", abordadaEm: iso(ab), ...extra });
    await conversa(banco, id, [[true, ab], ...msgs]);
    await envio(banco, id, "vidracaria", "abertura", "enviado", ab);
    for (const [tipo, quando] of envios) await envio(banco, id, "vidracaria", tipo, "enviado", quando);
    return id;
  };
  // Only automatic reply (one burst) and our reply after: did not talk.
  await novo({}, [[false, ab + S], [true, ab + 300 * S]]);
  // Answered after our second (ours only in prospeccao_envios): talked.
  await novo({}, [[false, ab + 600 * S], [false, ab + 1200 * S]], [["resposta", ab + 720 * S]]);
  // Marked automatic, but wrote again after our second: someone took over, talked.
  await novo({ respostaDe: "automatica" }, [[false, ab + 2 * S], [true, ab + 300 * S], [false, ab + 7200 * S]]);
  // Marked person without our second: agent judged, talked.
  await novo({ respostaDe: "gente" }, [[false, ab + 3600 * S]]);
  // Burst of 3 within 60 s, with our quick reply in middle: one burst, did not talk.
  await novo({}, [[false, ab + S], [false, ab + 30 * S], [false, ab + 80 * S]], [["resposta", ab + 20 * S]]);
  // Reminder is not our second: automatic firing again on it does not count.
  const lem = await novo({ etapa: "abordada" }, [[false, ab + S], [true, ab + DIA, "lembrete-1"], [false, ab + DIA + 5 * S]]);
  await banco.consultar(
    "insert into prospeccao_envios (agente, canal, lead, tipo, nicho, estado, criado, enviado_em, msg_id) values ('vendas', 'whatsapp', $1, 'lembrete', 'vidracaria', 'enviado', $2, $2, 'lembrete-1')",
    [lem, iso(ab + DIA)]);

  const [vid] = (await numerosDoAgente(banco, { agente: "vendas", nicho: "vidracaria", agora: AGORA })).nichos;
  assert.equal(vid.abordados, 6);
  assert.deepEqual(vid.respostas, { qualquer: 6, automaticas: 0, soUmaVez: 3, conversaram: 3 });
  assert.equal(vid.taxaResposta, 50);
  assert.equal(vid.taxaQualquerResposta, 100);
});
