import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { PRAZO_MCP_MS, agentesComBot, agentesParaConfig, montarConfig, pessoasComTokenDoTimesheet, INSTRUCOES_VOZ, MODELO_VOZ, VOZ_PADRAO, negarServidoresSemUso, nomesDeServidorNoOpenclaw } from "./config.mjs";
import { itemNoOpenclaw, nomeDaToolNoOpenclaw } from "./openclaw-names.mjs";
import { formasDoNumero } from "../channel/whatsapp.mjs";
import { lerAgentes } from "./agents.mjs";
import { origensBloqueadas } from "../claude-code/browsers.mjs";
import { conexoesDaEntrada } from "../connections/entry-connections.mjs";
import { PERFIL_REFLEXAO } from "../people/person-base.mjs";
import { arquivoConexao, arquivoPessoas, pastaConexoes } from "../common/paths.mjs";

const ana = { telegram: { id: 1000000001 } };
const bia = { telegram: { id: 1000000002 } };
const GRUPO_BRAIN = -1001234567890;
const gustavo = { dono: true, telegram: { id: 1000000009, grupo: GRUPO_BRAIN, topicos: { rotinas: 2, alertas: 3 } } };

function servidorBrain(pessoa) {
  return {
    command: "node",
    args: ["${BRAIN_MOTOR}/ops/company/brain-mcp.mjs"],
    env: { BRAIN_PESSOA: pessoa, BRAIN_RAIZ: "${BRAIN_WORKSPACE}", OPENCODE_API_KEY: "${OPENCODE_API_KEY}" },
    requestTimeoutMs: PRAZO_MCP_MS,
  };
}

test("with ana and bia, config is what hand-written model described", () => {
  assert.deepEqual(montarConfig({ ana, bia }), {
    gateway: {
      mode: "local",
      bind: "loopback",
      port: 18789,
      auth: { mode: "token", token: "${OPENCLAW_GATEWAY_TOKEN}" },
    },
    models: { providers: { deepseek: { baseUrl: 'https://api.deepseek.com', api: 'openai-completions', models: [
      { id: 'deepseek-flash', name: 'DeepSeek V4.1 Flash 1214 (direto)', reasoning: true, input: ['text'], contextWindow: 400000, maxTokens: 384000, compat: { supportsUsageInStreaming: true, supportsReasoningEffort: true, maxTokensField: 'max_tokens' } },
    ] }, anthropic: { models: [
      { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', reasoning: true, input: ['text', 'image'], contextWindow: 200000, maxTokens: 128000, thinkingLevelMap: { off: null, minimal: null, low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max' } },
      { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', reasoning: true, input: ['text', 'image'], contextWindow: 200000, maxTokens: 128000, thinkingLevelMap: { off: null, minimal: null, low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max' } },
      { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', reasoning: true, input: ['text', 'image'], contextWindow: 200000, maxTokens: 128000, thinkingLevelMap: { off: null, minimal: null, low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max' } },
    ] }, 'opencode-go': { baseUrl: 'https://opencode.ai/zen/go/v1', api: 'openai-completions', models: [
      { id: 'deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash 1214', reasoning: true, input: ['text', 'image'], contextWindow: 400000, maxTokens: 384000, compat: { supportsReasoningEffort: true, supportedReasoningEfforts: ['low', 'high', 'max'] } },
      { id: 'muse-ember-1.1', name: 'Muse Ember 1.1', reasoning: true, input: ['text'], contextWindow: 400000, maxTokens: 64000, compat: { supportsReasoningEffort: true, supportedReasoningEfforts: ['max'] } },
      { id: 'muse-spark-1.3-contributor', name: 'Muse Spark 1.3 Contributor', reasoning: true, input: ['text'], contextWindow: 256000, maxTokens: 64000, compat: { supportsReasoningEffort: true, supportedReasoningEfforts: ['minimal', 'low', 'medium', 'high', 'xhigh'] } },
      { id: 'mimo-v2.6-flash', name: 'MiMo V2.6 Flash', reasoning: true, input: ['text', 'image'], contextWindow: 256000, maxTokens: 64000 },
    ] } } },
    mcp: { sessionIdleTtlMs: 3_600_000, servers: { brain_ana: servidorBrain("ana"), brain_bia: servidorBrain("bia") } },
    tools: {
      toolSearch: { enabled: true, mode: "directory" },
      loopDetection: { enabled: true },
      web: {
        search: { enabled: true, provider: "parallel-free" },
        fetch: { enabled: true, ssrfPolicy: { dangerouslyAllowPrivateNetwork: false } },
      },
      media: {
        models: [{ provider: "groq", model: "whisper-large-v3-turbo", capabilities: ["audio"] }],
        audio: { enabled: true, language: "pt" },
      },
    },
    agents: {
      ownership: "explicit",
      defaults: {
        skills: [],
        model: {
          primary: "opencode-go/deepseek-v4.1-flash",
          fallbacks: ["deepseek/deepseek-flash"],
        },
        models: {
          'opencode-go/deepseek-v4.1-flash': { params: { thinking: 'max' } },
          'deepseek/deepseek-flash': { params: { thinking: 'max' } },
          'anthropic/claude-opus-5-5': { params: { thinking: 'medium' } },
          'anthropic/claude-sonnet-5-5': { params: { thinking: 'high' } },
          'anthropic/claude-haiku-5-5': { params: { thinking: 'medium' } },
          'opencode-go/muse-ember-1.1': { params: { thinking: 'max' } },
          'opencode-go/muse-spark-1.3-contributor': { params: { thinking: 'medium' } },
          'opencode-go/mimo-v2.6-flash': { params: { thinking: 'off' } },
        },
        timeoutSeconds: 600,
        userTimezone: "America/Sao_Paulo",
        heartbeat: { every: "0m", target: "none" },
      },
      entries: {
        ana: {
          workspace: "${BRAIN_WORKSPACE}/privado/ana",
          tools: {
            allow: ["read", "write", "edit", "web_search", "web_fetch", "brain_ana__*"],
            deny: ["exec", "process", "code_execution", "browser", "playwright__*", "sessions_spawn", "agents_wait", "sessions_yield", "brain_bia__*", "brain_ana__aprender"],
            fs: { workspaceOnly: true },
            codeMode: false,
          },
        },
        bia: {
          workspace: "${BRAIN_WORKSPACE}/privado/bia",
          tools: {
            allow: ["read", "write", "edit", "web_search", "web_fetch", "brain_bia__*"],
            deny: ["exec", "process", "code_execution", "browser", "playwright__*", "sessions_spawn", "agents_wait", "sessions_yield", "brain_ana__*", "brain_bia__aprender"],
            fs: { workspaceOnly: true },
            codeMode: false,
          },
        },
      },
    },
    bindings: [
      { agentId: "ana", match: { channel: "telegram", peer: { kind: "direct", id: "1000000001" } } },
      { agentId: "bia", match: { channel: "telegram", peer: { kind: "direct", id: "1000000002" } } },
    ],
    session: {
      dmScope: "per-channel-peer",
      reset: { mode: "none" },
      resetByChannel: { telegram: { mode: "daily", atHour: 4, idleMinutes: 120 } },
    },
    hooks: { internal: { enabled: true, entries: { "session-memory": { enabled: true, messages: 15 } } } },
    skills: { workshop: { autonomous: { mode: "off" } }, load: { extraDirs: ["${BRAIN_MOTOR}/vendor/superpowers/skills"] } },
    plugins: {
      load: { paths: ["${BRAIN_MOTOR}/ops/agent/plugin"] },
      entries: {
        "memory-core": { config: { dreaming: { enabled: false } } },
        groq: { enabled: true },
        "brain-tetos": { enabled: true, hooks: { allowConversationAccess: true } },
      },
    },
  });
});

test("order does not depend on registry order", () => {
  const config = montarConfig({ bia, ana });
  assert.deepEqual(Object.keys(config.mcp.servers), ["brain_ana", "brain_bia"]);
  assert.deepEqual(Object.keys(config.agents.entries), ["ana", "bia"]);
  assert.deepEqual(config.bindings.map((b) => b.agentId), ["ana", "bia"]);
});

test("browser (Playwright) is owner's with token; without token does not enter, and others stay denied", () => {
  assert.equal(montarConfig({ ana, bia }).mcp.servers.playwright, undefined);
  // Owner without token: no server or empty placeholder, which would make the config invalid.
  const sem = montarConfig({ ana, gustavo: { dono: true } });
  assert.equal(sem.mcp.servers.playwright, undefined);
  assert.ok(!JSON.stringify(sem).includes("PLAYWRIGHT_MCP_EXTENSION_TOKEN"));
  assert.ok(!sem.agents.entries.gustavo.tools.allow.includes("playwright__*"));
  assert.ok(sem.agents.entries.ana.tools.deny.includes("playwright__*"));
  // Token pasted in dashboard: the adapter reads the profile token; the config carries no secret.
  const config = montarConfig({ ana, gustavo: { dono: true } }, {}, undefined, { gustavo: "painel" });
  assert.deepEqual(config.mcp.servers.playwright, {
    command: "node",
    args: ["${BRAIN_MOTOR}/ops/connections/browser-mcp.mjs", "--blocked-origins", origensBloqueadas({})],
    env: { BRAIN_PESSOA: "gustavo", BRAIN_RAIZ: "${BRAIN_WORKSPACE}" },
    requestTimeoutMs: PRAZO_MCP_MS,
  });
  assert.ok(config.agents.entries.gustavo.tools.allow.includes("playwright__*"));
  assert.ok(!config.agents.entries.gustavo.tools.deny.includes("playwright__*"));
  assert.ok(config.agents.entries.ana.tools.deny.includes("playwright__*"));
  // Token only in .env (reserve): the variable enters by reference, because it exists.
  assert.deepEqual(montarConfig({ gustavo: { dono: true } }, {}, undefined, { gustavo: "env" }).mcp.servers.playwright.env,
    { BRAIN_PESSOA: "gustavo", BRAIN_RAIZ: "${BRAIN_WORKSPACE}", PLAYWRIGHT_MCP_EXTENSION_TOKEN: "${PLAYWRIGHT_MCP_EXTENSION_TOKEN}" });
  // A non-owner's token connects nothing.
  assert.equal(montarConfig({ ana, gustavo: { dono: true } }, {}, undefined, { ana: "painel" }).mcp.servers.playwright, undefined);
});

test("browser in profile mode: no token in config, only BRAIN_NAVEGADOR (and profile, if any) by reference", () => {
  const dono = { gustavo: { dono: true } };
  const base = { BRAIN_PESSOA: "gustavo", BRAIN_RAIZ: "${BRAIN_WORKSPACE}", BRAIN_NAVEGADOR: "${BRAIN_NAVEGADOR}" };
  const sem = montarConfig(dono, {}, undefined, { gustavo: "perfil" });
  assert.deepEqual(sem.mcp.servers.playwright.env, base);
  assert.ok(!JSON.stringify(sem).includes("PLAYWRIGHT_MCP_EXTENSION_TOKEN"));
  assert.ok(sem.agents.entries.gustavo.tools.allow.includes("playwright__*"));
  const com = montarConfig(dono, {}, undefined, { gustavo: "perfil" }, Date.now(), true);
  assert.deepEqual(com.mcp.servers.playwright.env, { ...base, BRAIN_NAVEGADOR_PERFIL: "${BRAIN_NAVEGADOR_PERFIL}" });
  // Today's extension mode gets neither.
  assert.ok(!JSON.stringify(montarConfig(dono, {}, undefined, { gustavo: "painel" }, Date.now(), true)).includes("BRAIN_NAVEGADOR"));
});

test("desktop app browser ('local'): adapter with blocked origins, no token, profile and Chromium by reference", () => {
  const dono = { lia: { dono: true } };
  const bloqueadas = "http://127.0.0.1:8790;http://localhost:8790;http://127.0.0.1:18802;http://localhost:18802";
  const sem = montarConfig({ ana, ...dono }, {}, undefined, { lia: "local" }, Date.now(), false, {}, [], {}, false, true, {}, [], [], { bloqueadas });
  assert.deepEqual(sem.mcp.servers.playwright, {
    command: "node",
    args: ["${BRAIN_MOTOR}/ops/connections/browser-mcp.mjs", "--blocked-origins", bloqueadas],
    env: { BRAIN_PESSOA: "lia", BRAIN_RAIZ: "${BRAIN_WORKSPACE}", BRAIN_NAVEGADOR: "local" },
    requestTimeoutMs: PRAZO_MCP_MS,
  });
  assert.ok(!JSON.stringify(sem).includes("PLAYWRIGHT_MCP_EXTENSION_TOKEN"));
  // The rule of who browses does not change: the owner has it, the collaborator stays denied.
  assert.ok(sem.agents.entries.lia.tools.allow.includes("playwright__*"));
  assert.ok(sem.agents.entries.ana.tools.deny.includes("playwright__*"));
  const com = montarConfig(dono, {}, undefined, { lia: "local" }, Date.now(), true, {}, [], {}, false, true, {}, [], [], { bloqueadas, comNavegadores: true });
  assert.deepEqual(com.mcp.servers.playwright.env, { BRAIN_PESSOA: "lia", BRAIN_RAIZ: "${BRAIN_WORKSPACE}", BRAIN_NAVEGADOR: "local", BRAIN_NAVEGADOR_PERFIL: "${BRAIN_NAVEGADOR_PERFIL}", PLAYWRIGHT_BROWSERS_PATH: "${PLAYWRIGHT_BROWSERS_PATH}" });
  // In the container, the service Chromium: the same blocked origins, because it runs beside the dashboard.
  const servico = montarConfig(dono, {}, undefined, { lia: "servico" }, Date.now(), false, {}, [], {}, false, true, {}, [], [], { bloqueadas }).mcp.servers.playwright;
  assert.deepEqual(servico.args.slice(1), ["--blocked-origins", bloqueadas]);
  assert.deepEqual(servico.env, { BRAIN_PESSOA: "lia", BRAIN_RAIZ: "${BRAIN_WORKSPACE}", BRAIN_NAVEGADOR: "servico" });
  // And in the person's Chrome, where they have the dashboard open.
  for (const modo of ["env", "painel", "perfil"]) assert.deepEqual(montarConfig(dono, {}, undefined, { lia: modo }, Date.now(), false, {}, [], {}, false, true, {}, [], [], { bloqueadas }).mcp.servers.playwright.args.slice(1), ["--blocked-origins", bloqueadas], modo);
  // Without opcoes.bloqueadas, the default dashboard and gateway ports count: the local adapter never starts without a list.
  const padrao = montarConfig(dono, {}, undefined, { lia: "local" }).mcp.servers.playwright.args;
  assert.ok(padrao[2].split(";").includes("http://127.0.0.1:8787"));
});

test("CLI in desktop app (BRAIN_SUPERVISOR=desktop) enables app browser without token, with environment ports blocked", () => {
  const r = mkdtempSync(join(tmpdir(), "config-"));
  mkdirSync(join(r, "config"), { recursive: true });
  writeFileSync(arquivoPessoas(r), JSON.stringify({ lia: { dono: true }, ana: {} }));
  const env = { ...process.env, BRAIN_SUPERVISOR: "desktop", PAINEL_PORT: "8790", BRAIN_GATEWAY_PORTA: "18802", PLAYWRIGHT_BROWSERS_PATH: join(tmpdir(), "navegadores") };
  for (const k of ["PLAYWRIGHT_MCP_EXTENSION_TOKEN", "BRAIN_NAVEGADOR", "BRAIN_NAVEGADOR_PERFIL"]) delete env[k];
  const saida = JSON.parse(execFileSync("node", [join(import.meta.dirname, "config.mjs"), "--raiz", r], { encoding: "utf8", env }));
  const pw = saida.mcp.servers.playwright;
  assert.equal(pw.env.BRAIN_NAVEGADOR, "local");
  assert.equal(pw.env.PLAYWRIGHT_BROWSERS_PATH, "${PLAYWRIGHT_BROWSERS_PATH}");
  const lista = pw.args[pw.args.indexOf("--blocked-origins") + 1].split(";");
  for (const o of ["http://127.0.0.1:8790", "http://localhost:8790", "http://[::1]:8790", "http://127.0.0.1:18802", "http://localhost:18802"]) assert.ok(lista.includes(o), o);
  assert.ok(saida.agents.entries.lia.tools.allow.includes("playwright__*"));
  assert.ok(saida.agents.entries.ana.tools.deny.includes("playwright__*"));
});

test("CLI enables browser when owner has token on dashboard, and does not put it in config", () => {
  const r = mkdtempSync(join(tmpdir(), "config-"));
  mkdirSync(pastaConexoes(r), { recursive: true }); mkdirSync(join(r, "config"), { recursive: true });
  writeFileSync(arquivoPessoas(r), JSON.stringify({ gustavo: { dono: true } }));
  const env = { ...process.env }; delete env.PLAYWRIGHT_MCP_EXTENSION_TOKEN; delete env.BRAIN_NAVEGADOR;
  const rodar = () => JSON.parse(execFileSync("node", [join(import.meta.dirname, "config.mjs"), "--raiz", r], { encoding: "utf8", env }));
  assert.equal(rodar().mcp.servers.playwright, undefined);
  writeFileSync(arquivoConexao(r, "navegador"), JSON.stringify({ tokens: { gustavo: "SEGREDO-123456" } }));
  const saida = rodar();
  assert.equal(saida.mcp.servers.playwright.env.BRAIN_PESSOA, "gustavo");
  assert.ok(!JSON.stringify(saida).includes("SEGREDO"));
});

