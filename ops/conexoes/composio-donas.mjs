// Who owns each Composio account. An app may have several accounts (several Gmails, several calendars); each is
// "empresa" ("Da equipe" on screen: the owner uses it and can give it to team people through the agents) or the owner's ("Só minha": never
// leaves them, not even through an agent). A collaborator only uses a team account, inside an agent (contasDoColaborador).
// The file (config/composio-contas.json) keeps only id, app, nickname and owner: no secret.
// This module imports neither composio.mjs nor composio-mcp.mjs: both depend on it.
import { existsSync, readFileSync } from 'node:fs';
import { erro, gravarAtomico, ID_CONTA } from '../comum/util.mjs';
import { arquivoComposioContas } from '../comum/caminhos.mjs';
import { agentesDaPessoa, lerPessoas } from '../pessoas/pessoa.mjs';
import { lerIntegracoes } from './integracoes.mjs';

export const EMPRESA = 'empresa';
const PENDENTE_VALE_MS = 24 * 3600_000;
const objeto = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const norm = s => String(s ?? '').trim().toLowerCase();
export const idDaConta = a => a?.id ?? a?.account_id ?? a?.connected_account_id;
export { ID_CONTA };

const resultados = r => {
  const texto = r?.structuredContent ?? r?.content?.find(c => c.type === 'text')?.text;
  return (typeof texto === 'string' ? JSON.parse(texto) : texto)?.data?.results;
};

// Active accounts of the requested apps: one entry per account, with id, nickname (Composio alias; empty on old accounts)
// and email when Composio returns it.
export async function listarAtivas(chamar, toolkits) {
  const r = await chamar('COMPOSIO_MANAGE_CONNECTIONS', { toolkits: toolkits.map(name => ({ name, action: 'list' })) });
  if (r?.isError) throw new Error('Composio recusou a listagem');
  const achados = resultados(r);
  if (!achados || typeof achados !== 'object') throw new Error('Composio sem resultados');
  return Object.entries(achados).flatMap(([toolkit, v]) => {
    if (!toolkits.includes(toolkit)) return [];
    return (v?.accounts ?? []).filter(a => a?.status === 'active' && typeof idDaConta(a) === 'string').map(a => ({
      toolkit, id: idDaConta(a), alias: typeof a.alias === 'string' ? a.alias : '',
      conta: a.user_info?.email ?? (/@/.test(a.user_info?.summary ?? '') ? a.user_info.summary : ''),
    }));
  });
}

// ---- file ----
// Missing file: the accounts come from integracoes.json, which already kept the labels the brain used in `contas`.
const contasDoIntegracoes = raiz => Object.fromEntries((lerIntegracoes(raiz).composio?.contas ?? [])
  .filter(c => typeof c?.conta === 'string' && ID_CONTA.test(c.conta))
  .map(c => [c.conta, { toolkit: c.app, dona: EMPRESA, apelido: c.rotulo }]));

// A file that exists but is not a JSON with `contas` (a broken hand edit) does NOT count as empty: a read treating it so
// would turn every account into "empresa" and write over it. Throws error 500 and whoever writes does not write.
function lerRegistro(arquivo) {
  let j;
  try { j = JSON.parse(readFileSync(arquivo, 'utf8')); } catch { j = null; }
  if (!objeto(j) || !objeto(j.contas)) throw erro(500, 'O registro de donas das contas (config/composio-contas.json) está ilegível. Corrija ou apague o arquivo; nada foi alterado.');
  return j;
}

export function lerDonas(raiz) {
  const arquivo = arquivoComposioContas(raiz);
  const j = existsSync(arquivo) ? lerRegistro(arquivo) : { contas: contasDoIntegracoes(raiz) };
  const contas = {};
  for (const [id, c] of Object.entries(objeto(j?.contas) ? j.contas : {})) {
    if (!ID_CONTA.test(id) || !objeto(c)) continue;
    contas[id] = { toolkit: typeof c.toolkit === 'string' ? c.toolkit : '', dona: typeof c.dona === 'string' && c.dona ? c.dona : null, apelido: typeof c.apelido === 'string' ? c.apelido : '' };
  }
  const pendentes = (Array.isArray(j?.pendentes) ? j.pendentes : []).filter(p => objeto(p) && typeof p.toolkit === 'string' && typeof p.apelido === 'string' && typeof p.dona === 'string' && Number.isFinite(p.em))
    .map(p => ({ toolkit: p.toolkit, apelido: p.apelido, dona: p.dona, em: p.em }));
  return { migrado: j?.migrado === true, contas, pendentes };
}
export function salvarDonas(raiz, d) {
  gravarAtomico(arquivoComposioContas(raiz), JSON.stringify(d, null, 2) + '\n');
  return d;
}

