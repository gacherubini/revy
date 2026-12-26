// HTTP adapter of the People screen -> ops/people/person.mjs and ops/approval/permissions.mjs: role, developer mark,
// exceptions per tool, team accounts and "act without approval". Only the owner gets here (the server checks first). Number does not go out:
// the screen only says whether the person has Telegram connected.
import { agentesDaPessoa, definirAgentesDaPessoa, definirPermissoes, definirTelegram, gravarPessoas, lerPessoas, registrar, sincronizar } from '../../ops/people/person.mjs';
import { slugDaPessoa, variavelDoToken } from '../../ops/people/person-base.mjs';
import { definirVariavel, lerVariaveis } from '../../ops/common/env-file.mjs';
import { fotoDe, nomeDe, preferenciasDe, salvarNome } from './profile.mjs';
import { hojeEmSaoPaulo, vigente } from '../../ops/approval/permissions.mjs';
import { lerIntegracoesAtivas } from '../../ops/connections/integrations.mjs';
import { erro } from './skills.mjs';
import { lerAgentes } from '../../ops/agent/agents.mjs';
import { naFila } from './agents.mjs';
import { readFileSync } from 'node:fs';
import { gravarAtomico } from '../../ops/common/util.mjs';
import { nomeToolkit, temMarca } from '../../ops/connections/composio.mjs';
import { marcaDaFonte } from '../../ops/connections/source-search.mjs';
import { arquivoPessoas, relativo } from "../../ops/common/paths.mjs";
import { moduloLigado } from '../../ops/common/client.mjs';
import { pessoasComWhatsapp, whatsappLigado } from '../../ops/channel/whatsapp.mjs';
import { telegramMultipessoaLigado } from '../../ops/channel/telegram-people.mjs';
import { donoDoTelegram } from '../../ops/channel/telegram.mjs';
import { EMPRESA, contasDoColaborador, lerDonas } from '../../ops/connections/composio-owners.mjs';

const SLUG = /^[a-z][a-z0-9-]*$/;
const MAX_LIBERACOES = 1000;

function registro(raiz) {
  try { return lerPessoas(raiz); } catch (e) { throw erro(500, `config/pessoas.json está inválido: ${e.message}`); }
}

// whole `registro`: who owns the bot decides whether this person's Telegram id is editable. The id never goes out.
// Team accounts the collaborator can receive through the agents: the sheet's list or, without it, the union of their agents
// (contasDoColaborador). null when the account or agent registry cannot be read: the screen hides the list and does not send it.
const donasDasContas = raiz => Object.fromEntries(Object.entries(lerDonas(raiz).contas).map(([id, c]) => [id, c.dona]));
function contasDaFicha(raiz, perfil) {
  try { return contasDoColaborador(perfil, lerAgentes(raiz), donasDasContas(raiz)); } catch { return null; }
}

const daPessoa = (raiz, id, perfil, agora, registro) => ({
  id,
  nome: nomeDe(raiz, id),
  foto: Boolean(fotoDe(raiz, id)),
  companheiro: preferenciasDe(raiz, id).companheiro ?? 'revy',
  papel: perfil.dono === true ? 'dono' : 'colaborador',
  desenvolvedor: perfil.desenvolvedor === true,
  timesheet: perfil.timesheet?.usuario ? { usuario: perfil.timesheet.usuario } : null,
  tokenSalvo: Boolean(lerVariaveis(raiz)[variavelDoToken(id)]?.trim()),
  timesheetAcoes: perfil.timesheetAcoes === true,
  agirSemAprovacao: perfil.agirSemAprovacao === true,
  contas: perfil.dono === true ? null : contasDaFicha(raiz, perfil),
  telegram: Number.isSafeInteger(perfil.telegram?.id) && perfil.telegram.id > 0,
  // Only with the channel active (read on each request); the number itself never goes out.
  ...(whatsappLigado(raiz) && { whatsapp: pessoasComWhatsapp({ [id]: perfil }).length === 1 }),
  ...(telegramMultipessoaLigado(raiz) && { telegramEditavel: id !== donoDoTelegram(registro)?.[0] }),
  // Owner: "todos". Collaborator: "todos" or the ids that still exist (without field, empty list: only Revy).
  agentes: perfil.dono === true || perfil.agentes === 'todos' ? 'todos' : agentesDaPessoa(perfil, lerAgentes(raiz)),
  liberado: (perfil.liberado ?? []).map(({ tool, modo, ate }) => ({ tool, modo, ate: ate ?? null, vigente: vigente({ ate }, agora) })),
});

