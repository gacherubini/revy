// How much is left of the owner's model subscriptions, for the limit card at the foot of the trail (limites-cartao.mjs).
// Claude: the use Claude Code already writes per account (ops/claude-code/limites.mjs), without a new call.
// OpenCode Go: GET /zen/go/v1/usage with the plan key, read here on the server (the key never goes to the browser),
// with timeout, and kept here: asking for the use returns the stored, and only `atualizar` (the button, the automatic read) rereads. With the key and without
// a valid read it goes in empty, like the Claude account without a read: the item stays on the trail, with Refresh at hand. Without the key, it vanishes.
import { lerLimites as lerLimitesPadrao } from '../../ops/claude-code/limites.mjs';
import { lerContas as lerContasPadrao } from '../../ops/claude-code/contas.mjs';
import { join } from 'node:path';
import { gravarAtomico, lerJson } from '../../ops/comum/util.mjs';

// Which Claude account the trail item shows: the owner's choice on the card, in estado/claude-code/limites-menu.json
// ({ "conta": "name" }, outside git). Without choice, or with the chosen account already removed, the default account applies.
const arquivoDoMenu = (raiz) => join(raiz, 'estado', 'claude-code', 'limites-menu.json');
export function lerContaDoMenu(raiz) { const c = lerJson(arquivoDoMenu(raiz))?.conta; return typeof c === 'string' ? c : null; }
export function gravarContaDoMenu(raiz, conta) { gravarAtomico(arquivoDoMenu(raiz), JSON.stringify({ conta }, null, 2) + '\n'); }

export const URL_USO_OPENCODE = 'https://opencode.ai/zen/go/v1/usage';
const CHAVE_OPENCODE = 'OPENCODE_API_KEY';

// Format measured in the OpenCode console code (route zen/go/v1/usage):
// { usage: { rolling|weekly|monthly: { status: "ok"|"rate-limited", percent: 0-100 (used), resetsAt: ISO } } }.
// The reader is defensive: also accepts usagePercent/usedPercent and resetInSec, ignores the rest and discards a crooked window.
const JANELAS_OPENCODE = [['sessao', ['rolling', 'rolling5h', 'fiveHour', 'five_hour']], ['semana', ['weekly', 'week']], ['mes', ['monthly', 'month']]];
const numero = (v) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);

function janelaOpencode(bruta, agora) {
  if (!bruta || typeof bruta !== 'object') return null;
  const pct = numero(bruta.percent ?? bruta.usagePercent ?? bruta.usedPercent);
  if (!Number.isFinite(pct) || pct < 0 || pct > 100) return null;
  let renovaEm = NaN;
  if (typeof bruta.resetsAt === 'string') renovaEm = Date.parse(bruta.resetsAt);
  else if (Number.isFinite(bruta.resetsAt)) renovaEm = bruta.resetsAt < 1e12 ? bruta.resetsAt * 1000 : bruta.resetsAt;
  if (!Number.isFinite(renovaEm) && Number.isFinite(numero(bruta.resetInSec))) renovaEm = agora + numero(bruta.resetInSec) * 1000;
  const cheia = bruta.status === 'rate-limited' || pct >= 100;
  return { uso: cheia ? 1 : pct / 100, renovaEm: Number.isFinite(renovaEm) ? renovaEm : null };
}

// Response body → windows in order (session, week, month), only the valid ones; null if none came.
export function lerUsoOpencode(corpo, agora = Date.now()) {
  const usage = corpo && typeof corpo === 'object' ? (corpo.usage && typeof corpo.usage === 'object' ? corpo.usage : corpo) : null;
  if (!usage) return null;
  const janelas = [];
  for (const [id, nomes] of JANELAS_OPENCODE) {
    const nome = nomes.find((n) => Object.hasOwn(usage, n));
    const j = nome ? janelaOpencode(usage[nome], agora) : null;
    if (j) janelas.push({ id, ...j });
  }
  return janelas.length ? janelas : null;
}

