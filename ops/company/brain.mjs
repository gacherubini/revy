// The brain folder seen by an agent: reading of what is shared and a
// proposal queue in place of writing. The agent has no write in this folder; what
// it proposes only goes into the file after the owner's "yes" (approve).
// The queue lives in the database (ops/company/queue.mjs): propose, approve, refuse and expire are asynchronous.
//
// The caller decides the person: the MCP server passes the one from its environment, never an
// argument coming from the model.
//
//   node ops/company/brain.mjs fila
//   node ops/company/brain.mjs aprovar <id> --por <person> [--sem-sync]
//   node ops/company/brain.mjs recusar <id> --por <person> [--motivo "..."]
import { createHash, randomBytes } from "node:crypto";
import { diferenca } from "../common/diff.mjs";
import { linhasDoCaso, linhasDosCasos } from "../common/model-queue.mjs";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, posix, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { EXT_PROJETO, MAX_REFERENCIA, adicionarArquivo, filtrarLinks, lerProjeto, podeVer } from "./projects.mjs";
import { exigirSemTelefone, lerCrons, validarAgenteDaRotina, validarHorario } from "../approval/crons.mjs";
import { INVISIVEL, soVisivel, temInvisivel } from "../common/invisible.mjs";
import { gravarAtomico } from "../common/util.mjs";
import { lerAgentes, REVY, tipoDoAgente } from "../agent/agents.mjs";
import { moduloLigado } from "../common/client.mjs";
import { descreverEntrega, descreverExecutor, descreverGatilho, executorDe, validarEntrega, validarExecutor, validarGatilho } from "../routines/event.mjs";
import { acharSegredos, sync } from "./git-sync.mjs";
import { bancoPreguicoso, urlDoBanco } from "../common/database.mjs";
import { naTabela } from "../approval/autonomy-database.mjs";
import { rotinaDeOutroLigado } from "../approval/others-autonomy.mjs";
import { criarFila, filaEmMemoria } from "./queue.mjs";
import { riscosDaRotina, validarAcoes, versaoDaRotina } from "../approval/routines.mjs";
import { registrarSinal } from "./signals.mjs";
import { anotarRecusaDeSkill } from "./preferences.mjs";
import { chatLigado } from "../pipeline/tasks-tools.mjs";
import { ehDesenvolvedor } from "../people/person.mjs";
import { comConf, ehMemoria, gravarFato, removerLinha, renovarLinha, vencidos } from "./memory.mjs";
import { TIPOS, UNICOS, escreverFato, lerFato } from "./facts.mjs";
import { memoriaProjetosLigada } from "./project-memory.mjs";
import { doAgenteNoPedido, restritoNoPedido, veNoPedido } from "./agent-projects.mjs";
import { PESSOA_COLETA } from "../people/person-base.mjs";
import { NIVEIS, NOME_ACAO, NOME_SKILL, comScriptDeclarado, validarCasos, rodarCasos, registrarAprovacao } from "../skills/scripts.mjs";
import { checarProposta, chamarRevisor } from "../skills/scripts-check.mjs";
import { MARCADOR_VAZIO, revisarSkill, problemasDaSkill, temSecao, validarCasoRegressao } from "../skills/skills.mjs";
import { arquivoDoMotor, indiceDeSkills, itensDoMotor, origemDaSkill, pastaSoComLog, skillsDoMotor, SO_DO_WORKSPACE, trazerDoMotor } from "../skills/engine-skills.mjs";
import { paradas, repetidas } from "./cleanup.mjs";
import { indexar } from "./indexes.mjs";
import { relativo, arquivoCrons, arquivoPessoas, PASTAS_INTERNAS } from "../common/paths.mjs";
import { raizDoWorkspace } from "../common/roots.mjs";
import { fuso } from "../common/timezone.mjs";

// What an agent reaches. Private area, queue, secrets and code stay out
// by not being here, and not by a list of what is forbidden.
const PASTAS = ["Spaces", "Projects", "Resources", "Skills", "Archives"];
const ARQUIVO_DE_RAIZ = /^[A-Z][A-Z_]*\.md$/;
const PRAZO_MS = 72 * 60 * 60 * 1000;
export const MAX_PENDENTES = 10;
const MAX_TEXTO = 500;
const MAX_QUANDO = 200;
const MAX_CONTEUDO = 8000;
const MAX_EDICAO = 32768;
const MAX_LINHAS_RASCUNHO = 80;
const MAX_DESTINOS = 10;
const MAX_DESTINO = 80;
const MAX_NOME_CRON = 60;
// CR, LF, ESC and the like: in the owner's draft, a sequence of these can hide or swap the destination.
// Includes the text direction controls (U+202A-202E, U+2066-2069), which swap the order of what is read.
const CONTROLE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;
// The same, but lets LF and TAB pass: a skill's content has several lines.
const CONTROLE_MENOS_QUEBRA = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;
const CONTROLE_GLOBAL = new RegExp(CONTROLE.source, "g");
const MAX_NOME_SKILL = 64;
const SLUG = /^[a-z][a-z0-9-]*$/;

// Every text an agent proposes and the owner reads in the draft goes through here: a
// new proposal type does not forget to refuse controls. `campo` goes into the message.
function exigirSemControle(valor, campo, { multilinha = false } = {}) {
  if ((multilinha ? CONTROLE_MENOS_QUEBRA : CONTROLE).test(valor)) {
    throw new Error(`${campo}: ${multilinha ? "sem caracteres de controle (só quebra de linha e tab)" : "uma linha só, sem caracteres de controle"}`);
  }
}

function recusa() {
  return new Error("fora do alcance");
}

// On Windows, "pasta::$INDEX_ALLOCATION", "arquivo::$DATA", "pasta." and "pasta " open the same item as "pasta" and
// escape a filter comparing the name. A real name never has ":" nor ends in a dot or space.
// Only applies with per-project memory on (project-memory.mjs); off, the filter is the previous one.
const NOME_ESTRANHO = /[:<>"|?*]|[. ]$/;

function relativoPermitido(rel, raiz) {
  const partes = rel.split("/");
  if (partes.some((p) => NOME_ESTRANHO.test(p) && memoriaProjetosLigada(raiz))) return false;
  if (PASTAS_INTERNAS.includes(partes[0])) return false;
  if (partes.some((p) => !p || p.startsWith("."))) return false;
  return partes.length === 1 ? ARQUIVO_DE_RAIZ.test(partes[0]) || PASTAS.includes(partes[0]) : PASTAS.includes(partes[0]);
}

// Returns { rel, abs } of an allowed path, or throws. Checks twice: the
// requested path and, if it exists, the real path, so a link cannot serve as a shortcut.
// `total` (only the fact collection, via propor with alcanceTotal) skips podeVer: the rest of the rules stay.
// `motor` (only on reading) lets the file of an engine skill count when the workspace has no SKILL.md of it.
function resolver(raiz, pessoa, caminho, { total = false, motor = false } = {}) {
  exigirPessoa(pessoa);
  if (typeof caminho !== "string") throw recusa();
  let limpo = caminho.trim().replaceAll("\\", "/");
  // A leading slash is the model's way of saying "from the root"; two is a network path and stays refused.
  if (/^\/(?!\/)/.test(limpo) && memoriaProjetosLigada(raiz)) limpo = limpo.slice(1);
  if (!limpo || CONTROLE.test(limpo) || limpo.startsWith("/") || /^[A-Za-z]:/.test(limpo)) throw recusa();
  const rel = posix.normalize(limpo).replace(/\/$/, "");
  if (rel.startsWith("..") || !relativoPermitido(rel, raiz)) throw recusa();
  // A project the agent does not see answers like one that does not exist, and not even the name leaks.
  if (!total && !veNoPedido(raiz, rel)) throw new Error(`não existe: ${rel}`);
  if (!total && !podeVer(raiz, pessoa, rel)) throw recusa();
  const doMotor = motor ? arquivoDoMotor(raiz, rel) : null;
  if (doMotor) return { rel, abs: doMotor, doMotor: true };
  const abs = join(raiz, rel);
  if (existsSync(abs)) {
    // `.native` returns the canonical disk name: Windows' 8.3 alias ("PROJET~1") becomes the real name.
    const real = relative(realpathSync.native(raiz), realpathSync.native(abs)).split(sep).join("/");
    if (real.startsWith("..") || !relativoPermitido(real, raiz) || (!total && !podeVer(raiz, pessoa, real))) throw recusa();
  }
  return { rel, abs };
}

// Case-insensitively: on a disk that does not distinguish it (Windows, Mac), `_INDICE.md` opens the same file.
const ehIndice = (rel) => /(^|\/)_indice\.md$/i.test(rel);
// Whoever reads the index without the lines of some projects does not write it: they would write the file without them.
const indicePartido = (raiz, rel) => ehIndice(rel) && restritoNoPedido(raiz);

// Absolute path of a brain folder file, with the same rules as `ler`.
export function caminhoDaEmpresa(raiz, pessoa, caminho) {
  const { rel, abs } = resolver(raiz, pessoa, caminho, { motor: true });
  if (!existsSync(abs) || !statSync(abs).isFile()) throw new Error(`não existe: ${rel}`);
  return abs;
}

export function ler(raiz, pessoa, caminho) {
  const { rel, abs } = resolver(raiz, pessoa, caminho, { motor: true });
  if (!existsSync(abs) || !statSync(abs).isFile()) throw new Error(`não existe: ${rel}`);
  const texto = textoDe(raiz, pessoa, abs);
  return rel === "SKILLS.md" ? indiceDeSkills(raiz, texto) : texto;
}

// Text of a company file; a _indice.md comes out without the lines of others' projects.
export function textoDe(raiz, pessoa, abs) {
  const texto = readFileSync(abs, "utf8");
  if (!ehIndice(abs.split(sep).join("/"))) return texto;
  const rel = relative(realpathSync(raiz), realpathSync(dirname(abs))).split(sep).join("/");
  return filtrarLinks(raiz, pessoa, rel, texto);
}

export function listar(raiz, pessoa, pasta = "") {
  exigirPessoa(pessoa);
  if (!pasta || pasta === "." || pasta === "/") {
    const itens = readdirSync(raiz).filter((n) => relativoPermitido(n, raiz));
    const linhas = itens.map((n) => (statSync(join(raiz, n)).isDirectory() ? `${n}/` : n));
    if (!itens.includes("Skills") && skillsDoMotor(raiz).length) linhas.push("Skills/");
    return linhas.sort().join("\n");
  }
  const { rel, abs } = resolver(raiz, pessoa, pasta);
  // Workspace folder with only LOGS.md/LEARNINGS.md of an engine skill that is not visible (module off): it is not a skill.
  const soLog = (n) => rel === "Skills" && pastaSoComLog(raiz, n) && origemDaSkill(raiz, n) === null;
  const doMotor = itensDoMotor(raiz, rel);
  if (doMotor && !existsSync(join(abs, "_indice.md"))) {
    const doWorkspace = existsSync(abs) && statSync(abs).isDirectory() ? readdirSync(abs).filter((n) => !n.startsWith(".") && !soLog(n)) : [];
    return [...new Set([...doWorkspace, ...doMotor])].filter((n) => podeVer(raiz, pessoa, `${rel}/${n}`)).sort().join("\n");
  }
  if (!existsSync(abs) || !statSync(abs).isDirectory()) throw new Error(`não existe: ${rel}`);
  const indice = join(abs, "_indice.md");
  if (existsSync(indice)) {
    // Index with only the header (newly created folder): says it is empty, instead of returning the template text and the
    // model thinking the listing failed. Only with per-project memory on.
    if (memoriaProjetosLigada(raiz) && !/^\s*[-*] /m.test(readFileSync(indice, "utf8"))) return "(vazia: nenhum item guardado nesta pasta)";
    return textoDe(raiz, pessoa, indice);
  }
  return readdirSync(abs).filter((n) => !n.startsWith(".") && !soLog(n) && podeVer(raiz, pessoa, `${rel}/${n}`)).sort().join("\n");
}

// ---------------------------------------------------------------------------
// Proposal queue
// ---------------------------------------------------------------------------
// One queue per root, opened on first use. Tests swap it for filaEmMemoria() with usarFila.
const filas = new Map();
export function usarFila(raiz, fila) { filas.set(resolve(raiz), fila); }
// Without a configured database there is no queue: the timer skips its steps instead of alerting every run.
export function temFila(raiz) {
  return filas.has(resolve(raiz)) || Boolean(urlDoBanco({ raiz }));
}
const bancos = new Map();
function bancoDe(raiz) {
  const chave = resolve(raiz);
  if (!bancos.has(chave)) bancos.set(chave, bancoPreguicoso({ raiz }));
  return bancos.get(chave);
}
export function filaDe(raiz) {
  const chave = resolve(raiz);
  if (!filas.has(chave)) filas.set(chave, criarFila(bancoDe(raiz)));
  return filas.get(chave);
}

function exigirPessoa(pessoa) {
  if (typeof pessoa !== "string" || !SLUG.test(pessoa)) throw new Error("pessoa inválida");
}

function dataDe(agora) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: fuso() }).format(new Date(agora));
}

