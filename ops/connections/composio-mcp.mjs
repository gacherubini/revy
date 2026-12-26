// The Connect MCP has remote executor and shell. Here the agent only sees the chosen tools of the app: reads and writes.
// In search mode (BRAIN_COMPOSIO_BUSCA=1, the Claude Code chat) they sit behind two tools: composio-search.mjs.
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { POST_COM_IMAGEM, POST_DE_TEXTO, lerIntegracoesAtivas, ehLeituraComposio, ehEscritaComposio } from './integrations.mjs';
import { linhas } from "../common/lines.mjs";
import { raizDoWorkspace } from "../common/roots.mjs";
import { REVY } from '../agent/agents.mjs';
import { contasDoRegistro, lerDonas, listarAtivas, sincronizarContas } from './composio-owners.mjs';
import { VAZIO, conexoesDaEntrada, lerConexoes } from './entry-connections.mjs';
import { moduloLigado } from '../common/client.mjs';
import { gravarAtomico } from '../common/util.mjs';
import { comQueda } from './outages.mjs';
import { DEFINICAO as POST_NOSSO, criarPostComImagem, leitorDeImagem } from './reddit-image.mjs';
import { BUSCAR, USAR, appsDaLista, buscarFerramentas, ferramentasDaBusca, instrucoesDaBusca } from './composio-search.mjs';

const objeto = v => v !== null && typeof v === 'object' && !Array.isArray(v);
function resultado(r) {
  if (r?.isError) throw new Error('Composio recusou a leitura');
  const valor = r?.structuredContent ?? r?.content?.find(c => c.type === 'text')?.text;
  return typeof valor === 'string' ? JSON.parse(valor) : valor;
}

export const expandir = (texto, env = process.env) => texto.replace(/\$\{([A-Z][A-Z0-9_]*)\}/g, (_, nome) => {
  if (!env[nome]) throw new Error('Credencial Composio ausente');
  return env[nome];
});

export function clienteComposio({ url, headers, buscar = fetch }) {
  let sessao, inicializado = false, id = 0;
  async function rpc(method, params) {
    const r = await buscar(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers, ...(sessao ? { 'mcp-session-id': sessao } : {}) }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }), signal: AbortSignal.timeout(45_000) });
    if (!r.ok) throw new Error('Não foi possível acessar a Composio');
    sessao = r.headers.get('mcp-session-id') ?? sessao;
    const s = await r.text();
    let j;
    try { j = JSON.parse(s); } catch { j = JSON.parse(s.split('\n').filter(l => l.startsWith('data: ')).at(-1).slice(6)); }
    if (j.error) throw new Error('Composio recusou o pedido');
    return j.result;
  }
  return async (name, args) => {
    if (!inicializado) {
      await rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'brain-leitura', version: '1' } });
      inicializado = true;
    }
    return rpc('tools/call', { name, arguments: args });
  };
}

// The gateway starts this adapter and asks for the list on every new conversation; fetching the definitions from Composio
// cost 2.7 s (9 Nov 2026). They are kept on disk; after 24 h the complete cache still answers at once and the renewal
// runs in the background. Only an incomplete or missing cache waits for the network, up to `prazoMs`. With the network down, the old copy counts.
export const VALIDADE_DEFINICOES = 24 * 3600_000;
const temTodas = (guardado, tools) => objeto(guardado?.definicoes) && tools.every(t => objeto(guardado.definicoes[t]?.input_schema));

export function cacheEmDisco(arquivo) {
  return {
    ler: () => { try { return JSON.parse(readFileSync(arquivo, 'utf8')); } catch { return null; } },
    gravar: (valor) => { try { gravarAtomico(arquivo, JSON.stringify(valor)); } catch { /* without cache, it is only slower */ } },
  };
}

// An error the agent may read as is (for example "pick the account"); the others become the generic sentence.
export class ErroDeUso extends Error {}

const toolkitPeloNome = tool => String(tool).split('_')[0].toLowerCase();
const PARAMETRO_CONTA = 'conta';

