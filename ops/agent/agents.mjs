// Registry of the owner's agents: config/agentes.json, id -> agent. Revy always exists.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { arquivoAgentes, relativo } from "../common/paths.mjs";
import { ESTEIRA_PADRAO, desligados, validarEsteira } from "../pipeline/config.mjs";
import { CONTA_DA_PROSPECCAO, PROSPECCAO_PADRAO, validarProspeccao } from "../prospecting/config.mjs";
import { closedAgent, OPEN_SOURCE, validateOpenSource } from "../open-source/config.mjs";
import { lerContas } from "../claude-code/accounts.mjs";
import { CLAUDE_CODE } from "./model.mjs";
import { erro, gravarAtomico, ID_CONTA, ehObjeto as objeto } from "../common/util.mjs";

export const REVY = "revy";
export const PERSONAGENS = Object.freeze(["revy", "carreira", "trabalho", "financas", "prospeccao", "ideias", "atendimento", "agenda", "vendas", "divulgacao", "saude", "professor", "advogado", "medico", "chef", "viagem", "designer", "dados", "economias"]);
export const CONTAS_ESPECIAIS = Object.freeze(["navegador", "timesheet"]);
// Account that "all" does not include: only goes in when marked on purpose (on Revy, in `maisContas`).
export const SO_MARCADAS = Object.freeze(["whatsapp"]);
// Account that once existed and no longer does (the brain's GitHub, by token). An old sheet that still lists it is read without error; it goes away on the next save.
const CONTAS_APOSENTADAS = Object.freeze(["github"]);
const semAposentadas = (v) => v.filter((c) => !CONTAS_APOSENTADAS.includes(c));

const LIMITES = { nome: 40, faz: 160, instrucoes: 4000, papel: 20, grupo: 30 };
const ID_AGENTE = /^[a-z](?:[a-z0-9]|-(?=[a-z0-9]))*$/;
const REVY_PADRAO = { nome: "Revy", personagem: "revy", faz: "", instrucoes: "", contas: "todas", semContas: [], maisContas: [] };

const contaValida = (c) => typeof c === "string" && (CONTAS_ESPECIAIS.includes(c) || ID_CONTA.test(c));
// Revy's semContas: what the owner unchecked. It only removes from Revy's set, never adds; read from a file, invalid entries disappear.
const semContasLidas = (v) => (Array.isArray(v) ? [...new Set(v.filter(contaValida))] : []);
// Revy's maisContas: the opposite, what only goes in when marked. Only names in SO_MARCADAS; any other disappears.
const maisContasLidas = (v) => (Array.isArray(v) ? SO_MARCADAS.filter((c) => v.includes(c)) : []);
function validarSemContas(v) {
  if (!Array.isArray(v)) throw erro(400, "As contas desmarcadas devem ser uma lista.");
  v = semAposentadas(v);
  for (const c of v) if (!contaValida(c)) throw erro(400, `Conta inválida: ${String(c)}.`);
  return [...new Set(v)];
}

export function idValido(id) { return typeof id === "string" && ID_AGENTE.test(id); }

// Entry id in the gateway: Revy is just the person; the other agents are person--agent.
export function idDaEntrada(pessoa, agente) { return agente === REVY ? pessoa : `${pessoa}--${agente}`; }
export function pessoaDaEntrada(entrada) { const i = entrada.indexOf("--"); return i < 0 ? entrada : entrada.slice(0, i); }
export function agenteDaEntrada(entrada) { const i = entrada.indexOf("--"); return i < 0 ? REVY : entrada.slice(i + 2); }
// Revy called by another agent (perguntar_ao_agente, ops/agent/delegation.mjs) runs in a separate entry, person--revy,
// with the agent profile (ops/agent/config.mjs): no shell, no browser, files only in its own area.
export function entradaDaRevyChamada(pessoa) { return `${pessoa}--${REVY}`; }
export function ehRevyChamada(entrada) { return typeof entrada === "string" && entrada.endsWith(`--${REVY}`) && agenteDaEntrada(entrada) === REVY; }

// Each person's gateway entries: Revy (the person's slug) and the agents (person--agent) that already have a folder in
// estado/agents. Looking at the folder, not the agent registry, also covers the conversation of a deleted agent.
export function entradasDasPessoas(pessoas, estado) {
  let pastas = [];
  try { pastas = readdirSync(join(estado, "agents")); } catch { /* no folder: only the Revys */ }
  const agentes = pastas.filter((n) => { const i = n.indexOf("--"); return i > 0 && pessoas.includes(n.slice(0, i)) && idValido(n.slice(i + 2)); }).sort();
  return [...pessoas, ...agentes];
}

