// Copy of the nightly backup (the .tgz.gbb, already encrypted) to an S3 bucket off this machine: Cloudflare R2.
// Without SDK: the AWS v4 signature in node:crypto HMAC and Node's fetch, as alerta.mjs does with SMTP.
//
// Config from the environment (.env). Without the first four, the backup stays only in the local folder:
//   BACKUP_S3_ENDPOINT   https://<account>.r2.cloudflarestorage.com (the account ID shows on the R2 dashboard)
//   BACKUP_S3_BUCKET     bucket name, private, only for this
//   BACKUP_S3_CHAVE      the Access Key ID of an R2 API token with access only to that bucket
//   BACKUP_S3_SEGREDO    that token's Secret Access Key
//   BACKUP_S3_REGIAO     optional, default auto (what R2 uses)
//
// Path-style address (<endpoint>/<bucket>/<key>). Errors come out with a fixed cause: neither
// key, nor secret, nor server response go into the email.
import { createHash, createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename } from "node:path";

const TEMPO_MS = 10 * 60 * 1000;

export function configDaNuvem(ambiente = process.env) {
  const v = (nome) => ambiente[nome]?.trim() || undefined;
  const endpoint = v("BACKUP_S3_ENDPOINT")?.replace(/\/+$/, "");
  const bucket = v("BACKUP_S3_BUCKET");
  const chave = v("BACKUP_S3_CHAVE");
  const segredo = v("BACKUP_S3_SEGREDO");
  if (!endpoint || !bucket || !chave || !segredo || !endpoint.startsWith("https://")) return null;
  return { endpoint, bucket, chave, segredo, regiao: v("BACKUP_S3_REGIAO") ?? "auto" };
}

const sha256 = (dados) => createHash("sha256").update(dados).digest("hex");
const hmac = (chave, texto) => createHmac("sha256", chave).update(texto).digest();
// AWS encoding: everything but A-Z a-z 0-9 - _ . ~ becomes %XX.
const codificar = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

// Signed headers of a request (AWS Signature Version 4, s3 service).
// `cabecalhos` are the extras that go into the signature; host, x-amz-date and x-amz-content-sha256 always go in.
export function assinar({ chave, segredo, regiao, metodo, url, cabecalhos = {}, hashCorpo, agora = Date.now() }) {
  const amzData = new Date(agora).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const dia = amzData.slice(0, 8);
  const todos = { ...Object.fromEntries(Object.entries(cabecalhos).map(([k, v]) => [k.toLowerCase(), String(v).trim()])), host: url.host, "x-amz-content-sha256": hashCorpo, "x-amz-date": amzData };
  const nomes = Object.keys(todos).sort();
  const caminho = url.pathname.split("/").map((p) => codificar(decodeURIComponent(p))).join("/") || "/";
  const query = [...url.searchParams].map(([k, v]) => [codificar(k), codificar(v)]).sort(([a, x], [b, y]) => (a === b ? (x < y ? -1 : 1) : a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join("&");
  const canonico = [metodo, caminho, query, ...nomes.map((n) => `${n}:${todos[n]}`), "", nomes.join(";"), hashCorpo].join("\n");
  const escopo = `${dia}/${regiao}/s3/aws4_request`;
  const paraAssinar = ["AWS4-HMAC-SHA256", amzData, escopo, sha256(canonico)].join("\n");
  const chaveDeAssinatura = hmac(hmac(hmac(hmac(`AWS4${segredo}`, dia), regiao), "s3"), "aws4_request");
  const assinatura = createHmac("sha256", chaveDeAssinatura).update(paraAssinar).digest("hex");
  const { host: _host, ...semHost } = todos;
  return { ...semHost, authorization: `AWS4-HMAC-SHA256 Credential=${chave}/${escopo}, SignedHeaders=${nomes.join(";")}, Signature=${assinatura}` };
}

export const falha = (causa) => Object.assign(new Error(causa), { causaFixa: true });

async function pedido(cfg, metodo, chaveObjeto, { query = "", corpo, buscar = fetch } = {}) {
  const url = new URL(`${cfg.endpoint}/${codificar(cfg.bucket)}${chaveObjeto ? `/${codificar(chaveObjeto)}` : ""}${query}`);
  const headers = assinar({ ...cfg, metodo, url, hashCorpo: sha256(corpo ?? ""), cabecalhos: {} });
  try {
    return await buscar(url.href, { method: metodo, headers, body: corpo, signal: AbortSignal.timeout(TEMPO_MS) });
  } catch {
    throw falha("nuvem fora do alcance");
  }
}

// Uploads the file with its own name as key and checks by HEAD that the size matches.
export async function enviarArquivo(cfg, arquivo, { buscar } = {}) {
  const corpo = readFileSync(arquivo);
  const chave = basename(arquivo);
  const r = await pedido(cfg, "PUT", chave, { corpo, buscar });
  if (!r.ok) throw falha(`envio para a nuvem recusado (HTTP ${r.status})`);
  const h = await pedido(cfg, "HEAD", chave, { buscar });
  if (!h.ok || Number(h.headers.get("content-length")) !== corpo.length) throw falha("o arquivo na nuvem não tem o tamanho do local");
  return { chave, bytes: corpo.length };
}

export async function listarObjetos(cfg, prefixo, { buscar } = {}) {
  const r = await pedido(cfg, "GET", "", { query: `?list-type=2&prefix=${codificar(prefixo)}`, buscar });
  if (!r.ok) throw falha(`listagem da nuvem recusada (HTTP ${r.status})`);
  const xml = await r.text();
  return [...xml.matchAll(/<Key>([^<]+)<\/Key>/g)].map((m) => m[1].replace(/&amp;/g, "&"));
}

export async function apagarObjeto(cfg, chave, { buscar } = {}) {
  const r = await pedido(cfg, "DELETE", chave, { buscar });
  if (!r.ok && r.status !== 404) throw falha(`remoção na nuvem recusada (HTTP ${r.status})`);
}

// openclaw<suffix>-YYYY-MM-DD.tgz: the default (empty) profile has no suffix. backup.mjs names the file with the same suffix.
export const sufixoDo = (perfil) => (perfil ? `-${perfil}` : "");

// Same retention as the local folder: the `manter` newest nights of this profile stay. Returns how many left.
export async function podarNuvem(cfg, perfil, manter, { buscar } = {}) {
  const padrao = new RegExp(`^openclaw${sufixoDo(perfil.replace(/[^A-Za-z0-9_-]/g, ""))}-\\d{4}-\\d{2}-\\d{2}\\.tgz(\\.gbb)?$`);
  const velhos = (await listarObjetos(cfg, `openclaw${sufixoDo(perfil)}-`, { buscar })).filter((k) => padrao.test(k)).sort().reverse().slice(manter);
  for (const k of velhos) await apagarObjeto(cfg, k, { buscar });
  return velhos.length;
}
