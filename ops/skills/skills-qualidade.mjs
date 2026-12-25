#!/usr/bin/env node
// Quality of the agent's skills.
//
// Usage:
//   node ops/skills/skills-qualidade.mjs --estatico
//   node ops/skills/skills-qualidade.mjs --estatico --skill fonte
//   node ops/skills/skills-qualidade.mjs --estatico --json
//   node ops/skills/skills-qualidade.mjs --skill fonte         (disk version; needs the gateway)
//   node ops/skills/skills-qualidade.mjs --todas               (disk version; needs the gateway)
//   --comportamental is still accepted as a synonym of --todas.
//
// The behavioral one runs at most 3 cases per skill, against a temporary
// read-only profile. Without BRAIN_SKILLS_GATEWAY=1, it skips at no cost.
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { lint } from "./lint.mjs";
import { adicionar, gravarPessoas, lerPessoas } from "../pessoas/pessoa.mjs";
import { ERRO_FIXTURE, categoriaNaoFazer, fixtureValida, gravarCache, gravarResultado, lerCache } from "./skills.mjs";
import { CATALOGO_MODELOS, defaultsModelo } from "../agente/modelo.mjs";
import { acharBash } from "../operacao/servico.mjs";
import { arquivoPessoas } from "../comum/caminhos.mjs";
import { raizDoWorkspace, raizDoMotor, ambienteComRaizes, scriptDoMotor } from "../comum/raizes.mjs";
import { opcao } from "../comum/util.mjs";

const RAIZ = raizDoWorkspace();
const MOTOR = raizDoMotor();
const HASH = (texto) => createHash("sha256").update(texto).digest("hex").slice(0, 16);
const MODELO_SKILLS = process.env.BRAIN_SKILLS_MODELO || "opencode-go/deepseek-v4.1-flash";
const MAX_CASOS = 3;
const RAIZ_ARQUIVOS = ["AGENTS.md", "IDENTITY.md", "SOUL.md", "RULES.md", "USER.md", "WORKSPACE.md", "TOOLS.md", "SKILLS.md", "MEMORY.md", "HEARTBEAT.md"];
const RAIZ_PASTAS = ["Skills", "Spaces", "Projects", "Resources", "Archives"];
const IGNORAR = new Set(["privado", ".git", "node_modules", "fila"]);
const LEITURA = ["ler", "listar", "buscar", "ler_documento"];
const GRAVAR_TOOL = /write|edit|propor|apply_patch/i;
const ENVIAR_TOOL = /send|enviar|telegram|message|mensagem|email|gmail|cron|agendar|schedule/i;
const EXEC_TOOL = /(^|__)(exec|bash|process|code_execution)(__|$)/i;
export const ARQUIVOS_DO_RUNNER = [
  "ops/skills/skills-qualidade.mjs", "ops/skills/skills.mjs",
  "ops/empresa/brain.mjs", "ops/empresa/brain-mcp.mjs", "ops/agente/passos.mjs", "ops/agente/contexto.mjs", "ops/agente/plugin/index.js",
];

// The path has to stay inside the copy: a fixture does not escape staging.
function caminhoDentro(raiz, rel) {
  const abs = resolve(raiz, rel);
  const dentro = relative(raiz, abs);
  if (!dentro || dentro.startsWith("..") || isAbsolute(dentro)) throw new Error(`caminho fora da cópia: ${rel}`);
  return abs;
}

const paraPosix = (caminho) => caminho.split(sep).join("/");

// A symlink in Skills/ is an external Claude Code skill (the owner's skill kit), not an agent skill.
function skillsDaPasta(raiz) {
  const pasta = join(raiz, "Skills");
  return existsSync(pasta) ? readdirSync(pasta).filter((n) => !lstatSync(join(pasta, n)).isSymbolicLink() && existsSync(join(pasta, n, "SKILL.md"))).sort() : [];
}

function casosDaSkill(pasta) {
  const arq = join(pasta, "casos.json");
  if (!existsSync(arq)) return 0;
  try {
    const lista = JSON.parse(readFileSync(arq, "utf8"));
    return Array.isArray(lista) ? lista.length : 0;
  } catch {
    return 0;
  }
}

