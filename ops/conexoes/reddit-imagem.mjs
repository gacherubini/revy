// A native Reddit post with an image and body text. Composio's own tool only posts text and links, so this one is ours: the image goes up
// through REDDIT_PREPARE_MEDIA_UPLOAD, and a fixed program in Composio's workbench submits the post with the connected account.
// The model never writes code: its values reach the program as base64 JSON. The "yes" is the same as for the text post
// (ops/aprovacao): this module only runs after it. The upload form is a temporary key: it never goes to a log or to the agent.
import { randomUUID } from "node:crypto";
import { closeSync, fstatSync, openSync, readFileSync } from "node:fs";
import { arquivoDoAgente } from "../arquivos/arquivo-do-agente.mjs";
import { buscaPublica } from "../comum/endereco-publico.mjs";
import { tx } from "../comum/texto.mjs";
import { listarAtivas } from "./composio-donas.mjs";

export const MAX_IMAGEM = 20 * 1024 * 1024; // Reddit's own limit
const MAX_TITULO = 300, MAX_TEXTO = 40_000;
// The gateway drops a tool call at 60 s (PRAZO_MCP_MS, ops/agente/config.mjs) and the agent would not know if the post went out. So all of it
// fits in 50 s, and the submit doesn't start after 28 s.
const TOTAL_MS = 50_000, ENVIAR_ATE_MS = 28_000, ENVIO_MS = 15_000;
const REPETIDO_MS = 15 * 60_000;

export const DEFINICAO = {
  description: "Create a native Reddit image post: the image shows in the feed and the body text (markdown) goes under it. For a text or link post use REDDIT_CREATE_REDDIT_POST. PNG or JPEG only, up to 20 MB, no GIF. Send each post once: when the answer says Reddit accepted it, or that the outcome is unknown, never send it again.",
  input_schema: {
    type: "object",
    properties: {
      subreddit: { type: "string", description: "Community name, without the r/ prefix." },
      title: { type: "string", maxLength: MAX_TITULO, description: "Post title, up to 300 characters." },
      image: { type: "string", description: "The PNG or JPEG: an https address, or the path of a file in your own folder or in the workspace." },
      text: { type: "string", maxLength: MAX_TEXTO, description: "Body text in markdown, shown under the image." },
      flair_id: { type: "string", description: "Flair template id of that community, from REDDIT_LIST_SUBREDDIT_POST_FLAIRS. Some communities require one." },
    },
    required: ["subreddit", "title", "image"],
  },
};

// Stops before the submit, with a sentence the agent can pass on.
class Parou extends Error {}
const resposta = (text, isError = false) => ({ content: [{ type: "text", text }], ...(isError && { isError: true }) });
const objeto = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

async function comPrazo(promessa, ms) {
  let relogio;
  try { return await Promise.race([promessa, new Promise((_, nao) => { relogio = setTimeout(() => nao(new Error("prazo")), Math.max(0, ms)); })]); } finally { clearTimeout(relogio); }
}

