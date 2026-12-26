// Composio: connected accounts (dashboard), discovery of an app's read/write tools and official logos.
// Merged from composio-contas, composio-descoberta and composio-marcas. The MCP server is in composio-mcp.mjs.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { lerIntegracoes, validarIntegracoes, ehLeituraComposio, ehEscritaComposio } from './integrations.mjs';
import { clienteComposio, expandir } from './composio-mcp.mjs';
import { listarAtivas, sincronizarContas, ID_CONTA } from './composio-owners.mjs';
import { arquivoConexao } from "../common/paths.mjs";
import { lerCatalogo, salvarCatalogo } from './composio-catalog.mjs';
import { moduloLigado } from "../common/client.mjs";

// ---- accounts ----
// Accounts connected in Composio, only for the dashboard to show. There is no global listing: one asks by an app catalog.

const NOMES = {
  gmail: 'Gmail', googledrive: 'Google Drive', googlesheets: 'Google Sheets', googlecalendar: 'Google Calendar',
  googledocs: 'Google Docs', googleslides: 'Google Slides', googlemeet: 'Google Meet', googletasks: 'Google Tasks',
  excel: 'Excel', one_drive: 'OneDrive', outlook: 'Outlook', microsoft_teams: 'Microsoft Teams', share_point: 'SharePoint',
  notion: 'Notion', slack: 'Slack', trello: 'Trello', asana: 'Asana', clickup: 'ClickUp', hubspot: 'HubSpot',
  pipedrive: 'Pipedrive', dropbox: 'Dropbox', box: 'Box', calendly: 'Calendly', zoom: 'Zoom', instagram: 'Instagram',
  facebook: 'Facebook', linkedin: 'LinkedIn', airtable: 'Airtable', jira: 'Jira', github: 'GitHub', canva: 'Canva',
  figma: 'Figma', typeform: 'Typeform', docusign: 'DocuSign', discord: 'Discord', twitter: 'X (Twitter)',
  custom_plaud: 'Plaud', custom_rd_station_crm: 'RD Station CRM',
  youtube: 'YouTube', salesforce: 'Salesforce', shopify: 'Shopify', stripe: 'Stripe', mailchimp: 'Mailchimp',
  monday: 'Monday', linear: 'Linear', miro: 'Miro', googleads: 'Google Ads', metaads: 'Meta Ads',
};
export const CATALOGO = Object.keys(NOMES);
export const nomeToolkit = slug => NOMES[slug] ?? slug;

// Apps connected through the Connections screen catalog that are not in NOMES: kept on disk and added to CATALOGO,
// so the account listing asks for them too (otherwise the connected account never showed in the list).
const arquivoExtras = raiz => arquivoConexao(raiz, 'composio-extras');
const somarApp = (slug, nome) => {
  if (typeof slug !== 'string' || !/^[a-z][a-z0-9_]{0,40}$/.test(slug) || typeof nome !== 'string' || !nome.trim()) return;
  if (!Object.hasOwn(NOMES, slug)) NOMES[slug] = nome.trim().slice(0, 60);
  if (!CATALOGO.includes(slug)) CATALOGO.push(slug);
};
export function carregarExtras(raiz) {
  try { for (const [slug, nome] of Object.entries(JSON.parse(readFileSync(arquivoExtras(raiz), 'utf8')) ?? {})) somarApp(slug, nome); } catch {}
}
export function registrarApp(raiz, slug, nome) {
  carregarExtras(raiz);
  if (CATALOGO.includes(slug)) return;
  somarApp(slug, nome);
  if (!CATALOGO.includes(slug)) return;
  let atual = {};
  try { atual = JSON.parse(readFileSync(arquivoExtras(raiz), 'utf8')) ?? {}; } catch {}
  mkdirSync(dirname(arquivoExtras(raiz)), { recursive: true });
  writeFileSync(arquivoExtras(raiz), JSON.stringify({ ...atual, [slug]: NOMES[slug] }, null, 2) + '\n');
}