// ---- rule ----
// New account without a record: if the dashboard registered it before opening the link (pending, matched by nickname), it gets that owner.
// Otherwise, before the migration it becomes "empresa" (those already connected); after, it stays without owner and nobody uses it until an owner
// decides. The migration only closes with `completa` (the list of ALL catalog apps): closing with a single app's list
// left the other apps' accounts without owner (11 Nov 2026). Returns { d, mudou } without touching disk.
export function reconciliar(antes, ativas, agora = Date.now(), completa = false) {
  const d = { migrado: antes.migrado, contas: { ...antes.contas }, pendentes: antes.pendentes.filter(p => agora - p.em < PENDENTE_VALE_MS) };
  let mudou = d.pendentes.length !== antes.pendentes.length;
  for (const a of ativas) {
    const reg = d.contas[a.id];
    if (!reg) {
      let dona = null;
      const i = d.pendentes.findIndex(p => p.toolkit === a.toolkit && norm(p.apelido) === norm(a.alias));
      if (i >= 0) { dona = d.pendentes[i].dona; d.pendentes.splice(i, 1); }
      else if (!d.migrado) dona = EMPRESA;
      d.contas[a.id] = { toolkit: a.toolkit, dona, apelido: a.alias || '' };
      mudou = true;
    } else if (reg.toolkit !== a.toolkit || (a.alias && reg.apelido !== a.alias)) {
      d.contas[a.id] = { ...reg, toolkit: a.toolkit, apelido: a.alias || reg.apelido };
      mudou = true;
    }
  }
  if (!d.migrado && completa) { d.migrado = true; mudou = true; }
  return { d, mudou };
}

// Name to show and for the agent to pick: the nickname; without it, the email; without email, the id.
export const apelidoDe = (a, reg) => a.alias || reg?.apelido || a.conta || a.id;

const juntar = (ativas, d) => ativas.map(a => ({ ...a, apelido: apelidoDe(a, d.contas[a.id]), dona: d.contas[a.id]?.dona ?? null }));

// Reads the disk, reconciles with the live accounts, writes if changed and returns the accounts with nickname and owner.
export function sincronizarContas({ raiz, ativas, agora = Date.now(), completa = false }) {
  const { d, mudou } = reconciliar(lerDonas(raiz), ativas, agora, completa);
  if (mudou) salvarDonas(raiz, d);
  return juntar(ativas, d);
}

// The already migrated record on disk, without network: it is what the agent adapter and the voice overview use so as not to wait for
// Composio on every conversation. Before the migration returns null (then the caller needs to ask Composio).
export function contasDoRegistro(raiz) {
  const d = lerDonas(raiz);
  if (!d.migrado) return null;
  return Object.entries(d.contas).map(([id, c]) => ({ toolkit: c.toolkit, id, alias: c.apelido, conta: '', apelido: c.apelido || c.toolkit || id, dona: c.dona }));
}

export const ehDono = (raiz, pessoa) => lerPessoas(raiz)[pessoa]?.dono === true;

// The account this person may use: the company's, or their own. Whoever is not an owner uses none.
export function podeUsar(conta, pessoa, dono) {
  return dono === true && !!conta.dona && (conta.dona === EMPRESA || conta.dona === pessoa);
}
export const soDaEmpresa = contas => contas.filter(c => c.dona === EMPRESA);

