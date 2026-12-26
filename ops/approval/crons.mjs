#!/usr/bin/env node
// The approved crons (config/crons.json) and who runs them. Approval writes in
// ops/company/brain.mjs; this file validates the schedule, decides what is due and runs.
// It does not import ops/company/brain.mjs: brain is the one that imports this.
//
// Uso:
//   node ops/approval/crons.mjs listar | remover <id> | log [n]   [--raiz <dir>]
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { erro, gravarAtomico } from "../common/util.mjs";
import { REVY, lerAgentes, tipoDoAgente } from "../agent/agents.mjs";
import { registrarErro } from "../common/errors.mjs";
import { lerProjeto } from "../company/projects.mjs";
import { agenteVe } from "../company/agent-projects.mjs";
import { turnoTerminou } from "../company/lost-project.mjs";
import { arquivoCrons, arquivoCronsLog, arquivoPessoas } from "../common/paths.mjs";
import { registrarAviso } from "../operations/notices.mjs";
import { avisoDoAmbiente } from "../operations/agent-notice.mjs";
import { linkDoCard } from "../pipeline/notices.mjs";
import { raizDoWorkspace } from "../common/roots.mjs";
import { deslocamento, diaLocal, horaRepetida, instanteLocal, noFuso, fuso } from "../common/timezone.mjs";
import { locale, noIdiomaDe, tx, txFrase } from "../common/text.mjs";
import { OPEN_SOURCE } from "../open-source/config.mjs";