function palavras(texto) {
  const semAcento = texto.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "");
  return new Set(semAcento.match(/[a-z0-9]{4,}/g) ?? []);
}

// Destination lines speaking of the same subject, for the owner to see the conflict.
function parecidas(conteudo, texto) {
  const alvo = palavras(texto);
  return conteudo.split(/\r?\n/).filter((l) => {
    if (!l.startsWith("- ")) return false;
    const comuns = [...palavras(l.replace(/\(via @[^)]*\)|\(conf\. [\d-]+\)/g, ""))].filter((p) => alvo.has(p));
    return comuns.length >= 2;
  });
}

export async function pendentes(raiz) {
  return filaDe(raiz).pendentes();
}

function exigirSemSegredo(...textos) {
  if (textos.some((t) => acharSegredos(t).length)) throw new Error("parece conter segredo: não entra em arquivo");
}

// `ignorar`: the proposal the new one will replace takes no slot.
async function exigirVaga(raiz, pessoa, ignorar = null, { naConversa = false } = {}) {
  if ((await pendentes(raiz)).filter((p) => p.pessoa === pessoa && p.id !== ignorar).length >= MAX_PENDENTES) {
    throw new Error(naConversa && ehDono(raiz, pessoa)
      ? `pendentes demais: você já tem ${MAX_PENDENTES} propostas esperando aprovação; aprove ou recuse alguma antes de propor outra`
      : "pendentes demais esperando o dono: aguarde uma resposta antes de propor outra");
  }
}

function novoId(agora) {
  return `${agora.toString(36)}-${randomBytes(3).toString("hex")}`;
}

// The proposal only exists after saved in the database: the caller answers "sent" only if this returns.
function gravarPendente(raiz, proposta) {
  return filaDe(raiz).inserir(proposta);
}

// `prova` (optional, from the nightly reflection): the question that went wrong and a piece of the wrong answer.
// Once the correction is approved, it becomes a case in config/evals-aprendizado.json: the same question does not repeat the error.
const MAX_PROVA = 300;
function validarProva(prova) {
  if (prova === undefined || prova === null) return null;
  const { pergunta, erro } = prova ?? {};
  if (typeof pergunta !== "string" || typeof erro !== "string" || !pergunta.trim() || !erro.trim() || pergunta.length > MAX_PROVA || erro.length > MAX_PROVA) throw new Error(`prova: { pergunta, erro }, cada um com até ${MAX_PROVA} caracteres`);
  exigirSemControle(pergunta.trim(), "a prova"); exigirSemControle(erro.trim(), "a prova");
  exigirSemSegredo(pergunta, erro);
  return { pergunta: pergunta.trim(), erro: erro.trim() };
}

const CASOS_APRENDIDOS = "config/evals-aprendizado.json";
const escaparRegex = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function gravarProva(raiz, proposta, agora) {
  const arquivo = join(raiz, CASOS_APRENDIDOS);
  let casos = [];
  try { casos = JSON.parse(readFileSync(arquivo, "utf8")); } catch { /* first case */ }
  casos.push({ grupo: "aprendizado", nome: `correção ${proposta.id}: ${proposta.prova.pergunta.slice(0, 60)}`, perfil: "evadmin", pergunta: proposta.prova.pergunta, espera: { naoCitar: [escaparRegex(proposta.prova.erro)] }, aprovadoEm: new Date(agora).toISOString() });
  mkdirSync(dirname(arquivo), { recursive: true });
  gravarAtomico(arquivo, JSON.stringify(casos, null, 2) + "\n");
  return CASOS_APRENDIDOS;
}

const semAcento = (t) => t.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
export const precisaSim = (tipo, nivel) => nivel === "fora" || ["contato", "contrato", "regra"].includes(tipo);
export function nivelDaFonte(raiz, fonte) {
  let cfg = {};
  try { cfg = JSON.parse(readFileSync(join(raiz, "config/fontes-nivel.json"), "utf8")); } catch { /* without config: all off */ }
  const chave = semAcento(String(fonte ?? "").trim().split(/\s+/)[0]);
  return Object.hasOwn(cfg, chave) ? cfg[chave] : "fora";
}

// `link`, `conferido`, `substitui` and `alcanceTotal` belong to the fact collection (person "coleta", which collaborates on no
// project); the agent MCP does not pass them on. `alcanceTotal` only skips podeVer, and approval respects it.
export async function propor(raiz, { pessoa, caminho, texto, tipo, ate, fonte, link, conferido = true, substitui, alcanceTotal = false, prova, caso, agora = Date.now() }) {
  exigirPessoa(pessoa);
  // Only the collection reaches a closed project: from anyone else the flag is ignored (the person goes through the usual podeVer).
  const total = alcanceTotal === true && pessoa === PESSOA_COLETA;
  const { rel, abs } = resolver(raiz, pessoa, caminho, { total, motor: true });
  if (!rel.endsWith(".md") || (existsSync(abs) && !statSync(abs).isFile()) || indicePartido(raiz, rel)) throw recusa();
  if (typeof texto !== "string" || !texto.trim()) throw new Error("texto vazio");
  // Before any regex: the cleanup below sweeps the whole text, and a text of hundreds of KB froze the process.
  if (texto.length > MAX_TEXTO * 4 && memoriaProjetosLigada(raiz)) throw new Error(`texto longo demais (máximo ${MAX_TEXTO} caracteres)`);
  exigirSemControle(texto.trim(), "a proposta");
  // The fact, the skill and the edit come out without what the screen does not show: what is saved is what the owner reads.
  texto = soVisivel(texto);
  if (!texto.trim()) throw new Error("texto vazio");
  // The model sometimes sends the ready line ("- 2026-11-09 [decisão · x]: sentence (via @ana)"); the tool already adds date,
  // label and author, so I remove what it repeated. A loose date at the start may be the fact itself: only goes if it came
  // with a label or with "(via @...)". Only with per-project memory on.
  const bruto = texto.trim().replace(/^-\s*/, "");
  const jaMontada = memoriaProjetosLigada(raiz) && (/^\d{4}-\d{2}-\d{2}\s*\[[^\]\n]*\]\s*:/.test(bruto) || /\(via @[^)\n]*\)\s*(?:\(conf\. [^)\n]*\)\s*)?$/.test(bruto));
  const limpo = (jaMontada
    ? bruto.replace(/^\d{4}-\d{2}-\d{2}(?:\s*\[[^\]\n]*\])?\s*:\s+/, "").replace(/(?:\s*\((?:via @[^)\n]*|conf\. \d{4}-\d{2}-\d{2})\))+\s*$/, "").trim()
    : bruto) || bruto;
  if (limpo.length > MAX_TEXTO) throw new Error(`texto longo demais (máximo ${MAX_TEXTO} caracteres)`);
  exigirSemSegredo(limpo);
  const skill = rel.match(/^Skills\/([a-z0-9-]+)\/SKILL\.md$/)?.[1];
  if (skill) {
    if (!caso) throw new Error("correção de skill precisa de um caso de regressão em `caso`");
    const v = validarCasoRegressao(caso, skill);
    if (!v.ok) throw new Error(`caso inválido: ${v.erros.join("; ")}`);
    caso = { ...caso, regressao: true };
    exigirSemSegredo(JSON.stringify(caso));
  } else if (caso) {
    throw new Error("caso só vale para Skills/<nome>/SKILL.md");
  }
  // A loose line in an engine skill file would create in the workspace a file with only it (a SKILL.md like that
  // would hide the engine's). Only LOGS.md and LEARNINGS.md, which are always the workspace's, receive a line.
  const daSkill = rel.match(/^Skills\/([a-z0-9-]+)\/(.+)$/);
  if (!caso && daSkill && origemDaSkill(raiz, daSkill[1]) === "motor" && !SO_DO_WORKSPACE.includes(daSkill[2])) throw recusa();
  if (tipo !== undefined && !TIPOS.includes(tipo)) throw new Error(`tipo inválido: use ${TIPOS.join(", ")}`);
  if (ate !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(ate)) throw new Error("ate no formato AAAA-MM-DD");
  if (fonte !== undefined && (typeof fonte !== "string" || fonte.length > 200)) throw new Error("fonte: texto curto (até 200 caracteres)");
  if (fonte !== undefined) { exigirSemControle(String(fonte), "a fonte"); fonte = soVisivel(fonte); exigirSemSegredo(fonte); if (/[\[\]]| · /.test(fonte)) throw new Error("fonte sem colchetes nem ·"); }
  if (link !== undefined && (typeof link !== "string" || link.length > 500 || !/^https:\/\/[^\s[\]]+$/.test(link))) throw new Error("link: endereço https sem espaços nem colchetes");
  if (substitui !== undefined) { if (typeof substitui !== "string" || !substitui.trim() || substitui.length > 800) throw new Error("substitui: a linha do fato substituído"); exigirSemControle(substitui, "substitui"); exigirSemSegredo(substitui); }
  const comProva = validarProva(prova);
  await exigirVaga(raiz, pessoa);

  const linha = tipo
    ? escreverFato({ data: dataDe(agora), tipo, ate: ate ?? null, fonte: fonte?.trim() || null, link: link ?? null, conferido: conferido !== false, substituido: null, resolvido: null, texto: limpo, autor: pessoa, conf: null })
    // A MEMORY.md type-less fact is born confirmed today: "(conf. YYYY-MM-DD)" (ops/company/memory.mjs).
    : ((l) => (ehMemoria(rel) ? comConf(l, dataDe(agora)) : l))(`- ${dataDe(agora)}: ${limpo} (via @${pessoa})`);
  const proposta = {
    id: novoId(agora),
    pessoa,
    caminho: rel,
    linha,
    ...(tipo ? { tipoFato: tipo } : {}),
    ...(substitui ? { substitui } : {}),
    ...(total ? { alcanceTotal: true } : {}),
    existentes: existsSync(abs) ? parecidas(textoDe(raiz, pessoa, abs), limpo) : [],
    ...(comProva ? { prova: comProva } : {}),
    ...(caso ? { caso } : {}),
    criadaEm: new Date(agora).toISOString(),
    estado: "pendente",
  };
  await gravarPendente(raiz, proposta);
  return proposta;
}

