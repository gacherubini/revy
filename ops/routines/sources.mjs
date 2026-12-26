// Reads the source of an event routine and returns items { id, titulo, url, resumo, github? }. Third-party data (title,
// subject, body) is only loaded as text, never interpreted. A read failure throws: the caller counts the failure.
import { LOGIN } from "./github.mjs";
import { repoValido } from "../pipeline/config.mjs";
import { criarLeituras } from "../connections/composio-mcp.mjs";
import { lerResposta } from "../connections/collection-sources.mjs";
import { chamarComposio as chamarComposioPadrao } from "../connections/composio.mjs";
import { contasPermitidas as contasPermitidasPadrao } from "../connections/composio-owners.mjs";

const MAX_TITULO = 200, MAX_ID = 200, MAX_VALOR = 300;
const corta = (v, n) => String(v).replace(/[\r\n]+/g, " ").trim().slice(0, n);
const primitivo = (v) => (typeof v === "string" || typeof v === "number" || typeof v === "boolean") ? v : null;

const DEPENDABOTS = /^(dependabot|renovate|github-actions)$/i;
const ehBot = (a) => a?.is_bot === true || a?.type === "Bot" || /\[bot\]$/i.test(a?.login ?? "") || /^app\//i.test(a?.login ?? "") || DEPENDABOTS.test(a?.login ?? "");
const PEDIDO = /(?:^|\s)review-requested:(\S+)/;

function doGitHub(b, momento = null) {
  const slug = b?.repository?.nameWithOwner, numero = b?.number;
  if (typeof slug !== "string" || !slug || !Number.isInteger(numero)) return null;
  const autor = typeof b.author?.login === "string" ? b.author.login : "";
  const base = `${slug}#${numero}`;
  // `herdaDe`: the queue treats an already seen `slug#n` (previous format) as seen also for the id with moment.
  const id = momento ? { id: `${base}@${momento}`, herdaDe: base } : { id: base };
  return { ...id, titulo: corta(b.title ?? "", MAX_TITULO), url: typeof b.url === "string" ? b.url : null, resumo: { autor }, github: { slug, numero, autor } };
}

// Login of the query's `review-requested:` ("@me" is the server gh login); null if there is none or it cannot be known.
async function loginDoPedido(consulta, github) {
  const m = PEDIDO.exec(consulta);
  if (!m) return null;
  const v = m[1] === "@me" ? await github.eu?.() : m[1];
  // Without the "@me" login every id would come out as slug#n and open PRs would become new: the whole read fails.
  if (m[1] === "@me" && !v) throw new Error("GitHub: não consegui saber o login do gh para o review-requested");
  return typeof v === "string" && LOGIN.test(v) ? v : null;
}

// The repo the search is restricted to: the executor's, on a "review" delivery routine (the worktree is of that repo). The stored trigger
// does not change (nor the base hash): `repo:` only goes in at search time.
export function repoDaBusca(cron) {
  if (cron?.entrega !== "review" || cron?.executor?.tipo !== "claude-code") return null;
  return repoValido(cron.executor.repo) === cron.executor.repo ? cron.executor.repo : null;
}

async function doGitHubLista({ gatilho: g, github, soDoRepo }) {
  // One more repo: in the query: GitHub joins it with a repo: the query already has (both apply); delivery checks again.
  const consulta = soDoRepo ? `${g.consulta} repo:${soDoRepo}` : g.consulta;
  let brutos = await github.buscar(g.alvo, consulta);
  if (g.semRascunho) brutos = brutos.filter((b) => b?.isDraft !== true);
  if (g.semBot) brutos = brutos.filter((b) => !ehBot(b?.author));
  const login = g.alvo === "prs" ? await loginDoPedido(g.consulta, github) : null;
  const itens = [];
  for (const b of brutos) {
    let momento = null;
    if (login && typeof b?.repository?.nameWithOwner === "string" && Number.isInteger(b?.number)) {
      // The timeline failed: the item stays out of this query (without id, not marked seen) and the others go on.
      try { momento = await github.momentoDoPedido(b.repository.nameWithOwner, b.number, login); } catch { continue; }
    }
    const item = doGitHub(b, momento);
    if (item) itens.push(item);
  }
  return itens;
}

// Path "a.b.c" inside an object; "" is the object itself.
const caminho = (obj, via) => via === "" ? obj : via.split(".").reduce((o, k) => (o !== null && typeof o === "object" ? o[k] : undefined), obj);

async function doComposio({ raiz, pessoa, gatilho: g, chamarComposio, contasPermitidas }) {
  const contas = await contasPermitidas(raiz, pessoa, g.toolkit);
  const quer = String(g.conta).toLowerCase();
  const conta = contas.find((c) => c.id === g.conta || String(c.apelido ?? "").toLowerCase() === quer);
  if (!conta) throw new Error("a conta da fonte não está liberada para esta pessoa");
  const chamar = chamarComposio({ raiz });
  if (!chamar) throw new Error("Composio não está em modo leitura");
  const { executar } = criarLeituras({ tools: [g.tool], chamar, conta: conta.id });
  const { d } = lerResposta(await executar(g.tool, g.args), `a fonte ${g.toolkit}`);
  const lista = caminho(d, g.lista);
  if (!Array.isArray(lista)) throw new Error("a resposta da fonte não trouxe a lista");
  const itens = [];
  for (const bruto of lista) {
    const idBruto = primitivo(caminho(bruto, g.campoId));
    if (idBruto === null || idBruto === "") continue;
    const resumo = {};
    for (const via of g.resumo) {
      const v = primitivo(caminho(bruto, via));
      if (v !== null) resumo[via] = corta(v, MAX_VALOR);
    }
    const primeiro = g.resumo.length ? resumo[g.resumo[0]] : "";
    itens.push({ id: corta(idBruto, MAX_ID), titulo: primeiro ? corta(primeiro, MAX_TITULO) : "", url: null, resumo });
  }
  return itens;
}

export async function lerFonte({ raiz, pessoa, gatilho, github, soDoRepo = null, chamarComposio = chamarComposioPadrao, contasPermitidas = contasPermitidasPadrao }) {
  if (soDoRepo !== null && repoValido(soDoRepo) !== soDoRepo) throw new Error("repositório da busca inválido");
  if (gatilho?.tipo === "github") return doGitHubLista({ gatilho, github, soDoRepo });
  if (gatilho?.tipo === "composio") return doComposio({ raiz, pessoa, gatilho, chamarComposio, contasPermitidas });
  throw new Error("tipo de fonte desconhecido");
}
