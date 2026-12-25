// The texts the engine sends outside the dashboard (Telegram, push, bell) in the owner's language: their choice in Settings or the
// installation's language. As in the dashboard, the Portuguese sentence is the key: tx`Abri o card #${n}.` looks up "Abri o card #{0}." in the
// server's English (site/servidor/idioma-en.mjs). Reread at most every 2 s, so it applies without restarting anything.
// Message to another person: noIdiomaDe(pessoa, () => ...) makes everything inside come out in their language.
// What is saved for the screen to draw (card line, agent step) does not go through here: it stays in Portuguese.
import { AsyncLocalStorage } from "node:async_hooks";
import { idiomaDaPessoa } from "../agente/idioma.mjs";
import { criarTxDado, traduzirCom, LOCALES } from "../../site/publico/idioma.mjs";
import textosDoAgente, { partes, perguntas } from "../../site/publico/idiomas/en-agente.mjs";
import textosEn from "../../site/servidor/idioma-en.mjs";
import { traduzirFrase, traduzirMotivo } from "../../site/servidor/idioma.mjs";
import { arquivoPessoas } from "./caminhos.mjs";
import { raizDoWorkspace } from "./raizes.mjs";
import { lerJson } from "./util.mjs";

const VALE_MS = 2000;
let lido = null;
export function idiomaDoDono() {
  const chave = `${process.env.BRAIN_RAIZ ?? ""}|${process.env.BRAIN_WORKSPACE ?? ""}`, t = performance.now();
  if (lido?.chave !== chave || t - lido.em > VALE_MS) {
    let idioma = "pt";
    try {
      const raiz = raizDoWorkspace(), pessoas = lerJson(arquivoPessoas(raiz), {});
      idioma = idiomaDaPessoa(raiz, Object.keys(pessoas).sort().find((p) => pessoas[p]?.dono === true));
    } catch { /* not registered: Portuguese */ }
    lido = { chave, em: t, idioma };
  }
  return lido.idioma;
}
export const esquecerIdioma = () => { lido = null; };
// Who will read: the person, or their entry in the gateway (person--agent). With nobody, whoever already applied stays: the owner.
const leitor = new AsyncLocalStorage();
export const noIdiomaDe = (quem, fn) => {
  const pessoa = typeof quem === "string" ? quem.split("--")[0] : "";
  if (!pessoa) return fn();
  let idioma;
  try { idioma = idiomaDaPessoa(raizDoWorkspace(), pessoa); } catch { return fn(); }
  return leitor.run(idioma, fn);
};
const idiomaAgora = () => leitor.getStore() ?? idiomaDoDono();
export const tx = (partes, ...valores) => traduzirCom(idiomaAgora() === "en" ? textosEn : null, partes, ...valores);
/** A ready sentence, with the values already inside ("Mandar email para ana@x.com"): finds its pattern. Without English, it stays as is. */
const doAgente = criarTxDado(textosDoAgente, partes), doPainel = criarTxDado(perguntas);
export const txFrase = (frase) => fraseEm(idiomaAgora(), frase);
/** The same thing in another person's language (idiomaDaPessoa). */
export const fraseEm = (idioma, frase) => {
  if (idioma !== "en") return frase;
  const t = doAgente(frase);
  return t !== frase ? t : traduzirFrase("en", frase);
};
/** The question the dashboard asks on the card, and its options. The agent's goes through as the agent wrote it. */
export const perguntaEm = (idioma, frase) => (idioma === "en" ? doPainel(frase) : frase);
export const txPergunta = (frase) => perguntaEm(idiomaAgora(), frase);
/** The reason for a stuck card: the dashboard's sentence and, inside it, what was missing. */
export const motivoEm = (idioma, motivo) => (idioma === "en" && typeof motivo === "string" ? traduzirMotivo("en", motivo) : motivo);
export const txMotivo = (motivo) => motivoEm(idiomaAgora(), motivo);
export const locale = () => LOCALES[idiomaAgora()];
