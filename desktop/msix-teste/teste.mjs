// Instala o MSIX num Windows descartável do Actions e prova o que funciona dentro dele. Não publica nada.
//   node msix-teste/teste.mjs <pasta com cru.appx, a.appx, b.appx já assinados> <pasta com playwright-core e pg>
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { PERSONAGENS } from "../../ops/agente/agentes.mjs";

if (process.platform !== "win32" || !process.env.CI) throw new Error("só num Windows descartável, com CI=1");
const [PACOTES, LIBS] = process.argv.slice(2).map((p) => resolve(p));
const exigir = createRequire(join(LIBS, "x.js")), { chromium } = exigir("playwright-core"), pg = exigir("pg");
const SAIDA = join(import.meta.dirname, "..", "dist", "teste-msix");
mkdirSync(SAIDA, { recursive: true });
const { APPDATA, LOCALAPPDATA, USERPROFILE } = process.env;

const inicio = Date.now();
const dizer = (t) => console.log(`[${((Date.now() - inicio) / 1000).toFixed(0).padStart(4)} s] ${t}`);
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
async function ate(frase, conferir, limiteS, passoMs = 1000) {
  const fim = Date.now() + limiteS * 1000;
  let ultimo;
  while (Date.now() < fim) {
    try { const v = await conferir(); if (v) return v; } catch (e) { if (e.fatal) throw e; ultimo = e; }
    await dormir(passoMs);
  }
  throw new Error(`${frase}: não aconteceu em ${limiteS} s${ultimo ? ` (${ultimo.message})` : ""}`);
}
const resultados = [];
async function prova(nome, fn) {
  try { const d = await fn(); resultados.push(["OK", nome, d ?? ""]); dizer(`OK      ${nome}: ${d ?? ""}`); return true; }
  catch (e) { resultados.push(["FALHOU", nome, e.message.slice(0, 600)]); dizer(`FALHOU  ${nome}: ${e.message}`); await foto(`falha-${resultados.length}`); return false; }
}
const ps = (comando) => execFileSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", comando], { encoding: "utf8", maxBuffer: 64e6 }).trim();
const json = (comando) => JSON.parse(ps(`ConvertTo-Json -Compress -Depth 3 @(${comando})`) || "[]");

let pacote = null; // { PackageFamilyName, InstallLocation, Version }
let navegador, pagina, inspetor, soltarInspetor, WS;
const privada = (...p) => join(LOCALAPPDATA, "Packages", pacote.PackageFamilyName, "LocalCache", ...p);
const processos = () => json(`Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -like '*Revy*' } | Select-Object ProcessId,Name,ExecutablePath,CommandLine`);
const doApp = () => processos().filter((p) => /WindowsApps|LocalCache|AppData/i.test(p.ExecutablePath));
const principal = () => processos().find((p) => p.Name === "Revy.exe" && /remote-debugging-port/.test(p.CommandLine ?? "") && !/--type=/.test(p.CommandLine));

function instalar(arquivo, extra = "") {
  ps(`Add-AppxPackage -Path '${join(PACOTES, arquivo)}' ${extra}`);
  pacote = json(`Get-AppxPackage -Name Revy.Teste | Select-Object PackageFamilyName,InstallLocation,Version`)[0];
}

// O Runtime.evaluate do inspetor do processo principal: o código roda dentro do app, com a identidade do pacote.
async function ligarInspetor() {
  const [alvo] = await ate("o inspetor", async () => (await fetch("http://127.0.0.1:9229/json/list")).json(), 60);
  const ws = new WebSocket(alvo.webSocketDebuggerUrl);
  await new Promise((ok, falha) => { ws.onopen = ok; ws.onerror = falha; });
  let id = 0;
  const esperando = new Map();
  ws.onmessage = (m) => { const d = JSON.parse(m.data); esperando.get(d.id)?.(d); };
  soltarInspetor = () => ws.close(); // com o depurador ligado, o Node não sai
  inspetor = async (codigo) => {
    const n = ++id;
    const d = await new Promise((ok) => {
      esperando.set(n, ok);
      ws.send(JSON.stringify({ id: n, method: "Runtime.evaluate", params: { expression: `(async () => { const nativo = (m) => process.getBuiltinModule(m); const electron = nativo("module").createRequire(process.resourcesPath + "/app/main.mjs")("electron"); ${codigo} })()`, awaitPromise: true, returnByValue: true } }));
    });
    if (d.result?.exceptionDetails) throw new Error(d.result.exceptionDetails.exception?.description?.split("\n")[0] ?? "erro no app");
    return d.result?.result?.value;
  };
}