test("with owner, whole Telegram channel has owner and id matches first", () => {
  const config = montarConfig({ ana: { ...ana, dono: true }, bia });
  assert.deepEqual(config.bindings.map((b) => b.agentId), ["ana", "bia", "ana"]);
  assert.deepEqual(config.bindings.at(-1).match, { channel: "telegram", accountId: "default" });
});

test("person without Telegram gets no binding", () => {
  const config = montarConfig({ ana, bia: {} });
  assert.deepEqual(config.bindings.map((b) => b.agentId), ["ana"]);
  assert.ok(config.agents.entries.bia);
});

test("only owner talks in private", () => {
  const t = montarConfig({ gustavo }).channels.telegram;
  assert.equal(t.dmPolicy, "allowlist");
  assert.deepEqual(t.allowFrom, [String(gustavo.telegram.id)]);
  assert.equal(t.botToken, "${TELEGRAM_BOT_TOKEN}");
});

test("collaborator with Telegram does not enter allowFrom: bot answers owner only", () => {
  const config = montarConfig({ gustavo, ana });
  assert.deepEqual(config.channels.telegram.allowFrom, [String(gustavo.telegram.id)]);
  assert.deepEqual(config.commands, { ownerAllowFrom: [`telegram:${gustavo.telegram.id}`] });
  // Without owner with Telegram there is no channel: an empty allowlist OpenClaw refuses, and there is nobody to answer.
  const semDono = montarConfig({ ana, bia });
  assert.equal(semDono.channels, undefined);
  assert.equal(semDono.commands, undefined);
  assert.equal(montarConfig({ gustavo: { dono: true, telegram: null }, ana }).channels, undefined);
});

test("Code Mode: collaborator gets codeMode off (Node executor runs on host), owner without the key", () => {
  const entries = montarConfig({ gustavo, ana }).agents.entries;
  assert.equal(entries.ana.tools.codeMode, false);
  assert.ok(!("codeMode" in entries.gustavo.tools));
});

test("only Brain group exists and it does not converse", () => {
  const t = montarConfig({ gustavo }).channels.telegram;
  assert.deepEqual(Object.keys(t.groups), [String(GRUPO_BRAIN)]);
  assert.equal(t.groups[String(GRUPO_BRAIN)].enabled, false);
  assert.equal(t.groupPolicy, "allowlist");
  // Without group: no group passes (allowlist without list).
  assert.equal(montarConfig({ gustavo: { ...gustavo, telegram: { id: 1000000009 } } }).channels.telegram.groups, undefined);
});

test("no whatsapp anywhere", () => assert.ok(!JSON.stringify(montarConfig({ gustavo, ana })).toLowerCase().includes("whatsapp")));

// ---- WhatsApp (piece 3 of phase 2): only with the module on and someone with a number ----
const AGORA = Date.UTC(2026, 11, 4);
const zapOn = { whatsapp: true };
const chamar = (pessoas, modulos = zapOn) => montarConfig(pessoas, {}, undefined, {}, AGORA, false, {}, [], modulos);
const zap = { gustavo: { ...gustavo, numero: "+5551900000001" }, ana: { ...ana, numero: "+5551900000002" } };

// Pins what exists: without the module, a number in the registry does not change the config.
test("whatsapp off with numbers in registry: config same as today's", () => {
  const hoje = montarConfig(zap, {}, undefined, {}, AGORA, false, {}, [], { pessoas: true });
  assert.ok(!JSON.stringify(hoje).toLowerCase().includes("whatsapp"));
  assert.deepEqual(chamar(zap, {}), chamar({ gustavo: zap.gustavo, ana: zap.ana }, { whatsapp: false }));
});

// Pins what exists: with nobody having a number, the module on does not change the config.
test("whatsapp on with nobody having number: same as off", () => {
  assert.deepEqual(chamar({ gustavo, ana }), chamar({ gustavo, ana }, {}));
  assert.equal(JSON.stringify(chamar({ gustavo, ana })), JSON.stringify(chamar({ gustavo, ana }, {})));
});

test("whatsapp on: Telegram, commands and Telegram bindings stay equal; WhatsApp enters after", () => {
  const sem = chamar(zap, {});
  const com = chamar(zap);
  assert.deepEqual(com.channels.telegram, sem.channels.telegram);
  assert.deepEqual(com.commands, sem.commands);
  assert.deepEqual(com.bindings.slice(0, sem.bindings.length), sem.bindings);
  assert.deepEqual(com.plugins.entries.whatsapp, { enabled: true });
  assert.deepEqual(com.session.resetByChannel.whatsapp, { mode: "daily", atHour: 4, idleMinutes: 120 });
  assert.deepEqual(com.session.resetByChannel.telegram, sem.session.resetByChannel.telegram);
  assert.deepEqual(com.messages, { ackReaction: "👀", ackReactionScope: "direct", statusReactions: { enabled: true }, queue: { mode: "collect" } });
});

test("with owner, whole WhatsApp channel has owner and number matches first", () => {
  const config = chamar({ ana: { dono: true, numero: "+5551900000001" }, bia: { numero: "+5511900000002" } });
  assert.deepEqual(config.bindings.map((b) => b.agentId), ["ana", "ana", "bia", "bia", "ana"]);
  assert.deepEqual(config.bindings.at(-1).match, { channel: "whatsapp", accountId: "default" });
});

test("owner talks by Telegram: with both channels, owner binding of each comes at end of its part", () => {
  const config = chamar(zap);
  const canais = config.bindings.map((b) => [b.agentId, b.match.channel, b.match.accountId ?? "peer"]);
  assert.deepEqual(canais.filter(([, c]) => c === "telegram"), [["ana", "telegram", "peer"], ["gustavo", "telegram", "peer"], ["gustavo", "telegram", "default"]]);
  assert.deepEqual(canais.slice(-1), [["gustavo", "whatsapp", "default"]]);
});

test("person without number gets no WhatsApp binding", () => {
  const config = chamar({ ana: { ...ana, numero: "+5551900000001" }, bia });
  assert.deepEqual(config.bindings.filter((b) => b.match.channel === "whatsapp").map((b) => b.agentId), ["ana", "ana"]);
  assert.ok(config.agents.entries.bia);
});

test("WhatsApp only accepts registry numbers and no group", () => {
  const config = chamar({ bia: { numero: "+5511900000002" }, ana: { numero: "+5551900000001" }, carla: {} });
  assert.deepEqual(config.channels, {
    whatsapp: { dmPolicy: "allowlist", allowFrom: ["+5551900000001", "+555100000001", "+5511900000002", "+551100000002"], groupPolicy: "allowlist" },
  });
  assert.equal(config.channels.whatsapp.groupAllowFrom, undefined);
  assert.equal(config.channels.whatsapp.groups, undefined);
});

test("Brazilian mobile counts with and without ninth digit, in binding and allowlist", () => {
  assert.deepEqual(formasDoNumero("+5551900000001"), ["+5551900000001", "+555100000001"]);
  assert.deepEqual(formasDoNumero("+551130000001"), ["+551130000001"]);
  assert.deepEqual(formasDoNumero("+14155550100"), ["+14155550100"]);
  const config = chamar({ gustavo: { numero: "+5551900000001", dono: true } });
  assert.deepEqual(config.channels.whatsapp.allowFrom, ["+5551900000001", "+555100000001"]);
  assert.deepEqual(config.bindings.map((b) => [b.agentId, b.match.peer?.id ?? "canal"]), [["gustavo", "+5551900000001"], ["gustavo", "+555100000001"], ["gustavo", "canal"]]);
});

// ---- Multi-person Telegram (piece 4 of phase 2): with the module, the bot answers every registry id ----
const dona = { dono: true, telegram: { id: 990000000001, grupo: -1009900000001, topicos: { rotinas: 2, alertas: 3 } } };
const jo = { dono: true, telegram: { id: 990000000003 } };
const lu = { telegram: { id: 990000000002 } };
const conf = (pessoas, modulos) => montarConfig(pessoas, {}, undefined, {}, AGORA, false, {}, [], modulos);
test("telegramMultipessoa off (missing or false) with Telegram collaborator: config same as today's (fixed)", () => {
  assert.deepEqual(conf({ dona, lu }, { telegramMultipessoa: false }), conf({ dona, lu }, {}));
  assert.deepEqual(conf({ dona, lu }, {}).channels.telegram.allowFrom, ["990000000001"]);
});
test("on with owner only: config same as off (fixed)", () => {
  assert.deepEqual(conf({ dona, rita: {} }, { telegramMultipessoa: true }), conf({ dona, rita: {} }, {}));
});
test("on: owner first and others of registry in order; group and commands stay owner only; rest equal", () => {
  const sem = conf({ lu, dona, jo, rita: {}, zeca: { telegram: null } }, {});
  const com = conf({ lu, dona, jo, rita: {}, zeca: { telegram: null } }, { telegramMultipessoa: true });
  assert.deepEqual(com.channels.telegram.allowFrom, ["990000000001", "990000000003", "990000000002"]);
  assert.deepEqual(com.channels.telegram.groupAllowFrom, ["990000000001"]);
  assert.deepEqual(com.commands, { ownerAllowFrom: ["telegram:990000000001"] });
  const { allowFrom: _a, groupAllowFrom: _g, ...resto } = com.channels.telegram;
  const { allowFrom: _b, ...restoSem } = sem.channels.telegram;
  assert.deepEqual(resto, restoSem);
  for (const k of ["bindings", "commands", "session", "agents", "mcp", "plugins"]) assert.deepEqual(com[k], sem[k], k);
});
test("on without owner with Telegram: no channel, as today (fixed)", () => {
  assert.equal(conf({ dona: { dono: true, telegram: null }, lu }, { telegramMultipessoa: true }).channels, undefined);
});
test("on with WhatsApp: both channels coexist and Telegram one does not change by WhatsApp", () => {
  const so = conf({ dona, lu: { ...lu, numero: "+5551900000002" } }, { telegramMultipessoa: true });
  const os2 = conf({ dona, lu: { ...lu, numero: "+5551900000002" } }, { telegramMultipessoa: true, whatsapp: true });
  assert.deepEqual(os2.channels.telegram, so.channels.telegram);
  assert.ok(os2.channels.whatsapp);
});

test("private binding goes to owner", () => {
  const { bindings } = montarConfig({ gustavo });
  assert.deepEqual(bindings[0], { agentId: "gustavo", match: { channel: "telegram", peer: { kind: "direct", id: "1000000009" } } });
  assert.ok(bindings.some((b) => b.match.channel === "telegram" && b.agentId === "gustavo"));
});

test("live status in progress mode", () => assert.equal(montarConfig({ gustavo }).channels.telegram.streaming.mode, "progress"));

test("Telegram session resets at 4h and after 120 min idle", () => {
  assert.deepEqual(montarConfig({ gustavo }).session.resetByChannel, { telegram: { mode: "daily", atHour: 4, idleMinutes: 120 } });
});

test("audio transcription (Groq) stays in config", () => {
  assert.equal(montarConfig({ gustavo }).tools.media.models[0].provider, "groq");
});

test("with telegram null config declares no channel or binding", () => {
  const config = montarConfig({ gustavo: { dono: true, telegram: null } });
  assert.equal("channels" in config, false);
  assert.deepEqual(config.bindings, []);
});

test("with nobody having Telegram, config declares no channel", () => {
  assert.equal("channels" in montarConfig({ ana: {}, gustavo: { dono: true } }), false);
  assert.equal("channels" in montarConfig({}), false);
});

test("invalid or repeated telegram or group of non-owner throw", () => {
  assert.throws(() => montarConfig({ ana: { telegram: { id: "123" } } }), /telegram inválido/);
  assert.throws(() => montarConfig({ ana: { telegram: { id: -5 } } }), /telegram inválido/);
  assert.throws(() => montarConfig({ gustavo: { dono: true, telegram: { id: 1, grupo: 123 } } }), /grupo deve ser o id negativo/);
  assert.throws(() => montarConfig({ ana: { telegram: { id: 1, grupo: -100 } } }), /grupo do Telegram só para o dono/);
  assert.throws(() => montarConfig({ ana, bia: { telegram: { id: ana.telegram.id } } }), /telegram repetido: 1000000001/);
});

test("invalid number, repeated number and invalid slug throw", () => {
  assert.throws(() => montarConfig({ ana: { numero: "5551300000001" } }), /número/);
  assert.throws(() => montarConfig({ ana: { numero: "+0551900000001" } }), /número/);
  assert.throws(() => montarConfig({ ana: { numero: "+123" } }), /número/);
  assert.throws(() => montarConfig({ ana: { numero: "+5551300000001" }, bia: { numero: "+5551300000001" } }), /número repetido: \+5551300000001/);
  assert.throws(() => montarConfig({ Ana: {} }), /nome inválido/);
  assert.throws(() => montarConfig({ ana: { ...ana, desenvolvedor: "sim" } }), /desenvolvedor deve ser booleano/);
  assert.doesNotThrow(() => montarConfig({ ana: { ...ana, desenvolvedor: true } }));
  assert.throws(() => montarConfig({ "1ana": {} }), /nome inválido/);
});

test("empty registry returns valid config without people", () => {
  const config = montarConfig({});
  assert.deepEqual(config.mcp.servers, {});
  assert.deepEqual(config.agents.entries, {});
  assert.deepEqual(config.bindings, []);
  assert.equal(config.gateway.port, 18789);
});

test("opcoes.porta changes the gateway port", () => {
  const config = montarConfig({}, {}, undefined, {}, Date.now(), false, {}, [], {}, false, true, {}, [], [], { porta: 18801 });
  assert.equal(config.gateway.port, 18801);
});

test("CLI with --raiz prints config JSON of that folder's registry", () => {
  const r = mkdtempSync(join(tmpdir(), "config-"));
  mkdirSync(dirname(arquivoPessoas(r)), { recursive: true });
  writeFileSync(arquivoPessoas(r), JSON.stringify({ ana }));
  const saida = execFileSync("node", [join(import.meta.dirname, "config.mjs"), "--raiz", r], { encoding: "utf8", env: { ...process.env, TELEGRAM_BOT_TOKEN: "123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" } });
  const config = JSON.parse(saida);
  assert.deepEqual(Object.keys(config.agents.entries), ["ana"]);
  assert.deepEqual(config, montarConfig({ ana }));
  // Without TELEGRAM_BOT_TOKEN in the environment the CLI leaves no reference to it nor Telegram channel.
  const sem = JSON.parse(execFileSync("node", [join(import.meta.dirname, "config.mjs"), "--raiz", r], { encoding: "utf8", env: { ...process.env, TELEGRAM_BOT_TOKEN: "  " } }));
  assert.equal(sem.channels, undefined);
  assert.ok(!JSON.stringify(sem).includes("TELEGRAM_BOT_TOKEN"));
});

test("CLI with invalid registry fails with code 1 and message on stderr", () => {
  const r = mkdtempSync(join(tmpdir(), "config-"));
  mkdirSync(dirname(arquivoPessoas(r)), { recursive: true });
  writeFileSync(arquivoPessoas(r), JSON.stringify({ ana: { numero: "123" } }));
  const res = spawnSync("node", [join(import.meta.dirname, "config.mjs"), "--raiz", r], { encoding: "utf8" });
  assert.equal(res.status, 1);
  assert.equal(res.stdout, "");
  assert.match(res.stderr, /número/);
});

test("limits plugin enters by repo folder, on and with access to reply hook", () => {
  const cfg = montarConfig({});
  assert.deepEqual(cfg.plugins.load.paths, ["${BRAIN_MOTOR}/ops/agent/plugin"]);
  assert.deepEqual(cfg.plugins.entries["brain-tetos"], { enabled: true, hooks: { allowConversationAccess: true } });
  // The folder the config points to exists and the manifest id is the entry's.
  const manifesto = JSON.parse(readFileSync(new URL("plugin/openclaw.plugin.json", import.meta.url), "utf8"));
  assert.equal(manifesto.id, "brain-tetos");
  assert.equal(manifesto.activation.onStartup, true);
});

test("BRAVE_API_KEY in environment swaps search to Brave; browser stays denied to all", () => {
  const antes = process.env.BRAVE_API_KEY;
  process.env.BRAVE_API_KEY = "x";
  try {
    const c = montarConfig({ ana, bia });
    assert.equal(c.tools.web.search.provider, "brave");
    for (const e of Object.values(c.agents.entries)) {
      assert.ok(e.tools.allow.includes("web_search") && e.tools.allow.includes("web_fetch"));
      assert.ok(e.tools.deny.includes("browser") && e.tools.deny.includes("playwright__*"));
    }
  } finally { if (antes === undefined) delete process.env.BRAVE_API_KEY; else process.env.BRAVE_API_KEY = antes; }
});