// A whole skill: the file and the row in the SKILLS.md table only go in on approval.
// In the gateway each profile sees the tool with its own name (`brain_ana__propor`). What goes into a
// file everyone reads takes the common name, otherwise a skill written by one only works for them.
const nomeComumDasTools = (texto) => texto.replace(/\bbrain_[a-z0-9-]+__/g, "brain__");

export async function proporSkill(raiz, { pessoa, nome, quando, conteudo, casos, agora = Date.now(), chamarModelo, semParecer = false, conversa = null, sessao = null }) {
  exigirPessoa(pessoa);
  if (!SLUG.test(nome ?? "")) throw new Error("nome inválido: use letras minúsculas, números e hífen");
  if (nome.length > MAX_NOME_SKILL) throw new Error(`nome longo demais (máximo ${MAX_NOME_SKILL} caracteres)`);
  if (origemDaSkill(raiz, nome) === "motor") throw new Error(`já existe a skill ${nome} (vem do motor: para mudar, proponha uma edição de Skills/${nome}/SKILL.md)`);
  if (existsSync(join(raiz, "Skills", nome)) && !pastaSoComLog(raiz, nome)) throw new Error(`já existe a skill ${nome}`);
  // An adjustment request in the same conversation, by the same person, replaces the pending one; any other case refuses.
  // The old one only leaves the queue after the new one is saved: if review or insert fail, it stays there.
  const repetida = (await pendentes(raiz)).find((p) => p.tipo === "skill" && p.nome === nome);
  const anterior = repetida && conversa && repetida.pessoa === pessoa && repetida.conversa === conversa ? repetida : null;
  if (repetida && !anterior) throw new Error(`já há proposta pendente para a skill ${nome}`);
  if (typeof quando !== "string" || !quando.trim()) throw new Error("quando vazio");
  if (typeof conteudo === "string") conteudo = nomeComumDasTools(conteudo);
  exigirSemControle(quando.trim(), "quando");
  const q = nomeComumDasTools(soVisivel(quando).trim());
  if (!q) throw new Error("quando vazio");
  if (q.includes("|")) throw new Error("quando é uma linha só, sem |");
  if (q.length > MAX_QUANDO) throw new Error(`quando longo demais (máximo ${MAX_QUANDO} caracteres)`);
  if (typeof conteudo !== "string" || !conteudo.trim()) throw new Error("conteúdo vazio");
  exigirSemControle(conteudo, "conteúdo", { multilinha: true });
  conteudo = soVisivel(conteudo);
  if (conteudo.length > MAX_CONTEUDO) throw new Error(`conteúdo longo demais (máximo ${MAX_CONTEUDO} caracteres)`);
  exigirSemSegredo(q, conteudo, JSON.stringify(casos ?? null));
  if (!Array.isArray(casos) || !casos.length) throw new Error("casos vazios: mande de 2 a 5 casos");
  exigirSemControle(JSON.stringify(casos), "casos", { multilinha: true });
  const contrato = problemasDaSkill({ nome, conteudo, casos });
  if (!contrato.ok) throw new Error(`a skill não passou no contrato: ${contrato.erros.join("; ")}`);
  // Slot before the paid review: whoever is already at the limit spends no model call.
  await exigirVaga(raiz, pessoa, anterior?.id, { naConversa: !!conversa });
  // Direct write by the owner: the contract above is the gate; the paid opinion decides nothing any more.
  const parecer = semParecer ? { parecer: "", recomendacao: "direto", avisos: [] } : await revisarSkill({ nome, quando: q, conteudo, casos, ...(chamarModelo ? { chamarModelo } : {}) });

  const proposta = {
    id: novoId(agora),
    tipo: "skill",
    pessoa,
    caminho: `Skills/${nome}/SKILL.md`,
    nome,
    quando: q,
    conteudo,
    casos,
    parecer: parecer.parecer,
    recomendacao: parecer.recomendacao,
    avisos: [...contrato.avisos, ...parecer.avisos],
    criadaEm: new Date(agora).toISOString(),
    estado: "pendente",
    ...(conversa ? { conversa, sessao: sessao ?? null } : {}),
  };
  // The owner sees the proposal in their own conversation: the timer push does not repeat.
  if (conversa && ehDono(raiz, pessoa)) proposta.avisadaEm = proposta.criadaEm;
  await gravarPendente(raiz, proposta);
  if (anterior) {
    // Swaps, not refuses: no learning signal. If the old one was resolved midway, the new one goes on.
    await filaDe(raiz).descartar(anterior.id, { estado: "substituida", motivo: "ajustada na conversa", resolvidaEm: proposta.criadaEm, resolvidaPor: pessoa })
      .catch((e) => { if (!/não está pendente/.test(e.message)) throw e; });
  }
  return proposta;
}

// A skill script (spec section 7): goes through the check (code, tests, review) before reaching the owner.
// Level 3 asks two "yes" from different people: an owner and a developer.
const MAX_SCRIPT = 32768;
export async function proporScript(raiz, { pessoa, skill, acao, nivel, codigo, casos, dominios = [], tools = [], chaves = [], grava = [], agora = Date.now(), chamarModelo = chamarRevisor, rodarTestes }) {
  exigirPessoa(pessoa);
  if (!NOME_SKILL.test(skill ?? "")) throw new Error("skill inválida");
  if (!NOME_ACAO.test(acao ?? "")) throw new Error("acao inválida: minúsculas, números e hífen");
  if (!NIVEIS.includes(nivel)) throw new Error("nivel: 1, 2 ou 3");
  if (origemDaSkill(raiz, skill) === "motor") throw new Error(`a skill ${skill} vem do motor: proponha antes uma edição de Skills/${skill}/SKILL.md (isso traz a skill para o workspace) e depois o script`);
  const md = join(raiz, "Skills", skill, "SKILL.md");
  if (!existsSync(md)) throw new Error(`a skill ${skill} não existe`);
  const casosTexto = typeof casos === "string" ? casos : JSON.stringify(casos ?? null);
  for (const [campo, valor] of [["codigo", codigo], ["casos", casosTexto]]) {
    if (typeof valor !== "string" || !valor.trim()) throw new Error(`${campo} vazio`);
    if (Buffer.byteLength(valor, "utf8") > MAX_SCRIPT) throw new Error(`${campo} longo demais (máximo ${MAX_SCRIPT} bytes)`);
    exigirSemControle(valor, campo, { multilinha: true });
    if (temInvisivel(valor)) throw new Error(INVISIVEL);
  }
  casos = validarCasos(casosTexto);
  exigirSemSegredo(codigo, casosTexto);
  if ((await pendentes(raiz)).some((p) => p.tipo === "script" && p.skill === skill && p.acao === acao)) throw new Error(`já há proposta pendente para o script ${skill}/${acao}`);
  const skillMd = readFileSync(md, "utf8");
  comScriptDeclarado(skillMd, { acao, nivel, dominios, tools, chaves, grava }); // validates level, domains, tools, keys and writes
  await exigirVaga(raiz, pessoa);

  const r = await checarProposta({
    codigo, casos, skillMd, nivel, chamarModelo,
    rodarTestes: rodarTestes ?? (() => rodarCasos(raiz, { skill, acao, nivel, dominios, tools, chaves, grava, codigo, casos })),
  });
  if (!r.ok) {
    const porque = r.etapa === "revisão" ? `a revisão não recomendou: ${r.parecer}` : r.problemas.join("; ");
    throw new Error(`o script não passou na etapa ${r.etapa}: ${porque}`);
  }
  const proposta = {
    id: novoId(agora),
    tipo: "script",
    pessoa,
    caminho: `Skills/${skill}/scripts/${acao}.mjs`,
    skill, acao, nivel, dominios, tools, chaves, grava, codigo, casos,
    parecer: r.parecer,
    recomendacao: r.recomendacao,
    ...(r.resumo ? { resumo: r.resumo } : {}),
    ...(r.riscos ? { riscos: r.riscos } : {}),
    avisos: r.avisos ?? [],
    aprovacoes: [],
    criadaEm: new Date(agora).toISOString(),
    estado: "pendente",
  };
  await gravarPendente(raiz, proposta);
  return proposta;
}

const sha256 = (texto) => createHash("sha256").update(texto).digest("hex");

// The whole file in the new version. `base` ties the proposal to the content the
// agent saw: if the file changes before the "yes", approval does not overwrite.
export async function proporEdicao(raiz, { pessoa, caminho, conteudo, prova, agora = Date.now() }) {
  exigirPessoa(pessoa);
  const { rel, abs } = resolver(raiz, pessoa, caminho, { motor: true });
  if (!rel.endsWith(".md") || !existsSync(abs) || !statSync(abs).isFile() || indicePartido(raiz, rel)) throw recusa();
  if (typeof conteudo !== "string" || !conteudo.trim()) throw new Error("conteúdo vazio");
  conteudo = nomeComumDasTools(conteudo);
  if (Buffer.byteLength(conteudo, "utf8") > MAX_EDICAO) throw new Error(`conteúdo longo demais (máximo ${MAX_EDICAO} bytes)`);
  exigirSemControle(conteudo, "conteúdo", { multilinha: true });
  conteudo = soVisivel(conteudo);
  exigirSemSegredo(conteudo);
  const atual = readFileSync(abs, "utf8");
  if (conteudo === atual) throw new Error("a edição não muda o arquivo");
  const comProva = validarProva(prova);
  const skill = rel.match(/^Skills\/([a-z0-9-]+)\/SKILL\.md$/)?.[1];
  if (skill) {
    const casosArq = join(dirname(abs), "casos.json");
    if (!existsSync(casosArq)) throw new Error("a skill não tem casos.json: a edição precisa dos casos");
    let casos;
    try { casos = JSON.parse(readFileSync(casosArq, "utf8")); } catch { throw new Error("casos.json inválido"); }
    if (!Array.isArray(casos)) throw new Error("casos.json inválido");
    const contrato = problemasDaSkill({ nome: skill, conteudo, casos });
    if (!contrato.ok) throw new Error(`a skill não passou no contrato: ${contrato.erros.join("; ")}`);
  }
  await exigirVaga(raiz, pessoa);

  const proposta = {
    id: novoId(agora),
    tipo: "edicao",
    pessoa,
    caminho: rel,
    conteudo,
    base: sha256(atual),
    ...(comProva ? { prova: comProva } : {}),
    criadaEm: new Date(agora).toISOString(),
    estado: "pendente",
  };
  await gravarPendente(raiz, proposta);
  return proposta;
}

