// The company's external MCPs. The operator chooses the read tools; only the
// profiles marked as owner receive this list. Credentials stay in the environment.
import { readFileSync } from "node:fs";
import { ehLeituraComposio, ehEscritaComposio } from "../aprovacao/aprovacao.mjs";
import { arquivoIntegracoes } from "../comum/caminhos.mjs";
import { lerCatalogo } from "./composio-catalogo.mjs";
import { ehObjeto as objeto } from "../comum/util.mjs";

// Composio's read and write rules live in ops/aprovacao/aprovacao.mjs, next to the "yes" rule.
export { ehLeituraComposio, ehEscritaComposio };

// The Reddit post with an image is ours (reddit-imagem.mjs): Composio only posts text and links. It exists where the text post exists and
// nowhere else, even if someone writes its name in the config: who may not post text may not post images.
export const POST_DE_TEXTO = "REDDIT_CREATE_REDDIT_POST", POST_COM_IMAGEM = "REDDIT_CREATE_IMAGE_POST";
function comPostDeImagem(toolkits) {
  const com = (tools) => { const outras = tools.filter((t) => t !== POST_COM_IMAGEM); return outras.includes(POST_DE_TEXTO) ? [...outras, POST_COM_IMAGEM].sort() : outras; };
  return Object.fromEntries(Object.entries(toolkits).map(([app, tools]) => [app, com(tools)]).filter(([, tools]) => tools.length));
}

const daComposio = (t, k) => ehLeituraComposio(t, k) || ehEscritaComposio(t, k);