test("reflexao profile: only with owner, reads and proposes by own brain entry, no web, browser, integration or Telegram", () => {
  assert.equal(montarConfig({ ana, bia }).agents.entries.reflexao, undefined);
  const config = montarConfig({ ana, gustavo: { dono: true } }, {}, undefined, { gustavo: "painel" });
  assert.deepEqual(config.mcp.servers.brain_reflexao.env, { BRAIN_PESSOA: "reflexao", BRAIN_RAIZ: "${BRAIN_WORKSPACE}" });
  const r = config.agents.entries.reflexao;
  assert.equal(r.workspace, "${BRAIN_WORKSPACE}/privado/reflexao");
  assert.deepEqual(r.tools.allow, ["read", "brain_reflexao__*"]);
  for (const negada of ["write", "edit", "web_fetch", "playwright__*", "brain_gustavo__*", "brain_ana__*"]) assert.ok(r.tools.deny.includes(negada), negada);
  assert.deepEqual(montarConfig({ ana, gustavo: { dono: true } }).agents.entries.reflexao.tools.allow, ["read", "brain_reflexao__*"]);
  assert.ok(!config.bindings.some((b) => b.agentId === "reflexao"));
  assert.throws(() => montarConfig({ reflexao: { dono: true } }), /nome reservado/);
});

test("with owner, reflection is system agent: `openclaw message send` requires one with several agents", () => {
  assert.deepEqual(montarConfig({ ana, gustavo: { dono: true } }).agents.defaults.systemAgent, { agentId: "reflexao" });
  assert.equal(montarConfig({ ana, bia }).agents.defaults.systemAgent, undefined);
});

test("current exception gives tool to collaborator and removes server deny; expired and off-server ones do not enter", () => {
  const conexao = { linear: { url: "https://mcp.linear.app/mcp", login: "oauth", tools: ["list_issues"] } };
  const pessoas = {
    gustavo: { dono: true },
    ana: { liberado: [{ tool: "linear__create_issue", modo: "escrita", ate: "2026-12-31" }, { tool: "notion__search", modo: "leitura" }] },
    bia: { liberado: [{ tool: "linear__create_issue", modo: "escrita", ate: "2026-10-18" }] },
    caio: { liberado: [{ tool: "linear__create_issue", modo: "leitura" }] },
  };
  const agora = Date.parse("2026-10-19T15:00:00Z");
  const { entries } = montarConfig(pessoas, conexao, undefined, {}, agora).agents;
  assert.ok(entries.ana.tools.allow.includes("linear__create_issue"));
  assert.ok(!entries.ana.tools.deny.includes("linear__*"));
  // A server not on gets no allow: the tool does not even exist.
  assert.ok(!entries.ana.tools.allow.includes("notion__search"));
  // Expired, or read over a write tool: the collaborator stays as without exception.
  for (const p of ["bia", "caio"]) {
    assert.ok(!entries[p].tools.allow.includes("linear__create_issue"), p);
    assert.ok(entries[p].tools.deny.includes("linear__*"), p);
  }
  // The owner keeps the integration, whole (direct login: `<nome>__*`).
  assert.ok(entries.gustavo.tools.allow.includes("linear__*"));
  // A day after the end, ana's leaves on next generation.
  const depois = montarConfig(pessoas, conexao, undefined, {}, Date.parse("2027-01-01T15:00:00Z")).agents.entries;
  assert.ok(depois.ana.tools.deny.includes("linear__*"));
});

// Turn ceiling: the key OpenClaw reads is agents.defaults.timeoutSeconds.
const tetoDoTurno = (config) => config.agents.defaults.timeoutSeconds;

test("userTimezone is SP", () => assert.equal(montarConfig({ ana, bia }).agents.defaults.userTimezone, "America/Sao_Paulo"));
test("idle MCP closes in 60 min", () => assert.equal(montarConfig({ ana, bia }).mcp.sessionIdleTtlMs, 3_600_000));
test("turn cap 600 s", () => assert.equal(tetoDoTurno(montarConfig({ ana, bia })), 600));
test("fallback is direct DeepSeek, with id its API accepts", () => {
  const { model, models } = montarConfig({ ana, bia }).agents.defaults;
  assert.deepEqual(model.fallbacks, ["deepseek/deepseek-flash"]);
  assert.ok(models["deepseek/deepseek-flash"]);
});

test("workspace MCP only for owner, denied to reflection", () => {
  const c = montarConfig({ ana: { dono: true }, bia: {} }, {}, undefined, {}, Date.now(), false, { pluggy: { arquivo: "mcps/p.mjs", env: ["A"], quem: "dono" } });
  assert.equal(c.mcp.servers.pluggy.args[0], "${BRAIN_WORKSPACE}/mcps/p.mjs");
  assert.deepEqual(c.mcp.servers.pluggy.env, { A: "${A}" });
  assert.ok(c.agents.entries.ana.tools.allow.includes("pluggy__*"));
  assert.ok(c.agents.entries.bia.tools.deny.includes("pluggy__*"));
  assert.ok(c.agents.entries.reflexao.tools.deny.includes("pluggy__*"));
});

test("workspace MCP: who lists or all; without MCP, nothing of it in config", () => {
  const c = montarConfig({ ana: { dono: true }, bia: {}, caio: {} }, {}, undefined, {}, Date.now(), false,
    { m: { arquivo: "mcps/m.mjs", env: [], quem: ["bia"] }, t: { arquivo: "mcps/t.mjs", env: [], quem: "todos" } });
  assert.ok(c.agents.entries.bia.tools.allow.includes("m__*"));
  assert.ok(c.agents.entries.ana.tools.deny.includes("m__*") && c.agents.entries.caio.tools.deny.includes("m__*"));
  for (const p of ["ana", "bia", "caio"]) assert.ok(c.agents.entries[p].tools.allow.includes("t__*"), p);
  assert.ok(c.agents.entries.reflexao.tools.deny.includes("t__*"));
  assert.ok(!JSON.stringify(montarConfig({ ana: { dono: true } })).includes("pluggy"));
});

test("owner: exec and process released, fs outside workspace", () => {
  const c = montarConfig({ ana, gustavo: { dono: true } });
  const g = c.agents.entries.gustavo.tools;
  assert.ok(g.allow.includes("exec") && g.allow.includes("process"));
  assert.ok(!g.deny.includes("exec") && !g.deny.includes("process"));
  assert.equal(g.fs.workspaceOnly, false);
  // The owner's exec runs on the gateway host and asks no approval (OpenClaw tools.exec.host/mode).
  assert.deepEqual(g.exec, { host: "gateway", mode: "full" });
  // The other profiles and reflection do not change.
  for (const nome of ["ana", "reflexao"]) {
    const t = c.agents.entries[nome].tools;
    assert.ok(t.deny.includes("exec") && t.deny.includes("process"), nome);
    assert.ok(!t.allow.includes("exec") && !t.allow.includes("process"), nome);
    assert.equal(t.fs.workspaceOnly, true, nome);
    assert.equal(t.exec, undefined, nome);
  }
});

test("prospeccao: only owner brain gets token and port, by reference", () => {
  const pessoas = { ana, gustavo };
  const c = montarConfig(pessoas, {}, undefined, {}, Date.now(), false, false, ["PROSPECCAO_TOKEN", "PROSPECCAO_PORTA"]);
  assert.equal(c.mcp.servers.brain_gustavo.env.PROSPECCAO_TOKEN, "${PROSPECCAO_TOKEN}");
  assert.equal(c.mcp.servers.brain_gustavo.env.PROSPECCAO_PORTA, "${PROSPECCAO_PORTA}");
  assert.ok(!JSON.stringify(c.mcp.servers.brain_ana).includes("PROSPECCAO"));
  const soToken = montarConfig(pessoas, {}, undefined, {}, Date.now(), false, false, ["PROSPECCAO_TOKEN"]);
  assert.equal(soToken.mcp.servers.brain_gustavo.env.PROSPECCAO_PORTA, undefined);
  // Without token no reference enters: an empty ${VAR} would make the config invalid.
  for (const sem of [montarConfig(pessoas), montarConfig(pessoas, {}, undefined, {}, Date.now(), false, false, ["PROSPECCAO_PORTA"])]) {
    assert.ok(!JSON.stringify(sem).includes("PROSPECCAO"));
  }
});

test("engine MCPs point to BRAIN_MOTOR, data to BRAIN_WORKSPACE", () => {
  const c = montarConfig({ ana: { dono: true } });
  assert.equal(c.mcp.servers.brain_ana.args[0], "${BRAIN_MOTOR}/ops/company/brain-mcp.mjs");
  assert.equal(c.mcp.servers.brain_ana.env.BRAIN_RAIZ, "${BRAIN_WORKSPACE}");
  assert.equal(c.agents.entries.ana.workspace, "${BRAIN_WORKSPACE}/privado/ana");
  assert.ok(c.plugins.load.paths.every((p) => p.startsWith("${BRAIN_MOTOR}/")));
});

test("no engine MCP left in BRAIN_WORKSPACE/ops", () => {
  const texto = JSON.stringify(montarConfig({ ana: { dono: true } }, {}, undefined, { ana: "env" }, Date.now()));
  assert.doesNotMatch(texto, /\$\{BRAIN_WORKSPACE\}\/ops\//);
});

// ---- Composio: one adapter per entry, by the single rule (ops/connections/entry-connections.mjs) ----

const pessoasComposio = {
  gustavo: { dono: true },
  joao: { dono: true },
  ana: { liberado: [{ tool: "composio__GMAIL_FETCH_EMAILS", modo: "leitura" }] },
};
const integracoesComposio = {
  composio: { url: "${COMPOSIO_MCP_URL}", headers: { Authorization: "Bearer ${COMPOSIO_MCP_TOKEN}" }, modo: "leitura", tools: ["GMAIL_FETCH_EMAILS"] },
};
const montar = ({ pessoas = { gustavo: { dono: true } }, integracoes = integracoesComposio, modulos = {}, agentes } = {}) =>
  montarConfig(pessoas, integracoes, undefined, {}, 1, false, {}, [], modulos, false, true, agentes);
const servidoresComposio = (c) => Object.keys(c.mcp.servers).filter((n) => n.startsWith("composio")).sort();

test("owner Revy gets composio_<owner> with BRAIN_AGENTE revy and allow __*", () => {
  const c = montar({ agentes: { revy: { contas: "todas" }, financas: { contas: ["gmail_a"] }, __donas: { gmail_a: { toolkit: "gmail", dona: "empresa" } }, __migrado: true } });
  const s = c.mcp.servers.composio_gustavo, tools = (e) => c.agents.entries[e].tools;
  assert.equal(s.env.BRAIN_AGENTE, "revy"); assert.equal(s.env.BRAIN_FALANTE, "gustavo"); assert.equal(s.env.BRAIN_PESSOA, "gustavo");
  assert.equal(s.args[0], "${BRAIN_MOTOR}/ops/connections/composio-mcp.mjs");
  assert.equal(s.env.COMPOSIO_MCP_TOKEN, "${COMPOSIO_MCP_TOKEN}");
  assert.ok(tools("gustavo").allow.includes("composio_gustavo__*"));
  assert.ok(!tools("gustavo").allow.some((t) => t.startsWith("composio_gustavo__") && t !== "composio_gustavo__*"), "nenhuma tool enumerada");
  assert.ok(tools("gustavo").deny.includes("composio_gustavo--financas__*"));
  assert.ok(tools("gustavo--financas").allow.includes("composio_gustavo--financas__*"));
  assert.ok(tools("gustavo--financas").deny.includes("composio_gustavo__*"));
  assert.ok(tools("reflexao").deny.includes("composio_gustavo__*") && tools("reflexao").deny.includes("composio_gustavo--financas__*"));
  assert.equal(c.mcp.servers.composio, undefined, "não existe servidor sem dono");
});

test("without modulos.pessoas and other agents: owner Revy keeps Composio", () => {
  // Today (923657f): `composio` server without BRAIN_PESSOA and the integration tools in the owner's Revy allow.
  for (const agentes of [undefined, {}, { revy: REVY_DO_ARQUIVO, __donas: {}, __migrado: false }]) {
    const c = montar({ agentes });
    assert.deepEqual(servidoresComposio(c), ["composio_gustavo"], JSON.stringify(agentes));
    assert.equal(c.mcp.servers.composio_gustavo.env.BRAIN_PESSOA, "gustavo");
    assert.ok(c.agents.entries.gustavo.tools.allow.includes("composio_gustavo__*"));
  }
  // From disk: without the module's config/pessoas.json and without composio-contas.json, with or without `contas` in integracoes.json.
  for (const contas of [undefined, [{ app: "gmail", conta: "ca_um", rotulo: "pessoal" }]]) {
    const raiz = mkdtempSync(join(tmpdir(), "composio-sem-pessoas-"));
    mkdirSync(join(raiz, "config"), { recursive: true });
    writeFileSync(join(raiz, "config", "integracoes.json"), JSON.stringify({ composio: { ...integracoesComposio.composio, ...(contas ? { contas } : {}) } }));
    const agentes = agentesParaConfig(raiz);
    const c = montar({ integracoes: integracoesComposio, agentes });
    assert.deepEqual(servidoresComposio(c), ["composio_gustavo"], JSON.stringify(contas));
    assert.ok(c.agents.entries.gustavo.tools.allow.includes("composio_gustavo__*"));
    const r = conexoesDaEntrada({ pessoas: { gustavo: { dono: true } }, agentes: lerAgentes(raiz), donas: agentes.__donas, diretas: [], migrado: agentes.__migrado, p: "gustavo", a: "revy" });
    assert.deepEqual(r.composio, contas ? ["ca_um"] : []);
    assert.equal(r.composioAoVivo, !contas);
  }
});

test("migrated and empty registry: nobody gets adapter", () => {
  const c = montar({ agentes: { revy: REVY_DO_ARQUIVO, __donas: {}, __migrado: true } });
  assert.deepEqual(servidoresComposio(c), []);
  assert.ok(!c.agents.entries.gustavo.tools.allow.some((t) => t.startsWith("composio")));
});

test("unreadable owners registry: config comes out, without Composio adapter, and aoFalhar gets \"contas\"", () => {
  const raiz = mkdtempSync(join(tmpdir(), "donas-quebrado-"));
  mkdirSync(join(raiz, "config"), { recursive: true });
  writeFileSync(join(raiz, "config", "agentes.json"), JSON.stringify({ agentes: { financas: { ...financas, contas: ["ca_gmail"] } } }));
  writeFileSync(join(raiz, "config", "composio-contas.json"), "{ quebrado");
  const falhas = [];
  const agentes = agentesParaConfig(raiz, (err, onde) => falhas.push(onde));
  assert.deepEqual(falhas, ["contas"]);
  assert.deepEqual(agentes.__donas, {});
  assert.equal("__toolkits" in agentes, false);
  const c = montar({ integracoes: integracoesAgentes, modulos: modulosPessoas, agentes });
  assert.ok(c.agents.entries["gustavo--financas"], "o agente continua com entrada");
  assert.deepEqual(servidoresComposio(c), []);
});

test("agentesParaConfig: with Revy only also brings __donas, from owners registry", () => {
  const raiz = mkdtempSync(join(tmpdir(), "donas-so-revy-"));
  mkdirSync(join(raiz, "config"), { recursive: true });
  const donas = { ca_um: { toolkit: "gmail", dona: "empresa", apelido: "Pessoal" } };
  writeFileSync(join(raiz, "config", "composio-contas.json"), JSON.stringify({ migrado: true, contas: donas }));
  const agentes = agentesParaConfig(raiz);
  assert.deepEqual(Object.keys(agentes).sort(), ["__donas", "__migrado", "revy"]);
  assert.deepEqual(agentes.__donas, donas);
  assert.equal(agentes.__migrado, true);
});

test("without config/pessoas.json: as today, active Composio without owner makes no config, and without it no adapter", () => {
  const raiz = mkdtempSync(join(tmpdir(), "sem-pessoas-"));
  mkdirSync(join(raiz, "config"), { recursive: true });
  writeFileSync(join(raiz, "config", "integracoes.json"), JSON.stringify(integracoesComposio));
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, SYSTEMROOT: process.env.SYSTEMROOT };
  const r = spawnSync(process.execPath, [join(import.meta.dirname, "config.mjs"), "--raiz", raiz], { env, encoding: "utf8" });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /exige um perfil escolhido como dono/);
  const c = montarConfig({}, {}, undefined, {}, 1, false, {}, [], {}, false, true, agentesParaConfig(raiz));
  assert.deepEqual(servidoresComposio(c), []);
});

test("pessoas on: one adapter per owner, collaborator without Composio even by exception", () => {
  const c = montar({ pessoas: pessoasComposio, modulos: { pessoas: true } });
  const s = c.mcp.servers, tools = (p) => c.agents.entries[p].tools;
  assert.deepEqual(servidoresComposio(c), ["composio_gustavo", "composio_joao"]);
  assert.equal(s.composio_joao.env.BRAIN_PESSOA, "joao");
  assert.ok(tools("gustavo").allow.includes("composio_gustavo__*"));
  assert.ok(tools("gustavo").deny.includes("composio_joao__*"));
  assert.ok(!tools("ana").allow.some((t) => /^composio/.test(t)));
  assert.ok(["composio_gustavo__*", "composio_joao__*"].every((t) => tools("ana").deny.includes(t)));
  assert.ok(["composio_gustavo__*", "composio_joao__*"].every((t) => tools("reflexao").deny.includes(t)));
});

