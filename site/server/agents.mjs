// HTTP adapter of the Team screen: the agent registry (config/agentes.json) with accounts resolved by the Composio
// owner registry. Only the owner gets here (the server checks first).
import { readFileSync, rmSync } from 'node:fs';
import { lerAgentes, criarAgente, definirAprende, salvarAgente, apagarAgente, slugDoNome, idValido, tipoDoAgente, botDoAgente, variavelDoBot, REVY, PERSONAGENS } from '../../ops/agent/agents.mjs';
import { definirVariavel, lerVariaveis } from '../../ops/common/env-file.mjs';
import { arquivoAgentes, arquivoCrons, arquivoPessoas, relativo } from '../../ops/common/paths.mjs';
import { erro, gravarAtomico } from '../../ops/common/util.mjs';
import { lerCrons } from '../../ops/approval/crons.mjs';
import { proporCron } from '../../ops/company/brain.mjs';
import { ARQUIVO_PROJETOS_AGENTES, esquecerAgente } from '../../ops/company/agent-projects.mjs';
import { FAZ_REVY } from '../public/characters.mjs';
import { caminhoDaMarca } from '../../ops/connections/composio.mjs';
import { lerDonas, podeUsar } from '../../ops/connections/composio-owners.mjs';
import { conexoesDaEntrada, lerConexoes, diretasVivas } from '../../ops/connections/entry-connections.mjs';
import { moduloLigado } from '../../ops/common/client.mjs';
import { donoDoWhatsapp, lerSituacoes, pessoasComConta } from '../../ops/connections/personal-whatsapp/common.mjs';
import { lerPessoas, sincronizar, agentesDaPessoa, gravarPessoas, donoDe } from '../../ops/people/person.mjs';
import { navegadoresConfigurados } from '../../ops/connections/browser-mcp.mjs';
import { baixarMarcas, CATALOGO, lerContasSalvas, temMarca } from '../../ops/connections/composio.mjs';
import { nomeDe } from './profile.mjs';
import { lerModelos, modeloPorId, cronDoModelo } from '../../ops/agent/agent-templates.mjs';
import { idiomaDaPessoa } from '../../ops/agent/language.mjs';
import { lerContas } from '../../ops/claude-code/accounts.mjs';
import { seletorDoTipo, seletoresDosTipos } from '../../ops/agent/model.mjs';
import { CONTA_DA_PROSPECCAO, PROSPECCAO_PADRAO } from '../../ops/prospecting/config.mjs';
import { ESTEIRA_PADRAO } from '../../ops/pipeline/config.mjs';
import { SKILLS_DA_ETAPA, ETAPAS_NO_AR } from '../../ops/pipeline/stages.mjs';
import { OPEN_SOURCE } from '../../ops/open-source/config.mjs';
import { removeKey } from '../../ops/open-source/key.mjs';
import { blockForScreen, checkBlock, mergeBlock, openSourceOn } from './open-source-screen.mjs';

// The Composio accounts `pessoa` (the owner) can use.
const contasDoDono = (donas, pessoa) => Object.keys(donas).filter((c) => podeUsar(donas[c], pessoa, true))
  .map((id) => ({ id, toolkit: donas[id].toolkit, apelido: donas[id].apelido }));

// An optional registry field, which may have been edited by hand: only text counts.
const textoCurto = (v) => typeof v === 'string' ? v.trim() : '';