// "Still valid?" (ops/company/memory.mjs): one pending item for each MEMORY.md fact with expired
// confirmation, opened by the timer before the weekly harvest. Approving ("1, 3") renews the "(conf. ...)";
// refusing opens the removal proposal for the line (see `recusar`). Does not count in the pending cap.
const AUTOR_CONFIRMACAO = "reflexao";
export async function proporConfirmacoes(raiz, { agora = Date.now(), blame } = {}) {
  const abertas = new Set((await pendentes(raiz)).filter((p) => p.tipo === "confirmacao").map((p) => `${p.caminho}\n${p.linha}`));
  const novas = [];
  for (const f of vencidos(raiz, agora, { blame })) {
    if (abertas.has(`${f.rel}\n${f.texto}`)) continue;
    const proposta = { id: novoId(agora + novas.length), tipo: "confirmacao", pessoa: AUTOR_CONFIRMACAO, caminho: f.rel, linha: f.texto, confirmadoEm: f.confirmadoEm, criadaEm: new Date(agora).toISOString(), estado: "pendente" };
    await gravarPendente(raiz, proposta);
    novas.push(proposta);
  }
  return novas;
}

// Weekly cleanup (ops/company/cleanup.mjs): a repeated line becomes an edit removing the copy; a stale file becomes a
// proposal to move to Archives/. Only proposes; what is already queued does not repeat.
export async function proporLimpeza(raiz, { agora = Date.now(), achar = { repetidas, paradas } } = {}) {
  const abertas = new Set((await pendentes(raiz)).filter((p) => p.pessoa === AUTOR_CONFIRMACAO).map((p) => `${p.tipo}\n${p.caminho}`));
  const novas = [];
  const gravar = async (p) => {
    if (abertas.has(`${p.tipo}\n${p.caminho}`)) return;
    const proposta = { id: novoId(agora + novas.length), pessoa: AUTOR_CONFIRMACAO, ...p, criadaEm: new Date(agora).toISOString(), estado: "pendente" };
    await gravarPendente(raiz, proposta);
    novas.push(proposta);
  };
  for (const r of achar.repetidas(raiz)) await gravar({ tipo: "edicao", caminho: r.caminho, conteudo: r.conteudo, base: sha256(r.atual), motivo: `limpeza: ${r.tirou} linha(s) repetida(s)` });
  for (const r of achar.paradas(raiz, { agora })) await gravar({ tipo: "arquivar", caminho: r.caminho, destino: r.destino, base: sha256(readFileSync(join(raiz, r.caminho), "utf8")), mudouEm: r.mudouEm, lidoEm: r.lidoEm });
  return novas;
}

// The GitHub source is read with the server `gh` login (the owner's GitHub): a non-owner does not trigger it.
function exigirGithubSoDoDono(raiz, gatilho, pessoa) {
  if (gatilho.tipo === "github" && !ehDono(raiz, pessoa)) throw new Error("a fonte do GitHub lê com o login do dono: só o dono");
}
// A credential inside a URL (https://user:password@host) is not caught by acharSegredos and would go to crons.json, which is committed.
const URL_COM_CREDENCIAL = /[a-z][a-z0-9+.-]*:\/\/[^\/\s@]*@/i;
function exigirSemSegredoDeEvento(texto) {
  if (URL_COM_CREDENCIAL.test(texto)) throw new Error("parece conter segredo: não entra em arquivo");
  exigirSemSegredo(texto);
}

// A cron: when to run, what to ask the agent and who receives a message. Only the
// approval writes; ops/approval/crons.mjs runs it, reading config/crons.json.
// `nome` is optional: the label the owner reads in the dashboard routine list.
// `projeto` is optional: ties the routine to a project the proposer may see.
// `acoes` are the tools with effect the routine will do; approving the cron approves them (ops/approval/routines.mjs).
// `id` is optional: the id of a routine of the person themselves that this proposal replaces (the proposal saves it in `muda`).
const EVENTO_SO_LE = "rotina por evento não roda no agente que cuida das tarefas pelo chat: peça na conversa da Revy";
export async function proporCron(raiz, opcoes = {}) {
  const { pessoa, horario, gatilho, executor, entrega, pedido, enviaPara = [], nome, projeto, acoes, id, agente, agora = Date.now(), ...desconhecidos } = opcoes;
  if (Object.keys(desconhecidos).length) throw new Error(`campo desconhecido: ${Object.keys(desconhecidos).join(", ")}`);
  exigirPessoa(pessoa);
  const temHorario = horario !== undefined && horario !== null;
  const temGatilho = gatilho !== undefined && gatilho !== null;
  const temExecutor = executor !== undefined && executor !== null;
  const temEntrega = entrega !== undefined && entrega !== null;
  // An event routine is a whole installation feature (module): off, gatilho and executor are refused together.
  if ((temGatilho || temExecutor || temEntrega) && !moduloLigado("rotinasEvento", raiz)) throw new Error("rotina por evento não está ligada nesta instalação");
  if (temHorario && temGatilho) throw new Error("a rotina não pode ter horário e gatilho juntos");
  if (!temGatilho && (temExecutor || temEntrega)) throw new Error("executor e entrega só valem para rotina por evento (com gatilho)");
  const doAgente = validarAgenteDaRotina(raiz, agente, pessoa);
  // The Prospecting agent's gateway entry has no tools: its event routine would have no way to run.
  if (temGatilho && chatLigado(raiz, doAgente)) throw new Error(EVENTO_SO_LE);
  if (temGatilho && doAgente && tipoDoAgente(lerAgentes(raiz)[doAgente]) === "prospeccao") throw new Error("rotina por evento não roda no agente de Prospecção: peça na conversa da Revy");
  // Gatilho, executor and entrega go through the module validators; an invalid field refuses the whole proposal.
  const doEvento = temGatilho
    ? (() => {
        const g = validarGatilho(gatilho);
        exigirGithubSoDoDono(raiz, g, pessoa);
        const ex = validarExecutor(raiz, executor, pessoa);
        const en = validarEntrega({ entrega: entrega ?? null, gatilho: g, executor: ex });
        return { gatilho: g, executor: ex, entrega: en };
      })()
    : null;
  const normalizado = doEvento ? null : validarHorario(horario);
  // "Change my routine to 9:33" created another and the old one kept running. With `id`, the "yes" swaps the entry
  // of that routine, which keeps the id (and history in crons.log), instead of adding one beside it.
  if (id !== undefined && id !== null && !cronsDe(raiz, pessoa).some((c) => c.id === id)) throw new Error("rotina a mudar não existe entre as suas: veja brain__crons");
  let doProjeto = null;
  if (projeto !== undefined && projeto !== null) {
    if (typeof projeto !== "string" || !lerProjeto(raiz, projeto) || !veNoPedido(raiz, `Projects/${projeto}`)) throw new Error("projeto não encontrado");
    if (!podeVer(raiz, pessoa, `Projects/${projeto}`)) throw recusa();
    doProjeto = projeto;
  }
  const rotulo = nome === undefined || nome === null ? null : typeof nome === "string" ? nome.trim() : "";
  if (rotulo !== null) {
    if (!rotulo) throw new Error("nome vazio");
    exigirSemControle(rotulo, "nome");
    if (rotulo.length > MAX_NOME_CRON) throw new Error(`nome longo demais (máximo ${MAX_NOME_CRON} caracteres)`);
  }
  if (typeof pedido !== "string" || !pedido.trim()) throw new Error("pedido vazio");
  const p = pedido.trim();
  exigirSemControle(p, "o pedido");
  if (p.length > MAX_TEXTO) throw new Error(`pedido longo demais (máximo ${MAX_TEXTO} caracteres)`);
  if (!Array.isArray(enviaPara) || enviaPara.length > MAX_DESTINOS) throw new Error(`enviaPara é uma lista de até ${MAX_DESTINOS} itens`);
  const destinos = enviaPara.map((d) => (typeof d === "string" ? d.trim() : ""));
  if (destinos.some((d) => !d || d.length > MAX_DESTINO)) {
    throw new Error(`enviaPara: cada item é uma linha de até ${MAX_DESTINO} caracteres, sem vazio e sem caracteres de controle`);
  }
  for (const d of destinos) { exigirSemControle(d, "enviaPara"); exigirSemTelefone(d); }
  // The owner approves the routine by what they read on screen, and it runs with nobody watching: nothing hidden.
  if ([p, rotulo, ...destinos].some(temInvisivel)) throw new Error(INVISIVEL);
  const comEfeito = validarAcoes(acoes);
  if (doEvento?.executor?.tipo === "claude-code" && comEfeito.length) throw new Error("acoes não valem com o executor Claude Code: o que ele pode fazer está no cartão");
  exigirSemSegredo(p, ...destinos, ...(rotulo ? [rotulo] : []), ...(doEvento ? [JSON.stringify(doEvento)] : []));
  if (doEvento) exigirSemSegredoDeEvento(JSON.stringify(doEvento));
  await exigirVaga(raiz, pessoa);

  const riscos = riscosDaRotina({ acoes: comEfeito, enviaPara: destinos });
  const proposta = {
    id: novoId(agora),
    tipo: "cron",
    pessoa,
    ...(rotulo ? { nome: rotulo } : {}),
    ...(doProjeto ? { projeto: doProjeto } : {}),
    ...(doAgente ? { agente: doAgente } : {}),
    ...(doEvento ? { gatilho: doEvento.gatilho, executor: doEvento.executor, entrega: doEvento.entrega } : { horario: normalizado }),
    pedido: p,
    enviaPara: destinos,
    acoes: comEfeito,
    ...(riscos.length ? { riscos } : {}),
    ...(id ? { muda: id } : {}),
    // Born in the tasks chat agent, which only reads: the routine also only reads, even if the chat is turned off later.
    ...(chatLigado(raiz, doAgente) ? { soLe: true } : {}),
    criadaEm: new Date(agora).toISOString(),
    estado: "pendente",
  };
  await gravarPendente(raiz, proposta);
  return proposta;
}