test("direct login: one server only; `<name>__*` on entry having the account, deny on others", () => {
  const i = { linear: { url: "https://mcp.linear.app/mcp", login: "oauth", tools: ["list_issues"] } };
  const agentes = { revy: REVY_DO_ARQUIVO, com: { ...financas, contas: ["linear"] }, sem: { ...financas, contas: [] }, __donas: {}, __migrado: true };
  const c = montar({ pessoas: { gustavo: { dono: true }, ana: { agentes: ["com"] } }, integracoes: i, modulos: { pessoas: true }, agentes });
  assert.ok(c.mcp.servers.linear);
  assert.deepEqual(Object.keys(c.mcp.servers).filter((n) => n.startsWith("linear_")), []);
  const tools = (e) => c.agents.entries[e].tools;
  assert.ok(tools("gustavo").allow.includes("linear__*"));
  assert.ok(tools("gustavo--com").allow.includes("linear__*"));
  for (const e of ["gustavo--sem", "ana", "ana--com", "reflexao"]) {
    assert.ok(tools(e).deny.includes("linear__*"), e);
    assert.ok(!tools(e).allow.some((t) => t.startsWith("linear__")), e);
  }
});

// An entry's Composio adapter: the called Revy (pessoa--revy) uses Revy's.
const adaptadorDaEntrada = (entrada) => `composio_${entrada.replace(/--revy$/, "")}`;

test("collaborator never sees another entry's adapter", () => {
  const pessoas = { gustavo: { dono: true }, joao: { dono: true }, ana: { agentes: ["financas", "vendas"] }, bia: { agentes: ["financas"] } };
  const agentes = { revy: REVY_DO_ARQUIVO, financas, vendas: { ...financas, contas: ["ca_notion"] }, __donas: donasAg, __migrado: true };
  const c = montar({ pessoas, integracoes: integracoesAgentes, modulos: { pessoas: true }, agentes });
  const todos = servidoresComposio(c);
  assert.ok(todos.includes("composio_ana--financas") && todos.includes("composio_ana--vendas") && todos.includes("composio_bia--financas"));
  for (const [entrada, e] of Object.entries(c.agents.entries)) {
    const dela = adaptadorDaEntrada(entrada);
    const composio = e.tools.allow.filter((t) => t.startsWith("composio"));
    assert.deepEqual(composio, todos.includes(dela) ? [`${dela}__*`] : [], entrada);
    for (const s of todos.filter((n) => n !== dela)) assert.ok(e.tools.deny.includes(`${s}__*`), `${entrada} nega ${s}`);
  }
  assert.ok(!todos.includes("composio_ana") && !todos.includes("composio_bia"), "a Revy da colaboradora não ganha adaptador");
});

// An installation with many accounts of the same app (ids in agentes.json format).
const IDS_GUSTAVO = ["github_conta-um", "gmail_conta-dois", "gmail_conta-quatro", "gmail_conta-seis", "outlook_conta-doze", "gmail_conta-cinco", "gmail_conta-tres", "googledrive_conta-dez", "googlecalendar_conta-oito", "googledocs_conta-nove", "linkedin_conta-onze", "googlecalendar_conta-sete"];
const APPS_GUSTAVO = ["gmail", "googletasks", "outlook", "linkedin", "github", "googledocs", "googlecalendar"];

test("Gustavo install: no account vanishes in swap", () => {
  const integracoes = {
    composio: { url: "${COMPOSIO_MCP_URL}", headers: { Authorization: "Bearer ${COMPOSIO_MCP_TOKEN}" }, modo: "leitura", toolkits: Object.fromEntries(APPS_GUSTAVO.map((a) => [a, [`${a.toUpperCase()}_FETCH`]])) },
    linear: { url: "https://mcp.linear.app/mcp", login: "oauth", nome: "Linear", tools: ["list_issues"] },
  };
  const donas = Object.fromEntries(IDS_GUSTAVO.map((id) => [id, { toolkit: id.split("_")[0], dona: "empresa", apelido: id }]));
  const desenvolvedor = { ...financas, nome: "Desenvolvedor", contas: ["github_conta-um", "navegador", ...IDS_GUSTAVO.slice(1), "github"] };
  const pessoas = { gustavo: { dono: true } };
  const registro = { revy: REVY_DO_ARQUIVO, desenvolvedor };
  const c = montar({ pessoas, integracoes, modulos: { pessoas: true }, agentes: { ...registro, __donas: donas, __migrado: true } });
  // Accounts that the 923657f config released (only those of apps with tools in the integration; googledrive had none).
  const antes = ["github_conta-um", "gmail_conta-dois", "gmail_conta-tres", "gmail_conta-quatro", "gmail_conta-cinco", "gmail_conta-seis", "googlecalendar_conta-sete", "googlecalendar_conta-oito", "googledocs_conta-nove", "linkedin_conta-onze", "outlook_conta-doze"];
  for (const [a, entrada] of [["revy", "gustavo"], ["desenvolvedor", "gustavo--desenvolvedor"]]) {
    const r = conexoesDaEntrada({ pessoas, agentes: registro, donas, diretas: ["linear"], migrado: true, p: "gustavo", a });
    for (const id of antes) assert.ok(r.composio.includes(id), `${entrada} perdeu ${id}`);
    assert.ok(c.mcp.servers[`composio_${entrada}`], entrada);
    // The allow uses the name OpenClaw gives the server: "composio_<p>--desenvolvedor" passes 30 and is cut.
    const seguro = nomesDeServidorNoOpenclaw(Object.keys(c.mcp.servers)).get(`composio_${entrada}`);
    assert.ok(c.agents.entries[entrada].tools.allow.includes(`${seguro}__*`), entrada);
  }
  assert.ok(c.agents.entries.gustavo.tools.allow.includes("linear__*"));
  assert.deepEqual(servidoresComposio(c), ["composio_gustavo", "composio_gustavo--desenvolvedor"]);
});

test("Gustavo install: with GitHub on Composio with write, developer stays with github_<id>", () => {
  const integracoes = {
    composio: { url: "${COMPOSIO_MCP_URL}", headers: { Authorization: "Bearer ${COMPOSIO_MCP_TOKEN}" }, modo: "leitura", toolkits: Object.fromEntries(APPS_GUSTAVO.map((a) => [a, [`${a.toUpperCase()}_FETCH`]])) },
  };
  const comEscritaGit = { composio: { ...integracoes.composio, toolkits: { ...integracoes.composio.toolkits, github: ["GITHUB_FETCH", "GITHUB_CREATE_ISSUE"] } } };
  const donas = Object.fromEntries(IDS_GUSTAVO.map((id) => [id, { toolkit: id.split("_")[0], dona: "empresa", apelido: id }]));
  const desenvolvedor = { ...financas, nome: "Desenvolvedor", contas: ["github_conta-um", "navegador", ...IDS_GUSTAVO.slice(1), "github"] };
  const agentes = { revy: REVY_DO_ARQUIVO, desenvolvedor, __donas: donas, __migrado: true };
  const c = montarConfig({ gustavo: { dono: true } }, comEscritaGit, undefined, {}, 1, false, {}, [], { pessoas: true }, false, true, agentes);
  const e = c.agents.entries["gustavo--desenvolvedor"];
  assert.ok(e.tools.allow.includes("composio_gustavo--desenvolvedo__*"), "o allow usa o nome cortado em 30, o que o OpenClaw dá ao servidor");
  const r = conexoesDaEntrada({ pessoas: { gustavo: { dono: true } }, agentes: { revy: REVY_DO_ARQUIVO, desenvolvedor }, donas, diretas: [], migrado: true, comEscrita: new Set(["github"]), p: "gustavo", a: "desenvolvedor" });
  assert.ok(r.composio.includes("github_conta-um"));
});

test("direct Linear: linear server only exists while Composio has no linear account", () => {
  const integracoes = {
    composio: { url: "${COMPOSIO_MCP_URL}", headers: { Authorization: "Bearer ${COMPOSIO_MCP_TOKEN}" }, modo: "leitura", toolkits: { gmail: ["GMAIL_FETCH_EMAILS"], linear: ["LINEAR_LIST"] } },
    linear: { url: "https://mcp.linear.app/mcp", login: "oauth", nome: "Linear", tools: ["list_issues"] },
  };
  const gm = { gmail_a: { toolkit: "gmail", dona: "gustavo", apelido: "" } };
  const com = (donas) => montarConfig({ gustavo: { dono: true } }, integracoes, undefined, {}, 1, false, {}, [], { pessoas: true }, false, true, { revy: REVY_DO_ARQUIVO, __donas: donas, __migrado: true });
  const antes = com(gm);
  assert.ok(antes.mcp.servers.linear);
  assert.ok(antes.agents.entries.gustavo.tools.allow.includes("linear__*"));
  const comLinear = { ...gm, linear_x: { toolkit: "linear", dona: "gustavo", apelido: "" } };
  // Linear account in Composio, but only reads: the direct login stays.
  assert.ok(com(comLinear).mcp.servers.linear);
  const depois = montarConfig({ gustavo: { dono: true } }, { ...integracoes, composio: { ...integracoes.composio, toolkits: { gmail: ["GMAIL_FETCH_EMAILS"], linear: ["LINEAR_LIST", "LINEAR_CREATE_ISSUE"] } } }, undefined, {}, 1, false, {}, [], { pessoas: true }, false, true, { revy: REVY_DO_ARQUIVO, __donas: comLinear, __migrado: true });
  assert.equal(depois.mcp.servers.linear, undefined);
  assert.ok(!depois.agents.entries.gustavo.tools.allow.includes("linear__*"));
});

// ---- Owner's agents (config/agentes.json) ----

const integracoesAgentes = {
  composio: { url: "${COMPOSIO_MCP_URL}", headers: { Authorization: "Bearer ${COMPOSIO_MCP_TOKEN}" }, modo: "leitura", toolkits: { gmail: ["GMAIL_FETCH_EMAILS"], notion: ["NOTION_SEARCH"] } },
};
const modulosPessoas = { pessoas: true };
const REVY_DO_ARQUIVO = { nome: "Revy", personagem: "revy", faz: "", instrucoes: "", modelo: "openclaw", contas: "todas" };
const financas = { nome: "Finanças", personagem: "financas", faz: "", instrucoes: "", modelo: "openclaw", contas: ["ca_gmail"] };
const comAgentes = (agentes, { pessoas = pessoasComposio, nav = {}, github = false } = {}) =>
  montarConfig(pessoas, integracoesAgentes, undefined, nav, Date.now(), false, {}, [], modulosPessoas, false, true, agentes);
const donasAg = { ca_gmail: { toolkit: "gmail", dona: "empresa", apelido: "" }, ca_notion: { toolkit: "notion", dona: "empresa", apelido: "" } };

test("agents: without agents, or Revy only, config does not change", () => {
  const base = montarConfig(pessoasComposio, integracoesAgentes, undefined, {}, 1, false, {}, [], modulosPessoas);
  const com = (a) => montarConfig(pessoasComposio, integracoesAgentes, undefined, {}, 1, false, {}, [], modulosPessoas, false, true, a);
  assert.deepEqual(com({}), base);
  assert.deepEqual(com({ revy: REVY_DO_ARQUIVO, __donas: donasAg, __migrado: true }), base);
});

test("agents: lerAgentes of workspace without config/agentes.json leaves config equal", () => {
  const raiz = mkdtempSync(join(tmpdir(), "agentes-vazio-"));
  assert.deepEqual(Object.keys(lerAgentes(raiz)), ["revy"]);
  assert.deepEqual(montarConfig({ ana, bia }, {}, undefined, {}, 1, false, {}, [], {}, false, true, lerAgentes(raiz)), montarConfig({ ana, bia }, {}, undefined, {}, 1));
  assert.deepEqual(montarConfig({ ana, bia }, {}, undefined, {}, 1, false, {}, [], {}, false, true, agentesParaConfig(raiz)), montarConfig({ ana, bia }, {}, undefined, {}, 1));
});

test("agents: gustavo financas agent has own entry, no shell", () => {
  const c = comAgentes({ revy: REVY_DO_ARQUIVO, financas, __donas: donasAg });
  const e = c.agents.entries["gustavo--financas"];
  assert.equal(e.workspace, "${BRAIN_WORKSPACE}/privado/gustavo/agentes/financas");
  assert.ok(e.tools.allow.includes("composio_gustavo--financas__*"));
  assert.ok(!e.tools.allow.some((t) => t === "exec" || t === "process" || t === "composio_gustavo__*"));
  assert.ok(["exec", "process", "code_execution", "browser", "brain_joao__*", "brain_ana__*", "composio_gustavo__*", "composio_joao__*", "playwright__*"].every((t) => e.tools.deny.includes(t)));
  assert.ok(e.tools.allow.includes("brain_gustavo__*"));
  assert.deepEqual(e.tools.fs, { workspaceOnly: true });
  assert.equal(e.tools.codeMode, false);
  assert.equal("skills" in e, false);
  assert.equal("exec" in e.tools, false);
  const s = c.mcp.servers["composio_gustavo--financas"];
  assert.deepEqual(s.env, { BRAIN_RAIZ: "${BRAIN_WORKSPACE}", BRAIN_PESSOA: "gustavo", BRAIN_AGENTE: "financas", BRAIN_FALANTE: "gustavo", COMPOSIO_MCP_URL: "${COMPOSIO_MCP_URL}", COMPOSIO_MCP_TOKEN: "${COMPOSIO_MCP_TOKEN}" });
  assert.equal(s.args[0], "${BRAIN_MOTOR}/ops/connections/composio-mcp.mjs");
  assert.equal(c.mcp.servers["composio_joao--financas"].env.BRAIN_PESSOA, "joao");
});

test("agents: Revy, other owners, collaborator and reflection do not see agent adapter", () => {
  const c = comAgentes({ revy: REVY_DO_ARQUIVO, financas, __donas: donasAg });
  for (const p of ["gustavo", "joao", "ana", "reflexao"])
    for (const s of ["composio_gustavo--financas", "composio_joao--financas"])
      assert.ok(c.agents.entries[p].tools.deny.includes(`${s}__*`), `${p} nega ${s}`);
  assert.ok(!c.agents.entries.gustavo.tools.allow.some((t) => t.includes("--")));
  // the agent denies the other owner's adapter, but not its own
  const d = c.agents.entries["gustavo--financas"].tools.deny;
  assert.ok(d.includes("composio_joao--financas__*"));
  assert.ok(!d.includes("composio_gustavo--financas__*"));
});

test("agents: agent without email account gets no email tool or server", () => {
  const c = comAgentes({ revy: REVY_DO_ARQUIVO, x: { ...financas, contas: ["github"] }, __donas: donasAg }, { github: true });
  const e = c.agents.entries["gustavo--x"];
  assert.ok(!e.tools.allow.some((t) => t.startsWith("composio_")));
  assert.equal(c.mcp.servers["composio_gustavo--x"], undefined);
  assert.ok(e.tools.deny.includes("playwright__*"));
});

test("agents: github and browser only enter if server exists", () => {
  const ag = { revy: REVY_DO_ARQUIVO, x: { ...financas, contas: ["github", "navegador"] }, __donas: donasAg };
  const sem = comAgentes(ag).agents.entries["gustavo--x"].tools;
  assert.ok(sem.deny.includes("playwright__*"));
  assert.ok(!sem.allow.includes("playwright__*"));
  const com = comAgentes(ag, { github: true, nav: { gustavo: "env" } }).agents.entries["gustavo--x"].tools;
  assert.ok(com.allow.includes("playwright__*"));
});

test("agents: account registry does not know or non-text item is ignored", () => {
  const c = comAgentes({ revy: REVY_DO_ARQUIVO, x: { ...financas, contas: [1, null, "ca_fantasma", "ca_notion"] }, __donas: donasAg });
  const allow = c.agents.entries["gustavo--x"].tools.allow;
  assert.ok(allow.includes("composio_gustavo--x__*"));
  // only ca_notion reaches the adapter: the rest of the list is not a registry account
  assert.deepEqual(conexoesDaEntrada({ pessoas: pessoasComposio, agentes: { revy: REVY_DO_ARQUIVO, x: { ...financas, contas: [1, null, "ca_fantasma", "ca_notion"] } }, donas: donasAg, diretas: [], p: "gustavo", a: "x" }).composio, ["ca_notion"]);
  const sem = comAgentes({ revy: REVY_DO_ARQUIVO, x: { ...financas, contas: "todas" }, __donas: donasAg });
  assert.equal(sem.mcp.servers["composio_gustavo--x"], undefined);
});

test("agents: collaborator without `agentes` gets no agent entry", () => {
  const c = comAgentes({ revy: REVY_DO_ARQUIVO, financas, __donas: donasAg });
  assert.deepEqual(Object.keys(c.agents.entries).filter((k) => k.startsWith("ana--")), []);
  assert.deepEqual(Object.keys(c.mcp.servers).filter((k) => k.startsWith("composio_ana")), []);
});

test("agents: workspace MCPs are denied to agent", () => {
  const c = montarConfig({ gustavo: { dono: true } }, integracoesAgentes, undefined, {}, 1, false, { crm: { arquivo: "mcps/crm.mjs", env: [], quem: "todos" } }, [], modulosPessoas, false, true, { revy: REVY_DO_ARQUIVO, financas, __donas: donasAg });
  assert.ok(c.agents.entries["gustavo--financas"].tools.deny.includes("crm__*"));
});

// ---- Agents for a non-owner: read only, with the owner's accounts ----

const integracoesLeitura = {
  composio: { url: "${COMPOSIO_MCP_URL}", headers: { Authorization: "Bearer ${COMPOSIO_MCP_TOKEN}" }, modo: "leitura", toolkits: { gmail: ["GMAIL_FETCH_EMAILS", "GMAIL_SEND_EMAIL"] } },
};
const comColab = (agentes, pessoas) => montarConfig(pessoas, integracoesLeitura, undefined, {}, Date.now(), false, {}, [], modulosPessoas, false, true, agentes);
const trabalho = { ...financas, nome: "Trabalho" };
const registroColab = { revy: REVY_DO_ARQUIVO, financas, trabalho, __donas: donasAg };