// The tools of the connected integrations, grouped by app for the screen: on Composio the app is the
// toolkit stored in integracoes.json; in others, the integration itself. An invalid integration does not bring down the screen.
function aplicativos(raiz) {
  let integracoes;
  try { integracoes = lerIntegracoesAtivas(raiz); } catch { return []; }
  const marca = slug => temMarca(raiz, slug) ? `/marcas/composio/${slug}.svg` : marcaDaFonte(raiz, slug) ?? null;
  const apps = [];
  // On, Composio is one adapter per owner: a collaborator receives none of its apps, not even by exception.
  const semComposio = moduloLigado('pessoas', raiz);
  for (const [nome, i] of Object.entries(integracoes)) {
    if (semComposio && nome === 'composio') continue;
    const grupos = nome === 'composio' ? Object.entries(i.toolkits ?? {}) : [[nome, i.tools]];
    for (const [slug, tools] of grupos) apps.push({ id: `${nome}:${slug}`, slug, nome: nome === 'composio' ? nomeToolkit(slug) : (i.nome ?? nome[0].toUpperCase() + nome.slice(1)), marca: marca(slug), tools: tools.map(t => `${nome}__${t}`) });
  }
  return apps.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
}

export function estadoPessoas(raiz, agora = Date.now(), env = process.env) {
  const pessoas = registro(raiz);
  return { timesheetDisponivel: Boolean(env.TS_MCP_URL?.trim()), ...(telegramMultipessoaLigado(raiz) && { telegramMultipessoa: true }), pessoas: Object.keys(pessoas).sort().map(id => daPessoa(raiz, id, pessoas[id], agora, pessoas)), apps: aplicativos(raiz), hoje: hojeEmSaoPaulo(agora) };
}

export function pessoaValida(raiz, pessoa) {
  if (typeof pessoa !== 'string' || !SLUG.test(pessoa) || !Object.hasOwn(registro(raiz), pessoa)) throw erro(404, 'Pessoa não encontrada.');
  return pessoa;
}

// { pessoa, papel, desenvolvedor, liberado: [{ tool, modo, ate? }], contas?, agirSemAprovacao? }. Empty expiry becomes "without
// expiry". `contas` absent or null stays as is; a list writes only the accounts that are the team's (the id of an account that left or
// is "Only mine" drops out). `agirSemAprovacao` absent stays as is.
export function salvarPessoa(raiz, dados, agora = Date.now()) {
  const pessoa = pessoaValida(raiz, dados.pessoa);
  if (!Array.isArray(dados.liberado) || dados.liberado.length > MAX_LIBERACOES) throw erro(400, 'Lista de liberações inválida.');
  const liberado = dados.liberado.map(l => {
    if (!l || typeof l !== 'object') throw erro(400, 'Liberação inválida.');
    const tool = String(l.tool ?? '').trim(), ate = String(l.ate ?? '').trim();
    return { tool, modo: l.modo, ...(ate ? { ate } : {}) };
  });
  if (typeof dados.desenvolvedor !== 'boolean') throw erro(400, 'Marca de desenvolvedor inválida.');
  if (dados.agirSemAprovacao !== undefined && typeof dados.agirSemAprovacao !== 'boolean') throw erro(400, 'Confira a opção de agir sem aprovação: é ligada ou desligada.');
  let contas;
  if (dados.contas !== undefined && dados.contas !== null) {
    if (!Array.isArray(dados.contas) || dados.contas.length > MAX_LIBERACOES || !dados.contas.every(c => typeof c === 'string')) throw erro(400, 'Lista de contas inválida.');
    const donas = donasDasContas(raiz);
    contas = [...new Set(dados.contas)].filter(id => donas[id] === EMPRESA).sort();
  }
  try { definirPermissoes(raiz, pessoa, { papel: dados.papel, desenvolvedor: dados.desenvolvedor, liberado, contas, agirSemAprovacao: dados.agirSemAprovacao }); }
  catch (e) { throw erro(e.status ?? 400, e.message.replace(/^[a-z][a-z0-9-]*: /, '')); }
  const todos = lerPessoas(raiz);
  return { pessoa: daPessoa(raiz, pessoa, todos[pessoa], agora, todos) };
}

