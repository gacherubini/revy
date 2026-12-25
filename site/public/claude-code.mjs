// Claude Code in the Chat selector: route by model and the state dot (signed in / login expired / binary absent).
import { tx } from './language.mjs';
import { linhaDaJanela } from './limits-format.mjs';
import { FUSO } from './timezone.mjs';
export const CLAUDE_CODE = 'claude-code';
// The same Claude Code with OpenCode Go's DeepSeek: no account or login (the key stays on the VPS), so no dot or account selector.
export const CLAUDE_CODE_DEEPSEEK = 'claude-code-deepseek';
export const CLAUDE_CODE_EMBER = 'claude-code-ember';
// The subscription Claude: `claude-code`, or `claude-code:<version>` when the person chose Opus, Sonnet, Haiku or Fable (which
// exist and which is factory, the server says in the selector item: versaoDoClaude and versoesDoSeletor in ops/agent/model.mjs).
export const usaConta = ref => ref === CLAUDE_CODE || (typeof ref === 'string' && ref.startsWith(`${CLAUDE_CODE}:`));
export const ehClaudeCode = ref => usaConta(ref) || ref === CLAUDE_CODE_DEEPSEEK || ref === CLAUDE_CODE_EMBER;
// The list item running this ref: Claude is a single item and carries its versions.
export const acharModelo = (lista, ref) => lista.find(m => m?.ref === ref || m?.versoes?.some(v => v.ref === ref));
export const rotaDaMensagem = ref => ehClaudeCode(ref) ? '/api/claude-code/mensagem' : '/api/agente/mensagem';
export const rotaDeCancelar = claudeCode => claudeCode ? '/api/claude-code/cancelar' : '/api/agente/cancelar';

// Claude Code takes what the agent chat takes: text, attachments, the chosen skill (always called, as on the gateway), the conversation
// project and the summary of the conversation it continues. Creation, screen and browser stay on the gateway only.
// The account only goes when accounts are on (the selector exists); without it the server uses the personal one.
// `tarefa`: the task number the owner tied the message to (chat-tasks.mjs).
// The model only goes when it is not the usual Claude Code (the server assumes 'claude-code').
export const corpoDoClaudeCode = ({ texto, conversa, esforco, conta, anexos, modelo, agente, skill, projeto, resumo, tarefa }) => ({ texto, conversa, ...(tarefa && { tarefa }), ...(agente && { agente }), ...(esforco && { esforco }), ...(conta && { conta }), ...(anexos?.length && { anexos }), ...(skill && { skill, chamada: true }), ...(projeto && { projeto }), ...(resumo && { resumo }), ...(modelo && modelo !== CLAUDE_CODE && { modelo }) });

const ROTULOS = {
  logado: [tx('logado'), tx('Claude conectado.')],
  expirou: [tx('login expirou'), tx('O login do Claude expirou. Entre de novo em Ajustes, Modelos.')],
  ausente: [tx('não instalado'), tx('O Claude não está instalado. Avise quem instalou o Revy Agents.')],
};
const SEM_LOGIN = [tx('ainda não entrou'), tx('Entre na sua conta do Claude em Configuração.')];
// An unknown or crooked state counts as "login expired" (same rule as the server).
export function bolinha(estado) {
  const chave = Object.hasOwn(ROTULOS, estado?.estado) ? estado.estado : 'expirou';
  const [rotulo, dica] = chave === 'expirou' && estado?.nunca ? SEM_LOGIN : ROTULOS[chave];
  return { chave, classe: `cv-cc-${chave}`, rotulo, dica: chave === 'logado' ? dica : (typeof estado?.dica === 'string' && estado.dica ? estado.dica : dica) };
}
export const podeEnviar = estado => estado?.estado === 'logado';

// Use of an account window, as the selector shows: "5h 34% · renews 9pm". Same day, the time counts;
// another day, the day. A read over 1 h old says how long ago it was read.
const MESES = [tx('jan'), tx('fev'), tx('mar'), tx('abr'), tx('mai'), tx('jun'), tx('jul'), tx('ago'), tx('set'), tx('out'), tx('nov'), tx('dez')];
const noFuso = (ms, opcoes) => Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: FUSO, ...opcoes }).formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
export function textoDoLimite({ janela, lidoEm } = {}, { rotulo = '', agora = Date.now() } = {}) {
  if (!janela || !Number.isFinite(janela.uso) || !Number.isFinite(janela.renovaEm)) return tx`${rotulo} sem dado`;
  const pct = Math.round(janela.uso * 100);
  const r = noFuso(janela.renovaEm, { day: 'numeric', month: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', hourCycle: 'h23' });
  const hoje = noFuso(agora, { day: 'numeric', month: 'numeric', year: 'numeric' });
  const mesmoDia = r.day === hoje.day && r.month === hoje.month && r.year === hoje.year;
  const renova = mesmoDia ? `${Number(r.hour)}h${r.minute === '00' ? '' : r.minute}` : `${Number(r.day)} ${MESES[Number(r.month) - 1]}`;
  const horas = Math.floor((agora - lidoEm) / 3_600_000);
  const lido = Number.isFinite(lidoEm) && agora - lidoEm > 3_600_000 ? tx` · lido há ${horas} h` : '';
  return tx`${rotulo} ${pct}% · renova ${renova}${lido}`;
}

// Which account the conversation uses: hand choice > skill > project > general default > personal. An account that vanished from the registry
// is skipped with a notice. The same rule of ops/claude-code/accounts.mjs (contaEfetiva), here for the browser.
const NOME_CONTA = /^[a-z0-9][a-z0-9-]{0,30}$/;
export function contaDaConversa({ contas, padrao, escolhida, skill, projeto } = {}) {
  const nomes = new Set(['pessoal']);
  for (const c of Array.isArray(contas) ? contas : []) if (typeof c?.nome === 'string' && NOME_CONTA.test(c.nome)) nomes.add(c.nome);
  const pedidos = [escolhida, skill, projeto, padrao].filter((v) => typeof v === 'string' && v.trim() !== '');
  const conta = pedidos.find((v) => nomes.has(v)) ?? 'pessoal';
  const i = pedidos.indexOf(conta);
  const perdida = (i === -1 ? pedidos : pedidos.slice(0, i)).find((v) => !nomes.has(v));
  return { conta, aviso: perdida ? tx`A conta ${perdida} não existe mais; usando ${conta}.` : null };
}

// The account coming with the installation is called "pessoal" in data; the others have the name the person gave.
export const nomeDoLogin = (nome) => (nome === 'pessoal' ? tx('pessoal') : nome);
// The account use as the menu shows: whole percentage, or null without read (or with the window already renewed after it).
export function usoDaConta(conta, agora = Date.now()) {
  const j = conta?.limites?.janelas ?? {}, pct = (w) => linhaDaJanela({ uso: w?.uso, vencida: Number.isFinite(w?.renovaEm) && w.renovaEm <= agora }, agora).usado ?? null;
  return { nome: conta?.nome ?? '', cincoHoras: pct(j.cincoHoras), semana: pct(j.seteDias) };
}
