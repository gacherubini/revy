#!/usr/bin/env node
// Who watches the gateway and timer, from outside both. Runs through the system scheduler
// (Scheduled Task, systemd or launchd), never through the timer: if the timer dies,
// this file notices. Does not call a model and does not read conversations.
//
// Checks:
//   - the gateway answers /readyz and nothing is on the `failing` list (a fallen message channel shows there);
//   - no agent started with a locked database (gateway log); if one did, restarts the gateway at once,
//     at most once every 30 minutes, and the notice only goes out if still locked on the next run;
//   - the timer passed the crons less than --timer-max-min minutes ago (default 40), and the slow run less than 45;
//   - the workspace disk has at least 2 GB available to a normal user;
//   - with BACKUP_DESTINO in the environment, the last backup (ops/operations/backup.mjs) is less than 36 hours old;
//   - with BRAIN_DB_URL (environment or .env), the brain database answers;
//   - config/cliente.json opens and no field fell back to the default for being invalid (with broken `repos` the lock on the
//     read-only repos turns off without telling anyone).
// A problem only becomes an alert on the second run in a row: the gateway is "not ready"
// for a few seconds when starting. While it lasts, one notice a day; when it goes, a "back" one.
//
// Usage:
//   node --env-file=.env ops/operations/watchdog.mjs           one check; exits with 2 if there is a problem
//   node --env-file=.env ops/operations/watchdog.mjs resumo    sends the day summary, with or without a problem
//   options: --raiz <dir>  --url <http://127.0.0.1:port>  --timer-max-min <n>
import { closeSync, existsSync, openSync, readFileSync, readSync, statfsSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { alertar } from "./alert.mjs";
import { configDoBackup, ultimoBackup } from "./backup.mjs";
import { abrir, migracoesPendentes, saude, urlDoBanco } from "../common/database.mjs";
import { pastaDeEstado, ultimaLenta, ultimaRodada } from "../approval/crons.mjs";
import { gravarAtomico } from "../common/util.mjs";
import { diaDe, lerErros } from "../common/errors.mjs";
import { medirProvedores, problemasDoProvedor } from "../agent/provider.mjs";
import { arquivoCronsLog } from "../common/paths.mjs";
import { reiniciar } from "./service.mjs";
import { raizDoWorkspace } from "../common/roots.mjs";
import { portaDoGateway } from "../common/ports.mjs";
import { avisoDoCliente, campoDeSeguranca, problemasDoCliente } from "../common/client.mjs";
import { fuso } from "../common/timezone.mjs";

// The heartbeat is written before the routines, and a routine may take 30 min (TEMPO_DA_ROTINA_S): 40 gives slack without hiding a dead timer.
const TIMER_MAX_PADRAO_MS = 40 * 60 * 1000;
const LENTA_MAX_MS = 45 * 60 * 1000;
const SEGUIDAS_PARA_ALERTAR = 2;
// If the gateway comes back locked right after restarting, do not loop: wait half an hour and the notice goes out.
const REINICIO_MIN_MS = 30 * 60 * 1000;
// The backup is nightly: 36 h gives half a day of slack before reporting the lost night.
const BACKUP_MAX_MS = 36 * 60 * 60 * 1000;
const DISK_MIN_BYTES = 2_000_000_000;
const DIA_MS = 24 * 60 * 60 * 1000;
const hora = (ms) => new Intl.DateTimeFormat("pt-BR", { timeZone: fuso(), day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(ms));

// OpenClaw sometimes starts with an agent database stuck ("prepared model runtime publication was
// superseded"): /readyz says ready, but every conversation of that person comes back refused until the next start.
// Only shows in the log. Reads the end of the log and looks only at the stretch since the last "--- <iso> gateway" mark of service.mjs.
const LOG_FIM_BYTES = 512 * 1024;
const TRAVADO = /degraded agentId=([a-z0-9_-]{1,40})|AgentDatabaseAdmissionError: Agent ([a-z0-9_-]{1,40}) /gi;
export function agentesTravados(raiz) {
  let texto;
  try {
    const arquivo = join(pastaDeEstado(raiz), "brain-servico-gateway.log");
    const tamanho = statSync(arquivo).size;
    const fd = openSync(arquivo, "r");
    try {
      const buf = Buffer.alloc(Math.min(tamanho, LOG_FIM_BYTES));
      readSync(fd, buf, 0, buf.length, tamanho - buf.length);
      texto = buf.toString("utf8");
    } finally { closeSync(fd); }
  } catch {
    return [];
  }
  let marca = 0;
  for (const m of texto.matchAll(/(?:^|\n)--- \S+ gateway\r?\n/g)) marca = m.index;
  const trecho = texto.slice(marca);
  return [...new Set([...trecho.matchAll(TRAVADO)].map((m) => (m[1] ?? m[2]).toLowerCase()))].sort();
}

// Returns the current problems, each with a stable key and fixed-text detail.
// true/false with the database configured; null without BRAIN_DB_URL (diagnostics points out the lack); the list of migrations that did not
// go in, when it answers without them. The timer migrates every minute and the alert waits two runs: pending here is one that failed.
async function bancoResponde(raiz, ambiente) {
  const endereco = urlDoBanco({ raiz, env: ambiente });
  if (!endereco) return null;
  const banco = abrir(endereco);
  try {
    if (!(await saude(banco))) return false;
    const faltam = await migracoesPendentes(banco);
    return faltam.length ? faltam : true;
  } finally { await banco.fechar().catch(() => {}); }
}

function availableDiskBytes(raiz, readDiskStats) {
  try {
    const { bavail, bsize } = readDiskStats(raiz);
    if (!Number.isFinite(bavail) || bavail < 0 || !Number.isFinite(bsize) || bsize <= 0) return null;
    const bytes = bavail * bsize;
    return Number.isFinite(bytes) ? bytes : null;
  } catch {
    return null;
  }
}

export async function verificar(opcoes) {
  return (await checkProblems(opcoes)).problemas;
}

async function checkProblems({ raiz, agora = Date.now(), buscar = fetch, url, timerMaxMs = TIMER_MAX_PADRAO_MS, ambiente = process.env, saudeDoBanco = () => bancoResponde(raiz, ambiente), readDiskStats = statfsSync }) {
  const problemas = [];
  const banco = await saudeDoBanco().catch(() => false);
  if (banco === false) problemas.push({ chave: "banco", detalhe: "banco fora do ar" });
  else if (Array.isArray(banco)) problemas.push({ chave: "banco:migracao", detalhe: `banco de pé, mas sem a atualização ${banco[0]}: conversas e aprovações não abrem` });
  try {
    const res = await buscar(`${url ?? `http://127.0.0.1:${portaDoGateway(ambiente)}`}/readyz`, { signal: AbortSignal.timeout(5000) });
    const corpo = await res.json();
    if (corpo.ready !== true) {
      // Only simple names leave here: the rest of the response does not go into the alert.
      const nomes = (Array.isArray(corpo.failing) ? corpo.failing : []).filter((n) => typeof n === "string" && /^[a-z0-9_-]{1,40}$/i.test(n));
      for (const n of nomes) problemas.push({ chave: `gateway:${n}`, detalhe: `gateway de pé, mas "${n}" está falhando` });
      if (!nomes.length) problemas.push({ chave: "gateway:nao-pronto", detalhe: "gateway de pé, mas não está pronto" });
    }
  } catch {
    problemas.push({ chave: "gateway", detalhe: "gateway não respondeu em /readyz" });
  }
  const travados = agentesTravados(raiz);
  if (travados.length) problemas.push({ chave: "gateway:agente-travado", detalhe: `gateway de pé, mas o banco de ${travados.join(", ")} está travado (as conversas deles são recusadas)`, agentes: travados });
  const batida = ultimaRodada(raiz);
  if (batida === null) problemas.push({ chave: "timer", detalhe: "timer nunca rodou nesta pasta" });
  else if (agora - batida > timerMaxMs) problemas.push({ chave: "timer", detalhe: `timer parado: última rodada em ${hora(batida)}` });
  // The slow run (git, search, permissions) runs every 15 minutes; without a mark, it has not been split yet.
  const lenta = ultimaLenta(raiz);
  if (lenta !== null && agora - lenta > LENTA_MAX_MS) problemas.push({ chave: "timer-lento", detalhe: `rodada lenta do timer parada: última em ${hora(lenta)}` });
  // Without BACKUP_DESTINO the backup was not asked for: diagnostics points out the lack, not the watchdog.
  const backup = configDoBackup(ambiente);
  if (backup) {
    try {
      const ultimo = ultimoBackup(backup.destino, backup.perfil);
      if (ultimo === null) problemas.push({ chave: "backup", detalhe: "backup: nenhum arquivo na pasta de destino" });
      else if (agora - ultimo > BACKUP_MAX_MS) problemas.push({ chave: "backup", detalhe: `backup atrasado: último em ${hora(ultimo)}` });
    } catch {
      // External disk off or cloud folder unmounted. The path does not go into the alert.
      problemas.push({ chave: "backup", detalhe: "backup: a pasta de destino não abre" });
    }
  }
  // Model provider (refused key, zero balance or below floor): only reads what
  // ops/agent/provider.mjs measured last. The run measures, at the end of this file.
  problemas.push(...problemasDoProvedor(raiz));
  problemas.push(...problemasDaConfig(raiz));
  const freeBytes = availableDiskBytes(raiz, readDiskStats);
  if (freeBytes !== null && freeBytes < DISK_MIN_BYTES) {
    problemas.push({ chave: "disk", detalhe: `O disco está quase cheio: ${(Math.floor(freeBytes / 1e8) / 10).toFixed(1)} GB livres.` });
  }
  return { problemas, diskReadingKnown: freeBytes !== null };
}

// One problem per config/cliente.json field that fell back to the default; the security ones (unreadable file, repos) first.
function problemasDaConfig(raiz) {
  let campos;
  try { campos = [...new Set(problemasDoCliente(raiz).map((p) => p.campo))]; } catch { return []; }
  campos.sort((a, b) => campoDeSeguranca(b) - campoDeSeguranca(a));
  return campos.map((campo) => ({ chave: `cliente:${campo}`, detalhe: avisoDoCliente(campo) }));
}

const arquivoDeEstado = (raiz) => join(pastaDeEstado(raiz), "brain-vigia-estado.json");

function lerEstado(raiz) {
  try {
    const arquivo = arquivoDeEstado(raiz);
    if (existsSync(arquivo)) {
      const e = JSON.parse(readFileSync(arquivo, "utf8"));
      return { seguidas: e.seguidas ?? {}, abertos: e.abertos ?? {}, ultimoReinicio: e.ultimoReinicio ?? null };
    }
  } catch {
    // truncated: restarts the count
  }
  return { seguidas: {}, abertos: {}, ultimoReinicio: null };
}

// A check with memory between runs. `opcoes` goes to verificar() and alertar().
// A stuck agent does not wait for the second run: the log is accurate and only a new start frees the database.
// `reiniciarGateway` is service.mjs's reiniciar() (systemd on Linux; where there is no restart, it throws and the notice stays); tests pass a fake.
export async function rodadaDoVigia({ raiz, agora = Date.now(), enviar, ambiente, reiniciarGateway = async () => reiniciar(["gateway"]), ...opcoes }) {
  const { problemas, diskReadingKnown } = await checkProblems({ raiz, agora, ambiente, ...opcoes });
  const estado = lerEstado(raiz);
  const emails = [];
  let reinicio = null;
  const travado = problemas.find((p) => p.chave === "gateway:agente-travado");
  if (travado && !(agora - (estado.ultimoReinicio ?? 0) < REINICIO_MIN_MS)) {
    let subiu = false;
    try { subiu = (await reiniciarGateway()).some((r) => r.nome === "gateway" && r.subiu); } catch { /* platform without restart or service not installed: the notice stays */ }
    estado.ultimoReinicio = agora;
    reinicio = { agentes: travado.agentes, subiu };
  }
  const seguidas = {};
  for (const p of problemas) {
    seguidas[p.chave] = (estado.seguidas[p.chave] ?? 0) + 1;
    if (seguidas[p.chave] < SEGUIDAS_PARA_ALERTAR) continue;
    estado.abertos[p.chave] ??= new Date(agora).toISOString();
    const r = await alertar(raiz, { chave: `vigia:${p.chave}`, assunto: p.detalhe, linhas: [p.detalhe, `Desde ${hora(Date.parse(estado.abertos[p.chave]))}.`, "Um aviso por dia enquanto durar."], agora, enviar, ambiente });
    emails.push({ chave: p.chave, resultado: r });
  }
  for (const chave of Object.keys(estado.abertos)) {
    if (problemas.some((p) => p.chave === chave)) continue;
    // An unreadable disk is not evidence that an open low-space problem recovered.
    if (chave === "disk" && !diskReadingKnown) continue;
    const desde = estado.abertos[chave];
    const label = chave === "disk" ? "disco" : chave;
    const r = await alertar(raiz, { chave: `vigia:${chave}:voltou:${desde}`, assunto: `voltou: ${label}`, linhas: [`${label} voltou ao normal.`, `Estava com problema desde ${hora(Date.parse(desde))}.`], agora, enviar, ambiente });
    emails.push({ chave, resultado: r, voltou: true });
    // If the alert failed, the back notice waits for the next run.
    if (r !== "falhou") delete estado.abertos[chave];
  }
  gravarAtomico(arquivoDeEstado(raiz), JSON.stringify({ seguidas, abertos: estado.abertos, ultimoReinicio: estado.ultimoReinicio ?? null }));
  return { problemas, emails, reinicio };
}

function linhasDoLog(raiz, desde) {
  try {
    return readFileSync(arquivoCronsLog(raiz), "utf8").split("\n").flatMap((l) => {
      try {
        const e = JSON.parse(l);
        return Date.parse(e.quando) >= desde ? [e] : [];
      } catch {
        return [];
      }
    });
  } catch {
    return [];
  }
}

// Only counts: no request, reply, recipient or error sentence goes into the summary.
export function montarResumo({ raiz, agora = Date.now(), problemas }) {
  const desde = agora - DIA_MS;
  const batida = ultimaRodada(raiz);
  const crons = linhasDoLog(raiz, desde).filter((e) => e.id);
  const meses = [...new Set([desde, agora].map((ms) => diaDe(ms).slice(0, 7)))];
  const erros = meses.flatMap((mes) => lerErros(raiz, { mes })).filter((e) => Date.parse(e.quando) >= desde);
  const porOrigem = {};
  for (const e of erros) porOrigem[e.origem] = (porOrigem[e.origem] ?? 0) + 1;
  return [
    problemas.length ? `PROBLEMAS AGORA: ${problemas.length}` : "Tudo de pé.",
    ...problemas.map((p) => `- ${p.detalhe}`),
    `Timer: ${batida === null ? "nunca rodou" : `última rodada em ${hora(batida)}`}.`,
    `Crons em 24 h: ${crons.filter((e) => e.entregue === true).length} entregues, ${crons.filter((e) => e.entregue === false && !e.erro).length} sem entrega, ${crons.filter((e) => e.erro).length} com erro.`,
    `Erros registrados em 24 h: ${erros.length}${erros.length ? ` (${Object.entries(porOrigem).map(([o, n]) => `${o} ${n}`).join(", ")})` : ""}.`,
    "Detalhe: node ops/common/errors.mjs listar e node ops/approval/crons.mjs log.",
  ];
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const arg = (nome) => {
    const i = process.argv.indexOf(nome);
    return i > 0 ? process.argv[i + 1] : undefined;
  };
  const raiz = resolve(arg("--raiz") ?? raizDoWorkspace());
  const opcoes = { raiz, url: arg("--url") };
  const minutos = Number(arg("--timer-max-min"));
  if (Number.isFinite(minutos) && minutos > 0) opcoes.timerMaxMs = minutos * 60 * 1000;

  if (process.argv[2] === "resumo") {
    const problemas = await verificar(opcoes);
    const linhas = montarResumo({ raiz, problemas });
    const r = await alertar(raiz, { chave: "resumo", assunto: problemas.length ? `resumo do dia: ${problemas.length} problema(s)` : "resumo do dia: tudo de pé", linhas });
    console.log(linhas.join("\n"));
    console.error(`alerta: ${r}`);
    process.exit(r === "enviado" || r === "repetido" ? 0 : 2);
  }
  // Before the check: each provider has its interval, so almost every run calls nobody.
  await medirProvedores({ raiz });
  const r = await rodadaDoVigia(opcoes);
  console.log(JSON.stringify(r));
  if (r.reinicio) console.error(`vigia: banco travado (${r.reinicio.agentes.join(", ")}); ${r.reinicio.subiu ? "reiniciou o gateway" : "não conseguiu reiniciar o gateway"}`);
  for (const p of r.problemas) console.error(`ALERTA vigia: ${p.detalhe}`);
  if (r.emails.some((e) => e.resultado === "sem-canal")) console.error("ALERTA vigia: nenhum canal de alerta configurado (TELEGRAM_* ou ALERTA_* no .env), o alerta ficou só aqui");
  process.exit(r.problemas.length ? 2 : 0);
}
