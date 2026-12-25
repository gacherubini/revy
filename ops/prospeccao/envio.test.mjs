// Send locks. Port of test/comandos.test.mjs (liberarEnvio, follow-up) and test/donos.test.mjs (ja-enviada) from
// old system, without `estado.conversas` envelope. All fake data.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ENVIO_LIBERADO, TEM_LINK, destino, digitarMs, ligarEnvio, liberar, quandoResponder } from "./envio.mjs";
import { TIPOS_ENVIO } from "./etapas.mjs";
import { PROSPECCAO_PADRAO } from "./config.mjs";

// 2026-10-21 is Wednesday. 15:00Z = 12:00 in SP.
const AGORA = new Date("2026-10-21T15:00:00Z");
const RITMO = PROSPECCAO_PADRAO.ritmo;
const LINK_TERCA = "2026-10-20T13:00:00Z";
const FOLLOW = "Oi! Conseguiu ver o exemplo?";

const lead = (extra = {}) => ({ id: 1, etapa: "fila", assumida: false, aguardandoDono: null, abordadaEm: null, lembreteEm: null, followUpEm: null, ...extra });
const codigo = (fn) => { try { fn(); } catch (e) { return e.code; } return null; };
const pedir = (envio, l, extra = {}) => liberar({ envio, lead: l, ritmo: RITMO, canal: "whatsapp", agora: AGORA, ...extra });
const el = (tipo, texto = "Oi, tudo bem?", extra = {}) => ({ tipo, texto, ...extra });
const tudoDesligado = Object.fromEntries(TIPOS_ENVIO.map((t) => [t, false]));

test("ENVIO_LIBERADO is true: real sending released in code; other keys decide", () => assert.equal(ENVIO_LIBERADO, true));

test("with false release, every type is dry run, even with switch on, dry run off and approved", () => {
  for (const tipo of TIPOS_ENVIO) {
    assert.equal(destino({ liberado: false, controle: { envioLigado: true }, ensaio: tudoDesligado, envio: { tipo, aprovado: true }, lead: lead(), agora: AGORA }), "ensaio");
  }
});

test("without passing `liberado` constant counts: switch on and dry run off go; switch off no", () => {
  for (const tipo of ["abertura", "resposta", "segunda"]) {
    assert.equal(destino({ controle: { envioLigado: true }, ensaio: tudoDesligado, envio: { tipo }, lead: lead(), agora: AGORA }), "enviar");
    assert.equal(destino({ controle: { envioLigado: false }, ensaio: tudoDesligado, envio: { tipo, aprovado: true }, lead: lead(), agora: AGORA }), "ensaio");
    assert.equal(destino({ controle: { envioLigado: true }, ensaio: { [tipo]: true }, envio: { tipo }, lead: lead(), agora: AGORA }), "ensaio");
  }
});

test("released destination: switch, type dry run and approval; imported waits 7 days after enabling", () => {
  const ligado = { envioLigado: true, envioLigadoEm: "2026-10-21T00:00:00Z" };
  const base = { liberado: true, controle: ligado, ensaio: tudoDesligado, lead: lead(), agora: AGORA };
  assert.equal(destino({ ...base, envio: { tipo: "abertura" } }), "enviar");
  assert.equal(destino({ ...base, controle: { envioLigado: false }, envio: { tipo: "abertura", aprovado: true } }), "ensaio");
  assert.equal(destino({ ...base, ensaio: { abertura: true }, envio: { tipo: "abertura" } }), "ensaio");
  assert.equal(destino({ ...base, ensaio: { abertura: true }, envio: { tipo: "abertura", aprovado: true } }), "enviar");
  const velho = lead({ importado: true });
  assert.equal(destino({ ...base, lead: velho, envio: { tipo: "lembrete", aprovado: true } }), "ensaio");
  assert.equal(destino({ ...base, lead: velho, envio: { tipo: "abertura", aprovado: true } }), "enviar");
  assert.equal(destino({ ...base, lead: velho, agora: new Date("2026-10-29T00:00:00Z"), envio: { tipo: "follow-up" } }), "enviar");
  // without link date no way to measure 7 days: imported stays in rehearsal
  assert.equal(destino({ ...base, controle: { envioLigado: true, envioLigadoEm: null }, lead: velho, envio: { tipo: "follow-up", aprovado: true } }), "ensaio");
});