// Registration through the dashboard: name as the person is called and mobile. The profile (slug) comes from the name without accent;
export const slugDoNome = slugDaPessoa;
export function celularBr(texto) {
  const d = String(texto ?? '').replace(/\D/g, '');
  const com = d.length === 10 || d.length === 11 ? '55' + d : d;
  if (!/^55\d{10,11}$/.test(com)) throw erro(400, 'Confira o celular: DDD e número, como (51) 90000-0099.');
  return '+' + com;
}
export function adicionarPessoa(raiz, { nome, celular }, agora = Date.now()) {
  const limpo = String(nome ?? '').trim(), pessoa = slugDoNome(limpo);
  if (!pessoa) throw erro(400, 'Escreva o nome da pessoa.');
  if (Object.hasOwn(registro(raiz), pessoa)) throw erro(409, `Já existe alguém cadastrado como ${pessoa}.`);
  try { registrar(raiz, { pessoa, numero: celularBr(celular) }); }
  catch (e) { throw e.status ? e : erro(400, e.message.replace(/^[^:]+ já é de /, 'Este celular já é de ')); }
  salvarNome(raiz, pessoa, limpo);
  const todos = lerPessoas(raiz);
  return { pessoa: daPessoa(raiz, pessoa, todos[pessoa], agora, todos), mexidos: [relativo.pessoas, relativo.perfis + '/'] };
}

// Telegram id through the dashboard (piece 4): digits-only text or null to remove. Becomes Number (up to 15 digits fit exactly).
const ID_TELEGRAM = /^[1-9]\d{0,14}$/;
function gravarTelegramDaPessoa(raiz, pessoa, id) {
  pessoaValida(raiz, pessoa);
  if (id !== null && !(typeof id === 'string' && ID_TELEGRAM.test(id))) throw erro(400, 'Confira o ID: é o número da conta no Telegram, só dígitos (até 15, sem zero na frente), sem @ nem telefone.');
  try { definirTelegram(raiz, pessoa, id === null ? null : Number(id)); }
  catch (e) {
    const status = /já é de/.test(e.message) ? 409 : /não cadastrada/.test(e.message) ? 404 : 400;
    throw erro(status, e.message.charAt(0).toUpperCase() + e.message.slice(1) + '.');
  }
}
const pessoaComTelegram = (raiz, pessoa, agora) => { const todos = lerPessoas(raiz); return { pessoa: daPessoa(raiz, pessoa, todos[pessoa], agora, todos), mexidos: [relativo.pessoas] }; };

// With the telegramAgentes module off, writes and returns at once, without new config (as it always was).
// On, runs in the agent screens' queue and asks for the new config: the id goes into the allowFrom and bindings of the bot of each
// of the person's agents. If the gateway refuses, the previous id comes back.
export function definirTelegramPelaTela(raiz, { pessoa, id }, { regenerar, agora = Date.now() }) {
  if (!moduloLigado('telegramAgentes', raiz)) { gravarTelegramDaPessoa(raiz, pessoa, id); return pessoaComTelegram(raiz, pessoa, agora); }
  return naFila(raiz, async () => {
    pessoaValida(raiz, pessoa);
    const arquivo = arquivoPessoas(raiz), antes = readFileSync(arquivo, 'utf8'), antigo = lerPessoas(raiz)[pessoa].telegram;
    gravarTelegramDaPessoa(raiz, pessoa, id);
    const depois = readFileSync(arquivo, 'utf8');
    try { await regenerar(); }
    catch {
      // Rereads the current file and returns only this person's Telegram: what other screens wrote in the meantime stays.
      try {
        if (readFileSync(arquivo, 'utf8') === depois) throw new Error('sem mudança de fora');
        const atual = JSON.parse(readFileSync(arquivo, 'utf8'));
        if (atual?.[pessoa]) {
          if (antigo !== undefined) atual[pessoa].telegram = antigo; else delete atual[pessoa].telegram;
          gravarAtomico(arquivo, JSON.stringify(atual, null, 2) + '\n');
        }
      } catch { gravarAtomico(arquivo, antes); }
      // gateway.sh already swapped the config for the refused one before validating: generates again, now with the previous registry.
      await regenerar().catch(() => {});
      throw erro(500, 'O gateway recusou a mudança; nada foi salvo.');
    }
    return pessoaComTelegram(raiz, pessoa, agora);
  });
}