const resultados = r => {
  const texto = r?.structuredContent ?? r?.content?.find(c => c.type === 'text')?.text;
  return (typeof texto === 'string' ? JSON.parse(texto) : texto)?.data?.results;
};

// Disconnects an app in Composio: lists its active accounts and removes each one. Only touches this toolkit; a Composio refusal becomes an error.
export async function removerToolkit(chamar, toolkit) {
  if (!CATALOGO.includes(toolkit)) throw new Error('App desconhecido');
  const l = await chamar('COMPOSIO_MANAGE_CONNECTIONS', { toolkits: [{ name: toolkit, action: 'list' }] });
  if (l?.isError) throw new Error('Composio recusou a listagem');
  const contas = resultados(l)?.[toolkit]?.accounts ?? [];
  const ids = contas.filter(a => a?.status === 'active').map(a => a.id ?? a.account_id ?? a.connected_account_id).filter(i => typeof i === 'string' && i);
  if (!ids.length) return [];
  const r = await chamar('COMPOSIO_MANAGE_CONNECTIONS', { toolkits: ids.map(account_id => ({ name: toolkit, action: 'remove', account_id })) });
  if (r?.isError) throw new Error('Composio recusou a remoção');
  return ids;
}

export async function contasAtivas(chamar) {
  const r = await chamar('COMPOSIO_MANAGE_CONNECTIONS', { toolkits: CATALOGO.map(name => ({ name, action: 'list' })) });
  if (r?.isError) throw new Error('Composio recusou a listagem');
  const achados = resultados(r);
  if (!achados || typeof achados !== 'object') throw new Error('Composio sem resultados');
  return Object.entries(achados).flatMap(([toolkit, v]) => {
    if (!CATALOGO.includes(toolkit) || v?.status !== 'active') return [];
    const ativas = (v.accounts ?? []).filter(a => a?.status === 'active');
    if (!ativas.length) return [];
    return [{ toolkit, conta: [...new Set(ativas.map(quemE).filter(Boolean))].join(', ') }];
  });
}

// Removes ONE account of an app in Composio, by its id. The other accounts of the same app stay. A Composio refusal becomes an error.
export async function removerConta(chamar, toolkit, accountId) {
  if (!CATALOGO.includes(toolkit)) throw new Error('App desconhecido');
  if (typeof accountId !== 'string' || !ID_CONTA.test(accountId)) throw new Error('Conta inválida');
  const r = await chamar('COMPOSIO_MANAGE_CONNECTIONS', { toolkits: [{ name: toolkit, action: 'remove', account_id: accountId }] });
  if (r?.isError) throw new Error('Composio recusou a remoção');
  return accountId;
}

// Changes the nickname (alias) of an account in Composio.
export async function renomearConta(chamar, toolkit, accountId, alias) {
  if (!CATALOGO.includes(toolkit)) throw new Error('App desconhecido');
  if (typeof accountId !== 'string' || !ID_CONTA.test(accountId)) throw new Error('Conta inválida');
  const r = await chamar('COMPOSIO_MANAGE_CONNECTIONS', { toolkits: [{ name: toolkit, action: 'rename', account_id: accountId, alias }] });
  if (r?.isError) throw new Error('Composio recusou a troca de nome');
  return alias;
}

// One entry per active account of all catalog apps, with id and nickname (see listarAtivas). Only the "pessoas" piece uses it.
export const contasPorConta = chamar => listarAtivas(chamar, CATALOGO);

// Who the account is: each Composio app puts the identity in one field (Gmail email, Outlook mail, GitHub login).
// Without any, it stays empty: the dashboard does not invent an owner for the account.
function quemE(conta) {
  const u = conta?.user_info ?? {};
  const texto = v => typeof v === 'string' && v.trim() ? v.trim().slice(0, 80) : '';
  return texto(u.email) || texto(u.mail) || texto(u.user_principal_name) || (texto(u.login) && `@${texto(u.login)}`) || (/@/.test(u.summary ?? '') ? texto(u.summary) : '');
}

