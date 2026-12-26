// Operator's choice, without credentials. The launcher rereads it on every config generation.
import { readFileSync } from 'node:fs';
import { gravarAtomico } from '../common/util.mjs';
import { arquivoModelo, relativo } from "../common/paths.mjs";

// Profiles confirmed by OpenClaw's models.list RPC on 13/10/2026.
// Haiku 5.5 requires OpenClaw >= 2026.10.3 to send adaptive/effort natively.
// Sonnet/Haiku 5.5: platform.claude.com/docs/en/models/{sonnet,haiku}-5-5/overview.
const claude = ['low', 'medium', 'high', 'xhigh', 'max'];
// Ember (Muse Ember 1.1, Meta): free for a limited time on OpenCode Go (until ~15 Dec 2026). The id lives ONLY here: when it changes,
// change this line. It answers in OpenClaw's format and in Anthropic's (Claude Code). The model accepts 1M; we declare 400 thousand
// (JANELA_DE_COMPACTACAO) so it compacts at the same point as the others. Its reasoning cannot be
// turned off and "max" is the highest level; only that one is offered in OpenClaw until someone measures the intermediate ones.
export const EMBER_ID = 'muse-ember-1.1';
// Every agent run compacts near 400 thousand tokens, on any engine (owner's request, 16 Dec 2026). In Claude Code it goes through
// CLAUDE_CODE_AUTO_COMPACT_WINDOW (environment.mjs, execution.mjs) and the --settings autoCompactWindow; in OpenClaw, through the `contexto`
// of MODELOS, none of which goes above this. The conversation meter shows this point, not the model window.
export const JANELA_DE_COMPACTACAO = 400000;
export const janelaAteCompactar = (janela) => (Number.isFinite(janela) && janela > 0 ? Math.min(janela, JANELA_DE_COMPACTACAO) : null);
// `contexto` is the window declared to OpenClaw: it compacts near it (minus the 16 thousand reserve of
// compaction). Company agent spec, section 1: DeepSeek 400 thousand, Claude 200 thousand.
// The first is the default (opencode-go). The second is the same model through DeepSeek directly (@openclaw/deepseek-provider plugin),
// the fallback: there the id is `deepseek-flash`, the old name deepseek-v4.1-flash returns 400 (measured on 11 Nov 2026).
// Since 14 Dec 2026 both ids serve DeepSeek V4.1 Flash 1214, without changing the id. It accepts a 1M window;
// the 400 thousand are our choice (cost and speed), not the model's limit.
// `imagem`: opencode-go accepts images on this model (7 Dec 2026: DeepSeek and MiMo got the color of a PNG right; Muse got it wrong).
// Without `image` in `input`, OpenClaw does not even send the photo and the agent answers that it cannot see.
export const MODELOS = [
  { ref: 'opencode-go/deepseek-v4.1-flash', nome: 'DeepSeek V4.1 Flash 1214', esforcos: ['off', 'low', 'high', 'max'], padrao: 'max', contexto: 400000, imagem: true },
  { ref: 'deepseek/deepseek-flash', nome: 'DeepSeek V4.1 Flash 1214 (direto)', esforcos: ['off', 'low', 'high', 'max'], padrao: 'max', contexto: 400000 },
  { ref: 'anthropic/claude-opus-5-5', nome: 'Claude Opus 5.5', esforcos: claude, padrao: 'medium', contexto: 200000 },
  { ref: 'anthropic/claude-sonnet-5-5', nome: 'Claude Sonnet 5.5', esforcos: claude, padrao: 'high', contexto: 200000 },
  { ref: 'anthropic/claude-haiku-5-5', nome: 'Claude Haiku 5.5', esforcos: claude, padrao: 'medium', contexto: 200000 },
  { ref: `opencode-go/${EMBER_ID}`, nome: 'Muse Ember 1.1', esforcos: ['max'], padrao: 'max', contexto: JANELA_DE_COMPACTACAO },
  { ref: 'opencode-go/muse-spark-1.3-contributor', nome: 'Muse Spark 1.3 Contributor', esforcos: ['minimal', 'low', 'medium', 'high', 'xhigh'], padrao: 'medium', contexto: 256000 },
  { ref: 'opencode-go/mimo-v2.6-flash', nome: 'MiMo V2.6 Flash', esforcos: ['off'], padrao: 'off', fixo: 'Raciocínio sempre ativo. Este modelo não permite ajustar o esforço.', contexto: 256000, imagem: true },
];
// Outside the conversation selector: the owner does not use these models. The catalog and the gateway config keep them;
// only the list the dashboard offers hides them. To offer one again, remove the ref here.
export const FORA_DO_SELETOR = Object.freeze(['opencode-go/muse-spark-1.3-contributor', 'opencode-go/mimo-v2.6-flash']);
export const MODELO_PADRAO = { primary: MODELOS[0].ref, fallbacks: [MODELOS[1].ref] };
// Credential of each provider, one entry per provider: the variables that count as connected; the first is the one
// the gateway reads. Claude also accepts CLAUDE_API_KEY, the name in the pilot's .env (gateway.sh copies it to ANTHROPIC_API_KEY).
// Only DeepSeek and Claude in this delivery: GEMINI_API_KEY (today the voice one) does not count as a connected model.
const CREDENCIAIS = { anthropic: ['ANTHROPIC_API_KEY', 'CLAUDE_API_KEY'], 'opencode-go': ['OPENCODE_API_KEY'], deepseek: ['DEEPSEEK_API_KEY'] };
// Other names OpenClaw 2026.9.6 reads for the same providers (each plugin's setup.providers[].envVars and Anthropic's
// admin key). Of every *_API_KEY it also reads the list *_API_KEYS and the numbered *_API_KEY_1.
const APELIDOS = ['ANTHROPIC_OAUTH_TOKEN', 'ANTHROPIC_ADMIN_KEY', 'ANTHROPIC_ADMIN_API_KEY', 'ANTHROPIC_WORKSPACE_ID', 'OPENCODE_ZEN_API_KEY', 'OPENCODE_GO_API_KEY'];
const NOMES_DE_CREDENCIAL = [...Object.values(CREDENCIAIS).flat(), ...APELIDOS];
export const ehCredencialDeModelo = (nome) => NOMES_DE_CREDENCIAL.some((v) => nome === v || (v.endsWith('_API_KEY') && (nome === `${v}S` || nome.startsWith(`${v}_`))));
export const CHAVES_MODELO = Object.fromEntries(Object.entries(CREDENCIAIS).map(([provedor, [variavel]]) => [provedor, variavel]));
// Default model by what is connected: one per provider, in this order.
export const PREFERENCIA = ['opencode-go/deepseek-v4.1-flash', 'deepseek/deepseek-flash', 'anthropic/claude-sonnet-5-5'];
// The notice goes to whoever uses the dashboard: it points to the Settings step (the chat's Connect button opens the step), never the terminal.
export const CONECTE_UM_MODELO = 'Conecte um modelo no passo OpenCode ou no passo Claude da Configuração.';
// In the desktop app (mode B) Settings is in the icon menu and the person's menu, with the same name. The dashboard may be open on the
// phone: the sentence does not say where the icon is.
export const CONECTE_PELO_APP = 'Conecte um modelo no app do Revy Agents, no computador: abra o menu dele e escolha “Configuração”.';
// With Claude Code logged in the owner already has a model (Claude): what is missing is only the gateway key, for what runs on it.
export const FALTA_CHAVE_DO_GATEWAY = 'Falta a chave do OpenCode para isto. Conecte no passo OpenCode da Configuração.';
export const FALTA_CHAVE_PELO_APP = 'Falta a chave do OpenCode para isto. Conecte no app do Revy Agents, no computador: menu dele › “Configuração”.';
// `claudeCode`: Claude Code is logged in (the turn that asked for the gateway is not Claude's).
export const conecteUmModelo = (env = process.env, { claudeCode = false } = {}) => {
  const desktop = env.BRAIN_SUPERVISOR === 'desktop';
  if (claudeCode) return desktop ? FALTA_CHAVE_PELO_APP : FALTA_CHAVE_DO_GATEWAY;
  return desktop ? CONECTE_PELO_APP : CONECTE_UM_MODELO;
};