// One Claude Code account → card windows. A window whose renewal already passed has no measure that counts: comes out with
// use null and `vencida`, and the card asks for a new read instead of inventing "100%".
export function janelasDoClaude(registro, agora = Date.now()) {
  const j = registro?.janelas;
  if (!j || typeof j !== 'object') return null;
  const janelas = [];
  for (const [id, chave] of [['sessao', 'cincoHoras'], ['semana', 'seteDias']]) {
    const w = j[chave];
    if (!Number.isFinite(w?.uso) || w.uso < 0 || w.uso > 1 || !Number.isFinite(w?.renovaEm)) continue;
    janelas.push(w.renovaEm <= agora ? { id, uso: null, renovaEm: w.renovaEm, vencida: true } : { id, uso: w.uso, renovaEm: w.renovaEm });
  }
  return janelas.length ? janelas : null;
}

export function criarLimitesProvedores({ raiz, env = process.env, buscar = fetch, agora = () => Date.now(), lerLimites = lerLimitesPadrao, lerContas = lerContasPadrao, lerMenu = lerContaDoMenu, minimoMs = 30_000, tempoMs = 10_000 } = {}) {
  let guardado = null; // the last good OpenCode read: { janelas, lidoEm }
  let tentadoEm = null, emVoo = null;

  async function lerOpencode() {
    const chave = env[CHAVE_OPENCODE]?.trim();
    if (!chave) return null;
    try {
      const r = await buscar(URL_USO_OPENCODE, { headers: { authorization: `Bearer ${chave}`, accept: 'application/json' }, signal: AbortSignal.timeout(tempoMs) });
      if (!r.ok) return null;
      const janelas = lerUsoOpencode(await r.json(), agora());
      return janelas ? { janelas, lidoEm: agora() } : null;
    } catch { return null; }
  }

  // Reads with "refresh" (if the last attempt is more than 30 s old) or once, with the dashboard just started. A failing one does not erase the
  // previous number. The window that renewed after the read comes out without measure, like Claude's.
  async function opencode(atualizar) {
    if (!env[CHAVE_OPENCODE]?.trim()) return null;
    if (tentadoEm === null || (atualizar && agora() - tentadoEm >= minimoMs)) {
      emVoo ??= lerOpencode().then((valor) => { tentadoEm = agora(); guardado = valor ?? guardado; }).finally(() => { emVoo = null; });
      await emVoo;
    }
    if (!guardado) return { janelas: [], lidoEm: null };
    return { ...guardado, janelas: guardado.janelas.map((j) => (j.renovaEm !== null && j.renovaEm <= agora() ? { ...j, uso: null, vencida: true } : j)) };
  }

  function claude() {
    let guardados, registro;
    try { guardados = lerLimites(raiz); registro = lerContas(raiz); } catch { return null; }
    const nomes = (Array.isArray(registro?.contas) ? registro.contas : []).map((c) => c?.nome).filter((n) => typeof n === 'string');
    const padrao = typeof registro?.padrao === 'string' ? registro.padrao : 'pessoal';
    // The default account first: it is what the trail ring shows.
    const ordem = [...new Set([padrao, ...nomes])].filter((n) => nomes.includes(n));
    // A registered account without a read goes in empty and the card reads on opening: on a new installation Claude appears before the 1st turn.
    const contas = ordem.map((conta) => ({ conta, janelas: janelasDoClaude(guardados[conta], agora()) ?? [], lidoEm: Number.isFinite(guardados[conta]?.lidoEm) ? guardados[conta].lidoEm : null }));
    let menu = null; try { menu = lerMenu(raiz); } catch { /* without choice */ }
    if (!contas.some((c) => c.conta === menu)) menu = contas[0]?.conta ?? null;
    return contas.length ? { id: 'claude', nome: 'Claude', contas, padrao: nomes.includes(padrao) ? padrao : null, menu, atualizavel: true } : null;
  }

  // `claudeLigado`: Claude Code is connected on this installation (without it, the stored use is old and not worth showing).
  async function ler({ atualizar = false, claudeLigado = true } = {}) {
    const oc = await opencode(atualizar);
    const provedores = [claudeLigado ? claude() : null, oc ? { id: 'opencode', nome: 'OpenCode Go', contas: [{ conta: null, ...oc }] } : null].filter(Boolean);
    return { provedores, agora: agora() };
  }

  // `opencode()`: when it was read, without reading ({ lidoEm } or null, without the key).
  return { ler, opencode: () => (env[CHAVE_OPENCODE]?.trim() ? { lidoEm: guardado?.lidoEm ?? null } : null) };
}