const NOME = /^[a-z][a-z0-9_]{1,30}$/;
const URL_OAUTH = /^https:\/\/[a-z0-9.-]+(:\d+)?\/[^\s?#]*$/i;
const REFERENCIA = /^\$\{[A-Z][A-Z0-9_]*\}$/;
const HEADER = /^(?:Bearer )?\$\{[A-Z][A-Z0-9_]*\}$/;
const ID_CONTA = /^[A-Za-z0-9_-]{1,120}$/;

export function lerIntegracoes(raiz) {
  try {
    return JSON.parse(readFileSync(arquivoIntegracoes(raiz), "utf8"));
  } catch (err) {
    if (err.code === "ENOENT") return {};
    throw new Error("não foi possível ler config/integracoes.json");
  }
}

export function validarIntegracoes(integracoes) {
  const recusar = () => { throw new Error("integração inválida: use MCP conhecido, referências de ambiente e tools de leitura explícitas"); };
  if (!objeto(integracoes)) recusar();
  const ativas = {};
  for (const nome of Object.keys(integracoes).sort()) {
    let i = integracoes[nome];
    if (!NOME.test(nome) || /^(brain|timesheet|composio|whatsapp)_/.test(nome) || nome === "playwright" || nome === "whatsapp" || !objeto(i)) recusar();
    // Composio new format (without tool list): `modo` is filled in, it is what the rest of the engine uses to recognize it.
    if (nome === "composio" && i.modo === undefined && i.login === undefined && i.tools === undefined && i.toolkits === undefined) i = { ...i, modo: "leitura" };
    if (Object.keys(i).some((k) => !["url", "headers", "tools", "toolkits", "contas", "ativa", "modo", "login", "nome"].includes(k))) recusar();
    if (i.login !== undefined && (i.login !== "oauth" || i.modo !== undefined || i.headers !== undefined || nome === "composio")) recusar();
    if (i.nome !== undefined && (i.login !== "oauth" || typeof i.nome !== "string" || !/^[^\n<>]{1,40}$/.test(i.nome))) recusar();
    if (i.modo !== undefined && (nome !== 'composio' || i.modo !== 'leitura')) recusar();
    if (i.ativa !== undefined && typeof i.ativa !== "boolean") recusar();
    if (typeof i.url !== "string" || !(i.login === "oauth" ? URL_OAUTH.test(i.url) : REFERENCIA.test(i.url))) recusar();
    if (i.headers !== undefined && (!objeto(i.headers) || Object.entries(i.headers).some(([k, v]) => !/^[A-Za-z0-9-]+$/.test(k) || typeof v !== "string" || !HEADER.test(v)))) recusar();
    // Composio: `toolkits` keeps which app each tool belongs to; `tools` is derived (and accepted alone, in the old format).
    // The name `modo: "leitura"` is left from the pilot: today it means "through the filtered adapter", which exposes reads and,
    // since 23 Oct 2026, the app's writes (each asks for the "yes" in the conversation). Executor and shell never go in.
    let toolkits;
    if (i.toolkits !== undefined) {
      if (i.modo !== 'leitura' || i.tools !== undefined || !objeto(i.toolkits) || Object.entries(i.toolkits).some(([k, v]) => !NOME.test(k) || !Array.isArray(v) || v.some((t) => !daComposio(t, k)))) recusar();
      toolkits = Object.fromEntries(Object.entries(i.toolkits).filter(([, v]) => v.length).map(([k, v]) => [k, [...new Set(v)].sort()]));
    } else if (nome === "composio" && i.modo === "leitura" && i.tools === undefined) toolkits = {};
    else if (!Array.isArray(i.tools) || i.tools.some((t) => typeof t !== "string" || !/^[A-Za-z][A-Za-z0-9_-]*$/.test(t))) recusar();
    else if (i.modo === 'leitura') {
      if (i.tools.some((t) => !daComposio(t))) recusar();
      toolkits = {};
      for (const t of i.tools) (toolkits[t.split('_')[0].toLowerCase()] ??= []).push(t);
    }
    // Composio with several accounts per app: each one is { app, conta, rotulo }. `conta` is the connection id in Composio and
    // `rotulo` is the name the agent sees ("pessoal1"). Without the list, the app uses the usual single account.
    let contas;
    if (i.contas !== undefined) {
      if (i.modo !== 'leitura' || !Array.isArray(i.contas)) recusar();
      const rotulos = new Set(), ids = new Set();
      for (const c of i.contas) {
        if (!objeto(c) || Object.keys(c).sort().join() !== 'app,conta,rotulo' || typeof c.app !== 'string' || !toolkits?.[c.app] || typeof c.conta !== 'string' || !ID_CONTA.test(c.conta) || typeof c.rotulo !== 'string' || !NOME.test(c.rotulo)) recusar();
        if (rotulos.has(`${c.app}/${c.rotulo}`) || ids.has(c.conta)) recusar();
        rotulos.add(`${c.app}/${c.rotulo}`); ids.add(c.conta);
      }
      if (i.contas.length) contas = i.contas.map(({ app, conta, rotulo }) => ({ app, conta, rotulo }));
    }
    if (toolkits) toolkits = comPostDeImagem(toolkits);
    const tools = toolkits ? Object.values(toolkits).flat() : i.tools;
    if (i.ativa === false) continue;
    if (!tools.length && !(nome === "composio" && toolkits)) recusar();
    ativas[nome] = { url: i.url, transport: "streamable-http", ...(i.login ? { login: i.login, ...(i.nome ? { nome: i.nome } : {}) } : {}), ...(i.headers ? { headers: i.headers } : {}), ...(i.modo ? { modo: i.modo } : {}), ...(toolkits ? { toolkits } : {}), ...(contas ? { contas } : {}), tools: [...new Set(tools)].sort() };
  }
  return ativas;
}

// The Composio tool list = what the owner already had connected + everything discovery found of each app (read and write;
// writes still ask for the "yes"). Pure. Executor and COMPOSIO_* stay out by the same validator rule.
export function comCatalogo(integracoes, catalogo) {
  const c = integracoes?.composio;
  if (!objeto(c) || c.login !== undefined || !objeto(catalogo)) return integracoes;
  const achadas = {};
  for (const [app, lista] of Object.entries(catalogo)) {
    if (app.startsWith("_") || !NOME.test(app) || !Array.isArray(lista)) continue;
    const slugs = lista.map((t) => (typeof t === "string" ? t : t?.slug)).filter((t) => daComposio(t, app));
    if (slugs.length) achadas[app] = slugs;
  }
  if (c.modo === undefined && c.tools !== undefined) return integracoes; // direct, without the adapter: not the Composio format
  const { tools, ...resto } = c;
  let toolkits = objeto(c.toolkits) ? c.toolkits : {};
  if (c.toolkits === undefined && tools !== undefined) {
    // Old format with only `tools`: groups by app, as the validator would. A crooked list stays as is (the validator refuses).
    if (!Array.isArray(tools) || tools.some((t) => typeof t !== "string")) return integracoes;
    toolkits = {};
    for (const t of tools) (toolkits[t.split("_")[0].toLowerCase()] ??= []).push(t);
  }
  const juntos = Object.assign(Object.create(null), toolkits);
  for (const [app, slugs] of Object.entries(achadas)) juntos[app] = [...new Set([...(juntos[app] ?? []), ...slugs])].sort();
  return { ...integracoes, composio: { ...resto, ...(c.modo === undefined ? { modo: "leitura" } : {}), toolkits: juntos } };
}

// Whoever reads tools (adapter, scripts, screen, config) uses this one; the raw `lerIntegracoes` is for whoever writes the file.
export const lerIntegracoesComCatalogo = (raiz) => comCatalogo(lerIntegracoes(raiz), lerCatalogo(raiz));
export function lerIntegracoesAtivas(raiz) {
  return validarIntegracoes(lerIntegracoesComCatalogo(raiz));
}