export function slugDoNome(nome, existentes = []) {
  let base = String(nome ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "").slice(0, 40).replace(/-$/, "");
  if (!base) base = "agente";
  else if (!/^[a-z]/.test(base)) base = `agente-${base}`;
  // 40 already with prefix and suffix: the conversation database rejects an id longer than 41 (ops/company/conversations.mjs).
  const cortar = (max) => base.slice(0, max).replace(/-$/, "");
  let slug = cortar(40);
  for (let n = 2; existentes.includes(slug); n++) slug = `${cortar(40 - `-${n}`.length)}-${n}`;
  return slug;
}

export function validarAgente(dados) {
  if (!dados || typeof dados !== "object" || Array.isArray(dados)) throw erro(400, "Dados do agente inválidos.");
  const texto = (campo, rotulo, obrigatorio) => {
    const v = dados[campo];
    if (typeof v !== "string") throw erro(400, `${rotulo} deve ser um texto.`);
    const t = v.trim();
    if (obrigatorio && !t) throw erro(400, `${rotulo} não pode ficar vazio.`);
    if (t.length > LIMITES[campo]) throw erro(400, `${rotulo} passa de ${LIMITES[campo]} caracteres.`);
    return t;
  };
  const nome = texto("nome", "O nome", true);
  const faz = texto("faz", "O campo 'faz'", false);
  const instrucoes = texto("instrucoes", "As instruções", false);
  if (!PERSONAGENS.includes(dados.personagem)) throw erro(400, `Personagem desconhecido: ${String(dados.personagem)}.`);
  if (!Array.isArray(dados.contas)) throw erro(400, "As contas devem ser uma lista.");
  const contasDoAgente = semAposentadas(dados.contas);
  for (const c of contasDoAgente)
    if (typeof c !== "string" || !(CONTAS_ESPECIAIS.includes(c) || ID_CONTA.test(c))) throw erro(400, `Conta inválida: ${String(c)}.`);
  if (BLOCOS.filter((b) => dados[b] !== undefined).length > 1) throw erro(400, DOIS_TIPOS);
  const esteira = dados.esteira !== undefined ? { esteira: validarEsteira(dados.esteira) } : {};
  const prospeccao = dados.prospeccao !== undefined ? { prospeccao: validarProspeccao(dados.prospeccao) } : {};
  const openSource = dados.openSource !== undefined ? { openSource: validateOpenSource(dados.openSource) } : {};
  // Short label and group of the Team list: optional, one line only; empty stays out of the record.
  const curto = (campo, rotulo) => {
    if (dados[campo] === undefined) return {};
    const t = texto(campo, rotulo, false).replace(/\s+/g, " ");
    return t ? { [campo]: t } : {};
  };
  // `aprende`: saves by itself the preferences of whoever talks to it. Applies to every type (Developer and Prospecting too).
  if (dados.aprende !== undefined && typeof dados.aprende !== "boolean") throw erro(400, "A chave 'Aprende com você' deve ser ligada ou desligada.");
  const aprende = dados.aprende === true && !openSource.openSource ? { aprende: true } : {};
  return { nome, personagem: dados.personagem, faz, instrucoes, contas: openSource.openSource ? [] : [...new Set(contasDoAgente)], ...curto("papel", "O papel"), ...curto("grupo", "O grupo"), ...aprende, ...esteira, ...prospeccao, ...openSource };
}

const DOIS_TIPOS = "Um agente não pode ser de dois tipos.";
// The block that gives the agent its type (tipoDoAgente).
const BLOCOS = ["esteira", "prospeccao", "openSource"];

// File root: { agentes: { id: agent }, apagados: [id] }. Missing = empty; broken or wrongly shaped throws.
function lerRaiz(raiz) {
  const arquivo = arquivoAgentes(raiz);
  let texto;
  try { texto = readFileSync(arquivo, "utf8"); } catch (e) {
    if (e.code === "ENOENT") return {};
    throw new Error(`Não consegui ler ${relativo.agentes}: ${e.message}`);
  }
  let dados;
  try { dados = JSON.parse(texto); } catch (e) { throw new Error(`${relativo.agentes} está quebrado: ${e.message}`); }
  if (!objeto(dados)) throw new Error(`${relativo.agentes} deve ser um objeto com a chave "agentes".`);
  if (dados.agentes !== undefined && !objeto(dados.agentes)) throw new Error(`"agentes" em ${relativo.agentes} deve ser um objeto id -> agente.`);
  return dados;
}
const lerArquivo = (raiz) => lerRaiz(raiz).agentes ?? {};