// Conversation selector (database spec, section 6): the default is DeepSeek at maximum effort. Claude only for those who
// use the dashboard (the owners); Telegram does not pass through here and always stays on the gateway model.
export const PADRAO_CONVERSA = { modelo: MODELOS[0].ref, esforco: 'max' };
// Claude Code (official binary on the VPS, the owner's subscription): deliberately outside MODELOS. It does not go through the gateway,
// is not in the config or the catalog, and has its own route (/api/claude-code/*). On screen it is just "Claude": the engine does not show.
export const CLAUDE_CODE = { ref: 'claude-code', nome: 'Claude', esforcos: claude, padrao: 'high', contexto: 1000000 };
// The account's `claude` model when nobody chose another: the `opus` alias, which follows the newest Opus of the installed CLI
// (22 Dec 2026, 2.1.354: opus → claude-opus-5-6; without --model the account stayed on its default, claude-opus-5-5). Just run
// `claude update` to get the next one. BRAIN_CLAUDE_MODELO swaps the alias; "conta" runs without --model (account without Opus).
export function modeloDoClaudeCode(env = process.env) {
  const v = env.BRAIN_CLAUDE_MODELO?.trim();
  if (!v) return 'opus';
  return v === 'conta' ? null : v;
}
// The version the owner chose travels in the ref: `claude-code:<version>`, with the CLI's `--model` alias. Bare names (`opus`...)
// are cards from before 11 Dec, which run every stage on it (ops/pipeline/config.mjs): they are not the subscription Claude of here.
export const VERSOES_DO_CLAUDE = Object.freeze(['opus', 'sonnet', 'haiku', 'fable']);
export const nomeDaVersao = (versao) => `${CLAUDE_CODE.nome} ${versao[0].toUpperCase()}${versao.slice(1)}`;
// The only place that says whether the ref is the subscription Claude (account, login, limits): null if it is not; `versao` null when nobody
// chose, and then modeloDoClaudeCode applies.
export function versaoDoClaude(ref) {
  if (ref === CLAUDE_CODE.ref) return { versao: null };
  const versao = VERSOES_DO_CLAUDE.find((v) => ref === `${CLAUDE_CODE.ref}:${v}`);
  return versao ? { versao } : null;
}
// The same `claude` (worktree, gate, superpowers skills), with an OpenCode Go model in place of Claude. OpenCode
// Go speaks Anthropic's Messages API and validates Claude Code as a client; the key goes in x-api-key (ANTHROPIC_API_KEY),
// because Bearer (ANTHROPIC_AUTH_TOKEN) is refused (measured on 7 Dec 2026). Only shows with OPENCODE_API_KEY in the environment.
// `janela`: Claude Code does not know the id and would assume 1M; CLAUDE_CODE_MAX_CONTEXT_TOKENS fixes it (docs, model-config).
const OPENCODE_GO = { baseUrl: 'https://opencode.ai/zen/go', chave: 'OPENCODE_API_KEY' };
export const CLAUDE_CODE_DEEPSEEK = { ref: 'claude-code-deepseek', nome: 'DeepSeek', esforcos: claude, padrao: 'high', contexto: 400000 };
export const PROVEDOR_CLAUDE_CODE_DEEPSEEK = { ...OPENCODE_GO, modelo: 'deepseek-v4.1-flash', janela: 400000 };
export const CLAUDE_CODE_EMBER = { ref: 'claude-code-ember', nome: 'Ember', esforcos: claude, padrao: 'high', contexto: 1000000 };
export const PROVEDOR_CLAUDE_CODE_EMBER = { ...OPENCODE_GO, modelo: EMBER_ID };
// Pipeline/Claude Code models that run on the OpenCode key: ref -> provider. No account, no login.
export const PROVEDORES_CLAUDE_CODE = { [CLAUDE_CODE_DEEPSEEK.ref]: PROVEDOR_CLAUDE_CODE_DEEPSEEK, [CLAUDE_CODE_EMBER.ref]: PROVEDOR_CLAUDE_CODE_EMBER };
export const ehClaudeCodeOpencode = (ref) => Object.hasOwn(PROVEDORES_CLAUDE_CODE, ref);
export const SEM_CHAVE_DO_DEEPSEEK = `Este modelo precisa da ${OPENCODE_GO.chave} no .env da VPS.`;
export const ehClaudeCode = (ref) => versaoDoClaude(ref) !== null || ehClaudeCodeOpencode(ref);
export const temClaudeCodeDeepseek = (env = process.env) => Boolean(env[OPENCODE_GO.chave]?.trim());
export const ehClaude = (ref) => String(ref).startsWith('anthropic/');
export const provedorDe = (ref) => String(ref).split('/')[0];
export const conectado = (provedor, env = process.env) => (CREDENCIAIS[provedor] ?? []).some((variavel) => Boolean(env[variavel]?.trim()));
export const provedoresConectados = (env = process.env) => Object.keys(CHAVES_MODELO).filter((provedor) => conectado(provedor, env));
// The model is only offered with the provider key in the dashboard environment (it came from the Models page, which is gone).
export const temChave = (ref, env = process.env) => conectado(provedorDe(ref), env);
// The connected PREFERENCIA refs: the first is primary, the others (up to 2) the fallback. None connected: null.
export function modeloDoConectado(env = process.env) {
  const [primary, ...fallbacks] = PREFERENCIA.filter((ref) => temChave(ref, env));
  return primary ? { primary, fallbacks: fallbacks.slice(0, 2) } : null;
}
// Conversation default: the first connected one, at its default effort. `semClaude` is the fallback from the Claude cap.
export function padraoDaConversa(env = process.env, { semClaude = false } = {}) {
  const ref = PREFERENCIA.find((r) => temChave(r, env) && !(semClaude && ehClaude(r)));
  return ref ? { modelo: ref, esforco: MODELOS.find((m) => m.ref === ref).padrao } : null;
}
// The gateway starts without a connected model (`nenhuma`); with one connected, the chosen primary needs its key.
export function credencialDoPrimario(raiz, env = process.env) {
  if (!provedoresConectados(env).length) return { estado: 'nenhuma' };
  const provedor = provedorDe(lerModelo(raiz).primary);
  return conectado(provedor, env) ? { estado: 'ok' } : { estado: 'falta', variavel: CHAVES_MODELO[provedor] };
}
// `entrada` (US$ per million tokens) is for the warning before switching models; null when there is no price.
// The table comes from the caller (PRECOS from spending.mjs): importing from here closes a cycle with crons.mjs.
// The selector shows only models: DeepSeek, Ember, Claude. The dashboard picks the engine (gateway or Claude Code) by the ref.
// The same list for every agent; the pipeline (Developer) has its own in ops/pipeline/config.mjs, with the same names.
const NOMES_DO_SELETOR = { deepseek: 'DeepSeek', ember: 'Ember', claude: 'Claude' };
export const opcoesDaConversa = (env = process.env, precos = {}, { claudeCode = false } = {}) => {
  const doGateway = (ref, nome) => { const { esforcos, padrao, contexto } = MODELOS.find((m) => m.ref === ref); return { ref, nome, esforcos, padrao, contexto, entrada: precos[ref]?.entrada ?? null }; };
  const deepseek = ['opencode-go/deepseek-v4.1-flash', 'deepseek/deepseek-flash'].find((ref) => temChave(ref, env));
  const ember = `opencode-go/${EMBER_ID}`;
  const claudeApi = !claudeCode && temChave('anthropic/claude-sonnet-5-5', env) ? 'anthropic/claude-sonnet-5-5' : null;
  return [
    ...(deepseek ? [doGateway(deepseek, NOMES_DO_SELETOR.deepseek)] : []),
    ...(temChave(ember, env) && !FORA_DO_SELETOR.includes(ember) ? [doGateway(ember, NOMES_DO_SELETOR.ember)] : []),
    ...(claudeCode ? [{ ...CLAUDE_CODE, nome: NOMES_DO_SELETOR.claude, entrada: null }] : claudeApi ? [doGateway(claudeApi, NOMES_DO_SELETOR.claude)] : []),
  ];
};
// A single selector for every agent (decision 6 of "equal agents", 20 Dec 2026): the same three names, in the same order, coming from
// here. The agent type only decides which engine each name runs on (regular uses the gateway for DeepSeek and Ember; one that only runs on
// Claude Code, the Developer and Prospecting, uses Claude Code for all three) and which comes preselected. The screen sees no engine.
// Each model comes with `disponivel` and, when it does not run, the `aviso` of what is missing; the screen only lets you choose what runs.
export const AVISO_SEM_CHAVE_DEEPSEEK = 'Falta a chave. Conecte no passo OpenCode da Configuração.';
// DeepSeek and Ember without the key: the same warning on both, which the screen shows only once, below them (model-picker.mjs).
export const AVISO_SEM_CHAVE_DOS_DOIS = 'DeepSeek e Ember usam a mesma chave. Conecte no passo OpenCode da Configuração.';
export const AVISO_SEM_CLAUDE = 'Falta entrar no Claude. Conecte no passo Claude da Configuração.';
export const TIPOS_SO_CLAUDE_CODE = Object.freeze(['desenvolvedor', 'prospeccao', 'open-source']);
const DO_CLAUDE_CODE = [CLAUDE_CODE_DEEPSEEK, CLAUDE_CODE_EMBER, CLAUDE_CODE];
// What comes preselected in a new conversation of one that only runs on Claude Code: the Developer opens the card on Claude (the
// pipeline default, ops/pipeline/config.mjs); Prospecting, on DeepSeek (the default of its block, ops/prospecting/config.mjs).
const PADRAO_DO_TIPO = { desenvolvedor: CLAUDE_CODE.ref, prospeccao: CLAUDE_CODE_DEEPSEEK.ref, 'open-source': CLAUDE_CODE.ref };
const itemDoSeletor = ({ ref, nome, esforcos, padrao, contexto, entrada = null }, aviso, env) => ({ ref, nome, esforcos: [...esforcos], padrao, contexto, entrada, disponivel: !aviso, aviso: aviso || null, ...(ref === CLAUDE_CODE.ref && versoesDoSeletor(env)) });
// Only the subscription Claude: the versions in button order and the factory preselected one (null: BRAIN_CLAUDE_MODELO outside the four).
function versoesDoSeletor(env) {
  const versoes = VERSOES_DO_CLAUDE.map((v) => ({ ref: `${CLAUDE_CODE.ref}:${v}`, nome: nomeDaVersao(v).slice(CLAUDE_CODE.nome.length + 1) }));
  return { versoes, versaoPadrao: versoes[VERSOES_DO_CLAUDE.indexOf(modeloDoClaudeCode(env))]?.ref ?? null };
}
// Both without the key: a single warning, saying the key is the same.
const juntarAvisos = (modelos) => {
  const semChave = modelos.filter((m) => m.aviso === AVISO_SEM_CHAVE_DEEPSEEK);
  return semChave.length > 1 ? modelos.map((m) => (m.aviso === AVISO_SEM_CHAVE_DEEPSEEK ? { ...m, aviso: AVISO_SEM_CHAVE_DOS_DOIS } : m)) : modelos;
};
// `claudeCode`: Claude Code exists on this dashboard (terminalLigado). `tipo`: that of tipoDoAgente ('comum' by default).
export function seletorDoTipo(tipo = 'comum', { env = process.env, precos = {}, claudeCode = false } = {}) {
  if (TIPOS_SO_CLAUDE_CODE.includes(tipo)) {
    const modelos = juntarAvisos(DO_CLAUDE_CODE.map((m) => itemDoSeletor({ ...m, nome: NOMES_DO_SELETOR[m === CLAUDE_CODE ? 'claude' : m === CLAUDE_CODE_EMBER ? 'ember' : 'deepseek'] }, ehClaudeCodeOpencode(m.ref) && !temClaudeCodeDeepseek(env) ? AVISO_SEM_CHAVE_DEEPSEEK : null, env)));
    const marcado = modelos.find((m) => m.ref === PADRAO_DO_TIPO[tipo] && m.disponivel) ?? modelos.find((m) => m.disponivel);
    return { modelos, padrao: marcado ? { modelo: marcado.ref, esforco: marcado.padrao } : null };
  }
  // Regular agent: the ones that run are exactly those of opcoesDaConversa; the missing ones come in with a warning, in their place in the order.
  const rodam = opcoesDaConversa(env, precos, { claudeCode });
  const doNome = (nome) => rodam.find((m) => m.nome === nome);
  const faltando = (ref, nome, aviso) => itemDoSeletor({ ...MODELOS.find((m) => m.ref === ref), nome }, aviso);
  const ember = `opencode-go/${EMBER_ID}`;
  const modelos = juntarAvisos([
    doNome(NOMES_DO_SELETOR.deepseek) ? itemDoSeletor(doNome(NOMES_DO_SELETOR.deepseek)) : faltando(MODELOS[0].ref, NOMES_DO_SELETOR.deepseek, AVISO_SEM_CHAVE_DEEPSEEK),
    ...(FORA_DO_SELETOR.includes(ember) ? [] : [doNome(NOMES_DO_SELETOR.ember) ? itemDoSeletor(doNome(NOMES_DO_SELETOR.ember)) : faltando(ember, NOMES_DO_SELETOR.ember, AVISO_SEM_CHAVE_DEEPSEEK)]),
    doNome(NOMES_DO_SELETOR.claude) ? itemDoSeletor(doNome(NOMES_DO_SELETOR.claude), null, env) : faltando('anthropic/claude-sonnet-5-5', NOMES_DO_SELETOR.claude, AVISO_SEM_CLAUDE),
  ]);
  // Without a gateway key, the first one that runs (Claude), as the screen already did.
  const primeiro = modelos.find((m) => m.disponivel);
  return { modelos, padrao: padraoDaConversa(env) ?? (primeiro ? { modelo: primeiro.ref, esforco: primeiro.padrao } : null) };
}
// The three selectors the screen may need, by the type of the conversation's agent (estadoAgentes sends the `tipo`).
export const seletoresDosTipos = (opcoes) => Object.fromEntries(['comum', ...TIPOS_SO_CLAUDE_CODE].map((tipo) => [tipo, seletorDoTipo(tipo, opcoes)]));