// Two gates (decision of 11 Dec 2026): inside an agent, the collaborator uses the account that is in the agent's `contas` AND
// in their sheet's `contas`, and only if it is the team's. A sheet without `contas` (from before the rule): the union of the accounts of the
// agents released to them applies, team ones only, which is what they already reached. An empty list is none.
// `agentes` is the registry (lerAgentes); `donas`, id -> owner. Returns the ids, in order.
export function contasDoColaborador(perfil, agentes, donas) {
  const base = Array.isArray(perfil?.contas) ? perfil.contas
    : agentesDaPessoa(perfil, agentes ?? {}).flatMap(a => (Array.isArray(agentes[a]?.contas) ? agentes[a].contas : []));
  return [...new Set(base)].filter(id => typeof id === 'string' && donas?.[id] === EMPRESA).sort();
}

// Accounts `pessoa` may use in an app. With `chamar` checks on Composio (and migrates); without it uses only the disk record.
// It is the entry point of the MCP adapter, the collection and the voice overview.
export async function contasPermitidas(raiz, pessoa, toolkit, { chamar, agora, dono = ehDono(raiz, pessoa) } = {}) {
  if (!dono) return [];
  let lista;
  if (chamar) lista = sincronizarContas({ raiz, ativas: await listarAtivas(chamar, [toolkit]), agora });
  else {
    const d = lerDonas(raiz);
    lista = Object.entries(d.contas).filter(([, c]) => c.toolkit === toolkit).map(([id, c]) => ({ toolkit, id, alias: c.apelido, conta: '', apelido: c.apelido || id, dona: c.dona }));
  }
  return lista.filter(c => podeUsar(c, pessoa, dono));
}

// ---- editing from the dashboard ----
export function validarApelido(texto) {
  const a = String(texto ?? '').replace(/\s+/g, ' ').trim();
  if (!a || a.length > 40 || /[<>\u0000-\u001f]/.test(a)) throw Object.assign(new Error('Dê um apelido de até 40 letras, sem < ou >.'), { status: 400 });
  return a;
}
export function apelidoLivre(raiz, toolkit, apelido, exceto = '') {
  const d = lerDonas(raiz);
  const usado = Object.entries(d.contas).some(([id, c]) => id !== exceto && c.toolkit === toolkit && norm(c.apelido) === norm(apelido))
    || d.pendentes.some(p => p.toolkit === toolkit && norm(p.apelido) === norm(apelido));
  if (usado) throw Object.assign(new Error('Já existe uma conta com esse apelido neste app. Escolha outro.'), { status: 400 });
}

// Notes who will own the account yet to be born from the login link (matched by nickname, which goes as alias in `add`).
export function registrarPendente(raiz, { toolkit, apelido, dona, agora = Date.now() }) {
  const d = lerDonas(raiz);
  d.pendentes = d.pendentes.filter(p => !(p.toolkit === toolkit && norm(p.apelido) === norm(apelido)));
  d.pendentes.push({ toolkit, apelido, dona, em: agora });
  return salvarDonas(raiz, d);
}
export function desfazerPendente(raiz, { toolkit, apelido }) {
  const d = lerDonas(raiz);
  d.pendentes = d.pendentes.filter(p => !(p.toolkit === toolkit && norm(p.apelido) === norm(apelido)));
  return salvarDonas(raiz, d);
}
export function atualizarConta(raiz, id, mudancas) {
  const d = lerDonas(raiz);
  d.contas[id] = { toolkit: '', dona: null, apelido: '', ...d.contas[id], ...mudancas };
  return salvarDonas(raiz, d);
}
// Only an app's company accounts: it is what fact collection and any task writing to the shared folder may read.
export async function contasDaEmpresa(raiz, toolkit, { chamar, agora } = {}) {
  const lista = chamar ? sincronizarContas({ raiz, ativas: await listarAtivas(chamar, [toolkit]), agora })
    : Object.entries(lerDonas(raiz).contas).filter(([, c]) => c.toolkit === toolkit).map(([id, c]) => ({ toolkit, id, alias: c.apelido, conta: '', apelido: c.apelido || id, dona: c.dona }));
  return soDaEmpresa(lista);
}
export function esquecerConta(raiz, id) {
  const d = lerDonas(raiz);
  delete d.contas[id];
  return salvarDonas(raiz, d);
}