// `contas(app)` returns the accounts WHOEVER ASKS may use ([{ id, apelido }]), or null; may be a direct value or a Promise.
// Without it, or with null, the tool stays as it always was, without `account`. With an empty list, the app's tools vanish. `conta` pins a
// single account. Each app tool with accounts gets the `conta` parameter (enum of nicknames) which becomes `account` in MULTI_EXECUTE.
// Without `conta` and with only one allowed, uses it, read or write. With several: a read queries all and marks the origin of
// each result; a write demands the choice.
// A collaborator (BRAIN_SO_LEITURA=1) only receives the read tools of the list, even if it has writes.
export const ferramentasDoAdaptador = (tools, soLeitura) => soLeitura ? tools.filter(t => ehLeituraComposio(t)) : tools;

// Unique nicknames within the app: two equal ones get " (2)". The agent chooses by nickname; `account` goes out with the id.
export const nomearContas = lista => {
  if (!Array.isArray(lista)) return null;
  const vistos = new Map();
  return lista.map(c => { const k = String(c.apelido || c.id).toLowerCase(), n = (vistos.get(k) ?? 0) + 1; vistos.set(k, n); return { id: c.id, apelido: n > 1 ? `${c.apelido || c.id} (${n})` : (c.apelido || c.id) }; });
};

