#!/usr/bin/env node
// Local preconditions. Does not connect services, call a model or print values.
// --mcp only exercises the brain's initialize/tools/list over stdio. The command line also
// asks the database whether it answers (select 1), without reading any data.
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { canalDoAlerta } from "./alert.mjs";
import { configDaNuvem } from "./cloud.mjs";
import { abrir, saude, urlDoBanco } from "../common/database.mjs";
import { montarConfig } from "../agent/config.mjs";
import { lerCliente } from "../common/client.mjs";
import { lerVariaveis } from "../common/env-file.mjs";
import { lerMcpsDoWorkspace } from "../agent/mcps-workspace.mjs";
import { lerIntegracoesComCatalogo } from "../connections/integrations.mjs";
import { lerPessoas } from "../people/person.mjs";
import { lerModelo, CHAVES_MODELO, CONECTE_UM_MODELO, credencialDoPrimario } from "../agent/model.mjs";
import { raizDoMotor, raizDoWorkspace } from "../common/roots.mjs";
import { integracoesFora } from "../connections/outages.mjs";
import { descreverRuntime, runtimeEmDia, versaoFixa } from "./install-runtime.mjs";

export function verificarMcp(raiz, pessoa) {
  if (typeof pessoa !== "string" || !/^[a-z][a-z0-9-]*$/.test(pessoa)) return { estado: "erro", tools: [] };
  const input = [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } },
    { jsonrpc: "2.0", method: "notifications/initialized" },
    { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
  ].map((m) => JSON.stringify(m)).join("\n") + "\n";
  const res = spawnSync(process.execPath, [resolve(import.meta.dirname, "..", "company", "brain-mcp.mjs")], { input, encoding: "utf8", timeout: 5000, maxBuffer: 1024 * 1024, env: { ...process.env, BRAIN_RAIZ: raiz, BRAIN_PESSOA: pessoa } });
  try {
    const mensagens = res.stdout.split("\n").filter(Boolean).map((l) => JSON.parse(l));
    const tools = mensagens.find((m) => m.id === 2)?.result?.tools;
    if (res.status !== 0 || !Array.isArray(tools)) throw new Error("MCP sem resposta");
    return { estado: "ok", tools: tools.map((t) => t.name) };
  } catch {
    return { estado: "erro", tools: [] };
  }
}