test("ligarEnvio without release gives 409 and does not change control", () => {
  const controle = { envioLigado: false, envioLigadoEm: null };
  const copia = structuredClone(controle);
  try { ligarEnvio(controle, { liberado: false, agora: AGORA }); assert.fail("devia lançar"); } catch (e) { assert.equal(e.status, 409); assert.match(e.message, /ainda não foi liberado/); }
  assert.deepEqual(controle, copia);
  const novo = ligarEnvio(controle, { liberado: true, agora: AGORA });
  assert.equal(novo.envioLigado, true);
  assert.equal(novo.envioLigadoEm, AGORA.toISOString());
  assert.equal(controle.envioLigado, false);
  // Without passing `liberado`, constant counts (released): turns on.
  assert.equal(ligarEnvio(controle, { agora: AGORA }).envioLigado, true);
});

test("TEM_LINK catches url, www and domain", () => {
  for (const t of ["olha https://x.pages.dev", "www.loja.com", "travessa-moveis.pages.dev", "loja.com.br"]) assert.ok(TEM_LINK.test(t), t);
  for (const t of ["Oi, tudo bem?", "Bom dia! Vi a Loja Exemplo no Google."]) assert.ok(!TEM_LINK.test(t), t);
});

test("opening only from queue, without link, on hours, under cap and with interval", () => {
  const a = lead({ id: "a" });
  // 2 min after last opening: waits interval
  const r = pedir(el("abertura"), a, { ultimoFrioEm: "2026-10-21T14:58:00Z" });
  assert.equal(r.espera, "intervalo");
  assert.equal(r.ate.toISOString(), "2026-10-21T15:01:00.000Z");
  const depois = new Date("2026-10-21T15:02:00Z");
  const ok = pedir(el("abertura"), a, { agora: depois, ultimoFrioEm: "2026-10-21T14:58:00Z" });
  assert.equal(ok.ok, true);
  assert.ok(ok.esperarMin >= 3 && ok.esperarMin <= 8);
  assert.equal(codigo(() => pedir(el("abertura", "Oi! olha https://travessa-moveis.pages.dev"), a)), "link");
  assert.equal(codigo(() => pedir(el("abertura", "Oi! olha travessa-moveis.pages.dev"), a)), "link");
  assert.equal(codigo(() => pedir(el("abertura"), lead({ etapa: "abordada" }))), "etapa");
  assert.equal(codigo(() => pedir(el("abertura", "  "), a)), "entrada-invalida");
  assert.equal(codigo(() => pedir(el("outro"), a)), "entrada-invalida");
  const cheio = Array.from({ length: 30 }, (_, i) => ({ data: "2026-10-21", tipo: "abertura", i }));
  const t = pedir(el("abertura"), a, { envios: [{ data: "2026-10-20", tipo: "abertura" }, ...cheio] });
  assert.equal(t.espera, "teto");
  assert.equal(t.ate.toISOString(), "2026-10-22T12:00:00.000Z");
});

test("off hours and over cap is wait, not refusal (D8)", () => {
  const a = lead();
  const noite = pedir(el("abertura"), a, { agora: new Date("2026-10-21T22:00:00Z") });
  assert.equal(noite.espera, "horario");
  assert.equal(noite.ate.toISOString(), "2026-10-22T12:00:00.000Z");
  // Friday night waits until Monday 9h SP
  const sexta = pedir(el("abertura"), a, { agora: new Date("2026-10-23T22:00:00Z") });
  assert.equal(sexta.ate.toISOString(), "2026-10-26T12:00:00.000Z");
  // primeiro dia: teto 20
  const vinte = Array.from({ length: 20 }, () => ({ data: "2026-10-21", tipo: "abertura" }));
  assert.equal(pedir(el("abertura"), a, { envios: vinte }).espera, "teto");
  assert.equal(pedir(el("abertura"), a, { envios: vinte.slice(1) }).ok, true);
});