// The warning at the top of the conversation: only when no selector model runs. The selector only lists models with a key (opcoesDaConversa
// and the pipeline list), so with Claude Code logged in Claude is there and there is nothing to warn about. `soClaudeCode`: agent that
// only runs on Claude Code (Developer, Prospecting); the gateway key only counts for it if it is OpenCode's.
export function avisoDeModelo(env = process.env, { claudeCode = false, soClaudeCode = false } = {}) {
  if (claudeCode) return null;
  if (soClaudeCode ? temClaudeCodeDeepseek(env) : provedoresConectados(env).length) return null;
  return conecteUmModelo(env);
}
// Choice that came from the browser: a model from the list, with a key, and an effort it accepts. Without a choice, the default.
export function escolhaDaConversa({ modelo, esforco } = {}, env = process.env) {
  if (modelo === undefined || modelo === null) {
    const padrao = padraoDaConversa(env);
    if (!padrao) throw Object.assign(new Error(conecteUmModelo(env)), { status: 503 });
    return padrao;
  }
  const m = MODELOS.find((x) => x.ref === modelo);
  if (!m || !temChave(m.ref, env)) throw Object.assign(new Error('Modelo indisponível.'), { status: 400 });
  const e = esforco ?? m.padrao;
  if (!m.esforcos.includes(e)) throw Object.assign(new Error('Esforço indisponível para esse modelo.'), { status: 400 });
  return { modelo: m.ref, esforco: e };
}

