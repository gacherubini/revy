// Parity of chat (`enviar`) and card stage (`rodarEtapa`): what each case hands to `rodar` (official `claude`),
// compared with record in claude-code-parity.json. Safety net of the "common core card/chat" plan:
// while refactoring only moves code, record does not change a byte.
//
// `rodar` here is fake: writes options it gets (args and flags, settings and permissions, MCP in order, environment, cwd and
// extra folders, system prompt, request notes and session) and also argv that execution.mjs `argumentos` builds with them,
// like real `rodar`. Temporary paths, engine folder, home, node and secrets become markers,
// so record is same on any machine (Windows PC, Linux Actions).
//
// Rewrite: ATUALIZAR_PARIDADE=1 node --test site/server/claude-code-parity.test.mjs
// Rewriting is accepting a change in what `claude` gets: PR rewriting says which JSON difference is on purpose and why.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { criarClaudeCode } from './claude-code.mjs';
import { argumentos, COMPACTAR_EM, SEM_CHAVE } from '../../ops/claude-code/execution.mjs';
import { CAMINHO_TEMPORARIO } from '../../ops/common/temporary.mjs';
import { COMPACTACAO, ambienteDoFilho, ambienteLivre } from '../../ops/claude-code/environment.mjs';
import { ambienteDoAjudante } from '../../ops/agent/helpers.mjs';
import { definirBrain, esforcoDaEtapa, modeloDaEtapa } from '../../ops/pipeline/config.mjs';
import { pastasDoNavegador } from '../../ops/pipeline/folder.mjs';
import { arquivoPessoas } from '../../ops/common/paths.mjs';
import { raizDoMotor } from '../../ops/common/roots.mjs';

const REGISTRO = fileURLToPath(new URL('./claude-code-parity.json', import.meta.url));
const ATUALIZAR = process.env.ATUALIZAR_PARIDADE === '1';
const BRAIN = 'acme/cerebro';
definirBrain(BRAIN);