export function chamarComposio({ raiz, env = process.env, buscar }) {
  const i = validarIntegracoes(lerIntegracoes(raiz)).composio;
  if (!i || i.modo !== 'leitura') return null;
  const cabecalhos = Object.fromEntries(Object.entries(i.headers ?? {}).map(([k, v]) => [k, expandir(v, env)]));
  return clienteComposio({ url: expandir(i.url, env), headers: cabecalhos, buscar });
}

export async function listarContas({ raiz, env = process.env, buscar }) {
  carregarExtras(raiz);
  const chamar = chamarComposio({ raiz, env, buscar });
  if (!chamar) return [];
  // Connected: one entry per account, with owner and nickname; the migration of old accounts to "empresa" closes here.
  if (moduloLigado('pessoas', raiz)) return sincronizarContas({ raiz, ativas: await contasPorConta(chamar), completa: true });
  return contasAtivas(chamar);
}

// The last list read stays on disk: restarting the dashboard must not erase the accounts until the next button click.
const arquivoContas = raiz => arquivoConexao(raiz, 'composio-contas');
export function lerContasSalvas(raiz) {
  carregarExtras(raiz);
  try {
    const l = JSON.parse(readFileSync(arquivoContas(raiz), 'utf8'));
    return Array.isArray(l) ? l.filter(c => typeof c?.toolkit === 'string' && CATALOGO.includes(c.toolkit)).map(c => ({ toolkit: c.toolkit, conta: typeof c.conta === 'string' ? c.conta : '', ...(typeof c.id === 'string' ? { id: c.id } : {}), ...(typeof c.apelido === 'string' ? { apelido: c.apelido } : {}), ...(typeof c.dona === 'string' ? { dona: c.dona } : {}) })) : [];
  } catch { return []; }
}
export function salvarContas(raiz, lista) {
  mkdirSync(dirname(arquivoContas(raiz)), { recursive: true });
  writeFileSync(arquivoContas(raiz), JSON.stringify(lista, null, 2) + '\n');
  return lista;
}

// ---- discovery ----
// Discovers the read and write tools of an app (toolkit) in Composio. There is no full listing: the search
// COMPOSIO_SEARCH_TOOLS returns the tools closest to each request, so we ask with several verbs
// and join them. The read rule (ops/connections/integrations.mjs) decides what counts; readOnlyHint, when it comes, only restricts.

const PEDIDOS = ['list', 'get', 'fetch', 'search', 'find', 'read', 'retrieve', 'query', 'describe', 'lookup', 'count', 'view details',
  'list all items', 'get by id', 'list notes', 'list contacts', 'list events', 'list files', 'list users', 'get profile', 'get metadata', 'list history', 'list comments', 'get insights'];

const PEDIDOS_ESCRITA = ['send', 'reply', 'forward', 'create', 'add', 'insert', 'update', 'edit', 'delete', 'remove', 'move', 'share', 'upload', 'post',
  'create draft', 'create event', 'update event', 'add row', 'update row', 'create deal', 'update deal', 'create contact', 'create task', 'add comment', 'create folder'];

const dados = r => { const t = r?.structuredContent ?? r?.content?.find(c => c.type === 'text')?.text; return (typeof t === 'string' ? JSON.parse(t) : t)?.data; };

export const descobrirLeituras = (o) => descobrir({ pedidos: PEDIDOS, ...o, vale: ehLeituraComposio, leitura: true });
export const descobrirEscritas = (o) => descobrir({ pedidos: PEDIDOS_ESCRITA, ...o, vale: ehEscritaComposio, leitura: false });

async function descobrir({ chamar, toolkit, pedidos, vale, leitura }) {
  const achadas = new Map();
  let respondeu = false;
  for (let i = 0; i < pedidos.length; i += 5) {
    const lote = pedidos.slice(i, i + 5);
    let d;
    try { d = dados(await chamar('COMPOSIO_SEARCH_TOOLS', { queries: lote.map(u => ({ use_case: `${u} ${toolkit.replaceAll('_', ' ')}`, known_fields: `toolkit: ${toolkit}` })), session: { generate_id: true } })); } catch { continue; }
    respondeu = true;
    for (const [slug, t] of Object.entries(d?.tool_schemas ?? {})) {
      if (String(t?.toolkit ?? '').toLowerCase() !== toolkit || !vale(slug, toolkit)) continue;
      if (leitura && t.annotations?.readOnlyHint === false) continue;
      achadas.set(slug, { slug, descricao: String(t.description ?? '').split('\n')[0].slice(0, 200), ...(leitura ? {} : { escrita: true }) });
    }
  }
  // `buscou`: at least one batch answered (without that, "found nothing" does not mean the app lacks the tool).
  return Object.assign([...achadas.values()].sort((a, b) => a.slug.localeCompare(b.slug)), { buscou: respondeu });
}

