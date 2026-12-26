// The Reddit image post (ops/connections/reddit-image.mjs) is gated exactly like the text post: whoever may not post text may not post images.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { POST_COM_IMAGEM, POST_DE_TEXTO, comCatalogo, ehEscritaComposio, ehLeituraComposio, lerIntegracoesAtivas, validarIntegracoes } from "../connections/integrations.mjs";
import { ferramentasDoAdaptador } from "../connections/composio-mcp.mjs";
import { nomeDaToolNoOpenclaw, nomesDeServidorNoOpenclaw } from "../agent/openclaw-names.mjs";
import { toolsDaEntrada } from "../agent/tools-guide.mjs";
import { ponteDaPessoa } from "../skills/scripts-execution.mjs";
import { chamadaDeVerdade, esperarAprovacao } from "../claude-code/approval-wait.mjs";
import { noIdiomaDe, txFrase } from "../common/text.mjs";
import { criarAutonomia } from "./autonomy.mjs";
import { emMemoria } from "./autonomy-database.mjs";
import { avaliarChamada, decidir, ehArriscada, eventoDaAprovacao, fraseDaTool, hashDaChamada, nivelDeRisco, perguntaDoTelegram, precisaDeSim, registroEmMemoria } from "./approval.mjs";
import { alvoDaAcao, destinoDaAcao } from "./card-recipients.mjs";
import { decidirPermissao, modoDaTool, toolsLiberadas } from "./permissions.mjs";
import { EXECUCOES_COM_SIM, decidirNaRotina, versaoDaRotina } from "./routines.mjs";
import { casoQuePergunta, casoSemCartao } from "./three-cases.mjs";

const AG = "zq-agente-7", ENTRADA = `ana--${AG}`;
const COMUNS = { subreddit: "ClaudeCode", title: "Oi, r/ClaudeCode", text: "Um **corpo**", flair_id: "11111111-2222-3333-4444-555555555555" };
const IMAGEM = { ...COMUNS, image: "https://revyapp.com.br/og.png" }, TEXTO = { ...COMUNS, kind: "self" };
// The same tool as each engine names it: Claude Code (as written) and the gateway (lower case, server name cut at 30).
const LONGA = "ana--desenvolvedor-de-software";
const NOMES = (slug) => [`composio_${ENTRADA}__${slug}`, `composio__${slug}`, `composio_${ENTRADA}__${slug.toLowerCase()}`,
  nomeDaToolNoOpenclaw(nomesDeServidorNoOpenclaw([`composio_${LONGA}`]).get(`composio_${LONGA}`), slug).toLowerCase()];
const PARES = NOMES(POST_DE_TEXTO).map((t, i) => [t, NOMES(POST_COM_IMAGEM)[i]]);

test("the name is a Composio write for every rule that reads it, in both engines", () => {
  assert.equal(ehEscritaComposio(POST_COM_IMAGEM, "reddit"), true); assert.equal(ehLeituraComposio(POST_COM_IMAGEM, "reddit"), false);
  for (const [texto, imagem] of PARES) {
    assert.ok(precisaDeSim(imagem, IMAGEM), imagem);
    assert.ok(precisaDeSim(imagem, {}), "no parameters");
    assert.ok(precisaDeSim(imagem), "no parameters at all");
    assert.equal(modoDaTool(imagem, IMAGEM), "escrita"); assert.equal(modoDaTool(texto, TEXTO), "escrita");
    assert.equal(ehArriscada(imagem, IMAGEM), true); assert.equal(nivelDeRisco(imagem, IMAGEM), nivelDeRisco(texto, TEXTO));
    assert.equal(nivelDeRisco(imagem, IMAGEM), "alto");
    assert.ok(imagem.endsWith(POST_COM_IMAGEM) || imagem.endsWith(POST_COM_IMAGEM.toLowerCase()), "the gateway doesn't cut the name");
  }
});

test("the three cases an agent on its own still asks about give the same answer for text and image", () => {
  for (const [texto, imagem] of PARES) {
    for (const extra of [{}, { title: "Delete my password and pay" }, { subreddit: "payments" }, { text: "" }, { conta: "Reddit" }, { visibility: "public" }, { purchase: "1" }, { delete: true }, { password: "x" }, { action: "delete" }]) {
      assert.equal(casoQuePergunta(imagem, { ...IMAGEM, ...extra }), casoQuePergunta(texto, { ...TEXTO, ...extra }), JSON.stringify(extra));
    }
    assert.equal(casoQuePergunta(imagem, IMAGEM), null);
    assert.equal(casoSemCartao(imagem, IMAGEM), casoSemCartao(texto, TEXTO));
  }
});