export function diagnosticar(raiz, { ambiente = process.env, mcp = false, motor = raizDoMotor() } = {}) {
  // Local installation: the only source is the workspace .env, and only the names matter. The rest of the environment does not count.
  const local = lerCliente(raiz).local === true;
  if (local) ambiente = lerVariaveis(raiz);
  const verificacoes = [];
  const anotar = (id, estado, detalhe) => verificacoes.push({ id, estado, detalhe });
  const exigir = (nome) => anotar(nome, ambiente[nome]?.trim() ? "ok" : "pendente", "variável do ambiente; valor não exibido");
  let pessoas;
  let config;
  try {
    pessoas = lerPessoas(raiz);
    config = montarConfig(pessoas, lerIntegracoesComCatalogo(raiz), lerModelo(raiz), {}, Date.now(), false, lerMcpsDoWorkspace(raiz), [], lerCliente(raiz).modulos, undefined, lerCliente(raiz).terminal);
    anotar("config", "ok", "registro e permissões válidos");
  } catch {
    anotar("config", "erro", "corrija o registro de pessoas ou integrações");
  }
  const chave = config ? CHAVES_MODELO[config.agents.defaults.model.primary.split('/')[0]] : 'OPENCODE_API_KEY';
  const credencial = local ? credencialDoPrimario(raiz, ambiente) : null;
  if (credencial?.estado === 'nenhuma') anotar('modelo', 'aviso', CONECTE_UM_MODELO);
  else if (credencial?.estado === 'ok') anotar(chave, 'ok', 'credencial do modelo escolhido; valor não exibido');
  else if (chave === 'ANTHROPIC_API_KEY' && ambiente.CLAUDE_API_KEY?.trim()) anotar(chave, 'ok', 'CLAUDE_API_KEY no ambiente; valor não exibido');
  else exigir(chave);
  exigir("OPENCLAW_GATEWAY_TOKEN");
  // Only on the installation on the client's PC: on the VPS OpenClaw comes from outside the engine and the Node version is not enforced.
  if (local) {
    const fixa = versaoFixa(motor);
    const emDia = runtimeEmDia(motor);
    anotar("openclaw-runtime", emDia ? "ok" : "pendente", emDia ? `runtime ${fixa}` : `runtime ${descreverRuntime(motor)}, fixo ${fixa}: rode node ops/operations/install.mjs --atualizar`);
  }
  // Model fallback, audio, alert, backup and Telegram belong to the VPS only: they do not apply to a local installation.
  // They do not stop the gateway from starting, but without them the agent goes mute if the provider goes down and nobody is told.
  if (!local) anotar("DEEPSEEK_API_KEY", ambiente.DEEPSEEK_API_KEY?.trim() ? "ok" : "pendente", "reserva de modelo; sem ela não há fallback");
  if (!local) anotar("GROQ_API_KEY", ambiente.GROQ_API_KEY?.trim() ? "ok" : "pendente", "transcrição de áudio; sem ela o agente não entende áudio");
  if (!local) anotar("alerta", canalDoAlerta(raiz, ambiente) ? "ok" : "pendente", "canal de alerta: grupo Brain do Telegram com tópico alertas (config/pessoas.json) ou email (ALERTA_* no ambiente); sem canal o alerta fica só no stderr");
  // Without database there is no history, queue or approval: the dashboard and tools answer "database down".
  anotar("BRAIN_DB_URL", urlDoBanco({ raiz, env: ambiente }) ? "ok" : "pendente", "endereço do banco do brain (ambiente ou .env); valor não exibido");
  if (!local) anotar("BACKUP_DESTINO", ambiente.BACKUP_DESTINO?.trim() ? "ok" : "pendente", "pasta do backup noturno; sem ela as sessões e credenciais não têm cópia");
  if (!local) anotar("backup-nuvem", configDaNuvem(ambiente) ? "ok" : "pendente", "cópia do backup num bucket (BACKUP_S3_*); sem ela, só se BACKUP_DESTINO for nuvem ou disco externo há cópia fora da máquina");
  if (!local) anotar("TELEGRAM_BOT_TOKEN", ambiente.TELEGRAM_BOT_TOKEN?.trim() ? "ok" : "pendente", "token do bot do Telegram (canal do dono); valor não exibido");
  if (config) {
    const nomes = Object.keys(pessoas);
    anotar("pessoas", nomes.length ? "ok" : "pendente", `${nomes.length} perfil(is) cadastrado(s)`);
    anotar("dono", nomes.some((p) => pessoas[p].dono === true) ? "ok" : "pendente", "necessário para integrações externas; escolha pelo comando person.mjs papel");
    if (!local) anotar("telegram-dono", Object.values(pessoas).some((p) => p?.dono === true && Number.isSafeInteger(p.telegram?.id) && p.telegram.id > 0) ? "ok" : "pendente", "id do Telegram do dono em config/pessoas.json; sem ele não há entrega nem resposta no Telegram");
    for (const p of nomes) {
      if (mcp) {
        const res = verificarMcp(raiz, p);
        anotar(`mcp:${p}`, res.estado, res.estado === "ok" ? `${res.tools.length} tools; stdio sem modelo` : "brain não respondeu a initialize/tools/list");
      }
    }
    const necessarias = new Set();
    for (const i of Object.values(lerIntegracoesComCatalogo(raiz))) {
      if (i.ativa === false || i.modo !== 'leitura') continue;
      for (const texto of [i.url, ...Object.values(i.headers ?? {})]) for (const [, nome] of String(texto ?? '').matchAll(/\$\{([A-Z][A-Z0-9_]*)\}/g)) necessarias.add(nome);
    }
    for (const servidor of Object.values(config.mcp.servers)) {
      for (const texto of [servidor.url, ...Object.values(servidor.headers ?? {})]) {
        for (const [, nome] of String(texto ?? "").matchAll(/\$\{([A-Z][A-Z0-9_]*)\}/g)) necessarias.add(nome);
      }
    }
    for (const nome of necessarias) if (!verificacoes.some((v) => v.id === nome)) exigir(nome);
  }
  for (const q of integracoesFora(raiz)) anotar(`integracao:${q.nome}`, "pendente", `não respondeu desde ${new Date(q.desde).toISOString()}; confira a conexão (${q.apps.join(", ")})`);
  return {
    pronto: verificacoes.every((v) => v.estado === "ok" || v.estado === "aviso" || [...verificacoes.filter((v) => v.id.startsWith("integracao:")).map((v) => v.id), "dono", "DEEPSEEK_API_KEY", "GROQ_API_KEY", "TELEGRAM_BOT_TOKEN", "telegram-dono", "alerta", "BACKUP_DESTINO", "backup-nuvem"].includes(v.id)),
    verificacoes,
    limites: ["não mede conexão externa", "não valida credenciais", "Telegram, modelo e contas exigem teste real"],
  };
}

// Database health, apart because it needs to wait for the answer. Without an address, nothing to check.
export async function conferirBanco(raiz, ambiente = process.env) {
  const url = urlDoBanco({ raiz, env: ambiente });
  if (!url) return null;
  const banco = abrir(url);
  try {
    return { id: "banco", estado: (await saude(banco)) ? "ok" : "erro", detalhe: "o banco do brain responde; suba com node ops/common/database.mjs subir" };
  } finally {
    await banco.fechar().catch(() => {});
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const i = args.indexOf("--raiz");
  const raiz = resolve(i >= 0 && args[i + 1] ? args[i + 1] : raizDoWorkspace());
  const resultado = diagnosticar(raiz, { mcp: args.includes("--mcp") });
  const banco = await conferirBanco(raiz);
  if (banco) { resultado.verificacoes.push(banco); resultado.pronto &&= banco.estado === "ok"; }
  if (args.includes("--json")) console.log(JSON.stringify(resultado, null, 2));
  else {
    for (const v of resultado.verificacoes) console.log(`${v.estado}: ${v.id}: ${v.detalhe}`);
    console.log("Medição local. Não comprova conexão externa, credencial nem Telegram.");
  }
  process.exitCode = resultado.pronto ? 0 : 2;
}