// The person's timesheet login and token (piece 8). The token goes only to .env (TS_TOKEN_<PERSON>, gitignored); the sheet
// keeps usuario and, if they come, id and tokenId. usuario null removes the login, token and `timesheetAcoes`. Without token, the
// .env one stays (if it does not exist, 400: a server without the variable would invalidate the whole gateway config).
// `timesheetAcoes` (optional, boolean) turns on the log/change hours actions; only goes to the registry.
// Runs in the agent screens' queue. New config only when the person's server appears or vanishes; the gateway only restarts
// when the token changed (it reads the variable at start). If the gateway refuses the config, sheet and .env go back as they were.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN = /^[A-Za-z0-9._~+/=-]{1,2000}$/; // .env is read by bash with set -u: no $, quotes, space
export function definirTimesheet({ raiz, pessoa, usuario, id, tokenId, token, timesheetAcoes, reiniciar, regenerar, env = process.env }) {
  return naFila(raiz, async () => {
    pessoaValida(raiz, pessoa);
    if (!env.TS_MCP_URL?.trim()) throw erro(409, 'O timesheet não está configurado neste servidor.');
    if (timesheetAcoes !== undefined && typeof timesheetAcoes !== 'boolean') throw erro(400, 'Confira a opção de lançar horas: é ligada ou desligada.');
    const pessoas = registro(raiz);
    const { timesheet: antes, timesheetAcoes: acoesAntes, ...resto } = pessoas[pessoa];
    const variavel = variavelDoToken(pessoa), variaveis = lerVariaveis(raiz), antigo = variaveis[variavel];
    const tinhaToken = Boolean(antigo?.trim());
    let timesheet = null;
    if (usuario !== null) {
      const login = typeof usuario === 'string' ? usuario.trim() : '';
      if (!EMAIL.test(login)) throw erro(400, 'Confira o login do timesheet: é o e-mail da conta.');
      for (const [outra, perfil] of Object.entries(pessoas)) {
        if (outra !== pessoa && typeof perfil?.timesheet?.usuario === 'string' && perfil.timesheet.usuario.toLowerCase() === login.toLowerCase()) throw erro(409, `Esse login do timesheet já é de ${nomeDe(raiz, outra) || outra}.`);
      }
      for (const [campo, valor] of [['id', id], ['tokenId', tokenId]]) if (valor !== undefined && !(typeof valor === 'string' && UUID.test(valor))) throw erro(400, `Confira o ${campo} do timesheet: deve ser um uuid.`);
      const mesmo = antes?.usuario?.toLowerCase() === login.toLowerCase();
      timesheet = { usuario: login, ...((id ?? (mesmo ? antes.id : undefined)) !== undefined && { id: id ?? antes.id }), ...((tokenId ?? (mesmo ? antes.tokenId : undefined)) !== undefined && { tokenId: tokenId ?? antes.tokenId }) };
      if (token === undefined || token === null) {
        if (antes?.usuario && !mesmo) throw erro(400, 'Para trocar o login do timesheet, informe o token novo.');
        if (!tinhaToken) throw erro(400, 'Informe o token do timesheet.');
      }
    }
    let valor;
    if (usuario === null) valor = null;
    else if (token !== undefined && token !== null) {
      if (typeof token !== 'string' || !TOKEN.test(token.trim())) throw erro(400, 'Token inválido.');
      valor = token.trim();
      for (const [nome, v] of Object.entries(variaveis)) if (nome !== variavel && /^TS_TOKEN_/.test(nome) && v.trim() === valor) throw erro(409, 'Esse token do timesheet já é de outra pessoa.');
    }
    const temToken = valor === null ? false : valor !== undefined ? true : tinhaToken;
    const tokenMudou = valor === null ? antigo !== undefined : valor !== undefined && valor !== antigo;
    const servidorMudou = Boolean(antes?.usuario && tinhaToken) !== Boolean(timesheet && temToken);
    const acoes = timesheet ? (timesheetAcoes ?? acoesAntes) : undefined;

    gravarPessoas(raiz, { ...pessoas, [pessoa]: { ...resto, ...(timesheet && { timesheet }), ...(acoes !== undefined && { timesheetAcoes: acoes }) } });
    if (valor !== undefined) definirVariavel(raiz, variavel, valor);
    try {
      sincronizar(raiz);
      if (servidorMudou) await regenerar();
    } catch {
      // Returns only what this screen wrote, rereading the current file: what other screens wrote in the meantime stays.
      try {
        const agora = lerPessoas(raiz);
        if (agora[pessoa]) {
          const { timesheet: _t, timesheetAcoes: _a, ...base } = agora[pessoa];
          gravarPessoas(raiz, { ...agora, [pessoa]: { ...base, ...(antes && { timesheet: antes }), ...(acoesAntes !== undefined && { timesheetAcoes: acoesAntes }) } });
        }
      } catch { /* the .env below is what matters most to return */ }
      if (valor !== undefined) { try { definirVariavel(raiz, variavel, antigo ?? null); } catch { /* same */ } }
      try { sincronizar(raiz); } catch { /* what matters is that the file came back */ }
      // gateway.sh already swapped the config for the refused one before validating: generates again, now with the previous registry.
      await regenerar().catch(() => {});
      throw erro(500, 'O gateway recusou a mudança; nada foi salvo.');
    }
    let aviso;
    if (tokenMudou && reiniciar) {
      const r = await reiniciar();
      if (Array.isArray(r) && r.some((x) => x?.subiu === false)) aviso = 'Salvo, mas o gateway não subiu de novo. Confira o painel de serviços.';
    }
    const todos = lerPessoas(raiz);
    return { pessoa: daPessoa(raiz, pessoa, todos[pessoa], Date.now(), todos), mexidos: [relativo.pessoas], ...(aviso && { aviso }) };
  });
}