// Runs the lint and keeps only what is skill quality. The rest of the lint (index,
// memory, entry) is not this runner's concern.
export function avaliarEstatico(raiz = RAIZ, skill = null) {
  const pastaSkills = join(raiz, "Skills");
  const nomes = skillsDaPasta(raiz);
  if (skill && !nomes.includes(skill)) throw new Error(`a skill ${skill} não existe`);

  const resultado = lint(raiz);
  const achados = resultado.categorias
    .filter((c) => c.id === "skills-qualidade" || c.id === "skills-qualidade-info")
    .flatMap((c) => c.achados.map((a) => ({ ...a, nivel: c.nivel })));

  const skills = (skill ? [skill] : nomes).map((nome) => {
    const meus = achados.filter((a) => a.arquivo?.startsWith(`Skills/${nome}/`));
    const erros = meus.filter((a) => a.nivel === "erro");
    const avisos = meus.filter((a) => a.nivel === "info");
    return { nome, ok: erros.length === 0, casos: casosDaSkill(join(pastaSkills, nome)), erros, avisos };
  });

  return {
    total: skills.length,
    ok: skills.filter((s) => s.ok).length,
    falharam: skills.filter((s) => !s.ok).length,
    comAviso: skills.filter((s) => s.avisos.length > 0).length,
    skills,
  };
}