async function abrir() {
  const aumid = `${pacote.PackageFamilyName}!Revy`;
  execFileSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(import.meta.dirname, "ativar.ps1"), "-Aumid", aumid, "-Argumentos", "--remote-debugging-port=9333 --inspect=9229"], { stdio: "inherit" });
  navegador = await ate("o app abrir", () => chromium.connectOverCDP("http://127.0.0.1:9333"), 90);
  pagina = await ate("a janela", () => navegador.contexts()[0]?.pages()[0], 30);
  await ligarInspetor();
}
async function fechar() {
  await inspetor("setTimeout(() => electron.app.quit(), 100); return true;").catch(() => {});
  soltarInspetor?.();
  await ate("o app sair", () => !principal(), 90, 2000);
  await navegador?.close().catch(() => {});
}
async function foto(nome) {
  try { await pagina?.screenshot({ path: join(SAIDA, `${nome}.png`), timeout: 8000 }); } catch { /* sem página */ }
}
function fotoDaTela(nome) {
  try { ps(`Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $r=[System.Windows.Forms.SystemInformation]::VirtualScreen; $b=New-Object System.Drawing.Bitmap $r.Width,$r.Height; [System.Drawing.Graphics]::FromImage($b).CopyFromScreen($r.Location,[System.Drawing.Point]::Empty,$r.Size); $b.Save('${join(SAIDA, `${nome}.png`)}')`); }
  catch (e) { dizer(`sem foto da tela: ${e.message.slice(0, 200)}`); }
}