// `esteira` block written by hand or by an old version: an invalid one takes the default and warns, never throws.
function esteiraLida(id, bruto) {
  try { return validarEsteira(bruto); } catch (e) {
    console.warn(`config/agentes.json: esteira de ${id} inválida (${e.message}); vale o padrão`);
    return { ...structuredClone(ESTEIRA_PADRAO), ...desligados(bruto) };
  }
}
const comEsteiraLida = (id, a) => (objeto(a) && a.esteira !== undefined ? { ...a, esteira: esteiraLida(id, a.esteira) } : a);

// `prospeccao` block: same rule as the pipeline's, an invalid one takes the default and warns.
function prospeccaoLida(id, bruto) {
  try { return validarProspeccao(bruto); } catch (e) {
    console.warn(`config/agentes.json: prospeccao de ${id} inválida (${e.message}); vale o padrão`);
    return structuredClone(PROSPECCAO_PADRAO);
  }
}
const comProspeccaoLida = (id, a) => (objeto(a) && a.prospeccao !== undefined ? { ...a, prospeccao: prospeccaoLida(id, a.prospeccao) } : a);

// The type comes from the block the agent has: esteira = developer, prospeccao = prospecting, openSource = open-source, none = common.
// openSource comes first and counts even when invalid: it is the closed type, and in doubt it stays closed.
export function tipoDoAgente(agente) {
  if (agente?.openSource !== undefined) return OPEN_SOURCE;
  if (agente?.esteira !== undefined) return "desenvolvedor";
  if (agente?.prospeccao !== undefined) return "prospeccao";
  return "comum";
}

export function lerAgentes(raiz) {
  const gravado = lerArquivo(raiz);
  const { revy, ...brutos } = gravado;
  const outros = Object.fromEntries(Object.entries(brutos).filter(([id, v]) => idValido(id) && objeto(v)).map(([id, v]) => [id, v.openSource !== undefined ? closedAgent(id, v) : comProspeccaoLida(id, comEsteiraLida(id, v))]));
  const revyFinal = { ...REVY_PADRAO, ...(objeto(revy) ? revy : {}), contas: "todas" };
  revyFinal.semContas = semContasLidas(revyFinal.semContas);
  revyFinal.maisContas = maisContasLidas(revyFinal.maisContas);
  return { [REVY]: revyFinal, ...outros };
}

function gravar(raiz, agentes, resto = {}) {
  gravarAtomico(arquivoAgentes(raiz), JSON.stringify({ ...lerRaiz(raiz), agentes, ...resto }, null, 2) + "\n");
  return relativo.agentes;
}

// With Claude chosen, its account must exist in the registry (lerContas) when the owner picks it now: a new account, or the
// model that becomes Claude. An account that later vanishes from the registry does not block saving something else; the run is what fails.
// DeepSeek and Ember use no account: whatever is left in the field does not matter.
function conferirContaDaProspeccao(raiz, novo, antigo) {
  if (!novo || novo.modelo !== CLAUDE_CODE.ref || (antigo && novo.conta === antigo.conta && novo.modelo === antigo.modelo)) return;
  const existentes = lerContas(raiz).contas.map((c) => c.nome);
  if (novo.conta !== null && !existentes.includes(novo.conta)) throw erro(400, `A conta da prospecção não existe: ${novo.conta}.`);
  if (novo.conta === null && !existentes.includes(CONTA_DA_PROSPECCAO)) throw erro(400, `A conta da prospecção padrão (${CONTA_DA_PROSPECCAO}) não existe: escolha uma conta do Claude.`);
}

// The open source agent's account must exist when chosen; one that vanished later does not block saving something else.
function conferirContaDoOpenSource(raiz, novo, antigo) {
  if (!novo || novo.account === antigo?.account) return;
  if (!lerContas(raiz).contas.some((c) => c.nome === novo.account)) throw erro(400, "A conta do Claude do agente de código aberto não existe.");
}