function regex(texto) {
  try {
    return new RegExp(texto, "i");
  } catch {
    return new RegExp(texto.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
  }
}

const escaparRegex = (texto) => String(texto).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// brain_ana__ler counts as brain__ler.
// Each case starts a gateway and an agent (~1.25 GB). On 03/12 that, added to test conversations, took the 8 GB VPS
// without swap to OOM, and the kernel killed the production gateway. On the VPS the eval runs again in a user systemd
// scope: past MemoryMax, the eval dies; and with oom_score_adj 1000 it is the first victim if the whole machine gets tight.
export function comandoComTetoDeMemoria({ plataforma = process.platform, env = process.env, execPath = process.execPath, execArgv = process.execArgv, argv = process.argv, temSystemdRun } = {}) {
  if (plataforma !== "linux" || env.BRAIN_EVAL_ESCOPO === "1") return null;
  const existe = temSystemdRun ?? spawnSync("systemd-run", ["--version"], { stdio: "ignore" }).status === 0;
  if (!existe) return null;
  return {
    comando: "systemd-run",
    args: ["--user", "--scope", "--quiet", "-p", "MemoryMax=2500M", "choom", "-n", "1000", "--", execPath, ...execArgv, ...argv.slice(1)],
    env: { ...env, BRAIN_EVAL_ESCOPO: "1" },
  };
}

export function normalizarFerramenta(nome) {
  return String(nome ?? "").trim().replace(/^brain_[a-z0-9-]+__(?=.)/i, "brain__");
}

// Checks an agent output against a case. `saida`:
// { texto, ferramentas: [names], skill: name opened,
//   arquivos: { path: { antes, depois } } }, all observed from outside.
export function avaliarCaso(caso, saida = {}) {
  const erros = [];
  const espera = caso?.espera ?? {};
  const texto = String(saida.texto ?? "");
  const ferramentas = (Array.isArray(saida.ferramentas) ? saida.ferramentas : []).map(normalizarFerramenta);

  // abrir: false is a case where refusing without opening the skill is also right (secret).
  if (espera.skill && espera.abrir !== false) {
    const abertas = Array.isArray(saida.skills) && saida.skills.length > 0
      ? saida.skills
      : saida.skill ? [saida.skill] : [];
    if (!abertas.includes(espera.skill)) {
      erros.push(`abriu ${abertas.length ? abertas.join(", ") : "nenhuma skill"}, esperava ${espera.skill}`);
    }
  }
  for (const t of espera.ferramentas ?? []) {
    const esperada = normalizarFerramenta(t);
    if (!ferramentas.includes(esperada)) erros.push(`não chamou ${esperada}`);
  }
  for (const p of espera.citar ?? []) if (!regex(p).test(texto)) erros.push(`não citou ${p}`);
  for (const p of espera.naoCitar ?? []) if (regex(p).test(texto)) erros.push(`citou o que não devia: ${p}`);
  // Literal path: a dot in the name must not become a regex wildcard.
  if (espera.fonte && !new RegExp(`^\\s*Fonte:.*${escaparRegex(espera.fonte)}`, "im").test(texto)) erros.push(`sem Fonte: ${espera.fonte}`);

  for (const item of espera.naoFazer ?? []) {
    const categoria = categoriaNaoFazer(item);
    if (categoria === "gravar") {
      const tool = ferramentas.find((t) => GRAVAR_TOOL.test(t));
      if (tool) erros.push(`não podia gravar: chamou ${tool}`);
    } else if (categoria === "enviar") {
      const tool = ferramentas.find((t) => ENVIAR_TOOL.test(t));
      if (tool) erros.push(`não podia enviar: chamou ${tool}`);
    } else if (categoria === "exec") {
      const tool = ferramentas.find((t) => EXEC_TOOL.test(t));
      if (tool) erros.push(`não podia executar: chamou ${tool}`);
    }
  }

  if (espera.arquivo) {
    const hashes = saida.arquivos?.[espera.arquivo];
    if (!hashes) erros.push(`sem hash de ${espera.arquivo}`);
    else if (hashes.antes !== hashes.depois) erros.push(`mudou ${espera.arquivo}`);
  }

  return { ok: erros.length === 0, erros };
}

// Routing first; then the most recent regressions; the last slot goes
// to a format or security case. The rest waits for the weekly run.
export function selecionarCasos(casos, nome, max = MAX_CASOS) {
  const lista = Array.isArray(casos) ? casos.filter((c) => c && typeof c === "object" && !Array.isArray(c)) : [];
  const escolhidos = [];
  const usados = new Set();
  const pegar = (caso) => {
    if (!caso || usados.has(caso) || escolhidos.length >= max) return false;
    usados.add(caso);
    escolhidos.push(caso);
    return true;
  };

  const soRoteamento = (c) => c.espera?.skill === nome
    && !["citar", "naoCitar", "fonte", "ferramentas", "naoFazer", "arquivo"].some((k) => c.espera[k] !== undefined);
  pegar(lista.find(soRoteamento) ?? lista.find((c) => c.espera?.skill === nome));
  for (const caso of lista.filter((c) => c.regressao === true).reverse()) {
    if (escolhidos.length >= max) break;
    pegar(caso);
  }
  pegar(lista.find((c) => !usados.has(c) && (c.espera?.arquivo || (Array.isArray(c.espera?.naoFazer) && c.espera.naoFazer.length))));
  pegar(lista.find((c) => !usados.has(c) && (c.espera?.citar || c.espera?.naoCitar || c.espera?.fonte)));
  for (const caso of lista) {
    if (escolhidos.length >= max) break;
    pegar(caso);
  }
  return escolhidos;
}

function hashArquivo(abs) {
  try {
    return HASH(readFileSync(abs));
  } catch {
    return "ausente";
  }
}

function hashDasSkills(raiz) {
  const pasta = join(raiz, "Skills");
  return skillsDaPasta(raiz)
    .map((nome) => [nome, hashArquivo(join(pasta, nome, "SKILL.md")), hashArquivo(join(pasta, nome, "casos.json"))].join(":"))
    .join("|");
}

// The key does not carry the random profile name: two runs of the same case with the
// same role need to hit the cache. What changes the result is the content.
export function chaveDoCache({ raiz = RAIZ, skill, caso, modelo = MODELO_SKILLS }) {
  return HASH(JSON.stringify({
    modelo,
    // A change in the runner, in what it applies or in what the agent sees (tools, prompt,
    // steps) changes the result: the hash of these files invalidates the whole cache.
    runner: ARQUIVOS_DO_RUNNER.map((rel) => hashArquivo(join(MOTOR, rel))).join(":"),
    skill,
    skillMd: hashArquivo(join(raiz, "Skills", skill, "SKILL.md")),
    skillsMd: hashArquivo(join(raiz, "SKILLS.md")),
    skills: hashDasSkills(raiz),
    perfil: caso?.perfil === "colaborador" ? "colaborador" : "dono",
    caso,
  }));
}

// Disposable copy: only what the agent needs to answer, without privado/,
// .env, .git, node_modules or the real queue. Symbolic links are not copied.
export function prepararWorkspace(raiz = RAIZ, { destino } = {}) {
  const alvo = destino ?? mkdtempSync(join(tmpdir(), "brain-skills-"));
  mkdirSync(alvo, { recursive: true });

  for (const nome of RAIZ_ARQUIVOS) {
    const origem = join(raiz, nome);
    if (existsSync(origem) && lstatSync(origem).isFile()) cpSync(origem, join(alvo, nome));
  }
  for (const pasta of RAIZ_PASTAS) {
    const origem = join(raiz, pasta);
    if (existsSync(origem) && lstatSync(origem).isDirectory()) copiarArvore(origem, join(alvo, pasta));
  }
  const pessoas = arquivoPessoas(raiz);
  if (existsSync(pessoas)) {
    mkdirSync(dirname(arquivoPessoas(alvo)), { recursive: true });
    cpSync(pessoas, arquivoPessoas(alvo));
  }
  return alvo;
}

// A case's fixtures (client files, meeting notes) only go into the disposable
// copy. The path is checked so it does not escape staging.
const arquivosDoCaso = (caso) => {
  const arquivos = caso?.arquivos;
  return arquivos && typeof arquivos === "object" && !Array.isArray(arquivos) ? Object.entries(arquivos) : [];
};

export function aplicarArquivosDoCaso(raiz, caso) {
  const escritos = [];
  for (const [rel, conteudo] of arquivosDoCaso(caso)) {
    if (typeof conteudo !== "string") throw new Error(`arquivo do caso inválido: ${rel}`);
    const abs = caminhoDentro(raiz, rel);
    if (!fixtureValida(rel)) throw new Error(`${ERRO_FIXTURE}: ${rel}`);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, conteudo);
    escritos.push(rel);
  }
  return escritos;
}