// An attachment the person received (arquivos/recebido-*) goes to Projects/<slug>/arquivos/ through the queue
// (database spec, section 7). Only for a project where they collaborate; the copy happens on approval,
// and the hash ties the proposal to the file they saw.
const RECEBIDO = /^recebido-[\w.()-]{1,150}$/;
export async function proporArquivo(raiz, { pessoa, arquivo, projeto, agora = Date.now() }) {
  exigirPessoa(pessoa);
  const nome = typeof arquivo === "string" ? arquivo.trim().replace(/^arquivos[\\/]/, "") : "";
  if (!RECEBIDO.test(nome)) throw new Error("arquivo: use arquivos/recebido-<nome>, um anexo que você recebeu");
  const origem = join(raiz, "privado", pessoa, "arquivos", nome);
  if (!existsSync(origem) || !statSync(origem).isFile()) throw new Error("arquivo não encontrado na sua pasta");
  if (typeof projeto !== "string" || !lerProjeto(raiz, projeto) || !veNoPedido(raiz, `Projects/${projeto}`)) throw new Error("projeto não encontrado");
  if (!podeVer(raiz, pessoa, `Projects/${projeto}`)) throw recusa();
  const ext = nome.slice(nome.lastIndexOf(".") + 1).toLowerCase();
  if (!EXT_PROJETO.includes(ext)) throw new Error(`tipo não aceito no projeto: use ${EXT_PROJETO.join(", ")}`);
  const bytes = readFileSync(origem);
  if (bytes.length > MAX_REFERENCIA) throw new Error(`arquivo acima de ${MAX_REFERENCIA / 1048576} MB`);
  // In the project the name loses the attachment prefix: recebido-2026-10-19-planta.pdf becomes planta.pdf.
  const destino = nome.replace(/^recebido-(\d{4}-\d\d-\d\d-)?/, "") || nome;
  await exigirVaga(raiz, pessoa);
  const proposta = {
    id: novoId(agora),
    tipo: "arquivo",
    pessoa,
    caminho: `Projects/${projeto}/arquivos/${destino}`,
    projeto,
    origem: nome,
    destino,
    bytes: bytes.length,
    base: createHash("sha256").update(bytes).digest("hex"),
    criadaEm: new Date(agora).toISOString(),
    estado: "pendente",
  };
  await gravarPendente(raiz, proposta);
  return proposta;
}

function exigirId(id) {
  if (typeof id !== "string" || !/^[a-z0-9-]+$/.test(id)) throw new Error("id inválido");
}

// The correction line goes at the end of the Aprendizados section, before the next section.
// The "the agent writes here" marker goes on the first correction; repeating does not duplicate.
function inserirAprendizado(texto, linha) {
  const linhas = texto.split(/\r?\n/);
  const inicio = linhas.findIndex((l) => temSecao(l, "Aprendizados"));
  if (inicio < 0) throw new Error("a skill não tem seção ## Aprendizados");
  const fimDaSecao = () => {
    let fim = inicio + 1;
    while (fim < linhas.length && !/^##\s/.test(linhas[fim])) fim++;
    return fim;
  };
  for (let i = fimDaSecao() - 1; i > inicio; i--) {
    if (MARCADOR_VAZIO.test(linhas[i].trim())) linhas.splice(i, 1);
  }
  const fim = fimDaSecao();
  if (linhas.slice(inicio + 1, fim).some((l) => l.trim() === linha.trim())) return linhas.join("\n");
  let ultimo = fim;
  while (ultimo > inicio + 1 && !linhas[ultimo - 1].trim()) ultimo--;
  linhas.splice(ultimo, 0, linha);
  return linhas.join("\n");
}

// Proposal with `substitui`: the old line gets "substituído <date>". Matches exactly and only the first;
// if the line already changed, nothing is marked and the new one just goes in. A unique fact is already marked by gravarFato.
function marcarSubstituida(texto, proposta) {
  if (!proposta.substitui || proposta.caso) return texto;
  const linhas = texto.split("\n");
  const i = linhas.findIndex((l) => l.replace(/\r$/, "") === proposta.substitui);
  const velha = i < 0 ? null : lerFato(proposta.substitui);
  if (!velha || velha.substituido) return texto;
  linhas[i] = escreverFato({ ...velha, substituido: lerFato(proposta.linha)?.data ?? dataDe(Date.now()) });
  return linhas.join("\n");
}

const comQuebraFinal = (texto) => (texto.endsWith("\n") ? texto : `${texto}\n`);

// What each proposal type writes on approval; returns the paths it touched.
// A pending item without `tipo` is a line one (those existing before skills).
function aplicarLinha(raiz, proposta) {
  // Checks again: the policy may have changed since the proposal came in.
  const { rel, abs } = resolver(raiz, proposta.pessoa, proposta.caminho, { total: proposta.alcanceTotal === true });
  const mexidos = [rel];
  const skill = rel.match(/^Skills\/([a-z0-9-]+)\/SKILL\.md$/)?.[1];
  // A correction of a skill coming from the engine: the workspace has no SKILL.md, so the branch below would throw
  // "the skill has no SKILL.md". Check everything in memory, then bring the skill and write it in the workspace.
  if (proposta.caso && skill && origemDaSkill(raiz, skill) === "motor") return aplicarCasoNoMotor(raiz, proposta, { rel, abs, skill });
  // A loose line in an engine skill file would create in the workspace a file with only it (a SKILL.md like that
  // would hide the engine's). Only LOGS.md and LEARNINGS.md, which are always the workspace's, receive a line.
  const daSkill = rel.match(/^Skills\/([a-z0-9-]+)\/(.+)$/);
  if (!proposta.caso && daSkill && origemDaSkill(raiz, daSkill[1]) === "motor" && !SO_DO_WORKSPACE.includes(daSkill[2])) throw recusa();

  // Reads and validates casos.json before writing: a failure here leaves SKILL.md intact.
  let casosArq = null;
  let listaCasos = null;
  if (proposta.caso) {
    if (!skill) throw new Error("caso só vale para Skills/<nome>/SKILL.md");
    if (!existsSync(abs) || !statSync(abs).isFile()) throw new Error("a skill não tem SKILL.md");
    const validado = validarCasoRegressao(proposta.caso, skill);
    if (!validado.ok) throw new Error(`caso inválido: ${validado.erros.join("; ")}`);
    casosArq = join(dirname(abs), "casos.json");
    if (!existsSync(casosArq)) throw new Error("a skill não tem casos.json");
    try { listaCasos = JSON.parse(readFileSync(casosArq, "utf8")); } catch { throw new Error("casos.json inválido"); }
    if (!Array.isArray(listaCasos)) throw new Error("casos.json inválido");
    if (!listaCasos.some((c) => JSON.stringify(c) === JSON.stringify(proposta.caso))) listaCasos = [...listaCasos, proposta.caso];
  }

  if (UNICOS.includes(proposta.tipoFato) && !proposta.caso) {
    const fato = lerFato(proposta.linha);
    if (fato) return gravarFato(raiz, rel, fato, { hoje: fato.data }).mexidos;
  }
  let novo = null;
  if (existsSync(abs)) {
    const atual = marcarSubstituida(readFileSync(abs, "utf8"), proposta);
    novo = proposta.caso
      ? inserirAprendizado(atual, proposta.linha)
      : `${atual}${atual.endsWith("\n") || !atual ? "" : "\n"}${proposta.linha}\n`;
    if (proposta.caso) {
      const contrato = problemasDaSkill({ nome: skill, conteudo: novo, casos: listaCasos });
      if (!contrato.ok) throw new Error(`a skill não passou no contrato: ${contrato.erros.join("; ")}`);
    }
  }

  // casos.json first, SKILL.md last: if the second write fails, the line did not go in.
  if (proposta.caso) {
    gravarAtomico(casosArq, JSON.stringify(listaCasos, null, 2) + "\n");
    mexidos.push(posix.join(posix.dirname(rel), "casos.json"));
  }
  if (novo === null) {
    mkdirSync(dirname(abs), { recursive: true });
    gravarAtomico(abs, `${proposta.linha}\n`);
    mexidos.push(...indexar(raiz, [rel], { nota: `criado por proposta de @${proposta.pessoa}` }));
  } else {
    gravarAtomico(abs, comQuebraFinal(novo));
  }
  return mexidos;
}

// The correction (Aprendizados line plus the regression case) over the engine version, written in the workspace copy.
function aplicarCasoNoMotor(raiz, proposta, { rel, abs, skill }) {
  const validado = validarCasoRegressao(proposta.caso, skill);
  if (!validado.ok) throw new Error(`caso inválido: ${validado.erros.join("; ")}`);
  const casosRel = posix.join(posix.dirname(rel), "casos.json");
  const mdMotor = arquivoDoMotor(raiz, rel), casosMotor = arquivoDoMotor(raiz, casosRel);
  if (!mdMotor) throw new Error("a skill não tem SKILL.md");
  if (!casosMotor) throw new Error("a skill não tem casos.json");
  let listaCasos;
  try { listaCasos = JSON.parse(readFileSync(casosMotor, "utf8")); } catch { throw new Error("casos.json inválido"); }
  if (!Array.isArray(listaCasos)) throw new Error("casos.json inválido");
  if (!listaCasos.some((c) => JSON.stringify(c) === JSON.stringify(proposta.caso))) listaCasos = [...listaCasos, proposta.caso];
  const novo = inserirAprendizado(readFileSync(mdMotor, "utf8"), proposta.linha);
  const contrato = problemasDaSkill({ nome: skill, conteudo: novo, casos: listaCasos });
  if (!contrato.ok) throw new Error(`a skill não passou no contrato: ${contrato.erros.join("; ")}`);
  const copiados = trazerDoMotor(raiz, skill, {
    depois: () => {
      gravarAtomico(join(raiz, casosRel), JSON.stringify(listaCasos, null, 2) + "\n");
      gravarAtomico(abs, comQuebraFinal(novo));
    },
  });
  return [...new Set([...copiados, casosRel, rel])];
}

function aplicarSkill(raiz, proposta) {
  const { nome, quando, conteudo, casos } = proposta;
  if (!SLUG.test(nome ?? "")) throw new Error("nome inválido");
  if (!Array.isArray(casos) || !casos.length) throw new Error("proposta antiga sem casos: recuse e peça de novo");
  const contrato = problemasDaSkill({ nome, conteudo, casos });
  if (!contrato.ok) throw new Error(`a skill não passou no contrato: ${contrato.erros.join("; ")}`);
  const { rel, abs } = resolver(raiz, proposta.pessoa, `Skills/${nome}/SKILL.md`);
  if (origemDaSkill(raiz, nome) === "motor") throw new Error(`já existe a skill ${nome} (vem do motor: para mudar, proponha uma edição de Skills/${nome}/SKILL.md)`);
  if (existsSync(join(raiz, "Skills", nome)) && !pastaSoComLog(raiz, nome)) throw new Error(`já existe a skill ${nome}`);
  // Reads and checks the table before writing anything.
  const tabela = join(raiz, "SKILLS.md");
  const linhas = existsSync(tabela) ? readFileSync(tabela, "utf8").split("\n") : [];
  const ultima = linhas.findLastIndex((l) => l.startsWith("|"));
  if (ultima < 0) throw new Error("SKILLS.md não tem tabela de skills");
  linhas.splice(ultima + 1, 0, `| \`${nome}\` | ${quando} |`);

  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, conteudo.endsWith("\n") ? conteudo : `${conteudo}\n`);
  writeFileSync(join(dirname(abs), "casos.json"), JSON.stringify(casos, null, 2) + "\n");
  writeFileSync(tabela, linhas.join("\n"));
  return [rel, "SKILLS.md", `Skills/${nome}/casos.json`];
}

function aplicarEdicao(raiz, proposta) {
  // Checks the path and file state again: fails here and stays pending.
  const { rel, abs } = resolver(raiz, proposta.pessoa, proposta.caminho);
  // A skill file coming from the engine: the base is the engine's; the skill comes to the workspace and the edit writes there.
  const doMotor = arquivoDoMotor(raiz, rel);
  if (doMotor) {
    if (!rel.endsWith(".md")) throw recusa();
    if (sha256(readFileSync(doMotor, "utf8")) !== proposta.base) throw new Error("o arquivo mudou desde a proposta");
    const copiados = trazerDoMotor(raiz, rel.split("/")[1], { depois: () => gravarAtomico(abs, proposta.conteudo) });
    return [...new Set([...copiados, rel])];
  }
  if (!rel.endsWith(".md") || !existsSync(abs) || !statSync(abs).isFile()) throw recusa();
  if (sha256(readFileSync(abs, "utf8")) !== proposta.base) throw new Error("o arquivo mudou desde a proposta");
  gravarAtomico(abs, proposta.conteudo);
  return [rel];
}