const env = () => Object.fromEntries(readFileSync(join(WS, ".env"), "utf8").split(/\r?\n/).map((l) => /^([A-Z_]+)=["']?(.*?)["']?$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2]]));
const noPainel = () => ate("o painel na janela", async () => {
  const erro = await pagina.evaluate(() => (location.protocol === "file:" ? document.body.innerText : "")).catch(() => "");
  if (/Something stopped|Algo parou|EPERM|EACCES|went wrong|Não deu/i.test(erro)) throw Object.assign(new Error(`a tela mostrou: ${erro.replace(/\s+/g, " ").slice(0, 500)}`), { fatal: true });
  return /^http:\/\/127\.0\.0\.1:\d+\/(?!entrar)/.test(pagina.url()) && pagina.url();
}, 600);
const api = (caminho, corpo) => pagina.evaluate(async ({ caminho, corpo }) => {
  const { csrf } = corpo ? await (await fetch("/api/agentes")).json() : {};
  const r = await fetch(caminho, corpo ? { method: "POST", headers: { "Content-Type": "application/json", "X-Painel-CSRF": csrf }, body: JSON.stringify(corpo) } : undefined);
  return { status: r.status, corpo: await r.json() };
}, { caminho, corpo });
async function mensagens(conversa) {
  const c = new pg.Client({ connectionString: env().BRAIN_DB_URL });
  await c.connect();
  try { return (await c.query("select count(*)::int as n from mensagens where conversa = $1", [conversa])).rows[0].n; } finally { await c.end(); }
}
const ids = { agente: "revy", conversa: randomUUID() };
async function conferirDados() {
  const a = await api("/api/agentes");
  assert.ok(a.corpo.agentes?.some((x) => x.id === ids.agente), "o agente sumiu");
  assert.ok(JSON.stringify((await api(`/api/conversas?agente=${ids.agente}`)).corpo).includes("Guarde esta frase"), "a conversa sumiu");
  assert.equal(await mensagens(ids.conversa), 2);
  return "agente, conversa e 2 mensagens no banco";
}
async function primeiraAbertura() {
  await pagina.click('[data-modo="local"]', { timeout: 60_000 });
  await pagina.waitForSelector("#nome");
  WS = await ate("a pasta padrão", () => pagina.inputValue("#pasta"), 10);
  const senha = randomBytes(12).toString("hex");
  await pagina.fill("#nome", "Pessoa de Teste");
  await pagina.fill("#email", "teste@example.com");
  for (const campo of ["#senha", "#confirmacao"]) if (await pagina.$(campo)) await pagina.fill(campo, senha);
  await pagina.click("#criar");
  await noPainel();
}
function mostrarNpm() {
  for (const base of [privada("Local"), LOCALAPPDATA]) {
    const pasta = join(base, "npm-cache", "_logs");
    if (!existsSync(pasta)) continue;
    for (const f of readdirSync(pasta).slice(-1)) console.log(`\n--- npm ${join(pasta, f)}\n${readFileSync(join(pasta, f), "utf8").split("\n").filter((l) => /verbose|error|warn|info run/i.test(l) && !/http fetch|reify|placeDep|timing/i.test(l)).slice(-70).map((l) => l.slice(0, 400)).join("\n")}`);
  }
}
function mostrarLogs() {
  mostrarNpm();
  for (const base of [privada("Roaming"), APPDATA]) for (const app of ["Revy", "revy-desktop"]) for (const f of ["logs/revy.log", "banco/postgres.log", "banco/initdb.saida"]) {
    const a = join(base, app, f);
    if (existsSync(a)) console.log(`\n--- ${a}\n${readFileSync(a, "utf8").split("\n").slice(-60).join("\n")}`);
  }
}

// ---- 2. Com as duas mudanças mínimas ----
// ---- Sondas: de onde dá para rodar os programas do pacote, e o Postgres sozinho ----
dizer("=== SONDAS (pacote com node.exe dentro) ===");
await prova("sondas: instala e abre", async () => { instalar("a.appx"); await abrir(); return pacote.Version; });
const SONDA = `const cp = nativo("child_process"), fs = nativo("fs"), R = process.resourcesPath.replaceAll("/", "\\"), git = R + "\\mingit\\cmd\\git.exe";
  const r = (c, a) => { try { return "ok: " + cp.execFileSync(c, a, { encoding: "utf8", timeout: 60000, windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" } }).trim().split("\\n")[0]; } catch (e) { return "FALHOU: " + String(e.stderr || e.message).trim().slice(0, 200); } };
  const node = process.execPath.replace(/Revy\\.exe$/, "node.exe");
  const js = (c) => "console.log(require('child_process').execSync(" + JSON.stringify(c) + ").toString())";`;
for (const [nome, codigo] of [
  ["app > git do pacote", `return r(git, ["--version"]);`],
  ["app > cmd > git do pacote", `return r("cmd.exe", ["/d", "/c", git, "--version"]);`],
  ["app > cmd > cmd > git do pacote", `return r("cmd.exe", ["/d", "/c", "cmd", "/d", "/c", git, "--version"]);`],
  ["app > node.exe do pacote", `return r(node, ["-v"]);`],
  ["app > node.exe > cmd > node.exe do pacote", `return r(node, ["-e", js('"' + node + '" -v')]);`],
  ["app > bash > git do pacote", `return r(R + "\\mingit\\usr\\bin\\bash.exe", ["-c", "'" + git.replaceAll("\\", "/") + "' --version"]);`],
  ["app > initdb (Postgres)", `const d = electron.app.getPath("userData") + "\\sonda-pg"; const x = cp.spawnSync(R + "\\postgres\\bin\\initdb.exe", ["-D", d, "-U", "brain", "-A", "trust", "-E", "UTF8"], { encoding: "utf8", timeout: 120000, windowsHide: true }); return (x.status === 0 ? "ok: " : "FALHOU (" + x.status + "): ") + String(x.stderr || x.stdout).trim().slice(-300);`],
  ["app > pg_ctl start (Postgres de pé)", `const u = electron.app.getPath("userData"), d = u + "\\sonda-pg", b = R + "\\postgres\\bin\\"; const x = cp.spawnSync(b + "pg_ctl.exe", ["start", "-D", d, "-l", u + "\\sonda-pg.log", "-o", "-p 5499", "-w", "-t", "60"], { stdio: "ignore", timeout: 90000, windowsHide: true }); const q = r(b + "pg_isready.exe", ["-p", "5499"]); let log = ""; try { log = fs.readFileSync(u + "\\sonda-pg.log", "utf8").slice(-300); } catch {} cp.spawnSync(b + "pg_ctl.exe", ["stop", "-D", d, "-m", "fast"], { stdio: "ignore", timeout: 60000 }); return (x.status === 0 ? "ok: " : "FALHOU (" + x.status + "): ") + q + " | " + log;`],
]) await prova(`sonda: ${nome}`, async () => { const v = await inspetor(`${SONDA} ${codigo}`); assert.ok(!v.startsWith("FALHOU"), v); return v.slice(0, 500); });
await fechar().catch((e) => dizer(e.message));
for (const p of doApp()) try { process.kill(p.ProcessId); } catch { /* já saiu */ }
ps("Get-AppxPackage -Name Revy.Teste | Remove-AppxPackage");

dizer("=== variante AJUSTADA (Node de verdade copiado para %USERPROFILE%\\.revy-loja) ===");
const sonda = join(APPDATA, "SondaRevy");
mkdirSync(sonda, { recursive: true });
writeFileSync(join(sonda, "antigo.txt"), "de fora");
await prova("instala a 0.4.0", () => { instalar("c.appx"); return `${pacote.PackageFamilyName} ${pacote.Version}`; });
await prova("abre", async () => { await abrir(); return JSON.stringify(await inspetor("return { windowsStore: !!process.windowsStore, userData: electron.app.getPath('userData') };")); });
await prova("Postgres sobe e o painel responde", async () => {
  await primeiraAbertura();
  assert.equal((await (await fetch(`http://127.0.0.1:${env().PAINEL_PORT}/saude`)).json()).painel, "ok");
  return `painel em ${env().PAINEL_PORT}, banco em ${env().BRAIN_DB_PORTA}, pasta ${WS}`;
});
mostrarLogs();
await foto("1-painel");
fotoDaTela("1-tela");
await prova("gateway (bash do MinGit + OpenClaw) escuta", async () => {
  const porta = Number(env().BRAIN_GATEWAY_PORTA);
  await ate("o gateway", () => ps(`(Get-NetTCPConnection -LocalPort ${porta} -State Listen -ErrorAction SilentlyContinue | Measure-Object).Count`) !== "0", 240, 3000);
  return `porta ${porta}`;
});
await prova("cria agente e conversa", async () => {
  const criado = await api("/api/agentes/criar", { dados: { nome: "Agente de antes", personagem: PERSONAGENS[0], faz: "Testa", instrucoes: "Responda curto.", contas: [] } });
  if (criado.status === 200) ids.agente = criado.corpo.id;
  const salva = await api("/api/conversas/salvar", { id: ids.conversa, titulo: "Teste", agente: ids.agente, mensagens: [{ role: "user", texto: "Guarde esta frase" }, { role: "assistant", texto: "Guardada" }] });
  assert.equal(salva.status, 200, JSON.stringify(salva));
  assert.equal(criado.status, 200, `agente não criado: ${JSON.stringify(criado).slice(0, 300)}`);
  return conferirDados();
});
await prova("Git do pacote roda a partir do app", () => inspetor(`return nativo("child_process").execFileSync(process.resourcesPath + "/mingit/cmd/git.exe", ["--version"], { encoding: "utf8" }).trim();`));
await prova("Claude Code baixado na primeira abertura roda a partir do app", () => inspetor(`return nativo("child_process").execFileSync(electron.app.getPath("userData") + "/claude-code/node_modules/@anthropic-ai/claude-code/bin/claude.exe", ["--version"], { encoding: "utf8" }).trim() || Promise.reject(new Error("não escreveu a versão (é o arquivo de espera do npm, não o programa)"));`));
await prova("git no workspace (Documentos) tem commit", () => execFileSync("git", ["-C", WS, "log", "--oneline", "-1"], { encoding: "utf8" }).trim());
await prova("onde os dados ficam", () => {
  const onde = (b) => ["Revy", "revy-desktop"].map((n) => join(b, n, "banco", "pg", "PG_VERSION")).filter(existsSync);
  const dentro = onde(privada("Roaming")), fora = onde(APPDATA);
  return `banco no pacote: ${dentro.join() || "não"} | banco em %APPDATA% de verdade: ${fora.join() || "não"} | workspace: ${existsSync(join(WS, ".env")) ? WS : "?"}`;
});
await prova("AppData de fora: o que o app escreve em pasta que já existia", async () => {
  await inspetor(`const fs = nativo("fs"), d = process.env.APPDATA + "/SondaRevy"; fs.appendFileSync(d + "/antigo.txt", " + mudado pelo app"); fs.writeFileSync(d + "/novo.txt", "novo"); return true;`);
  return `antigo.txt de fora: "${readFileSync(join(sonda, "antigo.txt"), "utf8")}" | novo.txt de fora: ${existsSync(join(sonda, "novo.txt"))} | novo.txt no pacote: ${existsSync(privada("Roaming", "SondaRevy", "novo.txt"))}`;
});
await prova("iniciar com o Windows (setLoginItemSettings de hoje)", async () => {
  const dentro = await inspetor(`electron.app.setLoginItemSettings({ openAtLogin: true, args: ["--escondido"] }); return electron.app.getLoginItemSettings({ args: ["--escondido"] }).openAtLogin;`);
  const fora = ps(`(Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run').PSObject.Properties | Where-Object { $_.Value -like '*Revy*' } | ForEach-Object { $_.Name + ' = ' + $_.Value }`);
  assert.ok(fora, `o app diz ${dentro}, mas o Run de verdade do registro não tem nada: o Windows não vai abrir o app`);
  return `app diz ${dentro}; no registro de verdade: ${fora}`;
});
await prova("atualizador próprio quieto", async () => {
  await dormir(35_000);
  const log = [privada("Roaming", "Revy"), privada("Roaming", "revy-desktop")].map((d) => join(d, "logs", "revy.log")).filter(existsSync).map((f) => readFileSync(f, "utf8")).join("");
  assert.ok(!/atualiza/i.test(log), log.split("\n").filter((l) => /atualiza/i.test(l)).join(" / "));
  return "nenhuma linha de atualização no revy.log";
});
await prova("Sair desliga tudo (sem processo sobrando)", async () => { await fechar(); await dormir(5000); const s = doApp(); assert.equal(s.length, 0, s.map((p) => p.Name).join()); return "nenhum processo"; });
await prova("fecha e abre de novo com os dados", async () => { await abrir(); await noPainel(); return conferirDados(); });
await prova("atualiza para 0.4.1 com o app aberto, dados ficam", async () => {
  await navegador.close().catch(() => {});
  instalar("d.appx", "-ForceApplicationShutdown");
  assert.match(pacote.Version, /^0\.4\.1/);
  await dormir(5000);
  dizer(`processos depois da atualização: ${doApp().map((p) => p.Name).join() || "nenhum"}`);
  await abrir(); await noPainel();
  return `${pacote.Version}: ${await conferirDados()}`;
});
await foto("2-depois-de-atualizar");
mostrarLogs();
await fechar().catch(() => {});
for (const p of doApp()) try { process.kill(p.ProcessId); } catch { /* já saiu */ }
await prova("desinstalar: o que sobra", () => {
  const pasta = privada();
  ps("Get-AppxPackage -Name Revy.Teste | Remove-AppxPackage");
  return `pasta privada (banco, Claude Code) existe: ${existsSync(pasta)} | workspace em Documentos: ${existsSync(join(WS, ".env"))} | %APPDATA%\\Revy: ${existsSync(join(APPDATA, "Revy"))}`;
});

console.log("\n=== RESUMO ===");
for (const r of resultados) console.log(r.join(" | "));
writeFileSync(join(SAIDA, "resumo.json"), JSON.stringify(resultados, null, 2));
process.exit();
