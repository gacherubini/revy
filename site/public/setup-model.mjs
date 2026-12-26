// Settings: what the wizard and bell notice know, without DOM (the test runs on node). State comes from
// GET /api/configuracoes (the four required) and, for the optional ones, the routes the screen already uses (Telegram and WhatsApp).

// The addresses of the "Open…" buttons, in one place to change easily.
import { tx } from './language.mjs';
export const LINKS = Object.freeze({
  deepseek: 'https://platform.deepseek.com/api_keys',
  opencode: 'https://opencode.ai/auth',
  composio: 'https://dashboard.composio.dev',
  github: 'https://github.com/login/device',
  githubCadastro: 'https://github.com/signup',
  botfather: 'https://t.me/BotFather',
});

// [key, name, optional]. The Summary closes the list. The OpenCode step keeps the old key `deepseek`: it is what the server,
// notices and links (#deepseek) use.
export const PASSOS = Object.freeze([
  ['claude', tx('Claude')], ['deepseek', 'OpenCode'], ['composio', tx('Composio')], ['github', 'GitHub'],
  ['telegram', tx('Telegram'), true], ['whatsapp', 'WhatsApp', true], ['fim', tx('Resumo')],
]);
export const OBRIGATORIOS = Object.freeze(['claude', 'deepseek', 'composio', 'github']);
export const OPCIONAIS = Object.freeze(['telegram', 'whatsapp']);

// The four apps suggested after the Composio key (Composio catalog ids).
export const SUGESTOES = Object.freeze([
  { id: 'gmail', nome: tx('Gmail'), descricao: tx('Ler e responder e-mails') },
  { id: 'googlecalendar', nome: tx('Google Agenda'), descricao: tx('Ver e marcar compromissos') },
  { id: 'googledrive', nome: tx('Google Drive'), descricao: tx('Achar e ler arquivos') },
  { id: 'notion', nome: tx('Notion'), descricao: tx('Páginas e bases do Notion') },
]);

// Does the step count in the score? Claude only where the dashboard uses Claude. GitHub always counts: without `gh` here, the Developer
// access leaves the count, but the agents' (via Composio) still counts.
export function contaNoPlacar(k, cfg = {}) {
  if (k === 'claude') return cfg.claude?.disponivel !== false;
  return OBRIGATORIOS.includes(k);
}

// GitHub is two accesses to the same account: the Developer's `gh` (push and PR) and the Composio GitHub account, which the
// agents use to read and comment. Composio does not accept the `gh` token (its account is born of its own OAuth), so each
// has its login, both on the same step. `cfg.github`: { gh, logado, conta, agentes: { ligado, conta } }.
//   dev: 'pronto' | 'falta' | 'fora' (without `gh` here: does not count)
//   agentes: 'pronto' | 'falta' | 'sem-composio' (Composio not yet connected)
export function partesDoGithub(cfg = {}) {
  const g = cfg.github ?? {};
  const dev = g.gh === false ? 'fora' : g.logado === true ? 'pronto' : 'falta';
  const agentes = cfg.composio?.ligada !== true ? 'sem-composio' : g.agentes?.ligado === true ? 'pronto' : 'falta';
  return { dev, agentes };
}
const githubPronto = (cfg) => { const p = partesDoGithub(cfg); return p.dev !== 'falta' && p.agentes === 'pronto'; };
// Who the account is: the `gh` login or, without it, the @ of the Composio account.
export const contaDoGithub = (cfg = {}) => cfg.github?.conta || String(cfg.github?.agentes?.conta ?? '').replace(/^@/, '') || '';

// The GitHub state line, the same in the Summary, the step and the GitHub app of Connections.
export function estadoDoGithub(cfg = {}) {
  const { dev, agentes } = partesDoGithub(cfg), conta = contaDoGithub(cfg);
  if (githubPronto(cfg)) return conta ? tx`Conectado · ${conta}` : tx('Conectado');
  if (dev === 'pronto') return tx('Falta o acesso dos agentes');
  if (agentes === 'pronto') return tx('Falta o acesso do Desenvolvedor');
  return tx('Não conectado');
}