const CONVERSA = '3a1b2c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const SESSAO_DA_ETAPA = '6f5e4d3c-2b1a-4c9d-8e7f-a1b2c3d4e5f6';
const PESSOA = 'ana';
// Invented-id agents: nothing here depends on a real agent name.
const COMUM = 'zk-comum-41', DEV = 'zk-dev-77', DEV_CONEXOES = 'zk-dev-conexoes-78', PROSP = 'zk-prosp-52';
// Fake secrets: in record become <segredo:NOME>. Dashboard environment fake too (real one varies by machine).
const SEGREDOS = { OPENCODE_API_KEY: 'oc-segredo-teste-1', COMPOSIO_MCP_URL_TESTE: 'https://composio.invalid/mcp/segredo-2', COMPOSIO_MCP_TOKEN_TESTE: 'tok-segredo-teste-3', GH_TOKEN: 'gho_segredo-teste-4', ANTHROPIC_API_KEY: 'sk-ant-segredo-teste-5', CLAUDE_CODE_OAUTH_TOKEN: 'oauth-segredo-teste-6' };
const ENV_DO_PAINEL = { PATH: '/usr/local/bin:/usr/bin', HOME: '/home/painel', LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8', XDG_RUNTIME_DIR: '/run/user/1000', ...SEGREDOS };
const MCP_ARQUIVO = '<mcp>/mcp.json';
const sondaDosNavegadores = async () => [{ id: 'vps-playwright', ok: true }, { id: 'pc-playwright', ok: false }];

// ---------- test workspace ----------
function montarRaiz(t, { cliente = {}, aprende = [], contasClaude = false } = {}) {
  const raiz = mkdtempSync(join(tmpdir(), 'cc-paridade-'));
  t.after(() => rmSync(raiz, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  mkdirSync(join(raiz, 'config'), { recursive: true });
  writeFileSync(join(raiz, 'config', 'cliente.json'), JSON.stringify({ terminal: true, repos: { donos: ['acme'], soLeitura: [] }, esteira: { donosMain: ['acme'], orgsBarradas: [], qaBarrado: [] }, ...cliente, modulos: { ...(contasClaude && { contasClaude: true }), ...cliente.modulos } }));
  writeFileSync(join(raiz, 'config', 'contas-claude.json'), JSON.stringify({ padrao: 'pessoal', contas: [{ nome: 'pessoal' }, { nome: 'trabalho' }] }));
  writeFileSync(arquivoPessoas(raiz), JSON.stringify({ [PESSOA]: { dono: true } }));
  const agentes = {
    [COMUM]: { nome: 'Comum', personagem: 'ideias', faz: 'Ajuda no dia a dia.', instrucoes: 'Seja breve.', contas: ['gmail_a'] },
    [DEV]: { nome: 'Programa', personagem: 'trabalho', faz: 'Faz código.', instrucoes: 'Seja direto.', contas: [], esteira: { etapas: {} } },
    [DEV_CONEXOES]: { nome: 'Programa com contas', personagem: 'trabalho', faz: 'Faz código.', instrucoes: 'Seja direto.', contas: ['gmail_a', 'navegador'], esteira: { etapas: {} } },
    [PROSP]: { nome: 'Caça', personagem: 'prospeccao', faz: 'Acha clientes.', instrucoes: 'Pesquise antes.', contas: [], prospeccao: {} },
  };
  for (const id of aprende) agentes[id].aprende = true;
  writeFileSync(join(raiz, 'config', 'agentes.json'), JSON.stringify({ agentes }));
  writeFileSync(join(raiz, 'config', 'integracoes.json'), JSON.stringify({ composio: { url: '${COMPOSIO_MCP_URL_TESTE}', headers: { Authorization: 'Bearer ${COMPOSIO_MCP_TOKEN_TESTE}' }, modo: 'leitura', toolkits: { gmail: ['GMAIL_FETCH_EMAILS'] } } }));
  writeFileSync(join(raiz, 'config', 'composio-contas.json'), JSON.stringify({ migrado: true, contas: { gmail_a: { toolkit: 'gmail', dona: PESSOA, apelido: 'a' } }, pendentes: [] }));
  mkdirSync(join(raiz, 'privado', PESSOA), { recursive: true });
  writeFileSync(join(raiz, 'privado', PESSOA, 'MEMORY.md'), '# Memória\n\n- 2026-12-18: prefere resposta curta\n');
  for (const [id, a] of Object.entries(agentes)) {
    mkdirSync(join(raiz, 'privado', PESSOA, 'agentes', id), { recursive: true });
    writeFileSync(join(raiz, 'privado', PESSOA, 'agentes', id, 'AGENTE.md'), `# ${a.nome}\n\n${a.faz}\n\n## Instruções\n\n${a.instrucoes}\n`);
    writeFileSync(join(raiz, 'privado', PESSOA, 'agentes', id, 'MEMORY.md'), '# Memória\n\n- 2026-12-18: PR sempre em inglês\n');
  }
  // Skill and project, for chat with context case.
  for (const s of ['anotar', 'orcar']) { mkdirSync(join(raiz, 'Skills', s), { recursive: true }); writeFileSync(join(raiz, 'Skills', s, 'SKILL.md'), `# ${s}\n`); }
  writeFileSync(join(raiz, 'SKILLS.md'), '| Skill | Quando |\n|---|---|\n| `anotar` | anota |\n| `orcar` | orça |\n');
  mkdirSync(join(raiz, 'Projects', 'casa-lima', 'arquivos'), { recursive: true });
  writeFileSync(join(raiz, 'Projects', 'casa-lima', 'projeto.json'), JSON.stringify({ nome: 'Casa Lima', descricao: '', icone: 'C', cor: '#112233', obra: null, colaboradores: [], skills: ['orcar'], criado: '2026-10-18' }));
  writeFileSync(join(raiz, 'Projects', 'casa-lima', 'INSTRUCOES.md'), 'Fale do orçamento.\n');
  return raiz;
}

// Fake deterministic cycle: fixed worktree inside root, card conversation marked as in real cycle.
function cicloFalso(raiz, { navegador = 'nenhum', iniciada = false } = {}) {
  const estados = new Map();
  return {
    estadoDe: (c) => estados.get(c) ?? null,
    preparar: async ({ conversa, repo, card = null }) => {
      const antes = estados.get(conversa), ja = antes?.iniciada ?? iniciada;
      estados.set(conversa, { nome: repo?.nome ?? null, repoTravado: Boolean(repo?.repoTravado), iniciada: ja, ...((card ?? antes?.card) != null && { card: card ?? antes.card }) });
      return { cwd: join(raiz, 'wt', conversa), branch: card != null ? `card/${card}` : 'claude/3a1b2c4d', ub: Boolean(repo?.repoTravado), primeira: !ja };
    },
    iniciou: (c) => { estados.get(c).iniciada = true; },
    parou: () => {}, consumirParado: () => false,
    guardar: async () => ({ guardou: false }),
    fechar: async () => ({ mudou: false }),
    limparParadas: async () => [],
    navegador: () => navegador,
  };
}

function criar(raiz, { ciclo, rodar, env = {} }) {
  return criarClaudeCode({ raiz, env: { ...SEGREDOS, ...env }, home: join(raiz, 'casa'), estadoPassos: () => join(raiz, 'passos'), login: async () => ({ estado: 'logado', dica: '' }), ciclo, rodar, reposDir: join(raiz, 'repos'), clonar: async () => {}, atualizar: async () => ({ ok: true }), segredos: () => Object.values(SEGREDOS), disponiveis: sondaDosNavegadores });
}

// ---------- what rodar receives, with nothing varying by machine ----------
// Functions become marker (only matters if they came); paths and secrets swapped in normalizador().
const FUNCOES = ['aoEvento', 'aoSessao', 'aoControle', 'aoLida', 'aoPergunta', 'aoProcesso'];
const ehFuncao = (v) => typeof v === 'function';

// Child environment as real `rodar` builds it (execution.mjs, outside restricted mode), from fake dashboard environment.
// A copy of those lines: plan does not touch execution.mjs; if it does, this copy changes too.
function ambienteDoClaude(o) {
  const env = o.env ?? {};
  const ambiente = { ...(o.livre ? ambienteLivre(ENV_DO_PAINEL) : ambienteDoFilho(ENV_DO_PAINEL, { ghConfigDir: '<gh-vazio>' })), ...env };
  for (const k of SEM_CHAVE) delete ambiente[k];
  if (env.CLAUDE_CONFIG_DIR) delete ambiente.CLAUDE_CODE_OAUTH_TOKEN;
  if (o.provedor) {
    delete ambiente.CLAUDE_CODE_OAUTH_TOKEN;
    ambiente.ANTHROPIC_BASE_URL = o.provedor.baseUrl;
    ambiente.ANTHROPIC_API_KEY = o.provedor.chave;
    if (o.provedor.janela) ambiente.CLAUDE_CODE_MAX_CONTEXT_TOKENS = String(o.provedor.janela);
    Object.assign(ambiente, ambienteDoAjudante(o.provedor));
  }
  Object.assign(ambiente, COMPACTACAO);
  return Object.fromEntries(Object.keys(ambiente).sort().map((k) => [k, ambiente[k]]));
}

// The argv real `rodar` would pass to `claude` (same call as execution.mjs). --settings and
// --append-system-prompt are checked here against `settings` and `sistema` fields and become marker, not to repeat.
function argvDoClaude(o) {
  const args = argumentos({ sessao: o.sessao, primeira: o.primeira, settings: o.settings, esforco: o.esforco, extraDirs: o.livre ? [...(o.extraDirs ?? []), homedir()] : o.extraDirs, leitura: o.leitura, esteira: o.esteira, entradaAberta: o.entradaAberta, mcpConfig: o.mcpConfig ? MCP_ARQUIVO : null, pluginDirs: o.pluginDirs, modelo: o.provedor ? (o.provedor.modelo ?? null) : (o.modelo ?? null), sistema: o.sistema, ajudantes: o.ajudantes, ferramentas: o.ferramentas, parciais: o.parciais });
  return args.map((a, i) => {
    if (args[i - 1] === '--settings') { assert.equal(a, JSON.stringify({ autoCompactWindow: COMPACTAR_EM, ...o.settings })); return `<settings + autoCompactWindow ${COMPACTAR_EM}>`; }
    if (args[i - 1] === '--append-system-prompt') { assert.equal(a, o.sistema); return '<sistema>'; }
    return a;
  });
}

function registroDe(o) {
  const opcoes = {};
  for (const [k, v] of Object.entries(o)) {
    if (k === 'sinal') opcoes.sinal = v ? '<sinal>' : null;
    else if (FUNCOES.includes(k)) opcoes[k] = ehFuncao(v) ? '<função>' : v ?? null;
    else if (!['bin', 'binArgs'].includes(k)) opcoes[k] = v;
  }
  return {
    args: argvDoClaude(o),
    ordemDoMcp: o.mcpConfig ? Object.keys(o.mcpConfig.mcpServers) : null,
    ambiente: ambienteDoClaude(o),
    opcoes: Object.fromEntries(Object.keys(opcoes).sort().map((k) => [k, opcoes[k]])),
  };
}

// Swaps paths for markers (longest first: temporary root lives inside home on Windows) and secrets for
// <segredo:NOME>. Each path enters raw, with forward slashes and in Windows permission rule form (//c/...).
function normalizador(raiz) {
  const bases = [[raiz, '<raiz>'], [raizDoMotor(), '<motor>'], [process.execPath, '<node>'], [homedir(), '<homedir>'], [tmpdir(), '<tmp>']];
  const trocas = [];
  for (const [p, m] of bases) {
    const barras = p.replace(/\\/g, '/');
    trocas.push([p, m], [barras, m]);
    const u = /^([A-Za-z]):(\/.*)$/.exec(barras);
    if (u) trocas.push([`//${u[1].toLowerCase()}${u[2]}`, `/${m}`]);
  }
  trocas.sort((a, b) => b[0].length - a[0].length);
  const segredos = Object.entries(SEGREDOS).sort((a, b) => b[1].length - a[1].length);
  const usuario = `como o usuário ${userInfo().username}`;
  const texto = (s) => {
    let r = s.replace(CAMINHO_TEMPORARIO, '<temporaria>');
    for (const [nome, valor] of segredos) r = r.split(valor).join(`<segredo:${nome}>`);
    for (const [de, para] of trocas) r = r.split(de).join(para);
    // Rest of path after a marker goes with forward slash (on Windows join uses \).
    r = r.replace(/(<(?:raiz|motor|node|homedir|tmp)>)([\\/][^\s"'`,;)\]]*)/g, (_, m, resto) => m + resto.replace(/\\/g, '/'));
    return r.split(usuario).join('como o usuário <usuario>');
  };
  const ir = (v) => {
    if (typeof v === 'string') return texto(v);
    if (Array.isArray(v)) return v.map(ir);
    // Windows: the stage's temporary folder goes in TEMP and TMP, not in TMPDIR.
    if (v?.CLAUDE_CODE_TMPDIR && v.TEMP === v.CLAUDE_CODE_TMPDIR) { const { TMP, ...resto } = v; return Object.fromEntries(Object.entries(resto).map(([k, x]) => [k === 'TEMP' ? 'TMPDIR' : k, ir(x)])); }
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [texto(k), ir(x)]));
    return v;
  };
  return ir;
}

// ---------- the cases ----------
// chat: same options dashboard route passes to enviar (ouvirNoMeio, aoMeio, aoProcesso).
// `env(raiz)`: what dashboard environment has extra in this case (desktop app sets BRAIN_SUPERVISOR and data folders).
const chat = (nome, { pedido = {}, raiz: r = {}, ciclo: c = {}, env = () => ({}) } = {}) => ({ nome, tipo: 'chat', pedido, raiz: r, ciclo: c, env });
// stage: card as pipeline hands to rodarEtapa (model and effort already by stage, card folder in extraDirs).
const etapa = (nome, e, { card = {}, raiz: r = {}, ciclo: c = {}, navegador = false, primeira = true } = {}) => ({ nome, tipo: 'etapa', etapa: e, card, raiz: r, ciclo: c, navegador, primeira });

const CASOS = [
  chat('chat: Revy, assinatura na conta pessoal'),
  chat('chat: Revy sem terminal (app de desktop)', { raiz: { cliente: { terminal: false, claudeSemTerminal: true } }, env: () => ({ BRAIN_SUPERVISOR: 'desktop' }) }),
  chat('chat: Revy na conta trabalho (contas ligadas)', { pedido: { conta: 'trabalho' }, raiz: { contasClaude: true } }),
  chat('chat: Revy com navegador da conversa', { ciclo: { navegador: 'vps-playwright' } }),
  chat('chat: Revy com navegador da conversa fora do ar', { ciclo: { navegador: 'pc-playwright' } }),
  chat('chat: Revy no app de desktop com o navegador do app', { ciclo: { navegador: 'local-playwright' }, raiz: { cliente: { terminal: false, claudeSemTerminal: true } },
    env: (r) => ({ BRAIN_SUPERVISOR: 'desktop', PAINEL_PORT: '8790', PLAYWRIGHT_BROWSERS_PATH: join(r, 'dados', 'navegadores'), BRAIN_NAVEGADOR_PERFIL: join(tmpdir(), 'cc-paridade-dados', 'navegador-perfil') }) }),
  chat('chat: Revy retomando a sessão', { ciclo: { iniciada: true } }),
  chat('chat: agente comum', { pedido: { agente: COMUM } }),
  chat('chat: agente comum com Aprende', { pedido: { agente: COMUM }, raiz: { aprende: [COMUM] } }),
  chat('chat: agente comum com skill e projeto', { pedido: { agente: COMUM, skill: 'anotar', chamada: true, projeto: 'casa-lima' } }),
  chat('chat: agente comum com subagentes e rotinas ligados', { pedido: { agente: COMUM }, raiz: { cliente: { modulos: { subagentes: true, rotinas: true } } } }),
  chat('chat: agente comum no DeepSeek', { pedido: { agente: COMUM, modelo: 'claude-code-deepseek', esforco: 'high' } }),
  chat('chat: agente comum no Ember', { pedido: { agente: COMUM, modelo: 'claude-code-ember', esforco: 'max' } }),
  chat('chat: Desenvolvedor fora de card', { pedido: { agente: DEV, esforco: 'high' } }),
  chat('chat: Desenvolvedor fora de card com Aprende', { pedido: { agente: DEV }, raiz: { aprende: [DEV] } }),
  chat('chat: Desenvolvedor fora de card no DeepSeek', { pedido: { agente: DEV, modelo: 'claude-code-deepseek' } }),
  chat('chat: Prospecção', { pedido: { agente: PROSP } }),
  chat('chat: Prospecção com Aprende', { pedido: { agente: PROSP }, raiz: { aprende: [PROSP] } }),
  ...['grill', 'produto', 'design', 'dev', 'qa', 'review', 'seguranca'].map((e) => etapa(`etapa ${e}: assinatura`, e)),
  etapa('etapa grill: com Aprende', 'grill', { raiz: { aprende: [DEV] } }),
  etapa('etapa dev: com Aprende', 'dev', { raiz: { aprende: [DEV] } }),
  etapa('etapa qa: com Aprende', 'qa', { raiz: { aprende: [DEV] } }),
  etapa('etapa dev: navegador próprio', 'dev', { navegador: true }),
  etapa('etapa qa: navegador próprio', 'qa', { navegador: true }),
  etapa('etapa dev: navegador da conversa', 'dev', { card: { agente: DEV_CONEXOES }, ciclo: { navegador: 'vps-playwright' } }),
  etapa('etapa dev: navegador da conversa fora do ar', 'dev', { card: { agente: DEV_CONEXOES }, ciclo: { navegador: 'pc-playwright' } }),
  etapa('etapa dev: agente com conexões', 'dev', { card: { agente: DEV_CONEXOES } }),
  etapa('etapa qa: agente com conexões', 'qa', { card: { agente: DEV_CONEXOES } }),
  etapa('etapa review: agente com conexões e Aprende', 'review', { card: { agente: DEV_CONEXOES }, raiz: { aprende: [DEV_CONEXOES] } }),
  etapa('etapa grill: DeepSeek', 'grill', { card: { modelo: 'claude-code-deepseek', esforco: 'max' } }),
  etapa('etapa dev: DeepSeek', 'dev', { card: { modelo: 'claude-code-deepseek', esforco: 'max' } }),
  etapa('etapa qa: DeepSeek', 'qa', { card: { modelo: 'claude-code-deepseek', esforco: 'max' } }),
  etapa('etapa dev: Ember', 'dev', { card: { modelo: 'claude-code-ember', esforco: 'max' } }),
  etapa('etapa dev: conta trabalho (contas ligadas)', 'dev', { card: { conta: 'trabalho' }, raiz: { contasClaude: true } }),
  etapa('etapa dev: card antigo com alias de modelo', 'dev', { card: { modelo: 'opus' } }),
  etapa('etapa dev: card do brain', 'dev', { card: { repo: BRAIN } }),
  etapa('etapa dev: retomando a sessão', 'dev', { primeira: false }),
  etapa('etapa dev: subagentes e rotinas ligados', 'dev', { raiz: { cliente: { modulos: { subagentes: true, rotinas: true } } } }),
];

async function rodarCaso(t, caso) {
  const raiz = montarRaiz(t, caso.raiz);
  const recebidas = [];
  const rodar = async (o) => { recebidas.push(o); return { texto: 'feito', textos: ['feito'], erro: null, sessao: o.sessao, uso: null }; };
  const cc = criar(raiz, { ciclo: cicloFalso(raiz, caso.ciclo), rodar, env: caso.env?.(raiz) });
  if (caso.tipo === 'chat') {
    await cc.enviar({ texto: 'Pedido do dono', conversa: CONVERSA, pessoa: PESSOA, ouvirNoMeio: true, aoMeio: () => {}, aoProcesso: () => {}, ...caso.pedido });
  } else {
    const base = { numero: 7, conversa: CONVERSA, pessoa: PESSOA, agente: DEV, repo: 'acme/app', conta: 'pessoal', titulo: 'Botão de exportar', modelo: 'claude-code', esforco: 'high', ...caso.card };
    const card = { ...base, esforco: esforcoDaEtapa(base, caso.etapa), modelo: modeloDaEtapa(base, caso.etapa) };
    const pastaDoCard = join(raiz, 'estado', 'esteira', '7');
    mkdirSync(pastaDoCard, { recursive: true });
    await cc.rodarEtapa({ card, etapa: caso.etapa, texto: `PEDIDO DA ETAPA ${caso.etapa}`, sessao: SESSAO_DA_ETAPA, primeira: caso.primeira, extraDirs: [pastaDoCard], sinal: new AbortController().signal, aoPergunta: async () => null, aoControle: () => {}, aoEvento: () => {}, ...(caso.navegador && { navegador: pastasDoNavegador(raiz, 7) }) });
  }
  assert.equal(recebidas.length, 1, `${caso.nome}: um processo só`);
  return normalizador(raiz)(registroDe(recebidas[0]));
}

test('parity: what chat and card stage hand claude is same as stored record', async (t) => {
  const atual = {};
  for (const caso of CASOS) atual[caso.nome] = JSON.parse(JSON.stringify(await rodarCaso(t, caso)));
  // No machine path nor secret may be left in record.
  const json = JSON.stringify(atual, null, 2);
  for (const valor of Object.values(SEGREDOS)) assert.ok(!json.includes(valor), 'segredo no registro');
  for (const p of [tmpdir(), homedir(), raizDoMotor()]) for (const f of [p, p.replace(/\\/g, '/')]) assert.ok(!json.includes(f), `caminho de máquina no registro: ${f}`);
  if (ATUALIZAR) { writeFileSync(REGISTRO, `${json}\n`); return; }
  assert.ok(existsSync(REGISTRO), 'sem registro: rode com ATUALIZAR_PARIDADE=1 para gravar');
  const guardado = JSON.parse(readFileSync(REGISTRO, 'utf8'));
  assert.deepEqual(Object.keys(atual), Object.keys(guardado), 'a lista de casos mudou: regrave com ATUALIZAR_PARIDADE=1 e justifique na PR');
  // Case by case: failure says which case changed and shows its diff.
  // deepEqual shows diff; text compare also catches key order (MCP and settings order).
  for (const nome of Object.keys(guardado)) {
    const aviso = `paridade quebrou em "${nome}". Se a mudança é de propósito, regrave com ATUALIZAR_PARIDADE=1 e justifique a diferença na PR.`;
    assert.deepEqual(atual[nome], guardado[nome], aviso);
    assert.equal(JSON.stringify(atual[nome]), JSON.stringify(guardado[nome]), `${aviso} (ordem das chaves)`);
  }
});