// Moves the file to Archives/ on the same path and removes its line from the source folder's _indice.md.
function aplicarArquivar(raiz, proposta) {
  const de = resolver(raiz, proposta.pessoa, proposta.caminho), para = resolver(raiz, proposta.pessoa, proposta.destino);
  if (!de.rel.endsWith(".md") || !para.rel.startsWith("Archives/") || !existsSync(de.abs) || !statSync(de.abs).isFile()) throw recusa();
  if (sha256(readFileSync(de.abs, "utf8")) !== proposta.base) throw new Error("o arquivo mudou desde a proposta");
  if (existsSync(para.abs)) throw new Error(`já existe ${para.rel}`);
  mkdirSync(dirname(para.abs), { recursive: true });
  renameSync(de.abs, para.abs);
  const mexidos = [de.rel, para.rel];
  const indice = join(dirname(de.abs), "_indice.md");
  if (existsSync(indice)) {
    const nome = posix.basename(de.rel), atual = readFileSync(indice, "utf8");
    const novo = atual.split("\n").filter((l) => !l.includes("`" + nome + "`") && !l.includes(`(${nome})`)).join("\n");
    if (novo !== atual) { gravarAtomico(indice, novo); mexidos.push(posix.join(posix.dirname(de.rel), "_indice.md")); }
  }
  return mexidos;
}

// Writes the script, the cases and the declaration in SKILL.md (only the `scripts:` line changes).
function aplicarConfirmacao(raiz, proposta, { agora }) {
  const { rel, abs } = resolver(raiz, proposta.pessoa, proposta.caminho);
  if (!ehMemoria(rel) || !existsSync(abs) || !statSync(abs).isFile()) throw recusa();
  const novo = renovarLinha(readFileSync(abs, "utf8"), proposta.linha, dataDe(agora));
  if (novo === null) throw new Error("a linha mudou desde a pergunta");
  gravarAtomico(abs, novo);
  return [rel];
}

// Level 3: estado/scripts-sim.json keeps who approved this version (code, keys and writes); without it it does not run.
function aplicarScript(raiz, proposta, { agora, aprovacoes } = {}) {
  const { skill, acao, nivel, dominios, tools, chaves = [], grava = [], codigo, casos } = proposta;
  if (!NOME_SKILL.test(skill ?? "") || !NOME_ACAO.test(acao ?? "")) throw new Error("skill ou acao inválida");
  if (origemDaSkill(raiz, skill) === "motor") throw new Error(`a skill ${skill} vem do motor: proponha antes uma edição de Skills/${skill}/SKILL.md (isso traz a skill para o workspace) e depois o script`);
  const md = join(raiz, "Skills", skill, "SKILL.md");
  if (!existsSync(md)) throw new Error(`a skill ${skill} não existe mais`);
  const novoMd = comScriptDeclarado(readFileSync(md, "utf8"), { acao, nivel, dominios, tools, chaves, grava });
  const pasta = join(raiz, "Skills", skill, "scripts");
  mkdirSync(pasta, { recursive: true });
  gravarAtomico(join(pasta, `${acao}.mjs`), codigo);
  gravarAtomico(join(pasta, `${acao}.casos.json`), JSON.stringify(casos, null, 2) + "\n");
  gravarAtomico(md, novoMd);
  const mexidos = [`Skills/${skill}/scripts/${acao}.mjs`, `Skills/${skill}/scripts/${acao}.casos.json`, `Skills/${skill}/SKILL.md`];
  if (nivel === 3) mexidos.push(registrarAprovacao(raiz, skill, acao, { proposta: proposta.id, aprovacoes: aprovacoes ?? [], agora }));
  return mexidos;
}

// Copies the attachment to the project. File changed, gone or name already used: fails and stays pending.
function aplicarArquivo(raiz, proposta) {
  const { pessoa, origem, projeto, destino } = proposta;
  if (!RECEBIDO.test(origem ?? "") || !podeVer(raiz, pessoa, `Projects/${projeto}`)) throw recusa();
  const caminho = join(raiz, "privado", pessoa, "arquivos", origem);
  if (!existsSync(caminho)) throw new Error("o arquivo mudou desde a proposta");
  const bytes = readFileSync(caminho);
  if (sha256(bytes) !== proposta.base) throw new Error("o arquivo mudou desde a proposta");
  try {
    adicionarArquivo(raiz, projeto, destino, bytes);
  } catch (e) {
    throw new Error(e.status === 409 ? "já existe um arquivo com esse nome no projeto" : e.message);
  }
  return [`Projects/${projeto}/arquivos/${destino}`];
}

// Only records the approved cron; the timer runs it (ops/approval/crons.mjs), reading this file.
// A direct path under the root: ops/ does not go through `resolver` and stays out of the agent's reach.
function aplicarCron(raiz, proposta, { por, agora, direto = false }) {
  const rel = relativo.crons;
  const arquivo = arquivoCrons(raiz);
  const lista = lerCrons(raiz);
  const { id, pessoa, nome, pedido, enviaPara, projeto } = proposta;
  const temGatilho = proposta.gatilho !== undefined && proposta.gatilho !== null;
  const temHorario = proposta.horario !== undefined && proposta.horario !== null;
  const temExecutor = proposta.executor !== undefined && proposta.executor !== null;
  const temEntrega = proposta.entrega !== undefined && proposta.entrega !== null;
  if (temHorario && temGatilho) throw new Error("a rotina não pode ter horário e gatilho juntos");
  if (!temGatilho && (temExecutor || temEntrega)) throw new Error("executor e entrega só valem para rotina por evento (com gatilho)");
  if (temGatilho && !moduloLigado("rotinasEvento", raiz)) throw new Error("rotina por evento não está ligada nesta instalação");
  // The agent may have been deleted between the proposal and the "yes": clear failure, stays pending.
  // A proposal that changes a routine without an agent in the proposal: the routine stays on the agent it was on. propor_cron sends the agent taken from context (hook/env), never from the model.
  const antiga = proposta.muda ? lista.findIndex((c) => c.id === proposta.muda && c.pessoa === pessoa) : -1;
  const agente = validarAgenteDaRotina(raiz, proposta.agente ?? (antiga >= 0 ? lista[antiga].agente : undefined), pessoa);
  // The owner's direct write has no click that approved the actions with effect along: the routine is born with none
  // allowed. When it tries one, the runner skips and asks (ops/approval/crons.mjs), and the "yes" allows (RULES.md 3).
  const acoes = direto ? [] : validarAcoes(proposta.acoes);
  // A proposal saved before the strict validator: fails here and stays pending.
  const doEvento = temGatilho
    ? (() => {
        const gatilho = validarGatilho(proposta.gatilho);
        exigirGithubSoDoDono(raiz, gatilho, pessoa);
        const executor = validarExecutor(raiz, proposta.executor, pessoa);
        const entrega = validarEntrega({ entrega: proposta.entrega, gatilho, executor });
        exigirSemSegredoDeEvento(JSON.stringify({ gatilho, executor, entrega }));
        return { gatilho, executor, entrega };
      })()
    : null;
  if (doEvento?.executor?.tipo === "claude-code" && acoes.length) throw new Error("acoes não valem com o executor Claude Code: o que ele pode fazer está no cartão");
  const horario = doEvento ? null : validarHorario(proposta.horario);
  // The project may have been archived between the proposal and the "yes": clear failure, stays pending.
  if (projeto && (typeof projeto !== "string" || !lerProjeto(raiz, projeto))) throw new Error("projeto não encontrado");
  // The version ties the approved actions to trigger/time, runner, delivery, request, enviaPara and project: editing zeroes.
  const versao = doEvento
    ? versaoDaRotina({ gatilho: doEvento.gatilho, executor: doEvento.executor, entrega: doEvento.entrega, pedido, enviaPara, projeto: projeto ?? null, agente })
    : versaoDaRotina({ horario, pedido, enviaPara, projeto: projeto ?? null, agente });
  // A proposal that changes a routine: the old entry (of the same person) leaves and the new one takes its place, with the same id.
  const entrada = {
    id: antiga >= 0 ? proposta.muda : id, pessoa,
    ...(nome ? { nome } : {}), ...(projeto ? { projeto } : {}), ...(agente ? { agente } : {}),
    ...(doEvento ? { gatilho: doEvento.gatilho, executor: doEvento.executor, entrega: doEvento.entrega } : { horario }),
    pedido, enviaPara, acoes, versao, arriscadas: {}, liberadas: [], aprovadoPor: por, aprovadoEm: new Date(agora).toISOString(),
  };
  // Changing through the conversation does not turn back on a routine the owner turned off on screen.
  if (antiga >= 0 && lista[antiga].ligada === false) entrada.ligada = false;
  if (temGatilho && antiga >= 0 && lista[antiga].soLe === true) throw new Error(EVENTO_SO_LE);
  // The routine that wrote before the chat goes on writing only if the change is a new time or fewer actions. Another agent, request, project,
  // destination, action or a trigger by event is a new routine: it only reads.
  const de = antiga >= 0 ? lista[antiga] : null;
  const mesmoTrabalho = de !== null && de.soLe !== true && !doEvento && !de.gatilho && (de.agente ?? undefined) === agente && de.pedido === pedido
    && (de.projeto ?? null) === (projeto ?? null) && JSON.stringify(de.enviaPara ?? []) === JSON.stringify(enviaPara ?? []) && acoes.every((a) => (de.acoes ?? []).includes(a));
  if ((proposta.soLe === true && !mesmoTrabalho) || (antiga >= 0 && lista[antiga].soLe === true)) entrada.soLe = true;
  if (antiga >= 0) lista[antiga] = entrada; else lista.push(entrada);
  mkdirSync(dirname(arquivo), { recursive: true });
  gravarAtomico(arquivo, JSON.stringify(lista, null, 2) + "\n");
  return [rel];
}

// This person's approved crons. At the request of an agent that does not see all projects, only its own: another's request tells the project.
export function cronsDe(raiz, pessoa) {
  return lerCrons(raiz).filter((c) => c.pessoa === pessoa && doAgenteNoPedido(raiz, c));
}

const APLICAR = { linha: aplicarLinha, skill: aplicarSkill, cron: aplicarCron, edicao: aplicarEdicao, script: aplicarScript, arquivo: aplicarArquivo, confirmacao: aplicarConfirmacao, arquivar: aplicarArquivar };

export function ehDono(raiz, pessoa) {
  try {
    const registro = JSON.parse(readFileSync(arquivoPessoas(raiz), "utf8"));
    return Object.hasOwn(registro, pessoa) && registro[pessoa]?.dono === true;
  } catch {
    return false;
  }
}

