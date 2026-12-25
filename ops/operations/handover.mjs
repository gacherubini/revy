// Moves an installation made before the English names to the new addresses, without anyone running a command.
// Everything here (and ops/operacao/servico.mjs, ops/docker/atualizar.sh, the postinstall) goes away in a later change.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { pastaDeEstado } from "../approval/crons.mjs";
import { lerCliente } from "../common/client.mjs";
import { lerInstalacao, raizDoMotor } from "../common/roots.mjs";
import { dormirParado, gravarAtomico } from "../common/util.mjs";
import { pegarTrava } from "../company/git-sync.mjs";
import { arquivoDoMarcador, painelOcupado } from "./busy.mjs";
import { EM_UTF8, SERVICOS, bootstrapTeimoso, executarDeVerdade } from "./service.mjs";

// ---- the old files, while old processes live ----
const SO_NO_ANTIGO = "site/servidor/server.mjs";
// What a running service reads: code, screens and templates.
const DE_QUEM_RODA = /^(ops|site|vendor|modelos)\/(?!.*\.test\.mjs$)/;
const INICIO = "# brain-passagem: old names, for a day", FIM = "# /brain-passagem";
export const PRAZO_MS = 24 * 60 * 60 * 1000;

function gitEm(motor) {
  return (args, { input, env } = {}) => {
    const r = spawnSync("git", args, { cwd: motor, input, env: { ...process.env, ...env }, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, windowsHide: true });
    return { ok: r.status === 0, texto: r.stdout ?? "" };
  };
}
const lista = (r) => r.texto.split("\0").filter(Boolean);
const caminhoDoGit = (motor, git, nome) => resolve(motor, git(["rev-parse", "--git-path", nome]).texto.trim());

// Without the block of a previous handover; with `arquivos`, with a new one.
function escreverIgnorados(arquivo, arquivos = []) {
  let texto = "";
  try { texto = readFileSync(arquivo, "utf8"); } catch { /* no exclude file yet */ }
  const i = texto.indexOf(INICIO), f = texto.indexOf(FIM);
  if (i >= 0 && f > i) texto = texto.slice(0, i) + texto.slice(f + FIM.length + 1);
  if (arquivos.length) texto += `${texto && !texto.endsWith("\n") ? "\n" : ""}${INICIO}\n${arquivos.map((a) => `/${a.replace(/[\\*?[\]]/g, "\\$&")}`).join("\n")}\n${FIM}\n`;
  mkdirSync(dirname(arquivo), { recursive: true });
  gravarAtomico(arquivo, texto);
}

// Puts back, out of git's sight, the files of the last commit with the old names. Returns how many.
export function trazerArquivosAntigos(motor, { agora = Date.now() } = {}) {
  const git = gitEm(motor);
  const de = git(["log", "-g", "--format=%H", "-n", "200", "HEAD"]).texto.split("\n").filter(Boolean).find((sha) => git(["cat-file", "-e", `${sha}:${SO_NO_ANTIGO}`]).ok);
  const atuais = new Set(lista(git(["ls-files", "-z"])));
  if (!de || atuais.has(SO_NO_ANTIGO)) return 0;
  const arquivos = lista(git(["ls-tree", "-r", "-z", "--name-only", de])).filter((a) => DE_QUEM_RODA.test(a) && !atuais.has(a));
  // Marker and ignore first: cut midway, the cleanup still knows what is ours and the deploy does not take it for a local change.
  gravarAtomico(caminhoDoGit(motor, git, "brain-passagem.json"), JSON.stringify({ desde: agora, arquivos }));
  escreverIgnorados(caminhoDoGit(motor, git, "info/exclude"), arquivos);
  const indice = caminhoDoGit(motor, git, "brain-passagem.index"), env = { GIT_INDEX_FILE: indice };
  try {
    if (!git(["read-tree", de], { env }).ok) throw new Error(`não li os arquivos de ${de.slice(0, 7)}`);
    git(["checkout-index", "-q", "-z", "--stdin"], { env, input: arquivos.map((a) => `${a}\0`).join("") });
  } finally {
    rmSync(indice, { force: true });
  }
  return arquivos.length;
}