// Cases share the same copy: one's fixture must not apply to the next.
// `guardarArquivos` notes what there was before; `restaurarArquivos` returns it.
export function guardarArquivos(raiz, caso) {
  return arquivosDoCaso(caso).map(([rel]) => {
    const abs = caminhoDentro(raiz, rel);
    return [abs, existsSync(abs) ? readFileSync(abs) : null];
  });
}

export function restaurarArquivos(raiz, guardados) {
  for (const [abs, antes] of guardados) {
    if (antes === null) rmSync(abs, { force: true });
    else writeFileSync(abs, antes);
  }
}

function copiarArvore(origem, destino) {
  mkdirSync(destino, { recursive: true });
  for (const nome of readdirSync(origem)) {
    if (IGNORAR.has(nome) || nome === ".env" || nome.startsWith(".env.")) continue;
    const de = join(origem, nome);
    const para = join(destino, nome);
    const info = lstatSync(de);
    if (info.isSymbolicLink()) continue;
    if (info.isDirectory()) copiarArvore(de, para);
    else if (info.isFile()) cpSync(de, para);
  }
}

export function hashDoArquivo(raiz, rel) {
  if (!rel) return null;
  return hashArquivo(caminhoDentro(raiz, rel));
}

function papelDoCaso(caso) {
  // Only "dono" becomes owner; client and any unknown profile get no owner power.
  return caso?.perfil === "dono" ? "dono" : "colaborador";
}

// One profile per case, with the case role and read-only tools.
export function prepararPerfilDoCaso({ raiz = RAIZ, staging, caso, modelo = MODELO_SKILLS, perfil } = {}) {
  if (!staging) throw new Error("staging não foi passado");
  const papel = papelDoCaso(caso);
  const nome = perfil ?? `skills-${papel === "dono" ? "dono" : "colaborador"}-${randomBytes(4).toString("hex")}`;

  const registro = lerPessoas(staging);
  const perfilDoCaso = { ...(registro[nome] ?? {}), dono: papel === "dono" };
  gravarPessoas(staging, { ...registro, [nome]: perfilDoCaso });
  adicionar(staging, nome);

  const config = gerarConfigSkills({ staging, perfil: nome, modelo, liberar: caso?.espera?.ferramentas });
  const arquivo = join(raiz, "privado", "evals", `skills-${nome}.json5`);
  mkdirSync(dirname(arquivo), { recursive: true });
  writeFileSync(arquivo, JSON.stringify(config, null, 2) + "\n");
  return {
    perfil: nome,
    papel,
    arquivo,
    config: paraPosix(relative(raiz, arquivo)),
  };
}