// Every agent's accounts, Revy included, are what `conexoesDaEntrada` gives for `pessoa` (the owner): the agent list
// already went through the owner registry, the Composio swap and, for Revy, `semContas`.
// The `esteira` block only comes out with the `desenvolvedor` module on: the conversation, Settings and the Board link come from it.
// Off, the agent becomes a common Claude agent on screen (saving without `esteira` does not erase the stored block).
export function estadoAgentes(raiz, pessoa, id = null) {
  const comEsteira = moduloLigado('desenvolvedor', raiz);
  const comProspeccao = moduloLigado('prospeccao', raiz), comOpenSource = openSourceOn(raiz);
  // The type only counts with the type's module on; off, the agent is common on screen and the stored block stays.
  const tipo = (a) => { const t = tipoDoAgente(a); return (t === 'desenvolvedor' && comEsteira) || (t === 'prospeccao' && comProspeccao) || (t === OPEN_SOURCE && comOpenSource) ? t : 'comum'; };
  const donas = lerDonas(raiz).contas;
  const conta = (id) => ({ id, toolkit: donas[id].toolkit, apelido: donas[id].apelido, ...(caminhoDaMarca(raiz, donas[id].toolkit) && { marca: caminhoDaMarca(raiz, donas[id].toolkit) }) });
  const registro = lerAgentes(raiz);
  const especial = (id) => ({ id, toolkit: id, apelido: '' });
  // An unreadable integracoes.json does not bring down the screen: without an entry, no agent shows an account (never grants).
  let entrada = null;
  try { entrada = lerConexoes(raiz); } catch { /* closes: no accounts */ }
  const contasDe = (a) => {
    if (!entrada) return [];
    // GitHub closed by the projects list stays marked here: the screen writes this list, and it returns when the agent sees all again.
    const e = conexoesDaEntrada({ ...entrada, fechaGithub: undefined, p: pessoa, a });
    return [...e.composio.map(conta), ...e.diretas.map(especial), ...['navegador', 'timesheet'].filter((c) => e[c]).map(especial), ...(e.whatsapp ? [doWhatsapp(raiz, pessoa)] : [])];
  };
  const pessoas = lerPessoas(raiz);
  // Who uses the agent: the owner on all, the collaborator on the released ones; Revy belongs to everyone. Channels come from the registry.
  const canais = (p) => [...(typeof p.numero === 'string' ? ['whatsapp'] : []), ...(Number.isSafeInteger(p.telegram?.id) && p.telegram.id > 0 ? ['telegram'] : [])];
  const quem = (id) => Object.keys(pessoas).sort().filter((p) => id === REVY || agentesDaPessoa(pessoas[p], registro).includes(id))
    .map((p) => ({ pessoa: p, nome: nomeDe(raiz, p), canais: canais(pessoas[p]) }));
  // With its module off, the open source agent isn't shown: as a common one it would offer accounts, memory and a chat.
  const agentes = Object.entries(registro).filter(([, a]) => comOpenSource || tipoDoAgente(a) !== OPEN_SOURCE).map(([id, a]) => ({
    id, nome: a.nome, personagem: a.personagem, faz: a.faz || (id === REVY ? FAZ_REVY : ''), revy: id === REVY, papel: textoCurto(a.papel), grupo: id === REVY ? '' : textoCurto(a.grupo), aprende: a.aprende === true, quem: quem(id), tipo: tipo(a), ...(a.faltaSeApresentar === true && { faltaSeApresentar: true }), ...(comEsteira && a.esteira !== undefined && { esteira: a.esteira }), ...(comProspeccao && a.prospeccao !== undefined && { prospeccao: a.prospeccao }), ...(tipo(a) === OPEN_SOURCE && { openSource: blockForScreen(raiz, id, a.openSource) }),
    // The agent's Telegram bot: only the @ (the token stays in .env and never leaves here).
    // The conversation color, when the owner chose one in the settings drawer; without it the screen uses the type's.
    ...(typeof a.cor === 'string' && { cor: a.cor }),
    telegram: botDoAgente(a) ? { usuario: botDoAgente(a).usuario } : null,
    contas: contasDe(id),
  }));
  // With `id` returns only this agent, with the instructions (the Settings screen edits); a nonexistent id is 404.
  if (id !== null) {
    const um = agentes.find((a) => a.id === id);
    if (!um) throw erro(404, 'Esse agente não existe mais.');
    return { agentes: [{ ...um, instrucoes: registro[id].instrucoes ?? '' }] };
  }
  const criado = (a) => registro[a.id].criadoEm ?? '';
  return { agentes: [...agentes.filter((a) => a.revy), ...agentes.filter((a) => !a.revy).sort((a, b) => criado(a).localeCompare(criado(b)))] };
}

// Adds `ultima` (time and preview of the last message) to each agent. The conversation comes from the database, which may be down:
// past `limite` ms or on failure, the list comes out the same, without preview.
export async function comUltimas(agentes, buscar, limite = 800) {
  let por = {}, timer;
  try {
    por = await Promise.race([Promise.resolve().then(buscar), new Promise((_, no) => { timer = setTimeout(no, limite); })]) ?? {};
  } catch { /* database down or slow: no preview */ } finally { clearTimeout(timer); }
  return agentes.map((a) => ({ ...a, ultima: por[a.id] ?? null }));
}