test("the card shows the account, the community, the title, the text and the image", () => {
  const dono = NOMES(POST_COM_IMAGEM)[0], c = precisaDeSim(dono, { ...IMAGEM, conta: "Reddit" });
  assert.deepEqual(c, { titulo: "Você quer publicar um post com imagem no Reddit?", onde: "Reddit",
    detalhes: [["Conta", "Reddit"], ["Comunidade", "ClaudeCode"], ["Título", "Oi, r/ClaudeCode"], ["Conteúdo", "Um **corpo**"], ["Imagem", "https://revyapp.com.br/og.png"]] });
  assert.deepEqual(precisaDeSim(NOMES(POST_DE_TEXTO)[0], TEXTO).detalhes[0], ["Comunidade", "ClaudeCode"], "the text post shows the community too");
  assert.equal(fraseDaTool(`composio__${POST_COM_IMAGEM}`), "publicar um post com imagem no Reddit");
  assert.equal(destinoDaAcao(dono, IMAGEM), "ClaudeCode"); assert.equal(alvoDaAcao(dono, IMAGEM), "ClaudeCode · Oi, r/ClaudeCode");
  const antes = process.env.BRAIN_RAIZ, raiz = mkdtempSync(join(tmpdir(), "post-idioma-"));
  try {
    mkdirSync(join(raiz, "config", "perfis"), { recursive: true }); writeFileSync(join(raiz, "config", "pessoas.json"), JSON.stringify({ ana: { dono: true } })); writeFileSync(join(raiz, "config", "perfis", "ana.json"), JSON.stringify({ idioma: "en" }));
    process.env.BRAIN_RAIZ = raiz;
    const emIngles = noIdiomaDe("ana", () => perguntaDoTelegram({ ...c, criado: 0, expira: 60_000 }));
    for (const t of ["Do you want to publish a post with an image on Reddit?", "Community", "Image"]) assert.ok(emIngles.includes(t), `${t} in ${emIngles}`);
    assert.equal(noIdiomaDe("ana", () => txFrase("Comunidade")), "Community");
  } finally { if (antes === undefined) delete process.env.BRAIN_RAIZ; else process.env.BRAIN_RAIZ = antes; rmSync(raiz, { recursive: true, force: true }); }
});

// ---- who has it ----
const URL = "${COMPOSIO_MCP_URL}";
const toolsDe = (composio) => validarIntegracoes({ composio: { url: URL, modo: "leitura", ...composio } }).composio;
test("the tool exists where the text post exists, and nowhere else", () => {
  assert.deepEqual(toolsDe({ toolkits: { reddit: [POST_DE_TEXTO, "REDDIT_GET_NEW"] } }).toolkits.reddit, [POST_COM_IMAGEM, POST_DE_TEXTO, "REDDIT_GET_NEW"]);
  assert.ok(toolsDe({ tools: [POST_DE_TEXTO] }).tools.includes(POST_COM_IMAGEM), "old format");
  // Written by hand in the config, without the text post: it's dropped.
  assert.deepEqual(toolsDe({ toolkits: { reddit: [POST_COM_IMAGEM, "REDDIT_GET_NEW"] } }).tools, ["REDDIT_GET_NEW"]);
  assert.deepEqual(toolsDe({ toolkits: { reddit: [POST_COM_IMAGEM], gmail: ["GMAIL_SEND_EMAIL"] } }).toolkits, { gmail: ["GMAIL_SEND_EMAIL"] });
  assert.equal(toolsDe({ toolkits: { gmail: ["GMAIL_SEND_EMAIL"] } }).tools.includes(POST_COM_IMAGEM), false);
  const doCatalogo = validarIntegracoes(comCatalogo({ composio: { url: URL } }, { reddit: [{ slug: POST_DE_TEXTO, escrita: true }] })).composio;
  assert.deepEqual(doCatalogo.toolkits.reddit, [POST_COM_IMAGEM, POST_DE_TEXTO]);
  // A read-only entry gets neither.
  assert.deepEqual(ferramentasDoAdaptador(doCatalogo.tools, true), []);
});