// Level 3: an owner and a developer, different people. Whoever is both counts only once.
function fechaDonoEDev(aprovacoes) {
  const tem = (a, papel) => a.papel.split("+").includes(papel);
  return aprovacoes.some((a, i) => tem(a, "dono") && aprovacoes.some((b, j) => i !== j && tem(b, "desenvolvedor")));
}

export async function aprovar(raiz, id, { por, agora = Date.now(), peloPainel = false, direto = false }) {
  exigirPessoa(por);
  exigirId(id);
  // A direct write does not change the routine of another agent that acts alone: the caller sends it to the queue (brain-mcp.mjs), and here is the lock.
  if (direto) {
    const p = await filaDe(raiz).carregar(id);
    if (p?.tipo === "cron" && p.muda && (await rotinaDeOutroLigado({ raiz, banco: naTabela(bancoDe(raiz)), quem: p.agente ?? REVY, rotina: cronsDe(raiz, p.pessoa).find((c) => c.id === p.muda) }))) throw new Error("a rotina é de outro agente, que age sozinho: o dono confirma no painel");
  }
  return filaDe(raiz).resolver(id, (proposta) => {
    // The owner's click on the dashboard counts as the "yes", even on a request that came from their chat.
    // Whoever has the owner role (config/pessoas.json) also approves their own request: decision of 10 Oct 2026.
    if (!peloPainel && por === proposta.pessoa && !ehDono(raiz, por)) throw new Error("ninguém aprova o próprio pedido");
    let aprovacoes;
    if (proposta.tipo === "script" && proposta.nivel === 3) {
      const papeis = [ehDono(raiz, por) && "dono", ehDesenvolvedor(raiz, por) && "desenvolvedor"].filter(Boolean);
      if (!papeis.length) throw new Error("script de nível 3 só é aprovado por um dono e por um desenvolvedor");
      const antes = proposta.aprovacoes ?? [];
      if (antes.some((a) => a.por === por)) throw new Error("você já aprovou este script: falta outra pessoa");
      aprovacoes = [...antes, { por, papel: papeis.join("+"), quando: new Date(agora).toISOString() }];
      if (!fechaDonoEDev(aprovacoes)) {
        const falta = papeis.length === 2 ? "dono ou desenvolvedor" : papeis[0] === "dono" ? "desenvolvedor" : "dono";
        const quem = { desenvolvedor: "do desenvolvedor", dono: "do dono" }[falta] ?? "de outra pessoa (dono ou desenvolvedor)";
        return { aprovacoes, aguardando: falta, mensagem: `falta a aprovação ${quem}`, mexidos: [] };
      }
    }
    const aplicar = APLICAR[proposta.tipo ?? "linha"];
    if (!aplicar) throw new Error(`tipo de proposta desconhecido: ${proposta.tipo}`);
    const mexidos = aplicar(raiz, proposta, { por, agora, aprovacoes, direto });
    if (proposta.prova) mexidos.push(gravarProva(raiz, proposta, agora));
    return { estado: "aprovada", ...(aprovacoes ? { aprovacoes, aguardando: null } : {}), resolvidaPor: por, resolvidaEm: new Date(agora).toISOString(), mexidos };
  });
}

// The commit message of an approved proposal: English, by type, built here and not by the model. It cites no agent or
// person: the commit goes out as the owner (git-sync reads config/identidade-git.json), whoever the proposing person is.
// A free name (the routine's) only goes in if it is a short line; otherwise the id counts.
const curto = (texto, reserva) => (typeof texto === "string" && texto.trim() && texto.length <= 50 && !CONTROLE.test(texto) ? texto.trim() : reserva);
const MENSAGEM = {
  linha: (p) => `Update ${p.mexidos?.[0] ?? p.caminho}`,
  edicao: (p) => `Update ${p.caminho}`,
  skill: (p) => `Add skill ${p.nome}`,
  script: (p) => `Add script ${p.skill}/${p.acao}`,
  arquivar: (p) => `Archive ${p.caminho}`,
  confirmacao: (p) => `Confirm a fact in ${p.caminho}`,
  arquivo: (p) => `Add ${p.caminho}`,
  cron: (p) => (p.muda ? `Update routine ${curto(p.nome, p.muda)}` : `Add routine ${curto(p.nome, p.id)}`),
};
export function mensagemDaProposta(p) {
  const montar = MENSAGEM[p.tipo ?? "linha"];
  if (montar) return montar(p);
  const m = p.mexidos ?? [];
  return `Update ${m.slice(0, 3).join(", ")}${m.length > 3 ? ` (+${m.length - 3})` : ""}`;
}

// Commits only what the proposal touched. "feito" (new commit), "sem-mudanca" (nothing to commit), "pendente" (git busy: the timer
// commits later), "sem-git" (the folder is not a repository) or "falhou" (broken git: the file is written, the commit is not).
function commitarProposta(raiz, final, sincronizar) {
  try {
    const r = sincronizar({ raiz, mensagem: mensagemDaProposta(final), apenas: final.mexidos });
    return { ...final, commit: r.status === "ocupado" ? "pendente" : r.status === "limpo" ? "sem-mudanca" : "feito" };
  } catch (e) {
    if (/not a git repository/i.test(e.message)) return { ...final, commit: "sem-git" };
    return { ...final, commit: "falhou", motivoCommit: String(e.message).split(String.fromCharCode(10))[0].slice(0, 300) };
  }
}

// Direct approval (spec of 29 Nov 2026, Part 3): the owner does not click on what their own agent proposes.
// The proposal is born in the queue (the trail stays in the database), is approved at once by whoever asked and the commit goes out only with what
// it touched, as the owner and with the proposal message. Failed to apply: the proposal is refused, nothing stays pending.
// Git busy or down: the file is written and the commit is left for the timer's next run.
export async function gravarNaHora(raiz, proposta, { agora = Date.now(), sincronizar = (opcoes) => esperarLivre(() => sync(opcoes), 1000) } = {}) {
  let final;
  try {
    final = await aprovar(raiz, proposta.id, { por: proposta.pessoa, agora, direto: true });
  } catch (e) {
    await recusar(raiz, proposta.id, { por: proposta.pessoa, motivo: `não gravou: ${e.message}`, agora }).catch(() => {});
    throw e;
  }
  return commitarProposta(raiz, final, sincronizar);
}

// The owner's "yes" to the skill proposed in their conversation (guardarSkill module). Owner only, only a skill proposal born in this
// conversation. Unlike `gravarNaHora`, failing to apply does NOT refuse: the proposal stays pending (the owner still sees it on the dashboard).
// Commit like `gravarNaHora`: only the files the proposal touched and the message built by type.
export async function aprovarNaConversa(raiz, id, { por, conversa, agora = Date.now(), sincronizar = (opcoes) => esperarLivre(() => sync(opcoes), 1000) } = {}) {
  exigirPessoa(por);
  exigirId(id);
  const final = await filaDe(raiz).resolver(id, (proposta) => {
    if (proposta.tipo !== "skill") throw new Error("a aprovação na conversa só vale para skill");
    if (typeof conversa !== "string" || !conversa || proposta.conversa !== conversa) throw new Error("esta proposta não é desta conversa");
    if (!ehDono(raiz, por)) throw new Error("só o dono aprova a skill na conversa");
    const mexidos = APLICAR.skill(raiz, proposta, { por, agora });
    return { estado: "aprovada", resolvidaPor: por, resolvidaEm: new Date(agora).toISOString(), mexidos };
  });
  return commitarProposta(raiz, final, sincronizar);
}

// The owner's direct write does not depend on the database: the proposal is born in the queue, but if the database goes down (503) the trail
// only holds in this process memory and the result says `trilha: false`. `criar` calls one of the propor*.
// One write at a time: the bridge swaps the root's queue in the global map, and two overlapping swaps (the MCP serves calls in
// parallel) restored each other's bridge instead of the real queue.
let escritaDireta = Promise.resolve();
export function gravarDireto(raiz, criar, opcoes = {}) {
  const vez = escritaDireta.then(() => gravarDiretoAgora(raiz, criar, opcoes));
  escritaDireta = vez.catch(() => {});
  return vez;
}

async function gravarDiretoAgora(raiz, criar, { agora = Date.now(), sincronizar } = {}) {
  const real = filaDe(raiz), memoria = filaEmMemoria();
  let caiu = false;
  const via = (nome) => async (...args) => {
    if (!caiu) {
      try { return await real[nome](...args); } catch (e) { if (e.status !== 503) throw e; caiu = true; }
    }
    return memoria[nome](...args);
  };
  const ponte = Object.fromEntries(["pendentes", "inserir", "carregar", "marcarAvisada", "descartar", "resolver", "resolvidas", "daConversa"].map((n) => [n, via(n)]));
  const chave = resolve(raiz), antes = filas.get(chave);
  filas.set(chave, ponte);
  try {
    const proposta = await criar();
    const final = await gravarNaHora(raiz, proposta, { agora, ...(sincronizar ? { sincronizar } : {}) });
    return { proposta, final, trilha: !caiu };
  } finally {
    if (antes) filas.set(chave, antes); else filas.delete(chave);
  }
}

