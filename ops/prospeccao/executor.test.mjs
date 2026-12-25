import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { PROVEDORES_CLAUDE_CODE } from "../agente/modelo.mjs";
import { criarVagas } from "../claude-code/vagas.mjs";
import { bancoDeTeste, semBanco, URL_TESTE } from "../testes/banco-teste.mjs";
import { criarExecutor } from "./executor.mjs";
import { conferirToken, pedirRespostas } from "./rodadas.mjs";

const comBanco = { skip: semBanco };
const esperar = (ms = 20) => new Promise((r) => setTimeout(r, ms));
const ate = async (cond, ms = 3000) => { const fim = Date.now() + ms; while (!(await cond())) { if (Date.now() > fim) throw new Error("não chegou lá"); await esperar(10); } };
const CHAVE = PROVEDORES_CLAUDE_CODE["claude-code-deepseek"].chave;
const LOTE = [{ lead: 1, jid: "5551999990011@s.whatsapp.net", ateMensagem: 1000 }];

function workspace({ bloco = {}, contas = null } = {}) {
  const raiz = mkdtempSync(join(tmpdir(), "prosp-exec-"));
  mkdirSync(join(raiz, "config"));
  writeFileSync(join(raiz, "config", "pessoas.json"), JSON.stringify({ ana: { nome: "Ana", dono: true } }));
  writeFileSync(join(raiz, "config", "cliente.json"), JSON.stringify({ modulos: { prospeccao: true, ...(contas && { contasClaude: true }) } }));
  if (contas) writeFileSync(join(raiz, "config", "contas-claude.json"), JSON.stringify({ padrao: "pessoal", contas: contas.map((nome) => ({ nome })) }));
  writeFileSync(join(raiz, "config", "agentes.json"), JSON.stringify({ agentes: { vendas: { nome: "Vendas", personagem: "prospeccao", faz: "", instrucoes: "", contas: [], prospeccao: bloco } } }));
  return raiz;
}

async function montar(t, { bloco, contas, env = { [CHAVE]: "chave-falsa" }, maximo = 2, rodar, tiqueMs = 3_600_000 } = {}) {
  const banco = await bancoDeTeste(t, { migrado: true });
  const raiz = workspace({ bloco, contas }), casa = mkdtempSync(join(tmpdir(), "prosp-exec-casa-"));
  const vagas = criarVagas({ maximo });
  const chamadas = [];
  const rodarFalso = rodar ?? (async (args) => { chamadas.push(args); return { texto: "ok", erro: null }; });
  const executor = criarExecutor({
    raiz, banco, vagas, porta: 8787, env, home: casa, tiqueMs, reconectarMs: 50,
    rodar: async (args) => { if (!rodar) return rodarFalso(args); chamadas.push(args); return rodar(args); },
    pastaDoProvedor: () => join(casa, "conta"),
    abrirEscuta: async () => { const c = new pg.Client({ connectionString: URL_TESTE }); c.on("error", () => {}); await c.connect(); return c; },
  });
  executor.iniciar();
  t.after(() => executor.parar());
  await ate(() => executor.escutando());
  const estadoDe = async (id) => (await banco.consultar("select estado, erro from prospeccao_rodadas where id = $1", [id])).rows[0];
  return { banco, vagas, executor, chamadas, estadoDe, casa };
}

test("NOTIFY makes dashboard pick round without waiting tick", comBanco, async (t) => {
  const { banco, chamadas, estadoDe } = await montar(t);
  const { rodada } = await pedirRespostas(banco, { agente: "vendas", lote: LOTE });
  await ate(async () => (await estadoDe(rodada)).estado === "pronta", 2000);
  assert.equal(chamadas.length, 1);
});

test("round uses block model (DeepSeek), restricted mode and respostas profile", comBanco, async (t) => {
  const { banco, chamadas, estadoDe } = await montar(t);
  const { rodada } = await pedirRespostas(banco, { agente: "vendas", lote: LOTE });
  await ate(async () => (await estadoDe(rodada)).estado === "pronta");
  const [a] = chamadas;
  assert.equal(a.restrito, true);
  assert.equal(a.provedor.modelo, PROVEDORES_CLAUDE_CODE["claude-code-deepseek"].modelo);
  assert.equal(a.provedor.baseUrl, PROVEDORES_CLAUDE_CODE["claude-code-deepseek"].baseUrl);
  const mcp = Object.values(a.mcpConfig.mcpServers)[0];
  assert.equal(mcp.env.PROSPECCAO_PERFIL, "respostas");
  assert.equal(mcp.env.PROSPECCAO_EXECUCAO, String(rodada));
  assert.equal(mcp.env.PROSPECCAO_PORTA, "8787");
  assert.deepEqual(a.settings.permissions.allow, a.tools);
  // Prompt carries batch (ids) and rules, no lead text.
  assert.match(a.texto, /lead 1/);
  assert.match(a.sistema, /dado de terceiro/);
});

test("token holds during round and dies when it closes", comBanco, async (t) => {
  let visto = null;
  const { banco, estadoDe } = await montar(t, {
    rodar: async (a) => {
      const env = Object.values(a.mcpConfig.mcpServers)[0].env;
      visto = { id: env.PROSPECCAO_EXECUCAO, token: env.PROSPECCAO_TOKEN, dentro: await conferirToken(banco, env.PROSPECCAO_EXECUCAO, env.PROSPECCAO_TOKEN) };
      return { texto: "", erro: null };
    },
  });
  const { rodada } = await pedirRespostas(banco, { agente: "vendas", lote: LOTE });
  await ate(async () => (await estadoDe(rodada)).estado === "pronta");
  assert.equal(visto.dentro.tipo, "respostas");
  assert.equal(await conferirToken(banco, visto.id, visto.token), null);
});

