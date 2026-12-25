// Personal WhatsApp: the person's own account, which their agent reads and replies through. It is neither the Revy channel
// (ops/channel/whatsapp.mjs) nor prospecting (ops/connections/prospecting.mjs): session, folder, routes and tables are different.
// Here are the names, limits and the two files the service writes:
//   <casa>/<pastaDados>/whatsapp-pessoal/<workspace>/   outside the workspace and backup, 0700: each person's session (whoever
//                                                       has these files has their WhatsApp) and servico.json (port and token)
//   estado/whatsapp-pessoal.json                        without secret: { <pessoa>: { final, desde, situacao } }
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { lerCliente, moduloLigado } from "../../common/client.mjs";
import { gravarAtomico, lerJson } from "../../common/util.mjs";
import { donoDe } from "../../people/person.mjs";

// What the account is called in the agents' account lists, and its module and service.
export const CONTA = "whatsapp";
export const MODULO = "whatsappPessoal";
export const SERVICO = "whatsapp-pessoal";

export const DIAS_GUARDADOS = 90;
export const GUARDA_MS = DIAS_GUARDADOS * 86_400_000;
export const ENVIOS_POR_HORA = 20;
export const MAX_TEXTO_ENVIO = 2000;
// What one read returns to the agent, in total.
export const MAX_SAIDA = 12_000;

const SLUG = /^[a-z][a-z0-9-]{0,39}$/;
export const pessoaValida = (p) => typeof p === "string" && SLUG.test(p);
// For now only the installation owner connects their own WhatsApp. With more than one owner in the registry, only one counts (the same as
// donoDe): a mark on Revy or an agent, which belong to all owners, never opens another's WhatsApp.
export const donoDoWhatsapp = (pessoas, p) => pessoaValida(p) && pessoas?.[p]?.dono === true && donoDe(pessoas) === p;

// The tools of this account on both harnesses: whatsapp_<pessoa>__x in OpenClaw, whatsapp__x in the Claude Code request and
// mcp__whatsapp__x in Claude Code itself.
export const DO_WHATSAPP = /^(mcp__)?whatsapp(_[a-z0-9-]+)?__/i;
export const ENVIO_WHATSAPP = /^(mcp__)?whatsapp(_[a-z0-9-]+)?__acao_enviar_mensagem$/i;

// One workspace per folder: two installations on the same machine do not share a session.
export function pastaDoServico(raiz, { casa = homedir(), env = process.env } = {}) {
  if (env.WHATSAPP_PESSOAL_PASTA) return resolve(env.WHATSAPP_PESSOAL_PASTA);
  let real = resolve(raiz);
  try { real = realpathSync(real); } catch { /* does not exist yet */ }
  if (process.platform === "win32") real = real.toLowerCase();
  return join(casa, ...lerCliente(raiz).pastaDados.split(/[\\/]/), "whatsapp-pessoal", createHash("sha256").update(real).digest("hex").slice(0, 12));
}

export function pastaDaSessao(pasta, pessoa) {
  if (!pessoaValida(pessoa)) throw new Error("pessoa inválida");
  return join(pasta, "sessoes", pessoa);
}

export function criarPastaPrivada(pasta) {
  mkdirSync(pasta, { recursive: true, mode: 0o700 });
  try { chmodSync(pasta, 0o700); } catch { /* Windows: the permission of the person's folder counts */ }
  return pasta;
}

// A secret is born 0600 already in the temporary file: between writing and changing permission nobody reads.
export function gravarPrivado(arquivo, conteudo) {
  criarPastaPrivada(dirname(arquivo));
  const temporario = `${arquivo}.tmp`;
  rmSync(temporario, { force: true });
  writeFileSync(temporario, conteudo, { mode: 0o600 });
  renameSync(temporario, arquivo);
}

export const temSessao = (pasta, pessoa) => existsSync(join(pastaDaSessao(pasta, pessoa), "creds.json"));
export function apagarSessao(pasta, pessoa) { rmSync(pastaDaSessao(pasta, pessoa), { recursive: true, force: true }); }

const arquivoSituacao = (raiz) => join(raiz, "estado", "whatsapp-pessoal.json");
// "ligada": the agent may use it (even with the network down now). The other three: the person needs to return to the screen.
export const SITUACOES = Object.freeze(["ligada", "deslogada", "recusada", "substituida"]);

export function lerSituacoes(raiz) {
  const dado = lerJson(arquivoSituacao(raiz));
  if (!dado || typeof dado !== "object" || Array.isArray(dado)) return {};
  return Object.fromEntries(Object.entries(dado).filter(([p, v]) => pessoaValida(p) && v && typeof v === "object" && /^\d{4}$/.test(v.final) && SITUACOES.includes(v.situacao))
    .map(([p, v]) => [p, { final: v.final, desde: Number.isFinite(v.desde) ? v.desde : null, situacao: v.situacao }]));
}

export function gravarSituacao(raiz, pessoa, valor) {
  if (!pessoaValida(pessoa)) throw new Error("pessoa inválida");
  const todas = lerSituacoes(raiz);
  if (valor) todas[pessoa] = valor; else delete todas[pessoa];
  gravarAtomico(arquivoSituacao(raiz), JSON.stringify(todas, null, 2));
}

export const conectado = (raiz, pessoa) => lerSituacoes(raiz)[pessoa]?.situacao === "ligada";
// Who has the account, for the gateway config, Claude Code and the screens. Logged out counts too: the tool exists and tells the
// agent that the person needs to reconnect.
export const pessoasComConta = (raiz) => (moduloLigado(MODULO, raiz) ? Object.keys(lerSituacoes(raiz)).sort() : []);
export const rotuloDaConta = (raiz, pessoa) => { const s = lerSituacoes(raiz)[pessoa]; return s ? `WhatsApp, final ${s.final}` : "WhatsApp"; };

export function lerServico(pasta) {
  try {
    const s = JSON.parse(readFileSync(join(pasta, "servico.json"), "utf8"));
    return Number.isInteger(s?.porta) && typeof s.token === "string" && s.token.length >= 32 ? { porta: s.porta, token: s.token, pid: s.pid } : null;
  } catch { return null; }
}

const FORA = "O WhatsApp não respondeu. Tente de novo em um minuto.";
// Call to the service, from whoever runs on the same machine (dashboard and MCP). A service error becomes an Error with its sentence and `status`.
export async function chamarServico(pasta, rota, dados, { buscar = fetch, prazoMs = 30_000 } = {}) {
  const s = lerServico(pasta);
  if (!s) throw Object.assign(new Error(FORA), { status: 503 });
  let r, corpo;
  try {
    r = await buscar(`http://127.0.0.1:${s.porta}${rota}`, { method: "POST", headers: { authorization: `Bearer ${s.token}`, "content-type": "application/json" }, body: JSON.stringify(dados), signal: AbortSignal.timeout(prazoMs) });
    corpo = await r.json();
  } catch { throw Object.assign(new Error(FORA), { status: 503 }); }
  if (!r.ok) throw Object.assign(new Error(typeof corpo?.erro === "string" ? corpo.erro : FORA), { status: r.status });
  return corpo;
}