export function criarLeituras({ tools: pedidas, chamar, cache = null, agora = Date.now, contas = null, conta: contaFixa = null, toolkitDe = toolkitPeloNome, prazoMs = 10_000, lerImagem = null, postar = criarPostComImagem({ chamar, lerArquivo: lerImagem }) }) {
  if (!Array.isArray(pedidas) || pedidas.some(t => !ehLeituraComposio(t) && !ehEscritaComposio(t))) throw new Error('Somente tools explícitas do app');
  // The Reddit image post is ours, so Composio has no definition of it. Only next to the text post (integrations.mjs keeps the same rule).
  const tools = pedidas.filter(t => t !== POST_COM_IMAGEM), comImagem = tools.length < pedidas.length && tools.includes(POST_DE_TEXTO);
  const permitidas = new Set([...tools, ...(comImagem ? [POST_COM_IMAGEM] : [])]);
  let schemas;
  const buscar = async () => {
    let timer;
    const prazo = new Promise((_, no) => { timer = setTimeout(() => no(new Error('Composio não respondeu a tempo')), prazoMs); });
    try {
      const lista = resultado(await Promise.race([chamar('COMPOSIO_GET_TOOL_SCHEMAS', { tool_slugs: tools }), prazo]))?.data?.tool_schemas;
      if (!objeto(lista)) throw new Error('Composio não retornou as definições das leituras');
      return lista;
    } finally { clearTimeout(timer); }
  };
  const guardar = (guardado, lista) => cache?.gravar({ quando: agora(), definicoes: { ...(objeto(guardado?.definicoes) ? guardado.definicoes : {}), ...Object.fromEntries(tools.filter(t => objeto(lista[t])).map(t => [t, lista[t]])) } });
  let emRenovacao = null;
  async function definicoes() {
    const guardado = cache?.ler();
    const serve = temTodas(guardado, tools);
    if (serve && agora() - guardado.quando < VALIDADE_DEFINICOES) return guardado.definicoes;
    if (serve) {
      emRenovacao ??= buscar().then(lista => guardar(guardado, lista)).catch(() => {}).finally(() => { emRenovacao = null; });
      return guardado.definicoes;
    }
    let lista;
    try { lista = await buscar(); } catch (e) { if (serve) return guardado.definicoes; throw e; }
    guardar(guardado, lista);
    return lista;
  }
  async function base() {
    if (!schemas) {
      const lista = await definicoes();
      const faltam = [];
      schemas = [...permitidas].flatMap(name => {
        const nossa = name === POST_COM_IMAGEM;
        if (nossa && !objeto(lista[POST_DE_TEXTO]?.input_schema)) return [];
        const t = nossa ? POST_NOSSO : lista[name];
        if (!objeto(t?.input_schema)) { faltam.push(name); return []; }
        // A write goes marked: the gateway hook asks for the "yes" first (ops/approval/approval.mjs, precisaDeSim).
        return ehLeituraComposio(name)
          ? { name, description: `Somente leitura. ${t.description ?? name}`, inputSchema: t.input_schema, annotations: { readOnlyHint: true, destructiveHint: false } }
          : { name, description: `Ação com efeito: pede o "sim" da pessoa antes. ${t.description ?? name}`, inputSchema: t.input_schema, annotations: { readOnlyHint: false, destructiveHint: true } };
      });
      // A tool without definition does not take down the others: it stays out (names only, no secret) and the warning goes out once.
      if (faltam.length) console.error(`composio: ${faltam.length} tool(s) sem definição, ignoradas: ${faltam.slice(0, 20).join(', ')}`);
    }
    return schemas;
  }
  const nomear = nomearContas;
  async function listar() {
    if (!tools.length) return [];
    const lista = await base();
    if (!contas) return lista;
    const porApp = new Map();
    const saida = [];
    for (const t of lista) {
      const app = toolkitDe(t.name);
      if (!porApp.has(app)) porApp.set(app, Promise.resolve().then(() => contas(app)).then(nomear, () => null));
      const cs = await porApp.get(app);
      if (cs === null) { saida.push(t); continue; } // no list (or could not check): the tool stays and execution checks again
      if (!cs.length) continue; // no account allowed to this person: the tool does not even show
      const escrita = t.annotations?.readOnlyHint === false;
      const dica = escrita ? 'Conta de onde sai a ação.' : cs.length > 1 ? 'Conta a consultar. Sem ela, leio de todas e marco a origem.' : 'Conta a consultar.';
      const esquema = { ...t.inputSchema, properties: { ...(t.inputSchema.properties ?? {}), [PARAMETRO_CONTA]: { type: 'string', enum: cs.map(c => c.apelido), description: dica } } };
      if (escrita && cs.length > 1) esquema.required = [...new Set([...(t.inputSchema.required ?? []), PARAMETRO_CONTA])];
      saida.push({ ...t, inputSchema: esquema });
    }
    return saida;
  }
  const multi = (name, args, account) => name === POST_COM_IMAGEM ? postar(args, account) : chamar('COMPOSIO_MULTI_EXECUTE_TOOL', { tools: [{ tool_slug: name, arguments: args, ...(account ? { account } : {}) }], sync_response_to_workbench: false });
  async function executar(name, args) {
    if (!permitidas.has(name) || !objeto(args)) throw new Error('Leitura não permitida');
    if (contaFixa) { const { [PARAMETRO_CONTA]: _, ...resto } = args; return multi(name, resto, contaFixa); }
    const cs = contas ? nomear(await contas(toolkitDe(name))) : null;
    if (!cs) return multi(name, args);
    const { [PARAMETRO_CONTA]: escolhida, ...resto } = args;
    if (!cs.length) throw new ErroDeUso('Nenhuma conta liberada para esta pessoa neste app.');
    const nomes = cs.map(c => c.apelido).join(', ');
    if (escolhida !== undefined) {
      const c = typeof escolhida === 'string' ? cs.find(x => x.apelido.toLowerCase() === escolhida.trim().toLowerCase() || x.id === escolhida) : null;
      if (!c) throw new ErroDeUso(`Conta não liberada. Use uma destas: ${nomes}.`);
      return multi(name, resto, c.id);
    }
    if (cs.length === 1) return multi(name, resto, cs[0].id);
    if (ehEscritaComposio(name)) throw new ErroDeUso(`Há mais de uma conta. Pergunte de qual sai a ação e passe em "conta": ${nomes}.`);
    const partes = await Promise.allSettled(cs.map(c => multi(name, resto, c.id).then(resultado)));
    if (partes.every(p => p.status === 'rejected')) throw new Error('Composio recusou a leitura');
    const corpo = { contas: cs.map((c, i) => partes[i].status === 'fulfilled' ? { conta: c.apelido, resultado: partes[i].value } : { conta: c.apelido, erro: 'Não foi possível ler esta conta.' }) };
    return { content: [{ type: 'text', text: JSON.stringify(corpo) }] };
  }
  return { listar, executar, renovacao: async () => { await emRenovacao; } };
}

