// What the prospecting service and its callers (dashboard, timer) share: names, folders, each agent's situation and the
// call to the local port. Each agent's WhatsApp session lives in its folder, outside the workspace and the backup:
//   <casa>/<pastaDados>/prospeccao/servico/            servico.json (port, token, pid) and situacoes.json, 0700
//   <casa>/<pastaDados>/prospeccao/<agente>/wa-sessao/  the session credentials (whoever has them has the owner's WhatsApp)
import { existsSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { lerCliente } from "../common/client.mjs";
import { gravarAtomico, lerJson } from "../common/util.mjs";
import { criarPastaPrivada, gravarPrivado, lerServico } from "../connections/personal-whatsapp/common.mjs";
import { pastaDaProspeccao } from "./config.mjs";

export { criarPastaPrivada, gravarPrivado, lerServico };
export const SERVICO = "prospeccao";
export const MODULO = "prospeccao";
export const SITUACOES = Object.freeze(["ligada", "deslogada", "recusada", "substituida"]);

const SLUG = /^[a-z][a-z0-9-]{0,39}$/;
// "servico" is the service's own folder: an agent with this id would share the folder with the token.
export const agenteValido = (a) => typeof a === "string" && SLUG.test(a) && a !== "servico";

export function pastaDoServico(raiz, { casa = homedir(), env = process.env } = {}) {
  if (env.PROSPECCAO_SERVICO_PASTA) return env.PROSPECCAO_SERVICO_PASTA;
  return join(casa, ...lerCliente(raiz).pastaDados.split(/[\\/]/), "prospeccao", "servico");
}

export function pastaDaSessao(raiz, agente, { casa = homedir() } = {}) {
  if (!agenteValido(agente)) throw new Error("agente inválido");
  return join(pastaDaProspeccao(lerCliente(raiz), casa, agente), "wa-sessao");
}

export const temSessao = (raiz, agente, opcoes) => existsSync(join(pastaDaSessao(raiz, agente, opcoes), "creds.json"));
export function apagarSessao(raiz, agente, opcoes) { rmSync(pastaDaSessao(raiz, agente, opcoes), { recursive: true, force: true }); }

// { <agent>: { situacao, final, desde } }. Only the number's ending (4 digits): the whole number is never written.
export function lerSituacoes(pasta) {
  const dado = lerJson(join(pasta, "situacoes.json"));
  if (!dado || typeof dado !== "object" || Array.isArray(dado)) return {};
  return Object.fromEntries(Object.entries(dado)
    .filter(([a, v]) => agenteValido(a) && v && typeof v === "object" && /^\d{4}$/.test(v.final) && SITUACOES.includes(v.situacao))
    .map(([a, v]) => [a, { situacao: v.situacao, final: v.final, desde: Number.isFinite(v.desde) ? v.desde : null }]));
}

export function gravarSituacao(pasta, agente, valor) {
  if (!agenteValido(agente)) throw new Error("agente inválido");
  const todas = lerSituacoes(pasta);
  if (valor) todas[agente] = valor; else delete todas[agente];
  criarPastaPrivada(pasta);
  gravarAtomico(join(pasta, "situacoes.json"), JSON.stringify(todas, null, 2));
}

const FORA = "O serviço da prospecção não respondeu. Tente de novo em um minuto.";
// Call to the service, from whoever runs on the same machine. A service error becomes Error with its sentence and `status`.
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