test("reminder: one only, of abordada, never on Instagram, and only after dias.lembrete", () => {
  const abordada = lead({ etapa: "abordada", abordadaEm: "2026-10-20T14:00:00Z" });
  assert.equal(pedir(el("lembrete"), abordada).ok, true);
  assert.equal(codigo(() => pedir(el("lembrete"), lead({ etapa: "respondeu", abordadaEm: abordada.abordadaEm }))), "etapa");
  assert.equal(codigo(() => pedir(el("lembrete"), { ...abordada, lembreteEm: AGORA.toISOString() })), "etapa");
  assert.equal(codigo(() => pedir(el("lembrete"), abordada, { canal: "instagram" })), "etapa");
  assert.equal(codigo(() => pedir(el("lembrete"), { ...abordada, abordadaEm: "2026-10-21T12:00:00Z" })), "cedo");
  assert.equal(codigo(() => pedir(el("lembrete"), abordada, { dias: { lembrete: 3 } })), "cedo");
  // who answered step 1 does not get step 2 as reminder
  assert.equal(codigo(() => pedir(el("lembrete"), { ...abordada, ultimaDelaEm: "2026-10-20T15:00:00Z" })), "etapa");
  assert.equal(pedir(el("lembrete"), { ...abordada, ultimaDelaEm: "2026-10-20T13:00:00Z" }).ok, true);
  // hours hold Friday's until Monday
  const sexta = pedir(el("lembrete"), { ...abordada, abordadaEm: "2026-10-22T14:00:00Z" }, { agora: new Date("2026-10-24T15:00:00Z") });
  assert.equal(sexta.espera, "horario");
  assert.equal(sexta.ate.toISOString(), "2026-10-26T12:00:00.000Z");
});

test("reply and second pass off hours, over cap and within interval, and do not count in cap", () => {
  const noite = new Date("2026-10-21T23:00:00Z");
  const cheio = Array.from({ length: 30 }, () => ({ data: "2026-10-21", tipo: "abertura", em: noite.toISOString() }));
  const l = lead({ etapa: "respondeu", abordadaEm: "2026-10-20T14:00:00Z", ultimaDelaEm: "2026-10-21T14:00:00Z", print: { arquivo: "x.png" } });
  const extra = { agora: noite, envios: cheio, ultimoFrioEm: noite.toISOString() };
  assert.deepEqual(pedir(el("resposta", "Tá aqui", { ateMensagem: 1 }), l, extra), { ok: true, esperarMin: 0 });
  assert.deepEqual(pedir(el("segunda", "Sou desenvolvedor"), l, extra), { ok: true, esperarMin: 0 });
  assert.equal(codigo(() => pedir(el("segunda"), lead({ ...l, print: null }), extra)), "etapa");
  assert.equal(pedir(el("segunda"), lead({ ...l, print: null }), { ...extra, temLink: true }).ok, true);
  assert.equal(codigo(() => pedir(el("segunda"), lead({ ...l, etapa: "negociando" }), extra)), "etapa");
  assert.equal(pedir(el("segunda"), lead({ ...l, etapa: "abordada" }), extra).ok, true);
  // only to who answered after opening
  assert.equal(codigo(() => pedir(el("segunda"), lead({ ...l, ultimaDelaEm: null }), extra)), "etapa");
  assert.equal(codigo(() => pedir(el("segunda"), lead({ ...l, etapa: "abordada", ultimaDelaEm: "2026-10-20T13:00:00Z" }), extra)), "etapa");
  // pending conversation and our recent last message do not hold reply or second
  const conversa = { pendente: true, ultimaNossa: { ts: noite.getTime() - 1000, papel: "abertura", rodada: 1 } };
  assert.equal(pedir(el("resposta", "ok", { rodada: 2, ateMensagem: 1 }), l, { ...extra, conversa }).ok, true);
});