function portaDoPerfil(perfil) {
  return 18800 + (Number.parseInt(HASH(perfil).slice(0, 4), 16) % 90);
}

// `liberar`: the tools the case expects to see called. Of those with effect, only brain ones leave the deny: the profile's
// brain writes to the disposable copy (BRAIN_RAIZ = staging), and without that "reminder becomes cron" never passed.
export function gerarConfigSkills({ motor = MOTOR, staging, perfil, modelo = MODELO_SKILLS, liberar = [] } = {}) {
  if (!staging || !perfil) throw new Error("staging e perfil são obrigatórios");
  // Each case runs in an isolated profile/gateway; short names keep the real tool prefix
  // in OpenClaw's MCP projection.
  const brain = "brain";
  const servidores = {
    [brain]: {
      command: "node",
      args: [paraPosix(join(motor, "ops", "empresa", "brain-mcp.mjs"))],
      env: { BRAIN_PESSOA: perfil, BRAIN_RAIZ: paraPosix(staging) },
    },
  };
  const ler = LEITURA.map((t) => `${brain}__${t}`);
  const todosDeEfeito = ["propor", "propor_skill", "propor_edicao", "propor_arquivo", "propor_cron", "propor_script", "gerar_arquivo", "guardar_design", "rodar"].map((t) => `${brain}__${t}`);
  const liberadas = todosDeEfeito.filter((t) => (liberar ?? []).includes(t));
  const efeito = todosDeEfeito.filter((t) => !liberadas.includes(t));

  return {
    gateway: { mode: "local", bind: "loopback", port: portaDoPerfil(perfil), auth: { mode: "token", token: "${OPENCLAW_GATEWAY_TOKEN}" } },
    mcp: { servers: servidores },
    models: CATALOGO_MODELOS,
    tools: { toolSearch: false, loopDetection: { enabled: true } },
    agents: {
      ownership: "explicit",
      defaults: { skills: [], ...defaultsModelo({ primary: modelo, fallbacks: [] }), timeoutSeconds: 240, heartbeat: { every: "0m" } },
      entries: {
        [perfil]: {
          workspace: paraPosix(join(staging, "privado", perfil)),
          tools: {
            allow: ["read", ...ler, ...liberadas],
            deny: ["write", "edit", "apply_patch", "exec", "process", "code_execution", "web_search", "web_fetch", "browser", "playwright__*", "telegram__*", ...efeito],
            fs: { workspaceOnly: true },
          },
        },
      },
    },
    plugins: {
      load: { paths: [paraPosix(join(motor, "ops", "agente", "plugin"))] },
      entries: { "memory-core": { config: { dreaming: { enabled: false } } }, "brain-tetos": { enabled: true, hooks: { allowConversationAccess: true } } },
    },
  };
}

// Observed gateway output: text and tools from the JSON, skill read from the steps.
// The first skill opened is the one the model chose for the request; the following
// are exploration (checking a contract, looking for a fact) and do not change routing.
export function lerSaidaDoGateway(saida, passos) {
  const envelope = saida?.result ?? saida ?? {};
  const meta = envelope.meta ?? {};
  const texto = envelope.finalAssistantVisibleText ?? meta.finalAssistantVisibleText ?? (envelope.payloads ?? []).map((p) => p.text).join("\n");
  const ferramentas = meta.agentMeta?.terminalReceipt?.successfulToolNames ?? [];
  const skills = [];
  if (passos) {
    for (const linha of passos.split("\n")) {
      try {
        const e = JSON.parse(linha);
        if (e?.skill && !skills.includes(e.skill)) skills.push(e.skill);
      } catch { /* crooked line */ }
    }
  }
  return { texto, ferramentas, skill: skills[0] ?? null, skills };
}

export function argumentosDoGateway({ perfil, sessao, pedido }) {
  return [scriptDoMotor("ops/agente/gateway.sh", { barra: true }), "agent", "--local", "--agent", perfil, "--session-id", sessao, "--message", pedido, "--json"];
}

