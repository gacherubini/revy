// What the plugin does with the owner's message before the model reads it (before_agent_reply hook): "yes"/"no",
// "1"/"2" after "Which?", request for the skill's "full text" and "1, 3" from the harvest. The plugin only builds the
// dependencies (sources, choices, harvest) and calls here; so the flow is tested with fakes (ops/approval/channel-approval.test.mjs).
//
//   tratarMensagem({ quem, canal, texto, decisao, chave, fontes, escolhas, desde, textoDaSkill, colheita, responder })
//     -> { handled: true, reply: { text } }  answer without the model
//     -> undefined                           the model goes on (with or without a request already decided)
//
// `quem` is the entry of whoever wrote (person or person--agent): every ready answer goes out in their language.
// `desde` (ms, optional): the bot's most recent question was the skill offer made at that instant, so the "yes"/"no" belongs to it
// and no source delivers a request that was already waiting before (`criado < desde`).
// `textoDaSkill()` and `colheita()` are lazy: they only run on Telegram (and `textoDaSkill` only if the plugin passes it,
// that is, with the guardarSkill module on). Without it, the path is the one from before the module.
import { noIdiomaDe } from "../common/text.mjs";
import { responderNoCanal } from "./approval-choice.mjs";

const responde = (text) => ({ handled: true, reply: { text } });

export const tratarMensagem = ({ quem, ...m }) => noIdiomaDe(quem, () => tratar(m));
async function tratar({ canal, texto, decisao, chave, fontes, escolhas, desde = null, textoDaSkill = null, pedeTextoInteiro = () => false, colheita = async () => undefined, responder = responderNoCanal }) {
  // First the saved choice and the yes/no: any message that is not the answer to "Which?" spends the choice,
  // so a "full text" with a fake list does not arrive right before the owner's "1".
  const recentes = Number.isFinite(desde) ? fontes.map((f) => ({ ...f, candidatos: async () => (await f.candidatos()).filter((c) => !(c.criado < desde)) })) : fontes;
  const r = await responder({ texto, decisao, chave, fontes: recentes, escolhas });
  if (r?.resposta) return responde(r.resposta);
  if (r) return undefined;
  if (canal !== "telegram") return undefined;
  if (textoDaSkill && pedeTextoInteiro(texto)) {
    const t = await textoDaSkill();
    if (t) return responde(t);
  }
  return decisao ? undefined : await colheita();
}