test("without slot round waits in queue; released slot it runs, and slot returns at end", comBanco, async (t) => {
  const { banco, vagas, estadoDe } = await montar(t, { maximo: 1, tiqueMs: 40 });
  // On start, executor sweeps queue holding slot while reading database: until back, tentar() returns null.
  let solta = null;
  await ate(() => (solta = vagas.tentar()) !== null);
  const { rodada } = await pedirRespostas(banco, { agente: "vendas", lote: LOTE });
  await esperar(150);
  assert.equal((await estadoDe(rodada)).estado, "na-fila");
  solta();
  await ate(async () => (await estadoDe(rodada)).estado === "pronta");
  await ate(() => vagas.livres() === 1);
});

test("reply has priority: takes slot even with slot reserved for waiter", comBanco, async (t) => {
  const { banco, vagas, estadoDe } = await montar(t, { maximo: 1 });
  vagas.esperar(1);
  const { rodada } = await pedirRespostas(banco, { agente: "vendas", lote: LOTE });
  await ate(async () => (await estadoDe(rodada)).estado === "pronta");
});

test("failing claude closes `falhou` and frees slot", comBanco, async (t) => {
  const { banco, vagas, estadoDe } = await montar(t, { maximo: 1, rodar: async () => { throw new Error("texto de lead aqui"); } });
  const { rodada } = await pedirRespostas(banco, { agente: "vendas", lote: LOTE });
  await ate(async () => (await estadoDe(rodada)).estado === "falhou");
  assert.equal(vagas.livres(), 1);
  // Stored reason is fixed: nothing of error message.
  assert.doesNotMatch((await estadoDe(rodada)).erro, /lead/);
});

test("Claude chosen without account in registry fails round without running claude (default pessoal1)", comBanco, async (t) => {
  const { banco, chamadas, estadoDe } = await montar(t, { bloco: { modelo: "claude-code" } });
  const { rodada } = await pedirRespostas(banco, { agente: "vendas", lote: LOTE });
  await ate(async () => (await estadoDe(rodada)).estado === "falhou");
  assert.equal((await estadoDe(rodada)).erro, "conta-inexistente");
  assert.equal(chamadas.length, 0);
});

test("Claude chosen by owner: no provider, login by account folder (pessoal1 by default), no key", comBanco, async (t) => {
  const { banco, chamadas, estadoDe, casa } = await montar(t, { bloco: { modelo: "claude-code" }, contas: ["pessoal1"] });
  const { rodada } = await pedirRespostas(banco, { agente: "vendas", lote: LOTE });
  await ate(async () => (await estadoDe(rodada)).estado === "pronta");
  const [a] = chamadas;
  assert.equal(a.provedor, null);
  assert.equal(a.restrito, true);
  assert.deepEqual(a.env, { CLAUDE_CONFIG_DIR: join(casa, ".claude-contas", "pessoal1") });
});

test("Claude with block account: uses its folder", comBanco, async (t) => {
  const { banco, chamadas, estadoDe, casa } = await montar(t, { bloco: { modelo: "claude-code", conta: "loja" }, contas: ["loja"] });
  const { rodada } = await pedirRespostas(banco, { agente: "vendas", lote: LOTE });
  await ate(async () => (await estadoDe(rodada)).estado === "pronta");
  assert.deepEqual(chamadas[0].env, { CLAUDE_CONFIG_DIR: join(casa, ".claude-contas", "loja") });
});

test("block Ember runs by OpenCode provider", comBanco, async (t) => {
  const { banco, chamadas, estadoDe, casa } = await montar(t, { bloco: { modelo: "claude-code-ember" } });
  const { rodada } = await pedirRespostas(banco, { agente: "vendas", lote: LOTE });
  await ate(async () => (await estadoDe(rodada)).estado === "pronta");
  assert.equal(chamadas[0].provedor.modelo, PROVEDORES_CLAUDE_CODE["claude-code-ember"].modelo);
  assert.deepEqual(chamadas[0].env, { CLAUDE_CONFIG_DIR: join(casa, "conta") });
});

test("without OpenCode key round fails without running", comBanco, async (t) => {
  const { banco, chamadas, estadoDe } = await montar(t, { env: {} });
  const { rodada } = await pedirRespostas(banco, { agente: "vendas", lote: LOTE });
  await ate(async () => (await estadoDe(rodada)).estado === "falhou");
  assert.equal(chamadas.length, 0);
});

test("parar cuts running round: becomes interrupted and frees slot", comBanco, async (t) => {
  let comecou = false;
  const { banco, vagas, executor, estadoDe } = await montar(t, {
    maximo: 1,
    rodar: (a) => new Promise((_, rejeitar) => { comecou = true; a.sinal.addEventListener("abort", () => rejeitar(Object.assign(new Error("cancelado"), { cancelado: true }))); }),
  });
  const { rodada } = await pedirRespostas(banco, { agente: "vendas", lote: LOTE });
  await ate(() => comecou);
  await executor.parar();
  assert.equal((await estadoDe(rodada)).estado, "interrompida");
  assert.equal(vagas.livres(), 1);
});

test("two requests together for same agent: second gives 409", comBanco, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  await pedirRespostas(banco, { agente: "vendas", lote: LOTE });
  await assert.rejects(pedirRespostas(banco, { agente: "vendas", lote: LOTE }), (e) => e.status === 409);
});