export const gruposExistentes = (registro) => [...new Set(Object.values(registro).map((a) => textoCurto(a.grupo)).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));

// The personal WhatsApp of whoever is on screen, by the number's ending; only they themselves mark it (the rule is conexoesDaEntrada).
const doWhatsapp = (raiz, pessoa) => ({ id: 'whatsapp', toolkit: 'whatsapp', apelido: `final ${lerSituacoes(raiz)[pessoa]?.final ?? ''}`.trim(), marca: null });
export const tiposDosModelos = (modelos = lerModelos()) => [...new Set(modelos.flatMap((m) => [...m.contas, ...(m.algumaDas ?? [])]))].filter((t) => CATALOGO.includes(t));

// Downloads, in the background and once per process, the brands missing for the template gallery: they show on the next opening.
const marcasPedidas = new Set();
export async function baixarMarcasDosModelos({ raiz, env, buscar }) {
  if (!env.COMPOSIO_MCP_URL?.trim() || marcasPedidas.has(raiz)) return;
  marcasPedidas.add(raiz);
  await baixarMarcas({ raiz, slugs: tiposDosModelos(), buscar });
}

// Agent form options: accounts the owner can give (plus github/browser if configured) and characters.
// `claudeCode`: Claude Code exists on this dashboard (terminalLigado), as in the chat selector.
export function opcoesDoAgente({ raiz, env, pessoa, claudeCode = false }) {
  const marca = (toolkit) => temMarca(raiz, toolkit) ? `/marcas/composio/${toolkit}.svg` : null;
  // Unreadable connections: only what does not depend on them (browser, timesheet, brain github) appears; nothing of Composio.
  let { donas, diretas, comEscrita } = { donas: {}, diretas: [], comEscrita: new Set() };
  try { ({ donas, diretas, comEscrita } = lerConexoes(raiz)); } catch { /* fecha */ }
  const dono = donoDe(lerPessoas(raiz));
  // The address (email) of each account, when Composio said it: in Settings it tells apart two accounts of the same service.
  const enderecos = new Map(lerContasSalvas(raiz).filter((c) => c.id && c.conta).map((c) => [c.id, c.conta]));
  const contas = contasDoDono(donas, pessoa).map((c) => ({ ...c, marca: marca(c.toolkit), ...(enderecos.has(c.id) && { endereco: enderecos.get(c.id) }) }));
  const especial = (id) => ({ id, toolkit: id, apelido: '', marca: null });
  // A direct login that Composio already covers vanishes: the rule is `substituidas`.
  for (const nome of diretasVivas(diretas, donas, dono, comEscrita)) contas.push({ ...especial(nome), marca: marca(nome) });
  if (pessoa in navegadoresConfigurados(raiz, lerPessoas(raiz), env)) contas.push(especial('navegador'));
  if (env.TS_MCP_URL?.trim()) contas.push({ ...especial('timesheet'), apelido: 'login de quem fala' });
  if (donoDoWhatsapp(lerPessoas(raiz), pessoa) && pessoasComConta(raiz).includes(pessoa)) contas.push(doWhatsapp(raiz, pessoa));
  const modelos = lerModelos(undefined, idiomaDaPessoa(raiz, pessoa));
  return {
    contas, personagens: [...PERSONAGENS],
    // Ready templates of "New agent"; their `contas` are types (gmail), which the form matches with the person's accounts.
    modelos,
    // The brand of each account type the templates cite, for whoever has not connected yet; without the downloaded SVG, the screen uses the initial.
    marcas: Object.fromEntries(tiposDosModelos(modelos).filter((t) => temMarca(raiz, t)).map((t) => [t, marca(t)])),
    // The AIs of New agent, by agent type: the same list and the same marked one as the chat selector.
    seletores: seletoresDosTipos({ env, claudeCode }),
    // Existing groups, for the Group field to suggest (the text stays free).
    grupos: gruposExistentes(lerAgentes(raiz)),
    // Off, the form hides the "Develop code" idea (it would create an agent with a pipeline without routes).
    desenvolvedor: moduloLigado('desenvolvedor', raiz),
    prospeccao: moduloLigado('prospeccao', raiz),
    ...(moduloLigado('prospeccao', raiz) && { opcoesDaProspeccao: opcoesDaProspeccao(raiz, env) }),
    ...opcoesDaEsteira(),
    ...(openSourceOn(raiz) && { [OPEN_SOURCE]: true, openSourceAccounts: openSourceAccounts(raiz) }),
  };
}

