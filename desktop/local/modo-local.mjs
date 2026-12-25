// The whole mode B in the main process: prepares the first time, starts database and services, shuts down clean.
// Does not depend on Electron: gets paths and the executable running as Node, to test with plain node.
// Windows and Mac follow the same steps; only how to list and kill processes differs (on Mac, processos-mac.mjs).
//
// Start order: sweep leftovers of a crash → download (OpenClaw and Claude Code, only if missing) → free ports → database →
// migrations → services. Stop order: services (and loose tree ones) → database, always last: services write
// to it until leaving.
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { copyFileSync, existsSync, linkSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { bancoEmbutido } from "./banco.mjs";
import { pastasDeDados, recursos as recursosPadrao } from "./caminhos.mjs";
import { ambienteDosServicos, atalhosDoNpm, comandoDoServico, donoDaPorta, portasParaSubir, processosDoApp } from "./logica-local.mjs";
import { criarSupervisor } from "./supervisor.mjs";
import { baixarGh, baixarNavegador, entrarNoGithub, estadoDoGithub, ghDaPasta, navegadorPronto } from "./desenvolvedor.mjs";
import { gitDoMinGit } from "./caminhos.mjs";
import { listarProcessosDoMac, matarArvoreNoMac, quemEscutaNoMac } from "./processos-mac.mjs";

const MAC = process.platform === "darwin";
const TAREFA = join(dirname(fileURLToPath(import.meta.url)), "tarefa.mjs");

// The app called node.exe, beside it (the folder has the DLLs and .pak it needs). Hard link: takes no
// space; if disk disallows, copy. After installing a new version over, node.exe may still be the
// old executable: different size or date, rebuilt. Plain node (tests) is already called node.exe.
// On Mac `node` comes beside the app (depois-de-empacotar.cjs): creating one here would break the signature. Only in
// development, with node_modules Electron, is it copied.
export function garantirNode(exe, plataforma = process.platform) {
  if (/^node(\.exe)?$/i.test(basename(exe))) return exe;
  if (plataforma === "darwin") {
    const node = join(dirname(exe), "node");
    if (!existsSync(node)) {
      if (basename(exe) !== "Electron") throw new Error("a Revy está incompleta; baixe e instale de novo");
      copyFileSync(exe, node);
    }
    return node;
  }
  const node = join(dirname(exe), "node.exe");
  if (existsSync(node)) {
    const [a, b] = [statSync(exe), statSync(node)];
    if (a.size === b.size && a.mtimeMs === b.mtimeMs) return node;
    rmSync(node, { force: true });
  }
  try { linkSync(exe, node); } catch { copyFileSync(exe, node); utimesSync(node, statSync(exe).atime, statSync(exe).mtime); }
  return node;
}

// A tarefa.mjs step. Resolves with the last line { ok, ... }; rejects with the { erro } sentence.
export function rodarTarefa(passo, pedido, { node, env, aoProgresso = () => {} }) {
  return new Promise((ok, falha) => {
    const filho = spawn(node, [TAREFA, passo], { env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    let resto = "", fim = null, erros = "";
    filho.stdout.on("data", (p) => {
      resto += p;
      const linhas = resto.split(/\r?\n/);
      resto = linhas.pop();
      for (const l of linhas.filter(Boolean)) {
        let m;
        try { m = JSON.parse(l); } catch { continue; }
        if (m.passo) aoProgresso(m);
        else fim = m;
      }
    });
    filho.stderr.on("data", (p) => { if (erros.length < 4000) erros += p; });
    filho.on("error", (e) => falha(e));
    filho.on("exit", (status) => {
      if (fim?.ok && status === 0) return ok(fim);
      falha(new Error(fim?.erro ?? `o passo ${passo} parou (${status}): ${erros.trim().split(/\r?\n/).pop() ?? ""}`));
    });
    filho.stdin.end(JSON.stringify(pedido));
  });
}

const doMotor = (motor, rel) => import(pathToFileURL(join(motor, ...rel.split("/"))).href);

// Kills the process tree (bash → openclaw → children): on Windows only taskkill /T catches grandchildren.
export function matarArvore(p) {
  return new Promise((ok) => {
    if (p.exitCode !== null || p.signalCode) return ok();
    if (MAC) return matarArvoreNoMac(p.pid).then(ok, ok);
    const t = spawn("taskkill", ["/PID", String(p.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    t.on("exit", () => ok());
    t.on("error", () => { try { p.kill(); } catch { /* already gone */ } ok(); });
  });
}

// An engine service as app child. The dashboard keeps stdin open: by it receives the tickets.
export function abrirServico(nome, { node, motor, workspace, env }) {
  const [cmd, args] = comandoDoServico(nome, { node, motor, workspace });
  const filho = spawn(cmd, args, { cwd: workspace, env, stdio: [nome === "painel" ? "pipe" : "ignore", "ignore", "ignore"], windowsHide: true });
  filho.stdin?.on("error", () => {}); // crashed with a line on the way: the next ticket goes to the new dashboard
  return filho;
}
export function novoBilhete(supervisor) {
  const bilhete = randomBytes(32).toString("base64url");
  supervisor?.enviar("painel", JSON.stringify({ bilhete: createHash("sha256").update(bilhete).digest("hex") }));
  return bilhete;
}

const taskkill = (pid) => MAC ? matarArvoreNoMac(pid) : new Promise((r) => spawn("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }).on("exit", r).on("error", r));

// Win32_Process list (pid, executable, command line), via PowerShell. `filtro`: the CIM -Filter.
function listarProcessos(filtro = "") {
  if (MAC) return listarProcessosDoMac();
  if (process.platform !== "win32") return Promise.resolve([]);
  return new Promise((ok) => {
    const onde = filtro ? ` -Filter "${filtro}"` : "";
    const ps = spawn("powershell", ["-NoProfile", "-NonInteractive", "-Command", `Get-CimInstance Win32_Process${onde} | Select-Object ProcessId,Name,ExecutablePath,CommandLine | ConvertTo-Json -Compress`], { stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
    let saida = "";
    ps.stdout.on("data", (p) => { saida += p; });
    ps.on("error", () => ok([]));
    ps.on("exit", () => {
      try { const d = JSON.parse(saida || "[]"); ok(Array.isArray(d) ? d : [d]); } catch { ok([]); }
    });
  });
}

// Kills all of the app (processosDoApp: its node.exe, MinGit, data folder, engine scripts with its root),
// except Postgres and the app itself.
async function varrer({ log, ...identidade }) {
  const pids = processosDoApp(await listarProcessos(), identidade).filter((pid) => pid !== process.pid);
  for (const pid of pids) await taskkill(pid);
  if (pids.length) log(`varredura: ${pids.length} processo(s) do app parado(s)`);
  return pids;
}

// Who listens on the port (Get-NetTCPConnection; lsof on Mac), with executable and command line; null if nobody.
async function quemEscuta(porta) {
  if (MAC) return quemEscutaNoMac(porta);
  if (process.platform !== "win32") return null;
  const pid = await new Promise((ok) => {
    const ps = spawn("powershell", ["-NoProfile", "-NonInteractive", "-Command", `(Get-NetTCPConnection -LocalPort ${Number(porta)} -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1).OwningProcess`], { stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
    let saida = "";
    ps.stdout.on("data", (p) => { saida += p; });
    ps.on("error", () => ok(null));
    ps.on("exit", () => ok(Number(saida.trim()) || null));
  });
  if (!pid) return null;
  return (await listarProcessos(`ProcessId=${pid}`))[0] ?? { ProcessId: pid };
}

// Before starting dashboard: its port must be free. An orphan dashboard of the app dies; another program becomes
// error with its name (never killed).
async function liberarPorta(porta, { livre, log, ...identidade }) {
  if (await livre(porta)) return;
  const dono = await quemEscuta(porta);
  const quem = donoDaPorta(dono, identidade);
  if (quem === "outro") {
    throw new Error(`A porta ${porta} do painel está ocupada por outro programa (${dono.Name ?? "sem nome"}, pid ${dono.ProcessId}). Feche esse programa e tente de novo.`);
  }
  if (quem === "app") {
    log(`porta ${porta}: painel órfão do app (pid ${dono.ProcessId}); encerrando`);
    await taskkill(dono.ProcessId);
  }
  if (!(await esperar(() => livre(porta), { limiteMs: 10_000, passoMs: 250 }))) throw new Error(`A porta ${porta} do painel não ficou livre.`);
}

// Local mode leftovers with the app in another mode (switch that did not shut down, crash): services and, last, database.
// `workspace`: last local mode one (config.json), to find engine scripts with that root.
export async function limparSobrasDoLocal({ dados, exe = process.execPath, recursos = recursosPadrao(), workspace, log = () => {} }) {
  if (process.platform !== "win32" && !MAC) return [];
  if (MAC && !existsSync(pastasDeDados(dados).bin)) return []; // never was local: nothing to look for
  const node = /^node(\.exe)?$/i.test(basename(exe)) ? null : join(dirname(exe), MAC ? "node" : "node.exe");
  const pids = await varrer({ node, mingit: recursos.mingit, dados, motor: recursos.motor, workspace, log });
  const banco = bancoEmbutido({ bin: recursos.postgres, dados: join(pastasDeDados(dados).banco, "pg"), log });
  if (await banco.rodando()) { await banco.parar(); log("sobras do modo local: banco desligado"); }
  return pids;
}

async function esperar(conferir, { limiteMs, passoMs = 1000 }) {
  const fim = Date.now() + limiteMs;
  while (Date.now() < fim) {
    try { if (await conferir()) return true; } catch { /* not yet */ }
    await new Promise((r) => setTimeout(r, passoMs));
  }
  return false;
}

// Start requests the engine leaves in estado/servicos-pedidos/ (servico.mjs `subir` in the app). Each file becomes a
// `supervisor.subir` and leaves the folder. Returns names that stayed up.
const PEDIDOS = join("estado", "servicos-pedidos");
export function atenderPedidos(ws, supervisor) {
  let nomes;
  try { nomes = readdirSync(join(ws, PEDIDOS)); } catch { return []; }
  const subiram = [];
  for (const nome of nomes) {
    try { rmSync(join(ws, PEDIDOS, nome), { force: true }); } catch { continue; }
    if (supervisor.subir(nome)) subiram.push(nome);
  }
  return subiram;
}

// Full access (person's choice): `terminal` in workspace config/cliente.json. Chat's Claude stays on in
// both cases (claudeSemTerminal); without terminal, it runs without Bash. Returns true if file changed.
export function gravarAcesso(ws, completo) {
  const arquivo = join(ws, "config", "cliente.json");
  const atual = JSON.parse(readFileSync(arquivo, "utf8"));
  if (atual.terminal === Boolean(completo) && atual.claudeSemTerminal === true) return false;
  const novo = { ...atual, terminal: Boolean(completo), claudeSemTerminal: true };
  writeFileSync(`${arquivo}.tmp`, JSON.stringify(novo, null, 2) + "\n");
  renameSync(`${arquivo}.tmp`, arquivo);
  return true;
}

// `dados`: app folder; `exe`: executable becoming Node; `casa`: children HOME (tests isolate).
export function criarModoLocal({ dados, exe = process.execPath, recursos = recursosPadrao(), claudeCode, casa, log = () => {} }) {
  const pastas = pastasDeDados(dados);
  const { motor, mingit, npm } = recursos;
  const claudeExe = join(pastas.claude, "node_modules", "@anthropic-ai", "claude-code", "bin", "claude.exe");
  let node = null, supervisor = null, banco = null, workspace = null, pedidos = null, loginGithub = null;
  // Each on and each off opens a new generation: an on left behind (turned off midway, or called
  // again by "Try again") stops at next step and creates no supervisor.
  let geracao = 0, fila = Promise.resolve();

  // Services first (supervisor, which restarts nothing, and hunting of what loosened from tree), database last.
  async function pararTudo() {
    clearInterval(pedidos);
    pedidos = null;
    const s = supervisor;
    supervisor = null;
    if (s) { await s.desligar(); log("serviços desligados"); }
    // The gateway bash `exec` loosened from tree: engine hunt (by profile) and app sweep.
    if (node && workspace) await tarefa("parar", { workspace, nomes: ["gateway", "painel", "timer", "timer-lento", "vigia", "whatsapp-pessoal"] }).catch((e) => log(`parar: ${e.message}`));
    if (node) await varrer(daVarredura());
    const b = banco;
    banco = null;
    if (b) await b.parar();
  }

  // Downloaded by browser, the app carries quarantine mark on each file, and macOS may refuse Postgres and git inside
  // it even after the person's "Open Anyway", which holds for the app. Already opened by them, the mark leaves.
  function tirarQuarentena() {
    const pasta = resolve(dirname(exe), "..");
    if (!MAC || basename(pasta) !== "Contents") return;
    const marcado = (f) => spawnSync("/usr/bin/xattr", ["-p", "com.apple.quarantine", f], { stdio: "ignore" }).status === 0;
    if (!marcado(join(recursos.postgres, "postgres")) && !marcado(node)) return;
    const r = spawnSync("/usr/bin/xattr", ["-dr", "com.apple.quarantine", dirname(pasta)], { encoding: "utf8" });
    log(r.status === 0 ? "quarentena: marca retirada" : `quarentena: não saiu: ${String(r.stderr).trim().split("\n").pop()}`);
  }

  // node.exe beside app and npm shortcuts in data folder; on each opening (app may have moved).
  function prepararNode() {
    node = garantirNode(exe);
    mkdirSync(pastas.bin, { recursive: true });
    for (const [nome, texto] of Object.entries(atalhosDoNpm({ node, npm }))) writeFileSync(join(pastas.bin, nome), texto, { mode: 0o755 });
    tirarQuarentena();
  }

  function ambiente() {
    const base = { ...process.env, ...(casa ? { HOME: casa, USERPROFILE: casa } : {}) };
    return ambienteDosServicos(base, { node, motor, workspace, mingit, runtime: pastas.runtime, claude: claudeExe, bin: pastas.bin, gh: join(pastas.gh, "bin"), ghConfig: pastas.ghConfig, navegadores: pastas.navegadores, perfilNavegador: pastas.perfilNavegador, pgDump: join(recursos.postgres, MAC ? "pg_dump" : "pg_dump.exe") });
  }
  const tarefa = (passo, pedido, aoProgresso) => rodarTarefa(passo, { motor, ...pedido }, { node, env: ambiente(), aoProgresso });
  // node.exe only enters the sweep when it is the app's copy (in test with system node it would be the whole computer's).
  const daVarredura = () => ({ node: node && node !== exe ? node : null, mingit, dados, motor, workspace, log });
  // Restart asked by the app (new key, Composio): engine hunt, which catches the loose gateway; supervisor starts again.
  const reiniciarServicos = async (nomes) => { await tarefa("parar", { workspace, nomes }); return nomes.map((nome) => ({ nome, subiu: true })); };

  // `ativo()`: false when an off (or another on) passed ahead; then stops at next step.
  async function subir(ws, aoProgresso, ativo) {
    const seguir = () => { if (!ativo()) throw new Error("ligar cancelado: o modo local foi desligado"); };
    prepararNode();
    workspace = ws;
    mkdirSync(pastas.logs, { recursive: true });
    await varrer(daVarredura()); // what remained from an app crash
    const baixado = await tarefa("baixar", { runtime: pastas.runtime, claude: pastas.claude, claudeCode, node, npm, openclawPronto: recursos.openclaw }, aoProgresso);
    if (baixado.openclaw !== "em-dia") log(`OpenClaw: ${baixado.openclaw === "instalador" ? "o do instalador" : `pelo npm (${baixado.semInstalador})`}`);
    seguir();

    const { lerVariaveis, definirVariavel } = await doMotor(motor, "ops/comum/env-arquivo.mjs");
    const { portaLivre } = await doMotor(motor, "ops/comum/portas.mjs");
    const env = lerVariaveis(ws);
    // A database up from a crash still holds its port: it counts as free for itself.
    banco = bancoEmbutido({ dados: join(pastas.banco, "pg"), porta: Number(env.BRAIN_DB_PORTA), senha: env.BRAIN_DB_SENHA, log });
    if (await banco.rodando()) await banco.parar();
    const { portas, mudancas } = await portasParaSubir(env, { livre: (p) => portaLivre(p) });
    for (const [nome, valor] of Object.entries(mudancas)) definirVariavel(ws, nome, valor);
    if (Object.keys(mudancas).length) log(`portas trocadas: ${Object.keys(mudancas).join(", ")}`);

    aoProgresso({ passo: "banco", texto: "Abrindo seus dados", fracao: 0, teto: 0.4 });
    banco = bancoEmbutido({ dados: join(pastas.banco, "pg"), porta: portas.banco, senha: env.BRAIN_DB_SENHA, log });
    await banco.criarSeFalta();
    aoProgresso({ passo: "banco", texto: "Abrindo seus dados", fracao: 0.4, teto: 0.6 });
    await banco.subir();
    await tarefa("migrar", { url: lerVariaveis(ws).BRAIN_DB_URL }, aoProgresso);
    aoProgresso({ passo: "banco", texto: "Arrumando seus dados", fracao: 1, teto: 1 });
    seguir();
    // Dashboard port: an orphan app dashboard (of a loose supervisor) would hold it, and the new one would fail with
    // "could not open local port".
    await liberarPorta(portas.painel, { livre: (p) => portaLivre(p), ...daVarredura() });
    seguir();

    aoProgresso({ passo: "servicos", texto: "Abrindo o painel" });
    const envDosFilhos = ambiente();
    supervisor = criarSupervisor({
      iniciar: (nome) => abrirServico(nome, { node, motor, workspace: ws, env: envDosFilhos }),
      matar: matarArvore,
      log: (l) => log(`servico ${l}`),
    });
    supervisor.ligar();
    // Personal WhatsApp and other on-demand: engine asks by file; app checks every 2 s.
    clearInterval(pedidos);
    pedidos = setInterval(() => { try { const s = atenderPedidos(ws, supervisor); if (s.length) log(`sob demanda: ${s.join(", ")}`); } catch (e) { log(`pedidos: ${e.message}`); } }, 2000);
    const origem = `http://127.0.0.1:${portas.painel}`;
    const pronto = await esperar(async () => !ativo() || (await fetch(`${origem}/saude`, { signal: AbortSignal.timeout(3000) })).status === 200, { limiteMs: 90_000 });
    seguir();
    if (!pronto) throw new Error(`o painel não respondeu em 90 s; veja ${join(ws, ".git", "brain-servico-painel.log")}`);
    log(`painel de pé em ${origem}`);
    aoProgresso({ passo: "pronto", texto: "Pronto" }); // the bar only reaches 100% here, with dashboard answering
    return { portas, origem };
  }

  return {
    pastas,
    claudeExe,
    get supervisor() { return supervisor; },
    ambiente,

    // An entry ticket (site/servidor/bilhete.mjs): opens dashboard once, for 60 s. Dashboard only gets the hash.
    bilhete: () => novoBilhete(supervisor),

    // First opening: workspace with owner and git identity, without password. May run again (completes what is missing).
    // `acessoCompleto`: the screen choice (terminal in cliente.json); may change later in menu (access).
    async preparar({ workspace: ws, nome, email, acessoCompleto = false }, aoProgresso) {
      prepararNode();
      workspace = ws;
      const r = await tarefa("workspace", { workspace: ws, nome, email }, aoProgresso);
      gravarAcesso(ws, acessoCompleto);
      return r;
    },

    // Acesso completo: lido do cliente.json do workspace.
    acessoCompleto(ws = workspace) {
      try { return JSON.parse(readFileSync(join(ws, "config", "cliente.json"), "utf8")).terminal === true; } catch { return false; }
    },
    // Switches Full access. Dashboard reads cliente.json per request; gateway generates config (owner shell) on start.
    async trocarAcesso(completo) {
      if (!gravarAcesso(workspace, completo)) return { mudou: false };
      log(`acesso completo: ${completo ? "ligado" : "desligado"}`);
      if (supervisor) await reiniciarServicos(["gateway"]);
      return { mudou: true };
    },

    // Starts all. Returns { portas, origem } when dashboard answers. Called again ("Try again" after a
    // failure), first turns off what the previous try left: two supervisors would fight for ports and the back one would stay
    // loose, restarting services forever. If fails, turns all off: nothing keeps crashing and returning unwatched.
    async ligar({ workspace: ws }, aoProgresso = () => {}) {
      const minha = ++geracao;
      const ativo = () => minha === geracao;
      aoProgresso({ passo: "workspace", texto: "Conferindo a pasta da Revy" });
      // One on at a time: the back one stops at next step and cleans what started before this one begins.
      const vez = fila.then(async () => {
        try {
          await pararTudo();
          return await subir(ws, aoProgresso, ativo);
        } catch (e) {
          await pararTudo().catch((erro) => log(`desligar depois da falha: ${erro.message}`));
          throw e;
        }
      });
      fila = vez.catch(() => {});
      return vez;
    },

    // Services first, database last. May be called more than once, and mid-on (which stops).
    async desligar() {
      geracao++;
      await pararTudo();
    },

    // Prepare the Developer (desenvolvedor.mjs): what is here and what is missing.
    estadoDoDesenvolvedor() {
      if (!node) prepararNode();
      const env = ambiente();
      const versao = (cmd, args) => { try { return /(\d+\.\d+\.\d+)/.exec(spawnSync(cmd, args, { encoding: "utf8", windowsHide: true, timeout: 10_000 }).stdout)?.[1] ?? "?"; } catch { return "?"; } };
      let npmVersao = "?";
      try { npmVersao = JSON.parse(readFileSync(join(dirname(dirname(npm)), "package.json"), "utf8")).version; } catch { /* without npm */ }
      return {
        acesso: this.acessoCompleto(),
        github: estadoDoGithub({ gh: ghDaPasta(pastas.gh), env }),
        navegador: navegadorPronto(pastas.navegadores),
        node: { versao: process.versions.node, npm: npmVersao, git: versao(gitDoMinGit(mingit), ["--version"]) },
      };
    },
    // Downloads gh (if missing) and signs into the person's GitHub by device code. One login at a time.
    async entrarNoGithub(aoCodigo) {
      if (!node) prepararNode();
      loginGithub?.cancelar();
      await baixarGh({ pasta: pastas.gh });
      mkdirSync(pastas.ghConfig, { recursive: true });
      loginGithub = entrarNoGithub({ gh: ghDaPasta(pastas.gh), env: ambiente(), aoCodigo });
      try { return await loginGithub.fim; } finally { loginGithub = null; }
    },
    cancelarGithub() { loginGithub?.cancelar(); },
    async baixarNavegador(aoLinha) {
      if (!node) prepararNode();
      mkdirSync(pastas.navegadores, { recursive: true });
      return baixarNavegador({ node, motor, pasta: pastas.navegadores, env: ambiente(), aoLinha });
    },
  };
}