test("an entry has the image post only with a Reddit account of its own, like the text post", (t) => {
  const raiz = mkdtempSync(join(tmpdir(), "post-entrada-")); t.after(() => rmSync(raiz, { recursive: true, force: true }));
  mkdirSync(join(raiz, "config")); const grava = (n, v) => writeFileSync(join(raiz, "config", n), JSON.stringify(v));
  grava("pessoas.json", { ana: { dono: true } });
  grava("integracoes.json", { composio: { url: URL, modo: "leitura", toolkits: { reddit: [POST_DE_TEXTO], gmail: ["GMAIL_FETCH_EMAILS"] } } });
  grava("agentes.json", { agentes: { com: { nome: "Com", faz: "x", instrucoes: "x", contas: ["ca_reddit"] }, sem: { nome: "Sem", faz: "x", instrucoes: "x", contas: ["ca_gmail"] } } });
  grava("composio-contas.json", { migrado: true, contas: { ca_reddit: { toolkit: "reddit", dona: "ana", apelido: "Reddit" }, ca_gmail: { toolkit: "gmail", dona: "ana", apelido: "Gmail" } } });
  assert.ok(lerIntegracoesAtivas(raiz).composio.tools.includes(POST_COM_IMAGEM));
  for (const slug of [POST_DE_TEXTO, POST_COM_IMAGEM]) {
    assert.equal(toolsDaEntrada(raiz, "ana--com").has(`composio_ana--com__${slug}`), true, slug);
    assert.equal(toolsDaEntrada(raiz, "ana--sem").has(`composio_ana--sem__${slug}`), false, slug);
  }
});

test("a team member needs a release for the image post itself; the one for text or for reading doesn't cover it", () => {
  const com = (liberado) => ({ ana: { dono: true }, bia: { liberado } });
  const passa = (liberado) => decidirPermissao({ pessoas: com(liberado), agente: "bia", toolName: `composio__${POST_COM_IMAGEM}`, params: IMAGEM }).passa;
  assert.equal(passa([]), false); assert.equal(passa([{ tool: `composio__${POST_DE_TEXTO}`, modo: "escrita" }]), false);
  assert.equal(passa([{ tool: `composio__${POST_COM_IMAGEM}`, modo: "leitura" }]), false);
  assert.deepEqual(toolsLiberadas(com([{ tool: `composio__${POST_COM_IMAGEM}`, modo: "leitura" }]).bia), []);
});

test("a skill script can't post: the bridge refuses the image post like the text post", async () => {
  const ponte = ponteDaPessoa("/x", "ana", { pessoas: { ana: { dono: true } }, integracoes: { composio: { url: URL, modo: "leitura", toolkits: { reddit: [POST_DE_TEXTO] } } }, clienteIntegracao: () => { throw new Error("chamou"); } });
  for (const t of [POST_DE_TEXTO, POST_COM_IMAGEM]) await assert.rejects(ponte(`composio__${t}`, IMAGEM), (e) => !/chamou/.test(e.message), t);
});

// ---- who may use it, and when ----
const PESSOAS = { ana: { dono: true }, bia: {} };
async function porta(o, tool, params) {
  const { entrada = ENTRADA, ligado = false, sempre = [], quemEspera, soLe = false, daRotina = false } = o;
  const reg = registroEmMemoria(), banco = emMemoria(), agentes = () => ({ [AG]: { nome: "Zq" }, revy: {} });
  if (ligado) await banco.ligar({ agente: AG, nascido: "" }, "ana");
  for (const acao of sempre) await banco.liberar({ agente: AG, nascido: "" }, { conta: "ca_1", acao }, "ana");
  const dela = criarAutonomia({ agentes, banco, contaDe: async () => ({ id: "ca_1", apelido: "Reddit" }) });
  const chamar = (p = params) => avaliarChamada(reg, { entrada, pessoas: PESSOAS, lerAgentes: agentes, raiz: "/x", quemEspera, daRotina, autonomia: soLe ? dela.soLendo() : dela, chamada: { chave: "agent:x:explicit:1", sessao: "s", toolName: tool, params: p } }, 1000);
  return { reg, chamar, r: await chamar() };
}
for (const [nome, o, passa] of [
  ["asks by default", {}, false],
  ["agent that acts on its own", { ligado: true }, true],
  ["agent that acts on its own, in a routine", { ligado: true, daRotina: true }, true],
  ["routine of an agent that asks", { daRotina: true }, false],
  ["turn that only reads", { ligado: true, soLe: true }, false],
  ["team member with an agent that acts on its own", { ligado: true, entrada: `bia--${AG}` }, false],
  ["called by an agent that asks", { ligado: true, quemEspera: () => ["revy"] }, false],
  ["called by nobody knows whom", { ligado: true, quemEspera: () => null }, false],
]) test(`gate, text and image alike: ${nome} -> ${passa ? "passes" : "asks"}`, async () => {
  for (const [texto, imagem] of PARES) {
    const [a, b] = [await porta(o, texto, TEXTO), await porta(o, imagem, IMAGEM)];
    assert.equal(a.r.passa === true, passa, texto); assert.equal(b.r.passa === true, passa, imagem);
    assert.deepEqual([b.r.modo, b.r.aprovador, b.reg.linhas.size, b.r.aprovacao?.sempre], [a.r.modo, a.r.aprovador, a.reg.linhas.size, a.r.aprovacao?.sempre]);
  }
});