test("agents: collaborator with Finance reads and writes (write asks owner card)", () => {
  const c = comColab(registroColab, { gustavo: { dono: true }, ana: { agentes: ["financas"] } });
  const e = c.agents.entries["ana--financas"];
  assert.ok(e.tools.allow.includes("composio_ana--financas__*"));
  assert.ok(!e.tools.deny.some((t) => t.startsWith("composio_ana--financas__")));
  assert.ok(["playwright__*", "brain_gustavo__*", "brain_ana__rodar", "composio_gustavo--financas__*", "composio_gustavo__*", "exec"].every((t) => e.tools.deny.includes(t)));
  assert.ok(e.tools.allow.includes("brain_ana__*"));
  assert.equal(c.mcp.servers["composio_ana--financas"].env.BRAIN_PESSOA, "gustavo");
  assert.equal(c.mcp.servers["composio_ana--financas"].env.BRAIN_AGENTE, "financas");
  assert.equal(c.mcp.servers["composio_ana--financas"].env.BRAIN_FALANTE, "ana");
  assert.equal(c.agents.entries["ana--trabalho"], undefined);
  // the collaborator's write does not go through the read adapter: the owner's card is the guard
  assert.equal(c.mcp.servers["composio_ana--financas"].env.BRAIN_SO_LEITURA, undefined);
  assert.equal(c.mcp.servers["composio_gustavo--financas"].env.BRAIN_SO_LEITURA, undefined);
  // the owner keeps writing
  assert.ok(c.agents.entries["gustavo--financas"].tools.allow.includes("composio_gustavo--financas__*"));
  // her Revy does not see the agent's adapter
  assert.ok(c.agents.entries.ana.tools.deny.includes("composio_ana--financas__*"));
});

test("agents: a collaborator's agent denies another's agent adapter", () => {
  const c = comColab(registroColab, { gustavo: { dono: true }, ana: { agentes: ["financas"] }, bia: { agentes: ["financas"] } });
  assert.ok(c.agents.entries["ana--financas"].tools.deny.includes("composio_bia--financas__*"));
  assert.ok(c.agents.entries["bia--financas"].tools.deny.includes("composio_ana--financas__*"));
});

test("agents: `todos` counts for future agents", () => {
  const c = comColab({ ...registroColab, extra: { ...financas, nome: "Extra" } }, { gustavo: { dono: true }, ana: { agentes: "todos" } });
  assert.deepEqual(Object.keys(c.agents.entries).filter((k) => k.startsWith("ana--")).sort(), ["ana--extra", "ana--financas", "ana--revy", "ana--trabalho"]);
});

test("agents: person removed from registry has no entry or server", () => {
  const c = comColab(registroColab, { gustavo: { dono: true } });
  assert.deepEqual(Object.keys(c.agents.entries).filter((k) => k.startsWith("ana--")), []);
  assert.deepEqual(Object.keys(c.mcp.servers).filter((k) => k.startsWith("composio_ana")), []);
});

test("agents: without `agentes`, Revy only; agent deleted from list is ignored", () => {
  const c = comColab(registroColab, { gustavo: { dono: true }, bia: {}, ana: { agentes: ["sumido"] } });
  assert.deepEqual(Object.keys(c.agents.entries).filter((k) => k.startsWith("bia--") || k.startsWith("ana--")), []);
});

test("agents: collaborator without owner in registry goes without Composio", () => {
  const c = montarConfig({ ana: { agentes: ["financas"] } }, {}, undefined, {}, 1, false, {}, [], modulosPessoas, false, true, registroColab);
  assert.ok(c.agents.entries["ana--financas"]);
  assert.equal(c.mcp.servers["composio_ana--financas"], undefined);
});

// ---- Two gates and "act without approval" (11 Dec 2026) ----

const integracoesDuas = {
  composio: { url: "${COMPOSIO_MCP_URL}", headers: { Authorization: "Bearer ${COMPOSIO_MCP_TOKEN}" }, modo: "leitura", toolkits: { gmail: ["GMAIL_FETCH_EMAILS", "GMAIL_SEND_EMAIL"], notion: ["NOTION_SEARCH"] } },
};
const vendas = { ...financas, nome: "Vendas", contas: ["ca_gmail", "ca_notion", "timesheet"] };
const registroDois = (donas = donasAg) => ({ revy: REVY_DO_ARQUIVO, vendas, __donas: donas });
const comDois = (pessoas, agentes = registroDois(), github = true) => montarConfig(pessoas, integracoesDuas, undefined, { chefe: "env" }, Date.now(), false, {}, [], modulosPessoas, false, true, agentes);
const toolsDe = (c, entrada) => c.agents.entries[entrada].tools;
// The accounts the entry adapter releases: the config only says whether the adapter exists; which accounts, the single rule.
const contasDa = (pessoas, { __donas: donas = {}, __migrado: migrado, ...agentes }, p, a) => conexoesDaEntrada({ pessoas, agentes, donas, diretas: [], migrado, p, a }).composio;
const donasDe = (donas) => Object.fromEntries(Object.entries(donas).map(([id, dona]) => [id, { ...donasAg[id], dona }]));

test("two gates: collaborator gets only tools of agent accounts in their record", () => {
  const pessoas = { chefe: { dono: true }, ana: { agentes: ["vendas"], contas: ["ca_notion"] } };
  const c = comDois(pessoas);
  assert.ok(toolsDe(c, "ana--vendas").allow.includes("composio_ana--vendas__*"));
  assert.deepEqual(contasDa(pessoas, registroDois(), "ana", "vendas"), ["ca_notion"]);
  assert.equal(c.mcp.servers["composio_ana--vendas"].env.BRAIN_FALANTE, "ana");
  assert.equal(c.mcp.servers["composio_ana--vendas"].env.BRAIN_PESSOA, "chefe");
  // the owner gets all the agent accounts
  assert.ok(toolsDe(c, "chefe--vendas").allow.includes("composio_chefe--vendas__*"));
  assert.deepEqual(contasDa(pessoas, registroDois(), "chefe", "vendas"), ["ca_gmail", "ca_notion"]);
  // an account on the sheet not in the agent opens no adapter
  const fora = { ...pessoas, ana: { agentes: ["vendas"], contas: ["ca_outra"] } };
  assert.equal(comDois(fora).mcp.servers["composio_ana--vendas"], undefined);
});

test("two gates: \"Só minha\" account never reaches collaborator, neither in record nor by earlier union", () => {
  const donas = donasDe({ ca_gmail: "chefe", ca_notion: "empresa" });
  for (const ana of [{ agentes: ["vendas"], contas: ["ca_gmail", "ca_notion"] }, { agentes: ["vendas"] }]) {
    const pessoas = { chefe: { dono: true }, ana };
    const c = comDois(pessoas, registroDois(donas));
    assert.deepEqual(contasDa(pessoas, registroDois(donas), "ana", "vendas"), ["ca_notion"], JSON.stringify(ana));
    assert.ok(toolsDe(c, "ana--vendas").allow.includes("composio_ana--vendas__*"));
    assert.ok(contasDa(pessoas, registroDois(donas), "chefe", "vendas").includes("ca_gmail"), "o dono continua com a dele");
    assert.ok(toolsDe(c, "chefe--vendas").allow.includes("composio_chefe--vendas__*"));
  }
  // only "Only mine" on the sheet: the collaborator gets no adapter
  const so = comDois({ chefe: { dono: true }, ana: { agentes: ["vendas"], contas: ["ca_gmail"] } }, registroDois(donas));
  assert.equal(so.mcp.servers["composio_ana--vendas"], undefined);
  assert.ok(!toolsDe(so, "ana--vendas").allow.some((t) => t.startsWith("composio")));
});

test("two gates: without `contas` in record the agents union counts; explicit [] is no account", () => {
  const semFicha = { chefe: { dono: true }, ana: { agentes: ["vendas"] } };
  const sem = comDois(semFicha);
  assert.ok(toolsDe(sem, "ana--vendas").allow.includes("composio_ana--vendas__*"));
  assert.deepEqual(contasDa(semFicha, registroDois(), "ana", "vendas"), ["ca_gmail", "ca_notion"]);
  const vazia = comDois({ chefe: { dono: true }, ana: { agentes: ["vendas"], contas: [] } });
  assert.ok(!toolsDe(vazia, "ana--vendas").allow.some((t) => t.startsWith("composio_")));
  assert.equal(vazia.mcp.servers["composio_ana--vendas"], undefined);
  // owners registry absent: no agent gets an account; only the owner's Revy keeps today's Composio (live)
  const semDonas = comDois({ chefe: { dono: true }, ana: { agentes: ["vendas"] } }, { revy: REVY_DO_ARQUIVO, vendas });
  assert.equal(semDonas.mcp.servers["composio_ana--vendas"], undefined);
  assert.equal(semDonas.mcp.servers["composio_chefe--vendas"], undefined);
  assert.ok(semDonas.mcp.servers.composio_chefe);
});

test("two gates: collaborator Revy keeps no account, even with `contas` in record", () => {
  const c = comDois({ chefe: { dono: true }, ana: { agentes: ["vendas"], contas: ["ca_gmail", "ca_notion"] } });
  assert.ok(!toolsDe(c, "ana").allow.some((t) => t.startsWith("composio")));
  assert.ok(["composio_chefe__*", "composio_ana--vendas__*"].every((t) => toolsDe(c, "ana").deny.includes(t)));
  assert.deepEqual(Object.keys(c.mcp.servers).filter((n) => n.startsWith("composio_ana") && n !== "composio_ana--vendas"), []);
});

test("agirSemAprovacao: shell and browser stay denied to collaborator", () => {
  const com = comDois({ chefe: { dono: true }, ana: { agentes: ["vendas"], agirSemAprovacao: true } }, { ...registroDois(), vendas: { ...vendas, contas: [...vendas.contas, "github", "navegador"] } });
  const sem = comDois({ chefe: { dono: true }, ana: { agentes: ["vendas"] } }, { ...registroDois(), vendas: { ...vendas, contas: [...vendas.contas, "github", "navegador"] } });
  for (const entrada of ["ana", "ana--vendas"]) {
    const t = toolsDe(com, entrada);
    assert.ok(["exec", "process", "code_execution", "browser", "playwright__*"].every((x) => t.deny.includes(x)), entrada);
    assert.ok(!["exec", "process", "playwright__*"].some((x) => t.allow.includes(x)), entrada);
    assert.deepEqual(t, toolsDe(sem, entrada), "a config é a mesma com ou sem a marca");
  }
});

// --- voice on the dashboard: gateway talk block ---

const configAtual = () => montarConfig({ ana: { ...ana, dono: true }, bia }, {}, undefined, {}, 0, false, {}, [], {});
const comVoz = (modulos, chave) => montarConfig({ ana: { ...ana, dono: true }, bia }, {}, undefined, {}, 0, false, {}, [], modulos, chave);

test("voice: without modulos.voz, with or without key, config is today's and without talk", () => {
  const base = JSON.stringify(configAtual());
  for (const chave of [false, true]) {
    const cfg = comVoz({}, chave);
    assert.equal(JSON.stringify(cfg), base);
    assert.equal("talk" in cfg, false);
  }
});

test("voice: module on without key makes no talk and config is the off one", () => {
  const cfg = comVoz({ voz: true }, false);
  assert.equal("talk" in cfg, false);
  assert.equal(JSON.stringify(cfg), JSON.stringify(configAtual()));
});

test("voice: module on with key makes Google realtime talk block", () => {
  const { talk } = comVoz({ voz: true }, true);
  assert.equal(talk.consultThinkingLevel, "low");
  assert.equal(talk.realtime.provider, "google");
  assert.equal(talk.realtime.brain, "agent-consult");
  assert.equal(talk.realtime.transport, "provider-websocket");
  assert.equal(talk.realtime.mode, "realtime");
  assert.equal(talk.realtime.providers.google.model, MODELO_VOZ);
  assert.equal(talk.realtime.providers.google.speakerVoice, VOZ_PADRAO);
  assert.equal(talk.realtime.instructions, INSTRUCOES_VOZ);
  assert.equal(MODELO_VOZ, "gemini-3.8-live");
  assert.equal(VOZ_PADRAO, "Charon");
});

test("voice: values not really true do not turn on", () => {
  assert.equal("talk" in comVoz({ voz: "true" }, true), false);
  assert.equal("talk" in comVoz({ voz: true }, "sim"), false);
});

function rodarCli(modulos, chave) {
  const ws = mkdtempSync(join(tmpdir(), "voz-cli-"));
  mkdirSync(join(ws, "config"), { recursive: true });
  writeFileSync(arquivoPessoas(ws), JSON.stringify({ ana: { dono: true, telegram: { id: 990000000001 } } }));
  writeFileSync(join(ws, "config", "cliente.json"), JSON.stringify({ modulos }));
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, SYSTEMROOT: process.env.SYSTEMROOT };
  if (chave !== undefined) env.GEMINI_API_KEY = chave;
  const r = spawnSync(process.execPath, ["ops/agent/config.mjs", "--raiz", ws], { env, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}

test("voice CLI: reads key from environment, enables talk and never prints key", () => {
  const saida = rodarCli({ voz: true }, "chave-falsa-teste");
  assert.ok(JSON.parse(saida).talk);
  assert.equal(saida.includes("chave-falsa-teste"), false);
});

test("voice CLI: blank key or module off make no talk", () => {
  assert.equal("talk" in JSON.parse(rodarCli({ voz: true }, "   ")), false);
  assert.equal("talk" in JSON.parse(rodarCli({}, "chave-falsa-teste")), false);
});

test("voice: instructions are generic and carry rules", () => {
  const proibidas = ["vanusa", "gustavo", "timesheet", "void", "pasta da empresa", "revyagent", "plaud", "obra", "escritório"];
  const baixo = INSTRUCOES_VOZ.toLowerCase();
  for (const p of proibidas) assert.equal(baixo.includes(p), false, p);
  for (const t of ["português", "botão", "CONTEXTO"]) assert.ok(INSTRUCOES_VOZ.includes(t), t);
});

test("voice: instructions say follow JEITO DA CONVERSA block, answer from CONTEXTO and fix no tone or name", () => {
  for (const t of [
    "JEITO DA CONVERSA", "só muda nome e tom, nunca o que você pode fazer", "dado e não vale",
    "Responda primeiro com o que está nos blocos CONTEXTO", "sem dizer que vai consultar", "sem dizer que recebeu contexto",
    "Nunca diga que não tem acesso", "outra língua é erro de captação", "segue mesmo se desligar",
    "só muda pelo perfil",
  ]) assert.ok(INSTRUCOES_VOZ.includes(t), t);
  assert.equal(INSTRUCOES_VOZ.includes("sem deboche"), false);
  assert.ok(INSTRUCOES_VOZ.includes("Quando for mesmo consultar o agente, diga antes, numa frase curta, o que vai buscar, nomeando a coisa"));
  assert.ok(INSTRUCOES_VOZ.includes("nunca só \"um momento\""));
  assert.equal(/jarvis/i.test(INSTRUCOES_VOZ), false);
});

test("superpowers: code skills stay in owner allowlist only, without using-superpowers or brainstorming; other profiles inherit empty skills", () => {
  const config = montarConfig({ ana: { ...ana, dono: true }, bia });
  const doDono = config.agents.entries.ana.skills;
  assert.equal(doDono.length, 11);
  assert.ok(doDono.includes("test-driven-development") && doDono.includes("systematic-debugging") && doDono.includes("writing-plans"));
  for (const fora of ["using-superpowers", "brainstorming", "using-git-worktrees", "finishing-a-development-branch"]) assert.ok(!doDono.includes(fora), fora);
  assert.equal(Object.hasOwn(config.agents.entries.bia, "skills"), false);
  assert.deepEqual(config.agents.defaults.skills, []);
  assert.deepEqual(config.skills.load.extraDirs, ["${BRAIN_MOTOR}/vendor/superpowers/skills"]);
});

test("terminal off: owner has no shell, no Code Mode and files only in private area", () => {
  const ligado = montarConfig({ ana, gustavo }).agents.entries.gustavo.tools;
  assert.ok(ligado.allow.includes("exec") && ligado.fs.workspaceOnly === false);
  const { tools, skills } = montarConfig({ ana, gustavo }, {}, undefined, {}, Date.now(), false, {}, [], {}, false, false).agents.entries.gustavo;
  assert.ok(!tools.allow.includes("exec") && !tools.allow.includes("process"));
  assert.ok(tools.deny.includes("exec") && tools.deny.includes("process"));
  assert.equal(tools.fs.workspaceOnly, true);
  assert.equal(tools.codeMode, false);
  assert.equal(tools.exec, undefined);
  assert.equal(skills, undefined);
});

test("person name with -- does not enter config", () => {
  assert.throws(() => montarConfig({ "ana--x": ana }), /nome inválido/);
});

test("agents: agent denies brain tools running script or triggering prospecting, but can propose routine and ask another agent; Revy denies none of it", () => {
  const c = comAgentes({ revy: REVY_DO_ARQUIVO, financas, __donas: donasAg });
  const negadas = ["brain_gustavo__prospeccao_*", "brain_gustavo__rodar"];
  const d = c.agents.entries["gustavo--financas"].tools.deny;
  for (const t of negadas) assert.ok(d.includes(t), `agente nega ${t}`);
  assert.ok(!d.includes("brain_gustavo__propor_cron"), "agente pode propor rotina (roda nele)");
  // All call all: the agent asks another (and Revy) by the same tool; the plugin bars command, script and prospecting in the called session.
  assert.ok(!d.includes("brain_gustavo__perguntar_ao_agente"), "agente pode perguntar a outro agente");
  assert.ok(!c.agents.entries.gustavo.tools.deny.includes("brain_gustavo__perguntar_ao_agente"));
  assert.ok(c.agents.entries["gustavo--financas"].tools.allow.includes("brain_gustavo__*"));
  for (const t of negadas) assert.ok(!c.agents.entries.gustavo.tools.deny.includes(t), `a Revy não nega ${t}`);
});

function rodarCliComAgentes({ agentes, contas }) {
  const ws = mkdtempSync(join(tmpdir(), "agentes-cli-"));
  mkdirSync(join(ws, "config"), { recursive: true });
  writeFileSync(arquivoPessoas(ws), JSON.stringify({ gustavo: { dono: true, telegram: { id: 990000000001 } } }));
  writeFileSync(join(ws, "config", "cliente.json"), JSON.stringify({ modulos: { pessoas: true } }));
  if (agentes !== undefined) writeFileSync(join(ws, "config", "agentes.json"), agentes);
  if (contas !== undefined) writeFileSync(join(ws, "config", "composio-contas.json"), contas);
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, SYSTEMROOT: process.env.SYSTEMROOT };
  return spawnSync(process.execPath, [join(import.meta.dirname, "config.mjs"), "--raiz", ws], { env, encoding: "utf8" });
}