// On connecting an app, keeps all its tools (reads and writes). The app without a catalog entry goes in, the one
// not in `_escritas` (catalog from before writes, reads only) and the one listed in `forcar`.
// Failure in one app does not stop the others; returns the updated apps.
export async function garantirCatalogo({ raiz, chamar, toolkits, forcar = [] }) {
  const feitos = [];
  for (const nome of toolkits) {
    if (!CATALOGO.includes(nome)) continue;
    try {
      const antes = lerCatalogo(raiz), buscadas = Array.isArray(antes._escritas) ? antes._escritas : [];
      if (antes[nome]?.length && buscadas.includes(nome) && !forcar.includes(nome)) continue;
      const guardadas = (antes[nome] ?? []).filter(t => !t.escrita);
      const achadas = await descobrirLeituras({ chamar, toolkit: nome });
      const leituras = achadas.length ? achadas : guardadas, escritas = await descobrirEscritas({ chamar, toolkit: nome });
      // Only marks the app as "writes discovered" if the search worked (at least one batch answered). A forced partial or
      // failed rediscovery never shrinks the list that already existed: merges with the stored writes.
      const buscou = escritas.buscou !== false;
      const antigas = forcar.includes(nome) ? (antes[nome] ?? []).filter(t => t.escrita) : [];
      const todas = [...new Map([...leituras, ...antigas, ...escritas].map(t => [t.slug, t])).values()].sort((a, b) => a.slug.localeCompare(b.slug));
      if (!todas.length) continue;
      const atual = lerCatalogo(raiz), marcadas = Array.isArray(atual._escritas) ? atual._escritas : [];
      salvarCatalogo(raiz, { ...atual, [nome]: todas, _escritas: buscou ? [...new Set([...marcadas, nome])] : marcadas });
      feitos.push(nome);
    } catch {}
  }
  return feitos;
}

// Local catalog: lives in composio-catalog.mjs (no cycle with the adapter); re-exported here for those already importing from here.
export { lerCatalogo, salvarCatalogo };

// ---- brands ----
// Official logos of Composio accounts: downloaded only on the button's request and kept in the workspace estado/
// (downloaded data does not live in engine code).

const SLUG = /^[a-z0-9_]+$/, MAX = 200_000;
export const pastaMarcas = raiz => join(raiz, 'estado', 'marcas', 'composio');
export const temMarca = (raiz, slug) => SLUG.test(slug) && existsSync(join(pastaMarcas(raiz), slug + '.svg'));

// Public path of an app brand (/marcas/composio/<slug>.svg), or undefined when the SVG was not downloaded.
export const caminhoDaMarca = (raiz, slug) => temMarca(raiz, slug) ? `/marcas/composio/${slug}.svg` : undefined;

export async function baixarMarcas({ raiz, slugs, buscar = fetch }) {
  const dir = pastaMarcas(raiz);
  await mkdir(dir, { recursive: true });
  await Promise.all(slugs.filter(s => SLUG.test(s) && !temMarca(raiz, s)).map(async slug => {
    try {
      const r = await buscar(`https://logos.composio.dev/api/${slug}`, { signal: AbortSignal.timeout(5000) });
      if (!r.ok || !/^image\/svg\+xml/.test(r.headers.get('content-type') ?? '')) return;
      const svg = Buffer.from(await r.arrayBuffer());
      if (svg.length && svg.length <= MAX) await writeFile(join(dir, slug + '.svg'), svg);
    } catch {}
  }));
}