// `contas(app)` of one entry's adapter (person + agent): which accounts go out is decided by the single rule
// (conexoesDaEntrada, ops/connections/entry-connections.mjs), the same as the gateway config. Here only the account list the rule
// checks is assembled, and the second gate applies: an account the rule denies never goes out.
// Account list: with the migrated disk record, it (the check against Composio runs in the background, one at a time,
// at most one a minute). Without migration and with `modulos.pessoas` on, waits for Composio, as always. With pessoas
// off and no migration, no network nor writing: the config/integracoes.json accounts count (today's labels); without
// them, the owner's Revy uses the single Composio account as before (`null`, composioAoVivo of the rule).
// `pessoa` (BRAIN_PESSOA) owns the accounts; `falante` (BRAIN_FALANTE) is who is talking and whom the rule checks (p).
// Without `falante`, only the owner's Revy sees their accounts: an agent without speaker sees none. Without `pessoa`, no account.
// Any unreadable state (people, agents, registry, integrations): no account, never the unchecked list.
export function contasDoDono({ raiz, pessoa, agente = REVY, falante, apps, chamar, agora = Date.now }) {
  const quem = falante || (agente === REVY ? pessoa : '');
  let conferida = 0, emCurso = null;
  const conferir = () => emCurso ??= listarAtivas(chamar, apps).then(ativas => sincronizarContas({ raiz, ativas })).finally(() => { emCurso = null; });
  return async app => {
    if (!pessoa || !quem) return [];
    let falhaDeRede = null;
    const contas = await (async () => {
    try {
      const pessoasLigado = moduloLigado('pessoas', raiz);
      const base = lerConexoes(raiz);
      // The rule first: an entry it denies (a collaborator's Revy, an agent outside the sheet) neither waits for nor touches Composio.
      if (conexoesDaEntrada({ ...base, p: quem, a: agente }) === VAZIO) return [];
      let lista = contasDoRegistro(raiz), daConfig = false;
      if (lista) {
        if (pessoasLigado && agora() - conferida > 60_000) { conferida = agora(); conferir().catch(() => {}); }
      } else if (pessoasLigado) {
        try { lista = await conferir(); } catch (e) { if (e?.status === 500) return []; falhaDeRede = e; return []; }
      } else {
        lista = Object.entries(base.donas).map(([id, c]) => ({ id, toolkit: c.toolkit, apelido: c.apelido || id, dona: c.dona }));
        daConfig = true;
      }
      const donas = daConfig ? base.donas : Object.fromEntries(lista.map(c => [c.id, { toolkit: c.toolkit, dona: c.dona ?? null, apelido: c.apelido }]));
      const r = conexoesDaEntrada({ ...base, donas, migrado: daConfig ? base.migrado : true, p: quem, a: agente });
      // Without pessoas: an app without a listed account in config stays on the single account, only for the owner's Revy (as before).
      if (daConfig && (r.composioAoVivo || (agente === REVY && base.pessoas[quem]?.dono === true && !lista.some(c => c.toolkit === app)))) return null;
      const liberadas = new Set(r.composio);
      return lista.filter(c => c.toolkit === app && liberadas.has(c.id)).map(c => ({ id: c.id, apelido: c.apelido }));
    } catch { return []; }
    })();
    if (falhaDeRede) throw falhaDeRede; // Composio did not answer: a usage error, not unreadable state
    return contas;
  };
}

// The adapter protocol (one JSON-RPC message at a time; null for notification). `busca` (BRAIN_COMPOSIO_BUSCA=1, the Claude
// Code chat): instead of the app tools, buscar_ferramenta and usar_ferramenta (composio-search.mjs), and the server
// instruction with the entry's apps. The list and execution are the same: `listar()` and `executar()` of criarLeituras.
const FALHA_DE_USO = 'Não foi possível concluir esta leitura. Confira a conexão da conta na Composio.';
export function criarServidor({ leituras, busca = false, toolkitDe = toolkitPeloNome }) {
  const texto = valor => ({ content: [{ type: 'text', text: JSON.stringify(valor) }] });
  async function chamar(name, args) {
    if (!busca) return leituras.executar(name, args);
    const a = objeto(args) ? args : {};
    if (name === BUSCAR) return texto(buscarFerramentas(await leituras.listar(), a, toolkitDe));
    if (name !== USAR) throw new ErroDeUso(`Use ${BUSCAR} para achar a ferramenta e ${USAR} para rodá-la.`);
    const { ferramenta, argumentos = {} } = a;
    if (typeof ferramenta !== 'string' || !objeto(argumentos)) throw new ErroDeUso(`Passe "ferramenta" (o nome que ${BUSCAR} devolveu) e "argumentos" (um objeto).`);
    // Only what this entry's list shows: the same the search sees (accounts checked). Execution checks again.
    if (!(await leituras.listar()).some(t => t.name === ferramenta)) throw new ErroDeUso(`Ferramenta "${ferramenta.slice(0, 80)}" não está nas conexões desta conversa. Procure com ${BUSCAR}.`);
    return leituras.executar(ferramenta, argumentos);
  }
  return async function responder(msg) {
    if (msg?.id === undefined) return null;
    let result, error;
    try {
      if (msg.method === 'initialize') {
        let instrucoes = null;
        if (busca) { try { instrucoes = instrucoesDaBusca(appsDaLista(await leituras.listar(), toolkitDe)); } catch { /* without the list: tools/list warns */ } }
        result = { protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'composio-leitura', version: '1' }, ...(instrucoes ? { instructions: instrucoes } : {}) };
      } else if (msg.method === 'tools/list') {
        const lista = await leituras.listar();
        result = { tools: busca ? ferramentasDaBusca(appsDaLista(lista, toolkitDe)) : lista };
      } else if (msg.method === 'tools/call') {
        try { result = await chamar(msg.params?.name, msg.params?.arguments ?? {}); }
        catch (e) { result = { isError: true, content: [{ type: 'text', text: e instanceof ErroDeUso ? e.message : FALHA_DE_USO }] }; }
      } else error = { code: -32601, message: 'Método não disponível' };
    } catch { error = { code: -32603, message: 'Não foi possível consultar as leituras da Composio' }; }
    return { jsonrpc: '2.0', id: msg.id, ...(error ? { error } : { result }) };
  };
}

