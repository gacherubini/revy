// Who called a brain tool, in the gateway. The brain MCP is one process per person, shared between Revy and their agents,
// and only the plugin knows which entry and session the call comes from. It puts a seal in the params, over whatever the model sends,
// signed with a key from estado/ that no gateway agent reads: with the plugin down, an invented seal is worth nothing.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { quemEspera } from "./delegation.mjs";
import { agenteDaEntrada, pessoaDaEntrada } from "./agents.mjs";

export const CAMPO = "_quem";
const DO_BRAIN = /^brain(?:_[a-z0-9-]+)?__(.+)$/;
export const toolDoBrain = (toolName) => DO_BRAIN.exec(String(toolName ?? ""))?.[1] ?? null;

const arquivoDaChave = (raiz) => join(raiz, "estado", "quem-chama.chave");
function chaveDe(raiz, { criar = false } = {}) {
  const arquivo = arquivoDaChave(raiz);
  if (criar) {
    mkdirSync(dirname(arquivo), { recursive: true });
    try { writeFileSync(arquivo, randomBytes(32).toString("hex"), { flag: "wx", mode: 0o600 }); } catch (e) { if (e.code !== "EEXIST") throw e; }
  }
  const chave = readFileSync(arquivo, "utf8");
  if (!/^[0-9a-f]{64}$/.test(chave)) throw new Error("chave de quem chama pela metade");
  return chave;
}
const assinar = (chave, corpo) => createHmac("sha256", chave).update(corpo).digest("base64url");

// No time: the same repeated call has the same params, and that is how the gateway notices a model going in circles.
export function selar(raiz, params, { entrada, sessao, tool }) {
  const corpo = Buffer.from(JSON.stringify([entrada ?? null, sessao ?? null, tool])).toString("base64url");
  return { ...params, [CAMPO]: `${corpo}.${assinar(chaveDe(raiz, { criar: true }), corpo)}` };
}

// The whole chain of the request, from whoever started to whoever called the tool. A malformed seal, from another person, another tool, or a request
// from another agent that can no longer be checked: [] (nobody), and the receiver closes.
export function quemChamou(raiz, selo, { pessoa, tool }) {
  try {
    const [corpo, assinatura] = String(selo ?? "").split("."), certa = assinar(chaveDe(raiz), corpo);
    if (!assinatura || assinatura.length !== certa.length || !timingSafeEqual(Buffer.from(assinatura), Buffer.from(certa))) return [];
    const [entrada, sessao, daTool] = JSON.parse(Buffer.from(corpo, "base64url").toString("utf8"));
    if (typeof entrada !== "string" || pessoaDaEntrada(entrada) !== pessoa || daTool !== tool) return [];
    const esperando = quemEspera(raiz, entrada, sessao);
    return esperando ? [...esperando, agenteDaEntrada(entrada)] : [];
  } catch { return []; }
}