// ---- what the agent asked ----
function conferirPedido({ subreddit, title, image, text = "", flair_id = "" }) {
  const sub = typeof subreddit === "string" ? subreddit.trim().replace(/^\/?r\//i, "").replace(/^\/?u(ser)?\//i, "u_").replace(/\/$/, "") : "";
  if (!/^(u_[A-Za-z0-9_-]{3,20}|[A-Za-z0-9_]{2,21})$/.test(sub)) throw new Parou(tx("Comunidade inválida: passe em subreddit só o nome, sem r/. Nada foi publicado."));
  const titulo = typeof title === "string" ? title.toWellFormed().replace(/\s+/g, " ").trim() : "";
  if (!titulo || [...titulo].length > MAX_TITULO) throw new Parou(tx`O título precisa ter de 1 a ${MAX_TITULO} caracteres. Nada foi publicado.`);
  if (typeof text !== "string" || [...text].length > MAX_TEXTO) throw new Parou(tx`O texto passa de ${MAX_TEXTO} caracteres. Nada foi publicado.`);
  if (typeof flair_id !== "string" || !/^[A-Za-z0-9-]{0,64}$/.test(flair_id)) throw new Parou(tx("Etiqueta inválida: passe em flair_id o id que a comunidade dá. Nada foi publicado."));
  if (typeof image !== "string" || !image.trim()) throw new Parou(tx("Faltou a imagem: passe em image um endereço https ou o caminho de um arquivo seu. Nada foi publicado."));
  return { sub, titulo, texto: text.toWellFormed(), etiqueta: flair_id, imagem: image.trim() };
}

// ---- the image ----
const grande = () => new Parou(tx`A imagem passa de ${MAX_IMAGEM / 1024 / 1024} MB. Nada foi publicado.`);
async function baixar(endereco, buscar, ms) {
  if (!/^https:\/\//i.test(endereco)) throw new Parou(tx("O endereço da imagem precisa começar com https://. Nada foi publicado."));
  try {
    const r = await buscar(endereco, { signal: AbortSignal.timeout(Math.max(1, ms)) });
    if (!r.ok || Number(r.headers.get("content-length")) > MAX_IMAGEM) {
      r.body?.cancel().catch(() => {});
      throw r.ok ? grande() : new Parou(tx`O endereço da imagem respondeu com erro ${r.status}. Nada foi publicado.`);
    }
    const partes = [];
    let total = 0;
    for await (const p of r.body ?? []) { if ((total += p.length) > MAX_IMAGEM) throw grande(); partes.push(p); }
    return Buffer.concat(partes);
  } catch (e) {
    if (e instanceof Parou) throw e;
    throw new Parou(e?.code === "ENDERECO_NAO_PUBLICO" ? tx("Só busco imagem em endereço https público. Nada foi publicado.") : tx("Não consegui baixar a imagem desse endereço. Nada foi publicado."));
  }
}
/** The reader of a local image for one entry: `pessoa` talking to `agente`. */
export const leitorDeImagem = ({ raiz, pessoa, agente }) => async (caminho) => {
  const real = await arquivoDoAgente({ raiz, pessoa, agente }, caminho);
  if (!real) return null;
  const fd = openSync(real, "r");
  try { const s = fstatSync(fd); if (s.size > MAX_IMAGEM) throw grande(); return s.isFile() ? readFileSync(fd) : null; } finally { closeSync(fd); }
};
// By the bytes, never by the name or by what the site says.
function tipoDaImagem(b) {
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { mime: "image/png", nome: "image.png" };
  if (b.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return { mime: "image/jpeg", nome: "image.jpg" };
  throw new Parou(b.subarray(0, 4).toString("latin1") === "GIF8" ? tx("O Reddit não aceita GIF por aqui: use PNG ou JPEG. Nada foi publicado.") : tx("Esse arquivo não é PNG nem JPEG. Nada foi publicado."));
}
async function lerImagem({ imagem }, { buscar, lerArquivo, ms }) {
  // "C:\x.png" is a path; "http:", "data:" and "file:" are addresses, and only https passes.
  if (/^[a-z][a-z0-9+.-]+:/i.test(imagem)) return baixar(imagem, buscar, ms);
  const bytes = await lerArquivo?.(imagem);
  if (!bytes) throw new Parou(tx("Não achei essa imagem na sua pasta nem na pasta do workspace que você pode ler. Nada foi publicado."));
  return bytes;
}

// ---- the program in the workbench ----
// The workbench is shared: another call may run there at the same time. So each program is one function that keeps nothing outside
// itself, and its output carries the id of the call (`vez`).
const MARCA = "REVY_JSON ";
const COMECO = `
import json, time
def objeto(r):
    if isinstance(r, str):
        try: r = json.loads(r)
        except Exception: return {}
    return r if isinstance(r, dict) else {}
def pegar(caminho, **q):
    try:
        r, e = proxy_execute('GET', caminho, 'reddit', query_params=q or None)
        return objeto(r)
    except Exception:
        return {}
def limpo(t):
    return ' '.join(str(t).split())
def achar(autor, desde):
    lista = pegar('/r/' + d['sub'] + '/new', limit='25', raw_json='1')
    for x in objeto(lista.get('data')).get('children') or []:
        p = objeto(objeto(x).get('data'))
        if str(p.get('author')).lower() == autor.lower() and limpo(p.get('title')) == limpo(d['titulo']) and (p.get('created_utc') or 0) >= desde:
            return {'link': p.get('permalink'), 'id': p.get('name')}
    return None
def dizer(v):
    print('${MARCA}' + d['vez'] + ' ' + json.dumps(v))
`;
const programa = (nome, corpo) => `def revy_${nome}(d):${`${COMECO}${corpo}`.trimEnd().replaceAll("\n", "\n    ")}\n`;
export const PROGRAMAS = {
  conferir: programa("conferir", `
eu = pegar('/api/v1/me')
s, autor = objeto(pegar('/r/' + d['sub'] + '/about').get('data')), eu.get('name')
dizer({'autor': autor, 'sub': s.get('display_name'), 'tipo': s.get('submission_type'), 'imagens': s.get('allow_images'), 'ja': achar(autor, time.time() - 86400) if autor else None})`),
  enviar: programa("enviar", `
antes, r, e = time.time(), None, None
try: r, e = proxy_execute('POST', '/api/submit', 'reddit', query_params=d['q'], body={})
except Exception as x: e = x
j = objeto(r).get('json')
dizer({'antes': antes, 'erros': j.get('errors') if isinstance(j, dict) else None, 'erro': str(e)[:300] if e else None})`),
  procurar: programa("procurar", `
fim, p = time.time() + d['segundos'], None
while True:
    p = achar(d['autor'], d['desde'])
    if p or time.time() + 4 > fim: break
    time.sleep(3)
dizer(p)`),
};
export const codigoDe = (nome, dados) => `${PROGRAMAS[nome]}import base64, json\nrevy_${nome}(json.loads(base64.b64decode('${Buffer.from(JSON.stringify(dados)).toString("base64")}').decode('utf-8')))\n`;

const valorDe = (r) => { const v = r?.structuredContent ?? r?.content?.find((c) => c.type === "text")?.text; return typeof v === "string" ? JSON.parse(v) : v; };
/** What this call's program printed, or undefined when it didn't get there. */
function saidaDe(r, vez) {
  try {
    const marca = `${MARCA}${vez} `, linha = String(valorDe(r)?.data?.stdout ?? "").split("\n").findLast((l) => l.startsWith(marca));
    return linha === undefined ? undefined : JSON.parse(linha.slice(marca.length));
  } catch { return undefined; }
}

// ---- the upload ----
// The upload form, wherever Composio's answer puts it (an object, or JSON as text).
function formularioDe(v, fundo = 0) {
  if (typeof v === "string" && /^\s*[[{]/.test(v)) { try { v = JSON.parse(v); } catch { return null; } }
  if (!v || typeof v !== "object" || fundo > 8) return null;
  if (typeof v.args?.action === "string" && Array.isArray(v.args.fields)) return v.args;
  for (const x of Object.values(v)) { const f = formularioDe(x, fundo + 1); if (f) return f; }
  return null;
}
async function subirImagem({ formulario, bytes, tipo, subir, ms }) {
  const falhou = () => new Parou(tx("O Reddit não recebeu a imagem. Nada foi publicado; dá para tentar de novo."));
  const chave = formulario?.fields.find((c) => c?.name === "key")?.value;
  if (!/^\/\/([a-z0-9-]+\.)+(amazonaws\.com|reddit\.com|redditmedia\.com|redd\.it)\/?$/.test(formulario?.action ?? "") || typeof chave !== "string" || !/^[\w./-]+$/.test(chave)) throw falhou();
  const url = `https:${formulario.action.replace(/\/$/, "")}`, corpo = new FormData();
  for (const c of formulario.fields) corpo.append(String(c?.name), String(c?.value));
  corpo.append("file", new Blob([bytes], { type: tipo.mime }), tipo.nome); // the storage wants the file last
  let r;
  try { r = await subir(url, { method: "POST", body: corpo, redirect: "error", signal: AbortSignal.timeout(Math.max(1, ms)) }); } catch { throw falhou(); }
  r.body?.cancel().catch(() => {});
  if (!r.ok) throw falhou();
  return `${url}/${chave}`;
}

// Text that came from Reddit or Composio, for the agent to read: short, one line, no address in it.
const curto = (v) => String(v ?? "").replace(/https?:\S+/gi, "…").replace(/\s+/g, " ").trim().slice(0, 200);
const linkDe = (p) => (typeof p?.link === "string" && p.link.startsWith("/") ? `https://www.reddit.com${p.link}` : null);

/**
 * `chamar`: the Composio client. `lerArquivo`: leitorDeImagem of this entry; without it, only addresses. Returns `(args, conta)`, with
 * `conta` the id of the account already checked by the adapter (undefined: the installation's only account).
 */
export function criarPostComImagem({ chamar, lerArquivo = null, buscar = buscaPublica({ soHttps: true }), subir = fetch, agora = Date.now }) {
  const enviados = new Map(); // what this process is sending or has sent: the post takes a minute to show up, and a second one must not go
  return async function postar(args, conta) {
    const inicio = agora(), resta = (ms) => inicio + ms - agora();
    const rodar = async (nome, dados, ms) => { const vez = randomUUID(); return saidaDe(await comPrazo(chamar("COMPOSIO_REMOTE_WORKBENCH", { code_to_execute: codigoDe(nome, { vez, ...dados }) }), ms), vez); };
    let p, url, autor, enviando = false;
    try { p = conferirPedido(objeto(args) ? args : {}); } catch (e) { return resposta(e.message, true); }
    const novo = `https://www.reddit.com/r/${p.sub}/new`, marca = JSON.stringify([conta ?? "", p.sub.toLowerCase(), p.titulo]);
    if (inicio - (enviados.get(marca) ?? -Infinity) < REPETIDO_MS) return resposta(tx`Esse post já foi mandado há pouco. Não mandei de novo: procure por ele em ${novo}.`);
    enviados.set(marca, inicio);
    try {
      const bytes = await lerImagem(p, { buscar, lerArquivo, ms: resta(ENVIAR_ATE_MS) }), tipo = tipoDaImagem(bytes);
      // The workbench always acts as Composio's main account. With two, the post could go out as the other one.
      if (conta) {
        const ativas = await comPrazo(listarAtivas(chamar, ["reddit"]), resta(ENVIAR_ATE_MS));
        if (ativas.length !== 1 || ativas[0].id !== conta) throw new Parou(tx("Post com imagem só funciona com uma conta do Reddit conectada, para não sair pela conta errada. Publique só com texto ou com link. Nada foi publicado."));
      }
      const c = await rodar("conferir", { sub: p.sub, titulo: p.titulo }, resta(ENVIAR_ATE_MS));
      if (!c?.autor) throw new Parou(tx("Não consegui conferir qual é a conta do Reddit. Nada foi publicado; veja a conexão na Composio."));
      if (!c.sub) throw new Parou(tx`Não consegui ver a comunidade r/${p.sub} com essa conta. Confira o nome. Nada foi publicado.`);
      if (linkDe(c.ja)) return resposta(tx`Já existe um post seu com esse título em r/${p.sub}: ${linkDe(c.ja)}. Não mandei de novo.`);
      if (c.tipo === "self" || c.imagens === false) throw new Parou(tx`A comunidade r/${p.sub} não aceita post com imagem. Publique só com texto ou, se ela aceitar, com link. Nada foi publicado.`);
      autor = c.autor;
      const preparo = await comPrazo(chamar("COMPOSIO_MULTI_EXECUTE_TOOL", { tools: [{ tool_slug: "REDDIT_PREPARE_MEDIA_UPLOAD", arguments: { filename: tipo.nome, mime_type: tipo.mime }, ...(conta ? { account: conta } : {}) }], sync_response_to_workbench: false }), resta(ENVIAR_ATE_MS));
      url = await subirImagem({ formulario: formularioDe(valorDe(preparo)), bytes, tipo, subir, ms: resta(ENVIAR_ATE_MS) });
      if (resta(ENVIAR_ATE_MS) <= 0) throw new Error("prazo");
      enviando = true;
    } catch (e) {
      return resposta(e instanceof Parou ? e.message : tx("O Reddit ou a Composio não respondeu a tempo. Nada foi publicado; dá para tentar de novo."), true);
    } finally { if (!enviando) enviados.delete(marca); }

    // From here on the post may be out, whatever happens: nothing below sends it again.
    const q = { api_type: "json", sr: p.sub, kind: "image", title: p.titulo, url, resubmit: "true", sendreplies: "true", ...(p.texto.trim() && { text: p.texto }), ...(p.etiqueta && { flair_id: p.etiqueta }) };
    const r = await rodar("enviar", { q }, Math.min(ENVIO_MS, resta(TOTAL_MS))).catch(() => undefined);
    if (Array.isArray(r?.erros) && r.erros.length) {
      enviados.delete(marca);
      return resposta(tx`O Reddit recusou o post: ${curto(r.erros.map((e) => [e].flat().slice(0, 2).join(": ")).join("; "))}. Nada foi publicado.`, true);
    }
    const aceito = Array.isArray(r?.erros), segundos = Math.floor(resta(TOTAL_MS) / 1000) - 5;
    const achado = segundos < 3 ? null : await rodar("procurar", { sub: p.sub, titulo: p.titulo, autor, desde: (r?.antes ?? Math.floor(inicio / 1000)) - 60, segundos }, resta(TOTAL_MS)).catch(() => null);
    if (linkDe(achado)) return resposta(tx`Publicado em r/${p.sub}: ${linkDe(achado)} (id ${curto(achado.id)}).`);
    if (aceito) return resposta(tx`O Reddit aceitou o post em r/${p.sub}, mas ele ainda não apareceu: costuma levar um minuto. NÃO mande de novo. Daqui a pouco procure por ele em ${novo}.`);
    return resposta(tx`Não sei se o post saiu em r/${p.sub}: o envio não teve uma resposta clara${r?.erro ? ` (${curto(r.erro)})` : ""}. NÃO mande de novo. Procure por ele em ${novo} e, se não estiver lá em alguns minutos, conte à pessoa e deixe que ela decida.`);
  };
}