// Ready? `extra`: { telegram: 'pareado' | …, whatsapp: 'ligada' | … } of the optional ones.
export function pronto(k, cfg = {}, extra = {}) {
  if (k === 'claude') return cfg.claude?.logado === true;
  if (k === 'deepseek') return Boolean(cfg.deepseek?.via);
  if (k === 'composio') return cfg.composio?.ligada === true;
  if (k === 'github') return githubPronto(cfg);
  if (k === 'telegram') return extra.telegram === 'pareado';
  if (k === 'whatsapp') return extra.whatsapp === 'ligada';
  return false;
}

// { prontos, total, falta }: `falta` is the first counting required one not ready (or null).
export function placar(cfg = {}) {
  const contam = OBRIGATORIOS.filter((k) => contaNoPlacar(k, cfg));
  const feitos = contam.filter((k) => pronto(k, cfg));
  return { prontos: feitos.length, total: contam.length, falta: contam.find((k) => !pronto(k, cfg)) ?? null };
}

// "63% free in the 5 hours" from use (0 to 1). Without read: null.
// "37% used in the 5 hours": the same format as the sidebar and selector.
export const usadoDe = (uso) => (Number.isFinite(uso) ? Math.max(0, Math.min(100, Math.round(uso * 100))) : null);
export const livreDe = (uso) => (Number.isFinite(uso) ? Math.max(0, Math.min(100, Math.round((1 - uso) * 100))) : null);

// The state line of each step in the Summary.
export function estadoTxt(k, cfg = {}, extra = {}) {
  if (k === 'claude') {
    if (!contaNoPlacar('claude', cfg)) return tx('Não usado neste painel');
    const n = (cfg.claude?.contas ?? []).filter((c) => c.estado === 'logado').length;
    if (n) return `${n} ${n > 1 ? tx('contas') : tx('conta')}`;
    return pronto('claude', cfg) ? tx('Ligado') : tx('Falta entrar');
  }
  if (k === 'deepseek') return cfg.deepseek?.via === 'opencode-go' ? tx('Ligado') : cfg.deepseek?.via === 'deepseek' ? tx('Chave do DeepSeek') : tx('Falta a chave');
  if (k === 'composio') {
    if (!pronto('composio', cfg)) return tx('Falta a chave');
    const n = extra.apps ?? 0;
    return n ? tx`Ligada · ${n} ${n > 1 ? 'apps' : 'app'}` : tx('Ligada');
  }
  if (k === 'github') return estadoDoGithub(cfg);
  if (k === 'telegram') return extra.telegram === 'pareado' ? tx('Pareado') : tx('Não configurado');
  if (k === 'whatsapp') return extra.whatsapp === 'ligada' ? tx('Conectado') : tx('Não conectado');
  return '';
}

// Revy's bot BotFather will create: "<first name>'s Revy" and the @ with the suffix the server drew
// (revy_ab12_bot becomes revy_<name>_ab12_bot). Telegram accepts up to 32 characters, only letters, numbers and _.
export function botSugerido({ agente = tx('Revy'), dono = '', usuario = '' } = {}) {
  const primeiro = String(dono).trim().split(/\s+/)[0] ?? '';
  const nome = primeiro ? tx`${agente} do ${primeiro}` : agente;
  const slug = primeiro.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const m = /^([a-z][a-z0-9_]*?)_([a-z0-9]{4})_bot$/.exec(String(usuario));
  if (!m) return { nome, usuario: String(usuario) };
  const resto = `_${m[2]}_bot`, base = m[1];
  const meio = slug.slice(0, Math.max(0, 32 - base.length - 1 - resto.length));
  return { nome, usuario: meio ? `${base}_${meio}${resto}` : `${base}${resto}` };
}