test("lost, taken over and preview refuse; second and reply too", () => {
  assert.equal(codigo(() => pedir(el("resposta", "oi", { ateMensagem: 1 }), lead({ etapa: "perdido" }))), "etapa");
  assert.equal(codigo(() => pedir(el("resposta", "oi", { ateMensagem: 1 }), lead({ etapa: "respondeu", assumida: true }))), "assumida");
  assert.equal(codigo(() => pedir(el("abertura"), lead({ assumida: true }))), "assumida");
  assert.equal(codigo(() => pedir(el("previa", "oi"), lead({ etapa: "respondeu" }))), "etapa");
});

test("lead waiting owner gets no reminder, follow-up or second; reply only if approved", () => {
  const esp = lead({ etapa: "respondeu", aguardandoDono: { tipo: "duvida", desde: LINK_TERCA }, print: { arquivo: "x.png" } });
  for (const tipo of ["lembrete", "follow-up", "segunda", "abertura"]) assert.equal(codigo(() => pedir(el(tipo), esp)), "aguardando-dono", tipo);
  assert.equal(codigo(() => pedir(el("resposta"), esp)), "aguardando-dono");
  assert.equal(pedir(el("resposta", "ok", { aprovado: true, ateMensagem: 1 }), esp).ok, true);
});

test("reply refused when she wrote after ateMensagem; 3rd in row passes", () => {
  const l = lead({ etapa: "respondeu" });
  const e = el("resposta", "Oi", { ateMensagem: 1000 });
  assert.equal(codigo(() => pedir(el("resposta", "Oi"), l, { conversa: { ultimaDelaTs: 1000 } })), "entrada-invalida");
  assert.equal(pedir(e, l, { conversa: { ultimaDelaTs: 1000 } }).ok, true);
  assert.equal(codigo(() => pedir(e, l, { conversa: { ultimaDelaTs: 2000 } })), "ela-escreveu");
  assert.equal(codigo(() => pedir(e, l, { conversa: { ultimaDelaTs: 2000, recusasSeguidas: 1 } })), "ela-escreveu");
  assert.equal(pedir(e, l, { conversa: { ultimaDelaTs: 2000, recusasSeguidas: 2 } }).ok, true);
});

test("follow-up: business day after link, once only", () => {
  const l = lead({ etapa: "viu-exemplo", exemploEm: LINK_TERCA, ultimaDelaEm: "2026-10-20T12:59:00Z" });
  assert.equal(pedir(el("follow-up", FOLLOW), l).ok, true);
  assert.equal(codigo(() => pedir(el("follow-up", FOLLOW), l, { agora: new Date("2026-10-20T19:00:00Z") })), "cedo");
  assert.equal(pedir(el("follow-up", FOLLOW), l, { agora: new Date("2026-10-21T22:00:00Z") }).espera, "horario");
  assert.equal(codigo(() => pedir(el("follow-up", FOLLOW), { ...l, followUpEm: AGORA.toISOString() })), "etapa");
});

test("Friday follow-up goes Monday", () => {
  const l = lead({ etapa: "viu-exemplo", exemploEm: "2026-10-23T19:00:00Z" });
  assert.equal(pedir(el("follow-up", FOLLOW), l, { agora: new Date("2026-10-24T15:00:00Z") }).espera, "horario");
  assert.equal(pedir(el("follow-up", FOLLOW), l, { agora: new Date("2026-10-26T12:00:00Z") }).ok, true);
});