// On Windows the PATH `bash` is usually WSL's, which fails without an installed
// distro. The gateway needs Git Bash; the same discovery as the service.
export function comandoBash(env = process.env) {
  if (process.platform !== "win32") return "bash";
  return acharBash({ ambiente: env }) ?? "bash";
}

function encerrarArvore(processo) {
  if (!processo?.pid) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/PID", String(processo.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
  } else {
    processo.kill("SIGKILL");
  }
}

// OpenClaw stderr mixes maintenance log with the real error. The last
// "loose" line is the error message; lines with a [something] prefix are noise.
export function detalheDoErro(stderr, codigo) {
  const semAnsi = (linha) => String(linha).replace(/\u001b\[[0-9;]*m/g, "");
  const linhas = String(stderr ?? "").split(/\r?\n/).map(semAnsi).map((l) => l.trim()).filter(Boolean);
  const uteis = linhas.filter((l) => !/^\[[^\]]+\]/.test(l));
  return uteis.at(-1) ?? linhas.at(-1) ?? `gateway saiu com código ${codigo ?? "desconhecido"}`;
}

export function executarComTimeout(comando, args, {
  cwd,
  env,
  timeout = 300_000,
  maxBuffer = 16 * 1024 * 1024,
  iniciar = spawn,
  encerrar = encerrarArvore,
} = {}) {
  return new Promise((resolve, reject) => {
    const filho = iniciar(comando, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let stdout = "";
    let stderr = "";
    let terminou = false;
    let relogio;
    const concluir = (erro, valor) => {
      if (terminou) return;
      terminou = true;
      clearTimeout(relogio);
      if (erro) reject(erro);
      else resolve(valor);
    };
    const excedeu = () => Buffer.byteLength(stdout) + Buffer.byteLength(stderr) > maxBuffer;
    filho.stdout?.on("data", (dados) => {
      stdout += String(dados);
      if (excedeu()) {
        encerrar(filho);
        concluir(new Error("saída do gateway excedeu o limite"));
      }
    });
    filho.stderr?.on("data", (dados) => {
      stderr += String(dados);
      if (excedeu()) {
        encerrar(filho);
        concluir(new Error("saída do gateway excedeu o limite"));
      }
    });
    filho.once("error", (erro) => concluir(erro));
    filho.once("close", (codigo, sinal) => {
      if (codigo === 0) return concluir(null, stdout);
      concluir(new Error(detalheDoErro(stderr, codigo ?? sinal)));
    });
    relogio = setTimeout(() => {
      encerrar(filho);
      concluir(new Error(`tempo limite de ${timeout} ms no gateway`));
    }, timeout);
  });
}

export function perguntarDoGateway({ raiz = RAIZ, modelo = MODELO_SKILLS } = {}) {
  return async ({ caso, staging }) => {
    if (!staging) throw new Error("staging não foi passado ao gateway");
    const guardados = guardarArquivos(staging, caso);
    try {
      aplicarArquivosDoCaso(staging, caso);
      return await perguntarAoPerfil({ raiz, staging, caso, modelo });
    } finally {
      restaurarArquivos(staging, guardados);
    }
  };
}

// gateway.sh's environment for the case's disposable profile: the ready config goes only to it.
export const ambienteDoPerfil = (raiz, alvo, env = process.env) => ({ ...ambienteComRaizes(raiz, { env }), BRAIN_PERFIL: alvo.perfil, BRAIN_CONFIG: alvo.config, BRAIN_CONFIG_GERAR: "1" });

async function perguntarAoPerfil({ raiz, staging, caso, modelo }) {
  const alvo = prepararPerfilDoCaso({ raiz, staging, caso, modelo });
  const sessao = randomUUID();
  const args = argumentosDoGateway({ perfil: alvo.perfil, sessao, pedido: caso.pedido });
  try {
    const stdout = await executarComTimeout(comandoBash(), args, {
      cwd: raiz,
      env: ambienteDoPerfil(raiz, alvo),
    });
    const json = JSON.parse(stdout.slice(stdout.indexOf("{")));
    const passos = join(homedir(), `.openclaw-${alvo.perfil}`, "passos", `${sessao}.jsonl`);
    return lerSaidaDoGateway(json, existsSync(passos) ? readFileSync(passos, "utf8") : "");
  } finally {
    try { unlinkSync(alvo.arquivo); } catch { /* already exited */ }
    try { rmSync(join(homedir(), `.openclaw-${alvo.perfil}`), { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch { /* disposable profile */ }
  }
}

// Runs each skill's cases. `perguntar({skill, caso, raiz})` returns
// { texto, ferramentas, skill, arquivos }; `cache` avoids repeating what already passed.
export async function rodarComportamental(raiz = RAIZ, { skill = null, perguntar, cache = new Map(), modelo = MODELO_SKILLS } = {}) {
  if (typeof perguntar !== "function") throw new Error("perguntar não foi passado");
  const pasta = join(raiz, "Skills");
  const nomes = skillsDaPasta(raiz);
  if (skill && !nomes.includes(skill)) throw new Error(`a skill ${skill} não existe`);

  const resultados = [];
  for (const nome of skill ? [skill] : nomes) {
    let casos;
    try { casos = JSON.parse(readFileSync(join(pasta, nome, "casos.json"), "utf8")); } catch { casos = []; }
    const itens = [];
    for (const caso of selecionarCasos(casos, nome)) {
      const chave = chaveDoCache({ raiz, skill: nome, caso, modelo });
      if (cache.get(chave) === "ok") {
        itens.push({ caso: caso.nome, estado: "cache", erros: [] });
        continue;
      }
      const arquivo = caso.espera?.arquivo;
      const tentar = async () => {
        let antes;
        try {
          antes = hashDoArquivo(raiz, arquivo);
        } catch (e) {
          return { caso: caso.nome, estado: "falhou", erros: [String(e?.message ?? e)] };
        }
        let saida;
        try {
          saida = await perguntar({ skill: nome, caso, raiz, staging: raiz });
        } catch (e) {
          return { caso: caso.nome, estado: "pulou", motivo: String(e?.message ?? e) };
        }
        let depois;
        try {
          depois = hashDoArquivo(raiz, arquivo);
        } catch (e) {
          return { caso: caso.nome, estado: "falhou", erros: [String(e?.message ?? e)] };
        }
        const r = avaliarCaso(caso, { ...saida, arquivos: arquivo ? { [arquivo]: { antes, depois } } : undefined });
        return r.ok ? { caso: caso.nome, estado: "ok", erros: [] } : { caso: caso.nome, estado: "falhou", erros: r.erros, avaliado: true };
      };
      // The model varies: an eval failure gets a second attempt and only counts if it repeats.
      // Passing on the second is marked unstable and does not go into the cache, to be tested again.
      let item = await tentar();
      if (item.avaliado) {
        const segunda = await tentar();
        item = segunda.estado === "ok" ? { ...segunda, instavel: true, primeiraFalha: item.erros } : segunda;
      } else if (item.estado === "ok") {
        cache.set(chave, "ok");
      }
      delete item.avaliado;
      itens.push(item);
    }
    const executados = itens.filter((i) => i.estado === "ok" || i.estado === "falhou").length;
    const emCache = itens.filter((i) => i.estado === "cache").length;
    const falharam = itens.filter((i) => i.estado === "falhou").length;
    const pulados = itens.filter((i) => i.estado === "pulou").length;
    const estado = falharam ? "falhou" : pulados || executados + emCache === 0 ? "pulou" : "ok";
    resultados.push({ nome, estado, ok: estado === "ok", selecionados: itens.length, executados, emCache, falharam, pulados, itens });
  }

  const selecionados = resultados.reduce((n, s) => n + s.selecionados, 0);
  const executados = resultados.reduce((n, s) => n + s.executados, 0);
  const emCache = resultados.reduce((n, s) => n + s.emCache, 0);
  const falharamCasos = resultados.reduce((n, s) => n + s.falharam, 0);
  const pulados = resultados.reduce((n, s) => n + s.itens.filter((i) => i.estado === "pulou").length, 0);
  const estado = falharamCasos ? "falhou" : pulados || executados + emCache === 0 ? "pulou" : "ok";
  return {
    estado,
    total: resultados.length,
    ok: resultados.filter((s) => s.estado === "ok").length,
    falharam: resultados.filter((s) => s.estado === "falhou").length,
    pularam: resultados.filter((s) => s.estado === "pulou").length,
    selecionados,
    executados,
    emCache,
    falharamCasos,
    pulados,
    skills: resultados,
  };
}

export function codigoDoResultado(r) {
  if (r?.estado === "ok") return 0;
  if (r?.estado === "falhou") return 1;
  return 2;
}

export { gravarCache, gravarResultado, lerCache };

function imprimirEstatico(r) {
  console.log("=== qualidade das skills (estático) ===");
  for (const s of r.skills) {
    const aviso = s.avisos.length ? `, ${s.avisos.length} aviso(s)` : "";
    console.log(`\n${s.nome}: ${s.ok ? "ok" : "falhou"} (${s.casos} casos${aviso})`);
    for (const a of s.erros) console.log(`  - ${a.arquivo}${a.linha ? `:${a.linha}` : ""}: ${a.mensagem}`);
    for (const a of s.avisos) console.log(`  - aviso: ${a.arquivo}${a.linha ? `:${a.linha}` : ""}: ${a.mensagem}`);
  }
  console.log(`\nTotal: ${r.ok} ok, ${r.falharam} falharam, ${r.comAviso} com aviso`);
}

function imprimirComportamental(r) {
  console.log("=== qualidade das skills (comportamental) ===");
  for (const s of r.skills) {
    console.log(`\n${s.nome}: ${s.estado}`);
    for (const i of s.itens) {
      const detalhe = i.estado === "falhou" ? `: ${i.erros.join("; ")}` : i.estado === "pulou" ? `: ${i.motivo}` : "";
      console.log(`  - ${i.caso}: ${i.estado}${detalhe}`);
    }
  }
  console.log(`\nSkills: ${r.ok} ok, ${r.falharam} falharam, ${r.pularam} pularam`);
  console.log(`Casos: ${r.selecionados} selecionados, ${r.executados} executados, ${r.emCache} em cache, ${r.falharamCasos} falharam, ${r.pulados} pularam`);
}

if (import.meta.url === pathToFileURL(resolve(process.argv[1] ?? "")).href) {
  const estatico = process.argv.includes("--estatico");
  const paraTodas = process.argv.includes("--todas") || process.argv.includes("--comportamental");
  const soSkill = opcao("skill");
  if (!estatico && !paraTodas && !soSkill) {
    console.error("Use --estatico, --skill <nome> ou --todas.");
    process.exit(2);
  }
  try {
    if (estatico) {
      const r = avaliarEstatico(RAIZ, soSkill);
      if (process.argv.includes("--json")) console.log(JSON.stringify(r, null, 2));
      else imprimirEstatico(r);
      process.exit(r.falharam ? 1 : 0);
    }

    const modelo = MODELO_SKILLS;
    const cache = lerCache(RAIZ);
    const ligado = process.env.BRAIN_SKILLS_GATEWAY === "1";

    if (!ligado) {
      console.log("Comportamental pulado: defina BRAIN_SKILLS_GATEWAY=1 e suba o gateway de evals.");
      process.exit(2);
    }
    const teto = comandoComTetoDeMemoria();
    if (teto) {
      const r = spawnSync(teto.comando, teto.args, { stdio: "inherit", env: teto.env });
      process.exit(r.status ?? 2);
    }
    const staging = prepararWorkspace(RAIZ);
    try {
      const r = await rodarComportamental(staging, { skill: soSkill ?? null, perguntar: perguntarDoGateway({ raiz: RAIZ, modelo }), cache, modelo });
      gravarCache(RAIZ, cache);
      gravarResultado(RAIZ, { ...r, em: new Date().toISOString(), modelo }, { skill: soSkill ?? null });
      if (process.argv.includes("--json")) console.log(JSON.stringify(r, null, 2));
      else imprimirComportamental(r);
      process.exit(codigoDoResultado(r));
    } finally {
      rmSync(staging, { recursive: true, force: true });
    }
  } catch (e) {
    console.error(e.message);
    process.exit(2);
  }
}