// The local update already in memory runs `npm ci` with the new code on disk and still has old files to read (the migrations).
export function trazerNaAtualizacao({ motor = raizDoMotor() } = {}) {
  return lerInstalacao({ motor })?.atualizando === true ? trazerArquivosAntigos(motor) : 0;
}

// Deletes them a day later: no run or restart wait lasts that long. Only what git does not track. Returns whether it cleaned.
export function limparArquivosAntigos(motor, { agora = Date.now() } = {}) {
  const git = gitEm(motor);
  const marca = caminhoDoGit(motor, git, "brain-passagem.json");
  let dado;
  try { dado = JSON.parse(readFileSync(marca, "utf8")); } catch { return false; }
  if (agora - dado.desde < PRAZO_MS) return false;
  const atuais = new Set(lista(git(["ls-files", "-z"])));
  for (const a of dado.arquivos.filter((a) => !atuais.has(a))) {
    rmSync(join(motor, a), { force: true });
    for (let pasta = dirname(a); pasta !== "."; pasta = dirname(pasta)) {
      try { rmdirSync(join(motor, pasta)); } catch { break; } // not empty yet
    }
  }
  escreverIgnorados(caminhoDoGit(motor, git, "info/exclude"));
  rmSync(marca, { force: true });
  return true;
}

// ---- the registered services ----
const VELHO = /ops([\\/])operacao\1servico\.mjs/g;
const paraONovo = (texto) => texto.replace(VELHO, "ops$1operations$1service.mjs");
const eVelho = (texto) => paraONovo(texto) !== texto;
// `vigia-resumo` is how macOS calls the daily summary. The timer, which is running this, goes last.
const NOMES = [...Object.keys(SERVICOS).filter((n) => n !== "timer"), "vigia-resumo", "timer"];

// The registered files (unit or plist) that still point to the old address.
function arquivosVelhos(pasta, prefixo, extensao) {
  return NOMES.map((nome) => ({ nome, rotulo: prefixo + nome, arquivo: join(pasta, `${prefixo}${nome}.${extensao}`) })).filter((a) => existsSync(a.arquivo))
    .map((a) => ({ ...a, texto: readFileSync(a.arquivo, "utf8") })).filter((a) => eVelho(a.texto));
}

const exigir = (r, oque) => { if (r.status !== 0) throw new Error(`${oque} (código ${r.status}): ${(r.stderr ?? "").trim()}`); };

function passarLinux({ prefixo, casa, executar }) {
  // With the automatic deploy on, it generates the units again and restarts, with its own wait.
  if (executar("systemctl", ["--user", "is-active", "--quiet", `${prefixo}deploy.timer`]).status === 0) return "deploy";
  const velhos = arquivosVelhos(join(casa, ".config", "systemd", "user"), prefixo, "service");
  if (!velhos.length) return "nada";
  for (const { arquivo, texto } of velhos) gravarAtomico(arquivo, paraONovo(texto));
  exigir(executar("systemctl", ["--user", "daemon-reload"]), "systemctl daemon-reload");
  // The update restarts the gateway and dashboard, not these: they would go on with the old code after its files are gone.
  for (const nome of ["whatsapp-pessoal", "prospeccao"]) executar("systemctl", ["--user", "try-restart", `${prefixo}${nome}.service`]);
  return "passou";
}