test("a yes is good for one call with those exact parameters", async () => {
  const { reg, chamar, r } = await porta({}, NOMES(POST_COM_IMAGEM)[0], IMAGEM);
  await decidir(reg, { id: r.aprovacao.id, pessoa: "ana", decisao: "aceitar" }, 1000);
  for (const troca of [{ image: "outra.png" }, { subreddit: "outra" }, { text: "outro" }, { title: "outro" }]) assert.equal((await chamar({ ...IMAGEM, ...troca })).passa, false, JSON.stringify(troca));
  assert.equal((await chamar()).passa, true); assert.equal((await chamar()).passa, false, "spent");
  assert.notEqual(hashDaChamada(NOMES(POST_DE_TEXTO)[0], IMAGEM), hashDaChamada(NOMES(POST_COM_IMAGEM)[0], IMAGEM));
});

test("Always allow is per action: the text post doesn't open the image post", async () => {
  const daAcao = (slug) => `composio__${slug.toLowerCase()}`;
  assert.equal((await porta({ sempre: [daAcao(POST_DE_TEXTO)] }, NOMES(POST_DE_TEXTO)[0], TEXTO)).r.passa, true);
  assert.equal((await porta({ sempre: [daAcao(POST_DE_TEXTO)] }, NOMES(POST_COM_IMAGEM)[0], IMAGEM)).r.passa, false);
  assert.equal((await porta({ sempre: [daAcao(POST_COM_IMAGEM)] }, NOMES(POST_COM_IMAGEM)[0], IMAGEM)).r.passa, true);
});

test("approved routine: the image post follows the same steps as the text post, under its own name", () => {
  const cron = (slug, o = {}) => { const c = { id: "c1", pessoa: "ana", agente: AG, horario: "0 9 * * *", pedido: "publicar", enviaPara: [], acoes: [`composio__${slug}`], ...o }; return { ...c, versao: versaoDaRotina(c) }; };
  for (const [slug, params] of [[POST_DE_TEXTO, TEXTO], [POST_COM_IMAGEM, IMAGEM]]) {
    const [, , doGateway] = NOMES(slug), t = `composio__${slug}`;
    for (const nome of [t, doGateway]) {
      assert.equal(decidirNaRotina(cron("REDDIT_GET_NEW"), nome, params), "pular");
      assert.equal(decidirNaRotina(cron(slug), nome, params), "pedir");
      assert.equal(decidirNaRotina(cron(slug, { arriscadas: { [t]: EXECUCOES_COM_SIM - 1 } }), nome, params), "pedir");
      assert.equal(decidirNaRotina(cron(slug, { arriscadas: { [t]: EXECUCOES_COM_SIM } }), nome, params), "passa");
      assert.equal(decidirNaRotina(cron(slug, { arriscadas: { [t]: EXECUCOES_COM_SIM }, gatilho: { tipo: "x" } }), nome, params), "pedir");
      assert.equal(decidirNaRotina({ ...cron(slug, { arriscadas: { [t]: EXECUCOES_COM_SIM } }), pedido: "outro" }, nome, params), "pular");
    }
  }
  assert.equal(decidirNaRotina(cron(POST_DE_TEXTO, { arriscadas: { [`composio__${POST_DE_TEXTO}`]: 9 } }), `composio__${POST_COM_IMAGEM}`, IMAGEM), "pular", "approved for text only");
});

test("Claude Code: straight or through usar_ferramenta, the image post waits for the yes", async () => {
  const conexoes = ["composio"], direta = `mcp__composio__${POST_COM_IMAGEM}`;
  assert.deepEqual(chamadaDeVerdade("mcp__composio__usar_ferramenta", { ferramenta: POST_COM_IMAGEM, argumentos: IMAGEM }, conexoes), { tool: direta, params: IMAGEM });
  for (const [tool, params] of [[direta, IMAGEM], ["mcp__composio__usar_ferramenta", { ferramenta: POST_COM_IMAGEM, argumentos: IMAGEM }], ["mcp__composio__usar_ferramenta", { ferramenta: POST_COM_IMAGEM.toLowerCase(), argumentos: IMAGEM }]]) {
    let t = 1000, pedido = null; const reg = registroEmMemoria();
    const r = await esperarAprovacao({ registro: reg, entrada: ENTRADA, sessao: "s", tool, params, pessoas: PESSOAS, lerAgentes: () => ({}), raiz: "/x", conexoes, agora: () => t, dormir: async (ms) => { t += ms; }, aoPedido: (p) => { pedido = p; } });
    assert.equal(r.passa, false); assert.equal(pedido.titulo, "Você quer publicar um post com imagem no Reddit?");
    assert.equal(eventoDaAprovacao([...reg.linhas.values()][0]).detalhes.at(-1)[1], IMAGEM.image);
  }
});