// The ids that have already belonged to an agent. The id links the conversation, folder and session to the agent: reused, the new one would open with the
// old one's conversations in the list. `apagados` is noted on deletion; the folder is the one the sync did not remove (without AGENTE.md, or of
// someone who left the registry).
function idsUsados(raiz) {
  const pastas = (p) => { try { return readdirSync(p); } catch { return []; } }, privado = join(raiz, "privado");
  const { agentes = {}, apagados } = lerRaiz(raiz);
  return [REVY, ...Object.keys(agentes), ...(Array.isArray(apagados) ? apagados : []), ...pastas(privado).flatMap((pessoa) => pastas(join(privado, pessoa, "agentes")))];
}

// `usados`: other ids that cannot come back (those with conversations in the database, which cannot be read from here).
export function criarAgente(raiz, dados, agora = Date.now(), usados = []) {
  // `faltaSeApresentar`: only the agent created now introduces itself in the first conversation; Revy and existing ones have no mark.
  const agente = { ...validarAgente(dados), criadoEm: new Date(agora).toISOString(), ...(dados.openSource === undefined && { faltaSeApresentar: true }) };
  // The task chat is on without the key. A new Developer has it written: none of its routines is from before the chat (rotinaDeAntesDoChat, tasks-tools.mjs).
  if (agente.esteira && dados.esteira.chat === undefined) agente.esteira = { ...agente.esteira, chat: true };
  conferirContaDaProspeccao(raiz, agente.prospeccao, null);
  conferirContaDoOpenSource(raiz, agente.openSource, null);
  const id = slugDoNome(agente.nome, [...idsUsados(raiz), ...usados]);
  const arquivo = gravar(raiz, { ...lerArquivo(raiz), [id]: agente });
  return { id, agente, arquivo };
}

export function salvarAgente(raiz, id, dados) {
  const gravado = lerArquivo(raiz);
  if (id !== REVY && !Object.hasOwn(gravado, id)) throw erro(404, `Agente não encontrado: ${id}.`);
  const novo = validarAgente(dados);
  // The block that did not come stays saved (below): sending the other type's block would leave the agent with both.
  for (const um of BLOCOS) for (const outro of BLOCOS) {
    if (um !== outro && dados[um] !== undefined && gravado[id]?.[outro] !== undefined) throw erro(400, DOIS_TIPOS);
  }
  // The open source type is only born on create: an agent that already talked has history, routines and memory that cannot move to it.
  if (dados.openSource !== undefined && gravado[id]?.openSource === undefined) throw erro(400, "Um agente que já existe não vira de código aberto: crie outro.");
  // Whoever does not send `esteira` (the old Configure screen) does not erase the saved block.
  if (dados?.esteira === undefined && gravado[id]?.esteira !== undefined) novo.esteira = esteiraLida(id, gravado[id].esteira);
  // The dashboard does not edit the brakes and sends the pipeline without them: what is already saved stays, instead of going back to the default.
  if (dados?.esteira !== undefined && dados.esteira.freios === undefined && gravado[id]?.esteira?.freios !== undefined) novo.esteira = { ...novo.esteira, freios: esteiraLida(id, gravado[id].esteira).freios };
  // Same for the pipeline chat and its terminal: the screen does not know them, so it neither turns them off nor back on.
  for (const k of ["chat", "terminal"]) {
    const salvo = gravado[id]?.esteira === undefined ? undefined : esteiraLida(id, gravado[id].esteira)[k];
    if (dados?.esteira !== undefined && dados.esteira[k] === undefined && salvo !== undefined) novo.esteira = { ...novo.esteira, [k]: salvo };
  }
  // Same for `prospeccao`: saving without the block does not erase it.
  if (dados?.prospeccao === undefined && gravado[id]?.prospeccao !== undefined) novo.prospeccao = prospeccaoLida(id, gravado[id].prospeccao);
  else conferirContaDaProspeccao(raiz, novo.prospeccao, gravado[id]?.prospeccao !== undefined ? prospeccaoLida(id, gravado[id].prospeccao) : null);
  // Same for `openSource`; its agent stays without accounts and without learning, whatever the screen sends.
  if (gravado[id]?.openSource !== undefined) {
    if (dados.openSource === undefined) novo.openSource = gravado[id].openSource;
    else conferirContaDoOpenSource(raiz, novo.openSource, gravado[id].openSource);
    novo.contas = []; delete novo.aprende;
  }
  // The Telegram bot is connected by definirBot, not by the form: saving without `telegram` does not erase it. The agent's
  // number likewise (definirNumeroDoAgente): the sheet never sends or erases it.
  if (id !== REVY && gravado[id]?.telegram !== undefined) novo.telegram = gravado[id].telegram;
  if (id !== REVY && gravado[id]?.whatsapp === true) novo.whatsapp = true; else delete novo.whatsapp;
  // Whoever does not send role, group, `aprende` or `cor` (the sheet never sends the color) does not erase them; Revy stays outside groups.
  for (const campo of ["papel", "grupo", ...(novo.openSource === undefined ? ["aprende"] : []), "cor"]) if (dados?.[campo] === undefined && gravado[id]?.[campo] !== undefined) novo[campo] = gravado[id][campo];
  if (id === REVY) delete novo.grupo;
  const semContas = dados?.semContas !== undefined ? validarSemContas(dados.semContas) : semContasLidas(gravado[REVY]?.semContas);
  const maisContas = maisContasLidas(dados?.maisContas !== undefined ? dados.maisContas : gravado[REVY]?.maisContas);
  const agente = id === REVY ? { ...novo, contas: "todas", semContas, ...(maisContas.length ? { maisContas } : {}) } : { ...novo, ...(gravado[id].criadoEm !== undefined ? { criadoEm: gravado[id].criadoEm } : {}), ...(gravado[id].faltaSeApresentar === true ? { faltaSeApresentar: true, ...(gravado[id].apresentacaoIniciadaEm !== undefined ? { apresentacaoIniciadaEm: gravado[id].apresentacaoIniciadaEm } : {}) } : {}) };
  const arquivo = gravar(raiz, { ...gravado, [id]: agente });
  return { id, agente, arquivo };
}