export function validarModelo(valor, { legado = false } = {}) {
  const permitido = ref => MODELOS.some(m => m.ref === ref) || legado && ref === 'deepseek/deepseek-v4.1-flash';
  if (!valor || typeof valor !== 'object' || Array.isArray(valor) || Object.keys(valor).some(k => !['primary', 'fallbacks', 'thinking'].includes(k)) || !permitido(valor.primary) || !Array.isArray(valor.fallbacks) || valor.fallbacks.length > 2 || valor.fallbacks.some(r => !permitido(r) || r === valor.primary) || new Set(valor.fallbacks).size !== valor.fallbacks.length) throw new Error('configuração de modelo inválida');
  if (valor.thinking !== undefined && (!valor.thinking || typeof valor.thinking !== 'object' || Array.isArray(valor.thinking) || Object.entries(valor.thinking).some(([ref, esforco]) => ![valor.primary, ...valor.fallbacks].includes(ref) || !MODELOS.find(m => m.ref === ref)?.esforcos.includes(esforco)))) throw new Error('esforço de modelo inválido');
  return { primary: valor.primary, fallbacks: [...valor.fallbacks], ...(valor.thinking ? { thinking: { ...valor.thinking } } : {}) };
}

// Native config: effort belongs in models[ref].params, outside model.primary/fallbacks.
export function defaultsModelo(valor) {
  const { primary, fallbacks, thinking = {} } = validarModelo(valor, { legado: true });
  return { model: { primary, fallbacks }, models: Object.fromEntries(MODELOS.map(m => [m.ref, { params: { thinking: thinking[m.ref] ?? m.padrao } }])) };
}

