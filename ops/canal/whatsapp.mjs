// WhatsApp channel of the registry people (piece 3 of phase 2). Only applies with `whatsappAtivo(raiz)`. Every engine send over WhatsApp goes through `enviarWhatsapp`. `BRAIN_WHATSAPP_SAIDA` is the tests' fake transport: only inside estado/ and never in a .env.
// The number form WhatsApp uses for each person. An old Brazilian mobile account is still
// identified without the ninth digit (+55 51 0000-0001), and sending to the form with 9 is accepted and reaches
// nobody (measured on 24 Oct 2026). WhatsApp does not say which form exists, so the plugin
// notes the one that arrived in a message and sending uses it. Lives in the profile state, outside the repo.
import { execFile } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { moduloLigado } from "../comum/cliente.mjs";
import { ambienteComRaizes, scriptDoMotor } from "../comum/raizes.mjs";
import { dentroDeEstado, gravarAtomico } from "../comum/util.mjs";
import { agentesDaPessoa, lerPessoas } from "../pessoas/pessoa.mjs";
import { REVY, lerAgentes, tipoDoAgente } from "../agente/agentes.mjs";

export function formasDoNumero(numero) {
  const m = /^\+55(\d{2})9(\d{8})$/.exec(numero);
  return m ? [numero, `+55${m[1]}${m[2]}`] : [numero];
}

// ---- Number form ----

const arquivoDe = (estado) => join(estado, "whatsapp-numeros.json");

function ler(estado) {
  try { const d = JSON.parse(readFileSync(arquivoDe(estado), "utf8")); return d && typeof d === "object" ? d : {}; } catch { return {}; }
}

// Notes the form of `remetente` if it is one of the forms of someone's number in the registry. Returns whether it changed.
export function anotarNumero(estado, pessoas, remetente) {
  const r = String(remetente ?? "");
  if (!/^\+\d{10,15}$/.test(r)) return false;
  const numero = Object.values(pessoas ?? {}).map((p) => p?.numero).find((n) => typeof n === "string" && formasDoNumero(n).includes(r));
  if (!numero) return false;
  const atual = ler(estado);
  if ((atual[numero] ?? numero) === r) return false;
  const novo = { ...atual };
  if (r === numero) delete novo[numero]; else novo[numero] = r;
  gravarAtomico(arquivoDe(estado), JSON.stringify(novo, null, 2) + "\n");
  return true;
}

export function numeroParaEnvio(estado, numero) {
  return ler(estado)[numero] ?? numero;
}

// ---- Predicate and sending ----

const NUMERO = /^\+[1-9]\d{7,14}$/;

// Slugs with a number in the registry, in registry order.
export function pessoasComWhatsapp(pessoas) {
  return Object.entries(pessoas ?? {})
    .filter(([, p]) => typeof p?.numero === "string" && NUMERO.test(p.numero))
    .map(([pessoa]) => pessoa);
}

// The Revy channel (the gateway's default account). Read on every call: turning on the module or registering a number applies without
// restarting the engine. Every engine send without an account goes out through it, so whoever sends without an account checks this one, not the agent one.
export function whatsappAtivo(raiz) {
  try {
    return moduloLigado("whatsapp", raiz) && pessoasComWhatsapp(lerPessoas(raiz)).length > 0;
  } catch {
    return false;
  }
}

// ---- One number per agent ----
// Revy stays on the default account ("default", the usual session folder). Another agent gets the account agente-<id>, turned on by
// `whatsapp: true` on its sheet. A pipeline or prospecting agent does not get in: it does not work over WhatsApp.
export const CONTA_PADRAO = "default";
export const contaDoZap = (agente) => (agente === REVY ? CONTA_PADRAO : `agente-${agente}`);
export const zapNaFicha = (ficha) => ficha?.whatsapp === true && tipoDoAgente(ficha) === "comum";

// Pure. The agent accounts that go into the gateway: sheet with WhatsApp on, an owner in the registry and someone with a number
// among those who use the agent (owner first). `usam` is the list of who may write, as in the agent's Telegram bot.
export function contasDeAgente(pessoas, agentes) {
  const nomes = Object.keys(pessoas ?? {}).sort();
  const dono = nomes.find((p) => pessoas[p]?.dono === true);
  if (!dono) return [];
  const registro = Object.fromEntries(Object.entries(agentes ?? {}).filter(([id]) => !id.startsWith("__")));
  const comNumero = new Set(pessoasComWhatsapp(pessoas));
  return Object.keys(registro).sort().filter((a) => a !== REVY && zapNaFicha(registro[a])).flatMap((agente) => {
    const usam = [dono, ...nomes.filter((p) => p !== dono)].filter((p) => comNumero.has(p) && agentesDaPessoa(pessoas[p], registro).includes(agente));
    return usam.length ? [{ agente, conta: contaDoZap(agente), usam }] : [];
  });
}

// Is an agent's WhatsApp on the gateway? Revy is the usual channel; the others, `contasDeAgente`.
export function whatsappDoAgente(raiz, agente) {
  if (agente === REVY) return whatsappAtivo(raiz);
  try { return contasDeAgente(lerPessoas(raiz), lerAgentes(raiz)).some((c) => c.agente === agente); } catch { return false; }
}

// Any WhatsApp on the gateway, Revy's or an agent's: history, sessions and each person's field.
export function whatsappLigado(raiz) {
  if (whatsappAtivo(raiz)) return true;
  try { return contasDeAgente(lerPessoas(raiz), lerAgentes(raiz)).length > 0; } catch { return false; }
}

// The account of a person--agent entry whose WhatsApp is on the gateway and that the person uses; null for Revy (default account,
// without --account, as always) and for an agent outside the gateway. Whoever gets null in an agent conversation sends nothing:
// never through Revy's number.
export function contaDoZapDaEntrada(raiz, entrada) {
  const i = typeof entrada === "string" ? entrada.indexOf("--") : -1;
  if (i < 0) return null;
  const pessoa = entrada.slice(0, i), agente = entrada.slice(i + 2);
  try { return contasDeAgente(lerPessoas(raiz), lerAgentes(raiz)).find((c) => c.agente === agente && c.usam.includes(pessoa))?.conta ?? null; } catch { return null; }
}

export async function enviarWhatsapp({ chat, conta }, texto, { raiz, env = process.env, executar = execFile } = {}) {
  const saida = env.BRAIN_WHATSAPP_SAIDA;
  if (saida) {
    const caminho = resolve(saida);
    if (!dentroDeEstado(raiz, caminho)) throw new Error("BRAIN_WHATSAPP_SAIDA fora de estado/");
    mkdirSync(dirname(caminho), { recursive: true });
    appendFileSync(caminho, JSON.stringify({ quando: new Date().toISOString(), chat, texto }) + "\n");
    return;
  }
  await new Promise((ok, falha) => {
    executar("bash", [scriptDoMotor("ops/agente/gateway.sh", { barra: true }), "message", "send", "--channel", "whatsapp", "--target", chat, "--message", texto, ...(conta ? ["--account", conta] : [])], { cwd: raiz, env: { ...ambienteComRaizes(raiz), BRAIN_CONFIG_GERAR: "0" }, timeout: 180_000 }, (err) => (err ? falha(err) : ok()));
  });
}