function openSourceAccounts(raiz) {
  const { padrao, contas } = lerContas(raiz);
  return { default: padrao, names: contas.map((c) => c.nome) };
}

// What Prospecting Settings needs: the default, the three Claude Code models (without the key on the server, DeepSeek and Ember
// appear flagged) and the existing accounts. `contaPadrao`: the one the executor uses when the block does not say (null if it does not exist).
function opcoesDaProspeccao(raiz, env) {
  const contas = lerContas(raiz).contas.map((c) => c.nome);
  return {
    padrao: PROSPECCAO_PADRAO, contas, contaPadrao: contas.includes(CONTA_DA_PROSPECCAO) ? CONTA_DA_PROSPECCAO : null,
    // The same list as this agent's chat selector (seletorDoTipo): the same names, in the same order, and the same notice.
    modelos: seletorDoTipo('prospeccao', { env }).modelos.map(({ ref, nome, esforcos, padrao, disponivel, aviso }) => ({ ref, nome, esforcos, padrao, temChave: disponivel, aviso })),
  };
}

// What the Developer's Settings screen needs: skills per stage, the default pipeline and the stages that already run.
function opcoesDaEsteira() {
  return { skills: SKILLS_DA_ETAPA, esteiraPadrao: ESTEIRA_PADRAO, etapasNoAr: ETAPAS_NO_AR };
}