// One call at a time, except the Reddit image post: it takes up to 50 s, and the other calls would hit the gateway's limit behind it.
const semFila = msg => msg?.method === 'tools/call' && [msg.params?.name, msg.params?.arguments?.ferramenta].includes(POST_COM_IMAGEM);
export async function atender(entrada, responder, escrever) {
  for await (const linha of entrada) {
    let msg;
    try { msg = JSON.parse(linha); } catch { continue; }
    const feito = responder(msg).then(r => { if (r) escrever(JSON.stringify(r) + '\n'); });
    if (!semFila(msg)) await feito;
  }
}

async function iniciar() {
  const raiz = raizDoWorkspace();
  const i = lerIntegracoesAtivas(raiz).composio;
  if (!i || i.modo !== 'leitura') throw new Error('Composio de leitura não configurada');
  // The account check runs by itself, every minute: its failure is not a usage failure and does not count as an outage.
  const chamarSemQueda = clienteComposio({ url: expandir(i.url), headers: Object.fromEntries(Object.entries(i.headers ?? {}).map(([k, v]) => [k, expandir(v)])) });
  const chamar = comQueda(chamarSemQueda, { raiz, nome: 'composio', apps: Object.keys(i.toolkits ?? {}) });
  const appDe = Object.fromEntries(Object.entries(i.toolkits ?? {}).flatMap(([app, ts]) => ts.map(t => [t, app])));
  // With BRAIN_PESSOA (one adapter per owner, composio_<p>) the accounts come from the disk record and only those the
  // person may use go in (ops/connections/composio-owners.mjs). Querying Composio app by app cost ~1 s each; the check
  // (new account, changed nickname) runs in the background, once a minute, in a single call. Before the migration there is no
  // record: then it waits for Composio. Without BRAIN_PESSOA, no account goes out.
  const pessoa = process.env.BRAIN_PESSOA ?? '';
  const contas = contasDoDono({ raiz, pessoa, agente: process.env.BRAIN_AGENTE || REVY, falante: process.env.BRAIN_FALANTE?.trim() || undefined, apps: [...new Set(Object.values(appDe))], chamar: chamarSemQueda });
  // Collaborator (BRAIN_SO_LEITURA): only the read tools, even if the owner's list has writes.
  const soLeitura = process.env.BRAIN_SO_LEITURA === '1';
  const agente = process.env.BRAIN_AGENTE || REVY, falante = process.env.BRAIN_FALANTE?.trim() || (agente === REVY ? pessoa : '');
  const leituras = criarLeituras({ lerImagem: leitorDeImagem({ raiz, pessoa: falante, agente }), tools: ferramentasDoAdaptador(i.tools, soLeitura), cache: cacheEmDisco(join(raiz, 'estado', 'cache', 'composio-definicoes.json')), contas, toolkitDe: t => appDe[t] ?? toolkitPeloNome(t), chamar });
  const responder = criarServidor({ leituras, busca: process.env.BRAIN_COMPOSIO_BUSCA === '1', toolkitDe: t => appDe[t] ?? toolkitPeloNome(t) });
  await atender(linhas(process.stdin), responder, linha => process.stdout.write(linha));
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) iniciar().catch(() => { console.error('Composio de leitura indisponível'); process.exitCode = 1; });