// The task as it is, with only the address changed: schedule, user and on/off stay.
function passarWindows({ prefixo, executar }) {
  const script = `${EM_UTF8}Get-ScheduledTask | Where-Object { $_.TaskPath -eq '\\' -and $_.TaskName -like '${prefixo}*' } | ForEach-Object { [pscustomobject]@{ nome = $_.TaskName; xml = [string](Export-ScheduledTask -TaskName $_.TaskName -TaskPath $_.TaskPath) } } | ConvertTo-Json -Compress`;
  const r = executar("powershell", ["-NoProfile", "-NonInteractive", "-Command", script]);
  exigir(r, "não li as tarefas agendadas");
  const porNome = new Map([JSON.parse((r.stdout ?? "").trim() || "[]")].flat().map((t) => [t.nome, t.xml]));
  const velhas = NOMES.map((n) => prefixo + n).filter((n) => eVelho(porNome.get(n) ?? ""));
  if (!velhas.length) return "nada";
  const pasta = mkdtempSync(join(tmpdir(), "brain-passagem-"));
  try {
    for (const nome of velhas) {
      const arquivo = join(pasta, `${nome}.xml`);
      writeFileSync(arquivo, "\ufeff" + paraONovo(porNome.get(nome)), "utf16le");
      exigir(executar("schtasks", ["/Create", "/TN", nome, "/XML", arquivo, "/F"]), `schtasks recusou ${nome}`);
    }
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
  return "passou";
}

// launchd only takes a new plist by unloading the service, which kills it: a run in progress is left for the next minute.
const RODADAS = ["timer-lento", "vigia", "vigia-resumo", "resumo", "backup"];
// The timer is the one that calls this: it only goes when nothing else is left, and from another process (`solto`), since unloading it kills this one.
function passarMac({ raiz, prefixo, casa, uid, executar, dormir, solto }) {
  const dominio = `gui/${uid}`;
  const velhos = arquivosVelhos(join(casa, "Library", "LaunchAgents"), prefixo, "plist");
  if (!velhos.length) return "nada";
  let faltou = false;
  for (const { nome, rotulo, arquivo, texto } of velhos.filter((v) => solto || v.nome !== "timer")) {
    const rodando = () => /\bstate = running\b/.test(executar("launchctl", ["print", `${dominio}/${rotulo}`]).stdout ?? "");
    if (RODADAS.includes(nome) ? rodando() : painelOcupado(arquivoDoMarcador(pastaDeEstado(raiz))).ocupado) { faltou = true; continue; }
    gravarAtomico(arquivo, paraONovo(texto));
    executar("launchctl", ["bootout", `${dominio}/${rotulo}`]);
    if (bootstrapTeimoso(["bootstrap", dominio, arquivo], { executar, dormir }).status === 0) continue;
    gravarAtomico(arquivo, texto); // the next minute tries again
    faltou = true;
  }
  if (faltou) return "falta";
  return solto || velhos.at(-1).nome !== "timer" ? "passou" : "solta";
}

// Points the services registered at the old address to the new one. "solta": the caller should end now, the macOS timer is being
// loaded again. Whoever is midway through an update, or in the desktop app or container, is left alone.
export function passarServicos({ raiz, motor = raizDoMotor(), plataforma = process.platform, casa = homedir(), uid = process.getuid?.() ?? 501, agora = Date.now(), executar = executarDeVerdade, dormir = dormirParado, ambiente = process.env, solto = false, soltar = soltarProcesso }) {
  if (ambiente.BRAIN_SUPERVISOR || lerInstalacao({ motor })?.atualizando === true) return "nada";
  const { prefixoUnits, rotuloMac } = lerCliente(raiz);
  const trava = join(pastaDeEstado(raiz), "brain-passagem.lock");
  if (!pegarTrava(trava, agora)) return "ocupado";
  let r;
  try {
    r = plataforma === "win32" ? passarWindows({ prefixo: prefixoUnits, executar })
      : plataforma === "darwin" ? passarMac({ raiz, prefixo: rotuloMac, casa, uid, executar, dormir, solto })
      : passarLinux({ prefixo: prefixoUnits, casa, executar });
  } finally {
    rmSync(trava, { force: true });
  }
  if (r === "solta") soltar(raiz);
  return r;
}

const soltarProcesso = (raiz) => spawn(process.execPath, [fileURLToPath(import.meta.url), raiz], { detached: true, stdio: "ignore" }).unref();

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) passarServicos({ raiz: resolve(process.argv[2]), solto: true });