const modelosDe = (provedor, extra) => MODELOS.filter(m => m.ref.startsWith(provedor + '/')).map(m => ({ id: m.ref.split('/')[1], name: m.nome, reasoning: true, ...extra(m) }));
// opencode-go: override of the built-in provider (no key: auth still comes from OPENCODE_API_KEY).
// Declaring the models avoids "Unknown model" while the remote catalog (5 s limit) has not arrived.
export const CATALOGO_MODELOS = {
  providers: {
    // Same base and compat as the plugin catalog; the declared window is 400 thousand (the API accepts 1 million) so that
    // compaction falls at the same point as opencode-go. Replaying reasoning_content is up to the plugin, by id.
    deepseek: { baseUrl: 'https://api.deepseek.com', api: 'openai-completions', models: modelosDe('deepseek', m => ({
      input: ['text'], contextWindow: m.contexto, maxTokens: 384000,
      compat: { supportsUsageInStreaming: true, supportsReasoningEffort: true, maxTokensField: 'max_tokens' },
    })) },
    anthropic: { models: modelosDe('anthropic', m => ({
      input: ['text', 'image'], contextWindow: m.contexto, maxTokens: 128000,
      thinkingLevelMap: { off: null, minimal: null, low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max' },
    })) },
    // The opencode-go plugin takes the thinking levels from compat.supportedReasoningEfforts. Without it, it treats the
    // model as fixed reasoning (only "off"): the dashboard effort becomes off and reasoning_content is discarded.
    'opencode-go': { baseUrl: 'https://opencode.ai/zen/go/v1', api: 'openai-completions', models: modelosDe('opencode-go', m => ({
      input: m.imagem ? ['text', 'image'] : ['text'], contextWindow: m.contexto, maxTokens: m.ref.includes('deepseek') ? 384000 : 64000,
      ...(!m.fixo && { compat: { supportsReasoningEffort: true, supportedReasoningEfforts: m.esforcos.filter(e => e !== 'off') } }),
    })) },
  },
};

export function lerModelo(raiz) {
  try { return validarModelo(JSON.parse(readFileSync(arquivoModelo(raiz), 'utf8')), { legado: true }); }
  catch (e) { if (e.code === 'ENOENT') return validarModelo(MODELO_PADRAO, { legado: true }); throw new Error(`configuração de modelo inválida em ${relativo.modelo}`); }
}

export function salvarModelo(raiz, valor) {
  const modelo = validarModelo(valor);
  gravarAtomico(arquivoModelo(raiz), JSON.stringify(modelo, null, 2) + '\n');
  return modelo;
}