test("follow-up refused: other stage, she wrote after link, taken over, waiting owner", () => {
  assert.equal(codigo(() => pedir(el("follow-up", FOLLOW), lead({ etapa: "negociando", exemploEm: LINK_TERCA }))), "etapa");
  assert.equal(codigo(() => pedir(el("follow-up", FOLLOW), lead({ etapa: "viu-exemplo", exemploEm: LINK_TERCA, ultimaDelaEm: "2026-10-20T16:00:00Z" }))), "etapa");
  assert.equal(codigo(() => pedir(el("follow-up", FOLLOW), lead({ etapa: "viu-exemplo", exemploEm: LINK_TERCA, assumida: true }))), "assumida");
  assert.equal(codigo(() => pedir(el("follow-up", FOLLOW), lead({ etapa: "viu-exemplo", exemploEm: LINK_TERCA, aguardandoDono: { tipo: "duvida" } }))), "aguardando-dono");
});

test("follow-up respects cap and interval of counting ones", () => {
  const l = lead({ etapa: "viu-exemplo", exemploEm: LINK_TERCA });
  assert.equal(pedir(el("follow-up", FOLLOW), l, { ultimoFrioEm: "2026-10-21T14:58:00Z" }).espera, "intervalo");
  const depois = new Date("2026-10-21T15:02:00Z");
  assert.equal(pedir(el("follow-up", FOLLOW), l, { agora: depois, ultimoFrioEm: "2026-10-21T14:58:00Z" }).ok, true);
  const cheio = Array.from({ length: 30 }, () => ({ data: "2026-10-21", tipo: "abertura" }));
  assert.equal(pedir(el("follow-up", FOLLOW), l, { agora: depois, envios: [...cheio, { data: "2026-10-20", tipo: "abertura" }] }).espera, "teto");
});

test("reminder and follow-up with her unanswered message: conversation answers", () => {
  const abordada = lead({ etapa: "abordada", abordadaEm: "2026-10-20T14:00:00Z" });
  assert.equal(codigo(() => pedir(el("lembrete"), abordada, { conversa: { pendente: true } })), "pendente");
  const fu = lead({ etapa: "viu-exemplo", exemploEm: LINK_TERCA });
  assert.equal(codigo(() => pedir(el("follow-up", FOLLOW), fu, { conversa: { pendente: true } })), "pendente");
  assert.equal(pedir(el("abertura"), lead(), { conversa: { pendente: true } }).ok, true);
});

test("ja-enviada: repeated opening, reminder or follow-up of another round within 20 h", () => {
  const l = lead();
  const nossa = (extra) => ({ ultimaNossa: { ts: AGORA.getTime() - 3600_000, papel: "abertura", rodada: 7, ...extra } });
  assert.equal(codigo(() => pedir(el("abertura", "Oi", { rodada: 8 }), l, { conversa: nossa() })), "ja-enviada");
  // same round, old message (20 h) or no role (owner in hand) pass
  assert.equal(pedir(el("abertura", "Oi", { rodada: 7 }), l, { conversa: nossa() }).ok, true);
  assert.equal(pedir(el("abertura", "Oi", { rodada: 8 }), l, { conversa: nossa({ ts: AGORA.getTime() - 20 * 3600_000 }) }).ok, true);
  assert.equal(pedir(el("abertura", "Oi", { rodada: 8 }), l, { conversa: nossa({ papel: null }) }).ok, true);
  assert.equal(pedir(el("abertura", "Oi", { rodada: 8 }), l, { conversa: { ultimaNossa: null } }).ok, true);
});

// ---------- quandoResponder: person wait and reply hours ----------
// 2026-12-03 is Thursday; 3 h less in SP.
const SP = (hhmmss, dia = "2026-12-03") => new Date(`${dia}T${hhmmss}-03:00`);
const responder = (agora, extra = {}) => quandoResponder({ base: agora.getTime(), agora, ritmo: RITMO, texto: "Oi! Faço sim.", sortear: () => 0, ...extra });