export const lerTexto = (arquivo) => { try { return readFileSync(arquivo, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } };
export const devolver = (arquivo, texto) => texto === null ? rmSync(arquivo, { force: true }) : gravarAtomico(arquivo, texto);

// One queue per root: create, save and delete run one at a time, so two equal "Create" do not become `x` and `x-2`.
// `ocupadas` counts the tasks in each root's queue (the `fila` stage shows when there is another in front).
const filas = new Map(), ocupadas = new Map();
export function naFila(raiz, tarefa) {
  ocupadas.set(raiz, (ocupadas.get(raiz) ?? 0) + 1);
  const fim = (filas.get(raiz) ?? Promise.resolve()).then(tarefa).finally(() => ocupadas.set(raiz, ocupadas.get(raiz) - 1));
  filas.set(raiz, fim.catch(() => {}));
  return fim;
}

// The stages the screen shows while the action runs: stable key, text per action.
export const ETAPAS_AGENTE = {
  fila: { criar: 'Esperando outra mudança terminar…', salvar: 'Esperando outra mudança terminar…', apagar: 'Esperando outra mudança terminar…' },
  guardar: { criar: 'Guardando o agente…', salvar: 'Guardando o agente…', apagar: 'Apagando o agente…' },
  pasta: { criar: 'Criando a pasta…', salvar: 'Atualizando a pasta…', apagar: 'Limpando a pasta…' },
  validar: { criar: 'Validando com o gateway…', salvar: 'Validando com o gateway…', apagar: 'Validando com o gateway…' },
  reiniciar: { apagar: 'Reiniciando o gateway…' },
  historico: { criar: 'Salvando no histórico…', salvar: 'Salvando no histórico…', apagar: 'Salvando no histórico…' },
};
// The stage of each request in progress, in memory; at most 50 (the oldest leaves first).
const andamentos = new Map();
const PEDIDO = /^[A-Za-z0-9-]{8,64}$/;
export const etapaDoPedido = (pedido) => andamentos.get(pedido) ?? null;

// `pedido` (from the browser) keeps the stage for the progress route; `aoEtapa` notifies each stage; `gravar` makes the commit.
export async function aplicarAgente({ pedido, aoEtapa, gravar, ...args }) {
  const id = typeof pedido === 'string' && PEDIDO.test(pedido) ? pedido : null;
  const etapa = (chave) => {
    if (id) {
      andamentos.delete(id); andamentos.set(id, { chave, texto: ETAPAS_AGENTE[chave][args.acao] ?? ETAPAS_AGENTE[chave].salvar });
      if (andamentos.size > 50) andamentos.delete(andamentos.keys().next().value);
    }
    aoEtapa?.(chave);
  };
  try {
    if (ocupadas.get(args.raiz) > 0) etapa('fila');
    const r = await naFila(args.raiz, () => aplicar({ ...args, etapa }));
    if (!gravar) return r;
    etapa('historico');
    return { ...r, commit: await gravar(r.mexidos) };
  } finally { if (id) andamentos.delete(id); }
}

// Removes a deleted agent's id from each person's list (a list that empties loses the field; "todos" stays). Returns whether anything changed.
function tirarDasPessoas(raiz, id) {
  const pessoas = lerPessoas(raiz); let mudou = false;
  for (const p of Object.keys(pessoas)) {
    const lista = pessoas[p].agentes;
    if (!Array.isArray(lista) || !lista.includes(id)) continue;
    const { agentes, ...resto } = pessoas[p], sobra = lista.filter((x) => x !== id);
    pessoas[p] = sobra.length ? { ...resto, agentes: sobra } : resto; mudou = true;
  }
  if (mudou) gravarPessoas(raiz, pessoas);
  return mudou;
}

// Delete rollback: rereads the current people and puts back only the removed id in the list of whoever had it; the rest stays.
function devolverNasPessoas(raiz, arquivo, antes, id, depois) {
  try {
    if (depois === null || readFileSync(arquivo, 'utf8') === depois) return devolver(arquivo, antes);
    const agora = JSON.parse(readFileSync(arquivo, 'utf8')), velho = JSON.parse(antes);
    for (const p of Object.keys(velho)) {
      const lista = velho[p].agentes;
      if (!agora[p] || !Array.isArray(lista) || !lista.includes(id)) continue;
      if (typeof agora[p].agentes === 'string') continue;
      const atual = Array.isArray(agora[p].agentes) ? agora[p].agentes : [];
      if (!atual.includes(id)) agora[p].agentes = [...lista.filter((x) => x === id || atual.includes(x)), ...atual.filter((x) => !lista.includes(x))];
    }
    gravarAtomico(arquivo, JSON.stringify(agora, null, 2) + '\n');
  } catch { devolver(arquivo, antes); }
}

// Registry rollback: reverts only what this action changed. While the gateway validated, another screen may have changed an
// agent's color (route outside the queue): that stays.
function devolverRegistro(arquivo, antes, depois) {
  let agora;
  try {
    agora = lerTexto(arquivo);
    if (agora === depois || agora === null || depois === null) return devolver(arquivo, antes);
    const ler = (t) => (t === null ? {} : JSON.parse(t)), a = ler(antes).agentes ?? {}, d = ler(depois).agentes ?? {}, raizDeAgora = ler(agora), v = raizDeAgora.agentes ?? {};
    const igual = (x, y) => JSON.stringify(x) === JSON.stringify(y);
    for (const id of new Set([...Object.keys(a), ...Object.keys(d)])) {
      if (igual(a[id], d[id])) continue;
      if (a[id] === undefined) { delete v[id]; continue; }
      if (d[id] === undefined || v[id] === undefined) { v[id] = a[id]; continue; }
      for (const campo of new Set([...Object.keys(a[id]), ...Object.keys(d[id])])) {
        if (igual(a[id][campo], d[id][campo]) || !igual(v[id][campo], d[id][campo])) continue;
        if (a[id][campo] === undefined) delete v[id][campo]; else v[id][campo] = a[id][campo];
      }
    }
    gravarAtomico(arquivo, JSON.stringify({ ...raizDeAgora, agentes: v }, null, 2) + '\n');
  } catch { devolver(arquivo, antes); }
}

// `parte`: the Settings screen writes one thing at a time (the text by Save; character, keys, stages and each account at once). Here the
// part goes on top of the sheet stored now, so two writes in a row, or out of order, do not overwrite each other.
// An account comes as a change ({ conta, ligada }), never as a list; turning on requires the account to be among those the owner can give.
const PARTES = ['nome', 'papel', 'grupo', 'faz', 'instrucoes', 'personagem', 'aprende', 'esteira', 'prospeccao', 'openSource'];
function fichaComAParte({ raiz, id, dados, env, pessoa }) {
  const registro = lerAgentes(raiz);
  if (!Object.hasOwn(registro, id)) throw erro(404, 'Esse agente não existe mais.');
  if (dados === null || typeof dados !== 'object' || Array.isArray(dados)) throw erro(400, 'Dados do agente inválidos.');
  const chaves = Object.keys(dados), comConta = chaves.includes('conta');
  if (!chaves.length || (comConta ? chaves.some((c) => c !== 'conta' && c !== 'ligada') : chaves.some((c) => !PARTES.includes(c)))) throw erro(400, 'Dados do agente inválidos.');
  // The type block only goes when it is what changes, and the color never: without them, salvarAgente keeps what is stored.
  const gravada = registro[id], { esteira: _e, prospeccao: _p, openSource: _o, cor: _c, ...ficha } = gravada;
  const base = { ...ficha, faz: ficha.faz ?? '', instrucoes: ficha.instrucoes ?? '', contas: Array.isArray(ficha.contas) ? ficha.contas : [] };
  // Another type's block does not come in through here: it would make the agent a type it is not.
  for (const bloco of ['esteira', 'prospeccao']) if (dados[bloco] !== undefined && gravada[bloco] === undefined) throw erro(400, 'Dados do agente inválidos.');
  if (dados.openSource !== undefined) return { ...base, ...dados, openSource: mergeBlock(raiz, id, gravada.openSource, dados.openSource) };
  if (!comConta) return { ...base, ...dados };
  const { conta, ligada } = dados;
  if (typeof conta !== 'string' || typeof ligada !== 'boolean') throw erro(400, 'Conta inválida.');
  // Unreadable connections: the list comes short and the decision would rest on data that was not read.
  try { lerConexoes(raiz); } catch { throw erro(409, 'Não consegui ler as conexões (o arquivo de integrações está com erro). Corrija e salve de novo; nada foi salvo.'); }
  if (ligada && !opcoesDoAgente({ raiz, env, pessoa }).contas.some((c) => c.id === conta)) throw erro(400, 'Essa conta não está mais disponível.');
  const com = (lista, sim) => (sim ? [...new Set([...lista, conta])] : lista.filter((c) => c !== conta));
  if (id !== REVY) return { ...base, contas: com(base.contas, ligada) };
  // Revy uses all, minus the unmarked; the personal WhatsApp only goes in marked.
  return conta === 'whatsapp' ? { ...base, maisContas: com(gravada.maisContas, ligada) } : { ...base, semContas: com(gravada.semContas, !ligada) };
}

// Writes the agent, syncs the folders and asks the gateway for the new config; if it refuses, everything goes back to what it was.
// Delete asks for the config BEFORE syncing: sync deletes the agent's work folder, and that does not come back.
const NAO_SUBIU = 'Apagado, mas o gateway não subiu de novo. Confira o painel de serviços.';
const RECUSA = { criar: 'O gateway recusou o agente novo; nada foi salvo.', salvar: 'O gateway recusou a mudança; nada foi salvo.', aprende: 'O gateway recusou a mudança; nada foi salvo.', parte: 'O gateway recusou a mudança; nada foi salvo.', apagar: 'O gateway recusou apagar o agente; nada foi apagado.' };
async function aplicar({ raiz, acao, id, dados, regenerar, reiniciar, agora = Date.now(), env = process.env, pessoa, trabalho = async () => null, usados = async () => [], etapa }) {
  if (acao !== 'criar' && !idValido(id)) throw erro(400, 'Agente inválido.');
  if (acao === 'apagar' && id === REVY) throw erro(400, 'A Revy não se apaga.');
  // With a number connected, the chip would stay connected to an account that vanishes from the config: disconnect through the dashboard first.
  if (acao === 'apagar' && lerAgentes(raiz)[id]?.whatsapp === true) throw erro(409, `Desconecte o WhatsApp de ${lerAgentes(raiz)[id].nome ?? id} antes de apagar o agente.`);
  // Work in progress would be orphaned: the reply without an agent and the card with nobody to continue it. The person stops it, in plain view.
  const emCurso = acao === 'apagar' ? await trabalho(id) : null, nomeDele = emCurso && (lerAgentes(raiz)[id]?.nome ?? id);
  if (emCurso?.card) throw erro(409, `${nomeDele} ainda tem o card ${emCurso.card} aberto. Termine ou cancele o card antes de apagar.`);
  if (emCurso) throw erro(409, `${nomeDele} está trabalhando agora. Espere terminar ou pare a resposta antes de apagar.`);
  etapa('guardar');
  // Revy's sheet only knows the accounts it showed: an account it did not show (without an owner, for example) stays as it was.
  if (acao === 'salvar' && id === REVY && pessoa !== undefined && Array.isArray(dados?.contas)) {
    try { lerConexoes(raiz); } catch { throw erro(409, 'Não consegui ler as conexões (o arquivo de integrações está com erro). Corrija e salve de novo; nada foi salvo.'); }
    const mostradas = opcoesDoAgente({ raiz, env, pessoa }).contas.map((c) => c.id), escolhidas = new Set(dados.contas);
    const antigas = lerAgentes(raiz)[REVY].semContas ?? [];
    // The personal WhatsApp is not in "todas": marked, it goes to `maisContas`, and never to `semContas`.
    const fora = mostradas.filter((c) => c !== 'whatsapp' && !escolhidas.has(c));
    const whatsapp = mostradas.includes('whatsapp') ? { maisContas: escolhidas.has('whatsapp') ? ['whatsapp'] : [] } : {};
    dados = { ...dados, ...whatsapp, semContas: [...antigas.filter((c) => !mostradas.includes(c)), ...fora] };
  }
  if (acao === 'parte') dados = fichaComAParte({ raiz, id, dados, env, pessoa });
  else if (acao === 'criar' || acao === 'salvar') checkBlock(raiz, acao === 'criar' ? null : id, dados?.openSource);
  const repoBefore = acao === 'salvar' || acao === 'parte' ? lerAgentes(raiz)[id]?.openSource?.repo : undefined;
  const arquivo = arquivoAgentes(raiz), antes = lerTexto(arquivo);
  // A deleted agent with a connected bot: its account leaves the config, but the gateway only drops it on restart.
  const comBot = acao === 'apagar' && Object.hasOwn(lerAgentes(raiz), id) && (botDoAgente(lerAgentes(raiz)[id]) !== null || Object.hasOwn(lerVariaveis(raiz), variavelDoBot(id)));
  const crons = arquivoCrons(raiz);
  const quemArq = arquivoPessoas(raiz), pessoasAntes = acao === 'apagar' ? lerTexto(quemArq) : null;
  const mexidos = [relativo.agentes];
  let resposta, movidas = new Map(), pessoasDepois = null;
  // On creation, a repeated name is refused. The id comes from the name; a renamed agent may have kept it, and one born after
  // another with the same name was deleted has the suffix.
  let jaForam = [];
  if (acao === 'criar' && typeof dados?.nome === 'string') {
    const novoId = slugDoNome(dados.nome), igual = Object.entries(lerAgentes(raiz)).find(([x, a]) => x === novoId || (/-\d+$/.test(x) && slugDoNome(a.nome) === novoId));
    if (igual) throw erro(409, `Já existe um agente com esse endereço (${igual[0]}).`);
    // Database down: what remains are the deleted ones the registry noted and the folders (criarAgente).
    try { jaForam = await usados() ?? []; } catch (e) { console.warn(`agente novo: não consegui ver os ids com conversa: ${e.message}`); }
  }
  try {
    if (acao === 'apagar') {
      // Its routines pass to Revy turned off (owner's decision, 22 Dec 2026): only the person turns them back on. `veioDe` says whose they were.
      const nome = lerAgentes(raiz)[id]?.nome ?? id;
      const lista = lerCrons(raiz).map((c) => { if (c.agente !== id) return c; movidas.set(c.id, c); const { agente, ...resto } = c; return { ...resto, ligada: false, veioDe: nome }; });
      apagarAgente(raiz, id); resposta = { id };
      if (tirarDasPessoas(raiz, id)) { mexidos.push(relativo.pessoas); pessoasDepois = lerTexto(quemArq); }
      if (movidas.size) { gravarAtomico(crons, JSON.stringify(lista, null, 2) + '\n'); mexidos.push(relativo.crons); }
    } else {
      const r = acao === 'criar' ? criarAgente(raiz, dados, agora, jaForam) : acao === 'aprende' ? definirAprende(raiz, id, dados?.aprende) : salvarAgente(raiz, id, dados);
      resposta = { id: r.id, agente: r.agente };
      // Right after the write, with nothing in between: the old key never sits beside the new repository.
      if (repoBefore !== undefined && r.agente.openSource && r.agente.openSource.repo !== repoBefore) removeKey(raiz, r.id);
    }
  } catch (e) { devolver(arquivo, antes); if (pessoasAntes !== null) devolverNasPessoas(raiz, quemArq, pessoasAntes, id, pessoasDepois); throw e; }
  const depois = lerTexto(arquivo);
  try {
    if (acao === 'apagar') { etapa('validar'); await regenerar(); etapa('pasta'); sincronizar(raiz); }
    else { etapa('pasta'); sincronizar(raiz); etapa('validar'); await regenerar(); }
  } catch {
    devolverRegistro(arquivo, antes, depois);
    // The routines go back to the agent rereading the current file: what was written in the meantime stays.
    const devolvida = ({ ligada: _l, veioDe: _v, ...c }) => { const { ligada, veioDe } = movidas.get(c.id); return { ...c, ...(ligada !== undefined && { ligada }), ...(veioDe !== undefined && { veioDe }), agente: id }; };
    if (movidas.size) { try { gravarAtomico(crons, JSON.stringify(lerCrons(raiz).map((c) => movidas.has(c.id) && c.agente === undefined ? devolvida(c) : c), null, 2) + '\n'); } catch { /* the registry is what matters */ } }
    if (pessoasAntes !== null) devolverNasPessoas(raiz, quemArq, pessoasAntes, id, pessoasDepois);
    try { sincronizar(raiz); } catch { /* what matters is that the file came back */ }
    // gateway.sh already swapped the config for the refused one before validating: generates again, now with the previous registry.
    await regenerar().catch(() => {});
    throw erro(500, RECUSA[acao]);
  }
  // The deleted agent's bot token leaves .env only now: with the gateway refusing, the agent and token stay. The same goes for
  // the projects it saw: an entry left in the file by mistake only closes.
  if (acao === 'apagar') {
    try { removeKey(raiz, id); } catch (e) { console.warn(`agente ${id}: a chave do GitHub não saiu: ${e.message}`); }
    try { if (esquecerAgente(raiz, id)) mexidos.push(ARQUIVO_PROJETOS_AGENTES); } catch (e) { console.warn(`${ARQUIVO_PROJETOS_AGENTES}: não tirei ${id}: ${e.message}`); }
    try { const variavel = variavelDoBot(id); if (Object.hasOwn(lerVariaveis(raiz), variavel)) definirVariavel(raiz, variavel, null); }
    catch { /* the agent already left; a leftover row is not read by any account */ }
  }
  let aviso;
  if (comBot) {
    etapa('reiniciar');
    try { const r = await reiniciar(); if (Array.isArray(r) && r.some((x) => x?.subiu === false)) aviso = NAO_SUBIU; }
    catch { aviso = NAO_SUBIU; }
  }
  return { ...resposta, mexidos, ...(acao === 'apagar' ? { rotinasMovidas: movidas.size } : {}), ...(aviso && { aviso }) };
}

// Created from a template with a routine: leaves the proposal in the queue (the same as the conversation's), linked to the new agent. Nothing is created
// without the owner's "yes". Unknown template or without routine: nothing. Failing to propose does not undo the agent.
export async function proporRotinaDoModelo({ raiz, pessoa, agente, modelo, agora = Date.now() }) {
  const m = typeof modelo === 'string' ? modeloPorId(modelo, undefined, idiomaDaPessoa(raiz, pessoa)) : null;
  if (!m?.rotina) return null;
  try { return (await proporCron(raiz, { pessoa, horario: cronDoModelo(m.rotina.quando), pedido: m.rotina.pedido, nome: m.rotina.pedido, agente, agora })).id; } catch (e) { console.warn(`modelo ${m.id}: não consegui propor a rotina de ${agente}: ${e.message}`); return null; }
}