// The text the owner reads before answering, starting with the id.
const limparControle = (texto) => String(texto).replace(CONTROLE_GLOBAL, "?");
const casoEmLinhas = (caso, titulo) => [titulo, ...linhasDoCaso(caso)].map((l) => `    ${limparControle(l)}`);
// "What can go wrong", at most 5 lines.
const linhasDeRisco = (p) => (Array.isArray(p.riscos) && p.riscos.length ? ["    O que pode dar errado:", ...p.riscos.slice(0, 5).map((r) => `      - ${limparControle(r)}`)] : []);
// What the event routine may do, for the owner to read before the "yes".
export function podeFazer(p) {
  const ex = executorDe(p);
  if (ex.tipo !== "claude-code") return null;
  return p.entrega === "review"
    ? "Pode: ler a PR e deixar um review pendente; enviar só com o seu manda"
    : "Pode: ler o repositório e rodar comandos de leitura; o resto pede o seu sim";
}
// The facts of an event routine for the screen: [label, text]. Third-party text (repo, query, name) stays as plain text.
export function linhasDoEvento(p, agentes = {}) {
  const dividir = (linha) => { const i = linha.indexOf(": "); return i < 0 ? ["", linha] : [linha.slice(0, i), linha.slice(i + 2)]; };
  const dispara = descreverGatilho(p.gatilho);
  const pode = podeFazer(p);
  return [
    ["Dispara", limparControle(dispara.replace(/^Dispara: /, ""))],
    ...(p.gatilho?.tipo === "github" ? [["Leitura", "usa o login do GitHub do servidor (o do dono)"]] : []),
    dividir(limparControle(descreverExecutor(p, agentes))),
    dividir(limparControle(descreverEntrega(p))),
    ...(pode ? [dividir(limparControle(pode))] : []),
  ];
}
const RASCUNHO = {
  linha: (p) => [
    `${p.id}  @${p.pessoa} → ${p.caminho}`,
    `    ${limparControle(p.linha)}`,
    ...(p.caso ? casoEmLinhas(p.caso, "Caso de regressão (vai para casos.json):") : []),
    ...p.existentes.map((e) => `    já existe: ${limparControle(e)}`),
    ...(p.substitui ? [`    contradiz: ${limparControle(p.substitui)}`] : []),
  ].join("\n"),
  skill: (p) => [
    `${p.id}  @${p.pessoa} pede uma skill`,
    `    Skill nova: ${p.nome}`,
    `    Quando usar: ${p.quando}`,
    "    Casos de teste:",
    ...(Array.isArray(p.casos) && p.casos.length
      ? linhasDosCasos(p.casos).map((l) => `      ${limparControle(l)}`)
      : ["      proposta antiga sem casos"]),
    `    Parecer: ${p.recomendacao ?? "sem parecer"}${p.parecer ? ` — ${p.parecer}` : ""}`,
    "",
    ...p.conteudo.split("\n").map((l) => `    ${l}`),
  ].join("\n"),
  // The owner needs to see what they approve: shows every line that goes out and comes in, not just the count.
  script: (p) => [
    `${p.id}  @${p.pessoa} pede o script ${p.skill}/${p.acao} (nível ${p.nivel})`,
    ...(p.resumo ? [`    Faz: ${limparControle(p.resumo)}`] : []),
    `    Revisão: ${p.recomendacao}. ${p.parecer.replace(CONTROLE_GLOBAL, "?")}`,
    ...linhasDeRisco(p),
    ...(p.avisos?.length ? [`    Avisos: ${p.avisos.join("; ")}`] : []),
    ...(p.nivel === 3 ? [`    Pede dono e desenvolvedor${p.aprovacoes?.length ? `; já aprovou: ${p.aprovacoes.map((a) => `@${a.por} (${a.papel})`).join(", ")}` : ""}`] : []),
    ...(p.tools?.length ? [`    Tools: ${p.tools.join(", ")}`] : []),
    ...(p.nivel === 3 ? [`    Chaves do .env que recebe: ${p.chaves?.length ? p.chaves.join(", ") : "nenhuma"}`, `    Grava em (copiado antes de cada execução): ${p.grava?.length ? p.grava.join(", ") : "nada declarado"}`, "    Primeira execução depois de aprovado: ensaio, sem mudar nada"] : []),
    "    --- código ---", ...p.codigo.split("\n").map((l) => `    ${l.replace(CONTROLE_GLOBAL, "?")}`),
    "    --- casos ---", ...JSON.stringify(p.casos, null, 2).split("\n").map((l) => `    ${l.replace(CONTROLE_GLOBAL, "?")}`),
  ].join("\n"),
  edicao: (p, raiz) => {
    const atual = raiz && existsSync(join(raiz, p.caminho)) ? readFileSync(join(raiz, p.caminho), "utf8") : "";
    const mudadas = diferenca(atual, p.conteudo).filter((l) => l.tipo !== "igual");
    const entram = mudadas.filter((l) => l.tipo === "adicionada").length;
    const linhas = mudadas.slice(0, MAX_LINHAS_RASCUNHO).map((l) => `    ${l.tipo === "adicionada" ? "+" : "-"} ${l.texto.replace(CONTROLE_GLOBAL, "?")}`);
    if (mudadas.length > MAX_LINHAS_RASCUNHO) linhas.push(`    … mais ${mudadas.length - MAX_LINHAS_RASCUNHO} linhas alteradas`);
    return [`${p.id}  @${p.pessoa} pede para editar ${p.caminho}`, `    +${entram} -${mudadas.length - entram} linhas`, ...linhas].join("\n");
  },
  confirmacao: (p) => [`${p.id}  ainda vale? ${p.caminho} (confirmado em ${p.confirmadoEm})`, `    ${p.linha.replace(CONTROLE_GLOBAL, "?")}`, "    Aprovar renova a data; recusar propõe tirar a linha."].join("\n"),
  arquivar: (p) => [`${p.id}  arquivar ${p.caminho}?`, `    Sem mudança desde ${p.mudouEm}; ${p.lidoEm ? `última leitura do agente em ${p.lidoEm}` : "o agente nunca leu"}.`, `    Aprovar move para ${p.destino}.`].join("\n"),
  arquivo: (p) => [`${p.id}  @${p.pessoa} quer pôr um anexo no projeto ${p.projeto}`, `    De: arquivos/${p.origem} (${Math.max(1, Math.round(p.bytes / 1024))} KB)`, `    Para: ${p.caminho}`].join("\n"),
  cron: (p) => {
    const evento = p.gatilho !== undefined && p.gatilho !== null;
    const pode = evento ? podeFazer(p) : null;
    const claudeCode = evento && executorDe(p).tipo === "claude-code";
    return [
      p.muda ? `${p.id}  @${p.pessoa} pede para mudar a rotina ${p.muda}` : `${p.id}  @${p.pessoa} pede um cron`,
      ...(p.nome ? [`    Nome: ${p.nome}`] : []),
      ...(p.projeto ? [`    Projeto: ${p.projeto}`] : []),
      ...(evento
        ? [
            `    Dispara: ${limparControle(descreverGatilho(p.gatilho))}`,
            ...(p.gatilho.tipo === "github" ? ["    A leitura usa o login do GitHub do servidor (o do dono)."] : []),
            `    ${limparControle(descreverExecutor(p))}`,
            ...(p.entrega === "review" ? [`    ${limparControle(descreverEntrega(p))}`] : []),
            ...(pode ? [`    ${limparControle(pode)}`] : []),
          ]
        : [`    Cron: ${p.horario}`]),
      `    Roda: ${p.pedido}`,
      p.enviaPara?.length ? `    Envia mensagem para: ${p.enviaPara.join(", ")}` : `    Resultado só para @${p.pessoa}`,
      ...(p.acoes?.length
        ? [`    Ações com efeito que você aprova junto: ${p.acoes.join(", ")}`]
        : claudeCode ? [] : ["    Sem ação com efeito: só lê e responde"]),
      ...linhasDeRisco(p),
    ].join("\n");
  },
};

export function rascunho(proposta, raiz) {
  return (RASCUNHO[proposta.tipo ?? "linha"] ?? ((p) => `${p.id}  @${p.pessoa}: tipo desconhecido (${p.tipo})`))(proposta, raiz);
}

// Refusing "still valid?" opens an edit that removes the line: removing it also goes through the queue.
async function proporRemocao(raiz, confirmacao, agora) {
  const { abs } = resolver(raiz, confirmacao.pessoa, confirmacao.caminho);
  if (!existsSync(abs)) return null;
  const atual = readFileSync(abs, "utf8");
  const conteudo = removerLinha(atual, confirmacao.linha);
  if (conteudo === null) return null;
  const proposta = { id: novoId(agora), tipo: "edicao", pessoa: confirmacao.pessoa, caminho: confirmacao.caminho, conteudo, base: sha256(atual), criadaEm: new Date(agora).toISOString(), estado: "pendente" };
  await gravarPendente(raiz, proposta);
  return proposta;
}

export async function recusar(raiz, id, { por, motivo = "", agora = Date.now() }) {
  exigirPessoa(por);
  exigirId(id);
  const final = await filaDe(raiz).resolver(id, () => ({ estado: "recusada", motivo, resolvidaPor: por, resolvidaEm: new Date(agora).toISOString() }));
  // "No longer valid": refusing a memory question becomes a proposal to remove the line.
  if (final.tipo === "confirmacao") { await proporRemocao(raiz, final, agora); return final; }
  // A refusal with a reason is the clearest sign of what the agent proposed wrong (ops/company/signals.mjs).
  await registrarSinal(raiz, { pessoa: final.pessoa, tipo: "recusa_fila", detalhe: { id: final.id, tipo: final.tipo ?? "linha", caminho: final.caminho, motivo, por } });
  // Skill refused in the conversation: the person who proposed gets a memory line so the agent does not offer something similar.
  // Only when the conversation owner themselves refuses (the owner refusing theirs does not speak for them); from the bell (without a conversation) nothing is noted. Failing here does not undo the refusal.
  if (final.tipo === "skill" && final.conversa && por === final.pessoa) {
    try { anotarRecusaDeSkill({ raiz, pessoa: final.pessoa, texto: [final.nome, final.quando && `(${String(final.quando).replace(/[()]/g, " ")})`].filter(Boolean).join(" "), agora }); } catch { /* the refusal already counted */ }
  }
  return final;
}

// Without the owner's answer, nothing is written: the proposal expires and whoever asked is told.
export async function expirar(raiz, { agora = Date.now() } = {}) {
  const expiradas = [];
  for (const p of await pendentes(raiz)) {
    // A skill proposal from before the gate has no cases: it is not stuck waiting 72h.
    const antigaSemCasos = p.tipo === "skill" && (!Array.isArray(p.casos) || !p.casos.length);
    // Fact collection may leave a proposal waiting for the owner for days: it does not expire by deadline.
    if (p.pessoa === PESSOA_COLETA) continue;
    if (!antigaSemCasos && agora - Date.parse(p.criadaEm) <= PRAZO_MS) continue;
    try {
      expiradas.push(await filaDe(raiz).descartar(p.id, {
        motivo: antigaSemCasos ? "proposta antiga sem casos: recuse e peça de novo" : "",
        resolvidaEm: new Date(agora).toISOString(),
      }));
    } catch (e) {
      // Another process resolved it midway: go on.
      if (!/não está pendente/.test(e.message)) throw e;
    }
  }
  return expiradas;
}

// The timer may hold the git-sync lock: tries again, without waiting beyond attempts x interval.
export function esperarLivre(executar, intervaloMs, tentativas = 5) {
  let r;
  for (let i = 0; i < tentativas; i++) {
    if (i > 0 && intervaloMs > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, intervaloMs);
    r = executar();
    if (r.status !== "ocupado") break;
  }
  return r;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [comando, id] = process.argv.slice(2);
  const arg = (nome) => {
    const i = process.argv.indexOf(nome);
    return i > 0 ? process.argv[i + 1] : undefined;
  };
  const raiz = resolve(arg("--raiz") ?? raizDoWorkspace());
  try {
    if (comando === "fila") {
      for (const p of await pendentes(raiz)) console.log(rascunho(p, raiz));
    } else if (comando === "aprovar") {
      const p = await aprovar(raiz, id, { por: arg("--por") });
      console.log(JSON.stringify(p));
      if (p.estado === "pendente") console.error(p.mensagem);
      // The approval commit goes out as the owner, only with what it touched and with the proposal message.
      if (p.estado === "aprovada" && !process.argv.includes("--sem-sync")) {
        const r = esperarLivre(() => sync({ raiz, mensagem: mensagemDaProposta(p), apenas: p.mexidos }), 1000);
        console.error(`git-sync: ${r.status}`);
        if (r.status === "ocupado") console.error("a aprovação foi gravada, mas o commit ficou para a próxima rodada do timer, com a mensagem genérica");
      }
    } else if (comando === "recusar") {
      console.log(JSON.stringify(await recusar(raiz, id, { por: arg("--por"), motivo: arg("--motivo") })));
    } else if (comando === "expirar") {
      console.log(JSON.stringify(await expirar(raiz)));
    } else {
      console.error("uso: brain.mjs fila | aprovar <id> --por <pessoa> | recusar <id> --por <pessoa> | expirar");
      process.exit(1);
    }
    // The database pool would keep the process open: the CLI exits when done.
    process.exit(0);
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}