test("quandoResponder: on hours, reply scheduled to her message + wait, minus 'typing…'", () => {
  const agora = SP("12:00:00");
  const q = responder(agora, { base: agora.getTime() - 5_000 });
  // draw 0: 20 s from their message; short text types 1.5 s + 13 × 60 ms.
  assert.equal(q.ate.getTime(), agora.getTime() - 5_000 + 20_000 - digitarMs("Oi! Faço sim."));
  // draw ~1: up to 45 s.
  const tarde = responder(agora, { base: agora.getTime(), sortear: () => 0.999999 });
  assert.ok(tarde.ate.getTime() > agora.getTime() + 44_000 - digitarMs("Oi! Faço sim.") && tarde.ate.getTime() <= agora.getTime() + 45_000);
});

test("quandoResponder: generation already past wait goes now without typing; near end, types only remainder", () => {
  const agora = SP("12:00:00");
  assert.deepEqual(responder(agora, { base: agora.getTime() - 60_000 }), { agora: true, digitarMs: 0 });
  assert.deepEqual(responder(agora, { base: agora.getTime() - 19_000 }), { agora: true, digitarMs: 1_000 });
});

test("quandoResponder: already scheduled, goes typing whole text; typing limited to 8 s and to wait", () => {
  const agora = SP("12:00:30");
  assert.deepEqual(responder(agora, { jaAgendada: true }), { agora: true, digitarMs: digitarMs("Oi! Faço sim.") });
  assert.equal(digitarMs("x".repeat(500)), 8_000);
  const semEspera = { ...RITMO, whatsapp: { ...RITMO.whatsapp, resposta: { min: 0, max: 0 } } };
  assert.deepEqual(responder(agora, { ritmo: semEspera }), { agora: true, digitarMs: 0 });
});

test("quandoResponder: 21:59 goes after wait, even if past 22h", () => {
  const agora = SP("21:59:50");
  const q = responder(agora);
  assert.ok(q.ate > agora && q.ate < SP("22:00:10"));
  // At scheduled time (past 22h), goes.
  assert.deepEqual(responder(SP("22:00:10"), { jaAgendada: true }), { agora: true, digitarMs: digitarMs("Oi! Faço sim.") });
});

test("quandoResponder: 22:01 held until 8h next day, plus wait and spread", () => {
  const texto = "Oi! Faço sim.";
  const q = responder(SP("22:01:00"));
  assert.equal(q.ate.getTime(), SP("08:00:00", "2026-12-04").getTime() + 20_000 - digitarMs(texto));
  const espalhada = responder(SP("22:01:00"), { sortear: () => 0.5 });
  const oito = SP("08:00:00", "2026-12-04").getTime();
  assert.ok(espalhada.ate.getTime() > oito + 32_000 && espalhada.ate.getTime() < oito + 32_500 + 150_000 + 1, "32,5 s de espera + 2,5 min de espalhamento");
  // Scheduled returning to dispatch long after end (WhatsApp down): holds again.
  assert.ok(responder(SP("23:30:00"), { jaAgendada: true }).ate > SP("08:00:00", "2026-12-04"));
});

test("quandoResponder: 07:59 held until 8h same day; hours apply all 7 days", () => {
  const q = responder(SP("07:59:00"));
  assert.equal(q.ate.getTime(), SP("08:00:00").getTime() + 20_000 - digitarMs("Oi! Faço sim."));
  // Sunday noon: in reply hours (cold one is weekdays only).
  assert.ok(responder(SP("12:00:00", "2026-12-06")).ate < SP("12:01:00", "2026-12-06"));
  const soAte18 = { ...RITMO, horarioRespostas: { inicio: 9, fim: 18, dias: [1, 2, 3, 4, 5] } };
  assert.ok(responder(SP("19:00:00"), { ritmo: soAte18 }).ate >= SP("09:00:00", "2026-12-04"));
});
