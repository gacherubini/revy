// The provider refused the request in a way repeating does not fix (400, 401, 403, 404, 410): the model is down, the key is not
// valid, the request does not pass. The sentence says the failed model's name, as the selector calls it, and what to do. 429 and 5xx do not
// go in: those pass by themselves and the engine repeats. Applies to the gateway chat, to the chat and to the Claude Code stage.
import { MODELOS, VERSOES_DO_CLAUDE, nomeDaVersao, seletoresDosTipos, versaoDoClaude } from '../../ops/agente/modelo.mjs';

// The definitive 4xx. The status comes in the error text of each engine: "API Error: 410 …" (Claude Code), "… (model not found,
// HTTP 410)." (OpenClaw), "410 Model … has been deprecated" (the provider's raw body).
// Only where the number is the status of the provider response, never a loose number in the text (the Claude Code error may carry the
// output of a tool with "HTTP 404" from some site).
const DEFINITIVOS = new Set([400, 401, 403, 404, 410]);
const STATUS = [/^\s*(?:⚠️\s*)?(4\d\d)\b/, /\bAPI Error:?\s*(4\d\d)\b/i, /request (?:failed|rejected)\b[^\n]*\bHTTP (4\d\d)\b/i];
const SAIU_DO_AR = /\bmodel\b[^.\n]{0,80}?\b(?:not[\s_-]?found|has been (?:deprecated|retired|removed)|is no longer (?:available|supported)|does not exist)|\bmodel_not_found\b|\bunknown model\b/i;

// What `claude` says, without status, when the account does not have the --model model (2.1.354). The second sentence tells to run /login: whoever
// reads the expired login checks this one first.
const SEM_O_MODELO = /\bissue with the selected model\b|\bis not available with the Claude \w+ plan\b/i;
export const contaSemOModelo = (texto) => SEM_O_MODELO.test(String(texto ?? ''));

// `texto`: the engine error message. Returns 'fora' (404, 410, discontinued model), 'acesso' (401, 403), 'pedido' (400)
// or null (not a definitive 4xx: 429, 5xx, network, or nothing readable).
export function falhaDefinitiva(texto) {
  const t = String(texto ?? '');
  if (!t) return null;
  if (contaSemOModelo(t)) return 'acesso';
  if (SAIU_DO_AR.test(t)) return 'fora';
  for (const re of STATUS) {
    const status = Number(t.match(re)?.[1]);
    if (!DEFINITIVOS.has(status)) continue;
    return status === 404 || status === 410 ? 'fora' : status === 400 ? 'pedido' : 'acesso';
  }
  return null;
}

// The model name as the selector shows it (DeepSeek, Ember, Claude), for any engine. Claude with a version, chosen or in the
// alias the card uses (modeloDaEtapa), says which. Outside the selector, the name from the model
// list; without anything, "model".
export function nomeDoModelo(ref, env = process.env) {
  if (typeof ref !== 'string' || !ref) return 'modelo';
  const versao = versaoDoClaude(ref)?.versao ?? VERSOES_DO_CLAUDE.find((v) => v === ref);
  if (versao) return nomeDaVersao(versao);
  for (const { modelos } of Object.values(seletoresDosTipos({ env, claudeCode: true }))) {
    const m = modelos.find((x) => x.ref === ref);
    if (m) return m.nome;
  }
  return MODELOS.find((m) => m.ref === ref)?.nome ?? 'modelo';
}

// The product sentence of the definitive failure, or null when it is not one.
export function fraseDaFalhaDefinitiva(texto, ref, env = process.env) {
  const tipo = falhaDefinitiva(texto);
  if (!tipo) return null;
  const nome = nomeDoModelo(ref, env);
  if (tipo === 'fora') return `O ${nome} saiu do ar. Escolha outro no seletor.`;
  if (tipo === 'acesso') return `O ${nome} recusou o acesso. Confira a conexão em Configuração ou escolha outro no seletor.`;
  return `O ${nome} recusou o pedido. Tente de novo ou escolha outro no seletor.`;
}

// The text OpenClaw puts in place of the reply when the model request failed ("⚠️ <provider>/<model> request failed
// (…)."): comes as agent speech, with code 0. It is an error, not a reply.
export const ehFalhaDoGateway = (texto) => /^\s*⚠️\s*(?:[\w./-]+ )?(?:LLM )?request (?:failed|rejected)\b/i.test(String(texto ?? ''));