const JANELA_MAX_MS = 60 * 60 * 1000;
const NAO_RODOU = "não rodou, o servidor estava parado";
const NADA = "NADA A ENVIAR";
// Goes in front of every scheduled request. Without this the model answers "already logged, no reminder"
// instead of the sentinel, and the person would get a message every day (measured on 10 Oct 2026).
// But a reminder and a fixed message are not a check: on 11 Nov 2026 "send a message to the owner asking for
// example report X" became NADA A ENVIAR because the model took the "example X" for a placeholder. The routine
// was already approved by the owner: a request to send, remind or ask something is the message, always.
export const PREAMBULO = `[Execução agendada, aprovada pelo dono, sem ninguém do outro lado. Se existir skill para este pedido no SKILLS.md, abra e siga. Se o pedido é mandar, lembrar ou perguntar algo a alguém, a sua resposta é essa mensagem, escrita para quem vai ler, mesmo que o texto pareça um exemplo ou teste; nunca ${NADA}. Só quando o pedido é conferir algo e não há nada a avisar, responda exatamente ${NADA}. Não faça perguntas nem ofertas.]\n`;
// The lembretes skill writes the request as "Lembrete: <what>". If even so the model stays silent or answers the
// sentinel, the reminder goes out with the request text: a reminder that does not arrive is useless.
const eLembrete = (pedido) => /^(?:lembrete|reminder)\b/i.test(String(pedido).trim());
// A reminder with fixed minute, hour, day and month and any weekday is one-off ("in 3 minutes", "on the 12th at 8"):
// once delivered, it leaves the list. Before, it stayed and would fire again on the same day of the following year (VPS, 03/12/2026).
export const eDeUmaVez = (c) => {
  const campos = String(c.horario ?? "").trim().split(/\s+/);
  return eLembrete(c.pedido) && campos.length === 5 && campos.slice(0, 4).every((v) => /^\d+$/.test(v)) && campos[4] === "*";
};
// Turned off in the routines screen (piece 11): stays in the file and does not run. Without the field, on.
export const rotinaLigada = (c) => c?.ligada !== false;
// The routine as it is in the file now, or null if it left or was turned off: the run reads the list once and may take minutes, and
// meanwhile the person turns one off or deletes its agent.
export function rotinaAgora(raiz, id) {
  try { return lerCrons(raiz).find((c) => c.id === id && rotinaLigada(c)) ?? null; } catch { return null; }
}
// The last run of each cron, in words, from crons.log. Without this the agent said "it did not run" about a routine
// that ran and answered NADA A ENVIAR (11 Nov 2026), and proposed another in its place.
export function ultimasExecucoes(raiz) {
  const arq = arquivoCronsLog(raiz);
  if (!existsSync(arq)) return {};
  const ultimas = {};
  for (const l of readFileSync(arq, "utf8").split("\n").slice(-500)) {
    let x; try { x = JSON.parse(l); } catch { continue; }
    if (x?.id) ultimas[x.id] = x;
  }
  const hora = (iso) => new Date(iso).toLocaleString("pt-BR", { timeZone: fuso(), day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  return Object.fromEntries(Object.entries(ultimas).map(([id, x]) => [id,
    `${hora(x.quando)}, ${x.entregue ? "mensagem entregue" : x.erro ? `falhou (${x.erro})` : x.motivo === "nada a enviar" ? "rodou, mas não mandou nada (achou que não havia o que avisar)" : `nada entregue (${x.motivo ?? "sem motivo"})`}`]));
}
// Destinations of `enviaPara`: "rotinas" and "alertas" (topics of the Telegram group), "dono" (the owner's private chat) or the slug
// of the owner person, which becomes "dono". A phone number and a group JID (`...@g.us`) are not destinations: the channel is Telegram.
const ERRO_TELEFONE = 'destino de número de telefone ou de grupo não vale: use "rotinas", "alertas", "dono" ou o slug de uma pessoa';
export const eDestinoDeTelefone = (destino) => /@g\.us$/i.test(String(destino ?? "").trim()) || /^[+(]?\d[\d\s().-]{6,}$/.test(String(destino ?? "").trim());
export function exigirSemTelefone(destino) {
  if (eDestinoDeTelefone(destino)) throw new Error(ERRO_TELEFONE);
}
// The destinations that are group topics: no registered person with that name captures them.
export const DESTINOS_DE_TOPICO = ["rotinas", "alertas"];
// Returns the destination Telegram understands ("rotinas" | "alertas" | "dono") or throws with the cause.
export function validarDestino(destino, pessoas = {}) {
  exigirSemTelefone(destino);
  const d = String(destino ?? "").trim().toLowerCase();
  if (DESTINOS_DE_TOPICO.includes(d) || d === "dono") return d;
  const pessoa = d ? pessoas?.[d] : undefined;
  if (!pessoa) throw new Error(`destino "${String(destino ?? "").trim()}" desconhecido: use "rotinas", "alertas", "dono" ou o slug de uma pessoa cadastrada`);
  if (pessoa.dono) return "dono";
  throw new Error(`destino "${d}": o Telegram só entrega ao dono, "${d}" não é o dono`);
}
// How much a run spends on the gateway call before it stops starting crons: the rest waits for the next one.
export const ORCAMENTO_PADRAO_MS = 5 * 60 * 1000;
const ERRO_HORARIO = 'horário inválido: use os 5 campos do cron, por exemplo "0 8 * * 1-5"';
// minute, hour, day of month, month, day of week (0 and 7 are Sunday)
const FAIXAS = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 7]];

// The note that opens a project routine, in the same style as the dashboard note: the agent needs
// to know which project the task is from and where the instructions, files and memory are.
export function notaDoProjeto(p) {
  const skills = p.skills.length ? ` Skills do projeto: ${p.skills.map((s) => `\`${s}\``).join(", ")}. Quando o pedido tocar nelas, abra Skills/<nome>/SKILL.md na pasta do brain.` : "";
  return `[Rotina do projeto "${p.nome}" (Projects/${p.slug}/). Leia Projects/${p.slug}/INSTRUCOES.md e use os arquivos em Projects/${p.slug}/arquivos/.${skills} Fatos novos vão por brain__propor para Projects/${p.slug}/MEMORY.md.]`;
}

// The values of a field and whether it starts with `*` (classic cron treats `*/2` as a wildcard).
function lerCampo(texto, [min, max]) {
  const valores = new Set();
  for (const termo of texto.split(",")) {
    const m = /^(\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/.exec(termo);
    if (!m) throw new Error(ERRO_HORARIO);
    const [, base, de, ate, passo] = m;
    if (passo !== undefined && base !== "*" && ate === undefined) throw new Error(ERRO_HORARIO);
    const ini = base === "*" ? min : Number(de);
    const fim = base === "*" ? max : Number(ate ?? de);
    const salto = passo === undefined ? 1 : Number(passo);
    if (ini < min || fim > max || ini > fim || salto < 1) throw new Error(ERRO_HORARIO);
    for (let v = ini; v <= fim; v += salto) valores.add(v);
  }
  return { valores, curinga: texto.startsWith("*") };
}

function lerHorario(horario) {
  const campos = typeof horario === "string" ? horario.trim().split(/\s+/) : [];
  if (campos.length !== 5) throw new Error(ERRO_HORARIO);
  return { campos, lidos: campos.map((c, i) => lerCampo(c, FAIXAS[i])) };
}

export function validarHorario(horario) {
  return lerHorario(horario).campos.join(" ");
}

// The schedule in Portuguese, for whoever reads the dashboard: "De segunda a sexta, às 08:00", "a cada 30 minutos, das 09:00 às
// 18:30". What does not fit in a short sentence (step in the day, loose minutes over several hours) becomes HORARIO_PERSONALIZADO:
// the screen shows the sentence and keeps the raw cron in a tooltip (title), for whoever installed it.
export const HORARIO_PERSONALIZADO = "Horário personalizado";
const DIAS_SEMANA = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const emLista = (itens) => (itens.length < 2 ? itens.join("") : `${itens.slice(0, -1).join(", ")} e ${itens.at(-1)}`);
const ordenados = (campo) => [...campo.valores].sort((a, b) => a - b);
const seguidos = (v) => v.length >= 3 && v.every((x, i) => i === 0 || x === v[i - 1] + 1);
const doisDigitos = (n) => String(n).padStart(2, "0");

export function descreverHorario(horario) {
  let lidos, campos;
  try { ({ lidos, campos } = lerHorario(horario)); } catch { return "Horário inválido"; }
  const [min, hora, dia, mes, sem] = lidos;
  // A step in day, month or week ("*/2") does not fit in a short sentence.
  if (campos.slice(2).some((c) => c.includes("/"))) return HORARIO_PERSONALIZADO;
  const minutos = ordenados(min), horas = ordenados(hora);
  const semana = [...new Set(ordenados(sem).map((d) => d % 7))].sort((a, b) => a - b);
  const hm = (h, m) => `${doisDigitos(h)}:${doisDigitos(m)}`;
  // Hours of a single range ("9-18", or "8-18/2"): from the first to the last time it runs.
  const faixa = /^\d+-\d+(\/\d+)?$/.test(campos[1]) && horas.length >= 2;
  const daAte = (mIni, mFim) => `das ${hm(horas[0], mIni)} às ${hm(horas.at(-1), mFim)}`;
  const passoHora = /\/(\d+)$/.exec(campos[1])?.[1];

  const passoMin = campos[0].startsWith("*/") ? campos[0].slice(2) : null;
  const cadaMin = passoMin === "1" ? "a cada minuto" : `a cada ${passoMin} minutos`;
  const cadaHora = passoHora === "1" ? "de hora em hora" : `a cada ${passoHora} horas`;

  let quando;
  if (passoMin && campos[1] === "*") quando = cadaMin;
  else if (passoMin && faixa && !passoHora) quando = `${cadaMin}, ${daAte(minutos[0], minutos.at(-1))}`;
  else if (minutos.length !== 1) return HORARIO_PERSONALIZADO;
  else if (campos[1] === "*") quando = minutos[0] === 0 ? "de hora em hora" : `de hora em hora, aos ${doisDigitos(minutos[0])} minutos`;
  else if (passoHora && campos[1].startsWith("*")) quando = `${cadaHora}${minutos[0] ? `, aos ${doisDigitos(minutos[0])} minutos` : ""}`;
  else if (passoHora && faixa) quando = `${cadaHora}, ${daAte(minutos[0], minutos[0])}`;
  else if (horas.length <= 6) quando = `às ${emLista(horas.map((h) => hm(h, minutos[0])))}`;
  else if (faixa) quando = `de hora em hora, ${daAte(minutos[0], minutos[0])}`;
  else return HORARIO_PERSONALIZADO;

  const nomeDia = (d) => (d === 1 ? "1º" : String(d));
  const meses = mes.curinga ? "" : ` de ${emLista(ordenados(mes).map((m) => MESES[m - 1]))}`;
  const naSemana = seguidos(semana) ? `de ${DIAS_SEMANA[semana[0]]} a ${DIAS_SEMANA[semana.at(-1)]}`
    : semana.length === 1 ? `${semana[0] === 0 || semana[0] === 6 ? "todo" : "toda"} ${DIAS_SEMANA[semana[0]]}`
    : emLista(semana.map((d) => DIAS_SEMANA[d]));
  const noMes = `${ordenados(dia).length === 1 ? "dia" : "dias"} ${emLista(ordenados(dia).map(nomeDia))}${meses || " de todo mês"}`;

  let dias;
  if (dia.curinga && sem.curinga) dias = mes.curinga ? "todo dia" : `todo dia${meses}`;
  else if (dia.curinga) dias = `${naSemana}${meses}`;
  else if (sem.curinga) dias = noMes;
  else dias = `${noMes} e ${naSemana}`; // cron joins the two with "or": runs on either
  return `${dias[0].toUpperCase()}${dias.slice(1)}, ${quando}`;
}

const FORMATO = noFuso("en-US", { hourCycle: "h23", minute: "numeric", hour: "numeric", day: "numeric", month: "numeric", weekday: "short" });
const SEMANA = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function casaCampos([min, hora, dia, mes, sem], { minuto, horas, diaDoMes, mesDoAno, diaSemana }) {
  const noDia = dia.valores.has(diaDoMes);
  const naSemana = sem.valores.has(diaSemana) || (diaSemana === 0 && sem.valores.has(7));
  const diaOk = !dia.curinga && !sem.curinga ? noDia || naSemana : noDia && naSemana;
  return min.valores.has(minuto) && hora.valores.has(horas) && mes.valores.has(mesDoAno) && diaOk;
}
// `parede`: the local clock written as if it were UTC.
const casaNaParede = (lidos, parede) => {
  const p = new Date(parede);
  return casaCampos(lidos, { minuto: p.getUTCMinutes(), horas: p.getUTCHours(), diaDoMes: p.getUTCDate(), mesDoAno: p.getUTCMonth() + 1, diaSemana: p.getUTCDay() });
};
// When daylight saving starts the skipped hour does not exist: its routine runs in the first minute that exists after, this `t`.
// Outside the change `antes` and `depois` are equal and the math does nothing.
function casaPulada(lidos, t, antes, depois) {
  for (let p = t + antes; p < t + depois; p += 60_000) if (casaNaParede(lidos, p)) return true;
  return false;
}

export function casa(horario, data) {
  const p = Object.fromEntries(FORMATO.formatToParts(data).map((x) => [x.type, x.value]));
  const { lidos } = lerHorario(horario);
  if (casaCampos(lidos, { minuto: Number(p.minute), horas: Number(p.hour), diaDoMes: Number(p.day), mesDoAno: Number(p.month), diaSemana: SEMANA[p.weekday] })) return true;
  // The change always falls on an hour or half hour: the other minutes have nothing to look at.
  if (Number(p.minute) % 30) return false;
  const t = Math.floor(data.getTime() / 60_000) * 60_000;
  return casaPulada(lidos, t, deslocamento(t - 60_000), deslocamento(t));
}

// Each minute of the local day containing `agora` at which the schedule matches, in order.
// The offset is read every half hour, which is where daylight saving changes. The test compares with casa(), which uses Intl.
export function execucoesDoDia(horario, agora) {
  const { lidos } = lerHorario(horario);
  const inicio = instanteLocal(diaLocal(agora));
  const fim = instanteLocal(diaLocal(inicio + 36 * 3_600_000));
  const lista = [];
  let desloc = 0, repetida = false;
  for (let t = inicio; t < fim; t += 60000) {
    let antes = desloc;
    if ((t - inicio) % 1_800_000 === 0) { antes = deslocamento(t - 60_000); desloc = deslocamento(t); repetida = horaRepetida(t); }
    if (repetida) continue;
    if (casaNaParede(lidos, t + desloc) || casaPulada(lidos, t, antes, desloc)) lista.push(new Date(t).toISOString());
  }
  return lista;
}

// Crons with at least one matching minute in (desde, ate], each once. Window of at most 60 minutes.
export function devidos(crons, desde, ate) {
  const inicio = Math.max(desde, ate - JANELA_MAX_MS);
  const minutos = [];
  for (let t = (Math.floor(inicio / 60000) + 1) * 60000; t <= ate; t += 60000) if (!horaRepetida(t)) minutos.push(new Date(t));
  return crons.filter((c) => minutos.some((m) => casa(c.horario, m)));
}

// The last time of the routine in (desde, ate] that passed without anyone running, or null. Looks at most one week back.
const PERDIDA_MAX_MS = 7 * 24 * 3600_000;
function ultimaPerdida(c, desde, ate) {
  const inicio = Math.max(desde, ate - PERDIDA_MAX_MS);
  for (let dia = instanteLocal(diaLocal(ate), "12:00"); dia > inicio - 24 * 3600_000; dia -= 24 * 3600_000) {
    const vez = execucoesDoDia(c.horario, dia).map(Date.parse).findLast((t) => t > inicio && t <= ate);
    if (vez) return vez;
  }
  return null;
}
const quandoEra = (ms) => new Date(ms).toLocaleString(locale(), { timeZone: fuso(), day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

// The routine's agent (optional field): without it, or with "revy", the routine belongs to the person's Revy. Only the owner has agents,
// and the agent must be in config/agentes.json. Returns the id (or undefined, for Revy) or throws 400.
export function validarAgenteDaRotina(raiz, agente, pessoa) {
  if (agente === undefined || agente === null || agente === REVY) return undefined;
  if (typeof agente !== "string") throw erro(400, "agente da rotina inválido: use o id de um agente");
  let existe = false, fechado = false;
  try { const agentes = lerAgentes(raiz); existe = Object.hasOwn(agentes, agente); fechado = existe && tipoDoAgente(agentes[agente]) === OPEN_SOURCE; } catch { /* broken registry: fail closed */ }
  if (!existe) throw erro(400, `agente da rotina desconhecido: ${agente}`);
  if (fechado) throw erro(400, "o agente de código aberto não tem rotina: ele já olha o repositório sozinho");
  if (!eDono(raiz, pessoa)) throw erro(400, "só o dono tem agentes: a rotina de outra pessoa roda na Revy dela");
  return agente;
}

// A routine born in the task chat only reads (`soLe`), and the one that guarantees it is the dashboard turn (site/server/claude-code.mjs). The gateway and the
// event executor give a terminal: in it, they run nothing.
export const SO_LE_NO_PAINEL = "ela só pode ler, e fora da conversa do agente dela isso não se garante";

// The agent the routine actually runs on: its own, if it still exists, otherwise Revy. `perdido` says its agent vanished.
export function agenteDaRotina(raiz, cron) {
  if (cron?.agente === undefined || cron.agente === null || cron.agente === REVY) return { agente: REVY, perdido: false };
  try { return { agente: validarAgenteDaRotina(raiz, cron.agente, cron.pessoa) ?? REVY, perdido: false }; } catch { return { agente: REVY, perdido: true }; }
}

// The routine's project, or null: vanished, archived, or its agent does not see it (the same as not existing).
export function projetoDaRotina(raiz, cron) {
  if (!cron?.projeto) return null;
  try { const p = lerProjeto(raiz, cron.projeto); return p && agenteVe(raiz, agenteDaRotina(raiz, cron).agente, `Projects/${p.slug}`) ? p : null; } catch { return null; }
}

// Validates a routine's agent fields on creation and returns the routine without `agente` when it is Revy.
export function validarCron(raiz, cron) {
  const { agente, ...resto } = cron;
  const valido = validarAgenteDaRotina(raiz, agente, cron.pessoa);
  return valido === undefined ? resto : { ...resto, agente: valido };
}

export function lerCrons(raiz) {
  const arquivo = arquivoCrons(raiz);
  if (!existsSync(arquivo)) return [];
  let lista;
  try {
    lista = JSON.parse(readFileSync(arquivo, "utf8"));
  } catch {
    throw new Error("config/crons.json corrompido");
  }
  if (!Array.isArray(lista)) throw new Error("config/crons.json corrompido");
  // An entry that is not an object (a `null` put by hand) is not a cron.
  return lista.filter((c) => c && typeof c === "object" && !Array.isArray(c));
}

export function removerCron(raiz, id) {
  const lista = lerCrons(raiz);
  if (!lista.some((c) => c.id === id)) throw new Error(`cron ${id} não existe`);
  gravarAtomico(arquivoCrons(raiz), JSON.stringify(lista.filter((c) => c.id !== id), null, 2) + "\n");
}

// Tolerant to how the model writes the sentinel: backticks, asterisks, quotes, final period, case.
export function eNada(texto) {
  const sem = (t) => t.replace(/^[\s`*"']+|[\s`*"']+$/g, "");
  return sem(sem(texto).replace(/\.$/, "")).toUpperCase() === NADA;
}