// Marks a SO_MARCADAS account in `ids` and removes it from all others, without touching the rest of the sheets. Returns the file, or null if nothing changed.
export function marcarConta(raiz, conta, ids) {
  if (!SO_MARCADAS.includes(conta)) throw erro(400, "Conta inválida.");
  if (!Array.isArray(ids)) throw erro(400, "Os agentes devem ser uma lista.");
  const gravado = lerArquivo(raiz), todos = lerAgentes(raiz);
  for (const id of ids) if (!Object.hasOwn(todos, id)) throw erro(404, "Esse agente não existe mais.");
  const novo = { ...gravado };
  for (const id of Object.keys(todos)) {
    const campo = id === REVY ? "maisContas" : "contas", lista = Array.isArray(gravado[id]?.[campo]) ? gravado[id][campo] : [];
    if (lista.includes(conta) === ids.includes(id)) continue;
    novo[id] = { ...(objeto(gravado[id]) ? gravado[id] : {}), [campo]: ids.includes(id) ? [...lista, conta] : lista.filter((c) => c !== conta) };
  }
  return JSON.stringify(novo) === JSON.stringify(gravado) ? null : gravar(raiz, novo);
}

// Turns only the "Learns from you" switch on or off (Memory screen): the rest of the sheet stays as it is in the file.
export function definirAprende(raiz, id, ligado) {
  if (typeof ligado !== "boolean") throw erro(400, "A chave 'Aprende com você' deve ser ligada ou desligada.");
  const gravado = lerArquivo(raiz);
  if (!idValido(id) || !Object.hasOwn(gravado, id)) throw erro(404, "Esse agente não existe mais.");
  if (ligado && gravado[id]?.openSource !== undefined) throw erro(400, "O agente de código aberto não aprende: ele lê texto de estranhos.");
  const { aprende, ...resto } = gravado[id];
  const agente = ligado ? { ...resto, aprende: true } : resto;
  const arquivo = gravar(raiz, { ...gravado, [id]: agente });
  return { id, agente, arquivo };
}

// Conversation color (chat settings drawer): "#rrggbb" saved in lowercase, or null to go back to the default. Touches only that
// key; Revy has its own too. Changes nothing in the gateway: it is only the screen.
const COR = /^#[0-9a-f]{6}$/i;
export function definirCor(raiz, id, cor) {
  if (cor !== null && (typeof cor !== "string" || !COR.test(cor))) throw erro(400, "Cor inválida.");
  const gravado = lerArquivo(raiz);
  if (!idValido(id) || (id !== REVY && !Object.hasOwn(gravado, id))) throw erro(404, "Esse agente não existe mais.");
  const { cor: _antiga, ...resto } = objeto(gravado[id]) ? gravado[id] : {};
  const agente = cor === null ? resto : { ...resto, cor: cor.toLowerCase() };
  const arquivo = gravar(raiz, { ...gravado, [id]: agente });
  return { id, agente, arquivo };
}