// Which agents the person uses (People screen): "todos" or a list of ids. Writes, syncs the folders and asks the gateway for the new config,
// in the same queue as aplicarAgente; if it refuses, config/pessoas.json goes back as it was.
export function salvarAgentesDaPessoa({ raiz, pessoa, agentes, regenerar, agora = Date.now() }) {
  return naFila(raiz, async () => {
    pessoaValida(raiz, pessoa);
    if (lerPessoas(raiz)[pessoa].dono === true) throw erro(400, 'O dono usa todos os agentes.');
    if (agentes !== 'todos' && !(Array.isArray(agentes) && agentes.every((a) => typeof a === 'string'))) throw erro(400, 'Agentes inválidos: use "todos" ou uma lista de ids.');
    const arquivo = arquivoPessoas(raiz), antes = readFileSync(arquivo, 'utf8');
    try { definirAgentesDaPessoa(raiz, pessoa, agentes); }
    catch (e) { gravarAtomico(arquivo, antes); throw erro(400, e.message); }
    const depois = readFileSync(arquivo, 'utf8');
    try { sincronizar(raiz); await regenerar(); }
    catch {
      // Rereads the current file and returns only this person's field: what other screens wrote in the meantime stays.
      try {
        if (readFileSync(arquivo, 'utf8') === depois) throw new Error('sem mudança de fora');
        const agora = JSON.parse(readFileSync(arquivo, 'utf8')), antigo = JSON.parse(antes)[pessoa];
        if (agora?.[pessoa]) {
          if (antigo && Object.hasOwn(antigo, 'agentes')) agora[pessoa].agentes = antigo.agentes; else delete agora[pessoa].agentes;
          gravarAtomico(arquivo, JSON.stringify(agora, null, 2) + '\n');
        }
      } catch { gravarAtomico(arquivo, antes); }
      try { sincronizar(raiz); } catch { /* what matters is that the file came back */ }
      // gateway.sh already swapped the config for the refused one before validating: generates again, now with the previous registry.
      await regenerar().catch(() => {});
      throw erro(500, 'O gateway recusou a mudança; nada foi salvo.');
    }
    const todos = lerPessoas(raiz);
    return { pessoa: daPessoa(raiz, pessoa, todos[pessoa], agora, todos), mexidos: [relativo.pessoas] };
  });
}