// The state lives in the git-dir, outside what is versioned, like brain-sync-estado.json. Outside a repository there is nowhere to keep it: throws.
// Where the local state lives that goes neither to git nor within the agents' reach: the .git folder.
export function pastaDeEstado(raiz) {
  return resolve(raiz, execFileSync("git", ["rev-parse", "--git-dir"], { cwd: raiz, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim());
}

function arquivoDeEstado(raiz) {
  return join(pastaDeEstado(raiz), "brain-crons-estado.json");
}

// The timer's slow run (ops/operations/timer.mjs) has its own heartbeat: the crons one comes from the fast run.
const arquivoDaLenta = (raiz) => join(pastaDeEstado(raiz), "brain-timer-lenta.json");
export function marcarLenta(raiz, agora = Date.now()) {
  try { gravarAtomico(arquivoDaLenta(raiz), JSON.stringify({ ultimaRodada: agora })); } catch { /* the watch warns if it stops */ }
}
export function ultimaLenta(raiz) {
  try {
    const n = JSON.parse(readFileSync(arquivoDaLenta(raiz), "utf8")).ultimaRodada;
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

// When the timer last went through the crons, in ms. It is the heartbeat ops/operations/watchdog.mjs checks.
export function ultimaRodada(raiz) {
  try {
    const n = JSON.parse(readFileSync(arquivoDeEstado(raiz), "utf8")).ultimaRodada;
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

// Same criterion as ehDono (ops/company/brain.mjs), which this module cannot import.
function eDono(raiz, pessoa) {
  try {
    const registro = JSON.parse(readFileSync(arquivoPessoas(raiz), "utf8"));
    return Object.hasOwn(registro, pessoa) && registro[pessoa]?.dono === true;
  } catch {
    return false;
  }
}

// Delivery of a routine's reply, the same for time and event ones: empty text and NADA A ENVIAR do not go out;
// the rest goes to `enviaPara` (or to the requester) and, once delivered, also to the owner's bell. Only this code chooses the destination.
// `conversa` (optional): the conversation the routine opened in the dashboard. The bell gets the button to it and the message, the link
// (only with PAINEL_DOMINIO, which is the outside address).
// `avisar` (ops/operations/agent-notice.mjs): the reply that went out also becomes push for the requester, with the routine agent's name.
export async function entregarResposta({ raiz, c, texto, enviar, registrar, falhas, anotar, agora, conversa = null, env = process.env, avisar = avisoDoAmbiente(raiz, { env }) }) {
  const link = conversa ? `/conversa?abrir=${encodeURIComponent(conversa)}` : null;
  const deFora = conversa ? linkDoCard(conversa, env) : null;
  const destinos = c.enviaPara?.length ? c.enviaPara : [c.pessoa];
  const entregas = [];
  if (!texto.trim()) {
    registrar({ id: c.id, pessoa: c.pessoa, entregue: false, motivo: "resposta vazia" });
  } else if (eNada(texto)) {
    registrar({ id: c.id, pessoa: c.pessoa, entregue: false, motivo: "nada a enviar" });
  } else {
    for (const destino of destinos) {
      try {
        if (!enviar) {
          registrar({ id: c.id, pessoa: c.pessoa, destino, entregue: false, motivo: "sem canal de entrega" });
        } else {
          await enviar(destino, deFora ? `${texto}\n\n${noIdiomaDe(destino, () => tx`Abrir a conversa no painel: ${deFora}`)}` : texto);
          registrar({ id: c.id, pessoa: c.pessoa, destino, entregue: true });
          entregas.push(destino);
        }
      } catch (err) {
        registrar({ id: c.id, pessoa: c.pessoa, destino, entregue: false, erro: "entrega falhou" });
        falhas.push({ id: c.id, destino, erro: err.message, causa: "entrega falhou" });
        anotar(c, "entrega falhou");
      }
    }
  }
  // The dashboard bell keeps the result (and the reminder) besides the channel that delivered. The bell is the owner's:
  // another person's routine does not go in, otherwise their result would show up for the owner.
  if (entregas.length && eDono(raiz, c.pessoa)) registrarAviso(raiz, { tipo: eLembrete(c.pedido) ? "lembrete" : "rotina", titulo: c.nome || c.pedido, texto, agora, link });
  // Push, like any agent's: the requester's "Notify me" decides (routine result only on "Everything"). The text does not go.
  if (avisar && texto.trim() && !eNada(texto)) {
    // Without a name, the push does not take the request to the lock screen: it only says "Reminder" or "Routine finished".
    const nome = String(c.nome ?? "").replace(/\s+/g, " ").trim();
    const titulo = noIdiomaDe(c.pessoa, () => (nome ? (eLembrete(c.pedido) ? tx`Lembrete: ${nome}` : tx`A rotina terminou: ${nome}`) : tx(eLembrete(c.pedido) ? "Lembrete" : "Rotina terminou")));
    try { await avisar({ pessoa: c.pessoa, agente: c.agente ?? null, evento: "rotina", titulo, conversa, link }); } catch { /* cortesia */ }
  }
  return { entregas };
}

// The one who delivers is this executor, and only to `enviaPara` (or to the requester, if empty). The agent has no
// message tool and this code reads no destination from anywhere else, not even from the reply.
// `cadastrada(pessoa)` says whether the person is still in the registry: a removed one has no profile to run.
// `orcamentoMs` limits the wall-clock time (`relogio`) spent in the run: once the budget is spent, no new cron
// starts. Those that did not start are kept in the state (`adiados`, by id) and open the next run's queue.
// `rotinas` (optional, ops/approval/routines.mjs): `marcar(sessao, c)` before calling the gateway, so the hook knows
// the session belongs to this routine, and `encerrar(sessao, c)` after, which takes care of what was skipped.
// `chat` (optional, chatDasRotinas from ops/routines/in-chat.mjs): every time routine becomes a new conversation in the dashboard (Revy's
// too). An agent that only runs on Claude Code (Prospecting) does not go through the gateway: it goes to the dashboard queue, which runs it
// in the conversation.
export async function rodarDevidos({ raiz, agora = Date.now(), perguntar, enviar, cadastrada, orcamentoMs = ORCAMENTO_PADRAO_MS, relogio = Date.now, rotinas, chat }) {
  const estado = arquivoDeEstado(raiz);
  let anterior;
  let pendentes = [], cortada = null;
  try {
    const lido = JSON.parse(readFileSync(estado, "utf8"));
    anterior = lido.ultimaRodada;
    if (Array.isArray(lido.adiados)) pendentes = lido.adiados;
    if (typeof lido.emCurso === "string") cortada = lido.emCurso;
  } catch {
    // Without a file or truncated (power cut): counts as a first run.
  }
  // Saved before running: a slow or broken cron does not repeat in the next run. And saved again for each one that
  // starts, with the missing ones (`adiados`) and the one in flight (`emCurso`): if the run dies midway, the next knows of both.
  const anotarEstado = (faltam = [], emCurso) => gravarAtomico(estado, JSON.stringify({ ultimaRodada: agora, ...(faltam.length && { adiados: faltam }), ...(emCurso && { emCurso }) }));
  const rodados = [];
  const falhas = [];
  if (!Number.isFinite(anterior)) { anotarEstado(); return { rodados, falhas, adiados: 0 }; }

  const registrar = (linha) => { mkdirSync(dirname(arquivoCronsLog(raiz)), { recursive: true }); appendFileSync(arquivoCronsLog(raiz), JSON.stringify({ quando: new Date(agora).toISOString(), ...linha }) + "\n"); };
  // A cron failure also goes to the error log (ops/common/errors.mjs); "nothing to send" and "no channel" are not errors.
  const anotar = (c, erro) => registrarErro(raiz, { pessoa: /^[a-z][a-z0-9-]*$/.test(c.pessoa) ? c.pessoa : null, origem: "cron", tipo: "cron", frase: erro, agora });
  // An invalid schedule (old or hand-edited entry) fails only that cron.
  const lista = [];
  // A trigger routine has no time: the timer's rotinas-evento step runs it.
  let existentes;
  try { existentes = lerCrons(raiz); } catch (err) { anotarEstado(pendentes, cortada); throw err; }
  const todos = existentes.filter(rotinaLigada).filter((c) => !c.gatilho);
  // The previous run's postponed ones go first; whatever also matched in the new window runs only once.
  lista.push(...todos.filter((c) => pendentes.includes(c.id)));
  const perdidas = [];
  for (const c of todos) {
    if (pendentes.includes(c.id)) continue;
    try {
      // Never runs a minute before its own approval.
      const desde = Math.max(anterior, Date.parse(c.aprovadoEm) || 0);
      lista.push(...devidos([c], desde, agora));
      // Stopped for more than an hour: what passed the window does not run late, but the owner gets to know.
      const vez = desde < agora - JANELA_MAX_MS ? ultimaPerdida(c, desde, agora - JANELA_MAX_MS) : null;
      if (vez) perdidas.push({ c, vez });
    } catch (err) {
      registrar({ id: c.id, pessoa: c.pessoa, erro: "horário inválido" });
      falhas.push({ id: c.id, erro: err.message, causa: "horário inválido" });
      anotar(c, "horário inválido");
    }
  }
  anotarEstado(lista.map((c) => c.id));
  // The one in flight when the previous run died may already have sent a message or changed something: it does not run again by itself.
  const parada = existentes.find((c) => c.id === cortada);
  if (parada) {
    registrar({ id: parada.id, pessoa: parada.pessoa, erro: "parou no meio", quando: new Date(anterior).toISOString() });
    falhas.push({ id: parada.id, erro: "a rodada morreu com ela no ar", causa: "parou no meio" });
    anotar(parada, "parou no meio");
    registrarAviso(raiz, { tipo: "alerta", titulo: parada.nome || parada.pedido, texto: tx`A rotina "${parada.nome || parada.pedido}" parou no meio, porque o servidor reiniciou. Ela não rodou de novo: veja se o que ela ia fazer ficou pronto.`, agora });
  }
  // `quando` is the time it missed: the screen joins by id and time, and the same routine may well run in this run.
  for (const { c, vez } of perdidas) {
    registrar({ id: c.id, pessoa: c.pessoa, erro: NAO_RODOU, quando: new Date(vez).toISOString() });
    falhas.push({ id: c.id, erro: NAO_RODOU, causa: NAO_RODOU });
    anotar(c, NAO_RODOU);
  }
  if (perdidas.length) {
    const quais = perdidas.map(({ c, vez }) => `"${c.nome || c.pedido.slice(0, 40)}" (${quandoEra(vez)})`).join(", ");
    registrarAviso(raiz, { tipo: "alerta", titulo: tx("Rotinas que não rodaram"), texto: tx`O servidor ficou parado na hora destas rotinas: ${quais}. Elas não rodam atrasadas. Se ainda precisar, peça na conversa.`, agora });
  }
  if (lista.length && typeof cadastrada !== "function") throw new Error("rodarDevidos: falta cadastrada(pessoa)");
  const inicio = relogio();
  const adiados = [];
  for (const [i, { id }] of lista.entries()) {
    if (relogio() - inicio >= orcamentoMs) {
      adiados.push(id);
      continue;
    }
    const c = rotinaAgora(raiz, id);
    if (!c) continue;
    anotarEstado(lista.slice(i + 1).map((x) => x.id), id);
    if (!cadastrada(c.pessoa)) {
      registrar({ id: c.id, pessoa: c.pessoa, erro: "pessoa não cadastrada" });
      falhas.push({ id: c.id, erro: "pessoa não cadastrada", causa: "pessoa removida" });
      anotar(c, "pessoa removida");
      continue;
    }
    // Project routine: the project may have been archived since approval. Without it,
    // the request makes no sense; fixed failure, like the others, and the cron does not run.
    let nota = "";
    if (c.projeto) {
      const projeto = projetoDaRotina(raiz, c);
      if (!projeto) {
        registrar({ id: c.id, pessoa: c.pessoa, erro: "projeto não encontrado" });
        falhas.push({ id: c.id, erro: "projeto não encontrado", causa: "projeto não encontrado" });
        anotar(c, "projeto não encontrado");
        continue;
      }
      nota = `${notaDoProjeto(projeto)}\n`;
    }
    // Routine of a deleted agent (or unreadable registry): runs on the person's Revy and the owner gets to know.
    const { agente, perdido } = agenteDaRotina(raiz, c), noPainel = Boolean(chat) && agente !== REVY && !perdido && chat.rodaNoPainel(c);
    if (c.soLe === true && !noPainel) {
      registrar({ id: c.id, pessoa: c.pessoa, erro: SO_LE_NO_PAINEL });
      falhas.push({ id: c.id, erro: SO_LE_NO_PAINEL, causa: SO_LE_NO_PAINEL });
      anotar(c, SO_LE_NO_PAINEL);
      registrarAviso(raiz, { tipo: "alerta", titulo: c.nome || c.pedido, texto: tx`A rotina "${c.nome || c.pedido}" não rodou: ${txFrase(SO_LE_NO_PAINEL)}.`, agora });
      continue;
    }
    if (perdido) {
      registrarAviso(raiz, { tipo: "alerta", titulo: c.nome || c.pedido, texto: tx`A rotina "${c.nome || c.pedido}" era do agente ${c.agente}, que não existe mais. Ela rodou com a Revy.`, agora });
    }
    if (noPainel) {
      try {
        const conversa = await chat.enfileirar(c, { agora });
        registrar({ id: c.id, pessoa: c.pessoa, conversa, noPainel: true });
        rodados.push({ id: c.id, pessoa: c.pessoa, entregues: [], conversa });
      } catch (err) {
        registrar({ id: c.id, pessoa: c.pessoa, erro: "conversa da rotina não abriu" });
        falhas.push({ id: c.id, erro: err.message, causa: "conversa da rotina não abriu" });
        anotar(c, "conversa da rotina não abriu");
      }
      continue;
    }
    const sessao = randomUUID(), comecou = Date.now();
    try {
      await rotinas?.marcar(sessao, c);
      let texto = String(await perguntar(c.pessoa, PREAMBULO + nota + c.pedido, sessao, agente).finally(() => turnoTerminou(raiz, agente, sessao, comecou)));
      if (eLembrete(c.pedido) && (!texto.trim() || eNada(texto))) texto = c.pedido.trim();
      // Every run becomes a conversation in the dashboard, with its session: on the routine's agent, or on Revy (no agent, or agent
      // deleted). Failing here does not hold up delivery.
      let conversa = null;
      if (chat) {
        try { conversa = await chat.registrar(perdido ? { ...c, agente: undefined } : c, { conversa: sessao, texto, agora }); } catch { conversa = null; }
      }
      const { entregas } = await entregarResposta({ raiz, c, texto, enviar, registrar, falhas, anotar, agora, conversa });
      rodados.push({ id: c.id, pessoa: c.pessoa, entregues: entregas });
      if (entregas.length && eDeUmaVez(c)) {
        try {
          removerCron(raiz, c.id);
        } catch (err) {
          falhas.push({ id: c.id, erro: err.message, causa: "lembrete entregue não saiu da lista" });
        }
      }
    } catch (err) {
      // A timeout is not a gateway outage: the owner reads in the dashboard what actually happened.
      const causa = /^passou do tempo/.test(err?.message ?? "") ? "passou do tempo e foi cortada" : "consulta ao gateway falhou";
      registrar({ id: c.id, pessoa: c.pessoa, erro: causa });
      await rotinaSemGateway({ raiz, pessoa: c.pessoa, agente, sessao, desde: comecou, rotina: c.id, erro: err?.message });
      falhas.push({ id: c.id, erro: err.message, causa });
      anotar(c, causa);
    }
    // What the routine skipped becomes a question to the person; failing here does not undo the run.
    try {
      await rotinas?.encerrar(sessao, c);
    } catch (err) {
      falhas.push({ id: c.id, erro: err.message, causa: "aviso da rotina falhou" });
    }
  }
  if (adiados.length) registrar({ adiados });
  anotarEstado(adiados);
  return { rodados, falhas, adiados: adiados.length };
}

// The routine the gateway never managed to open also has a row on the Monitor screen. Loaded only here: that module imports the one importing this.
export const rotinaSemGateway = (dados) => import("../observability/gateway-turns.mjs").then((m) => m.registrarSemGateway(dados)).catch(() => false);

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const i = args.indexOf("--raiz");
  const raiz = resolve(i >= 0 ? args[i + 1] : raizDoWorkspace());
  if (i >= 0) args.splice(i, 2);
  const [comando, arg] = args;
  try {
    if (comando === "listar") {
      for (const c of lerCrons(raiz)) console.log([c.id, c.horario ?? "evento", c.pessoa, c.enviaPara?.length ? c.enviaPara.join(",") : c.pessoa, c.pedido, ...(c.ligada === false ? ["desligada"] : [])].join("\t"));
    } else if (comando === "remover" && arg) {
      removerCron(raiz, arg);
      console.log(`cron ${arg} removido`);
    } else if (comando === "log") {
      const arq = arquivoCronsLog(raiz);
      const linhas = existsSync(arq) ? readFileSync(arq, "utf8").split("\n").filter(Boolean) : [];
      for (const l of linhas.slice(-(Number(arg) || 20))) console.log(l);
    } else {
      console.error("uso: crons.mjs listar | remover <id> | log [n]  [--raiz <dir>]");
      process.exit(1);
    }
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}