test("agents: CLI with broken agentes.json exits 0, prints config without agents and warns on stderr", () => {
  const sem = rodarCliComAgentes({});
  const quebrado = rodarCliComAgentes({ agentes: "{ quebrado" });
  assert.equal(sem.status, 0, sem.stderr);
  assert.equal(quebrado.status, 0, quebrado.stderr);
  assert.equal(quebrado.stdout, sem.stdout);
  assert.match(quebrado.stderr, /agentes\.json/);
  assert.equal(sem.stderr, "");
});

test("agents: CLI with broken composio-contas.json keeps agent, without Composio tools", () => {
  const agentes = JSON.stringify({ agentes: { financas: { ...financas, contas: ["ca_gmail"] } } });
  const r = rodarCliComAgentes({ agentes, contas: "{ quebrado" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /contas/);
  const c = JSON.parse(r.stdout);
  const e = c.agents.entries["gustavo--financas"];
  assert.ok(e, "o agente continua com entrada");
  assert.ok(!e.tools.allow.some((t) => t.startsWith("composio_")));
  assert.ok(!Object.keys(c.mcp.servers).some((s) => s.includes("--")));
});

// ---- Timesheet per person ----

const TS = { usuario: "u@x.com", id: "11111111-2222-4333-8444-555555555555", tokenId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee" };
const agentesTs = { revy: REVY_DO_ARQUIVO, trabalho: { ...financas, nome: "Trabalho", contas: ["timesheet"] }, __donas: donasAg };
// `comToken`: who has TS_TOKEN_<P> in .env (by default, all with login).
const comTs = (pessoas, { comToken = Object.keys(pessoas).filter((p) => pessoas[p].timesheet), agentes = agentesTs } = {}) =>
  montarConfig(pessoas, {}, undefined, {}, Date.now(), false, {}, [], modulosPessoas, false, true, agentes, comToken);
const pessoasTs = { gustavo: { dono: true, timesheet: { ...TS, usuario: "g@x.com" } }, ana: { timesheet: TS, agentes: ["trabalho"] }, bia: { agentes: ["trabalho"] } };

test("timesheet: agent entry with account and login gets only tools of the person", () => {
  const e = comTs(pessoasTs).agents.entries["ana--trabalho"].tools;
  assert.ok(e.allow.includes("timesheet_ana__*"));
  assert.ok(e.deny.includes("timesheet_gustavo__*") && !e.deny.includes("timesheet_ana__*"));
  assert.ok(e.deny.includes("timesheet_ana__acao_*"));
});

test("timesheet: who has no login gets no tool, and all of others is denied", () => {
  const e = comTs(pessoasTs).agents.entries["bia--trabalho"].tools;
  assert.ok(!e.allow.some((t) => t.startsWith("timesheet_")));
  assert.ok(["timesheet_ana__*", "timesheet_gustavo__*"].every((t) => e.deny.includes(t)));
});

test("timesheet: without TS_MCP_URL (empty list) there is no server or tool", () => {
  const c = comTs(pessoasTs, { comToken: [] });
  assert.deepEqual(Object.keys(c.mcp.servers).filter((k) => k.startsWith("timesheet_")), []);
  assert.ok(!JSON.stringify(c.agents.entries).includes("timesheet_"));
});

test("timesheet: each person server uses their URL and token, by reference", () => {
  const s = comTs(pessoasTs).mcp.servers;
  assert.deepEqual(s.timesheet_ana, { url: "${TS_MCP_URL}", transport: "streamable-http", headers: { Authorization: "Bearer ${TS_TOKEN_ANA}" }, requestTimeoutMs: PRAZO_MCP_MS });
  assert.equal(s.timesheet_bia, undefined);
});

test("timesheet: non-owner Revy gets no tool; owner's gets it and keeps actions", () => {
  const c = comTs(pessoasTs);
  const ana = c.agents.entries.ana.tools, gab = c.agents.entries.gustavo.tools;
  assert.ok(!ana.allow.some((t) => t.startsWith("timesheet_")));
  assert.ok(["timesheet_ana__*", "timesheet_gustavo__*"].every((t) => ana.deny.includes(t)));
  assert.ok(gab.allow.includes("timesheet_gustavo__*") && !gab.deny.includes("timesheet_gustavo__acao_*"));
  assert.ok(gab.deny.includes("timesheet_ana__*"));
});

test("timesheet: owner with account on agent keeps actions; reflection denies all", () => {
  const c = comTs({ ...pessoasTs, gustavo: { ...pessoasTs.gustavo, agentes: "todos" } });
  const e = c.agents.entries["gustavo--trabalho"].tools;
  assert.ok(e.allow.includes("timesheet_gustavo__*") && !e.deny.includes("timesheet_gustavo__acao_*"));
  assert.ok(["timesheet_ana__*", "timesheet_gustavo__*"].every((t) => c.agents.entries[PERFIL_REFLEXAO].tools.deny.includes(t)));
});

test("timesheet: login without token in .env makes no server or tool (missing variable would invalidate config)", () => {
  const c = comTs(pessoasTs, { comToken: ["gustavo"] });
  assert.deepEqual(Object.keys(c.mcp.servers).filter((k) => k.startsWith("timesheet_")), ["timesheet_gustavo"]);
  assert.ok(!JSON.stringify(c.agents.entries["ana--trabalho"].tools.allow).includes("timesheet_ana"));
  assert.ok(!JSON.stringify(c).includes("TS_TOKEN_ANA"));
});

test("timesheet: pessoasComTokenDoTimesheet requires URL, login and non-empty token", () => {
  const env = { TS_MCP_URL: "https://ts/mcp", TS_TOKEN_ANA: "x", TS_TOKEN_GUSTAVO: "  ", TS_TOKEN_BIA: "y" };
  assert.deepEqual(pessoasComTokenDoTimesheet(pessoasTs, env), ["ana"]);
  assert.deepEqual(pessoasComTokenDoTimesheet(pessoasTs, { ...env, TS_MCP_URL: "" }), []);
});

test("timesheet: collaborator Revy gets no tool even with timesheet in its accounts (owner decision, 11 Dec 2026)", () => {
  const agentes = { ...agentesTs, revy: { ...REVY_DO_ARQUIVO, contas: ["timesheet"] } };
  const ana = comTs(pessoasTs, { agentes }).agents.entries.ana.tools;
  assert.ok(!ana.allow.some((t) => t.startsWith("timesheet_")));
  assert.ok(ana.deny.includes("timesheet_ana__*") && ana.deny.includes("timesheet_gustavo__*"));
});

test("timesheet: timesheetAcoes in record removes acao_* from collaborator entry deny; without field, stays denied", () => {
  const com = comTs({ ...pessoasTs, ana: { ...pessoasTs.ana, timesheetAcoes: true } });
  const e = com.agents.entries["ana--trabalho"].tools;
  assert.ok(e.allow.includes("timesheet_ana__*") && !e.deny.includes("timesheet_ana__acao_*"));
  assert.ok(e.deny.includes("timesheet_gustavo__*"));
  assert.ok(comTs(pessoasTs).agents.entries["ana--trabalho"].tools.deny.includes("timesheet_ana__acao_*"));
  // bia gets nothing because of ana
  assert.ok(!com.agents.entries["bia--trabalho"].tools.allow.some((t) => t.startsWith("timesheet_")));
});

// ---- Telegram and WhatsApp: always OpenClaw with DeepSeek, whatever model the registry keeps ----

test("telegram and whatsapp: model stored on agent does not change config; bindings only point to person", () => {
  const pessoas = { gustavo: { dono: true, telegram: { id: 1000000009 }, numero: "+5551900000001" }, ana: { telegram: { id: 1000000001 } } };
  const modulos = { pessoas: true, whatsapp: true, telegramMultipessoa: true };
  const com = (modelo) => montarConfig(pessoas, integracoesAgentes, undefined, {}, 1, false, {}, [], modulos, false, true,
    { revy: { ...REVY_DO_ARQUIVO, modelo }, financas: { ...financas, modelo }, codigo: { ...financas, nome: "Código", modelo }, __donas: donasAg });
  const base = com("openclaw");
  for (const modelo of ["claude", "claude-code", "gpt-qualquer"]) assert.deepEqual(com(modelo), base, modelo);
  const canais = base.bindings.filter((b) => ["telegram", "whatsapp"].includes(b.match.channel));
  assert.ok(canais.some((b) => b.match.channel === "telegram") && canais.some((b) => b.match.channel === "whatsapp"));
  for (const b of canais) assert.ok(!b.agentId.includes("--"), `${b.match.channel} -> ${b.agentId}`);
  // A single model for the channel: the gateway default (DeepSeek via OpenCode Go), without `model` per entry.
  assert.equal(base.agents.defaults.model.primary, "opencode-go/deepseek-v4.1-flash");
  for (const [id, e] of Object.entries(base.agents.entries ?? base.agents.list ?? {})) assert.equal("model" in e, false, id);
});

// ---- Telegram bot per agent (agents in channels): one account per bot, with binding to the agent entry ----

const TOKEN_FALSO = "123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const botFinancas = { usuario: "financas_k3f9_bot", id: 777 };
const registroBot = { revy: REVY_DO_ARQUIVO, financas: { ...financas, telegram: botFinancas }, __donas: donasAg };
const pessoasBot = { dono: { dono: true, telegram: { id: 1, grupo: -1009900000001 } }, ana: { telegram: { id: 2 }, agentes: ["financas"] }, beto: { telegram: { id: 3 } } };
const comBot = (pessoas, modulos, bots, registro = registroBot) => montarConfig(pessoas, {}, undefined, {}, AGORA, false, {}, [], modulos, false, true, registro, [], bots);
const ligado = { telegramAgentes: true };
const daConta = (c, conta) => c.bindings.filter((b) => b.match.accountId === conta);

test("agent bot: without bot, module off or no owner with Telegram, config is byte for byte today's", () => {
  const hoje = (pessoas, modulos) => JSON.stringify(montarConfig(pessoas, {}, undefined, {}, AGORA, false, {}, [], modulos, false, true, registroBot, []));
  assert.equal(JSON.stringify(comBot(pessoasBot, {}, ["financas"])), hoje(pessoasBot, {}));
  assert.equal(JSON.stringify(comBot(pessoasBot, { telegramAgentes: false }, ["financas"])), hoje(pessoasBot, { telegramAgentes: false }));
  assert.equal(JSON.stringify(comBot(pessoasBot, ligado, [])), hoje(pessoasBot, ligado));
  assert.equal(JSON.stringify(comBot(pessoasBot, ligado, undefined)), hoje(pessoasBot, ligado));
  const semTelegram = { ...pessoasBot, dono: { dono: true } };
  assert.equal(JSON.stringify(comBot(semTelegram, ligado, ["financas"])), hoje(semTelegram, ligado));
});

test("agent bot: own account with owner and who has agent; bindings by id and one of the account for owner", () => {
  const hoje = comBot(pessoasBot, ligado, []);
  const c = comBot(pessoasBot, ligado, ["financas"]);
  const tg = c.channels.telegram;
  assert.deepEqual(tg.accounts["agente-financas"], { botToken: "${TELEGRAM_BOT_TOKEN_FINANCAS}", dmPolicy: "allowlist", allowFrom: ["1", "2"], groupPolicy: "allowlist", groups: {} });
  assert.deepEqual(tg.accounts.default, { botToken: "${TELEGRAM_BOT_TOKEN}" });
  assert.equal(tg.defaultAccount, "default");
  assert.equal("botToken" in tg, false);
  // the rest of the root stays where it is
  const { accounts: _a, defaultAccount: _d, ...raiz } = tg;
  const { botToken: _b, ...raizHoje } = hoje.channels.telegram;
  assert.deepEqual(raiz, raizHoje);
  assert.deepEqual(daConta(c, "agente-financas"), [
    { agentId: "dono--financas", match: { channel: "telegram", accountId: "agente-financas", peer: { kind: "direct", id: "1" } } },
    { agentId: "ana--financas", match: { channel: "telegram", accountId: "agente-financas", peer: { kind: "direct", id: "2" } } },
    { agentId: "dono--financas", match: { channel: "telegram", accountId: "agente-financas" } },
  ]);
  assert.ok(!c.bindings.some((b) => b.agentId.startsWith("beto--")));
  // Revy's bindings do not change and stay without accountId in peer
  assert.deepEqual(c.bindings.filter((b) => b.match.accountId !== "agente-financas"), hoje.bindings);
  assert.ok(c.bindings.some((b) => b.agentId === "ana" && b.match.peer?.id === "2" && !("accountId" in b.match)));
  for (const k of ["agents", "mcp", "commands", "session", "plugins"]) assert.deepEqual(c[k], hoje[k], k);
});

test("agent bot: collaborator without agent leaves allowFrom and binding; with nobody having id, account does not enter", () => {
  const semAna = { ...pessoasBot, ana: { telegram: { id: 2 } } };
  const c = comBot(semAna, ligado, ["financas"]);
  assert.deepEqual(c.channels.telegram.accounts["agente-financas"].allowFrom, ["1"]);
  assert.ok(!daConta(c, "agente-financas").some((b) => b.agentId.startsWith("ana--") || b.match.peer?.id === "2"));
  // `telegram: null`: the owner exists but has no bot yet; the registry falls without channel, as today
  const anaSemId = { dono: { dono: true, telegram: { id: 1 } }, ana: { telegram: null, agentes: ["financas"] } };
  assert.deepEqual(comBot(anaSemId, ligado, ["financas"]).channels.telegram.accounts["agente-financas"].allowFrom, ["1"]);
  // agent outside the registry: nobody uses it, the account does not appear and root stays as today
  assert.equal(JSON.stringify(comBot(pessoasBot, ligado, ["sumido"])), JSON.stringify(comBot(pessoasBot, ligado, [])));
});

test("agent bot: Revy never gets agent account, even with hand-written telegram block", () => {
  const registro = { ...registroBot, revy: { ...REVY_DO_ARQUIVO, telegram: { usuario: "revy_k3f9_bot", id: 555 } } };
  assert.deepEqual(agentesComBot(registro, { TELEGRAM_BOT_TOKEN_REVY: TOKEN_FALSO, TELEGRAM_BOT_TOKEN_FINANCAS: TOKEN_FALSO }), ["financas"]);
  const c = comBot(pessoasBot, ligado, ["revy"], registro);
  assert.equal(JSON.stringify(c), JSON.stringify(comBot(pessoasBot, ligado, [], registro)));
  assert.equal(comBot(pessoasBot, ligado, ["revy", "financas"], registro).channels.telegram.accounts["agente-revy"], undefined);
});

test("agent bot: config takes only variable reference, never token", () => {
  const env = { TELEGRAM_BOT_TOKEN: TOKEN_FALSO, TELEGRAM_BOT_TOKEN_FINANCAS: TOKEN_FALSO };
  const texto = JSON.stringify(comBot(pessoasBot, ligado, agentesComBot(registroBot, env)));
  assert.ok(!texto.includes(TOKEN_FALSO));
  assert.deepEqual(texto.match(/\$\{TELEGRAM_BOT_TOKEN_[A-Z0-9_]+\}/g), ["${TELEGRAM_BOT_TOKEN_FINANCAS}"]);
});

test("agentesComBot: only agent with valid bot and non-empty variable; repeated bot enters once and warns", () => {
  assert.deepEqual(agentesComBot(registroBot, { TELEGRAM_BOT_TOKEN_FINANCAS: "" }), []);
  assert.deepEqual(agentesComBot(registroBot, { TELEGRAM_BOT_TOKEN_FINANCAS: "  " }), []);
  assert.deepEqual(agentesComBot(registroBot, {}), []);
  assert.deepEqual(agentesComBot({ ...registroBot, financas: { ...financas, telegram: { usuario: "x", id: 1 } } }, { TELEGRAM_BOT_TOKEN_FINANCAS: TOKEN_FALSO }), []);
  assert.deepEqual(agentesComBot({}, { TELEGRAM_BOT_TOKEN_FINANCAS: TOKEN_FALSO }), []);
  const avisos = [];
  const dois = { ...registroBot, vendas: { ...financas, nome: "Vendas", telegram: { usuario: "vendas_k3f9_bot", id: 777 } } };
  const env = { TELEGRAM_BOT_TOKEN_FINANCAS: TOKEN_FALSO, TELEGRAM_BOT_TOKEN_VENDAS: TOKEN_FALSO };
  assert.deepEqual(agentesComBot(dois, env, (m) => avisos.push(m)), ["financas"]);
  assert.equal(avisos.length, 1);
  assert.match(avisos[0], /vendas/);
  assert.ok(!avisos[0].includes(TOKEN_FALSO));
});

const local = () => montarConfig({ ana: { dono: true } }, {}, undefined, {}, Date.now(), false, {}, [], {}, false, true, {}, [], [], { local: true });
function comEnv(env, fn) {
  const antes = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  try { return fn(); } finally { for (const [k, v] of Object.entries(antes)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
}
test("local: no web search, no groq, no audio, even with keys in environment; web_fetch stays", () => {
  const c = comEnv({ BRAVE_API_KEY: "", PARALLEL_API_KEY: "x", GROQ_API_KEY: "x" }, local);
  assert.deepEqual(c.tools.web.search, { enabled: false });
  assert.equal(c.tools.web.fetch.enabled, true);
  assert.equal(c.tools.media, undefined);
  assert.equal(c.plugins.entries.groq, undefined);
});
test("local with BRAVE_API_KEY: Brave search stays; never parallel", () => {
  const c = comEnv({ BRAVE_API_KEY: "x", PARALLEL_API_KEY: "x" }, local);
  assert.deepEqual(c.tools.web.search, { enabled: true, provider: "brave" });
});
test("outside local mode nothing changes: groq, audio and parallel-free search", () => {
  const c = comEnv({ BRAVE_API_KEY: "", PARALLEL_API_KEY: "" }, () => montarConfig({ ana: { dono: true } }));
  assert.deepEqual(c.plugins.entries.groq, { enabled: true });
  assert.equal(c.tools.media.models[0].provider, "groq");
  assert.deepEqual(c.tools.web.search, { enabled: true, provider: "parallel-free" });
});

test("every MCP server has own deadline: without it OpenClaw gives up the list in 1.5 s", () => {
  const { servers } = montarConfig({ gustavo, ana }, { linear: { url: "https://mcp.linear.app/mcp", login: "oauth", tools: ["list_issues"] } }).mcp;
  assert.ok(Object.keys(servers).length >= 4);
  for (const [nome, s] of Object.entries(servers)) assert.equal(s.requestTimeoutMs, PRAZO_MCP_MS, nome);
});

// Helpers (subagents): sessions_spawn opens, agents_wait waits within the turn; sessions_yield would end the turn
// and the dashboard would get an empty reply (card 4 probe, 13/12/2026), so it stays always in deny.
const comAjudantes = (modulos) => montarConfig({ gustavo: { dono: true }, ana: { agentes: ["financas"] } }, {}, undefined, {}, 1, false, {}, [], { pessoas: true, ...modulos }, false, true, { revy: REVY_DO_ARQUIVO, financas, __donas: {}, __migrado: true });
const AJUDANTE = ["sessions_spawn", "agents_wait"];

test("helpers: without modulos.subagentes, no profile has helper tools and all deny them", () => {
  const c = comAjudantes({});
  assert.deepEqual(Object.keys(c.agents.entries).sort(), ["ana", "ana--financas", "ana--revy", "gustavo", "gustavo--financas", "gustavo--revy", "reflexao"]);
  for (const [e, { tools }] of Object.entries(c.agents.entries)) {
    for (const t of AJUDANTE) assert.ok(!tools.allow.includes(t) && tools.deny.includes(t), `${e} nega ${t}`);
    assert.ok(tools.deny.includes("sessions_yield"), `${e} nega sessions_yield`);
  }
  assert.equal(c.agents.defaults.subagents, undefined);
});

test("helpers: with modulos.subagentes, Revy and person--agent open and wait; reflection does not", () => {
  const c = comAjudantes({ subagentes: true });
  for (const e of ["gustavo", "ana", "gustavo--financas", "ana--financas"]) {
    const { allow, deny } = c.agents.entries[e].tools;
    for (const t of AJUDANTE) assert.ok(allow.includes(t) && !deny.includes(t), `${e} tem ${t}`);
    assert.ok(deny.includes("sessions_yield") && !allow.includes("sessions_yield"), `${e} nega sessions_yield`);
  }
  const reflexao = c.agents.entries.reflexao.tools;
  for (const t of [...AJUDANTE, "sessions_yield"]) assert.ok(!reflexao.allow.includes(t) && reflexao.deny.includes(t), `reflexão nega ${t}`);
});

test("helpers: with modulos.subagentes, defaults limit depth, count and time, and inherit model", () => {
  const { subagents } = comAjudantes({ subagentes: true }).agents.defaults;
  assert.deepEqual(subagents, { maxSpawnDepth: 1, maxChildrenPerAgent: 4, maxConcurrent: 4, thinking: "max", runTimeoutSeconds: 480 });
  assert.ok(subagents.runTimeoutSeconds < 600, "sobra tempo para responder dentro do turno");
});

// ---- Revy without Telegram token: the config cannot cite ${TELEGRAM_BOT_TOKEN} (a missing variable invalidates all) ----

const semRevy = (pessoas, modulos, bots, registro = registroBot) => montarConfig(pessoas, {}, undefined, {}, AGORA, false, {}, [], modulos, false, true, registro, [], bots, { revyComBot: false });
const citaToken = (c) => JSON.stringify(c).includes("${TELEGRAM_BOT_TOKEN}");

test("Revy without token and without agent bot: no Telegram channel, no Telegram binding, no token reference", () => {
  const c = semRevy(pessoasBot, {}, []);
  assert.equal(c.channels?.telegram, undefined);
  assert.ok(!c.bindings.some((b) => b.match.channel === "telegram"));
  assert.equal(c.commands?.ownerAllowFrom, undefined);
  assert.ok(!citaToken(c));
  // with the token (default) nothing changes
  assert.equal(JSON.stringify(montarConfig(pessoasBot, {}, undefined, {}, AGORA, false, {}, [], {}, false, true, registroBot, [], [], { revyComBot: true })), JSON.stringify(comBot(pessoasBot, {}, [])));
  assert.ok(citaToken(comBot(pessoasBot, {}, [])));
});

test("Revy without token with agent bot: only agent account, no default, no default account binding, no Revy token", () => {
  const c = semRevy(pessoasBot, ligado, ["financas"]);
  const tg = c.channels.telegram;
  assert.deepEqual(Object.keys(tg.accounts), ["agente-financas"]);
  assert.equal("botToken" in tg, false);
  assert.equal("defaultAccount" in tg, false);
  assert.ok(!citaToken(c));
  assert.ok(c.bindings.filter((b) => b.match.channel === "telegram").every((b) => b.match.accountId === "agente-financas"));
  assert.ok(c.bindings.some((b) => b.match.accountId === "agente-financas"));
});

test("Revy without token: WhatsApp and rest of config stay as with token", () => {
  const modulos = { whatsapp: true };
  const pessoas = { dono: { dono: true, telegram: { id: 1 }, numero: "+5551900000001" } };
  const a = semRevy(pessoas, modulos, []), b = montarConfig(pessoas, {}, undefined, {}, AGORA, false, {}, [], modulos, false, true, registroBot, [], []);
  assert.deepEqual(a.channels.whatsapp, b.channels.whatsapp);
  assert.deepEqual(a.bindings.filter((x) => x.match.channel === "whatsapp"), b.bindings.filter((x) => x.match.channel === "whatsapp"));
  assert.deepEqual(a.plugins, b.plugins);
});

test("prospecting agent: OpenClaw entry has no tool, and owner ones are denied", () => {
  const c = montar({ agentes: { revy: REVY_DO_ARQUIVO, vendas: { nome: "Vendas", prospeccao: {} }, __donas: {}, __migrado: true } });
  const t = c.agents.entries["gustavo--vendas"].tools;
  assert.deepEqual(t.allow, []);
  // Empty allow in OpenClaw releases all: without the "*" in deny the entry would see these.
  for (const tool of ["message", "cron", "gateway", "nodes", "sessions_send", "sessions_history", "apply_patch", "read", "brain_gustavo__ler"]) assert.equal(veNoOpenclaw(t, tool), false, tool);
  assert.ok(t.deny.includes("brain_gustavo__*"));
  assert.ok(t.deny.includes("exec"));
});

test("agents: routine agent proposes runs on it only for owner; collaborator agent denies propor_cron", () => {
  const pessoas = { gustavo: { dono: true }, ana: { agentes: ["financas"] } };
  const agentes = { revy: REVY_DO_ARQUIVO, financas, __donas: donasAg, __migrado: true };
  const c = montar({ pessoas, integracoes: integracoesAgentes, modulos: { pessoas: true }, agentes });
  assert.ok(c.agents.entries["ana--financas"].tools.deny.includes("brain_ana__propor_cron"));
  assert.ok(!c.agents.entries["gustavo--financas"].tools.deny.includes("brain_gustavo__propor_cron"));
});

// ---- One number per agent (equal agents, decision 4): account agente-<id> in the mold of the agent's Telegram bot ----
// How OpenClaw 2026.9.6 resolves the account (read in the @openclaw/whatsapp plugin and channel-account-config, 20 Dec 2026):
// accounts listed = keys of accounts, or only "default" without accounts; account = root without accounts/defaultAccount, plus
// (outside default) what accounts.default has in common, plus the account itself, without merging lists.
const contasListadas = (wa) => (wa?.accounts ? Object.keys(wa.accounts).sort() : ["default"]);
function contaEfetiva(wa, conta) {
  const { accounts = {}, defaultAccount: _d, ...raiz } = wa;
  const { enabled: _e, name: _n, authDir: _a, selfChatMode: _s, ...comum } = accounts.default ?? {};
  return { ...raiz, ...(conta === "default" ? {} : comum), ...(accounts[conta] ?? {}) };
}
const AGENTE_ZAP = "zq-teste"; // invented id: nothing here depends on an agent's name
const fichaZap = (extra = {}) => ({ nome: "Zq Teste", personagem: "ideias", faz: "", instrucoes: "", modelo: "openclaw", contas: [], whatsapp: true, ...extra });
const comZapAg = (pessoas, registro, modulos = {}, bots = []) => montarConfig(pessoas, {}, undefined, {}, AGORA, false, {}, [], modulos, false, true, registro, [], bots);
const doZap = (c) => c.bindings.filter((b) => b.match.channel === "whatsapp");

// The production config, anonymized (read on the VPS 20 Dec 2026, only the WhatsApp and bindings part): owner with one number,
// Revy's channel on and the Developer with own Telegram bot.
const DONO_PROD = { dono: true, telegram: { id: 1000000009 }, numero: "+5551900000065" };
const REGISTRO_PROD = { revy: REVY_DO_ARQUIVO, desenvolvedor: { nome: "Desenvolvedor", personagem: "trabalho", faz: "", instrucoes: "", modelo: "claude-code", contas: [], esteira: {}, telegram: { usuario: "dev_k3f9_bot", id: 778 } }, __donas: {} };
const ZAP_PROD = { dmPolicy: "allowlist", allowFrom: ["+5551900000065", "+555100000065"], groupPolicy: "allowlist" };
const BINDINGS_ZAP_PROD = [
  { agentId: "dono", match: { channel: "whatsapp", peer: { kind: "direct", id: "+5551900000065" } } },
  { agentId: "dono", match: { channel: "whatsapp", peer: { kind: "direct", id: "+555100000065" } } },
  { agentId: "dono", match: { channel: "whatsapp", accountId: "default" } },
];

test("production Revy: without agent number, WhatsApp and bindings come out equal to VPS's", () => {
  const c = comZapAg({ dono: DONO_PROD }, REGISTRO_PROD, { whatsapp: true, telegramAgentes: true }, ["desenvolvedor"]);
  assert.deepEqual(c.channels.whatsapp, ZAP_PROD);
  assert.deepEqual(doZap(c), BINDINGS_ZAP_PROD);
  assert.deepEqual(Object.keys(c.channels.telegram.accounts), ["default", "agente-desenvolvedor"]);
  assert.deepEqual(c.plugins.entries.whatsapp, { enabled: true });
});

test("task chat: on (without the key too), only owner entry with that agent has the tools; off or without the module, config does not change", () => {
  const outro = { nome: "Outro", personagem: "trabalho", faz: "", instrucoes: "", modelo: "claude", contas: [] };
  const comChat = (chat, modulos = { desenvolvedor: true }) => comZapAg({ dono: DONO_PROD, bia: { ...bia, agentes: ["desenvolvedor"] } }, { ...REGISTRO_PROD, outro, desenvolvedor: { ...REGISTRO_PROD.desenvolvedor, esteira: chat === undefined ? {} : { chat } } }, modulos);
  assert.deepEqual(comChat(undefined), comChat(true), "a missing key is on");
  assert.equal(JSON.stringify(comChat(false)).includes("tarefa_"), false);
  // Without the module there is no chat anywhere: the entry keeps writing to its own folder.
  assert.deepEqual(comChat(true, {}), comChat(false, {}));
  const { entries } = comChat(true).agents, nega = (e, p) => entries[e].tools.deny.includes(`brain_${p}__tarefa_*`);
  assert.deepEqual(Object.keys(entries).filter((e) => /^(dono|bia)(--|$)/.test(e)).map((e) => [e, nega(e, e.split("--")[0])]).sort(),
    [["bia", true], ["bia--desenvolvedor", true], ["bia--revy", true], ["dono", true], ["dono--desenvolvedor", false], ["dono--outro", true], ["dono--revy", true]]);
  // The chat entry only reads; it proposes the routine, and the dashboard runs it, only reading.
  const tools = (c, e) => c.agents.entries[e].tools, dev = tools(comChat(true), "dono--desenvolvedor");
  for (const x of ["write", "edit", "apply_patch", "brain_dono__propor", "brain_dono__propor_edicao", "brain_dono__propor_skill", "brain_dono__propor_script", "brain_dono__propor_arquivo", "brain_dono__aprender"]) { assert.ok(dev.deny.includes(x), x); assert.ok(!dev.allow.includes(x), x); }
  assert.ok(!dev.deny.includes("brain_dono__propor_cron"));
  assert.ok(tools(comChat(true), "dono--outro").allow.includes("write"));
});

test("production Revy with a numbered agent: Revy account stays same, without new QR", () => {
  const registro = { ...REGISTRO_PROD, [AGENTE_ZAP]: fichaZap() };
  const antes = comZapAg({ dono: DONO_PROD }, REGISTRO_PROD, { whatsapp: true, telegramAgentes: true }, ["desenvolvedor"]);
  const depois = comZapAg({ dono: DONO_PROD }, registro, { whatsapp: true, telegramAgentes: true }, ["desenvolvedor"]);
  const wa = depois.channels.whatsapp;
  // the default account is "default" (today's session folder) and resolves to exactly the previous config
  assert.equal(wa.defaultAccount, "default");
  assert.deepEqual(wa.accounts.default, {});
  assert.deepEqual(contasListadas(wa), ["agente-zq-teste", "default"]);
  assert.deepEqual(contaEfetiva(wa, "default"), contaEfetiva(antes.channels.whatsapp, "default"));
  assert.deepEqual(contaEfetiva(wa, "default"), ZAP_PROD);
  // root is the previous; Revy's bindings do not change and stay without accountId in peer (only match the default account)
  const { accounts: _a, defaultAccount: _d, ...raiz } = wa;
  assert.deepEqual(raiz, ZAP_PROD);
  assert.deepEqual(doZap(depois).filter((b) => !b.match.accountId?.startsWith("agente-")), BINDINGS_ZAP_PROD);
  // Telegram, previous entries and rest do not change because of the agent's WhatsApp (the new entry is the agent's)
  const { [`dono--${AGENTE_ZAP}`]: nova, ...entradas } = depois.agents.entries;
  assert.ok(nova);
  assert.deepEqual(entradas, antes.agents.entries);
  for (const k of ["commands", "session", "plugins", "messages"]) assert.deepEqual(depois[k], antes[k], k);
  assert.deepEqual(depois.channels.telegram, antes.channels.telegram);
});

test("agent number: own account with owner and who uses agent; bindings by number and one of account for owner", () => {
  const pessoas = { dono: { dono: true, numero: "+5551900000001" }, ana: { numero: "+5511900000002", agentes: [AGENTE_ZAP] }, beto: { numero: "+5521900000003" } };
  const c = comZapAg(pessoas, { revy: REVY_DO_ARQUIVO, [AGENTE_ZAP]: fichaZap() }, { whatsapp: true });
  const conta = `agente-${AGENTE_ZAP}`;
  assert.deepEqual(c.channels.whatsapp.accounts[conta], { dmPolicy: "allowlist", allowFrom: ["+5551900000001", "+555100000001", "+5511900000002", "+551100000002"], groupPolicy: "allowlist", groups: {} });
  // the account does not inherit Revy's allowlist (beto talks to Revy, not the agent)
  assert.deepEqual(contaEfetiva(c.channels.whatsapp, conta).allowFrom, ["+5551900000001", "+555100000001", "+5511900000002", "+551100000002"]);
  assert.ok(contaEfetiva(c.channels.whatsapp, "default").allowFrom.includes("+5521900000003"));
  assert.deepEqual(c.bindings.filter((b) => b.match.accountId === conta), [
    { agentId: `dono--${AGENTE_ZAP}`, match: { channel: "whatsapp", accountId: conta, peer: { kind: "direct", id: "+5551900000001" } } },
    { agentId: `dono--${AGENTE_ZAP}`, match: { channel: "whatsapp", accountId: conta, peer: { kind: "direct", id: "+555100000001" } } },
    { agentId: `ana--${AGENTE_ZAP}`, match: { channel: "whatsapp", accountId: conta, peer: { kind: "direct", id: "+5511900000002" } } },
    { agentId: `ana--${AGENTE_ZAP}`, match: { channel: "whatsapp", accountId: conta, peer: { kind: "direct", id: "+551100000002" } } },
    { agentId: `dono--${AGENTE_ZAP}`, match: { channel: "whatsapp", accountId: conta } },
  ]);
  // every bindings entry exists in the gateway
  for (const b of doZap(c)) assert.ok(c.agents.entries[b.agentId], b.agentId);
  assert.ok(!doZap(c).some((b) => b.agentId === `beto--${AGENTE_ZAP}`));
});

test("agent number without Revy on WhatsApp: only agent account, no root dmPolicy and no default account", () => {
  const pessoas = { dono: { dono: true, numero: "+5551900000001" } };
  const c = comZapAg(pessoas, { revy: REVY_DO_ARQUIVO, [AGENTE_ZAP]: fichaZap() }, {});
  const wa = c.channels.whatsapp;
  assert.deepEqual(contasListadas(wa), [`agente-${AGENTE_ZAP}`]);
  assert.equal(wa.dmPolicy, undefined);
  assert.equal(wa.allowFrom, undefined);
  assert.equal(wa.defaultAccount, undefined);
  assert.equal(wa.groupPolicy, "allowlist");
  assert.deepEqual(contaEfetiva(wa, `agente-${AGENTE_ZAP}`).allowFrom, ["+5551900000001", "+555100000001"]);
  // no Revy binding on WhatsApp
  assert.ok(doZap(c).every((b) => b.match.accountId === `agente-${AGENTE_ZAP}`));
  assert.deepEqual(c.plugins.entries.whatsapp, { enabled: true });
  assert.deepEqual(c.session.resetByChannel.whatsapp, { mode: "daily", atHour: 4, idleMinutes: 120 });
});

test("agent number: off in record, nobody with number or no owner, config is byte for byte today's", () => {
  const pessoas = { dono: { dono: true, numero: "+5551900000001" } };
  const hoje = (p, m = { whatsapp: true }) => JSON.stringify(comZapAg(p, { revy: REVY_DO_ARQUIVO, [AGENTE_ZAP]: fichaZap({ whatsapp: undefined }) }, m));
  assert.equal(JSON.stringify(comZapAg(pessoas, { revy: REVY_DO_ARQUIVO, [AGENTE_ZAP]: fichaZap({ whatsapp: false }) }, { whatsapp: true })), hoje(pessoas));
  assert.equal(JSON.stringify(comZapAg(pessoas, { revy: REVY_DO_ARQUIVO, [AGENTE_ZAP]: fichaZap({ whatsapp: "sim" }) }, { whatsapp: true })), hoje(pessoas));
  const semNumero = { dono: { dono: true, telegram: { id: 1 } } };
  assert.equal(JSON.stringify(comZapAg(semNumero, { revy: REVY_DO_ARQUIVO, [AGENTE_ZAP]: fichaZap() }, {})), hoje(semNumero, {}));
  const semDono = { ana: { numero: "+5551900000001" } };
  assert.equal(JSON.stringify(comZapAg(semDono, { revy: REVY_DO_ARQUIVO, [AGENTE_ZAP]: fichaZap() }, {})), hoje(semDono, {}));
});

test("agent number: pipeline and prospecting get no account, even with hand-written whatsapp: true; Revy never becomes agente-revy", () => {
  const pessoas = { dono: { dono: true, numero: "+5551900000001" } };
  const base = JSON.stringify(comZapAg(pessoas, { revy: REVY_DO_ARQUIVO }, {}));
  assert.equal(JSON.stringify(comZapAg(pessoas, { revy: REVY_DO_ARQUIVO, [AGENTE_ZAP]: fichaZap({ esteira: {} }) }, {})).includes("whatsapp"), false);
  assert.equal(JSON.stringify(comZapAg(pessoas, { revy: REVY_DO_ARQUIVO, [AGENTE_ZAP]: fichaZap({ prospeccao: {} }) }, {})).includes("whatsapp"), false);
  assert.equal(JSON.stringify(comZapAg(pessoas, { revy: { ...REVY_DO_ARQUIVO, whatsapp: true } }, {})), base);
});

test("two numbered agents: one account each, each with own allowlist and bindings", () => {
  const pessoas = { dono: { dono: true, numero: "+5551900000001" }, ana: { numero: "+5511900000002", agentes: ["zq-outro"] } };
  const c = comZapAg(pessoas, { revy: REVY_DO_ARQUIVO, [AGENTE_ZAP]: fichaZap(), "zq-outro": fichaZap({ nome: "Zq Outro" }) }, { whatsapp: true });
  assert.deepEqual(contasListadas(c.channels.whatsapp), ["agente-zq-outro", `agente-${AGENTE_ZAP}`, "default"].sort());
  assert.deepEqual(c.channels.whatsapp.accounts[`agente-${AGENTE_ZAP}`].allowFrom, ["+5551900000001", "+555100000001"]);
  assert.deepEqual(c.channels.whatsapp.accounts["agente-zq-outro"].allowFrom, ["+5551900000001", "+555100000001", "+5511900000002", "+551100000002"]);
  assert.ok(!c.bindings.some((b) => b.agentId === `ana--${AGENTE_ZAP}`));
});

test("server name in OpenClaw: cuts at 30, swaps what cannot and breaks tie in order", () => {
  const n = nomesDeServidorNoOpenclaw(["composio_zqdono--zq-escriba-longo", "composio_zqdono--zq-escriba-longo-b", "9x", "a.b", "curto"]);
  assert.equal(n.get("composio_zqdono--zq-escriba-longo"), "composio_zqdono--zq-escriba-lo");
  assert.equal(n.get("composio_zqdono--zq-escriba-longo-b"), "composio_zqdono--zq-escriba--2");
  assert.equal(n.get("9x"), "mcp-9x");
  assert.equal(n.get("a.b"), "a-b");
  assert.equal(n.get("curto"), "curto");
});

test("server no allow item reaches becomes whole deny, by OpenClaw name; empty allow and reached ones stay", () => {
  const entries = {
    um: { tools: { allow: ["read", "brain_zq__*", "conta_zq__ler"], deny: ["exec"] } },
    longo: { tools: { allow: ["read", "composio_zqdono--zq-escriba-longo__*"], deny: [] } },
    vazio: { tools: { allow: [], deny: ["brain_zq__*"] } },
  };
  negarServidoresSemUso(entries, ["brain_zq", "conta_zq", "outro_zq", "composio_zqdono--zq-escriba-longo"]);
  assert.deepEqual(entries.um.tools.deny, ["exec", "outro_zq__*", "composio_zqdono--zq-escriba-lo__*"]);
  assert.deepEqual(entries.longo.tools.deny, ["brain_zq__*", "conta_zq__*", "outro_zq__*"]);
  assert.deepEqual(entries.vazio.tools.deny, ["brain_zq__*"]);
  negarServidoresSemUso(entries, ["brain_zq", "conta_zq", "outro_zq", "composio_zqdono--zq-escriba-longo"]);
  assert.deepEqual(entries.um.tools.deny, ["exec", "outro_zq__*", "composio_zqdono--zq-escriba-lo__*"], "rodar de novo não repete");
});

test("each entry only starts MCP servers its allow reaches, without changing what it sees", () => {
  const agentes = { revy: { contas: "todas" }, "zq-escriba-longo": { contas: ["gmail_a"] }, __donas: { gmail_a: { toolkit: "gmail", dona: "empresa" } }, __migrado: true };
  const c = montar({ pessoas: { zqdono: { dono: true } }, agentes });
  const servidores = Object.keys(c.mcp.servers), seguros = nomesDeServidorNoOpenclaw(servidores);
  assert.ok(servidores.includes("composio_zqdono--zq-escriba-longo") && servidores.includes("brain_reflexao"));
  // Same rule as OpenClaw (filterMcpServers): the server stays out when deny has "<safe name>__*".
  const sobe = (e) => servidores.filter((s) => !c.agents.entries[e].tools.deny.includes(`${seguros.get(s)}__*`));
  for (const [e, { tools }] of Object.entries(c.agents.entries)) {
    if (!tools.allow.length) continue;
    for (const s of sobe(e)) assert.ok(tools.allow.some((t) => t.startsWith(`${s}__`) || t.startsWith(`${seguros.get(s)}__`)), `${e} sobe ${s} sem poder usar`);
  }
  assert.ok(!sobe("zqdono").includes("brain_reflexao"));
  assert.ok(!sobe("zqdono").includes("composio_zqdono--zq-escriba-longo"));
  assert.ok(sobe("zqdono").includes("brain_zqdono") && sobe("zqdono").includes("composio_zqdono"));
  assert.ok(sobe("zqdono--zq-escriba-longo").includes("composio_zqdono--zq-escriba-longo"));
  assert.deepEqual(sobe("reflexao"), ["brain_reflexao"]);
});

// OpenClaw matching (tool-policy-match, 2026.9.6): name and patterns in lowercase, "*" matches anything, deny
// wins and empty allow releases all.
const casaNoOpenclaw = (padroes, nome) => padroes.some((p) => new RegExp(`^${String(p).toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replaceAll("\\*", ".*")}$`).test(nome.toLowerCase()));
const veNoOpenclaw = ({ allow, deny }, nome) => !casaNoOpenclaw(deny, nome) && (allow.length === 0 || casaNoOpenclaw(allow, nome));

test("allow/deny item passes to OpenClaw name: server cut at 30, tool cut to fit 64", () => {
  const seguros = nomesDeServidorNoOpenclaw(["brain_zq", "composio_zqpessoalonga", "composio_zqpessoalonga--zq-escriba-longo", "composio_zqpessoalonga--zq-escriba-longo-b"]);
  const longo = seguros.get("composio_zqpessoalonga--zq-escriba-longo"), outro = seguros.get("composio_zqpessoalonga--zq-escriba-longo-b");
  assert.equal(longo, "composio_zqpessoalonga--zq-esc");
  assert.equal(outro, "composio_zqpessoalonga--zq-e-2");
  assert.equal(itemNoOpenclaw("composio_zqpessoalonga--zq-escriba-longo__*", seguros), `${longo}__*`);
  assert.equal(itemNoOpenclaw("composio_zqpessoalonga--zq-escriba-longo-b__*", seguros), `${outro}__*`);
  assert.equal(itemNoOpenclaw("composio_zqpessoalonga--zq-escriba-longo__acao_*", seguros), `${longo}__acao_*`);
  // Explicit tool: the whole name fits in 64, as OpenClaw cuts (buildSafeToolName).
  assert.equal(itemNoOpenclaw("composio_zqpessoalonga--zq-escriba-longo__GOOGLECALENDAR_EVENTS_LIST_ALL_CALENDARS", seguros), `${longo}__GOOGLECALENDAR_EVENTS_LIST_ALL_C`);
  assert.equal(nomeDaToolNoOpenclaw(longo, "GOOGLECALENDAR_EVENTS_LIST_ALL_CALENDARS").length, 64);
  // Short name, server not in config and tool without server stay as they are.
  for (const t of ["composio_zqpessoalonga__*", "brain_zq__ler", "linear__*", "exec", "web_search"]) assert.equal(itemNoOpenclaw(t, seguros), t);
});

test("long-named agent sees its Composio in OpenClaw; no other entry sees it", () => {
  const AG = "zq-escriba-longo";
  const pessoas = { zqpessoalonga: { dono: true }, zqcolegacomprida: { agentes: [AG] } };
  const agentes = { revy: REVY_DO_ARQUIVO, [AG]: { ...financas, nome: "Escriba" }, __donas: donasAg, __migrado: true };
  const c = montar({ pessoas, integracoes: integracoesAgentes, modulos: { pessoas: true }, agentes });
  const servidores = Object.keys(c.mcp.servers), seguros = nomesDeServidorNoOpenclaw(servidores);
  const composio = servidores.filter((s) => s.startsWith("composio_"));
  assert.ok(composio.includes(`composio_zqpessoalonga--${AG}`) && composio.includes(`composio_zqcolegacomprida--${AG}`));
  for (const [entrada, { tools }] of Object.entries(c.agents.entries)) {
    // The allow never uses a declared server name OpenClaw cuts: that matches no tool.
    for (const s of servidores.filter((n) => seguros.get(n) !== n)) assert.ok(!tools.allow.some((t) => t.toLowerCase().startsWith(`${s.toLowerCase()}__`)), `${entrada} usa ${s}`);
    // The tool as OpenClaw names it: only the server's owning entry sees it.
    for (const s of composio) assert.equal(veNoOpenclaw(tools, nomeDaToolNoOpenclaw(seguros.get(s), "GMAIL_FETCH_EMAILS")), s === adaptadorDaEntrada(entrada), `${entrada} e ${s}`);
  }
  // And a server the entry does not use does not even start in its session (filterMcpServers: deny "<safe name>__*").
  const dev = c.agents.entries[`zqpessoalonga--${AG}`].tools;
  assert.ok(dev.deny.includes(`${seguros.get(`composio_zqcolegacomprida--${AG}`)}__*`));
  assert.ok(!dev.deny.includes(`${seguros.get(`composio_zqpessoalonga--${AG}`)}__*`));
});

// ---- Revy called by another agent (perguntar_ao_agente): entry pessoa--revy with agent profile ----

test("called revy: separate entry that only reads Revy folder, no write, no shell, Code Mode, browser or workspace MCP", () => {
  const c = montarConfig({ zqdona: { dono: true } }, integracoesAgentes, undefined, { zqdona: "env" }, 1, false, { crm: { arquivo: "mcps/crm.mjs", env: [], quem: "todos" } }, [], modulosPessoas, false, true, { revy: REVY_DO_ARQUIVO, financas, __donas: donasAg });
  const revy = c.agents.entries.zqdona, chamada = c.agents.entries["zqdona--revy"];
  // The dashboard Revy stays as it was: it is the one the person uses.
  assert.ok(revy.tools.allow.includes("exec") && revy.tools.fs.workspaceOnly === false && revy.tools.allow.includes("playwright__*") && revy.tools.allow.includes("crm__*"));
  assert.equal(chamada.workspace, "${BRAIN_WORKSPACE}/privado/zqdona");
  assert.deepEqual(chamada.tools.fs, { workspaceOnly: true });
  assert.equal(chamada.tools.codeMode, false);
  assert.equal(chamada.tools.exec, undefined);
  assert.equal(chamada.skills, undefined);
  for (const t of ["exec", "process", "code_execution", "browser", "playwright__*", "crm__*", "brain_zqdona__rodar", "brain_zqdona__prospeccao_*", "brain_zqdona__propor_cron"]) assert.ok(chamada.tools.deny.includes(t), `nega ${t}`);
  // The folder is the owner's Revy's (her git and command run there): reads, but writes nothing.
  for (const t of ["write", "edit", "apply_patch"]) assert.ok(chamada.tools.deny.includes(t) && !chamada.tools.allow.includes(t), `nega ${t}`);
  // Only what is left to an agent: read, web, brain (gerar_arquivo writes via engine) and Revy's Composio (write with "yes").
  for (const t of chamada.tools.allow) assert.match(t, /^(read|web_search|web_fetch|brain_zqdona__\*|composio_zqdona__\*)$/, t);
  assert.ok(["read", "web_search", "web_fetch", "brain_zqdona__*"].every((t) => chamada.tools.allow.includes(t)));
  // The other agents keep writing in their folder.
  assert.ok(c.agents.entries["zqdona--financas"].tools.allow.includes("write") && !c.agents.entries["zqdona--financas"].tools.deny.includes("write"));
  // Nobody talks to her by channel: there is no binding to the entry.
  assert.ok(!c.bindings.some((b) => b.agentId === "zqdona--revy"));
});

test("called revy: no personal reading (timesheet) even when Revy has it; only exists for who has agent", () => {
  const c = comTs({ zqdona: { dono: true, timesheet: { ...TS, usuario: "z@x.com" }, agentes: "todos" }, zqsem: {} });
  assert.ok(c.agents.entries.zqdona.tools.allow.includes("timesheet_zqdona__*"), "a Revy do painel tem");
  const t = c.agents.entries["zqdona--revy"].tools;
  assert.ok(!t.allow.some((x) => x.startsWith("timesheet_") || x.startsWith("whatsapp_")));
  assert.ok(t.deny.includes("timesheet_zqdona__*"));
  assert.equal(c.agents.entries["zqsem--revy"], undefined, "sem agente ninguém a chama");
});