// The new agent's introduction. `faltaSeApresentar` is only removed when the message was saved (`concluirApresentacao`). Whoever asks for the
// introduction claims it before running: `apresentacaoIniciadaEm` blocks the second tab (one message). A claim older than
// 10 min without a message (dashboard restarted midway) counts again; `devolverApresentacao` reopens it at once when the message failed.
const ESPERA_DA_APRESENTACAO_MS = 10 * 60 * 1000;
export function reivindicarApresentacao(raiz, id, agora = Date.now()) {
  if (id === REVY || !idValido(id)) return false;
  const gravado = lerArquivo(raiz), a = gravado[id];
  if (!objeto(a) || a.faltaSeApresentar !== true) return false;
  const inicio = Date.parse(a.apresentacaoIniciadaEm);
  if (Number.isFinite(inicio) && agora - inicio < ESPERA_DA_APRESENTACAO_MS) return false;
  gravar(raiz, { ...gravado, [id]: { ...a, apresentacaoIniciadaEm: new Date(agora).toISOString() } });
  return true;
}
function tirarDaApresentacao(raiz, id, campos) {
  const gravado = lerArquivo(raiz);
  if (id === REVY || !objeto(gravado[id]) || !campos.some((c) => c in gravado[id])) return;
  const resto = { ...gravado[id] }; for (const c of campos) delete resto[c];
  gravar(raiz, { ...gravado, [id]: resto });
}
export const concluirApresentacao = (raiz, id) => tirarDaApresentacao(raiz, id, ["faltaSeApresentar", "apresentacaoIniciadaEm"]);
export const devolverApresentacao = (raiz, id) => tirarDaApresentacao(raiz, id, ["apresentacaoIniciadaEm"]);

// The agent's Telegram bot: the gateway account and the token variable in .env come from the agent id.
export const contaDoBot = (id) => `agente-${id}`;
export const variavelDoBot = (id) => `TELEGRAM_BOT_TOKEN_${id.toUpperCase().replaceAll("-", "_")}`;

const USUARIO_BOT = /^[A-Za-z][A-Za-z0-9_]{3,31}$/;
export function botDoAgente(agente) {
  const t = agente?.telegram;
  if (!objeto(t) || typeof t.usuario !== "string" || !USUARIO_BOT.test(t.usuario) || !Number.isSafeInteger(t.id) || t.id <= 0) return null;
  return { usuario: t.usuario, id: t.id };
}

// Saves (or, with null, removes) the agent's `telegram` block. Keeps only username and id, never the token.
export function definirBot(raiz, id, bot) {
  if (id === REVY) throw erro(400, "A Revy usa o bot principal; não tem bot de agente.");
  const gravado = lerArquivo(raiz);
  if (!Object.hasOwn(gravado, id)) throw erro(404, `Agente não encontrado: ${id}.`);
  const { telegram: _antigo, ...resto } = gravado[id];
  let agente = resto;
  if (bot !== null) {
    const valido = botDoAgente({ telegram: bot });
    if (!valido) throw erro(400, "Bot do Telegram inválido.");
    agente = { ...resto, telegram: valido };
  }
  return { arquivo: gravar(raiz, { ...gravado, [id]: agente }) };
}

// Turns the agent's own number on (true) or off: the gateway account agente-<id> (ops/channel/whatsapp.mjs). Revy uses the
// usual channel (client modules) and does not go through here.
export function definirNumeroDoAgente(raiz, id, ligado) {
  if (id === REVY) throw erro(400, "A Revy usa o canal principal; não tem número de agente.");
  if (typeof ligado !== "boolean") throw erro(400, "Ligado deve ser verdadeiro ou falso.");
  const gravado = lerArquivo(raiz);
  if (!idValido(id) || !Object.hasOwn(gravado, id) || !objeto(gravado[id])) throw erro(404, "Esse agente não existe mais.");
  const { whatsapp: _antes, ...resto } = gravado[id];
  return { arquivo: gravar(raiz, { ...gravado, [id]: ligado ? { ...resto, whatsapp: true } : resto }) };
}

export function apagarAgente(raiz, id) {
  if (id === REVY) throw erro(400, "A Revy não se apaga.");
  const gravado = lerArquivo(raiz);
  if (!Object.hasOwn(gravado, id)) throw erro(404, `Agente não encontrado: ${id}.`);
  const { [id]: _fora, ...resto } = gravado, { apagados } = lerRaiz(raiz);
  return { arquivo: gravar(raiz, resto, { apagados: [...new Set([...(Array.isArray(apagados) ? apagados : []), id])] }) };
}
